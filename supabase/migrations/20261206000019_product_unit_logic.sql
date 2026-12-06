-- Product unit logic: every product is counted in Piece, Box or Bag.
--
--   Setup          stock_unit   pieces_per_box   stock is kept in
--   Piece only     piece        null             pieces
--   Box + Piece    piece        N (1 box = N)    pieces (boxes + loose pieces)
--   Box only       box          null             whole boxes
--   Bag only       bag          null             whole bags
--
-- * Only Box may convert (to pieces), and only when the admin enabled Piece
--   by entering pieces per box. Piece and Bag never convert.
-- * Sq. Ft. is information only (sqft_per_box on Box products); stock is
--   never typed in Sq. Ft. any more.
-- * Existing products (all piece + pieces per box) are already "Box + Piece":
--   no data changes. Additive: nothing is dropped except one CHECK that is
--   replaced by a wider one.

-- ================================================================ quantities
-- Whole numbers for Piece, Box and Bag; 'sqft' kept only for old records.
create or replace function public._check_qty(p_qty numeric, p_unit public.stock_unit, p_allow_zero boolean default false)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  if p_qty is null or p_qty < 0 or (p_qty = 0 and not p_allow_zero) then
    perform public._fail('invalid-quantity', 'Enter a quantity greater than zero.');
  end if;
  if p_qty > 99999999999 then
    perform public._fail('invalid-quantity', 'That quantity is too large.');
  end if;
  if p_unit in ('piece', 'box', 'bag') and p_qty <> trunc(p_qty) then
    perform public._fail('invalid-quantity',
      format('%s must be a whole number.', case p_unit when 'piece' then 'Pieces' when 'box' then 'Boxes' else 'Bags' end));
  end if;
  if p_unit = 'sqft' and p_qty <> round(p_qty, 3) then
    perform public._fail('invalid-quantity', 'Sq. Ft. can have at most 3 decimal places.');
  end if;
end
$$;

-- Converts a quantity typed in `p_unit` into the product's stock unit.
-- Same unit: unchanged. Box -> pieces: only for Box + Piece products. Anything else is refused.
create or replace function public.to_stock_unit(p_product_id uuid, p_qty numeric, p_unit public.stock_unit)
returns numeric
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_unit;
  v_ppb int;
  v_code text;
begin
  select p.stock_unit, p.pieces_per_box, p.tile_code into v_unit, v_ppb, v_code
  from public.products p where p.id = p_product_id;
  if not found then
    perform public._fail('not-found', 'Product not found.');
  end if;

  perform public._check_qty(p_qty, p_unit);
  if p_unit = v_unit then
    return p_qty;
  end if;
  if p_unit = 'box' and v_unit = 'piece' and v_ppb is not null then
    return p_qty * v_ppb;
  end if;

  perform public._fail('unit-not-allowed',
    format('%s is counted in %s. Enter the quantity in %s.', v_code,
      public.unit_setup_label(v_unit, v_ppb), public.unit_setup_label(v_unit, v_ppb)));
end
$$;

-- "Pieces", "Boxes + pieces", "Boxes", "Bags" (for messages).
create or replace function public.unit_setup_label(p_unit public.stock_unit, p_ppb int)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_unit = 'piece' and p_ppb is not null then 'boxes + pieces'
    when p_unit = 'piece' then 'pieces'
    when p_unit = 'box' then 'boxes'
    when p_unit = 'bag' then 'bags'
    else 'Sq. Ft.'
  end
$$;

-- ================================================================ product setup
-- Pieces per box only for "Box + Piece" (stock kept in pieces).
alter table public.products
  add constraint products_ppb_only_box_piece check (pieces_per_box is null or stock_unit = 'piece');

-- Sq. Ft. per box (info) only for Box products: Box only, or Box + Piece.
alter table public.products drop constraint if exists products_box_sqft_needs_pieces;
alter table public.products
  add constraint products_sqft_per_box_only_box check (
    sqft_per_box is null or stock_unit = 'box' or (stock_unit = 'piece' and pieces_per_box is not null));

-- Units are new choices for products only; 'sqft' can't be chosen any more.
create or replace function public._guard_product_unit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.stock_unit = 'sqft' then
      perform public._fail('unit-not-allowed', 'Choose Piece, Box or Bag.');
    end if;
    return new;
  end if;

  if new.stock_unit is distinct from old.stock_unit then
    if new.stock_unit = 'sqft' then
      perform public._fail('unit-not-allowed', 'Choose Piece, Box or Bag.');
    end if;
    -- Quantities would change meaning: only allowed with nothing in stock and nothing waiting.
    if exists (select 1 from public.stock s
               where s.product_id = old.id and (s.qty <> 0 or s.display_qty <> 0 or s.damaged_qty <> 0))
       or exists (select 1 from public.display_stock d where d.product_id = old.id and d.qty <> 0) then
      perform public._fail('unit-locked',
        'The unit can''t be changed while this product has stock (good, on display or damaged). Bring the stock to zero first.');
    end if;
    if exists (select 1 from public.loading_slip_items i join public.loading_slips s on s.id = i.slip_id
               where i.product_id = old.id and s.status in ('draft', 'submitted', 'rejected')) then
      perform public._fail('unit-locked', 'The unit can''t be changed while an open loading slip has this product.');
    end if;
    if exists (select 1 from public.damage_reports r where r.product_id = old.id and r.status = 'pending') then
      perform public._fail('unit-locked', 'The unit can''t be changed while a damage report for this product is waiting.');
    end if;
  end if;

  -- Turning Piece off (Box + Piece -> Piece only is not this; this is clearing the box size):
  -- open slip lines typed in boxes would lose their meaning.
  if old.pieces_per_box is not null and new.pieces_per_box is null and new.stock_unit = 'piece'
     and exists (select 1 from public.loading_slip_items i join public.loading_slips s on s.id = i.slip_id
                 where i.product_id = old.id and i.unit = 'box' and s.status in ('draft', 'submitted', 'rejected'))
  then
    perform public._fail('unit-locked', 'An open loading slip has this product in boxes. Finish or change that slip first.');
  end if;
  return new;
end
$$;

drop trigger if exists products_guard_unit on public.products;
create trigger products_guard_unit before insert or update of stock_unit, pieces_per_box on public.products
  for each row execute function public._guard_product_unit();

-- ================================================================ import
-- Row fields: tile_code, company, size, category, godown, low_stock_threshold, row,
--   unit            'piece' | 'box' | 'bag'
--   pieces_per_box  Box only: enables Piece (1 box = N pieces). Leave empty for Box only.
--   sqft_per_box    Box only, information.
--   boxes           whole boxes (Box products)
--   quantity        pieces (Piece, or loose pieces of Box + Piece) or bags (Bag)
-- New products get the row's setup. Existing products keep theirs (Piece is
-- never switched on automatically); a row unit that doesn't fit is an error.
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
  v_unit_text text;
  v_unit public.stock_unit;
  v_qty numeric;
  v_boxes numeric;
  v_ppb int;
  v_unit_db public.stock_unit;
  v_new_ppb numeric;
  v_new_spb numeric;
  v_spp numeric;
  v_add numeric;
  v_key text;
  v_status text;
  v_code text;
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
      v_code := btrim(coalesce(v_row ->> 'tile_code', ''));
      if v_code = '' then
        perform public._fail('invalid', 'Tile code is missing.');
      end if;
      if coalesce(btrim(v_row ->> 'company'), '') = '' then
        perform public._fail('invalid', 'Company is missing.');
      end if;
      if coalesce(btrim(v_row ->> 'size'), '') = '' then
        perform public._fail('invalid', 'Size is missing.');
      end if;
      v_unit_text := coalesce(nullif(btrim(v_row ->> 'unit'), ''), 'piece');
      if v_unit_text not in ('piece', 'box', 'bag') then
        perform public._fail('unit-not-allowed', 'Unit must be Piece, Box or Bag.');
      end if;
      v_unit := v_unit_text::public.stock_unit;
      v_qty := coalesce(nullif(v_row ->> 'quantity', '')::numeric, 0);
      v_boxes := coalesce(nullif(v_row ->> 'boxes', '')::numeric, 0);
      perform public._check_qty(v_qty, case when v_unit = 'bag' then 'bag'::public.stock_unit else 'piece' end, true);
      perform public._check_qty(v_boxes, 'box', true);
      if v_boxes > 9999999 then
        perform public._fail('invalid-quantity', 'That number of boxes is too large.');
      end if;
      -- Box size from the row: only for new Box products, and only when Piece is wanted.
      v_new_ppb := nullif(v_row ->> 'pieces_per_box', '')::numeric;
      if v_new_ppb is not null and (v_new_ppb <> trunc(v_new_ppb) or v_new_ppb < 1 or v_new_ppb > 10000) then
        perform public._fail('invalid', 'Pieces per box must be a whole number from 1 to 10000.');
      end if;
      v_new_spb := nullif(v_row ->> 'sqft_per_box', '')::numeric;
      if v_new_spb is not null and (v_new_spb <= 0 or v_new_spb <> round(v_new_spb, 3)) then
        perform public._fail('invalid', 'Sq. Ft. per box must be more than 0, with at most 3 decimals.');
      end if;
      if v_unit <> 'box' and (v_new_ppb is not null or v_new_spb is not null) then
        perform public._fail('invalid', 'Pieces per box and Sq. Ft. per box are only for Box products.');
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
      v_key := v_company_id::text || '|' || public.normalize_text(v_code);
      if v_key = any (v_seen) then
        perform public._fail('duplicate-in-file', 'This tile code appears more than once for this company in the file.');
      end if;
      v_seen := v_seen || v_key;

      select p.id into v_product_id from public.products p
      where p.company_id = v_company_id and p.tile_code_norm = public.normalize_text(v_code);

      if v_product_id is not null then
        if p_on_existing = 'skip' or (v_qty = 0 and v_boxes = 0) then
          v_status := 'skipped';
          v_msg := 'Already exists — not changed.';
          v_skipped := v_skipped + 1;
        else
          select p.pieces_per_box, p.stock_unit into v_ppb, v_unit_db
          from public.products p where p.id = v_product_id for update;
          -- The saved setup decides; the row unit must fit it.
          if not (v_unit = v_unit_db
                  or (v_unit_db = 'piece' and v_ppb is not null and v_unit in ('box', 'piece'))) then
            perform public._fail('unit-mismatch',
              format('%s is counted in %s; this row says %s.', v_code, public.unit_setup_label(v_unit_db, v_ppb),
                case v_unit when 'piece' then 'Piece' when 'box' then 'Box' else 'Bag' end));
          end if;
          v_add := public._import_qty(v_code, v_unit_db, v_ppb, v_boxes, v_qty);
          perform public._apply_stock(v_product_id, v_godown_id, v_add, 'import', v_group, null, 'Excel import');
          v_status := 'stock_added';
          v_msg := 'Stock added to existing product.';
          v_added := v_added + 1;
        end if;
      else
        -- New product: Box with pieces per box = Box + Piece (kept in pieces); Box without = whole boxes.
        v_unit_db := case when v_unit = 'box' and v_new_ppb is not null then 'piece'::public.stock_unit else v_unit end;
        v_ppb := case when v_unit = 'box' then v_new_ppb::int end;
        v_add := public._import_qty(v_code, v_unit_db, v_ppb, v_boxes, v_qty);
        v_spp := case when v_unit_db = 'piece' then
                   coalesce(nullif(v_row ->> 'sqft_per_piece', '')::numeric, round(v_new_spb / v_new_ppb, 4)) end;
        insert into public.products (company_id, size_id, category_id, tile_code, stock_unit, sqft_per_piece,
          pieces_per_box, sqft_per_box, low_stock_threshold)
        values (
          v_company_id, v_size_id, v_category_id, v_code, v_unit_db,
          v_spp, v_ppb, v_new_spb,
          coalesce(nullif(v_row ->> 'low_stock_threshold', '')::numeric, 0)
        )
        returning id into v_product_id;
        if v_add > 0 then
          perform public._apply_stock(v_product_id, v_godown_id, v_add, 'import', v_group, null, 'Excel import');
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

-- Stock to add for one import row, in the product's stock unit.
create or replace function public._import_qty(
  p_code text, p_unit public.stock_unit, p_ppb int, p_boxes numeric, p_qty numeric)
returns numeric
language plpgsql
volatile
set search_path = ''
as $$
begin
  if p_unit = 'piece' and p_ppb is not null then
    return p_boxes * p_ppb + p_qty;               -- Box + Piece: boxes and loose pieces
  end if;
  if p_unit = 'box' then
    if p_qty > 0 then
      perform public._fail('unit-mismatch', format('%s is counted in whole boxes only. Put the quantity under Boxes.', p_code));
    end if;
    return p_boxes;
  end if;
  if p_boxes > 0 then
    perform public._fail('unit-mismatch', format('%s is counted in %s, not boxes.', p_code, public.unit_setup_label(p_unit, p_ppb)));
  end if;
  return p_qty;                                    -- Piece or Bag
end
$$;

-- ================================================================ summary
-- Per company: pieces, boxes and bags in godowns / on display / damaged, and
-- the Sq. Ft. they cover (information, from each product's box size).
drop function if exists public.company_stock_summary();
create function public.company_stock_summary()
returns table (
  company_id uuid,
  company_name text,
  products bigint,
  low_stock bigint,
  total_pieces numeric,
  display_pieces numeric,
  damaged_pieces numeric,
  total_boxes numeric,
  display_boxes numeric,
  damaged_boxes numeric,
  total_bags numeric,
  display_bags numeric,
  damaged_bags numeric,
  physical_sqft numeric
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
    coalesce(sum(p.display_total) filter (where p.stock_unit = 'piece'), 0),
    coalesce(sum(p.damaged_total) filter (where p.stock_unit = 'piece'), 0),
    coalesce(sum(p.total_qty) filter (where p.stock_unit = 'box'), 0),
    coalesce(sum(p.display_total) filter (where p.stock_unit = 'box'), 0),
    coalesce(sum(p.damaged_total) filter (where p.stock_unit = 'box'), 0),
    coalesce(sum(p.total_qty) filter (where p.stock_unit = 'bag'), 0),
    coalesce(sum(p.display_total) filter (where p.stock_unit = 'bag'), 0),
    coalesce(sum(p.damaged_total) filter (where p.stock_unit = 'bag'), 0),
    round(coalesce(sum((p.total_qty + p.display_total + p.damaged_total) * case
      when p.stock_unit = 'piece' and p.pieces_per_box is not null and p.sqft_per_box is not null
        then p.sqft_per_box / p.pieces_per_box
      when p.stock_unit = 'piece' then coalesce(p.sqft_per_piece, 0)
      when p.stock_unit = 'box' then coalesce(p.sqft_per_box, 0)
      else 0 end), 0), 3)
  from public.companies c
  left join public.products p on p.company_id = c.id and p.active
  where c.active
  group by c.id, c.name
  order by c.name_norm
$$;

-- ================================================================ grants
revoke execute on function public._import_qty(text, public.stock_unit, int, numeric, numeric) from public, anon, authenticated;
grant execute on function public.unit_setup_label(public.stock_unit, int) to authenticated;
revoke execute on function public.company_stock_summary() from public, anon;
grant execute on function public.company_stock_summary() to authenticated;
