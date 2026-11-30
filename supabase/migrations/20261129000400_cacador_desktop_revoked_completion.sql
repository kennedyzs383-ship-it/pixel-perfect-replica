-- A revoked agent may report failure for a task it had already claimed,
-- but cannot claim new work or heartbeat/continue execution.
create or replace function public.complete_cacador_desktop_task(
  p_agent_id uuid, p_token_hash text, p_task_id uuid, p_result jsonb, p_failure_reason text default null
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid; v_count integer; v_status text;
begin
  select owner_id into v_owner from public.cacador_desktop_agents
  where id=p_agent_id and token_hash=p_token_hash;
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
