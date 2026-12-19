import { z } from 'zod';
import { WeeklyPlan } from '../models/WeeklyPlan.js';
import { loadPricingHistory } from './pricingHistory.js';
import { istDay } from '../weather/windows.js';

const probability = z.number().min(0).max(1);
const fitted = z.object({
  state: z.literal('fitted'),
  probability,
  brier: probability,
  baseline: probability,
  validDays: z.int().positive(),
});
export async function advisory(config, { city, planId }, request = fetch) {
  const plan = await WeeklyPlan.findOne({ _id: planId, active: true }).lean();
  const history = await loadPricingHistory(city);
  if (!history || !plan) return { state: 'insufficient' };
  const today = istDay(Date.now());
  const days = history.records
    .filter(
      (r) =>
        r.day < today &&
        Object.keys(plan.perils).every((k) =>
          k === 'heat'
            ? r.heat?.length === 8 && r.heat.every(Number.isFinite)
            : Number.isFinite(r[k]),
        ),
    )
    .map((r) => ({
      day: r.day,
      trigger: Object.entries(plan.perils).some(
        ([k, bands]) => (k === 'heat' ? Math.max(...r.heat) : r[k]) >= bands[0].threshold,
      ),
    }));
  if (days.length < 730) return { state: 'insufficient' };
  try {
    const res = await request(new URL('/advisory', config.aiUrl), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
      headers: { 'Content-Type': 'application/json', 'X-Internal-Key': config.aiInternalKey },
      body: JSON.stringify({ days, month: Number(today.slice(5, 7)) }),
    });
    if (res.ok) return { ...fitted.parse(await res.json()), through: days.at(-1).day };
  } catch {
    /* Advisory outages cannot block quotes or settlement. */
  }
  return { state: 'offline' };
}
