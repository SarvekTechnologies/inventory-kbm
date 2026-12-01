# KBM Inventory

Inventory & warehouse management for a tile business: products, godowns, batches, loading slips and a stock ledger. Built with Next.js, TypeScript, Tailwind CSS, Motion and Firebase.

- Architecture & schema: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Phase status: [docs/PROGRESS.md](docs/PROGRESS.md)

## Requirements

- Node.js 22+
- A Firebase project (Phase 2)
- Java 11+ for the Firebase emulators (Phase 3)

## Setup

```bash
npm install
cp .env.example .env.local   # fill in Firebase values
npm run dev
```

## Connecting a real Firebase project

1. Firebase console → create a project (Blaze plan).
2. **Authentication** → Sign-in method → enable **Email/Password**. In Settings → User actions, turn **off** "Enable create (sign-up)" so only admins can create accounts.
3. **Firestore** → create database (Native mode, e.g. `asia-south1`).
4. **Storage** → create the default bucket (same region).
5. Project settings → Your apps → add a **Web app**; copy its config into `.env.local`.
6. Project settings → Service accounts → **Generate new private key** (local development only). Copy `client_email` and `private_key` into `.env.local`, then delete the JSON file.
7. Create the first administrator:

```bash
npx tsx --conditions=react-server backend/scripts/create-user.mts --email you@example.com --name "Your Name" --role admin
```

It prints a generated password once. Set `USER_PASSWORD` to choose your own.

8. Deploy the security rules:

```bash
npx firebase login
npx firebase use --add          # pick your project
npx firebase deploy --only firestore,storage   # rules + the 99 composite indexes
```

Index builds take a few minutes on a new project; queries that need an index fail until it is ready.

9. (Recommended for production) App Check: create a reCAPTCHA Enterprise key, register the web app under App Check, set `NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY` and `APP_CHECK_ENFORCE=true`, then enforce App Check for Firestore and Storage in the console.

## Deploying (Firebase App Hosting)

1. Fill in the `REPLACE_ME` values in [apphosting.yaml](apphosting.yaml) with the web-app config (these are public values).
2. Firebase console → **App Hosting** → create a backend connected to this GitHub repository (root directory `/`, live branch `main`). App Hosting builds with `npm run build` and runs `next start`.
3. The Admin SDK uses the backend's service account (Application Default Credentials) — do **not** add a private key. Grant that service account the *Firebase Authentication Admin*, *Cloud Datastore User*, *Storage Admin* and *Firebase App Check Admin* roles if the defaults don't already include them.
4. Add the App Hosting domain to Authentication → Settings → **Authorized domains**.
5. After the first rollout, sign in with the admin created in step 7 above.

Any Node 22+ host that runs `next build && next start` works too; set the same environment variables plus `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` as secrets.

## Local development with emulators (no cloud project needed)

```bash
npm run emulators                 # terminal 1: Auth/Firestore/Storage emulators + UI on :4000
npm run dev:emulator              # terminal 2: app wired to the emulators
node scripts/emulator-env.mjs npx tsx --conditions=react-server backend/scripts/create-user.mts --email admin@kbm.test --name "Test Admin" --role admin
```

Emulator test accounts are listed in `tests/fixtures/emulator-users.json`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:3000 |
| `npm run build` | Production build |
| `npm run typecheck` | Generate route types, then `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest) |
| `npm run test:integration` | Integration tests against Firebase emulators (needs Java) |
| `npm run emulators` | Start Firebase emulators (`demo-kbm`) |
| `npm run dev:emulator` | Dev server wired to the emulators |
| `npm run check` | typecheck + lint + test |

## Firebase agent skills (for Claude Code)

```bash
claude plugin marketplace add firebase/skills
claude plugin install firebase@firebase
```

## Security notes

- The browser never writes business data to Firestore; every write goes through server Route Handlers using the Admin SDK.
- Never commit `.env.local` or service-account JSON files (both are git-ignored).
