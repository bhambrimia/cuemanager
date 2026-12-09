/* Sales and Expenses screens: the shared ledger view and the add/edit/delete forms. */

const LEDGERS = {
  sales: {
    title: 'Daily Sales', addLabel: 'Add sale', categories: SALES_CATEGORIES,
    filter: 'salesDate', rows: () => db.sales,
  },
  exp: {
    title: 'Expense Management', addLabel: 'Add expense', categories: EXPENSE_CATEGORIES,
    filter: 'expenseMonth', rows: () => db.exp,
  },
};

views.sales = () => ledgerView('sales');
views.exp = () => ledgerView('exp');

/** Sales: one day at a time with a category breakdown. Expenses: one month with today/week/month totals. */
function ledgerView(kind) {
  const cfg = LEDGERS[kind];
  const isSales = kind === 'sales';
  const selected = filters[cfg.filter];
  const all = cfg.rows();
  const rows = (isSales ? onDate(all, selected) : inMonth(all, selected)).sort((a, b) => (a.date < b.date ? 1 : -1));
  const t = today();
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7)); // Monday

  const summaryCards = isSales
    ? card('Total for ' + selected, money(sumAmounts(rows)), rows.length + ' entries', 'hi') +
      breakdown(rows, cfg.categories).map(([cat, amt]) => card(cat, money(amt))).join('')
    : card('Today', money(sumAmounts(onDate(all, t))), '', 'hi') +
      card('This week', money(sumAmounts(inRange(all, dateKey(weekStart), t))), 'since Monday') +
      card('This month', money(sumAmounts(inMonth(all, t.slice(0, 7)))));

  const expenseBreakdown = isSales
    ? ''
    : `<div class="grid c2">
        <div class="card"><h3>Category totals · ${selected}</h3>${table(
          ['Category', 'Amount'],
          breakdown(rows, cfg.categories).map(([cat, amt]) => `<tr><td>${cat}</td><td class="r">${money(amt)}</td></tr>`),
        )}</div>
        <div class="card"><h3>Month total</h3><div class="v">${money(sumAmounts(rows))}</div></div>
      </div>`;

  const rowHtml = (r) => `<tr>
      <td>${r.date}</td><td>${r.cat}</td><td>${esc(r.desc)}</td><td>${r.pm}</td>
      <td class="r">${money(r.amt)}</td>
      <td class="r">${
        r.sid
          ? '<span class="s">via Tables</span>' // table sales are edited from the Tables screen
          : `<button class="sm" onclick="openEntryForm('${kind}','${r.id}')">Edit</button>
             <button class="sm dg" onclick="deleteEntry('${kind}','${r.id}')">Del</button>`
      }</td></tr>`;

  return `<div class="bar">
      <div><h1>${cfg.title}</h1><div class="sub">${isSales ? 'Daily totals and category breakdown' : 'Daily, weekly and monthly totals'}</div></div>
      <div style="display:flex;gap:8px">
        <input class="f" type="${isSales ? 'date' : 'month'}" value="${selected}" onchange="filters.${cfg.filter}=this.value;render()">
        <button class="pr" onclick="openEntryForm('${kind}')">+ ${cfg.addLabel}</button>
      </div></div>
    <div class="grid ${isSales ? 'c4' : 'c3'}">${summaryCards}</div>
    ${expenseBreakdown}
    <div class="card"><h3>${isSales ? 'Sales on ' + selected : 'Expenses in ' + selected}</h3>${table(
      ['Date', 'Category', 'Description', 'Payment', 'Amount', ''],
      rows.map(rowHtml),
    )}</div>`;
}

/** Add (no id) or edit a manual sale or expense. */
function openEntryForm(kind, id) {
  const isSales = kind === 'sales';
  const rows = isSales ? db.sales : db.exp;
  const record = id ? rows.find((r) => r.id === id) : null;
  if (record && !canEdit(record)) return toast('Only an administrator can edit this record.');
  if (record && isLocked(record.date)) return;

  const fields = [
    { name: 'date', label: 'Date', type: 'date' },
    ...(isSales
      ? [
          { name: 'time', label: 'Time', type: 'time', optional: true },
          { name: 'cat', label: 'Category', type: 'select', options: MANUAL_SALE_CATEGORIES },
          { name: 'desc', label: 'Product / description', type: 'text' },
          { name: 'qty', label: 'Quantity', type: 'number', optional: true },
        ]
      : [
          { name: 'cat', label: 'Category', type: 'select', options: EXPENSE_CATEGORIES },
          { name: 'desc', label: 'Description', type: 'text' },
        ]),
    { name: 'amt', label: `Amount (${db.st.cur})`, type: 'number' },
    ...PAYMENT_FIELDS,
    { name: 'staff', label: 'Staff / recorded by', type: 'text', optional: true },
    { name: 'notes', label: 'Notes', type: 'text', optional: true },
  ];
  const initial = {
    date: isSales ? filters.salesDate : today(),
    time: nowTime(),
    pm: 'Cash',
    qty: 1,
    ...withSplitValues(record),
  };

  openForm((record ? 'Edit ' : 'Add ') + (isSales ? 'sale' : 'expense'), fields, initial, (values) => {
    if (isLocked(values.date)) throw new Abort();
    const entry = { ...values, amt: +values.amt, pays: buildPayments(values) };
    stripSplitFields(entry);
    entry.pm = paymentLabel(entry.pays);
    if (entry.qty) entry.qty = +entry.qty;

    if (record) {
      audit('Edited ' + kind, `${record.desc} ${money(record.amt)} → ${money(entry.amt)}`);
      Object.assign(record, entry);
    } else {
      rows.push({ id: newId(), ...entry });
      audit('Added ' + kind, `${entry.desc} ${money(entry.amt)}`);
    }
  });
}

function deleteEntry(kind, id) {
  if (!isAdmin()) return toast('Only an administrator can delete records.');
  const record = db[kind].find((r) => r.id === id);
  if (isLocked(record.date)) return;
  askConfirm(`Delete “${record.desc}”? It stays in the audit log.`, () => {
    db[kind] = db[kind].filter((r) => r.id !== id);
    audit('Deleted ' + kind, `${record.desc} ${money(record.amt)} on ${record.date}`);
    saveDatabase();
    render();
  });
}
