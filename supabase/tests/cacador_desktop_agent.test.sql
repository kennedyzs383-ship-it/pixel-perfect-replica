begin;
select plan(27);

select has_table('public','cacador_desktop_agents','Owner-scoped desktop agent registry exists');
select has_table('public','cacador_desktop_tasks','Persistent desktop task queue exists');
select has_table('public','cacador_desktop_applications','Owner-managed custom desktop application allowlist exists');
select ok((select relrowsecurity from pg_class where oid='public.cacador_desktop_applications'::regclass),'RLS is enabled for custom desktop applications');
select ok(not has_table_privilege('authenticated','public.cacador_desktop_applications','INSERT') and not has_table_privilege('authenticated','public.cacador_desktop_applications','UPDATE'),'Browser cannot write custom application allowlist directly');
select has_column('public','cacador_desktop_tasks','application_title_contains','Desktop tasks persist the server-resolved active window title fragment');
select ok((select relrowsecurity from pg_class where oid='public.cacador_desktop_agents'::regclass),'RLS is enabled for desktop agents');
select ok((select relrowsecurity from pg_class where oid='public.cacador_desktop_tasks'::regclass),'RLS is enabled for desktop tasks');
select ok(not has_table_privilege('authenticated','public.cacador_desktop_agents','INSERT') and not has_table_privilege('authenticated','public.cacador_desktop_agents','UPDATE'),'Browser cannot create agents or alter token hashes');
select ok(not has_table_privilege('authenticated','public.cacador_desktop_tasks','INSERT') and not has_table_privilege('authenticated','public.cacador_desktop_tasks','UPDATE'),'Browser cannot create or queue tasks directly');
select ok(has_function_privilege('authenticated','public.approve_cacador_desktop_task(uuid)','EXECUTE'),'Authenticated owners can call the approval gate');
select ok(not has_function_privilege('anon','public.approve_cacador_desktop_task(uuid)','EXECUTE'),'Anonymous users cannot approve desktop tasks');
select ok(has_function_privilege('service_role','public.heartbeat_cacador_desktop_agent(uuid,text,uuid)','EXECUTE'),'Only the server agent endpoint can heartbeat a desktop agent');
select ok(not has_function_privilege('authenticated','public.heartbeat_cacador_desktop_agent(uuid,text,uuid)','EXECUTE'),'Browser users cannot impersonate desktop agent heartbeats');

insert into auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
('11111111-1111-4111-8111-111111111111','authenticated','authenticated','desktop-owner-one@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()),
('22222222-2222-4222-8222-222222222222','authenticated','authenticated','desktop-owner-two@example.test','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());

insert into public.cacador_desktop_agents (id,owner_id,label,platform,token_hash) values
('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','Owner one PC','windows',repeat('a',64)),
('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222','Owner two PC','windows',repeat('b',64));
insert into public.cacador_desktop_applications (id,owner_id,application_id,display_name,window_title_contains) values
('cccccccc-cccc-4ccc-8ccc-cccccccccccc','11111111-1111-4111-8111-111111111111','chrome','Google Chrome','Google Chrome'),
('dddddddd-dddd-4ddd-8ddd-dddddddddddd','22222222-2222-4222-8222-222222222222','edge','Microsoft Edge','Microsoft Edge');
insert into public.cacador_desktop_tasks (id,owner_id,agent_id,application_id,workspace_id,objective,actions,idempotency_key) values
('aaaaaaaa-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','libreoffice','owner_workspace_1','Owner one task','[{"type":"observe"}]'::jsonb,'aaaaaaaa-0000-4000-8000-000000000011'),
('bbbbbbbb-0000-4000-8000-000000000002','22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','libreoffice','owner_workspace_2','Owner two task','[{"type":"observe"}]'::jsonb,'bbbbbbbb-0000-4000-8000-000000000022');

insert into public.cacador_desktop_tasks (id,owner_id,agent_id,application_id,application_title_contains,workspace_id,objective,actions,idempotency_key,status,approved_at) values
('cccccccc-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','chrome','Google Chrome','owner_workspace_3','Owner one custom app task','[{"type":"observe"}]'::jsonb,'cccccccc-0000-4000-8000-000000000013','queued',now());

set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select is((select count(*)::integer from public.cacador_desktop_agents),1,'Owner one sees only their paired agent');
select is((select count(*)::integer from public.cacador_desktop_tasks),2,'Owner one sees only their own tasks');
select is((select count(*)::integer from public.cacador_desktop_applications),1,'Owner one sees only their own custom applications');
select ok(public.approve_cacador_desktop_task('aaaaaaaa-0000-4000-8000-000000000001'),'Owner one can approve their own pending task');
select ok(not public.approve_cacador_desktop_task('bbbbbbbb-0000-4000-8000-000000000002'),'Owner one cannot approve another owner task');
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select is((select count(*)::integer from public.cacador_desktop_agents),1,'Owner two sees only their paired agent');
select is((select count(*)::integer from public.cacador_desktop_applications),1,'Owner two sees only their own custom applications');
select ok(public.approve_cacador_desktop_task('bbbbbbbb-0000-4000-8000-000000000002'),'Owner two can approve their own pending task');
reset role;
update public.cacador_desktop_tasks set status='completed' where id='aaaaaaaa-0000-4000-8000-000000000001';
set local role service_role;
select is((select id::text from public.claim_cacador_desktop_task('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',repeat('a',64)) limit 1),'cccccccc-0000-4000-8000-000000000003','Agent can claim a task for an active owner-registered application');
select ok(public.heartbeat_cacador_desktop_agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',repeat('a',64),'cccccccc-0000-4000-8000-000000000003'),'Heartbeat succeeds while the registered app remains active');
update public.cacador_desktop_applications set status='revoked', revoked_at=now() where owner_id='11111111-1111-4111-8111-111111111111' and application_id='chrome';
select ok(not public.heartbeat_cacador_desktop_agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',repeat('a',64),'cccccccc-0000-4000-8000-000000000003'),'Revoking the app blocks the next action heartbeat');
select ok(public.complete_cacador_desktop_task('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',repeat('a',64),'cccccccc-0000-4000-8000-000000000003','{}'::jsonb,'Application revoked'),'Revoked app task can be closed as failed without further execution');
select is((select status from public.cacador_desktop_tasks where id='cccccccc-0000-4000-8000-000000000003'),'failed','Interrupted custom app task is recorded as failed');
reset role;
select * from finish();
rollback;
