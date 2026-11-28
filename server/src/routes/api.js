import express from 'express';
import { listRuns, getRun, createRun, getSubmittedRunId } from '../runs/runService.js';
import { getReport, getDailyReport, getTransactions, getTransaction, getProductTimeline, getEvents, getOrder, getProducts, ALL_EVENT_TYPES } from '../reports/report.js';
import { buildDeclaration } from '../reports/declaration.js';
import { buildFindings } from '../reports/findings.js';
import { runAssurance } from '../assurance/assurance.js';

// The API exposes no UPDATE or DELETE routes for simulation history. The only write operation is
// POST /runs, which appends a brand-new run.
export function apiRouter(db) {
  const r = express.Router();
  const assuranceCache = new Map();

  const withRun = (handler) => (req, res) => {
    const run = db.prepare('SELECT run_id FROM runs WHERE run_id = ?').get(req.params.runId);
    if (!run) return res.status(404).json({ error: `Run ${req.params.runId} does not exist.` });
    try {
      const out = handler(req, res, req.params.runId);
      if (res.headersSent) return;
      if (out === null || out === undefined) return res.status(404).json({ error: 'Record not found in this run.' });
      res.json(out);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.message });
    }
  };

  r.get('/health', (req, res) => res.json({ ok: true }));
  r.get('/runs', (req, res) => res.json({ submitted_run_id: getSubmittedRunId(db), runs: listRuns(db) }));
  r.post('/runs', (req, res) => {
    try {
      const seed = req.body?.seed !== undefined && req.body.seed !== '' && req.body.seed !== null ? Number(req.body.seed) : undefined;
      if (seed !== undefined && (!Number.isInteger(seed) || seed < 0)) return res.status(400).json({ error: 'Seed must be a whole number of 0 or more.' });
      const run = createRun(db, { seed, label: req.body?.label || 'Created from the web application' });
      res.status(201).json({ run_id: run.run_id, duration_ms: run.completion.duration_ms });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.message });
    }
  });
  r.get('/runs/:runId', withRun((req, res, id) => {
    const run = getRun(db, id);
    delete run.config_json;
    return run;
  }));
  r.get('/runs/:runId/products', withRun((req, res, id) => getProducts(db, id)));
  r.get('/runs/:runId/declaration', withRun((req, res, id) => buildDeclaration(db, id)));
  r.get('/runs/:runId/report', withRun((req, res, id) => getReport(db, id)));
  r.get('/runs/:runId/findings', withRun((req, res, id) => buildFindings(db, id)));
  r.get('/runs/:runId/days/:day', withRun((req, res, id) => getDailyReport(db, id, Number(req.params.day))));
  r.get('/runs/:runId/transactions', withRun((req, res, id) => getTransactions(db, id, req.query)));
  r.get('/runs/:runId/transactions/:txnNo', withRun((req, res, id) => getTransaction(db, id, Number(req.params.txnNo))));
  r.get('/runs/:runId/product/:productId', withRun((req, res, id) => getProductTimeline(db, id, req.params.productId)));
  r.get('/runs/:runId/events', withRun((req, res, id) => ({ ...getEvents(db, id, req.query), types: ALL_EVENT_TYPES })));
  r.get('/runs/:runId/orders/:orderNo', withRun((req, res, id) => getOrder(db, id, Number(req.params.orderNo))));
  r.get('/runs/:runId/assurance', withRun((req, res, id) => {
    if (req.query.refresh === '1' || !assuranceCache.has(id)) assuranceCache.set(id, runAssurance(db, id));
    return assuranceCache.get(id);
  }));
  r.get('/runs/:runId/export/:table', withRun((req, res, id) => {
    const allowed = { 'daily-summary.csv': 'daily_summary', 'daily-product-state.csv': 'daily_product_state', 'orders.csv': 'replenishment_orders', 'events.csv': 'brain_events', 'cash-ledger.csv': 'cash_ledger', 'products.csv': 'run_products' };
    const table = allowed[req.params.table];
    if (!table) return null;
    const rows = db.prepare(`SELECT * FROM ${table} WHERE run_id = ?`).all(id);
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const esc = (v) => (v === null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${id}-${req.params.table}"`);
    res.send([cols.join(','), ...rows.map((row) => cols.map((c) => esc(row[c])).join(','))].join('\n'));
    return true;
  }));
  return r;
}
