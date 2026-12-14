/* Backup & restore (administrator only).

   A backup is one JSON file holding everything in `db`: records, closed days, audit log and user
   accounts (including password hashes, so the file must be kept private).
   Restoring replaces the current data, after a review screen, and keeps a safety copy so it can be undone. */

const BACKUP_FORMAT = 1;
const UNDO_KEY = 'cuemanager_before_restore';
let pendingRestore = null; // validated backup data waiting for the administrator's confirmation

/* ---- Creating a backup ---- */

const backupFileName = () => {
  const d = new Date();
  return `cuemanager-backup-${dateKey(d)}-${pad2(d.getHours())}${pad2(d.getMinutes())}.json`;
};

const backupText = () =>
  JSON.stringify({ app: 'CueManager', format: BACKUP_FORMAT, exportedAt: new Date().toISOString(), data: db }, null, 1);

function markBackupDone(how) {
  db.lastBackup = nowStamp();
  db.lastBackupAt = Date.now();
  if (CLOUD) Object.assign(db.st, { lastBackup: db.lastBackup, lastBackupAt: db.lastBackupAt }); // saved with the shared settings
  audit('Backup created', how);
  saveDatabase();
  render();
}

/** Save a file for the user: through the Claude page host when available, otherwise a normal browser download.
    Returns 'saved', 'declined' or 'unavailable'. */
async function saveFileForUser(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  if (window.claude && claude.use) {
    // Hosted inside Claude: downloads must go through the host.
    try {
      const downloads = await claude.use('downloads');
      if (!downloads) return 'unavailable';
      await downloads.save({ filename, data: blob });
      return 'saved';
    } catch (err) {
      return err && err.code === 'declined' ? 'declined' : 'unavailable';
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'saved';
}

async function downloadBackup() {
  if (!isAdmin()) return toast('Only an administrator can create backups.');
  const result = await saveFileForUser(backupFileName(), backupText());
  if (result === 'saved') markBackupDone('file download');
  else if (result === 'declined') toast('Backup cancelled.');
  else toast('Downloads are not available here. Use “Show backup text” and save it into a .json file.');
}

/** Fallback: show the backup as text to copy and paste into a file. */
function showBackupText() {
  if (!isAdmin()) return toast('Only an administrator can create backups.');
  $('#modal').innerHTML = `<div class="mod"><form onsubmit="return false" style="max-width:560px">
    <h3 style="margin:0 0 8px">Backup text</h3>
    <div class="s">Copy all of this and save it in a file ending in .json (for example in Notepad). Keep it private.</div>
    <textarea id="backup-text" readonly style="width:100%;height:220px;margin-top:10px;background:var(--p2);color:var(--tx);border:1px solid var(--ln);border-radius:8px;padding:8px;font:12px monospace"></textarea>
    <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end;flex-wrap:wrap">
      <button type="button" onclick="closeModal()">Close</button>
      <button type="button" id="copy-backup" class="pr">Copy</button>
    </div></form></div>`;
  const box = $('#backup-text');
  box.value = backupText();
  box.focus();
  box.select();
  $('#copy-backup').onclick = async () => {
    try {
      await navigator.clipboard.writeText(box.value);
      closeModal();
      markBackupDone('copied text');
      toast('Backup copied. Paste it into a .json file and keep it safe.');
    } catch (e) {
      box.select();
      toast('Could not copy automatically. The text is selected: copy it with Ctrl+C.');
    }
  };
}

/* ---- Restoring ---- */

/** Check that text is a CueManager backup. Returns { data, exportedAt } or { error }. */
function parseBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { error: 'That is not a valid backup (it could not be read).' };
  }
  const data = parsed && parsed.app === 'CueManager' ? parsed.data : null;
  if (!data) return { error: 'That file is not a CueManager backup.' };
  const complete =
    data.st &&
    ['sales', 'exp', 'ses'].every((k) => Array.isArray(data[k])) &&
    [...data.sales, ...data.exp, ...data.ses].every((r) => r && typeof r.date === 'string');
  if (!complete) return { error: 'The backup is incomplete or damaged.' };
  if (data.v > DATA_VERSION) return { error: 'This backup was made by a newer version of CueManager.' };
  return { data, exportedAt: parsed.exportedAt };
}

function restoreFromFile(input) {
  const file = input.files[0];
  input.value = ''; // allow choosing the same file again
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => reviewRestore(reader.result);
  reader.onerror = () => toast('Could not read that file.');
  reader.readAsText(file);
}

function openPasteRestore() {
  if (!isAdmin()) return toast('Only an administrator can restore data.');
  $('#modal').innerHTML = `<div class="mod"><form onsubmit="return false" style="max-width:560px">
    <h3 style="margin:0 0 8px">Restore from pasted text</h3>
    <textarea id="paste-backup" placeholder="Paste the full backup text here" style="width:100%;height:200px;background:var(--p2);color:var(--tx);border:1px solid var(--ln);border-radius:8px;padding:8px;font:12px monospace"></textarea>
    <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end">
      <button type="button" onclick="closeModal()">Cancel</button>
      <button type="button" class="pr" onclick="reviewRestore($('#paste-backup').value)">Review backup</button>
    </div></form></div>`;
}

/** Show what the backup contains and ask for confirmation. */
function reviewRestore(text) {
  if (!isAdmin()) return toast('Only an administrator can restore data.');
  const { data, exportedAt, error } = parseBackup(text);
  if (error) return toast(error);
  pendingRestore = data;

  const counts = (d) => [d.sales.length, d.exp.length, d.ses.length, Object.keys(d.closes || {}).length, (d.users || []).length];
  const labels = ['Sales', 'Expenses', 'Table sessions', 'Closed days', 'User accounts'];
  const inBackup = counts(data);
  const now = counts(db);
  const rows = labels.map((label, i) => `<tr><td>${label}</td><td class="r">${inBackup[i]}</td><td class="r">${now[i]}</td></tr>`);

  $('#modal').innerHTML = `<div class="mod"><form onsubmit="return false">
    <h3 style="margin:0 0 4px">Restore this backup?</h3>
    <div class="s">${esc(data.st.name || '')} · made ${exportedAt ? new Date(exportedAt).toLocaleString('en-IN') : 'on an unknown date'}</div>
    ${table(['Records', 'In backup', 'Now'], rows)}
    ${CLOUD
      ? '<div class="s" style="margin-top:10px">Records, closed days and settings are replaced. User accounts are managed in Supabase and are not changed.</div>'
      : `<label>What to restore</label>
    <select id="restore-mode">
      <option value="keep">Business data only – keep current users and audit log (recommended)</option>
      <option value="all">Everything – including user accounts from the backup</option>
    </select>`}
    <div class="s" style="margin-top:10px">This replaces your current records. A safety copy is kept so you can undo it.</div>
    <div style="display:flex;gap:8px;margin-top:16px;justify-content:flex-end">
      <button type="button" onclick="closeModal()">Cancel</button>
      <button type="button" class="pr" onclick="applyRestore(CLOUD ? 'keep' : $('#restore-mode').value)">Replace my data</button>
    </div></form></div>`;
}

/** Cloud mode: replace the shared records with the backup (the database does it in one step). */
async function cloudApplyRestore() {
  if (!isAdmin() || !pendingRestore) return;
  await cloudQueue; // let unsaved changes finish first
  if (!saveUndoCopy('restore')) return toast('Could not make a safety copy, so nothing was changed.');
  const data = pendingRestore;
  pendingRestore = null;
  try {
    await cloudRestore(data);
  } catch (err) {
    return toast(friendlyError(err));
  }
  closeModal();
  render();
  toast('Backup restored.');
}

function applyRestore(mode) {
  if (CLOUD) return cloudApplyRestore();
  if (!isAdmin() || !pendingRestore) return;
  if (!saveUndoCopy('restore')) return toast('Could not make a safety copy, so nothing was changed.');
  const incoming = migrateDatabase(JSON.parse(JSON.stringify(pendingRestore)));
  pendingRestore = null;
  incoming.closes = incoming.closes || {};
  incoming.drafts = incoming.drafts || {};
  incoming.audit = incoming.audit || [];
  if (mode === 'keep') {
    incoming.users = db.users;
    incoming.audit = db.audit;
  }
  incoming.lastBackup = db.lastBackup;
  incoming.lastBackupAt = db.lastBackupAt;
  db = incoming;
  audit('Data restored from backup', mode === 'keep' ? 'business data only' : 'everything');
  finishRestore('Backup restored.');
}

/* ---- Safety copy and undo ---- */

function saveUndoCopy(reason) {
  try {
    localStorage.setItem(UNDO_KEY, JSON.stringify({ at: nowStamp(), reason, data: db }));
    return true;
  } catch (e) {
    return false;
  }
}
function readUndoCopy() {
  try {
    return JSON.parse(localStorage.getItem(UNDO_KEY));
  } catch (e) {
    return null;
  }
}

function undoRestore() {
  if (!isAdmin()) return;
  const copy = readUndoCopy();
  if (!copy) return toast('Nothing to undo.');
  askConfirm(`Go back to the data saved before the ${copy.reason} (${copy.at})? Current data is kept as a new safety copy.`, async () => {
    if (CLOUD) {
      await cloudQueue;
      saveUndoCopy('undo');
      try {
        await cloudRestore(copy.data);
      } catch (err) {
        return toast(friendlyError(err));
      }
      render();
      return toast('Previous data restored.');
    }
    saveUndoCopy('undo');
    db = migrateDatabase(copy.data);
    audit('Restore undone', copy.at);
    finishRestore('Previous data restored.');
  });
}

/** After the data is replaced: keep the user signed in if their account still exists, then redraw. */
function finishRestore(message) {
  const id = currentUser && currentUser.id;
  currentUser = db.users.find((u) => u.id === id && u.active) || null;
  if (!currentUser) rememberSession(null);
  saveDatabase();
  closeModal();
  render();
  toast(message);
}

/* ---- Screens ---- */

function backupCard() {
  const undo = readUndoCopy();
  return `<div class="sec">Backup &amp; restore</div>
    <div class="card" style="max-width:560px">
      <div class="row">Last backup<b>${db.lastBackup ? esc(db.lastBackup) : 'never'}</b></div>
      <p class="s">A backup holds every record, the audit log and user accounts (including password hashes). Keep the file private. Make one regularly, and before restoring or resetting.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="pr" onclick="downloadBackup()">Download backup</button>
        <button onclick="showBackupText()">Show backup text</button>
        <button onclick="$('#restore-file').click()">Restore from file…</button>
        <button onclick="openPasteRestore()">Restore from pasted text…</button>
        ${undo ? `<button class="dg" onclick="undoRestore()">Undo: go back to data from before the ${esc(undo.reason)} (${esc(undo.at)})</button>` : ''}
      </div>
      <input id="restore-file" type="file" accept=".json,application/json" hidden onchange="restoreFromFile(this)">
    </div>`;
}

/** Banner on the dashboard when no backup exists or the last one is a week old. */
function backupReminder() {
  if (!isAdmin()) return '';
  const days = db.lastBackupAt ? Math.floor((Date.now() - db.lastBackupAt) / 864e5) : null;
  if (days !== null && days < 7) return '';
  const message = days === null ? 'You have not made a backup yet.' : `Your last backup was ${days} days ago.`;
  return `<div class="card" style="border-color:var(--au);margin-bottom:14px">💾 ${message}
    <button class="sm" onclick="goTo('settings')">Back up now</button></div>`;
}
