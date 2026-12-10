-- Dashboard box conversion summary, hierarchical low-stock alerts, and overview RPC (migration 20).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

truncate public.companies, public.sizes, public.categories, public.godowns cascade;

create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.err(p_sql text) returns text language plpgsql as $$
declare v_state text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  v_state := sqlstate;
  return v_state;
end $$;
grant execute on function tests.err(text) to anon, authenticated;

insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}', '{"full_name":"Admin User"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}', '{"full_name":"Staff One"}');

insert into public.companies (id, name) values
  ('00000000-0000-0000-0000-00000000c0a1', 'Atom Tiles'),
  ('00000000-0000-0000-0000-00000000c0a2', 'Beta Ceramics');

insert into public.sizes (id, label) values
  ('00000000-0000-0000-0000-000000005121', '2x2'),
  ('00000000-0000-0000-0000-000000005122', '2x4');

insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-00000000600d', 'Main');

insert into public.display_locations (id, area) values
  ('00000000-0000-0000-0000-0000000000d1', 'Showroom');

insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box, sqft_per_box, low_stock_threshold, active) values
  -- Box + Piece (6 pcs/box), threshold 30 pcs (5 boxes)
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', 'BP-1', 'piece', 6, 24, 30, true),
  -- Box only (no pieces_per_box), threshold 10 boxes
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005122', 'BX-1', 'box', null, 16, 10, true),
  -- Piece only (pieces_per_box is null), threshold 20 pcs
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', 'PC-1', 'piece', null, null, 20, true),
  -- Bag only (must stay in bags), threshold 15 bags
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', 'BG-1', 'bag', null, null, 15, true),
  -- Inactive product (excluded from summaries & alerts)
  ('00000000-0000-0000-0000-0000000000f5', '00000000-0000-0000-0000-00000000c0a2', '00000000-0000-0000-0000-000000005121', 'OLD-1', 'piece', 4, 16, 10, false);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

-- BP-1: receive 23 pcs (3 boxes + 5 pcs), move 2 to display -> 21 in godown (3 boxes + 3 pcs), 2 on display
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 23, 'piece')) = 23, 'receive 23 pieces of BP-1');
select ok((public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000000d1', 2) ->> 'txn_no') like 'DSP-%', 'move 2 pieces of BP-1 to display');
-- Mark 3 pcs of BP-1 damaged -> godown = 18 (3 boxes + 0 pcs), display = 2, damaged = 3, physical = 23 (3 boxes + 5 pcs)
select ok((public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 3, 'Corner chip', null, true) ->> 'status') = 'approved', 'mark 3 pieces damaged');
-- BX-1: receive 5 boxes -> total_boxes += 5 (8 total boxes)
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d', 5, 'box')) = 5, 'receive 5 boxes of BX-1');
-- PC-1: receive 14 pieces (Piece only — stays in pieces)
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000600d', 14, 'piece')) = 14, 'receive 14 pieces of PC-1');
-- BG-1: receive 7 bags (Bag only — stays in bags)
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 7, 'bag')) = 7, 'receive 7 bags of BG-1');

-- Check v2 summary for Atom Tiles:
-- godowns: BP-1 (3 boxes + 0) + BX-1 (5 boxes) = 8 boxes, 0 loose; PC-1 = 14 pcs; BG-1 = 7 bags
-- display: BP-1 (0 boxes + 2 loose)
-- damaged: BP-1 (0 boxes + 3 loose)
-- physical: BP-1 (3 boxes + 5 loose) + BX-1 (5 boxes) = 8 boxes + 5 loose; PC-1 = 14 pcs; BG-1 = 7 bags
select is(
  (select total_boxes::int || '/' || total_loose_pieces::int || '|' ||
          display_boxes::int || '/' || display_loose_pieces::int || '|' ||
          damaged_boxes::int || '/' || damaged_loose_pieces::int || '|' ||
          physical_boxes::int || '/' || physical_loose_pieces::int || '|' ||
          total_pieces::int || '|' || total_bags::int || '|' || low_stock::int
   from public.company_stock_summary_v2() where company_name = 'Atom Tiles'),
  '8/0|0/2|0/3|8/5|14|7|4',
  'company_stock_summary_v2 converts Box+Piece to full boxes + loose pcs and keeps Piece-only and Bag separate'
);

-- Old company_stock_summary() stays intact for main
select is(
  (select total_pieces::int || '/' || total_boxes::int || '/' || total_bags::int
   from public.company_stock_summary() where company_name = 'Atom Tiles'),
  '32/5/7',
  'legacy company_stock_summary() remains unchanged for main'
);

-- Low stock alerts: all 4 active low-stock tiles (BP-1, BX-1, PC-1, BG-1), excluding inactive OLD-1
select is((select count(*)::int from public.low_stock_alerts()), 4, 'low_stock_alerts returns active low-stock products only');

-- Create 1 submitted slip by staff to test admin_dashboard_overview()
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select ok((public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f4","godown_id":"00000000-0000-0000-0000-00000000600d","qty":2,"unit":"bag"}]'::jsonb,
  'Ravi', 'RJ14 1234', null, true) ->> 'status') = 'submitted', 'staff submits a bag slip');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is(
  (select (o ->> 'products') || '/' || (o ->> 'low_stock') || '/' || (o ->> 'waiting_slips') || '/' || jsonb_array_length(o -> 'recent_waiting_slips')
   from public.admin_dashboard_overview() o),
  '4/4/1/1',
  'admin_dashboard_overview returns counts and recent waiting slips'
);
select is(
  (select (o -> 'recent_waiting_slips' -> 0 ->> 'created_by_name') || '/' || (o -> 'recent_waiting_slips' -> 0 ->> 'line_count')
   from public.admin_dashboard_overview() o),
  'Staff One/1',
  'admin_dashboard_overview includes creator name and line count'
);

-- Grants: anon cannot execute the new functions
set local role anon;
select is(tests.err('select * from public.company_stock_summary_v2()'), '42501', 'anon cannot call company_stock_summary_v2');
select is(tests.err('select * from public.low_stock_alerts()'), '42501', 'anon cannot call low_stock_alerts');
select is(tests.err('select * from public.admin_dashboard_overview()'), '42501', 'anon cannot call admin_dashboard_overview');

select * from finish();
rollback;
