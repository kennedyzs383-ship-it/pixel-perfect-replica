-- Allow an active local agent to prove its token before every desktop action.
-- Revocation then prevents the next action in a running task from being executed.
create or replace function public.heartbeat_cacador_desktop_agent(p_agent_id uuid, p_token_hash text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_count integer;
begin
  update public.cacador_desktop_agents set last_seen_at=now()
  where id=p_agent_id and token_hash=p_token_hash and status='active';
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;
revoke all on function public.heartbeat_cacador_desktop_agent(uuid,text) from public, anon, authenticated;
grant execute on function public.heartbeat_cacador_desktop_agent(uuid,text) to service_role;
