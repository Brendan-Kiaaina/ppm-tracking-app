-- =====================================================================
-- Queries to run in DBeaver (or the Supabase SQL Editor) during the demo
-- to PROVE the app saved data in the database. Times are stored in UTC.
-- =====================================================================

-- 1. The 10 most recent operation records (run before and after clicking Start/Finish)
select a.activity_id, pi.barcode, rs.sequence_no, o.operation_name,
       a.employee_id, e.employee_name, a.attempt_no,
       a.start_time, a.end_time, a.activity_status
from ppm.operation_activity a
join ppm.production_item pi on pi.production_item_id = a.production_item_id
join ppm.routing_step rs    on rs.routing_step_id = a.routing_step_id
join ppm.operation o        on o.operation_id = rs.operation_id
join ppm.employee e         on e.employee_id = a.employee_id
order by a.activity_id desc
limit 10;

-- 2. Everything recorded for one item (change the barcode as needed)
select a.activity_id, rs.sequence_no, o.operation_name, a.employee_id,
       a.start_time, a.end_time, a.activity_status, i.result as inspection_result
from ppm.operation_activity a
join ppm.production_item pi on pi.production_item_id = a.production_item_id
join ppm.routing_step rs    on rs.routing_step_id = a.routing_step_id
join ppm.operation o        on o.operation_id = rs.operation_id
left join ppm.inspection i  on i.activity_id = a.activity_id
where pi.barcode = 'PI3-201-01'
order by rs.sequence_no, a.attempt_no;

-- 3. Production order statuses (PO3-205 changes from Released to In Progress
--    the first time an operation is started on it)
select production_order_id, routing_id, quantity_planned, order_status
from ppm.production_order
order by production_order_id;
