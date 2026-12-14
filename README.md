# CueManager

Snooker & pool club management prototype for an Indian club (currency ₹): sales, expenses, table sessions with manual billing and split payments, occupancy, daily closing with cash reconciliation, reports, and login with admin/staff roles.

## Run
Open `index.html` in a browser, or host the folder (for example with GitHub Pages). Charts load Chart.js from a CDN, so an internet connection is needed.
For a single-file build: `python tools/bundle.py` writes `dist/cuemanager.html`.

## Structure
```
index.html                  page skeleton; loads the scripts in order
css/styles.css              theme and responsive layout
js/core/
  utils.js                  dates, times, formatting, HTML escaping, ids
  config.js                 categories, payment methods, pages, colours
  state.js                  the `db` object, load/save, migration, audit log, closed-day lock
  calc.js                   totals, occupancy, peak hours, daily figures, cash reconciliation
  sample-data.js            demo data generator and "reset sample data"
  ui.js                     modals/forms, toasts, cards, tables, chart helpers
js/features/
  payments.js               single and split payment handling
  entries.js                Sales and Expenses screens + forms
  sessions.js               Tables screen, session forms, session -> sale link
  dashboard.js  reports.js  closing.js  settings.js  users.js
  backup.js                 backup file download/copy, restore with review + undo, backup reminder
  auth.js                   login, roles, permissions
js/supabase-config.js       Supabase URL/key (blank = local mode)
js/cloud/
  cloud.js                  cloud mode: load, change-tracking save, refresh, restore
  cloud-auth.js             cloud mode: sign-in, accounts, user administration
js/app.js                   navigation, render loop, start-up (loaded last)
supabase/schema.sql         database tables, security rules, triggers (run once in Supabase)
docs/SUPABASE_SETUP.md      step-by-step cloud setup and verification checklist
tests/e2e.py                browser test of local mode (Playwright)
tests/e2e_cloud.py          browser test of cloud mode against a simulated Supabase (tests/mock-supabase.js)
tools/bundle.py             builds a single HTML file
```
Scripts are plain (non-module) files sharing globals because the page uses inline `onclick` handlers. Load order is set in `index.html`. The shape of the stored data is documented at the top of `js/core/state.js`.

## Business rules built in
- **Manual billing:** staff enter the final amount for every session. Hourly rates are reference only and never calculate a bill.
- **No double counting:** a finished session creates exactly one linked table sale. Manual sales are limited to beverage and other income.
- **Occupancy** uses actual playing time against fixed capacity (snooker tables × hours, pool tables × hours, all tables × hours).
- **Closed days are locked.** Reopening needs a reason, and earlier closing reports are kept in the history.
- **Backup & restore** (Settings): download a JSON backup, restore it after a review screen, undo the last restore or reset. The dashboard reminds the administrator when no backup exists or the last one is over 7 days old.
- **Audit log** records who added, edited or deleted records, closed or reopened days, and changed users.

## Roles
| | Admin | Staff |
|---|---|---|
| Pages | all | Tables, Sales, Expenses |
| Edit | any record | own records created today (and stop any running session) |
| Delete, close/reopen day, reports, settings, users | yes | no |

## Two modes
- **Local mode** (default, `js/supabase-config.js` blank): data lives in this browser only. Good for trying the app.
- **Cloud mode** (Supabase URL and key filled in): shared database, real sign-in with email and password, roles and rules enforced on the server (closed-day lock, staff limits, audit log written by the database). Follow `docs/SUPABASE_SETUP.md`. It must be hosted on a normal web address.

## Important limits (local mode)
- Data lives in the browser's localStorage (key `cuemanager_v1`): local to one browser and one address, not shared between devices.
- Login and roles run in the browser only. They deter casual misuse but are **not real security**; the stored data can be read or changed by anyone with access to the device. A production version needs a server, a central database, authentication and backups.
- Not built yet: Excel/PDF export, marking tables as unavailable so capacity isn't overstated.

## Test
```
pip install playwright && playwright install chromium
python tests/e2e.py          # local mode
python tests/e2e_cloud.py    # cloud mode (simulated Supabase; does not test the real SQL rules)
```
