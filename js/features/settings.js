/* Settings screen (administrator only): business details, tables, hours, reference rates, audit log. */

views.settings = function settingsView() {
  const st = db.st;
  const input = (key, label, type = 'number') =>
    `<label>${label}</label><input name="${key}" type="${type}" step="any" value="${esc(st[key])}">`;

  const auditRows = db.audit.slice(0, 30).map(
    (a) => `<tr><td>${a.t}</td><td>${esc(a.u || '–')}</td><td>${esc(a.a)}</td><td>${esc(a.d)}</td></tr>`,
  );

  return `<h1>Settings</h1><div class="sub">Business configuration</div>
    <form class="card" style="max-width:560px" onsubmit="saveSettings(event)">
      ${input('name', 'Business name', 'text')}
      <div class="grid c2" style="margin:0">
        ${input('sn', 'Snooker tables')}${input('pl', 'Pool tables')}
        ${input('open', 'Opening hour (0–24)')}${input('close', 'Closing hour (0–24)')}
        ${input('rs', 'Snooker rate / hour')}${input('rp', 'Pool rate / hour')}
      </div>
      ${input('cur', 'Currency symbol', 'text')}
      <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap">
        <button class="pr">Save settings</button>
        ${CLOUD ? '' : `<button type="button" class="dg" onclick="askConfirm('Replace all business data with fresh sample data? A safety copy is kept so you can undo, but download a backup first if unsure.', resetSampleData)">Reset sample data</button>`}
      </div>
    </form>
    <div class="card" style="margin-top:16px;max-width:560px;border-color:var(--au)">
      <b class="gold">${CLOUD ? 'Shared cloud database' : 'Local-only storage'}</b>
      ${CLOUD ? '<div class="s">Records are stored in your Supabase database and shared by everyone who signs in. Permissions, the closed-day lock and the audit log are enforced by the database. Billing is manual: rates are reference only and each session keeps the amount staff entered.</div>' : ''}
      <div class="s" ${CLOUD ? 'hidden' : ''}>Records live in this browser only. Billing is manual: rates are reference only and each session keeps the amount staff entered. Logins are checked in this browser only, so they stop casual misuse but are not real security; backups and a central cloud database are still needed for real multi-device use.</div>
    </div>
    ${backupCard()}
    <div class="sec">Audit log (latest 30)</div>
    ${table(['When', 'User', 'Action', 'Details'], auditRows)}`;
};

function saveSettings(event) {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.target));
  ['sn', 'pl', 'open', 'close', 'rs', 'rp'].forEach((k) => (values[k] = +values[k]));
  if (values.close <= values.open || values.sn + values.pl < 1) return toast('Check operating hours and table counts.');
  db.st = { ...db.st, ...values }; // keep extra fields such as the last backup time
  audit('Settings changed', values.name);
  saveDatabase();
  render();
  toast('Settings saved');
}
