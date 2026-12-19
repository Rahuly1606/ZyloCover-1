import { withLease } from './jobs/lease.js';
import { renewDueWeeks } from './services/pricingCatalogue.js';
import { createApp } from './app.js';
import { readConfig } from './config/env.js';
import { MongoTargetError } from './config/mongoTarget.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { log } from './utils/log.js';
import { startSettlementRecovery } from './jobs/settlementRecovery.js';
import { readWeatherConfig } from './config/weather.js';
import { startWeatherIngestion, stopWeatherIngestion } from './jobs/weatherIngestion.js';

async function start() {
  const config = readConfig();
  const weather = readWeatherConfig();
  let stopping = false;
  let retry, renewalTimer;
  let stopRecovery = () => {};
  const server = createApp(config).listen(config.port, config.bindHost, () =>
    log('http.listening', { port: config.port }),
  );
  async function connect(delayMs = 1000) {
    if (stopping) return;
    try {
      await connectDatabase(config.mongoTarget);
      if (stopping) return;
      log('database.connected');
      // Start jobs only after indexes are ready and DB is confirmed writable.
      stopRecovery = startSettlementRecovery();
      const renew = () =>
        withLease('weekly-renewal', () => renewDueWeeks()).catch(() =>
          log('weekly.renewal_failed'),
        );
      renewalTimer = setInterval(renew, 30000);
      void renew();
      try {
        startWeatherIngestion(weather);
      } catch {
        log('weather.ingestion.start_failed');
      }
    } catch {
      if (stopping) return;
      log('database.waiting', { delayMs });
      retry = setTimeout(() => connect(Math.min(10_000, delayMs * 2)), delayMs);
    }
  }
  await Promise.resolve();
  void connect();
  function stop(code) {
    if (stopping) return;
    stopping = true;
    clearTimeout(retry);
    clearInterval(renewalTimer);
    stopRecovery();
    const weatherDrain = stopWeatherIngestion().catch(() => {});
    const timeout = setTimeout(() => process.exit(1), 8000);
    timeout.unref();
    server.close(async () => {
      try {
        await weatherDrain;
        await disconnectDatabase();
      } finally {
        process.exit(code);
      }
    });
  }
  server.on('error', () => {
    log('http.unavailable');
    stop(1);
  });
  process.once('SIGTERM', () => stop(0));
  process.once('SIGINT', () => stop(0));
}

start().catch((err) => {
  const reason =
    err instanceof MongoTargetError || err.message?.startsWith('Invalid environment fields:')
      ? err.message
      : 'Startup failed';
  process.stderr.write(`${JSON.stringify({ event: 'startup.failure', reason })}\n`);
  process.exitCode = 1;
});
