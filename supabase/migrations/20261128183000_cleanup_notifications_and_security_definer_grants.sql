-- Clean up legacy pending internal inquiry notification logs and tighten
-- EXECUTE grants on SECURITY DEFINER helper functions.
-- Safe and idempotent: never drops data, never revokes grants required by RLS policies.

-- 1) Mark legacy inquiry.submitted.web internal notification logs as skipped so they
-- no longer pile up as fake "pending" items on the Notifications page.
update public.notification_logs nl
set
  status = 'skipped',
  updated_at = timezone('utc', now())
from public.notification_events ne
where nl.notification_event_id = ne.id
  and ne.event_key = 'inquiry.submitted.web'
  and nl.channel = 'internal'
  and nl.status = 'pending';

-- 2) Revoke unnecessary EXECUTE grants on SECURITY DEFINER helper functions.
-- - public.current_admin_role() is only invoked internally by SECURITY DEFINER
--   functions is_admin() and is_owner(), so neither anon nor authenticated needs EXECUTE.
-- - public.is_admin() and public.is_owner() are invoked inside `to authenticated`
--   RLS policies, so anon/PUBLIC do not need EXECUTE, while authenticated retains it.
-- - public.rls_auto_enable() is an internal event trigger helper and should not be
--   callable by PUBLIC, anon, or authenticated.
revoke execute on function public.current_admin_role() from public, anon, authenticated;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

revoke execute on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;

do $$
begin
  execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
exception
  when undefined_function then
    null;
end $$;
