// Model Declaration for a run. All parameter values come from the run's own frozen configuration
// and product snapshot, so the declaration always describes the model that actually produced the run.

import { expectedCustomerSummary } from '../sim/demandPlanner.js';
import { CATEGORIES, defaultModelConfig } from '../sim/modelConfig.js';

const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const aud = (c) => `A$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const mean = (dist) => Object.entries(dist).reduce((s, [k, p]) => s + Number(k) * p, 0);

export function buildDeclaration(db, runId) {
  const run = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
  const c = JSON.parse(run.config_json);
  const products = db.prepare('SELECT * FROM run_products WHERE run_id = ? ORDER BY product_id').all(runId);
  const cust = expectedCustomerSummary(c);
  const plan = c.openingPlan ?? defaultModelConfig().openingPlan; // runs created before openingPlan existed used these values
  const t = c.traffic;
  const b = c.brain;
  const classCount = (k) => products.filter((p) => p.product_class === k).length;
  const classNames = (k) => products.filter((p) => p.product_class === k).map((p) => p.name).join(', ');
  const perishable = products.filter((p) => p.perishable);
  const totalCost = products.reduce((s, p) => s + p.unit_cost_cents * p.initial_qty, 0);
  const totalRetail = products.reduce((s, p) => s + p.unit_price_cents * p.initial_qty, 0);

  // Customer-activity wording is generated from the run's own parameters, so it stays true after
  // the arrival pattern is calibrated (npm run calibrate-traffic -- <csv> --apply).
  const source = t.source || 'Assumed (not calibrated to sensor data)';
  const calibrated = !/^assumed/i.test(source);
  const dow = Object.entries(t.dayOfWeekFactors);
  const busiest = dow.reduce((a, b) => (b[1] > a[1] ? b : a));
  const quietest = dow.reduce((a, b) => (b[1] < a[1] ? b : a));
  const wdF = dow.filter(([d]) => !['Sat', 'Sun'].includes(d)).reduce((a, [, v]) => a + v, 0) / 5;
  const weF = (t.dayOfWeekFactors.Sat + t.dayOfWeekFactors.Sun) / 2;
  const dayName = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
  const dowSentence = `${calibrated ? `Day-of-week and hourly traffic patterns are measured from pedestrian counts (${source}). The capture rate, the share of passing pedestrians who shop at the store, is an assumption.` : 'Traffic factors are reasoned assumptions: the site depends on CBD office workers, students and commuters, so weekdays are expected to be busier than weekends.'} ${dayName[busiest[0]]} is busiest (×${busiest[1].toFixed(2)}) and ${dayName[quietest[0]]} quietest (×${quietest[1].toFixed(2)}); weekend days average ${pct(weF / wdF)} of a weekday.`;
  const peakText = (profile) => {
    const hrs = Object.entries(profile).map(([h, v]) => [Number(h), v]).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([h]) => h).sort((a, b) => a - b);
    const groups = [];
    for (const h of hrs) { const g = groups[groups.length - 1]; if (g && h === g[1] + 1) g[1] = h; else groups.push([h, h]); }
    const fmtH = (h) => `${String(h).padStart(2, '0')}:00`;
    const list = groups.map(([a, b]) => (a === b ? `${fmtH(a)}–${fmtH(a + 1)}` : `${fmtH(a)}–${fmtH(b + 1)}`));
    return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
  };
  const sections = [
    {
      id: 'scope',
      title: 'Scenario and model boundary',
      paragraphs: [
        `${c.store.name} is a fictional small autonomous IGA-style supermarket at ${c.store.location}. It trades ${String(c.store.openHour).padStart(2, '0')}:00–${c.store.closeHour}:00 every day with no staff on site; a company manager monitors it remotely and the Store Brain acts autonomously. The run covers ${c.store.simulationDays} consecutive days, with Day 1 a ${c.store.day1Weekday === 'Mon' ? 'Monday' : c.store.day1Weekday}.`,
        `Opening inventory is funded from the client's maximum ${aud(c.finance.openingInventoryBudgetCents)} inventory budget; this run used ${aud(totalCost)} (${pct(totalCost / c.finance.openingInventoryBudgetCents, 1)}). Unused budget is not operating cash. Operating cash starts at ${aud(c.finance.openingCashCents)} and is the only source of replenishment spending. Rent, fit-out, refrigeration, utilities, insurance, hardware, payment fees and overheads are outside the model, so "gross profit" here is product margin, not store profit.`,
      ],
    },
    {
      id: 'products',
      title: 'Product world',
      paragraphs: [
        `${products.length} products across ${Object.keys(CATEGORIES).length} categories, sized to behave like a small CBD supermarket rather than a single-purpose shop. ${perishable.length} are perishable with shelf lives from ${Math.min(...perishable.map((p) => p.shelf_life_days))} to ${Math.max(...perishable.map((p) => p.shelf_life_days))} days (remaining life on delivery). Prices reflect Melbourne CBD convenience-supermarket levels; margins are set by category (dairy and staples lowest, ready-to-eat and impulse lines highest). Unit cost and selling price are constant for the whole run.`,
        `Opening quantities follow an opening-order plan based on the expected demand implied by the customer model: short-life fresh lines (shelf life ≤ 3 days) ${plan.freshCoverDays} days of demand; 4–10 day lines min(${plan.shortLifeMaxCoverDays}, shelf life − ${plan.shortLifeBufferDays}) days; longer-life perishables min(${plan.longLifeMaxCoverDays}, ${plan.longLifeShelfFraction} × shelf life) days; non-perishables ${plan.ambientCoverDays} days (shelf plus a small backroom). Ranged non-perishable lines carry at least ${plan.minAmbientUnits} units and longer-life perishables at least ${plan.minLongLifeUnits} units as minimum presentation stock, and all quantities are rounded up to whole supplier cases. Opening stock at retail value is ${aud(totalRetail)}.`,
        'Popularity weights (catalogue data) set how often a product is chosen within its category, so demand is deliberately uneven: high-frequency staples (water, milk, cola, sandwiches) sit alongside long-tail lines (olive oil, laundry liquid, charging cables, umbrellas) that sell less than one or two units a day.',
      ],
      table: {
        columns: ['Category', 'Products', 'Perishable', 'Opening units', 'Opening cost'],
        rows: Object.entries(CATEGORIES).map(([k, name]) => {
          const ps = products.filter((p) => p.category === k);
          return [name, ps.length, ps.filter((p) => p.perishable).length, ps.reduce((s, p) => s + p.initial_qty, 0).toLocaleString(), aud(ps.reduce((s, p) => s + p.initial_qty * p.unit_cost_cents, 0))];
        }),
      },
    },
    {
      id: 'customers',
      title: 'How customer activity is generated',
      paragraphs: [
        `Daily customers = ${t.baseDailyCustomers} × day-of-week factor × weather factor × random noise. ${dowSentence} Noise is normally distributed with a standard deviation of ${pct(t.dailyNoiseSd)} (floored at 60% of the expected level).`,
        `Each day is rainy with probability ${pct(t.weather.rainProbability)}; rain reduces footfall to ${pct(t.weather.rainTrafficFactor)} of normal. Expected traffic across the horizon is ${cust.avgPerDay.toFixed(0)} customers per day (${cust.avgWeekday.toFixed(0)} on weekdays, ${cust.avgWeekend.toFixed(0)} on weekends; ${cust.weekdays} weekdays and ${cust.weekendDays} weekend days).`,
        `Customers are spread across trading hours using separate weekday and weekend arrival profiles${calibrated ? ' measured from the same sensor' : ''}. On weekdays the busiest hours are ${peakText(c.hourlyProfile.weekday)}; on weekends they are ${peakText(c.hourlyProfile.weekend)}.`,
      ],
      table: {
        columns: ['', ...Object.keys(t.dayOfWeekFactors)],
        rows: [['Day-of-week factor', ...Object.values(t.dayOfWeekFactors).map((v) => v.toFixed(2))], ['Expected customers (dry day)', ...Object.values(t.dayOfWeekFactors).map((v) => Math.round(t.baseDailyCustomers * v))]],
      },
      table2: {
        columns: ['Hour', ...Object.keys(c.hourlyProfile.weekday).map((h) => `${h}:00`)],
        rows: [['Weekday share', ...Object.values(c.hourlyProfile.weekday).map((v) => pct(v))], ['Weekend share', ...Object.values(c.hourlyProfile.weekend).map((v) => pct(v))]],
      },
    },
    {
      id: 'shopping',
      title: 'How shopping behaviour and product demand are generated',
      paragraphs: [
        'Every customer has one shopping mission, drawn from a mix that depends on the hour and on weekday versus weekend. The mission sets how many product picks the customer makes and which categories those picks come from. Within a category, the product is chosen in proportion to its popularity weight. Each pick buys one unit, or two units with a category-specific probability (for example 30% for loose fruit, 6% for ready-to-eat).',
        `Day-level category shocks (each category's weight multiplied by exp(N(0, ${t.categoryDailyShockSd}))) shift demand between categories from day to day, representing heat, local events and similar factors, without changing customer numbers. On rainy days ${pct(c.shopping.weatherAddOn.rainProbabilityPerCustomer, 1)} of customers add an umbrella to their basket (${pct(c.shopping.weatherAddOn.dryProbabilityPerCustomer, 2)} on dry days), so umbrella demand is driven by weather rather than mission.`,
        `A customer can buy only units that exist and have not expired. If a chosen product has no sellable stock (or not enough), the shortfall is recorded; with probability ${pct(c.shopping.substitutionProbability)} the customer substitutes another in-stock product from the same category, otherwise the units become a lost sale. A customer whose every choice is unavailable leaves without a transaction. The store intends FIFO, but ${pct(c.shopping.freshestFirstProbability)} of purchases of perishable lines with more than one lot on shelf take the newest stock ("date-checking shoppers").`,
      ],
      table: {
        columns: ['Mission', 'Mean picks', 'Category mix'],
        rows: Object.values(c.missions.definitions).map((m) => [m.label, mean(m.picks).toFixed(2), Object.entries(m.categoryWeights).map(([k, w]) => `${CATEGORIES[k]} ${pct(w)}`).join(', ')]),
      },
      table2: {
        columns: ['Day type', 'Hours', ...Object.values(c.missions.definitions).map((m) => m.label)],
        rows: ['weekday', 'weekend'].flatMap((dt) => c.missions.mixByHourBand[dt].map((band) => [dt === 'weekday' ? 'Weekday' : 'Weekend', `${band.fromHour}:00–${band.toHour}:59`, ...Object.keys(c.missions.definitions).map((m) => pct(band.mix[m] || 0))])),
      },
    },
    {
      id: 'perishables',
      title: 'How perishable stock and shelf life are handled',
      paragraphs: [
        'Stock is held in lots. Every opening allocation and every replenishment delivery creates a lot recording its product, receipt day, quantity, unit cost and (for perishables) expiry day. Sales draw units from lots, so the age of every unit sold, held or written off is known.',
        'Expiry convention: a unit received on day r with shelf life L is sellable on days r to r + L − 1 and has expiry day r + L. Opening stock is received on Day 1. At each opening, before customers arrive, every lot that has reached its expiry day is removed from sale and its remaining units are written off at cost. Expired stock therefore cannot be sold, and write-offs reduce inventory value and gross profit after write-off, but not cash (the stock was already paid for).',
      ],
    },
    {
      id: 'brain',
      title: 'How the Store Brain detects conditions and acts',
      paragraphs: [
        "Daily cycle: (1) receive yesterday's orders before opening; (2) remove expired stock; (3) trade; (4) at close, review every product and place orders. Order cost is deducted from operating cash when placed; stock arrives before customers the next day (fixed one-day lead time). On Day 60 the Brain still reports conditions but places no orders, because nothing could arrive within the horizon.",
        `Demand forecast: the Brain does not see the customer model. It forecasts tomorrow's demand as the mean of its own observed demand over the last ${b.demandWindowDays} days, where observed demand = units sold as first choice + units requested but unavailable (so stockouts do not hide demand). During the first ${b.priorBlendDays} days this is blended with the opening-plan estimate, which is phased out as real observations accumulate. The forecast is not day-of-week aware; this is a known limitation discussed in the findings.`,
        'Sold out: recorded the moment a product reaches zero sellable stock (with the hour), or at opening if it starts the day empty. At close, a sold-out product gets top replenishment priority.',
        'Low stock: usable stock for tomorrow (excluding units that expire at tomorrow\'s opening) at or below the reorder point = forecast × reorder-point days for the product class. Low stock triggers an order up to the class target.',
        `Expiry: expired lots are removed at opening (EXPIRY_REMOVED). At close, products with units that will expire at the next opening, or units on their final sellable day beyond tomorrow's forecast, are flagged NEAR_EXPIRY; those units are excluded from usable stock so the next order is reduced.`,
        `Slow-moving stock: from Day ${b.slowMover.fromDay}, a non-perishable or long-life product whose closing stock exceeds ${b.slowMover.coverDaysThreshold} days of forecast demand (or its shelf life, if shorter), with no stockout in the last 7 days, is flagged SLOW_MOVER. Replenishment is suppressed and the stock value is referred to the manager. The flag clears only when cover falls below ${pct(b.slowMover.clearBelowFraction)} of the threshold, to avoid flapping. Reminders are issued every ${b.slowMover.reminderEveryDays} days while flagged.`,
        `Short-life fresh lines (shelf life ≤ ${b.classes.FRESH_DAILY.maxShelfLife} days) are ordered every day: target = tomorrow's forecast × a fresh factor (starting at ${b.classes.FRESH_DAILY.initialFreshFactor.toFixed(2)}) minus usable carry-over. Every ${b.classes.FRESH_DAILY.reviewEveryDays} days the Brain reviews each fresh line: if the 7-day write-off rate exceeded ${pct(b.classes.FRESH_DAILY.writeOffRateHigh)} the factor falls by ${b.classes.FRESH_DAILY.factorStep}; if the line sold out on ${b.classes.FRESH_DAILY.soldOutDaysHigh}+ days with write-off below ${pct(b.classes.FRESH_DAILY.writeOffRateLowForIncrease)} it rises by ${b.classes.FRESH_DAILY.factorStep} (bounded ${b.classes.FRESH_DAILY.minFactor}–${b.classes.FRESH_DAILY.maxFactor}).`,
        `Cash constraint: all desired orders are ranked (sold out first, then daily fresh, then low stock; within each, highest expected daily gross profit first) and funded in that order while cash stays above a ${aud(b.cash.minimumReserveCents)} reserve. An order that would breach the reserve is cut to what is affordable (whole cases for ambient lines) or skipped, and a CASH_CONSTRAINED event records requested versus approved quantities. A LOW_CASH warning is raised if cash after orders is below ${aud(b.cash.lowCashWarningCents)}. Spending can never exceed the cash available.`,
        'Order quantities are rounded to supplier case packs: up for non-perishables, to the nearest whole case (minimum one) for perishables, to limit stock that would expire.',
      ],
      table: {
        columns: ['Product class', 'Products', 'Reorder point', 'Order-up-to target'],
        rows: [
          [b.classes.FRESH_DAILY.label, classCount('FRESH_DAILY'), 'Ordered daily', `Forecast × fresh factor (start ${b.classes.FRESH_DAILY.initialFreshFactor}) − carry-over`],
          [b.classes.SHORT_LIFE.label, classCount('SHORT_LIFE'), `${b.classes.SHORT_LIFE.reorderPointDays} days of forecast`, `min(${b.classes.SHORT_LIFE.targetCoverDays}, shelf life − ${b.classes.SHORT_LIFE.shelfLifeBufferDays}) days`],
          [b.classes.LONG_LIFE.label, classCount('LONG_LIFE'), `${b.classes.LONG_LIFE.reorderPointDays} days of forecast`, `min(${b.classes.LONG_LIFE.targetCoverDays}, ${b.classes.LONG_LIFE.maxShelfLifeFraction} × shelf life) days`],
          [b.classes.AMBIENT.label, classCount('AMBIENT'), `${b.classes.AMBIENT.reorderPointDays} days of forecast`, `${b.classes.AMBIENT.targetCoverDays} days`],
        ],
      },
      classMembers: { FRESH_DAILY: classNames('FRESH_DAILY'), SHORT_LIFE: classNames('SHORT_LIFE'), LONG_LIFE: classNames('LONG_LIFE') },
    },
    {
      id: 'other',
      title: 'Other assumptions that materially affect the result',
      paragraphs: [
        'Suppliers always deliver exactly what was ordered, on time, with no minimum order value. There are no markdowns, promotions or price changes. Sales revenue is received as cash at the point of sale; no payment fees or refunds.',
        'There is no theft, damage or other shrinkage. This is a material simplification for an unattended store, where shrinkage is a real risk, so reported gross profit and write-off are best-case for that reason.',
        'Physical shelf and backroom capacity is not modelled directly; it is approximated by the opening cover and order-up-to targets.',
        'All money is stored and reconciled in integer cents. The simulation uses a seeded random number generator (this run\'s seed is recorded with the run); exact replay is not required, and a new run will produce different but statistically similar results.',
        'This is a pre-operational prototype. Customer volume, timing, missions and product popularity are reasoned assumptions, not measurements; real operating data would be needed to validate and calibrate them before results are used for investment decisions.',
      ],
    },
  ];
  return { run_id: runId, model_version: run.model_version, config_hash: run.config_hash, seed: run.seed, created_at: run.created_at, sections };
}
