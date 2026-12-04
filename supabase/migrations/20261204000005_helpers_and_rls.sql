-- Role helpers, table privileges and Row Level Security.
--
-- Model: anonymous visitors get nothing. Signed-in, *active* users can read
-- business data. Admins write master data and products directly (RLS-checked);
-- stock, the ledger and slips change only through the security-definer
-- functions in later migrations, which check the caller's role themselves.

create function public.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active)
$$;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role = 'admin')
$$;

create function public.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.active
$$;

create function public._audit(p_action text, p_entity_type text, p_entity_id text, p_changes jsonb default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, changes)
  values (auth.uid(), p_action, p_entity_type, p_entity_id, p_changes)
$$;

-- ---------------------------------------------------------------- privileges
-- Start from nothing, then grant exactly what each role needs.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
-- PostgreSQL's built-in "everyone may execute new functions" can only be removed globally.
alter default privileges revoke execute on functions from public;

grant select on public.profiles, public.companies, public.sizes, public.categories, public.godowns,
  public.products, public.stock, public.stock_movements, public.loading_slips, public.loading_slip_items,
  public.audit_logs, public.app_settings to authenticated;

-- Admin-managed master data (RLS below limits these to admins).
grant insert, update, delete on public.companies, public.sizes, public.categories, public.godowns,
  public.app_settings to authenticated;

-- Products: everything except the stock total, which only the stock functions maintain.
grant insert (company_id, size_id, category_id, tile_code, stock_unit, sqft_per_piece, low_stock_threshold, image_path, active)
  on public.products to authenticated;
grant update (company_id, size_id, category_id, tile_code, stock_unit, sqft_per_piece, low_stock_threshold, image_path, active)
  on public.products to authenticated;
grant delete on public.products to authenticated;

grant execute on function public.is_active_member(), public.is_admin(), public.current_app_role() to authenticated;
-- Needed by generated columns and triggers evaluated as the caller.
grant execute on function public.normalize_text(text), public.set_updated_at(), public._fail(text, text, jsonb),
  public._guard_product_unit() to authenticated;

-- ----------------------------------------------------------------------- RLS
alter table public.profiles enable row level security;
alter table public.companies enable row level security;
alter table public.sizes enable row level security;
alter table public.categories enable row level security;
alter table public.godowns enable row level security;
alter table public.products enable row level security;
alter table public.stock enable row level security;
alter table public.stock_movements enable row level security;
alter table public.loading_slips enable row level security;
alter table public.loading_slip_items enable row level security;
alter table public.slip_counters enable row level security;
alter table public.audit_logs enable row level security;
alter table public.app_settings enable row level security;

-- profiles: your own row; admins see everyone. Changes go through the server (service role).
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

-- Master data and products: readable by active members, writable by admins.
create policy companies_select on public.companies for select to authenticated using ((select public.is_active_member()));
create policy companies_admin_insert on public.companies for insert to authenticated with check ((select public.is_admin()));
create policy companies_admin_update on public.companies for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy companies_admin_delete on public.companies for delete to authenticated using ((select public.is_admin()));

create policy sizes_select on public.sizes for select to authenticated using ((select public.is_active_member()));
create policy sizes_admin_insert on public.sizes for insert to authenticated with check ((select public.is_admin()));
create policy sizes_admin_update on public.sizes for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy sizes_admin_delete on public.sizes for delete to authenticated using ((select public.is_admin()));

create policy categories_select on public.categories for select to authenticated using ((select public.is_active_member()));
create policy categories_admin_insert on public.categories for insert to authenticated with check ((select public.is_admin()));
create policy categories_admin_update on public.categories for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy categories_admin_delete on public.categories for delete to authenticated using ((select public.is_admin()));

create policy godowns_select on public.godowns for select to authenticated using ((select public.is_active_member()));
create policy godowns_admin_insert on public.godowns for insert to authenticated with check ((select public.is_admin()));
create policy godowns_admin_update on public.godowns for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy godowns_admin_delete on public.godowns for delete to authenticated using ((select public.is_admin()));

create policy products_select on public.products for select to authenticated using ((select public.is_active_member()));
create policy products_admin_insert on public.products for insert to authenticated with check ((select public.is_admin()));
create policy products_admin_update on public.products for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy products_admin_delete on public.products for delete to authenticated using ((select public.is_admin()));

create policy app_settings_select on public.app_settings for select to authenticated using ((select public.is_active_member()));
create policy app_settings_admin_insert on public.app_settings for insert to authenticated with check ((select public.is_admin()));
create policy app_settings_admin_update on public.app_settings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy app_settings_admin_delete on public.app_settings for delete to authenticated using ((select public.is_admin()));

-- Stock: read-only for active members; changed by functions only (no write grants/policies).
create policy stock_select on public.stock for select to authenticated using ((select public.is_active_member()));

-- Ledger and audit log: admins only.
create policy stock_movements_admin_select on public.stock_movements for select to authenticated using ((select public.is_admin()));
create policy audit_logs_admin_select on public.audit_logs for select to authenticated using ((select public.is_admin()));

-- Slips: admins see all; staff see their own from the last two days.
create policy loading_slips_select on public.loading_slips for select to authenticated
  using (
    (select public.is_admin())
    or (
      created_by = (select auth.uid())
      and created_at >= now() - interval '2 days'
      and (select public.is_active_member())
    )
  );

-- Items follow their slip's visibility (the subquery is itself filtered by RLS).
create policy loading_slip_items_select on public.loading_slip_items for select to authenticated
  using (exists (select 1 from public.loading_slips s where s.id = slip_id));

-- slip_counters: no policies — only functions touch it.
