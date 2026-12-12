import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config/env.js';
import { probeDatabase } from '../src/config/database.js';

const origin = 'http://localhost:5173';
const config = readConfig({
  NODE_ENV: 'test',
  MONGO_URI: 'mongodb://127.0.0.1/gate_test',
  JWT_SECRET: randomBytes(48).toString('hex'),
  AI_INTERNAL_KEY: randomBytes(48).toString('hex'),
  CORS_ORIGINS: origin,
});
const app = (probe = async () => true) => createApp(config, { probe, logger: () => {} });

test('health produces a correlated, non-cacheable success envelope', async () => {
  const r = await request(app()).get('/api/v1/health').set('Origin', origin).expect(200);
  assert.equal(r.body.data.status, 'ready');
  assert.equal(r.body.success, true);
  assert.equal(r.body.error, null);
  assert.equal(r.body.meta.requestId, r.headers['x-request-id']);
  assert.equal(r.headers['access-control-allow-origin'], origin);
  assert.equal(r.headers['cache-control'], 'no-store');
});
test('actual disconnected Mongoose connection reports unavailable', async () => {
  const r = await request(app(probeDatabase)).get('/api/v1/health').expect(503);
  assert.equal(r.body.data, null);
  assert.equal(r.body.error.code, 'DB_UNAVAILABLE');
});
test('driver exceptions never leak their message', async () => {
  const r = await request(
    app(async () => {
      throw new Error('private diagnostic');
    }),
  )
    .get('/api/v1/health')
    .expect(503);
  assert.doesNotMatch(r.text, /private diagnostic|stack/i);
});
test('readiness rejects a standalone or secondary even if ping succeeds', async () => {
  for (const hello of [{ isWritablePrimary: true }, { isWritablePrimary: false, setName: 'rs0' }]) {
    const con = {
      readyState: 1,
      db: { admin: () => ({ command: async (cmd) => (cmd.ping ? { ok: 1 } : hello) }) },
    };
    assert.equal(await probeDatabase(con), false);
  }
});
test('unlisted origin and cross-site write with no origin are blocked', async () => {
  const r = await request(app())
    .post('/api/v1/health')
    .set('Origin', 'https://other.invalid')
    .expect(403);
  assert.equal(r.body.error.code, 'ORIGIN_FORBIDDEN');
  await request(app()).post('/api/v1/health').set('Sec-Fetch-Site', 'cross-site').expect(403);
});
test('unknown paths return a safe error envelope', async () => {
  const r = await request(app()).get('/api/v1/unknown').expect(404);
  assert.equal(r.body.success, false);
  assert.equal(r.body.error.code, 'NOT_FOUND');
  assert.ok(r.body.meta.requestId);
});
test('health rejects unsupported query fields; JSON parsing has a safe error', async () => {
  await request(app()).get('/api/v1/health?extra=1').expect(400);
  const r = await request(app())
    .post('/api/v1/health')
    .set('Content-Type', 'application/json')
    .send('{')
    .expect(400);
  assert.equal(r.body.error.code, 'INVALID_JSON');
});
test('missing secrets and wildcard origins fail startup validation', () => {
  assert.throws(() => readConfig({}), /JWT_SECRET/);
  assert.throws(
    () =>
      readConfig({
        MONGO_URI: config.mongoUri,
        JWT_SECRET: config.jwtSecret,
        AI_INTERNAL_KEY: config.aiInternalKey,
        CORS_ORIGINS: '*',
      }),
    /CORS_ORIGINS/,
  );
});
