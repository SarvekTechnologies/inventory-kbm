-- Indexes for the queries the app runs. Unique constraints already index
-- companies/sizes/categories/godowns by name and products by (company, tile code).

-- Company-first list with keyset pagination: where company_id = ? order by tile_code_norm, id.
create index products_company_list_idx on public.products (company_id, tile_code_norm, id);
-- Size filter inside a company.
create index products_company_size_idx on public.products (company_id, size_id, tile_code_norm, id);
-- "Contains" search on tile code.
create index products_tile_code_trgm_idx on public.products using gin (tile_code_norm extensions.gin_trgm_ops);
-- Low-stock lists.
create index products_low_stock_idx on public.products (company_id, tile_code_norm) where is_low_stock;
create index products_size_fk_idx on public.products (size_id);
create index products_category_fk_idx on public.products (category_id);

create index stock_godown_idx on public.stock (godown_id);

create index stock_movements_product_idx on public.stock_movements (product_id, created_at desc);
create index stock_movements_created_idx on public.stock_movements (created_at desc);
create index stock_movements_godown_idx on public.stock_movements (godown_id, created_at desc);
create index stock_movements_slip_idx on public.stock_movements (slip_id) where slip_id is not null;

create index loading_slips_status_idx on public.loading_slips (status, created_at desc);
create index loading_slips_creator_idx on public.loading_slips (created_by, created_at desc);
create index loading_slips_created_idx on public.loading_slips (created_at desc);

create index loading_slip_items_product_idx on public.loading_slip_items (product_id);
create index loading_slip_items_godown_idx on public.loading_slip_items (godown_id);

create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id, created_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id);
