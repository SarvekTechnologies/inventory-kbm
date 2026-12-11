import { describe, expect, it } from "vitest";
import { describeAuditAction, formatAuditDetails, type AuditLookups } from "./audit-format";

const lookups: AuditLookups = {
  products: new Map([["p1", "AT-101"]]),
  slips: new Map([["s1", "LS-20261211-0001"]]),
  godowns: new Map([
    ["g1", "Godown A"],
    ["g2", "Godown B"],
  ]),
  locations: new Map([["l1", "Front Display · Ground"]]),
  profiles: new Map([["u1", "Ramesh"]]),
};

describe("audit formatting", () => {
  it("formats slip, stock, display, damage, and delete details cleanly", () => {
    expect(describeAuditAction("stock.transfer")).toBe("Moved stock between godowns");
    expect(
      formatAuditDetails(
        { action: "stock.transfer", entityType: "product", entityId: "p1", changes: { from: "g1", to: "g2", qty: 12 } },
        lookups,
      ),
    ).toEqual(["Tile AT-101", "Godown A → Godown B", "qty 12"]);

    expect(
      formatAuditDetails(
        { action: "slip.reject", entityType: "slip", entityId: "s1", changes: { reason: "Short stock" } },
        lookups,
      ),
    ).toEqual(["LS-20261211-0001", '"Short stock"']);

    expect(
      formatAuditDetails(
        { action: "display.transfer", entityType: "product", entityId: "p1", changes: { godown_id: "g1", location_id: "l1", qty: 4 } },
        lookups,
      ),
    ).toEqual(["Tile AT-101", "Godown A", "Front Display · Ground", "qty 4"]);

    expect(
      formatAuditDetails(
        { action: "staff.update", entityType: "profile", entityId: "u1", changes: { active: false } },
        lookups,
      ),
    ).toEqual(["Ramesh", "deactivated"]);
  });
});
