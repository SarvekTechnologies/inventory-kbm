-- Multiple photos (tiles, slips) and damage reports.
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
-- "good / damaged" in one godown, and "good / damaged" totals for the tile
create function tests.g(p uuid, g uuid) returns text language sql security definer as $$
  select coalesce((select qty::int || '/' || damaged_qty::int from public.stock where product_id = p and godown_id = g), 'none')
$$;
grant execute on function tests.g(uuid, uuid) to authenticated;
create function tests.t(p uuid) returns text language sql security definer as $$
  select total_qty::int || '/' || damaged_total::int from public.products where id = p
$$;
grant execute on function tests.t(uuid) to authenticated;
create function tests.consistent() returns boolean language sql security definer as $$
  select not exists (
    select 1 from public.products p
    where p.total_qty <> coalesce((select sum(s.qty) from public.stock s where s.product_id = p.id), 0)
       or p.damaged_total <> coalesce((select sum(s.damaged_qty) from public.stock s where s.product_id = p.id), 0)
  )
$$;
grant execute on function tests.consistent() to authenticated;
create function tests.status(p_no text) returns text language sql security definer as $$
  select status from public.damage_reports where report_no = p_no
$$;
grant execute on function tests.status(text) to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}'),
  ('00000000-0000-0000-0000-0000000000b2', 'staff2@test.local', '{}');
insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x4');
insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-00000000600d', 'Main'),
  ('00000000-0000-0000-0000-00000000600e', 'Shop');
insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'DM1', 'piece', 6);
-- Files the users "uploaded".
insert into storage.objects (bucket_id, name) values
  ('slip-uploads', '00000000-0000-0000-0000-0000000000b1/p1.jpg'),
  ('slip-uploads', '00000000-0000-0000-0000-0000000000b1/p2.jpg'),
  ('slip-uploads', '00000000-0000-0000-0000-0000000000b1/p3.pdf'),
  ('slip-uploads', '00000000-0000-0000-0000-0000000000b2/x.jpg');

-- =============================================================== admin: stock to work with
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 60, 'piece'), 60.000, '60 pieces in Main');
select is(tests.err($$update public.products set photo_paths = array['products/a/1.webp', 'products/a/2.webp'] where tile_code = 'DM1'$$), 'ok', 'admin adds extra tile photos');
select is((select cardinality(photo_paths) from public.products where tile_code = 'DM1'), 2, 'tile has 2 extra photos');
select is(tests.err($$update public.products set photo_paths = array['1','2','3','4','5','6','7','8','9'] where tile_code = 'DM1'$$), '23514', 'at most 8 extra photos');
reset role;

-- =============================================================== staff 1
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select is(tests.err($$update public.products set photo_paths = '{}' where tile_code = 'DM1'$$), 'ok', 'staff update runs…');
select is((select cardinality(photo_paths) from public.products where tile_code = 'DM1'), 2, '…but changes nothing (RLS)');

-- Slip with three files.
select is(tests.err($$select public.create_slip('[]'::jsonb, p_attachment_path => '00000000-0000-0000-0000-0000000000b1/p1.jpg', p_attachment_type => 'image',
  p_extra_paths => array['00000000-0000-0000-0000-0000000000b1/p2.jpg', '00000000-0000-0000-0000-0000000000b1/p3.pdf'])$$), 'ok', 'slip with 3 files');
select is((select cardinality(extra_attachment_paths) from public.loading_slips where attachment_path like '%/p1.jpg'), 2, 'extra files stored');
select is(tests.err($$select public.create_slip('[]'::jsonb, p_attachment_path => '00000000-0000-0000-0000-0000000000b1/p1.jpg', p_attachment_type => 'image',
  p_extra_paths => array['00000000-0000-0000-0000-0000000000b2/x.jpg'])$$), 'bad-attachment', 'someone else''s file is refused');
select is(tests.err($$select public.create_slip('[]'::jsonb, p_attachment_path => '00000000-0000-0000-0000-0000000000b1/p1.jpg', p_attachment_type => 'image',
  p_extra_paths => array['00000000-0000-0000-0000-0000000000b1/p1.jpg'])$$), 'bad-attachment', 'the same file twice is refused');
select is(tests.err($$select public.create_slip('[]'::jsonb, p_extra_paths => array['00000000-0000-0000-0000-0000000000b1/p2.jpg'])$$), 'bad-attachment', 'extras need a first file');
select is(tests.err($$select public.create_slip('[]'::jsonb, p_attachment_path => '00000000-0000-0000-0000-0000000000b1/p1.jpg', p_attachment_type => 'image',
  p_extra_paths => array['00000000-0000-0000-0000-0000000000b1/missing.jpg'])$$), 'bad-attachment', 'a file that was not uploaded is refused');

-- Damage reports.
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 12, 'Broken corners after unloading',
  array['00000000-0000-0000-0000-0000000000b1/p1.jpg', '00000000-0000-0000-0000-0000000000b1/p2.jpg'])$$), 'ok', 'staff reports 12 damaged pieces with 2 photos');
select is(tests.status('DMG-000001'), 'pending', 'report waits for the admin');
select is(tests.g('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '60/0', 'stock unchanged until approved');
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1, 'x')$$), 'bad-request', 'a reason is needed');
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1.5, 'Cracked')$$), 'invalid-quantity', 'pieces must be whole');
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1, 'Cracked', array['00000000-0000-0000-0000-0000000000b2/x.jpg'])$$), 'bad-attachment', 'photos must be your own');
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1, 'Cracked', null, true)$$), 'forbidden', 'staff cannot approve their own report');
select is(tests.err($$select public.approve_damage_report(1, 1)$$), 'forbidden', 'staff cannot approve');
select is(tests.err($$select public.resolve_damage('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1, 'write_off')$$), 'forbidden', 'staff cannot write off');
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 2, 'Chipped edge')$$), 'ok', 'second report (DMG-000002)');
select is(tests.err($$select public.cancel_damage_report(2, 1)$$), 'ok', 'reporter withdraws it');
select is(tests.status('DMG-000002'), 'cancelled', 'withdrawn');
select is((select count(*)::int from public.damage_reports), 2, 'staff 1 sees own reports');
reset role;

-- =============================================================== staff 2
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select count(*)::int from public.damage_reports), 0, 'staff 2 does not see others'' reports');
select is(tests.err($$select public.cancel_damage_report(1, 1)$$), 'not-found', 'and cannot cancel them');
select is(tests.err($$insert into public.damage_reports (product_id, godown_id, qty, unit, reason) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 1, 'piece', 'direct')$$), '42501', 'no direct inserts');
reset role;

-- =============================================================== admin
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.damage_reports), 2, 'admin sees every report');
select is(tests.err($$select public.approve_damage_report(1, 99)$$), 'stale', 'old version refused');
select is(tests.err($$select public.approve_damage_report(1, 1, 'Checked')$$), 'ok', 'admin approves DMG-000001');
select is(tests.status('DMG-000001'), 'approved', 'approved');
select is(tests.g('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '48/12', 'Main: 48 good, 12 damaged');
select is(tests.t('00000000-0000-0000-0000-0000000000f1'), '48/12', 'tile totals: 48 good, 12 damaged');
select is((select decided_by::text from public.damage_reports where id = 1), '00000000-0000-0000-0000-0000000000a1', 'who approved is recorded');
select is(tests.err($$select public.approve_damage_report(1, 2)$$), 'already-approved', 'cannot approve twice');
select is(tests.err($$select public.approve_damage_report(2, 2)$$), 'wrong-status', 'cancelled report cannot be approved');
select is((select qty_change::int || ' ' || kind from public.stock_movements where kind = 'damage'), '-12 damage', 'ledger row for the damage');

-- A slip can't load damaged pieces.
select is(tests.err($$select public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":50,"unit":"piece"}]'::jsonb, p_submit => false)$$), 'ok', 'slip for 50');
select is(tests.err($$select public.finalize_slip((select id from public.loading_slips where status = 'draft' and source = 'manual'), 1)$$), 'insufficient-stock', 'only 48 good pieces can be loaded');

-- Not more than the good stock can be marked damaged.
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600e', 5, 'Wet boxes', null, true)$$), 'insufficient-stock', 'Shop has nothing to damage');

-- Admin reports and approves at once.
select is(tests.err($$select public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 6, 'Box fell', null, true)$$), 'ok', 'admin report approved at once');
select is(tests.g('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '42/18', 'Main: 42 good, 18 damaged');

-- Resolve damaged stock.
select is(tests.err($$select public.resolve_damage('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 19, 'write_off')$$), 'insufficient-damaged', 'cannot write off more than is damaged');
select is(tests.err($$select public.resolve_damage('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 10, 'write_off', 'Thrown away')$$), 'ok', 'write off 10');
select is(tests.g('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '42/8', 'good unchanged, 8 still damaged');
select is(tests.err($$select public.resolve_damage('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 3, 'repaired')$$), 'ok', '3 repaired');
select is(tests.g('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d'), '45/5', 'repaired pieces are good stock again');
select is(tests.t('00000000-0000-0000-0000-0000000000f1'), '45/5', 'tile totals follow');
select is((select string_agg(txn_no || ':' || kind, ',' order by id) from public.damage_resolutions), 'DMR-000001:write_off,DMR-000002:repaired', 'resolution history');
select is((select count(*)::int from public.stock_movements where kind = 'damage_repaired'), 1, 'repair is in the ledger');
select ok(tests.consistent(), 'stored totals match the stock rows');
select is((select damaged_pieces::int from public.company_stock_summary() where company_name = 'Atom'), 5, 'company summary shows damaged pieces');
select ok(exists (select 1 from public.audit_logs where action = 'damage.approve') and exists (select 1 from public.audit_logs where action = 'damage.write_off'), 'activity log has damage entries');
select is(tests.err($$select public.reject_damage_report(1, 2, 'no')$$), 'wrong-status', 'an approved report cannot be rejected');
reset role;

select * from finish();
rollback;
