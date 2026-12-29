import { describe, expect, it } from "vitest";
import { drawFirstAttempt } from "../src/quiz/draw.ts";

/** "nmc" is a bank with a normal question, a multi one and a critical one. */
const bankOf = (kinds: string) =>
  [...kinds].map((kind, index) => ({
    position: index + 1,
    isCritical: kind === "c",
    kind: kind === "m" ? ("multi" as const) : ("single" as const),
  }));
const positions = (kinds: string) => drawFirstAttempt(bankOf(kinds)).map((question) => question.position);

describe("drawFirstAttempt", () => {
  it("takes the first 5 normal questions and then the first 2 critical ones", () => {
    expect(positions("nnnnnnnncccc")).toEqual([1, 2, 3, 4, 5, 9, 10]);
  });

  it("leaves the critical ones at the end, wherever they are in the bank", () => {
    expect(positions("cncnnccnnnnn")).toEqual([2, 4, 5, 8, 9, 1, 3]);
  });

  it.each([
    { kinds: "nnnnnnnnnnn", critical: 0, expected: [1, 2, 3, 4, 5, 6, 7] },
    { kinds: "ncnnnnnnnnnn", critical: 1, expected: [1, 3, 4, 5, 6, 7, 2] },
  ])("fills with normal questions when the bank has $critical critical ones", ({ kinds, expected }) => {
    expect(positions(kinds)).toEqual(expected);
  });

  it.each([
    { bank: "nnnnnnmncccc", case: "in the reserve", expected: [1, 2, 3, 4, 7, 9, 10] },
    { bank: "nnnnnnnmnnn", case: "in the reserve, without critical ones", expected: [1, 2, 3, 4, 8, 5, 6] },
    { bank: "nnnnnmnnnnn", case: "drawn, but after the first 5", expected: [1, 2, 3, 4, 6, 5, 7] },
    { bank: "nnnnnmmncccc", case: "twice in the reserve", expected: [1, 2, 3, 4, 6, 9, 10] },
    { bank: "nmnnnmnncccc", case: "already among the first 5", expected: [1, 2, 3, 4, 5, 9, 10] },
  ])("has a multi question among the first 5 when the bank has one $case", ({ bank, expected }) => {
    expect(positions(bank)).toEqual(expected);
  });

  it("does not depend on the order in which the questions arrive, and leaves the bank as it was", () => {
    const bank = bankOf("nnnnnnnncccc").reverse();
    const copy = structuredClone(bank);
    expect(drawFirstAttempt(bank).map((question) => question.position)).toEqual([1, 2, 3, 4, 5, 9, 10]);
    expect(bank).toEqual(copy);
  });

  it("does not make a shorter attempt when the bank is too small", () => {
    expect(() => positions("nnnncc")).toThrow("7 questions");
    expect(() => positions("nnnncccc")).toThrow("7 questions");
  });
});
