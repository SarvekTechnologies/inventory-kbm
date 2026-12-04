-- Users, master data, products and stock per godown.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 80),
  phone text check (phone is null or char_length(phone) <= 20),
  role public.app_role not null default 'staff',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  name_norm text generated always as (public.normalize_text(name)) stored unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sizes (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 40),
  label_norm text generated always as (public.normalize_text(label)) stored unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  name_norm text generated always as (public.normalize_text(name)) stored unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.godowns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  name_norm text generated always as (public.normalize_text(name)) stored unique,
  address text check (address is null or char_length(address) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  size_id uuid not null references public.sizes (id) on delete restrict,
  category_id uuid references public.categories (id) on delete set null,
  tile_code text not null check (char_length(btrim(tile_code)) between 1 and 40),
  tile_code_norm text generated always as (public.normalize_text(tile_code)) stored,
  -- Stock of this product is always counted in this unit.
  stock_unit public.stock_unit not null default 'piece',
  -- Optional: lets quantities be entered in the other unit.
  sqft_per_piece numeric(10, 4) check (sqft_per_piece is null or sqft_per_piece > 0),
  low_stock_threshold numeric(14, 3) not null default 0 check (low_stock_threshold >= 0),
  -- Sum of stock.qty over all godowns; maintained by the stock functions only.
  total_qty numeric(14, 3) not null default 0 check (total_qty >= 0),
  is_low_stock boolean generated always as (low_stock_threshold > 0 and total_qty <= low_stock_threshold) stored,
  -- Path inside the `product-images` bucket; the file itself is never stored here.
  image_path text check (image_path is null or char_length(image_path) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_company_tile_code_key unique (company_id, tile_code_norm)
);

create table public.stock (
  product_id uuid not null references public.products (id) on delete cascade,
  godown_id uuid not null references public.godowns (id) on delete restrict,
  qty numeric(14, 3) not null default 0 check (qty >= 0),
  updated_at timestamptz not null default now(),
  primary key (product_id, godown_id)
);

-- A product's stock unit can't change once it has stock: the quantities would change meaning.
create function public._guard_product_unit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.stock_unit is distinct from old.stock_unit
     and exists (select 1 from public.stock s where s.product_id = old.id and s.qty <> 0) then
    perform public._fail('unit-locked', 'The stock unit can''t be changed while this product has stock.');
  end if;
  return new;
end
$$;

create trigger products_guard_unit before update of stock_unit on public.products
  for each row execute function public._guard_product_unit();

create trigger profiles_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger companies_updated_at before update on public.companies for each row execute function public.set_updated_at();
create trigger sizes_updated_at before update on public.sizes for each row execute function public.set_updated_at();
create trigger categories_updated_at before update on public.categories for each row execute function public.set_updated_at();
create trigger godowns_updated_at before update on public.godowns for each row execute function public.set_updated_at();
create trigger products_updated_at before update on public.products for each row execute function public.set_updated_at();

-- New logins get a profile. The role comes from app_metadata, which only the
-- server (service role) can set; anything else becomes staff.
create function public._handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, phone, role)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, 'User'), '@', 1)),
    nullif(btrim(new.raw_user_meta_data ->> 'phone'), ''),
    case when new.raw_app_meta_data ->> 'role' = 'admin' then 'admin'::public.app_role else 'staff'::public.app_role end
  )
  on conflict (id) do nothing;
  return new;
end
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public._handle_new_user();
