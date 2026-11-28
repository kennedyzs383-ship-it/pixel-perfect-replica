-- Persist owner-scoped MCP proposals so execution is tied to an explicit approval.
create table if not exists public.cacador_mcp_proposals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  server_id text not null check (length(server_id) between 1 and 40),
  server_name text not null check (length(server_name) between 1 and 100),
  tool_name text not null check (length(tool_name) between 1 and 100),
  description text not null default '',
  arguments jsonb not null default '{}'::jsonb check (jsonb_typeof(arguments) = 'object'),
  channel_id uuid,
  status text not null default 'pending' check (status in ('pending','executing','executed','rejected','failed','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  approved_at timestamptz,
  executed_at timestamptz,
  constraint cacador_mcp_proposals_channel_fk foreign key (owner_id, channel_id)
    references public.whatsapp_business_channels(owner_id, id) on delete cascade,
  constraint cacador_mcp_proposals_whatsapp_channel_required
    check (server_id <> 'whatsapp-meta' or channel_id is not null)
);
create index if not exists cacador_mcp_proposals_owner_pending_idx
  on public.cacador_mcp_proposals(owner_id, created_at desc)
  where status = 'pending';
alter table public.cacador_mcp_proposals enable row level security;
revoke all on public.cacador_mcp_proposals from public, anon, authenticated;
grant select on public.cacador_mcp_proposals to authenticated;
grant all on public.cacador_mcp_proposals to service_role;
drop policy if exists "owners read own MCP proposals" on public.cacador_mcp_proposals;
create policy "owners read own MCP proposals" on public.cacador_mcp_proposals
  for select to authenticated using (owner_id = (select auth.uid()));
comment on table public.cacador_mcp_proposals is
  'Server-created MCP proposals. Browser users can read only their own; only server role can create, approve/claim, or complete them.';
