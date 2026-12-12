import { ZodError } from 'zod';
import { ApiError, fail } from '../utils/api.js';

export function notFound(_req, _res, next) {
  next(new ApiError(404, 'NOT_FOUND', 'No endpoint matches this request.'));
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof ApiError) return fail(req, res, err);
  if (err instanceof ZodError) {
    return fail(
      req,
      res,
      new ApiError(
        400,
        'INVALID_INPUT',
        'Check the highlighted fields.',
        err.issues.map((i) => ({ field: i.path.join('.'), code: i.code })),
      ),
    );
  }
  if (err.type === 'entity.too.large')
    return fail(req, res, new ApiError(413, 'TOO_LARGE', 'Request body is too large.'));
  if (err.type === 'entity.parse.failed')
    return fail(req, res, new ApiError(400, 'INVALID_JSON', 'Send a valid JSON request body.'));
  if (err.code === 11000)
    return fail(req, res, new ApiError(409, 'CONFLICT', 'A record already exists.'));
  if (err.name === 'ValidationError' || err.name === 'CastError')
    return fail(req, res, new ApiError(400, 'INVALID_INPUT', 'A field is not valid.'));
  if (
    /^(?:MongooseServerSelection|Mongo(?:ServerSelection|Network|OperationTimeout))/.test(
      err.name,
    ) ||
    err.name === 'MongoNotConnectedError' ||
    (err.name === 'MongooseError' && /buffering timed out/i.test(err.message))
  ) {
    return fail(
      req,
      res,
      new ApiError(503, 'DB_UNAVAILABLE', 'The database is temporarily unavailable.'),
    );
  }
  return fail(req, res, new ApiError(500, 'INTERNAL_ERROR', 'The request could not be completed.'));
}
