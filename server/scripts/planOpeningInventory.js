// Opening-inventory planner.
// Reads data/seed/catalogue_draft.csv (your product decisions), checks it, sizes each product's
// opening quantity from the expected demand of the customer model and the openingPlan settings in
// src/sim/modelConfig.js, checks the total against the A$40,000 budget, and (with "write") saves
// data/seed/catalogue.json, which a NEW database loads as its catalogue.
//
// Usage:  npm run plan-opening            preview and check only
//         npm run plan-opening -- write   check, then save catalogue.json
//
// Run it again whenever you change the catalogue OR the customer model (traffic calibration),
// because opening quantities depend on both.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultModelConfig, CATEGORIES } from '../src/sim/modelConfig.js';
import { expectedCustomerSummary } from '../src/sim/demandPlanner.js';
import { planOpening } from '../src/sim/openingPlan.js';
import { FOCUS } from '../src/reports/findings.js';
import { readCsv } from './lib/csv.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const seedDir = path.join(here, '..', 'data', 'seed');
const csvPath = path.join(seedDir, 'catalogue_draft.csv');
const config = defaultModelConfig();
const errors = [];
const warnings = [];

const { header, rows } = readCsv(fs.readFileSync(csvPath, 'utf8'));
const REQUIRED = ['product_id', 'name', 'category', 'unit_cost_cents', 'unit_price_cents', 'perishable', 'shelf_life_days', 'popularity', 'case_pack'];
const missing = REQUIRED.filter((c) => !header.includes(c));
if (missing.length) {
  console.error(`catalogue_draft.csv is missing column(s): ${missing.join(', ')}.\nThe first line must be: ${REQUIRED.join(',')}`);
  process.exit(1);
}

const yes = (v) => ['1', 'true', 'yes', 'y'].includes(String(v).trim().toLowerCase());
const no = (v) => ['0', 'false', 'no', 'n', ''].includes(String(v).trim().toLowerCase());
const intOf = (v) => (/^\s*\d+\s*$/.test(String(v)) ? Number(v) : NaN);
const seen = new Set();
const products = [];
rows.forEach((o, i) => {
  const line = i + 2; // header is line 1
  const where = `line ${line}${o.product_id ? ` (${o.product_id})` : ''}`;
  const id = String(o.product_id || '').trim();
  const name = String(o.name || '').trim();
  const category = String(o.category || '').trim().toUpperCase();
  const cost = intOf(o.unit_cost_cents);
  const price = intOf(o.unit_price_cents);
  const shelf = String(o.shelf_life_days || '').trim();
  const popularity = Number(String(o.popularity).trim());
  const pack = intOf(o.case_pack);
  if (!/^[A-Za-z0-9_-]{1,12}$/.test(id)) errors.push(`${where}: product_id must be 1-12 letters, digits, - or _ (no spaces).`);
  else if (seen.has(id)) errors.push(`${where}: product_id ${id} is used twice.`);
  seen.add(id);
  if (!name) errors.push(`${where}: name is empty.`);
  if (!CATEGORIES[category]) errors.push(`${where}: category "${o.category}" must be one of ${Object.keys(CATEGORIES).join(', ')}.`);
  if (!(cost > 0)) errors.push(`${where}: unit_cost_cents must be a whole number of cents above 0 (e.g. 380 for A$3.80).`);
  if (!(price > 0)) errors.push(`${where}: unit_price_cents must be a whole number of cents above 0.`);
  if (cost > 0 && price > 0 && price <= cost) errors.push(`${where}: selling price (${price}) must be higher than cost (${cost}).`);
  else if (cost > 0 && price > 0 && 1 - cost / price < 0.1) warnings.push(`${where}: margin is only ${((1 - cost / price) * 100).toFixed(0)}%.`);
  let perishable;
  if (yes(o.perishable)) perishable = true;
  else if (no(o.perishable)) perishable = false;
  else errors.push(`${where}: perishable must be 1 or 0.`);
  let shelfLife = null;
  if (perishable) {
    shelfLife = intOf(shelf);
    if (!(shelfLife >= 1)) { errors.push(`${where}: a perishable product needs shelf_life_days of 1 or more.`); shelfLife = null; }
  } else if (perishable === false && shelf !== '') warnings.push(`${where}: shelf_life_days is ignored because perishable is 0.`);
  if (!(popularity > 0)) errors.push(`${where}: popularity must be a number above 0.`);
  if (!(pack >= 1)) errors.push(`${where}: case_pack must be a whole number of 1 or more.`);
  products.push({ product_id: id, name, category, unit_cost_cents: cost, unit_price_cents: price, perishable: !!perishable, shelf_life_days: shelfLife, popularity, case_pack: pack });
});

// Catalogue-level checks.
const present = new Set(products.map((p) => p.category));
for (const cat of Object.keys(CATEGORIES)) if (!present.has(cat)) warnings.push(`No ${CATEGORIES[cat]} products: shopping missions will pick from the other categories instead.`);
if (products.length < 40 || products.length > 80) warnings.push(`${products.length} products: the brief suggests roughly 40-80.`);
const ids = new Set(products.map((p) => p.product_id));
const addOn = config.shopping.weatherAddOn?.productId;
if (addOn && !ids.has(addOn)) errors.push(`modelConfig.js shopping.weatherAddOn.productId is "${addOn}", which is not in the catalogue. Set it to your umbrella-type product's ID.`);
for (const [role, id] of Object.entries(FOCUS)) if (!ids.has(id)) errors.push(`FOCUS.${role} in server/src/reports/findings.js is "${id}", which is not in the catalogue. Set it to one of your product IDs.`);

if (errors.length) {
  console.error(`\ncatalogue_draft.csv has ${errors.length} problem(s). Nothing was saved.\n`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  for (const w of warnings) console.error(`  ! ${w}`);
  process.exit(1);
}

// Size the opening order.
const planned = planOpening(products, config);
let total = 0;
const byCat = {};
const lines = [];
for (const p of planned) {
  const value = p.initial_qty * p.unit_cost_cents;
  total += value;
  byCat[p.category] = (byCat[p.category] || 0) + value;
  lines.push(`  ${p.product_id.padEnd(5)} ${p.name.slice(0, 30).padEnd(30)} ${p._class.padEnd(11)} ${p._demand.toFixed(1).padStart(6)}/day  ${String(p.initial_qty).padStart(5)} units  A$${(value / 100).toFixed(2).padStart(9)}`);
}
const toSave = planned.map(({ _class, _demand, ...p }) => p);
const aud = (c) => `A$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cust = expectedCustomerSummary(config);
console.log(`Opening plan for ${planned.length} products (expected ${cust.avgPerDay.toFixed(0)} customers/day; source: ${config.traffic.source ?? 'assumed'})`);
console.log(lines.join('\n'));
console.log('\nOpening cost by category:');
for (const [cat, v] of Object.entries(byCat)) console.log(`  ${CATEGORIES[cat].padEnd(28)} ${aud(v)}`);
for (const w of warnings) console.log(`  ! ${w}`);
const budget = config.finance.openingInventoryBudgetCents;
console.log(total <= budget ? `\nWITHIN BUDGET: ${aud(total)} of ${aud(budget)}` : `\nOVER BUDGET by ${aud(total - budget)} (${aud(total)} of ${aud(budget)}). Lower ambientCoverDays under openingPlan in modelConfig.js, or reduce popularity of expensive lines.`);
if (process.argv.includes('write')) {
  if (total > budget) { console.error('Not saved: the opening inventory exceeds the budget.'); process.exit(1); }
  fs.writeFileSync(path.join(seedDir, 'catalogue.json'), JSON.stringify(toSave, null, 2));
  console.log('Saved data/seed/catalogue.json. It loads only into a NEW database: run "npm run create-submitted-run -- <seed> --replace" next.');
} else {
  console.log('Preview only. Run "npm run plan-opening -- write" to save it.');
}
