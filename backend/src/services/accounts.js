import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User, publicUser } from '../models/User.js';
import { Audit } from '../models/Audit.js';
import { appendAudit } from './audit.js';
import { ApiError } from '../utils/api.js';
import { databaseReady } from '../config/database.js';
function ensureStore() {
  if (!databaseReady())
    throw new ApiError(503, 'DB_UNAVAILABLE', 'The database is temporarily unavailable.');
}

export const BCRYPT_COST = 12;
export const SESSION_SECONDS = 15 * 60;
const audience = 'zylocover-browser';
const issuer = 'zylocover-api';
const dummyHash = bcrypt.hash(randomBytes(32).toString('hex'), BCRYPT_COST);
const unauthenticated = () => new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
const rejectedLogin = () =>
  new ApiError(401, 'INVALID_CREDENTIALS', 'The email or password was not accepted.');
const admin = (actor) => {
  if (actor?.role !== 'admin' || actor.disabled)
    throw new ApiError(403, 'FORBIDDEN', 'Administrator access required.');
};
export function issueToken(user, config) {
  return jwt.sign({ v: user.authVersion }, config.jwtSecret, {
    algorithm: 'HS256',
    issuer,
    audience,
    subject: String(user._id),
    jwtid: randomUUID(),
    expiresIn: SESSION_SECONDS,
  });
}
export async function authenticate(token, config) {
  let c;
  try {
    c = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      issuer,
      audience,
      maxAge: SESSION_SECONDS,
    });
  } catch {
    throw unauthenticated();
  }
  if (
    !c ||
    typeof c === 'string' ||
    typeof c.sub !== 'string' ||
    !/^[a-f\d]{24}$/i.test(c.sub) ||
    !Number.isSafeInteger(c.v)
  )
    throw unauthenticated();
  ensureStore();
  const user = await User.findOne({ _id: c.sub, authVersion: c.v, disabled: false });
  if (!user) throw unauthenticated();
  return user;
}
export async function register({ email, displayName, password }) {
  ensureStore();
  await Promise.all([User.init(), Audit.init()]);
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const uid = new mongoose.Types.ObjectId();
  return mongoose.connection.transaction(async (session) => {
    const user = new User({ _id: uid, email, displayName, passwordHash, role: 'worker' });
    await user.save({ session });
    await appendAudit(
      { actorId: uid, action: 'user.registered', entityType: 'user', entityId: uid },
      session,
    );
    return user;
  });
}
export async function login({ email, password }) {
  ensureStore();
  const user = await User.findOne({ email }).select('+passwordHash');
  const matches = await bcrypt.compare(password, user?.passwordHash ?? (await dummyHash));
  if (!matches || !user || user.disabled) throw rejectedLogin();
  return user;
}
export async function changePassword(actor, { current, replacement }) {
  const filter = { _id: actor._id, authVersion: actor.authVersion, disabled: false };
  const user = await User.findOne(filter).select('+passwordHash');
  if (!user || !(await bcrypt.compare(current, user.passwordHash)))
    throw new ApiError(403, 'PASSWORD_MISMATCH', 'Check your current password.');
  const passwordHash = await bcrypt.hash(replacement, BCRYPT_COST);
  await mongoose.connection.transaction(async (session) => {
    const changed = await User.updateOne(
      filter,
      { $set: { passwordHash }, $inc: { authVersion: 1 } },
      { session },
    );
    if (changed.modifiedCount !== 1) throw unauthenticated();
    await appendAudit(
      {
        actorId: actor._id,
        action: 'user.password_changed',
        entityType: 'user',
        entityId: actor._id,
      },
      session,
    );
  });
}
export async function revokeSessions(actor) {
  // A monotonic version invalidates all previous cookies, including other devices.
  await mongoose.connection.transaction(async (session) => {
    const result = await User.updateOne(
      { _id: actor._id, authVersion: actor.authVersion, disabled: false },
      { $inc: { authVersion: 1 } },
      { session },
    );
    if (result.modifiedCount === 1)
      await appendAudit(
        { actorId: actor._id, action: 'user.signed_out', entityType: 'user', entityId: actor._id },
        session,
      );
  });
}
export async function updateOwnProfile(actor, profile) {
  if (actor?.role !== 'worker' || actor.disabled)
    throw new ApiError(403, 'FORBIDDEN', 'Worker access required.');
  return mongoose.connection.transaction(async (session) => {
    const user = await User.findOneAndUpdate(
      { _id: actor._id, role: 'worker', disabled: false, authVersion: actor.authVersion },
      { $set: { profile } },
      { session, runValidators: true, returnDocument: 'after' },
    );
    if (!user) throw unauthenticated();
    await appendAudit(
      {
        actorId: actor._id,
        action: 'profile.updated',
        entityType: 'user',
        entityId: actor._id,
        details: { changed: ['profile'] },
      },
      session,
    );
    return user;
  });
}
export async function listWorkers(actor, { page, limit, sort, city, disabled, email }) {
  admin(actor);
  const filter = { role: 'worker' };
  if (city) filter['profile.city'] = city;
  if (disabled !== undefined) filter.disabled = disabled;
  if (email) filter.email = email;
  const sorts = {
    newest: { createdAt: -1, _id: -1 },
    oldest: { createdAt: 1, _id: 1 },
    name: { displayName: 1, _id: 1 },
    email: { email: 1, _id: 1 },
  };
  const [users, total] = await Promise.all([
    User.find(filter)
      .sort(sorts[sort])
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);
  return { data: users.map(publicUser), meta: { page, limit, total } };
}
export async function changeWorkerStatus(actor, targetId, disabled) {
  admin(actor);
  return mongoose.connection.transaction(async (session) => {
    const worker = await User.findOne({ _id: targetId, role: 'worker' }).session(session);
    if (!worker) throw new ApiError(404, 'NOT_FOUND', 'Worker not found.');
    if (worker.disabled === disabled) return worker;
    worker.disabled = disabled;
    worker.authVersion += 1;
    await worker.save({ session });
    await appendAudit(
      {
        actorId: actor._id,
        action: disabled ? 'worker.disabled' : 'worker.enabled',
        entityType: 'user',
        entityId: worker._id,
        details: { disabled },
      },
      session,
    );
    return worker;
  });
}
