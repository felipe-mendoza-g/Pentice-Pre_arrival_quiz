import { describe, expect, it } from "vitest";
import { guestKey } from "../src/guest.ts";

const key = (reservationCode: string, lastName: string) => guestKey({ reservationCode, lastName });

describe("guestKey", () => {
  it.each([
    ["hb-1", "López"],
    [" HB-1 ", "López "],
    ["HB-1", "LOPEZ"],
    ["HB - 1", "lopez"],
    ["HB-1", "Lo\u0301pez"],
  ])("is the same for %j and %j", (code, name) => {
    expect(key(code, name)).toBe(key("HB-1", "López"));
  });

  it("ignores the spaces inside a last name", () => {
    expect(key("HB-1", "De la  Cruz")).toBe(key("HB-1", "de La Cruz"));
  });

  it.each([
    ["HB-2", "López"],
    ["HB-1", "Pérez"],
    ["HB-1L", "ópez"],
  ])("is different for %j and %j", (code, name) => {
    expect(key(code, name)).not.toBe(key("HB-1", "López"));
  });
});
