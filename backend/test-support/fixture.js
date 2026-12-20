import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { readConfig } from '../src/config/env.js';
import { User } from '../src/models/User.js';

export const randomPassword = () => randomBytes(18).toString('base64url');
export async function startFixture() {
  // Never connect to an externally configured MONGO_URI, even by accident.
  const rs = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60_000 }],
    binary: { version: process.env.MONGOMS_VERSION || '7.0.24' },
    replSet: { count: 1, name: 'rs0', storageEngine: 'wiredTiger' },
  });
  try {
    const config = readConfig({
      NODE_ENV: 'test',
      MONGO_URI: rs.getUri('zylo_test'),
      JWT_SECRET: randomBytes(48).toString('hex'),
      AI_INTERNAL_KEY: randomBytes(48).toString('hex'),
      CORS_ORIGINS: 'http://localhost:5173',
      AI_URL: 'http://127.0.0.1:1',
    });
    await connectDatabase(config.mongoUri);
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    const app = createApp(config, { logger: () => {} });
    async function makeUser({
      role = 'worker',
      profile = null,
      displayName = 'Test partner',
    } = {}) {
      const password = randomPassword(),
        email = `test-${randomUUID()}@example.test`;
      const user = await User.create({
        email,
        displayName,
        passwordHash: await bcrypt.hash(password, 6),
        role,
        profile,
      });
      const agent = request.agent(app);
      await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
      return { user, password, email, agent };
    }
    return {
      config,
      app,
      makeUser,
      close: async () => {
        await disconnectDatabase();
        await rs.stop();
      },
    };
  } catch (err) {
    await disconnectDatabase();
    await rs.stop();
    throw err;
  }
}
