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
const short = s => s ? d(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' }) : 'no time yet';
const pad = n => String(n).padStart(2, '0');
const toInput = s => { const x = d(s); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`; };
const fromInput = v => v ? new Date(v).toISOString() : null;
const dayKey = x => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
const nowISO = () => { const x = new Date(); x.setSeconds(0, 0); return x.toISOString(); };

// ---------- derived data ----------
const settings = () => S.data.settings.data || (S.data.settings.data = {});
function setSetting(k, v) { const st = { id: 1, data: { ...settings(), [k]: v } }; S.put('settings', st); }
const clientOf = j => S.data.clients.find(c => c.id === j.client_id) || { code: 'Other', color: '#8B919C' };
function model() {
  const byJob = {};
  for (const e of S.data.entries) (byJob[e.job_id] ??= []).push(e);
  const jobs = S.data.jobs.map(j => {
    const es = (byJob[j.id] || []).sort((a, b) => b.start_at.localeCompare(a.start_at));
    const hours = es.reduce((s, e) => s + I.entryHours(e), 0);
    const earned = j.billing === 'flat' ? j.fee : j.billing === 'hourly' && j.rate ? j.rate * hours : null;
    return { ...j, client: clientOf(j), entries: es, hours, last: es[0]?.start_at || j.created_at, earned, perHr: earned && hours ? earned / hours : null };
  });
  const running = S.data.entries.find(e => !e.end_at) || null;
  return { jobs, running };
}
let M = model();

// ---------- UI state ----------
let filter = 'all', cur = null, screen = 'jobs', timerInt = null;
const xs = { times: true, breaks: true, comments: true, earnings: false, csv: true };
let xJobs = new Set(), xRange = 'all';

function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2200); }

// ---------- sheet ----------
function openSheet(html, bind) {
  const sh = $('sheet'); sh.onclick = sh.oninput = sh.onchange = null; sh.innerHTML = '<div class="grab"></div>' + html;
  $('scrim').hidden = false; requestAnimationFrame(() => sh.classList.add('on'));
  bind && bind(sh);
}
function closeSheet() { $('sheet').classList.remove('on'); $('scrim').hidden = true; }
$('scrim').onclick = closeSheet;

// ---------- Jobs list ----------
const FILTERS = [['all', 'All'], ['unpaid', '❌ Not paid'], ['partial', '❌/✅ Partly'], ['never', '😭 Never'], ['paid', '✅ Paid']];
function renderFilters() { $('filters').innerHTML = FILTERS.map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join(''); }
$('filters').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; filter = b.dataset.f; renderFilters(); renderJobs(); };
$('q').oninput = () => renderJobs();
$('owed').onclick = () => { filter = filter === 'unpaid' ? 'all' : 'unpaid'; renderFilters(); renderJobs(); };
$('sortBtn').onclick = () => openSheet(`<h3>Sort jobs</h3>` + Object.entries(SORTS).map(([k, l]) =>
  `<button class="opt ${sortMode() === k ? 'on' : ''}" data-sort="${k}"><span class="l">${l}<small>${{ client: 'Grouped by client, newest work on top', az: 'Clients A–Z, jobs A–Z inside each client', recent: 'One list, newest job on top' }[k]}</small></span></button>`).join(''),
  sh => sh.onclick = e => { const b = e.target.closest('[data-sort]'); if (!b) return; setSetting('sort', b.dataset.sort); closeSheet(); });
const sortMode = () => settings().sort || 'client';
const tag = (c, sm) => `<span class="tag ${sm ? 'sm' : ''}" style="background:${esc(c.color || '#8B919C')}">${esc(c.code)}</span>`;

function feeText(j) {
  if (j.status === 'partial' && j.owed_left) return money(j.owed_left) + ' left';
  if (j.earned != null) return money(j.earned);
  return '';
}
function row(j, withTag) {
  return `<div class="row" data-j="${j.id}" role="button" tabindex="0">
    <span class="tick" style="background:${esc(j.client.color)}"></span>
    <div class="main"><div class="t">${withTag ? tag(j.client, 1) : ''}${esc(j.title)}</div>
      <div class="m"><span>${hrs(j.hours)}</span>${j.perHr ? `<span>${money(Math.round(j.perHr))}/hr</span>` : ''}<span>${short(j.entries[0]?.start_at)}</span></div></div>
    <div class="right"><div class="fee ${feeText(j) ? '' : 'none'}">${feeText(j) || 'no fee'}</div>${j.billing === 'hourly' && j.rate ? `<div class="m" style="justify-content:flex-end">${money(j.rate)}/hr</div>` : ''}</div>
    <button class="stat" data-st="${j.id}" aria-label="Payment status: ${ST[j.status].l}">${ST[j.status].e}</button>
  </div>`;
}
function renderJobs() {
  const q = $('q').value.trim().toLowerCase();
  const list = M.jobs.filter(j => (filter === 'all' || j.status === filter) && (!q || `${j.client.code} ${j.client.name || ''} ${j.title}`.toLowerCase().includes(q)));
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
      groups.sort((a, b) => (a[0] === 'Other') - (b[0] === 'Other') || a[0].localeCompare(b[0], undefined, { sensitivity: 'base', numeric: true }));
      groups.forEach(g => g[1].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true })));
    } else {
      groups.forEach(g => g[1].sort((a, b) => b.last.localeCompare(a.last)));
      groups.sort((a, b) => (a[0] === 'Other') - (b[0] === 'Other') || b[1][0].last.localeCompare(a[1][0].last));
    }
    html = groups.map(([code, js]) => `<div class="group"><div class="ghead">${tag(js[0].client)}${js[0].client.name ? `<span class="nm">${esc(js[0].client.name)}</span>` : ''}<span class="n">${js.length}</span><span class="bar"></span></div><div class="list">${js.map(j => row(j)).join('')}</div></div>`).join('');
  }
  $('jobList').innerHTML = html || (M.jobs.length
    ? '<p class="note">No jobs match. Clear the search or pick another filter.</p>'
    : '<div class="empty"><b>No jobs yet</b>Tap + to add one, or import your HoursTracker history in Settings.</div>');
  renderLive(); renderSync();
}
$('jobList').onclick = e => {
  const s = e.target.closest('[data-st]'); if (s) { e.stopPropagation(); openStatus(s.dataset.st); return; }
  const r = e.target.closest('[data-j]'); if (r) openJob(r.dataset.j);
};
$('jobList').onkeydown = e => { if (e.key === 'Enter' && e.target.dataset.j) openJob(e.target.dataset.j); };
function renderSync() {
  const n = S.outbox.length;
  $('sync').textContent = S.demo ? 'Demo mode: saved on this device only'
    : S.status === 'offline' ? `Offline. ${n} change${n === 1 ? '' : 's'} will sync when you're back online.`
    : S.status === 'error' ? `Sync problem: ${S.lastError}. Pull down or reopen the app to retry.`
    : S.status === 'syncing' ? 'Syncing…' : '';
}

// ---------- status ----------
function openStatus(id) {
  const j = S.data.jobs.find(x => x.id === id);
  openSheet(`<h3>${esc(j.title)}</h3>` + Object.entries(ST).map(([k, v]) =>
    `<button class="opt ${j.status === k ? 'on' : ''}" data-set="${k}"><span class="e">${v.e}</span><span class="l">${v.l}${v.s ? `<small>${v.s}</small>` : ''}</span></button>` +
    (k === 'partial' ? `<div class="left">Still owed <input class="money" inputmode="decimal" id="leftIn" placeholder="$ optional" value="${j.owed_left ?? ''}"></div>` : '')).join(''),
    sh => sh.onclick = e => {
      const b = e.target.closest('[data-set]'); if (!b) return;
      const v = parseFloat(($('leftIn').value || '').replace(/[$,]/g, ''));
      S.put('jobs', { ...j, status: b.dataset.set, owed_left: b.dataset.set === 'partial' && !isNaN(v) ? v : null });
      closeSheet(); toast(`Marked ${ST[b.dataset.set].e} ${ST[b.dataset.set].l.toLowerCase()}`);
    });
}

// ---------- job detail ----------
function openJob(id) { cur = id; show('job'); }
function renderJob() {
  const j = M.jobs.find(x => x.id === cur); if (!j) { show('jobs'); return; }
  const run = M.running && M.running.job_id === j.id ? M.running : null;
  const otherRun = M.running && !run ? M.jobs.find(x => x.id === M.running.job_id) : null;
  const onBreak = run && (run.breaks || []).some(b => !b.end);
  const byMonth = new Map();
  for (const e of j.entries) { const k = d(e.start_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(e); }
  $('s-job').innerHTML = `
    <div class="nav"><button id="back">‹ Jobs</button><button id="editJob">Edit</button></div>
    ${tag(j.client)}
    <div class="dtitle">${esc(j.title)}</div>
    <div class="facts">
      <div><small>${j.billing === 'hourly' ? 'Rate' : 'Fee'}</small><b>${j.billing === 'hourly' ? (j.rate ? money(j.rate) + '/h' : '—') : j.fee != null ? money(j.fee) : '—'}</b></div>
      <div><small>Hours</small><b>${hrs(j.hours)}</b></div>
      <div><small>Real rate</small><b>${j.perHr ? money(Math.round(j.perHr)) + '/h' : '—'}</b></div>
    </div>
    ${j.billing === 'flat' && j.fee && j.hours ? `<p class="ratenote">${money(j.fee)} flat fee ÷ ${hrs(j.hours)} tracked = ${money(Math.round(j.perHr))} an hour</p>` : j.billing === 'flat' && j.fee ? '<p class="ratenote">Clock in as you work to see what this fee pays per hour.</p>' : ''}
    <button class="statusbtn" id="jStatus"><span>${ST[j.status].e}&nbsp;&nbsp;${ST[j.status].l}${j.status === 'partial' && j.owed_left ? ', ' + money(j.owed_left) + ' left' : ''}</span><span>Change</span></button>
    ${run ? `<div class="timer"><div class="big" id="tBig"></div><small id="tSub"></small></div>
      <button class="clockbig stop" id="clockOut">Clock out</button>
      <div class="btnrow"><button class="btn2" id="breakBtn">${onBreak ? 'End break' : 'Start break'}</button><button class="btn2" id="clockOutAt">Clock out at…</button></div>
      <div class="btnrow" style="grid-template-columns:1fr"><button class="btn2" id="adjustIn">Change clock-in time</button></div>`
    : otherRun ? `<p class="note">You're clocked in on ${esc(otherRun.title)}. Clock out there first.</p><button class="btn2" style="width:100%" id="goRun">Go to ${esc(otherRun.title)}</button>`
    : `<button class="clockbig" id="clockIn">Clock in</button><div class="btnrow"><button class="btn2" id="clockInAt">Clock in at…</button><button class="btn2" id="addEntry">Add entry</button></div>`}
    ${j.entries.length ? [...byMonth.entries()].map(([m, es]) => `<div class="month">${m}<span>${hrs(es.reduce((s, e) => s + I.entryHours(e), 0))}</span></div><div class="list">${es.map(entryRow).join('')}</div>`).join('')
      : '<p class="note">No time on this job yet.</p>'}`;
  $('back').onclick = () => show('jobs');
  $('editJob').onclick = () => editJob(j.id);
  $('jStatus').onclick = () => openStatus(j.id);
  $('s-job').querySelectorAll('[data-e]').forEach(b => b.onclick = () => editEntry(b.dataset.e));
  if ($('clockIn')) {
    $('clockIn').onclick = () => clockIn(j.id, nowISO());
    $('clockInAt').onclick = () => askTime('Clock in at', nowISO(), t => clockIn(j.id, t));
    $('addEntry').onclick = () => editEntry(null, j.id);
  }
  if ($('goRun')) $('goRun').onclick = () => openJob(otherRun.id);
  if (run) {
    $('clockOut').onclick = () => clockOut(run, nowISO());
    $('clockOutAt').onclick = () => askTime('Clock out at', nowISO(), t => clockOut(run, t));
    $('breakBtn').onclick = () => toggleBreak(run);
    $('adjustIn').onclick = () => askTime('Clocked in at', run.start_at, t => S.put('entries', { ...run, start_at: t }));
  }
  tick();
}
function entryRow(e, withJob) {
  const j = withJob ? M.jobs.find(x => x.id === e.job_id) : null;
  const nb = (e.breaks || []).length;
  return `<button class="entry ${e.end_at ? '' : 'running'}" data-e="${e.id}"><div>
    <div class="d">${j ? tag(j.client, 1) + esc(j.title) : fmtDay(e.start_at)}</div>
    <div class="s">${fmtT(e.start_at)} – ${e.end_at ? fmtT(e.end_at) : 'now'}${nb ? `&nbsp;&nbsp;${nb} break${nb > 1 ? 's' : ''}` : ''}</div>
    ${e.comment ? `<div class="c">${esc(e.comment)}</div>` : ''}</div><div class="h">${hrs(I.entryHours(e))}</div></button>`;
}

// ---------- clocking ----------
function clockIn(jobId, t) {
  if (M.running) { toast('Already clocked in'); return; }
  S.put('entries', { id: S.uuid(), job_id: jobId, start_at: t, end_at: null, breaks: [], comment: null });
  closeSheet(); toast('Clocked in');
}
function clockOut(run, t) {
  if (new Date(t) < new Date(run.start_at)) { toast('Clock-out has to be after clock-in'); return; }
  const breaks = (run.breaks || []).map(b => b.end ? b : { ...b, end: t });
  S.put('entries', { ...run, end_at: t, breaks });
  closeSheet(); toast(`Clocked out: ${hrs(I.entryHours({ ...run, end_at: t, breaks }))}`);
}
function toggleBreak(run) {
  const br = [...(run.breaks || [])]; const open = br.findIndex(b => !b.end);
  if (open >= 0) br[open] = { ...br[open], end: nowISO() }; else br.push({ start: nowISO(), end: null });
  S.put('entries', { ...run, breaks: br });
}
function askTime(title, initial, done) {
  openSheet(`<div class="sheethead"><button id="tCancel">Cancel</button><h3>${title}</h3><button id="tOk">Done</button></div>
    <div class="card"><div class="line"><span>Time</span><input type="datetime-local" id="tIn" value="${toInput(initial)}"></div></div>
    <div class="chips" style="margin:0 -16px">${[5, 15, 30, 60].map(m => `<button class="chip" data-ago="${m}">${m < 60 ? m + ' min' : '1 hour'} ago</button>`).join('')}</div>`,
    sh => {
      $('tCancel').onclick = closeSheet;
      $('tOk').onclick = () => { const v = fromInput($('tIn').value); if (v) { done(v); closeSheet(); } };
      sh.querySelectorAll('[data-ago]').forEach(b => b.onclick = () => { const x = new Date(Date.now() - b.dataset.ago * 6e4); x.setSeconds(0, 0); $('tIn').value = toInput(x.toISOString()); });
    });
}

// ---------- live timer ----------
function clockStr(h) { const s = Math.max(0, Math.floor(h * 3600)); return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; }
function renderLive() {
  const run = M.running;
  if (!run) { $('liveSlot').innerHTML = ''; clearInterval(timerInt); timerInt = null; return; }
  const j = M.jobs.find(x => x.id === run.job_id); if (!j) return;
  const onBreak = (run.breaks || []).some(b => !b.end);
  $('liveSlot').innerHTML = `<button class="live ${onBreak ? 'onbreak' : ''}" id="liveBtn"><span class="dot"></span><span class="t">${esc(j.title)}<br><small>${onBreak ? 'On break' : 'Clocked in since ' + fmtT(run.start_at)}</small></span><span class="clock" id="lClock"></span></button>`;
  $('liveBtn').onclick = () => openJob(j.id);
  if (!timerInt) timerInt = setInterval(tick, 1000);
  tick();
}
function tick() {
  const run = M.running; if (!run) return;
  const t = clockStr(I.entryHours(run));
  if ($('lClock')) $('lClock').textContent = t;
  if ($('tBig')) { $('tBig').textContent = t; const ob = (run.breaks || []).some(b => !b.end); $('tSub').textContent = (ob ? 'On break. ' : '') + 'Since ' + fmtT(run.start_at); }
}

// ---------- edit job ----------
function editJob(id) {
  const isNew = !id;
  const j = isNew ? { id: S.uuid(), client_id: S.data.clients[0]?.id || null, title: '', billing: 'flat', fee: null, rate: null, status: 'unpaid', owed_left: null } : { ...S.data.jobs.find(x => x.id === id) };
  const clients = [...S.data.clients].sort((a, b) => a.code.localeCompare(b.code));
  openSheet(`<div class="sheethead"><button id="jCancel">Cancel</button><h3>${isNew ? 'New job' : 'Edit job'}</h3><button id="jSave">Save</button></div>
    <div class="card">
      <div class="line stack"><span>Job name</span><input id="jTitle" value="${esc(j.title)}" placeholder="Type the job name" autocomplete="off"></div>
      <div class="line"><span>Client</span><select id="jClient">${clients.map(c => `<option value="${c.id}" ${c.id === j.client_id ? 'selected' : ''}>${esc(c.code)}${c.name ? ' (' + esc(c.name) + ')' : ''}</option>`).join('')}<option value="__new">New client…</option></select></div>
      <div class="line" id="jNewRow" hidden><span>Client initials</span><input id="jNewCode" placeholder="e.g. MW" autocapitalize="characters" autocomplete="off"></div>
      <div class="line"><span>Pay</span><div class="seg" id="jBill">${[['flat', 'Flat fee'], ['hourly', 'Hourly'], ['none', 'None']].map(([k, l]) => `<button data-b="${k}" class="${j.billing === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="line" id="jFeeRow"><span id="jFeeLbl"></span><input id="jFee" inputmode="decimal" placeholder="Amount" autocomplete="off"></div>
    </div>
    ${isNew ? '' : '<button class="danger" id="jDel">Delete job</button>'}`,
    sh => {
      let billing = j.billing;
      const syncFee = () => { $('jFeeRow').hidden = billing === 'none'; $('jFeeLbl').textContent = billing === 'hourly' ? 'Hourly rate' : 'Fee'; $('jFee').value = (billing === 'hourly' ? j.rate : j.fee) ?? ''; };
      syncFee();
      $('jBill').onclick = e => { const b = e.target.closest('[data-b]'); if (!b) return; billing = b.dataset.b; $('jBill').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); syncFee(); };
      $('jClient').onchange = () => { $('jNewRow').hidden = $('jClient').value !== '__new'; if (!$('jNewRow').hidden) $('jNewCode').focus(); };
      if (!clients.length) { $('jClient').value = '__new'; $('jNewRow').hidden = false; }
      $('jCancel').onclick = closeSheet;
      $('jSave').onclick = () => {
        const title = $('jTitle').value.trim(); if (!title) { $('jTitle').focus(); toast('Give the job a title'); return; }
        let client_id = $('jClient').value;
        if (client_id === '__new') {
          const code = $('jNewCode').value.trim().replace(/\s+/g, ''); if (!code) { $('jNewCode').focus(); toast('Add the client initials'); return; }
          const existing = S.data.clients.find(c => c.code.toLowerCase() === code.toLowerCase());
          if (existing) client_id = existing.id;
          else { const c = { id: S.uuid(), code, name: null, color: LABELS[S.data.clients.length % LABELS.length] }; S.put('clients', c); client_id = c.id; }
        }
        const v = parseFloat($('jFee').value.replace(/[$,]/g, ''));
        const out = { ...j, title, client_id, billing, fee: billing === 'flat' && !isNaN(v) ? v : null, rate: billing === 'hourly' && !isNaN(v) ? v : null };
        S.put('jobs', out); closeSheet(); toast(isNew ? 'Job added' : 'Saved');
        if (isNew) openJob(out.id);
      };
      if ($('jDel')) $('jDel').onclick = () => {
        const n = S.data.entries.filter(e => e.job_id === j.id).length;
        if (confirm(`Delete ${j.title} and its ${n} entr${n === 1 ? 'y' : 'ies'}? This can't be undone.`)) { S.remove('jobs', j.id); closeSheet(); show('jobs'); toast('Job deleted'); }
      };
    });
}

// ---------- edit entry ----------
function editEntry(id, jobId) {
  const isNew = !id;
  const base = isNew ? (() => { const end = new Date(); end.setSeconds(0, 0); return { id: S.uuid(), job_id: jobId, start_at: new Date(end - 36e5).toISOString(), end_at: end.toISOString(), breaks: [], comment: null }; })()
    : S.data.entries.find(e => e.id === id);
  const e = { ...base, breaks: (base.breaks || []).map(b => ({ ...b })) };
  const jobs = [...M.jobs].sort((a, b) => b.last.localeCompare(a.last));
  const draw = () => openSheet(`<div class="sheethead"><button id="eCancel">Cancel</button><h3>${isNew ? 'Add entry' : 'Edit entry'}</h3><button id="eSave">Save</button></div>
    <div class="card">
      <div class="line"><span>Job</span><select id="eJob">${jobs.map(j => `<option value="${j.id}" ${j.id === e.job_id ? 'selected' : ''}>${esc(j.client.code)} ${esc(j.title)}</option>`).join('')}</select></div>
      <div class="line"><span>Start</span><input type="datetime-local" id="eStart" value="${toInput(e.start_at)}"></div>
      <div class="line"><span>End</span>${e.end_at ? `<input type="datetime-local" id="eEnd" value="${toInput(e.end_at)}">` : '<span class="v">Still clocked in</span>'}</div>
      <div class="line"><span>Hours</span><span class="v" id="eHrs"></span></div>
    </div>
    <div class="label">Breaks</div>
    <div class="card" id="eBreaks">${e.breaks.map((b, i) => `<div class="brk">
      <label>Start <input type="datetime-local" data-bs="${i}" value="${toInput(b.start)}"></label><button class="x" data-bx="${i}">Remove</button>
      <label>End ${b.end ? `<input type="datetime-local" data-be="${i}" value="${toInput(b.end)}">` : '<span>on break now</span>'}</label></div>`).join('') || '<div class="line"><span class="v">No breaks</span></div>'}</div>
    <button class="ghost" id="eAddBrk">Add break</button>
    <div class="label">Comment</div>
    <div class="card"><div class="line"><textarea id="eCom" rows="2" placeholder="Optional, shows in exports">${esc(e.comment || '')}</textarea></div></div>
    ${isNew ? '' : '<button class="danger" id="eDel">Delete entry</button>'}`, sh => {
    const read = () => {
      e.job_id = $('eJob').value; e.start_at = fromInput($('eStart').value) || e.start_at;
      if ($('eEnd')) e.end_at = fromInput($('eEnd').value) || e.end_at;
      sh.querySelectorAll('[data-bs]').forEach(x => e.breaks[x.dataset.bs].start = fromInput(x.value) || e.breaks[x.dataset.bs].start);
      sh.querySelectorAll('[data-be]').forEach(x => e.breaks[x.dataset.be].end = fromInput(x.value) || e.breaks[x.dataset.be].end);
      e.comment = $('eCom').value.trim() || null;
    };
    const upd = () => { read(); $('eHrs').textContent = hrs(I.entryHours(e)); };
    sh.oninput = upd; upd();
    $('eCancel').onclick = closeSheet;
    $('eAddBrk').onclick = () => { read(); const s = new Date(e.start_at); s.setMinutes(s.getMinutes() + 60); e.breaks.push({ start: s.toISOString(), end: new Date(s.getTime() + 30 * 6e4).toISOString() }); draw(); };
    sh.querySelectorAll('[data-bx]').forEach(x => x.onclick = () => { read(); e.breaks.splice(+x.dataset.bx, 1); draw(); });
    $('eSave').onclick = () => {
      read();
      if (e.end_at && new Date(e.end_at) <= new Date(e.start_at)) { toast('End has to be after start'); return; }
      if (e.breaks.some(b => b.end && new Date(b.end) < new Date(b.start))) { toast('A break ends before it starts'); return; }
      if (e.breaks.some(b => new Date(b.start) < new Date(e.start_at) || (e.end_at && b.end && new Date(b.end) > new Date(e.end_at)))) { toast('Breaks have to be between start and end'); return; }
      S.put('entries', e); closeSheet(); toast(isNew ? 'Entry added' : 'Saved');
    };
    if ($('eDel')) $('eDel').onclick = () => { if (confirm('Delete this entry? This can\'t be undone.')) { S.remove('entries', e.id); closeSheet(); toast('Entry deleted'); } };
  });
  draw();
}

// ---------- Entries tab ----------
let entryLimit = 200;
function renderEntries() {
  const all = [...S.data.entries].sort((a, b) => b.start_at.localeCompare(a.start_at));
  const byDay = new Map();
  for (const e of all.slice(0, entryLimit)) { const k = d(e.start_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  $('entryList').innerHTML = all.length ? [...byDay.entries()].map(([k, es]) => `<div class="month">${k}<span>${hrs(es.reduce((s, e) => s + I.entryHours(e), 0))}</span></div><div class="list">${es.map(e => entryRow(e, true)).join('')}</div>`).join('')
    + (all.length > entryLimit ? `<button class="ghost" id="more">Show more (${all.length - entryLimit} older)</button>` : '')
    : '<div class="empty"><b>No entries yet</b>Clock in on a job and your time shows up here.</div>';
  $('entryList').querySelectorAll('[data-e]').forEach(b => b.onclick = () => editEntry(b.dataset.e));
  if ($('more')) $('more').onclick = () => { entryLimit += 300; renderEntries(); };
}

// ---------- Export ----------
const RANGES = [['all', 'All dates'], ['month', 'This month'], ['last', 'Last month'], ['30', 'Past 30 days'], ['custom', 'Custom']];
const OPTS = [['times', 'Start and end times'], ['breaks', 'Breaks'], ['comments', 'Comments'], ['earnings', 'Earnings'], ['csv', 'Attach CSV']];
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
  $('xJobPick').onclick = e => { const r = e.target.closest('[data-x]'); if (!r) return; const id = r.dataset.x; xJobs.has(id) ? xJobs.delete(id) : xJobs.add(id); renderPick(); renderExport(); };
}
function renderPick() {
  if ($('xJobPick').hidden) return;
  const sorted = [...M.jobs].sort((a, b) => b.last.localeCompare(a.last));
  $('xJobPick').innerHTML = sorted.map(j => `<button class="line" data-x="${j.id}"><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${tag(j.client, 1)}${esc(j.title)}</span><span class="check">${xJobs.has(j.id) ? '✓' : ''}</span></button>`).join('');
}
function rangeTest() {
  const now = new Date();
  if (xRange === 'month') return t => t.getFullYear() === now.getFullYear() && t.getMonth() === now.getMonth();
  if (xRange === 'last') { const l = new Date(now.getFullYear(), now.getMonth() - 1, 1); return t => t.getFullYear() === l.getFullYear() && t.getMonth() === l.getMonth(); }
  if (xRange === '30') return t => now - t <= 30 * 864e5;
  if (xRange === 'custom') { const f = $('xFrom').value, u = $('xUntil').value; return t => (!f || dayKey(t) >= f) && (!u || dayKey(t) <= u); }
  return () => true;
}
function exportData() {
  const test = rangeTest(); const rows = [];
  for (const id of xJobs) { const j = M.jobs.find(x => x.id === id); if (!j) continue; for (const e of j.entries) if (e.end_at && test(d(e.start_at))) rows.push([e, j]); }
  rows.sort((a, b) => a[0].start_at.localeCompare(b[0].start_at));
  const byDay = new Map();
  for (const x of rows) { const k = d(x[0].start_at).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', year: '2-digit' }); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(x); }
  let text = '', total = 0;
  const csv = [['Date', 'Job', 'Start', 'End', 'Break hours', 'Hours', ...(xs.earnings ? ['Earnings'] : []), ...(xs.comments ? ['Comment'] : [])]];
  for (const [day, xs2] of byDay) {
    let dt = 0; text += day + ':\n';
    for (const [e, j] of xs2) {
      const h = I.entryHours(e); dt += h;
      const brH = (e.breaks || []).reduce((s, b) => s + (d(b.end) - d(b.start)) / 36e5, 0);
      const earn = xs.earnings && j.perHr ? Math.round(h * j.perHr * 100) / 100 : null;
      text += j.title + (xs.times ? `, ${fmtT(e.start_at)} to ${fmtT(e.end_at)}` : '') + ` (${hrs(h)})` + (earn != null ? `, ${money(earn)}` : '') + '\n';
      if (xs.breaks) for (const b of e.breaks || []) text += `${hrs((d(b.end) - d(b.start)) / 36e5)} break, ${fmtT(b.start)} to ${fmtT(b.end)}\n`;
      if (xs.comments && e.comment) text += e.comment + '\n';
      csv.push([dayKey(d(e.start_at)), j.title, fmtT(e.start_at), fmtT(e.end_at), Math.round(brH * 100) / 100, Math.round(h * 100) / 100, ...(xs.earnings ? [earn ?? ''] : []), ...(xs.comments ? [e.comment || ''] : [])]);
    }
    total += dt; text += `Total: ${hrs(dt)}\n\n`;
  }
  if (text) text += `Grand total: ${hrs(total)}`;
  csv.push([], ['', 'Grand total', '', '', '', Math.round(total * 100) / 100]);
  const csvText = csv.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  return { text, csvText, days: byDay.size, total };
}
function renderExport() {
  $('xRange').querySelectorAll('[data-r]').forEach(b => b.classList.toggle('on', b.dataset.r === xRange));
  $('xCustom').hidden = xRange !== 'custom';
  const names = [...xJobs].map(id => M.jobs.find(j => j.id === id)?.title).filter(Boolean);
  $('xJobsV').textContent = names.length ? names.join(', ') : 'Pick jobs';
  const r = exportData();
  $('xSum').textContent = r.text ? `Preview: ${r.days} day${r.days === 1 ? '' : 's'}, ${hrs(r.total)}` : 'Preview';
  $('xPreview').textContent = r.text || (names.length ? 'No time in this date range. Pick another range.' : 'Pick one or more jobs above.');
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
    <div class="label">Import</div>
    <div class="card"><label class="line" style="cursor:pointer"><span>Import HoursTracker CSV</span><span class="v">Choose file</span><input type="file" id="impFile" accept=".csv,text/csv" hidden></label></div>
    <p class="note" id="impMsg">Use the CSVExport file from HoursTracker. Importing again skips anything already here.</p>
    <div class="label">Account</div>
    <div class="card"><div class="line"><span>Signed in</span><span class="v" id="who"></span></div></div>
    <button class="danger" id="signOut">Sign out</button>`, sh => {
    $('setDone').onclick = closeSheet;
    S.session().then(s => $('who').textContent = s?.user?.email || '');
    sh.querySelectorAll('[data-cn]').forEach(inp => inp.onchange = () => { const c = S.data.clients.find(x => x.id === inp.dataset.cn); S.put('clients', { ...c, name: inp.value.trim() || null }); });
    $('impFile').onchange = async ev => {
      const f = ev.target.files[0]; if (!f) return;
      const msg = $('impMsg'); msg.textContent = 'Reading…';
      try {
        const built = I.build(await f.text(), () => S.uuid(), { clients: S.data.clients });
        if (!built.jobs.length) { msg.textContent = 'That file has no jobs in it. Use CSVExport, not TotalsCSVExport.'; return; }
        const n = await S.importRows(built, p => msg.textContent = 'Importing ' + p);
        msg.textContent = `Imported ${n.jobs} jobs and ${n.entries} entries.` + (built.problems.length ? ` ${built.problems.length} rows skipped.` : '');
        toast('Import done');
      } catch (e) { msg.textContent = 'Import stopped: ' + (e.message || e) + '. Nothing is lost; try again.'; }
    };
    $('signOut').onclick = () => { if (confirm('Sign out? Your data stays saved online.')) S.signOut(); };
  });
}
$('settingsBtn').onclick = openSettings;
$('newJobBtn').onclick = () => editJob(null);

// ---------- navigation ----------
function show(s) {
  screen = s;
  document.querySelectorAll('.screen').forEach(x => x.classList.toggle('on', x.id === 's-' + s));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.s === (s === 'job' ? 'jobs' : s)));
  render(); $('s-' + s).scrollTop = 0;
}
function render() {
  M = model();
  if (screen === 'jobs') renderJobs();
  if (screen === 'job') renderJob();
  if (screen === 'entries') renderEntries();
  if (screen === 'export') renderExport();
  renderLive();
}
$('tabs').onclick = e => { const b = e.target.closest('[data-s]'); if (b) show(b.dataset.s); };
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
async function start() {
  $('auth').hidden = true; $('tabs').hidden = false;
  renderFilters(); initExport(); show('jobs');
  await S.refresh(); initExport(); render();
}
(async () => {
  const s = await S.session();
  if (s) start(); else { $('auth').hidden = false; }
})();
})();
