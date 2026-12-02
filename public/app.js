// PPM Item Tracker — browser code (frontend).
// Holds the application state, calls the API, and updates the screen.
// It never talks to the database directly; all data goes through /api/... on the server.

const state = {
  itemKey: '',      // what the operator looked up (ID or barcode)
  view: null,       // last response from GET /api/items/{id}
  employees: [],    // for the Employee drop-down
};

const $ = (id) => document.getElementById(id);
const fmtTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const time = (iso) => (iso ? fmtTime.format(new Date(iso)) : '—');

// Build DOM elements safely (text is never inserted as HTML).
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

// Status -> badge with a symbol AND words (status is never shown by colour alone).
const STATUS_BADGES = {
  'Completed':           { tone: 'ok',   symbol: '✔' },
  'Passed Inspection':   { tone: 'ok',   symbol: '✔' },
  'In Progress':         { tone: 'info', symbol: '▶' },
  'Awaiting Inspection': { tone: 'warn', symbol: '⏳' },
  'Failed Inspection':   { tone: 'bad',  symbol: '✖' },
  'Not Started':         { tone: 'idle', symbol: '○' },
};
function badge(status) {
  const b = STATUS_BADGES[status] || { tone: 'idle', symbol: '•' };
  return el('span', { class: 'badge', 'data-tone': b.tone }, el('span', { 'aria-hidden': 'true', text: b.symbol }), status);
}

// ---- Messages ----------------------------------------------------------------------
// Both message regions stay in the page at all times (empty = invisible), so screen
// readers reliably announce new text placed in them (WCAG 4.1.3 Status Messages).
function showSuccess(text) {
  $('error-msg').replaceChildren();
  $('status-msg').replaceChildren(el('strong', { text: 'Saved. ' }), text);
}
function showError(text) {
  $('status-msg').replaceChildren();
  $('error-msg').replaceChildren(el('strong', { text: 'Not saved. ' }), text);
}
function showLookupError(text) {
  $('status-msg').replaceChildren();
  $('error-msg').replaceChildren(el('strong', { text: 'Item not shown. ' }), text);
}
function clearMessages() { $('status-msg').replaceChildren(); $('error-msg').replaceChildren(); }

// Mark a field as invalid and link it to the error text (WCAG 3.3.1 / 1.3.1).
function markInvalid(field, hintId) {
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', hintId ? `${hintId} error-msg` : 'error-msg');
}
function markValid(field, hintId) {
  field.removeAttribute('aria-invalid');
  if (hintId) field.setAttribute('aria-describedby', hintId); else field.removeAttribute('aria-describedby');
}

// ---- API calls ----------------------------------------------------------------------
async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
  } catch {
    throw new Error('The server could not be reached. Check the network connection and try again.');
  }
  let data;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok || !data || !data.ok) {
    throw new Error(data?.error?.message || `The request failed (HTTP ${res.status}).`);
  }
  return data;
}

async function loadEmployees() {
  try {
    const data = await api('/api/employees');
    state.employees = data.employees;
  } catch (err) {
    showError(`Employee list could not be loaded: ${err.message}`);
  }
}

// ---- Look up an item ------------------------------------------------------------------
const ITEM_KEY_PATTERN = /^[A-Za-z0-9-]{1,40}$/;

async function lookUp(itemKey, { focusResults = true } = {}) {
  const input = $('item-key');
  const value = itemKey.trim();
  if (!value || !ITEM_KEY_PATTERN.test(value)) {
    markInvalid(input, 'item-key-hint');
    showLookupError(value ? 'The Production Item ID can only contain letters, numbers and hyphens (for example PI3-201-01).'
                          : 'Enter a Production Item ID or scan the item barcode.');
    input.focus();
    return false;
  }
  markValid(input, 'item-key-hint');
  const btn = $('lookup-btn');
  btn.disabled = true;
  try {
    const data = await api(`/api/items/${encodeURIComponent(value)}`);
    state.itemKey = value;
    state.view = data;
    render();
    $('results').hidden = false;
    if (focusResults) $('details-heading').focus();
    return true;
  } catch (err) {
    state.view = null;
    $('results').hidden = true;
    document.title = 'PPM Item Tracker';
    markInvalid(input, 'item-key-hint');
    showLookupError(err.message);
    input.focus();
    return false;
  } finally {
    btn.disabled = false;
  }
}

// ---- Rendering ----------------------------------------------------------------------
function render() {
  const v = state.view;
  const it = v.item;
  // Page title says which item is shown (WCAG 2.4.2 Page Titled)
  document.title = `${it.barcode} – PPM Item Tracker`;

  // Item details (database fields + derived fields)
  const rows = [
    ['Production Item ID', String(it.production_item_id)],
    ['Barcode', el('span', { class: 'mono', text: it.barcode })],
    ['Product', `${it.item_code} – ${it.item_name}`],
    ['Item type', it.item_type],
    ['Production order', `${it.production_order_id} (planned qty ${it.quantity_planned})`],
    ['Order status', it.order_status],
    ['Routing revision', `Rev ${it.revision_no} (${it.routing_status})`],
    ['Current status', el('strong', { text: v.itemStatus })],
    ['Progress', `${v.progress.done} of ${v.progress.total} operations complete`],
  ];
  $('item-details').replaceChildren(...rows.flatMap(([k, val]) => [el('dt', { text: k }), el('dd', {}, val)]));

  // Operations table
  const currentId = v.currentStep?.routing_step_id;
  $('ops-body').replaceChildren(...v.steps.map((s) => {
    const isCurrent = s.routing_step_id === currentId;
    return el('tr', { class: isCurrent ? 'is-current' : null, 'aria-current': isCurrent ? 'step' : null },
      el('td', { text: String(s.sequence_no) }),
      el('td', {}, `${s.operation_id} – ${s.operation_name}`, isCurrent ? el('span', { class: 'current-tag' }, el('span', { 'aria-hidden': 'true', text: '← ' }), 'current step') : null),
      el('td', { text: s.requires_inspection ? 'Yes' : 'No' }),
      el('td', {}, badge(s.status)),
    );
  }));

  // History table
  $('history-empty').hidden = v.history.length > 0;
  $('history-table').hidden = v.history.length === 0;
  $('history-body').replaceChildren(...v.history.map((h) => el('tr', {},
    el('td', { text: time(h.start_time) }),
    el('td', { text: time(h.end_time) }),
    el('td', { text: `${h.sequence_no} – ${h.operation_name}` }),
    el('td', { text: String(h.attempt_no) }),
    el('td', { text: `${h.employee_name} (${h.employee_id})` }),
    el('td', {}, badge(h.activity_status)),
    el('td', { text: h.inspection_result
      ? `${h.inspection_result} – ${h.inspector_name}, ${time(h.inspection_time)}${h.defects ? ` (defect: ${h.defects})` : ''}`
      : '—' }),
  )));

  renderWorkPanel();
}

function employeeSelect(id) {
  let remembered = '';
  try { remembered = localStorage.getItem('ppm-employee') || ''; } catch { /* storage unavailable */ }
  const select = el('select', { id, name: 'employeeId', required: true },
    el('option', { value: '', text: 'Select employee…' }),
    ...state.employees.map((e) => el('option', { value: e.employee_id, text: `${e.employee_name} (${e.employee_id}) – ${e.role}` })));
  if (state.employees.some((e) => e.employee_id === remembered)) select.value = remembered;
  return select;
}

function renderWorkPanel() {
  const v = state.view;
  const panel = $('work-panel');

  // An operation is in progress -> offer Finish
  if (v.openActivity) {
    const a = v.openActivity;
    const form = el('form', { class: 'work-form', id: 'finish-form', novalidate: true },
      el('p', { class: 'next-op' },
        el('span', { text: 'In progress:' }),
        el('strong', { text: `Operation ${a.sequence_no} – ${a.operation_name}` }),
        el('span', { text: `Started by ${a.employee_name} at ${time(a.start_time)}` })),
      el('label', { for: 'finish-employee', text: 'Employee finishing the operation' }),
      employeeSelect('finish-employee'),
      el('button', { type: 'submit', class: 'btn btn-success', text: `Finish operation ${a.sequence_no}` }));
    form.addEventListener('submit', (e) => { e.preventDefault(); finish(a.activity_id, $('finish-employee')); });
    panel.replaceChildren(form);
    return;
  }

  // Next operation may start -> offer Start
  if (v.eligibility.canStart) {
    const s = v.currentStep;
    const form = el('form', { class: 'work-form', id: 'start-form', novalidate: true },
      el('p', { class: 'next-op' },
        el('span', { text: 'Next operation:' }),
        el('strong', { text: `Operation ${s.sequence_no} – ${s.operation_name}` }),
        el('span', { text: s.requires_inspection ? 'Inspection is required after this operation.' : 'No inspection required after this operation.' })),
      el('label', { for: 'start-employee', text: 'Employee starting the operation' }),
      employeeSelect('start-employee'),
      el('button', { type: 'submit', class: 'btn btn-primary', text: `Start operation ${s.sequence_no}` }));
    form.addEventListener('submit', (e) => { e.preventDefault(); start(s.routing_step_id, $('start-employee')); });
    panel.replaceChildren(form);
    return;
  }

  // Not allowed -> explain why (business rule)
  panel.replaceChildren(
    el('p', { class: 'notice', id: 'not-eligible' }, el('strong', { text: 'Work cannot be started: ' }), v.eligibility.reason));
}

// ---- Transactions ---------------------------------------------------------------------
function checkEmployee(select) {
  if (!select.value) {
    markInvalid(select);
    showError('Select the employee who is doing the work.');
    select.focus();
    return false;
  }
  markValid(select);
  try { localStorage.setItem('ppm-employee', select.value); } catch { /* storage unavailable */ }
  return true;
}

async function start(routingStepId, select) {
  clearMessages();
  if (!checkEmployee(select)) return;
  const btn = select.form.querySelector('button');
  btn.disabled = true;
  try {
    const data = await api('/api/activities/start', {
      method: 'POST',
      body: JSON.stringify({ itemKey: state.itemKey, employeeId: select.value, routingStepId }),
    });
    // Re-read the item from the database so the screen shows what was actually saved.
    await lookUp(state.itemKey, { focusResults: false });
    showSuccess(`${data.message} Activity #${data.activity.activity_id} recorded at ${time(data.activity.start_time)}.${data.orderStatusChanged ? ' Production order is now In Progress.' : ''}`);
    // The Start button was replaced, so move focus to the confirmation instead of
    // losing it to the top of the page (WCAG 2.4.3 Focus Order).
    $('status-msg').focus();
  } catch (err) {
    showError(err.message);
    btn.disabled = false;
  }
}

async function finish(activityId, select) {
  clearMessages();
  if (!checkEmployee(select)) return;
  const btn = select.form.querySelector('button');
  btn.disabled = true;
  try {
    const data = await api('/api/activities/finish', {
      method: 'POST',
      body: JSON.stringify({ activityId, employeeId: select.value }),
    });
    await lookUp(state.itemKey, { focusResults: false });
    showSuccess(`${data.message} Finished at ${time(data.activity.end_time)}.`);
    $('status-msg').focus();
  } catch (err) {
    showError(err.message);
    btn.disabled = false;
  }
}

// ---- Start-up -------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
  const employeesLoaded = loadEmployees();
  $('lookup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    clearMessages();
    employeesLoaded.then(() => lookUp($('item-key').value));
  });
  // Allow links such as /?item=PI3-201-01
  const fromUrl = new URLSearchParams(location.search).get('item');
  if (fromUrl) { await employeesLoaded; $('item-key').value = fromUrl; lookUp(fromUrl); }
});
