// SQLite schema. Three layers are kept separate:
//   1. Model configuration  - catalogue_products (input catalogue), runs + run_products (frozen per run)
//   2. Recorded history     - customers, transactions, items, lots, movements, orders, cash, Store Brain events
//   3. Derived daily record - daily_product_state, daily_summary (written once by the engine, then frozen)
// Reports and assurance checks are computed from these tables at request time; they are never stored
// as editable figures.

export const HISTORY_TABLES = [
  'runs',
  'run_products',
  'run_completions',
  'submission',
  'day_context',
  'customers',
  'transactions',
  'transaction_items',
  'lost_sales',
  'inventory_lots',
  'inventory_movements',
  'replenishment_orders',
  'cash_ledger',
  'brain_events',
  'daily_product_state',
  'daily_summary',
];

// Tables that must not receive new rows once a run has a completion record.
const GUARDED_AFTER_COMPLETION = HISTORY_TABLES.filter(
  (t) => !['runs', 'run_products', 'run_completions', 'submission'].includes(t)
);

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS catalogue_products (
  product_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
  perishable INTEGER NOT NULL CHECK (perishable IN (0,1)),
  shelf_life_days INTEGER,
  popularity REAL NOT NULL,
  case_pack INTEGER NOT NULL,
  initial_qty INTEGER NOT NULL CHECK (initial_qty >= 0)
);

CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  run_seq INTEGER NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  seed INTEGER NOT NULL,
  model_version TEXT NOT NULL,
  config_json TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  catalogue_hash TEXT NOT NULL,
  opening_inventory_value_cents INTEGER NOT NULL,
  opening_cash_cents INTEGER NOT NULL,
  product_count INTEGER NOT NULL,
  label TEXT
);

CREATE TABLE IF NOT EXISTS run_products (
  run_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  category_name TEXT NOT NULL,
  unit_cost_cents INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  perishable INTEGER NOT NULL,
  shelf_life_days INTEGER,
  popularity REAL NOT NULL,
  case_pack INTEGER NOT NULL,
  initial_qty INTEGER NOT NULL,
  product_class TEXT NOT NULL,
  planned_daily_demand REAL NOT NULL,
  PRIMARY KEY (run_id, product_id)
);

CREATE TABLE IF NOT EXISTS run_completions (
  run_id TEXT PRIMARY KEY,
  completed_at TEXT NOT NULL,
  days_simulated INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  record_counts_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS submission (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  run_id TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS day_context (
  run_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  weekday TEXT NOT NULL,
  day_type TEXT NOT NULL,
  rain INTEGER NOT NULL,
  traffic_noise REAL NOT NULL,
  customers_generated INTEGER NOT NULL,
  category_shocks_json TEXT NOT NULL,
  PRIMARY KEY (run_id, day)
);

CREATE TABLE IF NOT EXISTS customers (
  run_id TEXT NOT NULL,
  customer_no INTEGER NOT NULL,
  day INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  mission TEXT NOT NULL,
  picks INTEGER NOT NULL,
  purchased INTEGER NOT NULL,
  PRIMARY KEY (run_id, customer_no)
);

CREATE TABLE IF NOT EXISTS transactions (
  run_id TEXT NOT NULL,
  txn_no INTEGER NOT NULL,
  customer_no INTEGER NOT NULL,
  day INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  mission TEXT NOT NULL,
  line_count INTEGER NOT NULL,
  units INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  cogs_cents INTEGER NOT NULL,
  PRIMARY KEY (run_id, txn_no)
);

CREATE TABLE IF NOT EXISTS transaction_items (
  run_id TEXT NOT NULL,
  item_no INTEGER NOT NULL,
  txn_no INTEGER NOT NULL,
  day INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  product_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL,
  cogs_cents INTEGER NOT NULL,
  is_substitute INTEGER NOT NULL,
  substitute_for TEXT,
  PRIMARY KEY (run_id, item_no)
);

CREATE TABLE IF NOT EXISTS lost_sales (
  run_id TEXT NOT NULL,
  lost_no INTEGER NOT NULL,
  day INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  customer_no INTEGER NOT NULL,
  product_id TEXT NOT NULL,
  qty_unmet INTEGER NOT NULL,
  substituted_by TEXT,
  substituted_qty INTEGER NOT NULL,
  PRIMARY KEY (run_id, lost_no)
);

CREATE TABLE IF NOT EXISTS inventory_lots (
  run_id TEXT NOT NULL,
  lot_no INTEGER NOT NULL,
  product_id TEXT NOT NULL,
  source TEXT NOT NULL,
  order_no INTEGER,
  received_day INTEGER NOT NULL,
  expiry_day INTEGER,
  qty_received INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL,
  PRIMARY KEY (run_id, lot_no)
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  run_id TEXT NOT NULL,
  movement_no INTEGER NOT NULL,
  day INTEGER NOT NULL,
  hour INTEGER,
  product_id TEXT NOT NULL,
  lot_no INTEGER NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('OPENING','RECEIPT','SALE','EXPIRY')),
  qty INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL,
  ref_type TEXT,
  ref_no INTEGER,
  PRIMARY KEY (run_id, movement_no)
);

CREATE TABLE IF NOT EXISTS replenishment_orders (
  run_id TEXT NOT NULL,
  order_no INTEGER NOT NULL,
  order_day INTEGER NOT NULL,
  arrival_day INTEGER NOT NULL,
  product_id TEXT NOT NULL,
  product_class TEXT NOT NULL,
  reason TEXT NOT NULL,
  priority INTEGER NOT NULL,
  forecast_daily_demand REAL NOT NULL,
  usable_stock_at_order INTEGER NOT NULL,
  target_stock INTEGER NOT NULL,
  qty_requested INTEGER NOT NULL,
  qty_ordered INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL,
  total_cost_cents INTEGER NOT NULL,
  cash_before_cents INTEGER NOT NULL,
  cash_after_cents INTEGER NOT NULL,
  cash_constrained INTEGER NOT NULL,
  PRIMARY KEY (run_id, order_no)
);

CREATE TABLE IF NOT EXISTS cash_ledger (
  run_id TEXT NOT NULL,
  entry_no INTEGER NOT NULL,
  day INTEGER NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('OPENING_BALANCE','SALES_REVENUE','REPLENISHMENT_ORDER')),
  amount_cents INTEGER NOT NULL,
  balance_after_cents INTEGER NOT NULL,
  ref_type TEXT,
  ref_no INTEGER,
  note TEXT,
  PRIMARY KEY (run_id, entry_no)
);

CREATE TABLE IF NOT EXISTS brain_events (
  run_id TEXT NOT NULL,
  event_no INTEGER NOT NULL,
  day INTEGER NOT NULL,
  hour INTEGER,
  phase TEXT NOT NULL CHECK (phase IN ('OPENING','TRADING','CLOSING')),
  event_type TEXT NOT NULL,
  product_id TEXT,
  severity TEXT NOT NULL,
  message TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  order_no INTEGER,
  PRIMARY KEY (run_id, event_no)
);

CREATE TABLE IF NOT EXISTS daily_product_state (
  run_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  product_id TEXT NOT NULL,
  opening_qty INTEGER NOT NULL,
  received_qty INTEGER NOT NULL,
  expired_qty INTEGER NOT NULL,
  sold_qty INTEGER NOT NULL,
  closing_qty INTEGER NOT NULL,
  closing_value_cents INTEGER NOT NULL,
  lost_units INTEGER NOT NULL,
  sold_out_hour INTEGER,
  forecast_daily_demand REAL NOT NULL,
  usable_tomorrow INTEGER NOT NULL,
  PRIMARY KEY (run_id, day, product_id)
);

CREATE TABLE IF NOT EXISTS daily_summary (
  run_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  weekday TEXT NOT NULL,
  day_type TEXT NOT NULL,
  rain INTEGER NOT NULL,
  customers INTEGER NOT NULL,
  transactions INTEGER NOT NULL,
  walkouts INTEGER NOT NULL,
  units_sold INTEGER NOT NULL,
  revenue_cents INTEGER NOT NULL,
  cogs_cents INTEGER NOT NULL,
  gross_profit_cents INTEGER NOT NULL,
  writeoff_units INTEGER NOT NULL,
  writeoff_value_cents INTEGER NOT NULL,
  received_units INTEGER NOT NULL,
  received_value_cents INTEGER NOT NULL,
  replenishment_orders INTEGER NOT NULL,
  replenishment_units INTEGER NOT NULL,
  replenishment_spend_cents INTEGER NOT NULL,
  opening_cash_cents INTEGER NOT NULL,
  closing_cash_cents INTEGER NOT NULL,
  opening_inventory_units INTEGER NOT NULL,
  closing_inventory_units INTEGER NOT NULL,
  opening_inventory_value_cents INTEGER NOT NULL,
  closing_inventory_value_cents INTEGER NOT NULL,
  stockout_events INTEGER NOT NULL,
  lost_units INTEGER NOT NULL,
  lost_revenue_cents INTEGER NOT NULL,
  brain_events INTEGER NOT NULL,
  PRIMARY KEY (run_id, day)
);

CREATE INDEX IF NOT EXISTS ix_txn_day ON transactions(run_id, day);
CREATE INDEX IF NOT EXISTS ix_items_txn ON transaction_items(run_id, txn_no);
CREATE INDEX IF NOT EXISTS ix_items_product ON transaction_items(run_id, product_id, day);
CREATE INDEX IF NOT EXISTS ix_mov_lot ON inventory_movements(run_id, lot_no);
CREATE INDEX IF NOT EXISTS ix_mov_product ON inventory_movements(run_id, product_id, day);
CREATE INDEX IF NOT EXISTS ix_mov_ref ON inventory_movements(run_id, ref_type, ref_no);
CREATE INDEX IF NOT EXISTS ix_lost_day ON lost_sales(run_id, day);
CREATE INDEX IF NOT EXISTS ix_lost_product ON lost_sales(run_id, product_id);
CREATE INDEX IF NOT EXISTS ix_events_day ON brain_events(run_id, day);
CREATE INDEX IF NOT EXISTS ix_events_product ON brain_events(run_id, product_id);
CREATE INDEX IF NOT EXISTS ix_events_type ON brain_events(run_id, event_type);
CREATE INDEX IF NOT EXISTS ix_orders_day ON replenishment_orders(run_id, order_day);
CREATE INDEX IF NOT EXISTS ix_orders_product ON replenishment_orders(run_id, product_id);
CREATE INDEX IF NOT EXISTS ix_customers_day ON customers(run_id, day);
CREATE INDEX IF NOT EXISTS ix_cash_day ON cash_ledger(run_id, day);
CREATE INDEX IF NOT EXISTS ix_lots_product ON inventory_lots(run_id, product_id);
CREATE INDEX IF NOT EXISTS ix_lots_order ON inventory_lots(run_id, order_no);
CREATE INDEX IF NOT EXISTS ix_items_day ON transaction_items(run_id, day);
CREATE INDEX IF NOT EXISTS ix_mov_day ON inventory_movements(run_id, day, movement_type);
CREATE INDEX IF NOT EXISTS ix_cash_ref ON cash_ledger(run_id, ref_type, ref_no);
CREATE INDEX IF NOT EXISTS ix_txn_customer ON transactions(run_id, customer_no);
`;

export function triggerSql() {
  const parts = [];
  for (const t of HISTORY_TABLES) {
    parts.push(`CREATE TRIGGER IF NOT EXISTS append_only_no_update_${t} BEFORE UPDATE ON ${t}
BEGIN SELECT RAISE(ABORT, 'Simulation history is append-only: UPDATE on ${t} is not permitted'); END;`);
    parts.push(`CREATE TRIGGER IF NOT EXISTS append_only_no_delete_${t} BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'Simulation history is append-only: DELETE on ${t} is not permitted'); END;`);
  }
  for (const t of GUARDED_AFTER_COMPLETION) {
    parts.push(`CREATE TRIGGER IF NOT EXISTS completed_run_guard_${t} BEFORE INSERT ON ${t}
WHEN EXISTS (SELECT 1 FROM run_completions c WHERE c.run_id = NEW.run_id)
BEGIN SELECT RAISE(ABORT, 'Run is completed: no further history can be added to ${t}'); END;`);
  }
  parts.push(`CREATE TRIGGER IF NOT EXISTS submission_requires_completed_run BEFORE INSERT ON submission
WHEN NOT EXISTS (SELECT 1 FROM run_completions c WHERE c.run_id = NEW.run_id)
BEGIN SELECT RAISE(ABORT, 'Only a completed run can be the Submitted Run'); END;`);
  return parts.join('\n');
}

export const EXPECTED_TRIGGER_COUNT = HISTORY_TABLES.length * 2 + GUARDED_AFTER_COMPLETION.length + 1;
