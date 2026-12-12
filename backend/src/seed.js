import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { transaction } from './utils/transaction.js';
import { MongoTargetError, readMongoTarget } from './config/mongoTarget.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';

class SeedError extends Error {}

export function readSeedConfig(env = process.env) {
  if (!['development', 'test'].includes(env.NODE_ENV) || env.ENABLE_DEMO_SEED !== 'true') {
    throw new SeedError(
      'Seed refused: use a development/test environment and explicitly set ENABLE_DEMO_SEED=true.',
    );
  }
  if (
    typeof env.DEMO_PASSWORD !== 'string' ||
    env.DEMO_PASSWORD.length < 12 ||
    Buffer.byteLength(env.DEMO_PASSWORD) > 72
  ) {
    throw new SeedError(
      'Seed refused: set DEMO_PASSWORD to a local secret of at least 12 characters and at most 72 bytes.',
    );
  }
  const mongoTarget = readMongoTarget(env);
  if (
    !mongoTarget.local &&
    (mongoTarget.dbName !== 'zylocover_demo' || env.HOSTED_SEED_CONFIRM !== 'zylocover_demo')
  ) {
    throw new SeedError(
      'Seed refused: a hosted seed requires database zylocover_demo and HOSTED_SEED_CONFIRM=zylocover_demo.',
    );
  }
  return { mongoTarget, password: env.DEMO_PASSWORD };
}

// Fictional users. These addresses cannot receive mail; their IDs are reserved
// for these fixtures. No supplied email ever becomes an existing user's login.
const fixtures = [
  { email: 'admin@zylo.example', displayName: 'Demo operator', role: 'admin' },
  {
    email: 'mira@zylo.example',
    displayName: 'Mira (demo)',
    role: 'worker',
    profile: { city: 'Mumbai', occupation: 'delivery', platform: 'Demo delivery' },
  },
  {
    email: 'dev@zylo.example',
    displayName: 'Dev (demo)',
    role: 'worker',
    profile: { city: 'Delhi', occupation: 'courier', platform: 'Demo courier' },
  },
  {
    email: 'tara@zylo.example',
    displayName: 'Tara (demo)',
    role: 'worker',
    profile: { city: 'Bengaluru', occupation: 'other', platform: 'Demo platform' },
  },
].map((fixture) => ({
  ...fixture,
  _id: new mongoose.Types.ObjectId(
    createHash('sha256')
      .update(`zylocover:demo:user:v1:${fixture.email}`)
      .digest('hex')
      .slice(0, 24),
  ),
}));

async function insertFixtures(password) {
  const { User } = await import('./models/User.js');
  const { initCoverageFixtures, seedCoverage } = await import('./fixtures/coverage.js');
  const { initWeeklyPricing, seedWeeklyPricing } = await import('./services/pricingCatalogue.js');
  // Build the unique email index outside the transaction before using upserts.
  await Promise.all([User.init(), initCoverageFixtures(), initWeeklyPricing()]);
  return transaction(
    async (session) => {
      let inserted = 0;
      const insertedWorkers = new Set();
      for (const fixture of fixtures) {
        const { _id, email, role } = fixture;
        const existing = await User.findOne({ $or: [{ _id }, { email }] })
          .select('_id email role')
          .session(session)
          .lean();
        if (existing) {
          if (!existing._id.equals(_id) || existing.email !== email || existing.role !== role) {
            throw new SeedError('Demo user ID/email collision. No existing account was changed.');
          }
          // A repeat run does not alter a profile, password, disabled flag, role,
          // updatedAt timestamp, or any other field of an existing fixture.
          continue;
        }
        const now = new Date();
        const doc = new User({
          ...fixture,
          passwordHash: await bcrypt.hash(password, 12),
          createdAt: now,
          updatedAt: now,
        });
        await doc.validate();
        const result = await User.updateOne(
          { _id, email, role },
          { $setOnInsert: doc.toObject({ transform: false, virtuals: false }) },
          { upsert: true, runValidators: true, timestamps: false, session },
        );
        inserted += result.upsertedCount;
        if (result.upsertedCount && role === 'worker') insertedWorkers.add(email);
      }
      await seedCoverage(session, insertedWorkers);
      await seedWeeklyPricing(session);
      return { inserted, unchanged: fixtures.length - inserted };
    },
    { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
  );
}

// Runs only on explicit CLI invocation, never as an import side effect or HTTP route.
export async function runSeed(env = process.env) {
  const { mongoTarget, password } = readSeedConfig(env);
  try {
    await connectDatabase(mongoTarget);
    return await insertFixtures(password);
  } finally {
    await disconnectDatabase();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { inserted, unchanged } = await runSeed();
    console.log(`Simulated demo accounts: ${inserted} inserted; ${unchanged} unchanged.`);
  } catch (error) {
    console.error(
      error instanceof SeedError || error instanceof MongoTargetError
        ? error.message
        : 'Demo seed failed. Check database access, indexes, fixture collisions, and configuration.',
    );
    process.exitCode = 1;
  }
}
