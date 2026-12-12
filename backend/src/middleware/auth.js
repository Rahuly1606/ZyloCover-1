import { ApiError } from '../utils/api.js';
import { authenticate, SESSION_SECONDS } from '../services/accounts.js';

const cookieName = 'zylo_session';
function options(config) {
  return {
    httpOnly: true,
    secure: config.nodeEnv === 'production',
    sameSite: 'strict',
    path: '/api/v1',
  };
}
export function setSessionCookie(res, token, config) {
  res.cookie(cookieName, token, { ...options(config), maxAge: SESSION_SECONDS * 1000 });
}
export function clearSessionCookie(res, config) {
  res.clearCookie(cookieName, options(config));
}
export function requireSession(config) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    const cookies = (req.get('cookie') || '')
      .split(';')
      .map((c) => c.trim())
      .filter((c) => c.startsWith(`${cookieName}=`));
    if (cookies.length !== 1)
      throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
    req.user = await authenticate(cookies[0].slice(cookieName.length + 1), config);
    next();
  };
}
export function requireRole(role) {
  return (req, _res, next) => {
    if (!req.user || req.user.disabled || req.user.role !== role)
      throw new ApiError(
        403,
        'FORBIDDEN',
        role === 'admin' ? 'Administrator access required.' : 'Worker access required.',
      );
    next();
  };
}
export function requireJson(req, _res, next) {
  if (!req.is('application/json'))
    throw new ApiError(415, 'JSON_REQUIRED', 'Send application/json.');
  next();
}
