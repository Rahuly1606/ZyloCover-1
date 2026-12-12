import { Router } from 'express';
import { requireJson, requireRole, requireSession } from '../middleware/auth.js';
import * as c from '../controllers/pricing.js';

export function pricingRoutes(config) {
  const r = Router();
  const session = requireSession(config);
  const admin = requireRole('admin');
  r.get('/pricing/plans', session, c.list);
  r.post('/pricing/quote', session, requireJson, c.quote);
  r.post('/pricing/backtest', session, requireJson, c.backtest);
  r.get('/admin/pricing/plans', session, admin, c.adminList);
  r.post('/admin/pricing/plans', session, admin, requireJson, c.makePlan);
  r.put('/admin/pricing/plans/:id', session, admin, requireJson, c.edit);
  r.delete('/admin/pricing/plans/:id', session, admin, c.archive);
  r.get('/admin/pricing/plans/:id/revisions', session, admin, c.revisions);
  r.get('/admin/pricing/watch', session, admin, c.watch);
  return r;
}
