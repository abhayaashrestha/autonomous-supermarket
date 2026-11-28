// 60-day simulation engine.
// Daily operating cycle (Section 6 of the brief):
//   OPENING  1. receive replenishment ordered at the end of the previous day
//            2. remove stock that has reached expiry (written off at cost)
//   TRADING  3. customers arrive hour by hour and buy from available, unexpired stock (FIFO by lot)
//   CLOSING  4. closing snapshot; Store Brain reviews state and places orders (cash deducted now,
//               stock arrives before customers next day). No orders after Day 60.
// Expiry convention: a unit received on day r with shelf life L is sellable on days r .. r+L-1 and is
// removed at the opening of day r+L (expiry_day = r + L). Opening stock is received on Day 1.

import { createRng, weightedSampler } from './rng.js';
import { weekdayOf, isWeekend } from './modelConfig.js';
import { createStoreBrain } from '../brain/storeBrain.js';

export function simulate({ runId, config, products, seed }) {
  const rng = createRng(seed);
  const days = config.store.simulationDays;
  const openHour = config.store.openHour;
  const brain = createStoreBrain(config, products);
  const byId = new Map(products.map((p) => [p.product_id, p]));

  // ---- record buffers (written to SQLite by the run service) ----
  const R = {
    dayContext: [], customers: [], transactions: [], items: [], lost: [], lots: [], movements: [],
    orders: [], cash: [], events: [], productState: [], summary: [],
  };
  let customerNo = 0, txnNo = 0, itemNo = 0, lostNo = 0, lotNo = 0, movementNo = 0, orderNo = 0, entryNo = 0, eventNo = 0;

  // ---- samplers ----
  const hourSampler = { weekday: weightedSampler(config.hourlyProfile.weekday), weekend: weightedSampler(config.hourlyProfile.weekend) };
  const missionSamplers = {};
  for (const type of ['weekday', 'weekend']) {
    missionSamplers[type] = config.missions.mixByHourBand[type].map((b) => ({ ...b, sample: weightedSampler(b.mix) }));
  }
  const missionDefs = config.missions.definitions;
  const picksSampler = {};
  for (const [m, def] of Object.entries(missionDefs)) {
    picksSampler[m] = weightedSampler(def.picks);
  }
  const productsByCat = {};
  for (const p of products) (productsByCat[p.category] ||= []).push(p);
  const productSampler = {};
  for (const [cat, list] of Object.entries(productsByCat)) productSampler[cat] = weightedSampler(list.map((p) => [p.product_id, p.popularity]));

  // ---- inventory state ----
  const lots = new Map(products.map((p) => [p.product_id, []])); // active lots, oldest first
  const sellable = new Map(products.map((p) => [p.product_id, 0]));
  let cash = 0;

  const addEvent = (day, hour, phase, e) => {
    const ev = { event_no: ++eventNo, day, hour, phase, event_type: e.type, product_id: e.productId ?? null, severity: e.severity, message: e.message, metrics_json: JSON.stringify(e.metrics ?? {}), order_no: e.order?.order_no ?? null, _order: e.order };
    R.events.push(ev);
    return ev;
  };
  const addCash = (day, type, amount, refType, refNo, note) => {
    cash += amount;
    R.cash.push({ entry_no: ++entryNo, day, entry_type: type, amount_cents: amount, balance_after_cents: cash, ref_type: refType, ref_no: refNo, note });
  };
  const createLot = (p, day, qty, source, order) => {
    const lot = { lot_no: ++lotNo, product_id: p.product_id, source, order_no: order ? order.order_no : null, received_day: day, expiry_day: p.perishable ? day + p.shelf_life_days : null, qty_received: qty, unit_cost_cents: p.unit_cost_cents, remaining: qty };
    R.lots.push(lot);
    lots.get(p.product_id).push(lot);
    sellable.set(p.product_id, sellable.get(p.product_id) + qty);
    R.movements.push({ movement_no: ++movementNo, day, hour: null, product_id: p.product_id, lot_no: lot.lot_no, movement_type: source === 'OPENING' ? 'OPENING' : 'RECEIPT', qty, unit_cost_cents: p.unit_cost_cents, ref_type: order ? 'ORDER' : null, ref_no: order ? order.order_no : null });
    return lot;
  };
  const inventoryValue = () => {
    let units = 0, value = 0;
    for (const list of lots.values()) for (const l of list) { units += l.remaining; value += l.remaining * l.unit_cost_cents; }
    return { units, value };
  };

  // ---- Day 1 opening inventory (funded from the A$40,000 inventory budget, not operating cash) ----
  for (const p of products) if (p.initial_qty > 0) createLot(p, 1, p.initial_qty, 'OPENING', null);
  addCash(1, 'OPENING_BALANCE', config.finance.openingCashCents, null, null, 'Opening operating cash available for replenishment');

  let pendingOrders = [];
  let prevClosingQty = new Map(products.map((p) => [p.product_id, p.initial_qty]));
  let prevClosing = inventoryValue();

  for (let day = 1; day <= days; day++) {
    const weekday = weekdayOf(day, config);
    const dayType = isWeekend(weekday) ? 'weekend' : 'weekday';
    const openingCash = cash;
    const opening = day === 1 ? inventoryValue() : prevClosing;
    const ds = new Map(products.map((p) => [p.product_id, { received: 0, receivedValue: 0, expired: 0, expiredValue: 0, sold: 0, firstChoiceSold: 0, unmet: 0, lostUnits: 0, lostRevenue: 0, soldOutHour: null }]));
    const dayEventStart = R.events.length;

    // ---- OPENING 1: receive yesterday's orders ----
    for (const o of pendingOrders) {
      const p = byId.get(o.product_id);
      createLot(p, day, o.qty_ordered, 'REPLENISHMENT', o);
      const s = ds.get(p.product_id);
      s.received += o.qty_ordered;
      s.receivedValue += o.qty_ordered * p.unit_cost_cents;
    }
    pendingOrders = [];

    // ---- OPENING 2: remove expired stock ----
    for (const p of products) {
      if (!p.perishable) continue;
      const list = lots.get(p.product_id);
      let units = 0, value = 0;
      const lotNos = [];
      for (const lot of list) {
        if (lot.expiry_day <= day && lot.remaining > 0) {
          R.movements.push({ movement_no: ++movementNo, day, hour: null, product_id: p.product_id, lot_no: lot.lot_no, movement_type: 'EXPIRY', qty: -lot.remaining, unit_cost_cents: lot.unit_cost_cents, ref_type: null, ref_no: null });
          units += lot.remaining;
          value += lot.remaining * lot.unit_cost_cents;
          lotNos.push(lot.lot_no);
          lot.remaining = 0;
        }
      }
      if (units > 0) {
        lots.set(p.product_id, list.filter((l) => l.remaining > 0));
        sellable.set(p.product_id, sellable.get(p.product_id) - units);
        const s = ds.get(p.product_id);
        s.expired = units;
        s.expiredValue = value;
        addEvent(day, null, 'OPENING', { type: 'EXPIRY_REMOVED', productId: p.product_id, severity: value >= 5000 ? 'medium' : 'low', message: `Removed ${units} expired unit(s) from sale before opening; written off at cost A$${(value / 100).toFixed(2)}.`, metrics: { units, valueCents: value, lots: lotNos } });
      } else {
        lots.set(p.product_id, list.filter((l) => l.remaining > 0));
      }
    }
    for (const p of products) {
      if (sellable.get(p.product_id) === 0) {
        ds.get(p.product_id).soldOutHour = openHour;
        addEvent(day, openHour, 'OPENING', { type: 'SOLD_OUT', productId: p.product_id, severity: 'high', message: 'No sellable stock at opening.', metrics: { phase: 'OPENING' } });
      }
    }

    // ---- TRADING: customers ----
    const t = config.traffic;
    const rain = rng.next() < t.weather.rainProbability;
    const noise = Math.max(0.6, 1 + rng.normal() * t.dailyNoiseSd);
    const nCustomers = Math.max(0, Math.round(t.baseDailyCustomers * t.dayOfWeekFactors[weekday] * (rain ? t.weather.rainTrafficFactor : 1) * noise));
    const hours = [];
    for (let i = 0; i < nCustomers; i++) hours.push(Number(hourSampler[dayType](rng)));
    hours.sort((a, b) => a - b);
    const shocks = {};
    for (const cat of Object.keys(productsByCat)) shocks[cat] = Math.exp(rng.normal() * t.categoryDailyShockSd);
    const dayCategorySampler = {};
    for (const [m, def] of Object.entries(missionDefs)) {
      // Only categories that exist in the catalogue can be picked; weights renormalise over them.
      dayCategorySampler[m] = weightedSampler(Object.entries(def.categoryWeights).filter(([c]) => productsByCat[c]).map(([c, w]) => [c, w * shocks[c]]));
    }
    R.dayContext.push({ day, weekday, day_type: dayType, rain: rain ? 1 : 0, traffic_noise: Math.round(noise * 10000) / 10000, customers_generated: nCustomers, category_shocks_json: JSON.stringify(Object.fromEntries(Object.entries(shocks).map(([k, v]) => [k, Math.round(v * 1000) / 1000]))) });
    const addOn = config.shopping.weatherAddOn;
    const addOnP = rain ? addOn.rainProbabilityPerCustomer : addOn.dryProbabilityPerCustomer;
    let revenueToday = 0;
    let txnToday = 0;

    for (const hour of hours) {
      const band = missionSamplers[dayType].find((b) => hour >= b.fromHour && hour <= b.toHour);
      const mission = band.sample(rng);
      const picks = Number(picksSampler[mission](rng));
      const wanted = new Map();
      for (let k = 0; k < picks; k++) {
        const cat = dayCategorySampler[mission](rng);
        const pid = productSampler[cat](rng);
        const qty = 1 + (rng.next() < (config.shopping.secondUnitProbability[cat] || 0) ? 1 : 0);
        wanted.set(pid, (wanted.get(pid) || 0) + qty);
      }
      if (byId.has(addOn.productId) && rng.next() < addOnP) wanted.set(addOn.productId, (wanted.get(addOn.productId) || 0) + 1);
      const cNo = ++customerNo;
      const lines = [];
      for (const [pid, qty] of wanted) {
        const p = byId.get(pid);
        const avail = sellable.get(pid);
        const take = Math.min(qty, avail);
        if (take > 0) lines.push(sell(p, take, day, hour, false, null));
        const s = ds.get(pid);
        s.firstChoiceSold += take;
        const unmet = qty - take;
        if (unmet > 0) {
          s.unmet += unmet;
          let subId = null, subQty = 0;
          if (rng.next() < config.shopping.substitutionProbability) {
            const candidates = productsByCat[p.category].filter((q) => q.product_id !== pid && sellable.get(q.product_id) > 0);
            if (candidates.length > 0) {
              subId = weightedSampler(candidates.map((q) => [q.product_id, q.popularity]))(rng);
              subQty = Math.min(unmet, sellable.get(subId));
              lines.push(sell(byId.get(subId), subQty, day, hour, true, pid));
            }
          }
          R.lost.push({ lost_no: ++lostNo, day, hour, customer_no: cNo, product_id: pid, qty_unmet: unmet, substituted_by: subId, substituted_qty: subQty });
          if (subQty < unmet) {
            s.lostUnits += unmet - subQty;
            s.lostRevenue += (unmet - subQty) * p.unit_price_cents;
          }
        }
      }
      R.customers.push({ customer_no: cNo, day, hour, mission, picks, purchased: lines.length > 0 ? 1 : 0 });
      if (lines.length > 0) {
        const tNo = ++txnNo;
        let total = 0, cogs = 0, units = 0;
        for (const it of lines) { it.txn_no = tNo; total += it.line_total_cents; cogs += it.cogs_cents; units += it.qty; R.items.push(it); for (const mv of it._movements) mv.ref_no = it.item_no; }
        R.transactions.push({ txn_no: tNo, customer_no: cNo, day, hour, mission, line_count: lines.length, units, total_cents: total, cogs_cents: cogs });
        revenueToday += total;
        txnToday++;
      }
    }

    function sell(p, qty, d, hour, isSub, subFor) {
      const pid = p.product_id;
      let remaining = qty, cogs = 0;
      const movements = [];
      const active = lots.get(pid);
      const pickOrder = p.perishable && active.length > 1 && rng.next() < config.shopping.freshestFirstProbability ? [...active].reverse() : active;
      for (const lot of pickOrder) {
        if (remaining === 0) break;
        if (lot.remaining === 0) continue;
        const take = Math.min(remaining, lot.remaining);
        lot.remaining -= take;
        remaining -= take;
        cogs += take * lot.unit_cost_cents;
        const mv = { movement_no: ++movementNo, day: d, hour, product_id: pid, lot_no: lot.lot_no, movement_type: 'SALE', qty: -take, unit_cost_cents: lot.unit_cost_cents, ref_type: 'ITEM', ref_no: null };
        R.movements.push(mv);
        movements.push(mv);
      }
      if (remaining !== 0) throw new Error(`Engine attempted to oversell ${pid}`);
      lots.set(pid, lots.get(pid).filter((l) => l.remaining > 0));
      sellable.set(pid, sellable.get(pid) - qty);
      const s = ds.get(pid);
      s.sold += qty;
      if (sellable.get(pid) === 0 && s.soldOutHour === null) {
        s.soldOutHour = hour;
        addEvent(d, hour, 'TRADING', { type: 'SOLD_OUT', productId: pid, severity: 'high', message: `Sold out at ${String(hour).padStart(2, '0')}:00 trading hour.`, metrics: { phase: 'TRADING', hour } });
      }
      return { item_no: ++itemNo, txn_no: null, day: d, hour, product_id: pid, qty, unit_price_cents: p.unit_price_cents, line_total_cents: qty * p.unit_price_cents, cogs_cents: cogs, is_substitute: isSub ? 1 : 0, substitute_for: subFor, _movements: movements };
    }

    // ---- CLOSING ----
    addCash(day, 'SALES_REVENUE', revenueToday, 'DAY', day, `Sales revenue from ${txnToday} transactions`);
    const stock = new Map();
    for (const p of products) {
      const s = ds.get(p.product_id);
      brain.observeDay(p.product_id, { observedDemand: s.firstChoiceSold + s.unmet, soldOut: s.soldOutHour !== null, received: s.received, expired: s.expired });
      stock.set(p.product_id, { closingQty: sellable.get(p.product_id), lots: lots.get(p.product_id).map((l) => ({ expiry_day: l.expiry_day, remaining: l.remaining })) });
    }
    const decision = brain.closeOfDay({ day, isLastDay: day === days, cashCents: cash, stock });
    for (const o of decision.orders) {
      const rec = { order_no: ++orderNo, order_day: day, arrival_day: day + 1, product_id: o.productId, product_class: o.productClass, reason: o.reason, priority: o.priority, forecast_daily_demand: o.forecast, usable_stock_at_order: o.usable, target_stock: o.target, qty_requested: o.qtyRequested, qty_ordered: o.qtyOrdered, unit_cost_cents: o.unitCost, total_cost_cents: o.totalCost, cash_before_cents: cash, cash_after_cents: cash - o.totalCost, cash_constrained: o.constrained ? 1 : 0 };
      if (rec.cash_before_cents !== o.cashBefore) throw new Error('Cash sequence mismatch');
      o.order_no = rec.order_no;
      addCash(day, 'REPLENISHMENT_ORDER', -o.totalCost, 'ORDER', rec.order_no, `Order ${rec.order_no}: ${o.qtyOrdered} x ${o.productId}`);
      R.orders.push(rec);
      pendingOrders.push(rec);
    }
    for (const e of decision.events) addEvent(day, null, 'CLOSING', e);

    // ---- daily records ----
    let units = 0, revenue = 0, cogs = 0, woUnits = 0, woValue = 0, recUnits = 0, recValue = 0, lostUnits = 0, lostRevenue = 0, stockouts = 0;
    const closing = inventoryValue();
    for (const p of products) {
      const s = ds.get(p.product_id);
      const closingQty = sellable.get(p.product_id);
      const closingValue = lots.get(p.product_id).reduce((a, l) => a + l.remaining * l.unit_cost_cents, 0);
      let usable = 0;
      for (const l of lots.get(p.product_id)) if (l.expiry_day === null || l.expiry_day > day + 1) usable += l.remaining;
      R.productState.push({ day, product_id: p.product_id, opening_qty: prevClosingQty.get(p.product_id), received_qty: s.received, expired_qty: s.expired, sold_qty: s.sold, closing_qty: closingQty, closing_value_cents: closingValue, lost_units: s.lostUnits, sold_out_hour: s.soldOutHour, forecast_daily_demand: Math.round(brain.forecast(p.product_id, day) * 100) / 100, usable_tomorrow: usable });
      prevClosingQty.set(p.product_id, closingQty);
      units += s.sold; woUnits += s.expired; woValue += s.expiredValue; recUnits += s.received; recValue += s.receivedValue; lostUnits += s.lostUnits; lostRevenue += s.lostRevenue;
      if (s.soldOutHour !== null) stockouts++;
    }
    const todaysTxns = R.transactions.filter((x) => x.day === day);
    for (const x of todaysTxns) { revenue += x.total_cents; cogs += x.cogs_cents; }
    const todaysOrders = R.orders.filter((o) => o.order_day === day);
    R.summary.push({
      day, weekday, day_type: dayType, rain: rain ? 1 : 0, customers: nCustomers, transactions: txnToday, walkouts: nCustomers - txnToday,
      units_sold: units, revenue_cents: revenue, cogs_cents: cogs, gross_profit_cents: revenue - cogs, writeoff_units: woUnits, writeoff_value_cents: woValue,
      received_units: recUnits, received_value_cents: recValue, replenishment_orders: todaysOrders.length,
      replenishment_units: todaysOrders.reduce((a, o) => a + o.qty_ordered, 0), replenishment_spend_cents: todaysOrders.reduce((a, o) => a + o.total_cost_cents, 0),
      opening_cash_cents: openingCash, closing_cash_cents: cash, opening_inventory_units: opening.units, closing_inventory_units: closing.units,
      opening_inventory_value_cents: opening.value, closing_inventory_value_cents: closing.value, stockout_events: stockouts,
      lost_units: lostUnits, lost_revenue_cents: lostRevenue, brain_events: R.events.length - dayEventStart,
    });
    prevClosing = closing;
  }

  for (const ev of R.events) { if (ev._order) ev.order_no = ev._order.order_no ?? null; delete ev._order; }
  for (const it of R.items) delete it._movements;
  for (const l of R.lots) delete l.remaining;
  return R;
}
