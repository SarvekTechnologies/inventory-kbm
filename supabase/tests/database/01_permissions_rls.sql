-- Permissions and Row Level Security.
-- Runs with `supabase test db`; everything happens in one transaction that is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Start from empty master data (the local seed adds sample rows; rolled back at the end).
truncate public.companies, public.sizes, public.categories, public.godowns cascade;

-- Helper: run SQL as the current role and return the error's hint code (or SQLSTATE), or 'ok'.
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

-- Users: admin, two staff, one deactivated staff.
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}', '{"full_name":"Staff One"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'staff2@test.local', '{"role":"superuser"}', '{"full_name":"Staff Two"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'gone@test.local', '{}', '{"full_name":"Gone"}');
update public.profiles set active = false where id = '00000000-0000-0000-0000-0000000000c1';

select is((select role::text from public.profiles where id = '00000000-0000-0000-0000-0000000000a1'), 'admin', 'admin role comes from app_metadata');
select is((select role::text from public.profiles where id = '00000000-0000-0000-0000-0000000000b2'), 'staff', 'unknown role becomes staff');

insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x2');
insert into public.godowns (id, name) values ('00000000-0000-0000-0000-00000000600d', 'Main');
insert into public.products (id, company_id, size_id, tile_code) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'AT101');

-- ------------------------------------------------------------------ anon
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(tests.err('select 1 from public.products'), '42501', 'anon cannot read products');
select is(tests.err('select 1 from public.companies'), '42501', 'anon cannot read companies');
select is(tests.err($$select public.create_slip('[]'::jsonb)$$), '42501', 'anon cannot call create_slip');
reset role;

-- ----------------------------------------------------------------- staff
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.products), 1, 'staff can read products');
select is((select count(*)::int from public.profiles), 1, 'staff sees only their own profile');
select is(tests.err($$insert into public.companies (name) values ('Hack')$$), '42501', 'staff cannot add a company');
select is(tests.err($$update public.products set tile_code = 'X' where true$$), 'ok', 'staff product update runs…');
select is((select tile_code from public.products), 'AT101', '…but changes nothing (RLS)');
select is(tests.err('update public.stock set qty = 5 where true'), '42501', 'staff cannot write stock');
select is(tests.err($$insert into public.stock (product_id, godown_id, qty) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 9)$$), '42501', 'staff cannot insert stock');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 5, 'piece')$$), 'forbidden', 'staff cannot receive stock');
select is(tests.err($$select public._apply_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 5, 'receipt')$$), '42501', 'internal stock function is not callable');
select is(tests.err($$select public.import_products('[{"row":1}]'::jsonb)$$), 'forbidden', 'staff cannot import');
select is(tests.err($$insert into public.slip_counters values (current_date, 99)$$), '42501', 'staff cannot touch slip counters');
reset role;

-- --------------------------------------------------------------- admin
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is(tests.err($$insert into public.companies (name) values ('Kajaria')$$), 'ok', 'admin can add a company');
select is(tests.err($$insert into public.companies (name) values ('  kajaria ')$$), '23505', 'company names are unique ignoring case/spaces');
select is(tests.err('update public.products set total_qty = 999 where true'), '42501', 'even admin cannot set total_qty directly');
select is(tests.err('update public.stock set qty = 5 where true'), '42501', 'even admin cannot write stock directly');
select is(tests.err($$select public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 50, 'piece', 'opening')$$), 'ok', 'admin can receive stock');
select is((select count(*)::int from public.profiles), 4, 'admin sees all profiles');
reset role;

-- ------------------------------------------------------------- inactive
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.products), 0, 'deactivated user sees no products');
select is((select count(*)::int from public.stock), 0, 'deactivated user sees no stock');
select is(tests.err($$select public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":1,"unit":"piece"}]'::jsonb)$$), 'forbidden', 'deactivated user cannot create slips');
reset role;

-- ---------------------------------------------------------- slip visibility
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(tests.err($$select public.create_slip('[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":2,"unit":"piece"}]'::jsonb, 'Ramesh')$$), 'ok', 'staff can create a slip');
select is((select count(*)::int from public.loading_slips), 1, 'staff sees their slip');
select is((select count(*)::int from public.loading_slip_items), 1, 'staff sees their slip lines');
select is((select count(*)::int from public.stock_movements), 0, 'staff cannot read the ledger');
select is((select count(*)::int from public.audit_logs), 0, 'staff cannot read the audit log');
reset role;
select set_config('tests.slip_id', (select id::text from public.loading_slips limit 1), true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select count(*)::int from public.loading_slips), 0, 'other staff cannot see the slip');
select is((select count(*)::int from public.loading_slip_items), 0, 'other staff cannot see its lines');
select is(tests.err(format('select public.cancel_slip(%L, null)', current_setting('tests.slip_id'))), 'not-found', 'other staff cannot cancel the slip');
reset role;
select is((select status::text from public.loading_slips), 'submitted', 'slip is still submitted');

-- Older than two days: hidden from its owner, still visible to admin.
update public.loading_slips set created_at = now() - interval '3 days';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.loading_slips), 0, 'staff no longer sees slips older than 2 days');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.loading_slips), 1, 'admin sees all slips');
reset role;

-- Server (service role) can manage profiles and write audit entries.
select ok(has_table_privilege('service_role', 'public.profiles', 'update'), 'service role can update profiles');
select ok(has_table_privilege('service_role', 'public.audit_logs', 'insert'), 'service role can write audit entries');
select ok(not has_function_privilege('anon', 'public.company_stock_summary()', 'execute'), 'anon cannot call company_stock_summary');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select ok((select count(*) from public.company_stock_summary()) >= 1, 'staff can read the company summary');
reset role;

select * from finish();
rollback;
