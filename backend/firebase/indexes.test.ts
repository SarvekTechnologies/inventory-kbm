import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALL_INDEXES } from "./indexes";

describe("firestore.indexes.json", () => {
  it("is up to date with every index the code needs (run generate-indexes.mts if this fails)", () => {
    const committed = JSON.parse(readFileSync("backend/firebase/firestore.indexes.json", "utf8")) as {
      indexes: Array<{ collectionGroup: string; fields: unknown }>;
    };
    const key = (i: { collectionGroup: string; fields: unknown }) => `${i.collectionGroup}:${JSON.stringify(i.fields)}`;
    expect(committed.indexes.map(key).sort()).toEqual(ALL_INDEXES.map(key).sort());
  });

  it("stays within Firestore's composite index limit", () => {
    expect(ALL_INDEXES.length).toBeLessThanOrEqual(200);
  });
});
