> **Historical:** this describes the earlier Firebase version of the app. The current app runs on Supabase. See [SUPABASE_SCHEMA_PLAN.md](SUPABASE_SCHEMA_PLAN.md) and [SUPABASE_PROGRESS.md](SUPABASE_PROGRESS.md).

# KBM Tile Inventory — Architecture & Design

Status: **Approved** — implemented incrementally; see `docs/PROGRESS.md`.
Last updated: 2026-11-27

---

## 0. Code structure

One Next.js application, organised by **where code runs**:

```
app/          Next.js routing ONLY. Thin files:
  (auth)/login/page.tsx            → renders frontend components
  admin/…/page.tsx, staff/…        → page shells + permission gate
  api/…/route.ts                   → `export { POST } from "@/backend/routes/…"`
  layout.tsx, globals.css, page.tsx

frontend/     Everything that runs in (or renders for) the browser
  components/ui/          design system (Button, Dialog, Toast, Select…)
  components/layout/      app shell, navigation, permission gate
  components/<feature>/   feature screens (master-data, products, …)
  config/                 UI configuration (screen definitions)
  hooks/                  React hooks
  lib/                    browser Firebase, API client, auth client, images
  queries/                TanStack Query hooks (Firestore reads, API writes)
  providers.tsx           QueryClient, MotionConfig, Toasts

backend/      Server-only code (every module imports "server-only")
  auth/                   session cookies, Data Access Layer (dal.ts)
  audit/                  audit log writer
  firebase/               Admin SDK, storage URLs, *.rules, indexes, rules tests
  http/                   withAuth() guard, request helpers
  routes/                 Route Handler implementations
  <feature>/service.ts    business logic in Firestore transactions
  scripts/                admin CLI tools (create-user)
  env.ts                  validated server environment

shared/       Pure TypeScript used by both sides — no React, Firebase or Next
  roles.ts, permissions.ts, master-data.ts, products.ts, units.ts,
  normalize.ts, search-tokens.ts

proxy.ts      Next.js proxy (must live at the root)
scripts/      dev tooling (emulator wrapper)
tests/        test stubs and fixtures
```

**Boundaries are enforced by ESLint** (`eslint.config.mjs`, `npm run lint`):
- `frontend/` may import `shared/`; from `backend/` only the Data Access Layer (`@/backend/auth/dal`, used by Server Components to gate pages). Never `firebase-admin`.
- `backend/` may import `shared/`; never `frontend/`, never the browser `firebase/*` SDK.
- `shared/` imports nothing from `frontend/`, `backend/` or `app/`, and no React/Firebase/Next.
- Tests may cross boundaries to set up fixtures.

A separate backend server was considered and rejected: it would add cross-domain cookies, CORS and a second deployment without improving security, because Route Handlers already run only on the server.

---

## 1. Proposed architecture

```
 Browser (admin / staff)
 ├─ Next.js client components (React 19, TanStack Query, Motion)
 │    ├─ READS  ──► Cloud Firestore (client SDK, guarded by Security Rules,
 │    │              persistent local cache for offline read-only)
 │    ├─ UPLOADS ─► Firebase Storage (admin only, guarded by Storage Rules)
 │    └─ WRITES ──► Next.js Route Handlers  (/api/**)  ── never Firestore directly
 │
 Next.js server (Firebase App Hosting, Node runtime)
 ├─ proxy.ts                → optimistic redirect only (cookie present?)
 ├─ Data Access Layer       → verifies session cookie with Admin SDK on every request
 ├─ Route Handlers /api/**  → Zod-validate input → authorize role → Admin SDK transaction
 └─ firebase-admin          → Firestore / Auth / Storage with service credentials
 │
 Cloud Functions (2nd gen) — only where a trigger is the right tool
 ├─ onUserDisabled / claim sync (optional)
 └─ fan-out of product attribute edits into stock-balance read models
```

### Key decisions

| Decision | Choice | Why |
|---|---|---|
| Hosting | **Firebase App Hosting** (Next.js SSR) | First-party Next.js support, Admin SDK via Application Default Credentials (no key file in prod), same project as data. |
| Write path | **All writes go through server Route Handlers using the Admin SDK.** Client SDK is read-only. | Server computes snapshots, slip numbers, balances; staff cannot bypass by calling Firestore directly because rules deny every client write. |
| Stock mutations | Single `runTransaction` per operation, server-side | Atomic, retries on contention, no partial deductions. |
| Session | Firebase Auth (email+password) on client → ID token exchanged for an **httpOnly session cookie** (`createSessionCookie`) | Server Components and Route Handlers can verify identity without trusting the client. Revocation supported via `checkRevoked`. |
| Roles | **Custom claims** `{ role: 'admin' \| 'staff' }` + mirror in `users/{uid}` | Claims are readable in Security Rules without extra reads; the user doc stores `active` and profile data. Server re-checks `active` on sensitive ops. |
| Cloud Functions vs Route Handlers | Route Handlers for request/response business ops; Functions only for triggers | Avoids two deployment surfaces for the same logic; keeps transactions next to validation code. |
| Quantities | **Integer milli-units of the product's primary unit** (`qtyMilli`, 1 box = 1000) | Exact integer arithmetic; 3 decimal places is ample for boxes/pieces/sq ft. |
| Animations | `motion` package (the current name of Framer Motion; same API, `motion/react`) | Framer Motion was renamed; `framer-motion` is now a compatibility alias. |

---

## 2. Database schema (Cloud Firestore)

Conventions: document IDs are auto-IDs unless noted. All timestamps are server timestamps. Every master-data doc has `status: 'active' | 'inactive'`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy`. Fields ending in `Norm` are lower-cased, trimmed, whitespace-collapsed copies used for matching.

### 2.1 Identity

**`users/{uid}`**
```ts
{ uid, email, displayName, phone?, role: 'admin'|'staff', active: boolean,
  createdAt, updatedAt, createdBy, lastLoginAt? }
```
The custom claim is the source of truth for authorization; this doc is the profile and the `active` switch. Deactivating a user: set `active=false`, disable the Auth user, revoke refresh tokens.

### 2.2 Master data

**`companies/{id}`** `{ name, nameNorm, status, ... }`
**`categories/{id}`** `{ name, nameNorm, status, ... }`
**`sizes/{id}`** `{ label: '2x2', labelNorm, widthIn?, heightIn?, sortOrder, status, ... }`
**`godowns/{id}`** `{ name, nameNorm, code, address, description, status, ... }`
**`batches/{id}`** `{ productId, batchCode, batchCodeNorm, shade?, notes?, status, ... }`
 Batches are scoped to a product. Unique per product via reservation doc (see 2.6).

### 2.3 Products

**`products/{id}`**
```ts
{
  name, nameNorm,
  tileCode, tileCodeNorm,             // unique (reserved in productCodes/)
  companyId, companyName,             // name denormalized for list display / export
  categoryId, categoryName,
  sizeId, sizeLabel,
  images: [{ storagePath, url, width?, height?, isPrimary }],
  primaryImageUrl?,                   // denormalized thumbnail for lists
  units: {
    primary: 'box'|'piece'|'sqft',
    // How many of each unit make ONE primary unit. Primary itself = 1.
    // e.g. primary=box → { piece: 4, sqft: 16 }
    conversions: { box?: number, piece?: number, sqft?: number },
    precision: { box: 0|1|2|3, piece: 0|1|2|3, sqft: 0|1|2|3 } // allowed decimal places on entry
  },
  minStockMilli,                      // threshold in primary-unit milli
  searchTokens: string[],             // prefix tokens: tile code, name words, company, size
  // Read-model totals (updated inside stock transactions):
  totalStockMilli, stockGodownIds: string[], lowStock: boolean,
  status, createdAt, updatedAt, createdBy, updatedBy,
  unitsVersion: number                // bumped when conversions change
}
```

### 2.4 Stock (the source of truth for quantities)

**`stockBalances/{productId}__{godownId}__{batchKey}`** — deterministic ID
```ts
{
  productId, godownId,
  batchId: string | null, batchKey: string,   // batchKey = batchId or '_UNBATCHED'
  qtyMilli: number,                           // never negative (enforced in transaction)
  // Denormalized for filtered listing (godown/batch filters query this collection):
  productName, tileCode, tileCodeNorm, companyId, categoryId, sizeId,
  godownName, batchCode?, searchTokens: string[], productStatus,
  updatedAt, lastMovementId
}
```
Product + Godown + Batch are never merged. The deterministic ID makes the balance doc addressable inside a transaction without a query.

**`stockMovements/{id}`** — append-only ledger (no updates, no deletes)
```ts
{
  productId, godownId, batchId|null, batchKey,
  type: 'OPENING'|'PURCHASE'|'SLIP_DEDUCTION'|'ADJUSTMENT'|'TRANSFER_OUT'|'TRANSFER_IN'|'REVERSAL'|'CORRECTION',
  qtyMilli,                    // signed, in primary unit
  entered: { qty: string, unit: 'box'|'piece'|'sqft' },   // as typed, decimal string
  unitsSnapshot: { primary, conversions, unitsVersion },
  balanceBeforeMilli, balanceAfterMilli,
  refType: 'loadingSlip'|'transfer'|'adjustment'|'import'|'reversal',
  refId, refLineIndex?,
  performedBy, performedByName, createdAt, dateKey: 'YYYY-MM-DD',
  remarks?
}
```

**`transfers/{id}`** `{ productId, fromGodownId, toGodownId, batchId|null, entered, qtyMilli, unitsSnapshot, movementOutId, movementInId, performedBy, createdAt, remarks }`
**`adjustments/{id}`** `{ productId, godownId, batchId|null, direction, entered, qtyMilli, reason, movementId, performedBy, createdAt }`

### 2.5 Loading slips

**`loadingSlips/{id}`**
```ts
{
  slipNumber: 'LS-20261126-0007',      // generated server-side
  status: 'draft'|'submitted'|'finalized'|'rejected'|'cancelled',
  staffId, staffName,                   // snapshot
  customerName?, vehicleNumber?, remarks?,
  lines: [{
    productId, productName, tileCode, sizeLabel,   // snapshots
    godownId, godownName, batchId|null, batchCode?,
    entered: { qty: string, unit },
    unitsSnapshot: { primary, conversions, unitsVersion },
    qtyMilli                                          // primary-unit equivalent
  }],
  godownIds: string[],                  // for "filter by godown"
  totalQtyMilliByUnit?: {...},          // display helper
  createdAt, updatedAt, submittedAt?, dateKey,
  finalizedAt?, finalizedBy?, finalizedByName?, movementIds?: string[],
  rejectedAt?, rejectedBy?, rejectionReason?,
  cancelledAt?, cancelledBy?
}
```
Line count capped (proposed 50) to keep the finalize transaction within Firestore's 500-write limit (each line = 1 balance update + 1 movement).

### 2.6 Supporting collections

- **`uniqueKeys/{type}__{field}__{normalised}`** `{ type, field, docId }` — uniqueness reservations for master data (company/category name, size label, godown name and code). Implemented in Phase 4.
- **`productCodes/{companyId}__{tileCodeNorm}`** `{ productId }` — tile codes are unique **per company** (two manufacturers may use the same code). Created in the same transaction as the product (Phase 5).
- **Product units (as implemented in Phase 5):** `units = { primary, alternatives[], piecesPerBox (int), sqftPerBox (decimal string), precision{box,piece,sqft} }`. All conversions derive exactly from the box definition; `unitsVersion` increments on every change; changing `primary` is blocked while stock ≠ 0.
- **`batchCodes/{productId}__{batchCodeNorm}`** `{ batchId }` — per-product batch uniqueness.
- **`counters/slips_{YYYYMMDD}`** `{ next }` — incremented in a transaction to produce slip numbers. Contention is low (a few slips/minute).
- **`stats/global`** `{ productCount, activeStaffCount, totalStockMilliByUnit, pendingSlips }` and **`stats/godown_{id}`**, **`stats/category_{id}`** — updated inside the same transactions that change the underlying data, so the dashboard reads a handful of docs.
- **`dailyStats/{YYYY-MM-DD}`** `{ finalizedSlips, finalizedQtyMilli, movementsByType }` — for charts.
- **`auditLogs/{id}`** `{ action, actorId, actorName, targetType, targetId, before?, after?, at, ip?, userAgent? }` — append-only, written server-side.
- **`imports/{id}`** `{ fileName, status, totalRows, validRows, errorRows, createdBy, createdAt, summary }`
- **`settings/app`** `{ businessName, slipPrefix, maxSlipLines, defaultPrecision, ... }`

---

## 3. Firestore query & indexing strategy

### 3.1 The search problem (architectural issue #1)

Firestore has **no substring, case-insensitive, or full-text search**. The requirements ask for partial tile-code matching combined with several filters.

**Approach (Phase 7):**
1. On every product write, the server generates `searchTokens`: all prefixes (length ≥ 1, capped at 20 chars) of `tileCodeNorm`, of each word in `nameNorm`, company name, and size label. Example: tile code `AT-4521` → `a, at, at4, at45, …` (punctuation stripped variants included).
2. Query: `where('searchTokens', 'array-contains', term)` + equality filters (`companyId`, `categoryId`, `sizeId`, `status`) + `orderBy('tileCodeNorm')` + `limit(20)` + `startAfter(cursor)`.
3. "Partial" therefore means **prefix-of-any-word**, which covers how tile codes are actually typed. True infix/fuzzy search is out of scope for Firestore; the search module sits behind a `searchInventory()` service interface so Typesense/Algolia (Firebase extensions exist for both) can replace it later without UI changes.

### 3.2 Godown/batch filters (architectural issue #2)

A query may contain only **one** `array-contains`, and it is used by search. So "filter by godown" cannot be `stockGodownIds array-contains` at the same time.

**Approach:** two listing sources behind one service:
- No godown/batch filter → query **`products`** (one row per product, shows totals).
- Godown and/or batch filter → query **`stockBalances`** (one row per product×godown×batch, filter `godownId ==`, `batchId ==`, `qtyMilli > 0` optional). Product attributes are denormalized there, so the same search tokens and company/category/size filters work.

Denormalized product fields in `stockBalances` must be kept in sync when a product is edited: the product-update handler rewrites them in chunked batches (a product has few balance docs — godowns × batches — so this is small).

### 3.3 Planned composite indexes

`products` (all with `status ==`):
- `companyId, categoryId, sizeId` equality combos (each subset) + `orderBy tileCodeNorm`
- `searchTokens array-contains` + the same equality subsets + `orderBy tileCodeNorm`
- `lowStock == true` + `orderBy tileCodeNorm`

`stockBalances`:
- `godownId ==` (+ `companyId`/`categoryId`/`sizeId` subsets) + `orderBy tileCodeNorm`
- `searchTokens array-contains` + `godownId ==` + `orderBy tileCodeNorm`
- `productId ==` + `orderBy godownId` (product detail page)

`loadingSlips`:
- `staffId ==, orderBy createdAt desc` (My slips)
- `status ==, orderBy createdAt desc`
- `status ==, dateKey ==, orderBy createdAt desc`
- `staffId ==, status ==, orderBy createdAt desc`
- `godownIds array-contains, status ==, orderBy createdAt desc`

`stockMovements`:
- `productId ==, orderBy createdAt desc`
- `godownId ==, orderBy createdAt desc`
- `type ==, orderBy createdAt desc`
- `performedBy ==, orderBy createdAt desc`
- `dateKey` range + `orderBy createdAt` (date filter)

Indexes are declared in `firestore.indexes.json` and deployed with the CLI. Every equality-filter subset needs its own index; with 3 optional equality filters that's 8 combinations × 2 (with/without search) for `products`. That is acceptable (Firestore allows 200 composite indexes) and will be generated, not hand-written.

### 3.4 Pagination

Cursor-based only: `limit(20)` + `startAfter(lastDocSnapshot)` via TanStack `useInfiniteQuery`. The query key contains the normalized filter object, so changing filters resets pages; stale responses are discarded by key. List queries use `select`-style projections via the read model (`primaryImageUrl` instead of the `images` array).

---

## 4. Authentication & permission strategy

1. **Login:** client `signInWithEmailAndPassword` → `POST /api/auth/session` with the ID token → server verifies (`verifyIdToken`, requires `auth_time` < 5 min), checks `users/{uid}.active`, sets httpOnly `__session` cookie (`createSessionCookie`, 5 days, `Secure`, `SameSite=Lax`). `__session` is the cookie name Firebase Hosting/App Hosting forwards.
2. **Proxy (`proxy.ts`):** only checks *whether* the cookie exists and redirects to `/login`. No authorization decisions there (per Next.js 16 guidance).
3. **Data Access Layer (`backend/auth/dal.ts`, `server-only`):** `requireUser()` / `requireAdmin()` verify the session cookie (`verifySessionCookie(cookie, true)` → checks revocation) and the claim, used by every admin/staff layout and every Route Handler.
4. **Route Handlers:** each handler calls `requireAdmin()`/`requireUser()` itself, validates input with Zod, and never trusts client-sent roles, user IDs, balances or conversion factors — they are re-read inside the transaction.
5. **Staff creation (Phase 8):** admin-only handler uses `auth.createUser` + `setCustomUserClaims` + `users/{uid}` doc. No public sign-up (disable in Firebase console).
6. **Security Rules (Phase 3):**
   - Default deny.
   - `isAdmin()` = `request.auth.token.role == 'admin'`; `isStaff()` = role in `['admin','staff']`.
   - Master data, products, stockBalances: read if `isStaff()`; **write: false** (server only).
   - `loadingSlips`: admin reads all; staff reads where `resource.data.staffId == request.auth.uid`; **write: false**.
   - `stockMovements`, `auditLogs`, `stats`, `counters`: admin read; write false.
   - `users/{uid}`: self read; admin read; write false.
   - Reads also require an active `users/{uid}` profile whose role matches the claim (immediate deactivation; one extra read per request).
   - Storage `products/{productId}/{fileName}`: read if member (claim); write if admin, JPEG/PNG/WebP, ≤ 5 MB, safe file name.
   - Implemented in Phase 3; permission matrix in `shared/permissions.ts`, Route Handler guard `withAuth()` in `backend/http/guard.ts`.
   - Tested with `@firebase/rules-unit-testing` against the emulator.
7. **App Check:** reCAPTCHA Enterprise provider on the web client; enforced for Firestore/Storage once rolled out; Route Handlers verify the `X-Firebase-AppCheck` header with `getAppCheck().verifyToken()`.
8. **CSRF:** mutating Route Handlers require `Content-Type: application/json` and check `Origin` against the app host; session cookie is `SameSite=Lax`.

---

## 5. Loading slip & stock-deduction workflow

```
 staff                                      admin
 ─────                                      ─────
 draft ──submit──► submitted ──finalize──► finalized   (stock deducted here ONLY)
   │                   │ └────reject────► rejected
   └──cancel──► cancelled  ◄──cancel (staff, while submitted?)──┘
```

- **Create / save draft / edit draft / submit / cancel** — `POST/PATCH /api/loading-slips`. Server loads product + godown + batch, snapshots names and the product's current `units`, converts the entered quantity to `qtyMilli`, assigns the slip number on first save. Submitting **does not read or touch stock** beyond an informational availability check.
- **Finalize** — `POST /api/loading-slips/{id}/finalize`, one Firestore transaction:
  1. `requireAdmin()` (verified session, active user, admin claim).
  2. `tx.get(slip)`; abort unless `status == 'submitted'` → makes duplicate finalization impossible (a second concurrent finalize sees `finalized` on retry).
  3. Aggregate lines by balance key (two lines for the same product/godown/batch are summed before checking).
  4. `tx.get` every balance doc (all reads before writes).
  5. Validate each line's `unitsSnapshot` is still internally consistent; compute requirement in `qtyMilli`.
  6. If any balance `< required` → abort the transaction and return `409` with **every** short line (product, godown, batch, available, required). Nothing is written.
  7. For each balance: `tx.update(qtyMilli - required)`; `tx.set` a `stockMovements` doc with before/after balances.
  8. Update product totals (`totalStockMilli`, `lowStock`), `stats/*`, `dailyStats/{today}`.
  9. `tx.update(slip, { status:'finalized', finalizedBy, finalizedAt, movementIds })`.
  10. `tx.set(auditLogs/…)`.
- **Reject** — admin, `submitted → rejected` with reason; no stock effect.
- **Corrections after finalization** — finalized slips are immutable. A **reversal** creates `REVERSAL` movements (adds stock back) referencing the original slip and marks the slip `reversedBy` (new field) without changing its lines; staff then submits a new corrected slip.
- **Nothing is time-triggered.** No scheduler touches slips or stock.

---

## 6. Quantity & unit-conversion model (Phase 6, designed now)

- Storage: `qtyMilli` integer in the product's **primary** unit (×1000).
- Conversion factors: "units of X per 1 primary unit", stored as decimals with ≤ 4 dp. Conversions are done with integer math on scaled values (BigInt where needed), rounding **half-up to milli** with a rule that an entry which cannot be represented exactly at the configured precision is rejected rather than silently rounded.
- Entered quantity is kept as a decimal **string** (`"2.5"`) plus unit, never a float.
- Snapshots: every slip line, movement, transfer and adjustment stores the `unitsSnapshot` used. Editing a product's conversions increments `unitsVersion` and never rewrites history.
- Changing the **primary unit** of a product that already has stock is blocked (would reinterpret every balance); admin must zero stock first or use a guided migration (future).

---

## 7. Architectural risks & issues found

| # | Issue | Impact | Plan |
|---|---|---|---|
| 1 | Firestore can't do substring / fuzzy search | "Partial tile-code match" | Prefix tokens (3.1); pluggable search service for Typesense/Algolia later. |
| 2 | One `array-contains` per query | Search + godown filter conflict | Query `stockBalances` read model when godown/batch is filtered (3.2). |
| 3 | 500 writes per transaction | Very large slips | Cap lines per slip (configurable, default 50). |
| 4 | Composite-index explosion | Many filter combos | Generated `firestore.indexes.json`; fixed sort (tile code). Arbitrary sort columns are not offered. |
| 5 | Custom claims propagate on token refresh only | Role change/deactivation lag | Server checks `active` + revocation on every privileged call; force token refresh on role change. |
| 6 | Hot document contention on `stats/global` | Many concurrent finalizations | Fine at this business's volume (< 1 write/s). If needed, shard counters. |
| 7 | Excel library | No dependency chosen yet | `exceljs` (actively maintained). The npm `xlsx` package is outdated with known advisories. Decide in Phase 13. |
| 8 | Charts library | Needed for dashboard | `recharts` proposed for Phase 12. |
| 9 | `@grpc/grpc-js` audit warnings | Pulled in by the Firebase JS SDK | Advisories concern gRPC *server* behaviour, not used here; `npm audit fix --force` would downgrade Firebase to v9, so not applied. Re-check on each Firebase upgrade. |
| 10 | Offline "read-only" | Firestore SDK would queue writes offline | Client never writes to Firestore (all writes via API), so nothing can queue. API mutations are disabled in UI when `navigator.onLine` is false and fail loudly otherwise. |
| 11 | Next.js 16 Cache Components | Session reads must sit behind `<Suspense>` | Auth UI streams; DAL uses `use cache: private` where appropriate. Data from Firestore client SDK is fetched client-side with TanStack Query. |
| 12 | Rules tests need the Firebase Emulator (Java 11+) and Firebase CLI | Phase 3 testing | `firebase-tools` added as a dev dependency in Phase 2/3; Java required on the machine. |

---

## 8. Implementation plan

The 15 phases from the brief, unchanged in order. Each phase ends with typecheck, lint, tests, build, a report, and a stop for approval. See `docs/PROGRESS.md` for status.

What each phase needs from you (the owner):
- **Phase 2:** a Firebase project (Blaze plan for App Hosting/Functions), Auth email/password enabled, Firestore (Native, region e.g. `asia-south1`) and Storage created, web app config values, and a service-account key for **local development only**.
- **Phase 3:** Java 11+ installed for the emulator.
- **Phase 5:** Storage bucket CORS (handled by CLI).
