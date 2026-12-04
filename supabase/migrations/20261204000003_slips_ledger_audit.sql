-- Loading slips, stock ledger, audit log, settings.

create table public.loading_slips (
  id uuid primary key default gen_random_uuid(),
  slip_no text not null unique,
  status public.slip_status not null default 'draft',
  source public.slip_source not null default 'manual',
  customer_name text check (customer_name is null or char_length(customer_name) <= 120),
  vehicle_no text check (vehicle_no is null or char_length(vehicle_no) <= 30),
  notes text check (notes is null or char_length(notes) <= 1000),
  -- Photo/PDF of a paper slip, inside the private `slip-uploads` bucket.
  attachment_path text check (attachment_path is null or char_length(attachment_path) <= 300),
  attachment_type text check (attachment_type is null or attachment_type in ('image', 'pdf')),
  created_by uuid not null references public.profiles (id) on delete restrict,
  submitted_at timestamptz,
  finalized_by uuid references public.profiles (id) on delete restrict,
  finalized_at timestamptz,
  rejected_by uuid references public.profiles (id) on delete restrict,
  rejected_at timestamptz,
  rejected_reason text check (rejected_reason is null or char_length(rejected_reason) <= 500),
  cancelled_at timestamptz,
  reversed_by uuid references public.profiles (id) on delete restrict,
  reversed_at timestamptz,
  reversed_reason text check (reversed_reason is null or char_length(reversed_reason) <= 500),
  -- Bumped on every change; actions must name the version they saw.
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loading_slips_upload_has_file check (source = 'manual' or attachment_path is not null),
  constraint loading_slips_attachment_pair check ((attachment_path is null) = (attachment_type is null))
);

create table public.loading_slip_items (
  id bigint generated always as identity primary key,
  slip_id uuid not null references public.loading_slips (id) on delete cascade,
  line_no smallint not null check (line_no between 1 and 50),
  product_id uuid not null references public.products (id) on delete restrict,
  godown_id uuid not null references public.godowns (id) on delete restrict,
  qty numeric(14, 3) not null check (qty > 0),
  -- Unit the quantity was entered in.
  unit public.stock_unit not null,
  -- Quantity in the product's stock unit; set when the slip is finalized.
  qty_stock_unit numeric(14, 3),
  constraint loading_slip_items_line_key unique (slip_id, line_no)
);

create table public.slip_counters (
  day date primary key,
  last_no integer not null
);

create table public.stock_movements (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete restrict,
  godown_id uuid not null references public.godowns (id) on delete restrict,
  kind public.movement_kind not null,
  qty_change numeric(14, 3) not null check (qty_change <> 0),
  qty_after numeric(14, 3) not null check (qty_after >= 0),
  unit public.stock_unit not null,
  -- Links rows that belong together (both sides of a transfer, all lines of a slip, one import).
  group_id uuid,
  slip_id uuid references public.loading_slips (id) on delete restrict,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  changes jsonb,
  created_at timestamptz not null default now()
);

create table public.app_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]{0,63}$'),
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create trigger loading_slips_updated_at before update on public.loading_slips for each row execute function public.set_updated_at();
create trigger app_settings_updated_at before update on public.app_settings for each row execute function public.set_updated_at();
