// Commercial Assurance.
// Every check recomputes figures from the lowest-level records (transactions, line items, lot
// movements, orders, cash ledger) and compares them with the stored daily record and the reported
// totals. A business problem (stockout, write-off, slow mover) is not an integrity failure; an
// integrity failure is a contradiction inside the recorded history.

import crypto from 'node:crypto';
import { EXPECTED_TRIGGER_COUNT, HISTORY_TABLES } from '../db/schema.js';

const fmt = (c) => `A$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function runAssurance(db, runId) {
  const t0 = Date.now();
  const q = (sql, ...a) => db.prepare(sql).all(runId, ...a);
  const one = (sql, ...a) => db.prepare(sql).get(runId, ...a);
  const run = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
  if (!run) return null;
  const config = JSON.parse(run.config_json);
  const days = config.store.simulationDays;
  const completion = db.prepare('SELECT * FROM run_completions WHERE run_id = ?').get(runId);
  const checks = [];
  const add = (group, id, title, rule, pass, measured, detail = null) => checks.push({ group, id, title, rule, status: pass ? 'PASS' : 'FAIL', measured, detail });

  // ---------- A. History completeness ----------
  const hash = crypto.createHash('sha256').update(run.config_json).digest('hex');
  add('History completeness', 'A1', 'Run configuration frozen and unaltered', 'SHA-256 of stored configuration equals the hash recorded when the run started', hash === run.config_hash, `${run.config_hash.slice(0, 16)}… (recomputed ${hash.slice(0, 16)}…)`);
  const nProducts = one('SELECT COUNT(*) n FROM run_products WHERE run_id = ?').n;
  add('History completeness', 'A2', 'Product snapshot retained', 'Products frozen into the run equal the product count recorded at run start', nProducts === run.product_count, `${nProducts} of ${run.product_count} products`);
  add('History completeness', 'A3', 'Run completed', 'A completion record exists covering all simulated days', !!completion && completion.days_simulated === days, completion ? `Completed ${completion.completed_at}, ${completion.days_simulated} days` : 'No completion record');
  const dayRows = q('SELECT day FROM daily_summary WHERE run_id = ? ORDER BY day').map((r) => r.day);
  const ctxRows = one('SELECT COUNT(*) n FROM day_context WHERE run_id = ?').n;
  const contiguous = dayRows.length === days && dayRows.every((d, i) => d === i + 1);
  add('History completeness', 'A4', `${days}/${days} days retained`, 'Daily summaries and day context exist for every day 1..60 with no gaps', contiguous && ctxRows === days, `${dayRows.length}/${days} daily records, ${ctxRows}/${days} day-context records`);
  const dpsN = one('SELECT COUNT(*) n FROM daily_product_state WHERE run_id = ?').n;
  add('History completeness', 'A5', 'Daily product records retained', 'One inventory record per product per day', dpsN === days * nProducts, `${dpsN.toLocaleString()} of ${(days * nProducts).toLocaleString()}`);
  const recorded = completion ? JSON.parse(completion.record_counts_json) : {};
  const countRows = Object.keys(recorded).map((table) => {
    const live = db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE run_id = ?`).get(runId).n;
    return { table, at_completion: recorded[table], now: live, match: live === recorded[table] };
  });
  add('History completeness', 'A6', 'No records added or removed since completion', 'Live row count of every history table equals the count captured at completion', countRows.length > 0 && countRows.every((r) => r.match), `${countRows.filter((r) => r.match).length}/${countRows.length} tables unchanged`, countRows);
  const trig = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'trigger' AND (name LIKE 'append_only_%' OR name LIKE 'completed_run_guard_%' OR name = 'submission_requires_completed_run')").get().n;
  add('History completeness', 'A7', 'Append-only protection active', `Database triggers block UPDATE/DELETE on all ${HISTORY_TABLES.length} history tables and block inserts into completed runs`, trig === EXPECTED_TRIGGER_COUNT, `${trig} of ${EXPECTED_TRIGGER_COUNT} triggers present`);
  const orphanItems = one('SELECT COUNT(*) n FROM transaction_items i WHERE i.run_id = ? AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.run_id = i.run_id AND t.txn_no = i.txn_no)').n;
  const orphanMov = one("SELECT COUNT(*) n FROM inventory_movements m WHERE m.run_id = ? AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.run_id = m.run_id AND l.lot_no = m.lot_no)").n;
  const orphanSale = one("SELECT COUNT(*) n FROM inventory_movements m WHERE m.run_id = ? AND m.movement_type = 'SALE' AND (m.ref_type IS NOT 'ITEM' OR NOT EXISTS (SELECT 1 FROM transaction_items i WHERE i.run_id = m.run_id AND i.item_no = m.ref_no))").n;
  const unknownProd = one('SELECT COUNT(*) n FROM transaction_items i WHERE i.run_id = ? AND NOT EXISTS (SELECT 1 FROM run_products p WHERE p.run_id = i.run_id AND p.product_id = i.product_id)').n;
  const txnNoCustomer = one('SELECT COUNT(*) n FROM transactions t WHERE t.run_id = ? AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.run_id = t.run_id AND c.customer_no = t.customer_no)').n;
  const refFails = orphanItems + orphanMov + orphanSale + unknownProd + txnNoCustomer;
  add('History completeness', 'A8', 'Records link to each other', 'Every line item has a transaction and catalogue product, every transaction a customer, every sale movement a line item and lot', refFails === 0, `${refFails} broken links`);

  // ---------- B. Inventory reconciliation ----------
  const inv = q(`
    SELECT p.product_id, p.name, p.category, p.perishable, p.initial_qty,
      COALESCE(SUM(CASE WHEN m.movement_type = 'OPENING' THEN m.qty END), 0) AS opening,
      COALESCE(SUM(CASE WHEN m.movement_type = 'RECEIPT' THEN m.qty END), 0) AS received,
      COALESCE(-SUM(CASE WHEN m.movement_type = 'SALE' THEN m.qty END), 0) AS sold,
      COALESCE(-SUM(CASE WHEN m.movement_type = 'EXPIRY' THEN m.qty END), 0) AS expired,
      COALESCE(SUM(m.qty), 0) AS movement_balance
    FROM run_products p LEFT JOIN inventory_movements m ON m.run_id = p.run_id AND m.product_id = p.product_id
    WHERE p.run_id = ? GROUP BY p.product_id ORDER BY p.product_id`);
  const closingMap = new Map(q('SELECT product_id, closing_qty FROM daily_product_state WHERE run_id = ? AND day = ?', days).map((r) => [r.product_id, r.closing_qty]));
  const soldItems = new Map(q('SELECT product_id, SUM(qty) s FROM transaction_items WHERE run_id = ? GROUP BY product_id').map((r) => [r.product_id, r.s]));
  const receivedOrders = new Map(q('SELECT product_id, SUM(qty_ordered) s FROM replenishment_orders WHERE run_id = ? GROUP BY product_id').map((r) => [r.product_id, r.s]));
  const inventoryTable = inv.map((r) => {
    const closing = closingMap.get(r.product_id) ?? null;
    const calc = r.opening + r.received - r.sold - r.expired;
    const ok = calc === closing && r.opening === r.initial_qty && (soldItems.get(r.product_id) || 0) === r.sold && (receivedOrders.get(r.product_id) || 0) === r.received && r.movement_balance === closing;
    return { ...r, calculated_closing: calc, closing_stock: closing, sold_per_transactions: soldItems.get(r.product_id) || 0, ordered_qty: receivedOrders.get(r.product_id) || 0, status: ok ? 'PASS' : 'FAIL' };
  });
  const invFails = inventoryTable.filter((r) => r.status === 'FAIL');
  const tot = inventoryTable.reduce((a, r) => ({ opening: a.opening + r.opening, received: a.received + r.received, sold: a.sold + r.sold, expired: a.expired + r.expired, closing: a.closing + (r.closing_stock || 0) }), { opening: 0, received: 0, sold: 0, expired: 0, closing: 0 });
  add('Inventory reconciliation', 'B1', '60-day stock equation per product', 'Opening stock + replenishment received − units sold − units expired = closing stock, for every product; sold matches line items and received matches orders', invFails.length === 0, `${inventoryTable.length - invFails.length}/${inventoryTable.length} products reconcile. Total: ${tot.opening.toLocaleString()} + ${tot.received.toLocaleString()} − ${tot.sold.toLocaleString()} − ${tot.expired.toLocaleString()} = ${(tot.opening + tot.received - tot.sold - tot.expired).toLocaleString()} (closing ${tot.closing.toLocaleString()})`, invFails.slice(0, 20));

  const dailyMov = q(`SELECT day, product_id,
      COALESCE(SUM(CASE WHEN movement_type = 'RECEIPT' THEN qty END), 0) rec,
      COALESCE(-SUM(CASE WHEN movement_type = 'SALE' THEN qty END), 0) sold,
      COALESCE(-SUM(CASE WHEN movement_type = 'EXPIRY' THEN qty END), 0) exp
    FROM inventory_movements WHERE run_id = ? GROUP BY day, product_id`);
  const movKey = new Map(dailyMov.map((r) => [`${r.day}|${r.product_id}`, r]));
  const dps = q('SELECT * FROM daily_product_state WHERE run_id = ? ORDER BY product_id, day');
  const initial = new Map(inv.map((r) => [r.product_id, r.initial_qty]));
  let prev = new Map();
  const dailyFails = [];
  for (const r of dps) {
    const m = movKey.get(`${r.day}|${r.product_id}`) || { rec: 0, sold: 0, exp: 0 };
    const expectedOpening = r.day === 1 ? initial.get(r.product_id) : prev.get(r.product_id);
    const ok = r.opening_qty === expectedOpening && r.opening_qty + r.received_qty - r.expired_qty - r.sold_qty === r.closing_qty && m.rec === r.received_qty && m.sold === r.sold_qty && m.exp === r.expired_qty;
    if (!ok) dailyFails.push({ day: r.day, product_id: r.product_id, opening: r.opening_qty, expected_opening: expectedOpening, received: r.received_qty, sold: r.sold_qty, expired: r.expired_qty, closing: r.closing_qty });
    prev.set(r.product_id, r.closing_qty);
  }
  add('Inventory reconciliation', 'B2', 'Daily stock continuity', "Each day's opening stock equals the previous closing stock, the daily stock equation holds, and daily records match lot movements", dailyFails.length === 0, `${dps.length - dailyFails.length}/${dps.length} product-days reconcile`, dailyFails.slice(0, 20));

  const negLots = one(`SELECT COUNT(*) n FROM (SELECT SUM(qty) OVER (PARTITION BY lot_no ORDER BY movement_no) bal FROM inventory_movements WHERE run_id = ?) WHERE bal < 0`).n;
  const negDaily = one('SELECT COUNT(*) n FROM daily_product_state WHERE run_id = ? AND closing_qty < 0').n;
  add('Inventory reconciliation', 'B3', 'No negative stock', 'The running balance of every stock lot never falls below zero, and no daily closing stock is negative', negLots === 0 && negDaily === 0, `${negLots} negative lot balances, ${negDaily} negative daily closings`);
  const oversell = q(`SELECT i.item_no, i.product_id, i.qty, COALESCE(-SUM(m.qty), 0) allocated FROM transaction_items i
    LEFT JOIN inventory_movements m ON m.run_id = i.run_id AND m.ref_type = 'ITEM' AND m.ref_no = i.item_no
    WHERE i.run_id = ? GROUP BY i.item_no HAVING allocated <> i.qty LIMIT 20`);
  add('Inventory reconciliation', 'B4', 'No overselling', 'Every unit on every line item is drawn from a recorded stock lot (allocated units = units sold)', oversell.length === 0, `${oversell.length} line items not fully covered by stock`, oversell);
  const expiredSales = one(`SELECT COUNT(*) n FROM inventory_movements m JOIN inventory_lots l ON l.run_id = m.run_id AND l.lot_no = m.lot_no
    WHERE m.run_id = ? AND m.movement_type = 'SALE' AND l.expiry_day IS NOT NULL AND m.day >= l.expiry_day`).n;
  const earlySales = one(`SELECT COUNT(*) n FROM inventory_movements m JOIN inventory_lots l ON l.run_id = m.run_id AND l.lot_no = m.lot_no
    WHERE m.run_id = ? AND m.movement_type = 'SALE' AND m.day < l.received_day`).n;
  add('Inventory reconciliation', 'B5', 'No expired-product sales', 'No unit is sold on or after its lot expiry day, or before the lot was received', expiredSales === 0 && earlySales === 0, `${expiredSales} expired-unit sales, ${earlySales} sales before receipt`);
  const lateExpiry = one(`SELECT COUNT(*) n FROM inventory_movements m JOIN inventory_lots l ON l.run_id = m.run_id AND l.lot_no = m.lot_no
    WHERE m.run_id = ? AND m.movement_type = 'EXPIRY' AND m.day <> l.expiry_day`).n;
  const unremoved = one(`SELECT COUNT(*) n FROM inventory_lots l WHERE l.run_id = ? AND l.expiry_day IS NOT NULL AND l.expiry_day <= ?
    AND (SELECT SUM(qty) FROM inventory_movements m WHERE m.run_id = l.run_id AND m.lot_no = l.lot_no AND m.day <= l.expiry_day) <> 0`, days).n;
  add('Inventory reconciliation', 'B6', 'Expired stock removed on time', 'Write-offs occur exactly on the lot expiry day, and every lot that reached expiry within the horizon is empty after opening on that day', lateExpiry === 0 && unremoved === 0, `${lateExpiry} mistimed write-offs, ${unremoved} expired lots still holding stock`);
  const val = one(`SELECT
      COALESCE(SUM(CASE WHEN movement_type = 'OPENING' THEN qty * unit_cost_cents END), 0) opening,
      COALESCE(SUM(CASE WHEN movement_type = 'RECEIPT' THEN qty * unit_cost_cents END), 0) received,
      COALESCE(-SUM(CASE WHEN movement_type = 'SALE' THEN qty * unit_cost_cents END), 0) cogs,
      COALESCE(-SUM(CASE WHEN movement_type = 'EXPIRY' THEN qty * unit_cost_cents END), 0) writeoff
    FROM inventory_movements WHERE run_id = ?`);
  const closingValue = one('SELECT closing_inventory_value_cents v FROM daily_summary WHERE run_id = ? AND day = ?', days)?.v ?? null;
  const calcValue = val.opening + val.received - val.cogs - val.writeoff;
  add('Inventory reconciliation', 'B7', 'Inventory value reconciles', 'Opening value + received value − COGS − write-off value = closing inventory value (all at cost)', calcValue === closingValue, `${fmt(val.opening)} + ${fmt(val.received)} − ${fmt(val.cogs)} − ${fmt(val.writeoff)} = ${fmt(calcValue)} (closing ${closingValue === null ? 'n/a' : fmt(closingValue)})`);
  const budget = config.finance.openingInventoryBudgetCents;
  add('Inventory reconciliation', 'B8', 'Opening inventory within budget', 'Σ(unit cost × initial quantity) ≤ A$40,000 and equals the value recorded at run start', val.opening <= budget && val.opening === run.opening_inventory_value_cents, `${fmt(val.opening)} of ${fmt(budget)} budget`);

  // ---------- C. Revenue reconciliation ----------
  const badLines = one(`SELECT COUNT(*) n FROM transaction_items i JOIN run_products p ON p.run_id = i.run_id AND p.product_id = i.product_id
    WHERE i.run_id = ? AND (i.line_total_cents <> i.qty * i.unit_price_cents OR i.unit_price_cents <> p.unit_price_cents)`).n;
  add('Revenue reconciliation', 'C1', 'Line totals correct', 'Every line total = quantity × catalogue selling price', badLines === 0, `${badLines} incorrect line totals`);
  const badTxn = q(`SELECT t.txn_no, t.total_cents, SUM(i.line_total_cents) lines, t.cogs_cents, SUM(i.cogs_cents) lc, t.units, SUM(i.qty) u FROM transactions t
    JOIN transaction_items i ON i.run_id = t.run_id AND i.txn_no = t.txn_no WHERE t.run_id = ? GROUP BY t.txn_no
    HAVING lines <> t.total_cents OR lc <> t.cogs_cents OR u <> t.units LIMIT 20`);
  add('Revenue reconciliation', 'C2', 'Transaction totals = sum of line items', 'Every transaction total, unit count and COGS equals the sum of its line items', badTxn.length === 0, `${badTxn.length} mismatched transactions`, badTxn);
  const revDaily = q(`SELECT s.day, s.weekday, s.revenue_cents reported, s.transactions reported_txns,
      COALESCE((SELECT SUM(total_cents) FROM transactions t WHERE t.run_id = s.run_id AND t.day = s.day), 0) from_txns,
      COALESCE((SELECT COUNT(*) FROM transactions t WHERE t.run_id = s.run_id AND t.day = s.day), 0) txn_count,
      COALESCE((SELECT SUM(amount_cents) FROM cash_ledger c WHERE c.run_id = s.run_id AND c.day = s.day AND c.entry_type = 'SALES_REVENUE'), 0) ledger
    FROM daily_summary s WHERE s.run_id = ? ORDER BY s.day`).map((r) => ({ ...r, status: r.reported === r.from_txns && r.reported === r.ledger && r.reported_txns === r.txn_count ? 'PASS' : 'FAIL' }));
  const revFails = revDaily.filter((r) => r.status === 'FAIL');
  add('Revenue reconciliation', 'C3', 'Daily revenue = sum of recorded transactions', "Each day's reported revenue equals the sum of that day's transaction totals and the day's cash-ledger revenue entry", revFails.length === 0, `${revDaily.length - revFails.length}/${revDaily.length} days reconcile`, revFails.slice(0, 20));
  const sumDaily = revDaily.reduce((a, r) => a + r.reported, 0);
  const sumTxn = one('SELECT COALESCE(SUM(total_cents), 0) v FROM transactions WHERE run_id = ?').v;
  const sumItems = one('SELECT COALESCE(SUM(line_total_cents), 0) v FROM transaction_items WHERE run_id = ?').v;
  add('Revenue reconciliation', 'C4', '60-day revenue = sum of daily revenue', '60-day revenue equals the sum of the 60 daily figures, all transactions and all line items', sumDaily === sumTxn && sumTxn === sumItems, `Daily ${fmt(sumDaily)} = transactions ${fmt(sumTxn)} = line items ${fmt(sumItems)}`);
  const badCogs = one(`SELECT COUNT(*) n FROM (SELECT i.item_no, i.cogs_cents, COALESCE(-SUM(m.qty * m.unit_cost_cents), 0) mc FROM transaction_items i
    LEFT JOIN inventory_movements m ON m.run_id = i.run_id AND m.ref_type = 'ITEM' AND m.ref_no = i.item_no
    WHERE i.run_id = ? GROUP BY i.item_no HAVING mc <> i.cogs_cents)`).n;
  const cogsDaily = one(`SELECT COUNT(*) n FROM daily_summary s WHERE s.run_id = ? AND s.cogs_cents <> COALESCE((SELECT SUM(cogs_cents) FROM transactions t WHERE t.run_id = s.run_id AND t.day = s.day), 0)`).n;
  add('Revenue reconciliation', 'C5', 'COGS traced to stock lots', 'Each line item COGS = units drawn from each lot × that lot cost; daily COGS = sum of transaction COGS', badCogs === 0 && cogsDaily === 0, `${badCogs} line items and ${cogsDaily} days with COGS differences`);

  // ---------- D. Operating-cash reconciliation ----------
  const openingCash = config.finance.openingCashCents;
  const spend = one('SELECT COALESCE(SUM(total_cost_cents), 0) v FROM replenishment_orders WHERE run_id = ?').v;
  const closingCash = one('SELECT closing_cash_cents v FROM daily_summary WHERE run_id = ? AND day = ?', days)?.v ?? null;
  const ledgerFinal = one('SELECT balance_after_cents v FROM cash_ledger WHERE run_id = ? ORDER BY entry_no DESC LIMIT 1')?.v ?? null;
  add('Operating-cash reconciliation', 'D1', 'Closing cash equation', 'Closing cash = opening cash + sales revenue − replenishment spending', openingCash + sumTxn - spend === closingCash && closingCash === ledgerFinal, `${fmt(openingCash)} + ${fmt(sumTxn)} − ${fmt(spend)} = ${fmt(openingCash + sumTxn - spend)} (reported ${closingCash === null ? 'n/a' : fmt(closingCash)}, ledger ${ledgerFinal === null ? 'n/a' : fmt(ledgerFinal)})`);
  const cashDaily = q(`SELECT s.day, s.opening_cash_cents, s.revenue_cents, s.replenishment_spend_cents, s.closing_cash_cents,
      COALESCE((SELECT SUM(total_cost_cents) FROM replenishment_orders o WHERE o.run_id = s.run_id AND o.order_day = s.day), 0) orders_spend
    FROM daily_summary s WHERE s.run_id = ? ORDER BY s.day`);
  let prevClose = openingCash;
  const cashRows = cashDaily.map((r) => {
    const ok = r.opening_cash_cents === prevClose && r.opening_cash_cents + r.revenue_cents - r.replenishment_spend_cents === r.closing_cash_cents && r.replenishment_spend_cents === r.orders_spend;
    prevClose = r.closing_cash_cents;
    return { ...r, status: ok ? 'PASS' : 'FAIL' };
  });
  const cashFails = cashRows.filter((r) => r.status === 'FAIL');
  add('Operating-cash reconciliation', 'D2', 'Daily cash continuity', "Each day: opening cash = previous closing cash, and closing = opening + revenue − orders placed that day", cashFails.length === 0, `${cashRows.length - cashFails.length}/${cashRows.length} days reconcile`, cashFails.slice(0, 20));
  const ledger = q('SELECT entry_no, amount_cents, balance_after_cents FROM cash_ledger WHERE run_id = ? ORDER BY entry_no');
  let bal = 0;
  let ledgerBreaks = 0;
  let minBal = Infinity;
  for (const e of ledger) {
    bal += e.amount_cents;
    if (bal !== e.balance_after_cents) ledgerBreaks++;
    minBal = Math.min(minBal, e.balance_after_cents);
  }
  add('Operating-cash reconciliation', 'D3', 'Cash ledger balances', 'Each ledger balance = previous balance + movement; balance never negative; only opening balance, sales revenue and replenishment orders move cash', ledgerBreaks === 0 && minBal >= 0, `${ledger.length.toLocaleString()} entries, ${ledgerBreaks} breaks, lowest balance ${fmt(minBal === Infinity ? 0 : minBal)}`);
  const overspend = q(`SELECT order_no, order_day, product_id, total_cost_cents, cash_before_cents, cash_after_cents FROM replenishment_orders WHERE run_id = ?
    AND (total_cost_cents > cash_before_cents OR cash_after_cents <> cash_before_cents - total_cost_cents OR total_cost_cents <> qty_ordered * unit_cost_cents OR cash_after_cents < 0) LIMIT 20`);
  add('Operating-cash reconciliation', 'D4', 'Orders within available cash', 'Every order cost ≤ cash available when placed; cash after = cash before − cost; cost = quantity × unit cost', overspend.length === 0, `${overspend.length} orders exceed available cash`, overspend);
  const ledgerOrders = one(`SELECT COUNT(*) n FROM replenishment_orders o WHERE o.run_id = ? AND NOT EXISTS (SELECT 1 FROM cash_ledger c WHERE c.run_id = o.run_id AND c.ref_type = 'ORDER' AND c.ref_no = o.order_no AND c.amount_cents = -o.total_cost_cents)`).n;
  const openingEntries = q("SELECT amount_cents FROM cash_ledger WHERE run_id = ? AND entry_type = 'OPENING_BALANCE'");
  add('Operating-cash reconciliation', 'D5', 'Every cash movement explained', 'Each order has exactly one matching ledger debit; the only non-trading entry is the A$15,000 opening balance (opening inventory is funded from the separate budget)', ledgerOrders === 0 && openingEntries.length === 1 && openingEntries[0].amount_cents === openingCash, `${ledgerOrders} orders without a matching ledger entry; ${openingEntries.length} opening balance entr${openingEntries.length === 1 ? 'y' : 'ies'}`);

  // ---------- E. Replenishment timing ----------
  const badLead = one('SELECT COUNT(*) n FROM replenishment_orders WHERE run_id = ? AND arrival_day <> order_day + 1').n;
  const lateOrders = one('SELECT COUNT(*) n FROM replenishment_orders WHERE run_id = ? AND order_day >= ?', days).n;
  add('Replenishment rules', 'E1', 'One-day lead time; no orders after Day 60', 'Every order arrives the day after it is placed; no order is placed at the close of the final day', badLead === 0 && lateOrders === 0, `${badLead} lead-time breaks, ${lateOrders} orders placed on Day ${days}`);
  const unreceived = one(`SELECT COUNT(*) n FROM replenishment_orders o WHERE o.run_id = ? AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.run_id = o.run_id
    AND l.order_no = o.order_no AND l.received_day = o.arrival_day AND l.qty_received = o.qty_ordered AND l.product_id = o.product_id)`).n;
  add('Replenishment rules', 'E2', 'Every order received as ordered', 'Each order produces one stock lot of the same product and quantity on its arrival day, before trading', unreceived === 0, `${unreceived} orders not received as placed`);
  const flagMismatch = one('SELECT COUNT(*) n FROM replenishment_orders WHERE run_id = ? AND ((cash_constrained = 1) <> (qty_ordered < qty_requested))').n;
  add('Replenishment rules', 'E3', 'Cash-constraint flags consistent', 'An order is flagged cash-constrained exactly when it was cut below the requested quantity', flagMismatch === 0, `${flagMismatch} inconsistent flags`);

  // ---------- F. Report traceability ----------
  const sumMismatch = q(`SELECT s.day FROM daily_summary s WHERE s.run_id = ? AND (
      s.units_sold <> COALESCE((SELECT SUM(qty) FROM transaction_items i WHERE i.run_id = s.run_id AND i.day = s.day), 0) OR
      s.writeoff_value_cents <> COALESCE((SELECT -SUM(qty * unit_cost_cents) FROM inventory_movements m WHERE m.run_id = s.run_id AND m.day = s.day AND m.movement_type = 'EXPIRY'), 0) OR
      s.writeoff_units <> COALESCE((SELECT -SUM(qty) FROM inventory_movements m WHERE m.run_id = s.run_id AND m.day = s.day AND m.movement_type = 'EXPIRY'), 0) OR
      s.received_units <> COALESCE((SELECT SUM(qty) FROM inventory_movements m WHERE m.run_id = s.run_id AND m.day = s.day AND m.movement_type = 'RECEIPT'), 0) OR
      s.customers <> (SELECT COUNT(*) FROM customers c WHERE c.run_id = s.run_id AND c.day = s.day) OR
      s.walkouts <> (SELECT COUNT(*) FROM customers c WHERE c.run_id = s.run_id AND c.day = s.day AND c.purchased = 0) OR
      s.stockout_events <> (SELECT COUNT(DISTINCT product_id) FROM brain_events e WHERE e.run_id = s.run_id AND e.day = s.day AND e.event_type = 'SOLD_OUT') OR
      s.lost_units <> COALESCE((SELECT SUM(qty_unmet - substituted_qty) FROM lost_sales l WHERE l.run_id = s.run_id AND l.day = s.day), 0) OR
      s.closing_inventory_value_cents <> (SELECT SUM(closing_value_cents) FROM daily_product_state d WHERE d.run_id = s.run_id AND d.day = s.day)
    )`);
  add('Report traceability', 'F1', 'Daily reports traceable to raw records', 'Daily customers, walk-outs, units, write-offs, receipts, stockouts, lost sales and inventory value all equal aggregates of the underlying records', sumMismatch.length === 0, `${days - sumMismatch.length}/${days} days fully traceable`, sumMismatch);

  // ---------- Business outcomes (legitimate simulated results, not integrity failures) ----------
  const ev = Object.fromEntries(q('SELECT event_type, COUNT(*) n FROM brain_events WHERE run_id = ? GROUP BY event_type').map((r) => [r.event_type, r.n]));
  const lost = one('SELECT COALESCE(SUM(lost_units), 0) u, COALESCE(SUM(lost_revenue_cents), 0) v, COALESCE(SUM(walkouts), 0) w FROM daily_summary WHERE run_id = ?');
  const constrained = one('SELECT COUNT(*) n FROM replenishment_orders WHERE run_id = ? AND cash_constrained = 1').n;
  const businessOutcomes = [
    { label: 'Stockout events (product-days that sold out)', value: (ev.SOLD_OUT || 0).toLocaleString(), note: 'Recorded with the hour stock ran out; unmet demand is logged as lost sales or substitution.' },
    { label: 'Lost sales (units not substituted)', value: `${lost.u.toLocaleString()} units, ${fmt(lost.v)} at retail`, note: 'Estimated revenue the store could not capture.' },
    { label: 'Expired and written off', value: `${tot.expired.toLocaleString()} units, ${fmt(val.writeoff)} at cost`, note: 'Removed before opening on the expiry day; never sold.' },
    { label: 'Slow-mover flags raised', value: (ev.SLOW_MOVER || 0).toLocaleString(), note: 'Replenishment suppressed while flagged.' },
    { label: 'Cash-constrained orders', value: constrained.toLocaleString(), note: 'Orders cut back because cash above the reserve was insufficient.' },
    { label: 'Low-cash warnings', value: (ev.LOW_CASH || 0).toLocaleString(), note: 'Cash after orders below the warning level.' },
    { label: 'Customers who left without buying', value: lost.w.toLocaleString(), note: 'Every product they wanted was unavailable.' },
  ];

  const failed = checks.filter((c) => c.status === 'FAIL');
  return {
    run_id: runId,
    generated_at: new Date().toISOString(),
    duration_ms: Date.now() - t0,
    overall: failed.length === 0 ? 'PASS' : 'FAIL',
    passed: checks.length - failed.length,
    total: checks.length,
    checks,
    exceptions: failed.map((c) => ({ id: c.id, title: c.title, measured: c.measured, detail: c.detail })),
    business_outcomes: businessOutcomes,
    inventory_table: inventoryTable,
    inventory_totals: tot,
    revenue_daily: revDaily,
    cash_daily: cashRows,
    record_counts: countRows,
    totals: { revenue_cents: sumTxn, spend_cents: spend, opening_cash_cents: openingCash, closing_cash_cents: closingCash, values: val, closing_inventory_value_cents: closingValue },
  };
}
