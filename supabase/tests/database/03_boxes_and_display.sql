-- Boxes (pieces_per_box) and the display area (stock.display_qty).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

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
create function tests.row(p uuid, g uuid) returns text language sql as $$
  select coalesce((select qty::int || '/' || display_qty::int from public.stock where product_id = p and godown_id = g), 'none')
$$;
grant execute on function tests.row(uuid, uuid) to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}');
insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x4');
insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-00000000600d', 'Main'),
  ('00000000-0000-0000-0000-00000000600e', 'Shop');

-- B1: 6 pieces per box. B2: no box size yet.
insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'BX1', 'piece', 6),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'BX2', 'piece', null);
-- =============================================================== as admin
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select is(tests.err($$update public.products set pieces_per_box = 0 where id = '00000000-0000-0000-0000-0000000000f2'$$), '23514', 'pieces per box must be at least 1');

-- Upload with boxes: 10 boxes + 3 pieces = 63 pieces.
select is((public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"BX1","boxes":10,"quantity":3,"unit":"piece","godown":"Main"}]'::jsonb, 'add_stock') ->> 'stock_added')::int, 1, 'boxes + pieces added to an existing tile');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '63/0', '10 boxes x 6 + 3 = 63 pieces');
select is(public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"BX2","boxes":2,"godown":"Main"}]'::jsonb, 'add_stock') -> 'rows' -> 0 ->> 'message',
  'BX2 is counted in pieces, not boxes.', 'Piece only tile refuses boxes');
select is(public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"NEW1","boxes":2,"godown":"Main"}]'::jsonb, 'add_stock') -> 'rows' -> 0 ->> 'status',
  'error', 'a new tile cannot be added in boxes');
select is(public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"BX1","boxes":1.5,"godown":"Main"}]'::jsonb, 'add_stock') -> 'rows' -> 0 ->> 'message',
  'Boxes must be a whole number.', 'half a box is refused');

-- Display
select is(tests.err($$select public.set_display_qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 64)$$), 'insufficient-stock', 'display cannot exceed the godown stock');
select is(public.set_display_qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 5, 'front rack'), 5.000, 'put 5 pieces on display');
select is(tests.err($$select public.set_display_qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 5)$$), 'no-change', 'same display count refused');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '63/5', 'stock 63, 5 of them on display');
select is((select total_qty::int from public.products where id = '00000000-0000-0000-0000-0000000000f1'), 63, 'display pieces still count in the total');
select ok(exists (select 1 from public.audit_logs where action = 'stock.display'), 'display change is in the activity log');

-- Display pieces can't be moved out.
select is(tests.err($$select public.transfer_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-00000000600e', 59, 'piece')$$), 'insufficient-stock', 'cannot move display pieces');
select is(tests.err($$select public.transfer_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-00000000600e', 58, 'piece')$$), 'ok', 'can move everything except display');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '5/5', 'only the display is left in Main');
-- Moving back gives room again.
select is(tests.err($$select public.transfer_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600e', '00000000-0000-0000-0000-00000000600d', 20, 'piece')$$), 'ok', 'move 20 back');
reset role;

-- =============================================================== slips
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(tests.err($$select public.set_display_qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1)$$), 'forbidden', 'staff cannot change the display');
select set_config('tests.slip', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":21,"unit":"piece"}]'::jsonb) ->> 'id'), true);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
-- Main has 25, 5 on display → 20 can be loaded; the slip wants 21.
select is(tests.err(format('select public.finalize_slip(%L, 1)', current_setting('tests.slip'))), 'insufficient-stock', 'slip cannot take display pieces');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '25/5', 'nothing deducted');
select is(public.update_slip(current_setting('tests.slip')::uuid, 1,
  '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":20,"unit":"piece"}]'::jsonb) ->> 'version', '2', 'admin edits the slip to 20');
select is(tests.err(format('select public.finalize_slip(%L, 2)', current_setting('tests.slip'))), 'ok', 'finalize 20');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '5/5', 'display untouched by the slip');

-- A count below the display lowers the display too.
select is(public.adjust_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 3, 'two broken on display'), 3.000, 'count 3');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '3/3', 'display follows the count down');
select is(public.adjust_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 9, 'found a box'), 9.000, 'count 9');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '9/3', 'display stays when the count goes up');

-- =============================================================== box sizes in the upload (migration 12)
-- New tile with its own box size: 5 pieces = 10 sq ft per box. 2 boxes + 1 piece = 11 pieces.
select is((public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"NB1","boxes":2,"quantity":1,"unit":"box","godown":"Shop","pieces_per_box":5,"sqft_per_box":10}]'::jsonb, 'add_stock') ->> 'created')::int, 1, 'new tile created with a box size');
select is((select pieces_per_box || '/' || sqft_per_box::numeric(10,1) || '/' || sqft_per_piece::numeric(10,1) || '/' || total_qty::int from public.products where tile_code = 'NB1'), '5/10.0/2.0/11', 'box size saved; 2 x 5 + 1 = 11 pieces');
-- Sq. Ft. tile: 2 boxes of 15.5 sq ft = exactly 31 sq ft (no rounding through pieces).
select is((public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"NB2","boxes":2,"unit":"box","godown":"Shop","sqft_per_box":15.5}]'::jsonb, 'add_stock') ->> 'created')::int, 1, 'new Box only tile');
select is((select stock_unit || '/' || total_qty::int || '/' || sqft_per_box || '/' || coalesce(pieces_per_box::text, 'none') from public.products where tile_code = 'NB2'), 'box/2/15.500/none', 'Box only: 2 whole boxes, Piece not enabled');
-- Existing tile keeps its own box size even if the file says otherwise (BX1 = 6).
select is((public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"BX1","boxes":1,"unit":"box","godown":"Shop","pieces_per_box":99}]'::jsonb, 'add_stock') ->> 'stock_added')::int, 1, 'existing tile: file box size ignored');
select is((select pieces_per_box from public.products where id = '00000000-0000-0000-0000-0000000000f1'), 6, 'BX1 still 6 per box');
select is(tests.row('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600e'), '44/0', 'Shop: 38 + 1 box of 6 = 44');
-- Existing Piece only tile: the file can't switch Box/Piece on by itself.
select is(public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"BX2","boxes":3,"unit":"box","godown":"Shop","pieces_per_box":4,"sqft_per_box":8}]'::jsonb, 'add_stock') -> 'rows' -> 0 ->> 'message',
  'BX2 is counted in pieces; this row says Box.', 'existing Piece only tile: Box row refused');
select is((select coalesce(pieces_per_box::text, 'none') || '/' || total_qty::int from public.products where id = '00000000-0000-0000-0000-0000000000f2'), 'none/0', 'Piece not enabled automatically, no stock added');
select is(public.import_products('[{"row":2,"company":"Atom","size":"2x4","tile_code":"NB3","boxes":1,"godown":"Shop","sqft_per_box":8}]'::jsonb, 'add_stock') -> 'rows' -> 0 ->> 'status', 'error', 'sq ft per box needs pieces per box');
select is(tests.err($$update public.products set pieces_per_box = null where tile_code = 'NB1'$$), '23514', 'sq ft per box cannot exist without pieces per box');
reset role;

select * from finish();
rollback;
