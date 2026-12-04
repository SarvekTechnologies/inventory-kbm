-- Display areas: locations, transfer to display, return, history, totals.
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
-- "godown stock / display stock / physical" for a tile
create function tests.totals(p uuid) returns text language sql security definer as $$
  select total_qty::int || '/' || display_total::int || '/' || (total_qty + display_total)::int from public.products where id = p
$$;
grant execute on function tests.totals(uuid) to authenticated;
-- The stored totals always match the rows they sum.
create function tests.consistent() returns boolean language sql security definer as $$
  select not exists (
    select 1 from public.products p
    where p.total_qty <> coalesce((select sum(s.qty) from public.stock s where s.product_id = p.id), 0)
       or p.display_total <> coalesce((select sum(d.qty) from public.display_stock d where d.product_id = p.id), 0)
  )
$$;
grant execute on function tests.consistent() to authenticated;
create function tests.qty(p uuid, g uuid) returns int language sql security definer as $$
  select coalesce((select qty::int from public.stock where product_id = p and godown_id = g), 0)
$$;
grant execute on function tests.qty(uuid, uuid) to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}');
insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x4');
insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-00000000600d', 'Main'),
  ('00000000-0000-0000-0000-00000000600e', 'Shop');
insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'DA1', 'piece', 6);

insert into public.display_locations (id, area, floor, section, spot) values
  ('00000000-0000-0000-0000-0000000d1501', 'Front Display', 'Ground', 'Wall', 'Panel 2'),
  ('00000000-0000-0000-0000-0000000d1502', 'Sample Section', 'First', 'Rack', 'Shelf 1');

-- =============================================================== admin
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select is(public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 100, 'piece'), 100.000, '100 pieces in Main');

select is(tests.err($$insert into public.display_locations (area, floor, section, spot, description) values ('Wall Display', 'Ground', 'Wall', 'Left', 'Bathroom tiles')$$), 'ok', 'admin adds a location');
select is(tests.err($$insert into public.display_locations (area, floor, section, spot) values ('front display', 'ground', 'WALL', 'panel 2')$$), '23505', 'same place twice is refused');
select is(tests.err($$delete from public.display_locations where id = '00000000-0000-0000-0000-0000000d1502'$$), '42501', 'locations are switched off, not deleted');

-- Transfer 30: Main 70, display 30, physical still 100.
select is(public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000d1501', 30, 'new design') ->> 'txn_no', 'DSP-000001', 'transfer gets a transaction id');
select is(tests.totals('00000000-0000-0000-0000-0000000000f1'), '70/30/100', 'godown 70 + display 30 = 100');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), 70, 'Main has 70 available');
-- Part of a box (6 per box): 1 piece.
select is((public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000d1502', 1) ->> 'display_qty')::numeric::int, 1, 'a single piece can go on display');
select is(tests.totals('00000000-0000-0000-0000-0000000000f1'), '69/31/100', 'physical total unchanged');
select is(tests.err($$select public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000d1501', 70)$$), 'insufficient-stock', 'cannot take more than the godown has');
select is(tests.err($$select public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000d1501', 1.5)$$), 'invalid-quantity', 'half a piece is refused');
select is(tests.err($$select public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000d1501', 0)$$), 'invalid-quantity', 'zero is refused');
select is(tests.totals('00000000-0000-0000-0000-0000000000f1'), '69/31/100', 'failed transfers change nothing');

-- Returns
select is(tests.err($$select public.return_from_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000d1501', '00000000-0000-0000-0000-00000000600e', 31)$$), 'insufficient-display', 'cannot return more than is on display there');
select is((public.return_from_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000d1501', '00000000-0000-0000-0000-00000000600e', 10, 'design changed') ->> 'display_left')::numeric::int, 20, 'return 10 to Shop, 20 left on display');
select is(tests.qty('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600e'), 10, 'Shop got the 10');
select is(tests.totals('00000000-0000-0000-0000-0000000000f1'), '79/21/100', 'godown 79 + display 21 = 100');
select is((select qty::int from public.display_stock where location_id = '00000000-0000-0000-0000-0000000d1501'), 20, 'Front Display holds 20');

-- Switched-off place: no new transfers, returns still allowed.
update public.display_locations set active = false where id = '00000000-0000-0000-0000-0000000d1501';
select is(tests.err($$select public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000d1501', 1)$$), 'location-inactive', 'no transfers to a switched-off place');
select is(tests.err($$select public.return_from_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000d1501', '00000000-0000-0000-0000-00000000600d', 20)$$), 'ok', 'everything can come back from it');
select is(tests.totals('00000000-0000-0000-0000-0000000000f1'), '99/1/100', 'only the sample piece is still out');

-- History and ledger
select is((select count(*)::int from public.display_movements), 4, 'every transfer and return is in the history');
select is((select string_agg(kind, ',' order by id) from public.display_movements), 'transfer,transfer,return,return', 'kinds recorded');
select ok((select bool_and(created_by = '00000000-0000-0000-0000-0000000000a1') from public.display_movements), 'who did it is recorded');
select is((select count(*)::int from public.display_movements d join public.stock_movements m on m.group_id = d.group_id
  where (d.kind = 'transfer' and m.kind = 'to_display' and m.qty_change = -d.qty)
     or (d.kind = 'return' and m.kind = 'from_display' and m.qty_change = d.qty)), 4, 'each one has its matching stock ledger row');
select ok(exists (select 1 from public.audit_logs where action = 'display.transfer') and exists (select 1 from public.audit_logs where action = 'display.return'), 'both are in the activity log');
select is((select display_pieces::int from public.company_stock_summary() where company_name = 'Atom'), 1, 'summary shows display pieces');
select is((select total_pieces::int from public.company_stock_summary() where company_name = 'Atom'), 99, 'summary shows godown pieces');
select ok(tests.consistent(), 'stored totals match stock and display rows');

-- A slip can only take godown stock.
select is(tests.err($$select public.finalize_slip((public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":90,"unit":"piece"}]'::jsonb) ->> 'id')::uuid, 1)$$), 'insufficient-stock', 'display pieces are not loaded on a slip');
reset role;

-- =============================================================== staff
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(tests.err($$select public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', '00000000-0000-0000-0000-0000000d1502', 1)$$), 'forbidden', 'staff cannot transfer');
select is(tests.err($$select public.return_from_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000d1502', '00000000-0000-0000-0000-00000000600d', 1)$$), 'forbidden', 'staff cannot return');
select is(tests.err($$insert into public.display_locations (area) values ('Staff wall')$$), '42501', 'staff cannot add a location');
select is(tests.err($$update public.display_stock set qty = 99$$), '42501', 'nobody writes display stock directly');
select is((select count(*)::int from public.display_stock where qty > 0), 1, 'staff can see what is on display');
select is((select count(*)::int from public.display_movements), 0, 'display history is admin-only');
reset role;

select * from finish();
rollback;
