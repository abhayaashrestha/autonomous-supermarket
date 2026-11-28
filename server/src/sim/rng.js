// Seeded pseudo-random number generator (mulberry32) so a run can be re-examined during
// development. Exact replay is not an assessment requirement.
export function createRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0;
    let v = 0;
    while (u === 0) u = next();
    while (v === 0) v = next();
    const mag = Math.sqrt(-2 * Math.log(u));
    spare = mag * Math.sin(2 * Math.PI * v);
    return mag * Math.cos(2 * Math.PI * v);
  };
  return { next, normal };
}

// Builds a sampler over { key: weight } (or [key, weight] pairs).
export function weightedSampler(weights) {
  const entries = Array.isArray(weights) ? weights : Object.entries(weights);
  const keys = [];
  const cum = [];
  let total = 0;
  for (const [k, w] of entries) {
    if (w <= 0) continue;
    total += w;
    keys.push(k);
    cum.push(total);
  }
  return (rng) => {
    const r = rng.next() * total;
    for (let i = 0; i < cum.length; i++) if (r < cum[i]) return keys[i];
    return keys[keys.length - 1];
  };
}
