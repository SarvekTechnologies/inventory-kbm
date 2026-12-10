-- Additive dashboard read models (keeps existing company_stock_summary() intact for main):
--   1. company_stock_summary_v2(): converts Box + Piece stock per product into full boxes + loose pieces,
--      while preserving Box only, Piece only, and Bag units.
--   2. low_stock_alerts(): returns active low-stock products with size and company for hierarchical grouping.
--   3. admin_dashboard_overview(): single-roundtrip counts + top 5 waiting slips for the dashboard.
--   4. Partial index for low-stock queries ordered by size, company, tile code.

create index if not exists products_low_stock_size_idx
  on public.products (size_id, company_id, tile_code_norm, id)
  where active and is_low_stock;

-- Per-company stock totals in full boxes + loose pieces (for Box + Piece), whole boxes (Box only),
-- single pieces (Piece only), bags (Bag only), and Sq. Ft. (information).
create or replace function public.company_stock_summary_v2()
returns table (
  company_id uuid,
  company_name text,
  products bigint,
  low_stock bigint,
  total_boxes numeric,
  total_loose_pieces numeric,
  display_boxes numeric,
  display_loose_pieces numeric,
  damaged_boxes numeric,
  damaged_loose_pieces numeric,
  physical_boxes numeric,
  physical_loose_pieces numeric,
  total_pieces numeric,
  display_pieces numeric,
  damaged_pieces numeric,
  physical_pieces numeric,
  total_bags numeric,
  display_bags numeric,
  damaged_bags numeric,
  physical_bags numeric,
  physical_sqft numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with per_product as (
    select
      p.company_id,
      p.id,
      p.is_low_stock,
      p.stock_unit,
      p.pieces_per_box,
      (p.total_qty + p.display_total + p.damaged_total) as physical_qty,
      case
        when p.stock_unit = 'box' then p.total_qty
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.total_qty, p.pieces_per_box)
        else 0
      end as godown_boxes,
      case
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.total_qty, p.pieces_per_box)
        else 0
      end as godown_loose,
      case
        when p.stock_unit = 'box' then p.display_total
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.display_total, p.pieces_per_box)
        else 0
      end as disp_boxes,
      case
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.display_total, p.pieces_per_box)
        else 0
      end as disp_loose,
      case
        when p.stock_unit = 'box' then p.damaged_total
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.damaged_total, p.pieces_per_box)
        else 0
      end as dmg_boxes,
      case
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.damaged_total, p.pieces_per_box)
        else 0
      end as dmg_loose,
      case
        when p.stock_unit = 'box' then (p.total_qty + p.display_total + p.damaged_total)
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then div(p.total_qty + p.display_total + p.damaged_total, p.pieces_per_box)
        else 0
      end as phys_boxes,
      case
        when p.stock_unit = 'piece' and p.pieces_per_box is not null then mod(p.total_qty + p.display_total + p.damaged_total, p.pieces_per_box)
        else 0
      end as phys_loose,
      case when p.stock_unit = 'piece' and p.pieces_per_box is null then p.total_qty else 0 end as godown_pcs,
      case when p.stock_unit = 'piece' and p.pieces_per_box is null then p.display_total else 0 end as disp_pcs,
      case when p.stock_unit = 'piece' and p.pieces_per_box is null then p.damaged_total else 0 end as dmg_pcs,
      case when p.stock_unit = 'piece' and p.pieces_per_box is null then (p.total_qty + p.display_total + p.damaged_total) else 0 end as phys_pcs,
      case when p.stock_unit = 'bag' then p.total_qty else 0 end as godown_bags,
      case when p.stock_unit = 'bag' then p.display_total else 0 end as disp_bags,
      case when p.stock_unit = 'bag' then p.damaged_total else 0 end as dmg_bags,
      case when p.stock_unit = 'bag' then (p.total_qty + p.display_total + p.damaged_total) else 0 end as phys_bags,
      (p.total_qty + p.display_total + p.damaged_total) * case
        when p.stock_unit = 'piece' and p.pieces_per_box is not null and p.sqft_per_box is not null
          then p.sqft_per_box / p.pieces_per_box
        when p.stock_unit = 'piece' then coalesce(p.sqft_per_piece, 0)
        when p.stock_unit = 'box' then coalesce(p.sqft_per_box, 0)
        else 0
      end as row_sqft
    from public.products p
    where p.active
  )
  select
    c.id as company_id,
    c.name as company_name,
    count(pp.id),
    count(pp.id) filter (where pp.is_low_stock),
    coalesce(sum(pp.godown_boxes), 0),
    coalesce(sum(pp.godown_loose), 0),
    coalesce(sum(pp.disp_boxes), 0),
    coalesce(sum(pp.disp_loose), 0),
    coalesce(sum(pp.dmg_boxes), 0),
    coalesce(sum(pp.dmg_loose), 0),
    coalesce(sum(pp.phys_boxes), 0),
    coalesce(sum(pp.phys_loose), 0),
    coalesce(sum(pp.godown_pcs), 0),
    coalesce(sum(pp.disp_pcs), 0),
    coalesce(sum(pp.dmg_pcs), 0),
    coalesce(sum(pp.phys_pcs), 0),
    coalesce(sum(pp.godown_bags), 0),
    coalesce(sum(pp.disp_bags), 0),
    coalesce(sum(pp.dmg_bags), 0),
    coalesce(sum(pp.phys_bags), 0),
    round(coalesce(sum(pp.row_sqft), 0), 3)
  from public.companies c
  left join per_product pp on pp.company_id = c.id
  where c.active
  group by c.id, c.name
  order by c.name_norm
$$;

-- Active low-stock products with size and company for hierarchical alerts (Size -> Company -> Product).
create or replace function public.low_stock_alerts()
returns table (
  product_id uuid,
  tile_code text,
  size_id uuid,
  size_label text,
  company_id uuid,
  company_name text,
  stock_unit public.stock_unit,
  pieces_per_box int,
  total_qty numeric,
  low_stock_threshold numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    p.id,
    p.tile_code,
    s.id,
    s.label,
    c.id,
    c.name,
    p.stock_unit,
    p.pieces_per_box,
    p.total_qty,
    p.low_stock_threshold
  from public.products p
  join public.sizes s on s.id = p.size_id
  join public.companies c on c.id = p.company_id
  where p.active and p.is_low_stock
  order by s.label_norm, c.name_norm, p.tile_code_norm, p.id
$$;

-- Single-roundtrip admin dashboard KPI counts + top 5 waiting slips.
create or replace function public.admin_dashboard_overview()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with today as (
    select (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') as ts
  ),
  waiting as (
    select
      s.id,
      s.slip_no,
      s.created_at,
      s.attachment_path is not null as has_attachment,
      pr.full_name as created_by_name,
      (select count(*)::int from public.loading_slip_items i where i.slip_id = s.id) as line_count
    from public.loading_slips s
    left join public.profiles pr on pr.id = s.created_by
    where s.status = 'submitted'
    order by s.created_at desc, s.id desc
    limit 5
  )
  select jsonb_build_object(
    'products', (select count(*)::int from public.products p where p.active),
    'low_stock', (select count(*)::int from public.products p where p.active and p.is_low_stock),
    'waiting_slips', (select count(*)::int from public.loading_slips s where s.status = 'submitted'),
    'finalized_today', (
      select count(*)::int
      from public.loading_slips s, today
      where s.status = 'finalized' and s.finalized_at >= today.ts
    ),
    'pending_damage', (select count(*)::int from public.damage_reports d where d.status = 'pending'),
    'recent_waiting_slips', coalesce(
      (select jsonb_agg(jsonb_build_object(
        'id', w.id,
        'slip_no', w.slip_no,
        'created_at', w.created_at,
        'has_attachment', w.has_attachment,
        'created_by_name', w.created_by_name,
        'line_count', w.line_count
      ) order by w.created_at desc, w.id desc) from waiting w),
      '[]'::jsonb
    )
  )
$$;

revoke execute on function
  public.company_stock_summary_v2(),
  public.low_stock_alerts(),
  public.admin_dashboard_overview()
from public, anon, authenticated;

grant execute on function
  public.company_stock_summary_v2(),
  public.low_stock_alerts(),
  public.admin_dashboard_overview()
to authenticated;
