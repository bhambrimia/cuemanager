/* Application state, saving/loading, migration, audit log and day locking.

   Stored data shape (one JSON document in localStorage):
   {
     v, st: { name, sn, pl, open, close, rs, rp, cur },   // settings: snooker/pool tables, hours, reference rates
     sales: [{ id, date, time, cat, desc, qty, amt, pm, pays, staff, notes, sid?, by }],
     exp:   [{ id, date, cat, desc, amt, pm, pays, staff, notes, by }],
     ses:   [{ id, t, date, a, b, amt, pm, pays, cust, staff, notes, by }],  // a/b = start/end 'HH:MM'
     users: [{ id, name, user, role, salt, hash, active }],
     closes: { 'YYYY-MM-DD': { status, snap, opening, expected, actual, variance, expl, hist } },
     drafts: { 'YYYY-MM-DD': { opening, actual, expl } },
     audit: [{ t, u, a, d }],
     lastBackup, lastBackupAt                                      // text and timestamp of the last backup
   }
   `sid` on a sale links it to the table session that produced it. */

let db = null; // the data above
let currentUser = null; // logged-in user record, or null
let page = 'dash'; // current page id

/* Date/month pickers on the different screens. */
const filters = {
  salesDate: today(),
  expenseMonth: today().slice(0, 7),
  tablesDate: today(),
  reportFrom: today().slice(0, 8) + '01',
  reportTo: today(),
  closingDate: today(),
};

function loadDatabase() {
  let data = null;
  try {
    data = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch (e) {
    /* unreadable or blocked storage: fall through to sample data */
  }
  if (!data || !data.st) data = buildSampleData();
  db = migrateDatabase(data);
  saveDatabase();
}

/* Upgrades data saved by the first version of the app (before manual billing and closing). */
function migrateDatabase(data) {
  if (!data.v) {
    data.v = DATA_VERSION;
    Object.assign(data.st, { sn: 4, pl: 1, rs: 400, rp: 200 });
    data.closes = {};
    data.drafts = {};
    data.audit = [];
    const renamed = {
      'Snooker table charges': SALES_CATEGORIES[0],
      'Pool table charges': SALES_CATEGORIES[1],
      'Food and beverages': SALES_CATEGORIES[2],
    };
    data.sales.forEach((s) => (s.cat = renamed[s.cat] || s.cat));
  }
  data.users = data.users || [];
  return data;
}

function saveDatabase() {
  if (!db) return;
  // Remember who created each new record.
  db.sales.concat(db.exp, db.ses).forEach((rec) => {
    if (!rec.by && currentUser) rec.by = currentUser.id;
  });
  if (CLOUD) return cloudSync(); // cloud mode: send the changes to Supabase
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (e) {
    /* storage full or blocked: the app keeps working for this session only */
  }
}

/* The signed-in user lasts for the browser tab (sessionStorage), not forever. */
function restoreSession() {
  try {
    const id = sessionStorage.getItem('cm_user');
    currentUser = db.users.find((u) => u.id === id && u.active) || null;
  } catch (e) {
    currentUser = null;
  }
}
function rememberSession(userId) {
  try {
    if (userId) sessionStorage.setItem('cm_user', userId);
    else sessionStorage.removeItem('cm_user');
  } catch (e) {
    /* ignore */
  }
}

/* Audit log: newest first, capped at 300 entries. */
function audit(action, detail) {
  if (CLOUD) {
    // The database logs data changes itself; only sign-in/out and backups are reported from here.
    if (!CLOUD_CLIENT_EVENTS.includes(action)) return;
    sb.rpc('log_event', { p_action: action, p_detail: detail || '' }).then(() => {}, () => {});
  }
  db.audit.unshift({ t: nowStamp(), u: currentUser ? currentUser.name : '–', a: action, d: detail });
  db.audit = db.audit.slice(0, 300);
}

/* A closed business day cannot be changed until it is reopened. Returns true (and tells the user) if locked. */
function isLocked(date) {
  const close = db.closes[date];
  if (close && close.status === 'closed') {
    toast(`Business day ${date} is closed. Reopen it in Closing to change records.`);
    return true;
  }
  return false;
}
