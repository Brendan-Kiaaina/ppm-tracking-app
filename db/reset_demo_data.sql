-- =====================================================================
-- OPTIONAL: reset the demo data (e.g. before re-recording the video).
-- Deletes the operation/inspection records for the PI3-* test items,
-- then run seed_test_data.sql again to restore the starting scenarios.
-- Does not delete items, orders, routings or employees.
-- =====================================================================
delete from ppm.inspection_defect where inspection_id in (
  select i.inspection_id from ppm.inspection i
  join ppm.operation_activity a on a.activity_id = i.activity_id
  join ppm.production_item pi on pi.production_item_id = a.production_item_id
  where pi.barcode like 'PI3-%');
delete from ppm.inspection where activity_id in (
  select a.activity_id from ppm.operation_activity a
  join ppm.production_item pi on pi.production_item_id = a.production_item_id
  where pi.barcode like 'PI3-%');
delete from ppm.operation_activity where production_item_id in (
  select production_item_id from ppm.production_item where barcode like 'PI3-%');
-- Now run seed_test_data.sql again.
