/* A small in-browser stand-in for Supabase, used only by tests/e2e_cloud.py (no internet needed).
   It imitates the rules in supabase/schema.sql closely enough to test the app's cloud code:
   accounts, roles, row permissions, the closed-day lock, the session->sale trigger and restore.
   Data lives in localStorage so two pages in one browser context behave like two devices
   (each page keeps its own sign-in in sessionStorage). */
(function () {
  const KEY = 'mock_supabase';
  const fresh = () => ({
    seq: 1, users: [], resets: [],
    t: { profiles: [], sales: [], expenses: [], sessions: [], closes: [], close_reports: [], drafts: [], audit_log: [],
         settings: [{ id: 1, data: { name: 'Mock Club', sn: 4, pl: 1, open: 11, close: 23, rs: 400, rp: 200, cur: '₹' } }] },
  });
  const read = () => JSON.parse(localStorage.getItem(KEY) || 'null') || fresh();
  const write = (d) => localStorage.setItem(KEY, JSON.stringify(d));
  const uid = () => { try { return sessionStorage.getItem('mock_uid'); } catch (e) { return null; } };
  const clubToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const err = (message) => ({ data: null, error: { message } });

  function me(db) { return db.t.profiles.find((p) => p.id === uid()) || null; }
  const active = (db) => !!(me(db) && me(db).active);
  const admin = (db) => active(db) && me(db).role === 'admin';
  const log = (db, action, detail) => db.t.audit_log.push({ id: db.seq++, at: new Date().toISOString(), user_name: me(db) ? me(db).name : 'system', action, detail });
  const closed = (db, date) => db.t.closes.some((c) => c.date === date && c.status === 'closed');

  function syncSale(db, s, op) {
    db.t.sales = db.t.sales.filter((x) => x.session_id !== s.id);
    if (op === 'delete' || !s.end_time) return;
    db.t.sales.push({ id: 'ses-' + s.id, date: s.date, category: s.table_id[0] === 'S' ? 'Snooker table sales' : 'Pool table sales',
      description: `Session ${s.table_id} ${s.start_time}–${s.end_time}`, amount: s.amount, pm: s.pm, pays: s.pays, staff: s.staff, session_id: s.id, created_by: s.created_by });
  }

  /* Rules per table: returns an error message or null */
  function check(db, table, op, row, old) {
    const u = uid(), tableAdminOnly = ['close_reports', 'drafts'].includes(table);
    if (table === 'closes') return admin(db) ? null : 'new row violates row-level security policy';
    if (tableAdminOnly) return admin(db) ? null : 'new row violates row-level security policy';
    if (table === 'settings') return op === 'update' && admin(db) ? null : 'new row violates row-level security policy';
    if (table === 'profiles') return admin(db) ? null : 'new row violates row-level security policy';
    if (!active(db)) return 'new row violates row-level security policy';
    if (op !== 'select' && closed(db, (old || row).date)) return `Business day ${(old || row).date} is closed`;
    if (op !== 'select' && row && old && closed(db, row.date)) return `Business day ${row.date} is closed`;
    if (op === 'delete') return admin(db) ? null : 'new row violates row-level security policy';
    if (op === 'insert') {
      if (row.created_by !== u) return 'new row violates row-level security policy';
      if (table === 'sales' && row.session_id) return 'new row violates row-level security policy';
      return null;
    }
    if (op === 'update') {
      if (admin(db)) return null;
      const own = old.created_by === u && old.date === clubToday() && !(table === 'sales' && old.session_id);
      const running = table === 'sessions' && !old.end_time;
      return own || running ? null : 'new row violates row-level security policy';
    }
    return null;
  }

  function Query(table, authed) {
    const q = { table, op: 'select', filters: [], range: null, order: null, single: false, vals: null, limit: null };
    const api = {
      select() { return api; }, order(c, o) { q.order = { c, asc: !(o && o.ascending === false) }; return api; },
      range(a, b) { q.range = [a, b]; return api; }, limit(n) { q.limit = n; return api; },
      eq(c, v) { q.filters.push([c, v]); return api; }, maybeSingle() { q.single = true; return api; },
      insert(v) { q.op = 'insert'; q.vals = v; return api; }, update(v) { q.op = 'update'; q.vals = v; return api; },
      delete() { q.op = 'delete'; return api; }, upsert(v, o) { q.op = 'upsert'; q.vals = v; q.onConflict = o && o.onConflict; return api; },
      then(res, rej) { return Promise.resolve().then(() => run()).then(res, rej); },
    };
    function run() {
      const db = read(), rows = db.t[table], pkOf = (r) => (table === 'closes' || table === 'close_reports' || table === 'drafts' ? r.date : r.id);
      const matches = (r) => q.filters.every(([c, v]) => r[c] === v);
      if (q.op === 'select') {
        if (table === 'profiles') { const mine = db.t.profiles.filter((p) => p.id === uid() || admin(db)); return finish(mine.filter(matches)); }
        if (table === 'audit_log') return finish(admin(db) ? [...rows].sort((a, b) => b.id - a.id) : []);
        if (!active(db)) return finish([]);
        if (['close_reports', 'drafts'].includes(table) && !admin(db)) return finish([]);
        let out = rows.filter(matches);
        if (q.order) out = [...out].sort((a, b) => (a[q.order.c] > b[q.order.c] ? 1 : -1) * (q.order.asc ? 1 : -1));
        if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
        if (q.limit) out = out.slice(0, q.limit);
        return finish(out);
      }
      const list = Array.isArray(q.vals) ? q.vals : q.vals ? [q.vals] : [];
      if (q.op === 'insert' || q.op === 'upsert') {
        for (const row of list) {
          const old = q.op === 'upsert' ? rows.find((r) => pkOf(r) === pkOf(row)) : null;
          if (!old && rows.some((r) => pkOf(r) === pkOf(row))) return err('duplicate key value violates unique constraint');
          const bad = check(db, table, old ? 'update' : 'insert', row, old); if (bad) return err(bad);
          if (old) Object.assign(old, row); else rows.push({ ...row });
          if (table === 'sessions') syncSale(db, row, 'upsert');
          log(db, (old ? 'Update ' : 'Insert ') + table, row.description || row.table_id || row.date || '');
        }
        write(db); return { data: null, error: null };
      }
      if (q.op === 'update') {
        for (const old of rows.filter(matches)) {
          const row = { ...old, ...q.vals, created_by: old.created_by };
          const bad = table === 'profiles' ? check(db, table, 'update', row, old) : check(db, table, 'update', row, old); if (bad) return err(bad);
          if (table === 'profiles' && old.role === 'admin' && old.active && (row.role !== 'admin' || !row.active) && !db.t.profiles.some((p) => p.id !== old.id && p.role === 'admin' && p.active)) return err('There must be at least one active administrator');
          Object.assign(old, row); if (table === 'sessions') syncSale(db, old, 'upsert');
          log(db, 'Update ' + table, row.description || row.table_id || row.name || '');
        }
        write(db); return { data: null, error: null };
      }
      if (q.op === 'delete') {
        const gone = rows.filter(matches);
        for (const old of gone) { const bad = check(db, table, 'delete', old, old); if (bad) return err(bad); }
        db.t[table] = rows.filter((r) => !matches(r));
        gone.forEach((old) => { if (table === 'sessions') syncSale(db, old, 'delete'); log(db, 'Delete ' + table, old.description || old.table_id || ''); });
        write(db); return { data: null, error: null };
      }
      return err('unsupported');
    }
    function finish(out) { return { data: q.single ? out[0] || null : out, error: null }; }
    return api;
  }

  const makeAuth = (persist) => ({
    async getSession() { const db = read(), u = db.users.find((x) => x.id === uid()); return { data: { session: u ? { user: { id: u.id, email: u.email } } : null }, error: null }; },
    async signUp({ email, password, options }) {
      const db = read(); if (db.users.some((u) => u.email === email)) return { data: { user: { identities: [] }, session: null }, error: null };
      const user = { id: 'u-' + db.seq++, email, password, name: options && options.data && options.data.name };
      db.users.push(user); const first = db.t.profiles.length === 0;
      db.t.profiles.push({ id: user.id, email, name: user.name || email.split('@')[0], role: first ? 'admin' : 'staff', active: first });
      write(db); if (persist) sessionStorage.setItem('mock_uid', user.id);
      return { data: { user: { id: user.id, email, identities: [{}] }, session: persist ? { user: { id: user.id } } : null }, error: null };
    },
    async signInWithPassword({ email, password }) {
      const db = read(), u = db.users.find((x) => x.email === email && x.password === password);
      if (!u) return { data: null, error: { message: 'Invalid login credentials' } };
      sessionStorage.setItem('mock_uid', u.id); return { data: { user: u }, error: null };
    },
    async signOut() { sessionStorage.removeItem('mock_uid'); return { error: null }; },
    async updateUser({ password }) { const db = read(), u = db.users.find((x) => x.id === uid()); u.password = password; write(db); return { data: {}, error: null }; },
    async resetPasswordForEmail(email) { const db = read(); db.resets.push(email); write(db); return { error: null }; },
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
  });

  window.supabase = {
    createClient(url, key, opts) {
      const persist = !(opts && opts.auth && opts.auth.persistSession === false);
      return {
        auth: makeAuth(persist),
        from: (table) => Query(table),
        async rpc(name, args) {
          const db = read();
          if (name === 'needs_setup') return { data: db.t.profiles.length === 0, error: null };
          if (name === 'log_event') { if (!active(db)) return err('Not allowed'); log(db, args.p_action, args.p_detail); write(db); return { data: null, error: null }; }
          if (name === 'restore_data') {
            if (!admin(db)) return err('Only an administrator can restore data');
            const p = args.payload; ['sessions', 'sales', 'expenses', 'close_reports', 'drafts', 'closes'].forEach((t) => (db.t[t] = []));
            (p.sessions || []).forEach((s) => { db.t.sessions.push(s); syncSale(db, s, 'upsert'); });
            db.t.sales.push(...(p.sales || [])); db.t.expenses.push(...(p.expenses || [])); db.t.closes.push(...(p.closes || []));
            db.t.close_reports.push(...(p.close_reports || [])); db.t.drafts.push(...(p.drafts || []));
            if (p.settings) db.t.settings[0].data = p.settings; log(db, 'Data restored from backup', ''); write(db);
            return { data: null, error: null };
          }
          return err('unknown rpc');
        },
      };
    },
  };
})();
