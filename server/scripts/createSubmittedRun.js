// Creates the database and the Submitted Run.
//   npm run create-submitted-run -- 482913             creates it if the database has no Submitted Run
//   npm run create-submitted-run -- 482913 --replace   deletes the existing database file first, then
//                                                       creates a fresh one (use after changing the model)
// The seed is any whole number, e.g. the last digits of your student ID.
import fs from 'node:fs';
import { openDb, DEFAULT_DB_PATH } from '../src/db/connection.js';
import { createRun, getSubmittedRunId, markSubmitted } from '../src/runs/runService.js';
import { runAssurance } from '../src/assurance/assurance.js';

const args = process.argv.slice(2);
const replace = args.includes('--replace');
const unknown = args.filter((a) => a.startsWith('--') && a !== '--replace');
if (unknown.length) { console.error(`Unknown option ${unknown.join(' ')}. Usage: npm run create-submitted-run -- <seed> [--replace]`); process.exit(1); }
const seedArg = args.find((a) => !a.startsWith('--'));
let seed = 20261005;
if (seedArg !== undefined) {
  if (!/^\d{1,9}$/.test(seedArg)) { console.error(`Seed "${seedArg}" must be a whole number of up to 9 digits.`); process.exit(1); }
  seed = Number(seedArg);
}

if (replace) {
  for (const f of [DEFAULT_DB_PATH, `${DEFAULT_DB_PATH}-journal`, `${DEFAULT_DB_PATH}-wal`, `${DEFAULT_DB_PATH}-shm`]) {
    try {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    } catch (e) {
      console.error(`Could not delete ${f} (${e.code}). Stop "npm run dev" with Ctrl + C first, then run this again.`);
      process.exit(1);
    }
  }
  console.log('Old database deleted.');
}

const db = openDb(DEFAULT_DB_PATH);
const existing = getSubmittedRunId(db);
if (existing) {
  console.log(`This database already has a Submitted Run (${existing}). History is append-only, so it cannot be replaced in place.`);
  console.log('To start again with your current model: npm run create-submitted-run -- <seed> --replace');
  process.exit(0);
}
const products = db.prepare('SELECT COUNT(*) n, SUM(unit_cost_cents * initial_qty) v FROM catalogue_products').get();
console.log(`Catalogue: ${products.n} products, opening inventory A$${(products.v / 100).toFixed(2)}`);
const run = createRun(db, { seed, label: 'Submitted Run' });
const a = runAssurance(db, run.run_id);
if (a.overall !== 'PASS') {
  console.error('Assurance failed; the run was NOT marked as submitted:');
  for (const e of a.exceptions) console.error(`  ${e.id} ${e.title}: ${e.measured}`);
  process.exit(1);
}
markSubmitted(db, run.run_id, 'Selected for assessment');
db.close();
console.log(`Submitted Run created: ${run.run_id} (seed ${seed}, ${run.completion.duration_ms} ms, assurance ${a.passed}/${a.total} PASS)`);
console.log(`Database: ${DEFAULT_DB_PATH}`);
console.log(`Put ${run.run_id} in your README, then run: npm run check`);
