import React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useRun } from '../App.jsx';
import { useApi, aud2, num, hourLabel, MISSION_LABELS } from '../lib.js';
import { Page, Section, DataTable, Load, ProductLink, DayLink, KeyValue, Receipt, RcLine, RcRule } from '../components/ui.jsx';
import { BRAND } from '../brand.js';

const PAGE = 50;

export default function TransactionsPage() {
  const { runId } = useRun();
  const [params, setParams] = useSearchParams();
  const day = params.get('day') || '';
  const hour = params.get('hour') || '';
  const product = params.get('product') || '';
  const offset = Number(params.get('offset') || 0);
  const qs = new URLSearchParams({ ...(day && { day }), ...(hour && { hour }), ...(product && { product }), offset, limit: PAGE }).toString();
  const t = useApi(`/runs/${runId}/transactions?${qs}`);
  const set = (k, v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); p.delete('offset'); setParams(p); };
  const page = (o) => { const p = new URLSearchParams(params); p.set('offset', o); setParams(p); };
  return (
    <Page kicker="Audit trail" title="Sales receipts" lead="Every completed sale is stored with its line items and the stock lots it drew from. Filter by day, hour or product to trace any reported figure back to individual sales.">
      <div className="filters">
        <label><span>Day</span><input type="number" min="1" max="60" value={day} onChange={(e) => set('day', e.target.value)} placeholder="Any" /></label>
        <label><span>Hour</span>
          <select value={hour} onChange={(e) => set('hour', e.target.value)}>
            <option value="">Any hour</option>
            {Array.from({ length: 16 }, (_, i) => i + 7).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
        <label><span>Product ID</span><input type="text" value={product} onChange={(e) => set('product', e.target.value.toUpperCase())} placeholder="e.g. R03" maxLength={4} /></label>
      </div>
      <Load state={t} what="Loading transactions">
        {(d) => (
          <Section title={`${num(d.total)} transaction${d.total === 1 ? '' : 's'} totalling ${aud2(d.total_cents)}`}>
            {day && !hour && !product && <p>This total is the revenue reported for <DayLink runId={runId} day={Number(day)} /> and is reconciled in <Link to={`/r/${runId}/assurance#revenue-table`}>Commercial Assurance</Link>.</p>}
            <DataTable dense rowKey={(x) => x.txn_no} empty="No transactions match these filters." columns={[
              { key: 'txn_no', label: 'Transaction', align: 'right', render: (x) => <Link to={`/r/${runId}/txn/${x.txn_no}`}>{x.txn_no}</Link> },
              { key: 'day', label: 'Day', align: 'right', render: (x) => <DayLink runId={runId} day={x.day} /> },
              { key: 'hour', label: 'Hour', render: (x) => hourLabel(x.hour) },
              { key: 'mission', label: 'Mission', render: (x) => MISSION_LABELS[x.mission] },
              { key: 'items', label: 'Items', nosort: true, render: (x) => x.items.map((i) => `${i.qty} × ${i.name}${i.is_substitute ? ' (substitute)' : ''}`).join('; ') },
              { key: 'units', label: 'Units', align: 'right' },
              { key: 'total_cents', label: 'Total', align: 'right', render: (x) => aud2(x.total_cents) },
            ]} rows={d.rows} />
            <div className="pager">
              <button type="button" className="button secondary" disabled={offset === 0} onClick={() => page(Math.max(0, offset - PAGE))}>Previous {PAGE}</button>
              <span>{d.total ? `${offset + 1}–${Math.min(offset + PAGE, d.total)} of ${num(d.total)}` : ''}</span>
              <button type="button" className="button secondary" disabled={offset + PAGE >= d.total} onClick={() => page(offset + PAGE)}>Next {PAGE}</button>
            </div>
          </Section>
        )}
      </Load>
    </Page>
  );
}

export function TransactionDetail() {
  const { runId } = useRun();
  const { txnNo } = useParams();
  const t = useApi(`/runs/${runId}/transactions/${txnNo}`);
  return (
    <Load state={t} what="Loading transaction">
      {(x) => (
        <Page kicker="Audit trail" title={`Transaction ${x.txn_no}`} lead={`Day ${x.day}, ${hourLabel(x.hour)}, customer ${x.customer_no} on a ${MISSION_LABELS[x.mission].toLowerCase()} mission.`}>
          <Section title="Receipt and stock trace">
            <div className="zr-grid">
              <Receipt
                className="till"
                head={<><strong>{BRAND.full}</strong><br />{BRAND.location}</>}
                title={`Receipt, transaction ${x.txn_no}`}
                footer={<>Day {x.day}, {hourLabel(x.hour)}. Customer {x.customer_no}, {MISSION_LABELS[x.mission].toLowerCase()} mission.</>}
              >
                {x.items.map((i) => (
                  <React.Fragment key={i.item_no}>
                    <RcLine label={`${i.qty} × ${i.name}${i.is_substitute ? ' (sub)' : ''}`} value={aud2(i.line_total_cents)} />
                    {i.qty > 1 && <p className="rc-note">@ {aud2(i.unit_price_cents)} each</p>}
                  </React.Fragment>
                ))}
                <RcRule />
                <RcLine label={`Total, ${x.units} item${x.units === 1 ? '' : 's'}`} value={aud2(x.total_cents)} strong />
              </Receipt>
              <div className="zr-side">
                <KeyValue items={[['Day', <DayLink key="d" runId={runId} day={x.day} />], ['Customer picks', x.customer.picks], ['Lines / units', `${x.line_count} / ${x.units}`], ['Total', aud2(x.total_cents)], ['Cost of goods sold', aud2(x.cogs_cents)]]} />
                <h3>Where each unit came from</h3>
                <DataTable dense rowKey={(i) => i.item_no} columns={[
                  { key: 'name', label: 'Product', render: (i) => <ProductLink runId={runId} id={i.product_id} name={i.name} /> },
                  { key: 'qty', label: 'Qty', align: 'right' },
                  { key: 'cogs_cents', label: 'COGS', align: 'right', render: (i) => aud2(i.cogs_cents) },
                  { key: 'is_substitute', label: 'Substitute', render: (i) => (i.is_substitute ? `Yes, for ${i.substitute_for}` : 'No') },
                  { key: 'lots', label: 'Drawn from lot (received, expiry day)', nosort: true, render: (i) => i.lots.map((l) => `${-l.qty} from lot ${l.lot_no} (Day ${l.received_day}${l.expiry_day ? `, expires Day ${l.expiry_day}` : ''})`).join('; ') },
                ]} rows={x.items} />
              </div>
            </div>
          </Section>
          {x.lost.length > 0 && (
            <Section title="Requests this customer could not fill">
              <DataTable dense rowKey={(l) => l.lost_no} columns={[
                { key: 'name', label: 'Wanted' },
                { key: 'qty_unmet', label: 'Unavailable', align: 'right' },
                { key: 'substituted_by', label: 'Substituted with', render: (l) => l.substituted_by || 'Not substituted (lost sale)' },
                { key: 'substituted_qty', label: 'Units substituted', align: 'right' },
              ]} rows={x.lost} />
            </Section>
          )}
        </Page>
      )}
    </Load>
  );
}
