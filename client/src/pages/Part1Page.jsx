import React from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ResponsiveContainer, ComposedChart, LineChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid, ReferenceArea } from 'recharts';
import { useRun } from '../App.jsx';
import { useApi, useHashScroll, aud, aud2, num, pct, hourLabel, CLASS_LABELS } from '../lib.js';
import { Page, Section, Figures, Figure, DataTable, Load, Note, ProductLink } from '../components/ui.jsx';

export const C = { primary: '#16213f', secondary: '#128a52', ticket: '#e3b600', alert: '#df2a2f', grey: '#8a93a0', ink: '#141b2b', soft: '#c6d4ea' };

export function weekendAreas(daily, yAxisId) {
  return daily.filter((d) => d.weekday === 'Sat').map((d) => <ReferenceArea key={d.day} {...(yAxisId ? { yAxisId } : {})} x1={d.day} x2={Math.min(d.day + 1, daily.length)} fill="#E2E7EF" fillOpacity={0.9} ifOverflow="hidden" />);
}

// Busiest hours of an hourly series, grouped into ranges ("08:00–09:00, 12:00–14:00").
export function peakHours(rows, key, n = 5) {
  const hrs = rows.filter((r) => r[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, n).map((r) => r.hour).sort((a, b) => a - b);
  const groups = [];
  for (const h of hrs) { const g = groups[groups.length - 1]; if (g && h === g[1] + 1) g[1] = h; else groups.push([h, h]); }
  const f = (h) => `${String(h).padStart(2, '0')}:00`;
  const list = groups.map(([a, b]) => `${f(a)}–${f(b + 1)}`);
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : (list[0] || 'none');
}
const share = (rows, pick, key) => { const tot = rows.reduce((a, r) => a + (r[key] || 0), 0); return tot ? rows.filter(pick).reduce((a, r) => a + (r[key] || 0), 0) / tot : 0; };
const mode = (rows, key) => { const c = {}; for (const r of rows) c[r[key]] = (c[r[key]] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0] || ['', 0]; };

const audAxis = (v) => `A$${(v / 100000).toLocaleString("en-AU", { maximumFractionDigits: 1 })}k`;

export default function Part1Page() {
  const { runId } = useRun();
  const report = useApi(`/runs/${runId}/report`);
  useHashScroll(!!report.data);
  return (
    <Page part="1" kicker="60-day report, part 1" title="Business performance" lead="What happened to the business over the 60 days. All figures are computed from this run's stored transactions and daily records.">
      <Load state={report} what="Loading business performance">
        {(r) => <Body r={r} runId={runId} />}
      </Load>
    </Page>
  );
}

function Body({ r, runId }) {
  const navigate = useNavigate();
  const s = r.part1.store;
  const sh = r.part1.shopper;
  const wd = sh.day_type.find((x) => x.day_type === 'weekday');
  const we = sh.day_type.find((x) => x.day_type === 'weekend');
  const rain = sh.rain.find((x) => x.rain === 1);
  const dry = sh.rain.find((x) => x.rain === 0);
  const cats = [...r.part1.categories].sort((a, b) => b.revenue_cents - a.revenue_cents);
  const topCat = cats[0];
  const busiest = [...sh.weekday].sort((a, b) => b.customers - a.customers)[0];
  const quietest = [...sh.weekday].sort((a, b) => a.customers - b.customers)[0];
  const freqM = [...sh.missions].sort((a, b) => b.share_pct - a.share_pct)[0];
  const revM = [...sh.missions].sort((a, b) => b.revenue_share_pct - a.revenue_share_pct)[0];
  const lowMargin = [...cats].sort((a, b) => a.margin_pct - b.margin_pct).slice(0, 2);
  const perishWo = share(r.products, (p) => p.perishable, 'writeoff_value_cents');
  const perishLost = share(r.products, (p) => p.perishable, 'lost_revenue_cents');
  const [revCat, revCatN] = mode(r.part1.top_by_revenue, 'category_name');
  const [unitCat, unitCatN] = mode(r.part1.top_by_units, 'category_name');
  const avgUnitPrice = r.part1.top_by_units.reduce((a, p) => a + p.unit_price_cents, 0) / Math.max(r.part1.top_by_units.length, 1);
  const goDay = (e) => { if (e && e.activeLabel) navigate(`/r/${runId}/daily/${e.activeLabel}`); };
  const top10share = r.part1.top_by_revenue.reduce((a, p) => a + p.revenue_cents, 0) / s.revenue_cents;
  return (
    <>
      <Section id="store" title="Store performance">
        <Figures>
          <Figure label="Total customers" value={num(s.customers)} sub={`${num(s.walkouts)} left without buying`} />
          <Figure label="Total transactions" value={num(s.transactions)} />
          <Figure label="Units sold" value={num(s.units_sold)} />
          <Figure label="Sales revenue" value={aud2(s.revenue_cents)} />
          <Figure label="Cost of goods sold" value={aud2(s.cogs_cents)} />
          <Figure label="Gross profit" value={aud2(s.gross_profit_cents)} sub={`${pct(s.gross_margin_pct)} margin`} />
          <Figure label="Expiry and write-off" value={aud2(s.writeoff_value_cents)} sub={`${num(s.writeoff_units)} units at cost`} />
          <Figure label="Gross profit after write-off" value={aud2(s.gross_profit_after_writeoff_cents)} />
          <Figure label="Closing operating cash" value={aud2(s.closing_cash_cents)} sub={`opened at ${aud(s.opening_cash_cents)}`} />
          <Figure label="Closing inventory value" value={aud2(s.closing_inventory_value_cents)} sub={`opened at ${aud(s.opening_inventory_value_cents)}`} />
        </Figures>
        <Note>
          <p>The store took {aud(s.revenue_cents)} over 60 days and kept {pct(s.gross_margin_pct)} as product margin. Write-off was {pct(s.writeoff_pct_of_revenue, 2)} of revenue and lost sales from stockouts were {pct(s.lost_pct_of_revenue, 2)}{s.writeoff_pct_of_revenue + s.lost_pct_of_revenue < 2 ? ', so the commercial result is driven by traffic and margin mix rather than by operational failure.' : ', a material operational cost that Part 2 examines.'}</p>
          <p>Operating cash changed by {aud(s.cash_change_cents)} against gross profit after write-off of {aud(s.gross_profit_after_writeoff_cents)}.{s.inventory_change_cents < 0 ? <> The difference is mainly because inventory fell by {aud(-s.inventory_change_cents)}: opening stock funded from the separate budget was sold and only partly replaced. Closing cash is therefore not a profit figure (see <Link to={`/r/${runId}/report/part3`}>Part 3</Link>).</> : <> Inventory rose by {aud(s.inventory_change_cents)}, so part of the margin is held as stock rather than cash.</>} Costs outside the model boundary, such as rent and hardware, are not deducted.</p>
        </Note>
      </Section>

      <Section id="shoppers" title="Shoppers and baskets">
        <Figures>
          <Figure label="Average customers per day" value={num(sh.avg_customers_per_day, 0)} />
          <Figure label="Average basket size" value={`${num(sh.avg_basket_units, 2)} units`} sub={`${num(sh.avg_basket_lines, 2)} lines`} />
          <Figure label="Average transaction value" value={aud2(sh.atv_cents)} />
          <Figure label="Weekday vs weekend customers" value={`${num(wd?.customers, 0)} / ${num(we?.customers, 0)}`} sub={`weekend ${pct(((we?.customers ?? 0) / (wd?.customers ?? 1) - 1) * 100, 0)}`} />
        </Figures>
        <h3>Customer activity across the 60 days</h3>
        <p className="chart-hint">Weekends are shaded. Click any day to open its Daily Report.</p>
        <div className="chart">
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={sh.daily} onClick={goDay} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              {weekendAreas(sh.daily, 'c')}
              <CartesianGrid stroke="#E3E7EE" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} interval={4} />
              <YAxis yAxisId="c" tick={{ fontSize: 12 }} width={44} />
              <YAxis yAxisId="r" orientation="right" tickFormatter={audAxis} tick={{ fontSize: 12 }} width={52} />
              <Tooltip formatter={(v, n) => (n === 'Revenue' ? aud(v) : num(v))} labelFormatter={(d) => { const x = sh.daily[d - 1]; return `Day ${d} (${x?.weekday}${x?.rain ? ', rain' : ''})`; }} />
              <Legend />
              <Bar isAnimationActive={false} yAxisId="r" dataKey="revenue_cents" name="Revenue" fill={C.soft} stroke="#BFC9DD" />
              <Line isAnimationActive={false} yAxisId="c" dataKey="customers" name="Customers" stroke={C.primary} strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="two-col">
          <div>
            <h3>Weekday and weekend</h3>
            <DataTable dense rowKey={(x) => x.day_type} columns={[
              { key: 'day_type', label: 'Day type', render: (x) => (x.day_type === 'weekday' ? 'Weekday' : 'Weekend') },
              { key: 'days', label: 'Days', align: 'right' },
              { key: 'customers', label: 'Customers/day', align: 'right', render: (x) => num(x.customers, 0) },
              { key: 'revenue_cents', label: 'Revenue/day', align: 'right', render: (x) => aud(x.revenue_cents) },
              { key: 'basket_units', label: 'Basket units', align: 'right', render: (x) => num(x.basket_units, 2) },
              { key: 'atv_cents', label: 'Avg transaction', align: 'right', render: (x) => aud2(x.atv_cents) },
            ]} rows={sh.day_type} />
            <h3>Day of week</h3>
            <DataTable dense rowKey={(x) => x.weekday} columns={[
              { key: 'weekday', label: 'Day', nosort: true },
              { key: 'days', label: 'Days', align: 'right' },
              { key: 'customers', label: 'Customers/day', align: 'right', render: (x) => num(x.customers, 0) },
              { key: 'revenue_cents', label: 'Revenue/day', align: 'right', render: (x) => aud(x.revenue_cents) },
            ]} rows={sh.weekday} />
          </div>
          <div>
            <h3>Customers by hour</h3>
            <div className="chart">
              <ResponsiveContainer width="100%" height={230}>
                <LineChart data={sh.hourly} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E3E7EE" vertical={false} />
                  <XAxis dataKey="hour" tickFormatter={hourLabel} tick={{ fontSize: 11 }} interval={1} />
                  <YAxis tick={{ fontSize: 12 }} width={36} />
                  <Tooltip labelFormatter={hourLabel} formatter={(v) => num(v, 1)} />
                  <Legend />
                  <Line isAnimationActive={false} dataKey="weekday_customers" name="Weekday average" stroke={C.primary} strokeWidth={2} dot={false} />
                  <Line isAnimationActive={false} dataKey="weekend_customers" name="Weekend average" stroke={C.secondary} strokeWidth={2} dot={false} strokeDasharray="5 3" />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <h3>Rain</h3>
            <p>{rain ? `${rain.days} rain days averaged ${num(rain.customers, 0)} customers against ${num(dry?.customers, 0)} on dry days (${pct((rain.customers / dry.customers - 1) * 100, 0)}).` : 'No rain days in this run.'}</p>
          </div>
        </div>
        <h3>Shopping missions</h3>
        <DataTable dense rowKey={(m) => m.mission} initialSort={{ key: 'revenue_cents', dir: 'desc' }} columns={[
          { key: 'label', label: 'Mission' },
          { key: 'transactions', label: 'Transactions', align: 'right', render: (m) => num(m.transactions) },
          { key: 'share_pct', label: 'Share of transactions', align: 'right', render: (m) => pct(m.share_pct) },
          { key: 'avg_units', label: 'Units per basket', align: 'right', render: (m) => num(m.avg_units, 2) },
          { key: 'atv_cents', label: 'Avg transaction', align: 'right', render: (m) => aud2(m.atv_cents) },
          { key: 'revenue_share_pct', label: 'Share of revenue', align: 'right', render: (m) => pct(m.revenue_share_pct) },
        ]} rows={sh.missions} />
        <Note>
          <p>Traffic follows the pattern the model declares: {busiest.weekday} is busiest ({num(busiest.customers, 0)} a day) and {quietest.weekday} quietest ({num(quietest.customers, 0)}). The busiest weekday hours are {peakHours(sh.hourly, 'weekday_customers')}; on weekends they are {peakHours(sh.hourly, 'weekend_customers')}.{we && wd && (we.atv_cents > wd.atv_cents ? ` Weekend baskets are slightly larger (${aud2(we.atv_cents)} against ${aud2(wd.atv_cents)}), but not enough to offset the lower traffic.` : ` Weekend baskets are no larger (${aud2(we.atv_cents)} against ${aud2(wd.atv_cents)}), so revenue falls with traffic.`)}</p>
          {freqM && revM && <p>Missions explain the basket economics. {freqM.label} visits are the most frequent ({pct(freqM.share_pct, 0)} of transactions at {aud2(freqM.atv_cents)}). {revM.mission === freqM.mission ? `They also bring the most revenue (${pct(revM.revenue_share_pct, 0)}).` : `${revM.label} is ${pct(revM.share_pct, 0)} of transactions but ${pct(revM.revenue_share_pct, 0)} of revenue at ${aud2(revM.atv_cents)}${revM.mission === 'EVENING' ? ', which is why availability after 17:00 matters (Part 2)' : ''}.`}</p>}
        </Note>
      </Section>

      <Section id="categories" title="Categories">
        <div className="chart">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={cats} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#E3E7EE" vertical={false} />
              <XAxis dataKey="category_name" tick={{ fontSize: 11 }} interval={0} height={48} tickFormatter={(v) => v.replace(' & ', ' & ').split(' ').slice(0, 2).join(' ')} />
              <YAxis tickFormatter={audAxis} tick={{ fontSize: 12 }} width={52} />
              <Tooltip formatter={(v) => aud(v)} />
              <Legend />
              <Bar isAnimationActive={false} dataKey="revenue_cents" name="Revenue" fill={C.primary} />
              <Bar isAnimationActive={false} dataKey="gross_profit_cents" name="Gross profit" fill={C.secondary} />
              <Bar isAnimationActive={false} dataKey="writeoff_value_cents" name="Write-off" fill={C.alert} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <DataTable dense rowKey={(c) => c.category} initialSort={{ key: 'revenue_cents', dir: 'desc' }} columns={[
          { key: 'category_name', label: 'Category' },
          { key: 'units', label: 'Units sold', align: 'right', render: (c) => num(c.units) },
          { key: 'revenue_cents', label: 'Revenue', align: 'right', render: (c) => aud(c.revenue_cents) },
          { key: 'revenue_share_pct', label: 'Share', align: 'right', render: (c) => pct(c.revenue_share_pct) },
          { key: 'gross_profit_cents', label: 'Gross profit', align: 'right', render: (c) => aud(c.gross_profit_cents) },
          { key: 'margin_pct', label: 'Margin', align: 'right', render: (c) => pct(c.margin_pct) },
          { key: 'writeoff_value_cents', label: 'Write-off', align: 'right', render: (c) => aud(c.writeoff_value_cents) },
          { key: 'gp_after_writeoff_cents', label: 'GP after write-off', align: 'right', render: (c) => aud(c.gp_after_writeoff_cents) },
          { key: 'lost_revenue_cents', label: 'Lost sales', align: 'right', render: (c) => aud(c.lost_revenue_cents) },
        ]} rows={cats} />
        <Note>
          <p>{topCat.category_name} is the largest category ({pct(topCat.revenue_share_pct, 0)} of revenue at a {pct(topCat.margin_pct, 0)} margin), followed by {cats[1].category_name}. {lowMargin.map((c) => c.category_name).join(' and ')} carry the lowest margins ({lowMargin.map((c) => pct(c.margin_pct, 0)).join(' and ')}). Perishable products account for {pct(perishWo * 100, 0)} of write-off value and {pct(perishLost * 100, 0)} of lost sales.</p>
        </Note>
      </Section>

      <Section id="products" title="Products">
        <div className="two-col">
          <div>
            <h3>Top 10 by revenue</h3>
            <DataTable dense rowKey={(p) => p.product_id} columns={[
              { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
              { key: 'units', label: 'Units', align: 'right', render: (p) => num(p.units) },
              { key: 'revenue_cents', label: 'Revenue', align: 'right', render: (p) => aud(p.revenue_cents) },
              { key: 'gross_profit_cents', label: 'Gross profit', align: 'right', render: (p) => aud(p.gross_profit_cents) },
            ]} rows={r.part1.top_by_revenue} />
          </div>
          <div>
            <h3>Top 10 by units</h3>
            <DataTable dense rowKey={(p) => p.product_id} columns={[
              { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
              { key: 'units', label: 'Units', align: 'right', render: (p) => num(p.units) },
              { key: 'avg_daily_units', label: 'Per day', align: 'right', render: (p) => num(p.avg_daily_units, 1) },
              { key: 'revenue_cents', label: 'Revenue', align: 'right', render: (p) => aud(p.revenue_cents) },
            ]} rows={r.part1.top_by_units} />
          </div>
        </div>
        <h3>Weakest and slowest-selling products</h3>
        <DataTable dense rowKey={(p) => p.product_id} columns={[
          { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
          { key: 'product_class', label: 'Class', render: (p) => CLASS_LABELS[p.product_class] },
          { key: 'units', label: 'Units sold', align: 'right', render: (p) => num(p.units) },
          { key: 'avg_daily_units', label: 'Per day', align: 'right', render: (p) => num(p.avg_daily_units, 2) },
          { key: 'revenue_cents', label: 'Revenue', align: 'right', render: (p) => aud(p.revenue_cents) },
          { key: 'opening_cover_days', label: 'Opening stock in days of sales', align: 'right', render: (p) => num(p.opening_cover_days, 0) },
          { key: 'slow', label: 'Slow-mover flag', sort: (p) => p.events.SLOW_MOVER || 0, render: (p) => (p.events.SLOW_MOVER ? `${p.events.SLOW_MOVER} notice(s)` : '–') },
        ]} rows={r.part1.weakest_by_revenue} />
        <Note>
          <p>The top 10 products by revenue produce {pct(top10share * 100, 0)} of sales; {revCatN} of them are {revCat}. By units, {unitCatN} of the top 10 are {unitCat}, at an average price of {aud2(avgUnitPrice)}. The weakest lines are listed below with their opening stock measured in days of actual sales; the Store Brain's response to slow lines is in <Link to={`/r/${runId}/report/part2#slow`}>Part 2</Link>.</p>
        </Note>
      </Section>
    </>
  );
}
