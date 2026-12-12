import mongoose from 'mongoose';

// Each attempt constructs fresh documents from the database. Driver-managed
// retries therefore need no ODM dirty-state restoration on aborted documents.
// Keep I/O outside MongoDB (e.g. provider calls) OUT of this callback.
export async function transaction(work, options = {}) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session), {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary',
      ...options,
    });
  } finally {
    await session.endSession();
  }
}
