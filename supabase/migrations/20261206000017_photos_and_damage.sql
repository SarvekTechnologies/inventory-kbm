-- 1. More than one photo per tile and per uploaded loading slip.
-- 2. Damage reports: staff report damaged stock (with photos), an admin
--    approves; approved damage moves out of good stock into a separate
--    damaged count per godown, which an admin later writes off or marks
--    repaired.
--
-- Stock in a godown is now:
--   good stock     = stock.qty            (sum: products.total_qty, as before;
--                                          slips, transfers and low stock use it)
--   damaged stock  = stock.damaged_qty    (sum: products.damaged_total, new)
-- Physical stock = total_qty + display_total + damaged_total.
-- Nothing existing is deleted or changed: new columns start empty / at 0.

-- ================================================================ photos
-- Tile: image_path stays the main photo; these are the extra ones.
alter table public.products
  add column photo_paths text[] not null default '{}'
    check (cardinality(photo_paths) <= 8);
grant update (photo_paths) on public.products to authenticated;
comment on column public.products.photo_paths is 'Extra photos (product-images bucket). image_path is the main one.';

-- Slip: attachment_path stays the first file; these are the further pages/photos.
alter table public.loading_slips
  add column extra_attachment_paths text[] not null default '{}'
    check (cardinality(extra_attachment_paths) <= 9);
alter table public.loading_slips
  add constraint loading_slips_extras_need_first
    check (cardinality(extra_attachment_paths) = 0 or attachment_path is not null);

-- Checks a list of uploaded files (each must be the caller's own, and exist).
create function public._check_attachments(p_paths text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_path text;
begin
  if p_paths is null then
    return;
  end if;
  if (select count(distinct x) from unnest(p_paths) x) <> cardinality(p_paths) then
    perform public._fail('bad-attachment', 'The same file was added twice.');
  end if;
  foreach v_path in array p_paths loop
    perform public._check_attachment(v_path, case when v_path ilike '%.pdf' then 'pdf' else 'image' end);
  end loop;
end
$$;

-- create_slip gains p_extra_paths (further photos of the same paper slip).
drop function public.create_slip(jsonb, text, text, text, boolean, text, text);
create function public.create_slip(
  p_items jsonb,
  p_customer_name text default null,
  p_vehicle_no text default null,
  p_notes text default null,
  p_submit boolean default true,
  p_attachment_path text default null,
  p_attachment_type text default null,
  p_extra_paths text[] default null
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
  v_extra text[] := coalesce(p_extra_paths, '{}');
begin
  perform public._require_member();
  perform public._check_attachment(p_attachment_path, p_attachment_type);
  if cardinality(v_extra) > 0 then
    if p_attachment_path is null then
      perform public._fail('bad-attachment', 'Upload the first photo of the slip too.');
    end if;
    if cardinality(v_extra) > 9 then
      perform public._fail('bad-attachment', 'Upload at most 10 photos per slip.');
    end if;
    if p_attachment_path = any (v_extra) then
      perform public._fail('bad-attachment', 'The same file was added twice.');
    end if;
    perform public._check_attachments(v_extra);
  end if;

  v_no := public._next_slip_no();
  insert into public.loading_slips (id, slip_no, status, source, customer_name, vehicle_no, notes,
    attachment_path, attachment_type, extra_attachment_paths, created_by, submitted_at)
  values (
    v_id, v_no,
    case when p_submit then 'submitted'::public.slip_status else 'draft'::public.slip_status end,
    case when p_attachment_path is null then 'manual'::public.slip_source else 'upload'::public.slip_source end,
    nullif(btrim(p_customer_name), ''), nullif(btrim(p_vehicle_no), ''), nullif(btrim(p_notes), ''),
    p_attachment_path, case when p_attachment_path is null then null else p_attachment_type end,
    v_extra, auth.uid(), case when p_submit then now() end
  );

  v_lines := public._write_slip_items(v_id, coalesce(p_items, '[]'::jsonb));
  if v_lines = 0 and p_attachment_path is null then
    perform public._fail('empty-slip', 'Add at least one product, or upload a photo of the slip.');
  end if;

  perform public._audit('slip.create', 'slip', v_id::text,
    jsonb_build_object('slip_no', v_no, 'lines', v_lines, 'submitted', p_submit, 'files', 1 + cardinality(v_extra)));
  return jsonb_build_object('id', v_id, 'slip_no', v_no,
    'status', case when p_submit then 'submitted' else 'draft' end, 'version', 1);
end
$$;

-- The 5-day cleanup now also removes the extra photos.
drop function public.begin_slip_cleanup(int);
drop function public.slip_cleanup_candidates(int);

create function public.slip_cleanup_candidates(p_days int default 5)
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
    select s.id, s.slip_no, s.status, s.attachment_path, s.extra_attachment_paths,
           s.status in ('draft', 'rejected', 'cancelled')
             and not exists (select 1 from public.stock_movements m where m.slip_id = s.id)
    from public.loading_slips s
    where s.created_at < now() - make_interval(days => p_days)
      and s.status <> 'submitted'
      and (s.attachment_path is not null or s.status in ('draft', 'rejected', 'cancelled'))
    order by s.created_at
    limit 500;
end
$$;

create function public.begin_slip_cleanup(p_days int default 5)
returns table (slip_id uuid, slip_no text, status public.slip_status, attachment_path text, extra_paths text[], delete_slip boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
begin
  perform public._require_admin();
  select (a.value ->> 'last_run')::timestamptz into v_last from public.app_settings a
  where a.key = 'slips.cleanup' for update;
  if v_last is not null and v_last > now() - interval '20 hours' then
    return;
  end if;
  insert into public.app_settings (key, value) values ('slips.cleanup', jsonb_build_object('last_run', now()))
  on conflict (key) do update set value = jsonb_build_object('last_run', now());
  return query select * from public.slip_cleanup_candidates(p_days);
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
      and s.status in ('draft', 'rejected', 'cancelled')
      and not exists (select 1 from public.stock_movements m where m.slip_id = s.id)
    returning 1
  )
  select count(*) into v_deleted from gone;

  with kept as (
    update public.loading_slips s
    set attachment_path = null, attachment_type = null, extra_attachment_paths = '{}', attachment_removed_at = now()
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

-- ================================================================ damage
alter table public.stock
  add column damaged_qty numeric(14, 3) not null default 0 check (damaged_qty >= 0);
alter table public.products
  add column damaged_total numeric(14, 3) not null default 0 check (damaged_total >= 0);
comment on column public.stock.damaged_qty is 'Damaged stock kept apart in this godown. Not loadable; not part of qty.';
comment on column public.products.damaged_total is 'Sum of stock.damaged_qty. Physical stock = total_qty + display_total + damaged_total.';

create table public.damage_reports (
  id bigint generated always as identity primary key,
  report_no text generated always as ('DMG-' || lpad(id::text, 6, '0')) stored,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  product_id uuid not null references public.products (id) on delete restrict,
  godown_id uuid not null references public.godowns (id) on delete restrict,
  -- In the tile's stock unit (pieces or Sq. Ft.).
  qty numeric(14, 3) not null check (qty > 0),
  unit public.stock_unit not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  -- slip-uploads bucket, in the reporter's own folder.
  photo_paths text[] not null default '{}' check (cardinality(photo_paths) <= 6),
  reported_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 300),
  version int not null default 1
);
create unique index damage_reports_report_no on public.damage_reports (report_no);
create index damage_reports_status_created on public.damage_reports (status, created_at desc);
create index damage_reports_godown on public.damage_reports (godown_id, created_at desc);
create index damage_reports_reporter on public.damage_reports (reported_by, created_at desc);

-- What happened to damaged stock afterwards.
create table public.damage_resolutions (
  id bigint generated always as identity primary key,
  txn_no text generated always as ('DMR-' || lpad(id::text, 6, '0')) stored,
  kind text not null check (kind in ('write_off', 'repaired')),
  product_id uuid not null references public.products (id) on delete restrict,
  godown_id uuid not null references public.godowns (id) on delete restrict,
  qty numeric(14, 3) not null check (qty > 0),
  unit public.stock_unit not null,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index damage_resolutions_godown on public.damage_resolutions (godown_id, created_at desc);

alter table public.damage_reports enable row level security;
alter table public.damage_resolutions enable row level security;
grant select on public.damage_reports, public.damage_resolutions to authenticated;
-- Admin sees every report; staff see their own. Changes only through the functions below.
create policy damage_reports_select on public.damage_reports for select to authenticated
  using ((select public.is_admin()) or ((select public.is_active_member()) and reported_by = (select auth.uid())));
create policy damage_resolutions_admin_select on public.damage_resolutions for select to authenticated
  using ((select public.is_admin()));

-- Locks a report for a change; staff only reach their own.
create function public._lock_damage_report(p_id bigint, p_version int)
returns public.damage_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.damage_reports;
begin
  select * into v_row from public.damage_reports r where r.id = p_id for update;
  if not found or (not public.is_admin() and v_row.reported_by is distinct from auth.uid()) then
    perform public._fail('not-found', 'Damage report not found.');
  end if;
  if p_version is not null and v_row.version <> p_version then
    perform public._fail('stale', 'This report was changed by someone else. Reload it and try again.');
  end if;
  return v_row;
end
$$;

-- Moves an approved report's quantity from good to damaged stock. Caller holds the report lock.
create function public._apply_damage(p_report public.damage_reports, p_note text)
returns public.damage_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.damage_reports;
begin
  if p_report.status = 'approved' then
    perform public._fail('already-approved', 'This damage report is already approved.');
  end if;
  if p_report.status <> 'pending' then
    perform public._fail('wrong-status', 'Only a waiting report can be approved.');
  end if;
  -- Lock order: stock row, then product (inside _apply_stock).
  insert into public.stock (product_id, godown_id, qty) values (p_report.product_id, p_report.godown_id, 0)
  on conflict (product_id, godown_id) do nothing;
  perform 1 from public.stock s where s.product_id = p_report.product_id and s.godown_id = p_report.godown_id for update;

  -- Refuses (and rolls back) when the godown has less good stock than reported.
  perform public._apply_stock(p_report.product_id, p_report.godown_id, -p_report.qty, 'damage', null, null,
    p_report.report_no || ': ' || p_report.reason);
  update public.stock set damaged_qty = damaged_qty + p_report.qty, updated_at = now()
  where product_id = p_report.product_id and godown_id = p_report.godown_id;
  update public.products set damaged_total = damaged_total + p_report.qty where id = p_report.product_id;

  update public.damage_reports set status = 'approved', decided_by = auth.uid(), decided_at = now(),
    decision_note = nullif(btrim(p_note), ''), version = version + 1
  where id = p_report.id returning * into v_row;
  perform public._audit('damage.approve', 'damage_report', p_report.id::text,
    jsonb_build_object('report_no', p_report.report_no, 'product_id', p_report.product_id,
      'godown_id', p_report.godown_id, 'qty', p_report.qty));
  return v_row;
end
$$;

-- Any active member: report damaged stock. An admin may approve it at once.
create function public.create_damage_report(
  p_product_id uuid,
  p_godown_id uuid,
  p_qty numeric,
  p_reason text,
  p_photo_paths text[] default null,
  p_approve boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_row public.damage_reports;
begin
  perform public._require_member();
  if p_approve then
    perform public._require_admin();
  end if;
  select p.stock_unit into v_unit from public.products p where p.id = p_product_id and p.active;
  if not found then
    perform public._fail('not-found', 'Tile not found.');
  end if;
  perform public._require_active_godown(p_godown_id);
  perform public._check_qty(p_qty, v_unit);
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    perform public._fail('bad-request', 'Say what is damaged (at least 3 letters).');
  end if;
  if char_length(btrim(p_reason)) > 500 then
    perform public._fail('bad-request', 'Keep the description under 500 letters.');
  end if;
  if cardinality(coalesce(p_photo_paths, '{}')) > 6 then
    perform public._fail('bad-attachment', 'Add at most 6 photos.');
  end if;
  perform public._check_attachments(p_photo_paths);

  insert into public.damage_reports (product_id, godown_id, qty, unit, reason, photo_paths, reported_by)
  values (p_product_id, p_godown_id, p_qty, v_unit, btrim(p_reason), coalesce(p_photo_paths, '{}'), auth.uid())
  returning * into v_row;
  perform public._audit('damage.report', 'damage_report', v_row.id::text,
    jsonb_build_object('report_no', v_row.report_no, 'product_id', p_product_id, 'godown_id', p_godown_id, 'qty', p_qty));

  if p_approve then
    v_row := public._apply_damage(v_row, null);
  end if;
  return jsonb_build_object('id', v_row.id, 'report_no', v_row.report_no, 'status', v_row.status, 'version', v_row.version);
end
$$;

-- Admin: approve a waiting report (good stock → damaged).
create function public.approve_damage_report(p_id bigint, p_version int, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.damage_reports;
begin
  perform public._require_admin();
  -- The row lock serialises two admins; the second sees 'approved' and is refused.
  v_row := public._apply_damage(public._lock_damage_report(p_id, p_version), p_note);
  return jsonb_build_object('id', v_row.id, 'report_no', v_row.report_no, 'status', v_row.status, 'version', v_row.version);
end
$$;

-- Admin: reject a waiting report (stock unchanged).
create function public.reject_damage_report(p_id bigint, p_version int, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.damage_reports;
begin
  perform public._require_admin();
  v_row := public._lock_damage_report(p_id, p_version);
  if v_row.status <> 'pending' then
    perform public._fail('wrong-status', 'Only a waiting report can be rejected.');
  end if;
  if p_note is null or char_length(btrim(p_note)) < 3 then
    perform public._fail('bad-request', 'Give a reason (at least 3 letters).');
  end if;
  update public.damage_reports set status = 'rejected', decided_by = auth.uid(), decided_at = now(),
    decision_note = left(btrim(p_note), 300), version = version + 1
  where id = p_id returning * into v_row;
  perform public._audit('damage.reject', 'damage_report', p_id::text, jsonb_build_object('report_no', v_row.report_no, 'reason', p_note));
  return jsonb_build_object('id', v_row.id, 'report_no', v_row.report_no, 'status', v_row.status, 'version', v_row.version);
end
$$;

-- Reporter (or admin): withdraw a waiting report.
create function public.cancel_damage_report(p_id bigint, p_version int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.damage_reports;
begin
  perform public._require_member();
  v_row := public._lock_damage_report(p_id, p_version);
  if v_row.status <> 'pending' then
    perform public._fail('wrong-status', 'Only a waiting report can be cancelled.');
  end if;
  update public.damage_reports set status = 'cancelled', decided_by = auth.uid(), decided_at = now(), version = version + 1
  where id = p_id returning * into v_row;
  perform public._audit('damage.cancel', 'damage_report', p_id::text, jsonb_build_object('report_no', v_row.report_no));
  return jsonb_build_object('id', v_row.id, 'report_no', v_row.report_no, 'status', v_row.status, 'version', v_row.version);
end
$$;

-- Admin: damaged stock is thrown away (write_off) or fixed and back in good stock (repaired).
create function public.resolve_damage(p_product_id uuid, p_godown_id uuid, p_qty numeric, p_kind text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_code text;
  v_damaged numeric;
  v_id bigint;
  v_txn text;
begin
  perform public._require_admin();
  if p_kind not in ('write_off', 'repaired') then
    perform public._fail('bad-request', 'Choose write off or repaired.');
  end if;
  select p.stock_unit, p.tile_code into v_unit, v_code from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Tile not found.');
  end if;
  perform public._check_qty(p_qty, v_unit);

  select s.damaged_qty into v_damaged from public.stock s
  where s.product_id = p_product_id and s.godown_id = p_godown_id for update;
  if coalesce(v_damaged, 0) < p_qty then
    perform public._fail('insufficient-damaged',
      format('Only %s of %s is marked damaged in this godown.', coalesce(v_damaged, 0), v_code));
  end if;

  update public.stock set damaged_qty = damaged_qty - p_qty, updated_at = now()
  where product_id = p_product_id and godown_id = p_godown_id;
  if p_kind = 'repaired' then
    perform public._apply_stock(p_product_id, p_godown_id, p_qty, 'damage_repaired', null, null,
      coalesce(nullif(btrim(p_note), ''), 'Repaired damaged stock'));
  end if;
  update public.products set damaged_total = damaged_total - p_qty where id = p_product_id;

  insert into public.damage_resolutions (kind, product_id, godown_id, qty, unit, note, created_by)
  values (p_kind, p_product_id, p_godown_id, p_qty, v_unit, nullif(btrim(p_note), ''), auth.uid())
  returning id, txn_no into v_id, v_txn;
  perform public._audit('damage.' || p_kind, 'product', p_product_id::text,
    jsonb_build_object('txn_no', v_txn, 'godown_id', p_godown_id, 'qty', p_qty));
  return jsonb_build_object('id', v_id, 'txn_no', v_txn, 'damaged_left', v_damaged - p_qty);
end
$$;

-- Summary per company: also damaged totals.
drop function public.company_stock_summary();
create function public.company_stock_summary()
returns table (
  company_id uuid,
  company_name text,
  products bigint,
  low_stock bigint,
  total_pieces numeric,
  total_sqft numeric,
  display_pieces numeric,
  display_sqft numeric,
  damaged_pieces numeric,
  damaged_sqft numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id,
    c.name,
    count(p.id),
    count(p.id) filter (where p.is_low_stock),
    coalesce(sum(p.total_qty) filter (where p.stock_unit = 'piece'), 0),
    coalesce(sum(p.total_qty) filter (where p.stock_unit = 'sqft'), 0),
    coalesce(sum(p.display_total) filter (where p.stock_unit = 'piece'), 0),
    coalesce(sum(p.display_total) filter (where p.stock_unit = 'sqft'), 0),
    coalesce(sum(p.damaged_total) filter (where p.stock_unit = 'piece'), 0),
    coalesce(sum(p.damaged_total) filter (where p.stock_unit = 'sqft'), 0)
  from public.companies c
  left join public.products p on p.company_id = c.id and p.active
  where c.active
  group by c.id, c.name
  order by c.name_norm
$$;

-- ================================================================ grants
revoke execute on function
  public._check_attachments(text[]),
  public._lock_damage_report(bigint, int),
  public._apply_damage(public.damage_reports, text),
  public.create_slip(jsonb, text, text, text, boolean, text, text, text[]),
  public.slip_cleanup_candidates(int),
  public.begin_slip_cleanup(int),
  public.create_damage_report(uuid, uuid, numeric, text, text[], boolean),
  public.approve_damage_report(bigint, int, text),
  public.reject_damage_report(bigint, int, text),
  public.cancel_damage_report(bigint, int),
  public.resolve_damage(uuid, uuid, numeric, text, text),
  public.company_stock_summary()
from public, anon, authenticated;

grant execute on function
  public.create_slip(jsonb, text, text, text, boolean, text, text, text[]),
  public.slip_cleanup_candidates(int),
  public.begin_slip_cleanup(int),
  public.create_damage_report(uuid, uuid, numeric, text, text[], boolean),
  public.approve_damage_report(bigint, int, text),
  public.reject_damage_report(bigint, int, text),
  public.cancel_damage_report(bigint, int),
  public.resolve_damage(uuid, uuid, numeric, text, text),
  public.company_stock_summary()
to authenticated;
