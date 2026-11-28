import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, DEFAULT_DB_PATH, SERVER_ROOT } from './db/connection.js';
import { apiRouter } from './routes/api.js';
import { getSubmittedRunId } from './runs/runService.js';

const PORT = Number(process.env.PORT || 3001);
const db = openDb(DEFAULT_DB_PATH);
const app = express();
app.use(express.json());
app.use('/api', apiRouter(db));

// In production mode (npm start) the built React app is served from the same port.
const dist = path.resolve(SERVER_ROOT, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, () => {
  const submitted = getSubmittedRunId(db);
  console.log(`Autonomous Supermarket API listening on http://localhost:${PORT}`);
  console.log(`Database: ${DEFAULT_DB_PATH}`);
  console.log(submitted ? `Submitted Run: ${submitted}` : 'No Submitted Run in this database. Run "npm run create-submitted-run" to create one.');
});

const close = () => { db.close(); process.exit(0); };
process.on('SIGINT', close);
process.on('SIGTERM', close);
