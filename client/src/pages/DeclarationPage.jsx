import React from 'react';
import { useRun } from '../App.jsx';
import { useApi } from '../lib.js';
import { Page, Section, Load, KeyValue } from '../components/ui.jsx';

function SimpleTable({ table }) {
  return (
    <div className="table-wrap">
      <table className="dense">
        <thead><tr>{table.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export default function DeclarationPage() {
  const { runId } = useRun();
  const decl = useApi(`/runs/${runId}/declaration`);
  return (
    <Page kicker="In store" title="Model declaration" lead="The material assumptions behind this run. Every parameter is read from the configuration frozen when the run started, so this page always describes the model that produced the results.">
      <Load state={decl} what="Loading the declaration">
        {(d) => (
          <>
            <Section title="Run identity">
              <KeyValue items={[['Run ID', d.run_id], ['Model version', d.model_version], ['Configuration hash', <code key="h">{d.config_hash}</code>], ['Seed', d.seed], ['Created', new Date(d.created_at).toLocaleString('en-AU')]]} />
            </Section>
            {d.sections.map((s) => (
              <Section key={s.id} id={s.id} title={s.title}>
                <div className="prose">{s.paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>
                {s.table && <SimpleTable table={s.table} />}
                {s.table2 && <SimpleTable table={s.table2} />}
                {s.classMembers && (
                  <div className="prose small">
                    <p><strong>Fresh, 1–3 day life:</strong> {s.classMembers.FRESH_DAILY}.</p>
                    <p><strong>Perishable, 4–10 days:</strong> {s.classMembers.SHORT_LIFE}.</p>
                    <p><strong>Perishable, 11+ days:</strong> {s.classMembers.LONG_LIFE}.</p>
                    <p>All other products are non-perishable.</p>
                  </div>
                )}
              </Section>
            ))}
          </>
        )}
      </Load>
    </Page>
  );
}
