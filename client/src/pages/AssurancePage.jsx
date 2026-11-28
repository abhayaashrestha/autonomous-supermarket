import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useRun } from '../App.jsx';
import { useApi, useHashScroll, aud2, num } from '../lib.js';
import { Page, Section, Load, Status, DataTable, DayLink, ProductLink, Note } from '../components/ui.jsx';

function Equation({ title, terms, result, ok }) {
  return (
    <div className={`equation ${ok ? 'eq-pass' : 'eq-fail'}`}>
      <p className="eq-title">{title} <Status value={ok ? 'PASS' : 'FAIL'} /></p>
      <p className="eq-body">
        {terms.map(([op, label, value], i) => (
          <span key={i} className="eq-term">{op && <span className="eq-op">{op}</span>}<span className="eq-val">{value}</span><span className="eq-label">{label}</span></span>
        ))}
        <span className="eq-term"><span className="eq-op">=</span><span className="eq-val">{result[1]}</span><span className="eq-label">{result[0]}</span></span>
      </p>
    </div>
  );
}

export default function AssurancePage() {
  const { runId } = useRun();
  const [refresh, setRefresh] = useState(0);
  const a = useApi(`/runs/${runId}/assurance${refresh ? `?refresh=1&n=${refresh}` : ''}`);
  useHashScroll(!!a.data);
  return (
    <Page part="4" kicker="60-day report, part 4" title="Commercial assurance" lead="Can the client trust the report? Every check below recomputes figures from the lowest-level records (transactions, line items, stock-lot movements, orders and the cash ledger) and compares them with the daily records and reported totals."
      actions={<button type="button" className="button secondary" onClick={() => setRefresh((x) => x + 1)}>Run the checks again</button>}>
      <Load state={a} what="Running assurance checks">
        {(d) => <Body d={d} runId={runId} />}
      </Load>
    </Page>
  );
}

function Body({ d, runId }) {
  const byId = Object.fromEntries(d.checks.map((c) => [c.id, c]));
  const t = d.inventory_totals;
  const v = d.totals.values;
  const [open, setOpen] = useState({});
  const groups = [...new Set(d.checks.map((c) => c.group))];
  return (
    <>
      <div className={`banner banner-stamped ${d.overall === 'PASS' ? 'banner-pass' : 'banner-fail'}`}>
        <div>
          <p className="banner-big">{d.passed} of {d.total} integrity checks passed for {d.run_id}</p>
          <p>Checked {new Date(d.generated_at).toLocaleString('en-AU')} in {num(d.duration_ms)} ms. {d.exceptions.length === 0 ? 'No integrity failure or unexplained exception was found.' : `${d.exceptions.length} integrity failure(s) are disclosed below.`}</p>
        </div>
        <div className={`stamp ${d.overall === 'PASS' ? 'stamp-pass' : 'stamp-fail'}`} aria-label={`Audit result ${d.overall}`}>
          <span className="stamp-top">Audited</span>
          <span className="stamp-word">{d.overall === 'PASS' ? 'Passed' : 'Failed'}</span>
          <span className="stamp-bottom">{d.passed} of {d.total} checks</span>
        </div>
      </div>

      <Section id="history" title="History completeness">
        <p>Run {d.run_id}: {byId.A4.measured}. {byId.A6.measured}; {byId.A7.measured}. The configuration hash still matches the one recorded when the run started ({byId.A1.status}).</p>
        <DataTable dense rowKey={(r) => r.table} columns={[
          { key: 'table', label: 'Record type retained for audit' },
          { key: 'at_completion', label: 'Rows at completion', align: 'right', render: (r) => num(r.at_completion) },
          { key: 'now', label: 'Rows now', align: 'right', render: (r) => num(r.now) },
          { key: 'match', label: 'Unchanged', render: (r) => <Status value={r.match ? 'PASS' : 'FAIL'} /> },
        ]} rows={d.record_counts} />
        <p className="muted">History is append-only at the database level: triggers reject any UPDATE or DELETE on run, history and daily-record tables, and reject new rows for a completed run. The application has no route that edits or deletes history.</p>
      </Section>

      <Section id="reconciliations" title="Reconciliations">
        <Equation title="Inventory (all products, units)" ok={byId.B1.status === 'PASS'} terms={[[null, 'opening stock', num(t.opening)], ['+', 'replenishment received', num(t.received)], ['−', 'units sold', num(t.sold)], ['−', 'expired / written off', num(t.expired)]]} result={['closing stock', num(t.closing)]} />
        <Equation title="Inventory value (at cost)" ok={byId.B7.status === 'PASS'} terms={[[null, 'opening value', aud2(v.opening)], ['+', 'received', aud2(v.received)], ['−', 'cost of goods sold', aud2(v.cogs)], ['−', 'write-off', aud2(v.writeoff)]]} result={['closing value', aud2(d.totals.closing_inventory_value_cents)]} />
        <Equation title="Revenue" ok={byId.C3.status === 'PASS' && byId.C4.status === 'PASS'} terms={[[null, 'sum of 60 daily revenues', aud2(d.revenue_daily.reduce((s, r) => s + r.reported, 0))]]} result={['sum of all recorded transactions', aud2(d.totals.revenue_cents)]} />
        <div id="cash" />
        <Equation title="Operating cash" ok={byId.D1.status === 'PASS'} terms={[[null, 'opening cash', aud2(d.totals.opening_cash_cents)], ['+', 'sales revenue', aud2(d.totals.revenue_cents)], ['−', 'replenishment spending', aud2(d.totals.spend_cents)]]} result={['closing cash', aud2(d.totals.closing_cash_cents)]} />
      </Section>

      <Section id="checks" title="All checks">
        {groups.map((g) => (
          <div key={g} className="check-group">
            <h3>{g}</h3>
            <table className="checks">
              <tbody>
                {d.checks.filter((c) => c.group === g).map((c) => (
                  <React.Fragment key={c.id}>
                    <tr>
                      <td className="check-id">{c.id}</td>
                      <td><Status value={c.status} /></td>
                      <td>
                        <strong>{c.title}</strong>
                        <span className="check-rule">{c.rule}</span>
                      </td>
                      <td className="check-measured">
                        {c.measured}
                        {c.detail && Array.isArray(c.detail) && c.detail.length > 0 && c.status === 'FAIL' && (
                          <button type="button" className="link-button" onClick={() => setOpen((o) => ({ ...o, [c.id]: !o[c.id] }))}>{open[c.id] ? 'Hide detail' : 'Show detail'}</button>
                        )}
                      </td>
                    </tr>
                    {open[c.id] && <tr><td colSpan={4}><pre className="detail">{JSON.stringify(c.detail, null, 2)}</pre></td></tr>}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </Section>

      <Section id="exceptions" title="Exceptions">
        {d.exceptions.length === 0 ? (
          <p><Status value="PASS" /> No material integrity failure or unexplained exception. No negative stock, no overselling, no expired-product sales, no unexplained cash movement and no unreconciled total.</p>
        ) : (
          <ul>{d.exceptions.map((e) => <li key={e.id}><Status value="FAIL" /> {e.id} {e.title}: {e.measured}</li>)}</ul>
        )}
        <h3>Business outcomes (recorded correctly; not integrity failures)</h3>
        <DataTable dense rowKey={(b) => b.label} columns={[
          { key: 'label', label: 'Outcome' },
          { key: 'value', label: 'Recorded', align: 'right', nosort: true },
          { key: 'note', label: 'Meaning', nosort: true },
        ]} rows={d.business_outcomes} />
        <Note title="Integrity versus business problems">
          <p>Stockouts, write-off, slow movers and low cash are legitimate simulated outcomes and are analysed in Parts 2 and 3. An integrity failure would be a contradiction in the record itself, such as negative stock, an expired unit sold, or a total that cannot be rebuilt from transactions.</p>
        </Note>
      </Section>

      <Section id="inventory-table" title="Inventory reconciliation by product">
        <DataTable dense rowKey={(r) => r.product_id} limit={15} columns={[
          { key: 'name', label: 'Product', render: (r) => <ProductLink runId={runId} id={r.product_id} name={r.name} /> },
          { key: 'opening', label: 'Opening', align: 'right', render: (r) => num(r.opening) },
          { key: 'received', label: '+ Received', align: 'right', render: (r) => num(r.received) },
          { key: 'sold', label: '− Sold', align: 'right', render: (r) => num(r.sold) },
          { key: 'expired', label: '− Expired', align: 'right', render: (r) => num(r.expired) },
          { key: 'calculated_closing', label: '= Calculated', align: 'right', render: (r) => num(r.calculated_closing) },
          { key: 'closing_stock', label: 'Recorded closing', align: 'right', render: (r) => num(r.closing_stock) },
          { key: 'status', label: 'Status', render: (r) => <Status value={r.status} /> },
        ]} rows={d.inventory_table} />
      </Section>

      <Section id="revenue-table" title="Daily revenue reconciliation">
        <DataTable dense rowKey={(r) => r.day} limit={10} columns={[
          { key: 'day', label: 'Day', align: 'right', render: (r) => <DayLink runId={runId} day={r.day} /> },
          { key: 'reported', label: 'Daily report revenue', align: 'right', render: (r) => aud2(r.reported) },
          { key: 'from_txns', label: 'Sum of transactions', align: 'right', render: (r) => <Link to={`/r/${runId}/transactions?day=${r.day}`}>{aud2(r.from_txns)}</Link> },
          { key: 'txn_count', label: 'Transactions', align: 'right', render: (r) => num(r.txn_count) },
          { key: 'ledger', label: 'Cash ledger entry', align: 'right', render: (r) => aud2(r.ledger) },
          { key: 'status', label: 'Status', render: (r) => <Status value={r.status} /> },
        ]} rows={d.revenue_daily} />
      </Section>

      <Section id="cash-table" title="Daily cash reconciliation">
        <DataTable dense rowKey={(r) => r.day} limit={10} columns={[
          { key: 'day', label: 'Day', align: 'right', render: (r) => <DayLink runId={runId} day={r.day} /> },
          { key: 'opening_cash_cents', label: 'Opening', align: 'right', render: (r) => aud2(r.opening_cash_cents) },
          { key: 'revenue_cents', label: '+ Revenue', align: 'right', render: (r) => aud2(r.revenue_cents) },
          { key: 'replenishment_spend_cents', label: '− Orders placed', align: 'right', render: (r) => aud2(r.replenishment_spend_cents) },
          { key: 'closing_cash_cents', label: '= Closing', align: 'right', render: (r) => aud2(r.closing_cash_cents) },
          { key: 'status', label: 'Status', render: (r) => <Status value={r.status} /> },
        ]} rows={d.cash_daily} />
        <p className="muted">Raw records for independent checking: <a href={`/api/runs/${runId}/export/daily-summary.csv`}>daily summary CSV</a>, <a href={`/api/runs/${runId}/export/orders.csv`}>orders CSV</a>, <a href={`/api/runs/${runId}/export/cash-ledger.csv`}>cash ledger CSV</a>, <a href={`/api/runs/${runId}/export/events.csv`}>Store Brain events CSV</a>, <a href={`/api/runs/${runId}/export/daily-product-state.csv`}>daily product stock CSV</a>.</p>
      </Section>
    </>
  );
}
