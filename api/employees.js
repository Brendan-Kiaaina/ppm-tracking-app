// GET /api/employees
// Returns employees for the "Employee" drop-down (ID, name and role only).
import { listEmployees } from './_lib/tracking.js';
import { sendOk, sendError, requireMethod } from './_lib/http.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return;
  try {
    sendOk(res, { employees: await listEmployees() });
  } catch (err) {
    sendError(res, err);
  }
}
