import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import { useRun } from '../App.jsx';
import { useApi, aud, aud2, num, pct, hourLabel, EVENT_LABELS, CLASS_LABELS } from '../lib.js';
import { Page, Section, Figures, Figure, DataTable, Load, KeyValue, DayLink, Severity } from '../components/ui.jsx';
import { C, weekendAreas } from './Part1Page.jsx';

export default function ProductPage() {
  const { runId } = useRun();
  const { productId } = useParams();
  const t = useApi(`/runs/${runId}/product/${productId}`);
  return (
    <Load state={t} what="Loading product history">
      {(d) => <Body d={d} runId={runId} />}
    </Load>
  );
}

function Body({ d, runId }) {
  const navigate = useNavigate();
  const p = d.product;
  const sum = (k) => d.series.reduce((a, r) => a + r[k], 0);
  const notReorder = d.events.filter((e) => e.event_type !== 'REORDER');
  return (
    <Page kicker={`Product ${p.product_id}`} title={p.name} lead={`${p.product_id}, ${p.category_name}. 60-day history of this product in run ${runId}: stock, sales, orders, lots and every Store Brain event.`}>
      <Section title="Product record">
        <KeyValue items={[
          ['Unit cost / selling price', `${aud2(p.unit_cost_cents)} / ${aud2(p.unit_price_cents)} (${pct((1 - p.unit_cost_cents / p.unit_price_cents) * 100, 0)} margin)`],
          ['Perishable', p.perishable ? `Yes, ${p.shelf_life_days}-day shelf life on delivery` : 'No'],
          ['Store Brain class', CLASS_LABELS[p.product_class]],
          ['Initial quantity', `${num(p.initial_qty)} (${aud2(p.initial_qty * p.unit_cost_cents)} at cost)`],
          ['Case pack', p.case_pack],
          ['Popularity weight / planned demand', `${p.popularity} / ${num(p.planned_daily_demand, 1)} units per day`],
        ]} />
        <Figures>
          <Figure label="Units sold" value={num(d.totals.units)} sub={`${num(d.totals.units / 60, 1)} per day`} />
          <Figure label="Revenue" value={aud2(d.totals.revenue_cents)} />
          <Figure label="Gross profit" value={aud2(d.totals.revenue_cents - d.totals.cogs_cents)} />
          <Figure label="Received" value={num(sum('received_qty'))} sub={`${d.orders.length} orders`} />
          <Figure label="Expired" value={num(sum('expired_qty'))} sub={aud2(sum('expired_qty') * p.unit_cost_cents)} />
          <Figure label="Days sold out" value={num(d.series.filter((r) => r.sold_out_hour !== null).length)} sub={`${num(sum('lost_units'))} units lost`} tone={sum('lost_units') ? 'alert' : undefined} />
        </Figures>
      </Section>
      <Section title="Stock and sales by day">
        <p className="chart-hint">Weekends shaded. Click a day to open its Daily Report.</p>
        <div className="chart">
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={d.series} onClick={(e) => e && e.activeLabel && navigate(`/r/${runId}/daily/${e.activeLabel}`)} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              {weekendAreas(d.series)}
              <CartesianGrid stroke="#E3E7EE" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} interval={4} />
              <YAxis tick={{ fontSize: 12 }} width={44} />
              <Tooltip labelFormatter={(x) => `Day ${x}`} />
              <Legend />
              <Bar isAnimationActive={false} dataKey="sold_qty" name="Sold" fill={C.primary} />
              <Bar isAnimationActive={false} dataKey="expired_qty" name="Expired" fill={C.alert} />
              <Bar isAnimationActive={false} dataKey="lost_units" name="Lost" fill={C.ticket} />
              <Line isAnimationActive={false} dataKey="closing_qty" name="Closing stock" stroke={C.secondary} strokeWidth={2} dot={false} />
              <Line isAnimationActive={false} dataKey="forecast_daily_demand" name="Brain forecast" stroke={C.grey} strokeDasharray="4 3" dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <DataTable dense rowKey={(r) => r.day} limit={14} columns={[
          { key: 'day', label: 'Day', align: 'right', render: (r) => <DayLink runId={runId} day={r.day} /> },
          { key: 'weekday', label: 'Weekday', render: (r) => `${r.weekday}${r.rain ? ', rain' : ''}` },
          { key: 'opening_qty', label: 'Opening', align: 'right' },
          { key: 'received_qty', label: '+ Received', align: 'right' },
          { key: 'expired_qty', label: '− Expired', align: 'right' },
          { key: 'sold_qty', label: '− Sold', align: 'right' },
          { key: 'closing_qty', label: '= Closing', align: 'right' },
          { key: 'sold_out_hour', label: 'Sold out', align: 'right', render: (r) => (r.sold_out_hour === null ? '–' : hourLabel(r.sold_out_hour)) },
          { key: 'lost_units', label: 'Lost', align: 'right' },
          { key: 'forecast_daily_demand', label: 'Forecast', align: 'right', render: (r) => num(r.forecast_daily_demand, 1) },
          { key: 'ordered_qty', label: 'Ordered at close', align: 'right' },
        ]} rows={d.series} />
      </Section>
      <Section title="Store Brain events (excluding order confirmations)">
        <DataTable dense rowKey={(e) => e.event_no} limit={20} empty="No alerts for this product." columns={[
          { key: 'day', label: 'Day', align: 'right', render: (e) => <DayLink runId={runId} day={e.day} /> },
          { key: 'event_type', label: 'Type', render: (e) => EVENT_LABELS[e.event_type] || e.event_type },
          { key: 'severity', label: 'Severity', render: (e) => <Severity value={e.severity} /> },
          { key: 'message', label: 'Recorded message', nosort: true },
          { key: 'order_no', label: 'Order', align: 'right', render: (e) => (e.order_no ? <Link to={`/r/${runId}/order/${e.order_no}`}>{e.order_no}</Link> : '–') },
        ]} rows={notReorder} />
      </Section>
      <Section title="Stock lots">
        <DataTable dense rowKey={(l) => l.lot_no} limit={15} columns={[
          { key: 'lot_no', label: 'Lot', align: 'right' },
          { key: 'source', label: 'Source', render: (l) => (l.source === 'OPENING' ? 'Opening inventory' : <Link to={`/r/${runId}/order/${l.order_no}`}>Order {l.order_no}</Link>) },
          { key: 'received_day', label: 'Received', align: 'right', render: (l) => <DayLink runId={runId} day={l.received_day} /> },
          { key: 'expiry_day', label: 'Expiry day', align: 'right', render: (l) => l.expiry_day ?? '–' },
          { key: 'qty_received', label: 'Units', align: 'right' },
          { key: 'sold', label: 'Sold', align: 'right' },
          { key: 'expired', label: 'Expired', align: 'right' },
          { key: 'remaining', label: 'On hand at Day 60', align: 'right' },
        ]} rows={d.lots} />
        <p className="muted"><Link to={`/r/${runId}/transactions?product=${p.product_id}`}>See every transaction that included this product</Link>.</p>
      </Section>
    </Page>
  );
}
