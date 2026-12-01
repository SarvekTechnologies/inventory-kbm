/**
 * Demo data for LOCAL EMULATORS ONLY (refuses to run otherwise).
 * Uses the real services, so all invariants, movements and audit entries
 * are produced exactly as in production.
 *
 *   node scripts/emulator-env.mjs npx tsx --conditions=react-server backend/scripts/seed-emulator.mts
 */
import { readFileSync } from "node:fs";

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error("✖ Refusing to seed: emulator environment variables are not set.");
  process.exit(1);
}

const { adminAuth, adminDb } = await import("../firebase/admin");
const { createMasterRecord } = await import("../master-data/service");
const { createProduct } = await import("../products/service");
const { createBatch } = await import("../stock/batches");
const { createStockReceipt } = await import("../stock/receipts");

const fixture = JSON.parse(readFileSync(new URL("../../tests/fixtures/emulator-users.json", import.meta.url), "utf8")) as {
  users: Array<{ email: string; name: string; role: "admin" | "staff"; password: string }>;
};

const users: Record<string, { uid: string; displayName: string; email: string; role: "admin" | "staff" }> = {};
for (const u of fixture.users) {
  let uid: string;
  try {
    uid = (await adminAuth().getUserByEmail(u.email)).uid;
  } catch {
    uid = (await adminAuth().createUser({ email: u.email, password: u.password, displayName: u.name })).uid;
  }
  await adminAuth().setCustomUserClaims(uid, { role: u.role });
  await adminDb().collection("users").doc(uid).set({ uid, email: u.email, displayName: u.name, phone: "", role: u.role, active: true }, { merge: true });
  users[u.role] = { uid, displayName: u.name, email: u.email, role: u.role };
}
const admin = users.admin!;

if (!(await adminDb().collection("products").limit(1).get()).empty) {
  console.log("✔ Users ready; products already exist — skipping catalogue seed.");
  process.exit(0);
}

const mk = (type: "companies" | "categories" | "sizes" | "godowns", input: Record<string, unknown>) =>
  createMasterRecord(type, input, admin).then((r) => r.id);

const companies = [await mk("companies", { name: "Atom" }), await mk("companies", { name: "Florex" }), await mk("companies", { name: "Somany" })];
const categories = [await mk("categories", { name: "Floor Tiles" }), await mk("categories", { name: "Wall Tiles" })];
const sizes = [
  await mk("sizes", { label: "2x2", sortOrder: 1 }),
  await mk("sizes", { label: "2x4", sortOrder: 2 }),
  await mk("sizes", { label: "12x18", sortOrder: 3 }),
];
const godowns = [
  await mk("godowns", { name: "Main Godown", code: "MAIN", address: "Plot 12, Industrial Area", description: "" }),
  await mk("godowns", { name: "Godown B", code: "GB", address: "Station Road", description: "" }),
];

const names = ["Statuario", "Onyx", "Carrara", "Teak Wood", "Slate", "Rustic", "Ivory", "Marquina", "Travertine"];
const finishes = ["Glossy", "Matt", "Satin", "Rustic"];
let made = 0;
for (let i = 0; i < 45; i++) {
  const sizeIdx = i % 3;
  const piecesPerBox = [4, 8, 6][sizeIdx]!;
  const sqftPerBox = ["16", "32", "9"][sizeIdx]!;
  const { id } = await createProduct(
    {
      name: `${names[i % names.length]} ${finishes[i % finishes.length]}`,
      tileCode: `${["AT", "FX", "SM"][i % 3]}-${4500 + i}`,
      companyId: companies[i % 3]!,
      categoryId: categories[sizeIdx === 2 ? 1 : 0]!,
      sizeId: sizes[sizeIdx]!,
      description: "",
      units: {
        primary: sizeIdx === 2 ? "piece" : "box",
        alternatives: sizeIdx === 2 ? ["box", "sqft"] : ["piece", "sqft"],
        piecesPerBox,
        sqftPerBox,
        precision: { box: 2, piece: 0, sqft: 2 },
      },
      minStock: sizeIdx === 2 ? "24" : "5",
    },
    admin,
  );
  if (i % 7 !== 6) {
    await createStockReceipt(
      { productId: id, godownId: godowns[0]!, batchId: null, type: "OPENING", qty: String(10 + (i % 5) * 6), unit: "box", remarks: "Opening" },
      admin,
    );
  }
  if (i % 4 === 0) {
    const batch = await createBatch(id, { batchCode: `B-${2600 + i}`, shade: i % 8 === 0 ? "Light" : "Dark", notes: "" }, admin);
    await createStockReceipt(
      { productId: id, godownId: godowns[1]!, batchId: batch.id, type: "OPENING", qty: "8", unit: "box", remarks: "" },
      admin,
    );
  }
  made++;
}
console.log(`✔ Seeded ${made} products, ${godowns.length} godowns, users: ${Object.values(users).map((u) => u.email).join(", ")}`);
process.exit(0);
