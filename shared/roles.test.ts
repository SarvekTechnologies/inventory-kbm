import { describe, expect, it } from "vitest";
import { isRole, resolvePostLoginPath } from "@/shared/roles";

describe("isRole", () => {
  it("accepts only known roles", () => {
    expect(isRole("admin")).toBe(true);
    expect(isRole("staff")).toBe(true);
    expect(isRole("Admin")).toBe(false);
    expect(isRole("superuser")).toBe(false);
    expect(isRole(undefined)).toBe(false);
    expect(isRole(1)).toBe(false);
  });
});

describe("resolvePostLoginPath", () => {
  it("defaults to the role home", () => {
    expect(resolvePostLoginPath("admin")).toBe("/admin");
    expect(resolvePostLoginPath("staff", null)).toBe("/staff");
  });

  it("honours next inside the user's own area", () => {
    expect(resolvePostLoginPath("admin", "/admin/products?page=2")).toBe("/admin/products?page=2");
    expect(resolvePostLoginPath("staff", "/staff")).toBe("/staff");
  });

  it("never sends staff into the admin area", () => {
    expect(resolvePostLoginPath("staff", "/admin/settings")).toBe("/staff");
  });

  it("blocks open redirects and look-alike prefixes", () => {
    expect(resolvePostLoginPath("admin", "https://evil.example")).toBe("/admin");
    expect(resolvePostLoginPath("admin", "//evil.example/admin")).toBe("/admin");
    expect(resolvePostLoginPath("admin", "/\\evil.example")).toBe("/admin");
    expect(resolvePostLoginPath("admin", "/administrator")).toBe("/admin");
  });
});
