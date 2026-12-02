-- =====================================================================
-- PPM Production Item Tracking — test data for the ppm schema (Supabase)
-- Run once in Supabase: SQL Editor -> paste -> Run.
-- Safe to run again: it skips rows that already exist.
-- It does NOT change any table structure; it only adds rows and sets
-- production order statuses so the demo scenarios work.
-- =====================================================================

-- 1. Employees (operators, an inspector, a supervisor)
insert into ppm.employee (employee_id, employee_name, role) values
  ('E101', 'Maria Lopez',  'Production Worker'),
  ('E102', 'James Chen',   'Production Worker'),
  ('E103', 'Aisha Patel',  'Production Worker'),
  ('E201', 'Daniel Kim',   'Quality Inspector'),
  ('E301', 'Rachel Green', 'Production Supervisor')
on conflict (employee_id) do nothing;

-- 2. Defect codes (used by the failed-inspection example)
insert into ppm.defect_code (defect_code, description, category, severity) values
  ('D-01', 'Holes misaligned',          'Dimensional', 'Major'),
  ('D-02', 'Fastener not torqued',      'Assembly',    'Major'),
  ('D-03', 'Surface scratch',           'Cosmetic',    'Minor')
on conflict (defect_code) do nothing;

-- 3. Production order statuses for the demo
--    PO3-201..203 already have work in progress; PO3-205 is released but not started;
--    PO3-204 stays Planned (not released) to demonstrate the release rule.
update ppm.production_order set order_status = 'In Progress' where production_order_id in ('PO3-201','PO3-202','PO3-203');
update ppm.production_order set order_status = 'Released'    where production_order_id = 'PO3-205';
update ppm.production_order set order_status = 'Planned'     where production_order_id = 'PO3-204';

-- 4. Individually identified production items (barcode = what the operator scans)
insert into ppm.production_item (production_order_id, barcode) values
  ('PO3-201', 'PI3-201-01'),
  ('PO3-201', 'PI3-201-02'),
  ('PO3-201', 'PI3-201-03'),
  ('PO3-202', 'PI3-202-01'),
  ('PO3-202', 'PI3-202-02'),
  ('PO3-203', 'PI3-203-01'),
  ('PO3-203', 'PI3-203-02'),
  ('PO3-204', 'PI3-204-01'),
  ('PO3-205', 'PI3-205-01')
on conflict (barcode) do nothing;

-- 5. Operation history (start/finish records). Times are in UTC, relative to now.
insert into ppm.operation_activity
  (production_item_id, routing_step_id, employee_id, attempt_no, start_time, end_time, activity_status)
select pi.production_item_id, rs.routing_step_id, v.employee_id, 1,
       (now() at time zone 'UTC') - v.started_ago::interval,
       case when v.ended_ago is null then null else (now() at time zone 'UTC') - v.ended_ago::interval end,
       v.status
from (values
  -- barcode,     seq, employee, started ago,  ended ago,   status
  ('PI3-201-01',  10, 'E101',  '5 hours',   '4 hours 30 minutes', 'Completed'),
  ('PI3-201-01',  20, 'E101',  '4 hours',   '3 hours 15 minutes', 'Completed'),   -- next step (30) is ready
  ('PI3-201-02',  10, 'E102',  '40 minutes', null,                'In Progress'), -- someone is working on it
  ('PI3-202-01',  10, 'E103',  '6 hours',   '5 hours 20 minutes', 'Completed'),
  ('PI3-202-01',  20, 'E103',  '5 hours',   '4 hours',            'Completed'),   -- step 20 needs inspection -> waiting
  ('PI3-202-02',  10, 'E101',  '7 hours',   '6 hours 30 minutes', 'Completed'),
  ('PI3-202-02',  20, 'E101',  '6 hours',   '5 hours 10 minutes', 'Completed'),   -- inspected Pass -> step 30 ready
  ('PI3-203-01',  10, 'E102',  '8 hours',   '7 hours',            'Completed')    -- inspected Fail -> on hold
) as v(barcode, seq, employee_id, started_ago, ended_ago, status)
join ppm.production_item  pi on pi.barcode = v.barcode
join ppm.production_order po on po.production_order_id = pi.production_order_id
join ppm.routing_step     rs on rs.routing_id = po.routing_id and rs.sequence_no = v.seq
where not exists (
  select 1 from ppm.operation_activity a
  where a.production_item_id = pi.production_item_id and a.routing_step_id = rs.routing_step_id);

-- 6. Inspection results for steps that require inspection
insert into ppm.inspection (activity_id, inspector_id, inspection_time, result)
select a.activity_id, 'E201', a.end_time + interval '20 minutes', v.result
from (values ('PI3-202-02', 20, 'Pass'),
             ('PI3-203-01', 10, 'Fail')) as v(barcode, seq, result)
join ppm.production_item    pi on pi.barcode = v.barcode
join ppm.production_order   po on po.production_order_id = pi.production_order_id
join ppm.routing_step       rs on rs.routing_id = po.routing_id and rs.sequence_no = v.seq
join ppm.operation_activity a  on a.production_item_id = pi.production_item_id and a.routing_step_id = rs.routing_step_id
where not exists (select 1 from ppm.inspection i where i.activity_id = a.activity_id);

insert into ppm.inspection_defect (inspection_id, defect_code)
select i.inspection_id, 'D-01'
from ppm.inspection i
join ppm.operation_activity a on a.activity_id = i.activity_id
join ppm.production_item pi on pi.production_item_id = a.production_item_id
where pi.barcode = 'PI3-203-01' and i.result = 'Fail'
on conflict (inspection_id, defect_code) do nothing;

-- 7. Check: should list 9 items with their order status and number of activities
select pi.production_item_id, pi.barcode, po.production_order_id, po.order_status,
       count(a.activity_id) as activities
from ppm.production_item pi
join ppm.production_order po on po.production_order_id = pi.production_order_id
left join ppm.operation_activity a on a.production_item_id = pi.production_item_id
group by 1, 2, 3, 4
order by pi.barcode;
