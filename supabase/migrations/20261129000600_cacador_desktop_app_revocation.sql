-- Enforce owner app allowlist at claim and every in-flight action.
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
    select t.id from public.cacador_desktop_tasks t
    where t.agent_id=p_agent_id and t.owner_id=v_owner and t.status='queued' and t.expires_at > now()
      and (
        t.application_id in ('libreoffice','shotcut','blender')
        or exists (select 1 from public.cacador_desktop_applications a
          where a.owner_id=v_owner and a.application_id=t.application_id and a.status='active')
      )
    order by t.created_at for update skip locked limit 1
  )
  update public.cacador_desktop_tasks t set status='running', claimed_at=now()
  from candidate c where t.id=c.id returning t.*;
end;
$$;
revoke all on function public.claim_cacador_desktop_task(uuid,text) from public, anon, authenticated;
grant execute on function public.claim_cacador_desktop_task(uuid,text) to service_role;

drop function if exists public.heartbeat_cacador_desktop_agent(uuid,text);
create or replace function public.heartbeat_cacador_desktop_agent(p_agent_id uuid, p_token_hash text, p_task_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid; v_count integer;
begin
  select owner_id into v_owner from public.cacador_desktop_agents
  where id=p_agent_id and token_hash=p_token_hash and status='active';
  if v_owner is null then return false; end if;
  update public.cacador_desktop_agents set last_seen_at=now() where id=p_agent_id and owner_id=v_owner;
  update public.cacador_desktop_tasks t set claimed_at=now()
  where t.id=p_task_id and t.owner_id=v_owner and t.agent_id=p_agent_id and t.status='running'
    and (
      t.application_id in ('libreoffice','shotcut','blender')
      or exists (select 1 from public.cacador_desktop_applications a
        where a.owner_id=v_owner and a.application_id=t.application_id and a.status='active')
    );
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;
revoke all on function public.heartbeat_cacador_desktop_agent(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.heartbeat_cacador_desktop_agent(uuid,text,uuid) to service_role;
