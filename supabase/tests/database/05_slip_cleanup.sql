-- Old slip cleanup: which slips go, which stay, ledger untouched.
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
create function tests.slip(p_no text) returns text language sql security definer as $$
  select coalesce((select status || '/' || coalesce(attachment_path, '-') || '/' || (attachment_removed_at is not null)
                   from public.loading_slips where slip_no = p_no), 'gone')
$$;
grant execute on function tests.slip(text) to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local', '{"role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}');
insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x4');
insert into public.godowns (id, name) values ('00000000-0000-0000-0000-00000000600d', 'Main');
insert into public.products (id, company_id, size_id, tile_code) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'SC1');

-- Old (7 days) and new (1 day) slips in every state.
insert into public.loading_slips (id, slip_no, status, source, attachment_path, attachment_type, created_by, created_at) values
  ('00000000-0000-0000-0000-00000000e001', 'OLD-DRAFT', 'draft', 'upload', 'u/1.jpg', 'image', '00000000-0000-0000-0000-0000000000b1', now() - interval '7 days'),
  ('00000000-0000-0000-0000-00000000e002', 'OLD-REJECTED', 'rejected', 'manual', null, null, '00000000-0000-0000-0000-0000000000b1', now() - interval '7 days'),
  ('00000000-0000-0000-0000-00000000e003', 'OLD-CANCELLED', 'cancelled', 'upload', 'u/3.pdf', 'pdf', '00000000-0000-0000-0000-0000000000b1', now() - interval '7 days'),
  ('00000000-0000-0000-0000-00000000e004', 'OLD-WAITING', 'submitted', 'upload', 'u/4.jpg', 'image', '00000000-0000-0000-0000-0000000000b1', now() - interval '7 days'),
  ('00000000-0000-0000-0000-00000000e005', 'OLD-FINAL', 'finalized', 'upload', 'u/5.jpg', 'image', '00000000-0000-0000-0000-0000000000b1', now() - interval '7 days'),
  ('00000000-0000-0000-0000-00000000e006', 'OLD-FINAL-MANUAL', 'finalized', 'manual', null, null, '00000000-0000-0000-0000-0000000000b1', now() - interval '7 days'),
  ('00000000-0000-0000-0000-00000000e007', 'NEW-DRAFT', 'draft', 'upload', 'u/7.jpg', 'image', '00000000-0000-0000-0000-0000000000b1', now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000000e008', 'NEW-FINAL', 'finalized', 'upload', 'u/8.jpg', 'image', '00000000-0000-0000-0000-0000000000b1', now() - interval '1 day');
insert into public.loading_slip_items (slip_id, line_no, product_id, godown_id, qty, unit, qty_stock_unit) values
  ('00000000-0000-0000-0000-00000000e005', 1, '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 4, 'piece', 4);
insert into public.stock_movements (product_id, godown_id, kind, qty_change, qty_after, unit, slip_id) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 'slip_finalize', -4, 0, 'piece', '00000000-0000-0000-0000-00000000e005');

-- =============================================================== staff
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(tests.err($$select * from public.begin_slip_cleanup()$$), 'forbidden', 'staff cannot run the cleanup');
select is(tests.err($$select public.finish_slip_cleanup(array['00000000-0000-0000-0000-00000000e001']::uuid[])$$), 'forbidden', 'staff cannot finish one');
reset role;

-- =============================================================== admin
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select is((select string_agg(slip_no || ':' || delete_slip, ',' order by slip_no) from public.begin_slip_cleanup()),
  'OLD-CANCELLED:true,OLD-DRAFT:true,OLD-FINAL:false,OLD-REJECTED:true', 'old closed slips and old files are listed; waiting and new ones are not');
select is((select count(*)::int from public.begin_slip_cleanup()), 0, 'a second run the same day does nothing');
select is(tests.err($$select public.finish_slip_cleanup(array[]::uuid[], 0)$$), 'bad-request', 'keeping 0 days is refused');

-- The server removed the files; now finish. NEW-DRAFT and OLD-WAITING are passed too, and must be ignored.
select is(public.finish_slip_cleanup(array[
  '00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-00000000e003',
  '00000000-0000-0000-0000-00000000e004', '00000000-0000-0000-0000-00000000e005', '00000000-0000-0000-0000-00000000e006',
  '00000000-0000-0000-0000-00000000e007']::uuid[]),
  '{"deleted_slips": 3, "kept_slips_files_removed": 1}'::jsonb, '3 closed slips deleted, 1 finalized slip lost only its file');
select is(tests.slip('OLD-DRAFT'), 'gone', 'old draft deleted');
select is(tests.slip('OLD-REJECTED'), 'gone', 'old rejected deleted');
select is(tests.slip('OLD-CANCELLED'), 'gone', 'old cancelled deleted');
select is(tests.slip('OLD-WAITING'), 'submitted/u/4.jpg/false', 'slip waiting for review is kept with its file');
select is(tests.slip('OLD-FINAL'), 'finalized/-/true', 'finalized slip kept, file marked removed');
select is(tests.slip('OLD-FINAL-MANUAL'), 'finalized/-/false', 'finalized slip without a file untouched');
select is(tests.slip('NEW-DRAFT'), 'draft/u/7.jpg/false', 'new slips untouched');
select is(tests.slip('NEW-FINAL'), 'finalized/u/8.jpg/false', 'new finalized slip untouched');
select is((select count(*)::int from public.loading_slip_items where slip_id = '00000000-0000-0000-0000-00000000e005'), 1, 'finalized slip keeps its lines');
select is((select count(*)::int from public.stock_movements where slip_id = '00000000-0000-0000-0000-00000000e005'), 1, 'stock ledger untouched');
select ok(exists (select 1 from public.audit_logs where action = 'slips.cleanup'), 'cleanup is in the activity log');
reset role;

-- A finalized slip can't be deleted even directly (the ledger points at it).
select is(tests.err($$delete from public.loading_slips where slip_no = 'OLD-FINAL'$$), '23001', 'ledger protects finalized slips');

select * from finish();
rollback;
