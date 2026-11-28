import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useRun } from '../App.jsx';
import { useApi, aud2, num, EVENT_LABELS, CLASS_LABELS } from '../lib.js';
import { Page, Section, DataTable, Load, KeyValue, DayLink, ProductLink } from '../components/ui.jsx';

export default function OrderPage() {
  const { runId } = useRun();
  const { orderNo } = useParams();
  const o = useApi(`/runs/${runId}/orders/${orderNo}`);
  return (
    <Load state={o} what="Loading order">
      {(x) => (
        <Page kicker="Audit trail" title={`Delivery docket: order ${x.order_no}`} lead="The full trace of one autonomous decision: the condition that triggered it, the cash it used, the stock lot it created and what happened to those units.">
          <Section title="Decision">
            <KeyValue items={[
              ['Product', <ProductLink key="p" runId={runId} id={x.product_id} name={`${x.name} (${x.product_id})`} />],
              ['Class', CLASS_LABELS[x.product_class]],
              ['Reason and priority', `${({ SOLD_OUT: 'Sold out', FRESH_DAILY: 'Daily fresh order', LOW_STOCK: 'Low stock' })[x.reason]}, priority ${x.priority}`],
              ['Placed', <span key="d">at the close of <DayLink runId={runId} day={x.order_day} /></span>],
              ['Arrived', <span key="a">before opening on <DayLink runId={runId} day={x.arrival_day} /> (one-day lead time)</span>],
              ['Forecast demand', `${num(x.forecast_daily_demand, 2)} units per day`],
              ['Usable stock when ordered / target', `${x.usable_stock_at_order} / ${x.target_stock}`],
              ['Requested / ordered', `${x.qty_requested} / ${x.qty_ordered}${x.cash_constrained ? ' (reduced by the cash constraint)' : ''}`],
              ['Cost', `${x.qty_ordered} × ${aud2(x.unit_cost_cents)} = ${aud2(x.total_cost_cents)}`],
              ['Cash before / after', `${aud2(x.cash_before_cents)} / ${aud2(x.cash_after_cents)}`],
              ['Cash ledger entry', x.ledger ? `Entry ${x.ledger.entry_no}: ${aud2(x.ledger.amount_cents)}, balance ${aud2(x.ledger.balance_after_cents)}` : 'Missing'],
            ]} />
          </Section>
          <Section title="Store Brain events linked to this order">
            <DataTable dense rowKey={(e) => e.event_no} columns={[
              { key: 'event_no', label: 'Event', align: 'right' },
              { key: 'event_type', label: 'Type', render: (e) => EVENT_LABELS[e.event_type] },
              { key: 'message', label: 'Recorded message', nosort: true },
              { key: 'metrics', label: 'Measurements', nosort: true, render: (e) => <details><summary>View</summary><pre className="detail">{JSON.stringify(e.metrics, null, 1)}</pre></details> },
            ]} rows={x.events} />
          </Section>
          <Section title="Outcome: the lot this order created">
            {x.lot ? (
              <>
                <p>Lot {x.lot.lot_no}: {x.lot.qty_received} units received on Day {x.lot.received_day}{x.lot.expiry_day ? `, sellable until the end of Day ${x.lot.expiry_day - 1} (expiry day ${x.lot.expiry_day})` : ''}.</p>
                <DataTable dense rowKey={(m) => `${m.movement_type}-${m.day}`} columns={[
                  { key: 'day', label: 'Day', align: 'right', render: (m) => <DayLink runId={runId} day={m.day} /> },
                  { key: 'movement_type', label: 'Movement', render: (m) => ({ RECEIPT: 'Received', SALE: 'Sold', EXPIRY: 'Expired and written off' })[m.movement_type] },
                  { key: 'qty', label: 'Units', align: 'right' },
                ]} rows={x.movements} />
              </>
            ) : <p>No lot found for this order.</p>}
            <p className="muted"><Link to={`/r/${runId}/brain?product=${x.product_id}`}>All Store Brain events for this product</Link></p>
          </Section>
        </Page>
      )}
    </Load>
  );
}
