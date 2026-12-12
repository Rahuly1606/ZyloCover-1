import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { MongoTargetError, readMongoTarget } from '../config/mongoTarget.js';
import { readWeatherConfig } from '../config/weather.js';
import { createWeatherRunner } from './weatherIngestion.js';

let runner;
const stop = () => {
  void runner?.stop();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  const settings = readWeatherConfig();
  if (!settings.enabled || !settings.leader) {
    process.stderr.write(
      'Ingestion refused: set WEATHER_INGEST_ENABLED=true and WEATHER_INGEST_LEADER=true on the authorized demo writer.\n',
    );
    process.exitCode = 2;
  } else {
    runner = createWeatherRunner(settings);
    await connectDatabase(readMongoTarget());
    const result = await runner.runOnce(); // Logger emits one structured summary line, not raw data or credentials.
    if (
      result.status !== 'completed' ||
      result.error ||
      result.rejected ||
      result.conflict ||
      !(result.created + result.duplicate)
    )
      process.exitCode = 1;
  }
} catch (error) {
  if (error instanceof MongoTargetError)
    process.stderr.write(`MongoDB preflight: ${error.code}.\n`);
  process.stderr.write(
    'Ingestion could not run. Check configuration, named MongoDB target, and database readiness.\n',
  );
  process.exitCode = 1;
} finally {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  await disconnectDatabase();
}
