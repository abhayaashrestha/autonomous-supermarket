import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import { useRun } from '../App.jsx';
import { useApi, aud, aud2, num, hourLabel, EVENT_LABELS, MISSION_LABELS, CLASS_LABELS, CATEGORY_NAMES } from '../lib.js';
import { Page, Section, DataTable, Load, ProductLink, Severity, Receipt, RcLine, RcRule } from '../components/ui.jsx';
import { BRAND } from '../brand.js';
import { C } from './Part1Page.jsx';

const DAY_NAMES = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

export default function DailyPage() {
  const { runId, run } = useRun();
  const { day } = useParams();
  const d = Number(day);
  const navigate = useNavigate();
  const total = run?.config.store.simulationDays || 60;
  const rep = useApi(`/runs/${runId}/days/${d}`);
  const summary = useApi(`/runs/${runId}/report`);
  const go = (x) => navigate(`/r/${runId}/daily/${Math.min(total, Math.max(1, x))}`);
  return (
    <Page kicker="Audit trail" title={`Daily Report: Day ${d}`} lead="One reusable report for any simulated day, printed as the store's end-of-day Z-report. Choose a day from the strip or the list; every figure comes from that day's stored records.">
      <div className="day-picker">
        <button type="button" className="button secondary" disabled={d <= 1} onClick={() => go(d - 1)}>Previous day</button>
        <label>
          <span className="visually-hidden">Day</span>
          <select value={d} onChange={(e) => go(Number(e.target.value))}>
            {Array.from({ length: total }, (_, i) => i + 1).map((x) => <option key={x} value={x}>Day {x}</option>)}
          </select>
        </label>
        <button type="button" className="button secondary" disabled={d >= total} onClick={() => go(d + 1)}>Next day</button>
      </div>
      {summary.data && (
        <div className="day-strip" role="list" aria-label="Choose a day">
          {summary.data.part1.shopper.daily.map((x) => (
            <Link key={x.day} role="listitem" to={`/r/${runId}/daily/${x.day}`} className={`day-cell ${x.day_type} ${x.day === d ? 'current' : ''}`} title={`Day ${x.day}, ${x.weekday}${x.rain ? ', rain' : ''}: ${aud(x.revenue_cents)}`} aria-current={x.day === d ? 'page' : undefined}>
              <span>{x.day}</span>
              {x.rain ? <i aria-hidden="true" className="rain-dot" /> : null}
            </Link>
          ))}
        </div>
      )}
      <Load state={rep} what={`Loading Day ${d}`}>
        {(r) => <Body r={r} runId={runId} />}
      </Load>
    </Page>
  );
}

function Body({ r, runId }) {
  const s = r.summary;
  const [filter, setFilter] = useState('activity');
  const [evType, setEvType] = useState('ALL');
  const products = useMemo(() => {
    if (filter === 'all') return r.products;
    if (filter === 'alerts') return r.products.filter((p) => r.events.some((e) => e.product_id === p.product_id && e.event_type !== 'REORDER'));
    return r.products.filter((p) => p.received_qty || p.expired_qty || p.sold_out_hour !== null || p.lost_units);
  }, [r, filter]);
  const events = evType === 'ALL' ? r.events : r.events.filter((e) => e.event_type === evType);
  const removals = r.events.filter((e) => e.event_type === 'EXPIRY_REMOVED');
  const shocks = Object.entries(r.context.category_shocks).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <p className="day-context">
        <strong>{DAY_NAMES[s.weekday]}</strong>, {s.day_type}{s.rain ? ', raining' : ', dry'}. Traffic noise factor {r.context.traffic_noise.toFixed(2)}. Strongest category demand today: {CATEGORY_NAMES[shocks[0][0]]} ({shocks[0][1].toFixed(2)}×); weakest: {CATEGORY_NAMES[shocks[shocks.length - 1][0]]} ({shocks[shocks.length - 1][1].toFixed(2)}×).
      </p>
      <Section id="summary" title="End-of-day Z-report">
        <div className="zr-grid">
          <Receipt
            className="zreport"
            head={<><strong>{BRAND.full}</strong><br />{BRAND.location}</>}
            title={`Z-report, Day ${r.day}, ${DAY_NAMES[s.weekday]}`}
            footer={<>Trading 07:00 to 23:00, {s.rain ? 'rain' : 'dry'}. Run {runId}.</>}
          >
            <RcLine label="Customers" value={num(s.customers)} />
            <RcLine label="Left without buying" value={num(s.walkouts)} small />
            <RcLine label="Transactions" value={<Link to={`/r/${runId}/transactions?day=${r.day}`}>{num(s.transactions)}</Link>} />
            <RcLine label="Units sold" value={num(s.units_sold)} />
            <RcLine label="Average basket" value={`${num(s.avg_basket_units, 2)} units, ${aud2(s.atv_cents)}`} small />
            <RcRule />
            <RcLine label="Gross sales" value={aud2(s.revenue_cents)} strong />
            <RcLine label="Cost of goods sold" value={`−${aud2(s.cogs_cents)}`} />
            <RcLine label="Gross profit" value={aud2(s.gross_profit_cents)} strong />
            <RcLine label="Expired, written off" value={`${aud2(s.writeoff_value_cents)} (${num(s.writeoff_units)})`} tone={s.writeoff_units ? 'alert' : undefined} />
            <RcLine label="Lost sales" value={`${aud2(s.lost_revenue_cents)} (${num(s.lost_units)})`} tone={s.lost_units ? 'alert' : undefined} />
            <RcLine label="Products sold out" value={num(s.stockout_events)} tone={s.stockout_events ? 'alert' : undefined} />
            <RcRule />
            <RcLine label="Cash at open" value={aud2(s.opening_cash_cents)} />
            <RcLine label="Sales banked" value={`+${aud2(s.revenue_cents)}`} />
            <RcLine label="Orders placed" value={`−${aud2(s.replenishment_spend_cents)}`} />
            <RcLine label="Cash at close" value={aud2(s.closing_cash_cents)} strong />
            <RcRule />
            <RcLine label="Stock at open" value={`${num(s.opening_inventory_units)} units, ${aud(s.opening_inventory_value_cents)}`} small />
            <RcLine label="Stock at close" value={`${num(s.closing_inventory_units)} units, ${aud(s.closing_inventory_value_cents)}`} small />
            <RcLine label="Orders for tomorrow" value={`${num(s.replenishment_orders)} orders, ${num(s.replenishment_units)} units`} small />
          </Receipt>
          <div className="zr-side">
            <h3>Customers and revenue by hour</h3>
            <div className="chart">
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart data={r.hourly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E3E7EE" vertical={false} />
                  <XAxis dataKey="hour" tickFormatter={hourLabel} tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="c" tick={{ fontSize: 12 }} width={32} />
                  <YAxis yAxisId="r" orientation="right" tickFormatter={(v) => `A$${Math.round(v / 100)}`} tick={{ fontSize: 11 }} width={50} />
                  <Tooltip labelFormatter={hourLabel} formatter={(v, n) => (n === 'Revenue' ? aud2(v) : v)} />
                  <Legend />
                  <Bar isAnimationActive={false} yAxisId="r" dataKey="revenue_cents" name="Revenue" fill={C.soft} stroke="#BFC9DD" />
                  <Line isAnimationActive={false} yAxisId="c" dataKey="customers" name="Customers" stroke={C.primary} strokeWidth={2.5} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <h3>Missions</h3>
            <DataTable dense rowKey={(m) => m.mission} columns={[
              { key: 'mission', label: 'Mission', render: (m) => MISSION_LABELS[m.mission] },
              { key: 'transactions', label: 'Transactions', align: 'right' },
              { key: 'avg_units', label: 'Units', align: 'right', render: (m) => num(m.avg_units, 1) },
              { key: 'revenue_cents', label: 'Revenue', align: 'right', render: (m) => aud(m.revenue_cents) },
            ]} rows={r.missions} />
          </div>
        </div>
      </Section>

      <Section id="opening" title="Before opening">
        <div className="two-col">
          <div>
            <h3>Received (ordered at the end of Day {r.day - 1 || '—'})</h3>
            <DataTable dense rowKey={(o) => o.order_no} limit={12} empty={r.day === 1 ? 'Day 1 opens with the opening inventory; no replenishment had been ordered yet.' : 'Nothing was received.'} columns={[
              { key: 'name', label: 'Product', render: (o) => <ProductLink runId={runId} id={o.product_id} name={o.name} /> },
              { key: 'qty_ordered', label: 'Units', align: 'right' },
              { key: 'order_no', label: 'Order', align: 'right', render: (o) => <Link to={`/r/${runId}/order/${o.order_no}`}>{o.order_no}</Link> },
            ]} rows={r.received} />
          </div>
          <div>
            <h3>Expired stock removed</h3>
            <DataTable dense rowKey={(e) => e.event_no} empty="No stock reached expiry today." columns={[
              { key: 'name', label: 'Product', render: (e) => <ProductLink runId={runId} id={e.product_id} name={e.name} /> },
              { key: 'units', label: 'Units', align: 'right', render: (e) => e.metrics.units },
              { key: 'value', label: 'Write-off at cost', align: 'right', render: (e) => aud2(e.metrics.valueCents) },
            ]} rows={removals} />
          </div>
        </div>
      </Section>

      <Section id="trading" title="Unmet demand">
        <div>
            <DataTable dense rowKey={(l) => l.product_id} empty="Every request was met today." columns={[
              { key: 'name', label: 'Product', render: (l) => <ProductLink runId={runId} id={l.product_id} name={l.name} /> },
              { key: 'requested', label: 'Unavailable', align: 'right' },
              { key: 'substituted', label: 'Substituted', align: 'right' },
              { key: 'lost', label: 'Lost', align: 'right' },
            ]} rows={r.lost} />
        </div>
      </Section>

      <Section id="brain" title="Store Brain alerts and actions">
        <div className="chips" role="group" aria-label="Filter events">
          <button type="button" className={evType === 'ALL' ? 'chip on' : 'chip'} onClick={() => setEvType('ALL')}>All ({r.events.length})</button>
          {Object.entries(r.event_counts).map(([k, n]) => (
            <button type="button" key={k} className={evType === k ? 'chip on' : 'chip'} onClick={() => setEvType(k)}>{EVENT_LABELS[k] || k} ({n})</button>
          ))}
        </div>
        <DataTable dense rowKey={(e) => e.event_no} limit={25} empty="No events of this type today." columns={[
          { key: 'event_no', label: 'Event', align: 'right' },
          { key: 'phase', label: 'When', render: (e) => (e.phase === 'TRADING' ? hourLabel(e.hour) : e.phase === 'OPENING' ? 'Opening' : 'Close') },
          { key: 'event_type', label: 'Type', render: (e) => EVENT_LABELS[e.event_type] || e.event_type },
          { key: 'severity', label: 'Severity', render: (e) => <Severity value={e.severity} /> },
          { key: 'name', label: 'Product', render: (e) => (e.product_id ? <ProductLink runId={runId} id={e.product_id} name={e.name} /> : '–') },
          { key: 'message', label: 'What the Brain recorded', nosort: true },
          { key: 'order_no', label: 'Order', align: 'right', render: (e) => (e.order_no ? <Link to={`/r/${runId}/order/${e.order_no}`}>{e.order_no}</Link> : '–') },
        ]} rows={events} />
      </Section>

      <Section id="orders" title={`Orders placed at close (arrive Day ${r.day + 1})`}>
        <DataTable dense rowKey={(o) => o.order_no} limit={15} empty="No orders were placed at the close of this day." columns={[
          { key: 'order_no', label: 'Order', align: 'right', render: (o) => <Link to={`/r/${runId}/order/${o.order_no}`}>{o.order_no}</Link> },
          { key: 'name', label: 'Product', render: (o) => <ProductLink runId={runId} id={o.product_id} name={o.name} /> },
          { key: 'reason', label: 'Reason', render: (o) => ({ SOLD_OUT: 'Sold out', FRESH_DAILY: 'Daily fresh', LOW_STOCK: 'Low stock' }[o.reason]) },
          { key: 'forecast_daily_demand', label: 'Forecast/day', align: 'right', render: (o) => num(o.forecast_daily_demand, 1) },
          { key: 'usable_stock_at_order', label: 'Usable stock', align: 'right' },
          { key: 'target_stock', label: 'Target', align: 'right' },
          { key: 'qty_ordered', label: 'Ordered', align: 'right' },
          { key: 'total_cost_cents', label: 'Cost', align: 'right', render: (o) => aud2(o.total_cost_cents) },
          { key: 'cash_after_cents', label: 'Cash after', align: 'right', render: (o) => aud2(o.cash_after_cents) },
        ]} rows={r.orders_placed} />
      </Section>

      <Section id="stock" title="Stock movements by product">
        <div className="chips" role="group" aria-label="Filter products">
          {[['activity', 'Received, expired or sold out'], ['alerts', 'With a Store Brain alert'], ['all', 'All products']].map(([k, l]) => (
            <button type="button" key={k} className={filter === k ? 'chip on' : 'chip'} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
        <DataTable dense rowKey={(p) => p.product_id} limit={30} columns={[
          { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
          { key: 'product_class', label: 'Class', render: (p) => CLASS_LABELS[p.product_class] },
          { key: 'opening_qty', label: 'Opening', align: 'right' },
          { key: 'received_qty', label: '+ Received', align: 'right' },
          { key: 'expired_qty', label: '− Expired', align: 'right' },
          { key: 'sold_qty', label: '− Sold', align: 'right' },
          { key: 'closing_qty', label: '= Closing', align: 'right' },
          { key: 'sold_out_hour', label: 'Sold out', align: 'right', render: (p) => (p.sold_out_hour === null ? '–' : hourLabel(p.sold_out_hour)) },
          { key: 'lost_units', label: 'Lost', align: 'right' },
          { key: 'revenue_cents', label: 'Revenue', align: 'right', render: (p) => aud2(p.revenue_cents) },
          { key: 'forecast_daily_demand', label: 'Forecast tomorrow', align: 'right', render: (p) => num(p.forecast_daily_demand, 1) },
        ]} rows={products} />
      </Section>

      <Section id="cash" title="Cash ledger">
        <DataTable dense rowKey={(c) => c.entry_no} limit={10} columns={[
          { key: 'entry_no', label: 'Entry', align: 'right' },
          { key: 'entry_type', label: 'Type', render: (c) => ({ OPENING_BALANCE: 'Opening balance', SALES_REVENUE: 'Sales revenue', REPLENISHMENT_ORDER: 'Replenishment order' }[c.entry_type]) },
          { key: 'note', label: 'Detail', nosort: true },
          { key: 'amount_cents', label: 'Amount', align: 'right', render: (c) => aud2(c.amount_cents) },
          { key: 'balance_after_cents', label: 'Balance', align: 'right', render: (c) => aud2(c.balance_after_cents) },
        ]} rows={r.cash} />
      </Section>
    </>
  );
}
