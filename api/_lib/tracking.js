// Business logic for production item tracking.
// Tables used (schema "ppm", consolidated PPM ERD):
//   production_item, production_order, routing, routing_step, operation, item, item_type,
//   employee, operation_activity, inspection, inspection_defect, defect_code
import { query, withTransaction } from './db.js';
import { AppError } from './http.js';

// ---- Business rule settings ---------------------------------------------------
// BR-1: work may only be recorded against orders in these statuses.
export const WORKABLE_ORDER_STATUSES = ['Released', 'In Progress'];
// BR-6: roles allowed to start or finish production operations.
export const PRODUCTION_ROLES = ['Production Worker', 'Production Supervisor'];
const SUPERVISOR_ROLE = 'Production Supervisor';

// Activity status values written by this app (operation_activity.activity_status).
const IN_PROGRESS = 'In Progress';
const COMPLETED = 'Completed';

// Current time in UTC, matching the "timestamp without time zone" columns.
const NOW_UTC = "(now() at time zone 'UTC')";

// ---- Input validation -------------------------------------------------------------
// The operator may type the numeric Production Item ID (e.g. 3) or scan/type the
// barcode (e.g. PI3-201-03).
export function parseItemKey(raw) {
  const value = String(raw ?? '').trim();
  if (value === '') {
    throw new AppError(400, 'ITEM_ID_REQUIRED', 'Enter a Production Item ID or scan the item barcode.');
  }
  if (value.length > 40 || !/^[A-Za-z0-9-]+$/.test(value)) {
    throw new AppError(400, 'ITEM_ID_INVALID', 'The Production Item ID can only contain letters, numbers and hyphens (for example PI3-201-01).');
  }
  return /^\d+$/.test(value) ? { kind: 'id', value: Number(value) } : { kind: 'barcode', value: value.toUpperCase() };
}

function parseEmployeeId(raw) {
  const value = String(raw ?? '').trim();
  if (value === '') throw new AppError(400, 'EMPLOYEE_REQUIRED', 'Select the employee who is doing the work.');
  if (value.length > 20) throw new AppError(400, 'EMPLOYEE_INVALID', 'The employee ID is not valid.');
  return value;
}

// ---- Reading data --------------------------------------------------------------------
async function findItem(db, key, { lock = false } = {}) {
  const where = key.kind === 'id' ? 'pi.production_item_id = $1' : 'upper(pi.barcode) = $1';
  const { rows } = await db.query(
    `select pi.production_item_id, pi.barcode, pi.production_order_id,
            po.order_status, po.quantity_planned, po.release_date, po.routing_id,
            r.revision_no, r.routing_status,
            i.item_id, i.item_code, i.item_name, it.type_name as item_type
       from ppm.production_item pi
       join ppm.production_order po on po.production_order_id = pi.production_order_id
       join ppm.routing r           on r.routing_id = po.routing_id
       join ppm.item i              on i.item_id = r.item_id
       join ppm.item_type it        on it.item_type_id = i.item_type_id
      where ${where}
      ${lock ? 'for update of pi' : ''}`,
    [key.value]
  );
  if (rows.length === 0) {
    const shown = key.kind === 'id' ? `ID ${key.value}` : key.value;
    throw new AppError(404, 'ITEM_NOT_FOUND', `No production item found for "${shown}". Check the ID or scan the barcode again.`);
  }
  return rows[0];
}

async function loadSteps(db, routingId) {
  const { rows } = await db.query(
    `select rs.routing_step_id, rs.sequence_no, rs.requires_inspection,
            o.operation_id, o.operation_name
       from ppm.routing_step rs
       join ppm.operation o on o.operation_id = rs.operation_id
      where rs.routing_id = $1
      order by rs.sequence_no`,
    [routingId]
  );
  return rows;
}

async function loadActivities(db, productionItemId) {
  const { rows } = await db.query(
    `select a.activity_id, a.routing_step_id, a.attempt_no, a.start_time, a.end_time,
            a.activity_status, a.employee_id, e.employee_name,
            ins.inspection_id, ins.result as inspection_result, ins.inspection_time,
            ie.employee_name as inspector_name,
            (select string_agg(d.defect_code || ' ' || dc.description, ', ' order by d.defect_code)
               from ppm.inspection_defect d
               join ppm.defect_code dc on dc.defect_code = d.defect_code
              where d.inspection_id = ins.inspection_id) as defects
       from ppm.operation_activity a
       join ppm.employee e on e.employee_id = a.employee_id
       left join lateral (
             select i.* from ppm.inspection i
              where i.activity_id = a.activity_id
              order by i.inspection_time desc, i.inspection_id desc
              limit 1) ins on true
       left join ppm.employee ie on ie.employee_id = ins.inspector_id
      where a.production_item_id = $1
      order by a.start_time desc, a.activity_id desc`,
    [productionItemId]
  );
  return rows;
}

async function findEmployee(db, employeeId) {
  const { rows } = await db.query(
    'select employee_id, employee_name, role from ppm.employee where employee_id = $1',
    [employeeId]
  );
  if (rows.length === 0) throw new AppError(404, 'EMPLOYEE_NOT_FOUND', `Employee "${employeeId}" was not found.`);
  return rows[0];
}

export async function listEmployees() {
  const { rows } = await query('select employee_id, employee_name, role from ppm.employee order by employee_name');
  return rows;
}

// ---- Derived values (not stored; calculated from the records) --------------------------
// Step status comes from the latest attempt for that step and its inspection result.
function stepStatus(step, latest) {
  if (!latest) return 'Not Started';
  if (latest.activity_status === IN_PROGRESS) return 'In Progress';
  if (latest.activity_status !== COMPLETED) return latest.activity_status; // any other recorded status
  if (!step.requires_inspection) return 'Completed';
  if (!latest.inspection_result) return 'Awaiting Inspection';
  return latest.inspection_result === 'Pass' ? 'Passed Inspection' : 'Failed Inspection';
}

const DONE = new Set(['Completed', 'Passed Inspection']);

function fmtStep(step) {
  return `Operation ${step.sequence_no} (${step.operation_name})`;
}

export function computeProgress(item, steps, activities) {
  const stepsOut = steps.map((step) => {
    const attempts = activities
      .filter((a) => a.routing_step_id === step.routing_step_id)
      .sort((x, y) => y.attempt_no - x.attempt_no);
    const latest = attempts[0] || null;
    return { ...step, attempts: attempts.length, latest_activity_id: latest ? latest.activity_id : null, status: stepStatus(step, latest) };
  });

  const doneCount = stepsOut.filter((s) => DONE.has(s.status)).length;
  const current = stepsOut.find((s) => !DONE.has(s.status)) || null; // next step in sequence that is not done
  const open = activities.find((a) => a.activity_status === IN_PROGRESS) || null;
  const openStep = open ? stepsOut.find((s) => s.routing_step_id === open.routing_step_id) : null;

  // Eligibility to START the next operation (business rules BR-1 .. BR-5).
  let canStart = false;
  let reason = '';
  let itemStatus = '';
  if (!current) {
    reason = 'All operations for this item are complete.';
    itemStatus = 'All operations complete';
  } else if (!WORKABLE_ORDER_STATUSES.includes(item.order_status)) {                       // BR-1
    reason = `Production order ${item.production_order_id} is "${item.order_status}". Work can only be recorded after the order has been released.`;
    itemStatus = `Not released (order ${item.order_status})`;
  } else if (open) {                                                                         // BR-2
    reason = `${fmtStep(openStep)} is already in progress (started by ${open.employee_name}). It must be finished before another operation can start.`;
    itemStatus = `In progress: ${fmtStep(openStep)}`;
  } else if (current.status === 'Awaiting Inspection') {                                    // BR-4
    reason = `${fmtStep(current)} is complete but requires inspection. The item cannot move to the next operation until a quality inspector records a Pass.`;
    itemStatus = `Awaiting inspection: ${fmtStep(current)}`;
  } else if (current.status === 'Failed Inspection') {                                      // BR-5
    reason = `${fmtStep(current)} failed inspection. A supervisor must authorize rework before work can continue.`;
    itemStatus = `On hold: failed inspection at ${fmtStep(current)}`;
  } else if (current.status === 'Not Started') {                                           // BR-3 (sequence)
    canStart = true;
    itemStatus = `Ready: next is ${fmtStep(current)}`;
  } else {
    reason = `${fmtStep(current)} has status "${current.status}" and cannot be started.`;
    itemStatus = current.status;
  }

  return {
    steps: stepsOut,
    currentStep: current,
    openActivity: open ? { ...open, sequence_no: openStep.sequence_no, operation_name: openStep.operation_name, requires_inspection: openStep.requires_inspection } : null,
    progress: { done: doneCount, total: stepsOut.length },
    itemStatus,
    eligibility: { canStart, reason },
  };
}

function shapeHistory(activities, steps) {
  const byId = new Map(steps.map((s) => [s.routing_step_id, s]));
  return activities.map((a) => ({
    activity_id: a.activity_id,
    sequence_no: byId.get(a.routing_step_id)?.sequence_no,
    operation_name: byId.get(a.routing_step_id)?.operation_name,
    attempt_no: a.attempt_no,
    employee_id: a.employee_id,
    employee_name: a.employee_name,
    start_time: a.start_time,
    end_time: a.end_time,
    activity_status: a.activity_status,
    inspection_result: a.inspection_result,
    inspection_time: a.inspection_time,
    inspector_name: a.inspector_name,
    defects: a.defects,
  }));
}

async function buildItemView(db, item) {
  const steps = await loadSteps(db, item.routing_id);
  const activities = await loadActivities(db, item.production_item_id);
  const progress = computeProgress(item, steps, activities);
  return { item, ...progress, history: shapeHistory(activities, steps) };
}

// ---- Use cases ------------------------------------------------------------------------
// Look up an item and everything the screen needs.
export async function getItemView(rawKey) {
  const key = parseItemKey(rawKey);
  const db = { query };
  const item = await findItem(db, key);
  return buildItemView(db, item);
}

// Start the next eligible operation for an item (creates an operation_activity row).
export async function startOperation({ itemKey, employeeId, routingStepId }) {
  const key = parseItemKey(itemKey);
  const empId = parseEmployeeId(employeeId);

  return withTransaction(async (client) => {
    // Lock the item row so two people cannot start work on the same item at the same moment.
    const item = await findItem(client, key, { lock: true });

    const employee = await findEmployee(client, empId);
    if (!PRODUCTION_ROLES.includes(employee.role)) {                                         // BR-6
      throw new AppError(403, 'ROLE_NOT_ALLOWED', `${employee.employee_name} is a ${employee.role}. Only production workers or supervisors can start production operations.`);
    }

    const view = await buildItemView(client, item);
    if (!view.eligibility.canStart) {
      throw new AppError(409, 'NOT_ELIGIBLE', view.eligibility.reason);
    }
    const step = view.currentStep;
    // The screen sends the step it showed. If the item changed in the meantime, refuse (BR-3).
    if (routingStepId != null && Number(routingStepId) !== step.routing_step_id) {
      throw new AppError(409, 'OUT_OF_SEQUENCE', `Only the next operation in sequence can be started, which is ${fmtStep(step)}. Look up the item again to refresh the screen.`);
    }

    const attemptNo = step.attempts + 1; // first attempt = 1 (repeat attempts need rework authorization)
    const { rows } = await client.query(
      `insert into ppm.operation_activity
              (production_item_id, routing_step_id, employee_id, attempt_no, start_time, activity_status)
       values ($1, $2, $3, $4, ${NOW_UTC}, $5)
       returning activity_id, start_time, attempt_no, activity_status`,
      [item.production_item_id, step.routing_step_id, employee.employee_id, attemptNo, IN_PROGRESS]
    );

    // First work on a released order moves the order to "In Progress".
    let orderStatusChanged = false;
    if (item.order_status === 'Released') {
      await client.query(
        `update ppm.production_order set order_status = 'In Progress'
          where production_order_id = $1 and order_status = 'Released'`,
        [item.production_order_id]
      );
      orderStatusChanged = true;
    }

    return {
      message: `${fmtStep(step)} started for item ${item.barcode} by ${employee.employee_name}.`,
      activity: { ...rows[0], routing_step_id: step.routing_step_id, sequence_no: step.sequence_no, operation_name: step.operation_name },
      orderStatusChanged,
    };
  });
}

// Finish an operation that is in progress (updates the operation_activity row).
export async function finishOperation({ activityId, employeeId }) {
  const id = Number(activityId);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'ACTIVITY_INVALID', 'The activity to finish is not valid. Look up the item again.');
  const empId = parseEmployeeId(employeeId);

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `select a.activity_id, a.activity_status, a.employee_id, a.start_time,
              e.employee_name as started_by,
              rs.sequence_no, rs.requires_inspection, o.operation_name, pi.barcode
         from ppm.operation_activity a
         join ppm.employee e         on e.employee_id = a.employee_id
         join ppm.routing_step rs    on rs.routing_step_id = a.routing_step_id
         join ppm.operation o        on o.operation_id = rs.operation_id
         join ppm.production_item pi on pi.production_item_id = a.production_item_id
        where a.activity_id = $1
        for update of a`,
      [id]
    );
    if (rows.length === 0) throw new AppError(404, 'ACTIVITY_NOT_FOUND', 'That operation record was not found. Look up the item again.');
    const act = rows[0];
    if (act.activity_status !== IN_PROGRESS) {
      throw new AppError(409, 'ALREADY_FINISHED', `Operation ${act.sequence_no} (${act.operation_name}) is already "${act.activity_status}".`);
    }

    const employee = await findEmployee(client, empId);
    // BR-7: only the person who started it, or a supervisor (e.g. after a hand-off), may finish it.
    if (employee.employee_id !== act.employee_id && employee.role !== SUPERVISOR_ROLE) {
      throw new AppError(403, 'NOT_ASSIGNED', `This operation was started by ${act.started_by}. Only that person or a production supervisor can finish it.`);
    }

    const upd = await client.query(
      `update ppm.operation_activity
          set end_time = ${NOW_UTC}, activity_status = $2
        where activity_id = $1 and activity_status = $3
        returning activity_id, start_time, end_time, activity_status`,
      [id, COMPLETED, IN_PROGRESS]
    );

    const next = act.requires_inspection
      ? 'This operation requires inspection, so the item now waits for a quality inspector.'
      : 'The item is ready for its next operation.';
    return {
      message: `Operation ${act.sequence_no} (${act.operation_name}) finished for item ${act.barcode}. ${next}`,
      activity: upd.rows[0],
    };
  });
}
