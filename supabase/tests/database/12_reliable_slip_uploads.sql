-- Reliable, idempotent, resumable slip uploads (migrations 24-25).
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
  ('00000000-0000-0000-0000-0000000000b1', 'staff1@test.local', '{}', '{"full_name":"Staff One"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'staff2@test.local', '{}', '{"full_name":"Staff Two"}');

insert into public.companies (id, name) values ('00000000-0000-0000-0000-00000000c0a1', 'Atom');
insert into public.sizes (id, label) values ('00000000-0000-0000-0000-00000000512e', '2x2');
insert into public.godowns (id, name) values ('00000000-0000-0000-0000-00000000600d', 'Main');
insert into public.products (id, company_id, size_id, tile_code, stock_unit, pieces_per_box) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-00000000512e', 'AT101', 'piece', 6);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is(public.receive_stock('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000600d', 30, 'piece'), 30.000, 'seed 30 pcs');
reset role;

-- Anon blocked from upload RPCs
set local role anon;
select is(tests.err($$select public.init_slip_upload('11111111-1111-1111-1111-111111111111', 'idem-key-0001', '[]'::jsonb)$$), '42501', 'anon blocked from init_slip_upload');
select is(tests.err($$select public.check_duplicate_slip('abc')$$), '42501', 'anon blocked from check_duplicate_slip');
reset role;

-- Staff creates pre-transfer DB record before storage upload
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select set_config('tests.init1', (public.init_slip_upload(
  '11111111-1111-1111-1111-111111111111'::uuid,
  'idem-key-1111-aaaa',
  '[{"file_index":0,"file_type":"image","mime_type":"image/webp","original_name":"slip1.jpg","original_size":4200000,"upload_size":310000,"checksum_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","has_preview":true},
    {"file_index":1,"file_type":"pdf","mime_type":"application/pdf","original_name":"slip2.pdf","original_size":15000000,"upload_size":15000000,"checksum_sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","has_preview":false}]'::jsonb,
  'Ramesh Traders',
  'RJ14 AB 1234',
  'Fragile',
  'fp-slip-1'
))::text, true);

select is((current_setting('tests.init1')::jsonb ->> 'status'), 'uploading', 'pre-transfer slip status is uploading');
select is((current_setting('tests.init1')::jsonb ->> 'upload_status'), 'QUEUED', 'pre-transfer upload_status is QUEUED');
select is((current_setting('tests.init1')::jsonb ->> 'already_exists')::boolean, false, 'first init creates new record');
select is(jsonb_array_length(current_setting('tests.init1')::jsonb -> 'files'), 2, 'two upload file rows reserved');
select ok(
  ((current_setting('tests.init1')::jsonb -> 'files' -> 0 ->> 'storage_path') like '00000000-0000-0000-0000-0000000000b1/11111111-1111-1111-1111-111111111111/0-%.webp'),
  'reserved non-overwriting storage path in staff folder'
);
select ok(
  ((current_setting('tests.init1')::jsonb -> 'files' -> 0 ->> 'preview_path') like '00000000-0000-0000-0000-0000000000b1/11111111-1111-1111-1111-111111111111/0-%-preview.webp'),
  'reserved preview path for image'
);
select is((current_setting('tests.init1')::jsonb -> 'files' -> 1 ->> 'preview_path'), null, 'PDF has no preview path');

-- Idempotent retry of init_slip_upload returns existing record without creating a duplicate
select set_config('tests.init1_retry', (public.init_slip_upload(
  '11111111-1111-1111-1111-111111111111'::uuid,
  'idem-key-1111-aaaa',
  '[{"file_index":0,"file_type":"image","mime_type":"image/webp","original_name":"slip1.jpg","original_size":4200000,"upload_size":310000,"checksum_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","has_preview":true}]'::jsonb,
  'Ramesh Traders', null, null, 'fp-slip-1'
))::text, true);
select is((current_setting('tests.init1_retry')::jsonb ->> 'already_exists')::boolean, true, 'idempotent retry returns already_exists=true');
select is((current_setting('tests.init1_retry')::jsonb ->> 'slip_no'), (current_setting('tests.init1')::jsonb ->> 'slip_no'), 'idempotent retry keeps same slip_no');
select is((select count(*)::int from public.loading_slips), 1, 'no duplicate slip row created');

-- Reusing same slip_id with a different idempotency key is refused (never overwrite)
select is(tests.err($$select public.init_slip_upload(
  '11111111-1111-1111-1111-111111111111'::uuid,
  'idem-key-different',
  '[{"file_index":0,"file_type":"pdf","mime_type":"application/pdf","original_name":"x.pdf","original_size":100,"upload_size":100,"checksum_sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","has_preview":false}]'::jsonb
)$$), 'duplicate-slip-id', 'cannot overwrite existing slip_id with different key');

-- Duplicate content fingerprint blocked unless p_allow_duplicate = true
select is(tests.err($$select public.init_slip_upload(
  '22222222-2222-2222-2222-222222222222'::uuid,
  'idem-key-2222-bbbb',
  '[{"file_index":0,"file_type":"pdf","mime_type":"application/pdf","original_name":"dup.pdf","original_size":100,"upload_size":100,"checksum_sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","has_preview":false}]'::jsonb,
  null, null, null, 'fp-slip-1', false
)$$), 'duplicate-slip', 'duplicate fingerprint rejected by default');
select is((public.check_duplicate_slip('fp-slip-1') ->> 'duplicate')::boolean, true, 'check_duplicate_slip detects active upload');

-- Lifecycle transitions: QUEUED -> UPLOADING -> PAUSED -> UPLOADING
select is(
  (public.update_slip_upload_state(
    '11111111-1111-1111-1111-111111111111'::uuid,
    'UPLOADING',
    null,
    '[{"file_index":0,"upload_status":"UPLOADING","bytes_uploaded":150000,"tus_upload_url":"https://example.supabase.co/storage/v1/upload/resumable/abc"}]'::jsonb
  ) ->> 'upload_status'),
  'UPLOADING',
  'transition to UPLOADING'
);
select is(
  (public.update_slip_upload_state(
    '11111111-1111-1111-1111-111111111111'::uuid,
    'PAUSED',
    null,
    '[{"file_index":0,"upload_status":"PAUSED","bytes_uploaded":150000}]'::jsonb
  ) ->> 'upload_status'),
  'PAUSED',
  'transition to PAUSED preserves progress'
);

-- Cannot complete or mark STORED before files exist in storage.objects
select is(tests.err($$select public.mark_slip_upload_stored('11111111-1111-1111-1111-111111111111'::uuid)$$), 'storage-unverified', 'mark_slip_upload_stored blocks when storage is missing');
select is(tests.err($$select public.complete_slip_upload('11111111-1111-1111-1111-111111111111'::uuid)$$), 'storage-unverified', 'complete_slip_upload blocks when storage is missing');

-- Simulate partial storage (only file 0 uploaded): reconcile shows 1 stored, 1 missing
reset role;
insert into storage.objects (bucket_id, name, owner)
values
  ('slip-uploads', (current_setting('tests.init1')::jsonb -> 'files' -> 0 ->> 'storage_path'), '00000000-0000-0000-0000-0000000000b1'),
  ('slip-uploads', (current_setting('tests.init1')::jsonb -> 'files' -> 0 ->> 'preview_path'), '00000000-0000-0000-0000-0000000000b1');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(((public.reconcile_slip_uploads(array['11111111-1111-1111-1111-111111111111'::uuid]) -> 0 -> 'files' -> 0 ->> 'stored_in_storage')::boolean), true, 'reconcile sees file 0 stored');
select is(((public.reconcile_slip_uploads(array['11111111-1111-1111-1111-111111111111'::uuid]) -> 0 -> 'files' -> 1 ->> 'stored_in_storage')::boolean), false, 'reconcile sees file 1 missing');
select is(tests.err($$select public.complete_slip_upload('11111111-1111-1111-1111-111111111111'::uuid)$$), 'storage-unverified', 'complete still refuses when file 1 missing');

-- Other staff cannot see or reconcile staff1's upload
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select count(*)::int from public.slip_upload_files), 0, 'other staff cannot see slip_upload_files');
select is(tests.err($$select public.complete_slip_upload('11111111-1111-1111-1111-111111111111'::uuid)$$), 'not-found', 'other staff cannot complete slip');

-- While still uploading, admin today_slips_summary excludes it from created_today and waiting_slips
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((public.today_slips_summary() ->> 'created_today')::int, 0, 'today_slips_summary excludes uploading slips');
select is((public.admin_dashboard_summary() ->> 'waiting_slips')::int, 0, 'dashboard excludes uploading slips');
reset role;

-- Finish uploading file 1 to storage.objects
insert into storage.objects (bucket_id, name, owner)
values ('slip-uploads', (current_setting('tests.init1')::jsonb -> 'files' -> 1 ->> 'storage_path'), '00000000-0000-0000-0000-0000000000b1');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

-- STORED -> REGISTERED -> COMPLETED
select is(
  (public.mark_slip_upload_stored('11111111-1111-1111-1111-111111111111'::uuid) ->> 'upload_status'),
  'STORED',
  'mark_slip_upload_stored transitions to STORED after verification'
);
select set_config('tests.done1', (public.complete_slip_upload('11111111-1111-1111-1111-111111111111'::uuid, 'idem-key-1111-aaaa'))::text, true);
select is((current_setting('tests.done1')::jsonb ->> 'status'), 'submitted', 'completed upload becomes submitted');
select is((current_setting('tests.done1')::jsonb ->> 'upload_status'), 'COMPLETED', 'upload_status is COMPLETED');
select is((current_setting('tests.done1')::jsonb ->> 'already_completed')::boolean, false, 'first completion sets already_completed=false');

-- Repeating complete_slip_upload (lost HTTP confirmation) is idempotent
select set_config('tests.done1_again', (public.complete_slip_upload('11111111-1111-1111-1111-111111111111'::uuid, 'idem-key-1111-aaaa'))::text, true);
select is((current_setting('tests.done1_again')::jsonb ->> 'already_completed')::boolean, true, 'repeated complete is idempotent');
select is((current_setting('tests.done1_again')::jsonb ->> 'version')::int, (current_setting('tests.done1')::jsonb ->> 'version')::int, 'version unchanged on idempotent repeat');

-- Stock is completely untouched after upload completion
select is((select qty from public.stock where product_id = '00000000-0000-0000-0000-0000000000f1' and godown_id = '00000000-0000-0000-0000-00000000600d'), 30.000, 'uploading slip NEVER deducts stock');

-- Admin sees the completed slip, adds tile lines, and manually finalizes (deducting stock)
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((public.admin_dashboard_summary() ->> 'waiting_slips')::int, 1, 'completed upload appears in admin dashboard waiting slips');
select is((public.today_slips_summary() ->> 'created_today')::int, 1, 'completed upload appears in today_slips_summary');
select is(
  (public.update_slip(
    '11111111-1111-1111-1111-111111111111'::uuid,
    (current_setting('tests.done1')::jsonb ->> 'version')::int,
    '[{"product_id":"00000000-0000-0000-0000-0000000000f1","godown_id":"00000000-0000-0000-0000-00000000600d","qty":6,"unit":"piece"}]'::jsonb,
    'Ramesh Traders', 'RJ14 AB 1234', 'Verified', false
  ) ->> 'status'),
  'submitted',
  'admin extracts tile lines on uploaded slip'
);
select is(
  (public.finalize_slip('11111111-1111-1111-1111-111111111111'::uuid, 3) ->> 'status'),
  'finalized',
  'admin manually finalizes uploaded slip'
);
select is((select qty from public.stock where product_id = '00000000-0000-0000-0000-0000000000f1' and godown_id = '00000000-0000-0000-0000-00000000600d'), 24.000, 'stock deducted only on manual finalize');

-- Staff can cancel an abandoned 'uploading' slip and then re-upload same content
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select ok(
  (public.init_slip_upload(
    '33333333-3333-3333-3333-333333333333'::uuid,
    'idem-key-3333-cccc',
    '[{"file_index":0,"file_type":"pdf","mime_type":"application/pdf","original_name":"c.pdf","original_size":1000,"upload_size":1000,"checksum_sha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","has_preview":false}]'::jsonb,
    null, null, null, 'fp-slip-cancel', false
  ) ->> 'status') = 'uploading',
  'init another upload'
);
select is(
  (public.cancel_slip('33333333-3333-3333-3333-333333333333'::uuid, 1) ->> 'status'),
  'cancelled',
  'staff can cancel an incomplete uploading slip'
);
select is((public.check_duplicate_slip('fp-slip-cancel') ->> 'duplicate')::boolean, false, 'cancelled upload does not block future upload');

reset role;
select * from finish();
rollback;
