-- Stock changes. Every function is one transaction, checks the caller's role,
-- and writes a ledger row for each change. Stock never goes below zero.

create function public._require_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    perform public._fail('forbidden', 'Only an administrator can do this.');
  end if;
end
$$;

create function public._require_member()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_member() then
    perform public._fail('forbidden', 'Your account is not active. Please contact the administrator.');
  end if;
end
$$;

-- Validates a quantity typed in `p_unit`: positive, whole for pieces, at most 3 decimals for sq ft.
create function public._check_qty(p_qty numeric, p_unit public.stock_unit, p_allow_zero boolean default false)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_qty is null or p_qty < 0 or (p_qty = 0 and not p_allow_zero) then
    perform public._fail('invalid-quantity', 'Enter a quantity greater than zero.');
  end if;
  if p_qty > 99999999999 then
    perform public._fail('invalid-quantity', 'That quantity is too large.');
  end if;
  if p_unit = 'piece' and p_qty <> trunc(p_qty) then
    perform public._fail('invalid-quantity', 'Pieces must be a whole number.');
  end if;
  if p_unit = 'sqft' and p_qty <> round(p_qty, 3) then
    perform public._fail('invalid-quantity', 'Sq. Ft. can have at most 3 decimal places.');
  end if;
end
$$;

-- Converts a quantity typed in `p_unit` into the product's stock unit.
create function public.to_stock_unit(p_product_id uuid, p_qty numeric, p_unit public.stock_unit)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_spp numeric;
  v_code text;
  v_pieces numeric;
begin
  select p.stock_unit, p.sqft_per_piece, p.tile_code into v_unit, v_spp, v_code
  from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Product not found.');
  end if;

  perform public._check_qty(p_qty, p_unit);
  if p_unit = v_unit then
    return p_qty;
  end if;

  if v_spp is null then
    perform public._fail('no-conversion',
      format('%s is counted in %s. Enter the quantity in %s.', v_code,
        case v_unit when 'piece' then 'pieces' else 'Sq. Ft.' end,
        case v_unit when 'piece' then 'pieces' else 'Sq. Ft.' end));
  end if;

  if v_unit = 'sqft' then
    -- pieces -> sq ft
    return round(p_qty * v_spp, 3);
  end if;

  -- sq ft -> pieces: must come out as whole pieces.
  v_pieces := p_qty / v_spp;
  if v_pieces <> trunc(v_pieces) then
    perform public._fail('inexact-conversion',
      format('%s Sq. Ft. is %s pieces of %s. Enter %s or %s Sq. Ft. (%s or %s pieces).',
        p_qty, round(v_pieces, 2), v_code,
        round(floor(v_pieces) * v_spp, 3), round(ceil(v_pieces) * v_spp, 3),
        floor(v_pieces), ceil(v_pieces)),
      jsonb_build_object('lower', round(floor(v_pieces) * v_spp, 3), 'upper', round(ceil(v_pieces) * v_spp, 3)));
  end if;
  return v_pieces;
end
$$;

-- Internal: applies a change (in stock units) to one product+godown and writes the ledger row.
-- Caller must have checked permissions. Returns the new quantity.
create function public._apply_stock(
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

  select s.qty into v_current from public.stock s
  where s.product_id = p_product_id and s.godown_id = p_godown_id
  for update;

  v_after := v_current + p_delta;
  if v_after < 0 then
    perform public._fail('insufficient-stock',
      format('Not enough stock of %s: %s available, %s needed.', v_code, v_current, -p_delta),
      jsonb_build_array(jsonb_build_object('product_id', p_product_id, 'godown_id', p_godown_id,
        'tile_code', v_code, 'available', v_current, 'needed', -p_delta)));
  end if;

  update public.stock set qty = v_after, updated_at = now()
  where product_id = p_product_id and godown_id = p_godown_id;

  update public.products set total_qty = total_qty + p_delta where id = p_product_id;

  insert into public.stock_movements (product_id, godown_id, kind, qty_change, qty_after, unit, group_id, slip_id, note, created_by)
  values (p_product_id, p_godown_id, p_kind, p_delta, v_after, v_unit, p_group_id, p_slip_id, nullif(btrim(p_note), ''), auth.uid());

  return v_after;
end
$$;

create function public._require_active_godown(p_godown_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.godowns g where g.id = p_godown_id and g.active) then
    perform public._fail('godown-inactive', 'Choose an active godown.');
  end if;
end
$$;

-- Admin: add stock that arrived.
create function public.receive_stock(
  p_product_id uuid,
  p_godown_id uuid,
  p_qty numeric,
  p_unit public.stock_unit,
  p_note text default null
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_qty numeric;
  v_after numeric;
begin
  perform public._require_admin();
  perform public._require_active_godown(p_godown_id);
  v_qty := public.to_stock_unit(p_product_id, p_qty, p_unit);
  v_after := public._apply_stock(p_product_id, p_godown_id, v_qty, 'receipt', gen_random_uuid(), null, p_note);
  perform public._audit('stock.receive', 'product', p_product_id::text,
    jsonb_build_object('godown_id', p_godown_id, 'qty', v_qty, 'entered', p_qty, 'unit', p_unit, 'after', v_after));
  return v_after;
end
$$;

-- Admin: set the counted quantity for a product in a godown (in its stock unit).
create function public.adjust_stock(
  p_product_id uuid,
  p_godown_id uuid,
  p_counted_qty numeric,
  p_reason text
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_current numeric;
  v_after numeric;
begin
  perform public._require_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    perform public._fail('reason-required', 'Write a short reason for the correction.');
  end if;

  select p.stock_unit into v_unit from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Product not found.');
  end if;
  perform public._check_qty(p_counted_qty, v_unit, true);

  insert into public.stock (product_id, godown_id, qty) values (p_product_id, p_godown_id, 0)
  on conflict (product_id, godown_id) do nothing;
  select s.qty into v_current from public.stock s
  where s.product_id = p_product_id and s.godown_id = p_godown_id for update;

  if p_counted_qty = v_current then
    perform public._fail('no-change', 'The stock is already at that quantity.');
  end if;

  v_after := public._apply_stock(p_product_id, p_godown_id, p_counted_qty - v_current, 'adjustment', gen_random_uuid(), null, p_reason);
  perform public._audit('stock.adjust', 'product', p_product_id::text,
    jsonb_build_object('godown_id', p_godown_id, 'before', v_current, 'after', v_after, 'reason', p_reason));
  return v_after;
end
$$;

-- Admin: move stock between godowns.
create function public.transfer_stock(
  p_product_id uuid,
  p_from_godown_id uuid,
  p_to_godown_id uuid,
  p_qty numeric,
  p_unit public.stock_unit,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_qty numeric;
  v_group uuid := gen_random_uuid();
  v_from_after numeric;
  v_to_after numeric;
begin
  perform public._require_admin();
  if p_from_godown_id = p_to_godown_id then
    perform public._fail('same-godown', 'Choose two different godowns.');
  end if;
  perform public._require_active_godown(p_to_godown_id);
  v_qty := public.to_stock_unit(p_product_id, p_qty, p_unit);

  -- Lock both rows in a fixed order so two transfers can't deadlock.
  insert into public.stock (product_id, godown_id, qty) values (p_product_id, p_to_godown_id, 0)
  on conflict (product_id, godown_id) do nothing;
  perform 1 from public.stock s
  where s.product_id = p_product_id and s.godown_id in (p_from_godown_id, p_to_godown_id)
  order by s.godown_id for update;

  v_from_after := public._apply_stock(p_product_id, p_from_godown_id, -v_qty, 'transfer_out', v_group, null, p_note);
  v_to_after := public._apply_stock(p_product_id, p_to_godown_id, v_qty, 'transfer_in', v_group, null, p_note);
  perform public._audit('stock.transfer', 'product', p_product_id::text,
    jsonb_build_object('from', p_from_godown_id, 'to', p_to_godown_id, 'qty', v_qty));
  return jsonb_build_object('from_qty', v_from_after, 'to_qty', v_to_after, 'group_id', v_group);
end
$$;

-- Admin: bulk create products (and optionally add opening stock) from an import.
-- p_rows: [{ "row": 2, "company": "Atom", "size": "2x2", "tile_code": "AT101",
--            "unit": "piece", "quantity": 100, "godown": "Main", "category": null,
--            "low_stock_threshold": 10, "sqft_per_piece": null }]
-- p_on_existing: 'skip' (report as duplicate) or 'add_stock' (add quantity to the existing product).
-- p_create_missing: create companies/sizes/categories that don't exist yet.
-- Each row succeeds or fails on its own; returns a per-row summary.
create function public.import_products(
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
      if v_qty > 0 then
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
        if p_on_existing = 'skip' or v_qty = 0 then
          v_status := 'skipped';
          v_msg := 'Already exists — not changed.';
          v_skipped := v_skipped + 1;
        else
          perform public._apply_stock(v_product_id, v_godown_id,
            public.to_stock_unit(v_product_id, v_qty, v_unit), 'import', v_group, null, 'Excel import');
          v_status := 'stock_added';
          v_msg := 'Stock added to existing product.';
          v_added := v_added + 1;
        end if;
      else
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

-- Belt and braces: nothing here is callable unless granted below.
revoke execute on function
  public._require_admin(), public._require_member(),
  public._check_qty(numeric, public.stock_unit, boolean),
  public._apply_stock(uuid, uuid, numeric, public.movement_kind, uuid, uuid, text),
  public._require_active_godown(uuid),
  public.to_stock_unit(uuid, numeric, public.stock_unit),
  public.receive_stock(uuid, uuid, numeric, public.stock_unit, text),
  public.adjust_stock(uuid, uuid, numeric, text),
  public.transfer_stock(uuid, uuid, uuid, numeric, public.stock_unit, text),
  public.import_products(jsonb, text, boolean)
from public, anon, authenticated;

grant execute on function
  public.to_stock_unit(uuid, numeric, public.stock_unit),
  public.receive_stock(uuid, uuid, numeric, public.stock_unit, text),
  public.adjust_stock(uuid, uuid, numeric, text),
  public.transfer_stock(uuid, uuid, uuid, numeric, public.stock_unit, text),
  public.import_products(jsonb, text, boolean)
to authenticated;
