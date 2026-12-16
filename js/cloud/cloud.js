/* Cloud mode (Supabase): loading data into `db`, saving changes, refreshing, restoring.

   The rest of the app keeps working on the in-memory `db` object exactly as in local mode.
   After every change the app calls saveDatabase(), which in cloud mode calls cloudSync():
   it compares `db` with `cloudShadow` (what the server is known to hold) and sends only the
   rows that were added, changed or deleted. If the server refuses a change (permissions, closed day,
   no connection), the user is told and the data is reloaded from the server so the screen never
   shows something that was not saved.

   Security does NOT depend on this file: the database enforces roles and rules (supabase/schema.sql). */

let sb = null; // Supabase client
let cloudPhase = 'loading'; // 'loading' | 'auth' | 'ready' | 'error'
let cloudError = '';
let cloudAuthMode = 'signin'; // 'signin' | 'signup' (first-time setup is separate)
let cloudAuthNotice = ''; // message shown on the sign-in screen (e.g. "waiting for approval")
let cloudSetupSkipped = false; // the user said they already have an account
let cloudSetupNeeded = false; // true until the first administrator account exists
let cloudShadow = null; // snapshot of what the server holds (JSON strings per row)
let cloudQueue = Promise.resolve(); // saves run one after another
let cloudPending = 0; // saves not finished yet

/* ---- Mapping between app records and database columns ---- */

const CLOUD_TABLES = {
  sales: {
    table: 'sales',
    cols: { id: 'id', date: 'date', time: 'time', cat: 'category', desc: 'description', qty: 'qty', amt: 'amount',
            pm: 'pm', pays: 'pays', staff: 'staff', notes: 'notes', sid: 'session_id', by: 'created_by' },
  },
  exp: {
    table: 'expenses',
    cols: { id: 'id', date: 'date', cat: 'category', desc: 'description', amt: 'amount',
            pm: 'pm', pays: 'pays', staff: 'staff', notes: 'notes', by: 'created_by' },
  },
  ses: {
    table: 'sessions',
    cols: { id: 'id', t: 'table_id', date: 'date', a: 'start_time', b: 'end_time', amt: 'amount',
            pm: 'pm', pays: 'pays', cust: 'customer', staff: 'staff', notes: 'notes', by: 'created_by' },
  },
};
const NUMERIC_FIELDS = ['qty', 'amt'];
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v || '');

/** Table sales created from sessions are made by the database itself, so the app never sends them. */
const isSynced = (key) => (rec) => !(key === 'sales' && rec.sid);

/** App record -> database row. mode: 'insert' (adds creator), 'update'/'compare' (no creator), 'restore' (keeps creator if valid). */
function toRow(key, rec, mode) {
  const row = {};
  for (const [field, column] of Object.entries(CLOUD_TABLES[key].cols)) {
    if (field === 'by') {
      if (mode === 'insert') row[column] = currentUser.id;
      else if (mode === 'restore') row[column] = isUuid(rec.by) ? rec.by : null;
      continue;
    }
    const v = rec[field];
    if (NUMERIC_FIELDS.includes(field)) row[column] = v === '' || v === undefined || v === null ? null : +v;
    else row[column] = v === undefined ? null : v;
  }
  return row;
}

/** Database row -> app record. */
function fromRow(key, row) {
  const rec = {};
  for (const [field, column] of Object.entries(CLOUD_TABLES[key].cols)) {
    if (row[column] !== null && row[column] !== undefined) rec[field] = row[column];
  }
  if (key === 'ses' && rec.b === undefined) rec.b = ''; // a running session has an empty end time
  return rec;
}

/* ---- Helpers ---- */

/** Supabase returns { data, error }: return data or throw the error. */
function must(result) {
  if (result.error) throw result.error;
  return result.data;
}

function friendlyError(err) {
  console.error(err); // full details for troubleshooting (browser developer tools -> Console)
  const message = (err && err.message) || String(err);
  if (/is closed/i.test(message)) return 'That business day is closed. Ask an administrator to reopen it.';
  if (/row-level security|permission denied|not allowed/i.test(message)) return `Your account is not allowed to make that change. (${message})`;
  if (/at least one active administrator/i.test(message)) return 'There must be at least one active administrator.';
  if (/fetch|network|failed to|load failed/i.test(message)) return 'Could not reach the server. Your last change was not saved.';
  return 'Something went wrong: ' + message;
}

/** Every row of a table (the server returns at most 1000 rows per request). */
async function fetchAll(table, orderBy = 'id') {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await sb.from(table).select('*').order(orderBy).range(from, from + 999));
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}

function setCloudStatus(state) {
  const el = document.getElementById('cloud-status');
  if (!el) return;
  el.textContent = { saving: '☁ Saving…', saved: '☁ All changes saved', error: '☁ Not saved – check connection' }[state] || '';
}

/* ---- Loading ---- */

async function cloudLoadAll() {
  const admin = currentUser.role === 'admin';
  const [settings, sales, exp, ses, closes] = await Promise.all([
    sb.from('settings').select('data').eq('id', 1).maybeSingle().then(must),
    fetchAll('sales'), fetchAll('expenses'), fetchAll('sessions'), fetchAll('closes', 'date'),
  ]);
  let reports = [], drafts = [], profiles = [], logRows = [];
  if (admin) {
    [reports, drafts, profiles, logRows] = await Promise.all([
      fetchAll('close_reports', 'date'), fetchAll('drafts', 'date'), fetchAll('profiles', 'name'),
      sb.from('audit_log').select('*').order('id', { ascending: false }).limit(200).then(must),
    ]);
  }

  const closeMap = {};
  closes.forEach((c) => (closeMap[c.date] = { status: c.status }));
  reports.forEach((r) => (closeMap[r.date] = { ...r.data, status: (closeMap[r.date] || r.data).status }));
  const draftMap = {};
  drafts.forEach((d) => (draftMap[d.date] = d.data));

  db = {
    v: DATA_VERSION,
    st: settings ? settings.data : { name: 'My Snooker Club', sn: 4, pl: 1, open: 11, close: 23, rs: 400, rp: 200, cur: '₹' },
    sales: sales.map((r) => fromRow('sales', r)),
    exp: exp.map((r) => fromRow('exp', r)),
    ses: ses.map((r) => fromRow('ses', r)),
    closes: closeMap,
    drafts: draftMap,
    users: admin
      ? profiles.map((p) => ({ id: p.id, name: p.name, user: p.email, role: p.role, active: p.active }))
      : [currentUser],
    audit: logRows.map((a) => ({ t: new Date(a.at).toLocaleString('en-IN'), u: a.user_name, a: a.action, d: a.detail })),
  };
  db.lastBackup = db.st.lastBackup; // the last backup time is stored with the shared settings
  db.lastBackupAt = db.st.lastBackupAt;
  cloudShadow = cloudSnapshot();
}

/** Re-read my own account (role or status may have changed), then reload everything. */
async function cloudReload() {
  const profile = must(await sb.from('profiles').select('*').eq('id', currentUser.id).maybeSingle());
  if (!profile || !profile.active) return cloudForceSignOut('Your account is no longer active.');
  currentUser = { id: profile.id, name: profile.name, user: profile.email, role: profile.role, active: true };
  await cloudLoadAll();
}

/* ---- Saving ---- */

/** What the server is believed to hold right now, as comparable JSON strings. */
function cloudSnapshot() {
  const snap = { sales: {}, exp: {}, ses: {}, st: JSON.stringify(db.st), closes: {}, drafts: {} };
  Object.keys(CLOUD_TABLES).forEach((key) =>
    db[key].filter(isSynced(key)).forEach((rec) => (snap[key][rec.id] = JSON.stringify(toRow(key, rec, 'update')))));
  Object.entries(db.closes).forEach(([d, c]) => (snap.closes[d] = JSON.stringify(c)));
  Object.entries(db.drafts).forEach(([d, c]) => (snap.drafts[d] = JSON.stringify(c)));
  return snap;
}

/** Send everything that differs from the server's copy. */
async function cloudFlush() {
  if (!db || !currentUser) return;
  const admin = currentUser.role === 'admin';

  for (const key of Object.keys(CLOUD_TABLES)) {
    const { table } = CLOUD_TABLES[key];
    const known = cloudShadow[key];
    const current = new Map(db[key].filter(isSynced(key)).map((r) => [r.id, r]));

    for (const id of Object.keys(known)) {
      if (current.has(id)) continue;
      must(await sb.from(table).delete().eq('id', id));
      delete known[id];
    }
    for (const [id, rec] of current) {
      const json = JSON.stringify(toRow(key, rec, 'update'));
      if (!(id in known)) {
        must(await sb.from(table).insert(toRow(key, rec, 'insert')));
        rec.by = currentUser.id;
        known[id] = json;
      } else if (known[id] !== json) {
        must(await sb.from(table).update(toRow(key, rec, 'update')).eq('id', id));
        known[id] = json;
      }
    }
  }

  if (!admin) return; // only administrators change settings, closings and drafts
  const stJson = JSON.stringify(db.st);
  if (stJson !== cloudShadow.st) {
    must(await sb.from('settings').update({ data: db.st }).eq('id', 1));
    cloudShadow.st = stJson;
  }
  for (const [date, close] of Object.entries(db.closes)) {
    const json = JSON.stringify(close);
    if (json === cloudShadow.closes[date]) continue;
    must(await sb.from('closes').upsert({ date, status: close.status }, { onConflict: 'date' }));
    must(await sb.from('close_reports').upsert({ date, data: close }, { onConflict: 'date' }));
    cloudShadow.closes[date] = json;
  }
  for (const [date, draft] of Object.entries(db.drafts)) {
    const json = JSON.stringify(draft);
    if (json === cloudShadow.drafts[date]) continue;
    must(await sb.from('drafts').upsert({ date, data: draft }, { onConflict: 'date' }));
    cloudShadow.drafts[date] = json;
  }
}

/** Queue a save. On failure: tell the user and reload the server's data so the screen is truthful. */
function cloudSync() {
  if (!db || !currentUser) return;
  cloudPending++;
  setCloudStatus('saving');
  cloudQueue = cloudQueue
    .then(cloudFlush)
    .then(() => {
      cloudPending--;
      setCloudStatus(cloudPending ? 'saving' : 'saved');
    })
    .catch(async (err) => {
      cloudPending--;
      toast(friendlyError(err));
      setCloudStatus('error');
      try {
        await cloudReload();
        render();
      } catch (e) {
        /* still offline: keep what is on screen */
      }
    });
}

/* ---- Restoring a backup into the shared database ---- */

/** Backup data (app shape) -> the arrays the restore_data() database function expects. */
function cloudRestorePayload(data) {
  const rows = (key, list) => list.filter(isSynced(key)).map((r) => toRow(key, r, 'restore'));
  const closes = Object.entries(data.closes || {});
  return {
    sales: rows('sales', data.sales),
    expenses: rows('exp', data.exp),
    sessions: rows('ses', data.ses),
    closes: closes.map(([date, c]) => ({ date, status: c.status || 'closed' })),
    close_reports: closes.filter(([, c]) => c.snap).map(([date, c]) => ({ date, data: c })),
    drafts: Object.entries(data.drafts || {}).map(([date, d]) => ({ date, data: d })),
    settings: data.st,
  };
}

async function cloudRestore(data) {
  must(await sb.rpc('restore_data', { payload: cloudRestorePayload(data) }));
  await cloudLoadAll();
}
