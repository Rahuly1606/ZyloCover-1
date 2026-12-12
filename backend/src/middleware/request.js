import { ApiError } from '../utils/api.js';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function originGuard(origins) {
  const allowed = new Set(origins);
  return (req, _res, next) => {
    const origin = req.get('origin');
    const crossSiteWrite =
      req.get('sec-fetch-site') === 'cross-site' && !safeMethods.has(req.method);
    if ((origin && !allowed.has(origin)) || (crossSiteWrite && !allowed.has(origin))) {
      return next(new ApiError(403, 'ORIGIN_FORBIDDEN', 'This browser origin is not allowed.'));
    }
    return next();
  };
}

// Reject operator/path keys rather than silently stripping or reinterpreting them.
export function guardKeys(req, _res, next) {
  const pending = [req.body, req.query];
  while (pending.length) {
    const object = pending.pop();
    if (!object || typeof object !== 'object') continue;
    for (const [key, value] of Object.entries(object)) {
      if (key.includes('$') || key.includes('.') || forbiddenKeys.has(key)) {
        return next(new ApiError(400, 'INVALID_FIELD', 'An input field name is not allowed.'));
      }
      if (value !== null && typeof value === 'object') pending.push(value);
    }
  }
  return next();
}
