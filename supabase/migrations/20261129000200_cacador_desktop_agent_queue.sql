-- Owner-scoped desktop agent registry and approval-gated task queue.
-- This migration is for local/CI validation only; do not apply to production without review.

create table if not exists public.cacador_desktop_agents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (length(label) between 1 and 80),
  platform text not null check (platform in ('windows','macos','linux')),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  unique (owner_id, id)
);

create table if not exists public.cacador_desktop_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  agent_id uuid not null,
  application_id text not null check (application_id ~ '^[a-z][a-z0-9-]{1,39}$'),
  workspace_id text not null check (workspace_id ~ '^[a-zA-Z0-9_-]{8,80}$'),
  objective text not null check (length(objective) between 1 and 500),
  actions jsonb not null check (jsonb_typeof(actions) = 'array' and jsonb_array_length(actions) between 1 and 20),
  status text not null default 'pending_approval' check (status in ('pending_approval','queued','running','completed','failed','rejected','cancelled','expired')),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  approved_at timestamptz,
  claimed_at timestamptz,
  completed_at timestamptz,
  result jsonb,
  failure_reason text,
  constraint cacador_desktop_task_agent_fk foreign key (owner_id, agent_id)
    references public.cacador_desktop_agents(owner_id, id) on delete cascade,
  unique (owner_id, idempotency_key)
);

create index if not exists cacador_desktop_agents_owner_status_idx
  on public.cacador_desktop_agents(owner_id, status, created_at desc);
create index if not exists cacador_desktop_tasks_owner_status_idx
  on public.cacador_desktop_tasks(owner_id, status, created_at desc);
create index if not exists cacador_desktop_tasks_agent_queue_idx
  on public.cacador_desktop_tasks(agent_id, created_at)
  where status = 'queued';

alter table public.cacador_desktop_agents enable row level security;
alter table public.cacador_desktop_tasks enable row level security;
revoke all on public.cacador_desktop_agents from public, anon, authenticated;
revoke all on public.cacador_desktop_tasks from public, anon, authenticated;
grant select on public.cacador_desktop_agents to authenticated;
grant select on public.cacador_desktop_tasks to authenticated;
grant all on public.cacador_desktop_agents to service_role;
grant all on public.cacador_desktop_tasks to service_role;
create policy "owners read own desktop agents" on public.cacador_desktop_agents
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "owners read own desktop tasks" on public.cacador_desktop_tasks
  for select to authenticated using (owner_id = (select auth.uid()));

create or replace function public.approve_cacador_desktop_task(p_task_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid := auth.uid(); v_count integer;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  update public.cacador_desktop_tasks t
  set status = 'queued', approved_at = now()
  where t.id = p_task_id and t.owner_id = v_owner and t.status = 'pending_approval'
    and t.expires_at > now()
    and exists (select 1 from public.cacador_desktop_agents a where a.id=t.agent_id and a.owner_id=v_owner and a.status='active');
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;
revoke all on function public.approve_cacador_desktop_task(uuid) from public, anon;
grant execute on function public.approve_cacador_desktop_task(uuid) to authenticated;

create or replace function public.reject_cacador_desktop_task(p_task_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid := auth.uid(); v_count integer;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  update public.cacador_desktop_tasks set status='rejected'
  where id=p_task_id and owner_id=v_owner and status='pending_approval' and expires_at > now();
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;
revoke all on function public.reject_cacador_desktop_task(uuid) from public, anon;
grant execute on function public.reject_cacador_desktop_task(uuid) to authenticated;

-- Agent RPCs are service-role only. The edge function hashes the bearer token with
-- SHA-256 before calling these RPCs; plaintext agent tokens are never stored.
create or replace function public.claim_cacador_desktop_task(p_agent_id uuid, p_token_hash text)
returns setof public.cacador_desktop_tasks
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.cacador_desktop_agents
  where id=p_agent_id and token_hash=p_token_hash and status='active';
  if v_owner is null then raise exception 'Invalid desktop agent credentials' using errcode = '28000'; end if;
  update public.cacador_desktop_agents set last_seen_at=now() where id=p_agent_id and owner_id=v_owner;
  return query
  with candidate as (
    select id from public.cacador_desktop_tasks
    where agent_id=p_agent_id and owner_id=v_owner and status='queued' and expires_at > now()
    order by created_at for update skip locked limit 1
  )
  update public.cacador_desktop_tasks t set status='running', claimed_at=now()
  from candidate c where t.id=c.id returning t.*;
end;
$$;
revoke all on function public.claim_cacador_desktop_task(uuid,text) from public, anon, authenticated;
grant execute on function public.claim_cacador_desktop_task(uuid,text) to service_role;

create or replace function public.complete_cacador_desktop_task(
  p_agent_id uuid, p_token_hash text, p_task_id uuid, p_result jsonb, p_failure_reason text default null
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid; v_count integer; v_status text;
begin
  select owner_id into v_owner from public.cacador_desktop_agents
  where id=p_agent_id and token_hash=p_token_hash and status='active';
  if v_owner is null then raise exception 'Invalid desktop agent credentials' using errcode = '28000'; end if;
  if p_result is not null and jsonb_typeof(p_result) <> 'object' then raise exception 'Result must be a JSON object' using errcode='22023'; end if;
  v_status := case when p_failure_reason is null then 'completed' else 'failed' end;
  update public.cacador_desktop_tasks set status=v_status, result=coalesce(p_result,'{}'::jsonb),
    failure_reason=left(p_failure_reason,1000), completed_at=now()
  where id=p_task_id and owner_id=v_owner and agent_id=p_agent_id and status='running';
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;
revoke all on function public.complete_cacador_desktop_task(uuid,text,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.complete_cacador_desktop_task(uuid,text,uuid,jsonb,text) to service_role;

comment on table public.cacador_desktop_agents is 'Owner-paired local desktop agents; token hashes only, revocable by owner through server actions.';
comment on table public.cacador_desktop_tasks is 'Desktop tasks remain pending approval until the authenticated owner explicitly queues them.';
