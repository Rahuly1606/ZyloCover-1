export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function ok(req, res, data, status = 200, meta = {}) {
  return res
    .status(status)
    .json({ success: true, data, error: null, meta: { ...meta, requestId: req.id } });
}

export function fail(req, res, error) {
  return res.status(error.status).json({
    success: false,
    data: null,
    error: { code: error.code, message: error.message, details: error.details },
    meta: { requestId: req.id },
  });
}
