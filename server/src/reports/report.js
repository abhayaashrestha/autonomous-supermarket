// Report queries. Every figure is computed from the stored history of one run at request time.
// Runs are immutable, so results are cached in memory per run.

import { CATEGORIES } from '../sim/modelConfig.js';

const cache = new Map();
const cached = (key, fn) => {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
};

const EVENT_TYPES = ['SOLD_OUT', 'SOLD_OUT_RESPONSE', 'LOW_STOCK', 'EXPIRY_REMOVED', 'NEAR_EXPIRY', 'SLOW_MOVER', 'SLOW_MOVER_CLEARED', 'REORDER', 'CASH_CONSTRAINED', 'LOW_CASH', 'POLICY_ADJUST', 'END_OF_HORIZON'];

function runProducts(db, runId) {
  return db.prepare('SELECT * FROM run_products WHERE run_id = ? ORDER BY product_id').all(runId);
}

export function getProducts(db, runId) {
  return cached(`products:${runId}`, () => {
    const products = runProducts(db, runId).map((p) => ({ ...p, opening_value_cents: p.initial_qty * p.unit_cost_cents, margin_pct: (1 - p.unit_cost_cents / p.unit_price_cents) * 100 }));
    const byCat = {};
    for (const p of products) {
      const c = (byCat[p.category] ||= { category: p.category, category_name: p.category_name, products: 0, perishable_products: 0, opening_units: 0, opening_value_cents: 0 });
      c.products++;
      c.perishable_products += p.perishable;
      c.opening_units += p.initial_qty;
      c.opening_value_cents += p.opening_value_cents;
    }
    return { products, categories: Object.values(byCat) };
  });
}

export function getReport(db, runId) {
  return cached(`report:${runId}`, () => buildReport(db, runId));
}

function buildReport(db, runId) {
  const all = (sql, ...a) => db.prepare(sql).all(runId, ...a);
  const one = (sql, ...a) => db.prepare(sql).get(runId, ...a);
  const run = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
  const config = JSON.parse(run.config_json);
  const days = config.store.simulationDays;
  const products = runProducts(db, runId);
  const pMap = new Map(products.map((p) => [p.product_id, p]));

  // ---------------- Part 1: business performance ----------------
  const daily = all('SELECT * FROM daily_summary WHERE run_id = ? ORDER BY day');
  const sum = (k) => daily.reduce((a, r) => a + r[k], 0);
  const last = daily[daily.length - 1];
  const store = {
    days: daily.length,
    customers: sum('customers'),
    transactions: sum('transactions'),
    walkouts: sum('walkouts'),
    units_sold: sum('units_sold'),
    revenue_cents: sum('revenue_cents'),
    cogs_cents: sum('cogs_cents'),
    gross_profit_cents: sum('gross_profit_cents'),
    writeoff_units: sum('writeoff_units'),
    writeoff_value_cents: sum('writeoff_value_cents'),
    replenishment_spend_cents: sum('replenishment_spend_cents'),
    replenishment_units: sum('replenishment_units'),
    replenishment_orders: sum('replenishment_orders'),
    lost_units: sum('lost_units'),
    lost_revenue_cents: sum('lost_revenue_cents'),
    opening_cash_cents: config.finance.openingCashCents,
    closing_cash_cents: last.closing_cash_cents,
    opening_inventory_value_cents: run.opening_inventory_value_cents,
    closing_inventory_value_cents: last.closing_inventory_value_cents,
    opening_inventory_units: daily[0].opening_inventory_units,
    closing_inventory_units: last.closing_inventory_units,
    budget_cents: config.finance.openingInventoryBudgetCents,
  };
  store.gross_margin_pct = (store.gross_profit_cents / store.revenue_cents) * 100;
  store.gross_profit_after_writeoff_cents = store.gross_profit_cents - store.writeoff_value_cents;
  store.cash_change_cents = store.closing_cash_cents - store.opening_cash_cents;
  store.inventory_change_cents = store.closing_inventory_value_cents - store.opening_inventory_value_cents;
  store.writeoff_pct_of_revenue = (store.writeoff_value_cents / store.revenue_cents) * 100;
  store.lost_pct_of_revenue = (store.lost_revenue_cents / store.revenue_cents) * 100;

  const txnStats = one('SELECT AVG(units) units, AVG(line_count) lines, AVG(total_cents) atv FROM transactions WHERE run_id = ?');
  const dayType = all(`SELECT s.day_type, COUNT(*) days, AVG(s.customers) customers, AVG(s.transactions) transactions, AVG(s.revenue_cents) revenue_cents,
      AVG(s.gross_profit_cents) gp_cents, SUM(s.units_sold) * 1.0 / SUM(s.transactions) basket_units, SUM(s.revenue_cents) * 1.0 / SUM(s.transactions) atv_cents
    FROM daily_summary s WHERE s.run_id = ? GROUP BY s.day_type ORDER BY s.day_type`);
  const weekday = all(`SELECT weekday, COUNT(*) days, AVG(customers) customers, AVG(revenue_cents) revenue_cents FROM daily_summary WHERE run_id = ? GROUP BY weekday`);
  const order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  weekday.sort((a, b) => order.indexOf(a.weekday) - order.indexOf(b.weekday));
  const rain = all('SELECT rain, COUNT(*) days, AVG(customers) customers, AVG(revenue_cents) revenue_cents FROM daily_summary WHERE run_id = ? GROUP BY rain');
  const hourly = all(`SELECT c.hour, d.day_type, COUNT(*) * 1.0 / (SELECT COUNT(*) FROM daily_summary s WHERE s.run_id = c.run_id AND s.day_type = d.day_type) avg_customers
    FROM customers c JOIN day_context d ON d.run_id = c.run_id AND d.day = c.day WHERE c.run_id = ? GROUP BY c.hour, d.day_type ORDER BY c.hour`);
  const hourlyRevenue = all(`SELECT t.hour, d.day_type, SUM(t.total_cents) * 1.0 / (SELECT COUNT(*) FROM daily_summary s WHERE s.run_id = t.run_id AND s.day_type = d.day_type) avg_revenue_cents
    FROM transactions t JOIN day_context d ON d.run_id = t.run_id AND d.day = t.day WHERE t.run_id = ? GROUP BY t.hour, d.day_type`);
  const hourMap = {};
  for (const r of hourly) (hourMap[r.hour] ||= { hour: r.hour })[`${r.day_type}_customers`] = r.avg_customers;
  for (const r of hourlyRevenue) (hourMap[r.hour] ||= { hour: r.hour })[`${r.day_type}_revenue_cents`] = r.avg_revenue_cents;
  const missions = all(`SELECT mission, COUNT(*) transactions, AVG(units) avg_units, AVG(total_cents) atv_cents, SUM(total_cents) revenue_cents FROM transactions WHERE run_id = ? GROUP BY mission ORDER BY revenue_cents DESC`)
    .map((m) => ({ ...m, label: config.missions.definitions[m.mission]?.label ?? m.mission, share_pct: (m.transactions / store.transactions) * 100, revenue_share_pct: (m.revenue_cents / store.revenue_cents) * 100 }));

  const prodSales = new Map(all(`SELECT product_id, SUM(qty) units, SUM(line_total_cents) revenue_cents, SUM(cogs_cents) cogs_cents, SUM(CASE WHEN is_substitute = 1 THEN qty ELSE 0 END) substitute_units FROM transaction_items WHERE run_id = ? GROUP BY product_id`).map((r) => [r.product_id, r]));
  const prodWo = new Map(all(`SELECT product_id, -SUM(qty) units, -SUM(qty * unit_cost_cents) value_cents FROM inventory_movements WHERE run_id = ? AND movement_type = 'EXPIRY' GROUP BY product_id`).map((r) => [r.product_id, r]));
  const prodRec = new Map(all(`SELECT product_id, SUM(qty) units FROM inventory_movements WHERE run_id = ? AND movement_type IN ('OPENING','RECEIPT') GROUP BY product_id`).map((r) => [r.product_id, r.units]));
  const prodState = new Map(all(`SELECT product_id, SUM(lost_units) lost_units, COUNT(sold_out_hour) stockout_days, AVG(sold_out_hour) avg_sold_out_hour, MIN(CASE WHEN sold_out_hour IS NOT NULL THEN day END) first_stockout_day FROM daily_product_state WHERE run_id = ? GROUP BY product_id`).map((r) => [r.product_id, r]));
  const prodLost = new Map(all(`SELECT l.product_id, SUM((l.qty_unmet - l.substituted_qty)) units FROM lost_sales l WHERE l.run_id = ? GROUP BY l.product_id`).map((r) => [r.product_id, r.units]));
  const closingRows = new Map(all('SELECT product_id, closing_qty, closing_value_cents, forecast_daily_demand FROM daily_product_state WHERE run_id = ? AND day = ?', days).map((r) => [r.product_id, r]));
  const evByProd = {};
  for (const r of all('SELECT product_id, event_type, COUNT(*) n FROM brain_events WHERE run_id = ? AND product_id IS NOT NULL GROUP BY product_id, event_type')) (evByProd[r.product_id] ||= {})[r.event_type] = r.n;
  const orderByProd = new Map(all('SELECT product_id, COUNT(*) orders, SUM(qty_ordered) units, SUM(total_cost_cents) spend_cents FROM replenishment_orders WHERE run_id = ? GROUP BY product_id').map((r) => [r.product_id, r]));

  const productRows = products.map((p) => {
    const s = prodSales.get(p.product_id) || { units: 0, revenue_cents: 0, cogs_cents: 0, substitute_units: 0 };
    const wo = prodWo.get(p.product_id) || { units: 0, value_cents: 0 };
    const st = prodState.get(p.product_id) || {};
    const cl = closingRows.get(p.product_id) || {};
    const ord = orderByProd.get(p.product_id) || { orders: 0, units: 0, spend_cents: 0 };
    const avgDaily = s.units / days;
    const received = prodRec.get(p.product_id) || 0;
    return {
      product_id: p.product_id, name: p.name, category: p.category, category_name: p.category_name, product_class: p.product_class,
      perishable: p.perishable, shelf_life_days: p.shelf_life_days, unit_price_cents: p.unit_price_cents, unit_cost_cents: p.unit_cost_cents,
      initial_qty: p.initial_qty, planned_daily_demand: p.planned_daily_demand,
      units: s.units, revenue_cents: s.revenue_cents, cogs_cents: s.cogs_cents, gross_profit_cents: s.revenue_cents - s.cogs_cents,
      margin_pct: s.revenue_cents ? ((s.revenue_cents - s.cogs_cents) / s.revenue_cents) * 100 : 0, substitute_units: s.substitute_units,
      avg_daily_units: avgDaily, writeoff_units: wo.units, writeoff_value_cents: wo.value_cents, writeoff_rate_pct: received ? (wo.units / received) * 100 : 0,
      stockout_days: st.stockout_days || 0, avg_sold_out_hour: st.avg_sold_out_hour ?? null, first_stockout_day: st.first_stockout_day ?? null,
      lost_units: prodLost.get(p.product_id) || 0, lost_revenue_cents: (prodLost.get(p.product_id) || 0) * p.unit_price_cents,
      closing_qty: cl.closing_qty ?? 0, closing_value_cents: cl.closing_value_cents ?? 0, closing_forecast: cl.forecast_daily_demand ?? 0,
      closing_cover_days: (cl.closing_qty ?? 0) / Math.max(cl.forecast_daily_demand || 0, 0.05),
      opening_cover_days: p.initial_qty / Math.max(avgDaily, 0.05),
      events: evByProd[p.product_id] || {}, orders: ord.orders, ordered_units: ord.units, replenishment_spend_cents: ord.spend_cents,
    };
  });

  const catRows = Object.keys(CATEGORIES).map((cat) => {
    const rows = productRows.filter((r) => r.category === cat);
    const agg = (k) => rows.reduce((a, r) => a + r[k], 0);
    const revenue = agg('revenue_cents');
    const cogs = agg('cogs_cents');
    const wo = agg('writeoff_value_cents');
    return {
      category: cat, category_name: CATEGORIES[cat], products: rows.length, units: agg('units'), revenue_cents: revenue, cogs_cents: cogs,
      gross_profit_cents: revenue - cogs, margin_pct: revenue ? ((revenue - cogs) / revenue) * 100 : 0, revenue_share_pct: (revenue / store.revenue_cents) * 100,
      writeoff_units: agg('writeoff_units'), writeoff_value_cents: wo, gp_after_writeoff_cents: revenue - cogs - wo,
      stockout_days: agg('stockout_days'), lost_units: agg('lost_units'), lost_revenue_cents: agg('lost_revenue_cents'),
      closing_qty: agg('closing_qty'), closing_value_cents: agg('closing_value_cents'), replenishment_spend_cents: agg('replenishment_spend_cents'),
      ordered_units: agg('ordered_units'), orders: agg('orders'),
    };
  }).filter((c) => c.products > 0);

  const byRevenue = [...productRows].sort((a, b) => b.revenue_cents - a.revenue_cents);
  const byUnits = [...productRows].sort((a, b) => b.units - a.units);
  const slowFlagged = new Set(all("SELECT DISTINCT product_id FROM brain_events WHERE run_id = ? AND event_type = 'SLOW_MOVER'").map((r) => r.product_id));
  const weakest = [...productRows].sort((a, b) => a.revenue_cents - b.revenue_cents).slice(0, 10);

  // ---------------- Part 2: inventory and autonomous operations ----------------
  const evCounts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0]));
  for (const r of all('SELECT event_type, COUNT(*) n FROM brain_events WHERE run_id = ? GROUP BY event_type')) evCounts[r.event_type] = r.n;
  const soldOutByHour = all("SELECT hour, COUNT(*) n FROM brain_events WHERE run_id = ? AND event_type = 'SOLD_OUT' GROUP BY hour ORDER BY hour");
  const reorderByReason = all('SELECT reason, COUNT(*) orders, SUM(qty_ordered) units, SUM(total_cost_cents) spend_cents FROM replenishment_orders WHERE run_id = ? GROUP BY reason');
  const lowStockActioned = db.prepare("SELECT COUNT(*) n, SUM(CASE WHEN order_no IS NOT NULL THEN 1 ELSE 0 END) actioned, SUM(CASE WHEN order_no IS NULL AND day = ? THEN 1 ELSE 0 END) unactioned_last_day FROM brain_events WHERE run_id = ? AND event_type = 'LOW_STOCK'").get(days, runId);
  const soldOutActioned = one("SELECT COUNT(*) n, SUM(CASE WHEN order_no IS NOT NULL THEN 1 ELSE 0 END) actioned FROM brain_events WHERE run_id = ? AND event_type = 'SOLD_OUT_RESPONSE'");
  const cashStats = one('SELECT MIN(cash_after_cents) min_after, MAX(total_cost_cents) max_order FROM replenishment_orders WHERE run_id = ?');
  const maxDaySpend = one('SELECT day, replenishment_spend_cents v, opening_cash_cents + revenue_cents available FROM daily_summary WHERE run_id = ? ORDER BY replenishment_spend_cents DESC LIMIT 1');
  const minHeadroom = one('SELECT day, closing_cash_cents v FROM daily_summary WHERE run_id = ? ORDER BY closing_cash_cents ASC LIMIT 1');
  const constrained = all('SELECT * FROM replenishment_orders WHERE run_id = ? AND cash_constrained = 1');
  const policy = all("SELECT day, product_id, message, metrics_json FROM brain_events WHERE run_id = ? AND event_type = 'POLICY_ADJUST' ORDER BY day, product_id").map((r) => ({ ...r, name: pMap.get(r.product_id)?.name, metrics: JSON.parse(r.metrics_json) }));
  const slowEvents = all("SELECT day, product_id, event_type, message, metrics_json FROM brain_events WHERE run_id = ? AND event_type IN ('SLOW_MOVER','SLOW_MOVER_CLEARED') ORDER BY product_id, day").map((r) => ({ ...r, name: pMap.get(r.product_id)?.name, metrics: JSON.parse(r.metrics_json) }));
  const slowMovers = [...slowFlagged].map((pid) => {
    const evs = slowEvents.filter((e) => e.product_id === pid);
    const first = evs.find((e) => e.event_type === 'SLOW_MOVER');
    const row = productRows.find((r) => r.product_id === pid);
    return { product_id: pid, name: row.name, category_name: row.category_name, first_flag_day: first.day, flags: evs.filter((e) => e.event_type === 'SLOW_MOVER').length, cleared: evs.filter((e) => e.event_type === 'SLOW_MOVER_CLEARED').length, stock_at_flag: first.metrics.closingStock, cover_at_flag: first.metrics.coverDays, value_at_flag_cents: first.metrics.stockValueCents, units_sold: row.units, avg_daily_units: row.avg_daily_units, closing_qty: row.closing_qty, closing_value_cents: row.closing_value_cents, opening_cover_days: row.opening_cover_days };
  });
  const lowVelocity = [...productRows].filter((r) => r.product_class === 'AMBIENT').sort((a, b) => a.avg_daily_units - b.avg_daily_units).slice(0, 8);
  const dailyOps = daily.map((d) => ({ day: d.day, weekday: d.weekday, day_type: d.day_type, rain: d.rain, replenishment_spend_cents: d.replenishment_spend_cents, replenishment_units: d.replenishment_units, received_units: d.received_units, writeoff_value_cents: d.writeoff_value_cents, writeoff_units: d.writeoff_units, stockout_events: d.stockout_events, lost_revenue_cents: d.lost_revenue_cents, closing_cash_cents: d.closing_cash_cents, closing_inventory_value_cents: d.closing_inventory_value_cents, revenue_cents: d.revenue_cents, gross_profit_cents: d.gross_profit_cents, customers: d.customers, transactions: d.transactions }));
  const woByWeekday = all(`SELECT d.weekday, -SUM(m.qty * m.unit_cost_cents) value_cents, -SUM(m.qty) units FROM inventory_movements m JOIN day_context d ON d.run_id = m.run_id AND d.day = m.day WHERE m.run_id = ? AND m.movement_type = 'EXPIRY' GROUP BY d.weekday`);
  woByWeekday.sort((a, b) => order.indexOf(a.weekday) - order.indexOf(b.weekday));
  const closingByClass = all(`SELECT p.product_class, SUM(s.closing_qty) units, SUM(s.closing_value_cents) value_cents, SUM(s.forecast_daily_demand * p.unit_cost_cents) daily_cogs_cents FROM daily_product_state s JOIN run_products p ON p.run_id = s.run_id AND p.product_id = s.product_id WHERE s.run_id = ? AND s.day = ? GROUP BY p.product_class`, days);

  const cases = buildCases(db, runId, productRows, days);

  return {
    run_id: runId,
    cases,
    part1: {
      store,
      shopper: {
        avg_customers_per_day: store.customers / days,
        avg_transactions_per_day: store.transactions / days,
        avg_basket_units: txnStats.units,
        avg_basket_lines: txnStats.lines,
        atv_cents: txnStats.atv,
        day_type: dayType,
        weekday,
        rain,
        hourly: Object.values(hourMap).sort((a, b) => a.hour - b.hour),
        missions,
        daily: daily.map((d) => ({ day: d.day, weekday: d.weekday, day_type: d.day_type, rain: d.rain, customers: d.customers, transactions: d.transactions, revenue_cents: d.revenue_cents, gross_profit_cents: d.gross_profit_cents, units_sold: d.units_sold })),
      },
      categories: catRows,
      top_by_revenue: byRevenue.slice(0, 10),
      top_by_units: byUnits.slice(0, 10),
      weakest_by_revenue: weakest,
    },
    part2: {
      event_counts: evCounts,
      stockouts: {
        events: evCounts.SOLD_OUT,
        by_product: [...productRows].filter((r) => r.stockout_days > 0).sort((a, b) => b.lost_revenue_cents - a.lost_revenue_cents),
        by_hour: soldOutByHour,
        lost_units: store.lost_units,
        lost_revenue_cents: store.lost_revenue_cents,
      },
      low_stock: { events: lowStockActioned.n, actioned: lowStockActioned.actioned || 0, unactioned_last_day: lowStockActioned.unactioned_last_day || 0, by_product: [...productRows].filter((r) => r.events.LOW_STOCK).map((r) => ({ product_id: r.product_id, name: r.name, category_name: r.category_name, product_class: r.product_class, events: r.events.LOW_STOCK })).sort((a, b) => b.events - a.events) },
      sold_out_responses: { events: soldOutActioned.n, actioned: soldOutActioned.actioned || 0 },
      expiry: {
        units: store.writeoff_units, value_cents: store.writeoff_value_cents,
        removal_events: evCounts.EXPIRY_REMOVED, warning_events: evCounts.NEAR_EXPIRY,
        by_product: [...productRows].filter((r) => r.writeoff_units > 0).sort((a, b) => b.writeoff_value_cents - a.writeoff_value_cents),
        by_category: catRows.map((c) => ({ category: c.category, category_name: c.category_name, units: c.writeoff_units, value_cents: c.writeoff_value_cents })),
        by_weekday: woByWeekday,
      },
      slow_movers: { flagged: slowMovers, events: slowEvents, low_velocity: lowVelocity },
      replenishment: {
        orders: store.replenishment_orders, units: store.replenishment_units, spend_cents: store.replenishment_spend_cents,
        by_reason: reorderByReason, by_category: catRows.map((c) => ({ category: c.category, category_name: c.category_name, orders: c.orders, units: c.ordered_units, spend_cents: c.replenishment_spend_cents })),
        max_day: maxDaySpend,
      },
      cash: { constrained_orders: constrained.length, constrained, low_cash_warnings: evCounts.LOW_CASH, min_cash_after_order_cents: cashStats.min_after, max_single_order_cents: cashStats.max_order, lowest_closing_cash: minHeadroom, reserve_cents: config.brain.cash.minimumReserveCents },
      policy_adjustments: policy,
      closing_position: { by_category: catRows.map((c) => ({ category: c.category, category_name: c.category_name, units: c.closing_qty, value_cents: c.closing_value_cents })), by_class: closingByClass, total_value_cents: store.closing_inventory_value_cents, total_units: store.closing_inventory_units },
      daily: dailyOps,
    },
    products: productRows,
  };
}

export function getDailyReport(db, runId, day) {
  return cached(`day:${runId}:${day}`, () => {
    const all = (sql, ...a) => db.prepare(sql).all(runId, ...a);
    const one = (sql, ...a) => db.prepare(sql).get(runId, ...a);
    const summary = one('SELECT * FROM daily_summary WHERE run_id = ? AND day = ?', day);
    if (!summary) return null;
    const context = one('SELECT * FROM day_context WHERE run_id = ? AND day = ?', day);
    const products = new Map(runProducts(db, runId).map((p) => [p.product_id, p]));
    const hourly = all(`SELECT c.hour, COUNT(*) customers, SUM(c.purchased) buyers,
        COALESCE((SELECT SUM(total_cents) FROM transactions t WHERE t.run_id = c.run_id AND t.day = c.day AND t.hour = c.hour), 0) revenue_cents
      FROM customers c WHERE c.run_id = ? AND c.day = ? GROUP BY c.hour ORDER BY c.hour`, day);
    const missions = all('SELECT mission, COUNT(*) transactions, SUM(total_cents) revenue_cents, AVG(units) avg_units FROM transactions WHERE run_id = ? AND day = ? GROUP BY mission ORDER BY transactions DESC', day);
    const state = all('SELECT * FROM daily_product_state WHERE run_id = ? AND day = ? ORDER BY product_id', day).map((s) => {
      const p = products.get(s.product_id);
      const rev = one('SELECT COALESCE(SUM(line_total_cents), 0) v FROM transaction_items WHERE run_id = ? AND day = ? AND product_id = ?', day, s.product_id).v;
      return { ...s, name: p.name, category_name: p.category_name, product_class: p.product_class, revenue_cents: rev };
    });
    const events = all('SELECT * FROM brain_events WHERE run_id = ? AND day = ? ORDER BY event_no', day).map((e) => ({ ...e, metrics: JSON.parse(e.metrics_json), name: e.product_id ? products.get(e.product_id)?.name : null }));
    const ordersPlaced = all('SELECT * FROM replenishment_orders WHERE run_id = ? AND order_day = ? ORDER BY priority, order_no', day).map((o) => ({ ...o, name: products.get(o.product_id).name }));
    const received = all('SELECT * FROM replenishment_orders WHERE run_id = ? AND arrival_day = ? ORDER BY order_no', day).map((o) => ({ ...o, name: products.get(o.product_id).name }));
    const cash = all('SELECT * FROM cash_ledger WHERE run_id = ? AND day = ? ORDER BY entry_no', day);
    const lost = all('SELECT product_id, SUM(qty_unmet) requested, SUM(substituted_qty) substituted, SUM(qty_unmet - substituted_qty) lost FROM lost_sales WHERE run_id = ? AND day = ? GROUP BY product_id ORDER BY lost DESC', day).map((l) => ({ ...l, name: products.get(l.product_id).name }));
    const txnStats = one('SELECT AVG(units) units, AVG(total_cents) atv FROM transactions WHERE run_id = ? AND day = ?', day);
    const eventCounts = {};
    for (const e of events) eventCounts[e.event_type] = (eventCounts[e.event_type] || 0) + 1;
    return { day, summary: { ...summary, avg_basket_units: txnStats.units, atv_cents: txnStats.atv }, context: { ...context, category_shocks: JSON.parse(context.category_shocks_json) }, hourly, missions, products: state, events, event_counts: eventCounts, orders_placed: ordersPlaced, received, cash, lost };
  });
}

export function getTransactions(db, runId, { day, hour, offset = 0, limit = 50, product }) {
  const where = ['t.run_id = ?'];
  const args = [runId];
  if (day) { where.push('t.day = ?'); args.push(day); }
  if (hour !== undefined && hour !== null && hour !== '') { where.push('t.hour = ?'); args.push(hour); }
  if (product) { where.push('EXISTS (SELECT 1 FROM transaction_items i WHERE i.run_id = t.run_id AND i.txn_no = t.txn_no AND i.product_id = ?)'); args.push(product); }
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total_cents), 0) v FROM transactions t WHERE ${w}`).get(...args);
  const rows = db.prepare(`SELECT * FROM transactions t WHERE ${w} ORDER BY t.txn_no LIMIT ? OFFSET ?`).all(...args, Number(limit), Number(offset));
  const itemStmt = db.prepare('SELECT i.*, p.name FROM transaction_items i JOIN run_products p ON p.run_id = i.run_id AND p.product_id = i.product_id WHERE i.run_id = ? AND i.txn_no = ? ORDER BY i.item_no');
  return { total: total.n, total_cents: total.v, rows: rows.map((r) => ({ ...r, items: itemStmt.all(runId, r.txn_no) })) };
}

export function getTransaction(db, runId, txnNo) {
  const t = db.prepare('SELECT * FROM transactions WHERE run_id = ? AND txn_no = ?').get(runId, txnNo);
  if (!t) return null;
  const customer = db.prepare('SELECT * FROM customers WHERE run_id = ? AND customer_no = ?').get(runId, t.customer_no);
  const items = db.prepare('SELECT i.*, p.name, p.category_name FROM transaction_items i JOIN run_products p ON p.run_id = i.run_id AND p.product_id = i.product_id WHERE i.run_id = ? AND i.txn_no = ? ORDER BY i.item_no').all(runId, txnNo);
  const mov = db.prepare(`SELECT m.*, l.received_day, l.expiry_day, l.source, l.order_no FROM inventory_movements m JOIN inventory_lots l ON l.run_id = m.run_id AND l.lot_no = m.lot_no WHERE m.run_id = ? AND m.ref_type = 'ITEM' AND m.ref_no = ?`);
  const lost = db.prepare('SELECT l.*, p.name FROM lost_sales l JOIN run_products p ON p.run_id = l.run_id AND p.product_id = l.product_id WHERE l.run_id = ? AND l.customer_no = ?').all(runId, t.customer_no);
  return { ...t, customer, items: items.map((i) => ({ ...i, lots: mov.all(runId, i.item_no) })), lost };
}

export function getProductTimeline(db, runId, productId) {
  return cached(`product:${runId}:${productId}`, () => {
    const p = db.prepare('SELECT * FROM run_products WHERE run_id = ? AND product_id = ?').get(runId, productId);
    if (!p) return null;
    const series = db.prepare(`SELECT s.*, d.weekday, d.day_type, d.rain,
        COALESCE((SELECT SUM(line_total_cents) FROM transaction_items i WHERE i.run_id = s.run_id AND i.day = s.day AND i.product_id = s.product_id), 0) revenue_cents,
        COALESCE((SELECT SUM(qty_ordered) FROM replenishment_orders o WHERE o.run_id = s.run_id AND o.order_day = s.day AND o.product_id = s.product_id), 0) ordered_qty
      FROM daily_product_state s JOIN day_context d ON d.run_id = s.run_id AND d.day = s.day WHERE s.run_id = ? AND s.product_id = ? ORDER BY s.day`).all(runId, productId);
    const events = db.prepare('SELECT * FROM brain_events WHERE run_id = ? AND product_id = ? ORDER BY event_no').all(runId, productId).map((e) => ({ ...e, metrics: JSON.parse(e.metrics_json) }));
    const orders = db.prepare('SELECT * FROM replenishment_orders WHERE run_id = ? AND product_id = ? ORDER BY order_no').all(runId, productId);
    const lots = db.prepare(`SELECT l.*,
        COALESCE(-(SELECT SUM(qty) FROM inventory_movements m WHERE m.run_id = l.run_id AND m.lot_no = l.lot_no AND m.movement_type = 'SALE'), 0) sold,
        COALESCE(-(SELECT SUM(qty) FROM inventory_movements m WHERE m.run_id = l.run_id AND m.lot_no = l.lot_no AND m.movement_type = 'EXPIRY'), 0) expired,
        (SELECT SUM(qty) FROM inventory_movements m WHERE m.run_id = l.run_id AND m.lot_no = l.lot_no) remaining
      FROM inventory_lots l WHERE l.run_id = ? AND l.product_id = ? ORDER BY l.lot_no`).all(runId, productId);
    const totals = db.prepare('SELECT COALESCE(SUM(qty), 0) units, COALESCE(SUM(line_total_cents), 0) revenue_cents, COALESCE(SUM(cogs_cents), 0) cogs_cents FROM transaction_items WHERE run_id = ? AND product_id = ?').get(runId, productId);
    return { product: p, series, events, orders, lots, totals };
  });
}

export function getEvents(db, runId, { type, product, day, offset = 0, limit = 100, severity }) {
  const where = ['e.run_id = ?'];
  const args = [runId];
  if (type) { where.push('e.event_type = ?'); args.push(type); }
  if (product) { where.push('e.product_id = ?'); args.push(product); }
  if (day) { where.push('e.day = ?'); args.push(day); }
  if (severity) { where.push('e.severity = ?'); args.push(severity); }
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) n FROM brain_events e WHERE ${w}`).get(...args).n;
  const rows = db.prepare(`SELECT e.*, p.name FROM brain_events e LEFT JOIN run_products p ON p.run_id = e.run_id AND p.product_id = e.product_id WHERE ${w} ORDER BY e.event_no LIMIT ? OFFSET ?`).all(...args, Number(limit), Number(offset));
  return { total, rows: rows.map((r) => ({ ...r, metrics: JSON.parse(r.metrics_json) })) };
}

export function getOrder(db, runId, orderNo) {
  const o = db.prepare('SELECT o.*, p.name FROM replenishment_orders o JOIN run_products p ON p.run_id = o.run_id AND p.product_id = o.product_id WHERE o.run_id = ? AND o.order_no = ?').get(runId, orderNo);
  if (!o) return null;
  const events = db.prepare('SELECT * FROM brain_events WHERE run_id = ? AND order_no = ?').all(runId, orderNo).map((e) => ({ ...e, metrics: JSON.parse(e.metrics_json) }));
  const lot = db.prepare('SELECT * FROM inventory_lots WHERE run_id = ? AND order_no = ?').get(runId, orderNo);
  const movements = lot ? db.prepare('SELECT movement_type, day, SUM(qty) qty FROM inventory_movements WHERE run_id = ? AND lot_no = ? GROUP BY movement_type, day ORDER BY day').all(runId, lot.lot_no) : [];
  const ledger = db.prepare("SELECT * FROM cash_ledger WHERE run_id = ? AND ref_type = 'ORDER' AND ref_no = ?").get(runId, orderNo);
  return { ...o, events, lot, movements, ledger };
}

export const ALL_EVENT_TYPES = EVENT_TYPES;

// Material cases for Part 2: each links the condition the Store Brain detected, the action it took and
// the outcome recorded afterwards. Cases are selected by rule (largest impact), not by hand.
function buildCases(db, runId, productRows, days) {
  const one = (sql, ...a) => db.prepare(sql).get(runId, ...a);
  const all = (sql, ...a) => db.prepare(sql).all(runId, ...a);
  const money = (c) => `A$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const r = `/r/${runId}`;
  const cases = [];
  const state = (pid, day) => one('SELECT * FROM daily_product_state WHERE run_id = ? AND product_id = ? AND day = ?', pid, day);

  // A. Stockout with the largest lost sales on a single day.
  const so = one(`SELECT s.product_id, s.day, s.lost_units, s.sold_out_hour, p.name, p.unit_price_cents FROM daily_product_state s JOIN run_products p ON p.run_id = s.run_id AND p.product_id = s.product_id
    WHERE s.run_id = ? AND s.sold_out_hour IS NOT NULL AND s.day < ? ORDER BY s.lost_units * p.unit_price_cents DESC, s.day LIMIT 1`, days);
  if (so) {
    const order = one("SELECT * FROM replenishment_orders WHERE run_id = ? AND product_id = ? AND order_day = ?", so.product_id, so.day);
    const next = state(so.product_id, so.day + 1);
    cases.push({
      title: `Stockout: ${so.name}, Day ${so.day}`, product_id: so.product_id,
      steps: [
        { stage: 'Condition detected', day: so.day, text: `Sold out at ${so.sold_out_hour}:00. ${so.lost_units} further units requested were not substituted (${money(so.lost_units * so.unit_price_cents)} at retail).`, link: `${r}/daily/${so.day}` },
        { stage: 'Action taken', day: so.day, text: order ? `At close the Brain gave it ${order.priority === 1 ? 'top (sold-out)' : 'daily fresh'} priority: order ${order.order_no} for ${order.qty_ordered} units (${money(order.total_cost_cents)}), forecast ${order.forecast_daily_demand}/day, target ${order.target_stock}.` : 'No order was placed (final day or no demand).', link: order ? `${r}/order/${order.order_no}` : `${r}/daily/${so.day}` },
        { stage: 'Recorded outcome', day: so.day + 1, text: next ? `Day ${so.day + 1}: received ${next.received_qty}, sold ${next.sold_qty}, ${next.sold_out_hour !== null ? `sold out again at ${next.sold_out_hour}:00` : `closed with ${next.closing_qty} units`}, ${next.lost_units} units lost.` : 'Final day of the run.', link: `${r}/product/${so.product_id}` },
      ],
    });
  }

  // B. Largest single expiry write-off.
  const ex = one("SELECT * FROM brain_events WHERE run_id = ? AND event_type = 'EXPIRY_REMOVED' ORDER BY json_extract(metrics_json, '$.valueCents') DESC, day LIMIT 1");
  if (ex) {
    const m = JSON.parse(ex.metrics_json);
    const p = one('SELECT name FROM run_products WHERE run_id = ? AND product_id = ?', ex.product_id);
    const warn = one("SELECT * FROM brain_events WHERE run_id = ? AND product_id = ? AND day = ? AND event_type = 'NEAR_EXPIRY'", ex.product_id, ex.day - 1);
    const prevOrder = one('SELECT * FROM replenishment_orders WHERE run_id = ? AND product_id = ? AND order_day = ?', ex.product_id, ex.day - 1);
    const adj = one("SELECT * FROM brain_events WHERE run_id = ? AND product_id = ? AND day >= ? AND event_type = 'POLICY_ADJUST' ORDER BY day LIMIT 1", ex.product_id, ex.day);
    cases.push({
      title: `Write-off: ${p.name}, Day ${ex.day}`, product_id: ex.product_id,
      steps: [
        { stage: 'Condition detected', day: ex.day - 1, text: warn ? `Day ${ex.day - 1} close: near-expiry warning, ${JSON.parse(warn.metrics_json).expiringAtNextOpen} units would expire at the next opening.` : `Day ${ex.day - 1} close: stock left unsold.`, link: `${r}/daily/${ex.day - 1}` },
        { stage: 'Action taken', day: ex.day, text: `${m.units} expired units removed before opening and written off at cost (${money(m.valueCents)}).${prevOrder ? ` The expiring units were excluded from usable stock, so the Day ${ex.day - 1} order was sized to ${prevOrder.qty_ordered} units for the forecast of ${prevOrder.forecast_daily_demand}/day.` : ''}`, link: `${r}/daily/${ex.day}` },
        { stage: 'Recorded outcome', day: adj?.day ?? ex.day, text: adj ? `Day ${adj.day}: ${adj.message}` : 'No policy change followed within the run.', link: `${r}/brain?product=${ex.product_id}&type=POLICY_ADJUST` },
      ],
    });
  }

  // C. Slow mover with the most stock value at first flag.
  const sl = one("SELECT * FROM brain_events WHERE run_id = ? AND event_type = 'SLOW_MOVER' AND json_extract(metrics_json, '$.notice') = 'FLAGGED' ORDER BY json_extract(metrics_json, '$.stockValueCents') DESC, day LIMIT 1");
  if (sl) {
    const m = JSON.parse(sl.metrics_json);
    const p = one('SELECT name FROM run_products WHERE run_id = ? AND product_id = ?', sl.product_id);
    const cleared = one("SELECT day FROM brain_events WHERE run_id = ? AND product_id = ? AND event_type = 'SLOW_MOVER_CLEARED' AND day > ? ORDER BY day LIMIT 1", sl.product_id, sl.day);
    const end = cleared ? cleared.day : days;
    const during = one('SELECT COALESCE(SUM(sold_qty), 0) sold, COALESCE(SUM(received_qty), 0) rec FROM daily_product_state WHERE run_id = ? AND product_id = ? AND day > ? AND day <= ?', sl.product_id, sl.day, end);
    cases.push({
      title: `Slow mover: ${p.name}, Day ${sl.day}`, product_id: sl.product_id,
      steps: [
        { stage: 'Condition detected', day: sl.day, text: `${m.closingStock} units = ${m.coverDays} days of cover at ${m.forecast}/day, above the ${m.thresholdDays}-day threshold (${money(m.stockValueCents)} of stock).`, link: `${r}/daily/${sl.day}` },
        { stage: 'Action taken', day: sl.day, text: 'Replenishment suppressed while flagged; stock value referred to the remote manager for range or markdown review.', link: `${r}/brain?product=${sl.product_id}` },
        { stage: 'Recorded outcome', day: end, text: `${cleared ? `Flag cleared on Day ${cleared.day}` : 'Still flagged at Day 60'}. While flagged it sold ${during.sold} units and received ${during.rec}.`, link: `${r}/product/${sl.product_id}` },
      ],
    });
  }

  // D. Low stock on the highest-revenue non-perishable line.
  const top = [...productRows].filter((x) => x.product_class === 'AMBIENT').sort((a, b) => b.revenue_cents - a.revenue_cents)[0];
  if (top) {
    const ls = one("SELECT * FROM brain_events WHERE run_id = ? AND product_id = ? AND event_type = 'LOW_STOCK' AND order_no IS NOT NULL ORDER BY day LIMIT 1", top.product_id);
    if (ls) {
      const m = JSON.parse(ls.metrics_json);
      const order = one('SELECT * FROM replenishment_orders WHERE run_id = ? AND order_no = ?', ls.order_no);
      const after = all('SELECT day, received_qty, sold_qty, closing_qty, sold_out_hour FROM daily_product_state WHERE run_id = ? AND product_id = ? AND day BETWEEN ? AND ? ORDER BY day', top.product_id, ls.day + 1, ls.day + 3);
      cases.push({
        title: `Low stock: ${top.name}, Day ${ls.day}`, product_id: top.product_id,
        steps: [
          { stage: 'Condition detected', day: ls.day, text: `${m.usableTomorrow} usable units against a reorder point of ${m.reorderPoint} (forecast ${m.forecast}/day).`, link: `${r}/daily/${ls.day}` },
          { stage: 'Action taken', day: ls.day, text: `Order ${order.order_no}: ${order.qty_requested} requested, ${order.qty_ordered} ordered (${money(order.total_cost_cents)}), up to a ${order.target_stock}-unit target; cash before ${money(order.cash_before_cents)}.`, link: `${r}/order/${order.order_no}` },
          { stage: 'Recorded outcome', day: ls.day + 1, text: after.map((a) => `Day ${a.day}: +${a.received_qty} received, ${a.sold_qty} sold, ${a.closing_qty} left${a.sold_out_hour !== null ? ' (sold out)' : ''}`).join('; ') + '.', link: `${r}/product/${top.product_id}` },
        ],
      });
    }
  }
  return cases;
}
