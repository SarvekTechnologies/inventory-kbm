-- Daily Loading Slips & Admin Finalization History (additive read-only RPCs + partial index).
-- Uses existing loading_slips, loading_slip_items, stock_movements, and profiles without altering
-- finalize_slip(), stock deduction, or existing tables.

create index if not exists loading_slips_finalized_idx
  on public.loading_slips (finalized_at desc, id)
  where finalized_at is not null;

-- Today's (IST) loading slip & finalization summary, admin-wise activity, and today's slips with lines.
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
        and s.status not in ('cancelled', 'rejected')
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
      'created_today', (select count(*)::int from public.loading_slips s where s.created_at >= v_start and s.created_at < v_end),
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

-- Filterable, permanent finalization & slip line history table (admin only).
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
  v_from timestamptz := case when p_from_date is not null then (p_from_date::timestamp at time zone 'Asia/Kolkata') end;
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
    and (v_from is null or coalesce(s.finalized_at, s.created_at) >= v_from)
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

revoke execute on function
  public.today_slips_summary(),
  public.slip_finalization_history(date, date, text, uuid, uuid, uuid, text, text, int)
from public, anon, authenticated;

grant execute on function
  public.today_slips_summary(),
  public.slip_finalization_history(date, date, text, uuid, uuid, uuid, text, text, int)
to authenticated;
