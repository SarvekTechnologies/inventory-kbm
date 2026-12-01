import { describe, expect, it } from "vitest";
import { decimalString, decimalToMilli, describeUnitConfig, milliToDecimal, unitConfigSchema, DEFAULT_UNIT_CONFIG } from "./units";

describe("decimal ↔ milli", () => {
  it.each([
    ["0", 0],
    ["12", 12000],
    ["12.5", 12500],
    ["0.001", 1],
    ["15.75", 15750],
    [" 3 ", 3000],
  ])("%s → %i", (s, n) => {
    expect(decimalToMilli(s)).toBe(n);
  });

  it("avoids floating-point error (0.1 + 0.2)", () => {
    expect(decimalToMilli("0.1") + decimalToMilli("0.2")).toBe(decimalToMilli("0.3"));
  });

  it.each(["", "-1", "1.2345", "1e3", "abc", "1,000", ".5"])("rejects %j", (s) => {
    expect(() => decimalToMilli(s)).toThrow();
  });

  it.each([
    [0, "0"],
    [12000, "12"],
    [12500, "12.5"],
    [1, "0.001"],
    [-250, "-0.25"],
  ])("%i → %s", (n, s) => {
    expect(milliToDecimal(n)).toBe(s);
  });
});

describe("decimalString", () => {
  it("enforces decimal places and positivity", () => {
    expect(decimalString({ decimals: 0 }).safeParse("2.5").success).toBe(false);
    expect(decimalString({ decimals: 2 }).safeParse("2.55").success).toBe(true);
    expect(decimalString({ positive: true }).safeParse("0").success).toBe(false);
    expect(decimalString({ max: 10 }).safeParse("10.001").success).toBe(false);
  });

  it("returns a validation error (never throws) for non-numbers", () => {
    expect(() => decimalString({ positive: true, max: 10 }).safeParse("abc")).not.toThrow();
    expect(decimalString({ positive: true, max: 10 }).safeParse("abc").success).toBe(false);
  });
});

describe("unitConfigSchema", () => {
  it("accepts the default box configuration", () => {
    expect(unitConfigSchema.safeParse(DEFAULT_UNIT_CONFIG).success).toBe(true);
  });

  it("rejects the primary unit listed as an alternative, duplicates, and bad box values", () => {
    const bad = (patch: object) => unitConfigSchema.safeParse({ ...DEFAULT_UNIT_CONFIG, ...patch }).success;
    expect(bad({ alternatives: ["box"] })).toBe(false);
    expect(bad({ alternatives: ["piece", "piece"] })).toBe(false);
    expect(bad({ piecesPerBox: 0 })).toBe(false);
    expect(bad({ piecesPerBox: 2.5 })).toBe(false);
    expect(bad({ sqftPerBox: "0" })).toBe(false);
  });

  it("supports products whose primary unit is pieces or sq ft", () => {
    expect(unitConfigSchema.safeParse({ ...DEFAULT_UNIT_CONFIG, primary: "sqft", alternatives: ["box"] }).success).toBe(true);
  });

  it("describes a configuration", () => {
    expect(describeUnitConfig({ piecesPerBox: 8, sqftPerBox: "12" })).toBe("1 box = 8 pieces = 12 sq ft");
  });
});
