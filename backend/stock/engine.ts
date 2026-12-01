import "server-only";
import { FieldValue, type DocumentReference, type DocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import {
  ConversionError,
  convertEntry,
  type EnteredQuantity,
  type UnitsSnapshot,
} from "@/shared/conversion";
import type { SessionUser } from "@/shared/roles";
import {
  balanceId,
  batchKeyOf,
  businessDateKey,
  type MovementType,
  type StockShortage,
} from "@/shared/stock";
import type { UnitConfig } from "@/shared/units";
import { balanceProductFields } from "./denormalize";

/**
 * The ONLY code that changes stock. Every stock-changing feature (opening
 * stock, stock added, slip finalization, transfers, adjustments, reversals)
 * goes through here, inside the caller's Firestore transaction.
 *
 * Two phases, because Firestore transactions need all reads before writes:
 *   const prepared = await prepareStockChanges(tx, changes, actor)  // reads + validation
 *   …caller may do other reads…
 *   const movementIds = prepared.commit()                            // writes
 *
 * Guarantees
 *  - Balances are per Product + Godown + Batch (unbatched = "_UNBATCHED").
 *  - No balance can go negative: if ANY line is short, nothing is written
 *    and a 409 lists every short line.
 *  - Every change writes an immutable stockMovements record with the
 *    entered quantity, the unit snapshot, and before/after balances.
 *  - Product read-model (totalStockMilli, stockByGodown, stockGodownIds,
 *    lowStock) is updated in the same transaction.
 */

export interface StockChange {
  productId: string;
  godownId: string;
  batchId: string | null;
  /** +1 adds stock, −1 removes stock. */
  direction: 1 | -1;
  type: MovementType;
  /**
   * Either an entered quantity (converted now with the product's current
   * units), or an already-converted primary quantity with the snapshot it
   * was converted under (e.g. a submitted slip line).
   */
  quantity: { entered: EnteredQuantity } | { entered: EnteredQuantity; primaryMilli: number; snapshot: UnitsSnapshot };
  refType: string;
  refId: string;
  refLineIndex?: number;
  remarks?: string;
  /** Opening stock may only be recorded for a balance that has never existed. */
  requireNewBalance?: boolean;
  /** Reversals/corrections may return stock to an inactive godown or batch. */
  allowInactive?: boolean;
}

export interface PreparedStock {
  /** Resolved primary-unit deltas, one per change (signed). */
  deltas: number[];
  commit(): string[];
}

interface Loaded {
  product: DocumentSnapshot;
  godown: DocumentSnapshot;
  batch: DocumentSnapshot | null;
}

type Nested = { [key: string]: Nested | number };

function addAt(target: Nested, path: string[], value: number) {
  let node = target;
  for (const key of path.slice(0, -1)) node = (node[key] ??= {}) as Nested;
  const leaf = path[path.length - 1]!;
  node[leaf] = ((node[leaf] as number | undefined) ?? 0) + value;
}

/** Nested numbers → nested FieldValue.increment (merged field-by-field by set+merge). */
export function toIncrements(n: Nested): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(n).map(([k, v]) => [k, typeof v === "number" ? FieldValue.increment(v) : toIncrements(v)]),
  );
}

function invalid(message: string, code = "validation-error") {
  return new ApiError(400, code, message);
}

export async function prepareStockChanges(
  tx: Transaction,
  changes: StockChange[],
  actor: SessionUser,
): Promise<PreparedStock> {
  if (changes.length === 0) throw invalid("Nothing to change.");
  if (changes.length > 200) throw invalid("Too many lines in one operation (max 200).");
  const db = adminDb();

  // ── Reads (all of them, de-duplicated) ────────────────────────────────
  const refs = new Map<string, DocumentReference>();
  const add = (ref: DocumentReference) => refs.set(ref.path, ref);
  for (const c of changes) {
    add(db.collection("products").doc(c.productId));
    add(db.collection("godowns").doc(c.godownId));
    if (c.batchId) add(db.collection("batches").doc(c.batchId));
    add(db.collection("stockBalances").doc(balanceId(c.productId, c.godownId, c.batchId)));
  }
  const snaps = new Map<string, DocumentSnapshot>();
  for (const snap of await tx.getAll(...refs.values())) snaps.set(snap.ref.path, snap);
  const get = (path: string) => snaps.get(path)!;

  // ── Validation & conversion ───────────────────────────────────────────
  const loaded: Loaded[] = [];
  const deltas: number[] = [];
  const snapshots: UnitsSnapshot[] = [];
  const entered: EnteredQuantity[] = [];

  for (const c of changes) {
    const product = get(`products/${c.productId}`);
    const godown = get(`godowns/${c.godownId}`);
    const batch = c.batchId ? get(`batches/${c.batchId}`) : null;
    if (!product.exists) throw invalid("The product no longer exists.");
    if (!godown.exists) throw invalid("The godown no longer exists.");
    if (c.batchId && (!batch?.exists || batch.get("productId") !== c.productId)) {
      throw invalid("The batch does not belong to this product.");
    }
    if (c.direction > 0 && !c.allowInactive) {
      if (godown.get("status") !== "active") throw invalid(`Godown "${godown.get("name")}" is inactive.`);
      if (batch && batch.get("status") !== "active") throw invalid(`Batch "${batch.get("batchCode")}" is inactive.`);
    }

    const units = product.get("units") as UnitConfig;
    const unitsVersion = Number(product.get("unitsVersion") ?? 1);
    let milli: number;
    let snapshot: UnitsSnapshot;
    if ("primaryMilli" in c.quantity) {
      // Pre-converted (e.g. a slip line): the stored primary unit must still apply.
      if (c.quantity.snapshot.primary !== units.primary) {
        throw new ApiError(
          409,
          "units-changed",
          `${product.get("name")}: the product's primary unit changed after this quantity was entered. Re-enter it.`,
        );
      }
      if (!Number.isSafeInteger(c.quantity.primaryMilli) || c.quantity.primaryMilli <= 0) {
        throw invalid("Invalid quantity.");
      }
      milli = c.quantity.primaryMilli;
      snapshot = c.quantity.snapshot;
    } else {
      try {
        const converted = convertEntry(c.quantity.entered, units, unitsVersion);
        milli = converted.primaryMilli;
        snapshot = converted.snapshot;
      } catch (error) {
        if (error instanceof ConversionError) throw invalid(error.message, `conversion-${error.code}`);
        throw error;
      }
    }

    if (c.requireNewBalance && get(`stockBalances/${balanceId(c.productId, c.godownId, c.batchId)}`).exists) {
      throw new ApiError(
        409,
        "opening-exists",
        "Opening stock has already been recorded for this product, godown and batch. Use “Stock added” instead.",
      );
    }

    loaded.push({ product, godown, batch });
    deltas.push(c.direction * milli);
    snapshots.push(snapshot);
    entered.push(c.quantity.entered);
  }

  // ── Balance check across ALL lines (lines on the same balance add up) ──
  const net = new Map<string, number>();
  changes.forEach((c, i) => {
    const id = balanceId(c.productId, c.godownId, c.batchId);
    net.set(id, (net.get(id) ?? 0) + deltas[i]!);
  });
  const shortages: StockShortage[] = [];
  for (const [id, delta] of net) {
    const balance = get(`stockBalances/${id}`);
    const available = Number(balance.exists ? balance.get("qtyMilli") : 0);
    if (available + delta < 0) {
      const i = changes.findIndex((c) => balanceId(c.productId, c.godownId, c.batchId) === id);
      const { product, godown, batch } = loaded[i]!;
      shortages.push({
        productId: changes[i]!.productId,
        productName: String(product.get("name")),
        godownId: changes[i]!.godownId,
        godownName: String(godown.get("name")),
        batchId: changes[i]!.batchId,
        batchCode: batch ? String(batch.get("batchCode")) : null,
        availableMilli: available,
        requiredMilli: -delta,
        primaryUnit: (product.get("units") as UnitConfig).primary,
      });
    }
  }
  if (shortages.length) {
    throw new ApiError(409, "insufficient-stock", "Not enough stock for one or more items.", shortages);
  }

  // ── Writes ────────────────────────────────────────────────────────────
  return {
    deltas,
    commit() {
      const running = new Map<string, number>();
      const productTotals = new Map<string, { total: number; byGodown: Record<string, number> }>();
      const movementIds: string[] = [];
      const dateKey = businessDateKey();

      changes.forEach((c, i) => {
        const { product, godown, batch } = loaded[i]!;
        const id = balanceId(c.productId, c.godownId, c.batchId);
        const balanceSnap = get(`stockBalances/${id}`);
        const before = running.get(id) ?? Number(balanceSnap.exists ? balanceSnap.get("qtyMilli") : 0);
        const after = before + deltas[i]!;
        running.set(id, after);

        const movementRef = db.collection("stockMovements").doc();
        movementIds.push(movementRef.id);
        tx.create(movementRef, {
          productId: c.productId,
          productName: product.get("name"),
          tileCode: product.get("tileCode"),
          godownId: c.godownId,
          godownName: godown.get("name"),
          batchId: c.batchId,
          batchKey: batchKeyOf(c.batchId),
          batchCode: batch ? batch.get("batchCode") : null,
          type: c.type,
          qtyMilli: deltas[i],
          entered: entered[i],
          unitsSnapshot: snapshots[i],
          balanceBeforeMilli: before,
          balanceAfterMilli: after,
          refType: c.refType,
          refId: c.refId,
          refLineIndex: c.refLineIndex ?? null,
          performedBy: actor.uid,
          performedByName: actor.displayName,
          remarks: c.remarks ?? "",
          dateKey,
          createdAt: FieldValue.serverTimestamp(),
        });

        // Product totals (accumulated, written once per product below).
        const pt = productTotals.get(c.productId) ?? {
          total: Number(product.get("totalStockMilli") ?? 0),
          byGodown: { ...((product.get("stockByGodown") as Record<string, number> | undefined) ?? {}) },
        };
        pt.total += deltas[i]!;
        pt.byGodown[c.godownId] = (pt.byGodown[c.godownId] ?? 0) + deltas[i]!;
        productTotals.set(c.productId, pt);
      });

      // One write per balance with its final quantity.
      for (const [id, qty] of running) {
        const i = changes.findIndex((c) => balanceId(c.productId, c.godownId, c.batchId) === id);
        const c = changes[i]!;
        const { product, godown, batch } = loaded[i]!;
        const lastMovementId = movementIds[changes.map((x) => balanceId(x.productId, x.godownId, x.batchId)).lastIndexOf(id)];
        tx.set(
          db.collection("stockBalances").doc(id),
          {
            productId: c.productId,
            godownId: c.godownId,
            godownName: godown.get("name"),
            batchId: c.batchId,
            batchKey: batchKeyOf(c.batchId),
            batchCode: batch ? batch.get("batchCode") : null,
            batchCodeNorm: batch ? batch.get("batchCodeNorm") : null,
            ...balanceProductFields(product.data()!),
            qtyMilli: qty,
            inStock: qty > 0,
            lastMovementId,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }

      for (const [productId, pt] of productTotals) {
        const product = loaded[changes.findIndex((c) => c.productId === productId)]!.product;
        const minStockMilli = Number(product.get("minStockMilli") ?? 0);
        tx.update(db.collection("products").doc(productId), {
          totalStockMilli: pt.total,
          stockByGodown: pt.byGodown,
          stockGodownIds: Object.entries(pt.byGodown)
            .filter(([, v]) => v > 0)
            .map(([k]) => k)
            .sort(),
          lowStock: minStockMilli > 0 && pt.total <= minStockMilli,
          stockUpdatedAt: FieldValue.serverTimestamp(),
        });
      }

      // Dashboard read models, in the same transaction so they never drift:
      //  stats/stock        totals per unit, per godown, per category
      //  dailyStats/{date}  stock in/out per unit (transfers excluded) and per type
      // Stock of different products is only summed within the same primary unit.
      const stock: Nested = {};
      const daily: Nested = {};
      changes.forEach((c, i) => {
        const product = loaded[i]!.product;
        const unit = (product.get("units") as UnitConfig).primary;
        const d = deltas[i]!;
        addAt(stock, ["total", unit], d);
        addAt(stock, ["byGodown", c.godownId, unit], d);
        addAt(stock, ["byCategory", String(product.get("categoryId")), unit], d);
        if (c.type !== "TRANSFER_IN" && c.type !== "TRANSFER_OUT") addAt(daily, [d > 0 ? "in" : "out", unit], Math.abs(d));
        addAt(daily, ["byType", c.type, unit], Math.abs(d));
      });
      tx.set(db.collection("stats").doc("stock"), { ...toIncrements(stock), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      tx.set(db.collection("dailyStats").doc(dateKey), { dateKey, ...toIncrements(daily) }, { merge: true });

      return movementIds;
    },
  };
}
