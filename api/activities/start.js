// POST /api/activities/start
// Body: { "itemKey": "PI3-201-01", "employeeId": "E101", "routingStepId": 10 }
// Checks the business rules and, if allowed, inserts a new row in ppm.operation_activity.
import { startOperation } from '../_lib/tracking.js';
import { sendOk, sendError, requireMethod, readBody } from '../_lib/http.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return;
  try {
    const body = readBody(req);
    const result = await startOperation({
      itemKey: body.itemKey,
      employeeId: body.employeeId,
      routingStepId: body.routingStepId,
    });
    sendOk(res, result);
  } catch (err) {
    sendError(res, err);
  }
}
