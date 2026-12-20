import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { mongo } from 'mongoose';
import { readSeedConfig, runSeed } from '../src/seed.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';

test('hosted seed is an exact, pre-I/O opt-in; mixed seed lists never get a local exemption', async (t) => {
  const connect = t.mock.method(mongo.MongoClient.prototype, 'connect', () => {
    throw new Error('Unexpected DB I/O');
  });
  const env = {
    NODE_ENV: 'test',
    ENABLE_DEMO_SEED: 'true',
    DEMO_PASSWORD: randomBytes(20).toString('hex'),
    MONGO_URI: 'mongodb+srv://cluster.invalid/',
    MONGO_DB_NAME: 'zylocover_demo',
    MONGO_MODE: 'hosted',
    HOSTED_SEED_CONFIRM: 'zylocover_demo',
  };
  assert.equal(readSeedConfig(env).mongoTarget.dbName, 'zylocover_demo');
  assert.equal(
    readSeedConfig({
      ...env,
      MONGO_URI: 'mongodb://a.invalid,b.invalid/zylocover_demo',
      MONGO_DB_NAME: undefined,
    }).mongoTarget.local,
    false,
  );
  for (const change of [
    { HOSTED_SEED_CONFIRM: undefined },
    { HOSTED_SEED_CONFIRM: 'ZYLOCOVER_DEMO' },
    { MONGO_DB_NAME: 'ZyloCover_demo' },
    { MONGO_DB_NAME: 'unrelated' },
    { MONGO_URI: 'mongodb://a.invalid/other' },
    {
      MONGO_URI: 'mongodb://localhost,a.invalid/zylocover_demo',
      MONGO_MODE: undefined,
      HOSTED_SEED_CONFIRM: undefined,
    },
    {
      MONGO_URI: 'mongodb://a.invalid,mongo/zylocover_demo',
      MONGO_MODE: undefined,
      HOSTED_SEED_CONFIRM: undefined,
    },
    { MONGO_URI: 'mongodb://127.0.0.1/zylocover_demo' },
    { MONGO_URI: 'mongodb://a.invalid/zylocover_demo?tls=false' },
    { NODE_ENV: 'production' },
    { ENABLE_DEMO_SEED: undefined },
    { DEMO_PASSWORD: 'short' },
    { DEMO_PASSWORD: 'x'.repeat(73) },
  ]) {
    await assert.rejects(runSeed({ ...env, ...change }));
  }
  assert.equal(
    readSeedConfig({
      ...env,
      MONGO_URI: 'mongodb://mongo/seed_gate',
      MONGO_MODE: undefined,
      MONGO_DB_NAME: undefined,
      HOSTED_SEED_CONFIRM: undefined,
    }).mongoTarget.local,
    true,
  );
  assert.equal(connect.mock.callCount(), 0);
});

test('opt-in seed preserves four identities and refuses an address collision', async () => {
  const rs = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60_000 }],
    binary: { version: process.env.MONGOMS_VERSION || '7.0.24' },
    replSet: { count: 1 },
  });
  const env = {
    NODE_ENV: 'test',
    ENABLE_DEMO_SEED: 'true',
    MONGO_URI: rs.getUri('seed_gate'),
    DEMO_PASSWORD: randomBytes(24).toString('hex'),
  };
  try {
    // Write through the environment-only database, then re-seed and read via the named URI.
    assert.deepEqual(
      await runSeed({ ...env, MONGO_URI: rs.getUri(), MONGO_DB_NAME: 'seed_gate' }),
      { inserted: 4, unchanged: 0 },
    );
    assert.deepEqual(await runSeed({ ...env, DEMO_PASSWORD: randomBytes(20).toString('hex') }), {
      inserted: 0,
      unchanged: 4,
    });
    await connectDatabase(env.MONGO_URI);
    const { User } = await import('../src/models/User.js');
    const { Plan, PlanRevision } = await import('../src/models/Plan.js');
    const { Policy } = await import('../src/models/Policy.js');
    assert.equal(await Plan.countDocuments(), 2);
    assert.equal(await PlanRevision.countDocuments(), 2);
    assert.equal(await Policy.countDocuments({ status: 'ACTIVE' }), 2);
    const first = await Policy.findOne({ coverageCity: 'Mumbai' });
    await Policy.updateOne(
      { _id: first._id },
      { $set: { status: 'CANCELLED', cancelledAt: new Date() } },
    );
    await disconnectDatabase();
    await runSeed(env);
    await connectDatabase(env.MONGO_URI);
    assert.equal(await Policy.countDocuments(), 2);
    assert.equal((await Policy.findById(first._id)).status, 'CANCELLED');

    const admin = await User.findOne({ role: 'admin' }).select('+passwordHash');
    const { default: bcrypt } = await import('bcrypt');
    assert.ok(await bcrypt.compare(env.DEMO_PASSWORD, admin.passwordHash));
    await User.deleteOne({ _id: admin._id });
    const unrelated = await User.create({
      email: admin.email,
      displayName: 'Independent fixture',
      passwordHash: admin.passwordHash,
      role: 'worker',
    });
    await disconnectDatabase();
    await assert.rejects(runSeed(env), /collision/);
    await connectDatabase(env.MONGO_URI);
    assert.equal((await User.findById(unrelated._id)).role, 'worker');
  } finally {
    await disconnectDatabase();
    await rs.stop();
  }
});
