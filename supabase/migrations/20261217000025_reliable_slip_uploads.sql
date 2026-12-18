-- Reliable, idempotent, resumable loading-slip upload lifecycle.
-- Additive only: preserves stock deduction (finalize_slip), reversal (reverse_slip),
-- manual slips, permissions, godown management, and inventory calculations.

-- ================================================================ 1. Storage bucket limit
-- Raise slip-uploads limit to 50 MiB so large multi-page PDFs upload without modification.
update storage.buckets
set file_size_limit = 52428800
where id = 'slip-uploads';

-- ================================================================ 2. Upload lifecycle enum & columns
create type public.slip_upload_status as enum (
  'QUEUED',
  'UPLOADING',
  'STORED',
  'REGISTERED',
  'COMPLETED',
  'FAILED',
  'PAUSED',
  'NEEDS_ATTENTION'
);

alter table public.loading_slips
  add column upload_status public.slip_upload_status,
  add column idempotency_key text check (idempotency_key is null or char_length(idempotency_key) between 8 and 128),
  add column content_fingerprint text check (content_fingerprint is null or char_length(content_fingerprint) <= 128),
  add column upload_file_count smallint check (upload_file_count is null or upload_file_count between 1 and 10),
  add column upload_error text check (upload_error is null or char_length(upload_error) <= 500),
  add column preview_paths text[] not null default '{}' check (cardinality(preview_paths) <= 10),
  add column upload_started_at timestamptz,
  add column upload_stored_at timestamptz,
  add column upload_registered_at timestamptz,
  add column upload_completed_at timestamptz;

alter table public.loading_slips drop constraint if exists loading_slips_upload_has_file;
alter table public.loading_slips add constraint loading_slips_upload_has_file
  check (source = 'manual' or status in ('uploading', 'cancelled') or attachment_path is not null or attachment_removed_at is not null);

create unique index loading_slips_creator_idempotency_uidx
  on public.loading_slips (created_by, idempotency_key)
  where idempotency_key is not null;

create index loading_slips_fingerprint_idx
  on public.loading_slips (created_by, content_fingerprint, created_at desc)
  where content_fingerprint is not null;

create index loading_slips_uploading_creator_idx
  on public.loading_slips (created_by, created_at desc)
  where status = 'uploading';

-- ================================================================ 3. Per-file upload tracking table
create table public.slip_upload_files (
  id uuid primary key default gen_random_uuid(),
  slip_id uuid not null references public.loading_slips (id) on delete cascade,
  file_index smallint not null check (file_index between 0 and 9),
  created_by uuid references public.profiles (id) on delete set null,
  storage_path text not null unique check (char_length(storage_path) <= 300),
  preview_path text unique check (preview_path is null or char_length(preview_path) <= 300),
  file_type text not null check (file_type in ('image', 'pdf')),
  mime_type text not null check (char_length(mime_type) between 3 and 100),
  original_name text not null check (char_length(original_name) between 1 and 255),
  original_size bigint not null check (original_size > 0),
  upload_size bigint not null check (upload_size > 0 and upload_size <= 52428800),
  checksum_sha256 text not null check (char_length(checksum_sha256) = 64),
  upload_status public.slip_upload_status not null default 'QUEUED',
  bytes_uploaded bigint not null default 0 check (bytes_uploaded >= 0),
  tus_upload_url text check (tus_upload_url is null or char_length(tus_upload_url) <= 1000),
  error_message text check (error_message is null or char_length(error_message) <= 500),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint slip_upload_files_slip_index_key unique (slip_id, file_index)
);

create index slip_upload_files_slip_idx on public.slip_upload_files (slip_id, file_index);
create index slip_upload_files_checksum_idx on public.slip_upload_files (created_by, checksum_sha256);

create trigger slip_upload_files_updated_at
  before update on public.slip_upload_files
  for each row execute function public.set_updated_at();

alter table public.slip_upload_files enable row level security;
grant select on public.slip_upload_files to authenticated;

create policy slip_upload_files_select on public.slip_upload_files for select to authenticated
  using (exists (select 1 from public.loading_slips s where s.id = slip_id));

-- ================================================================ 4. Helper to format upload record JSON
create function public._slip_upload_snapshot(p_slip_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id,
    'slip_no', s.slip_no,
    'status', s.status,
    'upload_status', s.upload_status,
    'idempotency_key', s.idempotency_key,
    'content_fingerprint', s.content_fingerprint,
    'version', s.version,
    'upload_error', s.upload_error,
    'attachment_path', s.attachment_path,
    'extra_attachment_paths', s.extra_attachment_paths,
    'preview_paths', s.preview_paths,
    'files', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', f.id,
            'file_index', f.file_index,
            'storage_path', f.storage_path,
            'preview_path', f.preview_path,
            'file_type', f.file_type,
            'mime_type', f.mime_type,
            'original_name', f.original_name,
            'original_size', f.original_size,
            'upload_size', f.upload_size,
            'checksum_sha256', f.checksum_sha256,
            'upload_status', f.upload_status,
            'bytes_uploaded', f.bytes_uploaded,
            'tus_upload_url', f.tus_upload_url,
            'error_message', f.error_message,
            'stored_in_storage', exists (
              select 1 from storage.objects o
              where o.bucket_id = 'slip-uploads' and o.name = f.storage_path
            ),
            'preview_in_storage', case
              when f.preview_path is null then false
              else exists (
                select 1 from storage.objects o
                where o.bucket_id = 'slip-uploads' and o.name = f.preview_path
              )
            end
          )
          order by f.file_index
        )
        from public.slip_upload_files f
        where f.slip_id = s.id
      ),
      '[]'::jsonb
    )
  )
  from public.loading_slips s
  where s.id = p_slip_id
$$;

-- ================================================================ 5. Duplicate check RPC
create function public.check_duplicate_slip(p_content_fingerprint text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dup record;
begin
  perform public._require_member();
  if p_content_fingerprint is null or btrim(p_content_fingerprint) = '' then
    return jsonb_build_object('duplicate', false);
  end if;

  select s.id, s.slip_no, s.status, s.upload_status, s.created_at
  into v_dup
  from public.loading_slips s
  where s.created_by = auth.uid()
    and s.content_fingerprint = btrim(p_content_fingerprint)
    and s.status in ('uploading', 'draft', 'submitted', 'finalized')
    and s.created_at >= now() - interval '2 days'
  order by s.created_at desc
  limit 1;

  if not found then
    return jsonb_build_object('duplicate', false);
  end if;

  return jsonb_build_object(
    'duplicate', true,
    'slip_id', v_dup.id,
    'slip_no', v_dup.slip_no,
    'status', v_dup.status,
    'upload_status', v_dup.upload_status,
    'created_at', v_dup.created_at
  );
end
$$;

-- ================================================================ 6. Init upload record BEFORE transfer (idempotent)
create function public.init_slip_upload(
  p_slip_id uuid,
  p_idempotency_key text,
  p_files jsonb,
  p_customer_name text default null,
  p_vehicle_no text default null,
  p_notes text default null,
  p_content_fingerprint text default null,
  p_allow_duplicate boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.loading_slips;
  v_dup record;
  v_no text;
  v_count int;
  v_idx int := 0;
  v_item jsonb;
  v_file_index int;
  v_file_type text;
  v_mime text;
  v_name text;
  v_orig_size bigint;
  v_up_size bigint;
  v_sha text;
  v_has_preview boolean;
  v_ext text;
  v_storage_path text;
  v_preview_path text;
  v_fp text := nullif(btrim(coalesce(p_content_fingerprint, '')), '');
  v_key text := btrim(coalesce(p_idempotency_key, ''));
begin
  perform public._require_member();

  if p_slip_id is null then
    perform public._fail('bad-request', 'Slip ID is required.');
  end if;
  if char_length(v_key) < 8 or char_length(v_key) > 128 then
    perform public._fail('bad-request', 'Invalid idempotency key.');
  end if;
  if p_files is null or jsonb_typeof(p_files) <> 'array' then
    perform public._fail('bad-request', 'Slip files are required.');
  end if;

  v_count := jsonb_array_length(p_files);
  if v_count < 1 or v_count > 10 then
    perform public._fail('bad-attachment', 'Upload between 1 and 10 files per slip.');
  end if;

  -- Idempotency check 1: matching creator + idempotency_key returns existing record.
  select * into v_existing
  from public.loading_slips s
  where s.created_by = auth.uid() and s.idempotency_key = v_key
  for update;

  if found then
    return public._slip_upload_snapshot(v_existing.id) || jsonb_build_object('already_exists', true);
  end if;

  -- Idempotency check 2: slip_id already taken.
  select * into v_existing
  from public.loading_slips s
  where s.id = p_slip_id
  for update;

  if found then
    if v_existing.created_by is distinct from auth.uid() or v_existing.idempotency_key is distinct from v_key then
      perform public._fail('duplicate-slip-id', 'This slip ID already exists. Cannot overwrite an existing slip.');
    end if;
    return public._slip_upload_snapshot(v_existing.id) || jsonb_build_object('already_exists', true);
  end if;

  -- Content duplicate protection.
  if not coalesce(p_allow_duplicate, false) and v_fp is not null then
    select s.id, s.slip_no, s.status, s.upload_status
    into v_dup
    from public.loading_slips s
    where s.created_by = auth.uid()
      and s.content_fingerprint = v_fp
      and s.status in ('uploading', 'draft', 'submitted', 'finalized')
      and s.created_at >= now() - interval '2 days'
    order by s.created_at desc
    limit 1;

    if found then
      perform public._fail(
        'duplicate-slip',
        format('This slip appears identical to %s (%s).', v_dup.slip_no, v_dup.status),
        jsonb_build_object('existing_id', v_dup.id, 'existing_slip_no', v_dup.slip_no, 'existing_status', v_dup.status)
      );
    end if;
  end if;

  v_no := public._next_slip_no();

  insert into public.loading_slips (
    id, slip_no, status, source, customer_name, vehicle_no, notes,
    attachment_path, attachment_type, created_by,
    upload_status, idempotency_key, content_fingerprint, upload_file_count
  )
  values (
    p_slip_id, v_no, 'uploading'::public.slip_status, 'upload'::public.slip_source,
    nullif(left(btrim(p_customer_name), 120), ''),
    nullif(left(btrim(p_vehicle_no), 30), ''),
    nullif(left(btrim(p_notes), 1000), ''),
    null, null, auth.uid(),
    'QUEUED'::public.slip_upload_status, v_key, v_fp, v_count
  );

  for v_item in select * from jsonb_array_elements(p_files) loop
    v_file_index := (v_item ->> 'file_index')::int;
    v_file_type := v_item ->> 'file_type';
    v_mime := lower(coalesce(v_item ->> 'mime_type', ''));
    v_name := left(btrim(coalesce(v_item ->> 'original_name', 'slip')), 255);
    v_orig_size := (v_item ->> 'original_size')::bigint;
    v_up_size := (v_item ->> 'upload_size')::bigint;
    v_sha := lower(btrim(coalesce(v_item ->> 'checksum_sha256', '')));
    v_has_preview := coalesce((v_item ->> 'has_preview')::boolean, false);

    if v_file_index is distinct from v_idx then
      perform public._fail('bad-attachment', 'File order is invalid.');
    end if;
    if v_file_type not in ('image', 'pdf') then
      perform public._fail('bad-attachment', 'Upload photos (JPG, PNG, WebP) or PDFs only.');
    end if;
    if (v_file_type = 'pdf' and v_mime <> 'application/pdf')
       or (v_file_type = 'image' and v_mime not in ('image/jpeg', 'image/png', 'image/webp')) then
      perform public._fail('bad-attachment', 'Unsupported file type.');
    end if;
    if v_orig_size is null or v_orig_size <= 0 or v_up_size is null or v_up_size <= 0 or v_up_size > 52428800 then
      perform public._fail('bad-attachment', 'File size must be between 1 byte and 50 MB.');
    end if;
    if char_length(v_sha) <> 64 or v_sha !~ '^[0-9a-f]{64}$' then
      perform public._fail('bad-attachment', 'Invalid file checksum.');
    end if;
    if v_name = '' then
      v_name := 'slip-file';
    end if;

    v_ext := case
      when v_file_type = 'pdf' then 'pdf'
      when v_mime = 'image/webp' then 'webp'
      when v_mime = 'image/png' then 'png'
      else 'jpg'
    end;
    -- Unique, non-overwriting storage path scoped under the uploader's UID folder.
    v_storage_path := auth.uid()::text || '/' || p_slip_id::text || '/' || v_idx::text || '-' || gen_random_uuid()::text || '.' || v_ext;
    v_preview_path := case
      when v_has_preview and v_file_type = 'image'
        then auth.uid()::text || '/' || p_slip_id::text || '/' || v_idx::text || '-' || gen_random_uuid()::text || '-preview.webp'
      else null
    end;

    insert into public.slip_upload_files (
      slip_id, file_index, created_by, storage_path, preview_path,
      file_type, mime_type, original_name, original_size, upload_size,
      checksum_sha256, upload_status
    )
    values (
      p_slip_id, v_idx, auth.uid(), v_storage_path, v_preview_path,
      v_file_type, v_mime, v_name, v_orig_size, v_up_size,
      v_sha, 'QUEUED'::public.slip_upload_status
    );

    v_idx := v_idx + 1;
  end loop;

  perform public._audit('slip.upload.init', 'slip', p_slip_id::text,
    jsonb_build_object('slip_no', v_no, 'files', v_count));

  return public._slip_upload_snapshot(p_slip_id) || jsonb_build_object('already_exists', false);
end
$$;

-- ================================================================ 7. Update transfer state (QUEUED/UPLOADING/PAUSED/FAILED/NEEDS_ATTENTION)
create function public.update_slip_upload_state(
  p_slip_id uuid,
  p_upload_status public.slip_upload_status,
  p_error text default null,
  p_file_updates jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
  v_item jsonb;
  v_idx int;
  v_fstatus public.slip_upload_status;
begin
  perform public._require_member();
  v_slip := public._lock_slip(p_slip_id, null);

  if v_slip.upload_status = 'COMPLETED' then
    return public._slip_upload_snapshot(p_slip_id);
  end if;

  if p_upload_status not in ('QUEUED', 'UPLOADING', 'PAUSED', 'FAILED', 'NEEDS_ATTENTION') then
    perform public._fail('bad-request', 'Invalid client upload status transition.');
  end if;

  if p_file_updates is not null and jsonb_typeof(p_file_updates) = 'array' then
    for v_item in select * from jsonb_array_elements(p_file_updates) loop
      v_idx := (v_item ->> 'file_index')::int;
      v_fstatus := coalesce((v_item ->> 'upload_status')::public.slip_upload_status, p_upload_status);
      if v_fstatus not in ('QUEUED', 'UPLOADING', 'PAUSED', 'FAILED', 'NEEDS_ATTENTION') then
        v_fstatus := p_upload_status;
      end if;

      update public.slip_upload_files f
      set
        upload_status = case when f.upload_status in ('STORED', 'REGISTERED', 'COMPLETED') then f.upload_status else v_fstatus end,
        bytes_uploaded = greatest(f.bytes_uploaded, coalesce((v_item ->> 'bytes_uploaded')::bigint, f.bytes_uploaded)),
        tus_upload_url = coalesce(nullif(btrim(v_item ->> 'tus_upload_url'), ''), f.tus_upload_url),
        error_message = case
          when v_item ? 'error_message' then nullif(left(btrim(v_item ->> 'error_message'), 500), '')
          else f.error_message
        end
      where f.slip_id = p_slip_id and f.file_index = v_idx;
    end loop;
  end if;

  update public.loading_slips s
  set
    upload_status = p_upload_status,
    upload_error = case
      when p_upload_status in ('UPLOADING', 'QUEUED') and p_error is null then null
      else nullif(left(btrim(coalesce(p_error, s.upload_error)), 500), '')
    end,
    upload_started_at = coalesce(s.upload_started_at, case when p_upload_status = 'UPLOADING' then now() end)
  where s.id = p_slip_id;

  return public._slip_upload_snapshot(p_slip_id);
end
$$;

-- ================================================================ 8. Mark STORED only after verifying storage.objects
create function public.mark_slip_upload_stored(
  p_slip_id uuid,
  p_clear_missing_previews boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
  v_file record;
  v_owner text;
  v_total int := 0;
begin
  perform public._require_member();
  v_slip := public._lock_slip(p_slip_id, null);

  if v_slip.upload_status = 'COMPLETED' then
    return public._slip_upload_snapshot(p_slip_id);
  end if;

  v_owner := coalesce(v_slip.created_by, auth.uid())::text;

  for v_file in
    select * from public.slip_upload_files f where f.slip_id = p_slip_id order by f.file_index
  loop
    v_total := v_total + 1;
    if split_part(v_file.storage_path, '/', 1) <> v_owner then
      perform public._fail('bad-attachment', 'Storage path owner mismatch.');
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'slip-uploads' and o.name = v_file.storage_path
    ) then
      perform public._fail(
        'storage-unverified',
        format('File %s (%s) is not yet stored in storage.', v_file.file_index + 1, v_file.original_name),
        jsonb_build_object('missing_index', v_file.file_index, 'storage_path', v_file.storage_path)
      );
    end if;

    if v_file.preview_path is not null and p_clear_missing_previews and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'slip-uploads' and o.name = v_file.preview_path
    ) then
      update public.slip_upload_files set preview_path = null where id = v_file.id;
    end if;
  end loop;

  if v_total = 0 then
    perform public._fail('bad-attachment', 'No upload files registered for this slip.');
  end if;

  update public.slip_upload_files
  set
    upload_status = case when upload_status in ('REGISTERED', 'COMPLETED') then upload_status else 'STORED'::public.slip_upload_status end,
    bytes_uploaded = upload_size,
    verified_at = coalesce(verified_at, now()),
    error_message = null
  where slip_id = p_slip_id;

  update public.loading_slips
  set
    upload_status = case when upload_status in ('REGISTERED', 'COMPLETED') then upload_status else 'STORED'::public.slip_upload_status end,
    upload_stored_at = coalesce(upload_stored_at, now()),
    upload_error = null
  where id = p_slip_id;

  return public._slip_upload_snapshot(p_slip_id);
end
$$;

-- ================================================================ 9. Complete registration idempotently (STORED -> REGISTERED -> COMPLETED)
create function public.complete_slip_upload(
  p_slip_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
  v_file record;
  v_owner text;
  v_first_path text;
  v_first_type text;
  v_extras text[] := '{}';
  v_previews text[] := '{}';
  v_total int := 0;
begin
  perform public._require_member();
  v_slip := public._lock_slip(p_slip_id, null);

  if v_slip.source <> 'upload' then
    perform public._fail('bad-request', 'Only upload slips can be completed here.');
  end if;

  if p_idempotency_key is not null and btrim(p_idempotency_key) <> '' and v_slip.idempotency_key is distinct from btrim(p_idempotency_key) then
    perform public._fail('stale', 'Idempotency key does not match this slip.');
  end if;

  -- Idempotent return if already completed (e.g. response lost over network).
  if v_slip.upload_status = 'COMPLETED' and v_slip.status <> 'uploading' then
    return jsonb_build_object(
      'id', v_slip.id,
      'slip_no', v_slip.slip_no,
      'status', v_slip.status,
      'upload_status', v_slip.upload_status,
      'version', v_slip.version,
      'already_completed', true
    );
  end if;

  v_owner := coalesce(v_slip.created_by, auth.uid())::text;

  for v_file in
    select * from public.slip_upload_files f where f.slip_id = p_slip_id order by f.file_index
  loop
    v_total := v_total + 1;
    if split_part(v_file.storage_path, '/', 1) <> v_owner then
      perform public._fail('bad-attachment', 'Storage path owner mismatch.');
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'slip-uploads' and o.name = v_file.storage_path
    ) then
      perform public._fail(
        'storage-unverified',
        format('File %s (%s) was not found in storage.', v_file.file_index + 1, v_file.original_name),
        jsonb_build_object('missing_index', v_file.file_index, 'storage_path', v_file.storage_path)
      );
    end if;

    if v_file.file_index = 0 then
      v_first_path := v_file.storage_path;
      v_first_type := v_file.file_type;
    else
      v_extras := array_append(v_extras, v_file.storage_path);
    end if;

    if v_file.preview_path is not null and exists (
      select 1 from storage.objects o where o.bucket_id = 'slip-uploads' and o.name = v_file.preview_path
    ) then
      v_previews := array_append(v_previews, v_file.preview_path);
    else
      v_previews := array_append(v_previews, ''::text);
    end if;
  end loop;

  if v_total = 0 or v_first_path is null then
    perform public._fail('bad-attachment', 'No uploaded files found for this slip.');
  end if;

  -- Record STORED -> REGISTERED -> COMPLETED cleanly.
  update public.slip_upload_files
  set
    upload_status = 'COMPLETED'::public.slip_upload_status,
    bytes_uploaded = upload_size,
    verified_at = coalesce(verified_at, now()),
    error_message = null
  where slip_id = p_slip_id;

  update public.loading_slips
  set
    attachment_path = v_first_path,
    attachment_type = v_first_type,
    extra_attachment_paths = v_extras,
    preview_paths = v_previews,
    status = case when status = 'uploading' then 'submitted'::public.slip_status else status end,
    submitted_at = coalesce(submitted_at, now()),
    upload_status = 'COMPLETED'::public.slip_upload_status,
    upload_stored_at = coalesce(upload_stored_at, now()),
    upload_registered_at = coalesce(upload_registered_at, now()),
    upload_completed_at = now(),
    upload_error = null,
    version = version + 1
  where id = p_slip_id
  returning * into v_slip;

  perform public._audit('slip.create', 'slip', p_slip_id::text,
    jsonb_build_object('slip_no', v_slip.slip_no, 'lines', 0, 'submitted', true, 'files', v_total, 'resumable', true));

  return jsonb_build_object(
    'id', v_slip.id,
    'slip_no', v_slip.slip_no,
    'status', v_slip.status,
    'upload_status', v_slip.upload_status,
    'version', v_slip.version,
    'already_completed', false
  );
end
$$;

-- ================================================================ 10. Reconcile incomplete uploads on restart / reconnect
create function public.reconcile_slip_uploads(p_slip_ids uuid[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb := '[]'::jsonb;
  v_id uuid;
begin
  perform public._require_member();

  for v_id in
    select s.id
    from public.loading_slips s
    where s.created_by = auth.uid()
      and s.source = 'upload'
      and (
        (p_slip_ids is not null and s.id = any (p_slip_ids))
        or (p_slip_ids is null and s.status = 'uploading')
      )
    order by s.created_at desc
    limit 50
  loop
    v_result := v_result || public._slip_upload_snapshot(v_id);
  end loop;

  return v_result;
end
$$;

-- ================================================================ 11. Allow cancelling an incomplete 'uploading' slip
create or replace function public.cancel_slip(p_slip_id uuid, p_version int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
begin
  perform public._require_member();
  v_slip := public._lock_slip(p_slip_id, p_version);
  if v_slip.status not in ('uploading', 'draft', 'submitted') then
    perform public._fail('wrong-status', 'This slip can no longer be cancelled.');
  end if;

  if v_slip.status = 'uploading' then
    update public.slip_upload_files
    set upload_status = 'FAILED'::public.slip_upload_status, error_message = 'Cancelled by user'
    where slip_id = p_slip_id and upload_status <> 'COMPLETED';
  end if;

  update public.loading_slips set
    status = 'cancelled',
    cancelled_at = now(),
    upload_status = case when status = 'uploading' then 'FAILED'::public.slip_upload_status else upload_status end,
    upload_error = case when status = 'uploading' then 'Cancelled by user' else upload_error end,
    version = version + 1
  where id = p_slip_id returning * into v_slip;

  perform public._audit('slip.cancel', 'slip', p_slip_id::text, null);
  return jsonb_build_object('id', v_slip.id, 'slip_no', v_slip.slip_no, 'status', v_slip.status, 'version', v_slip.version);
end
$$;

-- ================================================================ 12. Exclude 'uploading' from today_slips_summary()
create or replace function public.today_slips_summary()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
  v_end timestamptz := v_start + interval '1 day';
begin
  perform public._require_admin();

  return (
    with item_boxes as (
      select
        i.slip_id,
        i.line_no,
        i.product_id,
        p.tile_code,
        comp.name as company_name,
        sz.label as size_label,
        i.godown_id,
        g.name as godown_name,
        p.stock_unit,
        p.pieces_per_box,
        i.qty,
        i.unit,
        i.qty_stock_unit,
        case
          when i.unit = 'box' then i.qty
          when i.unit = 'piece' and p.pieces_per_box is not null then div(i.qty, p.pieces_per_box)
          else 0
        end as boxes,
        case
          when i.unit = 'piece' and p.pieces_per_box is not null then mod(i.qty, p.pieces_per_box)
          else 0
        end as loose_pcs,
        case
          when i.unit = 'bag' or p.stock_unit = 'bag' then i.qty
          else 0
        end as bags,
        case
          when i.unit = 'piece' and p.pieces_per_box is null and p.stock_unit = 'piece' then i.qty
          else 0
        end as single_pcs
      from public.loading_slip_items i
      join public.products p on p.id = i.product_id
      join public.companies comp on comp.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      join public.godowns g on g.id = i.godown_id
    ),
    slip_lines_json as (
      select
        ib.slip_id,
        jsonb_agg(jsonb_build_object(
          'line_no', ib.line_no,
          'product_id', ib.product_id,
          'tile_code', ib.tile_code,
          'company_name', ib.company_name,
          'size_label', ib.size_label,
          'godown_id', ib.godown_id,
          'godown_name', ib.godown_name,
          'stock_unit', ib.stock_unit,
          'pieces_per_box', ib.pieces_per_box,
          'qty', ib.qty,
          'unit', ib.unit,
          'qty_stock_unit', ib.qty_stock_unit
        ) order by ib.line_no) as lines
      from item_boxes ib
      group by ib.slip_id
    ),
    today_created as (
      select
        s.id,
        s.slip_no,
        s.status,
        s.source,
        s.customer_name,
        s.vehicle_no,
        s.created_at,
        s.created_by,
        cr.full_name as created_by_name,
        s.finalized_at,
        s.finalized_by,
        fn.full_name as finalized_by_name,
        (s.attachment_path is not null) as has_attachment,
        coalesce(sl.lines, '[]'::jsonb) as lines
      from public.loading_slips s
      left join public.profiles cr on cr.id = s.created_by
      left join public.profiles fn on fn.id = s.finalized_by
      left join slip_lines_json sl on sl.slip_id = s.id
      where s.created_at >= v_start and s.created_at < v_end
        and s.status <> 'uploading'
      order by s.created_at desc, s.id desc
      limit 200
    ),
    loaded_totals as (
      select
        coalesce(sum(ib.boxes), 0) as boxes,
        coalesce(sum(ib.loose_pcs), 0) as loose_pcs,
        coalesce(sum(ib.bags), 0) as bags,
        coalesce(sum(ib.single_pcs), 0) as single_pcs
      from public.loading_slips s
      join item_boxes ib on ib.slip_id = s.id
      where s.created_at >= v_start and s.created_at < v_end
        and s.status not in ('uploading', 'cancelled', 'rejected')
    ),
    finalized_today_slips as (
      select s.id, s.finalized_by, fn.full_name as admin_name, s.finalized_at
      from public.loading_slips s
      left join public.profiles fn on fn.id = s.finalized_by
      where s.status = 'finalized'
        and s.finalized_at >= v_start and s.finalized_at < v_end
    ),
    finalized_totals as (
      select
        coalesce(sum(ib.boxes), 0) as boxes,
        coalesce(sum(ib.loose_pcs), 0) as loose_pcs,
        coalesce(sum(ib.bags), 0) as bags,
        coalesce(sum(ib.single_pcs), 0) as single_pcs
      from finalized_today_slips f
      join item_boxes ib on ib.slip_id = f.id
    ),
    admin_stats as (
      select
        f.finalized_by as admin_id,
        coalesce(f.admin_name, 'Admin') as admin_name,
        count(distinct f.id)::int as slips_finalized,
        coalesce(sum(ib.boxes), 0) as boxes_finalized,
        coalesce(sum(ib.loose_pcs), 0) as loose_pcs_finalized,
        coalesce(sum(ib.bags), 0) as bags_finalized,
        max(f.finalized_at) as last_finalized_at
      from finalized_today_slips f
      left join item_boxes ib on ib.slip_id = f.id
      group by f.finalized_by, f.admin_name
      order by count(distinct f.id) desc, coalesce(f.admin_name, 'Admin')
    )
    select jsonb_build_object(
      'ist_date', to_char(v_start at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
      'created_today', (select count(*)::int from public.loading_slips s where s.created_at >= v_start and s.created_at < v_end and s.status <> 'uploading'),
      'finalized_today', (select count(*)::int from finalized_today_slips),
      'pending_slips', (select count(*)::int from public.loading_slips s where s.status in ('submitted', 'draft')),
      'waiting_slips', (select count(*)::int from public.loading_slips s where s.status = 'submitted'),
      'boxes_loaded_today', (select boxes from loaded_totals),
      'loose_pcs_loaded_today', (select loose_pcs from loaded_totals),
      'bags_loaded_today', (select bags from loaded_totals),
      'single_pcs_loaded_today', (select single_pcs from loaded_totals),
      'boxes_finalized_today', (select boxes from finalized_totals),
      'loose_pcs_finalized_today', (select loose_pcs from finalized_totals),
      'bags_finalized_today', (select bags from finalized_totals),
      'single_pcs_finalized_today', (select single_pcs from finalized_totals),
      'admin_activity', coalesce((select jsonb_agg(to_jsonb(a)) from admin_stats a), '[]'::jsonb),
      'today_slips', coalesce((select jsonb_agg(to_jsonb(t)) from today_created t), '[]'::jsonb)
    )
  );
end
$$;

-- ================================================================ 13. Update cleanup & permanent delete to cover 'uploading' + preview_paths
create or replace function public.slip_cleanup_candidates(p_days int default 5)
returns table (slip_id uuid, slip_no text, status public.slip_status, attachment_path text, extra_paths text[], delete_slip boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_days is null or p_days < 1 then
    perform public._fail('bad-request', 'Keep slips for at least one day.');
  end if;
  return query
    select s.id, s.slip_no, s.status, s.attachment_path,
           coalesce(
             (
               select array_agg(distinct p)
               from unnest(
                 coalesce(s.extra_attachment_paths, '{}'::text[])
                 || coalesce(s.preview_paths, '{}'::text[])
                 || coalesce((
                   select array_agg(x)
                   from public.slip_upload_files f,
                        lateral unnest(array[f.storage_path, f.preview_path]) x
                   where f.slip_id = s.id and x is not null
                 ), '{}'::text[])
               ) p
               where p is not null and p <> '' and p is distinct from s.attachment_path
             ),
             '{}'::text[]
           ),
           s.status in ('uploading', 'draft', 'rejected', 'cancelled')
             and not exists (select 1 from public.stock_movements m where m.slip_id = s.id)
    from public.loading_slips s
    where s.created_at < now() - make_interval(days => p_days)
      and s.status <> 'submitted'
      and (
        s.attachment_path is not null
        or s.status in ('uploading', 'draft', 'rejected', 'cancelled')
      )
    order by s.created_at
    limit 500;
end
$$;

create or replace function public.finish_slip_cleanup(p_slip_ids uuid[], p_days int default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted int;
  v_stripped int;
begin
  perform public._require_admin();
  if p_days is null or p_days < 1 then
    perform public._fail('bad-request', 'Keep slips for at least one day.');
  end if;

  with gone as (
    delete from public.loading_slips s
    where s.id = any (p_slip_ids)
      and s.created_at < now() - make_interval(days => p_days)
      and s.status in ('uploading', 'draft', 'rejected', 'cancelled')
      and not exists (select 1 from public.stock_movements m where m.slip_id = s.id)
    returning 1
  )
  select count(*) into v_deleted from gone;

  with kept as (
    update public.loading_slips s
    set attachment_path = null, attachment_type = null, extra_attachment_paths = '{}', preview_paths = '{}', attachment_removed_at = now()
    where s.id = any (p_slip_ids)
      and s.created_at < now() - make_interval(days => p_days)
      and s.status in ('finalized', 'reversed')
      and s.attachment_path is not null
    returning 1
  )
  select count(*) into v_stripped from kept;

  if v_deleted + v_stripped > 0 then
    perform public._audit('slips.cleanup', 'slip', null,
      jsonb_build_object('deleted_slips', v_deleted, 'files_removed_from_kept_slips', v_stripped, 'older_than_days', p_days));
  end if;
  return jsonb_build_object('deleted_slips', v_deleted, 'kept_slips_files_removed', v_stripped);
end
$$;

create or replace function public.delete_slip_permanently(p_slip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip record;
  v_files text[] := '{}';
  v_upload_files text[] := '{}';
begin
  perform public._require_admin();
  select s.id, s.slip_no, s.status, s.attachment_path, s.extra_attachment_paths, s.preview_paths
  into v_slip
  from public.loading_slips s
  where s.id = p_slip_id
  for update;

  if not found then
    perform public._fail('not-found', 'Slip not found.');
  end if;

  if v_slip.attachment_path is not null then
    v_files := array_append(v_files, v_slip.attachment_path);
  end if;
  if cardinality(coalesce(v_slip.extra_attachment_paths, '{}')) > 0 then
    v_files := v_files || v_slip.extra_attachment_paths;
  end if;
  if cardinality(coalesce(v_slip.preview_paths, '{}')) > 0 then
    v_files := v_files || array(select x from unnest(v_slip.preview_paths) x where x is not null and x <> '');
  end if;

  select coalesce(array_agg(distinct x), '{}') into v_upload_files
  from public.slip_upload_files f, lateral unnest(array[f.storage_path, f.preview_path]) x
  where f.slip_id = p_slip_id and x is not null and x <> '';

  if cardinality(v_upload_files) > 0 then
    v_files := array(select distinct x from unnest(v_files || v_upload_files) x where x is not null and x <> '');
  end if;

  delete from public.stock_movements where slip_id = p_slip_id;
  delete from public.loading_slips where id = p_slip_id;

  perform public._audit('delete.slip', 'slip', p_slip_id::text,
    jsonb_build_object('slip_no', v_slip.slip_no, 'status', v_slip.status));

  return jsonb_build_object('id', p_slip_id, 'slip_no', v_slip.slip_no, 'slip_files', to_jsonb(v_files));
end
$$;

-- ================================================================ 14. Grants
revoke execute on function
  public._slip_upload_snapshot(uuid),
  public.check_duplicate_slip(text),
  public.init_slip_upload(uuid, text, jsonb, text, text, text, text, boolean),
  public.update_slip_upload_state(uuid, public.slip_upload_status, text, jsonb),
  public.mark_slip_upload_stored(uuid, boolean),
  public.complete_slip_upload(uuid, text),
  public.reconcile_slip_uploads(uuid[])
from public, anon, authenticated;

grant execute on function
  public.check_duplicate_slip(text),
  public.init_slip_upload(uuid, text, jsonb, text, text, text, text, boolean),
  public.update_slip_upload_state(uuid, public.slip_upload_status, text, jsonb),
  public.mark_slip_upload_stored(uuid, boolean),
  public.complete_slip_upload(uuid, text),
  public.reconcile_slip_uploads(uuid[])
to authenticated;
