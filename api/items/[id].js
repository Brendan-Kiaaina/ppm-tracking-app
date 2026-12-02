// GET /api/items/{id}
// Returns one production item (looked up by numeric ID or barcode), its routing steps
// with derived statuses, whether the next operation may start, and its activity history.
import { getItemView } from '../_lib/tracking.js';
import { sendOk, sendError, requireMethod } from '../_lib/http.js';

export default async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return;
  try {
    const view = await getItemView(req.query.id);
    sendOk(res, view);
  } catch (err) {
    sendError(res, err);
  }
}
