import React from 'react';
import { Link } from 'react-router-dom';
import { useRun } from '../App.jsx';
import { useApi, useHashScroll } from '../lib.js';
import { Page, Section, Load, DataTable } from '../components/ui.jsx';

export default function Part3Page() {
  const { runId } = useRun();
  const f = useApi(`/runs/${runId}/findings`);
  useHashScroll(!!f.data);
  return (
    <Page part="3" kicker="60-day report, part 3" title="Commercial diagnosis and recommendations" lead="Three material findings from Parts 1 and 2. Each follows the chain observation, evidence, diagnosis, business implication, recommendation. Every figure is computed live from the run, and every piece of evidence links to the record that supports it.">
      <Load state={f} what="Loading findings">
        {(d) => (
          <>
            {d.problem && <div className="banner banner-fail" role="alert"><p>{d.problem}</p></div>}
            {!d.authored && d.note && <div className="banner"><p>{d.note}</p></div>}
            {d.findings.map((x) => (
              <Section key={x.id} id={`finding-${x.id}`} title={`Finding ${x.id}: ${x.title}`} aside={<span className="kind">{x.kind}</span>}>
                <div className="chain">
                  <div className="chain-step"><h3>Observation</h3><p>{x.observation}</p></div>
                  <div className="chain-step">
                    <h3>Evidence</h3>
                    <ul className="evidence">
                      {x.evidence.map((e, i) => <li key={i}>{e.text} <Link to={e.link}>See the record</Link></li>)}
                    </ul>
                  </div>
                  <div className="chain-step"><h3>Diagnosis</h3><p>{x.diagnosis}</p></div>
                  <div className="chain-step"><h3>Business implication</h3><p>{x.implication}</p></div>
                  <div className="chain-step recommendation"><h3>Recommendation</h3><p>{x.recommendation}</p></div>
                  <div className="chain-step limitation"><h3>Model limitation</h3><p>{x.limitation}</p></div>
                </div>
              </Section>
            ))}
            <Section title="Evidence metrics for this run">
              <DataTable dense rowKey={(m) => m.label} columns={[
                { key: 'finding', label: 'Finding', align: 'right' },
                { key: 'label', label: 'Measure' },
                { key: 'value', label: 'Value', align: 'right', nosort: true },
              ]} rows={d.evidence_metrics} />
              <p className="muted">Recorded results are separated from assumptions: the evidence lists only figures from the stored history, while the diagnosis and limitation explain how the declared model produces them. A new run will give different numbers; the authored text applies to the Submitted Run.</p>
            </Section>
          </>
        )}
      </Load>
    </Page>
  );
}
