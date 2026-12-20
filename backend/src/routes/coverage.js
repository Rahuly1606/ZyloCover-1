import { Router } from 'express';
import { requireSession, requireRole, requireJson } from '../middleware/auth.js';
import * as c from '../controllers/coverage.js';
export function coverageRoutes(config) {
  const r = Router();
  const session = requireSession(config),
    worker = requireRole('worker'),
    admin = requireRole('admin');
  r.get('/overview', session, worker, c.dashboard);
  r.get('/admin/operations', session, admin, c.monitoring);
  r.get('/plans', session, c.listPlans(false));
  r.get('/plans/:id', session, c.getPlan(false));
  r.post('/plans/:id/estimate', session, worker, requireJson, c.estimate);
  r.get('/admin/plans', session, admin, c.listPlans(true));
  r.post('/admin/plans', session, admin, requireJson, c.createPlan);
  r.get('/admin/plans/:id', session, admin, c.getPlan(true));
  r.get('/admin/plans/:id/revisions', session, admin, c.revisions);
  r.put('/admin/plans/:id', session, admin, requireJson, c.editPlan);
  r.delete('/admin/plans/:id', session, admin, c.archivePlan);
  r.get('/policies', session, worker, c.listPolicies);
  r.post('/policies', session, worker, requireJson, c.draft);
  r.get('/policies/:id', session, worker, c.getPolicy);
  r.post('/policies/:id/activate', session, worker, requireJson, c.activate);
  r.post('/policies/:id/cancel', session, worker, requireJson, c.cancel);
  return r;
}
