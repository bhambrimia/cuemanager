/* Login, roles and permissions.

   IMPORTANT: this runs entirely in the browser. It stops casual misuse, but it is not real security:
   anyone with access to the device can read or change the stored data. A real deployment needs
   server-side authentication and a central database. */

/* ---- Passwords ---- */

/** SHA-256 hash (hex). Falls back to a weak hash where the browser has no crypto API. */
async function hashPassword(text) {
  if (!(window.crypto && crypto.subtle)) {
    return 'x' + [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  }
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** { salt, hash } to store for a new password. */
async function passwordFields(password) {
  const salt = newId();
  return { salt, hash: await hashPassword(salt + password) };
}

/* ---- Permissions ---- */

const isAdmin = () => !!currentUser && currentUser.role === 'admin';
const canOpenPage = (id) => isAdmin() || PAGES.some((p) => p.id === id && p.staff);
/** Admins can edit anything; staff only records they created today. */
const canEdit = (record) => isAdmin() || (!!currentUser && record.by === currentUser.id && record.date === today());

/* ---- Sign in / sign out ---- */

let failedLogins = 0;
let lockedUntil = 0;

/** Sign-in form, or first-time setup when no users exist yet. */
function authScreen(isSetup) {
  return `<div style="max-width:380px;margin:8vh auto">
    <div class="logo" style="padding:0 0 4px;font-size:28px">Cue<b>Manager</b></div>
    <div class="sub">${isSetup ? "First-time setup: create the owner's administrator account." : 'Sign in to continue.'}</div>
    <form class="card" onsubmit="return submitAuth(event, ${isSetup})">
      ${isSetup ? '<label>Your name</label><input name="name" required>' : ''}
      <label>Username</label><input name="user" required autocomplete="username">
      <label>Password</label><input name="pw" type="password" required autocomplete="current-password">
      ${isSetup ? '<label>Confirm password (6+ characters)</label><input name="pw2" type="password" required>' : ''}
      <button class="pr" style="width:100%;margin-top:16px">${isSetup ? 'Create administrator' : 'Sign in'}</button>
    </form></div>`;
}

function submitAuth(event, isSetup) {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.target));
  if (CLOUD) (isSetup && !cloudSetupSkipped ? cloudCreateAdministrator(values) : cloudAuthMode === 'signup' ? cloudSignUp(values) : cloudSignIn(values));
  else (isSetup ? createAdministrator(values) : signIn(values));
  return false;
}

async function createAdministrator(values) {
  if ((values.pw || '').length < 6 || values.pw !== values.pw2) {
    return toast('Password must be 6+ characters and both entries must match.');
  }
  const admin = {
    id: newId(), name: values.name, user: values.user.trim().toLowerCase(), role: 'admin', active: true,
    ...(await passwordFields(values.pw)),
  };
  db.users = [admin];
  enterSession(admin);
  audit('Administrator account created', admin.name);
  saveDatabase();
  render();
}

async function signIn(values) {
  if (Date.now() < lockedUntil) return toast('Too many attempts. Wait 30 seconds and try again.');
  const user = db.users.find((u) => u.user === values.user.trim().toLowerCase() && u.active);
  if (user && user.hash === (await hashPassword(user.salt + values.pw))) {
    failedLogins = 0;
    enterSession(user);
    audit('Login', user.name);
    saveDatabase();
    render();
  } else {
    if (++failedLogins >= 5) {
      lockedUntil = Date.now() + 30000;
      failedLogins = 0;
    }
    toast('Incorrect username or password.');
  }
}

/** Mark a user as signed in for this tab and open their landing page. */
function enterSession(user) {
  currentUser = user;
  rememberSession(user.id);
  page = user.role === 'admin' ? 'dash' : 'tables';
}

function logout() {
  if (CLOUD) return cloudLogout();
  audit('Logout', currentUser.name);
  saveDatabase();
  currentUser = null;
  rememberSession(null);
  page = 'dash';
  render();
}
