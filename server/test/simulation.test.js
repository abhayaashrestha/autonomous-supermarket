// Automated tests: run complete simulations on temporary databases and require every assurance
// check to pass, then probe the Store Brain and the append-only protections directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db/connection.js';
import { createRun, markSubmitted } from '../src/runs/runService.js';
import { runAssurance } from '../src/assurance/assurance.js';
import { createStoreBrain } from '../src/brain/storeBrain.js';
import { defaultModelConfig } from '../src/sim/modelConfig.js';

const tmpDb = (name) => {
  const p = path.join(os.tmpdir(), `asm-test-${name}-${process.pid}.db`);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  return p;
};

test('three seeded runs complete quickly and pass every assurance check', () => {
  const db = openDb(tmpDb('runs'));
  for (const seed of [1, 99, 314159]) {
    const run = createRun(db, { seed });
    assert.equal(run.status, 'COMPLETED');
    assert.ok(run.completion.duration_ms < 10000, `run took ${run.completion.duration_ms} ms`);
    const a = runAssurance(db, run.run_id);
    assert.equal(a.overall, 'PASS', JSON.stringify(a.exceptions, null, 2));
  }
  db.close();
});

test('completed history cannot be updated, deleted or extended', () => {
  const db = openDb(tmpDb('immutable'));
  const run = createRun(db, { seed: 7 });
  assert.throws(() => db.prepare('UPDATE transactions SET total_cents = 0 WHERE run_id = ?').run(run.run_id), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM inventory_movements WHERE run_id = ?').run(run.run_id), /append-only/);
  assert.throws(() => db.prepare('UPDATE runs SET config_json = ? WHERE run_id = ?').run('{}', run.run_id), /append-only/);
  assert.throws(() => db.prepare("INSERT INTO cash_ledger VALUES (?, 999999, 60, 'SALES_REVENUE', 100, 100, NULL, NULL, NULL)").run(run.run_id), /completed/);
  markSubmitted(db, run.run_id, 'test');
  assert.throws(() => markSubmitted(db, run.run_id, 'again'));
  db.close();
});

test('Store Brain respects the cash constraint and reserve', () => {
  // Pin the Brain parameters this test relies on, so it tests the cash rule itself and keeps
  // passing whatever values are chosen in modelConfig.js.
  const config = defaultModelConfig();
  Object.assign(config.brain.classes.AMBIENT, { reorderPointDays: 3, targetCoverDays: 7 });
  Object.assign(config.brain.classes.FRESH_DAILY, { initialFreshFactor: 1.1 });
  Object.assign(config.brain.cash, { minimumReserveCents: 100000, lowCashWarningCents: 300000 });
  config.brain.demandWindowDays = 7;
  config.brain.priorBlendDays = 7;
  const products = [
    { product_id: 'A', name: 'Staple', category: 'PANTRY', unit_cost_cents: 1000, unit_price_cents: 1500, perishable: false, shelf_life_days: null, case_pack: 10, product_class: 'AMBIENT', planned_daily_demand: 20 },
    { product_id: 'B', name: 'Sandwich', category: 'RTE', unit_cost_cents: 400, unit_price_cents: 800, perishable: true, shelf_life_days: 2, case_pack: 4, product_class: 'FRESH_DAILY', planned_daily_demand: 30 },
  ];
  const brain = createStoreBrain(config, products);
  brain.observeDay('A', { observedDemand: 20, soldOut: true, received: 0, expired: 0 });
  brain.observeDay('B', { observedDemand: 30, soldOut: false, received: 30, expired: 0 });
  const stock = new Map([['A', { closingQty: 0, lots: [] }], ['B', { closingQty: 5, lots: [{ expiry_day: 3, remaining: 5 }] }]]);
  // Cash A$1,500: the A$1,000 reserve leaves A$500, far less than the staple's 140-unit (A$1,400) order.
  const d = brain.closeOfDay({ day: 1, isLastDay: false, cashCents: 150000, stock });
  const spent = d.orders.reduce((s, o) => s + o.totalCost, 0);
  assert.ok(spent <= 150000 - config.brain.cash.minimumReserveCents, `spent ${spent}`);
  assert.ok(d.orders[0].qtyOrdered < d.orders[0].qtyRequested, 'the order is cut back to what cash allows');
  assert.equal(d.orders[0].productId, 'A', 'sold-out product is funded first');
  assert.ok(d.events.some((e) => e.type === 'CASH_CONSTRAINED'), 'constraint is recorded');
  for (const o of d.orders) assert.ok(o.cashBefore >= o.totalCost);
  // Final day: needs are reported but no orders are placed.
  const last = brain.closeOfDay({ day: 60, isLastDay: true, cashCents: 10_000_000, stock });
  assert.equal(last.orders.length, 0);
  assert.ok(last.events.some((e) => e.type === 'END_OF_HORIZON'));
});

test('opening inventory stays within the A$40,000 budget', () => {
  const db = openDb(tmpDb('budget'));
  const total = db.prepare('SELECT SUM(unit_cost_cents * initial_qty) v FROM catalogue_products').get().v;
  assert.ok(total <= 4000000, `opening inventory ${total}`);
  db.close();
});
