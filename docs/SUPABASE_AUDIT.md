# Phase 1 — Audit of the existing app before the Supabase simplification (2026-12-03)

No code, database or package was changed in this phase. The code audited is `main` at `938f8ee`, which includes the teammate's two commits from GitHub.

## 1. What the app is today

| Area | Current state |
|---|---|
| Runtime | Node 22.13.0, npm 11.5.2 |
| Framework | Next.js 16.4.6 (App Router, Cache Components, `proxy.ts`), React 19.3, TypeScript strict, Tailwind 4.3 |
| Backend | **Firebase only.** Auth, Firestore and Admin SDK. All writes go through Next.js Route Handlers (`app/api/*` → `backend/routes/*`). The browser reads Firestore directly. |
| Supabase | **Nothing yet.** No `supabase/` folder, no `@supabase/*` package, no env vars. The Supabase CLI isn't installed, but `npx supabase` works. Docker is installed, which the local Supabase stack needs. |
| Firebase project | `.firebaserc` points to `inventory-kbm-97b2d` on the **Spark plan**. Cloud Storage was switched off for that reason. |
| Local env | `.env.local` has empty Firebase values and runs against the emulators. No real credentials are on this machine. |
| Code size | `app/` 60 files, `frontend/` 83, `backend/` 52, `shared/` 22. Folder boundaries are enforced by ESLint. |
| Tests | 104 unit tests and 177 emulator integration tests, as of 2026-11-27, before the teammate's changes. Storage tests are now skipped. |

## 2. Data model today (Firestore collections)

`users`, `companies`, `categories`, `sizes`, `godowns`, `products`, `batches`, `stockBalances` (product + godown + batch), `stockMovements` (ledger), `stockReceipts`, `transfers`, `adjustments`, `loadingSlips`, `counters`, `auditLogs`, `stats`, `dailyStats`, `imports`, `settings`, plus internal uniqueness collections.

A product has: name, tile code, company, **category**, size, description, a **unit configuration** (primary unit plus box/piece/sq ft conversions, stored as integer milli-units), minimum stock, images, total stock, **stock per godown**, low-stock flag and status.

Compared with the new requirement (company, tile code, size, quantity, Piece **or** Sq. Ft., optional image, low-stock threshold, timestamps), these are **extra**: categories, godowns, batches, the unit-conversion engine, transfers, adjustments, receipts, product name/description, and the read models behind the dashboard.

## 3. Module-by-module findings

### Authentication and roles
- Firebase Auth with email and password. The server sets an httpOnly session cookie. A `role` custom claim plus an `users/{uid}.active` profile decide access. A permission matrix lives in `shared/permissions.ts`, and every API route checks it on the server.
- Only admins create accounts (staff management screen). There's no self sign-up.
- **For Supabase:** the role model (admin/staff), the permission matrix and the server-side checks carry over. The session cookie, `backend/auth/*`, `proxy.ts` and the login form must be rewritten for Supabase Auth (`@supabase/ssr`). Firestore rules become RLS policies.

### Inventory upload
- **Manual entry:** a full product form per product (company, category, size, name, unit setup, minimum stock). That's heavy for simple use, and there's no "pick company and size once, then type many tile codes".
- **Bulk:** an Excel import wizard with column mapping, validation preview and chunked processing (`backend/imports/service.ts`, `frontend/components/excel/import-wizard.tsx`). It reads **.xlsx only (no CSV)**. Each row needs every column.
- **Images:** switched off by the teammate. Upload routes return 501 and the image manager is hidden. Old image URLs on products are left as they are.
- **Duplicate prevention:** tile codes are unique per company, which matches the new requirement.

### Inventory fetching
- It opens straight into the **full product list**: 20 per page, cursor-paginated, infinite scroll, with filters for company, category, size, godown and low stock. Stock per godown is denormalised onto each product.
- It is **not company-first**, and the page size is 20, not 10.
- Offline mode keeps a Firestore cache and a service worker.

### Loading slips
- The workflow is draft → submitted → finalized / rejected / cancelled, with reversal. **Stock is deducted only when an admin finalizes, inside one transaction, and double-finalizing is blocked.** This rule must be kept and moved into a PostgreSQL function.
- Each slip line has product, godown, optional batch, unit (converted) and quantity.
- **No image/PDF slip upload exists.**
- Staff "My slips" shows **all** of a staff member's slips, not the last two days.
- Staff menu: Inventory, Loading slips, New slip, Profile. It's close to the requested four sections, but "Upload slip" is missing.

### Other modules that the new spec doesn't mention
Godown transfers, adjustments, stock ledger, audit log, dashboard charts, reports, Excel exports, staff management, profile, offline mode. Section 4 lists what to decide for each.

## 4. Problems found in the teammate's latest changes (not fixed yet)

1. **Staff can't submit slips.** `app/staff/slips/new/page.tsx` was changed to `mode="admin"`. Staff now see "Save correction", their slips stay as drafts, and nothing redirects.
2. **The new admin "New loading slip" page doesn't work.** `app/admin/slips/new/page.tsx` uses the correction mode of the editor. It saves a draft and has no submit, no redirect, and a Cancel button that does nothing.
3. **"Inventory" appears twice** in the admin menu (`frontend/components/layout/nav.ts` lines 54 and 61).
4. **Debug logging left on:** `backend/master-data/service.ts:123` and `:129` log record data inside a transaction, and `frontend/components/slips/slip-editor.tsx:86` logs too.
5. **Product images are disabled:** code is commented out, routes return 501 and the tests are skipped. Supabase Storage will replace this.
6. No security checks were weakened. The auth, session and guard changes are formatting only.

These will be fixed as part of the slip and inventory phases, not now.

## 5. What the Supabase move means in practice

- It is **a backend rewrite, not a config change.** Nearly all of `backend/` is Firestore-specific: transactions, the stock engine, services, rules and indexes. That code gets replaced by SQL tables, RLS and a few Postgres functions, called from slim Route Handlers or Server Actions.
- **Reusable as-is or with small changes:** most UI components (buttons, dialogs, forms, layout, slip editor UI, import preview), Zod validation in `shared/`, the role/permission matrix, tile-code normalisation and search helpers, and the Excel parsing (exceljs).
- **Gets much smaller:** the unit-conversion engine, batches, godowns, read models, the 99 Firestore indexes, offline Firestore cache and stats rebuild. That's a few thousand lines.
- Once Supabase works end to end, the Firebase packages (`firebase`, `firebase-admin`, `firebase-tools`, `@firebase/rules-unit-testing`) can be removed.

## 6. Supabase account — not inspected yet

The built-in browser isn't signed in to Supabase, and Claude in Chrome wasn't connected, so **the existing Supabase project and its tables couldn't be checked.** Phase 3 needs one of these:
- `npx supabase login` run by you in a terminal (it opens the browser to approve), or
- Claude in Chrome connected so the dashboard can be read.

## 7. Decisions needed before Phase 2 (schema design)

1. **Godowns (warehouses):** drop them and keep one stock figure per product (the new spec), or keep stock per godown?
2. **Existing Firestore data:** is there real data in `inventory-kbm-97b2d` that has to be migrated, or does Supabase start empty?
3. **Extra modules:** keep, simplify or remove each of: stock ledger / movement history, audit log, dashboard and reports, Excel export, godown transfers and adjustments, offline mode, categories.
4. **Units:** is each product's stock kept in exactly one unit (Piece **or** Sq. Ft.), with slips always using that same unit? Or should a slip be able to take Sq. Ft. for a Piece product, which needs a per-product conversion?
5. **Slip reversal:** keep "reverse a finalized slip" for admin mistakes, or drop it?
6. **Supabase projects:** one existing project for production, plus the local Docker stack for development? Or two cloud projects (dev and prod)?
