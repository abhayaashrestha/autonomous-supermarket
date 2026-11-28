import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

export function Page({ title, lead, children, actions, kicker, part }) {
  return (
    <div className="page">
      <header className={`page-head ${part ? 'has-part' : ''}`}>
        {part && <span className="part-tile" aria-hidden="true">{part}</span>}
        <div className="page-head-text">
          {kicker && <p className="kicker">{kicker}</p>}
          <h1>{title}</h1>
          {lead && <p className="lead">{lead}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

// A thermal till printout: header lines, dotted-leader rows, dashed rules, a torn edge.
export function Receipt({ head, title, children, footer, className = '' }) {
  return (
    <div className={`receipt ${className}`}>
      {head && <div className="rc-head">{head}</div>}
      {title && <div className="rc-title">{title}</div>}
      <div className="rc-body">{children}</div>
      {footer && <div className="rc-foot">{footer}</div>}
    </div>
  );
}
export function RcLine({ label, value, strong, tone, small }) {
  return (
    <div className={`rc-line ${strong ? 'rc-strong' : ''} ${tone ? `rc-${tone}` : ''} ${small ? 'rc-small' : ''}`}>
      <span className="rc-label">{label}</span>
      <span className="rc-dots" aria-hidden="true" />
      <span className="rc-value">{value}</span>
    </div>
  );
}
export function RcRule() {
  return <div className="rc-rule" role="separator" />;
}

export function Section({ id, title, children, aside }) {
  return (
    <section className="section" id={id}>
      <div className="section-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Figures({ children }) {
  return <dl className="figures">{children}</dl>;
}

// Money is set the way supermarket shelf tickets set prices: small currency mark, heavy condensed
// dollars, and superscript underlined cents.
const MONEY = /^(-?)A\$([\d,]+)(?:\.(\d{2}))?$/;
export function Price({ text }) {
  const m = MONEY.exec(String(text));
  if (!m) return text;
  return (
    <span className="price" aria-label={text}>
      {m[1] && <span className="price-neg">−</span>}
      <span className="price-cur">A$</span>
      <span className="price-dollars">{m[2]}</span>
      {m[3] && <span className="price-cents">{m[3]}</span>}
    </span>
  );
}

export function Figure({ label, value, sub, tone }) {
  return (
    <div className={`figure ${tone ? `tone-${tone}` : ''}`}>
      <dt className="figure-label">{label}</dt>
      <dd className="figure-value">{typeof value === 'string' ? <Price text={value} /> : value}</dd>
      {sub && <dd className="figure-sub">{sub}</dd>}
    </div>
  );
}

export function Note({ children, title = 'What this shows' }) {
  return (
    <div className="note">
      <p className="note-title">{title}</p>
      {children}
    </div>
  );
}

export function Status({ value }) {
  return <span className={`status status-${String(value).toLowerCase()}`}>{value}</span>;
}

export function Loading({ what = 'Loading' }) {
  return <p className="loading" role="status">{what}…</p>;
}

export function ErrorBox({ error }) {
  return (
    <div className="error-box" role="alert">
      <p><strong>The data could not be loaded.</strong> {error}</p>
      <p>Check that the API server is running (<code>npm run dev</code> starts it on port 3001).</p>
    </div>
  );
}

export function Load({ state, children, what }) {
  if (state.error) return <ErrorBox error={state.error} />;
  if (state.loading && !state.data) return <Loading what={what} />;
  return children(state.data);
}

export function ProductLink({ runId, id, name }) {
  return <Link to={`/r/${runId}/product/${id}`}>{name || id}</Link>;
}

export function DayLink({ runId, day, children }) {
  return <Link to={`/r/${runId}/daily/${day}`}>{children || `Day ${day}`}</Link>;
}

// Small sortable table. columns: [{ key, label, render?, align?, sort? }]
export function DataTable({ columns, rows, initialSort, limit, empty = 'No records.', rowKey, caption, dense }) {
  const [sort, setSort] = useState(initialSort || null);
  const [showAll, setShowAll] = useState(false);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const get = col?.sort || ((r) => r[sort.key]);
    return [...rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (x < y ? -1 : 1) * (sort.dir === 'desc' ? -1 : 1);
    });
  }, [rows, sort, columns]);
  const visible = limit && !showAll ? sorted.slice(0, limit) : sorted;
  const toggle = (key) => setSort((s) => (s && s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));
  if (!rows || rows.length === 0) return <p className="empty">{empty}</p>;
  return (
    <div className="table-wrap">
      <table className={dense ? 'dense' : ''}>
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.align === 'right' ? 'num' : ''} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                {c.nosort ? c.label : (
                  <button type="button" className="th-sort" onClick={() => toggle(c.key)}>
                    {c.label}
                    {sort?.key === c.key && <span aria-hidden="true">{sort.dir === 'asc' ? ' ▲' : ' ▼'}</span>}
                  </button>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((r, i) => (
            <tr key={rowKey ? rowKey(r) : i} className={r._rowClass || ''}>
              {columns.map((c) => (
                <td key={c.key} className={c.align === 'right' ? 'num' : ''}>{c.render ? c.render(r) : r[c.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {limit && rows.length > limit && (
        <button type="button" className="link-button" onClick={() => setShowAll((s) => !s)}>
          {showAll ? `Show first ${limit}` : `Show all ${rows.length} rows`}
        </button>
      )}
    </div>
  );
}

export function KeyValue({ items }) {
  return (
    <dl className="kv">
      {items.map(([k, v]) => (
        <div key={k} className="kv-row">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Severity({ value }) {
  return <span className={`sev sev-${value}`}>{value}</span>;
}
