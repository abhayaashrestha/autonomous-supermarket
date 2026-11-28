// Pre-submission check: npm run check   (add -- --quick to skip the client build and tests)
// Confirms the project is internally consistent and submission-ready, and lists anything still to do.
//   ✗ FAIL  must be fixed before submitting
//   ! WARN  probably needs attention (usually something you still have to write or redo)
//   ✓ PASS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';
import { defaultModelConfig } from '../src/sim/modelConfig.js';
import { planOpening } from '../src/sim/openingPlan.js';
import { DEFAULT_DB_PATH } from '../src/db/connection.js';
import { runAssurance } from '../src/assurance/assurance.js';
import { getReport } from '../src/reports/report.js';
import { buildDeclaration } from '../src/reports/declaration.js';
import { buildFindings, FOCUS } from '../src/reports/findings.js';
import { readCsv } from './lib/csv.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const ROOT = path.resolve(SERVER, '..');
const quick = process.argv.includes('--quick');
const results = [];
const pass = (area, msg) => results.push(['PASS', area, msg]);
const warn = (area, msg, fix) => results.push(['WARN', area, msg, fix]);
const fail = (area, msg, fix) => results.push(['FAIL', area, msg, fix]);
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const aud = (c) => `A$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const step = (n) => ({ 1: 'see client/src/brand.js', 2: 'see README section 5', 5: 'see README section 5', 6: 'see server/src/reports/findings.js', 7: 'see README.md' }[n] || 'see README.md');

// ---------- 1. environment ----------
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj > 22 || (maj === 22 && min >= 12) || (maj === 20 && min >= 19)) pass('Environment', `Node ${process.versions.node}`);
else fail('Environment', `Node ${process.versions.node} is not supported (needs 20.19+ or 22.12+)`, 'Install Node 22 LTS from nodejs.org, delete node_modules, then run npm install again.');

// ---------- 2. database and Submitted Run ----------
let db = null;
let runId = null;
let run = null;
if (!fs.existsSync(DEFAULT_DB_PATH)) {
  fail('Database', 'server/data/supermarket.db does not exist', `Run: npm run create-submitted-run -- <seed> (${step(5)})`);
} else {
  for (const ext of ['-journal', '-wal', '-shm']) {
    if (fs.existsSync(DEFAULT_DB_PATH + ext)) fail('Database', `supermarket.db${ext} exists, so some data may not be inside the .db file yet`, 'Stop the server (Ctrl + C) and run npm run check again; if it stays, start and stop the server once.');
  }
  db = new Database(DEFAULT_DB_PATH, { readonly: true, fileMustExist: true });
  const subs = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'submission'").get();
  runId = subs ? db.prepare('SELECT run_id FROM submission WHERE id = 1').get()?.run_id : null;
  if (!runId) fail('Submitted Run', 'the database has no Submitted Run', `Run: npm run create-submitted-run -- <seed> --replace (${step(5)})`);
  else {
    run = db.prepare('SELECT r.*, c.days_simulated, c.duration_ms FROM runs r LEFT JOIN run_completions c ON c.run_id = r.run_id WHERE r.run_id = ?').get(runId);
    const others = db.prepare('SELECT COUNT(*) n FROM runs WHERE run_id <> ?').get(runId).n;
    if (run.days_simulated === 60) pass('Submitted Run', `${runId}: 60 of 60 days completed in ${run.duration_ms} ms${others ? ` (plus ${others} additional run${others === 1 ? '' : 's'}, stored separately)` : ''}`);
    else fail('Submitted Run', `${runId} is not complete`, `Run: npm run create-submitted-run -- <seed> --replace (${step(5)})`);
    if (run.duration_ms > 10000) warn('Submitted Run', `the run took ${(run.duration_ms / 1000).toFixed(1)} s; the brief asks for "a few seconds"`, 'Lower baseDailyCustomers (or the --capture rate), then redo step 5.');
    const a = runAssurance(db, runId);
    if (a.overall === 'PASS') pass('Assurance', `${a.passed} of ${a.total} integrity checks pass`);
    else fail('Assurance', `${a.total - a.passed} integrity check(s) fail: ${a.exceptions.map((e) => e.id).join(', ')}`, 'Run npm run verify to see details.');
  }
}

// ---------- 3. is the Submitted Run made from the current model and catalogue? ----------
const config = defaultModelConfig();
const configHash = crypto.createHash('sha256').update(JSON.stringify(config)).digest('hex');
const catPath = path.join(SERVER, 'data', 'seed', 'catalogue.json');
const catalogue = JSON.parse(read(catPath) || '[]');
if (run) {
  if (run.config_hash === configHash) pass('Model', 'the Submitted Run was made from the current modelConfig.js');
  else fail('Model', 'modelConfig.js has changed since the Submitted Run was created, so the run no longer matches your declared model', `Run: npm run plan-opening -- write, then npm run create-submitted-run -- <seed> --replace (${step(5)})`);
  const rp = db.prepare('SELECT product_id, name, category, unit_cost_cents, unit_price_cents, perishable, shelf_life_days, popularity, case_pack, initial_qty FROM run_products WHERE run_id = ? ORDER BY product_id').all(runId);
  const key = (p) => [p.product_id, p.name, p.category, p.unit_cost_cents, p.unit_price_cents, p.perishable ? 1 : 0, p.shelf_life_days ?? '', p.popularity, p.case_pack, p.initial_qty].join('|');
  const runKeys = rp.map(key).sort().join('\n');
  const catKeys = catalogue.map(key).sort().join('\n');
  if (runKeys === catKeys) pass('Catalogue', `the Submitted Run uses the current catalogue.json (${rp.length} products)`);
  else fail('Catalogue', 'catalogue.json differs from the products in the Submitted Run', `Run: npm run create-submitted-run -- <seed> --replace (${step(5)})`);
}
// catalogue_draft.csv -> catalogue.json up to date?
try {
  const { rows } = readCsv(read(path.join(SERVER, 'data', 'seed', 'catalogue_draft.csv')));
  const draft = rows.map((o) => `${o.product_id}|${o.name}|${String(o.category).toUpperCase()}|${Number(o.unit_cost_cents)}|${Number(o.unit_price_cents)}|${Number(o.popularity)}|${Number(o.case_pack)}`).sort().join('\n');
  const saved = catalogue.map((p) => `${p.product_id}|${p.name}|${p.category}|${p.unit_cost_cents}|${p.unit_price_cents}|${p.popularity}|${p.case_pack}`).sort().join('\n');
  if (draft !== saved) fail('Catalogue', 'catalogue_draft.csv has edits that are not in catalogue.json', `Run: npm run plan-opening -- write, then redo step 5`);
  else {
    const planned = planOpening(catalogue.map((p) => ({ ...p })), config);
    const stale = planned.filter((p, i) => p.initial_qty !== catalogue[i].initial_qty).length;
    if (stale) fail('Catalogue', `opening quantities are out of date for ${stale} product(s) (the customer model or openingPlan changed after the last plan)`, 'Run: npm run plan-opening -- write, then redo step 5');
    else pass('Catalogue', `catalogue_draft.csv and the opening plan are up to date (${aud(catalogue.reduce((s, p) => s + p.unit_cost_cents * p.initial_qty, 0))} opening stock)`);
  }
} catch (e) {
  fail('Catalogue', `could not read catalogue_draft.csv (${e.message})`, 'Run npm run plan-opening to see the problem.');
}
if (/^assumed/i.test(config.traffic.source || 'assumed')) warn('Customer model', 'customer traffic is still the assumed pattern, not calibrated to City of Melbourne sensor data', `Optional but recommended for uniqueness: ${step(2)}`);
else pass('Customer model', `calibrated: ${config.traffic.source}`);

// ---------- 4. reports render for the Submitted Run ----------
if (db && runId) {
  const bad = (txt) => /\bNaN\b|\bundefined\b|\bInfinity\b|\[object Object\]/.test(txt);
  try {
    const rep = getReport(db, runId);
    const dec = buildDeclaration(db, runId);
    if (bad(JSON.stringify(dec))) warn('Reports', 'the Model Declaration contains NaN/undefined text', 'Check the Model declaration page.');
    else pass('Reports', `Parts 1-2, Daily Reports and the Model Declaration build (${rep.part1.store.days} days)`);
  } catch (e) {
    fail('Reports', `a report failed to build: ${e.message}`, 'Undo your last edit to the server files, or ask for help with this message.');
  }
  try {
    const f = buildFindings(db, runId);
    if (f.problem) fail('Findings', f.problem, `${step(6)}`);
    else if (!f.authored || f.findings.length !== 3) fail('Findings', 'Part 3 does not show three findings for the Submitted Run', `${step(6)}`);
    else {
      const txt = JSON.stringify(f.findings);
      if (bad(txt)) fail('Findings', 'Part 3 text contains NaN/undefined (a ${...} expression is broken)', 'Check every ${...} you edited in findings.js.');
      else pass('Findings', 'Part 3 builds with three findings and live figures');
      const kinds = f.findings.map((x) => `${x.kind} ${x.title}`.toLowerCase());
      if (!kinds.some((k) => /problem|trade-off|tradeoff|limitation|anomaly|risk|caveat/.test(k))) warn('Findings', 'no finding is labelled as a problem, trade-off, anomaly or limitation (the brief requires at least one)', 'Set kind: to e.g. `Problem and trade-off` for that finding.');
    }
  } catch (e) {
    fail('Findings', `Part 3 failed to build: ${e.message}`, 'A text field in findings.js is probably broken; check backticks and ${...}.');
  }
}

// ---------- 5. README ----------
const readme = read(path.join(ROOT, 'README.md')) || '';
const placeholders = ['[YOUR NAME]', '[YOUR ID]', 'TODO (student)', '[add any others]', '[edit to match', '[write your own', '[e.g.'].filter((t) => readme.includes(t));
if (placeholders.length) warn('README', `placeholders still present: ${placeholders.join(', ')}`, `Fill them in (${step(7)}).`);
else pass('README', 'no placeholders left');
if (runId) {
  const ids = [...new Set(readme.match(/RUN-\d{4}-[A-Z0-9]{8}/g) || [])].filter((x) => !/X{8}$/.test(x));
  const wrong = ids.filter((x) => x !== runId);
  if (!readme.includes(runId)) fail('README', `README does not mention your Submitted Run ID ${runId}`, `Search README.md for RUN- and replace with ${runId}.`);
  else if (wrong.length) fail('README', `README still mentions other run ID(s): ${wrong.join(', ')}`, `Replace them with ${runId}.`);
  else pass('README', `README names the Submitted Run ${runId}`);
  const openingValue = aud(run.opening_inventory_value_cents);
  const staleFacts = [];
  if (!readme.includes(openingValue)) staleFacts.push(`opening inventory should read ${openingValue}`);
  if (readme.includes('71 products') && catalogue.length !== 71) staleFacts.push(`"71 products" should read "${catalogue.length} products"`);
  if (/\b540 ×/.test(readme) && config.traffic.baseDailyCustomers !== 540) staleFacts.push(`"540 ×" should read "${config.traffic.baseDailyCustomers} ×"`);
  if (!/^assumed/i.test(config.traffic.source || 'assumed') && !/pedestrian counting/i.test(readme)) staleFacts.push('the sensor data source is not cited');
  if (staleFacts.length) warn('README', `§5 model summary looks out of date: ${staleFacts.join('; ')}`, `Update README §5 (${step(7)}).`);
  else pass('README', '§5 figures match the Submitted Run');
}

// ---------- 6. branding consistency ----------
const brand = read(path.join(ROOT, 'client', 'src', 'brand.js')) || '';
const brandFull = (brand.match(/full:\s*['"`]([^'"`]+)['"`]/) || [])[1];
const title = ((read(path.join(ROOT, 'client', 'index.html')) || '').match(/<title>([^<]*)<\/title>/) || [])[1] || '';
const readmeTitle = (readme.match(/^#\s+(.+)$/m) || [])[1] || '';
const storeName = config.store.name;
if (brandFull && storeName && brandFull !== storeName) warn('Store name', `brand.js says "${brandFull}" but modelConfig.js says "${storeName}"`, `Make them the same (${step(1)}).`);
else if (!title.includes(storeName) || !readmeTitle.includes(storeName)) warn('Store name', `"${storeName}" is not in the browser-tab <title> and/or the README heading`, `${step(1)}`);
else pass('Store name', `"${storeName}" is used consistently`);
if (storeName === 'Swanston Street Autonomous Market') warn('Store name', 'still the default store name', `Optional: ${step(1)}`);

// ---------- 7. client build and tests ----------
if (!quick) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-build-'));
  const viteBin = path.join(path.dirname(createRequire(path.join(ROOT, 'client', 'package.json')).resolve('vite/package.json')), 'bin', 'vite.js');
  const b = spawnSync(process.execPath, [viteBin, 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: path.join(ROOT, 'client'), encoding: 'utf8' });
  fs.rmSync(out, { recursive: true, force: true });
  if (b.status === 0) pass('Website', 'the React app builds without errors');
  else fail('Website', `the React app does not build:\n${(b.stderr || b.stdout || '').split('\n').filter(Boolean).slice(0, 6).join('\n')}`, 'Undo your last edit to the client files (brand.js or a page).');
  const t = spawnSync(process.execPath, ['--test', 'test/simulation.test.js'], { cwd: SERVER, encoding: 'utf8' });
  const passed = /# pass (\d+)/.exec(t.stdout || '')?.[1];
  const failed = /# fail (\d+)/.exec(t.stdout || '')?.[1];
  if (t.status === 0) pass('Tests', `${passed} of ${Number(passed) + Number(failed)} automated tests pass`);
  else fail('Tests', `automated tests fail (${failed ?? '?'} failing)`, 'Run npm test to see which.');
}

// ---------- 8. files that must not be submitted ----------
const junk = ['.env', 'server/.env', 'client/.env'].filter((f) => fs.existsSync(path.join(ROOT, f)));
if (junk.length) warn('Files', `secret files present: ${junk.join(', ')}`, 'Delete them; npm run package leaves them out anyway.');

// ---------- report ----------
if (db) db.close();
const icon = { PASS: '✓', WARN: '!', FAIL: '✗' };
console.log(`\nSubmission check for ${path.basename(ROOT)}${runId ? `, Submitted Run ${runId}` : ''}\n`);
for (const [s, area, msg, fix] of results) {
  console.log(`  ${icon[s]} ${area.padEnd(15)} ${msg}`);
  if (fix && s !== 'PASS') console.log(`    ${' '.repeat(15)} → ${fix}`);
}
const nf = results.filter((r) => r[0] === 'FAIL').length;
const nw = results.filter((r) => r[0] === 'WARN').length;
console.log(`\n${nf ? `NOT READY: ${nf} problem(s) must be fixed.` : nw ? `TECHNICALLY READY with ${nw} warning(s): each one is usually something you still have to write or redo.` : 'READY: every check passes. Run npm run package to build the ZIP.'}${quick ? ' (Quick mode: website build and tests were skipped.)' : ''}\n`);
// Exit code 1 only when called by npm run package (--strict), so npm doesn't print alarming lifecycle errors.
process.exitCode = nf && process.argv.includes('--strict') ? 1 : 0;
