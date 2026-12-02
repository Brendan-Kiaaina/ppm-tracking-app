// Small helpers shared by the API functions: consistent JSON responses and errors.

// An error the user should see (bad input, business rule, not found).
export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status; // HTTP status code: 400, 403, 404, 409 ...
    this.code = code;     // short machine-readable code, e.g. ORDER_NOT_RELEASED
  }
}

export function sendOk(res, body) {
  res.status(200).json({ ok: true, ...body });
}

export function sendError(res, err) {
  if (err instanceof AppError) {
    res.status(err.status).json({ ok: false, error: { code: err.code, message: err.message } });
    return;
  }
  // The database refused the change because the same record already exists
  // (e.g. UNIQUE (production_item_id, routing_step_id, attempt_no)).
  if (err && err.code === '23505') {
    res.status(409).json({ ok: false, error: { code: 'DUPLICATE', message: 'This operation has already been recorded for this item. Look up the item again to see its current status.' } });
    return;
  }
  // Anything else: log the details on the server only; show a generic message.
  console.error('Unexpected server error:', err);
  res.status(500).json({ ok: false, error: { code: 'SERVER_ERROR', message: 'The system could not complete the request. Please try again; if it keeps happening, contact the supervisor.' } });
}

export function requireMethod(req, res, method) {
  if (req.method !== method) {
    res.setHeader('Allow', method);
    res.status(405).json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: `Use ${method} for this endpoint.` } });
    return false;
  }
  return true;
}

// Vercel parses JSON request bodies into req.body; accept a string too, just in case.
export function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { throw new AppError(400, 'BAD_JSON', 'The request was not valid JSON.'); }
  }
  return req.body;
}
