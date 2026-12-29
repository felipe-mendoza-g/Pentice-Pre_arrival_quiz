import { describe, expect, it } from "vitest";
import { reservationKey } from "../src/reservation.ts";

describe("reservationKey", () => {
  it.each(["hb-á12", " HB-A12 ", "HB A12", "hb_a12.", "HB\u2013A12", "HB-A\u030112"])("is the same for %j", (code) => {
    expect(reservationKey(code)).toBe("HBA12");
  });

  it.each(["HB-A13", "HB-A1", "HC-A12"])("is different for %j", (code) => {
    expect(reservationKey(code)).not.toBe(reservationKey("HB-A12"));
  });

  it("is empty when the code has no letters or digits", () => {
    expect(reservationKey(" -- ")).toBe("");
  });
});
