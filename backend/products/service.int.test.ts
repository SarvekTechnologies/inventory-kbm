import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminDb /* , adminStorage */ } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { createMasterRecord, updateMasterRecord } from "@/backend/master-data/service";
// import { productImagePaths, type ProductImage } from "@/shared/products";
import type { SessionUser } from "@/shared/roles";
import { DEFAULT_UNIT_CONFIG } from "@/shared/units";
import {
  createProduct,
  // deleteProductImage,
  // registerProductImage,
  // setPrimaryProductImage,
  updateProduct,
} from "./service";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const PROJECT = "demo-kbm";
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const admin: SessionUser = { uid: "admin-1", email: "a@test.local", displayName: "Admin One", role: "admin" };
// const WEBP = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "binary");

let refs: { atom: string; florex: string; floor: string; wall: string; s2x2: string; s12x18: string };

beforeEach(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  const [atom, florex, floor, wall, s2x2, s12x18] = await Promise.all([
    createMasterRecord("companies", { name: "Atom" }, admin),
    createMasterRecord("companies", { name: "Florex" }, admin),
    createMasterRecord("categories", { name: "Floor Tiles" }, admin),
    createMasterRecord("categories", { name: "Wall Tiles" }, admin),
    createMasterRecord("sizes", { label: "2x2", sortOrder: 1 }, admin),
    createMasterRecord("sizes", { label: "12x18", sortOrder: 2 }, admin),
  ]);
  refs = { atom: atom.id, florex: florex.id, floor: floor.id, wall: wall.id, s2x2: s2x2.id, s12x18: s12x18.id };
});

function input(overrides: Record<string, unknown> = {}) {
  return {
    name: "Statuario Glossy",
    tileCode: "AT-4521",
    companyId: refs.atom,
    categoryId: refs.floor,
    sizeId: refs.s2x2,
    description: "",
    units: DEFAULT_UNIT_CONFIG,
    minStock: "10",
    ...overrides,
  };
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect({ status: (error as ApiError).status, code: (error as ApiError).code }).toEqual({ status, code });
}

const product = async (id: string) => (await adminDb().collection("products").doc(id).get()).data()!;

describe("createProduct", () => {
  it("stores the product with denormalised names, units, stock read-model, tokens and audit", async () => {
    const { id } = await createProduct(input(), admin);
    const p = await product(id);
    expect(p).toMatchObject({
      name: "Statuario Glossy",
      tileCode: "AT-4521",
      tileCodeNorm: "at-4521",
      companyName: "Atom",
      categoryName: "Floor Tiles",
      sizeLabel: "2×2",
      units: DEFAULT_UNIT_CONFIG,
      unitsVersion: 1,
      minStock: "10",
      minStockMilli: 10_000,
      totalStockMilli: 0,
      lowStock: true,
      images: [],
      primaryImageUrl: null,
      status: "active",
      createdBy: "admin-1",
    });
    expect(p.searchTokens).toEqual(expect.arrayContaining(["at45", "4521", "statuario", "atom", "2x2"]));
    const audit = await adminDb().collection("auditLogs").where("targetId", "==", id).get();
    expect(audit.docs.map((d) => d.get("action"))).toEqual(["products.create"]);
  });

  it("tile codes are unique per company (case-insensitive) but may repeat across companies", async () => {
    await createProduct(input(), admin);
    await expectApiError(createProduct(input({ tileCode: "at-4521", name: "Other" }), admin), 409, "duplicate");
    await expect(createProduct(input({ companyId: refs.florex }), admin)).resolves.toHaveProperty("id");
  });

  it("rejects missing or inactive references", async () => {
    await expectApiError(createProduct(input({ companyId: "doesNotExist" }), admin), 400, "validation-error");
    await updateMasterRecord("categories", refs.wall, { status: "inactive" }, admin);
    await expectApiError(createProduct(input({ categoryId: refs.wall }), admin), 400, "validation-error");
  });

  it("validates units and quantities", async () => {
    await expectApiError(
      createProduct(input({ units: { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 0 } }), admin),
      400,
      "validation-error",
    );
    await expectApiError(createProduct(input({ minStock: "1.2345" }), admin), 400, "validation-error");
    await expectApiError(createProduct(input({ minStock: "-1" }), admin), 400, "validation-error");
  });

  it("different products keep their own conversions", async () => {
    const a = await createProduct(input({ units: { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 4, sqftPerBox: "16" } }), admin);
    const b = await createProduct(
      input({ tileCode: "B-1", units: { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 8, sqftPerBox: "12" } }),
      admin,
    );
    expect((await product(a.id)).units).toMatchObject({ piecesPerBox: 4, sqftPerBox: "16" });
    expect((await product(b.id)).units).toMatchObject({ piecesPerBox: 8, sqftPerBox: "12" });
  });
});

describe("updateProduct", () => {
  it("moves the tile-code reservation on code change and frees the old code", async () => {
    const { id } = await createProduct(input(), admin);
    await updateProduct(id, { tileCode: "AT-9999" }, admin);
    expect(await product(id)).toMatchObject({ tileCode: "AT-9999", tileCodeNorm: "at-9999" });
    await expect(createProduct(input({ name: "Reuse" }), admin)).resolves.toHaveProperty("id");
  });

  it("rejects moving onto another product's code", async () => {
    await createProduct(input(), admin);
    const { id } = await createProduct(input({ tileCode: "AT-1" }), admin);
    await expectApiError(updateProduct(id, { tileCode: "AT-4521" }, admin), 409, "duplicate");
  });

  it("changing company re-checks uniqueness and updates the company name", async () => {
    const { id } = await createProduct(input(), admin);
    await updateProduct(id, { companyId: refs.florex }, admin);
    expect(await product(id)).toMatchObject({ companyId: refs.florex, companyName: "Florex" });
  });

  it("bumps unitsVersion on conversion changes and audits the diff", async () => {
    const { id } = await createProduct(input(), admin);
    await updateProduct(id, { units: { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 6 } }, admin);
    const p = await product(id);
    expect(p.unitsVersion).toBe(2);
    expect(p.units.piecesPerBox).toBe(6);
    const audit = (await adminDb().collection("auditLogs").where("action", "==", "products.update").get()).docs[0]!;
    expect(Object.keys(audit.get("changes"))).toEqual(["units"]);
  });

  it("blocks changing the primary unit while stock exists", async () => {
    const { id } = await createProduct(input(), admin);
    await adminDb().collection("products").doc(id).update({ totalStockMilli: 5000 });
    await expectApiError(
      updateProduct(id, { units: { ...DEFAULT_UNIT_CONFIG, primary: "piece", alternatives: ["box"] } }, admin),
      409,
      "units-locked",
    );
    // Non-primary conversion edits are still allowed.
    await expect(updateProduct(id, { units: { ...DEFAULT_UNIT_CONFIG, sqftPerBox: "15.5" } }, admin)).resolves.toBeDefined();
  });

  it("recomputes low-stock from the threshold", async () => {
    const { id } = await createProduct(input({ minStock: "0" }), admin);
    expect((await product(id)).lowStock).toBe(false);
    await updateProduct(id, { minStock: "2.5" }, admin);
    expect(await product(id)).toMatchObject({ minStockMilli: 2500, lowStock: true });
  });

  it("deactivates/reactivates and ignores no-op updates", async () => {
    const { id } = await createProduct(input(), admin);
    await expect(updateProduct(id, { name: "Statuario Glossy" }, admin)).resolves.toEqual({ id, changed: [] });
    await updateProduct(id, { status: "inactive" }, admin);
    expect((await product(id)).status).toBe("inactive");
  });

  it("rejects client attempts to set system fields", async () => {
    const { id } = await createProduct(input(), admin);
    await expectApiError(updateProduct(id, { totalStockMilli: 999 }, admin), 400, "validation-error");
    await expectApiError(updateProduct(id, { images: [] }, admin), 400, "validation-error");
  });
});

describe("rename fan-out", () => {
  it("renaming a company, category or size updates products and their search tokens", async () => {
    const { id } = await createProduct(input(), admin);
    await updateMasterRecord("companies", refs.atom, { name: "Atomix" }, admin);
    await updateMasterRecord("categories", refs.floor, { name: "Floor" }, admin);
    await updateMasterRecord("sizes", refs.s2x2, { label: "24x24" }, admin);
    const p = await product(id);
    expect(p).toMatchObject({ companyName: "Atomix", categoryName: "Floor", sizeLabel: "24×24" });
    expect(p.searchTokens).toEqual(expect.arrayContaining(["atomix", "24x24"]));
    expect(p.searchTokens).not.toContain("2x2");
  });
});

// Cloud Storage disabled (Spark plan): image integration tests commented out.
// describe("images", () => {
//   async function upload(productId: string, imageId: string, contentType = "image/webp", data: Buffer = WEBP) {
//     const bucket = adminStorage().bucket();
//     const { path, thumbPath } = productImagePaths(productId, imageId);
//     await Promise.all([
//       bucket.file(path).save(data, { contentType }),
//       bucket.file(thumbPath).save(data, { contentType }),
//     ]);
//   }
//   const fileExists = async (p: string) => (await adminStorage().bucket().file(p).exists())[0];
//
//   it("registers verified uploads; first image becomes primary", async () => {
//     const { id } = await createProduct(input(), admin);
//     await upload(id, "img-00000001");
//     const image = await registerProductImage(id, { imageId: "img-00000001", width: 1600, height: 1200 }, admin);
//     expect(image).toMatchObject({ isPrimary: true, path: `products/${id}/img-00000001.webp` });
//     expect(image.url).toMatch(/^https?:\/\//);
//     const p = await product(id);
//     expect(p.images).toHaveLength(1);
//     expect(p.primaryImageUrl).toBe(image.url);
//     expect(p.primaryThumbUrl).toBe(image.thumbUrl);
//   });
//
//   it("refuses to register files that were never uploaded or are not images", async () => {
//     const { id } = await createProduct(input(), admin);
//     await expectApiError(registerProductImage(id, { imageId: "missing-0001", width: 10, height: 10 }, admin), 400, "validation-error");
//     await upload(id, "pdf-00000001", "application/pdf");
//     await expectApiError(registerProductImage(id, { imageId: "pdf-00000001", width: 10, height: 10 }, admin), 400, "validation-error");
//     await expectApiError(registerProductImage(id, { imageId: "../../x", width: 10, height: 10 }, admin), 400, "validation-error");
//   });
//
//   it("is idempotent per image id and caps the number of images", async () => {
//     const { id } = await createProduct(input(), admin);
//     for (let i = 0; i < 10; i++) {
//       const imageId = `img-0000000${i}`;
//       await upload(id, imageId);
//       await registerProductImage(id, { imageId, width: 10, height: 10 }, admin);
//     }
//     await registerProductImage(id, { imageId: "img-00000000", width: 10, height: 10 }, admin); // repeat → no-op
//     expect((await product(id)).images).toHaveLength(10);
//     await upload(id, "img-00000010");
//     await expectApiError(registerProductImage(id, { imageId: "img-00000010", width: 10, height: 10 }, admin), 409, "too-many-images");
//   });
//
//   it("sets the primary image and promotes another when the primary is deleted; files are removed", async () => {
//     const { id } = await createProduct(input(), admin);
//     for (const imageId of ["img-aaaaaaaa", "img-bbbbbbbb"]) {
//       await upload(id, imageId);
//       await registerProductImage(id, { imageId, width: 10, height: 10 }, admin);
//     }
//     await setPrimaryProductImage(id, "img-bbbbbbbb", admin);
//     let images = (await product(id)).images as ProductImage[];
//     expect(images.find((i) => i.isPrimary)?.id).toBe("img-bbbbbbbb");
//
//     await deleteProductImage(id, "img-bbbbbbbb", admin);
//     const p = await product(id);
//     images = p.images as ProductImage[];
//     expect(images.map((i) => i.id)).toEqual(["img-aaaaaaaa"]);
//     expect(images[0]!.isPrimary).toBe(true);
//     expect(p.primaryImageUrl).toBe(images[0]!.url);
//     const { path, thumbPath } = productImagePaths(id, "img-bbbbbbbb");
//     expect(await fileExists(path)).toBe(false);
//     expect(await fileExists(thumbPath)).toBe(false);
//
//     await deleteProductImage(id, "img-aaaaaaaa", admin);
//     expect(await product(id)).toMatchObject({ images: [], primaryImageUrl: null, primaryThumbUrl: null });
//   });
// });

describe("routes", () => {
  it("staff cannot create products (403, nothing written)", async () => {
    vi.resetModules();
    vi.doMock("@/backend/auth/session", async (orig) => ({
      ...(await orig<typeof import("@/backend/auth/session")>()),
      verifySession: async () => ({ uid: "s1", email: null, displayName: "Staff", role: "staff" }),
    }));
    const { POST } = await import("@/app/api/products/route");
    const res = await POST(
      new NextRequest("http://localhost:3000/api/products", {
        method: "POST",
        headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", cookie: "__session=x" },
        body: JSON.stringify(input()),
      }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(403);
    expect((await adminDb().collection("products").get()).size).toBe(0);
    vi.doUnmock("@/backend/auth/session");
  });
});
