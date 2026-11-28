// Opening-order sizing shared by scripts/planOpeningInventory.js and scripts/check.js.
// Each product gets enough opening stock for a set number of days of the demand the customer model
// expects, by product class (openingPlan in modelConfig.js), rounded up to whole supplier cases.
import { productClass } from './modelConfig.js';
import { expectedDailyDemand } from './demandPlanner.js';

export function planOpening(products, config) {
  const demand = expectedDailyDemand(products, config);
  const plan = config.openingPlan;
  return products.map((p) => {
    const d = demand[p.product_id] || 0;
    const cls = productClass(p, config.brain);
    let cover;
    if (cls === 'FRESH_DAILY') cover = plan.freshCoverDays;
    else if (cls === 'SHORT_LIFE') cover = Math.min(plan.shortLifeMaxCoverDays, p.shelf_life_days - plan.shortLifeBufferDays);
    else if (cls === 'LONG_LIFE') cover = Math.min(plan.longLifeMaxCoverDays, p.shelf_life_days * plan.longLifeShelfFraction);
    else cover = plan.ambientCoverDays;
    let qty = Math.ceil(d * Math.max(cover, 0.5));
    if (cls === 'AMBIENT') qty = Math.max(qty, plan.minAmbientUnits);
    if (cls === 'LONG_LIFE') qty = Math.max(qty, plan.minLongLifeUnits);
    qty = Math.max(p.case_pack, Math.ceil(qty / p.case_pack) * p.case_pack);
    return { ...p, initial_qty: qty, _class: cls, _demand: d };
  });
}
