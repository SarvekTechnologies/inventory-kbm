import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(":") as [string, string];

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-kbm",
    firestore: { rules: readFileSync("backend/firebase/firestore.rules", "utf8"), host, port: Number(port) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

/** Profiles keyed by uid. */
const PROFILES = {
  admin: { role: "admin", active: true },
  staff: { role: "staff", active: true },
  staff2: { role: "staff", active: true },
  inactiveStaff: { role: "staff", active: false },
  inactiveAdmin: { role: "admin", active: false },
  mismatch: { role: "staff", active: true }, // claim will say admin
} as const;

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [uid, p] of Object.entries(PROFILES)) {
      await setDoc(doc(db, "users", uid), { uid, displayName: uid, ...p });
    }
    for (const c of ["companies", "categories", "sizes", "godowns", "batches", "products", "stockBalances", "settings"]) {
      await setDoc(doc(db, c, "x1"), { name: "seed" });
    }
    for (const c of ["stockMovements", "stockReceipts", "transfers", "adjustments", "auditLogs", "stats", "dailyStats", "imports", "counters", "productCodes", "batchCodes", "uniqueKeys", "unknownCollection"]) {
      await setDoc(doc(db, c, "x1"), { v: 1 });
    }
    await setDoc(doc(db, "loadingSlips", "s-staff"), { staffId: "staff", status: "submitted" });
    await setDoc(doc(db, "loadingSlips", "s-staff2"), { staffId: "staff2", status: "submitted" });
  });
});

function as(uid: string, claims: Record<string, unknown>): Firestore {
  // Compat instance; modular functions unwrap it (documented usage).
  return env.authenticatedContext(uid, claims).firestore() as unknown as Firestore;
}
const admin = () => as("admin", { role: "admin" });
const staff = () => as("staff", { role: "staff" });
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore;

const MEMBER_READABLE = ["companies", "categories", "sizes", "godowns", "batches", "products", "stockBalances", "settings"];
const ADMIN_READABLE = ["stockMovements", "stockReceipts", "transfers", "adjustments", "auditLogs", "stats", "dailyStats", "imports"];
const SERVER_ONLY = ["counters", "productCodes", "batchCodes", "uniqueKeys", "unknownCollection"];

describe("master data & inventory", () => {
  it.each(MEMBER_READABLE)("active staff and admin can read %s", async (c) => {
    await assertSucceeds(getDoc(doc(staff(), c, "x1")));
    await assertSucceeds(getDocs(collection(admin(), c)));
  });

  it.each(MEMBER_READABLE)("unauthenticated users cannot read %s", async (c) => {
    await assertFails(getDoc(doc(anon(), c, "x1")));
  });

  it.each(MEMBER_READABLE)("nobody can write %s from the client — not even admin", async (c) => {
    await assertFails(setDoc(doc(staff(), c, "new"), { name: "x" }));
    await assertFails(setDoc(doc(admin(), c, "new"), { name: "x" }));
    await assertFails(updateDoc(doc(admin(), c, "x1"), { name: "changed" }));
    await assertFails(deleteDoc(doc(admin(), c, "x1")));
  });

  it("staff cannot change a stock balance", async () => {
    await assertFails(updateDoc(doc(staff(), "stockBalances", "x1"), { qtyMilli: 999999 }));
  });
});

describe("account state", () => {
  it("a deactivated profile loses read access immediately", async () => {
    await assertFails(getDoc(doc(as("inactiveStaff", { role: "staff" }), "products", "x1")));
    await assertFails(getDoc(doc(as("inactiveAdmin", { role: "admin" }), "auditLogs", "x1")));
  });

  it("a token without a role claim is denied", async () => {
    await assertFails(getDoc(doc(as("staff", {}), "products", "x1")));
  });

  it("an unknown role claim is denied", async () => {
    await assertFails(getDoc(doc(as("staff", { role: "superuser" }), "products", "x1")));
  });

  it("a claim without a profile document is denied", async () => {
    await assertFails(getDoc(doc(as("ghost", { role: "admin" }), "products", "x1")));
  });

  it("a claim that disagrees with the profile role is denied", async () => {
    await assertFails(getDoc(doc(as("mismatch", { role: "admin" }), "auditLogs", "x1")));
    await assertFails(getDoc(doc(as("mismatch", { role: "admin" }), "products", "x1")));
  });
});

describe("users", () => {
  it("users can read their own profile, even when deactivated", async () => {
    await assertSucceeds(getDoc(doc(staff(), "users", "staff")));
    await assertSucceeds(getDoc(doc(as("inactiveStaff", { role: "staff" }), "users", "inactiveStaff")));
  });

  it("staff cannot read other profiles or list users", async () => {
    await assertFails(getDoc(doc(staff(), "users", "admin")));
    await assertFails(getDocs(collection(staff(), "users")));
  });

  it("admin can list users", async () => {
    await assertSucceeds(getDocs(collection(admin(), "users")));
  });

  it("nobody can edit a profile from the client (no self-promotion)", async () => {
    await assertFails(updateDoc(doc(staff(), "users", "staff"), { role: "admin" }));
    await assertFails(updateDoc(doc(admin(), "users", "staff"), { active: false }));
  });
});

describe("loading slips", () => {
  it("staff can read their own slip but not another staff member's", async () => {
    await assertSucceeds(getDoc(doc(staff(), "loadingSlips", "s-staff")));
    await assertFails(getDoc(doc(staff(), "loadingSlips", "s-staff2")));
  });

  it("staff list queries must be scoped to themselves", async () => {
    await assertSucceeds(getDocs(query(collection(staff(), "loadingSlips"), where("staffId", "==", "staff"))));
    await assertFails(getDocs(query(collection(staff(), "loadingSlips"), where("staffId", "==", "staff2"))));
    await assertFails(getDocs(collection(staff(), "loadingSlips")));
  });

  it("admin can read all slips", async () => {
    await assertSucceeds(getDocs(collection(admin(), "loadingSlips")));
  });

  it("slips cannot be created, finalized or deleted from the client", async () => {
    await assertFails(setDoc(doc(staff(), "loadingSlips", "new"), { staffId: "staff", status: "draft" }));
    await assertFails(updateDoc(doc(staff(), "loadingSlips", "s-staff"), { status: "finalized" }));
    await assertFails(updateDoc(doc(admin(), "loadingSlips", "s-staff"), { status: "finalized" }));
    await assertFails(deleteDoc(doc(staff(), "loadingSlips", "s-staff")));
  });
});

describe("admin-only data", () => {
  it.each(ADMIN_READABLE)("admin can read %s; staff cannot", async (c) => {
    await assertSucceeds(getDocs(collection(admin(), c)));
    await assertFails(getDoc(doc(staff(), c, "x1")));
  });

  it.each(ADMIN_READABLE)("%s cannot be written from the client", async (c) => {
    await assertFails(setDoc(doc(admin(), c, "new"), { v: 1 }));
  });

  it.each(SERVER_ONLY)("%s is server-only (admin cannot read or write)", async (c) => {
    await assertFails(getDoc(doc(admin(), c, "x1")));
    await assertFails(setDoc(doc(admin(), c, "new"), { v: 1 }));
  });
});
