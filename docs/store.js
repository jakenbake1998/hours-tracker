// Data layer. Keeps everything in memory + a phone-side copy, and sends changes to Supabase
// through an outbox, so the app keeps working with no signal and catches up later.
// Demo mode (?demo in the URL) keeps everything on this device only.
(function () {
  const CFG = {
    url: 'https://igogxjsbeajxruifhmtm.supabase.co',
    key: 'sb_publishable_2YjPaHO2HVrE5DSf1ztgEw_b9VA-Hi6',
  };
  const demo = new URLSearchParams(location.search).has('demo');
  const P = demo ? 'ht.demo.' : 'ht.';
  const TABLES = ['clients', 'jobs', 'entries', 'settings'];
  const sb = demo ? null : window.supabase.createClient(CFG.url, CFG.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(P + k)) ?? d; } catch { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(P + k, JSON.stringify(v)); } catch (e) { console.warn('save failed', e); } };

  const S = {
    demo, sb,
    data: load('cache', { clients: [], jobs: [], entries: [], settings: { id: 1, data: {} } }),
    outbox: load('outbox', []),
    failed: load('failed', []), // changes the database refused (kept, shown, can be retried or dropped)
    ver: 0,
    status: 'idle', // idle | syncing | offline | error
    lastError: null,
    listeners: new Set(),
    onChange(fn) { this.listeners.add(fn); },
    emit() { this.listeners.forEach(fn => fn()); },
    persist() { keep('cache', this.data); keep('outbox', this.outbox); keep('failed', this.failed); },
    uuid() { return crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); },

    // ---- auth ----
    async session() {
      if (demo) return { user: { email: 'demo' } };
      try { const { data } = await sb.auth.getSession(); if (data.session) return data.session; } catch {}
      // no signal and the login needs refreshing: open with the saved copy instead of the sign-in screen
      const saved = Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k));
      return saved && this.data.jobs.length ? { offline: true } : null; // weak signal too: open the saved copy; a login that really ended is caught on the first sync
    },
    async signIn(email, password) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error;
      // a different account on this phone: the saved copy and unsaved changes belong to the other one, so don't send them under this login
      const was = localStorage.getItem(P + 'owner'), now = data.user && data.user.email;
      if (was && now && was !== now) { this.data = { clients: [], jobs: [], entries: [], settings: { id: 1, data: {} } }; this.outbox = []; this.failed = []; this.persist(); }
      if (now) localStorage.setItem(P + 'owner', now);
      this.signedOut = false;
    },
    // ---- the login ran out while the app was open: keep every change, ask to sign in again ----
    signedOut: false,
    lost() { if (demo || this.signedOut || this.signingOut) return; this.signedOut = true; this.status = 'idle'; this.lastError = null; this.emit(); this.lostFns.forEach(fn => fn()); },
    lostFns: new Set(),
    onSignedOut(fn) { this.lostFns.add(fn); },
    async checkLogin(why) { // after a login-type error: is the login really gone, or did it just need refreshing?
      if (demo || !navigator.onLine) return;
      // a weak signal or a busy login server is not a dead login
      const passing = er => er && (er.name === 'AuthRetryableFetchError' || er.status === 429 || er.status >= 500 || /fetch|network|Load failed|timeout/i.test(er.message || ''));
      try {
        const g = await sb.auth.getSession(); if (passing(g.error)) return;
        if (!g.data.session) return this.lost();
        const { error } = await sb.auth.refreshSession(); if (passing(error)) return;
        if (error) return this.lost();
        // the login is fine, so the database really refused: say so instead of retrying quietly forever
        this.status = 'error'; this.lastError = why?.message || String(why || 'The database refused a change'); this.emit();
      } catch {}
    },
    async signUp(email, password) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error; return !!data.session;
    },
    async signOut() {
      if (!demo) {
        await this.flush();
        const left = this.outbox.length + this.failed.length;
        this.signingOut = true;
        if (left && !confirm(`${left} change${left === 1 ? " hasn't" : "s haven't"} been saved online yet and will be lost. Sign out anyway?`)) { this.signingOut = false; return; }
        const { error } = await sb.auth.signOut({ scope: 'local' }); // this device only: works without signal too
        if (error && navigator.onLine) { alert('Could not sign out: ' + error.message); return; }
      }
      ['cache', 'outbox', 'failed', 'owner'].forEach(k => localStorage.removeItem(P + k)); location.reload();
    },

    // ---- reading ----
    async refresh() {
      if (demo) { this.emit(); return; }
      if (this.signedOut) return; // wait for the sign-in; changes stay saved on the phone
      if (this.outbox.length) await this.flush();
      if (this.outbox.length) return; // still offline; keep local copy
      try {
        this.status = 'syncing'; this.emit();
        const ver = this.ver; const next = {};
        for (const t of TABLES) {
          const rows = []; let from = 0;
          for (;;) {
            const { data, error } = await sb.from(t).select('*').order('id').range(from, from + 999); // fixed order, so pages never overlap or skip
            if (error) throw error;
            rows.push(...data); if (data.length < 1000) break; from += 1000;
          }
          next[t] = rows;
        }
        next.settings = next.settings[0] || { id: 1, data: {} };
        for (const f of this.failed) { // keep showing changes that couldn't be saved yet, so a refresh doesn't hide them
          if (f.table === 'settings') { if (f.op === 'put') next.settings = f.row; continue; }
          const id = f.row ? f.row.id : f.id; next[f.table] = next[f.table].filter(r => r.id !== id);
          if (f.op === 'put') next[f.table].push(f.row);
        }
        if (this.ver !== ver || this.outbox.length) { this.status = 'idle'; this.emit(); return this.flush(); }
        this.data = next; this.status = 'idle'; this.lastError = null;
        this.persist(); this.emit();
      } catch (e) { this.fail(e); }
    },

    // ---- writing ----
    put(table, row) {
      if (table === 'settings') this.data.settings = row;
      else {
        const list = this.data[table]; const i = list.findIndex(r => r.id === row.id);
        if (i >= 0) list[i] = row; else list.push(row);
      }
      this.queue({ op: 'put', table, row: clean(row) });
    },
    remove(table, id) {
      this.data[table] = this.data[table].filter(r => r.id !== id);
      if (table === 'jobs') { this.data.entries = this.data.entries.filter(e => e.job_id !== id); this.failed = this.failed.filter(f => !(f.table === 'entries' && f.row && f.row.job_id === id)); }
      this.queue({ op: 'del', table, id });
    },
    queue(op) {
      const id = op.row ? op.row.id : op.id; // a newer change replaces an older one that couldn't be saved
      if (this.failed.length) this.failed = this.failed.filter(f => !(f.table === op.table && (f.row ? f.row.id : f.id) === id));
      this.ver++; if (!demo) this.outbox.push(op); this.persist(); this.emit(); if (!demo) this.flush(); },

    async flush() {
      if (demo || this.flushing || !this.outbox.length || this.signedOut) return;
      this.flushing = true; this.status = 'syncing'; this.emit();
      try {
        while (this.outbox.length) {
          const op = this.outbox[0];
          const q = op.op === 'put'
            ? sb.from(op.table).upsert(op.row)
            : sb.from(op.table).delete().eq('id', op.id);
          const { error } = await q;
          if (error) {
            if (!refused(error)) throw error; // no signal or login refresh: try again later, in order
            // the database said no (e.g. the job was deleted on another device): set it aside so later changes still save
            const oid = op.row ? op.row.id : op.id; // a newer change to the same row is still waiting: that one wins, drop this one
            if (!this.outbox.slice(1).some(o => o.table === op.table && (o.row ? o.row.id : o.id) === oid)) this.failed.push({ ...op, why: error.message || String(error), at: new Date().toISOString() });
          }
          this.outbox.shift(); this.persist();
        }
        this.status = this.failed.length ? 'error' : 'idle'; this.lastError = this.failed.length ? this.failed[this.failed.length - 1].why : null;
      } catch (e) { this.fail(e); }
      this.flushing = false; this.emit();
    },
    retryFailed() { this.outbox.push(...this.failed.map(({ why, at, ...op }) => op)); this.failed = []; this.persist(); this.emit(); return this.flush().then(() => this.refresh()); },
    dropFailed() { this.failed = []; this.status = 'idle'; this.lastError = null; this.persist(); this.emit(); return this.refresh(); },
    fail(e) {
      if (/JWT|PGRST301|401|42501|permission denied|refresh.token|not authenticated/i.test((e?.code || '') + ' ' + (e?.message || ''))) { this.status = 'idle'; this.emit(); this.checkLogin(e); return; }
      const offline = !navigator.onLine || /fetch|network|Load failed/i.test(e?.message || '');
      this.status = offline ? 'offline' : 'error';
      this.lastError = offline ? null : /column|schema cache/i.test(e?.message || '') ? 'The database needs an update: run the newest Hours_update SQL file in Supabase, then reopen the app.' : (e?.message || String(e));
      console.warn('sync', e); this.emit();
    },

    // ---- import (bulk, skips anything already imported) ----
    async importRows({ clients, jobs, entries }, progress) {
      this.ver++;
      const haveClient = new Set(this.data.clients.map(c => c.id));
      const jobByLegacy = Object.fromEntries(this.data.jobs.filter(j => j.legacy_name).map(j => [j.legacy_name, j]));
      const haveKey = new Set(this.data.entries.map(e => e.legacy_key).filter(Boolean));
      const remap = {};
      const newJobs = jobs.filter(j => { const old = jobByLegacy[j.legacy_name]; if (old) { remap[j.id] = old.id; return false; } return true; });
      const newClients = clients.filter(c => !haveClient.has(c.id));
      const newEntries = entries.filter(e => !haveKey.has(e.legacy_key)).map(e => { const { _csvHours, ...r } = e; return { ...r, job_id: remap[e.job_id] || e.job_id }; });
      const sets = [['clients', newClients], ['jobs', newJobs], ['entries', newEntries]];
      if (!demo) {
        for (const [t, rows] of sets) {
          for (let i = 0; i < rows.length; i += 400) {
            const part = rows.slice(i, i + 400);
            const { error } = await sb.from(t).insert(part);
            if (error) throw error;
            this.data[t].push(...part); this.persist(); // keep what landed, so a retry after a dropped signal skips it
            progress && progress(`${t}: ${Math.min(i + 400, rows.length)} of ${rows.length}`);
          }
        }
      }
      if (demo) { this.data.clients.push(...newClients); this.data.jobs.push(...newJobs); this.data.entries.push(...newEntries); }
      this.ver++;
      this.persist(); this.emit();
      return { clients: newClients.length, jobs: newJobs.length, entries: newEntries.length };
    },
  };
  // New columns (update-02.sql) are only sent once used, so sync keeps working before that SQL is run.
  const NEWCOLS = ['notes', 'overtime', 'ot_rate', 'rate'];
  // a refusal from the database (bad data), as opposed to no signal or an expired login
  function refused(e) {
    if (!navigator.onLine || /fetch|network|Load failed|timeout/i.test(e?.message || '')) return false;
    // only the data itself being refused is set aside (bad value, missing row, missing column); a login or server problem waits and retries
    return /^(22|23)\d{3}$|^PGRST204$|^42703$/.test(e?.code || '');
  }
  function clean(row) { const r = { ...row }; for (const k of Object.keys(r)) if (k.startsWith('_') || (NEWCOLS.includes(k) && r[k] == null)) delete r[k]; return r; }

  addEventListener('online', () => S.flush().then(() => S.refresh()));
  if (!demo) sb.auth.onAuthStateChange((ev, sess) => {
    if (ev === 'SIGNED_OUT') S.lost(); // the login ended on its own (expired, revoked)
    if (sess && sess.user && sess.user.email && !localStorage.getItem(P + 'owner')) localStorage.setItem(P + 'owner', sess.user.email);
  });
  setInterval(() => { if (S.outbox.length && !S.flushing && navigator.onLine) S.flush(); }, 30000); // weak signal: keep trying
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') S.refresh(); });
  window.Store = S;
})();
