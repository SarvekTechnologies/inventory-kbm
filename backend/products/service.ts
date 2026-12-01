import "server-only";
import {
  FieldValue,
  type DocumentReference,
  type DocumentSnapshot,
  type Transaction,
} from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { adminDb /* , adminStorage */ } from "@/backend/firebase/admin";
// import { firebaseDownloadUrl } from "@/backend/firebase/storage-url";
import { refreshBalancesForProduct } from "@/backend/stock/denormalize";
import { ApiError } from "@/backend/http/guard";
import { normalizeText } from "@/shared/normalize";
import {
  // MAX_PRODUCT_IMAGES,
  // productImagePaths,
  productInput,
  productUpdateSchema,
  // registerImageSchema,
  // type ProductImage,
} from "@/shared/products";
import type { SessionUser } from "@/shared/roles";
import { buildSearchTokens } from "@/shared/search-tokens";
import { decimalToMilli, type UnitConfig } from "@/shared/units";

/**
 * Product writes. Every write is a single Firestore transaction with an
 * audit entry. Tile codes are unique per company via
 * productCodes/{companyId}__{normalisedCode} reservations.
 */

// const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function codeKeyRef(companyId: string, tileCode: string): DocumentReference {
  return adminDb()
    .collection("productCodes")
    .doc(`${companyId}__${encodeURIComponent(normalizeText(tileCode))}`);
}

function invalid(message: string): ApiError {
  return new ApiError(400, "validation-error", message);
}

function firstIssue(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid input.";
  return issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message;
}

interface RefNames {
  companyName: string;
  categoryName: string;
  sizeLabel: string;
}

/** Reads company/category/size; each must exist, and must be active when newly selected. */
async function readReferences(
  tx: Transaction,
  ids: { companyId: string; categoryId: string; sizeId: string },
  mustBeActive: { companyId: boolean; categoryId: boolean; sizeId: boolean },
): Promise<RefNames> {
  const db = adminDb();
  const [company, category, size] = await tx.getAll(
    db.collection("companies").doc(ids.companyId),
    db.collection("categories").doc(ids.categoryId),
    db.collection("sizes").doc(ids.sizeId),
  );
  const check = (snap: DocumentSnapshot | undefined, label: string, active: boolean) => {
    if (!snap?.exists) throw invalid(`The selected ${label} no longer exists.`);
    if (active && snap.get("status") !== "active") throw invalid(`The selected ${label} is inactive.`);
  };
  check(company, "company", mustBeActive.companyId);
  check(category, "category", mustBeActive.categoryId);
  check(size, "size", mustBeActive.sizeId);
  return {
    companyName: String(company!.get("name")),
    categoryName: String(category!.get("name")),
    sizeLabel: String(size!.get("label")),
  };
}

function derived(fields: { name: string; tileCode: string; minStock: string } & RefNames, totalStockMilli: number) {
  const minStockMilli = decimalToMilli(fields.minStock);
  return {
    nameNorm: normalizeText(fields.name),
    tileCodeNorm: normalizeText(fields.tileCode),
    minStockMilli,
    lowStock: minStockMilli > 0 && totalStockMilli <= minStockMilli,
    searchTokens: buildSearchTokens(fields),
  };
}

// ── Create ───────────────────────────────────────────────────────────────

export async function createProduct(raw: unknown, actor: SessionUser): Promise<{ id: string }> {
  const parsed = productInput.safeParse(raw);
  if (!parsed.success) throw invalid(firstIssue(parsed.error));
  const input = parsed.data;
  const db = adminDb();
  const ref = db.collection("products").doc();
  const keyRef = codeKeyRef(input.companyId, input.tileCode);

  await db.runTransaction(async (tx) => {
    const names = await readReferences(tx, input, { companyId: true, categoryId: true, sizeId: true });
    if ((await tx.get(keyRef)).exists) {
      throw new ApiError(409, "duplicate", `${names.companyName} already has a product with tile code "${input.tileCode}".`);
    }

    tx.create(ref, {
      ...input,
      ...names,
      ...derived({ ...input, ...names }, 0),
      unitsVersion: 1,
      images: [],
      primaryImageUrl: null,
      primaryThumbUrl: null,
      totalStockMilli: 0,
      stockGodownIds: [],
      status: "active",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: actor.uid,
      updatedBy: actor.uid,
    });
    tx.create(keyRef, { productId: ref.id });
    await writeAuditLog(
      {
        action: "products.create",
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: "products",
        targetId: ref.id,
        meta: { name: input.name, tileCode: input.tileCode, company: names.companyName },
      },
      tx,
    );
  });

  return { id: ref.id };
}

// ── Update ───────────────────────────────────────────────────────────────

const SCALAR_FIELDS = ["name", "tileCode", "companyId", "categoryId", "sizeId", "description", "minStock", "status"] as const;

export async function updateProduct(
  id: string,
  raw: unknown,
  actor: SessionUser,
): Promise<{ id: string; changed: string[] }> {
  const parsed = productUpdateSchema.safeParse(raw);
  if (!parsed.success) throw invalid(firstIssue(parsed.error));
  const patch = parsed.data;
  const db = adminDb();
  const ref = db.collection("products").doc(id);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ApiError(404, "not-found", "This product no longer exists.");
    const cur = snap.data()!;

    const changes: Record<string, { from: string | number | boolean | null; to: string | number | boolean | null }> = {};
    for (const f of SCALAR_FIELDS) {
      if (patch[f] !== undefined && patch[f] !== cur[f]) changes[f] = { from: cur[f] ?? null, to: patch[f] };
    }
    const unitsChanged = patch.units !== undefined && JSON.stringify(patch.units) !== JSON.stringify(cur.units);
    if (unitsChanged) changes.units = { from: JSON.stringify(cur.units), to: JSON.stringify(patch.units) };
    if (Object.keys(changes).length === 0) return { id, changed: [] };

    const next = {
      name: patch.name ?? cur.name,
      tileCode: patch.tileCode ?? cur.tileCode,
      companyId: patch.companyId ?? cur.companyId,
      categoryId: patch.categoryId ?? cur.categoryId,
      sizeId: patch.sizeId ?? cur.sizeId,
      minStock: patch.minStock ?? cur.minStock,
    };

    // Primary-unit changes would reinterpret every stored balance.
    if (unitsChanged && (patch.units as UnitConfig).primary !== cur.units.primary && cur.totalStockMilli !== 0) {
      throw new ApiError(
        409,
        "units-locked",
        "The primary unit can't be changed while this product has stock. Bring stock to zero first.",
      );
    }

    // Reads first (transactions require all reads before writes).
    const names = await readReferences(tx, next, {
      companyId: "companyId" in changes,
      categoryId: "categoryId" in changes,
      sizeId: "sizeId" in changes,
    });
    const oldKey = codeKeyRef(cur.companyId, cur.tileCode);
    const newKey = codeKeyRef(next.companyId, next.tileCode);
    const keyMoves = oldKey.path !== newKey.path;
    if (keyMoves) {
      const taken = await tx.get(newKey);
      if (taken.exists && taken.get("productId") !== id) {
        throw new ApiError(409, "duplicate", `${names.companyName} already has a product with tile code "${next.tileCode}".`);
      }
    }

    tx.update(ref, {
      ...Object.fromEntries(Object.keys(changes).filter((k) => k !== "units").map((k) => [k, changes[k]!.to])),
      ...(unitsChanged ? { units: patch.units, unitsVersion: FieldValue.increment(1) } : {}),
      ...names,
      ...derived({ ...next, ...names }, cur.totalStockMilli ?? 0),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
    });
    if (keyMoves) {
      tx.delete(oldKey);
      tx.create(newKey, { productId: id });
    }
    // Keep the dashboard's stock-by-category read model right when stock moves category.
    const stockNow = Number(cur.totalStockMilli ?? 0);
    if ("categoryId" in changes && stockNow !== 0) {
      const unit = (cur.units as UnitConfig).primary;
      tx.set(
        adminDb().collection("stats").doc("stock"),
        {
          byCategory: {
            [String(cur.categoryId)]: { [unit]: FieldValue.increment(-stockNow) },
            [String(next.categoryId)]: { [unit]: FieldValue.increment(stockNow) },
          },
        },
        { merge: true },
      );
    }

    const statusOnly = Object.keys(changes).length === 1 && "status" in changes;
    await writeAuditLog(
      {
        action: statusOnly ? `products.${changes.status!.to === "active" ? "reactivate" : "deactivate"}` : "products.update",
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: "products",
        targetId: id,
        changes,
      },
      tx,
    );
    return { id, changed: Object.keys(changes) };
  });

  // Stock balances carry copies of product fields (Phase 6).
  if (result.changed.some((f) => BALANCE_FIELDS.has(f))) await refreshBalancesForProduct(id);
  return result;
}

const BALANCE_FIELDS = new Set(["name", "tileCode", "companyId", "categoryId", "sizeId", "status", "units"]);

// ── Images (disabled: Cloud Storage commented out) ───────────────────────
//
// /**
//  * Attach an image the admin's browser already uploaded to Storage. The
//  * server verifies both objects exist under this product's folder, are
//  * images and are within the size limit, and creates the download URLs
//  * itself — nothing about the file is taken on trust from the client.
//  */
// export async function registerProductImage(
//   productId: string,
//   raw: unknown,
//   actor: SessionUser,
// ): Promise<ProductImage> {
//   const parsed = registerImageSchema.safeParse(raw);
//   if (!parsed.success) throw invalid(firstIssue(parsed.error));
//   const { imageId, width, height } = parsed.data;
//   const { path, thumbPath } = productImagePaths(productId, imageId);
//   const bucket = adminStorage().bucket();
//
//   const urls: string[] = [];
//   for (const p of [path, thumbPath]) {
//     const file = bucket.file(p);
//     const [exists] = await file.exists();
//     if (!exists) throw invalid("Uploaded image not found. Please upload it again.");
//     const [meta] = await file.getMetadata();
//     const size = Number(meta.size ?? 0);
//     if (!String(meta.contentType ?? "").startsWith("image/") || size <= 0 || size > MAX_IMAGE_BYTES) {
//       throw invalid("The uploaded file is not a valid image under 5 MB.");
//     }
//     urls.push(await firebaseDownloadUrl(file));
//   }
//
//   const db = adminDb();
//   const ref = db.collection("products").doc(productId);
//   const registered = await db.runTransaction(async (tx) => {
//     const snap = await tx.get(ref);
//     if (!snap.exists) throw new ApiError(404, "not-found", "This product no longer exists.");
//     const images = (snap.get("images") as ProductImage[] | undefined) ?? [];
//     const existing = images.find((i) => i.id === imageId);
//     if (existing) return existing;
//     if (images.length >= MAX_PRODUCT_IMAGES) {
//       throw new ApiError(409, "too-many-images", `A product can have at most ${MAX_PRODUCT_IMAGES} images.`);
//     }
//     const image: ProductImage = {
//       id: imageId,
//       path,
//       url: urls[0]!,
//       thumbPath,
//       thumbUrl: urls[1]!,
//       width,
//       height,
//       isPrimary: images.length === 0,
//       uploadedAt: Date.now(),
//     };
//     writeImages(tx, ref, [...images, image], actor);
//     await writeAuditLog(
//       { action: "products.image.add", actorId: actor.uid, actorName: actor.displayName, targetType: "products", targetId: productId, meta: { imageId } },
//       tx,
//     );
//     return image;
//   });
//   if (registered.isPrimary) await refreshBalancesForProduct(productId);
//   return registered;
// }
//
// function writeImages(tx: Transaction, ref: DocumentReference, images: ProductImage[], actor: SessionUser) {
//   const primary = images.find((i) => i.isPrimary) ?? null;
//   tx.update(ref, {
//     images,
//     primaryImageUrl: primary?.url ?? null,
//     primaryThumbUrl: primary?.thumbUrl ?? null,
//     updatedAt: FieldValue.serverTimestamp(),
//     updatedBy: actor.uid,
//   });
// }
//
// export async function setPrimaryProductImage(productId: string, imageId: string, actor: SessionUser): Promise<void> {
//   const db = adminDb();
//   const ref = db.collection("products").doc(productId);
//   await db.runTransaction(async (tx) => {
//     const snap = await tx.get(ref);
//     if (!snap.exists) throw new ApiError(404, "not-found", "This product no longer exists.");
//     const images = (snap.get("images") as ProductImage[] | undefined) ?? [];
//     if (!images.some((i) => i.id === imageId)) throw new ApiError(404, "not-found", "Image not found.");
//     writeImages(tx, ref, images.map((i) => ({ ...i, isPrimary: i.id === imageId })), actor);
//     await writeAuditLog(
//       { action: "products.image.primary", actorId: actor.uid, actorName: actor.displayName, targetType: "products", targetId: productId, meta: { imageId } },
//       tx,
//     );
//   });
//   await refreshBalancesForProduct(productId);
// }
//
// export async function deleteProductImage(productId: string, imageId: string, actor: SessionUser): Promise<void> {
//   const db = adminDb();
//   const ref = db.collection("products").doc(productId);
//   const removed = await db.runTransaction(async (tx) => {
//     const snap = await tx.get(ref);
//     if (!snap.exists) throw new ApiError(404, "not-found", "This product no longer exists.");
//     const images = (snap.get("images") as ProductImage[] | undefined) ?? [];
//     const target = images.find((i) => i.id === imageId);
//     if (!target) throw new ApiError(404, "not-found", "Image not found.");
//     let rest = images.filter((i) => i.id !== imageId);
//     if (target.isPrimary && rest.length > 0) rest = rest.map((i, idx) => ({ ...i, isPrimary: idx === 0 }));
//     writeImages(tx, ref, rest, actor);
//     await writeAuditLog(
//       { action: "products.image.delete", actorId: actor.uid, actorName: actor.displayName, targetType: "products", targetId: productId, meta: { imageId } },
//       tx,
//     );
//     return target;
//   });
//
//   if (removed.isPrimary) await refreshBalancesForProduct(productId);
//
//   // Storage is not transactional with Firestore: delete files after the
//   // record no longer references them. A failure only leaves an orphan file.
//   const bucket = adminStorage().bucket();
//   await Promise.all(
//     [removed.path, removed.thumbPath].map((p) =>
//       bucket
//         .file(p)
//         .delete({ ignoreNotFound: true })
//         .catch((error: unknown) => console.error("[products] orphaned image file", p, error)),
//     ),
//   );
// }

// ── Rename fan-out ───────────────────────────────────────────────────────

const REF_FIELD = {
  companies: { idField: "companyId", nameField: "companyName" },
  categories: { idField: "categoryId", nameField: "categoryName" },
  sizes: { idField: "sizeId", nameField: "sizeLabel" },
} as const;

/**
 * After a company/category/size is renamed, update the copy of its name on
 * every product that references it (and the search tokens built from it).
 * Runs in chunked batches after the rename transaction; idempotent.
 */
export async function refreshProductReferences(
  type: keyof typeof REF_FIELD,
  refId: string,
  newName: string,
): Promise<number> {
  const { idField, nameField } = REF_FIELD[type];
  const db = adminDb();
  const snap = await db.collection("products").where(idField, "==", refId).get();
  let updated = 0;
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const doc of snap.docs.slice(i, i + 400)) {
      const d = doc.data();
      const fields = { tileCode: d.tileCode, name: d.name, companyName: d.companyName, sizeLabel: d.sizeLabel, [nameField]: newName };
      batch.update(doc.ref, { [nameField]: newName, searchTokens: buildSearchTokens(fields) });
      updated++;
    }
    await batch.commit();
  }
  for (const doc of snap.docs) await refreshBalancesForProduct(doc.id);
  return updated;
}
