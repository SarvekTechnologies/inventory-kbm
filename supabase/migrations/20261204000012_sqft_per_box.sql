-- Sq. Ft. per box, and box sizes in the Excel/typed upload.
--
-- * products.sqft_per_box: the area one box covers, as printed on the box.
--   Kept next to pieces_per_box so Sq. Ft. is worked out exactly per tile
--   (sqft_per_piece is still filled in, rounded, for the older conversions).
-- * import_products: rows may carry pieces_per_box / sqft_per_box. New tiles
--   are created with them; existing tiles keep their saved box size, and get
--   the file's one only if they had none.
-- Additive only.

alter table public.products
  add column sqft_per_box numeric(10, 3) check (sqft_per_box is null or sqft_per_box > 0),
  add constraint products_box_sqft_needs_pieces check (sqft_per_box is null or pieces_per_box is not null);

grant insert (sqft_per_box), update (sqft_per_box) on public.products to authenticated;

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
  v_spb numeric;
  v_unit_db public.stock_unit;
  v_new_ppb numeric;
  v_new_spb numeric;
  v_spp numeric;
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
      -- Box size from the file: used for new tiles, and for existing tiles that don't have one yet.
      v_new_ppb := nullif(v_row ->> 'pieces_per_box', '')::numeric;
      if v_new_ppb is not null and (v_new_ppb <> trunc(v_new_ppb) or v_new_ppb < 1 or v_new_ppb > 10000) then
        perform public._fail('invalid', 'Pieces per box must be a whole number from 1 to 10000.');
      end if;
      v_new_spb := nullif(v_row ->> 'sqft_per_box', '')::numeric;
      if v_new_spb is not null and (v_new_spb <= 0 or v_new_spb <> round(v_new_spb, 3)) then
        perform public._fail('invalid', 'Sq. Ft. per box must be more than 0, with at most 3 decimals.');
      end if;
      if v_new_spb is not null and v_new_ppb is null then
        perform public._fail('invalid', 'Enter pieces per box together with Sq. Ft. per box.');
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
          select p.pieces_per_box, p.sqft_per_box, p.stock_unit into v_ppb, v_spb, v_unit_db
          from public.products p where p.id = v_product_id for update;
          if v_ppb is null and v_new_ppb is not null then
            -- First time this tile gets a box size: keep it on the tile.
            update public.products set pieces_per_box = v_new_ppb, sqft_per_box = v_new_spb,
              sqft_per_piece = coalesce(sqft_per_piece, round(v_new_spb / v_new_ppb, 4))
            where id = v_product_id;
            v_ppb := v_new_ppb;
            v_spb := v_new_spb;
          end if;
          if v_boxes > 0 then
            if v_ppb is null then
              perform public._fail('no-box-size',
                format('Set "pieces per box" for %s on its page first, or enter the quantity in pieces.', btrim(v_row ->> 'tile_code')));
            end if;
            v_add := v_add + case when v_unit_db = 'sqft' and v_spb is not null then v_boxes * v_spb
                                  else public.to_stock_unit(v_product_id, v_boxes * v_ppb, 'piece') end;
          end if;
          perform public._apply_stock(v_product_id, v_godown_id, v_add, 'import', v_group, null, 'Excel import');
          v_status := 'stock_added';
          v_msg := 'Stock added to existing product.';
          v_added := v_added + 1;
        end if;
      else
        if v_boxes > 0 and v_new_ppb is null then
          perform public._fail('no-box-size',
            format('%s is a new tile: enter its pieces per box to add stock in boxes.', btrim(v_row ->> 'tile_code')));
        end if;
        v_spp := coalesce(nullif(v_row ->> 'sqft_per_piece', '')::numeric, round(v_new_spb / v_new_ppb, 4));
        insert into public.products (company_id, size_id, category_id, tile_code, stock_unit, sqft_per_piece,
          pieces_per_box, sqft_per_box, low_stock_threshold)
        values (
          v_company_id, v_size_id, v_category_id, btrim(v_row ->> 'tile_code'), v_unit,
          v_spp, v_new_ppb, v_new_spb,
          coalesce(nullif(v_row ->> 'low_stock_threshold', '')::numeric, 0)
        )
        returning id into v_product_id;
        v_add := v_qty;
        if v_boxes > 0 then
          v_add := v_add + case when v_unit = 'sqft' and v_new_spb is not null then v_boxes * v_new_spb
                                else public.to_stock_unit(v_product_id, v_boxes * v_new_ppb, 'piece') end;
        end if;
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
