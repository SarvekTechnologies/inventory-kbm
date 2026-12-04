-- Display areas: showroom places (front display, wall, sample section …)
-- that hold pieces taken out of a godown.
--
--   godown stock    = stock.qty            (sum: products.total_qty, as before)
--   display stock   = display_stock.qty    (sum: products.display_total, new)
--   physical stock  = godown stock + display stock
--
-- A transfer takes pieces out of a godown and puts them on display; a return
-- does the opposite. Each is one transaction, never changes the physical
-- total, and writes both the stock ledger and the display history.
-- Lock order everywhere: stock row → display rows → product row.
--
-- Additive: three new tables, one new column, two new functions, a new
-- version of company_stock_summary (more columns), and a one-time move of the
-- old "on display" marks (stock.display_qty) into a display area.

-- ------------------------------------------------------------------ tables
create table public.display_locations (
  id uuid primary key default gen_random_uuid(),
  -- e.g. Front Display, Ground Floor, Wall Display, Sample Section
  area text not null check (char_length(btrim(area)) between 1 and 60),
  floor text check (floor is null or char_length(floor) <= 40),
  -- Rack / Wall / Section / Shelf
  section text check (section is null or char_length(section) <= 60),
  -- Exact spot, e.g. "Rack 3, shelf 2"
  spot text check (spot is null or char_length(spot) <= 80),
  description text check (description is null or char_length(description) <= 300),
  location_key text generated always as (
    public.normalize_text(area) || '|' || public.normalize_text(floor) || '|' ||
    public.normalize_text(section) || '|' || public.normalize_text(spot)
  ) stored unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger display_locations_updated_at before update on public.display_locations
  for each row execute function public.set_updated_at();

-- What is on display, per tile, place and the godown it came from.
create table public.display_stock (
  product_id uuid not null references public.products (id) on delete restrict,
  location_id uuid not null references public.display_locations (id) on delete restrict,
  source_godown_id uuid not null references public.godowns (id) on delete restrict,
  qty numeric(14, 3) not null default 0 check (qty >= 0),
  -- When pieces were last put here (the "transfer date").
  placed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (product_id, location_id, source_godown_id)
);

create index display_stock_location_idx on public.display_stock (location_id) where qty > 0;
create index display_stock_product_idx on public.display_stock (product_id) where qty > 0;

-- Display history: every transfer and return.
create table public.display_movements (
  id bigint generated always as identity primary key,
  txn_no text generated always as ('DSP-' || lpad(id::text, 6, '0')) stored,
  kind text not null check (kind in ('transfer', 'return')),
  product_id uuid not null references public.products (id) on delete restrict,
  -- Transfer: where the pieces came from. Return: where they went.
  godown_id uuid not null references public.godowns (id) on delete restrict,
  location_id uuid not null references public.display_locations (id) on delete restrict,
  qty numeric(14, 3) not null check (qty > 0),
  unit public.stock_unit not null,
  -- Same group_id as the stock ledger row.
  group_id uuid not null,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index display_movements_created_idx on public.display_movements (created_at desc);
create index display_movements_product_idx on public.display_movements (product_id, created_at desc);
create index display_movements_location_idx on public.display_movements (location_id, created_at desc);

alter table public.products
  add column display_total numeric(14, 3) not null default 0 check (display_total >= 0);

comment on column public.products.total_qty is 'Stock in godowns (sum of stock.qty). Physical stock = total_qty + display_total.';
comment on column public.products.display_total is 'Stock in display areas (sum of display_stock.qty).';

-- ------------------------------------------------------------------ access
alter table public.display_locations enable row level security;
alter table public.display_stock enable row level security;
alter table public.display_movements enable row level security;

grant select on public.display_locations, public.display_stock to authenticated;
grant insert (area, floor, section, spot, description, active),
      update (area, floor, section, spot, description, active)
  on public.display_locations to authenticated;
grant select on public.display_movements to authenticated;

create policy display_locations_select on public.display_locations for select to authenticated
  using ((select public.is_active_member()));
create policy display_locations_admin_insert on public.display_locations for insert to authenticated
  with check ((select public.is_admin()));
create policy display_locations_admin_update on public.display_locations for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
-- No delete: a place that is no longer used is switched off (active = false).

create policy display_stock_select on public.display_stock for select to authenticated
  using ((select public.is_active_member()));
-- Display stock changes only through the functions below.

create policy display_movements_admin_select on public.display_movements for select to authenticated
  using ((select public.is_admin()));

-- ------------------------------------------------------------------ functions
create function public._display_label(p_location_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select concat_ws(' · ', l.area, nullif(btrim(l.floor), ''), nullif(btrim(l.section), ''), nullif(btrim(l.spot), ''))
  from public.display_locations l where l.id = p_location_id
$$;

-- Admin: take pieces out of a godown and put them on display.
create function public.transfer_to_display(
  p_product_id uuid,
  p_godown_id uuid,
  p_location_id uuid,
  p_qty numeric,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_code text;
  v_group uuid := gen_random_uuid();
  v_godown_after numeric;
  v_display_after numeric;
  v_id bigint;
  v_txn text;
  v_label text;
begin
  perform public._require_admin();
  select p.stock_unit, p.tile_code into v_unit, v_code from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Tile not found.');
  end if;
  perform public._check_qty(p_qty, v_unit);
  if not exists (select 1 from public.display_locations l where l.id = p_location_id and l.active) then
    perform public._fail('location-inactive', 'Choose an active display location.');
  end if;
  if not exists (select 1 from public.godowns g where g.id = p_godown_id) then
    perform public._fail('not-found', 'Godown not found.');
  end if;
  v_label := public._display_label(p_location_id);

  -- Lock order: stock row, display row, product row (inside _apply_stock).
  insert into public.stock (product_id, godown_id, qty) values (p_product_id, p_godown_id, 0)
  on conflict (product_id, godown_id) do nothing;
  perform 1 from public.stock s where s.product_id = p_product_id and s.godown_id = p_godown_id for update;
  insert into public.display_stock (product_id, location_id, source_godown_id, qty)
  values (p_product_id, p_location_id, p_godown_id, 0)
  on conflict (product_id, location_id, source_godown_id) do nothing;
  perform 1 from public.display_stock d
  where d.product_id = p_product_id and d.location_id = p_location_id and d.source_godown_id = p_godown_id
  for update;

  -- Refuses (and rolls everything back) if the godown has too little.
  v_godown_after := public._apply_stock(p_product_id, p_godown_id, -p_qty, 'to_display', v_group, null,
    coalesce(nullif(btrim(p_note), ''), 'To display: ' || v_label));

  update public.display_stock set qty = qty + p_qty, placed_at = now(), updated_at = now()
  where product_id = p_product_id and location_id = p_location_id and source_godown_id = p_godown_id
  returning qty into v_display_after;
  update public.products set display_total = display_total + p_qty where id = p_product_id;

  insert into public.display_movements (kind, product_id, godown_id, location_id, qty, unit, group_id, note, created_by)
  values ('transfer', p_product_id, p_godown_id, p_location_id, p_qty, v_unit, v_group, nullif(btrim(p_note), ''), auth.uid())
  returning id, txn_no into v_id, v_txn;

  perform public._audit('display.transfer', 'product', p_product_id::text,
    jsonb_build_object('txn_no', v_txn, 'godown_id', p_godown_id, 'location_id', p_location_id, 'qty', p_qty));
  return jsonb_build_object('id', v_id, 'txn_no', v_txn, 'godown_qty', v_godown_after, 'display_qty', v_display_after);
end
$$;

-- Admin: bring pieces back from a display place to a godown.
create function public.return_from_display(
  p_product_id uuid,
  p_location_id uuid,
  p_to_godown_id uuid,
  p_qty numeric,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_code text;
  v_group uuid := gen_random_uuid();
  v_have numeric;
  v_left numeric;
  v_take numeric;
  v_row record;
  v_godown_after numeric;
  v_id bigint;
  v_txn text;
  v_label text;
begin
  perform public._require_admin();
  select p.stock_unit, p.tile_code into v_unit, v_code from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Tile not found.');
  end if;
  perform public._check_qty(p_qty, v_unit);
  if not exists (select 1 from public.display_locations l where l.id = p_location_id) then
    perform public._fail('not-found', 'Display location not found.');
  end if;
  perform public._require_active_godown(p_to_godown_id);
  v_label := public._display_label(p_location_id);

  -- Lock order: stock row, display rows, product row (inside _apply_stock).
  insert into public.stock (product_id, godown_id, qty) values (p_product_id, p_to_godown_id, 0)
  on conflict (product_id, godown_id) do nothing;
  perform 1 from public.stock s where s.product_id = p_product_id and s.godown_id = p_to_godown_id for update;
  perform 1 from public.display_stock d
  where d.product_id = p_product_id and d.location_id = p_location_id
  order by d.source_godown_id
  for update;

  select coalesce(sum(d.qty), 0) into v_have from public.display_stock d
  where d.product_id = p_product_id and d.location_id = p_location_id;
  if v_have < p_qty then
    perform public._fail('insufficient-display',
      format('Only %s of %s is on display at %s; you asked to return %s.', v_have, v_code, v_label, p_qty),
      jsonb_build_object('on_display', v_have, 'needed', p_qty));
  end if;

  -- Take from the pieces placed longest ago first.
  v_left := p_qty;
  for v_row in
    select d.source_godown_id, d.qty from public.display_stock d
    where d.product_id = p_product_id and d.location_id = p_location_id and d.qty > 0
    order by d.placed_at, d.source_godown_id
  loop
    v_take := least(v_row.qty, v_left);
    update public.display_stock set qty = qty - v_take, updated_at = now()
    where product_id = p_product_id and location_id = p_location_id and source_godown_id = v_row.source_godown_id;
    v_left := v_left - v_take;
    exit when v_left = 0;
  end loop;

  v_godown_after := public._apply_stock(p_product_id, p_to_godown_id, p_qty, 'from_display', v_group, null,
    coalesce(nullif(btrim(p_note), ''), 'Back from display: ' || v_label));
  update public.products set display_total = display_total - p_qty where id = p_product_id;

  insert into public.display_movements (kind, product_id, godown_id, location_id, qty, unit, group_id, note, created_by)
  values ('return', p_product_id, p_to_godown_id, p_location_id, p_qty, v_unit, v_group, nullif(btrim(p_note), ''), auth.uid())
  returning id, txn_no into v_id, v_txn;

  perform public._audit('display.return', 'product', p_product_id::text,
    jsonb_build_object('txn_no', v_txn, 'godown_id', p_to_godown_id, 'location_id', p_location_id, 'qty', p_qty));
  return jsonb_build_object('id', v_id, 'txn_no', v_txn, 'godown_qty', v_godown_after, 'display_left', v_have - p_qty);
end
$$;

revoke execute on function
  public._display_label(uuid),
  public.transfer_to_display(uuid, uuid, uuid, numeric, text),
  public.return_from_display(uuid, uuid, uuid, numeric, text)
from public, anon, authenticated;
grant execute on function
  public.transfer_to_display(uuid, uuid, uuid, numeric, text),
  public.return_from_display(uuid, uuid, uuid, numeric, text)
to authenticated;

-- Summary per company: godown, display and physical totals.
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
  display_sqft numeric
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
    coalesce(sum(p.display_total) filter (where p.stock_unit = 'sqft'), 0)
  from public.companies c
  left join public.products p on p.company_id = c.id and p.active
  where c.active
  group by c.id, c.name
  order by c.name_norm
$$;

revoke execute on function public.company_stock_summary() from public, anon;
grant execute on function public.company_stock_summary() to authenticated;

-- ------------------------------------------------------------------ one-time move
-- Pieces marked "on display" inside a godown (stock.display_qty) move into a
-- display area named after that godown. The physical total doesn't change.
do $$
declare
  v_row record;
  v_loc uuid;
  v_group uuid;
  v_after numeric;
  v_moved int := 0;
begin
  for v_row in
    select s.product_id, s.godown_id, s.display_qty, g.name as godown, p.stock_unit
    from public.stock s
    join public.godowns g on g.id = s.godown_id
    join public.products p on p.id = s.product_id
    where s.display_qty > 0
    order by s.product_id, s.godown_id
  loop
    insert into public.display_locations (area, description)
    values (left('Display (from ' || v_row.godown || ')', 60), 'Made when the old "on display" counts moved into Display Areas.')
    on conflict (location_key) do update set updated_at = now()
    returning id into v_loc;
    v_group := gen_random_uuid();

    update public.stock set qty = qty - v_row.display_qty, display_qty = 0, updated_at = now()
    where product_id = v_row.product_id and godown_id = v_row.godown_id
    returning qty into v_after;
    update public.products set total_qty = total_qty - v_row.display_qty, display_total = display_total + v_row.display_qty
    where id = v_row.product_id;

    insert into public.stock_movements (product_id, godown_id, kind, qty_change, qty_after, unit, group_id, note)
    values (v_row.product_id, v_row.godown_id, 'to_display', -v_row.display_qty, v_after, v_row.stock_unit, v_group,
      'Moved into Display Areas (was marked on display)');
    insert into public.display_stock (product_id, location_id, source_godown_id, qty)
    values (v_row.product_id, v_loc, v_row.godown_id, v_row.display_qty)
    on conflict (product_id, location_id, source_godown_id) do update set qty = public.display_stock.qty + excluded.qty;
    insert into public.display_movements (kind, product_id, godown_id, location_id, qty, unit, group_id, note)
    values ('transfer', v_row.product_id, v_row.godown_id, v_loc, v_row.display_qty, v_row.stock_unit, v_group,
      'Moved from the old "on display" count');
    v_moved := v_moved + 1;
  end loop;

  if v_moved > 0 then
    insert into public.audit_logs (action, entity_type, entity_id, changes)
    values ('display.migrate', 'display', null, jsonb_build_object('rows_moved', v_moved));
  end if;
end
$$;
