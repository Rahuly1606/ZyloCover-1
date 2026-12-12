import { Router } from 'express';
import { requireJson, requireRole, requireSession } from '../middleware/auth.js';
import * as c from '../controllers/ledger.js';

export function ledgerRoutes(config) {
  const r = Router(),
    session = requireSession(config),
    worker = requireRole('worker'),
    admin = requireRole('admin');
  r.get('/payouts', session, worker, c.ownPayouts);
  r.get('/transactions', session, worker, c.ownTransactions);
  r.get('/notifications', session, worker, c.ownNotifications);
  r.patch('/notifications/:id/read', session, worker, requireJson, c.markRead);
  r.get('/admin/payouts', session, admin, c.adminPayouts);
  r.post('/admin/payouts/:id/retry', session, admin, requireJson, c.retry);
  return r;
}
