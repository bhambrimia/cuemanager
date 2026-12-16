-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run more than once.
-- Fixes the sign-in page showing "First-time setup" when an administrator already exists.
-- The page now decides "is this the first account?" by looking at the accounts list itself
-- (auth.users), which does not depend on who is asking.

create or replace function public.needs_setup() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from auth.users);
$$;
grant execute on function public.needs_setup() to anon, authenticated;

-- Same idea for deciding who becomes the first administrator: only the very first account ever created.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first_user boolean;
begin
  perform pg_advisory_xact_lock(424242);
  select count(*) <= 1 from auth.users into first_user;   -- the new account is already counted
  insert into public.profiles (id, email, name, role, active)
  values (
    new.id,
    new.email,
    coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), split_part(new.email, '@', 1)),
    case when first_user then 'admin' else 'staff' end,
    first_user
  );
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- CHECK YOUR ACCOUNTS (run this too). Only people you know should be active, and only the
-- owner(s) should be admin. If someone unexpected is an active admin, change them on the app's
-- Users page, or run:  update public.profiles set role = 'staff', active = false where email = 'THEIR EMAIL';
select email, role, active, created_at from public.profiles order by created_at;
select public.needs_setup() as needs_setup;   -- must show false now
