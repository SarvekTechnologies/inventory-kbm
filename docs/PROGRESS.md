> **Historical:** this describes the earlier Firebase version of the app. The current app runs on Supabase. See [SUPABASE_SCHEMA_PLAN.md](SUPABASE_SCHEMA_PLAN.md) and [SUPABASE_PROGRESS.md](SUPABASE_PROGRESS.md).

# Progress log

Each phase stops for owner approval before the next begins.

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository inspection & project foundation | ✅ Approved |
| 2 | Firebase setup & authentication | ✅ Approved (emulator-verified) |
| 3 | Role-based permissions & security rules | ✅ Approved (emulator-verified) |
| 4 | Companies, categories, sizes, godowns | ✅ Approved (emulator-verified) |
| — | Code restructure: `frontend/` · `backend/` · `shared/` | ✅ Done (requested with Phase 5 approval) |
| 5 | Product management & image uploads | ✅ Approved (emulator-verified) |
| 6 | Inventory database & unit-conversion engine | ✅ Approved (emulator-verified) |
| 7 | Inventory search, indexing & pagination | ✅ Done (emulator-verified) — phases 7–15 pre-approved 2026-11-27 |
| 8 | Staff management | ✅ Done (emulator-verified) |
| 9 | Loading slip creation & submission | ✅ Done (emulator + browser verified) |
| 10 | Admin loading slip review & finalization | ✅ Done (emulator + browser verified) |
| 11 | Stock ledger & godown transfers | ✅ Done (emulator + browser verified) |
| 12 | Dashboard & reports | ✅ Done (emulator + browser verified) |
| 13 | Excel import/export | ✅ Done (emulator + browser verified) |
| 14 | Offline read-only | ✅ Done (production build + browser verified) |
| 15 | Performance, security & final testing | ✅ Done |

---

## Phase 1 — Foundation (2026-11-26)

**Repository state found:** empty folder; GitHub repo `SarvekTechnologies/inventory-kbm` had no commits. No Firebase CLI, no Firebase agent skills installed.

**Implemented**
- Next.js 16.4 (App Router, Cache Components, Turbopack), React 19.3, TypeScript strict (+ `noUncheckedIndexedAccess`), Tailwind CSS 4.3, ESLint 9.
- Dependencies: firebase 13, firebase-admin 14, TanStack Query 5 (+ devtools), TanStack Virtual 3, React Hook Form 7, Zod 4, `motion` 14 (Framer Motion), lucide-react, server-only; Vitest 5 for unit tests.
- Validated environment: `lib/env/client.ts` (public Firebase config), `lib/env/server.ts` (Admin credentials, session lifetime).
- Firebase clients: `lib/firebase/client.ts` (lazy, browser-only; persistent offline cache; App Check via reCAPTCHA Enterprise; emulator support) and `lib/firebase/admin.ts` (`server-only`; service-account in dev, ADC in production).
- Design system: semantic colour tokens with light/dark, radius tokens, reduced-motion CSS; `Button`, `Input`/`Label`/`Field`, `Card`, `Badge`, `Skeleton`, `Spinner`; app-wide `Providers` (QueryClient, `MotionConfig reducedMotion="user"`).
- Firebase project files: `firebase.json` (emulators), deny-all `firestore.rules` and `storage.rules` baselines, empty `firestore.indexes.json`, `.firebaserc.example`.
- `docs/ARCHITECTURE.md`: architecture, schema, indexing, auth, slip workflow, risks.

**Tests run**
- `npm run typecheck` ✅ · `npm run lint` ✅ (0 problems) · `npm test` ✅ 9/9 · `npm run build` ✅
- Manual: design-system page in browser at desktop and 375 px mobile width; no console errors, no horizontal overflow.

**Issues resolved**
- Project folder name has capitals (invalid npm name) → scaffolded as `inventory-kbm`.
- Vitest native binding missing (npm optional-dependency bug) → clean reinstall.
- `LayoutProps` global needs generated types → `typecheck` runs `next typegen` first.
- Dark-mode danger button contrast → `danger-foreground` token.

**Known limitations / open items**
- Firebase clients are written but **not yet exercised against a real project** (no credentials yet). Verified in Phase 2.
- `npm audit`: 4 high advisories in `@grpc/grpc-js` via the Firebase JS SDK (server-side gRPC issues; the only "fix" downgrades Firebase to v9). Not applied; tracked.
- Firebase agent skills plugin not installed (owner action, see README).
- `/` is a temporary design-system preview; replaced in Phase 2.

---

## Phase 2 — Firebase setup & authentication (2026-11-26)

**Implemented**
- Login flow: Firebase Auth email/password in the browser → `POST /api/auth/session` with the ID token → server verifies the token (incl. revocation), requires a sign-in < 5 min old, a valid `role` custom claim (`admin`/`staff`), and an active `users/{uid}` profile whose role matches → sets an httpOnly `__session` cookie (`SameSite=Lax`, `Secure` in production, lifetime from `SESSION_MAX_AGE_DAYS`). Records `lastLoginAt` and an `auth.login` audit entry.
- Sign out: `DELETE /api/auth/session` + Firebase client sign-out.
- CSRF defence on session endpoints: same-origin `Origin` required, JSON content type required.
- Data Access Layer (`lib/auth/dal.ts`): `getSessionUser()` (per-request memoised; verifies cookie signature, expiry, revocation, disabled account, claim, active profile), `requireUser()`, `requireRole()`.
- `proxy.ts`: optimistic redirect to `/login?next=…` when no cookie is present on `/`, `/admin/**`, `/staff/**`. No authorization decisions in the proxy.
- Pages: `/login` (RHF + Zod, friendly error messages, offline guard, animated error banner); `/` redirects by role; `/admin` and `/staff` minimal signed-in homes (each enforces its role server-side; staff hitting `/admin` is sent to `/staff`). Post-login `next` is honoured only inside the user's own area (open-redirect safe).
- App shell with user menu; `AuthSync` keeps the Firebase client session consistent with the server cookie (mismatch → both cleared).
- `scripts/create-user.mts` — bootstrap/recovery tool to create the first admin (or any user) with role claim + profile + audit log; idempotent; never prints an existing user's password.
- Emulator tooling: `npm run emulators`, `npm run dev:emulator`, `npm run create-user:emulator`, `npm run test:integration`; `firebase-tools` and `tsx` added as dev dependencies.
- `lib/audit/log.ts` — append-only audit writer (supports transactions).

**Database changes**
- `users/{uid}`: `uid, email, displayName, role, active, createdAt, createdBy, updatedAt, lastLoginAt`.
- `auditLogs/{id}`: `action, actorId, actorName, targetType, targetId, meta, at`.
- Custom claim `role` on Auth users.
- No new indexes. Rules unchanged (deny-all; Phase 3).

**Tests**
- Unit (17): role guard, post-login redirect safety (open-redirect, look-alike prefixes, staff→admin), recent-sign-in window, env parsing.
- Integration on Auth + Firestore emulators (13): admin/staff session issued; login audited; rejects garbage token, missing role, unknown role, inactive profile, missing profile, claim/profile mismatch; `verifySession` rejects tampered cookie, deactivated profile, disabled account, revoked tokens.
- Manual end-to-end in the browser against emulators: unauthenticated redirect with `next`; wrong password message; staff login → `/staff`; staff → `/admin` redirected to `/staff`; forged token → 401; cross-origin / no-origin / form-encoded POST → 403 (curl); forged cookie → no protected content, redirected to `/login`; session cookie not readable by JavaScript; sign-out button clears session; admin login → `/admin`.
- `npm run check` ✅, `npm run build` ✅.

**Issues resolved**
- Admin `Firestore.settings()` called twice under dev module re-evaluation → removed (defaults already reject `undefined`).
- Session verification ran during Partial Prefetching runtime prerender (`Date.now()` error) → `await connection()` in the DAL.
- Emulator wrapper lost quoted arguments on Windows → explicit re-quoting.
- npm optional-dependency bug dropped vitest's native binding again after installing `firebase-tools` → clean reinstall. If `Cannot find native binding` reappears after adding a package, delete `node_modules` and `package-lock.json` and run `npm install`.

**Known limitations / open items**
- **Not yet run against a real Firebase project** — needs your project credentials (see README). Everything was verified on the emulators.
- App Check is wired on the client but not enforced, and Route Handlers don't verify App Check tokens yet (planned with Phase 3 hardening, once a real reCAPTCHA Enterprise key exists).
- No login rate limiting beyond Firebase Auth's built-in throttling.
- Staff accounts can only be created with the script until Phase 8 (staff management UI).
- Firestore/Storage rules are still deny-all (Phase 3). The browser does not read Firestore yet, so nothing depends on them.

---

## Phase 3 — Role-based permissions & security rules (2026-11-26)

**Implemented**
- **Permission matrix** (`lib/permissions/index.ts`): 20 named permissions → roles. Staff hold only `inventory.read`, `slips.create`, `slips.readOwn`; every stock-changing, master-data, finalization, staff, import/export, settings, ledger and audit permission is admin-only. Shared with the client only to hide controls.
- **API guard** (`lib/api/guard.ts`): `withAuth(permission, handler)` for every future Route Handler — same-origin check + JSON-only bodies for mutations, optional App Check verification, full session verification (signature, expiry, revocation, disabled, claim, active profile), permission check, typed `ApiError` → JSON, unexpected errors → generic 500 (details logged server-side only). `parseJson(request, zodSchema)` for validated bodies. Responses are always request-time (`connection()`), never prerendered.
- **Pages**: `requirePermission(permission)` in the DAL.
- **App Check**: client exposes its App Check instance; `apiFetch()` (`lib/api/client.ts`) attaches `X-Firebase-AppCheck` and normalises errors; server verifies it when `APP_CHECK_ENFORCE=true`. Login now goes through `apiFetch`.
- `GET /api/auth/me` — current user + their permissions (`Cache-Control: private, no-store`).
- **Firestore rules**: default deny; **no client writes anywhere**; reads need an *active member* (valid role claim **and** active `users/{uid}` profile with a matching role, so deactivation is immediate). Members read master data, products, stock balances, settings; staff read only their own loading slips (list queries must filter by `staffId`); admins read ledger, transfers, adjustments, audit logs, stats, imports, all users; `counters`, `productCodes`, `batchCodes` are server-only.
- **Storage rules**: `products/{productId}/{fileName}` only; members read; admins upload JPEG/PNG/WebP, 1 B–5 MB, safe file names; admins delete.

**Database changes**: none (rules and indexes only; `firestore.indexes.json` still empty).

**Tests**
- Unit: 35 (adds 18 permission-matrix tests incl. "staff never holds a stock-changing permission").
- Integration on emulators: 87 total —
  - Firestore rules (56): member/admin/anonymous reads per collection; client writes rejected for every collection incl. admin; deactivated profile, missing claim, unknown role, missing profile, claim/profile mismatch all denied; self-profile read; no self-promotion; slip isolation incl. unscoped list queries; admin-only and server-only collections.
  - Storage rules (8): read by role; JPEG/PNG/WebP upload; staff upload/delete denied; PDF/SVG denied; >5 MB and empty denied; unsafe names denied; paths outside `products/{id}/` denied.
  - API guard (10): 401 no/forged session; verified user reaches handler; 403 missing permission; cross-site/origin-less mutations 403 even for admin; 415 non-JSON; ApiError mapping; internal errors not leaked; App Check enforced (missing/invalid → 401) and not required when off.
  - Session (13): unchanged, passing.
- **Mutation check**: deliberately weakened three rules (dropped the active-profile check, opened slip reads to all members, let members upload anything) → 7 tests failed as expected; originals restored and verified byte-identical.
- Browser: staff login via `apiFetch` → `/staff`; `/api/auth/me` returns only staff permissions.
- `npm run check` ✅ · `npm run build` ✅ (no build-time execution of API routes).

**Issues resolved**
- `@firebase/rules-unit-testing` resolved to v5 (needs Firebase 12) → pinned `^6.0.0`.
- GET route handlers were executed during `next build` under Cache Components → `connection()` in `withAuth`.
- npm optional-dependency bug again after install → clean reinstall (same workaround as before).

**Known limitations / open items**
- Storage rules check the role claim only (no Firestore profile lookup), so a deactivated user keeps image read access until their ID token expires (≤ 1 h). Phase 8 disables the Auth account and revokes tokens on deactivation. Product images are treated as non-confidential (download URLs bypass rules by design).
- App Check enforcement is off until you create a reCAPTCHA Enterprise key and register the web app; then set `NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY` and `APP_CHECK_ENFORCE=true`, and enforce App Check for Firestore/Storage in the console.
- Rules not yet deployed to a real project (`npx firebase deploy --only firestore:rules,storage` once the project exists).

---

## Phase 4 — Companies, categories, sizes, godowns (2026-11-26)

**Implemented**
- **Admin screens** `/admin/companies`, `/admin/categories`, `/admin/sizes`, `/admin/godowns` (each guarded by `requirePermission("masterData.manage")`): list with search, Active / Inactive / All filter with counts, add/edit dialog (RHF + Zod, inline field errors incl. duplicates), deactivate with confirmation, one-click reactivate, toasts, loading skeleton, error + retry, empty states, offline guard (write buttons disabled when offline).
- **Fields**: company/category `name`; size `label` (+ `sortOrder`; "12 x 18", "12X18", "12*18" are all stored as **12×18**); godown `name`, `code` (unique, upper-cased), `address`, `description`.
- **API**: `POST /api/master/{type}`, `PATCH /api/master/{type}/{id}` via `withAuth("masterData.manage")`. PATCH accepts any subset of fields and/or `status`; unknown fields (e.g. `createdBy`) are rejected; system fields are never taken from the client.
- **Server service** (`lib/master-data/service.ts`): one transaction per write containing the record, its uniqueness reservations and an audit entry. Case/space-insensitive uniqueness via `uniqueKeys/{type}__{field}__{normalised}` documents created with `tx.create` — safe under concurrency. Renames move the key; inactive records keep their names reserved. Audit actions `…create`, `…update` (with field-level `changes` diff), `…deactivate`, `…reactivate`. No-op updates write nothing.
- **Deactivation, not deletion**: products (Phase 5+) will reference these records.
- **UI kit additions**: accessible animated `Dialog` (portal, focus trap, Escape, focus restore, scroll lock, bottom-sheet on mobile), `ToastProvider`/`useToast`, `Textarea`, `useOnlineStatus`, admin `SideNav` + mobile drawer (lists only pages that exist).
- **Reads**: client Firestore under rules, one bounded query per list (`limit 1000`, single-field `orderBy` → no composite index), cached by TanStack Query, invalidated after each write.

**Database changes**
- Collections `companies`, `categories`, `sizes`, `godowns`: display fields + `nameNorm`/`labelNorm`/`codeNorm`, `status`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy`.
- New server-only collection `uniqueKeys` (rules: no client access; covered by tests).
- `auditLogs` gains a `changes` field.
- No composite indexes needed.

**Tests**
- Unit: 48 (adds normalisation and schema tests).
- Integration on emulators: 104 (adds 17) — create with normalised fields/metadata/key/audit; case/space duplicates rejected; same name allowed across types; size canonicalisation + separator duplicates; godown name and code uniqueness, failed create leaves no stray key; **5 concurrent duplicate creates → exactly one succeeds**; system fields from the client ignored; rename moves key and frees old name; case-only rename; rename onto another record rejected; deactivate/reactivate audit actions; inactive names stay reserved; no-op update writes nothing; 404/400; staff POST → 403 with no write; admin POST → 201; unknown type → 404; `uniqueKeys` unreadable/unwritable from client.
- Browser (emulators): admin login → companies; add "Atom"; duplicate "  ATOM " shows inline error and keeps dialog open; Escape closes and restores focus; godown created with code upper-cased; deactivate via confirmation; mobile layout without horizontal scroll; mobile drawer navigation; size "12 x 18" saved as "12×18"; staff redirected away from `/admin/companies` and API returns 403.
- `npm run check` ✅ · `npm run build` ✅.

**Issues resolved**
- Mobile drawer was clipped because the header's `backdrop-filter` became the containing block for `position: fixed` → drawer rendered via a portal.
- Lint: setState-in-effect in the drawer removed.
- Empty-state wording no longer says "match your search" when there is no search.

**Known limitations / decisions for later phases**
- **Batches** are product-scoped and will be built with stock (Phase 6), not here.
- **Renaming** a company/category/size/godown does not yet update names copied onto other records — none exist yet. Phase 5 adds the rename fan-out to products and stock read models.
- Master-data lists are loaded whole (bounded at 1000 rows). If any list ever approaches that, switch it to cursor pagination.

---

## Code restructure — frontend / backend / shared (2026-11-27)

Requested together with the Phase 5 approval. Done and verified **before** Phase 5 work started.

- 57 files moved by a script that also rewrote every import (incl. `vi.mock`, dynamic `import()` and `typeof import()`); old `components/`, `hooks/`, `lib/`, `tests/rules/` folders removed.
- `app/` now contains only routing: pages/layouts and one-line `app/api/**/route.ts` files that re-export handlers from `backend/routes/`.
- Firebase rules, indexes and rules tests moved to `backend/firebase/`; `firebase.json`, npm scripts and test paths updated. The `create-user` tool moved to `backend/scripts/`.
- **Boundary rules in ESLint** (see ARCHITECTURE §0). Verified by probe files: frontend→backend, backend→frontend and React-in-shared imports are all reported as errors.
- Verification after the move: typecheck ✅, lint ✅, 48 unit ✅, 104 integration ✅, build ✅ (one leftover `vi.doMock` path fixed).
- Decision: one Next.js app with folder boundaries rather than a separate backend server (no CORS/cross-domain cookies/second deployment; Route Handlers are already server-only).

---

## Phase 5 — Product management & image uploads (2026-11-27)

**Implemented**
- **Admin screens**: `/admin/products` (catalogue, newest changes first, cursor "Load more"), `/admin/products/new`, `/admin/products/{id}` (photos, edit form, deactivate/reactivate). Nav gains a "Catalogue → Products" entry.
- **Product fields**: name, tile code, company, category, size (active choices only; a deactivated current value stays visible as "(inactive)"), description, unit configuration, low-stock threshold, photos, status, timestamps, created/updated by.
- **Units per product**: primary unit (box / piece / sq ft), alternative units, **pieces per box** and **sq ft per box** (all conversions derive exactly from these two numbers — no inexact factors stored), entry precision per unit, live summary ("1 box = 8 pieces = 12 sq ft"). `unitsVersion` increments on every change so later snapshots can record it; changing the **primary** unit is blocked while stock ≠ 0 (409 `units-locked`).
- **Quantities**: decimal strings ↔ integer milli-units helpers (`shared/units.ts`); the low-stock threshold is stored as `minStockMilli`. No floating point anywhere.
- **Uniqueness**: tile codes unique **per company**, case-insensitive (`productCodes/{companyId}__{code}`); code or company changes move the reservation atomically.
- **Search tokens** generated on every write (`shared/search-tokens.ts`): prefixes of tile code (with/without punctuation, per segment), name and company words, size — ready for Phase 7.
- **Rename fan-out**: renaming a company, category or size updates the copied name and search tokens on all its products.
- **Images**: browser resizes each photo to a ≤1600 px WebP + 400 px WebP thumbnail, uploads both directly to Storage (`products/{id}/{uuid}.webp`), then the server **verifies** both objects exist, are images and ≤ 5 MB, creates the download URLs itself, and records them (max 10; first is primary). Set main photo, preview, remove (Firestore first, then files). Lists load only the thumbnail. Image bytes never touch Firestore or our server.
- **Stock read-model fields** initialised on products (`totalStockMilli: 0`, `stockGodownIds: []`, `lowStock`) for Phase 6.
- **API** (all `products.manage`, admin only): `POST /api/products`, `PATCH /api/products/{id}`, `POST /api/products/{id}/images`, `PATCH|DELETE /api/products/{id}/images/{imageId}`.
- **Fixed in passing**: the sidebar's `usePathname()` must sit inside Suspense under Cache Components — it broke on dynamic routes (`/admin/products/[id]`). Links now render in the static shell and the active highlight streams in.

**Database changes**
- `products/{id}`: `name, nameNorm, tileCode, tileCodeNorm, companyId, companyName, categoryId, categoryName, sizeId, sizeLabel, description, units{…}, unitsVersion, minStock, minStockMilli, lowStock, images[], primaryImageUrl, primaryThumbUrl, searchTokens[], totalStockMilli, stockGodownIds[], status, createdAt, updatedAt, createdBy, updatedBy`.
- `productCodes/{companyId}__{code}` (server-only).
- Storage: `products/{productId}/{imageId}.webp` and `…_thumb.webp`.
- No composite indexes yet (list uses single-field `orderBy updatedAt`); Phase 7 adds the search indexes.

**Tests**
- Unit: 77 (adds decimal↔milli incl. 0.1+0.2, rejected inputs, decimal schema, unit-config validation, search tokens incl. "no infix tokens").
- Integration on emulators: 123 (adds 19 product tests): denormalised create with tokens/audit; per-company code uniqueness; missing/inactive references; invalid units and quantities; different products keep different conversions; code move frees old code; move onto existing code rejected; company change; `unitsVersion` bump + audited diff; primary-unit change blocked with stock but other conversion edits allowed; low-stock recompute; no-op/deactivate; system fields rejected; rename fan-out of company/category/size into products and tokens; image registration with real Storage objects; missing/non-image/path-traversal ids rejected; idempotent registration and 10-image cap; primary switching, promotion on delete, files removed; staff POST → 403 with nothing written.
- Browser (emulators): admin creates a product through the form with company/category/size selects, 8 pcs / 12 sq ft (live summary updates), threshold and a 2000×1500 photo → redirected to the product page with a 400×300 WebP thumbnail served from Storage; edit name → saved, heading updates, form resets clean; no Next.js runtime issues after the nav fix.
- `npm run check` ✅ · `npm run build` ✅.

**Issues resolved**
- `getDownloadURL()` fails against the Storage emulator (it treats that call as unauthenticated) → URLs are built from the object's download token, created server-side if missing (same mechanism, works in emulator and production).
- Sidebar Suspense issue above.

**Known limitations**
- If a photo uploads but registration fails (e.g. connection drops between steps), the file stays in Storage unreferenced. Harmless; a cleanup job can be added later.
- The products list is a simple catalogue; search, filters, virtualised infinite scroll are Phase 7. Stock by godown/batch and stock history on the product page arrive with Phases 6 and 11.
- Products whose stock is not boxed (e.g. adhesive bags) can be modelled with 1 piece per box for now.

---

## Phase 6 — Inventory database & unit-conversion engine (2026-11-27)

**Implemented**
- **Conversion engine** (`shared/conversion.ts`, used identically by browser and server): converts any entered quantity (decimal string + unit) to integer milli-units of the product's primary unit using BigInt rational maths derived from the box definition. Rules: unit must be enabled for the product; decimal places ≤ the unit's precision; > 0; result must be **exact** to 0.001 primary unit — otherwise rejected (never silently rounded) with the nearest valid alternatives, e.g. *"1 piece is ≈ 0.167 boxes, which can't be stored exactly. Enter the quantity in boxes, or use 3 pieces."* Display helpers show equivalents ("2.5 boxes = 10 pieces = 40 sq ft", "≈" where inexact).
- **Unit snapshots**: every conversion records `{ primary, piecesPerBox, sqftPerBox, unitsVersion }`; stored on each movement. Later edits to a product's conversions never alter history.
- **Batches** (optional, per product): create/edit/deactivate; codes unique per product (`batchCodes/{productId}__{code}`); shade and notes.
- **Stock balances** `stockBalances/{productId}__{godownId}__{batchKey}` (unbatched = `_UNBATCHED`): one per Product + Godown + Batch, never merged; carry denormalised product/godown/batch fields + search tokens for Phase 7.
- **Stock engine** (`backend/stock/engine.ts`) — the only code that changes stock; runs inside the caller's transaction in two phases (`prepare` = all reads + validation, `commit` = all writes) so slips/transfers can reuse it:
  - validates product, godown (active for additions), batch (belongs to product; active for additions), units;
  - sums all lines per balance, refuses any negative result and reports **every** short line (`409 insufficient-stock` with details) — nothing is written;
  - writes an immutable movement per line (type, signed primary qty, entered qty/unit, unit snapshot, before/after balance, reference, performer, business `dateKey` in Asia/Kolkata, remarks);
  - updates the product read model in the same transaction: `totalStockMilli`, `stockByGodown`, `stockGodownIds`, `lowStock`.
- **Opening stock / Stock added** (`POST /api/stock/receipts`, new admin-only permission `stock.receive`): creates a `stockReceipts` reference doc + movement + audit entry atomically. Opening stock is allowed only once per product/godown/batch.
- **Admin UI on the product page**: Stock panel (total with equivalents, per godown with batch/no-batch rows, low-stock badge and threshold), Add stock dialog (opening vs added, godown, batch or no batch, quantity + unit, **live exact preview or explanation**, remarks), Batches panel (add/edit/deactivate).
- **Denormalised copies stay current**: product edits (name, code, company, category, size, status, units, main photo), company/category/size renames, godown renames and batch-code changes update the affected stock balances.
- API errors can now carry structured `details` (used for stock shortages), surfaced to the client as `ApiClientError.details`.

**Database changes**
- `batches/{id}`: `productId, batchCode, batchCodeNorm, shade, notes, status, createdAt, updatedAt, createdBy, updatedBy`; `batchCodes/{productId}__{code}` (server-only).
- `stockBalances/{productId}__{godownId}__{batchKey}`: `productId, godownId, godownName, batchId, batchKey, batchCode, qtyMilli, primaryUnit, productName, tileCode, tileCodeNorm, companyId, companyName, categoryId, categoryName, sizeId, sizeLabel, primaryThumbUrl, searchTokens, productStatus, lastMovementId, updatedAt`.
- `stockMovements/{id}` (append-only): as in ARCHITECTURE §2.4 plus `productName, tileCode, godownName, batchCode, dateKey`.
- `stockReceipts/{id}`: request + `primaryMilli, movementId, createdBy(Name), createdAt` (rules: admin read only).
- `products` gain `stockByGodown` map and `stockUpdatedAt`.
- Indexes: queries used so far are single-field equality (`productId ==`) — automatic. Phase 7 adds composite indexes.

**Tests**
- Unit: 92 (adds 14 conversion-engine tests: both directions per product, decimal sq ft, inexact detection, drift-free round trip, large values, per-product differences, precision, disallowed units, invalid input, suggestions, exact step, equivalents).
- Integration on emulators: 138 (adds 15): batch uniqueness per product and ownership checks; opening stock writes balance + movement (snapshot, before/after) + product totals + receipt + audit; opening only once; additions accumulate across units; product/godown/batch balances never merged; per-product conversions; inexact / too-precise / zero quantities, inactive godown/batch and foreign batch rejected with **nothing written**; low-stock flips; **8 concurrent receipts all counted**; multi-line deductions refuse negatives and report every short line with no partial writes, then succeed with correct before/after; product/company/godown/batch renames reach balances; primary unit locked with stock; staff → 403.
- **Mutation check**: disabling the negative-stock guard made the deduction test fail; guard restored.
- Browser (emulators): product with 6 pcs/box & 15.5 sq ft/box → add batch; Add stock shows the exact-conversion explanation for 1 piece, "10 boxes = 60 pieces = 155 sq ft" for 60 pieces; opening stock recorded into batch; "Stock added" of 31 sq ft into another godown unbatched → total 12 boxes = 72 pieces = 186 sq ft, per-godown/batch rows correct, low-stock badge cleared.
- `npm run check` ✅ · `npm run build` ✅.

**Issues resolved**
- Stock table overflowed its card in the two-column layout (fixed min-width) → removed.

**Known limitations / decisions**
- Conversions that aren't exact are rejected. For products with e.g. 6 pieces per box where loose single pieces are common, set **pieces** as the primary unit (then boxes convert exactly).
- Dashboard aggregates (`stats/*`) are deferred to Phase 12 (stock across products is in different units, so "total stock" needs a per-unit design there).
- Movement history UI and stock adjustments/transfers are Phase 11; the engine already supports them.

---

## Phase 7 — Inventory search, indexing & pagination (2026-11-27)

Phases 7–15 were approved together by the owner on 2026-11-27 ("complete this project"); each phase is still implemented, tested and logged separately.

**Implemented**
- `/admin/inventory` and `/staff/inventory` (staff now land here). One list for both roles: photo, name, company, tile code, size, category, total stock (+ equivalents), per-godown availability chips, low-stock and inactive badges. Tapping an item opens stock per godown and batch (staff: read-only dialog; admin: product page).
- **Search & filters** combinable: free text (tile code — partial, with or without punctuation, case-insensitive; product name words; company; size), company, category, size, godown, batch code, and (admin only) active/inactive. 300 ms debounce; *Clear all*; filters persisted in the URL and restored from sessionStorage when returning to the page.
- **Query plan** (`shared/inventory.ts`): products when no godown/batch filter; in-stock `stockBalances` lines when a godown or batch is chosen (Firestore allows one array-contains, used by search). First search word is the indexed token; extra words are matched on the returned rows. Always sorted by tile code.
- **Cursor pagination**: 20 per page with `startAfter(lastDoc)` via TanStack `useInfiniteQuery`; IntersectionObserver sentinel (600 px ahead) with an in-flight guard; existing rows stay visible; skeleton rows while loading more; retry on error; end-of-results state; filter changes reset the list (query key = filters, so stale responses are ignored); de-duplication by document id.
- **Virtualised rows** (TanStack Virtual, window scroller, measured heights); rows are memoised and not animated.
- **Composite indexes**: 64 generated from the same plan code (`backend/firebase/indexes.ts` → `npx tsx --conditions=react-server backend/scripts/generate-indexes.mts` → `backend/firebase/firestore.indexes.json`). A unit test enumerates all 128 filter combinations and asserts each has an index, and that the committed JSON contains them all.
- Stock engine now also stores `inStock` and `batchCodeNorm` on balances.
- "Showing saved data" banner when results come from the offline cache (groundwork for Phase 14).

**Tests**: unit 99 (filters↔URL, plans, index coverage); integration 144 (adds 6, running the *real browser-SDK queries under security rules* as staff): 20/20/2 pagination with no duplicates and correct order; search + company + size; partial tile codes with/without punctuation; godown and batch lines (zero-stock lines excluded); inactive list; deactivated staff gets `permission-denied`. Browser check is done together with Phase 9/10.
---

## Phase 8 — Staff management (2026-11-27)

**Implemented**
- `/admin/staff`: list (search, active/inactive/all, role and "You" badges, last sign-in), add account (name, email, phone, role, optional password — otherwise a 14-char password is generated and **shown once** with copy), edit name/phone/role, deactivate (confirmation) / reactivate, reset password (new password shown once).
- `/admin/profile` and `/staff/profile`: own details; change password with re-authentication; the server session is re-minted afterwards because Firebase revokes sessions on password change.
- API (`staff.manage`, admin only): `POST /api/staff`, `PATCH /api/staff/{uid}`, `POST /api/staff/{uid}/password`.
- **Order of operations for safety**: the Firestore profile (checked by Security Rules and every server request) changes first inside a transaction with the audit entry; then Auth (claim, disabled flag, token revocation). A failed profile write deletes a just-created Auth user so no login exists without a profile.
- Guards: no self-deactivation or self-role-change; the last active administrator can't be deactivated or demoted (checked inside the transaction).
- Nav: People → Staff, My profile (admin); Inventory, Profile (staff).

**Tests**: 7 integration tests — created login works with the generated password and gets the right claim/profile/audit; chosen password; duplicate email 409; **deactivation invalidates an existing session immediately**, Auth sign-in returns USER_DISABLED, reactivation restores sign-in; role change updates claim and revokes sessions; self-lockout and last-admin guards (and allowed once a second admin exists); password reset revokes old sessions, old password fails, new works; validation and unknown fields rejected.
---

## Phases 9 & 10 — Loading slips: creation, submission, review, finalization (2026-11-27)

Built together because they share one data model; tested separately.

**Lifecycle**: `draft → submitted → finalized` (admin) · `submitted → rejected` (admin, reason required) · `draft|submitted → cancelled` (owner) · finalized → **reversed** (admin, reason required). **Stock changes only on finalize (deduct) and reversal (add back)** — never on create, save, submit, cancel, reject, reload, or by time.

**Staff (`/staff/slips`, `/staff/slips/new`, `/staff/slips/{id}`)**
- Unlimited slips per day; slip numbers `LS-YYYYMMDD-NNNN` from a per-day transactional counter (business time zone Asia/Kolkata) — unique under concurrency.
- Editor: optional customer, vehicle (upper-cased), remarks; up to 50 lines. *Add product* = search (same index-backed search as inventory) → godown (godowns with stock first, showing quantities) → batch (only those with stock, or "No batch") → quantity + any allowed unit with the exact live conversion and a warning when above current availability (informational; the admin's finalize is authoritative).
- Save draft / Submit; drafts stay editable; submitted slips can be cancelled; rejected/cancelled/finalized slips can be **copied into a new draft** (invalid lines dropped and reported). "My loading slips" with status tabs and cursor pagination. Staff only ever read their own slips (rules + server ownership checks; other people's slips return 404).
- Every line stores product/godown/batch name snapshots, the entered quantity + unit, the unit-conversion snapshot (incl. `unitsVersion`) and the primary-unit equivalent.

**Admin (`/admin/slips`, `/admin/slips/{id}`)**
- List filtered by status (defaults to *Submitted*), date, staff, godown, or exact slip number; **live pending count** in the nav and header (Firestore listener, bounded to 100) — the only real-time listener in the app.
- Review shows per-line *available now* against the combined requirement of all lines on the same stock line; short lines are highlighted and *Finalize* is disabled until resolved.
- **Finalize** (single transaction): verified admin + permission (route guard) → status must still be *submitted* (inside the transaction, so a second finalize sees *finalized* — duplicates impossible even when concurrent) → stock engine with the **submission-time unit snapshot** (refuses if the product's primary unit changed meanwhile) → every line checked; any shortage aborts everything and returns all short lines (shown in the UI) → deduct + one SLIP_DEDUCTION movement per line → slip `finalized` with `finalizedBy/At/Name` + `movementIds` → audit.
- **Correct** a submitted slip (edit lines; audited `slips.correct`), **Reject** with reason, **Reverse** a finalized slip (REVERSAL movements, can return stock to a since-deactivated godown, once only).
- 15 composite indexes for the admin filters (generated, total now 79).

**Tests**
- Integration (14): numbering, snapshots, *submit doesn't touch stock*; concurrent numbering; ownership isolation; every invalid line reported, nothing saved; edit/submit/cancel rules; finalize deducts exactly per product units and makes the slip immutable; **3 concurrent finalizes → exactly 1 succeeds, stock deducted once**; insufficient stock blocks the whole slip with nothing deducted; admin correction then finalize; reject + copy to draft; submission-time snapshot used after a conversion change; deduction from a godown deactivated after submission; reversal once with REVERSAL movements; staff get 403 on finalize/reject/reverse via the real route; unknown action 404.
- **Mutation check**: removing the status guard made the duplicate-finalization test fail; restored.
- Browser (emulators, seeded with `backend/scripts/seed-emulator.mts` — 45 products, emulator-only): staff inventory loads 20 → 40 → 45 with *End of results*; search `sm-45` (15) + Godown B (4 batch lines in pieces); filters restored from session; *Clear all* then navigation works; new slip with 8 pieces (=2 boxes) and 2 boxes (=12 pieces) shows conversion + over-availability warning; submitted as LS-…-0001; admin sees pending badge 1, availability per line, finalizes; badge clears; inventory shows AT-4500 Main 10→8 boxes and SM-4502 132→120 pieces.

**Bugs found and fixed during browser testing**
- Debounced search re-pushed stale filters while a URL update was still committing — *Clear all* didn't clear and a following navigation was cancelled. Fixed with a synchronously-updated "latest filters" ref used by every filter update.
- Two nav items highlighted on `/staff/slips/new` → only the most specific match is active.
- Added a visible *Load more* button next to infinite scroll (accessibility + fallback).
- `useAvailability` called hooks in a loop → replaced with `useQueries`.

**Totals**: unit 99 · integration 165 · `npm run check` ✅ · `npm run build` ✅.
---

## Phase 11 — Stock ledger, godown transfers, adjustments, audit log (2026-11-27)

**Implemented**
- **Godown transfers** (`/admin/stock/transfers`, `POST /api/stock/transfers`, `stock.transfer`): product → from godown (with stock) → batch line with stock → to godown (active, different) → quantity in any allowed unit with exact preview and availability check. One transaction through the stock engine: TRANSFER_OUT and TRANSFER_IN movements, same batch on both sides, source validated (never negative), destination must be active. `transfers` document links both movements; audit `stock.transfer`. Total stock unchanged.
- **Stock adjustments** (`/admin/stock/adjustments`, `POST /api/stock/adjustments`, `stock.adjust`): increase or reduce a product/godown/batch balance with a **required reason**; reductions can't go below zero; `adjustments` document + ADJUSTMENT movement + audit.
- **Stock ledger** (`/admin/ledger`): every movement with type, product, godown/batch, signed quantity (and the unit it was entered in), balance before → after, who, when, remarks, link to the slip. Filters: date range (business-day `dateKey`), product (search picker), godown, performed by, movement type; cursor pagination. 16 generated composite indexes.
- **Product page → Stock history** (movements for that product).
- **Audit log** (`/admin/audit`): every audited action with field-level changes and details; filter by area and person; 3 indexes.
- Shared `ProductSearchList` (one implementation for the slip picker, transfers, adjustments and the ledger filter).
- Index guard test: the committed `firestore.indexes.json` must equal what the code needs (98 indexes, limit 200).

**Tests**: integration +4 — transfer moves stock atomically keeping the batch, total unchanged, both movements with correct before/after, transfer doc; insufficient source / same godown / inactive destination rejected with nothing written; adjustments up/down with reasons, never below zero, audited; **ledger completeness: every balance equals the sum of its movements**. Unit +2 (index file).
---

## Phase 12 — Dashboard & reports (2026-11-27)

**Read models (no scans on page load)**
- `stats/stock`: totals per unit, per godown × unit, per category × unit — incremented by the stock engine **inside every stock transaction**, so it can't drift. Moving a stocked product to another category moves its total in the same transaction.
- `dailyStats/{YYYY-MM-DD}`: stock in / out per unit (transfers excluded), per movement type × unit, slips finalized, slips reversed — same transactions.
- Counts (active products, low-stock products, active staff) via Firestore `count()` aggregation — no documents downloaded. Pending slips from the live listener.
- `backend/stats/rebuild.ts` + `backend/scripts/rebuild-stats.mts`: recompute both read models from balances, movements and slips (backfill/verification).
- Stock is only ever summed **within one unit**: products kept in boxes and in pieces are shown separately (a unit selector switches charts).

**Admin dashboard (`/admin`, new home)**: hero figure *Slips awaiting review* (live), finalized today, active products, low-stock products, active staff; total stock per unit; charts — stock by godown, stock by category (horizontal bars), finalized loading per day (columns), stock in vs out per day (two lines); low-stock list (index-backed), recent slips, recent stock activity (links to the ledger).

**Reports (`/admin/reports`)**: date range (max one year) → slips finalized, dispatched per unit, daily dispatched charts per unit with a day-by-day table (dispatched / in / out / slips).

**Charts**: hand-written SVG (no chart library), following the data-viz method — two validated series colours (blue/orange) passing every palette check against *this app's* light and dark surfaces; ≤ 24 px bars with 4 px rounded data-ends; 2 px lines with surface-ringed end markers; hairline grid; one y-axis with clean ticks; legend + direct end labels for two series; hover tooltips with crosshair; keyboard focus per day; **table view on every chart**; empty states instead of blank axes.

**Tests**: integration +1 — after receipt, transfer, adjustment, finalize, reversal and a category change, `stats/stock` and today's `dailyStats` hold the exact expected values **and equal a full rebuild from source data**. Index guard updated (99 indexes). Browser: dashboard figures consistent (624 boxes = 560 Main + 64 Godown B = 624 Floor Tiles), charts render, reports render.
---

## Phase 13 — Excel import & export (2026-11-27)

**Dependency**: `exceljs` 4.4 (actively maintained; the npm `xlsx` package is stale with known advisories). Its transitive `uuid` was lifted to the patched 11.x with an npm `overrides` entry (verified with a write/read round trip). exceljs is loaded in the browser **only** on the import page (dynamic import).

**Import (`/admin/imports`, `excel.import`)** — 5 steps: *File → Columns → Check → Import → Summary*.
- Template download (`/api/exports/template`): all columns with an example row + a "How to fill" sheet.
- The browser reads the first sheet (≤ 5,000 rows); columns are **auto-matched** by heading/aliases (`*` ignored) and can be re-mapped; required columns enforced.
- **Check** (`POST /api/imports/validate`, dry run, writes nothing): the server validates every row — names matched case/space-insensitively (`2 x 2` = `2×2`), units (box/piece/sq ft and common spellings), box definition, low-stock level, opening stock (godown code exists and is active; quantity converts exactly). Rows whose company + tile code already exist are marked **"Exists — skipped, not changed"**; duplicates *within* the file are flagged too. Optional, explicit **"create missing companies/categories/sizes"**.
- **Import** (`POST /api/imports` + `POST /api/imports/{id}/rows`, 50 rows per chunk, progress bar): each row goes through the normal services (`createProduct` → optional batch → `OPENING` stock receipt), so uniqueness, audit, movements and dashboard read models are identical to manual entry. Concurrent duplicates are caught and skipped. The `imports/{id}` job records created/skipped/failed and up to 500 row errors; completion is audited.
- **Never overwrites** existing products.

**Export (`GET /api/exports/{kind}`, `excel.export`)** — server-built `.xlsx` with a frozen, filterable header and an **Info** sheet (report, time IST, who, row count, every filter):
- `inventory` — complete or **filtered** (same filters and query plan as the inventory screen; Export button there passes the current filters): stock in the primary unit, equivalents in boxes/pieces/sq ft, one column per godown, low-stock flag, status. With a godown/batch filter: one row per stock line.
- `catalogue` (button on Products), `godown-stock`, `batch-stock`, `slips` (date range/status/staff; one row per slip line), `movements` (date range + ledger filters). Buttons for all on **Reports**.
- 50,000-row cap per file (noted on the Info sheet if reached). Downloads go through a helper that sends the App Check header.

**Bug found and fixed**: in Zod 4 a `.refine` still runs after a failed `.regex`; the decimal validators then **threw** on non-numbers (e.g. "abc" sq ft per box) instead of returning a validation error — this also affected the product form. Guarded + regression test.

**Tests**: unit 102; integration 177 (+7): dry-run validation (case-insensitive matching, duplicate, unknown company, bad unit, unknown godown — nothing written); import with opening stock in pieces into a new batch (balance + OPENING movement), duplicate untouched, failure recorded with the spreadsheet row number; create-missing only when enabled (and de-duplicated across rows); finished import refuses more chunks; template; filtered inventory export with the filter on the Info sheet; slips export one row per line; movements export by type; godown-stock quantities after finalize; bad date range / unknown kind rejected. Browser: template downloaded and fed back in (auto-mapped all 15 columns; flagged as existing); a 3-row file → 1 created (with new company/category/size and opening stock), 1 existing skipped, 1 rejected; inventory export downloads as `kbm-inventory-YYYY-MM-DD.xlsx`.
---

## Phase 14 — Offline read-only mode (2026-11-27)

**Reads keep working**
- Firestore's persistent IndexedDB cache (multi-tab) answers queries when the database can't be reached — including searches never run before, evaluated locally over cached documents.
- TanStack queries use `networkMode: "offlineFirst"` so cached reads still execute offline; `refetchOnReconnect` refreshes on reconnection (Firestore also resyncs by itself).
- Inventory filter changes now update the URL with `history.replaceState` (Next.js keeps `useSearchParams` in sync) — **no server round trip**, so search/filter works offline and is faster online.
- A **service worker** (`public/sw.js`, production builds only): cache-first for immutable `/_next/static` assets; network-first for `/staff/inventory` and `/admin/inventory` (HTML and RSC payload; the HTML is fetched once in the background when the page was reached by client-side navigation), so the inventory reopens after a reload with no connection. **No `/api` request is ever cached or replayed.**

**Writes never queue**
- `apiFetch` refuses immediately while offline (`offline` error, no network call); mutations use `networkMode: "always"` so TanStack never pauses them for later. Write buttons across the app are disabled offline. Firestore is never written by the browser, so nothing can queue there either.

**Clearly labelled**
- App-wide banner when offline: *"Offline — read-only. Showing saved data, last synced …. Stock may have changed. Saving, submitting and finalizing are disabled."* "Last synced" is recorded whenever a read comes from the server, not the cache.
- Inventory results served from cache show *"Showing saved data — stock may have changed since it was last synced."*
- Product photos fall back to a placeholder when they can't load.

**Shared devices**: sign-out (and the client/server session mismatch guard) now also terminates Firestore and **clears its offline cache**, wipes the service worker's page cache and the sync time, then does a full page load — the next person never sees the previous user's data.

**Tests**
- Unit: `apiFetch` makes no network call and throws `offline` while offline; works online.
- Production build against the emulators, in the browser:
  1. Staff signs in; service worker controls the page; static assets + inventory HTML/RSC cached; last-synced recorded.
  2. **Firestore/Auth emulators killed** → typing a new search (`sm-450`) stays on the page and returns SM-4502/4505/4508 from the local cache within ~10 s with the *saved data* banner.
  3. **Web server also stopped** → the inventory HTML and RSC payload are still served (service worker cache); `/api` calls fail instead of being cached.
- Bugs found by this testing and fixed: (a) filter changes made a server request, which bounced users to sign-in when the server couldn't verify the session and would fail outright offline; (b) passing Next's own `history.state` to `replaceState` made Next ignore the URL change; (c) pages reached by client navigation had no cached HTML for an offline reload.

**Limits**: the offline banner relies on the browser's `navigator.onLine` (it can't detect a connected-but-unreachable network; the *saved data* label covers that case). Only the inventory pages are available after an offline reload; other screens need a connection. Photos not previously viewed don't load offline.
## Phase 15 — Performance, security & final testing (2026-11-27)

**Hardening added**
- Security headers on every response (`next.config.ts`): CSP `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`, `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, Permissions-Policy, COOP, HSTS in production; `X-Powered-By` removed; `sw.js` served `no-cache` so updates roll out.
- Error boundaries (`app/error.tsx`, `app/admin/error.tsx`, `app/staff/error.tsx`) with a friendly screen that never shows internals (only the error digest), an offline-aware message, *Try again* and *Go home*; custom 404 (`app/not-found.tsx`).
- `apphosting.yaml` for Firebase App Hosting; README gains a deployment section and deploys rules **and** indexes together.

**Security review (summary)**
- Browser never writes Firestore/Storage directly — rules deny all client writes; every write is a Route Handler behind `withAuth` (same-origin + JSON content-type check, App Check when enforced, session cookie verification with revocation check, active-profile + role permission matrix). Unauthenticated/cross-site POST → 403 (verified on the production build).
- Stock changes happen only inside Firestore transactions on the server (receipts, transfers, adjustments, slip finalize/reverse); negative stock, double finalize and edits after finalize are rejected (mutation-tested earlier).
- Session cookie is httpOnly, `SameSite=Lax`, `Secure` in production; sign-out clears offline caches.
- Secrets: `.env.local` and service-account files are gitignored; the seed script refuses to run outside the emulators.

**Performance**
- Cursor pagination (20/page) everywhere lists can grow; 99 composite indexes generated from the same query plans the code runs (guard tests keep them in sync).
- Dashboard/reports read pre-aggregated read models (`stats/*`, `dailyStats/*`) — O(1) reads instead of scanning stock.
- Pages are partially prerendered (Cache Components); static assets cached by the service worker; virtualized long lists; images stored in Storage, never Firestore.

**Final test run**
| Check | Result |
|---|---|
| `npm run typecheck` / `npm run lint` | clean |
| Unit tests (`npm run test`) | 104 / 104 passed (14 files) |
| Integration + security-rules tests on emulators (`npm run test:integration`) | 177 / 177 passed (13 files) |
| Production build (`next build`, normal env) | success — all app routes partially prerendered, API routes dynamic |
| Production server smoke test | headers present, 404 page served with status 404, unauthenticated write → 403, sign-in page OK at 375 px width |

**Spec coverage**
| Requirement | Where | Verified by |
|---|---|---|
| Super Admin / Staff roles, admin-created accounts only | Phases 2, 3, 8 | rules tests, integration, browser |
| Companies, categories, sizes, godowns (no hardcoding) | Phase 4 | integration, browser |
| Products with images in Storage, per-product unit conversions | Phases 5, 6 | integration, unit, browser |
| Stock per product + godown + optional batch | Phase 6 | integration |
| Search, filters, cursor pagination + infinite scroll | Phase 7 | index guard tests, browser (20→40→45) |
| Loading slips: draft → submitted → finalized/rejected/cancelled; deduction only on admin finalize, transactional, no partial/duplicate; reversal | Phases 9, 10 | integration (incl. concurrency + shortage), browser |
| Stock ledger, transfers, adjustments, audit log | Phase 11 | integration, browser |
| Dashboard & reports from real data | Phase 12 | integration (read models = rebuild), browser |
| Excel import (validated, chunked) & export | Phase 13 | integration, browser |
| Offline read-only, no queued writes | Phase 14 | unit, browser with emulators/server down |
| Security rules, App Check, audit logs | Phases 3, 11, 15 | rules tests (mutation-checked) |
| Responsive UI, subtle motion respecting reduced motion | all UI phases | browser at mobile/desktop widths |

**Still for the owner to do** (cannot be done from here): create the real Firebase project and fill `.env.local` / `apphosting.yaml`, create the first admin, deploy rules + indexes, register App Check, and deploy. Nothing has been committed or pushed to GitHub yet.

**Known limits**: browser checks ran in a hidden preview pane, so some animation/visual behaviour was verified by code review rather than by eye; the offline banner depends on `navigator.onLine`; only the inventory pages reopen after an offline reload.