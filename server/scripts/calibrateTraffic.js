// Calibrates the customer-arrival pattern from the City of Melbourne Pedestrian Counting System
// (counts per hour). It reads a CSV export, keeps one sensor, and prints:
//   - day-of-week factors (Tuesday = 1.00), for traffic.dayOfWeekFactors
//   - weekday and weekend hourly shares of trading-hours traffic, for hourlyProfile
//   - average pedestrians per trading day, to choose baseDailyCustomers via a capture rate
// It also saves the result to data/seed/traffic_calibration.json as evidence for the README.
//
// Usage:
//   npm run calibrate-traffic -- <file.csv>                      (lists the sensors in the file)
//   npm run calibrate-traffic -- <file.csv> --sensor "Town Hall"  (calibrates from that sensor)
//   options: --months 12 (most recent months used)  --capture 0.01 (share of passers-by who come in)
//            --apply  writes the result into src/sim/modelConfig.js (then re-run npm run plan-opening -- write)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL as pathToFileUrl } from 'node:url';
import { defaultModelConfig, WEEKDAYS } from '../src/sim/modelConfig.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const file = args.find((a, i) => !a.startsWith('--') && !['--sensor', '--months', '--capture'].includes(args[i - 1]));
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
if (!file || !fs.existsSync(file)) {
  console.error('Give the path to the downloaded CSV, e.g. npm run calibrate-traffic -- "C:/Users/me/Downloads/pedestrian.csv" --sensor "Town Hall"');
  process.exit(1);
}
const sensorFilter = opt('sensor', null);
const months = Number(opt('months', 12));
const capture = Number(opt('capture', 0.01));
const config = defaultModelConfig();
const OPEN = config.store.openHour;
const CLOSE = config.store.closeHour; // trading hours OPEN..CLOSE-1

function splitCsv(line, delim) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}
const pick = (header, names) => names.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;

function parseDateHour(dateStr, hourStr) {
  const s = String(dateStr).trim();
  let y, m, d, h = hourStr !== undefined && hourStr !== '' ? Number(String(hourStr).trim().split(':')[0]) : NaN;
  let mt = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}))?/.exec(s);
  if (mt) { [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])]; if (Number.isNaN(h) && mt[4]) h = Number(mt[4]); } else {
    mt = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}))?/.exec(s);
    if (!mt) return null;
    [d, m, y] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
    if (Number.isNaN(h) && mt[4]) h = Number(mt[4]);
  }
  if (Number.isNaN(h)) return null;
  const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const wd = WEEKDAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7];
  return { date, hour: h, weekday: wd, t: Date.UTC(y, m - 1, d) };
}

const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
let header = null;
let delim = ',';
let cols = null;
const sensors = new Map();
const rows = [];
for await (const raw of rl) {
  const line = raw.replace(/^\uFEFF/, '');
  if (!line.trim()) continue;
  if (!header) {
    delim = (line.match(/;/g) || []).length > (line.match(/,/g) || []).length ? ';' : ',';
    header = splitCsv(line, delim).map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
    cols = {
      date: pick(header, ['sensing_date', 'date', 'date_time', 'sensingdate']),
      hour: pick(header, ['hourday', 'hour', 'time']),
      count: pick(header, ['pedestriancount', 'hourly_counts', 'total_of_directions', 'pedestrian_count', 'count']),
      sensor: pick(header, ['sensor_name', 'sensor_description', 'sensor']),
      locId: pick(header, ['location_id', 'sensor_id']),
      loc: pick(header, ['location']),
    };
    if (cols.date < 0 || cols.count < 0 || (cols.sensor < 0 && cols.locId < 0)) {
      console.error(`Unrecognised columns: ${header.join(', ')}. Expected sensing_date, hourday, pedestriancount and sensor_name/location_id.`);
      process.exit(1);
    }
    continue;
  }
  const f = splitCsv(line, delim);
  const name = cols.sensor >= 0 ? f[cols.sensor] : '';
  const locId = cols.locId >= 0 ? f[cols.locId] : '';
  const key = `${name}${locId ? ` (location_id ${locId})` : ''}`;
  sensors.set(key, (sensors.get(key) || 0) + 1);
  if (!sensorFilter) continue;
  const hay = `${name} ${locId} ${cols.loc >= 0 ? f[cols.loc] : ''}`.toLowerCase();
  const fl = sensorFilter.toLowerCase();
  if (!(hay.includes(fl) || locId === sensorFilter)) continue;
  const dh = parseDateHour(f[cols.date], cols.hour >= 0 ? f[cols.hour] : undefined);
  const count = Number(f[cols.count]);
  if (!dh || Number.isNaN(count)) continue;
  rows.push({ ...dh, count, sensor: key });
}

if (!sensorFilter) {
  console.log(`Sensors in ${path.basename(file)} (rows):`);
  [...sensors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60).forEach(([k, v]) => console.log(`  ${k}: ${v}`));
  console.log('\nRe-run with --sensor "<part of the name or the location_id>" to calibrate from one sensor.');
  process.exit(0);
}
if (rows.length === 0) { console.error(`No rows matched --sensor "${sensorFilter}". Run without --sensor to list sensor names.`); process.exit(1); }
const matched = [...new Set(rows.map((r) => r.sensor))];
if (matched.length > 1) console.warn(`Note: --sensor matched ${matched.length} sensors (${matched.join('; ')}); their counts are added together.`);

// Keep the most recent N months of data.
let maxT = -Infinity;
for (const r of rows) if (r.t > maxT) maxT = r.t;
const minT = maxT - months * 30.44 * 86400000;
const days = new Map();
for (const r of rows) {
  if (r.t < minT || r.hour < OPEN || r.hour >= CLOSE) continue;
  const d = days.get(r.date) || { weekday: r.weekday, hours: {} };
  d.hours[r.hour] = (d.hours[r.hour] || 0) + r.count;
  days.set(r.date, d);
}
const tradingHours = CLOSE - OPEN;
const complete = [...days.entries()].filter(([, d]) => Object.keys(d.hours).length >= tradingHours - 1);
if (complete.length < 28) { console.error(`Only ${complete.length} complete days found; download a longer period.`); process.exit(1); }

const byWd = Object.fromEntries(WEEKDAYS.map((w) => [w, []]));
const hourSums = { weekday: {}, weekend: {} };
for (const [, d] of complete) {
  const total = Object.values(d.hours).reduce((a, b) => a + b, 0);
  byWd[d.weekday].push(total);
  const type = d.weekday === 'Sat' || d.weekday === 'Sun' ? 'weekend' : 'weekday';
  for (let h = OPEN; h < CLOSE; h++) hourSums[type][h] = (hourSums[type][h] || 0) + (d.hours[h] || 0);
}
const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(a.length, 1);
const wdAvg = Object.fromEntries(WEEKDAYS.map((w) => [w, avg(byWd[w])]));
const missingDays = WEEKDAYS.filter((w) => byWd[w].length === 0);
if (missingDays.length) { console.error(`No complete days for ${missingDays.join(', ')}; download a longer period.`); process.exit(1); }
const ref = avg(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((w) => wdAvg[w])); // average weekday = factor 1.00
const factors = Object.fromEntries(WEEKDAYS.map((w) => [w, Math.round((wdAvg[w] / ref) * 100) / 100]));
function shares(sums) {
  const total = Object.values(sums).reduce((a, b) => a + b, 0);
  const out = {};
  for (let h = OPEN; h < CLOSE; h++) out[h] = Math.round(((sums[h] || 0) / total) * 1000) / 1000;
  const diff = Math.round((1 - Object.values(out).reduce((a, b) => a + b, 0)) * 1000) / 1000;
  const top = Object.keys(out).reduce((a, b) => (out[a] >= out[b] ? a : b));
  out[top] = Math.round((out[top] + diff) * 1000) / 1000;
  return out;
}
const profile = { weekday: shares(hourSums.weekday), weekend: shares(hourSums.weekend) };
const dates = complete.map(([d]) => d).sort();
const fmtObj = (o) => `{ ${Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(', ')} }`;

console.log(`\nSensor: ${matched.join('; ')}`);
console.log(`Period: ${dates[0]} to ${dates[dates.length - 1]} (${complete.length} complete days, trading hours ${OPEN}:00-${CLOSE}:00)\n`);
console.log('Average pedestrians passing per trading day:');
for (const w of WEEKDAYS) console.log(`  ${w}: ${Math.round(wdAvg[w]).toLocaleString('en-AU')}  (${byWd[w].length} days)`);
console.log(`\nCapture-rate guide (customers on an average weekday = average weekday pedestrians x capture rate):`);
for (const c of [0.005, 0.01, 0.015, 0.02, 0.03]) console.log(`  ${(c * 100).toFixed(1)}% -> baseDailyCustomers: ${Math.round(ref * c)}`);
console.log(`  The current model's ${config.traffic.baseDailyCustomers} customers would be a ${((config.traffic.baseDailyCustomers / ref) * 100).toFixed(2)}% capture rate at this sensor.`);
const base = Math.round(ref * capture);
if (base > 1200) console.warn(`  ! ${base} customers a day is large for a small store and slows each run; consider a lower --capture.`);
if (base < 150) console.warn(`  ! ${base} customers a day is very small; consider a higher --capture.`);
console.log('\n----- paste into server/src/sim/modelConfig.js -----');
const sourceText = `City of Melbourne Pedestrian Counting System, ${matched.join(' + ')}, ${dates[0]} to ${dates[dates.length - 1]} (${complete.length} days), capture rate ${(capture * 100).toFixed(1)}%`;
console.log(`      source: ${JSON.stringify(sourceText).replace(/^"|"$/g, "'")},`);
console.log(`      baseDailyCustomers: ${base},`);
console.log(`      dayOfWeekFactors: ${fmtObj(factors)},`);
console.log('    hourlyProfile: {');
console.log(`      weekday: ${fmtObj(profile.weekday)},`);
console.log(`      weekend: ${fmtObj(profile.weekend)},`);
console.log('    },');
console.log('----------------------------------------------------');

const out = {
  source: 'City of Melbourne Pedestrian Counting System (counts per hour), data.melbourne.vic.gov.au',
  file: path.basename(file), sensor: matched, period: { from: dates[0], to: dates[dates.length - 1], completeDays: complete.length },
  tradingHours: { open: OPEN, close: CLOSE }, avgPedestriansPerTradingDay: Object.fromEntries(WEEKDAYS.map((w) => [w, Math.round(wdAvg[w])])),
  dayOfWeekFactors: factors, hourlyProfile: profile, captureRateUsed: capture, suggestedBaseDailyCustomers: base, source: sourceText,
  generatedAt: new Date().toISOString(),
};
const outPath = path.join(here, '..', 'data', 'seed', 'traffic_calibration.json');
fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`\nSaved ${path.relative(process.cwd(), outPath)} (cite it in the README).`);

if (args.includes('--apply')) {
  const cfgPath = path.join(here, '..', 'src', 'sim', 'modelConfig.js');
  const original = fs.readFileSync(cfgPath, 'utf8');
  const q = (t) => `'${String(t).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const edits = [
    [/(\n[ \t]*)source: '(?:[^'\\\n]|\\.)*',[^\n]*/, `$1source: ${q(sourceText)},`],
    [/(\n[ \t]*)baseDailyCustomers: [\d.]+,[^\n]*/, `$1baseDailyCustomers: ${base},`],
    [/(\n[ \t]*)dayOfWeekFactors: \{[^}]*\},[^\n]*/, `$1dayOfWeekFactors: ${fmtObj(factors)},`],
    [/(\n[ \t]*)hourlyProfile: \{\s*\n[ \t]*weekday: \{[^}]*\},\s*\n[ \t]*weekend: \{[^}]*\},\s*\n[ \t]*\},/, `$1hourlyProfile: {$1  weekday: ${fmtObj(profile.weekday)},$1  weekend: ${fmtObj(profile.weekend)},$1},`],
  ];
  let text = original;
  for (const [re, rep] of edits) {
    const hits = text.match(new RegExp(re.source, 'g')) || [];
    if (hits.length !== 1) {
      console.error(`\nCould not apply automatically (${re.source.slice(0, 40)}... matched ${hits.length} times). modelConfig.js was not changed; paste the block above by hand.`);
      process.exit(1);
    }
    text = text.replace(re, rep);
  }
  fs.writeFileSync(cfgPath, text);
  try {
    const mod = await import(`${pathToFileUrl(cfgPath)}?v=${Date.now()}`);
    const t = mod.defaultModelConfig();
    const ok = t.traffic.baseDailyCustomers === base && JSON.stringify(t.traffic.dayOfWeekFactors) === JSON.stringify(factors)
      && JSON.stringify(t.hourlyProfile.weekday) === JSON.stringify(Object.fromEntries(Object.entries(profile.weekday).map(([k, v]) => [k, v])))
      && t.traffic.source === sourceText;
    if (!ok) throw new Error('values read back did not match');
  } catch (e) {
    fs.writeFileSync(cfgPath, original);
    console.error(`\nApplying failed (${e.message}); modelConfig.js was restored unchanged. Paste the block above by hand.`);
    process.exit(1);
  }
  console.log('\nApplied to server/src/sim/modelConfig.js and verified.');
  console.log('Next: npm run plan-opening -- write   (opening quantities depend on traffic)');
}
