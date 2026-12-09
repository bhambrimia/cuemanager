/* Small helpers for the DOM, dates, times and text formatting.
   Nothing here depends on application data. */

const $ = (selector) => document.querySelector(selector);
const pad2 = (n) => String(n).padStart(2, '0');

/** Escape user-entered text before putting it into an HTML template. */
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Date -> 'YYYY-MM-DD' in local time (the format used for every stored date). */
const dateKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const today = () => dateKey(new Date());

/** Current time as 'HH:MM'. */
const nowTime = () => {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** 'HH:MM' -> decimal hours (e.g. '13:30' -> 13.5). */
const toHours = (time) => {
  const [h, m] = time.split(':');
  return +h + m / 60;
};

/** Decimal hours -> 'HH:MM'. */
const toClock = (hours) => `${pad2(Math.floor(hours))}:${pad2(Math.round((hours % 1) * 60))}`;

const hourLabel = (h) => `${h % 12 || 12}${h < 12 || h === 24 ? 'am' : 'pm'}`;
const formatDuration = (hours) => `${Math.floor(hours)}h ${pad2(Math.round((hours % 1) * 60))}m`;
const percent = (n) => `${Math.round(n * 10) / 10}%`;

/** Unique id for a stored record. */
let idCounter = 0;
const newId = () =>
  Date.now().toString(36) + (idCounter++).toString(36) + Math.floor(Math.random() * 1e4).toString(36);

const nowStamp = () => new Date().toLocaleString('en-IN');
