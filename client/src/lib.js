import { useEffect, useState, useCallback } from 'react';

export async function apiGet(path) {
  const r = await fetch(`/api${path}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

export async function apiPost(path, body) {
  const r = await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

export function useApi(path) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    apiGet(path)
      .then((data) => alive && setState({ loading: false, data, error: null }))
      .catch((e) => alive && setState({ loading: false, data: null, error: e.message }));
    return () => { alive = false; };
  }, [path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

// Scroll to #anchor once the page content has loaded (evidence links use anchors).
export function useHashScroll(ready) {
  useEffect(() => {
    if (!ready || !window.location.hash) return;
    const el = document.getElementById(window.location.hash.slice(1));
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }, [ready]);
}

const audFmt0 = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0, minimumFractionDigits: 0 });
const audFmt2 = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 2, minimumFractionDigits: 2 });
export const aud = (cents) => (cents === null || cents === undefined ? '–' : audFmt0.format(cents / 100).replace('$', 'A$'));
export const aud2 = (cents) => (cents === null || cents === undefined ? '–' : audFmt2.format(cents / 100).replace('$', 'A$'));
export const num = (x, d = 0) => (x === null || x === undefined || Number.isNaN(x) ? '–' : Number(x).toLocaleString('en-AU', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const pct = (x, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? '–' : `${Number(x).toFixed(d)}%`);
export const hourLabel = (h) => (h === null || h === undefined ? '–' : `${String(h).padStart(2, '0')}:00`);

export const EVENT_LABELS = {
  SOLD_OUT: 'Sold out',
  SOLD_OUT_RESPONSE: 'Sold-out response',
  LOW_STOCK: 'Low stock',
  EXPIRY_REMOVED: 'Expired stock removed',
  NEAR_EXPIRY: 'Approaching expiry',
  SLOW_MOVER: 'Slow mover',
  SLOW_MOVER_CLEARED: 'Slow mover cleared',
  REORDER: 'Replenishment order',
  CASH_CONSTRAINED: 'Cash-constrained order',
  LOW_CASH: 'Low cash warning',
  POLICY_ADJUST: 'Fresh order factor changed',
  END_OF_HORIZON: 'End of horizon',
};

export const EVENT_DESCRIPTIONS = {
  SOLD_OUT: 'A product reached zero sellable stock during trading (or opened with none).',
  SOLD_OUT_RESPONSE: 'At close, a sold-out product was given top replenishment priority.',
  LOW_STOCK: 'Usable stock for tomorrow fell to or below the reorder point.',
  EXPIRY_REMOVED: 'Lots reaching their expiry day were removed before opening and written off.',
  NEAR_EXPIRY: 'Units will expire at the next opening, or exceed tomorrow\'s forecast on their last day.',
  SLOW_MOVER: 'Stock is high relative to observed sales; replenishment suppressed and manager alerted.',
  SLOW_MOVER_CLEARED: 'Cover fell back below the clearing level.',
  REORDER: 'An order was placed at close for next-day arrival, with cash deducted.',
  CASH_CONSTRAINED: 'An order was reduced or skipped because cash above the reserve was insufficient.',
  LOW_CASH: 'Cash after orders fell below the warning level.',
  POLICY_ADJUST: 'Weekly review changed a short-life line\'s order factor.',
  END_OF_HORIZON: 'Day 60: needs reported but no orders placed.',
};

export const CLASS_LABELS = { FRESH_DAILY: 'Fresh, 1–3 day life', SHORT_LIFE: 'Perishable, 4–10 days', LONG_LIFE: 'Perishable, 11+ days', AMBIENT: 'Non-perishable' };
export const MISSION_LABELS = { MORNING: 'Morning grab', LUNCH: 'Lunch', SNACK: 'Snack & drink', EVENING: 'Evening top-up', HOUSEHOLD: 'Household & personal restock' };
export const CATEGORY_NAMES = { DRINKS: 'Drinks', SNACKS: 'Snacks & Confectionery', PANTRY: 'Grocery & Pantry', DAIRY: 'Dairy & Chilled', FRESH: 'Fresh Produce & Bakery', RTE: 'Ready-to-Eat', HOUSEHOLD: 'Household Essentials', PERSONAL: 'Personal Care & Convenience' };
