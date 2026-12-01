import { readFileSync } from "node:fs";
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import {
  doc,
  getDocs,
  setDoc,
  type DocumentData,
  type Firestore,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from "firebase/firestore";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSearchTokens } from "@/shared/search-tokens";
import { EMPTY_FILTERS, type InventoryFilters } from "@/shared/inventory";
import { balanceId } from "@/shared/stock";
import { inventoryQuery } from "./inventory";

/**
 * Runs the real inventory queries through the browser SDK against the
 * emulator WITH security rules, as an active staff member.
 */
const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(":") as [string, string];
let env: RulesTestEnvironment;
let staffDb: Firestore;

const companies = ["atom", "florex"];
const sizes = ["s2x2", "s12x18"];

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-kbm",
    firestore: { rules: readFileSync("backend/firebase/firestore.rules", "utf8"), host, port: Number(port) },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(db, "users", "staff1"), { role: "staff", active: true });
    // 45 products: alternating companies/sizes; 3 inactive.
    for (let i = 0; i < 45; i++) {
      const id = `p${String(i).padStart(2, "0")}`;
      const tileCode = `AT-${1000 + i}`;
      const companyId = companies[i % 2]!;
      const sizeId = sizes[Math.floor(i / 2) % 2]!;
      const name = i % 5 === 0 ? `Marble Glossy ${i}` : `Plain Matt ${i}`;
      const tokens = buildSearchTokens({ tileCode, name, companyName: companyId, sizeLabel: sizeId });
      const base = { name, tileCode, tileCodeNorm: tileCode.toLowerCase(), companyId, categoryId: "floor", sizeId, searchTokens: tokens };
      await setDoc(doc(db, "products", id), { ...base, status: i >= 42 ? "inactive" : "active", totalStockMilli: 0 });
      // Stock in godown g1 for even products, unbatched; odd ones in batch b1.
      const batchId = i % 2 ? "b1" : null;
      await setDoc(doc(db, "stockBalances", balanceId(id, "g1", batchId)), {
        ...base,
        productId: id,
        godownId: "g1",
        batchId,
        batchCodeNorm: batchId ? "b-1" : null,
        productStatus: i >= 42 ? "inactive" : "active",
        qtyMilli: i === 4 ? 0 : 1000,
        inStock: i !== 4,
      });
    }
  });
  staffDb = env.authenticatedContext("staff1", { role: "staff" }).firestore() as unknown as Firestore;
});

afterAll(async () => {
  await env?.cleanup();
});

async function allPages(filters: InventoryFilters) {
  const pages: string[][] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  for (let guard = 0; guard < 10; guard++) {
    const snap: QuerySnapshot<DocumentData> = await getDocs(inventoryQuery(staffDb, filters, cursor).query);
    pages.push(snap.docs.map((d) => d.id));
    if (snap.docs.length < 20) break;
    cursor = snap.docs[snap.docs.length - 1]!;
  }
  return pages;
}

describe("inventory pagination & filters (browser SDK, with rules)", () => {
  it("fetches 20, then the next 20, then the rest — no duplicates, sorted by tile code", async () => {
    const pages = await allPages(EMPTY_FILTERS);
    expect(pages.map((p) => p.length)).toEqual([20, 20, 2]); // 42 active products
    const ids = pages.flat();
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
  });

  it("combines search with company and size filters", async () => {
    const ids = (await allPages({ ...EMPTY_FILTERS, q: "marble", companyId: "atom" })).flat();
    // "Marble" every 5th product; atom = even index → 0,10,20,30,40
    expect(ids).toEqual(["p00", "p10", "p20", "p30", "p40"]);
    const sized = (await allPages({ ...EMPTY_FILTERS, companyId: "atom", sizeId: "s2x2" })).flat();
    expect(sized.every((id) => Number(id.slice(1)) % 2 === 0 && Math.floor(Number(id.slice(1)) / 2) % 2 === 0)).toBe(true);
  });

  it("matches partial tile codes with or without punctuation, case-insensitively", async () => {
    expect((await allPages({ ...EMPTY_FILTERS, q: "AT-101" })).flat()).toEqual([
      "p10", "p11", "p12", "p13", "p14", "p15", "p16", "p17", "p18", "p19",
    ]);
    expect((await allPages({ ...EMPTY_FILTERS, q: "at1041" })).flat()).toEqual(["p41"]);
  });

  it("godown and batch filters list only in-stock balance lines", async () => {
    const godown = (await allPages({ ...EMPTY_FILTERS, godownId: "g1" })).flat();
    expect(godown).toHaveLength(41); // 42 active minus the empty one (p04)
    expect(godown).not.toContain(balanceId("p04", "g1", null));
    const batch = (await allPages({ ...EMPTY_FILTERS, godownId: "g1", batch: "B-1" })).flat();
    expect(batch.every((id) => id.endsWith("__b1"))).toBe(true);
    expect(batch).toHaveLength(21);
  });

  it("inactive products are a separate list (the staff UI never requests it)", async () => {
    // Rules allow members to read products; filtering inactive is a UI rule.
    const ids = (await allPages({ ...EMPTY_FILTERS, status: "inactive" })).flat();
    expect(ids).toEqual(["p42", "p43", "p44"]);
  });

  it("a deactivated staff member can no longer query inventory", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, "users", "staff1"), { role: "staff", active: false });
    });
    const error = await getDocs(inventoryQuery(staffDb, EMPTY_FILTERS, null).query).catch((e: { code?: string }) => e);
    expect((error as { code?: string }).code).toBe("permission-denied");
  });
});
