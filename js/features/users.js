/* Users & Roles screen (administrator only): add/edit users, reset passwords. */

views.users = function usersView() {
  const rows = db.users.map(
    (u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.user)}</td><td>${u.role}</td><td>${u.active ? 'Active' : CLOUD ? '<span class="gold">Not active</span>' : 'Disabled'}</td>
      <td class="r">${CLOUD && !u.active ? `<button class="sm pr" onclick="approveUser('${u.id}')">Approve</button> ` : ''}<button class="sm" onclick="openUserForm('${u.id}')">Edit</button>
        <button class="sm" onclick="openPasswordForm('${u.id}')">${CLOUD ? 'Send reset email' : 'Reset password'}</button></td></tr>`,
  );
  return `<div class="bar">
      <div><h1>Users &amp; Roles</h1>
        <div class="sub">Administrators have full access. Staff can run tables, add beverage sales and expenses, and edit only their own records from today. Staff cannot delete, close the day, or see reports and settings.</div></div>
      <button class="pr" onclick="openUserForm()">+ Add user</button></div>
    <div class="card">${table(['Name', CLOUD ? 'Email' : 'Username', 'Role', 'Status', ''], rows)}</div>
    <div class="card" style="margin-top:14px;border-color:var(--au)"><b class="gold">Prototype security</b>
      <div class="s">${CLOUD
        ? 'Accounts are managed by Supabase Auth. Roles and permissions are enforced by the database, so they hold even outside this page.'
        : 'Accounts and password hashes are stored in this browser only, and a determined person with access to the device could bypass them. Use cloud mode (see docs/SUPABASE_SETUP.md) for real security.'}</div></div>`;
};

/* Local mode edits accounts stored in this browser; cloud mode edits Supabase accounts (js/cloud/cloud-auth.js). */
const openUserForm = (id) => (CLOUD ? cloudUserForm(id) : localUserForm(id));
const openPasswordForm = (id) => (CLOUD ? cloudSendReset(id) : localPasswordForm(id));

const activeAdmins = (exceptId) => db.users.filter((u) => u.role === 'admin' && u.active && u.id !== exceptId);

function localUserForm(id) {
  const user = id ? db.users.find((u) => u.id === id) : null;
  const fields = [
    { name: 'name', label: 'Full name', type: 'text' },
    { name: 'user', label: 'Username', type: 'text' },
    { name: 'role', label: 'Role', type: 'select', options: ['admin', 'staff'] },
    { name: 'status', label: 'Status', type: 'select', options: ['Active', 'Disabled'] },
    { name: 'pw', label: user ? 'New password (blank = keep)' : 'Password (6+ characters)', type: 'password', optional: !!user },
  ];
  const initial = user ? { ...user, status: user.active ? 'Active' : 'Disabled' } : { role: 'staff', status: 'Active' };

  openForm(user ? 'Edit user' : 'Add user', fields, initial, async (values) => {
    const username = values.user.trim().toLowerCase();
    const active = values.status === 'Active';
    if (db.users.some((u) => u.user === username && u.id !== id)) reject('That username is taken.');
    if (values.pw && values.pw.length < 6) reject('Password needs 6+ characters.');
    if (user && user.id === currentUser.id && (!active || values.role !== 'admin')) {
      reject('You cannot disable or demote your own account.');
    }
    if (user && user.role === 'admin' && (!active || values.role !== 'admin') && activeAdmins(user.id).length < 1) {
      reject('Keep at least one active administrator.');
    }

    if (user) {
      Object.assign(user, { name: values.name, user: username, role: values.role, active });
      if (values.pw) Object.assign(user, await passwordFields(values.pw));
    } else {
      db.users.push({ id: newId(), name: values.name, user: username, role: values.role, active, ...(await passwordFields(values.pw)) });
    }
    audit(user ? 'Edited user' : 'Added user', `${username} (${values.role})`);
  });
}

function localPasswordForm(id) {
  const user = db.users.find((u) => u.id === id);
  openForm('Reset password · ' + user.user, [{ name: 'pw', label: 'New password (6+ characters)', type: 'password' }], {}, async (values) => {
    if (values.pw.length < 6) reject('Password needs 6+ characters.');
    Object.assign(user, await passwordFields(values.pw));
    audit('Password reset', user.user);
  });
}

/** Dashboard banner for administrators when people have signed up and are waiting for approval (cloud mode). */
function pendingAccountsNotice() {
  if (!CLOUD || !isAdmin()) return '';
  const waiting = db.users.filter((u) => !u.active).length;
  if (!waiting) return '';
  return `<div class="card" style="border-color:var(--au);margin-bottom:14px">👤 ${waiting} account${waiting > 1 ? 's are' : ' is'} waiting for approval.
    <button class="sm" onclick="goTo('users')">Review</button></div>`;
}
