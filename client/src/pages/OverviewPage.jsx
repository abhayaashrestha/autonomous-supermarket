import React, { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useRun } from '../App.jsx';
import { BRAND } from '../brand.js';
import { useApi, aud, aud2, num, pct } from '../lib.js';
import { Section, Figures, Figure, Load, Status } from '../components/ui.jsx';

export const CATEGORY_COLORS = {
  DRINKS: '#2a66b8', SNACKS: '#e07a12', PANTRY: '#9a6a2f', DAIRY: '#3aa0c8',
  FRESH: '#2f9a4f', RTE: '#d2453a', HOUSEHOLD: '#6c5bb8', PERSONAL: '#c2457f',
};
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function OverviewPage() {
  const { runId, run, isSubmitted, submittedId } = useRun();
  const report = useApi(`/runs/${runId}/report`);
  const assurance = useApi(`/runs/${runId}/assurance`);
  const findings = useApi(`/runs/${runId}/findings`);
  return (
    <div className="page page-overview">
      <section className="fascia" aria-labelledby="store-name">
        <div className="fascia-sign">
          <p className="fascia-kicker">{BRAND.location}. A fictional, unstaffed IGA-style supermarket.</p>
          <h1 id="store-name" className="fascia-name">
            <span className="fn-1">{BRAND.line1}</span>
            <span className="fn-2">{BRAND.line2}</span>
          </h1>
          <p className="fascia-lead">
            {isSubmitted
              ? '60 days of autonomous trading, run by the Store Brain and reported to the client. This is the Submitted Run used for assessment.'
              : `An additional 60-day run, stored separately from the Submitted Run (${submittedId}). It does not change the Submitted Run.`}
          </p>
        </div>
      </section>
      <div className="awning" aria-hidden="true" />

      {run && (
        <div className="run-strip">
          <div className="rs-item">
            <span className="rs-label">Status</span>
            <span className="rs-value">{run.status === 'COMPLETED' ? `Completed in ${num(run.completion.duration_ms)} ms` : 'Incomplete'}</span>
          </div>
          <div className="rs-item rs-wide">
            <span className="rs-label">Configuration fingerprint (SHA-256)</span>
            <code className="rs-value">{run.config_hash.slice(0, 24)}…</code>
          </div>
          <Link to={`/r/${runId}/assurance`} className="rs-stamp">
            {assurance.data ? <><Status value={assurance.data.overall} /> {assurance.data.passed} of {assurance.data.total} checks</> : 'Checking…'}
          </Link>
        </div>
      )}

      <Load state={report} what="Loading the 60-day results">
        {(r) => <Body r={r} runId={runId} findings={findings} />}
      </Load>
    </div>
  );
}

function Body({ r, runId, findings }) {
  const s = r.part1.store;
  return (
    <>
      <Section title="60 days at a glance">
        <Figures>
          <Figure label="Sales revenue" value={aud2(s.revenue_cents)} sub={`${num(s.transactions)} transactions`} />
          <Figure label="Gross profit" value={aud2(s.gross_profit_cents)} sub={`${pct(s.gross_margin_pct)} margin`} />
          <Figure label="Customers" value={num(s.customers)} sub={`${num(s.customers / s.days, 0)} a day`} />
          <Figure label="Expired and written off" value={aud2(s.writeoff_value_cents)} sub={`${num(s.writeoff_units)} units at cost`} />
          <Figure label="Lost sales from stockouts" value={aud2(s.lost_revenue_cents)} sub={`${num(s.lost_units)} units at retail`} tone="alert" />
          <Figure label="Closing operating cash" value={aud2(s.closing_cash_cents)} sub={`opened at ${aud(s.opening_cash_cents)}`} />
          <Figure label="Closing inventory" value={aud2(s.closing_inventory_value_cents)} sub={`opened at ${aud(s.opening_inventory_value_cents)}`} />
          <Figure label="Store Brain orders" value={num(s.replenishment_orders)} sub={`${aud(s.replenishment_spend_cents)} spent`} />
        </Figures>
      </Section>
      <div className="overview-grid">
        <Section title="Trading calendar">
          <TradingCalendar r={r} runId={runId} />
        </Section>
        <Section title="Store floor plan">
          <FloorPlan r={r} runId={runId} />
        </Section>
      </div>
      <Load state={findings} what="Loading findings">
        {(f) => (
          <Section title="What the client needs to know">
            {f.authored ? (
              <div className="talkers">
                {f.findings.map((x) => (
                  <Link key={x.id} to={`/r/${runId}/report/part3#finding-${x.id}`} className="talker">
                    <span className="talker-tag">Finding {x.id}: {x.kind}</span>
                    <span className="talker-title">{x.title}</span>
                    <span className="talker-go">Read the reasoning and evidence</span>
                  </Link>
                ))}
              </div>
            ) : <p>{f.problem || f.note}</p>}
          </Section>
        )}
      </Load>
    </>
  );
}

// 60 days laid out like a wall planner: one column per week, Monday at the top.
function TradingCalendar({ r, runId }) {
  const navigate = useNavigate();
  const days = r.part1.shopper.daily;
  const ops = new Map(r.part2.daily.map((d) => [d.day, d]));
  const revs = days.map((d) => d.revenue_cents);
  const lo = Math.min(...revs);
  const hi = Math.max(...revs);
  const lostSorted = r.part2.daily.map((d) => d.lost_revenue_cents).filter((v) => v > 0).sort((a, b) => b - a);
  const lostCut = lostSorted.length ? lostSorted[Math.max(0, Math.ceil(lostSorted.length * 0.2) - 1)] : Infinity;
  const weeks = Math.ceil(days.length / 7);
  const shade = (v) => {
    const t = hi === lo ? 0.5 : (v - lo) / (hi - lo);
    const light = 93 - t * 64;
    return { background: `hsl(152 48% ${light}%)`, color: light < 56 ? '#ffffff' : '#10301f' };
  };
  const best = days.reduce((a, b) => (b.revenue_cents > a.revenue_cents ? b : a));
  const worst = days.reduce((a, b) => (b.revenue_cents < a.revenue_cents ? b : a));
  return (
    <>
      <div className="calendar" style={{ gridTemplateColumns: `2.6rem repeat(${weeks}, minmax(0, 1fr))` }} role="grid" aria-label="Revenue by day">
        <span />
        {Array.from({ length: weeks }, (_, w) => <span key={w} className="cal-week">Wk {w + 1}</span>)}
        {WEEKDAYS.map((wd, row) => (
          <React.Fragment key={wd}>
            <span className="cal-wd">{wd}</span>
            {Array.from({ length: weeks }, (_, w) => {
              const day = w * 7 + row + 1;
              const d = days[day - 1];
              if (!d) return <span key={w} className="cal-empty" />;
              const o = ops.get(day);
              const many = o && o.lost_revenue_cents >= lostCut && o.lost_revenue_cents > 0;
              return (
                <button
                  type="button"
                  key={w}
                  className="cal-day"
                  style={shade(d.revenue_cents)}
                  onClick={() => navigate(`/r/${runId}/daily/${day}`)}
                  title={`Day ${day}, ${d.weekday}${d.rain ? ', rain' : ''}: ${aud(d.revenue_cents)} from ${num(d.customers)} customers${o ? `; lost sales ${aud(o.lost_revenue_cents)}` : ''}`}
                  aria-label={`Day ${day}, ${aud(d.revenue_cents)}${d.rain ? ', rain' : ''}${many ? ', heavy stockouts' : ''}`}
                >
                  <span className="cal-num">{day}</span>
                  {d.rain ? <i className="cal-rain" aria-hidden="true" /> : null}
                  {many ? <i className="cal-lost" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </React.Fragment>
        ))}
      </div>
      <div className="cal-legend">
        <span className="cl-scale"><span>{aud(lo)}</span><i aria-hidden="true" /><span>{aud(hi)} a day</span></span>
        <span><i className="cal-rain static" aria-hidden="true" /> Rain</span>
        <span><i className="cal-lost static" aria-hidden="true" /> Heaviest lost sales</span>
      </div>
      <p className="muted small">Best day: Day {best.day} ({best.weekday}, {aud(best.revenue_cents)}). Quietest: Day {worst.day} ({worst.weekday}, {aud(worst.revenue_cents)}). Click any day to open its Z-report.</p>
    </>
  );
}

// A small-format store: chilled cabinets on the back wall, drinks fridges on the left, four
// gondolas in the middle, fresh produce by the door and autonomous entry gates on Swanston Street.
const ZONES = [
  { cat: 'DAIRY', x: 44, y: 34, w: 262, h: 52, kind: 'Chilled cabinets' },
  { cat: 'RTE', x: 322, y: 34, w: 274, h: 52, kind: 'Chilled cabinets' },
  { cat: 'DRINKS', x: 34, y: 104, w: 82, h: 196, kind: 'Drinks fridges' },
  { cat: 'PANTRY', x: 140, y: 106, w: 218, h: 42, kind: 'Gondola' },
  { cat: 'SNACKS', x: 378, y: 106, w: 218, h: 42, kind: 'Gondola' },
  { cat: 'HOUSEHOLD', x: 140, y: 168, w: 218, h: 42, kind: 'Gondola' },
  { cat: 'PERSONAL', x: 378, y: 168, w: 218, h: 42, kind: 'Gondola' },
  { cat: 'FRESH', x: 140, y: 236, w: 290, h: 52, kind: 'Produce and bakery island' },
];
const SHORT = { DAIRY: 'Dairy & Chilled', RTE: 'Ready-to-Eat', DRINKS: 'Drinks', PANTRY: 'Grocery & Pantry', SNACKS: 'Snacks', HOUSEHOLD: 'Household', PERSONAL: 'Personal care', FRESH: 'Fresh produce & bakery' };

function FloorPlan({ r, runId }) {
  const navigate = useNavigate();
  const cats = useMemo(() => new Map(r.part1.categories.map((c) => [c.category, c])), [r]);
  const maxShare = Math.max(...r.part1.categories.map((c) => c.revenue_share_pct));
  return (
    <>
      <svg className="floorplan" viewBox="0 0 630 372" role="img" aria-label="Store floor plan coloured by share of revenue">
        <rect x="18" y="18" width="594" height="300" rx="6" className="fp-wall" />
        <line x1="450" y1="318" x2="596" y2="318" className="fp-door" />
        {[470, 506, 542, 578].map((x) => <rect key={x} x={x - 4} y="300" width="8" height="18" rx="1.5" className="fp-gate" />)}
        <text x="523" y="292" textAnchor="middle" className="fp-small">Entry gates</text>
        <text x="315" y="352" textAnchor="middle" className="fp-street">Swanston Street</text>
        {ZONES.map((z) => {
          const c = cats.get(z.cat);
          if (!c) return null;
          const leak = c.revenue_cents ? ((c.writeoff_value_cents + c.lost_revenue_cents) / c.revenue_cents) * 100 : 0;
          const op = 0.18 + 0.62 * (c.revenue_share_pct / maxShare);
          const vertical = z.h > z.w;
          return (
            <g key={z.cat} className="fp-zone" role="link" tabIndex={0}
              onClick={() => navigate(`/r/${runId}/report/part1#categories`)}
              onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/r/${runId}/report/part1#categories`); }}>
              <title>{`${c.category_name}: ${pct(c.revenue_share_pct)} of revenue, ${pct(c.margin_pct)} margin, write-off ${aud(c.writeoff_value_cents)}, lost sales ${aud(c.lost_revenue_cents)}`}</title>
              <rect x={z.x} y={z.y} width={z.w} height={z.h} rx="4" fill={CATEGORY_COLORS[z.cat]} fillOpacity={op} stroke={CATEGORY_COLORS[z.cat]} strokeWidth="1.5" />
              {vertical ? (
                <>
                  <text x={z.x + z.w / 2} y={z.y + 26} textAnchor="middle" className="fp-name">{SHORT[z.cat]}</text>
                  <text x={z.x + z.w / 2} y={z.y + 52} textAnchor="middle" className="fp-share">{pct(c.revenue_share_pct, 0)}</text>
                  <text x={z.x + z.w / 2} y={z.y + 70} textAnchor="middle" className="fp-small">of sales</text>
                </>
              ) : (
                <>
                  <text x={z.x + 10} y={z.y + z.h / 2 + 5} className="fp-name">{SHORT[z.cat]}</text>
                  <text x={z.x + z.w - 10} y={z.y + z.h / 2 + 6} textAnchor="end" className="fp-share">{pct(c.revenue_share_pct, 0)}</text>
                </>
              )}
              {leak >= 1 && (
                <g>
                  <rect x={vertical ? z.x + 8 : z.x + z.w - 118} y={vertical ? z.y + z.h - 30 : z.y - 9} width={vertical ? z.w - 16 : 76} height="18" rx="3" className="fp-leak" />
                  <text x={vertical ? z.x + z.w / 2 : z.x + z.w - 80} y={vertical ? z.y + z.h - 17 : z.y + 4} textAnchor="middle" className="fp-leak-text">{pct(leak, 1)} leaks</text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
      <p className="muted small">Darker zones earn a bigger share of revenue. A red tag shows write-off plus lost sales above 1% of that category's revenue. Click a zone for the category table.</p>
    </>
  );
}

