import { describe, expect, it } from "vitest";
import { toClientError, trimDecimals } from "./db-errors";

describe("trimDecimals", () => {
  it("drops trailing zeros from database numbers", () => {
    expect(trimDecimals("Not enough stock of TA-102: 10.000 available, 50 needed.")).toBe(
      "Not enough stock of TA-102: 10 available, 50 needed.",
    );
    expect(trimDecimals("need 2.500, have 10.050")).toBe("need 2.5, have 10.05");
  });
  it("leaves other text alone", () => {
    expect(trimDecimals("LS-20261204-0001 has 10.5 Sq. Ft.")).toBe("LS-20261204-0001 has 10.5 Sq. Ft.");
  });
});

describe("toClientError", () => {
  it("uses the code in hint and tidies the message", () => {
    const e = toClientError({ code: "P0001", hint: "insufficient-stock", message: "only 5.000 there" });
    expect(e.status).toBe(409);
    expect(e.message).toBe("only 5 there");
  });
});
