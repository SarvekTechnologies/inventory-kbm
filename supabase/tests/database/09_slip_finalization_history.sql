-- Daily loading slips & admin finalization history RPCs (migration 21).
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
  ('00000000-0000-0000-0000-0000000000a1', 'admin1@test.local', '{"role":"admin"}', '{"full_name":"Abhay Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin2@test.local', '{"role":"admin"}', '{"full_name":"Kunal Admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}', '{"full_name":"Kaptan Staff"}');

insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-000000005121', '2x4');
insert into public.godowns (id, name) values
  ('00000000-0000-0000-0000-000000006001', 'Godown 1'),
  ('00000000-0000-0000-0000-000000006002', 'Godown 2');

insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box, sqft_per_box) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', 'AT-101', 'piece', 6, 24),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-000000005121', 'BG-10', 'bag', null, null);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000006001', 120, 'piece')) = 120, 'seed 20 boxes in Godown 1');
select ok((public.receive_stock('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000006002', 50, 'bag')) = 50, 'seed 50 bags in Godown 2');

-- Staff creates 2 slips today: Slip 1 (10 boxes AT-101 -> finalized by Admin 1), Slip 2 (5 bags BG-10 -> left pending)
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select set_config('tests.s1', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-000000006001","qty":62,"unit":"piece"}]'::jsonb,
  null, null, null, true) ->> 'id'), true);
select set_config('tests.s2', (public.create_slip(
  '[{"product_id":"00000000-0000-0000-0000-0000000000f2","godown_id":"00000000-0000-0000-0000-000000006002","qty":5,"unit":"bag"}]'::jsonb,
  null, null, null, true) ->> 'id'), true);

-- Staff cannot call admin-only history RPCs
select is(tests.err('select public.today_slips_summary()'), 'forbidden', 'staff cannot call today_slips_summary');
select is(tests.err('select * from public.slip_finalization_history()'), 'forbidden', 'staff cannot call slip_finalization_history');

-- Admin 1 finalizes Slip 1
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select ok((public.finalize_slip(current_setting('tests.s1')::uuid, 1) ->> 'status') = 'finalized', 'Admin 1 finalizes Slip 1');

-- Check today_slips_summary: 2 created, 1 finalized, 1 pending, 10 boxes + 2 loose pcs, 5 bags, 1 admin activity row
select is(
  (select (r ->> 'created_today') || '/' || (r ->> 'finalized_today') || '/' || (r ->> 'pending_slips') || '/' ||
          (r ->> 'boxes_loaded_today')::numeric::int || '+' || (r ->> 'loose_pcs_loaded_today')::numeric::int || '/' ||
          (r ->> 'boxes_finalized_today')::numeric::int || '+' || (r ->> 'loose_pcs_finalized_today')::numeric::int || '/' ||
          (r ->> 'bags_loaded_today')::numeric::int || '/' || jsonb_array_length(r -> 'admin_activity')
   from public.today_slips_summary() r),
  '2/1/1/10+2/10+2/5/1',
  'today_slips_summary computes today counts, boxes, loose pcs, bags, and admin activity'
);
select is(
  (select (r -> 'admin_activity' -> 0 ->> 'admin_name') || '/' || (r -> 'admin_activity' -> 0 ->> 'boxes_finalized')
   from public.today_slips_summary() r),
  'Abhay Admin/10',
  'today_slips_summary records actual authenticated admin identity'
);

-- Check slip_finalization_history filters
select is((select count(*)::int from public.slip_finalization_history()), 2, 'history returns both finalized and pending lines');
select is(
  (select finalized_by_name || '/' || created_by_name || '/' || tile_code || '/' || godown_name || '/' || deducted_qty::int || '/' || qty_after::int
   from public.slip_finalization_history(p_status => 'finalized', p_admin_id => '00000000-0000-0000-0000-0000000000a1'::uuid)),
  'Abhay Admin/Kaptan Staff/AT-101/Godown 1/62/58',
  'finalized history records admin, staff, product, godown, deduction, and remaining stock'
);
select is((select count(*)::int from public.slip_finalization_history(p_godown_id => '00000000-0000-0000-0000-000000006002'::uuid, p_product_q => 'bg')), 1, 'godown and product filters match');
select is((select count(*)::int from public.slip_finalization_history(p_admin_id => '00000000-0000-0000-0000-0000000000a2'::uuid)), 0, 'filtering by admin 2 returns 0');

-- Duplicate finalization is prevented; reversing keeps original finalization record intact
select is(tests.err(format('select public.finalize_slip(%L, 2)', current_setting('tests.s1'))), 'already-finalized', 'duplicate finalize blocked');
select ok((public.reverse_slip(current_setting('tests.s1')::uuid, 2, 'Test undo') ->> 'status') = 'reversed', 'reverse slip succeeds');
select is(
  (select status::text || '/' || finalized_by_name || '/' || deducted_qty::int
   from public.slip_finalization_history(p_status => 'reversed')),
  'reversed/Abhay Admin/62',
  'reversing preserves original finalization admin and deduction audit record'
);

-- Anon blocked
set local role anon;
select is(tests.err('select public.today_slips_summary()'), '42501', 'anon cannot call today_slips_summary');
select is(tests.err('select * from public.slip_finalization_history()'), '42501', 'anon cannot call slip_finalization_history');

select * from finish();
rollback;
