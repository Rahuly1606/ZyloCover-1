import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { probeDatabase } from './config/database.js';
import { log } from './utils/log.js';
import { ApiError, fail } from './utils/api.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { guardKeys, originGuard } from './middleware/request.js';
import { apiRoutes } from './routes/index.js';

export function createApp(config, { probe = probeDatabase, logger = log } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.disable('trust proxy');
  app.use((req, res, next) => {
    req.id = randomUUID();
    res.set('X-Request-Id', req.id);
    const started = performance.now();
    res.once('finish', () =>
      logger('http.request', {
        requestId: req.id,
        method: req.method,
        route: typeof req.route?.path === 'string' ? req.route.path : 'unmatched',
        status: res.statusCode,
        durationMs: Math.round(performance.now() - started),
      }),
    );
    next();
  });
  app.use(helmet());
  app.use(originGuard(config.corsOrigins));
  app.use(
    cors({ origin: config.corsOrigins, credentials: true, exposedHeaders: ['X-Request-Id'] }),
  );
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: 240,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, res) =>
        fail(req, res, new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again later.')),
    }),
  );
  app.use(express.json({ limit: '32kb', strict: true }));
  app.use(guardKeys);
  app.use('/api/v1', apiRoutes({ config, probe }));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
