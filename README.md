# KBM Inventory

Tile inventory and loading slips for a tile business. Built with Next.js 16
and Supabase (PostgreSQL, Auth, Storage).

- **Admin:** manage companies, sizes, godowns and tiles; add stock one by one
  or from Excel/CSV; review and finalize loading slips; reports, stock
  history and staff logins.
- **Staff:** Inventory, Create slip, Upload slip (photo/PDF), My slips (last 2 days).
- Stock leaves a godown **only** when an admin finalizes a slip. The
  database deducts every line in one transaction, or nothing at all.

## Requirements

- Node.js 22.13+ and npm 11+
- A Supabase project. Docker is **not** needed for development or tests.

## Setup

```bash
npm install
cp .env.example .env.local     # fill in the three Supabase values
npx supabase login             # once per machine
npx supabase link --project-ref <your-project-ref>
npx supabase db push           # applies supabase/migrations (asks before applying)
npm run create-user -- --username admin --name "Admin" --role admin
npm run dev                    # http://localhost:3000
```

`create-user` takes the password from the `USER_PASSWORD` environment
variable, or prints a generated one once. You sign in with just the username
(stored as `admin@kbm.local`). An email address works too: `--email you@example.com`.

First steps after signing in as admin:

1. **Lists → Companies, Sizes, Godowns**: add your companies, tile sizes and godowns.
2. **Stock → Add products & stock**: type tile codes or upload an Excel/CSV file.
3. **People → Staff logins**: create a login for each staff member.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | TypeScript |
| `npm run lint` | ESLint (including folder-boundary rules) |
| `npm test` | Unit tests (Vitest) |
| `npm run db:test` | Database tests: every migration plus pgTAP tests, run in PGlite (no Docker) |
| `npm run check` | All of the above |
| `npm run create-user -- …` | Create or update a login (admin bootstrap / recovery) |

## Database changes

Migrations live in `supabase/migrations/` and are only ever **added**, never
edited after being pushed. To change the schema:

1. Add a new file `supabase/migrations/<timestamp>_<name>.sql`.
2. Add tests in `supabase/tests/database/` and run `npm run db:test`.
3. Preview with `npx supabase db push --dry-run`, then push.
4. Regenerate types: `npx supabase gen types typescript --linked --schema public > shared/database.types.ts`.

Never run `supabase db reset` against the cloud project.

## Code layout

```
app/        Routes only (thin files)
frontend/   UI: components, TanStack Query hooks (frontend/queries), browser helpers
backend/    Server only: auth (DAL), API guard, Supabase server/admin clients, staff service
shared/     Pure TypeScript used by both: validation, upload parsing, slip rules, DB types
supabase/   Migrations, seed (local only), database tests
```

## Security

- Every table has Row Level Security. Staff can read the catalogue, stock
  and their own slips from the last 2 days. Only admins change master data
  and products.
- Stock changes only through `security definer` database functions
  (`receive_stock`, `adjust_stock`, `transfer_stock`, `import_products`,
  `finalize_slip`, `reverse_slip`). They check the role, lock rows in a fixed
  order and write the ledger.
- Slips carry a `version`. Finalize locks the slip and refuses a second
  finalize, so double-clicks and two admins can't deduct twice.
- `SUPABASE_SECRET_KEY` is used only on the server (staff management, the
  create-user script). It is never sent to the browser. Never commit `.env.local`.
- Self sign-up is disabled. Only admins create logins.

See [docs/SUPABASE_SCHEMA_PLAN.md](docs/SUPABASE_SCHEMA_PLAN.md) for the data
model and [docs/SUPABASE_PROGRESS.md](docs/SUPABASE_PROGRESS.md) for the
change log.
