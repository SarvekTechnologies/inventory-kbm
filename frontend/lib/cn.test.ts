import { describe, expect, it } from "vitest";
import { cn } from "@/frontend/lib/cn";

describe("cn", () => {
  it("joins truthy class names and drops falsy ones", () => {
    expect(cn("a", false, null, undefined, "", "b", 0)).toBe("a b");
  });
});
