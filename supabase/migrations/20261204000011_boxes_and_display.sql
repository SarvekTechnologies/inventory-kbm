-- Boxes and the display area.
--
-- * products.pieces_per_box: how many pieces one box holds. Stock is still
--   counted in pieces (or Sq. Ft.); boxes are only a way to enter and show it.
-- * stock.display_qty: part of a godown's stock kept out on display. It is
--   still counted in the godown, but can't be moved out or loaded on a slip.
-- Additive only: two new columns, one new function, and new versions of
-- _apply_stock, finalize_slip and import_products.

alter table public.products
  add column pieces_per_box int check (pieces_per_box is null or pieces_per_box between 1 and 10000);

grant insert (pieces_per_box), update (pieces_per_box) on public.products to authenticated;

alter table public.stock
  add column display_qty numeric(14, 3) not null default 0 check (display_qty >= 0),
  add constraint stock_display_within_qty check (display_qty <= qty);

-- Stock change that keeps display pieces in place.
create or replace function public._apply_stock(
  p_product_id uuid,
  p_godown_id uuid,
  p_delta numeric,
  p_kind public.movement_kind,
  p_group_id uuid default null,
  p_slip_id uuid default null,
  p_note text default null
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current numeric;
  v_display numeric;
  v_after numeric;
  v_unit public.stock_unit;
  v_code text;
begin
  if p_delta = 0 then
    return null;
  end if;

  select p.stock_unit, p.tile_code into v_unit, v_code from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Product not found.');
  end if;
  if not exists (select 1 from public.godowns g where g.id = p_godown_id) then
    perform public._fail('not-found', 'Godown not found.');
  end if;

  insert into public.stock (product_id, godown_id, qty) values (p_product_id, p_godown_id, 0)
  on conflict (product_id, godown_id) do nothing;

  select s.qty, s.display_qty into v_current, v_display from public.stock s
  where s.product_id = p_product_id and s.godown_id = p_godown_id
  for update;

  v_after := v_current + p_delta;
  if p_kind = 'adjustment' then
    -- A count covers everything in the godown, display pieces included.
    if v_after < 0 then
      perform public._fail('invalid-quantity', 'The counted quantity can''t be below zero.');
    end if;
    v_display := least(v_display, v_after);
  elsif v_after < v_display then
    -- Pieces on display stay put: only the rest can be moved or loaded.
    perform public._fail('insufficient-stock',
      case when v_display > 0
        then format('Not enough stock of %s: %s available (%s more on display), %s needed.',
          v_code, v_current - v_display, v_display, -p_delta)
        else format('Not enough stock of %s: %s available, %s needed.', v_code, v_current, -p_delta) end,
      jsonb_build_array(jsonb_build_object('product_id', p_product_id, 'godown_id', p_godown_id,
        'tile_code', v_code, 'available', v_current - v_display, 'on_display', v_display, 'needed', -p_delta)));
  end if;

  update public.stock set qty = v_after, display_qty = v_display, updated_at = now()
  where product_id = p_product_id and godown_id = p_godown_id;

  update public.products set total_qty = total_qty + p_delta where id = p_product_id;

  insert into public.stock_movements (product_id, godown_id, kind, qty_change, qty_after, unit, group_id, slip_id, note, created_by)
  values (p_product_id, p_godown_id, p_kind, p_delta, v_after, v_unit, p_group_id, p_slip_id, nullif(btrim(p_note), ''), auth.uid());

  return v_after;
end
$$;

create or replace function public.finalize_slip(p_slip_id uuid, p_version int)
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
  v_display numeric;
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
    -- Pieces kept on display can't be loaded.
    select s.qty - s.display_qty, s.display_qty into v_available, v_display from public.stock s
    where s.product_id = v_need.product_id and s.godown_id = v_need.godown_id;
    if v_available < v_need.qty then
      v_short := v_short || jsonb_build_object('product_id', v_need.product_id, 'godown_id', v_need.godown_id,
        'tile_code', v_need.tile_code, 'godown', v_need.godown, 'unit', v_need.stock_unit,
        'available', v_available, 'on_display', v_display, 'needed', v_need.qty);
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

-- Excel/typed upload: adds an optional whole "boxes" quantity.
create or replace function public.import_products(
  p_rows jsonb,
  p_on_existing text default 'skip',
  p_create_missing boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_rownum int;
  v_results jsonb := '[]'::jsonb;
  v_group uuid := gen_random_uuid();
  v_seen text[] := '{}';
  v_company_id uuid;
  v_size_id uuid;
  v_category_id uuid;
  v_godown_id uuid;
  v_product_id uuid;
  v_unit public.stock_unit;
  v_qty numeric;
  v_boxes numeric;
  v_ppb int;
  v_add numeric;
  v_key text;
  v_status text;
  v_created int := 0;
  v_added int := 0;
  v_skipped int := 0;
  v_errors int := 0;
  v_msg text;
begin
  perform public._require_admin();
  if p_on_existing not in ('skip', 'add_stock') then
    perform public._fail('bad-request', 'Unknown option for existing products.');
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    perform public._fail('bad-request', 'There are no rows to import.');
  end if;
  if jsonb_array_length(p_rows) > 500 then
    perform public._fail('too-many-rows', 'Send at most 500 rows at a time.');
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_rownum := coalesce((v_row ->> 'row')::int, 0);
    v_product_id := null;
    begin
      if coalesce(btrim(v_row ->> 'tile_code'), '') = '' then
        perform public._fail('invalid', 'Tile code is missing.');
      end if;
      if coalesce(btrim(v_row ->> 'company'), '') = '' then
        perform public._fail('invalid', 'Company is missing.');
      end if;
      if coalesce(btrim(v_row ->> 'size'), '') = '' then
        perform public._fail('invalid', 'Size is missing.');
      end if;
      v_unit := coalesce(nullif(v_row ->> 'unit', ''), 'piece')::public.stock_unit;
      v_qty := coalesce(nullif(v_row ->> 'quantity', '')::numeric, 0);
      perform public._check_qty(v_qty, v_unit, true);
      -- Optional whole boxes, added on top of the loose quantity.
      v_boxes := coalesce(nullif(v_row ->> 'boxes', '')::numeric, 0);
      if v_boxes < 0 or v_boxes <> trunc(v_boxes) or v_boxes > 9999999 then
        perform public._fail('invalid-quantity', 'Boxes must be a whole number.');
      end if;

      -- Company
      select c.id into v_company_id from public.companies c where c.name_norm = public.normalize_text(v_row ->> 'company');
      if v_company_id is null then
        if not p_create_missing then
          perform public._fail('unknown-company', format('Company "%s" does not exist.', btrim(v_row ->> 'company')));
        end if;
        insert into public.companies (name) values (btrim(v_row ->> 'company'))
        on conflict (name_norm) do update set name = excluded.name returning id into v_company_id;
      end if;

      -- Size
      select s.id into v_size_id from public.sizes s where s.label_norm = public.normalize_text(v_row ->> 'size');
      if v_size_id is null then
        if not p_create_missing then
          perform public._fail('unknown-size', format('Size "%s" does not exist.', btrim(v_row ->> 'size')));
        end if;
        insert into public.sizes (label) values (btrim(v_row ->> 'size'))
        on conflict (label_norm) do update set label = excluded.label returning id into v_size_id;
      end if;

      -- Category (optional)
      v_category_id := null;
      if coalesce(btrim(v_row ->> 'category'), '') <> '' then
        select c.id into v_category_id from public.categories c where c.name_norm = public.normalize_text(v_row ->> 'category');
        if v_category_id is null then
          if not p_create_missing then
            perform public._fail('unknown-category', format('Category "%s" does not exist.', btrim(v_row ->> 'category')));
          end if;
          insert into public.categories (name) values (btrim(v_row ->> 'category'))
          on conflict (name_norm) do update set name = excluded.name returning id into v_category_id;
        end if;
      end if;

      -- Godown (needed only when adding stock)
      v_godown_id := null;
      if v_qty > 0 or v_boxes > 0 then
        select g.id into v_godown_id from public.godowns g
        where g.name_norm = public.normalize_text(v_row ->> 'godown') and g.active;
        if v_godown_id is null then
          perform public._fail('unknown-godown',
            case when coalesce(btrim(v_row ->> 'godown'), '') = '' then 'Choose a godown for the quantity.'
                 else format('Godown "%s" does not exist.', btrim(v_row ->> 'godown')) end);
        end if;
      end if;

      -- Same company + tile code twice in this file.
      v_key := v_company_id::text || '|' || public.normalize_text(v_row ->> 'tile_code');
      if v_key = any (v_seen) then
        perform public._fail('duplicate-in-file', 'This tile code appears more than once for this company in the file.');
      end if;
      v_seen := v_seen || v_key;

      select p.id into v_product_id from public.products p
      where p.company_id = v_company_id and p.tile_code_norm = public.normalize_text(v_row ->> 'tile_code');

      if v_product_id is not null then
        if p_on_existing = 'skip' or (v_qty = 0 and v_boxes = 0) then
          v_status := 'skipped';
          v_msg := 'Already exists — not changed.';
          v_skipped := v_skipped + 1;
        else
          v_add := case when v_qty > 0 then public.to_stock_unit(v_product_id, v_qty, v_unit) else 0 end;
          if v_boxes > 0 then
            select p.pieces_per_box into v_ppb from public.products p where p.id = v_product_id;
            if v_ppb is null then
              perform public._fail('no-box-size',
                format('Set "pieces per box" for %s on its page first, or enter the quantity in pieces.', btrim(v_row ->> 'tile_code')));
            end if;
            v_add := v_add + public.to_stock_unit(v_product_id, v_boxes * v_ppb, 'piece');
          end if;
          perform public._apply_stock(v_product_id, v_godown_id, v_add, 'import', v_group, null, 'Excel import');
          v_status := 'stock_added';
          v_msg := 'Stock added to existing product.';
          v_added := v_added + 1;
        end if;
      else
        if v_boxes > 0 then
          perform public._fail('no-box-size',
            format('%s is a new tile, so its box size is not known yet. Enter pieces now, then set "pieces per box" on its page.',
              btrim(v_row ->> 'tile_code')));
        end if;
        insert into public.products (company_id, size_id, category_id, tile_code, stock_unit, sqft_per_piece, low_stock_threshold)
        values (
          v_company_id, v_size_id, v_category_id, btrim(v_row ->> 'tile_code'), v_unit,
          nullif(v_row ->> 'sqft_per_piece', '')::numeric,
          coalesce(nullif(v_row ->> 'low_stock_threshold', '')::numeric, 0)
        )
        returning id into v_product_id;
        if v_qty > 0 then
          perform public._apply_stock(v_product_id, v_godown_id, v_qty, 'import', v_group, null, 'Excel import');
        end if;
        v_status := 'created';
        v_msg := 'Added.';
        v_created := v_created + 1;
      end if;
    exception
      when others then
        v_status := 'error';
        v_msg := case when sqlstate = 'P0001' then sqlerrm
                      when sqlstate = '22P02' then 'A value has the wrong format (check unit and numbers).'
                      when sqlstate = '23514' then 'A value is out of range.'
                      else 'This row could not be saved.' end;
        v_errors := v_errors + 1;
        v_product_id := null;
    end;
    v_results := v_results || jsonb_build_object('row', v_rownum, 'status', v_status, 'message', v_msg, 'product_id', v_product_id);
  end loop;

  perform public._audit('products.import', 'import', v_group::text,
    jsonb_build_object('created', v_created, 'stock_added', v_added, 'skipped', v_skipped, 'errors', v_errors));

  return jsonb_build_object('created', v_created, 'stock_added', v_added, 'skipped', v_skipped,
    'errors', v_errors, 'group_id', v_group, 'rows', v_results);
end
$$;

-- Admin: set how much of a godown's stock is on display.
create function public.set_display_qty(
  p_product_id uuid,
  p_godown_id uuid,
  p_display_qty numeric,
  p_note text default null
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_code text;
  v_qty numeric;
  v_before numeric;
begin
  perform public._require_admin();
  select p.stock_unit, p.tile_code into v_unit, v_code from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Product not found.');
  end if;
  perform public._check_qty(p_display_qty, v_unit, true);

  select s.qty, s.display_qty into v_qty, v_before from public.stock s
  where s.product_id = p_product_id and s.godown_id = p_godown_id
  for update;
  if not found then
    v_qty := 0;
    v_before := 0;
  end if;
  if p_display_qty > v_qty then
    perform public._fail('insufficient-stock',
      format('Only %s of %s is in this godown, so at most that can be on display.', v_qty, v_code));
  end if;
  if p_display_qty = v_before then
    perform public._fail('no-change', 'The display already has that quantity.');
  end if;

  update public.stock set display_qty = p_display_qty, updated_at = now()
  where product_id = p_product_id and godown_id = p_godown_id;

  perform public._audit('stock.display', 'product', p_product_id::text,
    jsonb_build_object('godown_id', p_godown_id, 'before', v_before, 'after', p_display_qty,
      'note', nullif(btrim(p_note), '')));
  return p_display_qty;
end
$$;

revoke execute on function public.set_display_qty(uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.set_display_qty(uuid, uuid, numeric, text) to authenticated;
