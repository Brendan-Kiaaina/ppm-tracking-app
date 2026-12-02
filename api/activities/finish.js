// POST /api/activities/finish
// Body: { "activityId": 12, "employeeId": "E101" }
// Sets end_time and status "Completed" on an operation that is in progress.
import { finishOperation } from '../_lib/tracking.js';
import { sendOk, sendError, requireMethod, readBody } from '../_lib/http.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return;
  try {
    const body = readBody(req);
    const result = await finishOperation({ activityId: body.activityId, employeeId: body.employeeId });
    sendOk(res, result);
  } catch (err) {
    sendError(res, err);
  }
}
