import { withLease } from './lease.js';
import { Event } from '../models/Event.js';
import { afterVerified } from '../services/eventPipeline.js';
import { databaseReady } from '../config/database.js';
import { log } from '../utils/log.js';
// Small rotating sweep for the local demo. A new process needs no memory of
// in-flight work. Dead-letter payouts can be inspected but are never rearmed by this job.
export async function recoverSettlementBatch({
  after = null,
  olderThan = new Date(Date.now() - 30_000),
} = {}) {
  const rows = await Event.find({
    status: { $in: ['VERIFIED', 'FAILED'] },
    verifiedAt: { $ne: null },
    updatedAt: { $lt: olderThan },
    ...(after ? { _id: { $gt: after } } : {}),
  })
    .select('_id')
    .sort({ _id: 1 })
    .limit(4)
    .lean();
  for (const row of rows) {
    try {
      await afterVerified(row._id, null);
    } catch {
      log('settlement.recovery.deferred');
    }
  }
  return rows.length === 4 ? rows.at(-1)._id : null;
}
export function startSettlementRecovery() {
  let busy = false,
    cursor = null;
  const timer = setInterval(async () => {
    if (busy || !databaseReady()) return;
    busy = true;
    try {
      await withLease('settlement', async () => {
        cursor = await recoverSettlementBatch({ after: cursor });
      });
    } catch {
      log('settlement.recovery.deferred');
    } finally {
      busy = false;
    }
  }, 30_000);
  timer.unref();
  return () => clearInterval(timer);
}
