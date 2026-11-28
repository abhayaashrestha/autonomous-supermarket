// Part 3: Commercial diagnosis and management recommendations.
// The reasoning was written after studying the Submitted Run. Every number in the text is computed
// live from the run's stored history (nothing is hand-typed), and each evidence item links to the
// page where the client can verify it. For any other run, the evidence metrics are computed live
// but the authored narrative is withheld, because it was validated only against the Submitted Run.

import { readFileSync } from 'node:fs';
import { getSubmittedRunId } from '../runs/runService.js';
import { defaultModelConfig } from '../sim/modelConfig.js';

// ---------------------------------------------------------------------------------------------
// FOCUS PRODUCT for Finding 1: the 1-day ready-to-eat line used as the worked example. If you change
// the catalogue, set this to a product ID that exists in data/seed/catalogue.json.
// ---------------------------------------------------------------------------------------------
export const FOCUS = { oneDayLine: 'R03' };
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const aud = (c, d = 0) => `A$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const n = (x) => Number(x || 0).toLocaleString('en-AU');
const FULL = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const full = (d) => FULL[d] ?? d;
const plural = (d) => `${full(d)}s`;
const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0] ?? '');

// Pedestrian-count evidence written by scripts/calibrateTraffic.js. Used only when it matches the run's traffic source.
let calibration = null;
try {
  calibration = JSON.parse(readFileSync(new URL('../../data/seed/traffic_calibration.json', import.meta.url), 'utf8'));
} catch {
  calibration = null;
}

function metrics(db, runId) {
  const one = (sql, ...a) => db.prepare(sql).get(runId, ...a);
  const all = (sql, ...a) => db.prepare(sql).all(runId, ...a);
  const M = {};
  const tot = one('SELECT SUM(revenue_cents) rev, SUM(cogs_cents) cogs, SUM(writeoff_value_cents) wo, SUM(lost_revenue_cents) lost, SUM(lost_units) lost_units, SUM(stockout_events) so, SUM(replenishment_spend_cents) spend, COUNT(*) days FROM daily_summary WHERE run_id = ?');
  M.total = tot;
  const lastDay = tot.days;

  // ---- Finding 1: ready-to-eat ----
  M.rte = one(`SELECT COALESCE(SUM(i.line_total_cents), 0) rev, COALESCE(SUM(i.cogs_cents), 0) cogs FROM transaction_items i JOIN run_products p ON p.run_id = i.run_id AND p.product_id = i.product_id WHERE i.run_id = ? AND p.category = 'RTE'`);
  M.rte.gp = M.rte.rev - M.rte.cogs;
  M.rte.wo = one(`SELECT COALESCE(-SUM(m.qty * m.unit_cost_cents), 0) v FROM inventory_movements m JOIN run_products p ON p.run_id = m.run_id AND p.product_id = m.product_id WHERE m.run_id = ? AND m.movement_type = 'EXPIRY' AND p.category = 'RTE'`).v;
  const lostCat = one(`SELECT COALESCE(SUM((l.qty_unmet - l.substituted_qty) * p.unit_price_cents), 0) rev, COALESCE(SUM((l.qty_unmet - l.substituted_qty) * (p.unit_price_cents - p.unit_cost_cents)), 0) gp FROM lost_sales l JOIN run_products p ON p.run_id = l.run_id AND p.product_id = l.product_id WHERE l.run_id = ? AND p.category = 'RTE'`);
  M.rte.lost = lostCat.rev;
  M.rte.lostGp = lostCat.gp;
  M.rte.stockouts = one(`SELECT COUNT(*) n FROM brain_events e JOIN run_products p ON p.run_id = e.run_id AND p.product_id = e.product_id WHERE e.run_id = ? AND e.event_type = 'SOLD_OUT' AND p.category = 'RTE'`).n;
  M.stockoutsEvening = one(`SELECT COUNT(*) n FROM brain_events WHERE run_id = ? AND event_type = 'SOLD_OUT' AND hour >= 17`).n;
  M.lostEvening = one('SELECT COALESCE(SUM(qty_unmet - substituted_qty), 0) u FROM lost_sales WHERE run_id = ? AND hour >= 17').u;
  const ev = one("SELECT COALESCE(SUM(total_cents), 0) rev, COALESCE(AVG(total_cents), 0) atv FROM transactions WHERE run_id = ? AND mission = 'EVENING'");
  M.evening = { share: ev.rev / tot.rev, atv: ev.atv };

  const sushi = FOCUS.oneDayLine;
  M.sushi = one(`SELECT p.name, p.unit_price_cents price, p.unit_cost_cents cost, p.initial_qty open, SUM(s.received_qty) rec, SUM(s.sold_qty) sold, SUM(s.expired_qty) exp, SUM(s.lost_units) lost, COUNT(s.sold_out_hour) so
    FROM daily_product_state s JOIN run_products p ON p.run_id = s.run_id AND p.product_id = s.product_id WHERE s.run_id = ? AND s.product_id = ?`, sushi);
  M.sushi.rec += M.sushi.open;
  M.sushi.woValue = M.sushi.exp * M.sushi.cost;
  M.sushi.woRate = M.sushi.rec ? M.sushi.exp / M.sushi.rec : 0;
  M.sushi.gp = M.sushi.sold * (M.sushi.price - M.sushi.cost);
  M.sushi.lostGp = M.sushi.lost * (M.sushi.price - M.sushi.cost);
  M.sushi.leakShare = M.sushi.gp ? (M.sushi.woValue + M.sushi.lostGp) / M.sushi.gp : 0;
  M.sushi.factors = all("SELECT day, metrics_json FROM brain_events WHERE run_id = ? AND product_id = ? AND event_type = 'POLICY_ADJUST' ORDER BY day", sushi).map((r) => ({ day: r.day, ...JSON.parse(r.metrics_json) }));
  // Sell-through and lost units by weekday (a 1-day line can only be sold on the day it is delivered).
  M.sushi.byWeekday = Object.fromEntries(all(`SELECT d.weekday, SUM(s.received_qty) rec, SUM(s.sold_qty) sold, SUM(s.lost_units) lost FROM daily_product_state s JOIN day_context d ON d.run_id = s.run_id AND d.day = s.day
    WHERE s.run_id = ? AND s.product_id = ? AND s.day > 1 GROUP BY d.weekday`, sushi).map((x) => [x.weekday, { ...x, st: x.rec ? x.sold / x.rec : 0 }]));
  // Expired units by the weekday the lot was delivered.
  M.sushi.expByWeekday = Object.fromEntries(all(`SELECT d.weekday, COALESCE(-SUM(m.qty), 0) u FROM inventory_movements m JOIN inventory_lots l ON l.run_id = m.run_id AND l.lot_no = m.lot_no
    JOIN day_context d ON d.run_id = m.run_id AND d.day = l.received_day WHERE m.run_id = ? AND m.product_id = ? AND m.movement_type = 'EXPIRY' GROUP BY d.weekday`, sushi).map((x) => [x.weekday, x.u]));
  M.sushi.worstQuiet = one(`SELECT s.day, d.weekday, s.received_qty rec, s.sold_qty sold, s.closing_qty unsold FROM daily_product_state s JOIN day_context d ON d.run_id = s.run_id AND d.day = s.day
    WHERE s.run_id = ? AND s.product_id = ? AND s.day > 1 AND s.day < ? ORDER BY s.closing_qty DESC, s.day LIMIT 1`, sushi, lastDay);
  M.sushi.earliestBusy = one(`SELECT s.day, d.weekday, s.received_qty rec, s.sold_out_hour hour, s.lost_units lost FROM daily_product_state s JOIN day_context d ON d.run_id = s.run_id AND d.day = s.day
    WHERE s.run_id = ? AND s.product_id = ? AND s.sold_out_hour IS NOT NULL AND d.weekday IN ('Fri', 'Sat') ORDER BY s.sold_out_hour, s.lost_units DESC, s.day LIMIT 1`, sushi);
  // Ready-to-eat write-off by delivery weekday, and lost sales by weekday.
  M.rte.woByWeekday = Object.fromEntries(all(`SELECT d.weekday, COALESCE(-SUM(m.qty * m.unit_cost_cents), 0) v FROM inventory_movements m JOIN inventory_lots l ON l.run_id = m.run_id AND l.lot_no = m.lot_no
    JOIN run_products p ON p.run_id = m.run_id AND p.product_id = m.product_id JOIN day_context d ON d.run_id = m.run_id AND d.day = l.received_day
    WHERE m.run_id = ? AND m.movement_type = 'EXPIRY' AND p.category = 'RTE' GROUP BY d.weekday`).map((x) => [x.weekday, x.v]));
  M.rte.lostByWeekday = Object.fromEntries(all(`SELECT l.weekday, COALESCE(SUM((l.qty_unmet - l.substituted_qty) * p.unit_price_cents), 0) v FROM (SELECT x.*, d.weekday FROM lost_sales x JOIN day_context d ON d.run_id = x.run_id AND d.day = x.day WHERE x.run_id = ?) l
    JOIN run_products p ON p.run_id = l.run_id AND p.product_id = l.product_id WHERE p.category = 'RTE' GROUP BY l.weekday`).map((x) => [x.weekday, x.v]));

  // ---- Finding 2: cash versus earnings ----
  const run = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
  const cfg = JSON.parse(run.config_json);
  M.plan = cfg.openingPlan ?? defaultModelConfig().openingPlan;
  const last = one('SELECT closing_cash_cents cash, closing_inventory_value_cents inv FROM daily_summary WHERE run_id = ? AND day = ?', lastDay);
  M.cash = { opening: cfg.finance.openingCashCents, closing: last.cash, openingInv: run.opening_inventory_value_cents, closingInv: last.inv, budget: cfg.finance.openingInventoryBudgetCents };
  M.cash.change = M.cash.closing - M.cash.opening;
  M.cash.liquidation = M.cash.openingInv - M.cash.closingInv;
  M.cash.gpAfterWo = tot.rev - tot.cogs - tot.wo;
  M.cash.dailyMargin = M.cash.gpAfterWo / lastDay;
  const steady = one('SELECT AVG(closing_inventory_value_cents) v, MIN(closing_inventory_value_cents) mn, MAX(closing_inventory_value_cents) mx FROM daily_summary WHERE run_id = ? AND day >= 14');
  Object.assign(M.cash, { steadyInv: steady.v, steadyMin: steady.mn, steadyMax: steady.mx, dailyCogs: tot.cogs / lastDay });
  M.cash.day14Inv = one('SELECT closing_inventory_value_cents v FROM daily_summary WHERE run_id = ? AND day = 14')?.v ?? 0;
  M.cash.lowest = one('SELECT day, closing_cash_cents v FROM daily_summary WHERE run_id = ? ORDER BY closing_cash_cents, day LIMIT 1');
  M.cash.constrained = one('SELECT COUNT(*) n FROM replenishment_orders WHERE run_id = ? AND cash_constrained = 1').n;
  M.cash.maxSpend = one('SELECT day, replenishment_spend_cents v FROM daily_summary WHERE run_id = ? ORDER BY replenishment_spend_cents DESC LIMIT 1');
  const amb = one(`SELECT COUNT(DISTINCT p.product_id) lines, SUM(CASE WHEN s.sold_out_hour IS NOT NULL THEN 1 ELSE 0 END) so FROM run_products p JOIN daily_product_state s ON s.run_id = p.run_id AND s.product_id = p.product_id WHERE p.run_id = ? AND p.product_class = 'AMBIENT'`);
  M.ambient = { lines: amb.lines, stockoutDays: amb.so };
  M.ambient.openingValue = one("SELECT SUM(initial_qty * unit_cost_cents) v FROM run_products WHERE run_id = ? AND product_class = 'AMBIENT'").v;
  const firstOrders = all("SELECT MIN(order_day) d FROM replenishment_orders WHERE run_id = ? AND product_class = 'AMBIENT' GROUP BY product_id ORDER BY d").map((r) => r.d);
  M.ambient.firstOrderMedian = firstOrders.length ? firstOrders[Math.floor(firstOrders.length / 2)] : null;
  M.ambient.closingCover = one(`SELECT AVG(s.closing_qty / MAX(s.forecast_daily_demand, 0.05)) v FROM daily_product_state s JOIN run_products p ON p.run_id = s.run_id AND p.product_id = s.product_id WHERE s.run_id = ? AND p.product_class = 'AMBIENT' AND s.day = ?`, lastDay).v;
  const ambCogs = one(`SELECT COALESCE(SUM(i.cogs_cents), 0) v FROM transaction_items i JOIN run_products p ON p.run_id = i.run_id AND p.product_id = i.product_id WHERE i.run_id = ? AND p.product_class = 'AMBIENT'`).v;
  const perishOpening = one("SELECT SUM(initial_qty * unit_cost_cents) v FROM run_products WHERE run_id = ? AND product_class <> 'AMBIENT'").v;
  M.cash.suggestedOpening = (ambCogs / lastDay) * 7 + perishOpening;

  M.brainAmbient = cfg.brain?.classes?.AMBIENT ?? defaultModelConfig().brain.classes.AMBIENT;

  // ---- Finding 3: measured traffic and the weekly pattern ----
  M.traffic = cfg.traffic;
  M.hourly = cfg.hourlyProfile;
  M.week = Object.fromEntries(all(`SELECT weekday, COUNT(*) days, AVG(customers) cust, AVG(revenue_cents) rev, SUM(revenue_cents) revTotal, AVG(stockout_events) so, SUM(stockout_events) soTotal
    FROM daily_summary WHERE run_id = ? GROUP BY weekday`).map((x) => [x.weekday, x]));
  M.dayType = Object.fromEntries(all(`SELECT day_type, COUNT(*) days, AVG(customers) cust, AVG(revenue_cents) rev, SUM(revenue_cents) revTotal FROM daily_summary WHERE run_id = ? GROUP BY day_type`).map((x) => [x.day_type, x]));
  M.eveningByType = Object.fromEntries(all(`SELECT d.day_type, SUM(CASE WHEN t.mission = 'EVENING' THEN t.total_cents ELSE 0 END) * 1.0 / SUM(t.total_cents) share FROM transactions t JOIN day_context d ON d.run_id = t.run_id AND d.day = t.day
    WHERE t.run_id = ? GROUP BY d.day_type`).map((x) => [x.day_type, x.share]));
  M.slowFlags = one("SELECT COUNT(DISTINCT product_id) n FROM brain_events WHERE run_id = ? AND event_type = 'SLOW_MOVER'").n;
  return M;
}

export function buildFindings(db, runId) {
  const submitted = getSubmittedRunId(db);
  const known = new Set(db.prepare('SELECT product_id FROM run_products WHERE run_id = ?').all(runId).map((r) => r.product_id));
  const absent = Object.entries(FOCUS).filter(([, id]) => !known.has(id));
  if (absent.length) {
    return { run_id: runId, submitted_run_id: submitted, authored: false, evidence_metrics: [], findings: [],
      problem: `FOCUS in server/src/reports/findings.js names product(s) that are not in this run: ${absent.map(([k, id]) => `${k} = ${id}`).join(', ')}. Set FOCUS to product IDs from your catalogue, then restart the server.` };
  }
  const M = metrics(db, runId);
  const authored = runId === submitted;
  const r = `/r/${runId}`;
  const s = M.sushi;
  // ---- Shared helpers for the day-of-week evidence ----
  const T = M.traffic.dayOfWeekFactors;
  const byFactor = WEEK.filter((d) => T[d] != null).sort((a, b) => T[a] - T[b]);
  const quiet3 = byFactor.slice(0, 3);
  const busy2 = byFactor.slice(-2).reverse();
  const sumOf = (obj, keys) => keys.reduce((t, k) => t + (obj[k] || 0), 0);
  const totalOf = (obj) => Object.values(obj).reduce((t, v) => t + v, 0);
  const rteWoQuiet = sumOf(M.rte.woByWeekday, quiet3);
  const rteWoAll = totalOf(M.rte.woByWeekday);
  const rteLostBusy = sumOf(M.rte.lostByWeekday, busy2);
  const rteLostAll = totalOf(M.rte.lostByWeekday);
  const stDays = WEEK.filter((d) => s.byWeekday[d]?.rec).sort((a, b) => s.byWeekday[b].st - s.byWeekday[a].st);
  const stHi = stDays[0];
  const stLo = stDays.at(-1);
  const sushiExpQuiet = sumOf(s.expByWeekday, quiet3);
  const sushiExpAll = totalOf(s.expByWeekday);
  const sushiLostBusy = busy2.reduce((t, d) => t + (s.byWeekday[d]?.lost || 0), 0);
  const sushiLostAll = WEEK.reduce((t, d) => t + (s.byWeekday[d]?.lost || 0), 0);
  const custRank = WEEK.filter((d) => M.week[d]).sort((a, b) => M.week[b].cust - M.week[a].cust);
  const [top, top2] = custRank;
  const low = custRank.at(-1);
  const low2 = custRank.at(-2);
  const weDays = (M.dayType.weekend?.days || 0) / M.total.days;
  const weRev = (M.dayType.weekend?.revTotal || 0) / M.total.rev;
  const soBusy = busy2.reduce((t, d) => t + (M.week[d]?.soTotal || 0), 0);
  const busyDays = busy2.reduce((t, d) => t + (M.week[d]?.days || 0), 0);
  const captureRate = Number((M.traffic.source.match(/capture rate ([\d.]+)%/) || [])[1] || 0) / 100;
  const evidenceMetrics = [
    { finding: 1, label: 'Ready-to-eat share of revenue', value: pct(M.rte.rev / M.total.rev, 1) },
    { finding: 1, label: 'Ready-to-eat share of write-off value', value: pct(M.rte.wo / Math.max(M.total.wo, 1)) },
    { finding: 1, label: 'Ready-to-eat share of lost sales', value: pct(M.rte.lost / Math.max(M.total.lost, 1)) },
    { finding: 1, label: `${s.name} sell-through, best vs worst weekday`, value: stHi ? `${pct(s.byWeekday[stHi].st)} (${stHi}) vs ${pct(s.byWeekday[stLo].st)} (${stLo})` : 'n/a' },
    { finding: 2, label: 'Cash increase from inventory run-down', value: `${aud(M.cash.liquidation)} of ${aud(M.cash.change)}` },
    { finding: 2, label: 'Cash-constrained orders', value: n(M.cash.constrained) },
    { finding: 3, label: 'Weekend share of trading days vs revenue', value: `${pct(weDays, 1)} vs ${pct(weRev, 1)}` },
    { finding: 3, label: 'Customers a day, busiest vs quietest weekday', value: `${n(Math.round(M.week[top].cust))} (${top}) vs ${n(Math.round(M.week[low].cust))} (${low})` },
    { finding: 3, label: `Share of stockouts on ${busy2.join(' and ')}`, value: pct(soBusy / Math.max(M.total.so, 1)) },
  ];
  if (!authored) {
    return { run_id: runId, submitted_run_id: submitted, authored: false, note: `The written findings were prepared from the Submitted Run (${submitted}) and are shown only for that run. The evidence metrics below are computed live for this run so the patterns can be compared.`, evidence_metrics: evidenceMetrics, findings: [] };
  }
  const fUp = s.factors.filter((f) => f.factorAfter > f.factorBefore).length;
  const fDown = s.factors.length - fUp;
  const factorTrend = fUp && fDown ? 'alternating between cutting waste and chasing stockouts' : fDown ? 'cutting it at each change because write-off stayed above the limit' : 'raising it at each change because the line kept selling out';
  const factorPath = [s.factors[0]?.factorBefore ?? 1.1, ...s.factors.map((f) => f.factorAfter)].map((x) => x.toFixed(2)).join(' → ');
  const held = M.cash.openingInv - M.cash.suggestedOpening;
  const wq = s.worstQuiet;
  const eb = s.earliestBusy;
  const H = (h) => `${String(h).padStart(2, '0')}:00`;
  const pk = (prof) => Object.entries(prof).sort((a, b) => b[1] - a[1])[0];
  const early = (prof) => Object.entries(prof).filter(([h]) => Number(h) < 9).reduce((t, [, v]) => t + v, 0);
  const [wdPeakH, wdPeakS] = pk(M.hourly.weekday);
  const [wePeakH, wePeakS] = pk(M.hourly.weekend);
  const ped = calibration && calibration.source === M.traffic.source ? calibration.avgPedestriansPerTradingDay : null;
  const wd = M.dayType.weekday;
  const we = M.dayType.weekend;
  const busyRev = M.week[busy2[1]].rev;
  const quietRev = M.week[low].rev;
  // =============================================================================================
  // THE FINDINGS (Part 3).
  //  - Every text field sits between backticks: `like this`. Apostrophes and "quotes" are safe.
  //  - Never type a backtick ( ` ) inside the text.
  //  - ${...} inserts a live number from the run. Don't edit inside the braces unless you know
  //    the variable exists.
  //  - Restart the server (Ctrl + C, then npm run dev) to see changes, and run npm run check after.
  // =============================================================================================
  const findings = [
    {
      id: 1,
      kind: `Problem and trade-off`,
      title: `Fresh food is ordered for an average day, so it is wasted on quiet days and runs out on busy ones`,
      observation: `Ready-to-eat is the store's largest category, and it accounts for almost all expired stock and most lost sales. Both follow the week: stock delivered for the quiet days (${list(quiet3.map(full))}) expires, while the busy days (${list(busy2.map(full))}) run out. The 1-day sushi pack shows the pattern most clearly.`,
      evidence: [
        { text: `Ready-to-eat produced ${aud(M.rte.rev)} revenue (${pct(M.rte.rev / M.total.rev, 1)} of the store) and ${aud(M.rte.gp)} gross profit at a ${pct(M.rte.gp / M.rte.rev, 1)} margin.`, link: `${r}/report/part1#categories` },
        { text: `It generated ${aud(M.rte.wo)} of the store's ${aud(M.total.wo)} write-off (${pct(M.rte.wo / M.total.wo)}), ${aud(M.rte.lost)} of ${aud(M.total.lost)} lost sales (${pct(M.rte.lost / M.total.lost)}), and ${n(M.rte.stockouts)} of ${n(M.total.so)} stockout events.`, link: `${r}/report/part2#expiry` },
        { text: `Ready-to-eat stock delivered on ${list(quiet3.map(plural))} produced ${aud(rteWoQuiet)} of the category's ${aud(rteWoAll)} write-off (${pct(rteWoQuiet / Math.max(rteWoAll, 1))}), while ${list(busy2.map(plural))} produced ${aud(rteLostBusy)} of its ${aud(rteLostAll)} lost sales (${pct(rteLostBusy / Math.max(rteLostAll, 1))}). Those are ${quiet3.length} and ${busy2.length} of the 7 days of the week.`, link: `${r}/report/part2#expiry` },
        { text: `${s.name}: ${n(s.exp)} of ${n(s.rec)} units received expired (${pct(s.woRate, 1)}, ${aud(s.woValue)}) and it sold out on ${n(s.so)} days, losing ${n(s.lost)} units. Write-off plus lost margin equals ${pct(s.leakShare)} of the gross profit it earned.`, link: `${r}/product/${FOCUS.oneDayLine}` },
        { text: `It sold ${pct(s.byWeekday[stHi].st)} of what was delivered on ${plural(stHi)} but only ${pct(s.byWeekday[stLo].st)} on ${plural(stLo)}. Deliveries for ${list(quiet3.map(plural))} account for ${n(sushiExpQuiet)} of its ${n(sushiExpAll)} expired units, and ${list(busy2.map(plural))} for ${n(sushiLostBusy)} of its ${n(sushiLostAll)} lost units.${wq ? ` On Day ${wq.day} (${full(wq.weekday)}) it received ${wq.rec}, sold ${wq.sold} and left ${wq.unsold} to expire.` : ''}${eb ? ` On Day ${eb.day} (${full(eb.weekday)}) it sold out at ${H(eb.hour)}${eb.lost ? ` and missed ${eb.lost} sales` : ''}.` : ''}`, link: wq ? `${r}/daily/${wq.day}` : `${r}/product/${FOCUS.oneDayLine}` },
        { text: `${s.factors.length ? `The weekly fresh review moved its single order factor ${factorPath} across the run, ${factorTrend}.` : 'The weekly fresh review never changed its order factor.'}`, link: `${r}/brain?type=POLICY_ADJUST&product=${FOCUS.oneDayLine}` },
        { text: `${n(M.stockoutsEvening)} of ${n(M.total.so)} stockouts (${pct(M.stockoutsEvening / M.total.so)}) and ${n(M.lostEvening)} of ${n(M.total.lost_units)} lost units (${pct(M.lostEvening / M.total.lost_units)}) occurred from 17:00, during the evening top-up mission that brings ${pct(M.evening.share, 1)} of revenue at ${aud(M.evening.atv, 2)} per basket.`, link: `${r}/report/part2#stockouts` },
      ],
      diagnosis: `The Store Brain forecasts tomorrow as the average of the last 7 days, whatever the day of the week, and fresh food arrives once a day. Measured traffic runs from ${T[quiet3[0]].toFixed(2)} times an average weekday on ${plural(quiet3[0])} to ${T[busy2[0]].toFixed(2)} times on ${plural(busy2[0])}, so the same average over-orders for the quiet days and under-orders for the busy ones. Lines that keep for two or three days absorb part of the error by carrying stock over. Sushi can only be sold on the day it arrives, so every forecast error becomes a write-off or a stockout. The weekly fresh review adjusts one order factor for all seven days, so it can trade waste on quiet days against stockouts on busy days but cannot remove both.`,
      implication: `Ready-to-eat lost ${aud(M.rte.wo)} to write-off and ${aud(M.rte.lostGp)} of margin on lost sales, together ${pct((M.rte.wo + M.rte.lostGp) / M.rte.gp, 1)} of its gross profit. The money is modest, but the stockouts land on ${list(busy2.map(full))} evenings, the store's busiest trading, in the category that defines lunch and after-work visits. In a real store an empty fridge at 18:00 on a ${full(busy2[0])} risks losing the whole basket, which the model only partly captures (about half of shoppers substitute and nobody abandons a basket).`,
      recommendation: `Make the forecast day-of-week aware for lines with a shelf life of 3 days or less: forecast tomorrow from the same weekday in recent weeks, or scale the 7-day average by the measured day-of-week factor the store already has from the pedestrian data. Review the fresh order factor separately for quiet and busy days. If ${list(busy2.map(full))} evenings still run out after that, trial a second afternoon ready-to-eat delivery on those days only. Judge the change by the category's gross profit after write-off, not by stockouts alone.`,
      limitation: `Daily and hourly traffic are measured, but shopping missions, basket sizes and the 50% substitution rate are assumptions. The model has no markdowns or basket abandonment, so it may understate both the cost of evening stockouts and the waste a late-day markdown could recover. Each weekday occurs only 8 or 9 times in 60 days, so the weekday splits rest on small samples.`,
    },
    {
      id: 2,
      kind: `Favourable result with a material caveat`,
      title: `Closing cash flatters the store: part of the increase is opening stock being sold down, not recurring profit`,
      observation: `Operating cash grew from ${aud(M.cash.opening)} to ${aud(M.cash.closing)} and no replenishment order was ever limited by cash. About ${pct(M.cash.liquidation / M.cash.change)} of that increase came from selling opening stock that was not fully replaced, and the model contains no operating costs at all.`,
      evidence: [
        { text: `Cash ${M.cash.change >= 0 ? 'rose' : 'fell'} by ${aud(Math.abs(M.cash.change))}, which equals revenue ${aud(M.total.rev)} minus replenishment spending ${aud(M.total.spend)}. Gross profit after write-off was ${aud(M.cash.gpAfterWo)}.`, link: `${r}/assurance#cash` },
        { text: M.cash.liquidation > 0 ? `The ${aud(M.cash.change - M.cash.gpAfterWo)} gap is the inventory run-down: stock fell from ${aud(M.cash.openingInv)} at opening to ${aud(M.cash.closingInv)} at close. Opening stock was paid for from the separate inventory budget, so selling it without full replacement turned it into operating cash.` : `Inventory rose from ${aud(M.cash.openingInv)} at opening to ${aud(M.cash.closingInv)} at close, so ${aud(-M.cash.liquidation)} of margin is held as stock rather than cash.`, link: `${r}/report/part2#closing` },
        { text: `Inventory value was down to ${aud(M.cash.day14Inv)} by Day 14 and then stayed between ${aud(M.cash.steadyMin)} and ${aud(M.cash.steadyMax)} (average ${aud(M.cash.steadyInv)}, about ${(M.cash.steadyInv / M.cash.dailyCogs).toFixed(1)} days of cost of goods sold) for the rest of the run.`, link: `${r}/report/part2#daily-ops` },
        { text: `The ${n(M.ambient.lines)} non-perishable lines had only ${n(M.ambient.stockoutDays)} stockout days in 60 days while holding about ${M.ambient.closingCover.toFixed(1)} days of cover at close, against ${M.plan.ambientCoverDays} days at opening. The median non-perishable line was not reordered until Day ${M.ambient.firstOrderMedian}.`, link: `${r}/report/part2#stockouts` },
        { text: `${M.cash.constrained ? `${n(M.cash.constrained)} orders were cut back for cash.` : 'No order was ever cut back for cash.'} The lowest closing cash balance was ${aud(M.cash.lowest.v)} on Day ${M.cash.lowest.day}, and the largest day of ordering was ${aud(M.cash.maxSpend.v)} on Day ${M.cash.maxSpend.day}.`, link: `${r}/daily/${M.cash.lowest.day}` },
      ],
      diagnosis: `The opening order held ${M.plan.ambientCoverDays} days of non-perishable cover, but the Brain's own policy reorders at ${M.brainAmbient.reorderPointDays} days and refills to ${M.brainAmbient.targetCoverDays}. The surplus sold down over the first two weeks and was never rebought, so its cost came back as cash. Cash never binds because each day's revenue (about ${aud(M.total.rev / M.total.days)}) exceeds that day's replenishment (about ${aud(M.total.spend / M.total.days)}) from Day 1, and product cost is the only cost inside the model.`,
      implication: `About ${pct(M.cash.liquidation / M.cash.change)} of the cash increase will not repeat. Recurring product margin is about ${aud(M.cash.dailyMargin)} a day after write-off, and it still has to cover rent, refrigeration, remote monitoring, payment fees, hardware and shrinkage, none of which are modelled. Reading closing cash as profit would overstate the case for investment. An opening order at 7 days of non-perishable cover would have cost about ${aud(M.cash.suggestedOpening)}, freeing about ${aud(held)} (${pct(held / M.cash.budget)} of the budget) with no sign of lower availability.`,
      recommendation: `Judge the store on recurring gross profit after write-off per day, set against an estimate of fixed costs, and use that to find the break-even customer count before the next stage of development. Size the opening order at about 7 days of non-perishable cover and treat the rest of the inventory budget as capital not required. Keep a modest cash buffer for real-world timing effects that the model leaves out.`,
      limitation: `The model has no fixed costs, card settlement delays, supplier credit terms or minimum order values. Settlement lags and supplier terms would change the cash profile, so the buffer recommendation needs checking against the client's own finance assumptions.`,
    },
    {
      id: 3,
      kind: `Insight from measured data, with an operational risk`,
      title: `Real footfall makes weekends as valuable as weekdays, so the store cannot treat them as off-peak`,
      observation: `Customer traffic is calibrated from a year of City of Melbourne pedestrian counts on Swanston Street. The busiest days are ${list(busy2.map(full))}, the quietest are ${list([low, low2].map(full))}, and a weekend day earns about as much as a weekday. That overturns the common picture of a CBD convenience store as a weekday office-worker business with quiet weekends, which is where this model started.`,
      evidence: [
        { text: `${ped ? `The Swa31 sensor counted an average of ${n(ped[busy2[0]])} pedestrians on a ${full(busy2[0])} and ${n(ped[busy2[1]])} on a ${full(busy2[1])} between 07:00 and 23:00, against ${n(ped[low])} on a ${full(low)} and ${n(ped[low2])} on a ${full(low2)} (${calibration.period.completeDays} days, ${calibration.period.from} to ${calibration.period.to}).` : `Traffic source: ${M.traffic.source}.`} The model converts this to ${n(M.traffic.baseDailyCustomers)} customers on an average weekday, scaled by day from ${T[quiet3[0]].toFixed(2)} (${full(quiet3[0])}) to ${T[busy2[0]].toFixed(2)} (${full(busy2[0])}).`, link: `${r}/declaration` },
        { text: `Weekend days averaged ${n(Math.round(we.cust))} customers and ${aud(we.rev)} revenue, against ${n(Math.round(wd.cust))} and ${aud(wd.rev)} on weekdays. Weekends were ${pct(weDays, 1)} of trading days and produced ${pct(weRev, 1)} of revenue.`, link: `${r}/report/part1#shoppers` },
        { text: `${full(top)} averaged ${n(Math.round(M.week[top].cust))} customers and ${aud(M.week[top].rev)} a day and ${full(top2)} ${n(Math.round(M.week[top2].cust))} and ${aud(M.week[top2].rev)}, while ${full(low)} averaged ${n(Math.round(M.week[low].cust))} and ${aud(M.week[low].rev)}. The busiest day brought ${pct(M.week[top].cust / M.week[low].cust - 1)} more customers than the quietest.`, link: `${r}/report/part1#shoppers` },
        { text: `Stockouts followed the traffic: ${list(busy2.map((d) => `${full(d)} ${M.week[d].so.toFixed(1)}`))} a day, against ${list([low, low2].map((d) => `${full(d)} ${M.week[d].so.toFixed(1)}`))}. ${list(busy2.map(full))} produced ${n(soBusy)} of the ${n(M.total.so)} stockout events (${pct(soBusy / Math.max(M.total.so, 1))}) from ${pct(busyDays / M.total.days)} of trading days.`, link: `${r}/report/part2#stockouts` },
        { text: `The daily shape differs as well. Weekday traffic peaks at ${H(wdPeakH)} (${pct(wdPeakS, 1)} of the day) and weekend traffic at ${H(wePeakH)} (${pct(wePeakS, 1)}). Only ${pct(early(M.hourly.weekend), 1)} of weekend traffic passes before 09:00, against ${pct(early(M.hourly.weekday), 1)} on weekdays. The evening top-up mission brought ${pct(M.eveningByType.weekday ?? 0, 1)} of weekday revenue and ${pct(M.eveningByType.weekend ?? 0, 1)} of weekend revenue.`, link: `${r}/report/part1#shoppers` },
      ],
      diagnosis: `Swanston Street is a shopping, leisure and university corridor as well as a commuter route, so ${full(busy2[1])} traffic almost matches ${full(busy2[0])} and the quiet days are ${full(low)} and ${full(low2)}. Every customer in the simulation comes from this traffic, so the weekly pattern decides when the store is most at risk: ${list(busy2.map(full))}, from lunchtime into the evening, when it is busiest and fresh stock runs out. A plan built on the assumed office-worker pattern would have scheduled the store's quiet time on its second-busiest day.`,
      implication: `Weekends cannot be treated as off-peak. A full day of downtime (entry, payment or refrigeration failure) would cost about ${aud(busyRev)} of revenue on an average ${full(busy2[1])}, against ${aud(quietRev)} on a ${full(low)}. Maintenance, software updates, supplier delivery days and remote-monitoring cover planned around a quiet weekend would put the store's weakest support on one of its strongest days. The genuinely quiet windows are ${full(low)} and weekend mornings before 09:00.`,
      recommendation: `Require suppliers to deliver seven days a week, with the largest fresh deliveries arriving for ${list(busy2.map(full))}. Put planned maintenance and updates on ${full(low)} mornings before 09:00, and give remote monitoring and restocking call-outs their fullest cover on ${list(busy2.map(full))} from 12:00 to 20:00. In the first month of a real trial, count entries at the door to test the ${pct(captureRate, 1)} capture rate, then recalibrate the model with the store's own counts.`,
      limitation: `The ${pct(captureRate, 1)} capture rate is an assumption and is applied equally to every day and hour, although weekend shoppers and visitors may convert differently from weekday commuters. The sensor counts people walking past in both directions, not people entering a store, and the 2025 counts include events and public holidays. Shopping missions and basket sizes are still assumed, so the revenue split by day depends on them as well as on the measured traffic.`,
    },
  ];
  return { run_id: runId, submitted_run_id: submitted, authored: true, evidence_metrics: evidenceMetrics, findings };
}
