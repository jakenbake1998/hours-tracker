// Turns a HoursTracker "CSVExport.csv" into clients, jobs and entries.
// Works in the browser (window.HTImport) and in Node (module.exports) for testing.
(function (root) {
  function parseCSV(text) {
    const rows = []; let row = [], f = '', q = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = [];
      } else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    const head = rows.shift();
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  }

  // "4/27/23 10:00 AM" -> local Date
  function parseStamp(s) {
    const m = s.trim().match(/^(\d+)\/(\d+)\/(\d+)\s+(\d+):(\d+)\s*(AM|PM)$/i);
    if (!m) return null;
    let [, mo, d, y, h, mi, ap] = m; y = +y < 100 ? 2000 + +y : +y; h = +h % 12 + (/pm/i.test(ap) ? 12 : 0);
    return new Date(y, +mo - 1, +d, h, +mi);
  }
  function parseClock(s, base) { // "1:30 PM" on the day of base
    const m = s.trim().match(/^(\d+):(\d+)\s*(AM|PM)$/i); if (!m) return null;
    const h = +m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0);
    return new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, +m[2]);
  }

  function statusOf(n) {
    if (n.includes('😭')) return 'never';
    if (n.includes('❌') && n.includes('✅')) return 'partial';
    if (n.includes('❌')) return 'unpaid';
    return 'paid';
  }
  function feeOf(n) {
    if (/\$[\d,]+ left/.test(n)) return null;
    let m = n.match(/\$\s?([\d,]+(?:\.\d+)?)(k?)/i) || n.match(/✅\s*([\d,]+\.\d+)()/);
    if (!m) return null;
    const v = parseFloat(m[1].replace(/,/g, ''));
    return m[2] ? v * 1000 : v;
  }
  function splitName(n) {
    let t = n.replace(/\([^)]*\)/g, '').replace(/[✅❌😭\/]/g, '').trim();
    const m = t.match(/^([A-Za-z0-9]+)_(.*)$/);
    if (m && m[1].length <= 7) return { code: m[1], title: m[2].replace(/_/g, ' ').replace(/\s+/g, ' ').trim() };
    return { code: 'Other', title: t.replace(/_/g, ' ').trim() };
  }

  const LABELS = ['#A68CE0','#6C8CE6','#2FC6A3','#E384E3','#2E9EEA','#7DB04E','#E86C8C','#F2A33A','#B067E0','#5A78E0','#3BA3A3','#D9539F','#C9A87A','#52B052','#B07A4A','#E6D04A'];

  // existing: {clients:[...]} so re-imports reuse client ids. uuid: id generator.
  function build(csvText, uuid, existing) {
    const rows = parseCSV(csvText);
    const clients = {}, jobs = {}, entries = [], problems = [];
    (existing?.clients || []).forEach(c => clients[c.code] = c);
    let colorIx = Object.keys(clients).length;
    const seen = {};
    for (const r of rows) {
      const name = r['Job']; if (!name) continue;
      if (!jobs[name]) {
        const { code, title } = splitName(name);
        if (!clients[code]) clients[code] = { id: uuid(), code, name: null, color: LABELS[colorIx++ % LABELS.length] };
        const fee = feeOf(name), rate = parseFloat(r['Hourly Rate']) || null;
        const left = (name.match(/\$([\d,]+) left/) || [])[1];
        const billing = fee != null ? 'flat' : (rate && rate <= 200 ? 'hourly' : 'none');
        jobs[name] = { id: uuid(), client_id: clients[code].id, title, billing, fee,
          rate: billing === 'hourly' ? rate : null, status: statusOf(name),
          owed_left: left ? parseFloat(left.replace(/,/g, '')) : null, legacy_name: name };
      }
      const start = parseStamp(r['Clocked In']), end = parseStamp(r['Clocked Out']);
      if (!start || !end) { problems.push('Bad date: ' + name + ' ' + r['Clocked In']); continue; }
      const breaks = [];
      let floor = start;
      for (const b of (r['Breaks'] || '').split(';').filter(Boolean)) {
        // "1.5h (11:30 AM to 1:00 PM)": the leading length is what HoursTracker counted
        const m = b.match(/^\s*([\d.]+)h\s*\((.+?) to (.+?)\)/); if (!m) { problems.push('Bad break: ' + b); continue; }
        let bs = parseClock(m[2], start);
        while (bs < floor) bs = new Date(bs.getTime() + 864e5);
        const be = new Date(bs.getTime() + parseFloat(m[1]) * 36e5);
        breaks.push({ start: bs.toISOString(), end: be.toISOString() });
        floor = be;
      }
      const k = name + '|' + start.toISOString() + '|' + end.toISOString();
      seen[k] = (seen[k] || 0) + 1;
      entries.push({ id: uuid(), job_id: jobs[name].id, start_at: start.toISOString(), end_at: end.toISOString(),
        breaks, comment: r['Comment'] || null, legacy_key: k + '|' + seen[k], _csvHours: parseFloat(r['Duration']), rate: parseFloat(r['Hourly Rate']) || null });
    }
    // each job's rate: the one with the most hours in its last 30 days of work (so a raise counts, a one-off overtime day doesn't).
    // Flat-fee jobs keep it too, as "Your hourly rate" for comparing with the fee.
    for (const j of Object.values(jobs)) {
      const es = entries.filter(e => e.job_id === j.id); if (!es.length || j.billing === 'none') continue;
      const last = Math.max(...es.map(e => +new Date(e.start_at))), h = {};
      for (const e of es) if (e.rate && +new Date(e.start_at) >= last - 30 * 864e5) h[e.rate] = (h[e.rate] || 0) + (e._csvHours || 0);
      const best = Object.entries(h).sort((a, b) => b[1] - a[1])[0]; if (best && +best[0] <= 200) j.rate = +best[0];
    }
    // keep a rate on each entry only for jobs whose rate changed over time (e.g. $15 → $25 → $40)
    const rs = {}; for (const e of entries) (rs[e.job_id] ??= new Set()).add(e.rate);
    for (const e of entries) if (rs[e.job_id].size < 2) e.rate = null;
    return { clients: Object.values(clients), jobs: Object.values(jobs), entries, problems };
  }

  function entryHours(e, now) {
    const end = e.end_at ? new Date(e.end_at) : (now || new Date());
    let ms = end - new Date(e.start_at);
    for (const b of e.breaks || []) {
      if (e.end_at) { ms -= (b.end ? new Date(b.end) : end) - new Date(b.start); continue; } // finished: same math as the old app, so old totals match
      const be = Math.min(b.end ? +new Date(b.end) : +end, +end); // still running: a break that ends later only counts up to now
      if (be > +new Date(b.start)) ms -= be - +new Date(b.start);
    }
    return Math.max(0, ms) / 36e5;
  }

  const api = { parseCSV, build, entryHours, LABELS };
  if (typeof module !== 'undefined') module.exports = api; else root.HTImport = api;
})(typeof window !== 'undefined' ? window : globalThis);
