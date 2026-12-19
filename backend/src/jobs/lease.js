import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';

// One document per scheduled job. Use MongoDB server time for acquisition and
// renewal. A stalled owner cannot release its successor's lease.
const Lease = mongoose.model(
  'JobLease',
  new mongoose.Schema({ _id: String, owner: String, expires: Date }, { versionKey: false }),
);
const lifetime = 90000;
const expiry = { $add: ['$$NOW', lifetime] };
export async function withLease(name, work) {
  const owner = randomUUID();
  try {
    const lock = await Lease.collection.findOneAndUpdate(
      { _id: name },
      [
        {
          $replaceWith: {
            $cond: [
              { $lte: [{ $ifNull: ['$expires', new Date(0)] }, '$$NOW'] },
              { _id: name, owner, expires: expiry },
              '$$ROOT',
            ],
          },
        },
      ],
      { upsert: true, returnDocument: 'after', includeResultMetadata: false },
    );
    if (lock?.owner !== owner) return;
  } catch (err) {
    if (err.code === 11000) return;
    throw err;
  }
  const filter = { _id: name, owner };
  const timer = setInterval(() => {
    void Lease.collection.updateOne(filter, [{ $set: { expires: expiry } }]).catch(() => {});
  }, lifetime / 3);
  timer.unref();
  try {
    return await work();
  } finally {
    clearInterval(timer);
    await Lease.collection.deleteOne(filter);
  }
}
