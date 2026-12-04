-- Loading slips. Creating, editing and submitting never touch stock.
-- Stock is deducted only by finalize_slip (admin), all lines or none, once.

-- Next slip number for today (India time): LS-YYYYMMDD-0001.
create function public._next_slip_no()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_no int;
begin
  insert into public.slip_counters (day, last_no) values (v_day, 1)
  on conflict (day) do update set last_no = public.slip_counters.last_no + 1
  returning last_no into v_no;
  return 'LS-' || to_char(v_day, 'YYYYMMDD') || '-' || lpad(v_no::text, 4, '0');
end
$$;

-- Locks a slip, checks it exists, is visible to the caller and that the caller saw the latest version.
create function public._lock_slip(p_slip_id uuid, p_version int)
returns public.loading_slips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
begin
  select * into v_slip from public.loading_slips s where s.id = p_slip_id for update;
  if not found or (not public.is_admin() and v_slip.created_by is distinct from auth.uid()) then
    perform public._fail('not-found', 'Slip not found.');
  end if;
  if p_version is not null and v_slip.version <> p_version then
    perform public._fail('stale', 'This slip was changed by someone else. Reload it and try again.');
  end if;
  return v_slip;
end
$$;

-- Replaces a slip's lines after validating them. p_items: [{product_id, godown_id, qty, unit}]
create function public._write_slip_items(p_slip_id uuid, p_items jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_line int := 0;
  v_product_id uuid;
  v_godown_id uuid;
  v_qty numeric;
  v_unit public.stock_unit;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    perform public._fail('bad-request', 'Slip lines are missing.');
  end if;
  if jsonb_array_length(p_items) > 50 then
    perform public._fail('too-many-lines', 'A slip can have at most 50 lines.');
  end if;

  delete from public.loading_slip_items where slip_id = p_slip_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_line := v_line + 1;
    begin
      v_product_id := (v_item ->> 'product_id')::uuid;
      v_godown_id := (v_item ->> 'godown_id')::uuid;
      v_qty := (v_item ->> 'qty')::numeric;
      v_unit := (v_item ->> 'unit')::public.stock_unit;
    exception when others then
      perform public._fail('invalid-line', format('Line %s is incomplete.', v_line));
    end;
    if v_product_id is null or v_godown_id is null or v_qty is null or v_unit is null then
      perform public._fail('invalid-line', format('Line %s is incomplete.', v_line));
    end if;
    if not exists (select 1 from public.products p where p.id = v_product_id and p.active) then
      perform public._fail('invalid-line', format('Line %s: product not found or no longer sold.', v_line));
    end if;
    if not exists (select 1 from public.godowns g where g.id = v_godown_id and g.active) then
      perform public._fail('invalid-line', format('Line %s: choose an active godown.', v_line));
    end if;
    -- Validates the quantity and that it converts exactly (raises a clear message if not).
    perform public.to_stock_unit(v_product_id, v_qty, v_unit);

    insert into public.loading_slip_items (slip_id, line_no, product_id, godown_id, qty, unit)
    values (p_slip_id, v_line, v_product_id, v_godown_id, v_qty, v_unit);
  end loop;
  return v_line;
end
$$;

-- Checks that an attachment path belongs to the caller and the file was uploaded.
create function public._check_attachment(p_path text, p_type text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_path is null then
    return;
  end if;
  if p_type not in ('image', 'pdf') then
    perform public._fail('bad-attachment', 'Upload a photo or a PDF.');
  end if;
  if split_part(p_path, '/', 1) <> auth.uid()::text then
    perform public._fail('bad-attachment', 'That file does not belong to you.');
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'slip-uploads' and o.name = p_path) then
    perform public._fail('bad-attachment', 'The uploaded file was not found. Upload it again.');
  end if;
end
$$;

-- Any active member: create a slip, optionally submitting it straight away.
-- A slip with an attachment (photo/PDF of a paper slip) may have no lines; the admin fills them in.
create function public.create_slip(
  p_items jsonb,
  p_customer_name text default null,
  p_vehicle_no text default null,
  p_notes text default null,
  p_submit boolean default true,
  p_attachment_path text default null,
  p_attachment_type text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
  v_no text;
  v_lines int;
begin
  perform public._require_member();
  perform public._check_attachment(p_attachment_path, p_attachment_type);

  v_no := public._next_slip_no();
  insert into public.loading_slips (id, slip_no, status, source, customer_name, vehicle_no, notes,
    attachment_path, attachment_type, created_by, submitted_at)
  values (
    v_id, v_no,
    case when p_submit then 'submitted'::public.slip_status else 'draft'::public.slip_status end,
    case when p_attachment_path is null then 'manual'::public.slip_source else 'upload'::public.slip_source end,
    nullif(btrim(p_customer_name), ''), nullif(btrim(p_vehicle_no), ''), nullif(btrim(p_notes), ''),
    p_attachment_path, case when p_attachment_path is null then null else p_attachment_type end,
    auth.uid(), case when p_submit then now() end
  );

  v_lines := public._write_slip_items(v_id, coalesce(p_items, '[]'::jsonb));
  if v_lines = 0 and p_attachment_path is null then
    perform public._fail('empty-slip', 'Add at least one product, or upload a photo of the slip.');
  end if;

  perform public._audit('slip.create', 'slip', v_id::text, jsonb_build_object('slip_no', v_no, 'lines', v_lines, 'submitted', p_submit));
  return jsonb_build_object('id', v_id, 'slip_no', v_no,
    'status', case when p_submit then 'submitted' else 'draft' end, 'version', 1);
end
$$;

-- Staff: edit their own draft. Admin: correct a draft or submitted slip.
create function public.update_slip(
  p_slip_id uuid,
  p_version int,
  p_items jsonb,
  p_customer_name text default null,
  p_vehicle_no text default null,
  p_notes text default null,
  p_submit boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
  v_lines int;
  v_admin boolean := public.is_admin();
begin
  perform public._require_member();
  v_slip := public._lock_slip(p_slip_id, p_version);
  if not (v_slip.status = 'draft' or (v_admin and v_slip.status = 'submitted')) then
    perform public._fail('wrong-status', 'This slip can no longer be changed.');
  end if;

  v_lines := public._write_slip_items(p_slip_id, p_items);
  if v_lines = 0 and v_slip.attachment_path is null then
    perform public._fail('empty-slip', 'Add at least one product.');
  end if;

  update public.loading_slips set
    customer_name = nullif(btrim(p_customer_name), ''),
    vehicle_no = nullif(btrim(p_vehicle_no), ''),
    notes = nullif(btrim(p_notes), ''),
    status = case when p_submit and status = 'draft' then 'submitted'::public.slip_status else status end,
    submitted_at = case when p_submit and status = 'draft' then now() else submitted_at end,
    version = version + 1
  where id = p_slip_id
  returning * into v_slip;

  perform public._audit('slip.update', 'slip', p_slip_id::text, jsonb_build_object('lines', v_lines, 'status', v_slip.status));
  return jsonb_build_object('id', v_slip.id, 'slip_no', v_slip.slip_no, 'status', v_slip.status, 'version', v_slip.version);
end
$$;

create function public.submit_slip(p_slip_id uuid, p_version int)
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
  if v_slip.status <> 'draft' then
    perform public._fail('wrong-status', 'Only a draft can be submitted.');
  end if;
  if v_slip.attachment_path is null and not exists (select 1 from public.loading_slip_items i where i.slip_id = p_slip_id) then
    perform public._fail('empty-slip', 'Add at least one product.');
  end if;
  update public.loading_slips set status = 'submitted', submitted_at = now(), version = version + 1
  where id = p_slip_id returning * into v_slip;
  perform public._audit('slip.submit', 'slip', p_slip_id::text, null);
  return jsonb_build_object('id', v_slip.id, 'slip_no', v_slip.slip_no, 'status', v_slip.status, 'version', v_slip.version);
end
$$;

-- Owner (draft/submitted) or admin: cancel. No stock change.
create function public.cancel_slip(p_slip_id uuid, p_version int)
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
  if v_slip.status not in ('draft', 'submitted') then
    perform public._fail('wrong-status', 'This slip can no longer be cancelled.');
  end if;
  update public.loading_slips set status = 'cancelled', cancelled_at = now(), version = version + 1
  where id = p_slip_id returning * into v_slip;
  perform public._audit('slip.cancel', 'slip', p_slip_id::text, null);
  return jsonb_build_object('id', v_slip.id, 'slip_no', v_slip.slip_no, 'status', v_slip.status, 'version', v_slip.version);
end
$$;

-- Admin: send a submitted slip back as rejected. No stock change.
create function public.reject_slip(p_slip_id uuid, p_version int, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
begin
  perform public._require_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    perform public._fail('reason-required', 'Write a short reason for rejecting.');
  end if;
  v_slip := public._lock_slip(p_slip_id, p_version);
  if v_slip.status <> 'submitted' then
    perform public._fail('wrong-status', 'Only a submitted slip can be rejected.');
  end if;
  update public.loading_slips set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(),
    rejected_reason = btrim(p_reason), version = version + 1
  where id = p_slip_id returning * into v_slip;
  perform public._audit('slip.reject', 'slip', p_slip_id::text, jsonb_build_object('reason', p_reason));
  return jsonb_build_object('id', v_slip.id, 'slip_no', v_slip.slip_no, 'status', v_slip.status, 'version', v_slip.version);
end
$$;

-- Admin: finalize. Deducts stock for every line in one transaction, or nothing at all.
create function public.finalize_slip(p_slip_id uuid, p_version int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
  v_item record;
  v_need record;
  v_short jsonb := '[]'::jsonb;
  v_available numeric;
begin
  perform public._require_admin();
  -- The row lock serialises concurrent finalizes; the status check then refuses the second one.
  v_slip := public._lock_slip(p_slip_id, p_version);
  if v_slip.status = 'finalized' then
    perform public._fail('already-finalized', 'This slip is already finalized.');
  end if;
  if v_slip.status not in ('draft', 'submitted') then
    perform public._fail('wrong-status', 'Only a draft or submitted slip can be finalized.');
  end if;
  if not exists (select 1 from public.loading_slip_items i where i.slip_id = p_slip_id) then
    perform public._fail('empty-slip', 'Add the products before finalizing.');
  end if;

  -- Convert every line to its product's stock unit (fails clearly if a conversion is not exact).
  for v_item in select i.id, i.product_id, i.qty, i.unit from public.loading_slip_items i where i.slip_id = p_slip_id loop
    update public.loading_slip_items set qty_stock_unit = public.to_stock_unit(v_item.product_id, v_item.qty, v_item.unit)
    where id = v_item.id;
  end loop;

  -- Make sure every stock row exists, then lock them in a fixed order (no deadlocks).
  insert into public.stock (product_id, godown_id, qty)
  select distinct i.product_id, i.godown_id, 0 from public.loading_slip_items i where i.slip_id = p_slip_id
  on conflict (product_id, godown_id) do nothing;
  perform 1 from public.stock s
  where (s.product_id, s.godown_id) in (select i.product_id, i.godown_id from public.loading_slip_items i where i.slip_id = p_slip_id)
  order by s.product_id, s.godown_id
  for update;

  -- Check everything first so the admin sees every shortage at once.
  for v_need in
    select i.product_id, i.godown_id, sum(i.qty_stock_unit) as qty, p.tile_code, p.stock_unit, g.name as godown
    from public.loading_slip_items i
    join public.products p on p.id = i.product_id
    join public.godowns g on g.id = i.godown_id
    where i.slip_id = p_slip_id
    group by i.product_id, i.godown_id, p.tile_code, p.stock_unit, g.name
  loop
    select s.qty into v_available from public.stock s where s.product_id = v_need.product_id and s.godown_id = v_need.godown_id;
    if v_available < v_need.qty then
      v_short := v_short || jsonb_build_object('product_id', v_need.product_id, 'godown_id', v_need.godown_id,
        'tile_code', v_need.tile_code, 'godown', v_need.godown, 'unit', v_need.stock_unit,
        'available', v_available, 'needed', v_need.qty);
    end if;
  end loop;
  if jsonb_array_length(v_short) > 0 then
    perform public._fail('insufficient-stock',
      format('Not enough stock for %s line(s). Nothing was deducted.', jsonb_array_length(v_short)), v_short);
  end if;

  for v_need in
    select i.product_id, i.godown_id, sum(i.qty_stock_unit) as qty
    from public.loading_slip_items i where i.slip_id = p_slip_id
    group by i.product_id, i.godown_id
    order by i.product_id, i.godown_id
  loop
    perform public._apply_stock(v_need.product_id, v_need.godown_id, -v_need.qty, 'slip_finalize', p_slip_id, p_slip_id, v_slip.slip_no);
  end loop;

  update public.loading_slips set status = 'finalized', finalized_by = auth.uid(), finalized_at = now(),
    submitted_at = coalesce(submitted_at, now()), version = version + 1
  where id = p_slip_id returning * into v_slip;

  perform public._audit('slip.finalize', 'slip', p_slip_id::text, jsonb_build_object('slip_no', v_slip.slip_no));
  return jsonb_build_object('id', v_slip.id, 'slip_no', v_slip.slip_no, 'status', v_slip.status, 'version', v_slip.version);
end
$$;

-- Admin: undo a finalized slip. Puts back exactly what was deducted, once.
create function public.reverse_slip(p_slip_id uuid, p_version int, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.loading_slips;
  v_move record;
begin
  perform public._require_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    perform public._fail('reason-required', 'Write a short reason for undoing this slip.');
  end if;
  v_slip := public._lock_slip(p_slip_id, p_version);
  if v_slip.status = 'reversed' then
    perform public._fail('already-reversed', 'This slip has already been undone.');
  end if;
  if v_slip.status <> 'finalized' then
    perform public._fail('wrong-status', 'Only a finalized slip can be undone.');
  end if;

  for v_move in
    select m.product_id, m.godown_id, sum(m.qty_change) as qty
    from public.stock_movements m
    where m.slip_id = p_slip_id and m.kind = 'slip_finalize'
    group by m.product_id, m.godown_id
    order by m.product_id, m.godown_id
  loop
    perform public._apply_stock(v_move.product_id, v_move.godown_id, -v_move.qty, 'slip_reverse', p_slip_id, p_slip_id,
      v_slip.slip_no || ' undone: ' || btrim(p_reason));
  end loop;

  update public.loading_slips set status = 'reversed', reversed_by = auth.uid(), reversed_at = now(),
    reversed_reason = btrim(p_reason), version = version + 1
  where id = p_slip_id returning * into v_slip;

  perform public._audit('slip.reverse', 'slip', p_slip_id::text, jsonb_build_object('reason', p_reason));
  return jsonb_build_object('id', v_slip.id, 'slip_no', v_slip.slip_no, 'status', v_slip.status, 'version', v_slip.version);
end
$$;

revoke execute on function
  public._next_slip_no(), public._lock_slip(uuid, int), public._write_slip_items(uuid, jsonb),
  public._check_attachment(text, text),
  public.create_slip(jsonb, text, text, text, boolean, text, text),
  public.update_slip(uuid, int, jsonb, text, text, text, boolean),
  public.submit_slip(uuid, int), public.cancel_slip(uuid, int),
  public.reject_slip(uuid, int, text), public.finalize_slip(uuid, int), public.reverse_slip(uuid, int, text)
from public, anon, authenticated;

grant execute on function
  public.create_slip(jsonb, text, text, text, boolean, text, text),
  public.update_slip(uuid, int, jsonb, text, text, text, boolean),
  public.submit_slip(uuid, int),
  public.cancel_slip(uuid, int),
  public.reject_slip(uuid, int, text),
  public.finalize_slip(uuid, int),
  public.reverse_slip(uuid, int, text)
to authenticated;
