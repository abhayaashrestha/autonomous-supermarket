// Adds a new, separate 60-day run. Existing runs (including the Submitted Run) are never changed.
// Usage: npm run create-run [-- <seed>]
import { openDb, DEFAULT_DB_PATH } from '../src/db/connection.js';
import { createRun } from '../src/runs/runService.js';

const db = openDb(DEFAULT_DB_PATH);
const seed = process.argv[2] ? Number(process.argv[2]) : undefined;
const run = createRun(db, { seed, label: 'Created from command line' });
db.close();
console.log(`Created ${run.run_id} (seed ${run.seed}) in ${run.completion.duration_ms} ms`);
