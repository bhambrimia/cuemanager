/* Cloud mode: start-up, sign-in with Supabase Auth, account screens, user administration.

   Accounts live in Supabase Auth (email + password). Each account has a row in `profiles`
   with the role (admin/staff) and an active flag. New accounts are inactive until an administrator
   activates them. All of this is enforced by the database, not only by these screens. */

let recoveryPending = false; // set when the user arrived from a "reset password" email link

/* The Supabase library is only downloaded in cloud mode (pinned version). */
const SUPABASE_LIBRARY = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
const loadScript = (src) =>
  new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error('failed to load ' + src));
    document.head.appendChild(el);
  });

async function cloudStart() {
  try {
    if (!window.supabase) await loadScript(SUPABASE_LIBRARY);
  } catch (err) {
    cloudPhase = 'error';
    cloudError = 'Could not load the Supabase library. Check your internet connection and reload.';
    return render();
  }
  sb = supabase.createClient(CLOUD_SETTINGS.supabaseUrl, CLOUD_SETTINGS.supabaseAnonKey);
  sb.auth.onAuthStateChange((event) => {
    if (event !== 'PASSWORD_RECOVERY') return;
    if (currentUser) openChangePassword();
    else recoveryPending = true;
  });
  try {
    const { data } = await sb.auth.getSession();
    if (data.session) await cloudEnter();
    else await cloudShowAuth();
  } catch (err) {
    cloudPhase = 'error';
    cloudError = friendlyError(err);
    render();
  }
}

async function cloudShowAuth() {
  currentUser = null;
  db = null;
  cloudSetupNeeded = !!must(await sb.rpc('needs_setup'));
  cloudPhase = 'auth';
  render();
}

/** After a successful sign-in: load my profile and the shared data. */
async function cloudEnter() {
  const { data } = await sb.auth.getSession();
  const profile = must(await sb.from('profiles').select('*').eq('id', data.session.user.id).maybeSingle());
  if (!profile || !profile.active) return cloudForceSignOut('Your account is not active yet. Ask the administrator to activate it.');
  currentUser = { id: profile.id, name: profile.name, user: profile.email, role: profile.role, active: true };
  await cloudLoadAll();
  page = currentUser.role === 'admin' ? 'dash' : 'tables';
  cloudPhase = 'ready';
  audit('Login', currentUser.name);
  render();
  if (recoveryPending) {
    recoveryPending = false;
    openChangePassword();
  }
}

async function cloudForceSignOut(message) {
  await sb.auth.signOut();
  cloudAuthMode = 'signin';
  cloudAuthNotice = message;
  await cloudShowAuth();
}

/* ---- Screens ---- */

function cloudAuthScreen() {
  const box = (inner) => `<div style="max-width:380px;margin:8vh auto"><div class="logo" style="padding:0 0 4px;font-size:28px">Cue<b>Manager</b></div>${inner}</div>`;
  if (cloudPhase === 'loading') return box('<div class="sub">Connecting…</div>');
  if (cloudPhase === 'error') {
    return box(`<div class="sub">${esc(cloudError)}</div><button class="pr" onclick="location.reload()">Try again</button>`);
  }
  const setup = cloudSetupNeeded && !cloudSetupSkipped;
  const signup = !setup && cloudAuthMode === 'signup';
  const needsName = setup || signup;
  const intro = setup
    ? "First-time setup: create the owner's administrator account."
    : signup ? 'Create your account. An administrator must approve it before you can sign in.' : 'Sign in to continue.';
  const notice = cloudAuthNotice
    ? `<div class="card" style="border-color:var(--au);margin-bottom:12px">${esc(cloudAuthNotice)}</div>` : '';
  const switchLink = setup
    ? `<div class="s" style="margin-top:14px">Already have an account? <a href="#" style="color:var(--au)" onclick="cloudSetupSkipped=true;render();return false">Sign in</a></div>`
    : signup
    ? `<div class="s" style="margin-top:14px">Already have an account? <a href="#" style="color:var(--au)" onclick="switchAuthMode('signin');return false">Sign in</a></div>`
    : `<div class="s" style="margin-top:14px">New here? <a href="#" style="color:var(--au)" onclick="switchAuthMode('signup');return false">Create an account</a></div>`;
  return box(`<div class="sub">${intro}</div>${notice}
    <form class="card" onsubmit="return submitAuth(event, ${setup})">
      ${needsName ? '<label>Your name</label><input name="name" required>' : ''}
      <label>Email</label><input name="email" type="email" required autocomplete="username">
      <label>Password${needsName ? ' (6+ characters)' : ''}</label><input name="pw" type="password" required autocomplete="${needsName ? 'new-password' : 'current-password'}">
      ${needsName ? '<label>Confirm password</label><input name="pw2" type="password" required>' : ''}
      <button class="pr" style="width:100%;margin-top:16px">${setup ? 'Create administrator' : signup ? 'Create account' : 'Sign in'}</button>
    </form>${switchLink}`);
}

function switchAuthMode(mode) {
  cloudSetupSkipped = true; // choosing sign in / create account means a normal (non-setup) screen
  cloudAuthMode = mode;
  cloudAuthNotice = '';
  render();
}

async function cloudSignIn(values) {
  cloudAuthNotice = '';
  if (Date.now() < lockedUntil) return toast('Too many attempts. Wait 30 seconds and try again.');
  const { error } = await sb.auth.signInWithPassword({ email: values.email.trim(), password: values.pw });
  if (error) {
    if (++failedLogins >= 5) {
      lockedUntil = Date.now() + 30000;
      failedLogins = 0;
    }
    return toast('Incorrect email or password.');
  }
  failedLogins = 0;
  try {
    await cloudEnter();
  } catch (err) {
    toast('Signed in, but your data could not be loaded. ' + friendlyError(err));
  }
}

async function cloudCreateAdministrator(values) {
  if ((values.pw || '').length < 6 || values.pw !== values.pw2) {
    return toast('Password must be 6+ characters and both entries must match.');
  }
  const { data, error } = await sb.auth.signUp({
    email: values.email.trim(), password: values.pw, options: { data: { name: values.name } },
  });
  if (error) return toast(error.message);
  if (!data.session) {
    cloudSetupNeeded = false;
    render();
    return toast('Account created. Check your email to confirm it, then sign in.');
  }
  try {
    await cloudEnter();
  } catch (err) {
    toast(friendlyError(err));
  }
}

/** Anyone can request an account. It stays inactive (no access to any data) until an administrator approves it. */
async function cloudSignUp(values) {
  if ((values.pw || '').length < 6 || values.pw !== values.pw2) {
    return toast('Password must be 6+ characters and both entries must match.');
  }
  const { data, error } = await sb.auth.signUp({
    email: values.email.trim(), password: values.pw, options: { data: { name: values.name } },
  });
  const taken = 'That email is already registered. Try signing in.';
  if (error) return toast(/already/i.test(error.message) ? taken : error.message);
  if (data.user && data.user.identities && data.user.identities.length === 0) return toast(taken);
  if (data.session) await sb.auth.signOut(); // an inactive account must not stay signed in
  cloudAuthMode = 'signin';
  cloudAuthNotice = 'Account created. An administrator must approve it before you can sign in.' +
    (data.session ? '' : ' Check your email to confirm your address first.');
  render();
}

async function cloudLogout() {
  audit('Logout', currentUser.name);
  await cloudQueue; // let any unsaved change finish first
  await sb.auth.signOut();
  await cloudShowAuth();
}

/* ---- Password ---- */

function openChangePassword() {
  openForm('Change my password', [
    { name: 'pw', label: 'New password (6+ characters)', type: 'password' },
    { name: 'pw2', label: 'Confirm new password', type: 'password' },
  ], {}, async (values) => {
    if (values.pw.length < 6 || values.pw !== values.pw2) reject('Password must be 6+ characters and both entries must match.');
    const { error } = await sb.auth.updateUser({ password: values.pw });
    if (error) reject(error.message);
    toast('Password changed.');
  });
}

/* ---- User administration (administrators) ---- */

function cloudUserForm(id) {
  const user = id ? db.users.find((u) => u.id === id) : null;
  const fields = [
    { name: 'name', label: 'Full name', type: 'text' },
    ...(user ? [] : [{ name: 'email', label: 'Email (used to sign in)', type: 'email' }]),
    { name: 'role', label: 'Role', type: 'select', options: ['admin', 'staff'] },
    ...(user
      ? [{ name: 'status', label: 'Status', type: 'select', options: ['Active', 'Disabled'] }]
      : [{ name: 'pw', label: 'Temporary password (6+ characters)', type: 'password' }]),
  ];
  const initial = user ? { ...user, status: user.active ? 'Active' : 'Disabled' } : { role: 'staff' };

  openForm(user ? 'Edit user' : 'Add user', fields, initial, async (values) => {
    try {
      if (user) {
        if (user.id === currentUser.id && (values.status !== 'Active' || values.role !== 'admin')) {
          reject('You cannot disable or demote your own account.');
        }
        must(await sb.from('profiles').update({ name: values.name, role: values.role, active: values.status === 'Active' }).eq('id', id));
      } else {
        if (values.pw.length < 6) reject('Password needs 6+ characters.');
        await cloudCreateUser(values);
        toast('User created. If email confirmation is on in Supabase, they must confirm their email before signing in.');
      }
      await cloudReload();
    } catch (err) {
      if (err instanceof Abort) throw err;
      reject(friendlyError(err));
    }
  });
}

/** Creates the account with a temporary second client so the administrator stays signed in. */
async function cloudCreateUser({ name, email, pw, role }) {
  const temp = supabase.createClient(CLOUD_SETTINGS.supabaseUrl, CLOUD_SETTINGS.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await temp.auth.signUp({ email: email.trim(), password: pw, options: { data: { name } } });
  if (error) throw error;
  if (!data.user || (data.user.identities && data.user.identities.length === 0)) throw new Error('That email is already registered.');
  // New accounts start inactive: the administrator activates this one now.
  must(await sb.from('profiles').update({ name, role, active: true }).eq('id', data.user.id));
}

/** Administrators cannot set another person's password; they send a reset link by email instead. */
function cloudSendReset(id) {
  const user = db.users.find((u) => u.id === id);
  askConfirm(`Send a password reset email to ${user.user}?`, async () => {
    const { error } = await sb.auth.resetPasswordForEmail(user.user, { redirectTo: location.origin + location.pathname });
    toast(error ? friendlyError(error) : 'Password reset email sent.');
  });
}

/** Activate an account that is waiting for approval (or re-enable a disabled one). */
async function approveUser(id) {
  try {
    must(await sb.from('profiles').update({ active: true }).eq('id', id));
    await cloudReload();
    render();
    toast('Account approved.');
  } catch (err) {
    toast(friendlyError(err));
  }
}
