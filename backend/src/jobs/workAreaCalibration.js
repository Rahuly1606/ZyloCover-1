import { CITIES } from '../domain/cities.js';
import { monitoredAreas } from '../services/workAreas.js';
import { PricingHistory } from '../models/PricingHistory.js';
import { loadWeeklyPricingSettings } from '../models/PricingSettings.js';
import { collectPricingHistory, savePricingHistory } from '../services/pricingHistory.js';
import { withLease } from './lease.js';
import { log } from '../utils/log.js';

const retry = new Map();
// Process a bounded set of new profile locations per pass, independently of live events.
export async function calibrateWorkAreas(signal) {
  await withLease('work-area-calibration', async () => {
    const areas = (await monitoredAreas()).filter(
      (city) => !CITIES.includes(city) && (retry.get(city) ?? 0) < Date.now(),
    );
    if (!areas.length) return;
    const settings = await loadWeeklyPricingSettings({ allowMissing: true });
    if (!settings) return;
    const recent = await PricingHistory.find({
      city: { $in: areas },
      years: settings.calibration.years,
      calibratedAt: { $gte: new Date(Date.now() - 30 * 86400000) },
    })
      .select('city from to validDays')
      .lean();
    const complete = (row) =>
      ['rain', 'heat'].every(
        (k) =>
          row.validDays[k] >=
          ((Date.parse(row.to) - Date.parse(row.from)) / 86400000) *
            settings.calibration.minCoverage,
      );
    const ready = new Set(recent.filter(complete).map((row) => row.city));
    const locations = areas.filter((city) => !ready.has(city)).slice(0, 4);
    if (!locations.length) return;
    for (const city of locations) retry.set(city, Date.now() + 3600000);
    const entries = await collectPricingHistory({ locations, settings, signal });
    if (signal.aborted) return;
    const usable = entries.filter(complete);
    await savePricingHistory(usable);
    log('weather.calibration.completed', { requested: locations.length, saved: usable.length });
  });
}
