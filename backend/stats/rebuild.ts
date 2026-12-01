import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/backend/firebase/admin";

/**
 * Recomputes the dashboard read models from the source of truth:
 *   stats/stock       ← stockBalances (+ product category/unit)
 *   dailyStats/{day}  ← stockMovements + finalized/reversed slips
 * Used to backfill after an import or to verify integrity. Normal operation
 * keeps them current inside every stock transaction.
 */
type Counter = Record<string, Record<string, number>>;

function add(map: Counter, key: string, unit: string, v: number) {
  map[key] ??= {};
  map[key]![unit] = (map[key]![unit] ?? 0) + v;
}

export async function rebuildStats(): Promise<{ balances: number; movements: number; days: number }> {
  const db = adminDb();
  const [balances, products, movements, slips] = await Promise.all([
    db.collection("stockBalances").get(),
    db.collection("products").select("categoryId", "units").get(),
    db.collection("stockMovements").select("qtyMilli", "type", "dateKey", "unitsSnapshot").get(),
    db.collection("loadingSlips").where("status", "==", "finalized").select("finalizedDateKey", "reversedAt").get(),
  ]);
  const productInfo = new Map(products.docs.map((p) => [p.id, { categoryId: String(p.get("categoryId")), unit: String(p.get("units.primary")) }]));

  const total: Record<string, number> = {};
  const byGodown: Counter = {};
  const byCategory: Counter = {};
  for (const b of balances.docs) {
    const info = productInfo.get(String(b.get("productId")));
    if (!info) continue;
    const q = Number(b.get("qtyMilli") ?? 0);
    total[info.unit] = (total[info.unit] ?? 0) + q;
    add(byGodown, String(b.get("godownId")), info.unit, q);
    add(byCategory, info.categoryId, info.unit, q);
  }

  const days: Record<string, { in: Record<string, number>; out: Record<string, number>; byType: Counter; finalizedSlips: number; reversedSlips: number }> = {};
  const day = (k: string) => (days[k] ??= { in: {}, out: {}, byType: {}, finalizedSlips: 0, reversedSlips: 0 });
  for (const m of movements.docs) {
    const d = day(String(m.get("dateKey")));
    const unit = String(m.get("unitsSnapshot.primary") ?? "box");
    const q = Number(m.get("qtyMilli"));
    const type = String(m.get("type"));
    if (type !== "TRANSFER_IN" && type !== "TRANSFER_OUT") {
      const side = q > 0 ? d.in : d.out;
      side[unit] = (side[unit] ?? 0) + Math.abs(q);
    }
    add(d.byType, type, unit, Math.abs(q));
  }
  for (const s of slips.docs) {
    const k = s.get("finalizedDateKey");
    if (k) day(String(k)).finalizedSlips++;
  }

  await db.collection("stats").doc("stock").set({ total, byGodown, byCategory, updatedAt: FieldValue.serverTimestamp(), rebuiltAt: FieldValue.serverTimestamp() });
  const entries = Object.entries(days);
  for (let i = 0; i < entries.length; i += 400) {
    const batch = db.batch();
    for (const [k, v] of entries.slice(i, i + 400)) batch.set(db.collection("dailyStats").doc(k), { dateKey: k, ...v });
    await batch.commit();
  }
  return { balances: balances.size, movements: movements.size, days: entries.length };
}
