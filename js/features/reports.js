/* Reports screen: totals for a chosen date range, category and payment breakdowns, occupancy, table performance. */

views.reports = function reportsView() {
  const from = filters.reportFrom;
  const to = filters.reportTo;
  const sales = inRange(db.sales, from, to);
  const expenses = inRange(db.exp, from, to);
  const sessions = inRange(db.ses, from, to);
  const dates = daysBetween(from, to);
  const months = lastMonths(6);
  const monthsInRange = [...new Set(dates.map((d) => d.slice(0, 7)))];
  const payments = paymentTotals(sales);
  const totalSales = sumAmounts(sales);
  const totalExpenses = sumAmounts(expenses);
  const hoursPerDay = db.st.close - db.st.open;

  const moneyRow = (label, salesTotal, expenseTotal) =>
    `<tr><td>${label}</td><td class="r">${money(salesTotal)}</td><td class="r">${money(expenseTotal)}</td><td class="r">${netMoney(salesTotal - expenseTotal)}</td></tr>`;

  const monthOnMonth = months.map((m, i) => {
    const current = sumAmounts(inMonth(db.sales, m));
    const previous = i ? sumAmounts(inMonth(db.sales, months[i - 1])) : 0;
    const change = i && previous
      ? (current >= previous ? '▲ ' : '▼ ') + percent(Math.abs(((current - previous) / previous) * 100))
      : '–';
    const spent = sumAmounts(inMonth(db.exp, m));
    return `<tr><td>${monthLabel(m)}</td><td class="r">${money(current)}</td>
      <td class="r ${current >= previous ? 'pos' : 'neg'}">${change}</td>
      <td class="r">${money(spent)}</td><td class="r">${netMoney(current - spent)}</td></tr>`;
  });
  const monthlySummary = monthsInRange.map((m) =>
    moneyRow(monthLabel(m), sumAmounts(inRange(inMonth(db.sales, m), from, to)), sumAmounts(inRange(inMonth(db.exp, m), from, to))));
  const dailySummary = dates.slice().reverse().map((d) =>
    moneyRow(d, sumAmounts(onDate(db.sales, d)), sumAmounts(onDate(db.exp, d))));

  const rangeCapacity = (type) => capacityHours(type) * dates.length;
  const rangeHours = (type) => totalHours(sessions.filter((s) => !type || s.t[0] === type));
  const occupancyRows = [['Snooker', 'S'], ['Pool', 'P'], ['Overall', '']].map(([label, type]) => {
    const cap = rangeCapacity(type);
    return `<tr><td>${label}</td><td>${formatDuration(rangeHours(type))}</td><td>${cap}h</td>
      <td class="r">${percent(cap ? Math.min(100, (rangeHours(type) / cap) * 100) : 0)}</td></tr>`;
  });
  const tableRows = tableIds().map((id) => {
    const own = sessions.filter((s) => s.t === id);
    return `<tr><td>${tableLabel(id)}</td><td>${own.length}</td><td>${formatDuration(totalHours(own))}</td>
      <td class="r">${money(sumAmounts(own.filter((s) => s.b)))}</td>
      <td class="r">${percent(Math.min(100, (totalHours(own) / (hoursPerDay * dates.length)) * 100))}</td></tr>`;
  });

  return `<div class="bar">
      <div><h1>Financial Reports</h1><div class="sub">Filter by date range</div></div>
      <div style="display:flex;gap:8px;align-items:center">
        <input type="date" class="f" value="${from}" onchange="filters.reportFrom=this.value;render()"> to
        <input type="date" class="f" value="${to}" onchange="filters.reportTo=this.value;render()">
      </div></div>
    <div class="grid c3">
      ${card('Sales', money(totalSales), sales.length + ' transactions', 'hi')}
      ${card('Expenses', money(totalExpenses), expenses.length + ' entries')}
      ${card('Net operating income', netMoney(totalSales - totalExpenses), 'Margin ' + percent(totalSales ? ((totalSales - totalExpenses) / totalSales) * 100 : 0))}
    </div>
    <div class="grid c2">
      <div class="card"><h3>Sales by category</h3>${donutChart(SALES_CATEGORIES, breakdown(sales, SALES_CATEGORIES).map((r) => r[1]))}</div>
      <div class="card"><h3>Expenses by category</h3>${donutChart(EXPENSE_CATEGORIES, breakdown(expenses, EXPENSE_CATEGORIES).map((r) => r[1]))}</div>
    </div>
    <div class="grid c2">
      <div class="card"><h3>Daily sales &amp; expenses</h3>${trendChart(from, to)}</div>
      <div class="card"><h3>Month-on-month comparison</h3>${table(['Month', 'Sales', 'MoM %', 'Expenses', 'Net'], monthOnMonth)}</div>
    </div>
    <div class="grid c2">
      <div class="card"><h3>Monthly summary (range)</h3>${table(['Month', 'Sales', 'Expenses', 'Net'], monthlySummary)}</div>
      <div class="card"><h3>Daily summary (range)</h3>${table(['Date', 'Sales', 'Expenses', 'Net'], dailySummary)}</div>
    </div>

    <div class="sec">Payments, occupancy &amp; tables (selected range)</div>
    <div class="grid c2">
      <div class="card"><h3>Collections by payment method</h3>${table(['Method', 'Amount'],
        PAYMENT_METHODS.map((m) => `<tr><td>${m}</td><td class="r">${money(payments[m])}</td></tr>`))}</div>
      <div class="card"><h3>Occupancy report</h3>${table(['Type', 'Hours', 'Capacity', 'Occ %'], occupancyRows)}</div>
    </div>
    <div class="card"><h3>Individual table performance</h3>${table(['Table', 'Sessions', 'Hours', 'Revenue', 'Occ %'], tableRows)}</div>`;
};
