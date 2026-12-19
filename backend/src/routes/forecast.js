import { z } from 'zod';
import { searchAreas } from '../domain/cities.js';
import { ok } from '../utils/api.js';
import { Router } from 'express';
import { forecastController } from '../controllers/forecast.js';
import { requireSession } from '../middleware/auth.js';
import { createForecastService } from '../services/forecastService.js';

export function forecastRoutes(config, { service = createForecastService() } = {}) {
  const r = Router();
  r.get('/environment/areas', (req, res) => {
    const { q, page } = z
      .strictObject({
        page: z.coerce.number().int().min(1).max(1000).default(1),
        q: z.string().trim().max(90).default(''),
      })
      .parse(req.query);
    res.set('Cache-Control', 'public, max-age=86400');
    return ok(req, res, searchAreas(q, page));
  });
  r.get('/environment/forecast', requireSession(config), forecastController(service));
  return r;
}
