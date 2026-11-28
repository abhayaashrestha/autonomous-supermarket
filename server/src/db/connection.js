import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_SQL, triggerSql } from './schema.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..', '..');
export const DEFAULT_DB_PATH = process.env.ASM_DB_PATH || path.join(SERVER_ROOT, 'data', 'supermarket.db');
const CATALOGUE_SEED = path.join(SERVER_ROOT, 'data', 'seed', 'catalogue.json');

// Opens (or creates) the database. Never deletes or re-seeds existing history.
export function openDb(dbPath = DEFAULT_DB_PATH) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  // Rollback journal (not WAL) keeps all data inside the single .db file that ships in the ZIP.
  db.pragma('journal_mode = DELETE');
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA_SQL);
  db.exec(triggerSql());
  seedCatalogueIfEmpty(db);
  return db;
}

// The catalogue is model input. It is loaded from the reviewed seed file only when the table is
// empty. Each run takes its own frozen copy into run_products.
function seedCatalogueIfEmpty(db) {
  const n = db.prepare('SELECT COUNT(*) AS n FROM catalogue_products').get().n;
  if (n > 0) return;
  const products = JSON.parse(fs.readFileSync(CATALOGUE_SEED, 'utf8'));
  const ins = db.prepare(`INSERT INTO catalogue_products
    (product_id, name, category, unit_cost_cents, unit_price_cents, perishable, shelf_life_days, popularity, case_pack, initial_qty)
    VALUES (@product_id, @name, @category, @unit_cost_cents, @unit_price_cents, @perishable, @shelf_life_days, @popularity, @case_pack, @initial_qty)`);
  db.transaction(() => {
    for (const p of products) ins.run({ ...p, perishable: p.perishable ? 1 : 0 });
  })();
}
