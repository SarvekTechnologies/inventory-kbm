-- Product units: Piece only, Box + Piece, Box only, Bag only (migration 19).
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
create function tests.qty(p uuid, g uuid) returns numeric language sql security definer as $$
  select coalesce((select qty from public.stock where product_id = p and godown_id = g), 0)
$$;
grant execute on function tests.qty(uuid, uuid) to authenticated;
create function tests.setup(p_code text) returns text language sql security definer as $$
  select stock_unit || '/' || coalesce(pieces_per_box::text, '-') || '/' || coalesce(sqft_per_box::text, '-') || '/' || total_qty::int
  from public.products where tile_code = p_code
$$;
grant execute on function tests.setup(text) to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}');
insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x2');
insert into public.godowns (id, name) values ('00000000-0000-0000-0000-00000000600d', 'Main');
insert into public.display_locations (id, area) values ('00000000-0000-0000-0000-0000000000d1', 'Front');

-- =============================================================== setup rules
select is(tests.err($$insert into public.products (company_id, size_id, tile_code, stock_unit) values
  ('00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'SQ1', 'sqft')$$), 'unit-not-allowed', 'new product cannot be counted in Sq. Ft.');
select is(tests.err($$insert into public.products (company_id, size_id, tile_code, stock_unit, pieces_per_box) values
  ('00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'BG0', 'bag', 6)$$), '23514', 'Bag cannot have pieces per box');
select is(tests.err($$insert into public.products (company_id, size_id, tile_code, stock_unit, pieces_per_box) values
  ('00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'BO0', 'box', 6)$$), '23514', 'Box only cannot have pieces per box (that is Box + Piece)');
select is(tests.err($$insert into public.products (company_id, size_id, tile_code, stock_unit, sqft_per_box) values
  ('00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'PC0', 'piece', 8)$$), '23514', 'Piece only cannot have Sq. Ft. per box');

insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box, sqft_per_box) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'PC1', 'piece', null, null),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'BP1', 'piece', 6, 12),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'BO1', 'box', null, 15.5),
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'BG1', 'bag', null, null);
select is(tests.setup('BO1'), 'box/-/15.500/0', 'Box only may keep Sq. Ft. per box as information');

-- =============================================================== entry units
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 10, 'piece'), 10.000, 'Piece only: 10 pieces');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1, 'box')$$), 'unit-not-allowed', 'Piece only: no boxes');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1, 'bag')$$), 'unit-not-allowed', 'Piece only: no bags');
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d', 3, 'box'), 18.000, 'Box + Piece: 3 boxes = 18 pieces');
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d', 4, 'piece'), 22.000, 'Box + Piece: 4 loose pieces');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d', 1, 'bag')$$), 'unit-not-allowed', 'Box + Piece: no bags');
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000600d', 9, 'box'), 9.000, 'Box only: 9 boxes');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000600d', 6, 'piece')$$), 'unit-not-allowed', 'Box only: no pieces');
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 50, 'bag'), 50.000, 'Bag only: 50 bags');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 2.5, 'bag')$$), 'invalid-quantity', 'half a bag refused');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 5, 'sqft')$$), 'unit-not-allowed', 'no Sq. Ft. entry');

-- adjust / display / damage count in the product's own unit
select is(tests.err($$select public.adjust_stock('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 47.5, 'counted')$$), 'invalid-quantity', 'Bag count must be whole');
select is(public.adjust_stock('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 48, 'counted, 2 torn'), 48.000, 'Bag count 48');
select is(tests.err($$select public.transfer_to_display('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000000d1', 1)$$), 'ok', 'one box on display');
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 1.5, 'Torn bag')$$), 'invalid-quantity', 'damaged bags must be whole');
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d', 2, 'Torn bags', null, true)$$), 'ok', 'two damaged bags (approved)');
select is((select total_qty::int || '/' || damaged_total::int from public.products where tile_code = 'BG1'), '46/2', 'Bag: 46 good, 2 damaged');

-- =============================================================== slips
select set_config('tests.slip', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f2","godown_id":"00000000-0000-0000-0000-00000000600d","qty":2,"unit":"box"},
    {"product_id":"00000000-0000-0000-0000-0000000000f2","godown_id":"00000000-0000-0000-0000-00000000600d","qty":3,"unit":"piece"},
    {"product_id":"00000000-0000-0000-0000-0000000000f3","godown_id":"00000000-0000-0000-0000-00000000600d","qty":5,"unit":"box"},
    {"product_id":"00000000-0000-0000-0000-0000000000f4","godown_id":"00000000-0000-0000-0000-00000000600d","qty":10,"unit":"bag"}]'::jsonb,
  null, null, null, false) ->> 'id'), true);
select is(tests.err($$select public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f4","godown_id":"00000000-0000-0000-0000-00000000600d","qty":1,"unit":"piece"}]'::jsonb)$$), 'unit-not-allowed', 'slip line in the wrong unit refused');

-- unit can't change while an open slip has the product (stock is zero for PC1 after this count)
select is(public.adjust_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 0, 'moved out'), 0.000, 'PC1 now empty');
select set_config('tests.pc', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":1,"unit":"piece"}]'::jsonb,
  null, null, null, false) ->> 'id'), true);
select is(tests.err($$update public.products set stock_unit = 'bag' where tile_code = 'PC1'$$), 'unit-locked', 'open slip locks the unit');
select is(tests.err(format('select public.cancel_slip(%L, 1)', current_setting('tests.pc'))), 'ok', 'cancel that slip');
select is(tests.err($$update public.products set stock_unit = 'bag' where tile_code = 'PC1'$$), 'ok', 'empty product, no open slip: Piece -> Bag allowed');
select is(tests.err($$update public.products set stock_unit = 'piece' where tile_code = 'PC1'$$), 'ok', '…and back to Piece');

-- Box + Piece slip line in boxes: Piece can't be switched off while it is open
select is(tests.err($$update public.products set pieces_per_box = null, sqft_per_box = null where tile_code = 'BP1'$$), 'unit-locked', 'open slip in boxes keeps Piece on');
select is(tests.err($$update public.products set pieces_per_box = 8 where tile_code = 'BP1'$$), 'ok', 'box size itself can be edited');
select is(tests.err($$update public.products set pieces_per_box = 6 where tile_code = 'BP1'$$), 'ok', '…and set back');

select is(tests.err(format('select public.finalize_slip(%L, 1)', current_setting('tests.slip'))), 'ok', 'finalize mixed-unit slip');
select is(tests.qty('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000600d'), 7.000, 'Box + Piece: 22 - 2x6 - 3 = 7 pieces');
select is(tests.qty('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000600d'), 3.000, 'Box only: 9 - 1 display - 5 = 3 boxes');
select is(tests.qty('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000600d'), 36.000, 'Bag: 46 - 10 = 36 bags');
select is((select string_agg(qty_stock_unit::int::text, ',' order by line_no) from public.loading_slip_items where slip_id = current_setting('tests.slip')::uuid),
  '12,3,5,10', 'each line converted to the product''s stock unit');
select is((select string_agg(distinct unit::text, ',') from public.stock_movements where slip_id = current_setting('tests.slip')::uuid), 'bag,box,piece', 'ledger keeps each product''s unit');

-- unit locked while stock, display or damaged stock exists
select is(tests.err($$update public.products set stock_unit = 'piece' where tile_code = 'BG1'$$), 'unit-locked', 'Bag with stock: unit locked');
select is(public.adjust_stock('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000600d', 0, 'empty'), 0.000, 'BO1 good stock 0');
select is(tests.err($$update public.products set stock_unit = 'bag', sqft_per_box = null where tile_code = 'BO1'$$), 'unit-locked', 'display stock still locks the unit');

-- =============================================================== import
select is(
  (public.import_products('[
     {"row":2,"company":"Atom","size":"2x2","tile_code":"N-PC","unit":"piece","quantity":7,"godown":"Main"},
     {"row":3,"company":"Atom","size":"2x2","tile_code":"N-BP","unit":"box","pieces_per_box":4,"sqft_per_box":8,"boxes":2,"quantity":1,"godown":"Main"},
     {"row":4,"company":"Atom","size":"2x2","tile_code":"N-BO","unit":"box","sqft_per_box":10,"boxes":3,"godown":"Main"},
     {"row":5,"company":"Atom","size":"2x2","tile_code":"N-BG","unit":"bag","quantity":25,"godown":"Main"},
     {"row":6,"company":"Atom","size":"2x2","tile_code":"N-E1","unit":"bag","boxes":1,"godown":"Main"},
     {"row":7,"company":"Atom","size":"2x2","tile_code":"N-E2","unit":"piece","pieces_per_box":4,"quantity":1,"godown":"Main"},
     {"row":8,"company":"Atom","size":"2x2","tile_code":"N-E3","unit":"box","boxes":1,"quantity":2,"godown":"Main"},
     {"row":9,"company":"Atom","size":"2x2","tile_code":"N-E4","unit":"sqft","quantity":2,"godown":"Main"}
   ]'::jsonb, 'add_stock') - 'rows' - 'group_id'),
  '{"created":4,"stock_added":0,"skipped":0,"errors":4}'::jsonb,
  'import: new products in each setup; wrong combinations refused');
select is(tests.setup('N-PC'), 'piece/-/-/7', 'new Piece only');
select is(tests.setup('N-BP'), 'piece/4/8.000/9', 'new Box + Piece: 2 x 4 + 1 = 9 pieces');
select is(tests.setup('N-BO'), 'box/-/10.000/3', 'new Box only: 3 boxes, Piece not enabled');
select is(tests.setup('N-BG'), 'bag/-/-/25', 'new Bag: 25 bags');

select is(
  (public.import_products('[
     {"row":2,"company":"Atom","size":"2x2","tile_code":"N-BO","unit":"box","boxes":2,"pieces_per_box":6,"godown":"Main"},
     {"row":3,"company":"Atom","size":"2x2","tile_code":"N-BP","unit":"piece","quantity":2,"godown":"Main"},
     {"row":4,"company":"Atom","size":"2x2","tile_code":"N-BG","unit":"piece","quantity":2,"godown":"Main"},
     {"row":5,"company":"Atom","size":"2x2","tile_code":"N-PC","unit":"box","boxes":2,"godown":"Main"}
   ]'::jsonb, 'add_stock') -> 'rows'),
  ('[{"row":2,"status":"stock_added","message":"Stock added to existing product.","product_id":"' || (select id from public.products where tile_code = 'N-BO') || '"},
    {"row":3,"status":"stock_added","message":"Stock added to existing product.","product_id":"' || (select id from public.products where tile_code = 'N-BP') || '"},
    {"row":4,"status":"error","message":"N-BG is counted in bags; this row says Piece.","product_id":null},
    {"row":5,"status":"error","message":"N-PC is counted in pieces; this row says Box.","product_id":null}]')::jsonb,
  'existing products keep their setup');
select is(tests.setup('N-BO'), 'box/-/10.000/5', 'Box only stays Box only (file box size ignored): 3 + 2 boxes');
select is(tests.setup('N-BP'), 'piece/4/8.000/11', 'Box + Piece takes loose pieces');

-- =============================================================== summary
select is((select total_pieces::int || '|' || total_boxes::int || '/' || display_boxes::int || '|' || total_bags::int || '/' || damaged_bags::int
           from public.company_stock_summary() where company_name = 'Atom'),
  '25|5/1|61/2', 'summary per unit: pieces (7 + 7 + 11), boxes, bags');
select is((select physical_sqft from public.company_stock_summary() where company_name = 'Atom'),
  round(7 * 12 / 6.0 + 11 * 8 / 4.0 + 1 * 15.5 + 5 * 10, 3), 'Sq. Ft. shown as information from box sizes');
reset role;

select * from finish();
rollback;
