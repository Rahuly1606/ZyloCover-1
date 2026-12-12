import { ApiError, ok } from '../utils/api.js';

export function healthController(probe) {
  return async (req, res) => {
    if (Object.keys(req.query).length)
      throw new ApiError(400, 'INVALID_INPUT', 'Health does not accept filters.');
    let ready = false;
    try {
      ready = await probe();
    } catch {
      // Readiness is intentionally independent of AI. Do not return driver details.
    }
    res.set('Cache-Control', 'no-store');
    if (!ready) throw new ApiError(503, 'DB_UNAVAILABLE', 'A writable database is not available.');
    return ok(req, res, { status: 'ready', database: 'ready', simulated: true });
  };
}
