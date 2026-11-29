-- Retire the legacy browser-callable inbox processing RPCs.
-- The autonomous worker uses claim_whatsapp_inbox_messages_for_worker with
-- service_role and fencing tokens; the browser is now read/review only.
-- These older owner-scoped SECURITY DEFINER RPCs are no longer called by the
-- application and must not remain exposed to authenticated clients.

revoke all on function public.claim_whatsapp_inbox_messages(integer)
  from public, anon, authenticated, service_role;
revoke all on function public.complete_whatsapp_inbox_message(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.fail_whatsapp_inbox_message(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.skip_whatsapp_inbox_message(uuid, text)
  from public, anon, authenticated, service_role;
