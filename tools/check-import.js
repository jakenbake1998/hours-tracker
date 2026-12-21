// node tools/check-import.js <CSVExport.csv> <TotalsCSVExport.csv>
// Imports the CSV the same way the app does and checks every job's hours against HoursTracker's own totals.
process.env.TZ = 'America/Los_Angeles';
const fs = require('fs'), crypto = require('crypto');
const I = require('../docs/importer.js');
const [csv, totals] = process.argv.slice(2);
const r = I.build(fs.readFileSync(csv, 'utf8'), () => crypto.randomUUID());
let bad = 0;
for (const e of r.entries) {
  const h = I.entryHours(e);
  if (Math.abs(h - e._csvHours) > 0.01) { bad++; if (bad <= 10) console.log('Entry mismatch', e.legacy_key, h.toFixed(2), 'vs', e._csvHours); }
}
const byJob = {}; r.entries.forEach(e => byJob[e.job_id] = (byJob[e.job_id] || 0) + I.entryHours(e));
const T = I.parseCSV(fs.readFileSync(totals, 'utf8'));
let jobBad = 0;
for (const t of T) {
  const j = r.jobs.find(j => j.legacy_name === t['Job']);
  if (!j) { jobBad++; console.log('Missing job', t['Job']); continue; }
  if (Math.abs(byJob[j.id] - parseFloat(t['Total Duration'].replace(/,/g,''))) > 0.01) { jobBad++; console.log('Job total off', t['Job'], byJob[j.id], t['Total Duration']); }
}
const sum = Object.values(byJob).reduce((a, b) => a + b, 0);
console.log(`clients ${r.clients.length}, jobs ${r.jobs.length}, entries ${r.entries.length}, hours ${sum.toFixed(2)}`);
console.log(`entry mismatches ${bad}, job total mismatches ${jobBad}, problems ${r.problems.length}`);
r.problems.slice(0, 10).forEach(p => console.log('  ', p));
const by = s => r.jobs.filter(j => j.status === s).length;
console.log('status: paid', by('paid'), 'unpaid', by('unpaid'), 'partial', by('partial'), 'never', by('never'));
console.log('billing: flat', r.jobs.filter(j => j.billing === 'flat').length, 'hourly', r.jobs.filter(j => j.billing === 'hourly').length, 'none', r.jobs.filter(j => j.billing === 'none').length);
