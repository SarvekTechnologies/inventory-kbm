import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { deleteObject, getBytes, ref, uploadBytes, type FirebaseStorage } from "firebase/storage";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

const [host, port] = process.env.FIREBASE_STORAGE_EMULATOR_HOST!.split(":") as [string, string];

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-kbm",
    storage: { rules: readFileSync("backend/firebase/storage.rules", "utf8"), host, port: Number(port) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const EXISTING = "products/p1/existing.png";

beforeEach(async () => {
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadBytes(ref(ctx.storage(), EXISTING), PNG, { contentType: "image/png" });
  });
});

const admin = (): FirebaseStorage => env.authenticatedContext("admin", { role: "admin" }).storage();
const staff = (): FirebaseStorage => env.authenticatedContext("staff", { role: "staff" }).storage();
const noRole = (): FirebaseStorage => env.authenticatedContext("x", {}).storage();
const anon = (): FirebaseStorage => env.unauthenticatedContext().storage();

describe.skip("product images (Cloud Storage disabled)", () => {
  it("members can read; anonymous and role-less users cannot", async () => {
    await assertSucceeds(getBytes(ref(staff(), EXISTING)));
    await assertSucceeds(getBytes(ref(admin(), EXISTING)));
    await assertFails(getBytes(ref(anon(), EXISTING)));
    await assertFails(getBytes(ref(noRole(), EXISTING)));
  });

  it("admin can upload JPEG, PNG and WebP images", async () => {
    for (const [name, type] of [
      ["a.jpg", "image/jpeg"],
      ["b.png", "image/png"],
      ["c.webp", "image/webp"],
    ] as const) {
      await assertSucceeds(uploadBytes(ref(admin(), `products/p1/${name}`), PNG, { contentType: type }));
    }
  });

  it("staff cannot upload or delete", async () => {
    await assertFails(uploadBytes(ref(staff(), "products/p1/x.png"), PNG, { contentType: "image/png" }));
    await assertFails(deleteObject(ref(staff(), EXISTING)));
  });

  it("rejects non-image and SVG uploads", async () => {
    await assertFails(uploadBytes(ref(admin(), "products/p1/x.pdf"), PNG, { contentType: "application/pdf" }));
    await assertFails(uploadBytes(ref(admin(), "products/p1/x.svg"), PNG, { contentType: "image/svg+xml" }));
  });

  it("rejects files over 5 MB and empty files", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    await assertFails(uploadBytes(ref(admin(), "products/p1/big.png"), big, { contentType: "image/png" }));
    await assertFails(uploadBytes(ref(admin(), "products/p1/empty.png"), new Uint8Array(0), { contentType: "image/png" }));
  });

  it("rejects unsafe file names", async () => {
    await assertFails(uploadBytes(ref(admin(), "products/p1/bad name!.png"), PNG, { contentType: "image/png" }));
  });

  it("admin can delete", async () => {
    await assertSucceeds(deleteObject(ref(admin(), EXISTING)));
  });

  it("nothing outside products/ is accessible", async () => {
    await assertFails(uploadBytes(ref(admin(), "other/x.png"), PNG, { contentType: "image/png" }));
    await assertFails(uploadBytes(ref(admin(), "products/x.png"), PNG, { contentType: "image/png" }));
    await assertFails(getBytes(ref(admin(), "other/x.png")));
  });
});
