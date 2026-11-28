// Runs every Commercial Assurance check against the Submitted Run (or a run ID passed as argument).
// Usage: npm run verify [-- <runId>]
import { openDb, DEFAULT_DB_PATH } from '../src/db/connection.js';
import { getSubmittedRunId } from '../src/runs/runService.js';
import { runAssurance } from '../src/assurance/assurance.js';

const db = openDb(DEFAULT_DB_PATH);
const runId = process.argv[2] || getSubmittedRunId(db);
if (!runId) { console.error('No Submitted Run found and no run ID given.'); process.exit(1); }
const a = runAssurance(db, runId);
if (!a) { console.error(`Run ${runId} not found.`); process.exit(1); }
console.log(`Commercial Assurance for ${runId}: ${a.overall} (${a.passed}/${a.total} checks, ${a.duration_ms} ms)\n`);
for (const c of a.checks) console.log(`${c.status}  ${c.id.padEnd(3)} ${c.title}\n       ${c.measured}`);
db.close();
process.exit(a.overall === 'PASS' ? 0 : 1);
