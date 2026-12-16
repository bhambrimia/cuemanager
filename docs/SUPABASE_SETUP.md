# Setting up the shared database (Supabase)

This turns CueManager from "data in one browser" into a shared system: the owner and staff sign in from any phone or computer and see the same records. Plan about 30 minutes. No coding is needed, only copy and paste.

> **Read this first**
> - The Supabase mode needs the app to be hosted on a normal web address (GitHub Pages, Netlify, etc.). It cannot run inside the Claude preview page, which blocks outside connections. The Claude preview stays in local mode.
> - The database rules in `supabase/schema.sql` could not be run against a real database while this was built. The app's cloud code was tested against a simulated server only. **Do the "Verify your project" checks below before putting real money records in.**

## 1. Create the project
1. Sign up at https://supabase.com and click **New project**.
2. Name it `cuemanager`. Choose a strong **database password** (save it in a password manager) and the region closest to you (for India: **Mumbai, ap-south-1**).
3. Wait about two minutes for it to finish creating.

## 2. Create the tables and rules
1. In the project, open **SQL Editor → New query**.
2. Open `supabase/schema.sql` from this repository, copy **all** of it, paste it in, and click **Run**.
3. You should see "Success. No rows returned". If you see an error, copy the message and the line it names and ask for help. Do not continue with a half-created schema (running the file again is safe).

## 3. Sign-in settings
Open **Authentication** in the left menu.
- **Sign In / Up (or Providers) → Email**: keep Email enabled.
  - **Confirm email**: switch this **off** if staff will use email addresses they do not check often. Leave it on if everyone has real inboxes.
  - **Allow new users to sign up**: keep this **on** (the app uses it to create staff accounts). New accounts start **inactive**, so a stranger who signs up gets no access until an administrator activates them. If you prefer, turn sign-ups off after creating all accounts and add people later under **Authentication → Users → Add user**, then activate them on the app's Users page.
- **URL Configuration**: set **Site URL** to the address where you host the app, and add the same address under **Redirect URLs** (needed for "Send reset email").

## 4. Connect the app
1. Open **Project Settings → API**.
2. Copy the **Project URL** and the **anon / public** key.
3. Paste them into `js/supabase-config.js`:
   ```js
   window.CUEMANAGER_CONFIG = {
     supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
     supabaseAnonKey: 'YOUR-ANON-KEY',
   };
   ```
   The anon key is meant to be visible in the web page. **Never** paste the `service_role` key anywhere in this project.

## 5. Put the app online
Upload the repository (see the git steps you already have), then host it:
- **GitHub Pages**: repository **Settings → Pages → Deploy from a branch → main / root**. The repository must be public on the free plan. That is fine: the anon key is public by design and the data is protected by the database rules, not by hiding the code.
- **Netlify / Cloudflare Pages** also work, including from a private repository: connect the repository, leave the build command empty and the publish folder as the root.

## 6. First sign-in
1. Open your hosted address. You will see **Create administrator**. Enter the owner's name, email and password.
2. **People can also sign up themselves:** the sign-in screen has a **Create an account** link. A new account has no access to any data until an administrator approves it: the dashboard shows "accounts waiting for approval" and the Users page has an **Approve** button. (This needs **Allow new users to sign up** to be on in Supabase.)
3. Or add staff directly on the **Users** page (name, email, temporary password, role). They sign in with that email and can change their password from the **Password** menu item. If someone forgets theirs, use **Send reset email**.

## 7. Bring in your existing data (optional)
In the old browser-only version (or the Claude preview): **Settings → Download backup**. In the cloud version, signed in as the administrator: **Settings → Restore from file** and choose that file. Records, closed days and settings are copied in. The first restore replaces what is in the shared database.

## 8. Verify your project (do this before real use)
Use two browsers (or a normal and a private window): one signed in as the administrator, one as a staff user.

| # | Check | Expected |
|---|---|---|
| 1 | Staff adds a beverage sale | Appears for the administrator after at most 30 seconds |
| 2 | Staff starts a table session, then stops it and types the amount | Administrator sees one table sale for it, not two |
| 3 | Staff tries to edit or delete a record made yesterday or by someone else | Refused |
| 4 | Administrator closes today (Closing page) | Staff can no longer add or change records dated today; they see "closed" |
| 5 | Administrator reopens the day | Staff can add records again |
| 6 | Staff opens the Reports, Closing, Users or Settings page | Not available |
| 7 | Create an account from the sign-up screen with a new email and sign in with it | "Account not active yet", and no data visible |
| 8 | Administrator tries to disable the only administrator account | Refused |
| 9 | Administrator downloads a backup, changes a record, restores the backup | The change is undone, and the Undo button brings it back |
| 10 | Administrator opens Settings → audit log | Shows who added, changed and deleted records, with times |

If any check fails, stop and ask for help before using real data. Checks 3, 4, 6, 7 and 8 test the database rules themselves.

## Good to know
- **Free plan:** Supabase pauses free projects after a week without activity (they can be restored from the dashboard) and does not include scheduled backups. A real club should use the paid plan, which includes daily backups, **and** keep downloading backups from the app's Settings page.
- **What staff can see:** the database lets signed-in staff read all sales, expense and session records (the Sales and Expenses pages need them). The app hides reports and closing details from staff, and the database hides closing reports, cash drafts, the audit log and other users' accounts from them.
- **Date rules** use India time (`Asia/Kolkata`). If you operate elsewhere, change `club_today()` in `supabase/schema.sql`.
- **Speed and size:** the app loads all records when you sign in, which is fine for years of one club's records. If it ever becomes slow, ask for a version that loads only recent months.
- **Updates from other people** appear within about 30 seconds, or straight away after you save something.

## Troubleshooting
- **"Your account is not allowed to make that change" (or "permission denied for table …") when signing in:** the database roles are missing permission on the tables. In **SQL Editor** run `supabase/fix_permissions.sql` (it is safe to run more than once), then sign in again. The message now ends with the database's own wording in brackets; send that if the problem continues.
- **"Your account is not active yet":** an administrator must activate you on the Users page. If you are the first person and see this, open **Table Editor → profiles** in Supabase and check that your row exists and `active` is ticked; if the row is missing, the trigger in `schema.sql` did not run and the file should be run again.
- **"Could not load the Supabase library":** the page could not reach `cdn.jsdelivr.net`. Check the internet connection or a blocking extension.
- **The sign-in page shows "First-time setup" although an administrator exists** (for example in a private/incognito window): run `supabase/fix_setup_check.sql` in the SQL Editor. It also shows your accounts, so you can confirm that only people you know are active and only the owner is an administrator. The setup screen also has an "Already have an account? Sign in" link.
- **Locked out because no administrator exists** (for example the first account was created in the Supabase dashboard before `schema.sql` was run): in the SQL Editor run
  `insert into public.profiles (id, email, name, role, active) select id, email, split_part(email,'@',1), 'admin', true from auth.users where email = 'YOUR EMAIL' on conflict (id) do update set role = 'admin', active = true;`
