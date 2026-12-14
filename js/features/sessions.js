/* Tables screen: live table cards, session list, occupancy metrics, and session forms.

   Billing is manual: staff type the final amount for every session. The hourly rate is shown as
   reference only and never used to calculate a bill. */

views.tables = function tablesView() {
  const t = today();
  const selected = filters.tablesDate;
  const sessions = onDate(db.ses, selected).sort((a, b) => (a.a < b.a ? -1 : 1));
  const usage = hourlyUsage(dateKey(new Date(Date.now() - 29 * 864e5)), t); // last 30 days
  const busiest = Math.max(...Object.values(usage));
  const peakHours = Object.keys(usage)
    .filter((h) => busiest > 0 && usage[h] === busiest)
    .map((h) => `${hourLabel(+h)}–${hourLabel(+h + 1)}`)
    .join(', ');

  const tableCard = (id) => {
    const todaySessions = onDate(db.ses, t).filter((s) => s.t === id).sort((a, b) => (a.a < b.a ? -1 : 1));
    const running = todaySessions.find((s) => !s.b);
    const last = running || todaySessions[todaySessions.length - 1];
    return `<div class="card tb ${running ? 'occ' : ''}">
      <div style="display:flex;justify-content:space-between"><b style="font-size:17px">Table ${id}</b>
        <span class="badge">${running ? 'Occupied' : 'Available'}</span></div>
      <div class="s">${id[0] === 'S' ? 'Snooker' : 'Pool'} · ${money(referenceRate(id))}/hr (reference)</div>
      <div class="row">Start<b>${last ? last.a : '–'}</b></div>
      <div class="row">End<b>${last ? last.b || 'Playing' : '–'}</b></div>
      <div class="row">Duration<b>${last ? formatDuration(sessionHours(last)) : '–'}</b></div>
      <div class="row">Revenue today<b>${money(sumAmounts(todaySessions))}</b></div>
      <div style="margin-top:10px">${
        running
          ? `<button class="pr sm" onclick="stopSession('${running.id}')">Stop session</button>`
          : `<button class="sm" onclick="startSession('${id}')">Start session</button>`
      }</div></div>`;
  };

  const sessionRow = (s) => `<tr><td>${s.t}</td><td>${s.a}</td>
    <td>${s.b || '<span class="gold">Playing</span>'}</td><td>${formatDuration(sessionHours(s))}</td>
    <td class="r">${s.b ? money(s.amt) : '–'}</td>
    <td class="r"><button class="sm" onclick="openSessionForm('${s.id}')">Edit</button>
      <button class="sm dg" onclick="deleteSession('${s.id}')">Del</button></td></tr>`;

  const clockHours = Object.keys(usage).slice(+db.st.open, +db.st.close);
  const peakChart = chartBox({
    type: 'bar',
    data: {
      labels: clockHours.map((h) => hourLabel(+h)),
      datasets: [{ label: 'Table-hours', data: clockHours.map((h) => Math.round(usage[h])), backgroundColor: COLORS.green }],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
  });

  return `<div class="bar">
      <div><h1>Table Occupancy</h1><div class="sub">Live status for today · enter or edit sessions below</div></div>
      <button class="pr" onclick="openSessionForm()">+ Add session</button></div>
    <div class="tg">${tableIds().map(tableCard).join('')}</div>
    <div class="bar"><div class="sec" style="margin:0">Sessions &amp; metrics</div>
      <input type="date" class="f" value="${selected}" onchange="filters.tablesDate=this.value;render()"></div>
    <div class="grid c4">
      ${card('Daily occupancy', percent(occupancy(selected)), `Snooker ${percent(occupancy(selected, 'S'))} · Pool ${percent(occupancy(selected, 'P'))}`)}
      ${card('Avg usage / table', formatDuration(tableCount() ? totalHours(sessions) / tableCount() : 0), 'hours per table')}
      ${card('Sessions', sessions.length, 'Revenue ' + money(sumAmounts(sessions)))}
      ${card('Peak hours (30d)', `<span style="font-size:17px">${peakHours || '–'}</span>`, 'busiest time of day')}
    </div>
    <div class="grid c2">
      <div class="card"><h3>Sessions · ${selected}</h3>${table(['Table', 'Start', 'End', 'Duration', 'Revenue', ''], sessions.map(sessionRow))}</div>
      <div class="card"><h3>Table-hours by hour of day · last 30 days</h3>${peakChart}</div>
    </div>`;
};

/** A session's sale appears in the sales totals automatically; keep exactly one linked sale per finished session. */
function syncSessionSale(data, session) {
  data.sales = data.sales.filter((s) => s.sid !== session.id);
  if (!session.b) return; // still running: no sale yet
  data.sales.push({
    id: 'ses-' + session.id, // same id the database uses for the sale it creates from this session
    date: session.date,
    cat: session.t[0] === 'S' ? SALES_CATEGORIES[0] : SALES_CATEGORIES[1],
    amt: session.amt,
    pm: session.pm || 'Cash',
    pays: session.pays,
    staff: session.staff,
    desc: `Session ${session.t} ${session.a}–${session.b}`,
    sid: session.id,
    by: session.by,
  });
}

function startSession(tableId) {
  if (isLocked(today())) return;
  db.ses.push({ id: newId(), t: tableId, date: today(), a: nowTime(), b: '', amt: 0, pm: 'Cash' });
  audit('Started session', tableId);
  saveDatabase();
  render();
}

/** Stopping asks for the final amount: the form opens with the end time set to now. */
const stopSession = (id) => openSessionForm(id, { b: nowTime() });

/** Add (no id) or edit a session. Leave the end time blank for a session still in progress. */
function openSessionForm(id, prefill) {
  const record = id ? db.ses.find((s) => s.id === id) : null;
  // Staff may stop any running session, but only edit finished ones that they created today.
  if (record && !(canEdit(record) || !record.b)) return toast('Only an administrator can edit this session.');
  if (record && isLocked(record.date)) return;

  const fields = [
    { name: 't', label: 'Table', type: 'select', options: tableIds() },
    { name: 'date', label: 'Date', type: 'date' },
    { name: 'a', label: 'Start time', type: 'time' },
    { name: 'b', label: 'End time (blank = still playing)', type: 'time', optional: true },
    { name: 'amt', label: `Final amount charged (${db.st.cur}) – entered manually`, type: 'number', optional: true },
    ...PAYMENT_FIELDS,
    { name: 'cust', label: 'Customer name', type: 'text', optional: true },
    { name: 'staff', label: 'Staff member', type: 'text', optional: true },
    { name: 'notes', label: 'Notes / discounts', type: 'text', optional: true },
  ];
  const initial = { date: filters.tablesDate, pm: 'Cash', a: nowTime(), ...withSplitValues(record), ...prefill };

  openForm(record ? 'Edit session' : 'Add session', fields, initial, (values) => {
    if (isLocked(values.date)) throw new Abort();
    if (values.b && toHours(values.b) <= toHours(values.a)) reject('End time must be after start time');

    const session = stripSplitFields({ ...values });
    if (values.b) {
      session.pays = buildPayments(values); // amount must be entered once the session has ended
      session.amt = +values.amt;
      session.pm = paymentLabel(session.pays);
    } else {
      session.amt = 0;
      session.pays = null;
    }

    let saved = record;
    if (record) {
      Object.assign(record, session);
      audit('Edited session', `${record.t} ${record.date}`);
    } else {
      saved = { id: newId(), ...session };
      db.ses.push(saved);
      audit('Added session', `${saved.t} ${saved.date}`);
    }
    syncSessionSale(db, saved);
  });
}

function deleteSession(id) {
  if (!isAdmin()) return toast('Only an administrator can delete sessions.');
  const session = db.ses.find((s) => s.id === id);
  if (isLocked(session.date)) return;
  askConfirm('Delete this session and its linked sale? It stays in the audit log.', () => {
    db.ses = db.ses.filter((s) => s.id !== id);
    db.sales = db.sales.filter((s) => s.sid !== id);
    audit('Deleted session', `${session.t} ${session.date} ${money(session.amt)}`);
    saveDatabase();
    render();
  });
}
