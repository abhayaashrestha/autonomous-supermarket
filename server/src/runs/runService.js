import crypto from 'node:crypto';
import { defaultModelConfig, productClass, CATEGORIES, MODEL_VERSION } from '../sim/modelConfig.js';
import { expectedDailyDemand } from '../sim/demandPlanner.js';
import { simulate } from '../sim/engine.js';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function deepFreeze(o) {
  Object.freeze(o);
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  return o;
}

export function getSubmittedRunId(db) {
  return db.prepare('SELECT run_id FROM submission WHERE id = 1').get()?.run_id ?? null;
}

export function listRuns(db) {
  const submitted = getSubmittedRunId(db);
  return db.prepare(`
    SELECT r.run_id, r.run_seq, r.created_at, r.seed, r.model_version, r.config_hash, r.label,
           r.opening_inventory_value_cents, r.opening_cash_cents, r.product_count,
           c.completed_at, c.days_simulated, c.duration_ms,
           (SELECT SUM(revenue_cents) FROM daily_summary s WHERE s.run_id = r.run_id) AS revenue_cents,
           (SELECT closing_cash_cents FROM daily_summary s WHERE s.run_id = r.run_id AND s.day = 60) AS closing_cash_cents
    FROM runs r LEFT JOIN run_completions c ON c.run_id = r.run_id
    ORDER BY r.run_seq DESC`).all().map((r) => ({ ...r, status: r.completed_at ? 'COMPLETED' : 'INCOMPLETE', is_submitted: r.run_id === submitted }));
}

export function getRun(db, runId) {
  const r = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
  if (!r) return null;
  const c = db.prepare('SELECT * FROM run_completions WHERE run_id = ?').get(runId);
  return {
    ...r,
    config: JSON.parse(r.config_json),
    completion: c ? { ...c, record_counts: JSON.parse(c.record_counts_json) } : null,
    status: c ? 'COMPLETED' : 'INCOMPLETE',
    is_submitted: getSubmittedRunId(db) === runId,
  };
}

// Creates and completes one 60-day run. Configuration is captured and frozen before Day 1.
export function createRun(db, { seed, label } = {}) {
  const started = Date.now();
  const runSeed = Number.isInteger(seed) ? seed : Math.floor(Math.random() * 2 ** 31);
  const config = deepFreeze(defaultModelConfig());
  const catalogue = db.prepare('SELECT * FROM catalogue_products ORDER BY product_id').all();
  const budget = config.finance.openingInventoryBudgetCents;
  const openingValue = catalogue.reduce((s, p) => s + p.unit_cost_cents * p.initial_qty, 0);
  if (openingValue > budget) throw new Error(`Opening inventory A$${openingValue / 100} exceeds the A$${budget / 100} budget`);

  const plainProducts = catalogue.map((p) => ({ ...p, perishable: p.perishable === 1 }));
  const planned = expectedDailyDemand(plainProducts, config);
  const products = deepFreeze(plainProducts.map((p) => ({
    ...p,
    category_name: CATEGORIES[p.category],
    product_class: productClass(p, config.brain),
    planned_daily_demand: Math.round(planned[p.product_id] * 100) / 100,
  })));

  const seq = (db.prepare('SELECT COALESCE(MAX(run_seq), 0) AS m FROM runs').get().m) + 1;
  const configJson = JSON.stringify(config);
  const configHash = sha256(configJson);
  const catalogueHash = sha256(JSON.stringify(products));
  const runId = `RUN-${String(seq).padStart(4, '0')}-${configHash.slice(0, 4).toUpperCase()}${String(runSeed % 10000).padStart(4, '0')}`;

  // Transaction 1: record the run configuration and product snapshot at the start of the run.
  db.transaction(() => {
    db.prepare(`INSERT INTO runs (run_id, run_seq, created_at, seed, model_version, config_json, config_hash, catalogue_hash,
      opening_inventory_value_cents, opening_cash_cents, product_count, label) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(runId, seq, new Date().toISOString(), runSeed, MODEL_VERSION, configJson, configHash, catalogueHash, openingValue, config.finance.openingCashCents, products.length, label ?? null);
    const ins = db.prepare(`INSERT INTO run_products (run_id, product_id, name, category, category_name, unit_cost_cents, unit_price_cents,
      perishable, shelf_life_days, popularity, case_pack, initial_qty, product_class, planned_daily_demand)
      VALUES (@run_id,@product_id,@name,@category,@category_name,@unit_cost_cents,@unit_price_cents,@perishable,@shelf_life_days,@popularity,@case_pack,@initial_qty,@product_class,@planned_daily_demand)`);
    for (const p of products) ins.run({ ...p, run_id: runId, perishable: p.perishable ? 1 : 0 });
  })();

  // Simulate in memory, then append the full history and completion record in one transaction.
  const R = simulate({ runId, config, products, seed: runSeed });
  const counts = writeHistory(db, runId, R);
  const duration = Date.now() - started;
  db.prepare('INSERT INTO run_completions (run_id, completed_at, days_simulated, duration_ms, record_counts_json) VALUES (?,?,?,?,?)')
    .run(runId, new Date().toISOString(), config.store.simulationDays, duration, JSON.stringify(counts));
  return getRun(db, runId);
}

function insertMany(db, table, cols, rows, runId) {
  const sql = `INSERT INTO ${table} (run_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`;
  const stmt = db.prepare(sql);
  for (const r of rows) stmt.run(runId, ...cols.map((c) => (r[c] === undefined ? null : r[c])));
  return rows.length;
}

function writeHistory(db, runId, R) {
  const counts = {};
  db.transaction(() => {
    counts.day_context = insertMany(db, 'day_context', ['day', 'weekday', 'day_type', 'rain', 'traffic_noise', 'customers_generated', 'category_shocks_json'], R.dayContext, runId);
    counts.customers = insertMany(db, 'customers', ['customer_no', 'day', 'hour', 'mission', 'picks', 'purchased'], R.customers, runId);
    counts.transactions = insertMany(db, 'transactions', ['txn_no', 'customer_no', 'day', 'hour', 'mission', 'line_count', 'units', 'total_cents', 'cogs_cents'], R.transactions, runId);
    counts.transaction_items = insertMany(db, 'transaction_items', ['item_no', 'txn_no', 'day', 'hour', 'product_id', 'qty', 'unit_price_cents', 'line_total_cents', 'cogs_cents', 'is_substitute', 'substitute_for'], R.items, runId);
    counts.lost_sales = insertMany(db, 'lost_sales', ['lost_no', 'day', 'hour', 'customer_no', 'product_id', 'qty_unmet', 'substituted_by', 'substituted_qty'], R.lost, runId);
    counts.inventory_lots = insertMany(db, 'inventory_lots', ['lot_no', 'product_id', 'source', 'order_no', 'received_day', 'expiry_day', 'qty_received', 'unit_cost_cents'], R.lots, runId);
    counts.inventory_movements = insertMany(db, 'inventory_movements', ['movement_no', 'day', 'hour', 'product_id', 'lot_no', 'movement_type', 'qty', 'unit_cost_cents', 'ref_type', 'ref_no'], R.movements, runId);
    counts.replenishment_orders = insertMany(db, 'replenishment_orders', ['order_no', 'order_day', 'arrival_day', 'product_id', 'product_class', 'reason', 'priority', 'forecast_daily_demand', 'usable_stock_at_order', 'target_stock', 'qty_requested', 'qty_ordered', 'unit_cost_cents', 'total_cost_cents', 'cash_before_cents', 'cash_after_cents', 'cash_constrained'], R.orders, runId);
    counts.cash_ledger = insertMany(db, 'cash_ledger', ['entry_no', 'day', 'entry_type', 'amount_cents', 'balance_after_cents', 'ref_type', 'ref_no', 'note'], R.cash, runId);
    counts.brain_events = insertMany(db, 'brain_events', ['event_no', 'day', 'hour', 'phase', 'event_type', 'product_id', 'severity', 'message', 'metrics_json', 'order_no'], R.events, runId);
    counts.daily_product_state = insertMany(db, 'daily_product_state', ['day', 'product_id', 'opening_qty', 'received_qty', 'expired_qty', 'sold_qty', 'closing_qty', 'closing_value_cents', 'lost_units', 'sold_out_hour', 'forecast_daily_demand', 'usable_tomorrow'], R.productState, runId);
    counts.daily_summary = insertMany(db, 'daily_summary', ['day', 'weekday', 'day_type', 'rain', 'customers', 'transactions', 'walkouts', 'units_sold', 'revenue_cents', 'cogs_cents', 'gross_profit_cents', 'writeoff_units', 'writeoff_value_cents', 'received_units', 'received_value_cents', 'replenishment_orders', 'replenishment_units', 'replenishment_spend_cents', 'opening_cash_cents', 'closing_cash_cents', 'opening_inventory_units', 'closing_inventory_units', 'opening_inventory_value_cents', 'closing_inventory_value_cents', 'stockout_events', 'lost_units', 'lost_revenue_cents', 'brain_events'], R.summary, runId);
  })();
  return counts;
}

export function markSubmitted(db, runId, note) {
  db.prepare('INSERT INTO submission (id, run_id, submitted_at, note) VALUES (1, ?, ?, ?)').run(runId, new Date().toISOString(), note ?? null);
}
