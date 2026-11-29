begin;

select plan(25);

select has_function(
  'public',
  'claim_whatsapp_inbox_messages_for_worker',
  array['uuid', 'text', 'integer'],
  'Autonomous worker claim RPC exists'
);

select ok(
  not has_function_privilege('anon', 'public.claim_whatsapp_inbox_messages_for_worker(uuid,text,integer)', 'EXECUTE'),
  'Anonymous users cannot claim autonomous inbox messages'
);

select ok(
  not has_function_privilege('authenticated', 'public.claim_whatsapp_inbox_messages_for_worker(uuid,text,integer)', 'EXECUTE'),
  'Browser users cannot claim autonomous inbox messages'
);

select ok(
  has_function_privilege('service_role', 'public.claim_whatsapp_inbox_messages_for_worker(uuid,text,integer)', 'EXECUTE'),
  'Only the service role is granted worker claim execution'
);

select has_column(
  'public',
  'whatsapp_inbox_messages',
  'processing_claim_token',
  'Inbox rows carry a fencing token for each worker lease'
);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated',
   'worker-owner-one@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated',
   'worker-owner-two@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

insert into public.whatsapp_business_channels (
  id, owner_id, display_name, waba_id, phone_number_id
) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111',
   'Owner one primary', '100000000000001', '700000000000001'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111',
   'Owner one secondary', '100000000000002', '700000000000002'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '22222222-2222-4222-8222-222222222222',
   'Owner two primary', '100000000000003', '700000000000003');

insert into public.whatsapp_inbox_messages (
  id, owner_id, message_id, from_phone, message_type, text_body,
  phone_number_id, channel_id, raw_message
) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'worker-message-one', '+244900000001', 'text', 'Olá', '700000000000001',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{}'::jsonb),
  ('bbbbbbbb-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   'worker-message-two', '+244900000002', 'text', 'Olá', '700000000000002',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '{}'::jsonb),
  ('cccccccc-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222',
   'worker-message-three', '+244900000003', 'text', 'Olá', '700000000000003',
   'cccccccc-cccc-4ccc-8ccc-cccccccccccc', '{}'::jsonb);

set local role service_role;

select is(
  (select count(*)::integer
   from public.claim_whatsapp_inbox_messages_for_worker(
     '11111111-1111-4111-8111-111111111111', '700000000000001', 10
   )),
  1,
  'A worker claim is restricted to the requested owner and Business number'
);

reset role;

create temporary table worker_claim_snapshot as
select processing_claim_token as original_token
from public.whatsapp_inbox_messages
where id = 'aaaaaaaa-0000-4000-8000-000000000001';
grant select on worker_claim_snapshot to service_role;
create temporary table worker_reclaimed_rows (id uuid, claim_token uuid, attempts integer);
grant insert, select on worker_reclaimed_rows to service_role;

select ok(
  (select processing_status = 'processing'
      and attempt_count = 1
      and processing_claim_token is not null
   from public.whatsapp_inbox_messages
   where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'A successful claim increments attempts and issues a fencing token'
);

select is(
  (select count(*)::integer
   from public.whatsapp_inbox_messages
   where id in (
     'bbbbbbbb-0000-4000-8000-000000000002',
     'cccccccc-0000-4000-8000-000000000003'
   ) and processing_status = 'pending'),
  2,
  'Messages belonging to another channel or owner remain pending'
);

set local role service_role;

select is(
  (select count(*)::integer
   from public.claim_whatsapp_inbox_messages_for_worker(
     '11111111-1111-4111-8111-111111111111', '700000000000001', 10
   )),
  0,
  'A live lease cannot be claimed by a second worker'
);

update public.whatsapp_inbox_messages
set locked_at = now() - interval '6 minutes'
where id = 'aaaaaaaa-0000-4000-8000-000000000001';

insert into worker_reclaimed_rows (id, claim_token, attempts)
select id, processing_claim_token, attempt_count
from public.claim_whatsapp_inbox_messages_for_worker(
  '11111111-1111-4111-8111-111111111111', '700000000000001', 10
);

select is(
  (select count(*)::integer from worker_reclaimed_rows),
  1,
  'An expired lease is eligible for exactly one reclaim'
);

select ok(
  exists (
    select 1
    from worker_reclaimed_rows r
    cross join worker_claim_snapshot s
    where r.id = 'aaaaaaaa-0000-4000-8000-000000000001'
      and r.claim_token is distinct from s.original_token
      and r.attempts = 2
  ),
  'A reclaimed lease receives a new fencing token and increments the attempt'
);

select is(
  (select count(*)::integer
   from public.persist_whatsapp_inbox_proposals(
     '11111111-1111-4111-8111-111111111111',
     'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
     'aaaaaaaa-0000-4000-8000-000000000001',
     (select claim_token from worker_reclaimed_rows limit 1),
     '[
       {"server_id":"crm","server_name":"CRM","tool_name":"create_note","description":"Create note","arguments":{"text":"first"}},
       {"server_id":"crm","server_name":"CRM","tool_name":"create_task","description":"Create task","arguments":{"title":"second"}}
     ]'::jsonb
   )),
  2,
  'The worker persists every proposal returned by the selected brain'
);

select is(
  (select count(*)::integer
   from public.persist_whatsapp_inbox_proposals(
     '11111111-1111-4111-8111-111111111111',
     'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
     'aaaaaaaa-0000-4000-8000-000000000001',
     (select claim_token from worker_reclaimed_rows limit 1),
     '[
       {"server_id":"crm","server_name":"CRM","tool_name":"create_note","description":"Changed retry payload","arguments":{"text":"must not replace original"}}
     ]'::jsonb
   )),
  2,
  'A retry recovers the complete original proposal batch instead of inserting duplicates or replacing it'
);

select is(
  (select count(*)::integer
   from public.cacador_mcp_proposals
   where source_inbox_message_id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  2,
  'One inbox message has exactly the two persisted approval proposals'
);

select throws_ok(
  $q$select * from public.persist_whatsapp_inbox_proposals(
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'aaaaaaaa-0000-4000-8000-000000000001',
    (select original_token from worker_claim_snapshot),
    '[{"server_id":"crm","server_name":"CRM","tool_name":"create_note","description":"stale","arguments":{"text":"stale"}}]'::jsonb
  )$q$,
  '40001',
  'Inbox message claim is no longer current',
  'A stale worker cannot persist proposals after its lease has been replaced'
);

create temporary table stale_worker_writes (id uuid);
grant insert, select on stale_worker_writes to service_role;

with stale_write as (
  update public.whatsapp_inbox_messages
  set processing_status = 'processed'
  where id = 'aaaaaaaa-0000-4000-8000-000000000001'
    and processing_claim_token = (select original_token from worker_claim_snapshot)
  returning id
)
insert into stale_worker_writes (id)
select id from stale_write;

select is(
  (select count(*)::integer from stale_worker_writes),
  0,
  'A worker holding an expired claim token cannot overwrite the newer lease'
);

reset role;

set local role service_role;

select throws_ok(
  $q$select * from public.claim_whatsapp_inbox_messages_for_worker(
    '11111111-1111-4111-8111-111111111111', '700000000000001', 21
  )$q$,
  '22023',
  'p_limit must be between 1 and 20',
  'The claim RPC rejects unsafe batch sizes'
);

select throws_ok(
  $q$select * from public.claim_whatsapp_inbox_messages_for_worker(
    '11111111-1111-4111-8111-111111111111', '700000000000001', null
  )$q$,
  '22023',
  'p_limit must be between 1 and 20',
  'The claim RPC rejects a null batch size instead of treating it as unlimited'
);

reset role;

select ok(
  not has_function_privilege('anon', 'public.persist_whatsapp_inbox_proposals(uuid,uuid,uuid,uuid,jsonb)', 'EXECUTE'),
  'Anonymous users cannot persist autonomous WhatsApp proposals'
);

select ok(
  not has_function_privilege('authenticated', 'public.persist_whatsapp_inbox_proposals(uuid,uuid,uuid,uuid,jsonb)', 'EXECUTE'),
  'Browser users cannot persist autonomous WhatsApp proposals'
);

select ok(
  has_function_privilege('service_role', 'public.persist_whatsapp_inbox_proposals(uuid,uuid,uuid,uuid,jsonb)', 'EXECUTE'),
  'Only the service role can persist autonomous WhatsApp proposal batches'
);

select ok(
  not has_function_privilege('authenticated', 'public.claim_whatsapp_inbox_messages(integer)', 'EXECUTE'),
  'Authenticated users cannot execute the retired legacy claim RPC'
);

select ok(
  not has_function_privilege('authenticated', 'public.complete_whatsapp_inbox_message(uuid)', 'EXECUTE'),
  'Authenticated users cannot execute the retired legacy completion RPC'
);

select ok(
  not has_function_privilege('authenticated', 'public.fail_whatsapp_inbox_message(uuid,text)', 'EXECUTE'),
  'Authenticated users cannot execute the retired legacy failure RPC'
);

select ok(
  not has_function_privilege('authenticated', 'public.skip_whatsapp_inbox_message(uuid,text)', 'EXECUTE'),
  'Authenticated users cannot execute the retired legacy skip RPC'
);

select * from finish();

rollback;
