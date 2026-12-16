-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Fixes "Your account is not allowed to make that change" / "permission denied for table ..." when signing in.
-- It gives signed-in users access to the CueManager tables and functions. The row level security rules in
-- schema.sql still decide WHICH rows each person can see or change. Safe to run more than once.

grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;          -- signed-out visitors get no table access
grant usage, select on all sequences in schema public to authenticated;

grant execute on function public.is_active() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.club_today() to authenticated;
grant execute on function public.needs_setup() to anon, authenticated;
grant execute on function public.restore_data(jsonb) to authenticated;
grant execute on function public.log_event(text, text) to authenticated;
