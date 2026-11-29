-- Owner-managed allowlist for additional Windows desktop applications.
create table if not exists public.cacador_desktop_applications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  application_id text not null check (application_id ~ '^[a-z][a-z0-9-]{1,39}$'),
  display_name text not null check (length(display_name) between 1 and 80),
  window_title_contains text not null check (length(window_title_contains) between 1 and 120),
  platform text not null default 'windows' check (platform = 'windows'),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (owner_id, application_id),
  unique (owner_id, id)
);

alter table public.cacador_desktop_tasks
  add column if not exists application_title_contains text not null default '';

alter table public.cacador_desktop_applications enable row level security;
revoke all on public.cacador_desktop_applications from public, anon, authenticated;
grant select on public.cacador_desktop_applications to authenticated;
grant all on public.cacador_desktop_applications to service_role;
create policy "owners read own desktop applications" on public.cacador_desktop_applications
  for select to authenticated using (owner_id = (select auth.uid()));
create index if not exists cacador_desktop_applications_owner_active_idx
  on public.cacador_desktop_applications(owner_id, status, display_name);

comment on table public.cacador_desktop_applications is 'Owner allowlist of additional Windows applications; the local agent verifies the configured window title before every action.';
comment on column public.cacador_desktop_tasks.application_title_contains is 'Server-resolved window title fragment copied from the owner allowlist; never accepted directly from the model/browser.';
