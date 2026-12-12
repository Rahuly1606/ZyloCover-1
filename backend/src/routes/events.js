import { Router } from 'express';
import { requireJson, requireRole, requireSession } from '../middleware/auth.js';
import * as c from '../controllers/events.js';
import * as evaluation from '../controllers/evaluations.js';
export function eventRoutes(config) {
  const r = Router(),
    session = requireSession(config),
    admin = requireRole('admin');
  r.post('/admin/events/simulate', session, admin, requireJson, c.simulate);
  r.get('/admin/events', session, admin, c.eventList);
  r.get('/admin/events/:id', session, admin, c.eventDetail);
  r.get('/conditions', session, requireRole('worker'), c.conditions);
  r.get('/admin/events/:id/evaluations', session, admin, evaluation.forEvent);
  r.post('/admin/events/:id/process', session, admin, requireJson, evaluation.processAccepted);
  r.get('/evaluations', session, requireRole('worker'), evaluation.own);
  return r;
}
