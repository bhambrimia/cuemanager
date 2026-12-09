/* Shared UI pieces: view registry, notices, modal forms, confirmations, cards, tables and charts. */

/** Screens register themselves here: views.dash, views.sales, ... (see js/features/). */
const views = {};

/* ---- Notices and validation ---- */

/** Thrown to stop a form from saving after the user has been told why. */
class Abort extends Error {}

function toast(message) {
  const el = document.createElement('div');
  el.textContent = message;
  el.style.cssText =
    'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#0f3d2e;' +
    'border:1px solid #1fae6b;padding:10px 16px;border-radius:10px;z-index:50;max-width:90vw';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

/** Show a message and abort the current save. */
function reject(message) {
  toast(message);
  throw new Abort(message);
}

/* ---- Modals ---- */

const closeModal = () => ($('#modal').innerHTML = '');

/**
 * Open a form in a modal.
 * fields: [{ name, label, type: 'text'|'number'|'date'|'time'|'password'|'select', options?, optional? }]
 * values: initial values by field name.
 * onSave(values): may be async; call reject(message) to refuse the save and keep the form open.
 */
function openForm(title, fields, values, onSave) {
  const control = (f) =>
    f.type === 'select'
      ? `<select name="${f.name}">${f.options
          .map((o) => `<option ${o === values[f.name] ? 'selected' : ''}>${esc(o)}</option>`)
          .join('')}</select>`
      : `<input name="${f.name}" type="${f.type}" step="any" value="${esc(values[f.name] ?? '')}" ${
          f.optional ? '' : 'required'
        }>`;

  const modal = $('#modal');
  modal.innerHTML = `<div class="mod"><form>
    <h3 style="margin:0">${esc(title)}</h3>
    ${fields.map((f) => `<label>${f.label}</label>${control(f)}`).join('')}
    <div style="display:flex;gap:8px;margin-top:16px;justify-content:flex-end">
      <button type="button" onclick="closeModal()">Cancel</button>
      <button class="pr">Save</button>
    </div></form></div>`;

  modal.querySelector('form').onsubmit = async (event) => {
    event.preventDefault();
    const submitted = Object.fromEntries(new FormData(event.target));
    try {
      await onSave(submitted);
    } catch (err) {
      if (err instanceof Abort) return; // user already told; keep the form open
      throw err;
    }
    saveDatabase();
    closeModal();
    render();
  };
}

/** Yes/no confirmation in a modal (browser confirm() dialogs are blocked on hosted pages). */
function askConfirm(message, onConfirm) {
  $('#modal').innerHTML = `<div class="mod"><form onsubmit="return false"><p>${esc(message)}</p>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button type="button" onclick="closeModal()">Cancel</button>
      <button type="button" class="pr" id="confirm-yes">Confirm</button>
    </div></form></div>`;
  $('#confirm-yes').onclick = () => {
    closeModal();
    onConfirm();
  };
}

/* ---- HTML building blocks ---- */

/** Summary card. `variant` 'hi' highlights it. */
const card = (label, value, sub, variant) =>
  `<div class="card ${variant || ''}"><div class="k">${label}</div><div class="v">${value}</div><div class="s">${sub || ''}</div></div>`;

/** Table. Columns whose heading looks numeric are right-aligned. */
const table = (headings, rows) => `<div class="w"><table><tr>${headings
  .map((h) => `<th class="${/^[₹#]|Amount|Sales|Expense|Net|Rev|%/.test(h) ? 'r' : ''}">${h}</th>`)
  .join('')}</tr>${rows.join('') || '<tr><td colspan=9 class="s">No records</td></tr>'}</table></div>`;

/** Green for positive, red for negative money. */
const netMoney = (v) => `<span class="${v >= 0 ? 'pos' : 'neg'}">${money(v)}</span>`;

/* ---- Charts (Chart.js, loaded from a CDN in index.html) ---- */

if (window.Chart) {
  Chart.defaults.color = '#8f9b95';
  Chart.defaults.borderColor = '#2e373d';
  Chart.defaults.maintainAspectRatio = false;
}

let pendingCharts = []; // registered while a view builds its HTML...
let liveCharts = []; // ...and drawn by mountCharts() once the HTML is on the page

function chartBox(config) {
  const id = 'chart' + pendingCharts.length;
  pendingCharts.push({ id, config });
  return `<div class="ch"><canvas id="${id}"></canvas></div>`;
}
function mountCharts() {
  pendingCharts.forEach(({ id, config }) => {
    const el = document.getElementById(id);
    if (el) liveCharts.push(new Chart(el, config));
  });
  pendingCharts = [];
}
function destroyCharts() {
  liveCharts.forEach((c) => c.destroy());
  liveCharts = [];
  pendingCharts = [];
}

const moneyAxisOptions = () => ({
  responsive: true,
  maintainAspectRatio: false,
  scales: { y: { ticks: { callback: (v) => db.st.cur + (v >= 1000 ? v / 1000 + 'k' : v) } } },
  plugins: { legend: { position: 'bottom' } },
});

const donutChart = (labels, data) =>
  chartBox({
    type: 'doughnut',
    data: { labels, datasets: [{ data, backgroundColor: COLORS.palette, borderWidth: 0 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right' } } },
  });

/** Sales, expenses and net income for the last 6 months. */
function monthlyChart() {
  const months = lastMonths(6);
  const total = (rows, m) => sumAmounts(inMonth(rows, m));
  return chartBox({
    type: 'bar',
    data: {
      labels: months.map(monthLabel),
      datasets: [
        { label: 'Sales', data: months.map((m) => total(db.sales, m)), backgroundColor: COLORS.green },
        { label: 'Expenses', data: months.map((m) => total(db.exp, m)), backgroundColor: COLORS.red },
        { label: 'Net income', data: months.map((m) => total(db.sales, m) - total(db.exp, m)), backgroundColor: COLORS.gold },
      ],
    },
    options: moneyAxisOptions(),
  });
}

/** Daily sales and expenses between two dates. */
function trendChart(from, to) {
  const dates = daysBetween(from, to);
  const daily = (rows) => dates.map((d) => sumAmounts(onDate(rows, d)));
  return chartBox({
    type: 'line',
    data: {
      labels: dates.map((d) => d.slice(5)),
      datasets: [
        { label: 'Sales', data: daily(db.sales), borderColor: COLORS.green, backgroundColor: '#1fae6b22', fill: true, tension: 0.3, pointRadius: 0 },
        { label: 'Expenses', data: daily(db.exp), borderColor: COLORS.red, tension: 0.3, pointRadius: 0 },
      ],
    },
    options: moneyAxisOptions(),
  });
}
