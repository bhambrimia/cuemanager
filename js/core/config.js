/* Fixed lists and settings used across the app. */

/* Cloud mode is on when js/supabase-config.js contains a Supabase URL and key; otherwise the app runs
   in local mode (data in this browser only). */
const CLOUD_SETTINGS = window.CUEMANAGER_CONFIG || {};
const CLOUD = !!(CLOUD_SETTINGS.supabaseUrl && CLOUD_SETTINGS.supabaseAnonKey);
/* In cloud mode the database records data changes itself; the app only reports these events. */
const CLOUD_CLIENT_EVENTS = ['Login', 'Logout', 'Backup created'];

const STORAGE_KEY = 'cuemanager_v1'; // browser localStorage key (data is local to this browser)
const DATA_VERSION = 2;

const SALES_CATEGORIES = ['Snooker table sales', 'Pool table sales', 'Beverage sales', 'Other income'];
/* Table sales come only from table sessions, so manual entry is limited to these two
   (this is what prevents the same revenue being counted twice). */
const MANUAL_SALE_CATEGORIES = [SALES_CATEGORIES[2], SALES_CATEGORIES[3]];
const EXPENSE_CATEGORIES = [
  'Rent', 'Salaries', 'Electricity', 'Internet', 'Maintenance',
  'Beverage purchases', 'Supplies', 'Marketing', 'Other expenses',
];

const PAYMENT_METHODS = ['Cash', 'UPI', 'Card'];
const PAYMENT_CHOICES = [...PAYMENT_METHODS, 'Split'];

const COLORS = {
  green: '#1fae6b',
  gold: '#d8b45c',
  red: '#e5604d',
  palette: ['#1fae6b', '#d8b45c', '#4aa3c7', '#a37be0', '#e5604d', '#7fd1a0', '#c97b9a', '#8f9b95'],
};

/* Navigation. `staff: true` pages are visible to staff users; everything else is admin only. */
const PAGES = [
  { id: 'dash', icon: '📊', label: 'Dashboard' },
  { id: 'sales', icon: '🧾', label: 'Sales', staff: true },
  { id: 'tables', icon: '🎱', label: 'Tables', staff: true },
  { id: 'exp', icon: '💸', label: 'Expenses', staff: true },
  { id: 'close', icon: '🔒', label: 'Closing' },
  { id: 'reports', icon: '📈', label: 'Reports' },
  { id: 'users', icon: '👥', label: 'Users' },
  { id: 'settings', icon: '⚙️', label: 'Settings' },
  { id: 'password', icon: '🔑', label: 'Password', staff: true, cloudOnly: true },
  { id: 'logout', icon: '🚪', label: 'Log out', staff: true },
];
