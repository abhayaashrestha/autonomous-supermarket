// The Autonomous Store Brain.
// It sees only what an operator could see: closing stock by lot, its own record of daily sales,
// unmet requests, receipts and write-offs, and the operating cash balance. It does not see the
// customer model. Every decision is returned as an event with the measurements behind it.

const round2 = (x) => Math.round(x * 100) / 100;
const money = (c) => `A$${(c / 100).toFixed(2)}`;

export function createStoreBrain(config, products) {
  const bc = config.brain;
  const fresh = bc.classes.FRESH_DAILY;
  const byId = new Map(products.map((p) => [p.product_id, p]));
  const mem = new Map();
  for (const p of products) {
    mem.set(p.product_id, {
      demand: [], // observed first-choice demand per day (units sold as first choice + unmet units)
      soldOut: [], // 1 if the product was unavailable at some point that day
      received: [],
      expired: [],
      freshFactor: fresh.initialFreshFactor,
      slowFlagged: false,
      slowNoticeDay: null,
    });
  }

  // Demand forecast for tomorrow: rolling mean of observed demand, blended with the planning prior
  // during the first days of trading.
  function forecast(pid, day) {
    const m = mem.get(pid);
    const window = Math.min(bc.demandWindowDays, m.demand.length);
    const recent = m.demand.slice(-window);
    const sum = recent.reduce((s, x) => s + x, 0);
    const priorWeight = Math.max(0, bc.priorBlendDays - window);
    const prior = byId.get(pid).planned_daily_demand;
    if (window + priorWeight === 0) return prior;
    return (priorWeight * prior + sum) / (priorWeight + window);
  }

  function observeDay(pid, { observedDemand, soldOut, received, expired }) {
    const m = mem.get(pid);
    m.demand.push(observedDemand);
    m.soldOut.push(soldOut ? 1 : 0);
    m.received.push(received);
    m.expired.push(expired);
  }

  function policyFor(p, D) {
    const cls = p.product_class;
    const L = p.shelf_life_days;
    if (cls === 'FRESH_DAILY') {
      const factor = mem.get(p.product_id).freshFactor;
      return { cls, reorderPoint: null, target: Math.ceil(D * factor), factor };
    }
    const c = bc.classes[cls];
    let coverDays = c.targetCoverDays;
    if (cls === 'SHORT_LIFE') coverDays = Math.min(c.targetCoverDays, L - c.shelfLifeBufferDays);
    if (cls === 'LONG_LIFE') coverDays = Math.min(c.targetCoverDays, L * c.maxShelfLifeFraction);
    const reorderPoint = D * Math.min(c.reorderPointDays, coverDays);
    return { cls, reorderPoint, target: Math.ceil(D * coverDays), coverDays };
  }

  function roundToPack(p, need) {
    if (need <= 0) return 0;
    const pack = p.case_pack;
    if (!p.perishable) return Math.ceil(need / pack) * pack; // ambient: whole cases, round up
    // perishable: nearest whole case (at least one) to avoid building stock that will expire
    return Math.max(pack, Math.round(need / pack) * pack);
  }

  function weeklyFreshReview(day, events) {
    if (day % fresh.reviewEveryDays !== 0) return;
    for (const p of products) {
      if (p.product_class !== 'FRESH_DAILY') continue;
      const m = mem.get(p.product_id);
      const n = fresh.reviewEveryDays;
      const rec = m.received.slice(-n).reduce((s, x) => s + x, 0);
      const exp = m.expired.slice(-n).reduce((s, x) => s + x, 0);
      const soldOutDays = m.soldOut.slice(-n).reduce((s, x) => s + x, 0);
      const rate = rec > 0 ? exp / rec : 0;
      const before = m.freshFactor;
      let reason = null;
      if (rate > fresh.writeOffRateHigh && m.freshFactor > fresh.minFactor) {
        m.freshFactor = Math.max(fresh.minFactor, round2(m.freshFactor - fresh.factorStep));
        reason = `write-off rate ${(rate * 100).toFixed(1)}% exceeded ${(fresh.writeOffRateHigh * 100).toFixed(0)}%`;
      } else if (soldOutDays >= fresh.soldOutDaysHigh && rate < fresh.writeOffRateLowForIncrease && m.freshFactor < fresh.maxFactor) {
        m.freshFactor = Math.min(fresh.maxFactor, round2(m.freshFactor + fresh.factorStep));
        reason = `sold out on ${soldOutDays} of the last ${n} days with write-off only ${(rate * 100).toFixed(1)}%`;
      }
      if (reason) {
        events.push({
          type: 'POLICY_ADJUST', productId: p.product_id, severity: 'info',
          message: `Weekly fresh review: order factor ${before.toFixed(2)} -> ${m.freshFactor.toFixed(2)} because ${reason}.`,
          metrics: { factorBefore: before, factorAfter: m.freshFactor, receivedUnits7d: rec, expiredUnits7d: exp, writeOffRate7d: round2(rate), soldOutDays7d: soldOutDays },
        });
      }
    }
  }

  // ctx: { day, isLastDay, cashCents, stock: Map(pid -> { closingQty, lots: [{expiry_day, remaining}], soldOutToday }) }
  function closeOfDay(ctx) {
    const { day, isLastDay } = ctx;
    const events = [];
    const desired = [];
    weeklyFreshReview(day, events);

    for (const p of products) {
      const pid = p.product_id;
      const st = ctx.stock.get(pid);
      const m = mem.get(pid);
      const D = forecast(pid, day);
      const S = st.closingQty;
      let U = 0; // usable tomorrow: excludes units that expire at tomorrow's opening
      let lastDayUnits = 0; // units whose final sellable day is tomorrow
      let expiringAtNextOpen = 0;
      for (const lot of st.lots) {
        if (lot.remaining <= 0) continue;
        if (lot.expiry_day === null || lot.expiry_day > day + 1) U += lot.remaining;
        if (lot.expiry_day === day + 1) expiringAtNextOpen += lot.remaining;
        if (lot.expiry_day === day + 2) lastDayUnits += lot.remaining;
      }
      const pol = policyFor(p, D);
      const base = { forecast: round2(D), closingStock: S, usableTomorrow: U, productClass: pol.cls };

      // Expiry: identify stock approaching expiry.
      if (p.perishable) {
        const atRisk = Math.max(0, Math.floor(lastDayUnits - D));
        if (expiringAtNextOpen > 0 || atRisk > 0) {
          const value = (expiringAtNextOpen + atRisk) * p.unit_cost_cents;
          events.push({
            type: 'NEAR_EXPIRY', productId: pid, severity: value >= 5000 ? 'medium' : 'low',
            message: `${expiringAtNextOpen} unsold unit(s) expire at next opening${atRisk > 0 ? `; ${atRisk} more exceed tomorrow's forecast on their final sellable day` : ''}. Excluded from usable stock so tomorrow's order is reduced.`,
            metrics: { ...base, expiringAtNextOpen, lastDayUnits, atRiskUnits: atRisk, valueAtRiskCents: value },
          });
        }
      }

      // Slow-moving stock: high cover relative to observed demand, not explained by recent stockouts.
      if (day >= bc.slowMover.fromDay && (pol.cls === 'AMBIENT' || pol.cls === 'LONG_LIFE')) {
        const cover = S / Math.max(D, 0.05);
        const threshold = pol.cls === 'LONG_LIFE' ? Math.min(bc.slowMover.coverDaysThreshold, p.shelf_life_days) : bc.slowMover.coverDaysThreshold;
        const recentSoldOut = m.soldOut.slice(-7).some((x) => x === 1);
        // Hysteresis: flag above the threshold, clear only once cover falls below 75% of it.
        const slow = m.slowFlagged
          ? S > 0 && cover > threshold * bc.slowMover.clearBelowFraction && !recentSoldOut
          : S > 0 && cover > threshold && !recentSoldOut;
        const metrics = { ...base, coverDays: round2(cover), thresholdDays: threshold, stockValueCents: S * p.unit_cost_cents };
        if (slow && !m.slowFlagged) {
          m.slowFlagged = true;
          m.slowNoticeDay = day;
          events.push({ type: 'SLOW_MOVER', productId: pid, severity: 'low', message: `Slow mover flagged: ${S} units = ${cover.toFixed(1)} days of cover at ${D.toFixed(2)}/day (threshold ${threshold} days). Replenishment suppressed; ${money(S * p.unit_cost_cents)} of stock referred to manager for range/markdown review.`, metrics: { ...metrics, notice: 'FLAGGED' } });
        } else if (slow && m.slowFlagged && day - m.slowNoticeDay >= bc.slowMover.reminderEveryDays) {
          m.slowNoticeDay = day;
          events.push({ type: 'SLOW_MOVER', productId: pid, severity: 'low', message: `Slow mover still flagged: ${S} units = ${cover.toFixed(1)} days of cover. Replenishment remains suppressed.`, metrics: { ...metrics, notice: 'REMINDER' } });
        } else if (!slow && m.slowFlagged) {
          m.slowFlagged = false;
          events.push({ type: 'SLOW_MOVER_CLEARED', productId: pid, severity: 'info', message: `Slow-mover flag cleared: cover now ${cover.toFixed(1)} days.`, metrics: { ...metrics, notice: 'CLEARED' } });
        }
      }

      // Replenishment need.
      let condition = null;
      let need = 0;
      if (pol.cls === 'FRESH_DAILY') {
        need = pol.target - U;
        if (need > 0) condition = S === 0 ? 'SOLD_OUT' : 'FRESH_DAILY';
      } else if (D > 0 && U <= pol.reorderPoint) {
        condition = S === 0 ? 'SOLD_OUT' : 'LOW_STOCK';
        need = pol.target - U;
      }
      if (!condition) continue;
      if (m.slowFlagged) continue; // never replenish a flagged slow mover
      const qty = roundToPack(p, need);
      const detail = { ...base, reorderPoint: pol.reorderPoint === null ? null : round2(pol.reorderPoint), targetStock: pol.target, freshFactor: pol.factor ?? null, coverDaysTarget: pol.coverDays ?? null };
      const conditionEvent = condition === 'LOW_STOCK'
        ? { type: 'LOW_STOCK', productId: pid, severity: 'medium', message: `Low stock: ${U} usable units at or below reorder point ${pol.reorderPoint.toFixed(1)} (forecast ${D.toFixed(2)}/day).`, metrics: detail }
        : condition === 'SOLD_OUT' && pol.cls !== 'FRESH_DAILY'
          ? { type: 'SOLD_OUT_RESPONSE', productId: pid, severity: 'high', message: `Closed sold out (forecast ${D.toFixed(2)}/day). Priority replenishment requested.`, metrics: detail }
          : condition === 'SOLD_OUT'
            ? { type: 'SOLD_OUT_RESPONSE', productId: pid, severity: 'medium', message: `Short-life line closed sold out. Next fresh order sized to forecast ${D.toFixed(2)} x factor ${pol.factor.toFixed(2)}.`, metrics: detail }
            : null;
      if (conditionEvent) events.push(conditionEvent);
      if (qty <= 0) continue;
      const priority = condition === 'SOLD_OUT' ? 1 : condition === 'FRESH_DAILY' ? 2 : 3;
      const dailyGrossProfit = D * (p.unit_price_cents - p.unit_cost_cents);
      desired.push({ product: p, condition, priority, qty, D, U, target: pol.target, dailyGrossProfit, conditionEvent, detail });
    }

    // Final day: report conditions but place no orders (no Day 61 in the horizon).
    if (isLastDay) {
      for (const d of desired) {
        if (d.conditionEvent) d.conditionEvent.message += ' No order placed: Day 60 is the final simulated day.';
      }
      events.push({ type: 'END_OF_HORIZON', productId: null, severity: 'info', message: `Day ${day} is the final simulated day: ${desired.length} replenishment need(s) identified but no orders placed (stock could not arrive within the horizon).`, metrics: { needsIdentified: desired.length, productIds: desired.map((d) => d.product.product_id) } });
      return { events, orders: [] };
    }

    // Cash-constrained allocation: highest priority first, then highest expected daily gross profit.
    desired.sort((a, b) => a.priority - b.priority || b.dailyGrossProfit - a.dailyGrossProfit);
    let cash = ctx.cashCents;
    const reserve = bc.cash.minimumReserveCents;
    const orders = [];
    for (const d of desired) {
      const p = d.product;
      const available = Math.max(0, cash - reserve);
      let qty = d.qty;
      let constrained = false;
      if (qty * p.unit_cost_cents > available) {
        constrained = true;
        let affordable = Math.floor(available / p.unit_cost_cents);
        if (!p.perishable) affordable = Math.floor(affordable / p.case_pack) * p.case_pack;
        qty = affordable;
      }
      if (constrained) {
        events.push({
          type: 'CASH_CONSTRAINED', productId: p.product_id, severity: 'high',
          message: `Cash constraint: requested ${d.qty} units (${money(d.qty * p.unit_cost_cents)}) but only ${money(available)} available above the ${money(reserve)} reserve; approved ${qty}.`,
          metrics: { requestedQty: d.qty, approvedQty: qty, cashBeforeCents: cash, availableCents: available, reserveCents: reserve },
          linkOrder: qty > 0,
        });
      }
      if (qty <= 0) continue;
      const cost = qty * p.unit_cost_cents;
      const order = {
        productId: p.product_id, productClass: p.product_class, reason: d.condition, priority: d.priority,
        forecast: round2(d.D), usable: d.U, target: d.target, qtyRequested: d.qty, qtyOrdered: qty,
        unitCost: p.unit_cost_cents, totalCost: cost, cashBefore: cash, cashAfter: cash - cost, constrained,
      };
      cash -= cost;
      orders.push(order);
      if (d.conditionEvent) {
        d.conditionEvent.order = order;
        d.conditionEvent.message += ` Ordered ${qty} for next-day arrival (${money(cost)}).`;
      }
      if (constrained) events[events.length - 1].order = order;
      events.push({
        type: 'REORDER', productId: p.product_id, severity: 'info', order,
        message: `Replenishment (${d.condition.replace('_', ' ').toLowerCase()}): ordered ${qty} x ${p.name} = ${money(cost)}; usable ${d.U} -> target ${d.target}. Arrives Day ${day + 1}.`,
        metrics: { ...d.detail, qtyRequested: d.qty, qtyOrdered: qty, costCents: cost, cashBeforeCents: order.cashBefore, cashAfterCents: order.cashAfter },
      });
    }
    if (cash < bc.cash.lowCashWarningCents) {
      events.push({ type: 'LOW_CASH', productId: null, severity: 'high', message: `Operating cash after orders is ${money(cash)}, below the ${money(bc.cash.lowCashWarningCents)} warning level.`, metrics: { cashAfterOrdersCents: cash } });
    }
    return { events, orders };
  }

  return { forecast, observeDay, closeOfDay, freshFactor: (pid) => mem.get(pid).freshFactor };
}
