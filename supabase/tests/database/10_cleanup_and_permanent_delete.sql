-- 5-day extra data cleanup, 5-day history cutoff, staff deletion FK handling,
-- and permanent delete RPCs across all tables (migration 22).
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
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}', '{"full_name":"Staff One"}');

insert into public.companies (id, name) values
  ('00000000-0000-0000-0000-00000000c0a1', 'Atom'),
  ('00000000-0000-0000-0000-00000000c0a2', 'Beta');
insert into public.sizes (id, label) values
  ('00000000-0000-0000-0000-000000005121', '2x2'),
  ('00000000-0000-0000-0000-000000005122', '2x4');
insert into public.categories (id, name) values
  ('00000000-0000-0000-0000-00000000ca01', 'Wall');
insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-000000006001', 'Godown A'),
  ('00000000-0000-0000-0000-000000006002', 'Godown B');
insert into public.display_locations (id, area) values
  ('00000000-0000-0000-0000-0000000000d1', 'Front Display');

insert into public.products (id, company_id, size_id, category_id, tile_code, stock_unit, pieces_per_box) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', '00000000-0000-0000-0000-00000000ca01', 'AT-1', 'piece', 6),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c0a2', '00000000-0000-0000-0000-000000005122', '00000000-0000-0000-0000-00000000ca01', 'BT-1', 'box', null);

-- Seed stock, display, damage, and slips
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 30, 'piece')) = 30, 'seed AT-1 in Godown A');
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006002', 12, 'piece')) = 12, 'seed AT-1 in Godown B');
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000006001', 10, 'box')) = 10, 'seed BT-1 in Godown A');
select ok((public.transfer_to_display('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', '00000000-0000-0000-0000-0000000000d1', 4) ->> 'txn_no') like 'DSP-%', 'move AT-1 to display');
select ok((public.create_damage_report('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 2, 'Chipped', null, true) ->> 'status') = 'approved', 'damage report approved');
select ok((public.resolve_damage('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 1, 'write_off', 'Broken') ->> 'txn_no') like 'DMR-%', 'write off 1 pc');

-- Staff submits a slip, admin finalizes it
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select set_config('tests.s1', (public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-000000006001","qty":6,"unit":"piece"}]'::jsonb) ->> 'id'), true);
select set_config('tests.s_old', (public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-000000006002","qty":2,"unit":"piece"}]'::jsonb) ->> 'id'), true);

-- Staff cannot call cleanup or permanent delete RPCs
select is(tests.err('select * from public.begin_extra_data_cleanup()'), 'forbidden', 'staff blocked from begin_extra_data_cleanup');
select is(tests.err($$select public.delete_product_permanently('00000000-0000-0000-0000-0000000000f1')$$), 'forbidden', 'staff blocked from delete_product_permanently');
select is(tests.err(format('select public.delete_slip_permanently(%L)', current_setting('tests.s1'))), 'forbidden', 'staff blocked from delete_slip_permanently');
select is(tests.err($$select public.delete_master_permanently('companies', '00000000-0000-0000-0000-00000000c0a1')$$), 'forbidden', 'staff blocked from delete_master_permanently');
select is(tests.err('select public.clear_audit_logs()'), 'forbidden', 'staff blocked from clear_audit_logs');

-- Admin finalizes s1
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select ok((public.finalize_slip(current_setting('tests.s1')::uuid, 1) ->> 'status') = 'finalized', 'finalize s1');

-- Age s_old, old audit rows, old display_movements, old damage_resolutions, old damage_reports beyond 5 days
reset role;
update public.loading_slips set created_at = now() - interval '7 days' where id = current_setting('tests.s_old')::uuid;
insert into public.audit_logs (action, entity_type, created_at) values ('old.event', 'test', now() - interval '6 days');
insert into public.display_movements (kind, product_id, godown_id, location_id, qty, unit, group_id, created_at)
  values ('transfer', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', '00000000-0000-0000-0000-0000000000d1', 1, 'piece', gen_random_uuid(), now() - interval '6 days');
insert into public.damage_resolutions (kind, product_id, godown_id, qty, unit, created_at)
  values ('write_off', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 1, 'piece', now() - interval '6 days');
insert into public.damage_reports (status, product_id, godown_id, qty, unit, reason, photo_paths, created_at)
  values
    ('rejected', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 1, 'piece', 'Old rejected', '{}', now() - interval '6 days'),
    ('pending', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 1, 'piece', 'Old pending', '{}', now() - interval '6 days');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

-- slip_finalization_history shows only last 5 days (s1 included, s_old excluded)
select is((select count(*)::int from public.slip_finalization_history()), 1, 'slip_finalization_history hides slips older than 5 days');

-- 5-day extra cleanup prunes >5 day audit, display_movements, damage_resolutions, closed damage_reports, and keeps pending + recent
select is((select count(*)::int from public.begin_extra_data_cleanup(5)), 1, 'begin_extra_data_cleanup acquires lock');
select is((select count(*)::int from public.begin_extra_data_cleanup(5)), 0, 'second begin_extra_data_cleanup same day returns empty');
select is(
  (public.finish_extra_data_cleanup('{}'::bigint[], 5) ->> 'audit_deleted')::int,
  1,
  'finish_extra_data_cleanup deletes old audit row'
);
select ok(not exists (select 1 from public.audit_logs where action = 'old.event'), 'old audit deleted');
select ok(exists (select 1 from public.audit_logs where action = 'slip.finalize'), 'recent audit kept');
select is((select count(*)::int from public.display_movements), 1, 'old display movement deleted, recent kept');
select is((select count(*)::int from public.damage_resolutions), 1, 'old damage resolution deleted, recent kept');
select ok(exists (select 1 from public.damage_reports where reason = 'Old pending'), 'old pending damage report kept');
select ok(not exists (select 1 from public.damage_reports where reason = 'Old rejected'), 'old closed damage report deleted');

-- Permanent delete slip (finalized slip + its stock_movements)
select ok((public.delete_slip_permanently(current_setting('tests.s1')::uuid) ->> 'slip_no') is not null, 'delete finalized slip permanently');
select is((select count(*)::int from public.loading_slips where id = current_setting('tests.s1')::uuid), 0, 'slip deleted from DB');
select is((select count(*)::int from public.stock_movements where slip_id = current_setting('tests.s1')::uuid), 0, 'slip movements deleted from DB');

-- Permanent delete godown recalculates affected product totals (Godown A had 18 good, 4 display, 1 damaged; Godown B has 12 good)
select is((public.master_delete_impact('godowns', '00000000-0000-0000-0000-000000006001') ->> 'stock_rows')::int, 2, 'impact shows 2 stock rows in Godown A');
select ok((public.delete_master_permanently('godowns', '00000000-0000-0000-0000-000000006001') ->> 'name') = 'Godown A', 'delete Godown A permanently');
select is((select total_qty::int || '/' || display_total::int || '/' || damaged_total::int from public.products where id = '00000000-0000-0000-0000-0000000000f1'), '12/0/0', 'AT-1 totals recalculated after godown deletion');
select is((select total_qty::int from public.products where id = '00000000-0000-0000-0000-0000000000f2'), 0, 'BT-1 total recalculated to 0');

-- Permanent delete category keeps products with category_id = null
select ok((public.delete_master_permanently('categories', '00000000-0000-0000-0000-00000000ca01') ->> 'name') = 'Wall', 'delete category permanently');
select is((select category_id from public.products where id = '00000000-0000-0000-0000-0000000000f1'), null::uuid, 'product keeps existing with null category');

-- Permanent delete product & company & size & display location & audit clear
select ok((public.delete_product_permanently('00000000-0000-0000-0000-0000000000f1') ->> 'tile_code') = 'AT-1', 'delete AT-1 permanently even with history');
select is((select count(*)::int from public.products where id = '00000000-0000-0000-0000-0000000000f1'), 0, 'AT-1 gone from DB');
select ok((public.delete_master_permanently('companies', '00000000-0000-0000-0000-00000000c0a2') ->> 'name') = 'Beta', 'delete company Beta and its tile BT-1 permanently');
select is((select count(*)::int from public.products where id = '00000000-0000-0000-0000-0000000000f2'), 0, 'BT-1 cascaded cleanly');
select ok((public.delete_display_location_permanently('00000000-0000-0000-0000-0000000000d1') ->> 'label') = 'Front Display', 'delete display location permanently');
select ok((public.clear_audit_logs() ->> 'deleted')::int >= 1, 'clear_audit_logs removes audit entries');
select is((select count(*)::int from public.audit_logs), 0, 'audit_logs empty after clear');

-- Staff profile deletion leaves slips with created_by = null
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-0000000000b1';
select is((select count(*)::int from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'), 0, 'profile deleted on user delete');
select is((select created_by from public.loading_slips where id = current_setting('tests.s_old')::uuid), null::uuid, 'slip created_by becomes null cleanly');

-- Anon denied
set local role anon;
select is(tests.err($$select public.delete_product_permanently('00000000-0000-0000-0000-0000000000f1')$$), '42501', 'anon denied');

select * from finish();
rollback;
