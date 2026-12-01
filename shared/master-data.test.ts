import { describe, expect, it } from "vitest";
import { godownInput, isMasterType, masterUpdateSchema, sizeInput, companyInput } from "@/shared/master-data";

describe("master-data schemas", () => {
  it("recognises only the four master types", () => {
    expect(isMasterType("companies")).toBe(true);
    expect(isMasterType("products")).toBe(false);
    expect(isMasterType("../users")).toBe(false);
  });

  it("trims names and rejects blank or overlong ones", () => {
    expect(companyInput.parse({ name: "  Atom  " })).toEqual({ name: "Atom" });
    expect(companyInput.safeParse({ name: "   " }).success).toBe(false);
    expect(companyInput.safeParse({ name: "x".repeat(81) }).success).toBe(false);
  });

  it("validates size labels and sort order", () => {
    expect(sizeInput.safeParse({ label: "12x18", sortOrder: 3 }).success).toBe(true);
    expect(sizeInput.safeParse({ label: "12×18", sortOrder: 0 }).success).toBe(true);
    expect(sizeInput.safeParse({ label: "<script>", sortOrder: 0 }).success).toBe(false);
    expect(sizeInput.safeParse({ label: "2x2", sortOrder: -1 }).success).toBe(false);
    expect(sizeInput.safeParse({ label: "2x2", sortOrder: 1.5 }).success).toBe(false);
  });

  it("upper-cases godown codes and restricts characters", () => {
    expect(godownInput.parse({ name: "Main", code: "ga-1", address: "", description: "" }).code).toBe("GA-1");
    expect(godownInput.safeParse({ name: "Main", code: "G A", address: "", description: "" }).success).toBe(false);
  });

  it("update schema accepts partial fields and status, rejects unknown keys and empty patches", () => {
    const schema = masterUpdateSchema("godowns");
    expect(schema.safeParse({ address: "New address" }).success).toBe(true);
    expect(schema.safeParse({ status: "inactive" }).success).toBe(true);
    expect(schema.safeParse({ status: "deleted" }).success).toBe(false);
    expect(schema.safeParse({ createdBy: "someone-else" }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });
});
