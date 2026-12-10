/* Demo data: about 80 days of sessions, beverage sales and expenses so the screens look realistic. */

/** Small repeatable random generator, so the demo data is the same every time. */
function makeRng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function buildSampleData() {
  const rng = makeRng(7);
  const randInt = (a, b) => Math.floor(a + rng() * (b - a + 1));
  const pick = (list) => list[randInt(0, list.length - 1)];

  const data = {
    v: DATA_VERSION,
    st: { name: 'Baize & Co. Snooker Club', sn: 4, pl: 1, open: 11, close: 23, rs: 400, rp: 200, cur: '₹' },
    sales: [], exp: [], ses: [], users: [], closes: {}, drafts: {}, audit: [],
  };
  const now = new Date();
  const nowHour = now.getHours() + now.getMinutes() / 60;

  const addSession = (table, date, start, end) => {
    const rate = table[0] === 'S' ? data.st.rs : data.st.rp;
    const session = {
      id: newId(), t: table, date, a: toClock(start), b: toClock(end),
      amt: Math.round((end - start) * rate), pm: pick(PAYMENT_METHODS),
    };
    data.ses.push(session);
    syncSessionSale(data, session);
  };
  const addSale = (date, cat, amt, desc) =>
    data.sales.push({ id: newId(), date, cat, amt, pm: pick(PAYMENT_METHODS), desc });
  const addExpense = (date, cat, amt, desc) =>
    data.exp.push({ id: newId(), date, cat, amt, pm: pick(PAYMENT_METHODS), desc });

  for (let daysAgo = 80; daysAgo >= 0; daysAgo--) {
    const day = new Date(now);
    day.setDate(now.getDate() - daysAgo);
    const date = dateKey(day);
    const weekend = [0, 5, 6].includes(day.getDay());
    const isToday = daysAgo === 0;

    // Table sessions (today: only ones that have already finished)
    for (let i = 0, n = randInt(weekend ? 8 : 5, weekend ? 12 : 7); i < n; i++) {
      const snooker = rng() < 0.8;
      const table = (snooker ? 'S' : 'P') + randInt(1, snooker ? 4 : 1);
      const start = randInt(12, 21) + (rng() < 0.5 ? 0.5 : 0);
      const end = Math.min(start + pick([1, 1, 1.5, 2, 2.5, 3]), data.st.close);
      if (isToday && end > nowHour - 0.8) continue;
      addSession(table, date, start, end);
    }

    // Beverage and other income
    for (let i = 0; i < randInt(3, 6); i++) {
      if (isToday && i > 1) break;
      addSale(date, 'Beverage sales', randInt(2, 18) * 50,
        pick(['Snacks & chai', 'Cold drinks', 'Sandwiches', 'Tea & coffee', 'Meals']));
    }
    if (rng() < 0.3) {
      addSale(date, 'Other income', randInt(2, 8) * 100, pick(['Cue hire', 'Coaching fee', 'Tournament entry']));
    }

    // Expenses: monthly bills plus occasional extras
    const dayOfMonth = day.getDate();
    if (dayOfMonth === 1) {
      addExpense(date, 'Rent', 45000, 'Monthly rent');
      addExpense(date, 'Salaries', 62000, 'Staff salaries');
    }
    if (dayOfMonth === 5) {
      addExpense(date, 'Electricity', randInt(17, 24) * 1000, 'Electricity bill');
      addExpense(date, 'Internet', 1180, 'Broadband');
    }
    if (dayOfMonth === 12) addExpense(date, 'Marketing', randInt(2, 6) * 1000, 'Social media ads');
    if (rng() < 0.2) addExpense(date, 'Supplies', randInt(5, 30) * 100, 'Chalk, cloth, cleaning');
    if (rng() < 0.08) addExpense(date, 'Maintenance', randInt(5, 25) * 100, 'Cloth / cue tip repair');
    if (rng() < 0.06) addExpense(date, 'Other expenses', randInt(2, 10) * 100, 'Miscellaneous');
  }

  // Two sessions running right now
  const started = toClock(Math.max(0, nowHour - 0.7));
  data.ses.push(
    { id: newId(), t: 'S2', date: today(), a: started, b: '', amt: 0, pm: 'Cash' },
    { id: newId(), t: 'P1', date: today(), a: started, b: '', amt: 0, pm: 'UPI' },
  );
  return data;
}

/** Replace business data with fresh demo data, keeping user accounts and the audit log. */
function resetSampleData() {
  saveUndoCopy('reset');
  const { users, audit: log, lastBackup, lastBackupAt } = db;
  db = buildSampleData();
  db.users = users;
  db.audit = log;
  db.lastBackup = lastBackup;
  db.lastBackupAt = lastBackupAt;
  audit('Sample data reset', '');
  saveDatabase();
  render();
}
