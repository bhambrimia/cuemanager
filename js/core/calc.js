/* Calculations: totals, durations, occupancy, peak hours, daily figures, cash reconciliation. */

const sumAmounts = (rows) => rows.reduce((total, r) => total + (+r.amt || 0), 0);
const inRange = (rows, from, to) => rows.filter((r) => r.date >= from && r.date <= to);
const inMonth = (rows, month) => rows.filter((r) => r.date.startsWith(month));
const onDate = (rows, date) => rows.filter((r) => r.date === date);

function money(n) {
  const rounded = Math.round(n);
  return (rounded < 0 ? '-' : '') + db.st.cur + Math.abs(rounded).toLocaleString('en-IN');
}

/** [['Rent', 45000], ...] totals per category, in the order of `categories`. */
const breakdown = (rows, categories) =>
  categories.map((cat) => [cat, sumAmounts(rows.filter((r) => r.cat === cat))]);

/* ---- Tables and sessions ---- */

const tableCount = () => +db.st.sn + +db.st.pl;
/** ['S1','S2',...,'P1',...] */
const tableIds = () => [
  ...Array.from({ length: +db.st.sn }, (_, i) => 'S' + (i + 1)),
  ...Array.from({ length: +db.st.pl }, (_, i) => 'P' + (i + 1)),
];
const tableLabel = (id) => (id[0] === 'S' ? 'Snooker ' : 'Pool ') + id.slice(1);
const referenceRate = (id) => (id[0] === 'S' ? db.st.rs : db.st.rp);

/** Playing time in hours. A running session counts up to now. */
function sessionHours(s) {
  const end = s.b || (s.date === today() ? nowTime() : s.a);
  return Math.max(0, toHours(end) - toHours(s.a));
}
const totalHours = (sessions) => sessions.reduce((t, s) => t + sessionHours(s), 0);

/* ---- Occupancy (actual playing time, never the amount charged) ---- */

/** Available table-hours per day for 'S' (snooker), 'P' (pool) or all tables when omitted. */
function capacityHours(type) {
  const tables = type === 'S' ? +db.st.sn : type === 'P' ? +db.st.pl : tableCount();
  return tables * (db.st.close - db.st.open);
}

/** Occupancy % on one date: occupied table-hours / available table-hours. */
function occupancy(date, type) {
  const capacity = capacityHours(type);
  const used = totalHours(onDate(db.ses, date).filter((s) => !type || s.t[0] === type));
  return capacity ? Math.min(100, (used / capacity) * 100) : 0;
}

/** Table-hours used in each clock hour (0–24) between two dates, for finding peak hours. */
function hourlyUsage(from, to) {
  const hours = {};
  for (let i = 0; i < 25; i++) hours[i] = 0;
  inRange(db.ses, from, to).forEach((s) => {
    const start = toHours(s.a);
    const end = start + sessionHours(s);
    for (let h = Math.floor(start); h < end; h++) hours[h] += Math.min(h + 1, end) - Math.max(h, start);
  });
  return hours;
}

/* ---- Date lists ---- */

/** The last n months as 'YYYY-MM', oldest first. */
const lastMonths = (n) =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - (n - 1 - i));
    return dateKey(d).slice(0, 7);
  });
const monthLabel = (m) => new Date(m + '-15').toLocaleString('en', { month: 'short', year: '2-digit' });

/** Every date from `from` to `to` inclusive (capped at 800 days). */
function daysBetween(from, to) {
  const list = [];
  for (let d = new Date(from + 'T00:00'); dateKey(d) <= to && list.length < 800; d.setDate(d.getDate() + 1)) {
    list.push(dateKey(d));
  }
  return list;
}

/* ---- Payments ---- */

/** A record's payments as [{ m: method, a: amount }]. Older records only have a single `pm`. */
const paymentsOf = (rec) => rec.pays || [{ m: rec.pm || 'Cash', a: rec.amt }];

function paymentTotals(rows) {
  const totals = { Cash: 0, UPI: 0, Card: 0 };
  rows.forEach((r) => paymentsOf(r).forEach((p) => (totals[p.m] = (totals[p.m] || 0) + +p.a)));
  return totals;
}

/* ---- Daily figures and cash reconciliation ---- */

/** Everything the closing screen, dashboard and review need for one business date. */
function dayFigures(date) {
  const sales = onDate(db.sales, date);
  const expenses = onDate(db.exp, date);
  const category = (name) => sumAmounts(sales.filter((s) => s.cat === name));
  const revenue = sumAmounts(sales);
  const spent = sumAmounts(expenses);
  return {
    date,
    sn: category(SALES_CATEGORIES[0]),
    pl: category(SALES_CATEGORIES[1]),
    bev: category(SALES_CATEGORIES[2]),
    oth: category(SALES_CATEGORIES[3]),
    rev: revenue,
    exp: spent,
    noi: revenue - spent,
    P: paymentTotals(sales), // collected by method
    X: paymentTotals(expenses), // paid out by method
    ec: breakdown(expenses, EXPENSE_CATEGORIES),
    oS: occupancy(date, 'S'),
    oP: occupancy(date, 'P'),
    o: occupancy(date),
    hrs: totalHours(onDate(db.ses, date)),
  };
}

/** Cash reconciliation: expected closing cash = opening + cash received - cash expenses paid. */
function cashInfo(date) {
  const fig = dayFigures(date);
  const draft = db.drafts[date] || {};
  const blank = (v) => v === '' || v == null;
  // Default opening balance = actual closing cash of the most recent earlier closed day.
  const prev = Object.keys(db.closes).filter((k) => k < date && db.closes[k].actual != null).sort().pop();
  const opening = +(blank(draft.opening) ? (prev ? db.closes[prev].actual : 0) : draft.opening);
  const expected = opening + fig.P.Cash - fig.X.Cash;
  const actual = blank(draft.actual) ? null : +draft.actual;
  return { fig, draft, opening, expected, actual, variance: actual == null ? null : actual - expected };
}
