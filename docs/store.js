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
    ver: 0,
    status: 'idle', // idle | syncing | offline | error
    lastError: null,
    listeners: new Set(),
    onChange(fn) { this.listeners.add(fn); },
    emit() { this.listeners.forEach(fn => fn()); },
    persist() { keep('cache', this.data); keep('outbox', this.outbox); },
    uuid() { return crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); },

    // ---- auth ----
    async session() { if (demo) return { user: { email: 'demo' } }; const { data } = await sb.auth.getSession(); return data.session; },
    async signIn(email, password) { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; },
    async signUp(email, password) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error; return !!data.session;
    },
    async signOut() { if (!demo) await sb.auth.signOut(); localStorage.removeItem(P + 'cache'); localStorage.removeItem(P + 'outbox'); location.reload(); },

    // ---- reading ----
    async refresh() {
      if (demo) { this.emit(); return; }
      if (this.outbox.length) await this.flush();
      if (this.outbox.length) return; // still offline; keep local copy
      try {
        this.status = 'syncing'; this.emit();
        const ver = this.ver; const next = {};
        for (const t of TABLES) {
          const rows = []; let from = 0;
          for (;;) {
            const { data, error } = await sb.from(t).select('*').range(from, from + 999);
            if (error) throw error;
            rows.push(...data); if (data.length < 1000) break; from += 1000;
          }
          next[t] = rows;
        }
        next.settings = next.settings[0] || { id: 1, data: {} };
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
      if (table === 'jobs') this.data.entries = this.data.entries.filter(e => e.job_id !== id);
      this.queue({ op: 'del', table, id });
    },
    queue(op) { this.ver++; if (!demo) this.outbox.push(op); this.persist(); this.emit(); if (!demo) this.flush(); },

    async flush() {
      if (demo || this.flushing || !this.outbox.length) return;
      this.flushing = true; this.status = 'syncing'; this.emit();
      try {
        while (this.outbox.length) {
          const op = this.outbox[0];
          const q = op.op === 'put'
            ? sb.from(op.table).upsert(op.row)
            : sb.from(op.table).delete().eq('id', op.id);
          const { error } = await q;
          if (error) throw error;
          this.outbox.shift(); this.persist();
        }
        this.status = 'idle'; this.lastError = null;
      } catch (e) { this.fail(e); }
      this.flushing = false; this.emit();
    },
    fail(e) {
      const offline = !navigator.onLine || /fetch|network|Load failed/i.test(e?.message || '');
      this.status = offline ? 'offline' : 'error';
      this.lastError = offline ? null : /column|schema cache/i.test(e?.message || '') ? 'The database needs an update: run the newest Hours_update SQL file in Supabase, then reopen the app.' : (e?.message || String(e));
      console.warn('sync', e); this.emit();
    },

    // ---- import (bulk, skips anything already imported) ----
    async importRows({ clients, jobs, entries }, progress) {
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
            const { error } = await sb.from(t).insert(rows.slice(i, i + 400));
            if (error) throw error;
            progress && progress(`${t}: ${Math.min(i + 400, rows.length)} of ${rows.length}`);
          }
        }
      }
      this.data.clients.push(...newClients); this.data.jobs.push(...newJobs); this.data.entries.push(...newEntries);
      this.persist(); this.emit();
      return { clients: newClients.length, jobs: newJobs.length, entries: newEntries.length };
    },
  };
  // New columns (update-02.sql) are only sent once used, so sync keeps working before that SQL is run.
  const NEWCOLS = ['notes', 'overtime', 'ot_rate', 'rate'];
  function clean(row) { const r = { ...row }; for (const k of Object.keys(r)) if (k.startsWith('_') || (NEWCOLS.includes(k) && r[k] == null)) delete r[k]; return r; }

  addEventListener('online', () => S.flush().then(() => S.refresh()));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') S.refresh(); });
  window.Store = S;
})();
