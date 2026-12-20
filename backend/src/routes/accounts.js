import * as support from '../controllers/support.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { accountControllers } from '../controllers/accounts.js';
import { requireSession, requireRole, requireJson } from '../middleware/auth.js';
import { ApiError, fail } from '../utils/api.js';
export function accountRoutes(config) {
  const r = Router(),
    c = accountControllers(config),
    session = requireSession(config),
    admin = requireRole('admin');
  // Kept tighter than API-wide traffic; a healthy signed-in session doesn't consume this bucket.
  const authLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      fail(
        req,
        res,
        new ApiError(429, 'AUTH_RATE_LIMITED', 'Too many sign-in attempts. Try again later.'),
      ),
  });
  const noStore = (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  };
  r.post('/auth/register', noStore, authLimit, requireJson, c.register);
  r.post('/auth/login', noStore, authLimit, requireJson, c.login);
  r.post('/auth/password', session, authLimit, requireJson, c.password);
  r.post('/auth/logout', session, c.logout);
  r.get('/support', session, noStore, support.list);
  r.post('/support', session, requireRole('worker'), noStore, requireJson, support.create);
  r.patch('/support/:id', session, admin, noStore, requireJson, support.resolve);
  r.get('/me', session, c.me);
  r.patch('/me/profile', session, requireRole('worker'), requireJson, c.profile);
  r.get('/admin/workers', session, admin, c.workers);
  r.patch('/admin/workers/:id/status', session, admin, requireJson, c.status);
  r.get('/admin/audit', session, admin, c.audit);
  return r;
}
