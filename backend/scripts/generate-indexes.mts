/**
 * Regenerates backend/firebase/firestore.indexes.json from the query plans
 * the app actually uses. Run after changing any query:
 *
 *   npx tsx --conditions=react-server backend/scripts/generate-indexes.mts
 *
 * Then deploy: npx firebase deploy --only firestore:indexes
 */
import { writeFileSync } from "node:fs";
import { ALL_INDEXES } from "../firebase/indexes";

const file = new URL("../firebase/firestore.indexes.json", import.meta.url);
const json = {
  indexes: ALL_INDEXES.map((spec) => ({
    collectionGroup: spec.collectionGroup,
    queryScope: "COLLECTION",
    fields: spec.fields,
  })),
  fieldOverrides: [],
};
writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
console.log(`✔ wrote ${json.indexes.length} composite indexes`);
