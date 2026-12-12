import { Router } from 'express';
import { healthController } from '../controllers/health.js';
import { eventRoutes } from './events.js';
import { coverageRoutes } from './coverage.js';
import { accountRoutes } from './accounts.js';
import { ledgerRoutes } from './ledger.js';
import { forecastRoutes } from './forecast.js';
import { pricingRoutes } from './pricing.js';

export function apiRoutes({ config, probe }) {
  const api = Router();
  api.get('/health', healthController(probe));
  api.use(accountRoutes(config));
  api.use(coverageRoutes(config));
  api.use(eventRoutes(config));
  api.use(ledgerRoutes(config));
  api.use(forecastRoutes(config));
  api.use(pricingRoutes(config));
  return api;
}
