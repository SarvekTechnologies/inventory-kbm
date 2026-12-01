import { inventoryIndexSpecs, type IndexSpec } from "@/shared/inventory";
import { slipIndexSpecs } from "@/shared/slips";
import { auditIndexSpecs, ledgerIndexSpecs } from "@/shared/stock-ops";

/**
 * All composite indexes the app needs, in one place. Feature phases append
 * their own specs here; the generator writes firestore.indexes.json and
 * tests assert every query plan is covered.
 */
export type CompositeIndex = {
  collectionGroup: string;
  fields: Array<{
    fieldPath: string;
    order?: "ASCENDING" | "DESCENDING";
    arrayConfig?: "CONTAINS";
  }>;
};
export type { IndexSpec };

/** Dashboard low-stock list. */
const LOW_STOCK: CompositeIndex = {
  collectionGroup: "products",
  fields: [
    { fieldPath: "status", order: "ASCENDING" },
    { fieldPath: "lowStock", order: "ASCENDING" },
    { fieldPath: "tileCodeNorm", order: "ASCENDING" },
  ],
};

export const EXTRA_INDEXES: CompositeIndex[] = [
  ...slipIndexSpecs(),
  ...ledgerIndexSpecs(),
  ...auditIndexSpecs(),
  LOW_STOCK,
];

export const ALL_INDEXES: CompositeIndex[] = [
  ...inventoryIndexSpecs(),
  ...EXTRA_INDEXES,
];
