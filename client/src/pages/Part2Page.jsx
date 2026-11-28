import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import { useRun } from '../App.jsx';
import { useApi, useHashScroll, aud, aud2, num, pct, hourLabel, EVENT_LABELS, EVENT_DESCRIPTIONS, CLASS_LABELS } from '../lib.js';
import { Page, Section, Figures, Figure, DataTable, Load, Note, ProductLink, DayLink } from '../components/ui.jsx';
import { C, weekendAreas } from './Part1Page.jsx';

const audAxis = (v) => `A$${(v / 100000).toLocaleString("en-AU", { maximumFractionDigits: 1 })}k`;

export default function Part2Page() {
  const { runId } = useRun();
  const report = useApi(`/runs/${runId}/report`);
  useHashScroll(!!report.data);
  return (
    <Page part="2" kicker="60-day report, part 2" title="Inventory and autonomous operations" lead="What operational problems occurred, and what the Store Brain did about them. Every count below is drawn from the Store Brain's recorded events, orders and stock movements.">
      <Load state={report} what="Loading operations">
        {(r) => <Body r={r} runId={runId} />}
      </Load>
    </Page>
  );
}

function Body({ r, runId }) {
  const navigate = useNavigate();
  const p2 = r.part2;
  const s = r.part1.store;
  const ev = p2.event_counts;
  const goDay = (e) => { if (e && e.activeLabel) navigate(`/r/${runId}/daily/${e.activeLabel}`); };
  const so = p2.stockouts;
  const evening = so.by_hour.filter((h) => h.hour >= 17).reduce((a, h) => a + h.n, 0);
  const wo = p2.expiry;
  const woTop = wo.by_product[0];
  const woWeekday = [...wo.by_weekday].sort((a, b) => b.value_cents - a.value_cents);
  const avgSpend = p2.replenishment.spend_cents / s.days;
  const avgRev = s.revenue_cents / s.days;
  const { run } = useRun();
  const bc = run?.config?.brain;
  const weatherId = run?.config?.shopping?.weatherAddOn?.productId;
  const soByClass = (cls) => so.by_product.filter((p) => p.product_class === cls).reduce((a, p) => a + p.stockout_days, 0);
  const soFresh = soByClass('FRESH_DAILY');
  const soAmbient = soByClass('AMBIENT');
  const soHours = so.by_hour.flatMap((h) => Array(h.n).fill(h.hour));
  const medianHour = soHours.length ? soHours[Math.floor(soHours.length / 2)] : null;
  const woLong = r.products.filter((p) => p.perishable && p.shelf_life_days >= 4).reduce((a, p) => a + p.writeoff_value_cents, 0);
  const woLongShare = wo.value_cents ? woLong / wo.value_cents : 0;
  const removalPeakAfterWeekend = woWeekday.slice(0, 2).some((w) => w.weekday === 'Sun' || w.weekday === 'Mon');
  const ls = p2.low_stock;
  const lsOther = ls.events - ls.actioned - ls.unactioned_last_day;
  const flagged = p2.slow_movers.flagged;
  const weatherFlag = flagged.find((f) => f.product_id === weatherId);
  const firstWeek = p2.daily.filter((d) => d.day <= 7);
  const later = p2.daily.filter((d) => d.day > 7);
  const avgOf = (rows) => rows.reduce((a, d) => a + d.replenishment_spend_cents, 0) / Math.max(rows.length, 1);
  const spendWeek1 = avgOf(firstWeek);
  const spendLater = avgOf(later);
  const adj = p2.policy_adjustments;
  const ups = adj.filter((a) => a.metrics.factorAfter > a.metrics.factorBefore);
  const downs = adj.filter((a) => a.metrics.factorAfter < a.metrics.factorBefore);
  const both = [...new Set(ups.map((a) => a.product_id))].filter((id) => downs.some((d) => d.product_id === id)).map((id) => adj.find((a) => a.product_id === id).name);
  const brainRows = Object.keys(EVENT_LABELS).map((k) => ({ type: k, label: EVENT_LABELS[k], description: EVENT_DESCRIPTIONS[k], count: ev[k] || 0 }));
  return (
    <>
      <Section id="brain" title="What the Store Brain detected and did">
        <Figures>
          <Figure label="Low-stock decisions" value={num(p2.low_stock.events)} sub={`${num(p2.low_stock.actioned)} led to an order`} />
          <Figure label="Sold-out events" value={num(so.events)} sub={`${num(p2.sold_out_responses.actioned)} of ${num(p2.sold_out_responses.events)} closing responses ordered`} tone="alert" />
          <Figure label="Expiry removals / warnings" value={`${num(wo.removal_events)} / ${num(wo.warning_events)}`} />
          <Figure label="Slow-mover notices" value={num(ev.SLOW_MOVER)} sub={`${p2.slow_movers.flagged.length} product(s)`} />
          <Figure label="Replenishment orders" value={num(p2.replenishment.orders)} sub={aud(p2.replenishment.spend_cents)} />
          <Figure label="Cash-constrained orders" value={num(p2.cash.constrained_orders)} />
        </Figures>
        <DataTable dense rowKey={(x) => x.type} columns={[
          { key: 'label', label: 'Event type', render: (x) => <Link to={`/r/${runId}/brain?type=${x.type}`}>{x.label}</Link> },
          { key: 'description', label: 'Meaning', nosort: true },
          { key: 'count', label: 'Recorded', align: 'right', render: (x) => num(x.count) },
        ]} rows={brainRows} />
        <p className="muted">Event types that did not occur are shown as zero rather than omitted. Low-stock and sold-out conditions on Day 60 are reported without an order because nothing ordered then could arrive within the horizon.</p>
      </Section>

      <Section id="cases" title="Material cases: condition, action, outcome">
        <p>Each case is selected by rule (the largest impact of its type in this run) and traced through the recorded history.</p>
        <div className="cases">
          {r.cases.map((c) => (
            <article key={c.title} className="case">
              <h3>{c.title}</h3>
              <ol className="trace">
                {c.steps.map((st) => (
                  <li key={st.stage}>
                    <span className="trace-stage">{st.stage}</span>
                    <p>{st.text} <Link to={st.link}>Check the record</Link></p>
                  </li>
                ))}
              </ol>
            </article>
          ))}
        </div>
      </Section>

      <Section id="stockouts" title="Stockouts and lost sales">
        <Figures>
          <Figure label="Stockout events" value={num(so.events)} sub="product-days that sold out" tone="alert" />
          <Figure label="Lost units (not substituted)" value={num(so.lost_units)} />
          <Figure label="Lost sales at retail" value={aud2(so.lost_revenue_cents)} sub={`${pct(s.lost_pct_of_revenue, 2)} of revenue`} />
          <Figure label="Sold out from 17:00" value={pct((evening / Math.max(so.events, 1)) * 100, 0)} sub={`${evening} of ${so.events}`} />
        </Figures>
        <div className="two-col">
          <div>
            <h3>Hour at which products sold out</h3>
            <div className="chart">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={so.by_hour} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E3E7EE" vertical={false} />
                  <XAxis dataKey="hour" tickFormatter={hourLabel} tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 12 }} width={32} allowDecimals={false} />
                  <Tooltip labelFormatter={hourLabel} />
                  <Bar isAnimationActive={false} dataKey="n" name="Sold-out events" fill={C.alert} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <Note>
            <p>{num(soFresh)} of the {num(so.events)} stockout days were short-life fresh lines (shelf life of 3 days or less), which are ordered for one day at a time, and {num(soAmbient)} were non-perishable lines.{medianHour !== null && ` The median sell-out time was ${hourLabel(medianHour)}.`}{so.events > 0 && soAmbient / so.events < 0.1 && bc && ` Non-perishable lines rarely sold out, because their reorder point (${bc.classes.AMBIENT.reorderPointDays} days of forecast) gives a buffer longer than the one-day lead time.`}</p>
            <p>Every stockout was recorded with its hour, and each one got top priority in that evening's order. That fixes the next day but not the same evening, because only one delivery arrives per day.</p>
          </Note>
        </div>
        <DataTable dense rowKey={(p) => p.product_id} initialSort={{ key: 'lost_revenue_cents', dir: 'desc' }} limit={10} columns={[
          { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
          { key: 'product_class', label: 'Class', render: (p) => CLASS_LABELS[p.product_class] },
          { key: 'stockout_days', label: 'Days sold out', align: 'right' },
          { key: 'avg_sold_out_hour', label: 'Typical hour', align: 'right', render: (p) => (p.avg_sold_out_hour === null ? '–' : hourLabel(Math.round(p.avg_sold_out_hour))) },
          { key: 'lost_units', label: 'Lost units', align: 'right' },
          { key: 'lost_revenue_cents', label: 'Lost sales', align: 'right', render: (p) => aud(p.lost_revenue_cents) },
          { key: 'substitute_units', label: 'Units sold as substitutes', align: 'right' },
        ]} rows={so.by_product} />
      </Section>

      <Section id="lowstock" title="Low stock">
        <p>{num(p2.low_stock.events)} low-stock conditions were detected, and {num(p2.low_stock.actioned)} led to an order sized up to the product's target.{ls.unactioned_last_day > 0 && ` ${num(ls.unactioned_last_day)} occurred on Day 60, when no order is placed.`}{lsOther > 0 && ` ${num(lsOther)} were for products flagged as slow movers, whose replenishment is suppressed.`} The products below triggered most often.{bc && ` Non-perishable lines are reordered at ${bc.classes.AMBIENT.reorderPointDays} days of forecast and filled to ${bc.classes.AMBIENT.targetCoverDays} days.`}</p>
        <DataTable dense rowKey={(p) => p.product_id} limit={10} columns={[
          { key: 'name', label: 'Product', render: (p) => <Link to={`/r/${runId}/brain?type=LOW_STOCK&product=${p.product_id}`}>{p.name}</Link> },
          { key: 'category_name', label: 'Category' },
          { key: 'events', label: 'Low-stock events', align: 'right' },
        ]} rows={p2.low_stock.by_product} />
      </Section>

      <Section id="expiry" title="Expiry and write-off">
        <Figures>
          <Figure label="Expired units" value={num(wo.units)} />
          <Figure label="Write-off at cost" value={aud2(wo.value_cents)} sub={`${pct(s.writeoff_pct_of_revenue, 2)} of revenue`} />
          <Figure label="Removal events" value={num(wo.removal_events)} />
          <Figure label="Approaching-expiry warnings" value={num(wo.warning_events)} />
        </Figures>
        <div className="two-col">
          <div>
            <h3>Write-off by product</h3>
            <DataTable dense rowKey={(p) => p.product_id} initialSort={{ key: 'writeoff_value_cents', dir: 'desc' }} columns={[
              { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
              { key: 'shelf_life_days', label: 'Life', align: 'right', render: (p) => `${p.shelf_life_days}d` },
              { key: 'writeoff_units', label: 'Units', align: 'right' },
              { key: 'writeoff_value_cents', label: 'Value', align: 'right', render: (p) => aud2(p.writeoff_value_cents) },
              { key: 'writeoff_rate_pct', label: 'Of received', align: 'right', render: (p) => pct(p.writeoff_rate_pct) },
            ]} rows={wo.by_product} />
            <h3>Write-off by category</h3>
            <DataTable dense rowKey={(c) => c.category} initialSort={{ key: 'value_cents', dir: 'desc' }} columns={[
              { key: 'category_name', label: 'Category' },
              { key: 'units', label: 'Units', align: 'right' },
              { key: 'value_cents', label: 'Value', align: 'right', render: (c) => aud2(c.value_cents) },
            ]} rows={wo.by_category} />
          </div>
          <div>
            <h3>Write-off by day removed</h3>
            <div className="chart">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={wo.by_weekday} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E3E7EE" vertical={false} />
                  <XAxis dataKey="weekday" tick={{ fontSize: 12 }} />
                  <YAxis tickFormatter={(v) => `A$${v / 100}`} tick={{ fontSize: 12 }} width={48} />
                  <Tooltip formatter={(v) => aud2(v)} />
                  <Bar isAnimationActive={false} dataKey="value_cents" name="Write-off" fill={C.alert} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <Note>
              {woTop && <p>{woTop.name} ({woTop.shelf_life_days}-day life) accounts for {pct((woTop.writeoff_value_cents / Math.max(wo.value_cents, 1)) * 100, 0)} of write-off value.{woTop.shelf_life_days === 1 && ' A product that can only be sold on its delivery day turns every over-forecast into waste.'}</p>}
              {woWeekday.length > 1 && <p>Removals peak on {woWeekday[0].weekday} and {woWeekday[1].weekday}.{removalPeakAfterWeekend && ' Stock is removed the morning after it fails to sell, so this is largely stock left over from the quieter weekend; the Brain\'s 7-day forecast does not distinguish weekends.'}</p>}
              <p>Perishable lines with 4 or more days of life produced {pct(woLongShare * 100, 0)} of write-off value{woLongShare < 0.1 ? ': unsold units carry over and the Brain orders net of them.' : '.'} Expired units are removed before opening, and Commercial Assurance check B5 tests that no expired unit was ever sold.</p>
            </Note>
          </div>
        </div>
      </Section>

      <Section id="slow" title="Slow-moving stock">
        {p2.slow_movers.flagged.length === 0 ? <p>No product met the slow-mover rule in this run (0 flags).</p> : (
          <DataTable dense rowKey={(p) => p.product_id} columns={[
            { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
            { key: 'first_flag_day', label: 'First flagged', align: 'right', render: (p) => <DayLink runId={runId} day={p.first_flag_day} /> },
            { key: 'stock_at_flag', label: 'Stock at flag', align: 'right' },
            { key: 'cover_at_flag', label: 'Days of cover', align: 'right', render: (p) => num(p.cover_at_flag, 0) },
            { key: 'value_at_flag_cents', label: 'Value at flag', align: 'right', render: (p) => aud2(p.value_at_flag_cents) },
            { key: 'flags', label: 'Notices', align: 'right' },
            { key: 'cleared', label: 'Cleared', align: 'right' },
            { key: 'avg_daily_units', label: 'Sold per day', align: 'right', render: (p) => num(p.avg_daily_units, 2) },
          ]} rows={p2.slow_movers.flagged} />
        )}
        <h3>Lowest-velocity non-perishable lines</h3>
        <DataTable dense rowKey={(p) => p.product_id} columns={[
          { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
          { key: 'avg_daily_units', label: 'Sold per day', align: 'right', render: (p) => num(p.avg_daily_units, 2) },
          { key: 'initial_qty', label: 'Opening units', align: 'right' },
          { key: 'opening_cover_days', label: 'Opening days of cover', align: 'right', render: (p) => num(p.opening_cover_days, 0) },
          { key: 'closing_qty', label: 'Closing units', align: 'right' },
          { key: 'closing_value_cents', label: 'Closing value', align: 'right', render: (p) => aud2(p.closing_value_cents) },
        ]} rows={p2.slow_movers.low_velocity} />
        <Note>
          <p>{flagged.length === 0 ? 'No product met the slow-mover rule in this run.' : `${flagged.length} product${flagged.length === 1 ? ' was' : 's were'} flagged: ${flagged.map((f) => f.name).join(', ')}.`}{weatherFlag && ` ${weatherFlag.name} is weather-driven, so a dry spell made it look slow.`} While a line is flagged the Brain suppresses replenishment and refers the stock value to the manager; it does not mark down or delist (that is a manager decision). <Link to={`/r/${runId}/report/part3#finding-3`}>Finding 3</Link> discusses where this rule misleads.</p>
        </Note>
      </Section>

      <Section id="replenishment" title="Replenishment">
        <Figures>
          <Figure label="Orders placed" value={num(p2.replenishment.orders)} />
          <Figure label="Units ordered" value={num(p2.replenishment.units)} />
          <Figure label="Replenishment spending" value={aud2(p2.replenishment.spend_cents)} sub={`${aud(avgSpend)} per day`} />
          <Figure label="Largest day of ordering" value={aud2(p2.replenishment.max_day.v)} sub={<DayLink runId={runId} day={p2.replenishment.max_day.day} />} />
        </Figures>
        <div className="two-col">
          <DataTable dense rowKey={(x) => x.reason} columns={[
            { key: 'reason', label: 'Reason', render: (x) => ({ SOLD_OUT: 'Sold out (priority 1)', FRESH_DAILY: 'Daily fresh order (priority 2)', LOW_STOCK: 'Low stock (priority 3)' }[x.reason] || x.reason) },
            { key: 'orders', label: 'Orders', align: 'right', render: (x) => num(x.orders) },
            { key: 'units', label: 'Units', align: 'right', render: (x) => num(x.units) },
            { key: 'spend_cents', label: 'Spend', align: 'right', render: (x) => aud(x.spend_cents) },
          ]} rows={p2.replenishment.by_reason} />
          <DataTable dense rowKey={(x) => x.category} initialSort={{ key: 'spend_cents', dir: 'desc' }} columns={[
            { key: 'category_name', label: 'Category' },
            { key: 'orders', label: 'Orders', align: 'right', render: (x) => num(x.orders) },
            { key: 'units', label: 'Units', align: 'right', render: (x) => num(x.units) },
            { key: 'spend_cents', label: 'Spend', align: 'right', render: (x) => aud(x.spend_cents) },
          ]} rows={p2.replenishment.by_category} />
        </div>
        <h3>Daily replenishment spending against revenue</h3>
        <p className="chart-hint">Click a day to open its Daily Report.</p>
        <div className="chart">
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={p2.daily} onClick={goDay} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              {weekendAreas(p2.daily)}
              <CartesianGrid stroke="#E3E7EE" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} interval={4} />
              <YAxis tickFormatter={audAxis} tick={{ fontSize: 12 }} width={52} />
              <Tooltip formatter={(v) => aud(v)} labelFormatter={(d) => `Day ${d}`} />
              <Legend />
              <Bar isAnimationActive={false} dataKey="replenishment_spend_cents" name="Replenishment spend" fill={C.secondary} />
              <Line isAnimationActive={false} dataKey="revenue_cents" name="Revenue" stroke={C.primary} strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <Note>
          <p>In the first 7 days the Brain spent {aud(spendWeek1)} a day, against {aud(spendLater)} a day afterwards{spendWeek1 < spendLater ? ', because the opening stock of non-perishables was still selling down' : ''}. Across the run it spent {aud(avgSpend)} a day against {aud(avgRev)} of revenue.</p>
        </Note>
      </Section>

      <Section id="cash" title="Operating cash and the cash constraint">
        <Figures>
          <Figure label="Cash-constrained orders" value={num(p2.cash.constrained_orders)} />
          <Figure label="Low-cash warnings" value={num(p2.cash.low_cash_warnings)} />
          <Figure label="Lowest closing cash" value={aud2(p2.cash.lowest_closing_cash.v)} sub={<DayLink runId={runId} day={p2.cash.lowest_closing_cash.day} />} />
          <Figure label="Largest single order" value={aud2(p2.cash.max_single_order_cents)} />
        </Figures>
        <div className="chart">
          <ResponsiveContainer width="100%" height={220}>
            <ComposedChart data={p2.daily} onClick={goDay} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#E3E7EE" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} interval={4} />
              <YAxis tickFormatter={audAxis} tick={{ fontSize: 12 }} width={52} />
              <Tooltip formatter={(v) => aud(v)} labelFormatter={(d) => `Day ${d}`} />
              <Legend />
              <Line isAnimationActive={false} dataKey="closing_cash_cents" name="Closing operating cash" stroke={C.primary} strokeWidth={2} dot={false} />
              <Line isAnimationActive={false} dataKey="closing_inventory_value_cents" name="Closing inventory value" stroke={C.secondary} strokeWidth={2} dot={false} strokeDasharray="5 3" />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        {p2.cash.constrained_orders > 0 ? (
          <DataTable dense rowKey={(o) => o.order_no} columns={[
            { key: 'order_no', label: 'Order', render: (o) => <Link to={`/r/${runId}/order/${o.order_no}`}>{o.order_no}</Link> },
            { key: 'order_day', label: 'Day', align: 'right' },
            { key: 'product_id', label: 'Product' },
            { key: 'qty_requested', label: 'Requested', align: 'right' },
            { key: 'qty_ordered', label: 'Approved', align: 'right' },
            { key: 'cash_before_cents', label: 'Cash before', align: 'right', render: (o) => aud2(o.cash_before_cents) },
          ]} rows={p2.cash.constrained} />
        ) : (
          <Note>
            <p>Replenishment was never constrained by cash (0 constrained orders). The lowest closing balance was {aud(p2.cash.lowest_closing_cash.v)}, on Day {p2.cash.lowest_closing_cash.day}, and the largest single order was {aud2(p2.cash.max_single_order_cents)}. Every day's revenue exceeded that day's replenishment, because only product cost is inside the model. The cash rule (fund by priority, keep a {aud(p2.cash.reserve_cents)} reserve, cut orders that do not fit) is implemented and recorded with every order's cash before and after, and it is exercised by the automated tests. In this run it simply never had to act.</p>
          </Note>
        )}
      </Section>

      <Section id="policy" title="Fresh order-factor adjustments">
        <DataTable dense rowKey={(x) => `${x.day}-${x.product_id}`} empty="No adjustments in this run." columns={[
          { key: 'day', label: 'Day', align: 'right', render: (x) => <DayLink runId={runId} day={x.day} /> },
          { key: 'name', label: 'Product', render: (x) => <ProductLink runId={runId} id={x.product_id} name={x.name} /> },
          { key: 'before', label: 'Factor', nosort: true, render: (x) => `${x.metrics.factorBefore.toFixed(2)} to ${x.metrics.factorAfter.toFixed(2)}` },
          { key: 'rate', label: '7-day write-off', align: 'right', nosort: true, render: (x) => pct(x.metrics.writeOffRate7d * 100) },
          { key: 'so', label: 'Days sold out (7)', align: 'right', nosort: true, render: (x) => x.metrics.soldOutDays7d },
        ]} rows={p2.policy_adjustments} />
        {adj.length > 0 && <p className="muted">{num(ups.length)} adjustment{ups.length === 1 ? '' : 's'} raised an order factor (the line kept selling out with little waste) and {num(downs.length)} lowered one (write-off above the limit).{both.length > 0 && ` ${both.join(', ')} moved both ways, because ${both.length === 1 ? 'it' : 'they'} suffered both problems.`}</p>}
      </Section>

      <Section id="closing" title="Closing inventory position">
        <div className="two-col">
          <DataTable dense rowKey={(x) => x.category} initialSort={{ key: 'value_cents', dir: 'desc' }} columns={[
            { key: 'category_name', label: 'Category' },
            { key: 'units', label: 'Units', align: 'right', render: (x) => num(x.units) },
            { key: 'value_cents', label: 'Value at cost', align: 'right', render: (x) => aud(x.value_cents) },
          ]} rows={p2.closing_position.by_category} />
          <DataTable dense rowKey={(x) => x.product_class} columns={[
            { key: 'product_class', label: 'Class', render: (x) => CLASS_LABELS[x.product_class] },
            { key: 'units', label: 'Units', align: 'right', render: (x) => num(x.units) },
            { key: 'value_cents', label: 'Value', align: 'right', render: (x) => aud(x.value_cents) },
            { key: 'cover', label: 'Days of cover', align: 'right', sort: (x) => x.value_cents / x.daily_cogs_cents, render: (x) => num(x.value_cents / Math.max(x.daily_cogs_cents, 1), 1) },
          ]} rows={p2.closing_position.by_class} />
        </div>
        <p>The store closed Day 60 with {num(p2.closing_position.total_units)} units worth {aud(p2.closing_position.total_value_cents)} at cost, against {aud(s.opening_inventory_value_cents)} at opening.</p>
      </Section>

      <Section id="daily-ops" title="Inventory and write-off across the 60 days">
        <div className="chart">
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={p2.daily} onClick={goDay} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              {weekendAreas(p2.daily, 'v')}
              <CartesianGrid stroke="#E3E7EE" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} interval={4} />
              <YAxis yAxisId="v" tickFormatter={audAxis} tick={{ fontSize: 12 }} width={52} />
              <YAxis yAxisId="w" orientation="right" tickFormatter={(v) => `A$${v / 100}`} tick={{ fontSize: 12 }} width={52} />
              <Tooltip formatter={(v) => aud2(v)} labelFormatter={(d) => `Day ${d}`} />
              <Legend />
              <Line isAnimationActive={false} yAxisId="v" dataKey="closing_inventory_value_cents" name="Closing inventory value" stroke={C.secondary} strokeWidth={2} dot={false} />
              <Bar isAnimationActive={false} yAxisId="w" dataKey="writeoff_value_cents" name="Write-off (right axis)" fill={C.alert} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Section>
    </>
  );
}
