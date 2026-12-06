-- Stock functions, unit conversion, slip workflow (finalize / reverse), import.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Start from empty master data (the local seed adds sample rows; rolled back at the end).
truncate public.companies, public.sizes, public.categories, public.godowns cascade;

create schema tests;
grant usage on schema tests to authenticated;
create function tests.err(p_sql text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return coalesce(nullif(v_hint, ''), sqlstate);
end $$;
grant execute on function tests.err(text) to authenticated;

create function tests.qty(p uuid, g uuid) returns numeric language sql as $$
  select coalesce((select qty from public.stock where product_id = p and godown_id = g), 0)
$$;
grant execute on function tests.qty(uuid, uuid) to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}');

insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x2');
insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-00000000600d', 'Main'),
  ('00000000-0000-0000-0000-00000000600e', 'Shop');
-- P1: Box + Piece (1 box = 2 pieces, kept in pieces). P2: Box only (whole boxes). P3: Piece only.
insert into public.products (id, company_id, size_id, tile_code, stock_unit, sqft_per_piece, pieces_per_box, low_stock_threshold) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'AT101', 'piece', 2, 2, 20),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'AT102', 'box', null, null, 0),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'AT103', 'piece', null, null, 0);

-- =============================================================== as admin
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

-- receive + conversion
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 100, 'piece'), 100.000, 'receive 100 pieces');
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 5, 'box'), 110.000, '5 boxes = 10 pieces added');
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d', 40, 'box'), 40.000, 'Box only: 40 boxes added');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1.5, 'piece')$$), 'invalid-quantity', 'half a piece is refused');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d', 3, 'piece')$$), 'unit-not-allowed', 'Box only: pieces refused');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 3, 'sqft')$$), 'unit-not-allowed', 'stock is never entered in Sq. Ft.');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d', 1.5, 'box')$$), 'invalid-quantity', 'half a box is refused');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000600d', 4, 'box')$$), 'unit-not-allowed', 'Piece only: boxes refused');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 0, 'piece')$$), 'invalid-quantity', 'zero refused');
select is((select total_qty from public.products where id = '00000000-0000-0000-0000-0000000000f1'), 110.000, 'product total follows stock');
select is((select is_low_stock from public.products where id = '00000000-0000-0000-0000-0000000000f1'), false, 'not low stock above threshold');
select is((select count(*)::int from public.stock_movements where product_id = '00000000-0000-0000-0000-0000000000f1'), 2, 'one ledger row per receipt');

-- unit lock
select is(tests.err($$update public.products set stock_unit = 'bag', pieces_per_box = null where id = '00000000-0000-0000-0000-0000000000f1'$$), 'unit-locked', 'unit cannot change while stock exists');
select is(tests.err($$update public.products set stock_unit = 'sqft' where id = '00000000-0000-0000-0000-0000000000f3'$$), 'unit-not-allowed', 'Sq. Ft. cannot be chosen any more');

-- transfer
select is(tests.err($$select public.transfer_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-00000000600d', 1, 'piece')$$), 'same-godown', 'transfer needs two godowns');
select is(tests.err($$select public.transfer_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-00000000600e', 500, 'piece')$$), 'insufficient-stock', 'cannot transfer more than available');
select is(tests.err($$select public.transfer_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-00000000600e', 30, 'piece')$$), 'ok', 'transfer 30');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 80.000, 'Main now 80');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600e'), 30.000, 'Shop now 30');
select is((select total_qty from public.products where id = '00000000-0000-0000-0000-0000000000f1'), 110.000, 'transfer keeps the total');

-- adjust
select is(tests.err($$select public.adjust_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600e', 25, '')$$), 'reason-required', 'adjust needs a reason');
select is(public.adjust_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600e', 25, 'counted, 5 broken'), 25.000, 'adjust to counted 25');
select is((select total_qty from public.products where id = '00000000-0000-0000-0000-0000000000f1'), 105.000, 'total after adjust');
reset role;

-- =============================================================== slips
-- staff creates a slip: 60 pcs AT101 from Main, 2 boxes (=4 pcs) AT101 from Main, 8 boxes AT102.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(tests.err($$select public.create_slip('[]'::jsonb)$$), 'empty-slip', 'empty slip refused');
select is(tests.err($$select public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":1.5,"unit":"box"}]'::jsonb)$$), 'invalid-quantity', 'line that is not whole boxes is refused at creation');
select set_config('tests.slip', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":60,"unit":"piece"},
    {"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":2,"unit":"box"},
    {"product_id":"00000000-0000-0000-0000-0000000000f2","godown_id":"00000000-0000-0000-0000-00000000600d","qty":8,"unit":"box"}]'::jsonb,
  'Ramesh Traders', 'RJ14 AB 1234') ->> 'id'), true);
select matches((select slip_no from public.loading_slips where id = current_setting('tests.slip')::uuid), '^LS-\d{8}-0001$', 'slip number format');
select is((select status::text from public.loading_slips where id = current_setting('tests.slip')::uuid), 'submitted', 'slip submitted');
select is(tests.err(format('select public.finalize_slip(%L, 1)', current_setting('tests.slip'))), 'forbidden', 'staff cannot finalize');
select is(tests.err(format('select public.reject_slip(%L, 1, %L)', current_setting('tests.slip'), 'no')), 'forbidden', 'staff cannot reject');
select is(tests.err(format($$select public.update_slip(%L, 1, '[]'::jsonb)$$, current_setting('tests.slip'))), 'wrong-status', 'staff cannot edit a submitted slip');
reset role;
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 80.000, 'creating a slip does not touch stock');

-- second slip that will be short
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select set_config('tests.short', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":10,"unit":"piece"},
    {"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600e","qty":999,"unit":"piece"}]'::jsonb) ->> 'id'), true);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is(tests.err(format('select public.finalize_slip(%L, 1)', current_setting('tests.short'))), 'insufficient-stock', 'short slip is refused');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 80.000, '…and nothing was deducted (no partial)');
select is((select status::text from public.loading_slips where id = current_setting('tests.short')::uuid), 'submitted', '…and it is still submitted');

select is(tests.err(format('select public.finalize_slip(%L, 7)', current_setting('tests.slip'))), 'stale', 'wrong version refused');
select is(tests.err(format('select public.finalize_slip(%L, 1)', current_setting('tests.slip'))), 'ok', 'admin finalizes');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 16.000, 'AT101 Main: 80 - 60 - 4 = 16');
select is(tests.qty('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d'), 32.000, 'AT102 Main: 40 - 8 boxes = 32');
select is((select total_qty from public.products where id = '00000000-0000-0000-0000-0000000000f1'), 41.000, 'AT101 total 16 + 25');
select is((select is_low_stock from public.products where id = '00000000-0000-0000-0000-0000000000f1'), false, 'AT101 above threshold 20');
select is((select count(*)::int from public.stock_movements where slip_id = current_setting('tests.slip')::uuid), 2, 'one ledger row per product+godown');
select is((select qty_stock_unit from public.loading_slip_items where slip_id = current_setting('tests.slip')::uuid and line_no = 2), 4.000, 'converted quantity saved on the line');
select is(tests.err(format('select public.finalize_slip(%L, 2)', current_setting('tests.slip'))), 'already-finalized', 'second finalize refused');
select is(tests.err(format('select public.finalize_slip(%L, null)', current_setting('tests.slip'))), 'already-finalized', 'second finalize refused even without version');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 16.000, 'no double deduction');
select is(tests.err(format($$select public.update_slip(%L, 2, '[]'::jsonb)$$, current_setting('tests.slip'))), 'wrong-status', 'finalized slip cannot be edited');
select is(tests.err(format('select public.cancel_slip(%L, 2)', current_setting('tests.slip'))), 'wrong-status', 'finalized slip cannot be cancelled');

-- reverse
select is(tests.err(format('select public.reverse_slip(%L, 2, %L)', current_setting('tests.slip'), '')), 'reason-required', 'undo needs a reason');
select is(tests.err(format('select public.reverse_slip(%L, 2, %L)', current_setting('tests.slip'), 'wrong customer')), 'ok', 'admin undoes the slip');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 80.000, 'AT101 restored');
select is(tests.qty('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d'), 40.000, 'AT102 restored');
select is(tests.err(format('select public.reverse_slip(%L, 3, %L)', current_setting('tests.slip'), 'again')), 'already-reversed', 'undo only once');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 80.000, 'no double restore');

-- reject
select is(tests.err(format('select public.reject_slip(%L, 1, %L)', current_setting('tests.short'), 'not enough stock')), 'ok', 'admin rejects');
select is(tests.err(format('select public.finalize_slip(%L, 2)', current_setting('tests.short'))), 'wrong-status', 'rejected slip cannot be finalized');

-- admin creates a draft and finalizes it directly
select set_config('tests.admin_slip', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f3","godown_id":"00000000-0000-0000-0000-00000000600d","qty":1,"unit":"piece"}]'::jsonb,
  null, null, null, false) ->> 'id'), true);
select is((select status::text from public.loading_slips where id = current_setting('tests.admin_slip')::uuid), 'draft', 'admin draft');
select is(tests.err(format('select public.finalize_slip(%L, 1)', current_setting('tests.admin_slip'))), 'insufficient-stock', 'AT103 has no stock');

-- =============================================================== import
select is(
  (public.import_products('[
     {"row":2,"company":"Atom","size":"2x2","tile_code":"AT201","unit":"piece","quantity":100,"godown":"Main"},
     {"row":3,"company":"atom ","size":"2X2","tile_code":"at201","unit":"piece","quantity":5,"godown":"Main"},
     {"row":4,"company":"Atom","size":"2x2","tile_code":"AT101","unit":"piece","quantity":5,"godown":"Main"},
     {"row":5,"company":"NewCo","size":"2x2","tile_code":"N1","unit":"piece","quantity":0},
     {"row":6,"company":"Atom","size":"9x9","tile_code":"AT202","unit":"sqft","quantity":12.5,"godown":"Main"},
     {"row":7,"company":"Atom","size":"2x2","tile_code":"AT203","unit":"piece","quantity":3,"godown":"Nowhere"},
     {"row":8,"company":"Atom","size":"2x2","tile_code":"AT204","unit":"box","quantity":3,"godown":"Main"}
   ]'::jsonb) - 'rows' - 'group_id'),
  '{"created":1,"stock_added":0,"skipped":1,"errors":5}'::jsonb,
  'import summary without creating missing master data');
select is((select total_qty from public.products where tile_code_norm = 'at201'), 100.000, 'imported opening stock');
select is((select count(*)::int from public.products where tile_code_norm = 'at201'), 1, 'duplicate in file not inserted twice');

select is(
  (public.import_products('[
     {"row":2,"company":"Atom","size":"2x2","tile_code":"AT201","unit":"piece","quantity":5,"godown":"Main"},
     {"row":3,"company":"NewCo","size":"3x3","tile_code":"N1","unit":"piece","quantity":0}
   ]'::jsonb, 'add_stock', true) - 'rows' - 'group_id'),
  '{"created":1,"stock_added":1,"skipped":0,"errors":0}'::jsonb,
  'add_stock + create missing');
select is((select total_qty from public.products where tile_code_norm = 'at201'), 105.000, 'stock added to existing');
select ok(exists (select 1 from public.companies where name = 'NewCo'), 'missing company created');
reset role;

select * from finish();
rollback;
