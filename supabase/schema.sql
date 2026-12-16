-- =====================================================================
-- CueManager database schema for Supabase (Postgres)
-- Run this whole file once in: Supabase dashboard -> SQL Editor -> New query -> Run.
-- Safe to read top to bottom. Security rules are enforced HERE, on the server,
-- so they hold even if someone bypasses the web page.
-- Timezone used for "today" rules: Asia/Kolkata (change in club_today() if needed).
-- =====================================================================

-- ---------- Tables ----------

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  name        text not null default '',
  role        text not null default 'staff' check (role in ('admin', 'staff')),
  active      boolean not null default false,
  created_at  timestamptz not null default now()
);

create table if not exists public.settings (
  id    int primary key default 1 check (id = 1),   -- exactly one row
  data  jsonb not null
);

create table if not exists public.sales (
  id           text primary key,
  date         date not null,
  time         text,
  category     text not null,
  description  text,
  qty          numeric,
  amount       numeric not null,
  pm           text,
  pays         jsonb,
  staff        text,
  notes        text,
  session_id   text,                    -- set only for sales created from a table session
  created_by   uuid default auth.uid()
);

create table if not exists public.expenses (
  id           text primary key,
  date         date not null,
  category     text not null,
  description  text,
  amount       numeric not null,
  pm           text,
  pays         jsonb,
  staff        text,
  notes        text,
  created_by   uuid default auth.uid()
);

create table if not exists public.sessions (
  id           text primary key,
  date         date not null,
  table_id     text not null,           -- 'S1'..'S4' snooker, 'P1'.. pool
  start_time   text not null,           -- 'HH:MM'
  end_time     text,                    -- empty/null while the session is running
  amount       numeric not null default 0,   -- entered manually by staff
  pm           text,
  pays         jsonb,
  customer     text,
  staff        text,
  notes        text,
  created_by   uuid default auth.uid()
);

-- Business days that have been closed. Everyone signed in can see WHICH days are closed (to show the lock);
-- only administrators can see the closing reports.
create table if not exists public.closes (
  date    date primary key,
  status  text not null check (status in ('closed', 'reopened'))
);
create table if not exists public.close_reports (
  date  date primary key,
  data  jsonb not null
);
create table if not exists public.drafts (            -- cash reconciliation inputs before closing
  date  date primary key,
  data  jsonb not null
);

create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  user_id    uuid,
  user_name  text,
  action     text not null,
  detail     text
);

create index if not exists sales_date_idx on public.sales (date);
create index if not exists expenses_date_idx on public.expenses (date);
create index if not exists sessions_date_idx on public.sessions (date);

insert into public.settings (id, data)
values (1, '{"name":"My Snooker Club","sn":4,"pl":1,"open":11,"close":23,"rs":400,"rp":200,"cur":"₹"}'::jsonb)
on conflict (id) do nothing;

-- ---------- Helper functions ----------

create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active);
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and role = 'admin');
$$;

create or replace function public.club_today() returns date
language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

-- True until the first account exists (lets the app show the "create administrator" screen).
create or replace function public.needs_setup() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from auth.users);   -- looks at the accounts list itself, not at profiles
$$;

-- ---------- New accounts ----------
-- The first account becomes the active administrator. Every later account starts INACTIVE
-- (no access to any data) until an administrator activates it.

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

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Never allow the last active administrator to be removed, demoted or deactivated.
create or replace function public.protect_last_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and old.active
     and (tg_op = 'DELETE' or new.role <> 'admin' or not new.active)
     and not exists (select 1 from public.profiles where role = 'admin' and active and id <> old.id) then
    raise exception 'There must be at least one active administrator';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists profiles_protect_admin on public.profiles;
create trigger profiles_protect_admin before update or delete on public.profiles
  for each row execute function public.protect_last_admin();

-- ---------- Business rules enforced by triggers ----------

-- 1) Closed business days cannot be changed (until an administrator reopens the day).
create or replace function public.enforce_open_day() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('cuemanager.restoring', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if exists (select 1 from public.closes where date = old.date and status = 'closed') then
      raise exception 'Business day % is closed', old.date;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if exists (select 1 from public.closes where date = old.date and status = 'closed') then
      raise exception 'Business day % is closed', old.date;
    end if;
  end if;
  if exists (select 1 from public.closes where date = new.date and status = 'closed') then
    raise exception 'Business day % is closed', new.date;
  end if;
  return new;
end $$;

-- 2) The creator of a record can never be changed.
create or replace function public.keep_created_by() returns trigger
language plpgsql as $$
begin
  new.created_by := old.created_by;
  return new;
end $$;

-- 3) Each finished table session has exactly one linked table sale (created and kept up to date here,
--    so revenue is never counted twice and cannot drift from the session).
create or replace function public.sync_session_sale() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from public.sales where session_id = old.id;
    return old;
  end if;
  if coalesce(new.end_time, '') = '' then
    delete from public.sales where session_id = new.id;
  else
    insert into public.sales (id, date, category, description, amount, pm, pays, staff, session_id, created_by)
    values (
      'ses-' || new.id, new.date,
      case when left(new.table_id, 1) = 'S' then 'Snooker table sales' else 'Pool table sales' end,
      'Session ' || new.table_id || ' ' || new.start_time || chr(8211) || new.end_time,
      new.amount, new.pm, new.pays, new.staff, new.id, new.created_by
    )
    on conflict (id) do update set
      date = excluded.date, category = excluded.category, description = excluded.description,
      amount = excluded.amount, pm = excluded.pm, pays = excluded.pays, staff = excluded.staff;
  end if;
  return new;
end $$;

-- 4) Audit trail written by the server (cannot be edited from the web page).
create or replace function public.log_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare rec jsonb; uname text;
begin
  if coalesce(current_setting('cuemanager.restoring', true), '') = 'on' then return null; end if;
  if tg_op = 'DELETE' then rec := to_jsonb(old); else rec := to_jsonb(new); end if;
  select name into uname from public.profiles where id = auth.uid();
  insert into public.audit_log (user_id, user_name, action, detail)
  values (
    auth.uid(), coalesce(uname, 'system'),
    initcap(lower(tg_op)) || ' ' || tg_table_name,
    left(concat_ws(' ', rec ->> 'date', coalesce(rec ->> 'description', rec ->> 'table_id', rec ->> 'name', rec ->> 'email'),
                   rec ->> 'amount', rec ->> 'status', rec ->> 'role'), 300)
  );
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['sales', 'expenses', 'sessions'] loop
    execute format('drop trigger if exists %1$s_open_day on public.%1$s', t);
    execute format('create trigger %1$s_open_day before insert or update or delete on public.%1$s
                    for each row execute function public.enforce_open_day()', t);
    execute format('drop trigger if exists %1$s_keep_creator on public.%1$s', t);
    execute format('create trigger %1$s_keep_creator before update on public.%1$s
                    for each row execute function public.keep_created_by()', t);
  end loop;
  foreach t in array array['sales', 'expenses', 'sessions', 'closes', 'settings', 'profiles'] loop
    execute format('drop trigger if exists %1$s_audit on public.%1$s', t);
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$s
                    for each row execute function public.log_change()', t);
  end loop;
end $$;

drop trigger if exists sessions_sync_sale on public.sessions;
create trigger sessions_sync_sale after insert or update or delete on public.sessions
  for each row execute function public.sync_session_sale();

-- ---------- Row level security (who can do what) ----------

alter table public.profiles       enable row level security;
alter table public.settings       enable row level security;
alter table public.sales          enable row level security;
alter table public.expenses       enable row level security;
alter table public.sessions       enable row level security;
alter table public.closes         enable row level security;
alter table public.close_reports  enable row level security;
alter table public.drafts         enable row level security;
alter table public.audit_log      enable row level security;

-- profiles: you can read your own; administrators read and change everyone's
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update using (public.is_admin()) with check (public.is_admin());

-- settings: everyone active reads, administrators change
drop policy if exists settings_select on public.settings;
create policy settings_select on public.settings for select using (public.is_active());
drop policy if exists settings_update on public.settings;
create policy settings_update on public.settings for update using (public.is_admin()) with check (public.is_admin());

-- sales: staff add manual sales and edit their own from today; only administrators delete.
-- (Table sales come from sessions through the trigger, so staff cannot insert/change those.)
drop policy if exists sales_select on public.sales;
create policy sales_select on public.sales for select using (public.is_active());
drop policy if exists sales_insert on public.sales;
create policy sales_insert on public.sales for insert
  with check (public.is_active() and created_by = auth.uid() and session_id is null);
drop policy if exists sales_update on public.sales;
create policy sales_update on public.sales for update
  using (public.is_admin() or (public.is_active() and created_by = auth.uid() and date = public.club_today() and session_id is null))
  with check (public.is_admin() or (public.is_active() and session_id is null));
drop policy if exists sales_delete on public.sales;
create policy sales_delete on public.sales for delete using (public.is_admin());

-- expenses: same pattern
drop policy if exists expenses_select on public.expenses;
create policy expenses_select on public.expenses for select using (public.is_active());
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert
  with check (public.is_active() and created_by = auth.uid());
drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update
  using (public.is_admin() or (public.is_active() and created_by = auth.uid() and date = public.club_today()))
  with check (public.is_admin() or public.is_active());
drop policy if exists expenses_delete on public.expenses;
create policy expenses_delete on public.expenses for delete using (public.is_admin());

-- sessions: staff start sessions, stop ANY running session, and edit their own finished ones from today
drop policy if exists sessions_select on public.sessions;
create policy sessions_select on public.sessions for select using (public.is_active());
drop policy if exists sessions_insert on public.sessions;
create policy sessions_insert on public.sessions for insert
  with check (public.is_active() and created_by = auth.uid());
drop policy if exists sessions_update on public.sessions;
create policy sessions_update on public.sessions for update
  using (public.is_admin() or (public.is_active() and (
          coalesce(end_time, '') = ''
          or (created_by = auth.uid() and date = public.club_today()))))
  with check (public.is_admin() or public.is_active());
drop policy if exists sessions_delete on public.sessions;
create policy sessions_delete on public.sessions for delete using (public.is_admin());

-- closing: everyone active sees which days are closed; only administrators close/reopen and see reports
drop policy if exists closes_select on public.closes;
create policy closes_select on public.closes for select using (public.is_active());
drop policy if exists closes_admin on public.closes;
create policy closes_admin on public.closes for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists close_reports_admin on public.close_reports;
create policy close_reports_admin on public.close_reports for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists drafts_admin on public.drafts;
create policy drafts_admin on public.drafts for all using (public.is_admin()) with check (public.is_admin());

-- audit log: administrators read; nobody writes directly (triggers and log_event() do)
drop policy if exists audit_select on public.audit_log;
create policy audit_select on public.audit_log for select using (public.is_admin());

-- ---------- Functions the app calls ----------

-- Lets the app record events that are not table changes (sign-in, sign-out, backups).
create or replace function public.log_event(p_action text, p_detail text default '') returns void
language plpgsql security definer set search_path = public as $$
declare uname text;
begin
  if not public.is_active() then raise exception 'Not allowed'; end if;
  select name into uname from public.profiles where id = auth.uid();
  insert into public.audit_log (user_id, user_name, action, detail)
  values (auth.uid(), coalesce(uname, 'system'), left(p_action, 100), left(coalesce(p_detail, ''), 300));
end $$;

-- Replaces ALL business records with the contents of a backup (administrators only).
-- Used for restoring a backup and for importing data from the old browser-only version.
create or replace function public.restore_data(payload jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an administrator can restore data'; end if;
  perform set_config('cuemanager.restoring', 'on', true);   -- switches off the closed-day lock for this restore only

  delete from public.sessions      where true;
  delete from public.sales         where true;
  delete from public.expenses      where true;
  delete from public.close_reports where true;
  delete from public.drafts        where true;
  delete from public.closes        where true;

  insert into public.sessions      select * from jsonb_populate_recordset(null::public.sessions,      coalesce(payload -> 'sessions', '[]'::jsonb));
  insert into public.sales         select * from jsonb_populate_recordset(null::public.sales,         coalesce(payload -> 'sales', '[]'::jsonb));
  insert into public.expenses      select * from jsonb_populate_recordset(null::public.expenses,      coalesce(payload -> 'expenses', '[]'::jsonb));
  insert into public.closes        select * from jsonb_populate_recordset(null::public.closes,        coalesce(payload -> 'closes', '[]'::jsonb));
  insert into public.close_reports select * from jsonb_populate_recordset(null::public.close_reports, coalesce(payload -> 'close_reports', '[]'::jsonb));
  insert into public.drafts        select * from jsonb_populate_recordset(null::public.drafts,        coalesce(payload -> 'drafts', '[]'::jsonb));

  if payload ? 'settings' and jsonb_typeof(payload -> 'settings') = 'object' then
    update public.settings set data = payload -> 'settings' where id = 1;
  end if;

  insert into public.audit_log (user_id, user_name, action, detail)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'Data restored from backup',
          (select count(*) from public.sales) || ' sales, ' || (select count(*) from public.expenses) || ' expenses, '
          || (select count(*) from public.sessions) || ' sessions');
end $$;

revoke all on function public.restore_data(jsonb) from public, anon;
revoke all on function public.log_event(text, text) from public, anon;
grant execute on function public.restore_data(jsonb) to authenticated;
grant execute on function public.log_event(text, text) to authenticated;
grant execute on function public.needs_setup() to anon, authenticated;

-- ---------- Permissions for the web app (row level security above still decides which rows) ----------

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
