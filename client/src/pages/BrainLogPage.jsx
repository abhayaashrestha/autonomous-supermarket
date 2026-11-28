import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRun } from '../App.jsx';
import { useApi, hourLabel, EVENT_LABELS } from '../lib.js';
import { Page, Section, DataTable, Load, ProductLink, DayLink, Severity } from '../components/ui.jsx';

const PAGE = 100;

export default function BrainLogPage() {
  const { runId } = useRun();
  const [params, setParams] = useSearchParams();
  const type = params.get('type') || '';
  const product = params.get('product') || '';
  const day = params.get('day') || '';
  const offset = Number(params.get('offset') || 0);
  const qs = new URLSearchParams({ ...(type && { type }), ...(product && { product }), ...(day && { day }), offset, limit: PAGE }).toString();
  const ev = useApi(`/runs/${runId}/events?${qs}`);
  const products = useApi(`/runs/${runId}/products`);
  const set = (k, v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); p.delete('offset'); setParams(p); };
  return (
    <Page kicker="Audit trail" title="Store Brain log" lead="Every condition the Store Brain detected and every action it took, in the order recorded. Each event stores the measurements behind the decision.">
      <div className="filters">
        <label><span>Event type</span>
          <select value={type} onChange={(e) => set('type', e.target.value)}>
            <option value="">All types</option>
            {Object.entries(EVENT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label><span>Product</span>
          <select value={product} onChange={(e) => set('product', e.target.value)}>
            <option value="">All products</option>
            {products.data?.products.map((p) => <option key={p.product_id} value={p.product_id}>{p.product_id} {p.name}</option>)}
          </select>
        </label>
        <label><span>Day</span>
          <input type="number" min="1" max="60" value={day} onChange={(e) => set('day', e.target.value)} placeholder="Any" />
        </label>
      </div>
      <Load state={ev} what="Loading events">
        {(d) => (
          <Section title={`${d.total.toLocaleString('en-AU')} matching event${d.total === 1 ? '' : 's'}`}>
            <DataTable dense rowKey={(e) => e.event_no} empty="No events match these filters." columns={[
              { key: 'event_no', label: 'Event', align: 'right' },
              { key: 'day', label: 'Day', align: 'right', render: (e) => <DayLink runId={runId} day={e.day} /> },
              { key: 'phase', label: 'When', render: (e) => (e.phase === 'TRADING' ? hourLabel(e.hour) : e.phase === 'OPENING' ? 'Opening' : 'Close') },
              { key: 'event_type', label: 'Type', render: (e) => EVENT_LABELS[e.event_type] || e.event_type },
              { key: 'severity', label: 'Severity', render: (e) => <Severity value={e.severity} /> },
              { key: 'name', label: 'Product', render: (e) => (e.product_id ? <ProductLink runId={runId} id={e.product_id} name={e.name} /> : '–') },
              { key: 'message', label: 'Recorded message', nosort: true },
              { key: 'metrics', label: 'Measurements', nosort: true, render: (e) => <details><summary>View</summary><pre className="detail">{JSON.stringify(e.metrics, null, 1)}</pre></details> },
              { key: 'order_no', label: 'Order', align: 'right', render: (e) => (e.order_no ? <Link to={`/r/${runId}/order/${e.order_no}`}>{e.order_no}</Link> : '–') },
            ]} rows={d.rows} />
            <div className="pager">
              <button type="button" className="button secondary" disabled={offset === 0} onClick={() => { const p = new URLSearchParams(params); p.set('offset', Math.max(0, offset - PAGE)); setParams(p); }}>Previous {PAGE}</button>
              <span>{d.total ? `${offset + 1}–${Math.min(offset + PAGE, d.total)} of ${d.total.toLocaleString('en-AU')}` : ''}</span>
              <button type="button" className="button secondary" disabled={offset + PAGE >= d.total} onClick={() => { const p = new URLSearchParams(params); p.set('offset', offset + PAGE); setParams(p); }}>Next {PAGE}</button>
            </div>
          </Section>
        )}
      </Load>
    </Page>
  );
}
