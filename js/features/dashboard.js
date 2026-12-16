/* Dashboard: today's and this month's figures, occupancy, table performance, charts. */

views.dash = function dashboardView() {
  const t = today();
  const month = t.slice(0, 7);
  const lastMonth = lastMonths(2)[0];
  const fig = dayFigures(t);
  const monthSales = sumAmounts(inMonth(db.sales, month));
  const monthExpenses = sumAmounts(inMonth(db.exp, month));
  const occupiedNow = onDate(db.ses, t).filter((s) => !s.b).length;
  const hoursPerDay = db.st.close - db.st.open;
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);

  const tablePerformance = tableIds().map((id) => {
    const sessions = onDate(db.ses, t).filter((s) => s.t === id);
    const hours = totalHours(sessions);
    return `<tr><td>${tableLabel(id)}</td><td>${sessions.length}</td><td>${formatDuration(hours)}</td>
      <td class="r">${money(sumAmounts(sessions.filter((s) => s.b)))}</td>
      <td class="r">${percent(Math.min(100, (hours / hoursPerDay) * 100))}</td></tr>`;
  });
  const categoryComparison = SALES_CATEGORIES.map((cat) => {
    const of = (m) => sumAmounts(inMonth(db.sales, m).filter((s) => s.cat === cat));
    return `<tr><td>${cat}</td><td class="r">${money(of(month))}</td><td class="r">${money(of(lastMonth))}</td></tr>`;
  });

  return `<h1>Dashboard</h1>
    <div class="sub">${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
    ${pendingAccountsNotice()}
    ${backupReminder()}

    <div class="sec">Today</div>
    <div class="grid c3">
      ${card("Today's sales", money(fig.rev), '', 'hi')}
      ${card("Today's expenses", money(fig.exp))}
      ${card('Net operating income', netMoney(fig.noi), 'Sales − expenses')}
    </div>
    <div class="grid c3">
      ${card('Occupied tables', occupiedNow, 'right now')}
      ${card('Total tables', tableCount(), `${db.st.sn} snooker · ${db.st.pl} pool`)}
      ${card('Occupancy', percent(fig.o), 'occupied ÷ available table-hours')}
    </div>

    <div class="sec">This month</div>
    <div class="grid c3">
      ${card('Monthly sales', money(monthSales), '', 'hi')}
      ${card('Monthly expenses', money(monthExpenses))}
      ${card('Monthly net income', netMoney(monthSales - monthExpenses))}
    </div>
    <div class="grid c2">
      <div class="card"><h3>Daily sales vs expenses · last 30 days</h3>${trendChart(dateKey(thirtyDaysAgo), t)}</div>
      <div class="card"><h3>Monthly performance</h3>${monthlyChart()}</div>
    </div>

    <div class="sec">Today by category &amp; occupancy</div>
    <div class="grid c4">
      ${card('Snooker revenue', money(fig.sn))}
      ${card('Pool revenue', money(fig.pl))}
      ${card('Beverage revenue', money(fig.bev))}
      ${card('Other income', money(fig.oth))}
    </div>
    <div class="grid c3">
      ${card('Snooker occupancy', percent(fig.oS), `÷ ${capacityHours('S')} table-hours`)}
      ${card('Pool occupancy', percent(fig.oP), `÷ ${capacityHours('P')} table-hours`)}
      ${card('Overall occupancy', percent(fig.o), `÷ ${capacityHours()} table-hours`)}
    </div>
    <div class="grid c2">
      <div class="card"><h3>Table performance · today</h3>${table(['Table', 'Sessions', 'Hours', 'Revenue', 'Occ %'], tablePerformance)}</div>
      <div class="card"><h3>Revenue by category · this vs last month</h3>${table(['Category', 'This month', 'Last month'], categoryComparison)}</div>
    </div>`;
};
