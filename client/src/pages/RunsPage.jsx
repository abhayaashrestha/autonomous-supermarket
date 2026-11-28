import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApi, apiPost, aud, num } from '../lib.js';
import { Page, Section, DataTable, Load } from '../components/ui.jsx';

export default function RunsPage() {
  const runs = useApi('/runs');
  const [seed, setSeed] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await apiPost('/runs', { seed: seed === '' ? undefined : Number(seed) });
      navigate(`/r/${out.run_id}/overview`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Page kicker="Runs" title="Simulation runs" lead="Each run is one complete, frozen 60-day operating history. Runs are never edited or deleted; a new model or a new test always means a new run.">
      <Section title="Create a new run">
        <form className="create-run" onSubmit={create}>
          <label>
            <span>Random seed (optional)</span>
            <input type="number" min="0" step="1" value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="Leave blank for a random seed" />
          </label>
          <button type="submit" className="button" disabled={busy}>{busy ? 'Simulating 60 days…' : 'Run a new 60-day simulation'}</button>
        </form>
        <p className="muted">The run uses the current model configuration and catalogue, takes a few seconds, and is stored alongside the Submitted Run without changing it. Results differ between runs because customer behaviour is stochastic.</p>
        {error && <p className="error-text" role="alert">{error}</p>}
      </Section>
      <Load state={runs} what="Loading runs">
        {(d) => (
          <Section title="Stored runs">
            <DataTable
              rowKey={(r) => r.run_id}
              columns={[
                { key: 'run_id', label: 'Run ID', render: (r) => <Link to={`/r/${r.run_id}/overview`}>{r.run_id}</Link> },
                { key: 'is_submitted', label: 'Role', render: (r) => (r.is_submitted ? <strong>Submitted Run</strong> : 'Additional run') },
                { key: 'created_at', label: 'Created', render: (r) => new Date(r.created_at).toLocaleString('en-AU') },
                { key: 'seed', label: 'Seed', align: 'right' },
                { key: 'status', label: 'Status', render: (r) => (r.status === 'COMPLETED' ? 'Completed, 60 days' : 'Incomplete') },
                { key: 'revenue_cents', label: 'Revenue', align: 'right', render: (r) => aud(r.revenue_cents) },
                { key: 'closing_cash_cents', label: 'Closing cash', align: 'right', render: (r) => aud(r.closing_cash_cents) },
                { key: 'duration_ms', label: 'Run time', align: 'right', render: (r) => `${num(r.duration_ms)} ms` },
              ]}
              rows={d.runs}
            />
          </Section>
        )}
      </Load>
    </Page>
  );
}
