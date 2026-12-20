import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, after, test } from 'node:test';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Audit } from '../src/models/Audit.js';
import { listWorkers, changeWorkerStatus } from '../src/services/accounts.js';
import { listAudit } from '../src/services/audit.js';
import { startFixture, randomPassword } from '../test-support/fixture.js';

const path = '/api/v1',
  credentials = () => ({
    email: `p-${randomUUID()}@example.test`,
    displayName: 'Asha',
    password: randomPassword(),
  });
const profile = { occupation: 'delivery', platform: 'Demo kitchen', city: 'Mumbai' };
let fx;
before(async () => {
  fx = await startFixture();
});
after(async () => {
  await fx?.close();
});
const cookie = (r) => r.headers['set-cookie'][0].split(';')[0];
test('changing a password requires current credentials and revokes the old cookie', async () => {
  const payload = credentials();
  const old = cookie(
    await request(fx.app)
      .post(path + '/auth/register')
      .send(payload)
      .expect(201),
  );
  const replacement = randomPassword();
  const change = (current) =>
    request(fx.app)
      .post(path + '/auth/password')
      .set('Cookie', old)
      .send({ current, replacement });
  await change('incorrect').expect(403);
  await change(payload.password).expect(200);
  await request(fx.app)
    .get(path + '/me')
    .set('Cookie', old)
    .expect(401);
  await request(fx.app)
    .post(path + '/auth/login')
    .send({ email: payload.email, password: replacement })
    .expect(200);
});
const publicKeys = ['disabled', 'displayName', 'email', 'id', 'profile', 'role'].sort();

test('registration canonicalizes email, hashes password, returns only a public worker and HttpOnly strict cookie', async () => {
  const payload = credentials();
  payload.email = payload.email.toUpperCase();
  const r = await request(fx.app).post(`${path}/auth/register`).send(payload).expect(201);
  assert.deepEqual(Object.keys(r.body.data).sort(), publicKeys);
  assert.equal(r.body.data.role, 'worker');
  assert.equal(r.body.data.email, payload.email.toLowerCase());
  assert.equal(r.body.data.profile, null);
  assert.match(r.headers['set-cookie'][0], /HttpOnly/);
  assert.match(r.headers['set-cookie'][0], /SameSite=Strict/);
  assert.match(r.headers['set-cookie'][0], /Max-Age=900/);
  const dbUser = await User.findById(r.body.data.id).select('+passwordHash');
  assert.match(dbUser.passwordHash, /^\$2[ab]\$12\$/);
  assert.notEqual(dbUser.passwordHash, payload.password);
  const plain = await User.findById(dbUser.id);
  assert.equal(plain.passwordHash, undefined);
  assert.equal(await Audit.countDocuments({ action: 'user.registered', entityId: dbUser.id }), 1);
  await request(fx.app).get(`${path}/me`).set('Cookie', cookie(r)).expect(200);
  await request(fx.app)
    .post(`${path}/auth/register`)
    .send({ ...payload, email: payload.email.toLowerCase() })
    .expect(409);
});
test('strict creation rejects role, weak credentials, passwords over 72 UTF8 bytes and non-JSON', async () => {
  for (const delta of [
    { role: 'admin' },
    { password: 'short' },
    { password: 'अ'.repeat(25) },
    { email: 'not an address' },
  ]) {
    const r = await request(fx.app)
      .post(`${path}/auth/register`)
      .send({ ...credentials(), ...delta })
      .expect(400);
    assert.equal(r.body.error.code, 'INVALID_INPUT');
  }
  await request(fx.app)
    .post(`${path}/auth/login`)
    .type('form')
    .send({ email: 'a@example.test' })
    .expect(415);
});
test('failed logins do not distinguish unknown, disabled or incorrect credentials; production cookies are Secure', async () => {
  const { user, email, password } = await fx.makeUser();
  const prod = createApp({ ...fx.config, nodeEnv: 'production' }, { logger: () => {} });
  const r = await request(prod).post(`${path}/auth/login`).send({ email, password }).expect(200);
  assert.match(r.headers['set-cookie'][0], /; Secure;/);
  const errors = [];
  for (const c of [
    { email, password: randomPassword() },
    { email: credentials().email, password },
  ])
    errors.push((await request(prod).post(`${path}/auth/login`).send(c).expect(401)).body.error);
  await User.updateOne({ _id: user._id }, { $set: { disabled: true } });
  errors.push(
    (await request(prod).post(`${path}/auth/login`).send({ email, password }).expect(401)).body
      .error,
  );
  assert.deepEqual(errors[1], errors[0]);
  assert.deepEqual(errors[2], errors[0]);
});
test('only allowlisted cookie assertions authenticate: no cookie or a non-session value returns 401', async () => {
  for (const p of ['/me', '/admin/workers', '/admin/audit'])
    await request(fx.app)
      .get(path + p)
      .expect(401);
  await request(fx.app).get(`${path}/me`).set('Cookie', 'zylo_session=not-a-session').expect(401);
});
test('profile updates are scoped to the authenticated worker, cannot change role or another account', async () => {
  const a = await fx.makeUser(),
    b = await fx.makeUser();
  const r = await a.agent.patch(`${path}/me/profile`).send(profile).expect(200);
  assert.equal(r.body.data.id, a.user.id);
  assert.deepEqual(r.body.data.profile, profile);
  assert.equal((await b.agent.get(`${path}/me`).expect(200)).body.data.profile, null);
  for (const extra of [{ userId: b.user.id }, { role: 'admin' }, { city: 'Not covered' }])
    await a.agent
      .patch(`${path}/me/profile`)
      .send({ ...profile, ...extra })
      .expect(400);
  assert.equal(await Audit.countDocuments({ entityId: a.user.id, action: 'profile.updated' }), 1);
});
test('worker cannot use admin HTTP or service functions, including audit', async () => {
  const w = await fx.makeUser();
  await w.agent.get(`${path}/admin/workers`).expect(403);
  await w.agent.get(`${path}/admin/audit`).expect(403);
  await w.agent
    .patch(`${path}/admin/workers/${w.user.id}/status`)
    .send({ disabled: true })
    .expect(403);
  for (const fn of [
    () => listWorkers(w.user, {}),
    () => listAudit(w.user, {}),
    () => changeWorkerStatus(w.user, w.user.id, true),
  ])
    await assert.rejects(fn, (e) => e.status === 403);
});
test('admin lists scoped pages, disables worker, revokes existing sessions, and writes one audit per actual status transition', async () => {
  const a = await fx.makeUser({ role: 'admin' }),
    w = await fx.makeUser({ profile });
  let r = await a.agent
    .get(`${path}/admin/workers`)
    .query({ email: w.email, city: profile.city, sort: 'email', limit: 1 })
    .expect(200);
  assert.equal(r.body.meta.total, 1);
  assert.equal(r.body.meta.limit, 1);
  assert.equal(r.body.data[0].id, w.user.id);
  await a.agent.get(`${path}/admin/workers`).query({ limit: 101 }).expect(400);
  await a.agent.get(`${path}/admin/workers`).query({ sort: 'unsupported' }).expect(400);
  await a.agent.patch(`${path}/admin/workers/bad/status`).send({ disabled: true }).expect(400);
  await a.agent
    .patch(`${path}/admin/workers/${a.user.id}/status`)
    .send({ disabled: true })
    .expect(404);
  for (const disabled of [true, true])
    await a.agent.patch(`${path}/admin/workers/${w.user.id}/status`).send({ disabled }).expect(200);
  await w.agent.get(`${path}/me`).expect(401);
  r = await a.agent
    .get(`${path}/admin/audit`)
    .query({ action: 'worker.disabled', entityId: w.user.id })
    .expect(200);
  assert.equal(r.body.meta.total, 1);
  assert.equal(r.body.data[0].actorId, a.user.id);
  await a.agent
    .patch(`${path}/admin/workers/${w.user.id}/status`)
    .send({ disabled: false })
    .expect(200);
  await w.agent.get(`${path}/me`).expect(401);
  await w.agent
    .post(`${path}/auth/login`)
    .send({ email: w.email, password: w.password })
    .expect(200);
  await w.agent.get(`${path}/me`).expect(200);
});
test('logout expires the cookie and revokes copies from all previously signed-in sessions', async () => {
  const w = await fx.makeUser();
  const r = await request(fx.app)
    .post(`${path}/auth/login`)
    .send({ email: w.email, password: w.password })
    .expect(200);
  const old = cookie(r);
  const c = jwt.decode(old.slice('zylo_session='.length));
  assert.equal(c.exp - c.iat, 900);
  assert.equal(c.role, undefined);
  const out = await w.agent.post(`${path}/auth/logout`).expect(200);
  assert.match(out.headers['set-cookie'][0], /Expires=Thu, 01 Jan 1970/);
  await request(fx.app).get(`${path}/me`).set('Cookie', old).expect(401);
});
test('fresh DB role takes precedence over a previously issued session', async () => {
  const a = await fx.makeUser({ role: 'admin' });
  await a.agent.get(`${path}/admin/workers`).expect(200);
  await User.updateOne({ _id: a.user._id }, { $set: { role: 'worker' } });
  await a.agent.get(`${path}/admin/workers`).expect(403);
});
test('auth throttling returns a safe 429 at its stricter limit', async () => {
  const isolated = createApp(fx.config, { logger: () => {} });
  for (let i = 0; i < 30; i++)
    await request(isolated).post(`${path}/auth/login`).send({}).expect(400);
  const r = await request(isolated).post(`${path}/auth/login`).send({}).expect(429);
  assert.equal(r.body.error.code, 'AUTH_RATE_LIMITED');
});
