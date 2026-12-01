import { describe, expect, it } from "vitest";
import { can, PERMISSIONS, type Permission } from "@/shared/permissions";

describe("permission matrix", () => {
  it("lets staff read inventory and work with their own slips only", () => {
    expect(can("staff", "inventory.read")).toBe(true);
    expect(can("staff", "slips.create")).toBe(true);
    expect(can("staff", "slips.readOwn")).toBe(true);
  });

  it.each([
    "products.manage",
    "masterData.manage",
    "stock.receive",
    "stock.adjust",
    "stock.transfer",
    "ledger.read",
    "slips.readAll",
    "slips.finalize",
    "slips.reject",
    "slips.reverse",
    "staff.manage",
    "reports.read",
    "excel.import",
    "excel.export",
    "settings.manage",
    "audit.read",
  ] satisfies Permission[])("denies staff %s", (permission) => {
    expect(can("staff", permission)).toBe(false);
  });

  it("grants admin every permission", () => {
    for (const permission of Object.keys(PERMISSIONS) as Permission[]) {
      expect(can("admin", permission)).toBe(true);
    }
  });

  it("never grants staff a stock-changing permission", () => {
    const stockChanging = (Object.keys(PERMISSIONS) as Permission[]).filter((p) =>
      /^(stock\.|slips\.(finalize|reverse)|products\.|masterData\.|excel\.import)/.test(p),
    );
    expect(stockChanging.length).toBeGreaterThan(0);
    for (const p of stockChanging) expect(can("staff", p)).toBe(false);
  });
});
