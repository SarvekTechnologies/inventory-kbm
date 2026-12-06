# Supabase rework — progress log

| Phase | Scope | Status |
|---|---|---|
| 1 | Audit of the existing app | ✅ Done — [SUPABASE_AUDIT.md](SUPABASE_AUDIT.md) |
| 2 | Database plan | ✅ Approved — [SUPABASE_SCHEMA_PLAN.md](SUPABASE_SCHEMA_PLAN.md) |
| 3 | Supabase CLI setup, migrations, types | ✅ Done — 9 migrations pushed to the cloud |
| 4 | Inventory upload (+ Supabase sign-in, master data) | ✅ Done, browser-tested as admin |
| 5 | Company-first inventory fetching | ✅ Done, browser-tested as admin |
| 6 | Loading slips (create, upload, review, finalize, undo) | ✅ Done, browser-tested as admin |
| 7 | Security, staff logins, Firebase removed | ✅ Done, browser-tested as admin and staff |
| 8 | Simpler UI (bigger controls, plain words, 4 staff sections) | ✅ Done |
| 9 | Tests, docs, deployment notes | ✅ Done |

## Phase 3 — Supabase CLI setup (2026-12-04)

- Supabase CLI `3.2.0` is a dev dependency (`npx supabase …`). `supabase init` created `supabase/config.toml`, with sign-up off and realtime, edge functions and analytics off.
- The project is linked to cloud project `huzslokhcvhfwolnofna` ("SarvekTechnologies's Project", ap-southeast-1, Postgres 17). A read-only check found it **empty**: no tables, buckets, users or migration history.
- 8 additive migrations in `supabase/migrations/`, following the approved plan. `supabase/seed.sql` is for local development only and is never pushed (a dry run confirms `seeds: []`).
- **Docker isn't used for now.** `npm run db:test` applies all migrations and the seed to PGlite (real PostgreSQL 17 running in Node) with small stand-ins for Supabase's `auth` and `storage` schemas and a pgTAP shim. It then runs `supabase/tests/database/*.sql`. The same test files run unchanged under `supabase test db` once Docker is available.
- Result: **96/96 assertions pass.** The first run found a real security gap: new functions, including internal ones such as `_apply_stock`, were executable by any role because of PostgreSQL's built-in `EXECUTE TO PUBLIC` default. Fixed with a global default-privilege revoke plus an explicit `revoke` on every function in migrations 6–7, then re-tested.
- **Not covered without Docker:** two admins finalizing at exactly the same moment, which needs two real connections. The row lock plus status check is designed to handle it, and a second finalize in sequence is tested. Real Supabase Auth and Storage behaviour will be tested against the cloud project in later phases.
- **Pushed (approved 2026-12-04):** migrations 1–8 were applied to the cloud project. Read-only checks afterwards found 13 tables, RLS on all of them, 37 policies, and the buckets `product-images` (public) and `slip-uploads` (private). `anon` can't read products or call `create_slip`, and `authenticated` can't call `_apply_stock`.
- `shared/database.types.ts` is generated from the cloud schema (`npx supabase gen types typescript --linked --schema public`). Typecheck passes.
- `supabase db lint` reported warnings only: some helper functions were labelled STABLE/IMMUTABLE but can raise errors. **Migration 9** relabels them VOLATILE. It passes `npm run db:test` (96/96) and was pushed after approval. A re-lint shows only the `v_seen` warning left. A warning about the `v_seen '{}'` array is a false positive.

## Phase 4 — Inventory upload (2026-12-04)

**Foundations moved to Supabase first** (nothing can be saved without them):
- **Sign-in now uses Supabase Auth.** The browser signs in with email and password, and the session is kept in cookies shared with the server (`@supabase/ssr` 0.12.7, `@supabase/supabase-js` 2.119.2).
  - `proxy.ts` refreshes the session and redirects signed-out visitors to the login page.
  - `backend/auth/supabase-session.ts` reads the role and the active flag from `profiles` on every request, never from the token.
  - `withAuth` passes a user-scoped Supabase client to route handlers.
  - Firebase App Check and the Firebase session-cookie route were removed.
- `npm run create-user -- --email … --name … --role admin` now creates Supabase logins.
- **Companies, sizes, categories and godowns** read and write Supabase directly. RLS lets only admins write. Sizes are written as `2x2`. Godowns keep a name and an address.
- The admin nav badge counts submitted slips with a single count query (no live listener, no polling). The duplicate "Inventory" menu item was removed.

**Add products & stock** (`/admin/inventory/add`; `/admin/imports` redirects here):
- **Type tile codes:** choose company, size, godown, unit and low-stock alert **once**, then type only tile code and quantity per row. Each row can have its own unit and an optional photo. Pasting several lines copied from Excel adds one row per line.
- **Upload Excel / CSV:** `.xlsx` or `.csv`, read in the browser. Columns are recognised by common names (e.g. "Design No", "Qty", "UOM"). Empty cells use the choices on screen, so a file can contain just *Tile code* and *Quantity*. One file can contain many companies and sizes. A ready-to-fill template is available to download. "Create new companies and sizes" is optional and off by default.
- **Check before saving:** every row is shown with "Will be added", "Add to stock", "Already exists" or "Needs fixing", and a plain-English reason. Problems are shown first. Existing tile codes are looked up with small two-column queries per company; the whole inventory is never loaded.
- **Duplicates:** the same company and tile code twice in one upload is flagged, ignoring case and spaces. For tile codes that already exist, the admin chooses "Leave it unchanged" (the default) or "Add the quantity to its stock". The database function checks again on save.
- **Saving:** valid rows go to `import_products`, 500 rows per call, each row independent. A summary shows how many were added, how many got stock, how many were skipped, and the failures with reasons. If a later chunk fails, the message says exactly how many rows were saved.
- **Photos:** resized in the browser to WebP (1200 px plus a 320 px thumbnail) and uploaded to the `product-images` bucket. Only the path is saved in `products.image_path`.

**Tests:** 20 new unit tests (`shared/inventory-upload.test.ts`) cover units, quantities, sizes, every validation message, duplicates within a file and against existing products, CSV quoting, header mapping and pasted lines. Results: unit tests 124/124, database tests 96/96, typecheck and lint clean, production build OK.

**Not yet checked in the browser against the cloud:** that needs an admin login in the Supabase project.

**Known gap until later phases:** screens not yet moved (inventory list, products, slips, ledger, dashboard, staff, profile) still read Firebase and won't load with Supabase sign-in. They are rebuilt in Phases 5–8.
## Phases 5–9 (2026-12-04, approved together)

**Login by username.** `admin` signs in as just `admin`; Supabase stores it as `admin@kbm.local`. Email logins still work. `npm run create-user -- --username admin --name "Admin" --role admin` (password from `USER_PASSWORD`, or generated and shown once).

**Phase 5: company-first inventory** (`/admin/inventory`, `/staff/inventory`)
- Step 1 lists the companies (one small, cached query). A "find a tile code in every company" box sits on top.
- Step 2 shows that company's tiles **10 at a time** with **Load more**.
  - Paging uses keyset paging on `(tile_code_norm, id)`, which matches `products_company_list_idx`.
  - Filters: tile code (contains, trigram index), size, unit, low stock only, and "no longer sold" (admin only).
  - Filters live in the URL, so Back and reload keep them.
- **Stock per godown loads only when a tile is opened.**
- Admin product page `/admin/products/[id]`:
  - edit details, change the photo, receive stock, correct a count, move stock between godowns;
  - recent stock changes (10, then "Show more");
  - delete, which only works if the tile has no history.
- `/admin/stock/receive`, `/transfers`, `/adjustments`: find a tile, then do the action.
- `/admin/products` and `/admin/products/new` redirect to the new pages.

**Phase 6: loading slips**
- Staff menu: **Inventory, Create slip, Upload slip, My slips** (own slips from the last 2 days; RLS enforces this, the query also filters it).
- Create slip: add tiles with a finder, then choose a godown and quantity for each. A Sq. Ft. tile that has a pieces conversion can be entered in pieces. Checks show plain messages per line. "Send to admin" or "Save as draft".
- Upload slip: take a photo or choose a photo/PDF (10 MB max), uploaded to the private `slip-uploads/<user id>/` folder. The admin opens it through a 5-minute signed link and types in the tiles.
- Admin:
  - tabs: Waiting / Drafts / Finalized / All;
  - actions: edit, finalize, reject (with reason), cancel, undo a finalized slip (with reason).
- Finalize shows every shortage at once. Nothing is deducted unless every line has enough stock (`finalize_slip`).
- Each change sends the slip's `version`, so a stale screen gets "changed by someone else" instead of acting twice.
- Fixed from the earlier code: the staff "new slip" page was opening in admin mode.

**Phase 7: security and staff logins**
- **Migration 10** (additive, pushed after `--dry-run`):
  - gives `service_role` table privileges (migration 5's broad revoke had removed Supabase's defaults, so the server could not save profiles);
  - adds `company_stock_summary()` (security invoker, so RLS applies; anon can't run it).
  - Read-only check afterwards: service role can update profiles and insert audit rows; anon can't run the summary.
- Staff logins (`/admin/staff`) go through `/api/staff` using the service-role key on the server only. You can create (username or email), edit, deactivate, reactivate and reset passwords.
  - Deactivating bans the login. Every request also re-checks `profiles.active`.
  - Admins can't deactivate themselves or remove their own admin role.
  - Changes are written to `audit_logs`.
- My account: change your own password. The current password is checked first.
- **Firebase removed:**
  - removed: SDKs, Admin SDK, emulator scripts, rules, indexes, `firebase.json`, `apphosting.yaml`, the old API routes and services, and Firebase integration tests;
  - packages uninstalled: `firebase`, `firebase-admin`, `firebase-tools`, `@firebase/rules-unit-testing`;
  - `.env.example` is Supabase-only (it had the old Firebase web config in it).
- Found and fixed: `.env.local` held a **masked** secret key (the CLI hides it unless `--reveal`). The full key was written straight into the gitignored file without printing it, then checked (HTTP 200).

**Kept modules, loaded only when opened:**
- Dashboard: 4 counts with `head: true`, so no rows are downloaded, plus waiting slips, low stock and stock by company.
- Reports: stock by company, and Excel download built in the browser, 1,000 rows per request, at most 20,000.
- Stock history (ledger): filters for tile, godown, kind and dates; 25 per page.
- Activity log: 25 per page.
- Master data, transfers, adjustments, slip undo.
- Offline: pages are cached by the service worker (cache version bumped to `kbm-v3`). Data already loaded stays visible. Writes are never queued.

**Phase 8: simpler UI**
- Default buttons, inputs and selects are bigger (44 px, base text). Main actions are 48 px.
- Plain labels, e.g. "Correct a count", "Move stock", "Waiting for admin", "Undone".
- The admin menu is grouped: Stock / Lists / People.

**Phase 9: tests and docs**
- Unit tests 82/82 (new: `shared/catalog.test.ts`, `shared/slips.test.ts`). Database tests 100/100, including 4 new ones for migration 10. Typecheck and lint clean. `next build` OK (37 routes).
- Every new PostgREST query shape was checked against the cloud project with the server key; the tables are empty, so this checks only that the queries are valid. All 10 pass.
- Browser, signed out: login shows "Username or email"; protected pages redirect to `/login?next=…`; no console errors.
- README rewritten for Supabase. The old Firebase docs are marked historical.
- **Deployment:** any Node 22 host (`npm run build && npm start`) with the three env vars. Docker comes later, as agreed.

## Signed-in browser run as `admin` (2026-12-04)

All rows use TEST data (see "Test data left behind" below).

| Area | Checked | Result |
|---|---|---|
| Dashboard | Counts, waiting slips, low stock, company table | ✅ no console errors |
| Lists | Add a company; a duplicate is refused; size "2 X 4" saved as "2x4"; godowns A and B | ✅ |
| Add products & stock | Typed: 2 new tiles; a duplicate row and 2.5 pieces are flagged; "add to stock" mode | ✅ |
| Inventory | Company first, totals per godown, low-stock badge, search kept in the URL | ✅ |
| Product page | Receive, move (refused when short, then OK), correct a count, edit details, delete refused (has history) | ✅ |
| Receive / Move / Correct pages | Tile finder → form; refused move shows "5 available, 50 needed" | ✅ |
| Loading slip | Create (vehicle normalised), finalize refused with the shortage list, edit, finalize, stock checked in the DB, undo restores stock | ✅ |
| Upload slip | Photo uploaded to Storage, shown through a signed URL, rejected with a reason | ✅ |
| Slip list | Tabs: Waiting / Drafts / Finalized / All | ✅ |
| Staff logins | List shows the admin ("You") | ✅ (no staff account created: needs your OK) |
| Reports | Company totals (173 pieces = 150 + 23); Excel export builds a valid .xlsx | ✅ |
| Stock history | Every change with the balance after it; godown and kind filters | ✅ balances add up |
| Activity log | Every action recorded; group filter | ✅ |
| My account | Name, username, role, change-password form | ✅ (password not changed) |

Fixed during the run:
- Stock history called typed-in stock "Excel upload" with the note "Excel import". It now says "Added (Add products & stock)" with no note.
- Database messages showed "10.000 available". Trailing zeros are now trimmed (`trimDecimals`, with tests).
- The Receive and Move stock pages had the browser-tab title "Godown transfers".

After the fixes: typecheck, lint, unit tests 85/85, database tests 100/100, `next build` OK.

## Signed-in browser run as staff `staff1` (2026-12-04)

The login was created from Staff logins with a generated password. It is kept in the git-ignored `.env.test-logins.local`.

| Area | Checked | Result |
|---|---|---|
| Menu | Inventory, Create slip, Upload slip, My slips, My account | ✅ |
| Inventory | Company list; "find a tile code in every company"; stock per godown | ✅ |
| Create slip | "Add to a new slip" prefills the tile; sent as LS-20261204-0003, "Waiting for admin"; only "Cancel slip" offered | ✅ |
| Upload slip | Photo uploaded by staff (LS-20261204-0004), shown through a signed URL | ✅ |
| My slips | Shows only this person's slips, not the admin's | ✅ |
| Admin pages | `/admin/staff`, `/admin/slips/…` send staff back to their Inventory | ✅ |
| Database, called directly with the staff session | receive/adjust stock and finalize: "Only an administrator can do this."; add a company: refused by RLS; change a product: 0 rows changed; change stock directly: no permission; stock history and activity log: 0 rows | ✅ refused |

**Not browser-tested:** product photo upload through the file picker, and uploading a real Excel/CSV file (the parsing is unit-tested).

**Test data left behind:** company TEST Atom, size 2x4, TEST Godown A and B, tiles TA-101 and TA-102, slips LS-20261204-0001 (undone), LS-20261204-0002 (rejected), LS-20261204-0003 and -0004 (from staff, waiting for admin), two test images in `slip-uploads`, and the staff login `staff1`. Kept on purpose for checking by hand; do not delete without approval. Tiles with history can only be marked "No longer sold"; ledger rows can't be deleted.

## Boxes, per-tile box size and display pieces (2026-12-04)

Asked for: upload by boxes + loose pieces using each tile's own box size, sq. ft. from that tile's own conversion, a preview before saving, box size required for new tiles, and pieces kept on display that can't be sold.

**Database** (both pushed after a dry run; additive only, no data changed):
- `20261204000011_boxes_and_display.sql`: `products.pieces_per_box`, `stock.display_qty` (checked to be at most the godown's stock), `set_display_qty()` (admin, written to the activity log). New versions of `_apply_stock` (moves and slips can't take display pieces; a count lower than the display lowers the display), `finalize_slip` (shortage = stock − display), and `import_products` (whole `boxes`).
- `20261204000012_sqft_per_box.sql`: `products.sqft_per_box`. `import_products` creates new tiles with their box size, fills it in on existing tiles that have none, and always uses the saved size otherwise. Sq. Ft. tiles get boxes × sq ft per box exactly.
- Stock is still stored in pieces (or Sq. Ft.); boxes are only for entering and showing it.

**App:**
- Upload (typed and Excel/CSV): Boxes, Loose pieces, Pieces per box, Sq ft per box columns; template and help sheet updated. Preview shows box size (saved / from this row), total pieces and Sq. Ft. per row. New tiles without a box size are flagged.
- Tile page: box size fields; stock as "35 boxes + 3 pcs", total pieces and Sq. Ft.; per godown "on display · free for slips". New action and page: Stock → Display pieces.
- Receive / move / correct / display forms and slip lines take boxes + loose pieces with a live total.
- Inventory list, dashboard, tile finder, slip view and Excel export show boxes.

**Checks:** typecheck, lint, unit tests 101/101, database tests 137/137 (37 in `03_boxes_and_display.sql`).

**Browser run as admin:**

| Check | Result |
|---|---|
| Typed upload: TA-101 (existing, no box size) 10 boxes + 3 at 6/box, 15.5 sq ft/box | Preview 63 pcs, 162.75 sq ft, "box size will be saved"; saved ✅ |
| New TA-103: 2 boxes + 1 at 5/box, 10 sq ft/box | Preview 11 pcs, 22 sq ft; created ✅ |
| New TA-104 with boxes but no box size | Flagged: needs pieces per box and Sq. Ft. per box; not saved ✅ |
| TA-101 tile page | 35 boxes + 3 pcs = 213 pcs = 550.25 sq ft; A 27 boxes + 1, B 8 boxes + 2 ✅ |
| Display 1 box + 2 pcs in Godown A | "1 box + 2 pcs on display · 25 boxes + 5 pcs free for slips" ✅ |
| Move 27 boxes out of A | Refused: "155 available (8 more on display), 162 needed" ✅ |
| Slip LS-20261204-0005, 26 boxes from A | Shows "26 boxes / 156 pieces"; finalize refused: "only 155 pieces free there (8 pieces more on display)"; nothing deducted ✅ |

New TEST data kept: tile TA-103, TA-101's box size and +63 pcs, 8 pcs on display in TEST Godown A, slip LS-20261204-0005 (waiting for admin).

## One unit conversion per tile (2026-12-04)

No database change; existing stock is untouched (it is stored in pieces).

- **Tile page → "Unit conversion" card**: `1 box = N pieces` and `1 box = X Sq. Ft.`. If the Sq. Ft. is left empty, it is worked out from the tile size (2x4 ft = 8 sq ft a piece, inches ÷ 144, mm ÷ 92903.04), and a "Use the size" link appears when a typed value differs. Saving also keeps `sqft_per_piece` in step. The box fields were moved out of Details.
- **Upload**: only Boxes and Loose pieces are needed. Each saved tile uses its own conversion. A row's "Pieces per box" is used only for a tile that has none yet, and is then saved on it. A different value is flagged ("row says N per box") with an "Edit conversion" link; the saved conversion is still used.
- **Sq. Ft. everywhere** (tile page, company list, export, stock forms) uses the saved box area, otherwise the tile size, otherwise the older per-piece value (`effectiveBoxSize`).
- **Checks**: 107 unit tests and 137 DB tests pass; `next build` is OK.
- **Browser run as admin**:
  - TA-102 was set to 1 box = 4 pcs (32 sq ft from the 2x4 size). It now shows 5 boxes + 3 pcs, with 23 pieces unchanged.
  - Upload preview: TA-101 2 boxes + 1 = 13 pcs / 33.583 sq ft; TA-102 3 + 2 = 14 / 112; TA-103's row "8 per box" was flagged and the saved 5 was used.
  - The upload was not saved.

## Smart box-size auto-fill + Display Areas (2026-12-05)

**Auto-fill on Add products & stock (type-in rows)**
- The box size typed in row 1 (Pcs/box, Sq ft/box) fills every row below. A new row copies the row above it.
- Changing one row keeps that row's own values. If row 1 changes later while other rows have their own values, the page asks "Apply to all rows" or "Keep their values".
- Tiles that already have a box size show it as "N saved" and use it. Copied values never override a saved box size; values typed into a row are used.
- The last box size used is remembered for the browser tab ("Use for all rows", and it is pre-filled after saving).
- Rules: `frontend/lib/conversion-fill.ts` (6 unit tests).

**Display Areas** (migrations 13 and 14; pushed to the cloud DB after `--dry-run`)
- Tables:
  - `display_locations`: area, floor, rack/wall/section, exact spot, description, active; unique per place; no deletes.
  - `display_stock`: per tile, place and source godown.
  - `display_movements`: history, ids `DSP-000001` and up.
- New column `products.display_total`. Totals:
  - godown stock = `total_qty`, as before; slips and low stock still use it;
  - physical stock = `total_qty + display_total`.
- `transfer_to_display` and `return_from_display` (admin only):
  - each runs in one transaction and also writes the stock ledger (`to_display` / `from_display`) and the activity log;
  - locks are always taken in the order stock → display → product;
  - you can't take more than a godown has or return more than is on display, and part-box quantities work.
- One-time move: the old "on display" mark (TA-101, 8 pieces in TEST Godown A) became display location "Display (from TEST Godown A)", recorded as DSP-000001. The physical total is unchanged (213).
- `set_display_qty` and `stock.display_qty` are left in place but have no UI any more.
- `company_stock_summary` now also returns display pieces and Sq. Ft.
- UI:
  - new sidebar section **Display Area**: Display locations, Transfer to display (with a review step), Display stock (filters: company, size, tile code, location), Return stock, Display history (search by tile or DSP id; filters: type, location, dates);
  - the old "Display pieces" page redirects to Transfer to display;
  - the tile page, inventory list, dashboard and Excel export show godown, display and total stock.
- Checks: 113 unit tests and 173 DB tests pass (04_display_areas: 36); `next build` is OK.
- Browser run as admin:
  - location "TEST Front Display · Ground · Wall 2 · Left panel" created; a duplicate was refused;
  - 3 pcs of TA-102 transferred (DSP-000002; refused at 19 > 18 available);
  - 1 pc returned to TEST Godown B (DSP-000003; refused at 4 > 3);
  - TA-102: 21 in godowns + 2 on display = 23;
  - dashboard: 237 + 10 = 247.
- All TEST data was kept.

## Slip review, 5-day cleanup, photos, damage reports (2026-12-06)
- Migrations (cloud, after a dry run; additive only, nothing existing deleted):
  - `…015_old_slip_cleanup`: `loading_slips.attachment_removed_at`; `slip_cleanup_candidates`, `begin_slip_cleanup` (at most once per 20 h), `finish_slip_cleanup`.
  - `…016_damage_movement_kinds`: ledger kinds `damage`, `damage_repaired`.
  - `…017_photos_and_damage`:
    - `products.photo_paths` (up to 8 extra photos; `image_path` stays the main one);
    - `loading_slips.extra_attachment_paths` (up to 9 more files per uploaded slip); `create_slip` gains `p_extra_paths`; the cleanup removes those files too;
    - `stock.damaged_qty`, `products.damaged_total`. Physical stock = `total_qty + display_total + damaged_total`;
    - tables `damage_reports` (`DMG-000001`…, pending/approved/rejected/cancelled, photos) and `damage_resolutions` (`DMR-…`, write_off/repaired);
    - functions `create_damage_report` (any member; admin may approve at once), `approve_damage_report`, `reject_damage_report`, `cancel_damage_report`, `resolve_damage`; `company_stock_summary` also returns damaged totals.
- Old slip cleanup: the admin dashboard calls `POST /api/slips/cleanup` once per browser session. The server deletes the files through the Storage API with the admin's own session; only then does the database delete old draft/rejected/cancelled slips or strip the files from finalized/undone ones. Slips waiting for review, slip lines, the stock ledger and the activity log are never deleted.
- Slip review: the uploaded photos stay beside the editor; tap to zoom (full-screen viewer, arrows for several photos); the finalize dialog shows a stock deduction summary per tile and godown and blocks finalizing when short. The database still re-checks, locks the slip and refuses a second finalize.
- Damage: staff report at `/staff/damage`; admin uses Damage reports (approve/reject, filter by godown), Damaged stock (per godown; repaired → back to good stock, or write off), and Report damage. Damaged stock can't be loaded on slips. The tile page, inventory list, dashboard and Excel export show good, damaged, display and total.
- Mobile menu: the drawer list scrolls on its own and the page behind is locked; the desktop sidebar scrolls when the window is short.
- Product images are shown whole (`object-contain`) and open full screen; tiles can have up to 9 photos (add several at once, remove, choose the main photo).
- `npm run reset-password -- <username>` sets a new password (asked twice, hidden; never printed).
- Checks: 116 unit tests and 246 DB tests pass (05_slip_cleanup: 18, 06_photos_and_damage: 55); `next build` is OK.
- Browser run as admin (2026-12-06):
  - cleanup call on dashboard load: 200;
  - uploaded slip LS-20261206-0003: whole photo, full-screen zoom and actual size, photo beside the editor on desktop (not saved);
  - LS-20261206-0004: finalize preview lists 4 lines, flags 3 short lines and disables Finalize (closed with Go back, nothing finalized);
  - damage on TEST tile TA-102 (MALI WAALA GODOWN): DMG-000001 for 1 pc with 2 test photos → approved → tile showed good 20 / damaged 1 / display 2 / total 23 → DMR-000001 repaired, so good stock is back to 15;
  - TA-102 gallery: 2 test photos added, arrows and keys, make main, both removed again;
  - mobile 375×812: menu scrolls to the last item and the page behind is locked.

## Product units: Piece, Box, Bag (2026-12-06)
- Migrations (cloud, after a dry run; additive, no data changed):
  - `…018_box_bag_units`: `stock_unit` gains `box` and `bag` (`sqft` stays only for old records).
  - `…019_product_unit_logic`:
    - setups: Piece only (`piece`, no pieces per box), Box + Piece (`piece` + pieces per box, stock kept in pieces), Box only (`box`, whole boxes), Bag only (`bag`);
    - `_check_qty`: whole numbers for Piece, Box and Bag; `to_stock_unit`: same unit, or boxes → pieces for Box + Piece only; everything else (including Sq. Ft.) is refused (`unit-not-allowed`);
    - checks: pieces per box only for Box + Piece; Sq. Ft. per box only for Box products (information);
    - `_guard_product_unit`: no new Sq. Ft. products; the unit can't change while there is good, display or damaged stock, an open slip line or a waiting damage report; Piece can't be switched off while an open slip has the item in boxes;
    - `import_products`: rows are Piece / Box / Bag; a new Box row with pieces per box becomes Box + Piece, without it Box only; existing items keep their setup (Piece is never switched on from a file) and a row in another unit is refused;
    - `company_stock_summary`: pieces, boxes and bags (good / display / damaged) plus Sq. Ft. as information.
  - The 164 existing products were already Box + Piece; their stock and loose pieces are unchanged.
- App: the product page has a Unit card (Piece / Box / Bag; for Box an unticked "Also count pieces" with "1 Box = __ Pieces"); Add products & stock asks for the unit once (Box shows only Boxes + Sq. Ft. per box unless pieces are ticked; Piece and Bag show one number column); stock forms, display transfers/returns, damage, slips and the finalize preview use the item's own unit only; inventory filter, dashboard, ledger and Excel export show the unit per item. Excel template has Box + Piece, Box, Piece and Bag examples.
- Checks: 123 unit tests and 299 DB tests pass (new 07_product_units: 50); `next build` is OK.
- Browser run as admin (2026-12-06), TEST data only (company TEST Atom, MALI WAALA GODOWN):
  - created TEST-BOX-1 (Box only, 3 boxes, 16 sq ft per box → "48 sq ft" info) and TEST-BAG-1 (5 bags);
  - a Bag row for TEST-BOX-1 was refused in the preview ("counted in boxes; this row says Bag");
  - inventory shows "3 boxes" / "5 bags"; the unit filter lists Box + Piece, Box only, Piece only, Bag only;
  - TEST-BOX-1: turning on "Also count pieces" while it has stock is refused; Receive asks for Boxes only;
  - dashboard TEST Atom row: 237 pcs / 3 boxes / 5 bags in godowns, Sq. Ft. as info;
  - new slip with TEST-BAG-1 asks for Bags only (not saved).
- All TEST data was kept (TEST-BOX-1 and TEST-BAG-1 are new TEST items).

## Search inventory by size (2026-12-06)

- No migration: size is already its own column (`products.size_id`), indexed by `products_company_size_idx (company_id, size_id, tile_code_norm, id)` and `products_size_fk_idx`.
- Filters: `ProductFilters.sizeIds` (several sizes, at most 12); URL `size=id1,id2` (bad and repeated ids dropped).
- Query: one size = one keyset query as before. Several sizes = read one size at a time in the picked (natural) order and fill the page from the next size; the cursor carries the size, so "Load more" goes on correctly and sizes never interleave. Excel export uses the same paging.
- App: the Size select in the inventory filter row is now a multi-size picker (same look; type-a-size box, tick per size, "All sizes"). With several sizes, results show a small "Size 2x2" heading per group. Size combines with company, tile code, unit, low stock and status.
  - Typing a size (2x2, 2 X 2, 12*18) on the Inventory start page searches that size in every company; in the tile-code box it offers "Show size 2x4" (Enter applies it). The slip "Add a tile" finder treats a typed size as a size filter.
- Checks: 125 unit tests and 299 DB tests pass; `next build` is OK.
- Browser run as admin (read only): "2 X 2" on the start page → 2x2 tiles from every company; 2x2 + 2x4 → 26 + 43 = 69 tiles over 7 pages of "Load more", no repeats, one size switch (matches DB counts); TEST Atom + 2x4 + 2x2 → 2x4 group then 2x2 group; TEST Atom + "TA" + 2x4 → TA-101..103. The slip finder change was not clicked through in the browser.
