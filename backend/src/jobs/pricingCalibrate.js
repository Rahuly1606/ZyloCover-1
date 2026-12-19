import { monitoredAreas } from '../services/workAreas.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { MongoTargetError, readMongoTarget } from '../config/mongoTarget.js';
import { loadWeeklyPricingSettings } from '../models/PricingSettings.js';
import { WeeklyPlan } from '../models/WeeklyPlan.js';
import {
  collectPricingHistory,
  loadPricingHistory,
  risksForPlan,
  savePricingHistory,
} from '../services/pricingHistory.js';

const emit = (event, data) => process.stdout.write(`${JSON.stringify({ event, ...data })}\n`);
const controller = new AbortController();
const cancel = () => controller.abort();
process.once('SIGINT', cancel);
process.once('SIGTERM', cancel);

try {
  if (process.env.PRICING_CALIBRATE_ENABLED !== 'true' || process.env.NODE_ENV === 'production') {
    process.stderr.write(
      'Calibration refused. Set PRICING_CALIBRATE_ENABLED=true for an authorized demo database only.\n',
    );
    process.exitCode = 2;
  } else {
    const target = readMongoTarget();
    if (!target.local && target.dbName !== 'zylocover_demo') {
      process.stderr.write('Hosted calibration requires a dedicated zylocover_demo database.\n');
      process.exitCode = 2;
    } else {
      await connectDatabase(target);
      const settings = await loadWeeklyPricingSettings({ allowMissing: true });
      const plans = await WeeklyPlan.find({ active: true }).sort({ name: 1, _id: 1 }).lean();
      if (!settings || !plans.length) {
        process.stderr.write(
          'Calibration requires the seeded weekly pricing catalogue and settings.\n',
        );
        process.exitCode = 2;
      } else {
        const areas = await monitoredAreas();
        const saved = [];
        for (let i = 0; i < areas.length; i += 4)
          saved.push(
            ...(await savePricingHistory(
              await collectPricingHistory({
                locations: areas.slice(i, i + 4),
                settings,
                signal: controller.signal,
                notify: (msg) => emit('pricing.calibration.notice', msg),
              }),
            )),
          );
        if (controller.signal.aborted) throw new Error('Cancelled');

        for (const { city, updated } of saved) {
          const evidence = await loadPricingHistory(city);
          emit('pricing.calibration.city', {
            city,
            updated,
            years: evidence?.years ?? 0,
            calibratedAt: evidence?.calibratedAt ?? null,
            validDays: evidence?.validDays ?? null,
            from: evidence?.from ?? null,
            to: evidence?.to ?? null,
          });
          for (const plan of plans)
            for (const [peril, risk] of Object.entries(
              risksForPlan(plan, city, settings, evidence),
            )) {
              emit('pricing.calibration.risk', {
                city,
                plan: plan.name,
                peril,
                source: risk.source,
                years: risk.years,
                triggerDaysPerYear: risk.triggerDaysPerYear,
                avgTierMultiplierBps: risk.avgTierMultiplierBps,
                monthlyShares: risk.monthlyShares,
                placeholderDaysPerYear:
                  settings.fallback[city]?.[peril]?.triggerDaysPerYear ?? null,
                validDays: risk.validDays,
                coverage: risk.coverage,
                calibratedAt: risk.calibratedAt,
              });
            }
        }
        emit('pricing.calibration.summary', {
          updatedCities: saved.filter((x) => x.updated).length,
          retainedCities: saved.filter((x) => !x.updated).length,
          mode: 'illustrative',
        });
        if (!saved.some((x) => x.updated)) process.exitCode = 1;
      }
    }
  }
} catch (error) {
  if (error instanceof MongoTargetError)
    process.stderr.write(`MongoDB preflight: ${error.code}.\n`);
  process.stderr.write(
    controller.signal.aborted
      ? 'Calibration cancelled.\n'
      : 'Calibration failed. Check the configured demo target and settings.\n',
  );
  process.exitCode = 1;
} finally {
  process.off('SIGINT', cancel);
  process.off('SIGTERM', cancel);
  await disconnectDatabase();
}
