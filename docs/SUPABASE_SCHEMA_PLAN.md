# Phase 2 — Supabase database plan (2026-12-04)

Status: **proposal, waiting for approval.** Nothing has been created yet.

## Decisions this plan is built on

| Topic | Decision |
|---|---|
| Godowns | **Keep stock per godown.** |
| Existing data | **Start Supabase empty.** No Firestore migration. |
| Ledger, audit log, dashboard, reports, Excel export, transfers, adjustments, offline, categories | **Keep all of them, loaded only when their screen is opened.** Nothing is loaded up front. |
| Units | **Piece and Sq. Ft.** Each product keeps its stock in one unit (its *stock unit*). An optional *Sq. Ft. per piece* lets a slip be typed in the other unit, and the server converts it. |
| Slip undo | **Keep reversal** of finalized slips (admin only). |
| Environments *(my default, not answered yet)* | **Local Supabase in Docker for development**, and **your existing cloud project for production**. Migrations are tested locally, then pushed with `supabase db push`. Production is never reset. |
| Batches | **Dropped** to keep stock simple (product + godown). The new spec doesn't mention them. Say so if you still need batch/shade numbers. |

## 1. Tables (13)

Every table has `created_at` / `updated_at timestamptz`, maintained by a trigger. Names are case-insensitively unique through a `*_norm` column: lowercase, trimmed, single spaces.

| Table | Key columns | Notes |
|---|---|---|
| `profiles` | `id uuid` PK → `auth.users`, `full_name`, `phone`, `role app_role` (`admin`/`staff`), `active bool` | One row per login. Created by an admin from the Staff screen. |
| `companies` | `id`, `name`, `name_norm` UNIQUE, `active` | Managed by admin. |
| `sizes` | `id`, `label` (e.g. `2x2`, `600x1200`), `label_norm` UNIQUE, `active` | |
| `categories` | `id`, `name`, `name_norm` UNIQUE, `active` | Optional on products. |
| `godowns` | `id`, `name`, `name_norm` UNIQUE, `address`, `active` | |
| `products` | `id`, `company_id` FK, `size_id` FK, `category_id` FK (nullable), `tile_code`, `tile_code_norm`, `stock_unit` (`piece`/`sqft`), `sqft_per_piece numeric(10,4)` (nullable), `low_stock_threshold numeric(14,3)` default 0, `total_qty numeric(14,3)` default 0, `is_low_stock bool` (generated from total vs threshold), `image_path text` (nullable), `active` | **UNIQUE (company_id, tile_code_norm).** The same company and size can have many tile codes. The image file lives in Storage; only its path is stored here. |
| `stock` | PK (`product_id`, `godown_id`), `qty numeric(14,3)` CHECK ≥ 0 | Quantity is in the product's stock unit. Changed **only** by database functions. |
| `stock_movements` | `id bigint identity`, `product_id`, `godown_id`, `kind` (`receipt`, `adjustment`, `transfer_out`, `transfer_in`, `slip_finalize`, `slip_reverse`, `import`), `qty_change`, `qty_after`, `group_id uuid` (links the two sides of a transfer or a whole slip), `slip_id` (nullable), `note`, `created_by` | The ledger. Insert-only; never updated. |
| `loading_slips` | `id uuid`, `slip_no` UNIQUE (`LS-20261204-0007`), `status` (`draft`, `submitted`, `finalized`, `rejected`, `cancelled`, `reversed`), `source` (`manual`/`upload`), `customer_name`, `vehicle_no`, `notes`, `attachment_path`, `attachment_type` (`image`/`pdf`), `created_by`, `submitted_at`, `finalized_by/at`, `rejected_by/at/reason`, `reversed_by/at/reason`, `version int` | `version` blocks two admins acting on the same slip at once. |
| `loading_slip_items` | `id`, `slip_id` FK (cascade), `line_no`, `product_id`, `godown_id`, `qty`, `unit` (as typed), `qty_stock_unit` (converted, filled in at finalize) | Up to 50 lines per slip. |
| `slip_counters` | `day date` PK, `last_no int` | Gives daily slip numbers without gaps or duplicates. |
| `audit_logs` | `id bigint identity`, `actor_id`, `action`, `entity_type`, `entity_id`, `changes jsonb` | Written by database functions and server code. |
| `app_settings` | `key text` PK, `value jsonb` | Small settings, such as the business name on slips. |

Removed compared with Firestore: `batches`, `stockReceipts`, `transfers`, `adjustments` (now just movement kinds), `stats`/`dailyStats` (the dashboard queries live data; indexes make it cheap at this size), `imports` (an import runs and returns its summary in one request), and the uniqueness helper collections (replaced by UNIQUE constraints).

## 2. Database functions (each runs as one transaction)

All of them check the caller's role inside the function, so calling them directly from the browser can't bypass the rules.

| Function | Who | What it does |
|---|---|---|
| `receive_stock(product, godown, qty, unit, note)` | admin | Adds stock and records a movement. |
| `adjust_stock(product, godown, new_qty or delta, reason)` | admin | Corrects stock, with a required reason. |
| `transfer_stock(product, from, to, qty, note)` | admin | Moves stock between godowns. Two movements share one `group_id`. |
| `import_products(rows jsonb)` | admin | Bulk insert or update of up to 500 rows per call. Creates missing companies and sizes if allowed, upserts products on (company, tile code), optionally adds opening stock, and returns a summary per row. **One request per chunk**, not one per product. |
| `create_slip(items, header)` / `update_slip` / `submit_slip` / `cancel_slip` | staff (own drafts) / admin | Generates the slip number. Never touches stock. |
| `finalize_slip(slip_id, version)` | admin | Locks the slip and the needed `stock` rows (in a fixed order, so two finalizes can't deadlock). Converts units, checks every line has enough stock, deducts, writes movements, and sets status to `finalized`. **All lines or nothing.** A second call sees `finalized` and is refused. |
| `reject_slip(slip_id, version, reason)` | admin | Sets the slip to `rejected`. No stock change. |
| `reverse_slip(slip_id, version, reason)` | admin | Puts back exactly what was deducted, writes `slip_reverse` movements, and sets status to `reversed`. Can only happen once. |
| `is_admin()`, `is_active_member()` | helpers | Used by the RLS policies. |

Piece quantities must be whole numbers. Sq. Ft. allows up to 3 decimals. A conversion that gives a fraction of a piece is refused with a clear message.

## 3. Row Level Security (RLS on every table)

| Table | Read | Write |
|---|---|---|
| `profiles` | own row; admin reads all | admin only, through server code (creating a login needs the service-role key, which is used **only on the server**) |
| `companies`, `sizes`, `categories`, `godowns`, `products`, `app_settings` | any active user | admin only |
| `stock` | any active user | **nobody directly.** Only through the functions above. |
| `stock_movements`, `audit_logs` | admin | nobody directly (functions only) |
| `loading_slips`, `loading_slip_items` | staff: **their own slips from the last 2 days**; admin: all | through the slip functions only |
| `slip_counters` | nobody | functions only |

A deactivated user (`active = false`) fails `is_active_member()` and loses all access straight away, even if their login token hasn't expired.

## 4. Storage buckets

| Bucket | Access | Limits | Path |
|---|---|---|---|
| `product-images` | **Public read** (cached by the browser and CDN, so the same photo isn't downloaded again), **write and delete admin only** | 2 MB, JPEG/PNG/WebP | `products/{product_id}/{uuid}.webp`. The browser resizes before upload to max 1200 px plus a 320 px thumbnail. |
| `slip-uploads` | **Private.** Staff upload to and read their own folder; admin reads all. Viewed through short-lived signed URLs. | 10 MB, JPEG/PNG/WebP/PDF | `{user_id}/{slip_id}/{uuid}.{ext}` |

Tile photos aren't sensitive, which is why their bucket is public-read. Slip photos and PDFs can contain customer details, so they stay private. Tell me if you want product photos private too; the cost is slower loading.

## 5. Indexes

- `products (company_id, tile_code_norm, id)`: company-first list, sorted, keyset pagination (10 at a time).
- `products (company_id, size_id, tile_code_norm)`: size filter inside a company.
- `products USING gin (tile_code_norm gin_trgm_ops)` (`pg_trgm`): fast "contains" search on tile code.
- `products (company_id) WHERE is_low_stock`: low-stock list.
- `stock (godown_id)`: godown stock report. The primary key already covers lookups by product.
- `stock_movements (product_id, created_at desc)` and `(created_at desc)`: product history and the ledger.
- `loading_slips (status, created_at desc)`, `(created_by, created_at desc)`: admin queue and staff "My slips".
- `loading_slip_items (slip_id)`, `(product_id)`.
- `audit_logs (created_at desc)`, `(entity_type, entity_id)`.

## 6. How the app reads data (company-first)

1. The inventory page loads **only** `select id, name from companies where active order by name`. That's cached in the browser and refreshed after company changes.
2. When a company is picked, it loads 10 products: `id, tile_code, size, stock_unit, total_qty, is_low_stock, image_path`. Search (debounced) and size and unit filters run on the server. "Load more" fetches the next 10 by keyset (`tile_code_norm > last`), never by offset.
3. Per-godown stock is loaded **only when a product is opened**: one query on `stock` for that product.
4. Ledger, audit log, reports and dashboard each query only when their screen opens, with paging.

Writes go through Next.js Route Handlers that use the **signed-in user's** Supabase session and call the functions above. Reads can go straight from the browser with the user's session, because RLS protects them. The service-role key is never sent to the browser.

## 7. Migration files (Phase 3)

```
supabase/
  config.toml
  migrations/
    20261204000001_extensions_enums.sql       -- pg_trgm, enums
    20261204000002_core_tables.sql            -- profiles, master data, products, stock
    20261204000003_slips_ledger_audit.sql     -- slips, items, counters, movements, audit
    20261204000004_indexes.sql
    20261204000005_helpers_and_rls.sql        -- is_admin(), policies
    20261204000006_stock_functions.sql        -- receive/adjust/transfer/import
    20261204000007_slip_functions.sql         -- create/submit/finalize/reject/reverse
    20261204000008_storage.sql                -- buckets + storage policies
  seed.sql                                    -- local dev only: sample companies/sizes/godowns
shared/database.types.ts                      -- generated by `supabase gen types`
```

All of these are **additive** (create only). Because the cloud project starts empty, nothing is dropped or overwritten. Before any `db push`, I'll check the remote project for existing tables and show you the diff.

## 8. Tests planned for Phase 3

Against the local Supabase stack:
- RLS: staff can't write products or stock, can't see other staff's slips or slips older than 2 days, and an inactive user sees nothing.
- `finalize_slip`: deducts correctly; refuses a shortage with no partial change; a second finalize, run at the same time, is refused.
- `reverse_slip`: restores stock exactly, and only once.
- Unit conversion: correct results, and fractional pieces refused.
- `import_products`: duplicates in the file and against the database are reported, not inserted twice.
