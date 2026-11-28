import React, { createContext, useContext, useEffect } from 'react';
import { Routes, Route, NavLink, Navigate, Outlet, useParams, useNavigate, Link } from 'react-router-dom';
import { useApi } from './lib.js';
import { BRAND } from './brand.js';
import { Loading, ErrorBox } from './components/ui.jsx';
import OverviewPage from './pages/OverviewPage.jsx';
import RunsPage from './pages/RunsPage.jsx';
import SetupPage from './pages/SetupPage.jsx';
import DeclarationPage from './pages/DeclarationPage.jsx';
import Part1Page from './pages/Part1Page.jsx';
import Part2Page from './pages/Part2Page.jsx';
import Part3Page from './pages/Part3Page.jsx';
import AssurancePage from './pages/AssurancePage.jsx';
import DailyPage from './pages/DailyPage.jsx';
import ProductPage from './pages/ProductPage.jsx';
import BrainLogPage from './pages/BrainLogPage.jsx';
import TransactionsPage, { TransactionDetail } from './pages/TransactionsPage.jsx';
import OrderPage from './pages/OrderPage.jsx';

const RunContext = createContext(null);
export const useRun = () => useContext(RunContext);

function Home() {
  const runs = useApi('/runs');
  if (runs.error) return <div className="page"><ErrorBox error={runs.error} /></div>;
  if (runs.loading) return <div className="page"><Loading what="Finding the Submitted Run" /></div>;
  const id = runs.data.submitted_run_id || runs.data.runs[0]?.run_id;
  if (!id) return <Navigate to="/runs" replace />;
  return <Navigate to={`/r/${id}/overview`} replace />;
}

// The store's logo: a swing price tag carrying the owner's monogram.
function Logo() {
  return (
    <svg className="logo-tag" viewBox="0 0 64 44" aria-hidden="true">
      <path d="M2 22 L16 4 H60 a2 2 0 0 1 2 2 V38 a2 2 0 0 1 -2 2 H16 Z" className="logo-tag-body" />
      <circle cx="14" cy="22" r="3.6" className="logo-tag-hole" />
      <text x="40" y="29.5" textAnchor="middle" className="logo-tag-text">{BRAND.monogram}</text>
    </svg>
  );
}

function Board({ children }) {
  return (
    <aside className="board" aria-label="Store directory">
      <Link to="/" className="brand" aria-label={`${BRAND.full}, home`}>
        <Logo />
        <span className="brand-text">
          <span className="brand-name">{BRAND.line1}</span>
          <span className="brand-sub">{BRAND.line2}</span>
        </span>
      </Link>
      {children}
      <footer className="board-foot">
        <p><span className="open-dot" aria-hidden="true" />Open 07:00 to 23:00, unstaffed</p>
        <p>{BRAND.location}</p>
        <p className="board-author">{BRAND.unit}<br />{BRAND.author}, {BRAND.studentId}</p>
      </footer>
    </aside>
  );
}

const DIRECTORY = [
  { name: 'In store', links: [['overview', 'Overview'], ['setup', 'Setup and products'], ['declaration', 'Model declaration']] },
  { name: '60-day report', numbered: true, links: [['report/part1', 'Business performance'], ['report/part2', 'Inventory and operations'], ['report/part3', 'Diagnosis and recommendations'], ['assurance', 'Commercial assurance']] },
  { name: 'Audit trail', links: [['daily/1', 'Daily Z-reports'], ['brain', 'Store Brain log'], ['transactions', 'Sales receipts']] },
];

function RunLayout() {
  const { runId } = useParams();
  const run = useApi(`/runs/${runId}`);
  const runs = useApi('/runs');
  const navigate = useNavigate();
  useEffect(() => { window.scrollTo(0, 0); }, [runId]);
  const submittedId = runs.data?.submitted_run_id;
  const ctx = { runId, run: run.data, submittedId, isSubmitted: runId === submittedId };
  const isDaily = window.location.pathname.includes('/daily/');
  return (
    <RunContext.Provider value={ctx}>
      <div className="store">
        <Board>
          <div className="run-label" aria-label="Run being viewed">
            <span className="rl-kind">{ctx.isSubmitted ? 'Submitted Run' : 'Additional run'}</span>
            <span className="rl-id">{runId}</span>
            <span className="rl-meta">{run.data ? (run.data.status === 'COMPLETED' ? `60 of 60 days, seed ${run.data.seed}` : 'Incomplete run') : 'Loading run'}</span>
          </div>
          {!ctx.isSubmitted && submittedId && <p className="board-note">Stored separately from the Submitted Run, <Link to={`/r/${submittedId}/overview`}>{submittedId}</Link>.</p>}
          {runs.data && runs.data.runs.length > 1 && (
            <label className="run-switch">
              <span>Switch run</span>
              <select id="run-switch" value={runId} onChange={(e) => navigate(`/r/${e.target.value}/overview`)}>
                {runs.data.runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>{r.run_id}{r.is_submitted ? ' (submitted)' : ''}</option>
                ))}
              </select>
            </label>
          )}
          <nav className="directory" aria-label="Run pages">
            {DIRECTORY.map((g) => (
              <div key={g.name} className="dir-group">
                <p className="dir-name">{g.name}</p>
                <ul>
                  {g.links.map(([to, label], i) => (
                    <li key={to}>
                      <NavLink to={`/r/${runId}/${to}`} className={({ isActive }) => (isActive || (to.startsWith('daily') && isDaily) ? 'active' : '')}>
                        {g.numbered && <span className="dir-num">{i + 1}</span>}
                        <span>{label}</span>
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="dir-group">
              <p className="dir-name">Runs</p>
              <ul><li><NavLink to="/runs" end><span>All runs and new run</span></NavLink></li></ul>
            </div>
          </nav>
        </Board>
        <main className="main">
          {run.error ? <div className="page"><ErrorBox error={run.error} /></div> : <Outlet />}
        </main>
      </div>
    </RunContext.Provider>
  );
}

function RunsShell() {
  return (
    <div className="store">
      <Board>
        <nav className="directory" aria-label="Main">
          <div className="dir-group">
            <p className="dir-name">In store</p>
            <ul><li><Link to="/"><span>Open the Submitted Run</span></Link></li></ul>
          </div>
          <div className="dir-group">
            <p className="dir-name">Runs</p>
            <ul><li><NavLink to="/runs" end><span>All runs and new run</span></NavLink></li></ul>
          </div>
        </nav>
      </Board>
      <main className="main"><RunsPage /></main>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/runs" element={<RunsShell />} />
      <Route path="/r/:runId" element={<RunLayout />}>
        <Route index element={<Navigate to="overview" replace />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route path="setup" element={<SetupPage />} />
        <Route path="declaration" element={<DeclarationPage />} />
        <Route path="report" element={<Navigate to="part1" replace />} />
        <Route path="report/part1" element={<Part1Page />} />
        <Route path="report/part2" element={<Part2Page />} />
        <Route path="report/part3" element={<Part3Page />} />
        <Route path="assurance" element={<AssurancePage />} />
        <Route path="daily" element={<Navigate to="1" replace />} />
        <Route path="daily/:day" element={<DailyPage />} />
        <Route path="product/:productId" element={<ProductPage />} />
        <Route path="brain" element={<BrainLogPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="txn/:txnNo" element={<TransactionDetail />} />
        <Route path="order/:orderNo" element={<OrderPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
