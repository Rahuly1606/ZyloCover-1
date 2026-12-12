import { Router } from 'express';
import { forecastController } from '../controllers/forecast.js';
import { requireSession } from '../middleware/auth.js';
import { createForecastService } from '../services/forecastService.js';

export function forecastRoutes(config, { service = createForecastService() } = {}) {
  const r = Router();
  r.get('/environment/forecast', requireSession(config), forecastController(service));
  return r;
}
