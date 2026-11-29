-- Make autonomous WhatsApp proposal creation idempotent across worker retries.
-- A worker crash after proposal insert but before inbox acknowledgement must reuse
-- the same durable proposal instead of creating a second approval request.
alter table public.cacador_mcp_proposals
  add column if not exists source_inbox_message_id uuid
    references public.whatsapp_inbox_messages(id) on delete cascade;

create unique index if not exists cacador_mcp_proposals_source_inbox_unique
  on public.cacador_mcp_proposals(owner_id, channel_id, source_inbox_message_id)
  where source_inbox_message_id is not null;

create index if not exists cacador_mcp_proposals_source_lookup_idx
  on public.cacador_mcp_proposals(owner_id, channel_id, source_inbox_message_id)
  where source_inbox_message_id is not null;

comment on column public.cacador_mcp_proposals.source_inbox_message_id is
  'Inbox message that produced this autonomous WhatsApp proposal; used as an idempotency key across worker retries.';
