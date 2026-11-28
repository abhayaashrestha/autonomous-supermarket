import React, { useMemo, useState } from 'react';
import { useRun } from '../App.jsx';
import { useApi, aud, aud2, num, pct, CLASS_LABELS } from '../lib.js';
import { Page, Section, Figures, Figure, DataTable, Load, Note, ProductLink, KeyValue } from '../components/ui.jsx';

export default function SetupPage() {
  const { runId, run } = useRun();
  const products = useApi(`/runs/${runId}/products`);
  const [cat, setCat] = useState('ALL');
  return (
    <Page kicker="In store" title="Store setup and products" lead="The client's starting conditions and the product world this run was built from. Products and opening quantities are frozen into the run when it starts.">
      {run && (
        <Section title="Client conditions">
          <KeyValue items={[
            ['Location', run.config.store.location],
            ['Store format', run.config.store.format],
            ['On-site staffing', 'None during normal operation; a company manager monitors remotely and the Store Brain acts autonomously'],
            ['Trading hours', `${String(run.config.store.openHour).padStart(2, '0')}:00 to ${run.config.store.closeHour}:00, every day`],
            ['Simulation period', `${run.config.store.simulationDays} consecutive days (Day 1 is a Monday)`],
            ['Opening inventory budget', `${aud(run.config.finance.openingInventoryBudgetCents)} maximum, funded separately; unused budget does not become operating cash`],
            ['Opening operating cash', `${aud(run.config.finance.openingCashCents)}, available from Day 1 for replenishment`],
            ['Outside the model', 'Rent, fit-out, refrigeration, utilities, insurance, autonomous-store hardware and corporate overhead'],
          ]} />
        </Section>
      )}
      <Load state={products} what="Loading products">
        {(d) => <ProductsBody d={d} runId={runId} run={run} cat={cat} setCat={setCat} />}
      </Load>
    </Page>
  );
}

function ProductsBody({ d, runId, run, cat, setCat }) {
  const total = d.products.reduce((s, p) => s + p.opening_value_cents, 0);
  const budget = run?.config.finance.openingInventoryBudgetCents ?? 4000000;
  const rows = useMemo(() => (cat === 'ALL' ? d.products : d.products.filter((p) => p.category === cat)), [d, cat]);
  return (
    <>
      <Section title="Opening inventory against the budget">
        <Figures>
          <Figure label="Opening inventory at cost" value={aud2(total)} sub={`${pct((total / budget) * 100)} of the ${aud(budget)} budget`} />
          <Figure label="Unused budget (not cash)" value={aud2(budget - total)} />
          <Figure label="Products" value={num(d.products.length)} sub={`${d.products.filter((p) => p.perishable).length} perishable`} />
          <Figure label="Opening units" value={num(d.products.reduce((s, p) => s + p.initial_qty, 0))} />
        </Figures>
        <div className="budget-bar" role="img" aria-label={`Opening inventory uses ${pct((total / budget) * 100)} of the budget`}>
          {d.categories.map((c) => (
            <span key={c.category} className={`seg seg-${c.category}`} style={{ width: `${(c.opening_value_cents / budget) * 100}%` }} title={`${c.category_name}: ${aud(c.opening_value_cents)}`} />
          ))}
        </div>
        <DataTable
          dense
          rowKey={(c) => c.category}
          columns={[
            { key: 'category_name', label: 'Category' },
            { key: 'products', label: 'Products', align: 'right' },
            { key: 'perishable_products', label: 'Perishable', align: 'right' },
            { key: 'opening_units', label: 'Opening units', align: 'right', render: (c) => num(c.opening_units) },
            { key: 'opening_value_cents', label: 'Opening cost', align: 'right', render: (c) => aud(c.opening_value_cents) },
            { key: 'share', label: 'Share of budget', align: 'right', sort: (c) => c.opening_value_cents, render: (c) => pct((c.opening_value_cents / budget) * 100) },
          ]}
          rows={d.categories}
        />
        <Note>
          <p>Σ(unit cost × initial quantity) = {aud2(total)}, within the {aud(budget)} limit. Non-perishables were bought at about {run?.config.openingPlan?.ambientCoverDays ?? 17} days of expected demand; fresh lines at only 1–3 days because they would otherwise expire. Opening stock is not deducted from operating cash.</p>
        </Note>
      </Section>
      <Section title="Product catalogue">
        <label className="filter">
          <span>Category</span>
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="ALL">All categories</option>
            {d.categories.map((c) => <option key={c.category} value={c.category}>{c.category_name}</option>)}
          </select>
        </label>
        <DataTable
          dense
          rowKey={(p) => p.product_id}
          initialSort={{ key: 'product_id', dir: 'asc' }}
          columns={[
            { key: 'product_id', label: 'ID' },
            { key: 'name', label: 'Product', render: (p) => <ProductLink runId={runId} id={p.product_id} name={p.name} /> },
            { key: 'category_name', label: 'Category' },
            { key: 'unit_cost_cents', label: 'Unit cost', align: 'right', render: (p) => aud2(p.unit_cost_cents) },
            { key: 'unit_price_cents', label: 'Price', align: 'right', render: (p) => aud2(p.unit_price_cents) },
            { key: 'margin_pct', label: 'Margin', align: 'right', render: (p) => pct(p.margin_pct, 0) },
            { key: 'perishable', label: 'Perishable', render: (p) => (p.perishable ? 'Yes' : 'No') },
            { key: 'shelf_life_days', label: 'Shelf life', align: 'right', render: (p) => (p.shelf_life_days ? `${p.shelf_life_days} days` : '–') },
            { key: 'product_class', label: 'Store Brain class', render: (p) => CLASS_LABELS[p.product_class] },
            { key: 'initial_qty', label: 'Initial qty', align: 'right', render: (p) => num(p.initial_qty) },
            { key: 'opening_value_cents', label: 'Opening cost', align: 'right', render: (p) => aud2(p.opening_value_cents) },
            { key: 'case_pack', label: 'Case', align: 'right' },
            { key: 'popularity', label: 'Popularity', align: 'right' },
            { key: 'planned_daily_demand', label: 'Planned demand/day', align: 'right', render: (p) => num(p.planned_daily_demand, 1) },
          ]}
          rows={rows}
        />
        <p className="muted">Stock on hand is not an editable product field. It is simulation state that follows from opening inventory, sales, replenishment and expiry, recorded lot by lot.</p>
      </Section>
    </>
  );
}
