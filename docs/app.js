(function () {
const S = window.Store, I = window.HTImport;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LABELS = I.LABELS;
const ST = {
  paid: { e: '✅', l: 'Paid' },
  unpaid: { e: '❌', l: 'Not paid yet', s: 'Still working, or waiting on payment' },
  partial: { e: '❌/✅', l: 'Partly paid' },
  never: { e: '😭', l: 'Never getting paid' },
};
const SORTS = { client: 'Recent clients first', az: 'A–Z', recent: 'Recent jobs first' };

// ---------- formatting ----------
const d = s => new Date(s);
const money = v => v == null || isNaN(v) ? '' : '$' + (Math.round(v * 100) % 100 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(v).toLocaleString('en-US'));
const hrs = h => (Math.round(h * 100) / 100) + 'h';
const fmtT = s => d(s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const fmtDay = s => d(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const short = s => { if (!s) return 'no time yet'; const x = d(s); return x.toLocaleDateString('en-US', x.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }); };
// job rows: older years as Oct 17 '22 so the date fits next to the hours and rate
const rowDate = s => { if (!s) return 'no time yet'; const x = d(s); const md = x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); return x.getFullYear() === new Date().getFullYear() ? md : `${md} ’${String(x.getFullYear()).slice(2)}`; };
const pad = n => String(n).padStart(2, '0');
const toInput = s => { const x = d(s); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`; };
const fromInput = v => v ? new Date(v).toISOString() : null;
const dayKey = x => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
const QMS = 15 * 6e4;
const roundOn = () => settings().round15 !== false;
const snapQ = t => new Date(Math.round(new Date(t).getTime() / QMS) * QMS);
const nowISO = () => { const x = new Date(); x.setSeconds(0, 0); return (roundOn() ? snapQ(x) : x).toISOString(); };
const dayLabel = x => { const a = new Date(x); a.setHours(0, 0, 0, 0); const t = new Date(); t.setHours(0, 0, 0, 0); const n = Math.round((a - t) / 864e5);
  return n === 0 ? 'Today' : n === -1 ? 'Yesterday' : n === 1 ? 'Tomorrow' : a.toLocaleDateString('en-US', a.getFullYear() === t.getFullYear() ? { weekday: 'short', month: 'numeric', day: 'numeric' } : { weekday: 'short', month: 'numeric', day: 'numeric', year: '2-digit' }); };
const fmtWhen = s => `${dayLabel(s)}, ${fmtT(s)}`;
const sinceT = s => { const l = dayLabel(s); return l === 'Today' ? fmtT(s) : (l === 'Yesterday' ? 'yesterday' : l) + ' ' + fmtT(s); };
const num = v => { const x = parseFloat(String(v ?? '').replace(/[$,x×\s]/gi, '')); return isNaN(x) ? null : x; };
const mult = m => (Math.round(m * 100) / 100) + 'x';
// money fields always show a $ in front
function moneyInput(el) {
  if (!el) return;
  const fmt = () => { const v = num(el.value); el.value = v == null ? '' : '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2 }); };
  el.addEventListener('input', () => { const raw = el.value.replace(/[^0-9.]/g, ''); el.value = raw ? '$' + raw : ''; });
  el.addEventListener('blur', fmt); fmt();
}
// press and hold
const haptic = (() => { let lab = null; return () => { try {
  if (navigator.vibrate) { navigator.vibrate(10); return; }
  if (!lab) { lab = document.createElement('label'); lab.setAttribute('aria-hidden', 'true'); lab.style.cssText = 'position:fixed;left:-200px;top:0;opacity:0;pointer-events:none'; const i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); i.tabIndex = -1; lab.appendChild(i); document.body.appendChild(lab); }
  lab.click(); } catch (e) {} }; })();
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function pickBtn(el, open) {
  // Clock in / out and breaks never act straight away: any tap opens the time wheel.
  // The tap is left to flip the button's hidden switch, which is what makes iOS buzz.
  el.addEventListener('click', e => { if (e.target.classList.contains('hz')) return; if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); open(); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
}
const HZ = '<input type="checkbox" switch class="hz" tabindex="-1" aria-hidden="true">';
// Don't rebuild a page under a finger that is pressing: wait until it lifts (and its click has run).
let fingerDown = false, renderLater = false, downAt = 0;
document.addEventListener('pointerdown', () => { fingerDown = true; downAt = Date.now(); }, true);
const lift = () => { fingerDown = false; if (renderLater) { renderLater = false; setTimeout(() => render(), 400); } };
document.addEventListener('pointerup', lift, true); document.addEventListener('pointercancel', lift, true);
document.addEventListener('visibilitychange', () => { if (fingerDown) lift(); });

// ---------- derived data ----------
const settings = () => S.data.settings.data || (S.data.settings.data = {});
function setSetting(k, v) { const st = { id: 1, data: { ...settings(), [k]: v } }; S.put('settings', st); }
const clientOf = j => S.data.clients.find(c => c.id === j.client_id) || { code: 'Other', color: '#8B919C' };
// Overtime: daily tiers per job (e.g. after 10h 1.5x, after 12h 2x) plus a manual rate on any entry (rush, weekend).
const OT_DEF = { auto: true, after1: 10, rate1: 1.5, after2: 12, rate2: 2 };
function tiersOf(j) {
  const o = j.overtime; if (!o || !o.auto) return [[0, 1]];
  const t = [[0, 1]];
  if (o.after1 != null && o.rate1 > 1) t.push([+o.after1, +o.rate1]);
  if (o.after2 != null && o.rate2 > 1 && (o.after1 == null || +o.after2 > +o.after1)) t.push([+o.after2, +o.rate2]);
  return t;
}
const rateOf = (e, j) => +e.rate || +j.rate || 0; // an entry's own rate (rates that changed over time), else the job's
function payParts(j, es) {
  const tiers = tiersOf(j), used = {}, per = {}; let W = 0, D = 0, lo = Infinity, hi = 0, noRate = 0, noRateH = 0; const ot = {};
  for (const e of [...es].sort((a, b) => a.start_at.localeCompare(b.start_at))) {
    const h = I.entryHours(e); const k = dayKey(d(e.start_at)); const before = used[k] || 0; used[k] = before + h;
    const parts = [];
    for (let i = 0; i < tiers.length; i++) {
      const lo = Math.max(before, tiers[i][0]), hi = Math.min(before + h, i + 1 < tiers.length ? tiers[i + 1][0] : Infinity);
      if (hi > lo) parts.push([hi - lo, Math.max(tiers[i][1], +e.ot_rate || 1)]);
    }
    per[e.id] = parts; const r = rateOf(e, j); if (r) { lo = Math.min(lo, r); hi = Math.max(hi, r); } else { noRate++; noRateH += h; } // no rate anywhere: not counted in the money
    for (const [ph, m] of parts) { W += ph * m; D += ph * m * r; if (m > 1) ot[m] = (ot[m] || 0) + ph; }
  }
  if (j.rate) { lo = Math.min(lo, +j.rate); hi = Math.max(hi, +j.rate); }
  return { W, D, ot, per, lo: hi ? lo : null, hi: hi || null, noRate: hi ? noRate : 0, noRateH: hi ? noRateH : 0 };
}
const rateText = j => j.rHi == null ? '' : j.rLo !== j.rHi ? `${money(j.rLo)}–${money(j.rHi)}/h` : money(j.rHi) + '/h';
const otText = ot => Object.entries(ot).sort((a, b) => a[0] - b[0]).map(([m, h]) => `${hrs(h)} at ${mult(+m)}`).join(', ');
function model() {
  const byJob = {};
  for (const e of S.data.entries) (byJob[e.job_id] ??= []).push(e);
  const parts = {};
  const jobs = S.data.jobs.map(j => {
    const es = (byJob[j.id] || []).sort((a, b) => b.start_at.localeCompare(a.start_at));
    const hours = es.reduce((s, e) => s + I.entryHours(e), 0);
    const doneH = es.reduce((s, e) => s + (e.end_at ? I.entryHours(e) : 0), 0); // real rate only from finished time
    const P = payParts(j, es); Object.assign(parts, P.per);
    const otHours = Object.values(P.ot).reduce((s, h) => s + h, 0);
    const worth = j.billing !== 'none' && P.hi ? P.D : null;
    const earned = j.billing === 'flat' ? j.fee : j.billing === 'hourly' ? worth : null;
    return { ...j, client: clientOf(j), entries: es, hours, rLo: P.lo, rHi: P.hi, last: es[0]?.start_at || j.created_at || '', earned, perHr: earned && doneH && !(j.billing === 'hourly' && P.noRate) ? earned / doneH : null, doneH, worth, noRate: P.noRate, noRateH: P.noRateH, ot: P.ot, otHours };
  });
  const running = S.data.entries.find(e => !e.end_at) || null;
  return { jobs, running, parts };
}
let M = model();

// ---------- UI state ----------
let filter = 'all', cur = null, screen = 'jobs', timerInt = null;
const xs = { times: true, breaks: true, comments: true, overtime: true, earnings: false, csv: true };
let xJobs = new Set(), xRange = 'all';

function toast(msg, undo) {
  const t = $('toast'); t.textContent = msg; t.hidden = false; t.onclick = null;
  if (undo) { const b = document.createElement('button'); b.className = 'undo'; b.textContent = 'Undo'; t.appendChild(b); b.onclick = ev => { ev.stopPropagation(); t.hidden = true; undo(); }; t.onclick = () => t.hidden = true; } // only the Undo button undoes
  clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, undo ? 5000 : 2200);
}

// ---------- sheet ----------
let sheetBack = null; // set while a card is a step inside another card: pulling down or tapping outside goes back to it
function dismissSheet() { if (sheetBack) { const b = sheetBack; sheetBack = null; b(); } else closeSheet(); }
function openSheet(html, bind) {
  sheetBack = null;
  const sh = $('sheet'); if (!sh.classList.contains('on')) { sh.classList.remove('pop'); sheetAt = Date.now(); } sh.style.transform = ''; sh.onclick = sh.oninput = sh.onchange = null; sh.innerHTML = '<div class="grab"></div>' + html; sh.scrollTop = 0;
  const tok = ++sheetTok; $('scrim').hidden = false; requestAnimationFrame(() => { if (tok === sheetTok) sh.classList.add('on'); });
  bind && bind(sh); fitStrips();
}
let sheetAt = 0, sheetTok = 0;
function closeSheet() { sheetBack = null; sheetTok++; const li = $('leftIn'); if (li && $('sheet').classList.contains('on')) li.dispatchEvent(new Event('blur')); $('sheet').classList.remove('on', 'pop'); $('scrim').hidden = true; }
// a tap that lands on the dimmed background while the card is still sliding up doesn't close it
$('scrim').onclick = () => { if (Date.now() - sheetAt > 400) dismissSheet(); };
$('sheet').addEventListener('animationend', () => $('sheet').classList.remove('pop'));

// ---------- Jobs list ----------
const FILTERS = [['all', 'All'], ['unpaid', '❌ Not paid'], ['partial', '❌/✅ Partly'], ['never', '😭 Never'], ['paid', '✅ Paid']];
function renderFilters() { $('filters').innerHTML = FILTERS.map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join(''); $('owed').classList.toggle('on', filter === 'open'); }
$('filters').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; filter = b.dataset.f; renderFilters(); renderJobs(); };
$('q').oninput = () => renderJobs();
$('owed').onclick = () => { filter = filter === 'open' ? 'all' : 'open'; renderFilters(); renderJobs(); };
$('sortBtn').onclick = () => openSheet(`<h3>Sort jobs</h3>` + Object.entries(SORTS).map(([k, l]) =>
  `<button class="opt ${sortMode() === k ? 'on' : ''}" data-sort="${k}"><span class="l">${l}<small>${{ client: 'Grouped by client, newest work on top', az: 'Clients A–Z, jobs A–Z inside each client', recent: 'One list, newest job on top' }[k]}</small></span></button>`).join(''),
  sh => sh.onclick = e => { const b = e.target.closest('[data-sort]'); if (!b) return; setSetting('sort', b.dataset.sort); closeSheet(); });
const sortMode = () => settings().sort || 'client';
const tag = (c, sm) => `<span class="tag ${sm ? 'sm' : ''}" style="background:${esc(c.color || '#8B919C')}">${esc(c.code)}</span>`;

function feeText(j) {
  if (j.status === 'partial' && j.owed_left) return money(j.owed_left) + ' left';
  if (j.earned != null) return money(Math.abs(j.earned) >= 1000 ? Math.round(j.earned) : j.earned) + (j.billing === 'hourly' && j.noRate ? '+' : ''); // whole dollars once it's in the thousands, like the job page
  return '';
}
function row(j, withTag) {
  return `<label class="row" data-j="${j.id}" role="button" tabindex="0"><input type="checkbox" switch class="hz" tabindex="-1" aria-hidden="true">
    <span class="tick" style="background:${esc(j.client.color)}"></span>
    <div class="main"><div class="t">${withTag ? tag(j.client, 1) : ''}${esc(j.title)}</div>
      <div class="m"><span>${hrs(j.hours)}</span>${j.perHr && j.billing !== 'hourly' ? `<span>${money(Math.round(j.perHr))}/h</span>` : ''}<span>${rowDate(j.entries[0]?.start_at)}</span></div></div>
    <div class="right"><div class="fee ${feeText(j) ? '' : 'none'}">${feeText(j) || 'no fee'}</div>${j.billing === 'hourly' && j.rHi ? `<div class="m" style="justify-content:flex-end">${rateText(j)}</div>` : ''}</div>
    <button class="stat" data-st="${j.id}" aria-label="Payment status: ${ST[j.status].l}">${ST[j.status].e}</button>
  </label>`;
}
let azOn = false;
const fold = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").toLowerCase(); // Café = cafe, Joe’s = Joe's
const azLetter = c => { const f = fold(c); return /^[a-z]/.test(f) ? f[0].toUpperCase() : '#'; };
function renderJobs() {
  const q = fold($('q').value.trim());
  const list = M.jobs.filter(j => (filter === 'all' || j.status === filter || (filter === 'open' && (j.status === 'unpaid' || j.status === 'partial'))) && (!q || fold(`${j.client.code} ${j.client.name || ''} ${j.title}`).includes(q)));
  $('count').textContent = list.length + (list.length === 1 ? ' job' : ' jobs');
  $('sortBtn').textContent = SORTS[sortMode()];
  const open = M.jobs.filter(j => j.status === 'unpaid' || j.status === 'partial');
  const known = open.reduce((s, j) => s + (j.status === 'partial' ? (j.owed_left || 0) : (j.earned || 0)), 0);
  $('owed').innerHTML = `<div><b>${open.length} ${open.length === 1 ? 'job' : 'jobs'}</b> <span>not fully paid</span></div><span>${known ? money(known) + ' known' : ''}</span>`;
  const mode = sortMode(); let html = '';
  if (mode === 'recent') {
    list.sort((a, b) => b.last.localeCompare(a.last));
    html = list.length ? `<div class="group"><div class="list">${list.map(j => row(j, true)).join('')}</div></div>` : '';
  } else {
    const by = new Map();
    for (const j of list) { const k = j.client.code; if (!by.has(k)) by.set(k, []); by.get(k).push(j); }
    let groups = [...by.entries()];
    if (mode === 'az') {
      groups.sort((a, b) => (a[0] === 'Other') - (b[0] === 'Other') || (azLetter(a[0]) === '#') - (azLetter(b[0]) === '#') && 0 || (azLetter(b[0]) === '#') - (azLetter(a[0]) === '#') || fold(a[0]).localeCompare(fold(b[0]), undefined, { numeric: true }));
      groups.forEach(g => g[1].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true })));
    } else {
      groups.forEach(g => g[1].sort((a, b) => b.last.localeCompare(a.last)));
      groups.sort((a, b) => (a[0] === 'Other') - (b[0] === 'Other') || b[1][0].last.localeCompare(a[1][0].last));
    }
    html = groups.map(([code, js]) => `<div class="group" data-l="${code === 'Other' ? '' : azLetter(code)}"><div class="ghead">${tag(js[0].client)}${js[0].client.name ? `<span class="nm">${esc(js[0].client.name)}</span>` : ''}<span class="n">${js.length}</span><span class="bar"></span></div><div class="list">${js.map(j => row(j)).join('')}</div></div>`).join('');
  }
  azOn = mode === 'az' && !q && list.length > 15;
  const ls = azOn ? [...new Set(list.filter(j => j.client.code !== 'Other').map(j => azLetter(j.client.code)))].sort((a, b) => (b === '#') - (a === '#') || a.localeCompare(b)) : [];
  $('azBar').innerHTML = ls.map(l => `<span data-az="${l}">${l}</span>`).join('');
  $('azBar').hidden = !(azOn && screen === 'jobs'); $('s-jobs').classList.toggle('azon', azOn);
  $('jobList').innerHTML = html || (M.jobs.length
    ? '<p class="note">No jobs match. Clear the search or pick another filter.</p>'
    : '<div class="empty"><b>No jobs yet</b>Tap + to add one, or import your HoursTracker history in Settings.</div>');
  renderLive(); renderSync(); azPlace(); // after the live banner and list are in place
}
$('jobList').onclick = e => {
  if (e.target.classList.contains('hz')) return; // the hidden switch flipping (that is the buzz)
  const hr = e.target.closest('[data-j]');
  if (holdFired) { holdFired = false; if (hr && !e.target.closest('[data-st]')) { peekNow(hr.dataset.j); return; } } // let the switch flip: iOS buzzes for a finger flipping a switch
  e.preventDefault();
  const s = e.target.closest('[data-st]'); if (s) { e.stopPropagation(); openStatus(s.dataset.st); return; }
  const r = e.target.closest('[data-j]'); if (r) openJob(r.dataset.j, r);
};
$('jobList').onkeydown = e => { if (e.key === 'Enter' && e.target.dataset.j) openJob(e.target.dataset.j); };
function renderSync() {
  const n = S.outbox.length, f = S.failed.length;
  $('sync').textContent = S.demo ? 'Demo mode: saved on this device only'
    : S.status === 'offline' ? `Offline. ${n} change${n === 1 ? '' : 's'} will sync when you're back online.`
    : S.status === 'syncing' ? 'Syncing…' : '';
  // a problem shows on every screen, not just at the bottom of Jobs
  const bar = $('syncBar'), why = S.lastError || '';
  const plain = /column|schema cache/i.test(why) ? 'the database needs the newest Hours_update SQL run in Supabase' : why;
  bar.hidden = S.demo || !(f || S.status === 'error');
  requestAnimationFrame(() => document.body.style.setProperty('--barH', bar.hidden ? '0px' : bar.offsetHeight + 8 + 'px')); // lists scroll clear of the bar
  if (!bar.hidden) bar.innerHTML = `<span>${f ? `${f} change${f === 1 ? '' : 's'} couldn't be saved online` : 'Sync problem'}${plain ? ': ' + esc(plain) : ''}</span><span class="sbb"><button id="sbRetry">Try again</button>${f ? '<button id="sbDrop">Discard</button>' : ''}</span>`;
  if (!bar.hidden) {
    $('sbRetry').onclick = () => (f ? S.retryFailed() : S.refresh());
    if ($('sbDrop')) $('sbDrop').onclick = () => { if (confirm(`Discard ${f} change${f === 1 ? '' : 's'} that couldn't be saved? The app will show what's saved online.`)) S.dropFailed(); };
  }
}

// ---------- status ----------
function openStatus(id) {
  const j = S.data.jobs.find(x => x.id === id);
  openSheet(`<h3>${esc(j.title)}</h3>` + Object.entries(ST).map(([k, v]) =>
    `<button class="opt ${j.status === k ? 'on' : ''}" data-set="${k}"><span class="e">${v.e}</span><span class="l">${v.l}${v.s ? `<small>${v.s}</small>` : ''}</span></button>` +
    (k === 'partial' ? `<div class="left">Still owed <input class="money" inputmode="decimal" id="leftIn" placeholder="$ optional" value="${j.owed_left ?? ''}"></div>` : '')).join(''),
    sh => { moneyInput($('leftIn'));
      $('leftIn').addEventListener('blur', () => {
        const v = num($('leftIn').value), cur = S.data.jobs.find(x => x.id === id);
        if (v == null) { if (cur.status === 'partial' && cur.owed_left != null) S.put('jobs', { ...cur, owed_left: null }); return; } // cleared the amount
        if (cur.status === 'partial' && cur.owed_left === v) return;
        S.put('jobs', { ...cur, status: 'partial', owed_left: v });
        sh.querySelectorAll('[data-set]').forEach(b => b.classList.toggle('on', b.dataset.set === 'partial'));
      });
      sh.onclick = e => {
      const b = e.target.closest('[data-set]'); if (!b) return;
      const v = parseFloat(($('leftIn').value || '').replace(/[$,]/g, ''));
      S.put('jobs', { ...S.data.jobs.find(x => x.id === id), status: b.dataset.set, owed_left: b.dataset.set === 'partial' && !isNaN(v) ? v : null });
      $('leftIn').value = ''; closeSheet(); /* emptied first, so closing doesn't save the amount back as partly paid */ toast(`Marked ${ST[b.dataset.set].e} ${ST[b.dataset.set].l.toLowerCase()}`);
    }; });
}

// ---------- job detail ----------
function openJob(id, from) { cur = id; show('job', from ? { from } : { dir: 1 }); }
function renderJob() {
  const j = M.jobs.find(x => x.id === cur); if (!j) { show('jobs'); return; }
  const run = M.running && M.running.job_id === j.id ? M.running : null;
  const otherRun = M.running && !run ? M.jobs.find(x => x.id === M.running.job_id) : null;
  const onBreak = run && (run.breaks || []).some(b => !b.end);
  const byMonth = new Map();
  for (const e of j.entries) { const k = d(e.start_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(e); }
  $('s-job').innerHTML = `
    <div class="nav"><button id="back"><svg viewBox="0 0 12 20" width="12" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2L2 10l8 8"/></svg>Jobs</button><button id="editJob">Edit</button></div>
    ${tag(j.client)}
    <div class="dtitle">${esc(j.title)}</div>
    ${factsHtml(j)}
    <div class="clockarea">
    ${run ? `<div class="timer"><div class="big" id="tBig"></div><small id="tSub"></small></div>${Date.now() - new Date(run.start_at) > 14 * 36e5 ? `<p class="warn">Clocked in since ${sinceT(run.start_at)}. Forgot to clock out? Tap Clock out and pick when you stopped.</p>` : ''}
      <label class="clockbig stop hold" id="clockOut" role="button" tabindex="0">${HZ}Clock out</label>
      <div class="btnrow one"><label class="btn2 brkbtn hold" id="breakBtn" role="button" tabindex="0">${HZ}${onBreak ? 'End break' : 'Start break'}</label></div>
      <div class="btnrow"><button class="btn2 sm" id="adjustIn">Change clock-in</button>${onBreak ? '<button class="btn2 sm" id="adjustBrk">Change break start</button>' : `<button class="btn2 sm" id="addEntry2">Add entry</button>`}</div>`
    : otherRun ? `<p class="note">You're clocked in on ${esc(otherRun.title)}. Clock out there first.</p><button class="btn2" style="width:100%" id="goRun">Go to ${esc(otherRun.title)}</button><div class="btnrow one"><button class="btn2 sm" id="addEntry">Add entry</button></div>`
    : `<label class="clockbig hold" id="clockIn" role="button" tabindex="0">${HZ}Clock in</label><div class="btnrow one"><button class="btn2 sm" id="addEntry">Add entry</button></div>`}
    </div>
    <button class="statusbtn" id="jStatus"><span>${ST[j.status].e}&nbsp;&nbsp;${ST[j.status].l}${j.status === 'partial' && j.owed_left ? ', ' + money(j.owed_left) + ' left' : ''}</span><span>Change</span></button>
    <div class="card notes"><textarea id="jNotes" rows="1" placeholder="Notes: invoices sent, what's left to bill…">${esc(j.notes || '')}</textarea></div>
    ${j.entries.length ? [...byMonth.entries()].map(([m, es]) => `<div class="month">${m}<span>${hrs(es.reduce((s, e) => s + I.entryHours(e), 0))}</span></div><div class="list">${es.map(e => entryRow(e)).join('')}</div>`).join('')
      : '<p class="note">No time on this job yet.</p>'}`;
  $('back').onclick = () => show('jobs', { back: true });
  $('editJob').onclick = () => editJob(j.id);
  $('jStatus').onclick = () => openStatus(j.id);
  if ($('infoBtn')) $('infoBtn').onclick = () => { infoOpen = !infoOpen; $('infoBox').hidden = !infoOpen; $('infoBtn').classList.toggle('on', infoOpen); };
  if ($('addEntry2')) $('addEntry2').onclick = () => editEntry(null, j.id);
  $('s-job').querySelectorAll('[data-e]').forEach(b => b.onclick = () => editEntry(b.dataset.e));
  const nt = $('jNotes'); grow(nt);
  nt.oninput = () => { grow(nt); clearTimeout(nt.t); nt.t = setTimeout(() => saveNotes(j.id, nt.value), 700); };
  nt.onblur = () => { clearTimeout(nt.t); saveNotes(j.id, nt.value); };
  if ($('addEntry')) $('addEntry').onclick = () => editEntry(null, j.id);
  $('s-job').querySelectorAll('[data-setedit]').forEach(b => b.onclick = () => editJob(j.id));
  if ($('clockIn')) {
    pickBtn($('clockIn'), () => askTime('Clock in at', nowISO(), t => clockIn(j.id, t)));
  }
  if ($('goRun')) $('goRun').onclick = () => openJob(otherRun.id);
  if (run) {
    pickBtn($('clockOut'), () => askTime('Clock out at', nowISO(), t => clockOut(run, t), null, { ahead: END_AHEAD }));
    pickBtn($('breakBtn'), () => askTime(onBreak ? 'End break at' : 'Start break at', nowISO(), t => toggleBreak(run, t), null, onBreak ? { ahead: END_AHEAD } : null));
    $('adjustIn').onclick = () => askTime('Clocked in at', run.start_at, t => withFresh(run.id, run => {
      if ((run.breaks || []).some(b => new Date(b.start) < new Date(t))) { toast('That’s after a break started'); return false; }
      if (future(t)) { toast('That’s in the future'); return false; }
      const clash = overlapAt(t, run.id); if (clash && clashOk !== clash.id + t) { clashOk = clash.id + t; toast(clashText(clash)); return false; }
      clashOk = null; S.put('entries', { ...run, start_at: t }); toast('Clocked in at ' + fmtT(t)); return true; }));
    if ($('adjustBrk')) $('adjustBrk').onclick = () => {
      const ob = run.breaks.find(b => !b.end); if (!ob) return;
      askTime('Break started at', ob.start, t => withFresh(run.id, run => {
        const bi = run.breaks.findIndex(b => !b.end); if (bi < 0) { toast('That break already ended'); closeSheet(); return false; }
        if (new Date(t) < new Date(run.start_at)) { toast('That’s before you clocked in'); return false; }
        if (future(t)) { toast('That’s in the future'); return false; }
        if (run.breaks.some((b, i) => i !== bi && b.end && new Date(b.end) > new Date(t))) { toast('That overlaps an earlier break'); return false; }
        const br = run.breaks.map((b, i) => i === bi ? { ...b, start: t } : b);
        S.put('entries', { ...run, breaks: br }); toast('Break started ' + fmtT(t)); return true; }));
    };
  }
  tick();
}
let infoOpen = false;
function factsHtml(j) {
  const c = (l, v, cls) => `<div class="${cls || ''}"><small>${l}</small><b>${v}</b></div>`;
  const R = v => v == null ? '—' : money(Math.round(v));
  const F = v => money(Math.abs(v) >= 1000 ? Math.round(v) : v); // whole dollars from $1,000 up, like the list
  const cells = j.billing === 'flat'
    ? [c('Fee', j.fee != null ? F(j.fee) : '—'), c('Worth', j.worth != null ? (j.hours ? R(j.worth) + (j.noRate ? '+' : '') : '—') : '<button class="set" data-setedit>Set in Edit</button>'), c('Hours', hrs(j.hours)), c('Real rate', j.perHr ? money(Math.round(j.perHr)) + '/h' : '—')]
    : j.billing === 'hourly'
    ? [c('Earned', j.earned != null ? F(j.earned) + (j.noRate ? '+' : '') : '—'), c('Rate', j.rHi ? rateText(j) : '<button class="set" data-setedit>Set in Edit</button>'), c('Hours', hrs(j.hours)), c('Overtime', j.otHours ? hrs(j.otHours) : '—')]
    : [c('Hours', hrs(j.hours)), c('Pay', 'None')];
  const info = rateNotes(j);
  return `<div class="facts strip${info ? ' hasinfo' : ''}" style="--n:${cells.length}">${cells.join('')}${info ? `<button id="infoBtn" class="info${infoOpen ? ' on' : ''}" aria-label="Rate details">i</button>` : ''}</div>` +
    (info ? `<div id="infoBox"${infoOpen ? '' : ' hidden'}>${info}</div>` : '');
}
function entryMoney(e, j) {
  if (!j) return null;
  const ps = (M.parts || {})[e.id] || [];
  // flat fee: the entry's share of the fee (same as the export); hourly: its hours at its rate
  if (j.billing === 'flat') return j.perHr && e.end_at ? j.perHr * I.entryHours(e) : null; // a running entry gets its share once it's finished
  const r = rateOf(e, j); if (r && j.billing === 'hourly') return r * ps.reduce((s, p) => s + p[0] * p[1], 0);
  return null;
}
function rateNotes(j) {
  const out = [];
  if (j.billing === 'flat') {
    if (j.fee && j.perHr) out.push(`${money(j.fee)} flat fee ÷ ${hrs(j.doneH)} tracked = <b>${money(Math.round(j.perHr))} an hour</b>`); // finished time only, so the math adds up
    else if (j.fee && j.hours) out.push('Clock out to see what this fee pays per hour.');
    else if (j.fee) out.push('Clock in as you work to see what this fee pays per hour.');
    if (j.worth != null && j.hours) {
      const diff = (j.fee || 0) - j.worth;
      out.push(`At your ${rateText(j)} rate${j.otHours ? ' with overtime' : ''}, this work is worth <b>${money(Math.round(j.worth))}${j.noRate ? '+' : ''}</b>` +
        (j.noRate ? '.' : j.fee ? `. The fee is ${money(Math.round(Math.abs(diff)))} ${diff >= 0 ? 'over' : 'under'} that.` : '.'));
    } else if (j.fee && j.hours) out.push('Add your hourly rate in Edit to compare it with the fee.');
  }
  if (j.noRate) out.push(`${j.noRate} entr${j.noRate === 1 ? 'y' : 'ies'} (${hrs(j.noRateH)}) ${j.noRate === 1 ? 'has' : 'have'} no hourly rate, so ${j.billing === 'flat' ? 'Worth' : 'Earned'} leaves ${j.noRate === 1 ? 'it' : 'them'} out (the + means "at least"). Set the job's rate in Edit, or give ${j.noRate === 1 ? 'that entry' : 'those entries'} a rate.`);
  if (j.otHours) out.push(`Overtime: ${otText(j.ot)}` + (j.billing === 'hourly' && j.earned != null ? `. Earned ${money(j.earned)}${j.noRate ? '+' : ''} in total.` : '.'));
  return out.length ? `<div class="ratenote">${out.map(x => `<p>${x}</p>`).join('')}</div>` : '';
}
function grow(t) { if (!t) return; t.style.height = 'auto'; t.style.height = Math.max(44, t.scrollHeight) + 'px'; }
function saveNotes(id, v) { const j = S.data.jobs.find(x => x.id === id); if (!j) return; const n = v.trim() || null; if ((j.notes || null) !== n) S.put('jobs', { ...j, notes: n }); }
function entryRow(e, withJob) {
  const acts = `<button class="sa ed" data-sed="${e.id}">Edit</button><button class="sa del" data-sdel="${e.id}">Delete</button>`;
  return `<div class="swipe"><div class="acts l">${acts}</div><div class="acts r">${acts}</div>${entryRowInner(e, withJob)}</div>`;
}
function entryRowInner(e, withJob) {
  const jj = M.jobs.find(x => x.id === e.job_id); const j = withJob ? jj : null; const em = entryMoney(e, jj);
  const nb = (e.breaks || []).length;
  return `<button class="entry ${e.end_at ? '' : 'running'}" data-e="${e.id}"><div>
    <div class="d">${j ? tag(j.client, 1) + esc(j.title) : fmtDay(e.start_at)}</div>
    <div class="s">${fmtT(e.start_at)} – ${e.end_at ? fmtT(e.end_at) + (dayKey(d(e.end_at)) !== dayKey(d(e.start_at)) ? ' <small class="nd">next day</small>' : '') : 'now'}${nb ? `&nbsp;&nbsp;${nb} break${nb > 1 ? 's' : ''}` : ''}${otBadge(e)}</div>
    ${e.comment ? `<div class="c">${esc(e.comment)}</div>` : ''}</div><div class="h">${hrs(I.entryHours(e))}${em != null ? `<small class="${jj.billing === 'hourly' ? 'earn' : ''}">${money(Math.round(em * 100) / 100)}</small>` : ''}</div></button>`;
}

// ---------- clocking ----------
const future = (t, ahead = 15) => new Date(t) - Date.now() > ahead * 6e4; // starts: up to 15 min ahead
const END_AHEAD = 12 * 60; // ends and clock-outs: up to 12 hours ahead ("I'm stopping at 6")
const aheadText = a => a >= 60 ? (a / 60) + ' hours' : a + ' min';
// the entry as it is now (a sync or another device may have changed it while a wheel was open)
function withFresh(id, fn) {
  const r = S.data.entries.find(e => e.id === id);
  if (!r || r.end_at) { toast('That entry changed on another device. Showing the latest.'); closeSheet(); render(); return false; }
  return fn(r);
}
// another entry that overlaps time from t until now (or until its own end)
function overlapAt(t, exceptId) {
  const a = +new Date(t), z = Math.max(Date.now(), a);
  return S.data.entries.find(x => x.id !== exceptId && x.end_at && +new Date(x.end_at) > a && +new Date(x.start_at) < z);
}
let clashOk = null;
const clashText = x => { const j = S.data.jobs.find(y => y.id === x.job_id); return `That overlaps ${j ? j.title : 'an entry'}, ${fmtDay(x.start_at)} ${fmtT(x.start_at)}–${fmtT(x.end_at)}. Tap again to keep both.`; };
function clockIn(jobId, t) {
  if (M.running) { toast('Already clocked in'); return false; }
  if (future(t)) { toast('That’s in the future'); return false; }
  const clash = overlapAt(t); if (clash && clashOk !== clash.id + t) { clashOk = clash.id + t; toast(clashText(clash)); return false; }
  clashOk = null;
  S.put('entries', { id: S.uuid(), job_id: jobId, start_at: t, end_at: null, breaks: [], comment: null });
  closeSheet(); toast('Clocked in at ' + fmtT(t)); return true;
}
function clockOut(run0, t) { return withFresh(run0.id, run => {
  if (new Date(t) < new Date(run.start_at)) { toast('Clock-out has to be after clock-in'); return false; }
  if (future(t, END_AHEAD)) { toast('That’s more than 12 hours ahead'); return false; }
  const ob = (run.breaks || []).find(b => !b.end);
  if (ob && new Date(t) < new Date(ob.start)) { toast('That’s before your break started at ' + fmtT(ob.start)); return false; }
  if ((run.breaks || []).some(b => new Date(b.start) >= new Date(t))) { toast('That’s before a break started'); return false; }
  const long = (new Date(t) - new Date(run.start_at)) / 36e5;
  if (long > 16 && clashOk !== 'long' + run.id + t) { clashOk = 'long' + run.id + t; toast(`That makes a ${hrs(long)} shift. Check the day, or tap again to keep it.`); return false; }
  clashOk = null;
  const breaks = (run.breaks || []).map(b => !b.end || new Date(b.end) > new Date(t) ? { ...b, end: t } : b); // a break planned to end later stops at clock-out
  const h = I.entryHours({ ...run, end_at: t, breaks });
  closeSheet();
  if (h <= 0 && !run.comment && run.rate == null && run.ot_rate == null) { // clocked in and straight back out: don't keep an empty entry
    S.remove('entries', run.id); toast('Nothing tracked, so the entry was removed', () => { S.put('entries', run); toast('Clocked in again'); }); return true;
  }
  S.put('entries', { ...run, end_at: t, breaks });
  toast(`Clocked out at ${fmtT(t)} · ${hrs(h)}`); return true;
}); }
function toggleBreak(run0, t) { return withFresh(run0.id, run => {
  const br = [...(run.breaks || [])]; const open = br.findIndex(b => !b.end);
  if (new Date(t) < new Date(run.start_at)) { toast('That’s before you clocked in'); return false; }
  if (future(t, open >= 0 ? END_AHEAD : 15)) { toast(open >= 0 ? 'That’s more than 12 hours ahead' : 'That’s in the future'); return false; }
  if (open >= 0) { if (new Date(t) < new Date(br[open].start)) { toast('That’s before the break started'); return false; } br[open] = { ...br[open], end: t }; }
  else {
    if (br.some(b => b.end && new Date(b.end) > new Date(t))) { toast('That overlaps an earlier break'); return false; }
    br.push({ start: t, end: null });
  }
  S.put('entries', { ...run, breaks: br }); toast(open >= 0 ? 'Break ended ' + fmtT(t) : 'On break from ' + fmtT(t)); return true;
}); }
function otBadge(e) {
  const ps = (M.parts || {})[e.id] || []; const top = Math.max(1, ...ps.map(p => p[1]));
  if (top <= 1) return '';
  const ot = ps.filter(p => p[1] > 1).reduce((s, p) => s + p[0], 0), all = ps.reduce((s, p) => s + p[0], 0);
  return `<span class="otb">${ot < all - 1e-6 ? hrs(ot) + ' OT' : mult(top)}</span>`;
}
// Scroll wheel of times in 15-minute steps (5 when rounding is off), plus a row of days.
function agoText(x) {
  const m = Math.round((Date.now() - x) / 6e4), a = Math.abs(m);
  if (a < 1) return 'right now';
  const D = a / 1440, s = a < 60 ? a + ' min' : a < 2880 ? Math.floor(a / 60) + 'h' + (a % 60 ? ' ' + (a % 60) + 'm' : '')
    : D < 60 ? Math.round(D) + ' days' : D < 730 ? Math.round(D / 30.4) + ' months' : Math.round(D / 365) + ' years';
  return m > 0 ? s + ' ago' : 'in ' + s;
}
function askTime(title, initial, done, back, opt) {
  const ahead = (opt && opt.ahead) || 15;
  const st = roundOn() ? 15 : 5, IH = 44;
  let cur = new Date(initial); // shown and saved as it is (e.g. an old 10:07) until the wheel is moved
  const startOf = x => { const y = new Date(x); y.setHours(0, 0, 0, 0); return y; };
  const days = []; for (let i = -6; i <= 1; i++) { const y = startOf(new Date()); y.setDate(y.getDate() + i); days.push(y); } // oldest left, Tomorrow far right
  if (!days.some(x => +x === +startOf(cur))) days.unshift(startOf(cur));
  const slots = []; for (let m = 0; m < 1440; m += st) slots.push(m);
  const lab = m => { const x = new Date(2000, 0, 1, 0, m); return fmtT(x.toISOString()); };
  openSheet(`<div class="sheethead"><button id="tCancel">${back ? 'Back' : 'Cancel'}</button><h3>${title}</h3><button id="tOk">Done</button></div>
    <div class="when" id="tWhen"></div>
    <div class="chips days" id="tDays" style="margin:0 -16px 10px"><label class="chip">Other date…<input type="date" id="tDate"></label>${days.map(x => `<button class="chip" data-day="${+x}">${dayLabel(x)}</button>`).join('')}</div>
    <div class="wheelrow"><div class="wheelbox"><div class="band"></div><div class="wheel" id="tWheel"><div class="pad"></div>${slots.map(m => `<div class="wi" data-m="${m}">${lab(m)}</div>`).join('')}<div class="pad"></div></div></div>
      <div class="ampm" id="tAmPm"><button data-ap="0">AM</button><button data-ap="1">PM</button></div></div>
    <button class="tgo ${/clock(ed)? in/i.test(title) ? 'go' : /clock out/i.test(title) ? 'stop' : /break/i.test(title) ? 'brk' : ''}" id="tGo"><b id="tGoL"></b><small id="tAgo"></small></button>`,
    sh => {
      const wh = $('tWheel'); let lock = false;
      const show = () => {
        $('tWhen').textContent = fmtWhen(cur.toISOString());
        const far = future(cur, ahead); $('tGo').classList.toggle('off', far); $('tOk').disabled = far;
        $('tGoL').textContent = far ? 'Too far ahead' : title + ' ' + fmtT(cur.toISOString()); $('tAgo').textContent = far ? `Pick a time up to ${aheadText(ahead)} from now` : agoText(cur);
        const pm = cur.getHours() >= 12; $('tAmPm').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.ap === '1') === pm));
        const k = +startOf(cur); sh.querySelectorAll('[data-day]').forEach(b => b.classList.toggle('on', +b.dataset.day === k));
        const mins = Math.round((cur.getHours() * 60 + cur.getMinutes()) / st) * st; wh.querySelectorAll('.wi').forEach(w => w.classList.toggle('on', +w.dataset.m === mins));
      };
      const toSlot = (smooth) => { const mins = cur.getHours() * 60 + cur.getMinutes(); lock = true; wh.scrollTo({ top: Math.round(mins / st) * IH, behavior: smooth ? 'smooth' : 'auto' }); setTimeout(() => lock = false, smooth ? 400 : 50); };
      wh.onscroll = () => {
        if (lock || !$('tWhen')) return; // the card already closed while the wheel was still coasting
        const i = Math.max(0, Math.min(slots.length - 1, Math.round(wh.scrollTop / IH)));
        const x = startOf(cur); x.setMinutes(slots[i]); if (+x !== +cur) { cur = x; show(); }
      };
      wh.onclick = e => { const w = e.target.closest('.wi'); if (!w) return; const x = startOf(cur); x.setMinutes(+w.dataset.m); cur = x; show(); toSlot(true); };
      $('tDays').onclick = e => { const b = e.target.closest('[data-day]'); if (!b) return; const x = new Date(+b.dataset.day); x.setHours(cur.getHours(), cur.getMinutes()); cur = x; show(); };
      $('tDate').onchange = () => { const v = $('tDate').value; if (!v) return; const [y, mo, dd] = v.split('-').map(Number); const x = new Date(y, mo - 1, dd, cur.getHours(), cur.getMinutes()); cur = x; show(); };
      $('tAmPm').onclick = e => { const b = e.target.closest('[data-ap]'); if (!b) return; const pm = cur.getHours() >= 12; if ((b.dataset.ap === '1') === pm) return;
        const x = new Date(cur); x.setHours(cur.getHours() + (pm ? -12 : 12)); cur = x; show(); toSlot(true); };
      $('tCancel').onclick = () => back ? back() : closeSheet();
      if (back) sheetBack = back;
      $('tOk').onclick = $('tGo').onclick = () => { if (future(cur, ahead)) return; const v = cur.toISOString(); if (back) done(v); else if (done(v) !== false && $('sheet').querySelector('#tWheel')) closeSheet(); };
      show(); requestAnimationFrame(() => { if (!$('tDays')) return; /* already closed */ toSlot(false); const dd = $('tDays'), on = dd.querySelector('.chip.on'); if (on) dd.scrollLeft = on.offsetLeft - dd.clientWidth / 2 + on.offsetWidth / 2; });
    });
}

// ---------- live timer ----------
function clockStr(h) { const s = Math.max(0, Math.floor(h * 3600)); return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; }
function renderLive() {
  const run = M.running;
  if (!run) { $('liveSlot').innerHTML = ''; clearInterval(timerInt); timerInt = null; return; }
  const j = M.jobs.find(x => x.id === run.job_id); if (!j) return;
  const onBreak = (run.breaks || []).some(b => !b.end);
  $('liveSlot').innerHTML = `<button class="live ${onBreak ? 'onbreak' : ''}" id="liveBtn"><span class="dot"></span><span class="t">${esc(j.title)}<br><small>${onBreak ? 'On break' : 'Clocked in since ' + sinceT(run.start_at)}</small></span><span class="clock" id="lClock"></span></button>`;
  $('liveBtn').onclick = () => openJob(j.id);
  if (!timerInt) timerInt = setInterval(tick, 1000);
  tick();
}
function tick() {
  const run = M.running; if (!run) return;
  const t = clockStr(I.entryHours(run));
  if ($('lClock')) $('lClock').textContent = t;
  if ($('tBig')) {
    const ob = (run.breaks || []).find(b => !b.end || new Date(b.end) > Date.now()), j = M.jobs.find(x => x.id === run.job_id);
    const wait = new Date(run.start_at) - Date.now();
    $('tBig').textContent = t;
    if (wait > 0) { $('tSub').textContent = `Counting from ${fmtT(run.start_at)} · in ${Math.ceil(wait / 6e4)} min`; return; }
    let pay = '';
    if (j && rateOf(run, j) && j.billing !== 'none') { // same-day overtime included, as on the entry once you clock out
      const k = dayKey(d(run.start_at)), P = payParts(j, j.entries.filter(e => dayKey(d(e.start_at)) === k));
      pay = ' · ' + (j.billing === 'flat' ? 'worth ' : '') + money(Math.round(rateOf(run, j) * (P.per[run.id] || []).reduce((s, p) => s + p[0] * p[1], 0)));
    }
    $('tSub').textContent = (ob ? 'On break since ' + sinceT(ob.start) + ' · in since ' + sinceT(run.start_at) : 'Since ' + sinceT(run.start_at)) + pay;
  }
}

// ---------- edit job ----------
function editJob(id) {
  const isNew = !id;
  const j = isNew ? { id: S.uuid(), client_id: S.data.clients[0]?.id || null, title: '', billing: 'flat', fee: null, rate: null, status: 'unpaid', owed_left: null, overtime: { ...OT_DEF }, created_at: new Date().toISOString() } : { ...S.data.jobs.find(x => x.id === id) };
  const ot = { ...OT_DEF, auto: false, ...(j.overtime || {}) };
  const clients = [...S.data.clients].sort((a, b) => a.code.localeCompare(b.code));
  openSheet(`<div class="sheethead"><button id="jCancel">Cancel</button><h3>${isNew ? 'New job' : 'Edit job'}</h3><button id="jSave">Save</button></div>
    <div class="card">
      <div class="line stack"><span>Job name</span><input id="jTitle" value="${esc(j.title)}" placeholder="Type the job name" autocomplete="off"></div>
      <div class="line"><span>Client</span><select id="jClient">${clients.map(c => `<option value="${c.id}" ${c.id === j.client_id ? 'selected' : ''}>${esc(c.code)}${c.name ? ' (' + esc(c.name) + ')' : ''}</option>`).join('')}<option value="__new">New client…</option></select></div>
      <div class="line" id="jNewRow" hidden><span>Client initials</span><input id="jNewCode" placeholder="e.g. MW" autocapitalize="characters" autocomplete="off"></div>
      <div class="line"><span>Pay</span><div class="seg" id="jBill">${[['flat', 'Flat fee'], ['hourly', 'Hourly'], ['none', 'None']].map(([k, l]) => `<button data-b="${k}" class="${j.billing === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="line" id="jFeeRow"><span>Fee</span><input id="jFee" inputmode="decimal" placeholder="$0" autocomplete="off" value="${j.fee ?? ''}"></div>
      <div class="line" id="jRateRow"><span id="jRateLbl"></span><input id="jRate" inputmode="decimal" placeholder="$0" autocomplete="off" value="${j.rate ?? ''}"></div>
    </div>
    <p class="note" id="jRateNote" style="margin:-6px 8px 14px;text-align:left">Optional. Used only to compare what the work was worth with the flat fee.</p>
    <div class="label">Overtime</div>
    <div class="card">
      <button class="line" id="jOt" type="button"><span>Daily overtime</span><span class="sw ${ot.auto ? 'on' : ''}"></span></button>
      <div id="jOtRows" ${ot.auto ? '' : 'hidden'}>
        <div class="line"><span>After</span><span class="otin"><input id="jA1" inputmode="decimal" value="${ot.after1 ?? ''}" placeholder="10">h&nbsp;&nbsp;at<input id="jR1" inputmode="decimal" value="${ot.rate1 ?? ''}" placeholder="1.5">x</span></div>
        <div class="line"><span>After</span><span class="otin"><input id="jA2" inputmode="decimal" value="${ot.after2 ?? ''}" placeholder="12">h&nbsp;&nbsp;at<input id="jR2" inputmode="decimal" value="${ot.rate2 ?? ''}" placeholder="2">x</span></div>
      </div>
    </div>
    <p class="note" style="margin:-6px 8px 14px;text-align:left">Counted per day on this job. For a rush or weekend, set an overtime rate on the entry itself.</p>
    ${isNew ? '' : '<button class="danger" id="jDel">Delete job</button>'}`,
    sh => {
      let billing = j.billing, otOn = ot.auto;
      moneyInput($('jFee')); moneyInput($('jRate'));
      const syncFee = () => { $('jFeeRow').hidden = billing !== 'flat'; $('jRateRow').hidden = billing === 'none'; $('jRateNote').hidden = billing !== 'flat'; $('jRateLbl').textContent = billing === 'hourly' ? 'Hourly rate' : 'Your hourly rate'; };
      syncFee();
      $('jOt').onclick = () => { otOn = !otOn; $('jOt').querySelector('.sw').classList.toggle('on', otOn); $('jOtRows').hidden = !otOn; };
      $('jBill').onclick = e => { const b = e.target.closest('[data-b]'); if (!b) return; billing = b.dataset.b; $('jBill').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); syncFee(); };
      $('jClient').onchange = () => { $('jNewRow').hidden = $('jClient').value !== '__new'; if (!$('jNewRow').hidden) $('jNewCode').focus(); };
      if (!clients.length) { $('jClient').value = '__new'; $('jNewRow').hidden = false; }
      $('jCancel').onclick = closeSheet;
      $('jSave').onclick = () => {
        const title = $('jTitle').value.trim(); if (!title) { $('jTitle').focus(); toast('Type the job name'); return; }
        const otChk = { a1: num($('jA1').value), a2: num($('jA2').value) };
        if (otOn && otChk.a1 != null && otChk.a2 != null && otChk.a2 <= otChk.a1) { toast('The second overtime step has to start later than the first'); return; }
        let client_id = $('jClient').value;
        if (client_id === '__new') {
          const code = $('jNewCode').value.trim().replace(/\s+/g, ''); if (!code) { $('jNewCode').focus(); toast('Add the client initials'); return; }
          const existing = S.data.clients.find(c => c.code.toLowerCase() === code.toLowerCase());
          if (existing) client_id = existing.id;
          else { const c = { id: S.uuid(), code, name: null, color: LABELS[S.data.clients.length % LABELS.length] }; S.put('clients', c); client_id = c.id; }
        }
        const fee = num($('jFee').value), rate = num($('jRate').value);
        const overtime = { auto: otOn, after1: num($('jA1').value), rate1: num($('jR1').value), after2: num($('jA2').value), rate2: num($('jR2').value) };
        if (otOn && overtime.after1 != null && overtime.after2 != null && overtime.after2 <= overtime.after1) { toast('The second overtime step has to start later than the first'); return; }
        const out = { ...j, title, client_id, billing, fee: billing === 'flat' ? fee : null, rate: billing === 'none' ? null : rate, overtime: otOn || j.overtime ? overtime : null };
        // hourly job, new rate: ask whether past work changes too (a typo fix) or keeps the old rate (a raise)
        const past = S.data.entries.filter(e => e.job_id === j.id && e.end_at && e.rate == null);
        if (!isNew && j.billing === 'hourly' && out.billing === 'hourly' && j.rate && out.rate && out.rate !== +j.rate && past.length &&
            !confirm(`Use ${money(out.rate)}/h for the ${past.length} past entr${past.length === 1 ? 'y' : 'ies'} on this job too?\n\nOK: yes, all of them (fixing a mistake)\nCancel: no, keep ${money(+j.rate)}/h for past work (a raise)`))
          past.forEach(e => S.put('entries', { ...e, rate: +j.rate }));
        S.put('jobs', out); closeSheet(); toast(isNew ? 'Job added' : 'Saved');
        if (isNew) openJob(out.id);
      };
      if ($('jDel')) $('jDel').onclick = () => {
        const n = S.data.entries.filter(e => e.job_id === j.id).length;
        const job = S.data.jobs.find(x => x.id === j.id), es = S.data.entries.filter(e => e.job_id === j.id);
        S.remove('jobs', j.id); closeSheet(); show('jobs', { back: true });
        toast(`Deleted ${j.title}${n ? ` and ${n} entr${n === 1 ? 'y' : 'ies'}` : ''}`, () => { S.put('jobs', job); es.forEach(e => S.put('entries', e)); toast('Job restored'); });
      };
    });
}

// ---------- edit entry ----------
function editEntry(id, jobId) {
  const isNew = !id;
  const base = isNew ? (() => { const end = new Date(nowISO()); return { id: S.uuid(), job_id: jobId, start_at: new Date(end - 36e5).toISOString(), end_at: end.toISOString(), breaks: [], comment: null }; })()
    : S.data.entries.find(e => e.id === id);
  const e = { ...base, breaks: (base.breaks || []).map(b => ({ ...b })) };
  const jobs = [...M.jobs].sort((a, b) => b.last.localeCompare(a.last));
  const OTS = [[null, 'None'], [1.5, '1.5x'], [2, '2x']];
  const isCustom = () => e.ot_rate != null && !OTS.some(o => o[0] === +e.ot_rate);
  const sameDay = (x, y) => dayKey(d(x)) === dayKey(d(y));
  // a time, with its day only when it isn't the entry's day
  const tt = v => (sameDay(v, e.start_at) ? '' : d(v).toLocaleDateString('en-US', Math.abs(new Date(v) - new Date(e.start_at)) > 864e5 ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short' }) + ' ') + fmtT(v);
  const pill = (k, v, lbl) => `<button class="pill" data-t="${k}" data-l="${lbl}">${tt(v)}</button>`;
  const mins = m => m >= 60 ? hrs(m / 60) : Math.round(m) + ' min';
  const brkMin = b => Math.max(0, ((b.end ? new Date(b.end) : new Date()) - new Date(b.start)) / 6e4);
  const dayTitle = () => { const x = d(e.start_at); return x.toLocaleDateString('en-US', x.getFullYear() === new Date().getFullYear() ? { weekday: 'long', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); };
  let overlapOk = null, stash = null, rateTyped = false, leaveOk = false, longOk = null;
  const tm = v => v ? +new Date(v) : null, cents = v => v == null || v === '' ? null : Math.round(+v * 100); // same moment / amount however it's written
  const snap = x => JSON.stringify({ j: x.job_id, s: tm(x.start_at), e: tm(x.end_at), b: (x.breaks || []).map(b => [tm(b.start), tm(b.end)]), c: (x.comment || '').trim() || null, r: cents(x.rate), o: cents(x.ot_rate) });
  const dirty = () => { read(); return snap(e) !== snap(base); };
  // tapping outside or pulling down with unsaved changes asks once instead of throwing them away
  const guard = () => { if (dirty() && leaveOk !== snap(e)) { leaveOk = snap(e); /* warns again if you edit more after the first warning */ sheetBack = guard; $('sheet').style.transform = ''; toast('You have unsaved changes. Tap outside again to discard them.'); return; } closeSheet(); };
  const read = () => { // keep what was typed on the main view before moving to another step
    if (!$('eJob')) return;
    e.job_id = $('eJob').value; e.comment = $('eCom').value.trim() || null; e.rate = num($('eRate').value);
    const on = $('eOt').querySelector('.on')?.dataset.o;
    e.ot_rate = on === 'c' ? num($('eOtV').value) : on ? +on : null;
    if (e.ot_rate != null && e.ot_rate <= 1) e.ot_rate = null;
  };
  const pickTime = (k, lbl, backTo) => {
    const get = k === 'start' ? e.start_at : k === 'end' ? e.end_at : e.breaks[+k.slice(2)][k[1] === 's' ? 'start' : 'end'];
    const isEnd = k === 'end' || k[1] === 'e';
    askTime(lbl, get || nowISO(), v => {
      if (k === 'start') e.start_at = v; else if (k === 'end') e.end_at = v; else e.breaks[+k.slice(2)][k[1] === 's' ? 'start' : 'end'] = v;
      backTo();
    }, backTo, isEnd ? { ahead: END_AHEAD } : null);
  };
  const quarter = () => roundOn() ? 15 : 5;
  const addBreak = () => { // in the largest free gap of the entry, on quarter hours: 30 min, shorter if the gap is short
    const A = +new Date(e.start_at), Z = e.end_at ? +new Date(e.end_at) : Math.max(A, Date.now()), F = quarter() * 6e4;
    const cuts = [A, ...[...e.breaks].sort((x, y) => x.start.localeCompare(y.start)).flatMap(b => [+new Date(b.start), b.end ? +new Date(b.end) : Z]), Z];
    let a = A, z = Z, best = -1; for (let k = 0; k < cuts.length; k += 2) if (cuts[k + 1] - cuts[k] > best) { best = cuts[k + 1] - cuts[k]; a = cuts[k]; z = cuts[k + 1]; }
    const len = Math.max(F, Math.min(30 * 6e4, Math.floor((z - a) / 3 / F) * F)), st = Math.max(a, Math.round((a + (z - a - len) / 2) / F) * F);
    e.breaks.push({ start: new Date(st).toISOString(), end: new Date(Math.min(z, st + len)).toISOString() });
    return e.breaks.length - 1;
  };
  const brkOk = b => !(b.end && new Date(b.end) < new Date(b.start)) && !(new Date(b.start) < new Date(e.start_at)) && !(e.end_at && b.end && new Date(b.end) > new Date(e.end_at));

  // ---- one break, as a step inside the editor ----
  const drawBreak = (i, fresh) => openSheet(`<div class="sheethead"><button id="bBack">Back</button><h3>Edit break</h3><button id="bDone">Done</button></div>
    <div class="subtitle">${esc(dayTitle())}</div>
    <div class="card">
      <div class="line"><span>Start</span>${pill('bs' + i, e.breaks[i].start, 'Break start')}</div>
      <div class="line"><span>End</span>${e.breaks[i].end ? pill('be' + i, e.breaks[i].end, 'Break end') : '<span class="v">On break now</span>'}</div>
      <div class="line"><span>Length</span><span class="v">${mins(brkMin(e.breaks[i]))}</span></div>
    </div>
    <div class="label">Quick length</div>
    <div class="seg wide" id="bLen">${[15, 30, 45, 60].map(m => `<button data-m="${m}" class="${e.breaks[i].end && Math.round(brkMin(e.breaks[i])) === m ? 'on' : ''}">${m === 60 ? '1 hour' : m + ' min'}</button>`).join('')}</div>
    <button class="danger" id="bDel">Remove break</button>`, sh => {
    sheetBack = fresh ? back : done;
    sh.querySelectorAll('[data-t]').forEach(x => x.onclick = () => pickTime(x.dataset.t, x.dataset.l, () => drawBreak(i, fresh)));
    $('bLen').onclick = ev => { const x = ev.target.closest('[data-m]'); if (!x) return; e.breaks[i].end = new Date(+new Date(e.breaks[i].start) + x.dataset.m * 6e4).toISOString(); drawBreak(i, fresh); };
    $('bDel').onclick = () => { e.breaks.splice(i, 1); draw(); };
    $('bBack').onclick = fresh ? back : done; $('bDone').onclick = done;
    function back() { e.breaks.splice(i, 1); draw(); } // a break just added with + Add break is only kept with Done
    function done() { if (!brkOk(e.breaks[i])) { sheetBack = done; toast(e.breaks[i].end && new Date(e.breaks[i].end) < new Date(e.breaks[i].start) ? 'The break ends before it starts' : 'The break has to be inside the entry'); return; } draw(); }
  });

  // ---- the editor ----
  const draw = () => openSheet(`<div class="sheethead"><button id="eCancel">Cancel</button><h3>${isNew ? 'Add entry' : 'Edit entry'}</h3><button id="eSave">Save</button></div>
    <div class="subtitle">${esc(dayTitle())}</div>
    <div class="card">
      <div class="line"><span>Job</span><select id="eJob">${jobs.map(j => `<option value="${j.id}" ${j.id === e.job_id ? 'selected' : ''}>${esc(j.client.code)} ${esc(j.title)}</option>`).join('')}</select></div>
      <div class="line"><span>Start</span>${pill('start', e.start_at, 'Start')}</div>
      <div class="line"><span>End</span>${e.end_at ? pill('end', e.end_at, 'End') : '<span class="v">Still clocked in</span>'}</div>
      <div class="line stack2"><span>Worked</span><span class="v strong" id="eHrs"></span></div>
      <div class="math" id="eMath"></div>
    </div>
    <div class="label">Breaks</div>
    <div class="card" id="eBreaks">${e.breaks.map((b, i) => `<button class="brow" data-b="${i}"><span class="bt">${tt(b.start)} – ${b.end ? tt(b.end) : 'now'}</span><span class="bl">${mins(brkMin(b))}</span><span class="chev">›</span></button>`).join('')}
      <button class="brow add" id="eAddBrk">+ Add break</button></div>
    <div class="label">Hourly rate</div>
    <div class="card"><div class="line"><span>This entry</span><input id="eRate" inputmode="decimal" autocomplete="off" placeholder="${(() => { const jj = S.data.jobs.find(x => x.id === e.job_id); return jj && jj.rate ? money(jj.rate) + ' (job rate)' : '$0'; })()}" value="${e.rate != null ? money(e.rate) : ''}"></div></div>
    <p class="note" style="margin:-6px 8px 14px;text-align:left">Leave blank to use the job's rate.</p>
    <div class="label">Overtime rate</div>
    <div class="card"><div class="line"><span>Whole entry at</span><div class="seg" id="eOt">${OTS.map(([v, l]) => `<button data-o="${v ?? ''}" class="${(e.ot_rate ?? null) === v || (v == null && e.ot_rate == null) ? 'on' : ''}">${l}</button>`).join('')}<button data-o="c" class="${isCustom() ? 'on' : ''}">Other</button></div></div>
      <div class="line" id="eOtC" ${isCustom() ? '' : 'hidden'}><span>Custom rate</span><input id="eOtV" inputmode="decimal" placeholder="e.g. 1.25" value="${isCustom() ? e.ot_rate : ''}"></div></div>
    <p class="note" style="margin:-6px 8px 14px;text-align:left">For a rush or weekend. Daily overtime from the job is added on its own.</p>
    <div class="label">Note</div>
    <div class="card"><div class="line"><textarea id="eCom" rows="2" placeholder="Optional. Included in exports when Notes is on.">${esc(e.comment || '')}</textarea></div></div>
    ${isNew ? '' : '<button class="danger" id="eDel">Delete entry</button>'}`, sh => {
    const upd = () => {
      read(); $('eHrs').textContent = hrs(I.entryHours(e));
      const span = ((e.end_at ? new Date(e.end_at) : new Date()) - new Date(e.start_at)) / 36e5, bm = e.breaks.reduce((t, b) => t + brkMin(b), 0);
      $('eMath').textContent = bm ? `${hrs(span)} clocked − ${mins(bm)} break${e.breaks.length > 1 ? 's' : ''}` : '';
      $('eMath').hidden = !bm;
    };
    sh.oninput = ev => { if (ev.target.id === 'eRate') rateTyped = true; upd(); }; upd(); grow($('eCom'));
    $('eJob').onchange = () => { const jj = S.data.jobs.find(x => x.id === $('eJob').value);
      if (!rateTyped) { e.rate = !isNew && jj && jj.id === base.job_id ? (base.rate ?? null) : null; $('eRate').value = e.rate != null ? money(e.rate) : ''; } // back on its own job: its own rate returns
      $('eRate').placeholder = jj && jj.rate ? money(jj.rate) + ' (job rate)' : '$0'; upd(); };
    $('eOt').onclick = ev => { const b = ev.target.closest('[data-o]'); if (!b) return; $('eOt').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); $('eOtC').hidden = b.dataset.o !== 'c'; if (b.dataset.o === 'c') $('eOtV').focus(); upd(); };
    sh.querySelectorAll('.pill[data-t]').forEach(b => b.onclick = () => { read(); pickTime(b.dataset.t, b.dataset.l, draw); });
    sh.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { read(); drawBreak(+b.dataset.b); });
    $('eAddBrk').onclick = () => { read(); drawBreak(addBreak(), true); };
    sheetBack = guard;
    $('eCancel').onclick = closeSheet;
    $('eSave').onclick = () => {
      read();
      const now0 = isNew ? null : S.data.entries.find(x => x.id === e.id);
      if (!isNew && !now0) { toast('That entry was deleted on another device'); closeSheet(); return; }
      if (now0 && snap(now0) !== snap(base)) { toast('That entry changed on another device. Open it again to edit.'); closeSheet(); return; }
      if (e.end_at && new Date(e.end_at) <= new Date(e.start_at)) { toast('End has to be after start'); return; }
      if (e.breaks.some(b => b.end && new Date(b.end) < new Date(b.start))) { toast('A break ends before it starts'); return; }
      if (e.breaks.some(b => !brkOk(b))) { toast('Breaks have to be between start and end'); return; }
      if ([e.start_at, ...e.breaks.map(b => b.start)].some(x => x && future(x))) { toast('A start is in the future. Pick a time up to 15 min from now.'); return; }
      if ([e.end_at, ...e.breaks.map(b => b.end)].some(x => x && future(x, END_AHEAD))) { toast('An end is more than 12 hours ahead'); return; }
      const sb = [...e.breaks].sort((x, y) => x.start.localeCompare(y.start));
      if (sb.some((b, i) => i && (!sb[i - 1].end || new Date(sb[i - 1].end) > new Date(b.start)))) { toast('Two breaks overlap'); return; }
      const a = new Date(e.start_at), z = e.end_at ? new Date(e.end_at) : new Date();
      const long = (z - a) / 36e5, lk = e.start_at + e.end_at;
      if (long > 24 && longOk !== lk) { longOk = lk; toast(`That's a ${hrs(long)} entry. Check the start and end days, or tap Save again to keep it.`); return; }
      const clash = S.data.entries.find(x => x.id !== e.id && new Date(x.start_at) < z && (x.end_at ? new Date(x.end_at) : new Date()) > a); // any job: you can't work two at once
      const ck = clash && clash.id + lk;
      if (clash && overlapOk !== ck) { overlapOk = ck; const cj = S.data.jobs.find(y => y.id === clash.job_id);
        toast(`Overlaps ${cj && cj.id !== e.job_id ? cj.title + ', ' : ''}${fmtDay(clash.start_at)}, ${fmtT(clash.start_at)}–${clash.end_at ? fmtT(clash.end_at) : 'now'}. Tap Save again to keep both.`); return; }
      S.put('entries', e); closeSheet(); toast(isNew ? 'Entry added' : 'Saved');
    };
    if ($('eDel')) $('eDel').onclick = () => { const old = S.data.entries.find(x => x.id === e.id); S.remove('entries', e.id); closeSheet(); toast('Entry deleted', () => { S.put('entries', old); toast('Entry restored'); }); };
  });
  draw();
}

// ---------- Entries tab ----------
let entryLimit = 200;
function renderEntries() {
  const all = [...S.data.entries].sort((a, b) => b.start_at.localeCompare(a.start_at));
  const byDay = new Map();
  for (const e of all.slice(0, entryLimit)) { const x = d(e.start_at); const k = x.toLocaleDateString('en-US', x.getFullYear() === new Date().getFullYear() ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  $('entryList').innerHTML = all.length ? [...byDay.entries()].map(([k, es]) => `<div class="month">${k}<span>${hrs(es.reduce((s, e) => s + I.entryHours(e), 0))}</span></div><div class="list">${es.map(e => entryRow(e, true)).join('')}</div>`).join('')
    + (all.length > entryLimit ? `<button class="ghost" id="more">Show more (${all.length - entryLimit} older)</button>` : '')
    : '<div class="empty"><b>No entries yet</b>Clock in on a job and your time shows up here.</div>';
  $('entryList').querySelectorAll('[data-e]').forEach(b => b.onclick = () => editEntry(b.dataset.e));
  if ($('more')) $('more').onclick = () => { entryLimit += 300; renderEntries(); };
}

// ---------- Export ----------
const RANGES = [['all', 'All dates'], ['month', 'This month'], ['last', 'Last month'], ['30', 'Past 30 days'], ['custom', 'Custom']];
const OPTS = [['times', 'Start and end times'], ['breaks', 'Breaks'], ['comments', 'Notes'], ['overtime', 'Overtime (hourly jobs)'], ['earnings', 'Earnings'], ['csv', 'Attach CSV']];
function initExport() {
  const st = settings();
  $('xTo').value = st.exportTo || ''; $('xSubj').value = st.exportSubject || '';
  Object.assign(xs, st.exportOpts || {});
  $('xTo').onchange = () => setSetting('exportTo', $('xTo').value.trim());
  $('xSubj').onchange = () => setSetting('exportSubject', $('xSubj').value.trim());
  $('xOpts').innerHTML = OPTS.map(([k, l]) => `<div class="line"><span>${l}</span><button class="sw ${xs[k] ? 'on' : ''}" data-k="${k}" role="switch" aria-checked="${xs[k]}" aria-label="${l}"></button></div>`).join('');
  $('xOpts').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; xs[b.dataset.k] = !xs[b.dataset.k]; b.classList.toggle('on', xs[b.dataset.k]); b.setAttribute('aria-checked', xs[b.dataset.k]); setSetting('exportOpts', { ...xs }); renderExport(); };
  $('xRange').innerHTML = RANGES.map(([k, l]) => `<button class="chip" data-r="${k}">${l}</button>`).join('');
  $('xRange').onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; xRange = b.dataset.r; renderExport(); };
  $('xFrom').onchange = $('xUntil').onchange = renderExport;
  $('xJobsBtn').onclick = () => { $('xJobPick').hidden = !$('xJobPick').hidden; renderPick(); };
  $('xJobPick').innerHTML = '<div class="psearch"><input id="xFind" type="search" placeholder="Search jobs" autocomplete="off"></div><div id="xPickList"></div>';
  $('xFind').oninput = renderPick;
  $('xJobPick').onclick = e => { const r = e.target.closest('[data-x]'); if (!r) return; const id = r.dataset.x; xJobs.has(id) ? xJobs.delete(id) : xJobs.add(id); renderPick(); renderExport(); };
}
function renderPick() {
  if ($('xJobPick').hidden) return;
  const q = fold($('xFind').value.trim());
  const sorted = [...M.jobs].filter(j => !q || fold(`${j.client.code} ${j.client.name || ''} ${j.title}`).includes(q)).sort((a, b) => (xJobs.has(b.id) - xJobs.has(a.id)) || b.last.localeCompare(a.last));
  $('xPickList').innerHTML = (sorted.length ? '' : '<div class="line"><span class="v">No jobs match</span></div>') + sorted.map(j => `<button class="line" data-x="${j.id}"><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${tag(j.client, 1)}${esc(j.title)}</span><span class="check">${xJobs.has(j.id) ? '✓' : ''}</span></button>`).join('');
}
function rangeTest() {
  const now = new Date();
  if (xRange === 'month') return t => t.getFullYear() === now.getFullYear() && t.getMonth() === now.getMonth();
  if (xRange === 'last') { const l = new Date(now.getFullYear(), now.getMonth() - 1, 1); return t => t.getFullYear() === l.getFullYear() && t.getMonth() === l.getMonth(); }
  if (xRange === '30') { const from = new Date(now); from.setDate(from.getDate() - 29); /* today plus the 29 days before = 30 days */ const f = dayKey(from); return t => dayKey(t) >= f; } // whole days
  if (xRange === 'custom') { const f = $('xFrom').value, u = $('xUntil').value; return t => (!f || dayKey(t) >= f) && (!u || dayKey(t) <= u); }
  return () => true;
}
function exportData() {
  const test = rangeTest(); const rows = [];
  for (const id of xJobs) { const j = M.jobs.find(x => x.id === id); if (!j) continue; for (const e of j.entries) if (e.end_at && test(d(e.start_at))) rows.push([e, j]); }
  rows.sort((a, b) => a[0].start_at.localeCompare(b[0].start_at));
  // money per entry, rounded to cents; a flat fee's shares add up to the fee exactly when the whole job is exported
  const earnOf = {};
  for (const j of new Set(rows.map(r => r[1]))) {
    const mine = rows.filter(r => r[1] === j).map(r => r[0]);
    for (const e of mine) { const m = entryMoney(e, j); earnOf[e.id] = m == null ? null : Math.round(m * 100) / 100; }
    if (j.billing === 'flat' && j.fee != null && mine.length && mine.length === j.entries.filter(e => e.end_at).length && earnOf[mine[0].id] != null) {
      const rest = mine.slice(0, -1).reduce((s, e) => s + earnOf[e.id], 0); earnOf[mine[mine.length - 1].id] = Math.round((j.fee - rest) * 100) / 100;
    }
  }
  const byDay = new Map();
  for (const x of rows) { const k = d(x[0].start_at).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', year: '2-digit' }); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(x); }
  let text = '', total = 0;
  const csv = [['Date', 'Job', 'Start', 'End', 'Break hours', 'Hours', ...(xs.overtime ? ['Overtime'] : []), ...(xs.earnings ? ['Earnings'] : []), ...(xs.comments ? ['Note'] : [])]];
  for (const [day, xs2] of byDay) {
    let dt = 0; text += day + ':\n';
    for (const [e, j] of xs2) {
      const h = I.entryHours(e); dt += h;
      const brH = (e.breaks || []).reduce((s, b) => s + (d(b.end) - d(b.start)) / 36e5, 0);
      const ps = M.parts[e.id] || []; const eot = {}; for (const [ph, m] of ps) if (m > 1) eot[m] = (eot[m] || 0) + ph;
      const otS = xs.overtime && j.billing === 'hourly' && Object.keys(eot).length ? otText(eot) : '';
      const earn = !xs.earnings ? null : earnOf[e.id];
      text += j.title + (xs.times ? `, ${fmtT(e.start_at)} to ${fmtT(e.end_at)}` : '') + ` (${hrs(h)}${otS ? ', ' + otS : ''})` + (earn != null ? `, ${money(earn)}` : '') + '\n';
      if (xs.breaks) for (const b of e.breaks || []) text += `${hrs((d(b.end) - d(b.start)) / 36e5)} break, ${fmtT(b.start)} to ${fmtT(b.end)}\n`;
      if (xs.comments && e.comment) text += e.comment + '\n';
      csv.push([dayKey(d(e.start_at)), j.title, fmtT(e.start_at), fmtT(e.end_at), Math.round(brH * 100) / 100, Math.round(h * 100) / 100, ...(xs.overtime ? [otS] : []), ...(xs.earnings ? [earn ?? ''] : []), ...(xs.comments ? [e.comment || ''] : [])]);
    }
    total += dt; text += `Total: ${hrs(dt)}\n\n`;
  }
  if (text) text += `Grand total: ${hrs(total)}`;
  csv.push([], ['', 'Grand total', '', '', '', Math.round(total * 100) / 100]);
  const csvText = csv.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  return { text, csvText: '\uFEFF' + csvText, days: byDay.size, total }; // the marker makes Excel read curly quotes and emoji right
}
function renderExport() {
  $('xRange').querySelectorAll('[data-r]').forEach(b => b.classList.toggle('on', b.dataset.r === xRange));
  $('xCustom').hidden = xRange !== 'custom';
  const names = [...xJobs].map(id => M.jobs.find(j => j.id === id)?.title).filter(Boolean);
  $('xJobsV').textContent = names.length ? names.join(', ') : 'Pick jobs';
  const r = exportData();
  $('xSum').textContent = r.text ? `Preview: ${r.days} day${r.days === 1 ? '' : 's'}, ${hrs(r.total)}` : 'Preview';
  const backwards = xRange === 'custom' && $('xFrom').value && $('xUntil').value && $('xFrom').value > $('xUntil').value;
  $('xPreview').textContent = r.text || (backwards ? 'The From date is after the To date. Swap them.' : names.length ? 'No time in this date range. Pick another range.' : 'Pick one or more jobs above.');
  $('xShare').disabled = $('xMail').disabled = $('xCopy').disabled = !r.text;
  $('xShare').textContent = xs.csv ? 'Share with CSV attached' : 'Share';
  renderPick();
}
$('xShare').onclick = async () => {
  const r = exportData(); const subj = $('xSubj').value.trim() || 'Hours';
  const data = { title: subj, text: r.text };
  if (xs.csv) { const f = new File([r.csvText], subj.replace(/[^\w -]/g, '').trim().replace(/\s+/g, '_') + '_hours.csv', { type: 'text/csv' }); if (navigator.canShare && navigator.canShare({ files: [f] })) data.files = [f]; }
  if (navigator.share) { try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') toast('Could not open the share sheet'); } }
  else { downloadCSV(r.csvText, subj); toast('Share isn’t available here, so the CSV downloaded'); }
};
function downloadCSV(text, subj) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = (subj || 'hours') + '.csv'; a.click(); }
$('xMail').onclick = () => { location.href = `mailto:${encodeURIComponent($('xTo').value.trim())}?subject=${encodeURIComponent($('xSubj').value.trim())}&body=${encodeURIComponent(exportData().text)}`; };
$('xCopy').onclick = async () => { try { await navigator.clipboard.writeText(exportData().text); toast('Copied'); } catch { toast('Copy failed'); } };

// ---------- settings ----------
function openSettings() {
  const clients = [...S.data.clients].sort((a, b) => a.code.localeCompare(b.code));
  openSheet(`<div class="sheethead"><span style="min-width:60px"></span><h3>Settings</h3><button id="setDone">Done</button></div>
    <div class="label">Clients</div>
    <div class="card">${clients.map(c => `<div class="line">${tag(c)}<input data-cn="${c.id}" value="${esc(c.name || '')}" placeholder="Full name (optional)"></div>`).join('') || '<div class="line"><span class="v">No clients yet</span></div>'}</div>
    <div class="label">Time</div>
    <div class="card"><button class="line" id="rnd" type="button"><span>Round to 15 minutes</span><span class="sw ${roundOn() ? 'on' : ''}"></span></button></div>
    <p class="note" style="margin:-6px 8px 14px;text-align:left">Clock in, breaks and clock out snap to the nearest quarter hour: 1:47 becomes 1:45.</p>
    <div class="label">Import</div>
    <div class="card"><label class="line" style="cursor:pointer"><span>Import HoursTracker CSV</span><span class="v">Choose file</span><input type="file" id="impFile" accept=".csv,text/csv" hidden></label></div>
    <p class="note" id="impMsg">Use the CSVExport file from HoursTracker. Importing again skips anything already here.</p>
    <div class="label">Account</div>
    <div class="card"><div class="line"><span>Signed in</span><span class="v" id="who"></span></div></div>
    <button class="danger" id="signOut">Sign out</button>`, sh => {
    $('setDone').onclick = closeSheet;
    $('rnd').onclick = () => { const v = !roundOn(); setSetting('round15', v); $('rnd').querySelector('.sw').classList.toggle('on', v); };
    S.session().then(s => $('who').textContent = s?.user?.email || '');
    sh.querySelectorAll('[data-cn]').forEach(inp => inp.onchange = () => { const c = S.data.clients.find(x => x.id === inp.dataset.cn); S.put('clients', { ...c, name: inp.value.trim() || null }); });
    $('impFile').onchange = async ev => {
      const f = ev.target.files[0]; if (!f) return;
      const msg = $('impMsg'); msg.textContent = 'Reading…';
      try {
        await S.refresh(); // start from what's already online, so a retried import never doubles anything
        const built = I.build(await f.text(), () => S.uuid(), { clients: S.data.clients });
        if (!built.jobs.length) { msg.textContent = 'That file has no jobs in it. Use CSVExport, not TotalsCSVExport.'; return; }
        const n = await S.importRows(built, p => msg.textContent = 'Importing ' + p);
        msg.textContent = `Imported ${n.jobs} jobs and ${n.entries} entries.` + (built.problems.length ? ` ${built.problems.length} rows skipped.` : '');
        toast('Import done');
      } catch (e) { msg.textContent = 'Import stopped: ' + (e.message || e) + '. Nothing is lost; try again.'; }
    };
    $('signOut').onclick = () => { if (confirm('Sign out? Everything already synced stays saved online.')) S.signOut(); };
  });
}
$('settingsBtn').onclick = openSettings;
$('newJobBtn').onclick = () => editJob(null);

// ---------- navigation ----------
const TABS = ['jobs', 'entries', 'export'], scrollMem = {};
let anims = [], animT = null;
function endAnims() {
  clearTimeout(animT); anims.forEach(a => a.cancel()); anims = [];
  document.querySelectorAll('.screen.anim, .screen.under').forEach(x => { x.classList.remove('anim', 'under', 'drag', 'tapok'); x.style.transform = ''; });
}
function show(s, how) {
  endAnims();
  const prev = screen, oldEl = $('s-' + prev), el = $('s-' + s);
  if (oldEl && prev !== s) scrollMem[prev] = oldEl.scrollTop;
  screen = s;
  document.querySelectorAll('.screen').forEach(x => x.classList.toggle('on', x.id === 's-' + s));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.s === (s === 'job' ? 'jobs' : s)));
  $('azBar').hidden = !(azOn && s === 'jobs');
  render(); azPlace();
  if (prev === s) { if (how && how.top) el.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  el.scrollTop = s === 'job' ? 0 : (scrollMem[s] || 0);
  if (!how || !oldEl || calm()) return;
  const ease = 'cubic-bezier(.22,.9,.3,1)', top = how.back ? oldEl : el, under = how.back ? el : oldEl;
  top.classList.add('anim'); under.classList.add('under'); if (how.back) under.classList.add('tapok'); under.scrollTop = scrollMem[under.id.slice(2)] || under.scrollTop;
  if (how.from) {
    const r = how.from.getBoundingClientRect(), b = el.getBoundingClientRect();
    anims.push(el.animate([{ clipPath: `inset(${r.top - b.top}px ${b.right - r.right}px ${b.bottom - r.bottom}px ${r.left - b.left}px round 14px)`, opacity: .5 },
      { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 }], { duration: 270, easing: ease }));
  } else {
    const d = how.back ? -1 : how.dir || 1;
    anims.push(top.animate(how.back ? [{ transform: `translateX(${how.fromX || 0}px)` }, { transform: 'translateX(100%)' }] : [{ transform: `translateX(${d * 100}%)` }, { transform: 'none' }], { duration: how.back ? 220 : 250, easing: ease, fill: 'forwards' }));
    anims.push(under.animate(how.back ? [{ transform: 'translateX(-25%)', opacity: .7 }, { transform: 'none', opacity: 1 }] : [{ transform: 'none' }, { transform: `translateX(${-d * 25}%)`, opacity: .7 }], { duration: how.back ? 220 : 250, easing: ease }));
  }
  anims[0].onfinish = endAnims; animT = setTimeout(endAnims, 450);
}
function render() {
  if (fingerDown && Date.now() - downAt < 8000 && (screen === 'job' || screen === 'jobs' || screen === 'entries')) { renderLater = true; return; }
  M = model();
  if (screen === 'job' && document.activeElement && document.activeElement.id === 'jNotes') { renderLive(); renderSync(); return; }
  if (screen === 'jobs') renderJobs();
  if (screen === 'job') renderJob();
  if (screen === 'entries') renderEntries();
  if (screen === 'export') renderExport();
  renderLive(); renderSync(); // the problem banner shows on every screen
  fitStrips();
}
// numbers in the top strips: if one still doesn't fit its box, shrink that strip's text a step at a time (never below 11px)
function fitStrips() {
  const fit = () => document.querySelectorAll('.facts.strip').forEach(st => {
    if (!st.offsetWidth) return; // not on screen yet
    const bs = [...st.querySelectorAll('b')]; let size = 16; bs.forEach(b => b.style.fontSize = '');
    while (size > 11 && bs.some(b => b.scrollWidth > b.clientWidth + 1)) { size--; bs.forEach(b => b.style.fontSize = size + 'px'); }
  });
  fit(); requestAnimationFrame(fit); setTimeout(fit, 300); // again once a slide-in has settled
}
addEventListener('resize', fitStrips);
$('tabs').onclick = e => {
  const b = e.target.closest('[data-s]'); if (!b) return; const s = b.dataset.s;
  if (screen === 'job' && s === 'jobs') { show('jobs', { back: true }); return; }
  if (screen === s) { show(s, { top: true }); return; }
  const from = TABS.indexOf(screen === 'job' ? 'jobs' : screen), to = TABS.indexOf(s);
  show(s, { dir: to > from ? 1 : -1 });
};
S.onChange(() => render());

// ---------- auth + start ----------
let signup = false;
$('aSwap').onclick = () => {
  signup = !signup;
  $('aGo').textContent = signup ? 'Create account' : 'Sign in';
  $('aSwap').textContent = signup ? 'Already have an account? Sign in' : 'First time here? Create your account';
  $('aPass').autocomplete = signup ? 'new-password' : 'current-password';
  $('aErr').textContent = '';
};
$('authForm').onsubmit = async ev => {
  ev.preventDefault(); $('aErr').textContent = ''; $('aGo').disabled = true;
  try {
    if (signup) {
      const live = await S.signUp($('aEmail').value.trim(), $('aPass').value);
      if (!live) { $('authMsg').textContent = 'Check your email and tap the confirm link, then come back and sign in.'; signup = true; $('aSwap').click(); }
      else start();
    } else { await S.signIn($('aEmail').value.trim(), $('aPass').value); start(); }
  } catch (e) { $('aErr').textContent = e.message || String(e); }
  $('aGo').disabled = false;
};
// sign-in screen; if changes are waiting on this phone, say they're safe
function showAuth(expired) {
  closeSheet(); document.body.classList.add('signedout'); $('auth').hidden = false; $('tabs').hidden = true; $('syncBar').hidden = true;
  const n = S.outbox.length + S.failed.length;
  $('authMsg').textContent = (expired ? 'Your login ran out. Sign in again to keep syncing.' : 'Sign in to see your jobs.') +
    (n ? ` ${n} change${n === 1 ? '' : 's'} on this phone will be saved once you do.` : '');
}
S.onSignedOut(() => showAuth(true));
let started = false;
async function start() {
  $('auth').hidden = true; $('tabs').hidden = false; document.body.classList.remove('signedout');
  if (started) { await S.refresh(); render(); return; } // signed back in: send what was waiting, then reload
  started = true;
  renderFilters(); initExport(); show('jobs');
  await S.refresh(); initExport(); render();
}
(async () => {
  const s = await S.session();
  if (s) start(); else showAuth(Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k)) && S.data.jobs.length > 0);
})();

// ---------- swipe an entry: Edit / Delete ----------
let swOpen = null; const EDGE = 24;
function swClose(except) { if (swOpen && swOpen !== except) { swOpen.style.transform = ''; swOpen.parentNode.classList.remove('sl', 'sr'); swOpen = null; } }
(() => {
  let row = null, x0 = 0, y0 = 0, dx = 0, dir = 0, base = 0;
  document.addEventListener('touchstart', ev => {
    if (screen === 'job' && ev.touches[0].clientX <= EDGE) return;
    const r = ev.target.closest('.swipe > .entry'); if (!r) { if (!ev.target.closest('.swipe')) swClose(); return; }
    row = r; x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; dx = 0; dir = 0;
    base = swOpen === r ? (r.parentNode.classList.contains('sl') ? 150 : -150) : 0;
    swClose(r); r.style.transition = 'none';
  }, { passive: true });
  document.addEventListener('touchmove', ev => {
    if (!row) return;
    const mx = ev.touches[0].clientX - x0, my = ev.touches[0].clientY - y0;
    if (!dir) { if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; dir = Math.abs(mx) > Math.abs(my) ? 1 : -1; }
    if (dir < 0) { row = null; return; }
    ev.preventDefault(); dx = Math.max(-170, Math.min(170, base + mx));
    row.parentNode.classList.toggle('sl', dx > 0); row.parentNode.classList.toggle('sr', dx < 0);
    row.style.transform = `translateX(${dx}px)`;
  }, { passive: false });
  const swEnd = () => {
    if (!row) return; const r = row; row = null; r.style.transition = '';
    if (dir !== 1) return;
    r.dataset.swiped = '1'; setTimeout(() => delete r.dataset.swiped, 350);
    if (Math.abs(dx) > 60) { r.style.transform = `translateX(${dx > 0 ? 150 : -150}px)`; swOpen = r; }
    else { r.style.transform = ''; r.parentNode.classList.remove('sl', 'sr'); if (swOpen === r) swOpen = null; }
  };
  document.addEventListener('touchend', swEnd);
  document.addEventListener('touchcancel', () => { if (row) { dx = 0; dir = 1; swEnd(); } });
  document.addEventListener('click', ev => {
    const r = ev.target.closest('.swipe > .entry');
    if (r && (r.dataset.swiped || swOpen === r)) { ev.stopPropagation(); ev.preventDefault(); if (!r.dataset.swiped) swClose(); return; }
    const ed = ev.target.closest('[data-sed]'), del = ev.target.closest('[data-sdel]');
    if (ed) { ev.stopPropagation(); swClose(); editEntry(ed.dataset.sed); }
    if (del) {
      ev.stopPropagation(); swClose();
      const e = S.data.entries.find(x => x.id === del.dataset.sdel); if (!e) return;
      S.remove('entries', e.id); toast('Entry deleted', () => { S.put('entries', e); toast('Entry restored'); });
    }
  }, true);
})();

// ---------- hold a job for a quick look ----------
let holdFired = false, peekT = null;
function peekNow(id) { clearTimeout(peekT); jobPeek(id); }
(() => {
  let t = null, x0 = 0, y0 = 0, pr = null;
  const unpress = () => { if (pr) pr.classList.remove('pressing', 'ready'); };
  const list = $('jobList');
  list.addEventListener('touchstart', ev => {
    const r = ev.target.closest('[data-j]'); if (!r || ev.target.closest('[data-st]')) return;
    x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; holdFired = false; clearTimeout(peekT);
    t = setTimeout(() => { t = null; holdFired = true; r.classList.add('ready'); getSelection && getSelection().removeAllRanges(); }, 450);
    setTimeout(() => t && r.classList.add('pressing'), 120); pr = r;
  }, { passive: true });
  list.addEventListener('touchmove', ev => { if ((t || holdFired) && (Math.abs(ev.touches[0].clientX - x0) > 8 || Math.abs(ev.touches[0].clientY - y0) > 8)) { clearTimeout(t); t = null; holdFired = false; unpress(); } }, { passive: true }); // dragging after the hold means scroll, not the card
  // the card opens as the finger lifts; the tap that follows flips the hidden switch (the buzz). Held very long, iOS sends no tap: open it anyway.
  list.addEventListener('touchend', () => { const id = pr && pr.dataset.j; unpress(); if (t) { clearTimeout(t); t = null; } if (holdFired && id) peekT = setTimeout(() => { if (holdFired) { holdFired = false; jobPeek(id); } }, 120); });
  list.addEventListener('touchcancel', () => { unpress(); holdFired = false; if (t) { clearTimeout(t); t = null; } });
  list.addEventListener('contextmenu', ev => { const r = ev.target.closest('[data-j]'); if (r) { ev.preventDefault(); jobPeek(r.dataset.j); } });
})();
// ---------- swipe from the left edge to go back ----------
(() => {
  let x0 = 0, y0 = 0, dx = 0, on = false, live = false, t0 = 0;
  const jo = () => $('s-job'), jb = () => $('s-jobs');
  document.addEventListener('touchstart', ev => {
    on = screen === 'job' && ev.touches.length === 1 && ev.touches[0].clientX <= EDGE && $('scrim').hidden;
    if (on) { x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; dx = 0; live = false; t0 = Date.now(); }
  }, { passive: true });
  document.addEventListener('touchmove', ev => {
    if (!on) return;
    const mx = ev.touches[0].clientX - x0, my = ev.touches[0].clientY - y0;
    if (!live) {
      if (Math.abs(mx) < 6 && Math.abs(my) < 6) return;
      if (mx < Math.abs(my)) { on = false; return; }
      live = true; endAnims(); jb().classList.add('under'); jb().scrollTop = scrollMem.jobs || 0; jo().classList.add('anim', 'drag');
    }
    ev.preventDefault(); dx = Math.max(0, mx);
    const w = jo().offsetWidth; jo().style.transform = `translateX(${dx}px)`; jb().style.transform = `translateX(${(dx / w - 1) * 25}%)`;
  }, { passive: false });
  const end = () => {
    if (!on || !live) { on = false; return; } on = false; live = false;
    const a = jo(), b = jb(), w = a.offsetWidth, v = dx / Math.max(1, Date.now() - t0), go = dx > w * .35 || (v > .45 && dx > 40);
    if (go) { b.classList.remove('under'); a.classList.remove('anim', 'drag'); a.style.transform = b.style.transform = ''; show('jobs', { back: true, fromX: dx }); return; }
    const k = a.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
    b.animate([{ transform: `translateX(${(dx / w - 1) * 25}%)` }, { transform: 'translateX(-25%)' }], { duration: 180, easing: 'ease-out' });
    a.style.transform = ''; b.style.transform = 'translateX(-25%)';
    let fin = false; const done = () => { if (fin) return; fin = true; a.classList.remove('anim', 'drag'); b.classList.remove('under'); b.style.transform = ''; };
    k.onfinish = done; setTimeout(done, 300);
  };
  document.addEventListener('touchend', end); document.addEventListener('touchcancel', end);
})();

// ---------- A-Z strip on Jobs ----------
function azPlace() { const bar = $('azBar'); if (bar.hidden || bar.classList.contains('act')) return; /* stays put under the finger */ const top = $('jobList').getBoundingClientRect().top; bar.style.top = Math.min(Math.max(top, $('s-jobs').getBoundingClientRect().top + 8), innerHeight * 0.3) + 'px'; }
$('s-jobs').addEventListener('scroll', azPlace, { passive: true });
(() => {
  const bar = $('azBar'); let last = '';
  const go = y => {
    const r = bar.getBoundingClientRect(), el = document.elementFromPoint(r.left + r.width / 2, Math.max(r.top + 1, Math.min(r.bottom - 1, y)));
    const l = el && el.dataset && el.dataset.az; if (!l || l === last) return; last = l; haptic();
    const g = [...document.querySelectorAll('#jobList .group')].find(x => x.dataset.l === l); if (!g) return;
    const s = $('s-jobs'); s.scrollTop += g.getBoundingClientRect().top - s.getBoundingClientRect().top - 4;
  };
  bar.addEventListener('touchstart', ev => { ev.preventDefault(); last = ''; bar.classList.add('act'); go(ev.touches[0].clientY); }, { passive: false });
  bar.addEventListener('touchmove', ev => { ev.preventDefault(); go(ev.touches[0].clientY); }, { passive: false });
  bar.addEventListener('touchend', () => { bar.classList.remove('act'); azPlace(); }); bar.addEventListener('touchcancel', () => { bar.classList.remove('act'); azPlace(); });
  bar.addEventListener('click', ev => { last = ''; go(ev.clientY); });
})();

// ---------- pull a card down to close it ----------
(() => {
  const sh = $('sheet'); let y0 = 0, dy = 0, ok = false, drag = false, t0 = 0, swallow = false;
  sh.addEventListener('touchstart', ev => {
    ok = sh.classList.contains('on') && (ev.target.closest('.grab') || (sh.scrollTop <= 0 && !ev.target.closest('.wheel, .chips, textarea, input, select, .swipe')));
    y0 = ev.touches[0].clientY; dy = 0; drag = false; t0 = Date.now();
  }, { passive: true });
  sh.addEventListener('touchmove', ev => {
    if (!ok) return; const m = ev.touches[0].clientY - y0;
    if (!drag) { if (m < -6) { ok = false; return; } if (m < 8) return; drag = true; sh.classList.remove('pop'); sh.style.transition = 'none'; }
    ev.preventDefault(); dy = Math.max(0, m); sh.style.transform = `translateY(${dy}px)`;
    $('scrim').style.opacity = String(Math.max(.2, 1 - dy / 400));
  }, { passive: false });
  const end = () => {
    if (!drag) return; drag = false; ok = false; swallow = true; setTimeout(() => swallow = false, 300);
    sh.style.transition = ''; $('scrim').style.opacity = '';
    const v = dy / Math.max(1, Date.now() - t0);
    sh.style.transform = '';
    if (dy > 110 || (v > .5 && dy > 30)) dismissSheet();
  };
  sh.addEventListener('touchend', end); sh.addEventListener('touchcancel', end);
  sh.addEventListener('click', ev => { if (swallow) { ev.stopPropagation(); ev.preventDefault(); } }, true);
})();

function jobPeek(id) {
  const j = M.jobs.find(x => x.id === id); if (!j) return;

  const run = M.running && M.running.job_id === j.id;
  const recent = j.entries.slice(0, 5);
  const big = j.billing === 'flat' ? ['Fee', j.fee != null ? money(j.fee) : '—'] : j.billing === 'hourly' ? ['Earned', j.earned != null ? money(Math.round(j.earned)) + (j.noRate ? '+' : '') : '—'] : ['Pay', 'None'];
  openSheet(`<div class="peek">
    ${tag(j.client)}<h3 class="ptitle">${esc(j.title)}</h3>
    <div class="facts strip" style="--n:3"><div><small>${big[0]}</small><b>${big[1]}</b></div><div><small>Hours</small><b>${hrs(j.hours)}</b></div><div><small>Real rate</small><b>${j.perHr ? money(Math.round(j.perHr)) + '/h' : '—'}</b></div></div>
    <div class="pstat">${ST[j.status].e}&nbsp; ${ST[j.status].l}${j.status === 'partial' && j.owed_left ? ', ' + money(j.owed_left) + ' left' : ''}${j.billing === 'flat' && j.worth != null && j.hours ? ` · worth ${money(Math.round(j.worth))}${j.noRate ? '+' : ''} at your rate` : ''}</div>
    ${j.notes ? `<div class="pnote">${esc(j.notes)}</div>` : ''}
    <div class="month">${recent.length ? 'Recent time' : 'No time yet'}</div>
    ${recent.length ? `<div class="list">${recent.map(e => entryRowInner(e)).join('')}</div>` : ''}
    <div class="btnrow${run || !M.running ? '' : ' one'}"><button class="btn2" id="pOpen">Open job</button>${run ? '<label class="btn2 stop hold" id="pOut" role="button" tabindex="0">' + HZ + 'Clock out</label>' : M.running ? '' : '<label class="btn2 go hold" id="pIn" role="button" tabindex="0">' + HZ + 'Clock in</label>'}</div>
  </div>`, sh => {
    sh.classList.add('pop');
    $('pOpen').onclick = () => { closeSheet(); openJob(j.id); };
    if ($('pIn')) pickBtn($('pIn'), () => askTime('Clock in at', nowISO(), t => { const ok = clockIn(j.id, t); if (ok) openJob(j.id); return ok; }));
    if ($('pOut')) pickBtn($('pOut'), () => { const r = M.running; if (r) askTime('Clock out at', nowISO(), t => clockOut(r, t), null, { ahead: END_AHEAD }); });
    sh.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { closeSheet(); openJob(j.id); });
  });
}

})();
// iOS home-screen apps sometimes start with the screen measured one status bar short, leaving
// the bottom strip blank until the first scroll. While that's happening, drop the tab bar's
// home-indicator padding so it sits at the bottom of what iOS actually draws.
function vpCheck() { const st = navigator.standalone || matchMedia('(display-mode: standalone)').matches; document.documentElement.classList.toggle('vpbug', !!st && screen.height - innerHeight > 40 && Math.abs(screen.height - innerHeight) < 120); }
function vpKick() {
  // iOS home-screen bug: the page is drawn 62pt short at launch until the document scrolls once. Nudge it.
  window.scrollTo(0, 1); requestAnimationFrame(() => { window.scrollTo(0, 0); setTimeout(vpCheck, 80); });
}
vpCheck(); addEventListener('resize', vpCheck); visualViewport && visualViewport.addEventListener('resize', vpCheck);
addEventListener('load', () => setTimeout(vpKick, 50)); addEventListener('pageshow', () => setTimeout(vpKick, 50));
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => { vpCheck(); vpKick(); }, 50); });

document.addEventListener('touchmove', e => { if (!e.target.closest || !e.target.closest('.screen, .sheet, .wheel, .chips, .days, textarea')) e.preventDefault(); }, { passive: false });

// a newer version is live: load it once when the app comes back, so one reopen is enough
(() => {
  const mine = (document.querySelector('script[src^="app.js?v="]') || {}).src || '';
  const v = (mine.match(/v=(\d+)/) || [])[1];
  const check = () => { if (!v || location.protocol !== 'https:') return;
    fetch('index.html', { cache: 'no-store' }).then(r => r.text()).then(t => { const n = (t.match(/app\.js\?v=(\d+)/) || [])[1];
      if (n && n !== v && sessionStorage.getItem('reloadedFor') !== n && !$('sheet').classList.contains('on') && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName) && !S.importing) { sessionStorage.setItem('reloadedFor', n); location.reload(); } }).catch(() => {}); }; // never while a card is open (typing would be lost)
  check(); document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
})();
