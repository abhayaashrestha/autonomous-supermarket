// Analytical expectation of daily demand implied by the declared customer model.
// Used (1) to size the opening inventory and (2) as the Store Brain's planning prior for the first
// trading days, before it has its own observed demand. It ignores stockouts and substitution.

import { weekdayOf, isWeekend } from './modelConfig.js';

function expectedPicks(picks) {
  return Object.entries(picks).reduce((s, [k, p]) => s + Number(k) * p, 0);
}

function missionShares(config, dayType) {
  const hourly = config.hourlyProfile[dayType];
  const bands = config.missions.mixByHourBand[dayType];
  const shares = {};
  for (const [h, w] of Object.entries(hourly)) {
    const band = bands.find((b) => Number(h) >= b.fromHour && Number(h) <= b.toHour);
    for (const [m, p] of Object.entries(band.mix)) shares[m] = (shares[m] || 0) + w * p;
  }
  return shares;
}

// Expected units per customer for each category on a given day type.
function unitsPerCustomerByCategory(config, dayType, present) {
  const shares = missionShares(config, dayType);
  const out = {};
  for (const [m, share] of Object.entries(shares)) {
    const def = config.missions.definitions[m];
    const picks = expectedPicks(def.picks);
    const weights = Object.entries(def.categoryWeights).filter(([cat]) => !present || present.has(cat));
    const sum = weights.reduce((a, [, w]) => a + w, 0);
    if (sum <= 0) continue;
    for (const [cat, w] of weights) {
      const qty = 1 + (config.shopping.secondUnitProbability[cat] || 0);
      out[cat] = (out[cat] || 0) + share * picks * (w / sum) * qty;
    }
  }
  return out;
}

export function expectedCustomers(config, weekday) {
  const t = config.traffic;
  const weatherFactor = 1 - t.weather.rainProbability + t.weather.rainProbability * t.weather.rainTrafficFactor;
  return t.baseDailyCustomers * t.dayOfWeekFactors[weekday] * weatherFactor;
}

// Returns { [productId]: expected units per day averaged across the simulation horizon }.
export function expectedDailyDemand(products, config) {
  const days = config.store.simulationDays;
  const popByCat = {};
  for (const p of products) popByCat[p.category] = (popByCat[p.category] || 0) + p.popularity;
  const present = new Set(products.map((p) => p.category));
  const perType = { weekday: unitsPerCustomerByCategory(config, 'weekday', present), weekend: unitsPerCustomerByCategory(config, 'weekend', present) };
  const addOn = config.shopping.weatherAddOn;
  const rainP = config.traffic.weather.rainProbability;
  const totals = Object.fromEntries(products.map((p) => [p.product_id, 0]));
  for (let d = 1; d <= days; d++) {
    const wd = weekdayOf(d, config);
    const type = isWeekend(wd) ? 'weekend' : 'weekday';
    const customers = expectedCustomers(config, wd);
    for (const p of products) {
      const catUnits = perType[type][p.category] || 0;
      totals[p.product_id] += customers * catUnits * (p.popularity / popByCat[p.category]);
    }
    if (addOn && totals[addOn.productId] !== undefined) {
      const t = config.traffic;
      const base = t.baseDailyCustomers * t.dayOfWeekFactors[wd];
      totals[addOn.productId] += base * (rainP * t.weather.rainTrafficFactor * addOn.rainProbabilityPerCustomer + (1 - rainP) * addOn.dryProbabilityPerCustomer);
    }
  }
  for (const k of Object.keys(totals)) totals[k] = totals[k] / days;
  return totals;
}

export function expectedCustomerSummary(config) {
  const days = config.store.simulationDays;
  let total = 0;
  let wd = 0;
  let we = 0;
  let nwd = 0;
  let nwe = 0;
  for (let d = 1; d <= days; d++) {
    const w = weekdayOf(d, config);
    const c = expectedCustomers(config, w);
    total += c;
    if (isWeekend(w)) { we += c; nwe++; } else { wd += c; nwd++; }
  }
  return { avgPerDay: total / days, avgWeekday: wd / nwd, avgWeekend: we / nwe, weekdays: nwd, weekendDays: nwe };
}
