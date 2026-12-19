import { advisory } from '../services/advisory.js';
import { z } from 'zod';
import { quoteInput } from '../validation/pricing.js';
import { objectId } from '../validation/accounts.js';
import { activateWeek, exposure, stopRenewal } from '../services/pricingCatalogue.js';
import { ok } from '../utils/api.js';
import { Router } from 'express';
import { requireJson, requireRole, requireSession } from '../middleware/auth.js';
import * as c from '../controllers/pricing.js';

export function pricingRoutes(config) {
  const r = Router();
  const session = requireSession(config);
  const admin = requireRole('admin');
  r.post('/pricing/advisory', session, requireJson, async (req, res) =>
    ok(
      req,
      res,
      await advisory(config, quoteInput.pick({ city: true, planId: true }).parse(req.body)),
    ),
  );
  r.post('/pricing/stop-renewal', session, requireRole('worker'), requireJson, async (req, res) =>
    ok(req, res, await stopRenewal(req.user, z.strictObject({ id: objectId }).parse(req.body).id)),
  );
  r.post('/pricing/activate', session, requireRole('worker'), requireJson, async (req, res) =>
    ok(
      req,
      res,
      await activateWeek(
        req.user,
        quoteInput
          .extend({
            version: z.int().positive(),
            acceptedPaise: z.int().positive(),
            renewWeekly: z.boolean().optional(),
          })
          .parse(req.body),
      ),
    ),
  );
  r.get('/admin/pricing/exposure', session, admin, async (req, res) =>
    ok(req, res, await exposure()),
  );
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
