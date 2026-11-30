-- Persist every MCP action prepared for one WhatsApp inbox message as an
-- atomic, idempotent batch. A worker retry recovers the original batch.
alter table public.cacador_mcp_proposals
  add column if not exists source_inbox_proposal_index smallint;

update public.cacador_mcp_proposals
set source_inbox_proposal_index = 0
where source_inbox_message_id is not null
  and source_inbox_proposal_index is null;

drop index if exists public.cacador_mcp_proposals_source_inbox_unique;

create unique index if not exists cacador_mcp_proposals_source_inbox_ordinal_unique
  on public.cacador_mcp_proposals(
    owner_id, channel_id, source_inbox_message_id, source_inbox_proposal_index
  )
  where source_inbox_message_id is not null;

alter table public.cacador_mcp_proposals
  drop constraint if exists cacador_mcp_proposals_source_ordinal_check;
alter table public.cacador_mcp_proposals
  add constraint cacador_mcp_proposals_source_ordinal_check
  check (
    (source_inbox_message_id is null and source_inbox_proposal_index is null)
    or
    (source_inbox_message_id is not null and source_inbox_proposal_index between 0 and 19)
  );

create or replace function public.persist_whatsapp_inbox_proposals(
  p_owner_id uuid,
  p_channel_id uuid,
  p_message_id uuid,
  p_claim_token uuid,
  p_proposals jsonb
)
returns setof public.cacador_mcp_proposals
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_message public.whatsapp_inbox_messages%rowtype;
  v_existing_count integer;
  v_item jsonb;
begin
  if p_proposals is null
     or jsonb_typeof(p_proposals) <> 'array'
     or jsonb_array_length(p_proposals) < 1
     or jsonb_array_length(p_proposals) > 20 then
    raise exception 'p_proposals must contain between 1 and 20 items'
      using errcode = '22023';
  end if;

  select *
    into v_message
    from public.whatsapp_inbox_messages
   where id = p_message_id
     and owner_id = p_owner_id
     and channel_id = p_channel_id
     and processing_status = 'processing'
     and processing_claim_token = p_claim_token
   for update;

  if not found then
    raise exception 'Inbox message claim is no longer current'
      using errcode = '40001';
  end if;

  select count(*)::integer
    into v_existing_count
    from public.cacador_mcp_proposals
   where owner_id = p_owner_id
     and channel_id = p_channel_id
     and source_inbox_message_id = p_message_id;

  if v_existing_count > 0 then
    return query
      select *
        from public.cacador_mcp_proposals
       where owner_id = p_owner_id
         and channel_id = p_channel_id
         and source_inbox_message_id = p_message_id
       order by source_inbox_proposal_index;
    return;
  end if;

  for v_item in select value from jsonb_array_elements(p_proposals) as item(value)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or jsonb_typeof(v_item->'arguments') <> 'object'
       or coalesce(length(v_item->>'server_id'), 0) not between 1 and 40
       or coalesce(length(v_item->>'server_name'), 0) not between 1 and 100
       or coalesce(length(v_item->>'tool_name'), 0) not between 1 and 100 then
      raise exception 'Each proposal must contain valid server, tool and object arguments'
        using errcode = '22023';
    end if;
  end loop;

  return query
    insert into public.cacador_mcp_proposals (
      owner_id, server_id, server_name, tool_name, description, arguments,
      channel_id, status, expires_at, source_inbox_message_id,
      source_inbox_proposal_index
    )
    select
      p_owner_id,
      item.value->>'server_id',
      item.value->>'server_name',
      item.value->>'tool_name',
      left(coalesce(item.value->>'description', ''), 1000),
      item.value->'arguments',
      p_channel_id,
      'pending',
      now() + interval '24 hours',
      p_message_id,
      (item.ordinality - 1)::smallint
    from jsonb_array_elements(p_proposals) with ordinality as item(value, ordinality)
    order by item.ordinality
    returning *;
end;
$$;

revoke all on function public.persist_whatsapp_inbox_proposals(uuid, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.persist_whatsapp_inbox_proposals(uuid, uuid, uuid, uuid, jsonb)
  to service_role;

comment on function public.persist_whatsapp_inbox_proposals(uuid, uuid, uuid, uuid, jsonb) is
  'Atomically persists all MCP proposals for a WhatsApp inbox message. Locks and validates the current worker lease; retries recover the original proposal batch.';
