/**
 * Docker-free database check: applies every migration and the seed to PGlite
 * (real PostgreSQL 17 compiled to WebAssembly), then runs the pgTAP test files
 * in supabase/tests/database against it.
 *
 *   npm run db:test
 *
 * The same test files also run unchanged with `supabase test db` once Docker
 * (local Supabase) is available.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite, type Results } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const root = path.resolve(import.meta.dirname, "..", "..", "..");
const read = (...p: string[]) => readFile(path.join(root, ...p), "utf8");

async function freshDatabase(withSeed: boolean): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pg_trgm } });
  // search_path like Supabase: extensions are reachable unqualified.
  await db.exec(`set search_path = public, extensions;`);
  await db.exec(await read("supabase", "tests", "pglite", "supabase-stubs.sql"));
  await db.exec(await read("supabase", "tests", "pglite", "pgtap-shim.sql"));
  const migrations = (await readdir(path.join(root, "supabase", "migrations"))).filter((f) => f.endsWith(".sql")).sort();
  for (const file of migrations) {
    try {
      await db.exec(await read("supabase", "migrations", file));
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`, { cause: error });
    }
  }
  if (withSeed) await db.exec(await read("supabase", "seed.sql"));
  return db;
}

function assertionLines(results: Results[]): string[] {
  const lines: string[] = [];
  for (const result of results) {
    for (const row of result.rows as Record<string, unknown>[]) {
      for (const value of Object.values(row)) {
        if (typeof value === "string" && /^(not )?ok - /.test(value)) lines.push(value);
      }
    }
  }
  return lines;
}

let failed = 0;
let passed = 0;

// 1) Migrations + seed apply cleanly on an empty database.
{
  const db = await freshDatabase(true);
  const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.companies");
  console.log(`✔ ${(await readdir(path.join(root, "supabase", "migrations"))).length} migrations and seed applied (${rows[0]?.n} seed companies)`);
  await db.close();
}

// 2) Test files, each on a fresh database (with seed, like `supabase test db`).
const testDir = path.join(root, "supabase", "tests", "database");
for (const file of (await readdir(testDir)).filter((f) => f.endsWith(".sql")).sort()) {
  const db = await freshDatabase(true);
  const sql = (await readFile(path.join(testDir, file), "utf8")).replace(
    /create extension if not exists pgtap[^;]*;/i,
    "-- pgtap provided by shim",
  );
  console.log(`\n# ${file}`);
  try {
    const lines = assertionLines(await db.exec(sql));
    for (const line of lines) {
      if (line.startsWith("not ok")) {
        failed++;
        console.log(`  ✘ ${line}`);
      } else {
        passed++;
      }
    }
    console.log(`  ${lines.filter((l) => l.startsWith("ok")).length}/${lines.length} passed`);
  } catch (error) {
    failed++;
    console.log(`  ✘ file aborted: ${(error as Error).message}`);
  }
  await db.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
