-- 5-day retention for audit & extra historical data, nullable slip user FKs for
-- permanent staff deletion, and admin-only permanent delete RPCs across all entities.

-- ================================================================ staff deletion support
-- Allow deleting a user/profile from auth.users + profiles without breaking old slips.
alter table public.loading_slips
  alter column created_by drop not null;

alter table public.loading_slips
  drop constraint if exists loading_slips_created_by_fkey,
  drop constraint if exists loading_slips_finalized_by_fkey,
  drop constraint if exists loading_slips_rejected_by_fkey,
  drop constraint if exists loading_slips_reversed_by_fkey;

alter table public.loading_slips
  add constraint loading_slips_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null,
  add constraint loading_slips_finalized_by_fkey foreign key (finalized_by) references public.profiles (id) on delete set null,
  add constraint loading_slips_rejected_by_fkey foreign key (rejected_by) references public.profiles (id) on delete set null,
  add constraint loading_slips_reversed_by_fkey foreign key (reversed_by) references public.profiles (id) on delete set null;

-- ================================================================ 5-day history cutoff
-- Restrict slip finalization history details to the last 5 days only.
create or replace function public.slip_finalization_history(
  p_from_date date default null,
  p_to_date date default null,
  p_status text default 'all',
  p_admin_id uuid default null,
  p_staff_id uuid default null,
  p_godown_id uuid default null,
  p_slip_q text default null,
  p_product_q text default null,
  p_limit int default 200
)
returns table (
  slip_id uuid,
  slip_no text,
  status public.slip_status,
  created_at timestamptz,
  created_by uuid,
  created_by_name text,
  finalized_at timestamptz,
  finalized_by uuid,
  finalized_by_name text,
  line_no smallint,
  product_id uuid,
  tile_code text,
  company_name text,
  size_label text,
  stock_unit public.stock_unit,
  pieces_per_box int,
  godown_id uuid,
  godown_name text,
  qty numeric,
  unit public.stock_unit,
  qty_stock_unit numeric,
  deducted_qty numeric,
  qty_after numeric,
  has_attachment boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cutoff timestamptz := now() - interval '5 days';
  v_from timestamptz := greatest(
    v_cutoff,
    coalesce(case when p_from_date is not null then (p_from_date::timestamp at time zone 'Asia/Kolkata') end, v_cutoff)
  );
  v_to timestamptz := case when p_to_date is not null then ((p_to_date + 1)::timestamp at time zone 'Asia/Kolkata') end;
  v_slip_like text := nullif(btrim(coalesce(p_slip_q, '')), '');
  v_prod_like text := nullif(public.normalize_text(coalesce(p_product_q, '')), '');
  v_lim int := least(greatest(coalesce(p_limit, 200), 1), 500);
begin
  perform public._require_admin();

  if v_slip_like is not null then
    v_slip_like := '%' || replace(replace(replace(v_slip_like, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  if v_prod_like is not null then
    v_prod_like := '%' || replace(replace(replace(v_prod_like, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
    select
      s.id,
      s.slip_no,
      s.status,
      s.created_at,
      s.created_by,
      cr.full_name,
      s.finalized_at,
      s.finalized_by,
      fn.full_name,
      i.line_no,
      i.product_id,
      p.tile_code,
      comp.name,
      sz.label,
      p.stock_unit,
      p.pieces_per_box,
      i.godown_id,
      g.name,
      i.qty,
      i.unit,
      i.qty_stock_unit,
      case when sm.qty_change is not null then -sm.qty_change else null end,
      sm.qty_after,
      (s.attachment_path is not null)
    from public.loading_slips s
    left join public.profiles cr on cr.id = s.created_by
    left join public.profiles fn on fn.id = s.finalized_by
    left join public.loading_slip_items i on i.slip_id = s.id
    left join public.products p on p.id = i.product_id
    left join public.companies comp on comp.id = p.company_id
    left join public.sizes sz on sz.id = p.size_id
    left join public.godowns g on g.id = i.godown_id
    left join public.stock_movements sm
      on sm.slip_id = s.id
      and sm.product_id = i.product_id
      and sm.godown_id = i.godown_id
      and sm.kind = 'slip_finalize'
    where (
      case coalesce(p_status, 'all')
        when 'finalized' then s.status = 'finalized'
        when 'pending' then s.status in ('submitted', 'draft')
        when 'reversed' then s.status = 'reversed'
        else s.status in ('finalized', 'submitted', 'draft', 'reversed')
      end
    )
    and coalesce(s.finalized_at, s.created_at) >= v_from
    and (v_to is null or coalesce(s.finalized_at, s.created_at) < v_to)
    and (p_admin_id is null or s.finalized_by = p_admin_id)
    and (p_staff_id is null or s.created_by = p_staff_id)
    and (p_godown_id is null or i.godown_id = p_godown_id)
    and (v_slip_like is null or s.slip_no ilike v_slip_like escape '\')
    and (v_prod_like is null or p.tile_code_norm ilike v_prod_like escape '\')
    order by coalesce(s.finalized_at, s.created_at) desc, s.slip_no desc, i.line_no asc nulls last
    limit v_lim;
end
$$;

-- ================================================================ 5-day extra data cleanup
-- Runs at most once per 20 hours (independently of whether there are old slips).
create function public.begin_extra_data_cleanup(p_days int default 5)
returns table (kind text, record_id bigint, photo_paths text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
begin
  perform public._require_admin();
  if p_days is null or p_days < 1 then
    perform public._fail('bad-request', 'Keep data for at least one day.');
  end if;

  select (a.value ->> 'last_run')::timestamptz into v_last
  from public.app_settings a
  where a.key = 'extra.cleanup'
  for update;

  if v_last is not null and v_last > now() - interval '20 hours' then
    return;
  end if;

  insert into public.app_settings (key, value)
  values ('extra.cleanup', jsonb_build_object('last_run', now()))
  on conflict (key) do update set value = jsonb_build_object('last_run', now());

  -- Always return one sentinel row so the server knows the 20h lock was acquired.
  kind := 'lock';
  record_id := 0;
  photo_paths := '{}'::text[];
  return next;

  return query
    select 'damage_photo'::text, d.id, d.photo_paths
    from public.damage_reports d
    where d.created_at < now() - make_interval(days => p_days)
      and d.status in ('approved', 'rejected', 'cancelled')
      and cardinality(d.photo_paths) > 0
    order by d.created_at
    limit 500;
end
$$;

create function public.finish_extra_data_cleanup(p_cleaned_damage_ids bigint[] default '{}', p_days int default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cutoff timestamptz;
  v_audit int;
  v_display int;
  v_resolutions int;
  v_reports int;
begin
  perform public._require_admin();
  if p_days is null or p_days < 1 then
    perform public._fail('bad-request', 'Keep data for at least one day.');
  end if;
  v_cutoff := now() - make_interval(days => p_days);

  with gone_audit as (
    delete from public.audit_logs a where a.created_at < v_cutoff returning 1
  )
  select count(*) into v_audit from gone_audit;

  with gone_disp as (
    delete from public.display_movements m where m.created_at < v_cutoff returning 1
  )
  select count(*) into v_display from gone_disp;

  with gone_res as (
    delete from public.damage_resolutions r where r.created_at < v_cutoff returning 1
  )
  select count(*) into v_resolutions from gone_res;

  with gone_rep as (
    delete from public.damage_reports d
    where d.created_at < v_cutoff
      and d.status in ('approved', 'rejected', 'cancelled')
      and (cardinality(d.photo_paths) = 0 or d.id = any (coalesce(p_cleaned_damage_ids, '{}')))
    returning 1
  )
  select count(*) into v_reports from gone_rep;

  return jsonb_build_object(
    'audit_deleted', v_audit,
    'display_movements_deleted', v_display,
    'damage_resolutions_deleted', v_resolutions,
    'damage_reports_deleted', v_reports
  );
end
$$;

-- ================================================================ permanent deletes (admin only)
-- Internal helper: removes one product and every row pointing to it, returning storage paths to clean up.
create function public._delete_product_permanently(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prod record;
  v_prod_imgs text[] := '{}';
  v_slip_files text[] := '{}';
begin
  select p.id, p.tile_code, p.image_path, p.photo_paths
  into v_prod
  from public.products p
  where p.id = p_product_id
  for update;

  if not found then
    perform public._fail('not-found', 'Tile not found.');
  end if;

  if v_prod.image_path is not null then
    v_prod_imgs := v_prod_imgs || v_prod.image_path;
  end if;
  if cardinality(coalesce(v_prod.photo_paths, '{}')) > 0 then
    v_prod_imgs := v_prod_imgs || v_prod.photo_paths;
  end if;

  select coalesce(array_agg(distinct x), '{}') into v_slip_files
  from public.damage_reports d, unnest(d.photo_paths) x
  where d.product_id = p_product_id;

  delete from public.loading_slip_items where product_id = p_product_id;
  delete from public.stock_movements where product_id = p_product_id;
  delete from public.display_movements where product_id = p_product_id;
  delete from public.display_stock where product_id = p_product_id;
  delete from public.damage_resolutions where product_id = p_product_id;
  delete from public.damage_reports where product_id = p_product_id;
  delete from public.stock where product_id = p_product_id;
  delete from public.products where id = p_product_id;

  return jsonb_build_object(
    'id', p_product_id,
    'tile_code', v_prod.tile_code,
    'product_images', to_jsonb(v_prod_imgs),
    'slip_files', to_jsonb(v_slip_files)
  );
end
$$;

create function public.delete_product_permanently(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
begin
  perform public._require_admin();
  v_res := public._delete_product_permanently(p_product_id);
  perform public._audit('delete.product', 'product', p_product_id::text,
    jsonb_build_object('tile_code', v_res ->> 'tile_code'));
  return v_res;
end
$$;

-- Impact summary before deleting a master-data record.
create function public.master_delete_impact(p_type text, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_products int := 0;
  v_stock_rows int := 0;
  v_slip_lines int := 0;
begin
  perform public._require_admin();
  if p_type = 'companies' then
    select count(*)::int into v_products from public.products where company_id = p_id;
  elsif p_type = 'sizes' then
    select count(*)::int into v_products from public.products where size_id = p_id;
  elsif p_type = 'categories' then
    select count(*)::int into v_products from public.products where category_id = p_id;
  elsif p_type = 'godowns' then
    select count(*)::int into v_stock_rows from public.stock
    where godown_id = p_id and (qty > 0 or damaged_qty > 0);
    select count(*)::int into v_slip_lines from public.loading_slip_items where godown_id = p_id;
  else
    perform public._fail('bad-request', 'Unknown list type.');
  end if;

  return jsonb_build_object(
    'products', v_products,
    'stock_rows', v_stock_rows,
    'slip_lines', v_slip_lines
  );
end
$$;

create function public.delete_master_permanently(p_type text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_pid uuid;
  v_prod_res jsonb;
  v_prod_imgs text[] := '{}';
  v_slip_files text[] := '{}';
  v_affected_products uuid[] := '{}';
begin
  perform public._require_admin();

  if p_type = 'categories' then
    select c.name into v_name from public.categories c where c.id = p_id for update;
    if not found then perform public._fail('not-found', 'Category not found.'); end if;
    update public.products set category_id = null where category_id = p_id;
    delete from public.categories where id = p_id;

  elsif p_type = 'companies' then
    select c.name into v_name from public.companies c where c.id = p_id for update;
    if not found then perform public._fail('not-found', 'Company not found.'); end if;
    for v_pid in select p.id from public.products p where p.company_id = p_id order by p.id loop
      v_prod_res := public._delete_product_permanently(v_pid);
      v_prod_imgs := v_prod_imgs || array(select jsonb_array_elements_text(v_prod_res -> 'product_images'));
      v_slip_files := v_slip_files || array(select jsonb_array_elements_text(v_prod_res -> 'slip_files'));
    end loop;
    delete from public.companies where id = p_id;

  elsif p_type = 'sizes' then
    select s.label into v_name from public.sizes s where s.id = p_id for update;
    if not found then perform public._fail('not-found', 'Size not found.'); end if;
    for v_pid in select p.id from public.products p where p.size_id = p_id order by p.id loop
      v_prod_res := public._delete_product_permanently(v_pid);
      v_prod_imgs := v_prod_imgs || array(select jsonb_array_elements_text(v_prod_res -> 'product_images'));
      v_slip_files := v_slip_files || array(select jsonb_array_elements_text(v_prod_res -> 'slip_files'));
    end loop;
    delete from public.sizes where id = p_id;

  elsif p_type = 'godowns' then
    select g.name into v_name from public.godowns g where g.id = p_id for update;
    if not found then perform public._fail('not-found', 'Godown not found.'); end if;

    select coalesce(array_agg(distinct x), '{}') into v_slip_files
    from public.damage_reports d, unnest(d.photo_paths) x
    where d.godown_id = p_id;

    select coalesce(array_agg(distinct pid), '{}') into v_affected_products
    from (
      select product_id as pid from public.stock where godown_id = p_id
      union
      select product_id as pid from public.display_stock where source_godown_id = p_id
    ) u;

    delete from public.loading_slip_items where godown_id = p_id;
    delete from public.stock_movements where godown_id = p_id;
    delete from public.display_movements where godown_id = p_id;
    delete from public.display_stock where source_godown_id = p_id;
    delete from public.damage_resolutions where godown_id = p_id;
    delete from public.damage_reports where godown_id = p_id;
    delete from public.stock where godown_id = p_id;
    delete from public.godowns where id = p_id;

    if cardinality(v_affected_products) > 0 then
      update public.products p
      set
        total_qty = coalesce((select sum(s.qty) from public.stock s where s.product_id = p.id), 0),
        damaged_total = coalesce((select sum(s.damaged_qty) from public.stock s where s.product_id = p.id), 0),
        display_total = coalesce((select sum(ds.qty) from public.display_stock ds where ds.product_id = p.id), 0)
      where p.id = any (v_affected_products);
    end if;

  else
    perform public._fail('bad-request', 'Unknown list type.');
  end if;

  perform public._audit('delete.' || p_type, p_type, p_id::text, jsonb_build_object('name', v_name));
  return jsonb_build_object(
    'id', p_id,
    'name', v_name,
    'product_images', to_jsonb(v_prod_imgs),
    'slip_files', to_jsonb(v_slip_files)
  );
end
$$;

create function public.delete_display_location_permanently(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text;
  v_affected uuid[] := '{}';
begin
  perform public._require_admin();
  perform 1 from public.display_locations l where l.id = p_id for update;
  if not found then
    perform public._fail('not-found', 'Display location not found.');
  end if;
  v_label := public._display_label(p_id);

  select coalesce(array_agg(distinct ds.product_id), '{}') into v_affected
  from public.display_stock ds where ds.location_id = p_id;

  delete from public.display_movements where location_id = p_id;
  delete from public.display_stock where location_id = p_id;
  delete from public.display_locations where id = p_id;

  if cardinality(v_affected) > 0 then
    update public.products p
    set display_total = coalesce((select sum(ds.qty) from public.display_stock ds where ds.product_id = p.id), 0)
    where p.id = any (v_affected);
  end if;

  perform public._audit('delete.display_location', 'display_location', p_id::text, jsonb_build_object('label', v_label));
  return jsonb_build_object('id', p_id, 'label', v_label);
end
$$;

create function public.delete_slip_permanently(p_slip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip record;
  v_files text[] := '{}';
begin
  perform public._require_admin();
  select s.id, s.slip_no, s.status, s.attachment_path, s.extra_attachment_paths
  into v_slip
  from public.loading_slips s
  where s.id = p_slip_id
  for update;

  if not found then
    perform public._fail('not-found', 'Slip not found.');
  end if;

  if v_slip.attachment_path is not null then
    v_files := v_files || v_slip.attachment_path;
  end if;
  if cardinality(coalesce(v_slip.extra_attachment_paths, '{}')) > 0 then
    v_files := v_files || v_slip.extra_attachment_paths;
  end if;

  delete from public.stock_movements where slip_id = p_slip_id;
  delete from public.loading_slips where id = p_slip_id;

  perform public._audit('delete.slip', 'slip', p_slip_id::text,
    jsonb_build_object('slip_no', v_slip.slip_no, 'status', v_slip.status));

  return jsonb_build_object('id', p_slip_id, 'slip_no', v_slip.slip_no, 'slip_files', to_jsonb(v_files));
end
$$;

create function public.delete_damage_report_permanently(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  perform public._require_admin();
  select d.id, d.report_no, d.photo_paths into v_row
  from public.damage_reports d where d.id = p_id for update;
  if not found then
    perform public._fail('not-found', 'Damage report not found.');
  end if;

  delete from public.damage_reports where id = p_id;
  perform public._audit('delete.damage_report', 'damage_report', p_id::text,
    jsonb_build_object('report_no', v_row.report_no));

  return jsonb_build_object('id', p_id, 'report_no', v_row.report_no, 'slip_files', to_jsonb(coalesce(v_row.photo_paths, '{}')));
end
$$;

create function public.delete_damage_resolution_permanently(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_txn text;
begin
  perform public._require_admin();
  select r.txn_no into v_txn from public.damage_resolutions r where r.id = p_id for update;
  if not found then
    perform public._fail('not-found', 'Record not found.');
  end if;

  delete from public.damage_resolutions where id = p_id;
  perform public._audit('delete.damage_resolution', 'damage_resolution', p_id::text,
    jsonb_build_object('txn_no', v_txn));
  return jsonb_build_object('id', p_id, 'txn_no', v_txn);
end
$$;

create function public.delete_stock_movement_permanently(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform public._require_admin();
  delete from public.stock_movements where id = p_id returning id into v_id;
  if not found then
    perform public._fail('not-found', 'Stock entry not found.');
  end if;
  perform public._audit('delete.ledger', 'stock_movement', p_id::text, null);
  return jsonb_build_object('id', v_id);
end
$$;

create function public.delete_display_movement_permanently(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_txn text;
begin
  perform public._require_admin();
  delete from public.display_movements where id = p_id returning txn_no into v_txn;
  if not found then
    perform public._fail('not-found', 'Display entry not found.');
  end if;
  perform public._audit('delete.display_movement', 'display_movement', p_id::text,
    jsonb_build_object('txn_no', v_txn));
  return jsonb_build_object('id', p_id, 'txn_no', v_txn);
end
$$;

create function public.delete_audit_log_permanently(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform public._require_admin();
  delete from public.audit_logs where id = p_id returning id into v_id;
  if not found then
    perform public._fail('not-found', 'Audit entry not found.');
  end if;
  return jsonb_build_object('id', v_id);
end
$$;

create function public.clear_audit_logs()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  perform public._require_admin();
  with gone as (delete from public.audit_logs returning 1)
  select count(*) into v_count from gone;
  return jsonb_build_object('deleted', v_count);
end
$$;

-- ================================================================ grants
revoke execute on function
  public.begin_extra_data_cleanup(int),
  public.finish_extra_data_cleanup(bigint[], int),
  public._delete_product_permanently(uuid),
  public.delete_product_permanently(uuid),
  public.master_delete_impact(text, uuid),
  public.delete_master_permanently(text, uuid),
  public.delete_display_location_permanently(uuid),
  public.delete_slip_permanently(uuid),
  public.delete_damage_report_permanently(bigint),
  public.delete_damage_resolution_permanently(bigint),
  public.delete_stock_movement_permanently(bigint),
  public.delete_display_movement_permanently(bigint),
  public.delete_audit_log_permanently(bigint),
  public.clear_audit_logs()
from public, anon, authenticated;

grant execute on function
  public.begin_extra_data_cleanup(int),
  public.finish_extra_data_cleanup(bigint[], int),
  public.delete_product_permanently(uuid),
  public.master_delete_impact(text, uuid),
  public.delete_master_permanently(text, uuid),
  public.delete_display_location_permanently(uuid),
  public.delete_slip_permanently(uuid),
  public.delete_damage_report_permanently(bigint),
  public.delete_damage_resolution_permanently(bigint),
  public.delete_stock_movement_permanently(bigint),
  public.delete_display_movement_permanently(bigint),
  public.delete_audit_log_permanently(bigint),
  public.clear_audit_logs()
to authenticated;
