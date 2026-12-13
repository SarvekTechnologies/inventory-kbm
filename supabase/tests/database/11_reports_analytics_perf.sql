-- Godown-wise inventory reports, low-stock threshold reporting, server-side search,
-- product received/sold activity, and dashboard summary (migration 23).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

truncate public.companies, public.sizes, public.categories, public.godowns cascade;

create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.err(p_sql text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return coalesce(nullif(v_hint, ''), sqlstate);
end $$;
grant execute on function tests.err(text) to anon, authenticated;

insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}', '{"full_name":"Admin User"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}', '{"full_name":"Staff One"}');

insert into public.companies (id, name) values
  ('00000000-0000-0000-0000-00000000c0a1', 'Kajaria'),
  ('00000000-0000-0000-0000-00000000c0a2', 'Somany');

insert into public.sizes (id, label) values
  ('00000000-0000-0000-0000-000000005121', '2x2'),
  ('00000000-0000-0000-0000-000000005122', '2x4');

insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-000000006001', 'Godown Alpha'),
  ('00000000-0000-0000-0000-000000006002', 'Godown Beta');

insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box, sqft_per_box, low_stock_threshold, active) values
  -- Box + Piece (6 pcs/box), threshold 300 pcs (50 boxes)
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', 'KJ-101', 'piece', 6, 24, 300, true),
  -- Box only, threshold 50 boxes
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c0a2', '00000000-0000-0000-0000-000000005122', 'SM-202', 'box', null, 16, 50, true),
  -- Piece only (no box conversion), threshold 25 pcs
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', 'PC-303', 'piece', null, null, 25, true),
  -- Bag only, threshold 10 bags
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000c0a2', '00000000-0000-0000-0000-000000005122', 'BG-404', 'bag', null, null, 10, true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

-- Receive stock separately into Alpha and Beta:
-- KJ-101: 300 pcs (50 boxes) in Alpha, 185 pcs (30 boxes + 5 pcs) in Beta
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 300, 'piece', 'Batch 1')) = 300, 'receive KJ-101 in Alpha');
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006002', 185, 'piece', 'Batch 2')) = 185, 'receive KJ-101 in Beta');
-- SM-202: 35 boxes in Alpha, 70 boxes in Beta
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000006001', 35, 'box')) = 35, 'receive SM-202 in Alpha');
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000006002', 70, 'box')) = 70, 'receive SM-202 in Beta');
-- PC-303: 15 pieces in Alpha
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-000000006001', 15, 'piece')) = 15, 'receive PC-303 in Alpha');
-- BG-404: 8 bags in Beta
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-000000006002', 8, 'bag')) = 8, 'receive BG-404 in Beta');

-- Create and finalize a slip deducting 60 pcs (10 boxes) of KJ-101 from Alpha -> Alpha now 240 pcs (40 boxes)!
select set_config('tests.s1', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-000000006001","qty":10,"unit":"box"}]'::jsonb,
  'Amit Traders', 'RJ14-9999', null, true) ->> 'id'), true);
select ok((public.finalize_slip(current_setting('tests.s1')::uuid, 1) ->> 'status') = 'finalized', 'finalize slip deducting 10 boxes of KJ-101 from Alpha');

-- 1. Check godown_stock_summary (godowns never mixed!)
-- Alpha: KJ-101 (40 boxes, 0 loose) + SM-202 (35 boxes) = 75 boxes; PC-303 = 15 pcs; 0 bags
-- Beta: KJ-101 (30 boxes, 5 loose) + SM-202 (70 boxes) = 100 boxes, 5 loose; 0 single pcs; BG-404 = 8 bags
-- Grand total: 175 boxes, 5 loose, 15 single pcs, 8 bags
select is(
  (select (s -> 'grand_total' ->> 'total_boxes')::numeric::int || '+' ||
          (s -> 'grand_total' ->> 'total_loose_pieces')::numeric::int || '/' ||
          (s -> 'grand_total' ->> 'total_pieces')::numeric::int || '/' ||
          (s -> 'grand_total' ->> 'total_bags')::numeric::int || '/' ||
          (s -> 'grand_total' ->> 'godown_count')::int
   from public.godown_stock_summary() s),
  '175+5/15/8/2',
  'godown_stock_summary computes accurate grand totals across godowns'
);

select is(
  (select (g ->> 'total_boxes')::numeric::int || '+' || (g ->> 'total_loose_pieces')::numeric::int || '/' || (g ->> 'total_pieces')::numeric::int
   from jsonb_array_elements((select s -> 'by_godown' from public.godown_stock_summary() s)) g
   where g ->> 'godown_name' = 'Godown Alpha'),
  '75+0/15',
  'godown_stock_summary separates Godown Alpha stock accurately'
);

-- 2. Check godown_inventory_report individual product rows per godown
select is(
  (select boxes::int || '+' || loose_pieces::int || '/' || total_pieces::int
   from public.godown_inventory_report()
   where godown_name = 'Godown Alpha' and tile_code = 'KJ-101'),
  '40+0/240',
  'godown_inventory_report shows exact Alpha stock for KJ-101 (40 boxes / 240 pcs)'
);

select is(
  (select boxes::int || '+' || loose_pieces::int || '/' || total_pieces::int
   from public.godown_inventory_report()
   where godown_name = 'Godown Beta' and tile_code = 'KJ-101'),
  '30+5/185',
  'godown_inventory_report shows exact Beta stock for KJ-101 (30 boxes + 5 pcs / 185 pcs)'
);

-- 3. Check low_stock_report with <= 40 boxes threshold (per-godown scope):
-- Alpha KJ-101 = 40 boxes (240 <= 40*6 -> INCLUDED), Beta KJ-101 = 30 boxes + 5 pcs (185 <= 240 -> INCLUDED), Alpha SM-202 = 35 boxes (INCLUDED), Beta SM-202 = 70 boxes (EXCLUDED)
select is(
  (select count(*)::int from public.low_stock_report(p_threshold_mode => 'boxes', p_max_boxes => 40, p_scope => 'godown')),
  3,
  'low_stock_report <= 40 boxes per-godown matches Alpha KJ-101 (40), Beta KJ-101 (30+5), Alpha SM-202 (35)'
);

-- With <= 60 boxes in combined product scope:
-- KJ-101 total = 240 + 185 = 425 pcs (70.8 boxes > 60 -> EXCLUDED)
-- SM-202 total = 35 + 70 = 105 boxes (> 60 -> EXCLUDED)
select is(
  (select count(*)::int from public.low_stock_report(p_threshold_mode => 'boxes', p_max_boxes => 60, p_scope => 'product')),
  0,
  'low_stock_report <= 60 boxes product-total excludes products whose combined godown stock exceeds 60 boxes'
);

-- With <= 75 boxes in combined product scope: KJ-101 (70.8 boxes) is INCLUDED, SM-202 (105 boxes) is EXCLUDED
select is(
  (select tile_code || ':' || available_boxes::int || '+' || available_loose_pieces::int
   from public.low_stock_report(p_threshold_mode => 'boxes', p_max_boxes => 75, p_scope => 'product')),
  'KJ-101:70+5',
  'low_stock_report <= 75 boxes product-total includes KJ-101 with accurate box+loose breakdown'
);

-- 4. Check product_stock_activity_summary & product_stock_movements (received vs sold + slip details)
select is(
  (select (a ->> 'total_received')::numeric::int || '/' || (a ->> 'total_sold')::numeric::int || '/' || (a ->> 'current_available')::numeric::int || '/' ||
          (a ->> 'receipt_count') || '/' || (a ->> 'deduction_count')
   from public.product_stock_activity_summary('00000000-0000-0000-0000-0000000000f1') a),
  '485/60/425/2/1',
  'product_stock_activity_summary separates received (485), sold (60), and available (425)'
);

select is(
  (select count(*)::int from public.product_stock_movements('00000000-0000-0000-0000-0000000000f1', 'received')),
  2,
  'product_stock_movements received filter returns only receipt/import entries'
);

select is(
  (select (slip_no like 'LS-%')::text || '/' || customer_name || '/' || (-qty_change)::int
   from public.product_stock_movements('00000000-0000-0000-0000-0000000000f1', 'deducted')),
  'true/Amit Traders/60',
  'product_stock_movements deducted filter includes loading slip details'
);

-- 5. Check search_inventory_page server-side search by company, size, godown, and max_boxes
select is((select count(*)::int from public.search_inventory_page(p_q => 'kajaria')), 2, 'search_inventory_page matches by company name');
select is((select count(*)::int from public.search_inventory_page(p_q => '2 x 4')), 2, 'search_inventory_page matches normalized size');
select is((select count(*)::int from public.search_inventory_page(p_godown_id => '00000000-0000-0000-0000-000000006001'::uuid, p_max_boxes => 35)), 1, 'search_inventory_page respects godown_id and max_boxes');

-- 6. Check admin_dashboard_summary
select is(
  (select (d ->> 'total_companies') || '/' || (d ->> 'total_godowns') || '/' || (d ->> 'products') || '/' ||
          (d -> 'inventory_totals' ->> 'total_boxes')::numeric::int || '+' || (d -> 'inventory_totals' ->> 'total_loose_pieces')::numeric::int || '/' ||
          jsonb_array_length(d -> 'godown_summary') || '/' ||
          jsonb_array_length(d -> 'recent_received') || '/' ||
          jsonb_array_length(d -> 'recent_deductions')
   from public.admin_dashboard_summary() d),
  '2/2/4/175+5/2/5/1',
  'admin_dashboard_summary aggregates companies, godowns, products, boxes, recent receipts and deductions'
);

-- 7. Check godown_inventory_report pagination and sorting
select is((select count(*)::int from public.godown_inventory_report(p_limit => 2, p_offset => 0)), 2, 'godown_inventory_report respects limit');
select is((select distinct total_count::int from public.godown_inventory_report(p_limit => 2, p_offset => 2)), 6, 'godown_inventory_report reports exact total_count across pages');

-- 8. Check slip reversal adjusts net sold qty while keeping slip movement history
select ok((public.reverse_slip(current_setting('tests.s1')::uuid, 2, 'Test undo') ->> 'status') = 'reversed', 'reverse slip succeeds');
select is(
  (select (a ->> 'gross_deducted')::numeric::int || '/' || (a ->> 'total_reversed')::numeric::int || '/' || (a ->> 'total_sold')::numeric::int
   from public.product_stock_activity_summary('00000000-0000-0000-0000-0000000000f1') a),
  '60/60/0',
  'product_stock_activity_summary nets reversed slips accurately'
);
select is((select count(*)::int from public.product_stock_movements('00000000-0000-0000-0000-0000000000f1', 'deducted')), 2, 'deducted history includes both finalize and reverse entries');

-- 9. Permissions: staff can call search_inventory_page (active only), blocked from admin reports/summary
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.search_inventory_page()), 4, 'staff can call search_inventory_page for active products');
select is(tests.err('select * from public.search_inventory_page(p_status => ''inactive'')'), 'forbidden', 'staff cannot query inactive products');
select is(tests.err('select public.admin_dashboard_summary()'), 'forbidden', 'staff cannot call admin_dashboard_summary');
select is(tests.err('select public.godown_stock_summary()'), 'forbidden', 'staff cannot call godown_stock_summary');
select is(tests.err('select * from public.godown_inventory_report()'), 'forbidden', 'staff cannot call godown_inventory_report');
select is(tests.err('select * from public.low_stock_report()'), 'forbidden', 'staff cannot call low_stock_report');
select is(tests.err('select public.product_stock_activity_summary(''00000000-0000-0000-0000-0000000000f1'')'), 'forbidden', 'staff cannot call product_stock_activity_summary');
select is(tests.err('select * from public.product_stock_movements(''00000000-0000-0000-0000-0000000000f1'')'), 'forbidden', 'staff cannot call product_stock_movements');

-- Anon blocked from everything
set local role anon;
select is(tests.err('select * from public.search_inventory_page()'), '42501', 'anon cannot call search_inventory_page');
select is(tests.err('select public.admin_dashboard_summary()'), '42501', 'anon cannot call admin_dashboard_summary');

select * from finish();
rollback;
