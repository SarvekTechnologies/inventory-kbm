-- Performance indexes, godown-wise inventory reports, server-side search & filtering,
-- low-stock threshold reporting, product received/sold history, and lightweight dashboard summary.
-- Additive only: preserves all existing tables, triggers, RLS policies, and stock/slip functions.

-- ================================================================ 1. Indexes
create index if not exists companies_name_trgm_idx
  on public.companies using gin (name_norm extensions.gin_trgm_ops);

create index if not exists sizes_label_trgm_idx
  on public.sizes using gin (label_norm extensions.gin_trgm_ops);

create index if not exists godowns_name_trgm_idx
  on public.godowns using gin (name_norm extensions.gin_trgm_ops);

-- Global active product lists without a company filter + size filtering across all companies.
create index if not exists products_active_list_idx
  on public.products (active, tile_code_norm, id);

create index if not exists products_active_size_idx
  on public.products (active, size_id, tile_code_norm, id);

create index if not exists products_active_qty_idx
  on public.products (active, total_qty, id);

-- Godown-wise inventory & godown-wise low-stock scans.
create index if not exists stock_godown_qty_idx
  on public.stock (godown_id, qty, product_id);

-- Fast product received vs deducted aggregation & keyset history pagination.
create index if not exists stock_movements_prod_kind_idx
  on public.stock_movements (product_id, kind, created_at desc, id desc);

-- Fast dashboard recent receipts & recent slip deductions.
create index if not exists stock_movements_kind_created_idx
  on public.stock_movements (kind, created_at desc, id desc);

-- ================================================================ 2. Dashboard Summary (1 roundtrip)
create or replace function public.admin_dashboard_summary()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today_start timestamptz := (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
begin
  perform public._require_admin();

  return (
    with per_product as (
      select
        p.id,
        p.is_low_stock,
        p.stock_unit,
        p.pieces_per_box,
        p.total_qty,
        p.display_total,
        p.damaged_total,
        case
          when p.stock_unit = 'box' then p.total_qty
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.total_qty, p.pieces_per_box)
          else 0
        end as g_boxes,
        case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.total_qty, p.pieces_per_box)
          else 0
        end as g_loose,
        case when p.stock_unit = 'piece' and p.pieces_per_box is null then p.total_qty else 0 end as g_pcs,
        case when p.stock_unit = 'bag' then p.total_qty else 0 end as g_bags,
        case
          when p.stock_unit = 'box' then p.display_total
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.display_total, p.pieces_per_box)
          else 0
        end as disp_boxes,
        case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.display_total, p.pieces_per_box)
          else 0
        end as disp_loose,
        case when p.stock_unit = 'piece' and p.pieces_per_box is null then p.display_total else 0 end as disp_pcs,
        case when p.stock_unit = 'bag' then p.display_total else 0 end as disp_bags,
        case
          when p.stock_unit = 'box' then p.damaged_total
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.damaged_total, p.pieces_per_box)
          else 0
        end as dmg_boxes,
        case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.damaged_total, p.pieces_per_box)
          else 0
        end as dmg_loose,
        case when p.stock_unit = 'piece' and p.pieces_per_box is null then p.damaged_total else 0 end as dmg_pcs,
        case when p.stock_unit = 'bag' then p.damaged_total else 0 end as dmg_bags,
        case
          when p.stock_unit = 'box' then (p.total_qty + p.display_total + p.damaged_total)
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.total_qty + p.display_total + p.damaged_total, p.pieces_per_box)
          else 0
        end as phys_boxes,
        case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.total_qty + p.display_total + p.damaged_total, p.pieces_per_box)
          else 0
        end as phys_loose,
        case when p.stock_unit = 'piece' and p.pieces_per_box is null then (p.total_qty + p.display_total + p.damaged_total) else 0 end as phys_pcs,
        case when p.stock_unit = 'bag' then (p.total_qty + p.display_total + p.damaged_total) else 0 end as phys_bags,
        (p.total_qty + p.display_total + p.damaged_total) * case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null and p.sqft_per_box is not null
            then p.sqft_per_box / p.pieces_per_box
          when p.stock_unit = 'piece' then coalesce(p.sqft_per_piece, 0)
          when p.stock_unit = 'box' then coalesce(p.sqft_per_box, 0)
          when p.stock_unit = 'sqft' then 1
          else 0
        end as row_sqft
      from public.products p
      where p.active
    ),
    inv_totals as (
      select
        count(*)::int as product_count,
        count(*) filter (where is_low_stock)::int as low_stock_count,
        coalesce(sum(g_boxes), 0) as total_boxes,
        coalesce(sum(g_loose), 0) as total_loose_pieces,
        coalesce(sum(g_pcs), 0) as total_pieces,
        coalesce(sum(g_bags), 0) as total_bags,
        coalesce(sum(disp_boxes), 0) as display_boxes,
        coalesce(sum(disp_loose), 0) as display_loose_pieces,
        coalesce(sum(disp_pcs), 0) as display_pieces,
        coalesce(sum(disp_bags), 0) as display_bags,
        coalesce(sum(dmg_boxes), 0) as damaged_boxes,
        coalesce(sum(dmg_loose), 0) as damaged_loose_pieces,
        coalesce(sum(dmg_pcs), 0) as damaged_pieces,
        coalesce(sum(dmg_bags), 0) as damaged_bags,
        coalesce(sum(phys_boxes), 0) as physical_boxes,
        coalesce(sum(phys_loose), 0) as physical_loose_pieces,
        coalesce(sum(phys_pcs), 0) as physical_pieces,
        coalesce(sum(phys_bags), 0) as physical_bags,
        round(coalesce(sum(row_sqft), 0), 3) as physical_sqft
      from per_product
    ),
    godown_rows as (
      select
        g.id as godown_id,
        g.name as godown_name,
        count(s.product_id) filter (where s.qty > 0)::int as products_count,
        coalesce(sum(case
          when p.stock_unit = 'box' then greatest(0, s.qty - s.display_qty)
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(greatest(0, s.qty - s.display_qty), p.pieces_per_box)
          else 0
        end), 0) as total_boxes,
        coalesce(sum(case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(greatest(0, s.qty - s.display_qty), p.pieces_per_box)
          else 0
        end), 0) as total_loose_pieces,
        coalesce(sum(case when p.stock_unit = 'piece' and p.pieces_per_box is null then greatest(0, s.qty - s.display_qty) else 0 end), 0) as total_pieces,
        coalesce(sum(case when p.stock_unit = 'bag' then greatest(0, s.qty - s.display_qty) else 0 end), 0) as total_bags,
        coalesce(sum(case
          when p.stock_unit = 'box' then s.damaged_qty
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(s.damaged_qty, p.pieces_per_box)
          else 0
        end), 0) as damaged_boxes,
        coalesce(sum(case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(s.damaged_qty, p.pieces_per_box)
          else 0
        end), 0) as damaged_loose_pieces,
        coalesce(sum(case when p.stock_unit = 'piece' and p.pieces_per_box is null then s.damaged_qty else 0 end), 0) as damaged_pieces,
        coalesce(sum(case when p.stock_unit = 'bag' then s.damaged_qty else 0 end), 0) as damaged_bags,
        round(coalesce(sum(greatest(0, s.qty - s.display_qty) * case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null and p.sqft_per_box is not null
            then p.sqft_per_box / p.pieces_per_box
          when p.stock_unit = 'piece' then coalesce(p.sqft_per_piece, 0)
          when p.stock_unit = 'box' then coalesce(p.sqft_per_box, 0)
          when p.stock_unit = 'sqft' then 1
          else 0
        end), 0), 3) as total_sqft
      from public.godowns g
      left join public.stock s on s.godown_id = g.id
      left join public.products p on p.id = s.product_id and p.active
      where g.active
      group by g.id, g.name, g.name_norm
      order by g.name_norm
    ),
    waiting as (
      select
        s.id,
        s.slip_no,
        s.created_at,
        (s.attachment_path is not null) as has_attachment,
        pr.full_name as created_by_name,
        (select count(*)::int from public.loading_slip_items i where i.slip_id = s.id) as line_count
      from public.loading_slips s
      left join public.profiles pr on pr.id = s.created_by
      where s.status = 'submitted'
      order by s.created_at desc, s.id desc
      limit 5
    ),
    low_preview as (
      select
        p.id as product_id,
        p.tile_code,
        c.name as company_name,
        sz.label as size_label,
        p.stock_unit,
        p.pieces_per_box,
        p.total_qty,
        p.low_stock_threshold
      from public.products p
      join public.companies c on c.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      where p.active and p.is_low_stock
      order by (p.total_qty / nullif(p.low_stock_threshold, 0)) asc, p.total_qty asc, p.tile_code_norm asc
      limit 8
    ),
    recent_in as (
      select
        sm.id,
        sm.product_id,
        p.tile_code,
        c.name as company_name,
        sz.label as size_label,
        g.name as godown_name,
        p.stock_unit,
        p.pieces_per_box,
        sm.kind,
        sm.qty_change,
        sm.qty_after,
        sm.created_at,
        pr.full_name as created_by_name,
        nullif(sm.note, 'Excel import') as note
      from public.stock_movements sm
      join public.products p on p.id = sm.product_id
      join public.companies c on c.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      join public.godowns g on g.id = sm.godown_id
      left join public.profiles pr on pr.id = sm.created_by
      where sm.kind in ('receipt', 'import')
      order by sm.created_at desc, sm.id desc
      limit 5
    ),
    recent_out as (
      select
        sm.id,
        sm.product_id,
        p.tile_code,
        c.name as company_name,
        sz.label as size_label,
        g.name as godown_name,
        p.stock_unit,
        p.pieces_per_box,
        (-sm.qty_change) as qty_deducted,
        sm.qty_after,
        sm.slip_id,
        ls.slip_no,
        ls.customer_name,
        sm.created_at,
        pr.full_name as created_by_name
      from public.stock_movements sm
      join public.products p on p.id = sm.product_id
      join public.companies c on c.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      join public.godowns g on g.id = sm.godown_id
      left join public.loading_slips ls on ls.id = sm.slip_id
      left join public.profiles pr on pr.id = sm.created_by
      where sm.kind = 'slip_finalize'
      order by sm.created_at desc, sm.id desc
      limit 5
    )
    select jsonb_build_object(
      'total_companies', (select count(*)::int from public.companies c where c.active),
      'total_godowns', (select count(*)::int from public.godowns g where g.active),
      'products', (select product_count from inv_totals),
      'low_stock', (select low_stock_count from inv_totals),
      'waiting_slips', (select count(*)::int from public.loading_slips s where s.status = 'submitted'),
      'finalized_today', (
        select count(*)::int from public.loading_slips s
        where s.status = 'finalized' and s.finalized_at >= v_today_start
      ),
      'pending_damage', (select count(*)::int from public.damage_reports d where d.status = 'pending'),
      'inventory_totals', (select to_jsonb(inv_totals) from inv_totals),
      'godown_summary', coalesce((select jsonb_agg(to_jsonb(gr)) from godown_rows gr), '[]'::jsonb),
      'recent_waiting_slips', coalesce((select jsonb_agg(to_jsonb(w)) from waiting w), '[]'::jsonb),
      'top_low_stock', coalesce((select jsonb_agg(to_jsonb(lp)) from low_preview lp), '[]'::jsonb),
      'recent_received', coalesce((select jsonb_agg(to_jsonb(ri)) from recent_in ri), '[]'::jsonb),
      'recent_deductions', coalesce((select jsonb_agg(to_jsonb(ro)) from recent_out ro), '[]'::jsonb)
    )
  );
end
$$;

-- ================================================================ 3. Server-side Inventory Search & Pagination
create or replace function public.search_inventory_page(
  p_company_id uuid default null,
  p_size_ids uuid[] default null,
  p_godown_id uuid default null,
  p_q text default null,
  p_unit text default null,
  p_low_only boolean default false,
  p_max_boxes numeric default null,
  p_min_qty numeric default null,
  p_max_qty numeric default null,
  p_stock_state text default 'all',
  p_status text default 'active',
  p_limit int default 15,
  p_offset int default 0
)
returns table (
  id uuid,
  tile_code text,
  tile_code_norm text,
  company_id uuid,
  company_name text,
  size_id uuid,
  size_label text,
  category_id uuid,
  category_name text,
  stock_unit public.stock_unit,
  sqft_per_piece numeric,
  pieces_per_box int,
  sqft_per_box numeric,
  low_stock_threshold numeric,
  total_qty numeric,
  display_total numeric,
  damaged_total numeric,
  is_low_stock boolean,
  image_path text,
  active boolean,
  godown_qty numeric,
  godown_damaged_qty numeric,
  total_count bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_active boolean := coalesce(p_status, 'active') <> 'inactive';
  v_q_norm text := nullif(public.normalize_text(coalesce(p_q, '')), '');
  v_q_like text;
  v_q_size_like text;
  v_lim int := least(greatest(coalesce(p_limit, 15), 1), 1000);
  v_off int := greatest(coalesce(p_offset, 0), 0);
  v_sizes uuid[] := case when p_size_ids is not null and cardinality(p_size_ids) > 0 then p_size_ids else null end;
begin
  perform public._require_member();
  if not v_active then
    perform public._require_admin();
  end if;

  if v_q_norm is not null then
    v_q_like := '%' || replace(replace(replace(v_q_norm, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_q_size_like := '%' || replace(replace(replace(regexp_replace(v_q_norm, '\s*[x×*]\s*', 'x', 'g'), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
    with base as (
      select
        p.id,
        p.tile_code,
        p.tile_code_norm,
        p.company_id,
        c.name as company_name,
        p.size_id,
        sz.label as size_label,
        p.category_id,
        cat.name as category_name,
        p.stock_unit,
        p.sqft_per_piece,
        p.pieces_per_box,
        p.sqft_per_box,
        p.low_stock_threshold,
        p.total_qty,
        p.display_total,
        p.damaged_total,
        p.is_low_stock,
        p.image_path,
        p.active,
        case when p_godown_id is not null then coalesce(greatest(0, s.qty - s.display_qty), 0) else p.total_qty end as eff_qty,
        case when p_godown_id is not null then coalesce(s.damaged_qty, 0) else p.damaged_total end as eff_damaged_qty,
        case when v_sizes is not null then array_position(v_sizes, p.size_id) else 0 end as size_ord
      from public.products p
      join public.companies c on c.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      left join public.categories cat on cat.id = p.category_id
      left join public.stock s on p_godown_id is not null and s.product_id = p.id and s.godown_id = p_godown_id
      where p.active = v_active
        and (p_company_id is null or p.company_id = p_company_id)
        and (v_sizes is null or p.size_id = any (v_sizes))
        and (
          coalesce(p_unit, '') = ''
          or (p_unit = 'piece' and p.stock_unit = 'piece' and p.pieces_per_box is null)
          or (p_unit = 'box_piece' and p.stock_unit = 'piece' and p.pieces_per_box is not null)
          or (p_unit in ('box', 'bag', 'sqft') and p.stock_unit::text = p_unit)
        )
        and (
          v_q_norm is null
          or p.tile_code_norm ilike v_q_like escape '\'
          or c.name_norm ilike v_q_like escape '\'
          or sz.label_norm ilike v_q_like escape '\'
          or sz.label_norm ilike v_q_size_like escape '\'
          or (
            p_godown_id is null and exists (
              select 1 from public.stock s2
              join public.godowns g2 on g2.id = s2.godown_id
              where s2.product_id = p.id and s2.qty > 0 and g2.active and g2.name_norm ilike v_q_like escape '\'
            )
          )
        )
    ),
    filtered as (
      select b.*
      from base b
      where (p_godown_id is null or b.eff_qty > 0 or b.eff_damaged_qty > 0 or coalesce(p_stock_state, 'all') = 'out_of_stock')
        and (
          not coalesce(p_low_only, false)
          or (
            case when p_godown_id is not null
              then (b.low_stock_threshold > 0 and b.eff_qty <= b.low_stock_threshold)
              else b.is_low_stock
            end
          )
        )
        and (
          p_max_boxes is null
          or (
            (b.stock_unit = 'box' and b.eff_qty <= p_max_boxes)
            or (b.stock_unit = 'piece' and b.pieces_per_box is not null and b.eff_qty <= p_max_boxes * b.pieces_per_box)
          )
        )
        and (p_min_qty is null or b.eff_qty >= p_min_qty)
        and (p_max_qty is null or b.eff_qty <= p_max_qty)
        and (
          case coalesce(p_stock_state, 'all')
            when 'in_stock' then b.eff_qty > 0
            when 'out_of_stock' then b.eff_qty <= 0
            else true
          end
        )
    )
    select
      f.id,
      f.tile_code,
      f.tile_code_norm,
      f.company_id,
      f.company_name,
      f.size_id,
      f.size_label,
      f.category_id,
      f.category_name,
      f.stock_unit,
      f.sqft_per_piece,
      f.pieces_per_box,
      f.sqft_per_box,
      f.low_stock_threshold,
      f.total_qty,
      f.display_total,
      f.damaged_total,
      f.is_low_stock,
      f.image_path,
      f.active,
      case when p_godown_id is not null then f.eff_qty else null end as godown_qty,
      case when p_godown_id is not null then f.eff_damaged_qty else null end as godown_damaged_qty,
      count(*) over() as total_count
    from filtered f
    order by f.size_ord asc, f.tile_code_norm asc, f.id asc
    limit v_lim offset v_off;
end
$$;

-- ================================================================ 4. Godown-wise Stock Summary (Aggregated)
create or replace function public.godown_stock_summary(
  p_godown_id uuid default null,
  p_company_id uuid default null,
  p_size_ids uuid[] default null,
  p_q text default null,
  p_unit text default null,
  p_low_only boolean default false,
  p_max_boxes numeric default null,
  p_min_qty numeric default null,
  p_max_qty numeric default null,
  p_include_zero boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_q_norm text := nullif(public.normalize_text(coalesce(p_q, '')), '');
  v_q_like text;
  v_q_size_like text;
  v_sizes uuid[] := case when p_size_ids is not null and cardinality(p_size_ids) > 0 then p_size_ids else null end;
begin
  perform public._require_admin();

  if v_q_norm is not null then
    v_q_like := '%' || replace(replace(replace(v_q_norm, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_q_size_like := '%' || replace(replace(replace(regexp_replace(v_q_norm, '\s*[x×*]\s*', 'x', 'g'), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return (
    with rows as (
      select
        g.id as godown_id,
        g.name as godown_name,
        g.name_norm as godown_name_norm,
        g.address as godown_address,
        p.id as product_id,
        p.company_id,
        c.name as company_name,
        c.name_norm as company_name_norm,
        p.size_id,
        sz.label as size_label,
        sz.label_norm as size_label_norm,
        p.stock_unit,
        p.pieces_per_box,
        p.low_stock_threshold,
        greatest(0, s.qty - s.display_qty) as avail_qty,
        s.damaged_qty,
        case
          when p.stock_unit = 'box' then greatest(0, s.qty - s.display_qty)
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(greatest(0, s.qty - s.display_qty), p.pieces_per_box)
          else 0
        end as boxes,
        case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(greatest(0, s.qty - s.display_qty), p.pieces_per_box)
          else 0
        end as loose_pieces,
        case when p.stock_unit = 'piece' and p.pieces_per_box is null then greatest(0, s.qty - s.display_qty) else 0 end as piece_only,
        case when p.stock_unit = 'piece' then greatest(0, s.qty - s.display_qty) else 0 end as all_pieces,
        case when p.stock_unit = 'bag' then greatest(0, s.qty - s.display_qty) else 0 end as bags,
        case
          when p.stock_unit = 'box' then s.damaged_qty
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(s.damaged_qty, p.pieces_per_box)
          else 0
        end as dmg_boxes,
        case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(s.damaged_qty, p.pieces_per_box)
          else 0
        end as dmg_loose,
        case when p.stock_unit = 'piece' and p.pieces_per_box is null then s.damaged_qty else 0 end as dmg_pcs,
        case when p.stock_unit = 'bag' then s.damaged_qty else 0 end as dmg_bags,
        greatest(0, s.qty - s.display_qty) * case
          when p.stock_unit = 'piece' and p.pieces_per_box is not null and p.sqft_per_box is not null
            then p.sqft_per_box / p.pieces_per_box
          when p.stock_unit = 'piece' then coalesce(p.sqft_per_piece, 0)
          when p.stock_unit = 'box' then coalesce(p.sqft_per_box, 0)
          when p.stock_unit = 'sqft' then 1
          else 0
        end as row_sqft
      from public.stock s
      join public.godowns g on g.id = s.godown_id
      join public.products p on p.id = s.product_id
      join public.companies c on c.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      where p.active
        and g.active
        and (p_godown_id is null or g.id = p_godown_id)
        and (p_company_id is null or p.company_id = p_company_id)
        and (v_sizes is null or p.size_id = any (v_sizes))
        and (
          coalesce(p_unit, '') = ''
          or (p_unit = 'piece' and p.stock_unit = 'piece' and p.pieces_per_box is null)
          or (p_unit = 'box_piece' and p.stock_unit = 'piece' and p.pieces_per_box is not null)
          or (p_unit in ('box', 'bag', 'sqft') and p.stock_unit::text = p_unit)
        )
        and (coalesce(p_include_zero, false) or s.qty > 0 or s.damaged_qty > 0)
        and (
          not coalesce(p_low_only, false)
          or (p.low_stock_threshold > 0 and greatest(0, s.qty - s.display_qty) <= p.low_stock_threshold)
        )
        and (
          p_max_boxes is null
          or (
            (p.stock_unit = 'box' and greatest(0, s.qty - s.display_qty) <= p_max_boxes)
            or (p.stock_unit = 'piece' and p.pieces_per_box is not null and greatest(0, s.qty - s.display_qty) <= p_max_boxes * p.pieces_per_box)
          )
        )
        and (p_min_qty is null or greatest(0, s.qty - s.display_qty) >= p_min_qty)
        and (p_max_qty is null or greatest(0, s.qty - s.display_qty) <= p_max_qty)
        and (
          v_q_norm is null
          or p.tile_code_norm ilike v_q_like escape '\'
          or c.name_norm ilike v_q_like escape '\'
          or sz.label_norm ilike v_q_like escape '\'
          or sz.label_norm ilike v_q_size_like escape '\'
          or g.name_norm ilike v_q_like escape '\'
        )
    ),
    grand as (
      select
        count(distinct r.godown_id)::int as godown_count,
        count(distinct r.company_id)::int as company_count,
        count(distinct r.size_id)::int as size_count,
        count(*)::int as item_count,
        coalesce(sum(r.boxes), 0) as total_boxes,
        coalesce(sum(r.loose_pieces), 0) as total_loose_pieces,
        coalesce(sum(r.piece_only), 0) as total_pieces,
        coalesce(sum(r.all_pieces), 0) as total_all_pieces,
        coalesce(sum(r.bags), 0) as total_bags,
        coalesce(sum(r.dmg_boxes), 0) as damaged_boxes,
        coalesce(sum(r.dmg_loose), 0) as damaged_loose_pieces,
        coalesce(sum(r.dmg_pcs), 0) as damaged_pieces,
        coalesce(sum(r.dmg_bags), 0) as damaged_bags,
        round(coalesce(sum(r.row_sqft), 0), 3) as total_sqft
      from rows r
    ),
    by_g as (
      select
        r.godown_id,
        r.godown_name,
        r.godown_address,
        count(*)::int as item_count,
        count(*) filter (where r.low_stock_threshold > 0 and r.avail_qty <= r.low_stock_threshold)::int as low_stock_count,
        coalesce(sum(r.boxes), 0) as total_boxes,
        coalesce(sum(r.loose_pieces), 0) as total_loose_pieces,
        coalesce(sum(r.piece_only), 0) as total_pieces,
        coalesce(sum(r.all_pieces), 0) as total_all_pieces,
        coalesce(sum(r.bags), 0) as total_bags,
        coalesce(sum(r.dmg_boxes), 0) as damaged_boxes,
        coalesce(sum(r.dmg_loose), 0) as damaged_loose_pieces,
        coalesce(sum(r.dmg_pcs), 0) as damaged_pieces,
        coalesce(sum(r.dmg_bags), 0) as damaged_bags,
        round(coalesce(sum(r.row_sqft), 0), 3) as total_sqft
      from rows r
      group by r.godown_id, r.godown_name, r.godown_name_norm, r.godown_address
      order by r.godown_name_norm
    ),
    by_c as (
      select
        r.godown_id,
        r.godown_name,
        r.company_id,
        r.company_name,
        count(*)::int as item_count,
        coalesce(sum(r.boxes), 0) as total_boxes,
        coalesce(sum(r.loose_pieces), 0) as total_loose_pieces,
        coalesce(sum(r.piece_only), 0) as total_pieces,
        coalesce(sum(r.all_pieces), 0) as total_all_pieces,
        coalesce(sum(r.bags), 0) as total_bags,
        round(coalesce(sum(r.row_sqft), 0), 3) as total_sqft
      from rows r
      group by r.godown_id, r.godown_name, r.godown_name_norm, r.company_id, r.company_name, r.company_name_norm
      order by r.godown_name_norm, r.company_name_norm
    ),
    by_s as (
      select
        r.godown_id,
        r.godown_name,
        r.size_id,
        r.size_label,
        count(*)::int as item_count,
        coalesce(sum(r.boxes), 0) as total_boxes,
        coalesce(sum(r.loose_pieces), 0) as total_loose_pieces,
        coalesce(sum(r.piece_only), 0) as total_pieces,
        coalesce(sum(r.all_pieces), 0) as total_all_pieces,
        coalesce(sum(r.bags), 0) as total_bags,
        round(coalesce(sum(r.row_sqft), 0), 3) as total_sqft
      from rows r
      group by r.godown_id, r.godown_name, r.godown_name_norm, r.size_id, r.size_label, r.size_label_norm
      order by r.godown_name_norm, r.size_label_norm
    )
    select jsonb_build_object(
      'grand_total', (select to_jsonb(grand) from grand),
      'by_godown', coalesce((select jsonb_agg(to_jsonb(by_g)) from by_g), '[]'::jsonb),
      'by_company', coalesce((select jsonb_agg(to_jsonb(by_c)) from by_c), '[]'::jsonb),
      'by_size', coalesce((select jsonb_agg(to_jsonb(by_s)) from by_s), '[]'::jsonb)
    )
  );
end
$$;

-- ================================================================ 5. Godown-wise Detailed Inventory Report (Paginated + Exportable)
create or replace function public.godown_inventory_report(
  p_godown_id uuid default null,
  p_company_id uuid default null,
  p_size_ids uuid[] default null,
  p_q text default null,
  p_unit text default null,
  p_low_only boolean default false,
  p_max_boxes numeric default null,
  p_min_qty numeric default null,
  p_max_qty numeric default null,
  p_include_zero boolean default false,
  p_sort text default 'godown',
  p_limit int default 25,
  p_offset int default 0
)
returns table (
  godown_id uuid,
  godown_name text,
  company_id uuid,
  company_name text,
  size_id uuid,
  size_label text,
  product_id uuid,
  tile_code text,
  category_name text,
  stock_unit public.stock_unit,
  pieces_per_box int,
  sqft_per_box numeric,
  sqft_per_piece numeric,
  qty numeric,
  display_qty numeric,
  available_qty numeric,
  damaged_qty numeric,
  product_total_qty numeric,
  product_display_total numeric,
  product_damaged_total numeric,
  low_stock_threshold numeric,
  is_low_stock boolean,
  boxes numeric,
  loose_pieces numeric,
  total_pieces numeric,
  bags numeric,
  sqft numeric,
  total_count bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_q_norm text := nullif(public.normalize_text(coalesce(p_q, '')), '');
  v_q_like text;
  v_q_size_like text;
  v_sizes uuid[] := case when p_size_ids is not null and cardinality(p_size_ids) > 0 then p_size_ids else null end;
  v_lim int := least(greatest(coalesce(p_limit, 25), 1), 1000);
  v_off int := greatest(coalesce(p_offset, 0), 0);
  v_sort text := coalesce(p_sort, 'godown');
begin
  perform public._require_admin();

  if v_q_norm is not null then
    v_q_like := '%' || replace(replace(replace(v_q_norm, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_q_size_like := '%' || replace(replace(replace(regexp_replace(v_q_norm, '\s*[x×*]\s*', 'x', 'g'), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
    with stock_rows as (
      select
        g.id as godown_id,
        g.name as godown_name,
        g.name_norm as godown_name_norm,
        c.id as company_id,
        c.name as company_name,
        c.name_norm as company_name_norm,
        sz.id as size_id,
        sz.label as size_label,
        sz.label_norm as size_label_norm,
        p.id as product_id,
        p.tile_code,
        p.tile_code_norm,
        cat.name as category_name,
        p.stock_unit,
        p.pieces_per_box,
        p.sqft_per_box,
        p.sqft_per_piece,
        s.qty,
        s.display_qty,
        greatest(0, s.qty - s.display_qty) as available_qty,
        s.damaged_qty,
        p.total_qty as product_total_qty,
        p.display_total as product_display_total,
        p.damaged_total as product_damaged_total,
        p.low_stock_threshold,
        (p.low_stock_threshold > 0 and greatest(0, s.qty - s.display_qty) <= p.low_stock_threshold) as row_low_stock
      from public.stock s
      join public.godowns g on g.id = s.godown_id
      join public.products p on p.id = s.product_id
      join public.companies c on c.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      left join public.categories cat on cat.id = p.category_id
      where p.active
        and g.active
        and (p_godown_id is null or g.id = p_godown_id)
        and (p_company_id is null or p.company_id = p_company_id)
        and (v_sizes is null or p.size_id = any (v_sizes))
        and (
          coalesce(p_unit, '') = ''
          or (p_unit = 'piece' and p.stock_unit = 'piece' and p.pieces_per_box is null)
          or (p_unit = 'box_piece' and p.stock_unit = 'piece' and p.pieces_per_box is not null)
          or (p_unit in ('box', 'bag', 'sqft') and p.stock_unit::text = p_unit)
        )
        and (coalesce(p_include_zero, false) or s.qty > 0 or s.damaged_qty > 0)
    ),
    -- When exporting complete inventory (p_include_zero = true, p_godown_id is null), also include products with zero stock rows.
    zero_products as (
      select
        null::uuid as godown_id,
        'No godown stock'::text as godown_name,
        '~'::text as godown_name_norm,
        c.id as company_id,
        c.name as company_name,
        c.name_norm as company_name_norm,
        sz.id as size_id,
        sz.label as size_label,
        sz.label_norm as size_label_norm,
        p.id as product_id,
        p.tile_code,
        p.tile_code_norm,
        cat.name as category_name,
        p.stock_unit,
        p.pieces_per_box,
        p.sqft_per_box,
        p.sqft_per_piece,
        0::numeric as qty,
        0::numeric as display_qty,
        0::numeric as available_qty,
        0::numeric as damaged_qty,
        p.total_qty as product_total_qty,
        p.display_total as product_display_total,
        p.damaged_total as product_damaged_total,
        p.low_stock_threshold,
        p.is_low_stock as row_low_stock
      from public.products p
      join public.companies c on c.id = p.company_id
      join public.sizes sz on sz.id = p.size_id
      left join public.categories cat on cat.id = p.category_id
      where coalesce(p_include_zero, false)
        and p_godown_id is null
        and p.active
        and not exists (select 1 from public.stock s where s.product_id = p.id)
        and (p_company_id is null or p.company_id = p_company_id)
        and (v_sizes is null or p.size_id = any (v_sizes))
        and (
          coalesce(p_unit, '') = ''
          or (p_unit = 'piece' and p.stock_unit = 'piece' and p.pieces_per_box is null)
          or (p_unit = 'box_piece' and p.stock_unit = 'piece' and p.pieces_per_box is not null)
          or (p_unit in ('box', 'bag', 'sqft') and p.stock_unit::text = p_unit)
        )
    ),
    combined as (
      select * from stock_rows
      union all
      select * from zero_products
    ),
    filtered as (
      select cb.*
      from combined cb
      where (not coalesce(p_low_only, false) or cb.row_low_stock)
        and (
          p_max_boxes is null
          or (
            (cb.stock_unit = 'box' and cb.available_qty <= p_max_boxes)
            or (cb.stock_unit = 'piece' and cb.pieces_per_box is not null and cb.available_qty <= p_max_boxes * cb.pieces_per_box)
          )
        )
        and (p_min_qty is null or cb.available_qty >= p_min_qty)
        and (p_max_qty is null or cb.available_qty <= p_max_qty)
        and (
          v_q_norm is null
          or cb.tile_code_norm ilike v_q_like escape '\'
          or cb.company_name_norm ilike v_q_like escape '\'
          or cb.size_label_norm ilike v_q_like escape '\'
          or cb.size_label_norm ilike v_q_size_like escape '\'
          or cb.godown_name_norm ilike v_q_like escape '\'
        )
    )
    select
      f.godown_id,
      f.godown_name,
      f.company_id,
      f.company_name,
      f.size_id,
      f.size_label,
      f.product_id,
      f.tile_code,
      f.category_name,
      f.stock_unit,
      f.pieces_per_box,
      f.sqft_per_box,
      f.sqft_per_piece,
      f.qty,
      f.display_qty,
      f.available_qty,
      f.damaged_qty,
      f.product_total_qty,
      f.product_display_total,
      f.product_damaged_total,
      f.low_stock_threshold,
      f.row_low_stock as is_low_stock,
      case
        when f.stock_unit = 'box' then f.available_qty
        when f.stock_unit = 'piece' and f.pieces_per_box is not null then div(f.available_qty, f.pieces_per_box)
        else null
      end as boxes,
      case
        when f.stock_unit = 'piece' and f.pieces_per_box is not null then mod(f.available_qty, f.pieces_per_box)
        else null
      end as loose_pieces,
      case when f.stock_unit = 'piece' then f.available_qty else null end as total_pieces,
      case when f.stock_unit = 'bag' then f.available_qty else null end as bags,
      round(f.available_qty * case
        when f.stock_unit = 'piece' and f.pieces_per_box is not null and f.sqft_per_box is not null
          then f.sqft_per_box / f.pieces_per_box
        when f.stock_unit = 'piece' then coalesce(f.sqft_per_piece, 0)
        when f.stock_unit = 'box' then coalesce(f.sqft_per_box, 0)
        when f.stock_unit = 'sqft' then 1
        else 0
      end, 3) as sqft,
      count(*) over() as total_count
    from filtered f
    order by
      case when v_sort = 'qty_asc' then f.available_qty else null end asc nulls last,
      case when v_sort = 'qty_desc' then f.available_qty else null end desc nulls last,
      case when v_sort = 'company' then f.company_name_norm else null end asc nulls last,
      case when v_sort = 'size' then f.size_label_norm else null end asc nulls last,
      f.godown_name_norm asc,
      f.company_name_norm asc,
      f.size_label_norm asc,
      f.tile_code_norm asc,
      f.product_id asc
    limit v_lim offset v_off;
end
$$;

-- ================================================================ 6. Dedicated Low-Stock Report (Custom Box Limits & Godown-wise)
create or replace function public.low_stock_report(
  p_threshold_mode text default 'boxes',
  p_max_boxes numeric default 40,
  p_scope text default 'godown',
  p_godown_id uuid default null,
  p_company_id uuid default null,
  p_size_ids uuid[] default null,
  p_q text default null,
  p_include_zero boolean default true,
  p_include_non_box boolean default false,
  p_limit int default 25,
  p_offset int default 0
)
returns table (
  product_id uuid,
  tile_code text,
  company_id uuid,
  company_name text,
  size_id uuid,
  size_label text,
  godown_id uuid,
  godown_name text,
  stock_unit public.stock_unit,
  pieces_per_box int,
  available_qty numeric,
  available_boxes numeric,
  available_loose_pieces numeric,
  available_pieces numeric,
  available_bags numeric,
  low_stock_threshold numeric,
  effective_threshold_boxes numeric,
  godown_breakdown text,
  total_count bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_mode text := case when p_threshold_mode = 'product' then 'product' else 'boxes' end;
  v_scope text := case when p_scope = 'product' then 'product' else 'godown' end;
  v_limit_boxes numeric := greatest(coalesce(p_max_boxes, 40), 0);
  v_q_norm text := nullif(public.normalize_text(coalesce(p_q, '')), '');
  v_q_like text;
  v_q_size_like text;
  v_sizes uuid[] := case when p_size_ids is not null and cardinality(p_size_ids) > 0 then p_size_ids else null end;
  v_lim int := least(greatest(coalesce(p_limit, 25), 1), 1000);
  v_off int := greatest(coalesce(p_offset, 0), 0);
begin
  perform public._require_admin();

  if v_q_norm is not null then
    v_q_like := '%' || replace(replace(replace(v_q_norm, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_q_size_like := '%' || replace(replace(replace(regexp_replace(v_q_norm, '\s*[x×*]\s*', 'x', 'g'), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  if v_scope = 'product' then
    return query
      with prod_godowns as (
        select
          s.product_id,
          string_agg(
            g.name || ': ' || case
              when p.stock_unit = 'box' then greatest(0, s.qty - s.display_qty)::text || ' box'
              when p.stock_unit = 'piece' and p.pieces_per_box is not null
                then div(greatest(0, s.qty - s.display_qty), p.pieces_per_box)::text || ' box + ' || mod(greatest(0, s.qty - s.display_qty), p.pieces_per_box)::text || ' pc'
              else greatest(0, s.qty - s.display_qty)::text || ' ' || p.stock_unit::text
            end,
            ' · ' order by g.name_norm
          ) as breakdown,
          max(g.id::text) filter (where s.qty > 0) as single_gid,
          max(g.name) filter (where s.qty > 0) as single_gname,
          count(*) filter (where s.qty > 0) as g_count
        from public.stock s
        join public.godowns g on g.id = s.godown_id and g.active
        join public.products p on p.id = s.product_id
        where s.qty > 0
          and (p_godown_id is null or g.id = p_godown_id)
        group by s.product_id
      ),
      candidates as (
        select
          p.id as product_id,
          p.tile_code,
          p.tile_code_norm,
          c.id as company_id,
          c.name as company_name,
          c.name_norm as company_name_norm,
          sz.id as size_id,
          sz.label as size_label,
          sz.label_norm as size_label_norm,
          case when coalesce(pg.g_count, 0) = 1 then pg.single_gid::uuid else null end as godown_id,
          case
            when coalesce(pg.g_count, 0) = 0 then 'No godown stock'
            when pg.g_count = 1 then pg.single_gname
            else 'Multiple (' || pg.g_count || ' godowns)'
          end as godown_name,
          p.stock_unit,
          p.pieces_per_box,
          case
            when p_godown_id is not null then coalesce((select greatest(0, s2.qty - s2.display_qty) from public.stock s2 where s2.product_id = p.id and s2.godown_id = p_godown_id), 0)
            else greatest(0, p.total_qty - coalesce((select sum(s3.display_qty) from public.stock s3 where s3.product_id = p.id), 0))
          end as avail_qty,
          p.low_stock_threshold,
          coalesce(pg.breakdown, 'No stock') as godown_breakdown
        from public.products p
        join public.companies c on c.id = p.company_id
        join public.sizes sz on sz.id = p.size_id
        left join prod_godowns pg on pg.product_id = p.id
        where p.active
          and (p_company_id is null or p.company_id = p_company_id)
          and (v_sizes is null or p.size_id = any (v_sizes))
          and (
            v_q_norm is null
            or p.tile_code_norm ilike v_q_like escape '\'
            or c.name_norm ilike v_q_like escape '\'
            or sz.label_norm ilike v_q_like escape '\'
            or sz.label_norm ilike v_q_size_like escape '\'
            or coalesce(public.normalize_text(pg.breakdown), '') ilike v_q_like escape '\'
          )
      ),
      matched as (
        select ca.*
        from candidates ca
        where (coalesce(p_include_zero, true) or ca.avail_qty > 0)
          and (
            case when v_mode = 'product' then
              (ca.low_stock_threshold > 0 and ca.avail_qty <= ca.low_stock_threshold)
            else
              (
                (ca.stock_unit = 'box' and ca.avail_qty <= v_limit_boxes)
                or (ca.stock_unit = 'piece' and ca.pieces_per_box is not null and ca.avail_qty <= v_limit_boxes * ca.pieces_per_box)
                or (coalesce(p_include_non_box, false) and ca.pieces_per_box is null and ca.stock_unit in ('piece', 'bag') and ca.avail_qty <= v_limit_boxes)
              )
            end
          )
      )
      select
        m.product_id,
        m.tile_code,
        m.company_id,
        m.company_name,
        m.size_id,
        m.size_label,
        m.godown_id,
        m.godown_name,
        m.stock_unit,
        m.pieces_per_box,
        m.avail_qty as available_qty,
        case
          when m.stock_unit = 'box' then m.avail_qty
          when m.stock_unit = 'piece' and m.pieces_per_box is not null then div(m.avail_qty, m.pieces_per_box)
          else null
        end as available_boxes,
        case
          when m.stock_unit = 'piece' and m.pieces_per_box is not null then mod(m.avail_qty, m.pieces_per_box)
          else null
        end as available_loose_pieces,
        case when m.stock_unit = 'piece' then m.avail_qty else null end as available_pieces,
        case when m.stock_unit = 'bag' then m.avail_qty else null end as available_bags,
        m.low_stock_threshold,
        case when v_mode = 'boxes' then v_limit_boxes else
          case
            when m.stock_unit = 'box' then m.low_stock_threshold
            when m.stock_unit = 'piece' and m.pieces_per_box is not null then round(m.low_stock_threshold / m.pieces_per_box, 2)
            else null
          end
        end as effective_threshold_boxes,
        m.godown_breakdown,
        count(*) over() as total_count
      from matched m
      order by
        case
          when m.stock_unit = 'box' then m.avail_qty
          when m.stock_unit = 'piece' and m.pieces_per_box is not null then m.avail_qty / m.pieces_per_box
          else m.avail_qty
        end asc,
        m.company_name_norm asc,
        m.tile_code_norm asc,
        m.product_id asc
      limit v_lim offset v_off;
  else
    -- Per-godown scope: never mix stock from different godowns.
    return query
      with godown_rows as (
        -- Existing stock rows (or all products for a single chosen godown)
        select
          p.id as product_id,
          p.tile_code,
          p.tile_code_norm,
          c.id as company_id,
          c.name as company_name,
          c.name_norm as company_name_norm,
          sz.id as size_id,
          sz.label as size_label,
          sz.label_norm as size_label_norm,
          g.id as godown_id,
          g.name as godown_name,
          g.name_norm as godown_name_norm,
          p.stock_unit,
          p.pieces_per_box,
          coalesce(greatest(0, s.qty - s.display_qty), 0) as avail_qty,
          p.low_stock_threshold
        from public.products p
        join public.companies c on c.id = p.company_id
        join public.sizes sz on sz.id = p.size_id
        join public.godowns g on g.active and (p_godown_id is null or g.id = p_godown_id)
        left join public.stock s on s.product_id = p.id and s.godown_id = g.id
        where p.active
          and (p_godown_id is not null or s.product_id is not null)
          and (p_company_id is null or p.company_id = p_company_id)
          and (v_sizes is null or p.size_id = any (v_sizes))
          and (
            v_q_norm is null
            or p.tile_code_norm ilike v_q_like escape '\'
            or c.name_norm ilike v_q_like escape '\'
            or sz.label_norm ilike v_q_like escape '\'
            or sz.label_norm ilike v_q_size_like escape '\'
            or g.name_norm ilike v_q_like escape '\'
          )
      ),
      unstocked_products as (
        -- When viewing all godowns, include products with zero stock in any godown.
        select
          p.id as product_id,
          p.tile_code,
          p.tile_code_norm,
          c.id as company_id,
          c.name as company_name,
          c.name_norm as company_name_norm,
          sz.id as size_id,
          sz.label as size_label,
          sz.label_norm as size_label_norm,
          null::uuid as godown_id,
          'No godown stock'::text as godown_name,
          '~'::text as godown_name_norm,
          p.stock_unit,
          p.pieces_per_box,
          0::numeric as avail_qty,
          p.low_stock_threshold
        from public.products p
        join public.companies c on c.id = p.company_id
        join public.sizes sz on sz.id = p.size_id
        where p_godown_id is null
          and p.active
          and not exists (select 1 from public.stock s where s.product_id = p.id)
          and (p_company_id is null or p.company_id = p_company_id)
          and (v_sizes is null or p.size_id = any (v_sizes))
          and (
            v_q_norm is null
            or p.tile_code_norm ilike v_q_like escape '\'
            or c.name_norm ilike v_q_like escape '\'
            or sz.label_norm ilike v_q_like escape '\'
            or sz.label_norm ilike v_q_size_like escape '\'
          )
      ),
      all_rows as (
        select * from godown_rows
        union all
        select * from unstocked_products
      ),
      matched as (
        select ar.*
        from all_rows ar
        where (coalesce(p_include_zero, true) or ar.avail_qty > 0)
          and (
            case when v_mode = 'product' then
              (ar.low_stock_threshold > 0 and ar.avail_qty <= ar.low_stock_threshold)
            else
              (
                (ar.stock_unit = 'box' and ar.avail_qty <= v_limit_boxes)
                or (ar.stock_unit = 'piece' and ar.pieces_per_box is not null and ar.avail_qty <= v_limit_boxes * ar.pieces_per_box)
                or (coalesce(p_include_non_box, false) and ar.pieces_per_box is null and ar.stock_unit in ('piece', 'bag') and ar.avail_qty <= v_limit_boxes)
              )
            end
          )
      )
      select
        m.product_id,
        m.tile_code,
        m.company_id,
        m.company_name,
        m.size_id,
        m.size_label,
        m.godown_id,
        m.godown_name,
        m.stock_unit,
        m.pieces_per_box,
        m.avail_qty as available_qty,
        case
          when m.stock_unit = 'box' then m.avail_qty
          when m.stock_unit = 'piece' and m.pieces_per_box is not null then div(m.avail_qty, m.pieces_per_box)
          else null
        end as available_boxes,
        case
          when m.stock_unit = 'piece' and m.pieces_per_box is not null then mod(m.avail_qty, m.pieces_per_box)
          else null
        end as available_loose_pieces,
        case when m.stock_unit = 'piece' then m.avail_qty else null end as available_pieces,
        case when m.stock_unit = 'bag' then m.avail_qty else null end as available_bags,
        m.low_stock_threshold,
        case when v_mode = 'boxes' then v_limit_boxes else
          case
            when m.stock_unit = 'box' then m.low_stock_threshold
            when m.stock_unit = 'piece' and m.pieces_per_box is not null then round(m.low_stock_threshold / m.pieces_per_box, 2)
            else null
          end
        end as effective_threshold_boxes,
        m.godown_name as godown_breakdown,
        count(*) over() as total_count
      from matched m
      order by
        case
          when m.stock_unit = 'box' then m.avail_qty
          when m.stock_unit = 'piece' and m.pieces_per_box is not null then m.avail_qty / m.pieces_per_box
          else m.avail_qty
        end asc,
        m.godown_name_norm asc,
        m.company_name_norm asc,
        m.tile_code_norm asc,
        m.product_id asc
      limit v_lim offset v_off;
  end if;
end
$$;

-- ================================================================ 7. Product Received vs Sold Summary & Slip-linked History
create or replace function public.product_stock_activity_summary(p_product_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prod record;
begin
  perform public._require_admin();

  select p.id, p.total_qty, p.display_total, p.damaged_total, p.stock_unit, p.pieces_per_box
  into v_prod
  from public.products p
  where p.id = p_product_id;

  if not found then
    perform public._fail('not-found', 'Product not found.');
  end if;

  return (
    with agg as (
      select
        coalesce(sum(sm.qty_change) filter (where sm.kind in ('receipt', 'import')), 0) as total_received,
        count(*) filter (where sm.kind in ('receipt', 'import'))::int as receipt_count,
        min(sm.created_at) filter (where sm.kind in ('receipt', 'import')) as first_received_at,
        max(sm.created_at) filter (where sm.kind in ('receipt', 'import')) as last_received_at,
        coalesce(sum(-sm.qty_change) filter (where sm.kind = 'slip_finalize'), 0) as gross_deducted,
        coalesce(sum(sm.qty_change) filter (where sm.kind = 'slip_reverse'), 0) as total_reversed,
        count(*) filter (where sm.kind = 'slip_finalize')::int as deduction_count,
        max(sm.created_at) filter (where sm.kind = 'slip_finalize') as last_deducted_at,
        coalesce(sum(-sm.qty_change) filter (where sm.kind = 'damage'), 0)
          - coalesce(sum(sm.qty_change) filter (where sm.kind = 'damage_repaired'), 0) as net_damaged_moved,
        coalesce(sum(sm.qty_change) filter (where sm.kind = 'adjustment'), 0) as net_adjustment
      from public.stock_movements sm
      where sm.product_id = p_product_id
    ),
    by_g as (
      select
        g.id as godown_id,
        g.name as godown_name,
        coalesce(s.qty, 0) as current_qty,
        coalesce(s.display_qty, 0) as display_qty,
        coalesce(s.damaged_qty, 0) as damaged_qty,
        coalesce(sum(sm.qty_change) filter (where sm.kind in ('receipt', 'import')), 0) as received_qty,
        coalesce(sum(-sm.qty_change) filter (where sm.kind = 'slip_finalize'), 0)
          - coalesce(sum(sm.qty_change) filter (where sm.kind = 'slip_reverse'), 0) as sold_qty,
        max(sm.created_at) filter (where sm.kind in ('receipt', 'import')) as last_received_at,
        max(sm.created_at) filter (where sm.kind = 'slip_finalize') as last_deducted_at
      from public.godowns g
      left join public.stock s on s.godown_id = g.id and s.product_id = p_product_id
      left join public.stock_movements sm on sm.godown_id = g.id and sm.product_id = p_product_id
      where s.product_id is not null or sm.id is not null
      group by g.id, g.name, g.name_norm, s.qty, s.display_qty, s.damaged_qty
      order by g.name_norm
    )
    select jsonb_build_object(
      'product_id', v_prod.id,
      'current_available', v_prod.total_qty,
      'current_display', v_prod.display_total,
      'current_damaged', v_prod.damaged_total,
      'total_received', a.total_received,
      'receipt_count', a.receipt_count,
      'first_received_at', a.first_received_at,
      'last_received_at', a.last_received_at,
      'gross_deducted', a.gross_deducted,
      'total_reversed', a.total_reversed,
      'total_sold', greatest(0, a.gross_deducted - a.total_reversed),
      'deduction_count', a.deduction_count,
      'last_deducted_at', a.last_deducted_at,
      'net_damaged_moved', a.net_damaged_moved,
      'net_adjustment', a.net_adjustment,
      'by_godown', coalesce((select jsonb_agg(to_jsonb(bg)) from by_g bg), '[]'::jsonb)
    )
    from agg a
  );
end
$$;

create or replace function public.product_stock_movements(
  p_product_id uuid,
  p_filter text default 'all',
  p_godown_id uuid default null,
  p_limit int default 15,
  p_before_id bigint default null
)
returns table (
  id bigint,
  created_at timestamptz,
  kind public.movement_kind,
  qty_change numeric,
  qty_after numeric,
  unit public.stock_unit,
  godown_id uuid,
  godown_name text,
  note text,
  created_by_name text,
  slip_id uuid,
  slip_no text,
  slip_status public.slip_status,
  customer_name text,
  vehicle_no text,
  slip_finalized_at timestamptz,
  slip_finalized_by_name text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_filter text := coalesce(p_filter, 'all');
  v_lim int := least(greatest(coalesce(p_limit, 15), 1), 100);
begin
  perform public._require_admin();

  return query
    select
      sm.id,
      sm.created_at,
      sm.kind,
      sm.qty_change,
      sm.qty_after,
      sm.unit,
      sm.godown_id,
      g.name as godown_name,
      nullif(sm.note, 'Excel import') as note,
      pr.full_name as created_by_name,
      sm.slip_id,
      ls.slip_no,
      ls.status as slip_status,
      ls.customer_name,
      ls.vehicle_no,
      ls.finalized_at as slip_finalized_at,
      fn.full_name as slip_finalized_by_name
    from public.stock_movements sm
    join public.godowns g on g.id = sm.godown_id
    left join public.profiles pr on pr.id = sm.created_by
    left join public.loading_slips ls on ls.id = sm.slip_id
    left join public.profiles fn on fn.id = ls.finalized_by
    where sm.product_id = p_product_id
      and (p_godown_id is null or sm.godown_id = p_godown_id)
      and (p_before_id is null or sm.id < p_before_id)
      and (
        case v_filter
          when 'received' then sm.kind in ('receipt', 'import')
          when 'deducted' then sm.kind in ('slip_finalize', 'slip_reverse')
          when 'other' then sm.kind not in ('receipt', 'import', 'slip_finalize', 'slip_reverse')
          else true
        end
      )
    order by sm.created_at desc, sm.id desc
    limit v_lim;
end
$$;

-- ================================================================ 8. Grants
revoke execute on function
  public.admin_dashboard_summary(),
  public.search_inventory_page(uuid, uuid[], uuid, text, text, boolean, numeric, numeric, numeric, text, text, int, int),
  public.godown_stock_summary(uuid, uuid, uuid[], text, text, boolean, numeric, numeric, numeric, boolean),
  public.godown_inventory_report(uuid, uuid, uuid[], text, text, boolean, numeric, numeric, numeric, boolean, text, int, int),
  public.low_stock_report(text, numeric, text, uuid, uuid, uuid[], text, boolean, boolean, int, int),
  public.product_stock_activity_summary(uuid),
  public.product_stock_movements(uuid, text, uuid, int, bigint)
from public, anon, authenticated;

grant execute on function
  public.admin_dashboard_summary(),
  public.search_inventory_page(uuid, uuid[], uuid, text, text, boolean, numeric, numeric, numeric, text, text, int, int),
  public.godown_stock_summary(uuid, uuid, uuid[], text, text, boolean, numeric, numeric, numeric, boolean),
  public.godown_inventory_report(uuid, uuid, uuid[], text, text, boolean, numeric, numeric, numeric, boolean, text, int, int),
  public.low_stock_report(text, numeric, text, uuid, uuid, uuid[], text, boolean, boolean, int, int),
  public.product_stock_activity_summary(uuid),
  public.product_stock_movements(uuid, text, uuid, int, bigint)
to authenticated;
