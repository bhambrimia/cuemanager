/* Daily Closing: revenue/expense summary, payment collections, cash reconciliation, close/reopen, history. */

views.close = function closingView() {
  const date = filters.closingDate;
  const cash = cashInfo(date);
  const fig = cash.fig;
  const close = db.closes[date];
  const isClosed = close && close.status === 'closed';
  const disabled = isClosed ? 'disabled' : '';
  const paymentsReconcile = Math.abs(fig.P.Cash + fig.P.UPI + fig.P.Card - fig.rev) < 0.01;
  const beveragePurchases = (fig.ec.find(([cat]) => cat === 'Beverage purchases') || [0, 0])[1];
  const numberInput = (field, value) =>
    `<input type="number" step="any" ${disabled} value="${value ?? ''}" onchange="saveClosingDraft('${field}',this.value)">`;

  const historyRows = Object.keys(db.closes).sort().reverse().map((d) => {
    const c = db.closes[d];
    const snap = c.snap || {};
    return `<tr><td>${d}</td><td class="r">${money(snap.rev || 0)}</td><td class="r">${money(snap.exp || 0)}</td>
      <td class="r">${netMoney(snap.noi || 0)}</td><td>${c.variance == null ? '–' : money(c.variance)}</td>
      <td>${c.status === 'closed' ? '🔒 Closed' : 'Reopened'}${c.hist && c.hist.length ? ` (${c.hist.length} prior)` : ''}</td>
      <td><button class="sm" onclick="filters.closingDate='${d}';render()">View</button></td></tr>`;
  });

  const statusBanner = !close ? '' : `<div class="card" style="margin-bottom:14px;border-color:${isClosed ? 'var(--g)' : 'var(--au)'}">${
    isClosed
      ? `🔒 Closed ${close.at} – records for this date are locked.`
      : `Reopened ${close.reopened} – reason: ${esc(close.reason)}`
  }</div>`;

  return `<div class="bar">
      <div><h1>Daily Closing</h1><div class="sub">Review, reconcile and close the business day</div></div>
      <div style="display:flex;gap:8px">
        <input class="f" type="date" value="${date}" onchange="filters.closingDate=this.value;render()">
        ${isClosed
          ? `<button class="dg" onclick="reopenBusinessDay('${date}')">Reopen day</button>`
          : `<button class="pr" onclick="openCloseReview('${date}')">Close business day</button>`}
      </div></div>
    ${statusBanner}
    <div class="grid c4">
      ${card('Snooker revenue', money(fig.sn))}
      ${card('Pool revenue', money(fig.pl))}
      ${card('Total table revenue', money(fig.sn + fig.pl), '', 'hi')}
      ${card('Beverage revenue', money(fig.bev))}
    </div>
    <div class="grid c4">
      ${card('Other income', money(fig.oth))}
      ${card('Gross revenue', money(fig.rev), '', 'hi')}
      ${card('Total expenses', money(fig.exp))}
      ${card('Net operating income', netMoney(fig.noi), 'Before excluded taxes, financing costs and non-operating items')}
    </div>
    <div class="grid c2">
      <div class="card"><h3>Expenses by category</h3>
        ${table(['Category', 'Amount'], fig.ec.filter(([, amt]) => amt).map(([cat, amt]) => `<tr><td>${cat}</td><td class="r">${money(amt)}</td></tr>`))}
        <div class="row">Beverage purchase costs<b>${money(beveragePurchases)}</b></div>
        <div class="row">Other operating expenses<b>${money(fig.exp - beveragePurchases)}</b></div></div>
      <div class="card"><h3>Payment collection summary</h3>
        ${table(['Method', 'Collected', 'Paid out'], PAYMENT_METHODS.map((m) => `<tr><td>${m}</td><td class="r">${money(fig.P[m])}</td><td class="r">${money(fig.X[m])}</td></tr>`))}
        <div class="s ${paymentsReconcile ? 'pos' : 'neg'}">${paymentsReconcile ? '✓ Payment breakdown reconciles with recorded sales' : '✗ Payments differ from sales total'}</div></div>
    </div>
    <div class="grid c2">
      <div class="card"><h3>Cash reconciliation</h3>
        <label>Opening cash balance</label>${numberInput('opening', cash.opening)}
        <div class="row">Cash received<b>${money(fig.P.Cash)}</b></div>
        <div class="row">Cash expenses paid<b>${money(fig.X.Cash)}</b></div>
        <div class="row">Expected closing cash<b>${money(cash.expected)}</b></div>
        <label>Actual closing cash</label>${numberInput('actual', cash.actual)}
        <div class="row">Variance<b class="${cash.variance != null && Math.abs(cash.variance) >= 1 ? 'neg' : ''}">${cash.variance == null ? '–' : money(cash.variance)}</b></div>
        <label>Explanation for any difference</label>
        <input ${disabled} value="${esc(cash.draft.expl || '')}" onchange="saveClosingDraft('expl',this.value)"></div>
      <div class="card"><h3>Occupancy</h3>
        <div class="row">Snooker<b>${percent(fig.oS)}</b></div>
        <div class="row">Pool<b>${percent(fig.oP)}</b></div>
        <div class="row">Overall<b>${percent(fig.o)}</b></div>
        <div class="row">Occupied hours<b>${formatDuration(fig.hrs)} of ${capacityHours()}h</b></div></div>
    </div>
    <div class="sec">Closing history</div>
    <div class="card">${table(['Date', 'Revenue', 'Expenses', 'Net', 'Variance', 'Status', ''], historyRows)}</div>`;
};

/** Cash inputs are saved as drafts for the date until the day is closed. */
function saveClosingDraft(field, value) {
  const date = filters.closingDate;
  db.drafts[date] = db.drafts[date] || {};
  db.drafts[date][field] = field === 'expl' ? value : value === '' ? '' : +value;
  saveDatabase();
  render();
}

/** Review screen shown before closing. */
function openCloseReview(date) {
  const cash = cashInfo(date);
  const fig = cash.fig;
  const close = db.closes[date];
  if (close && close.status === 'closed') return toast('This day is already closed.');
  const running = onDate(db.ses, date).filter((s) => !s.b).length;
  if (running) return toast(`Complete ${running} running session(s) before closing.`);

  const line = (label, value) => `<div class="row">${label}<b>${value}</b></div>`;
  const needsExplanation = cash.variance != null && Math.abs(cash.variance) >= 1 && !cash.draft.expl;
  $('#modal').innerHTML = `<div class="mod"><form onsubmit="return false">
    <h3 style="margin:0 0 8px">Review · ${date}</h3>
    ${line('Snooker / Pool', `${money(fig.sn)} / ${money(fig.pl)}`)}
    ${line('Beverages / Other', `${money(fig.bev)} / ${money(fig.oth)}`)}
    ${line('Gross revenue', money(fig.rev))}
    ${line('Expenses', money(fig.exp))}
    ${line('Net operating income', money(fig.noi))}
    ${line('Cash / UPI / Card', `${money(fig.P.Cash)} / ${money(fig.P.UPI)} / ${money(fig.P.Card)}`)}
    ${line('Occupancy S / P / All', `${percent(fig.oS)} / ${percent(fig.oP)} / ${percent(fig.o)}`)}
    ${line('Expected cash', money(cash.expected))}
    ${line('Actual cash', cash.actual == null ? 'not entered' : money(cash.actual))}
    ${line('Variance', cash.variance == null ? '–' : money(cash.variance))}
    ${needsExplanation ? '<div class="neg s">Add an explanation for the cash difference.</div>' : ''}
    <div style="display:flex;gap:8px;margin-top:16px;justify-content:flex-end">
      <button type="button" onclick="closeModal()">Cancel</button>
      <button type="button" class="pr" onclick="closeBusinessDay('${date}')">Confirm &amp; close day</button>
    </div></form></div>`;
}

function closeBusinessDay(date) {
  const cash = cashInfo(date);
  closeModal();
  if (cash.actual == null) return toast('Enter the actual closing cash first');
  const previous = db.closes[date] || {};
  db.closes[date] = {
    status: 'closed',
    at: nowStamp(),
    opening: cash.opening,
    expected: cash.expected,
    actual: cash.actual,
    variance: cash.variance,
    expl: cash.draft.expl || '',
    snap: cash.fig, // the day's figures as they were at closing
    hist: previous.hist || [],
  };
  audit('Closed day', date);
  saveDatabase();
  render();
}

/** Reopening needs a reason; the earlier closing report is kept in the history. */
function reopenBusinessDay(date) {
  if (!isAdmin()) return toast('Only an administrator can reopen a day.');
  openForm('Reopen ' + date, [{ name: 'reason', label: 'Reason for reopening', type: 'text' }], {}, (values) => {
    const close = db.closes[date];
    close.hist.push({ at: close.at, snap: close.snap, variance: close.variance });
    close.status = 'reopened';
    close.reopened = nowStamp();
    close.reason = values.reason;
    audit('Reopened day', `${date} – ${values.reason}`);
  });
}
