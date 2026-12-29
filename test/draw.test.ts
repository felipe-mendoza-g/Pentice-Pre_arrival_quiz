import { describe, expect, it } from "vitest";
import { drawFirstAttempt, drawRetake } from "../src/quiz/draw.ts";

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

describe("drawRetake", () => {
  /** Draws a retake after missing the questions in these places of the first attempt. */
  function retake(kinds: string, missedPlaces: number[], random?: () => number) {
    const bank = bankOf(kinds);
    const first = drawFirstAttempt(bank);
    const missed = missedPlaces.map((place) => first[place]).filter((question) => question !== undefined);
    const drawn = drawRetake(missed, bank.filter((question) => !first.includes(question)), random);
    return { drawn, missed, right: first.filter((question) => !missed.includes(question)) };
  }
  const places = (questions: { position: number }[]) => questions.map((question) => question.position);
  const criticalIn = (questions: { isCritical: boolean }[]) => questions.filter((question) => question.isCritical).length;

  it("repeats the missed questions and fills with the normal ones of the reserve", () => {
    // The first attempt has 1 to 5, 9 and 10. The reserve has 6, 7, 8, 11 and 12.
    const { drawn } = retake("nnnnnnnncccc", [0, 1, 2, 3]);
    expect(drawn).toHaveLength(7);
    expect(places(drawn)).toEqual(expect.arrayContaining([1, 2, 3, 4, 6, 7, 8]));
  });

  it("uses critical questions of the reserve only when the normal ones run out", () => {
    const { drawn } = retake("nnnnnnnncccc", [0, 1]);
    expect(places(drawn).slice(0, 5).sort()).toEqual([1, 2, 6, 7, 8]);
    expect(places(drawn).slice(5).sort()).toEqual([11, 12]);
  });

  it("counts the missed critical questions in the maximum of 2, and leaves the critical ones at the end", () => {
    expect(places(retake("nnnnnnnncccc", [5, 6]).drawn).slice(3)).toEqual([9, 10]);
    const { drawn } = retake("nnnnnnnncccc", [6]);
    expect(drawn.map((question) => question.isCritical)).toEqual([false, false, false, true, true]);
    expect(places(drawn)).toContain(10);
  });

  it("repeats the whole attempt when everything was missed", () => {
    expect(places(retake("nnnnnnnncccc", [0, 1, 2, 3, 4, 5, 6]).drawn)).toEqual([1, 2, 3, 4, 5, 9, 10]);
  });

  it("has 5 to 7 questions, no repeats and none already right, with every allowed bank and every set of misses", () => {
    const banks = ["nnnnnnnnnnn", "nnnnnnnnnnc", "nnnnnnnnncc", "nnnnnnnnccc", "nnnnnnnnnnnn", "nnnnnnnnnncc", "nnnnnnnnnccc", "nnnnnnnncccc"];
    for (const bank of banks) {
      for (let misses = 1; misses < 2 ** 7; misses++) {
        const { drawn, missed, right } = retake(bank, [0, 1, 2, 3, 4, 5, 6].filter((place) => misses & (2 ** place)));
        expect(drawn.length).toBeGreaterThanOrEqual(5);
        expect(drawn.length).toBeLessThanOrEqual(7);
        expect(new Set(drawn).size).toBe(drawn.length);
        expect(drawn).toEqual(expect.arrayContaining(missed));
        expect(drawn.filter((question) => right.includes(question))).toEqual([]);
        expect(criticalIn(drawn)).toBeLessThanOrEqual(2);
        expect(criticalIn(drawn.slice(0, drawn.length - criticalIn(drawn)))).toBe(0);
      }
    }
  });

  it("chooses at random when the reserve has more than it needs, and the same with the same random numbers", () => {
    // 5 missed, so 2 of the 5 questions of the reserve.
    const chosen = (random?: () => number) => places(retake("nnnnnnnnnnnn", [0, 1, 2, 3, 4], random).drawn).slice(5);
    const sequence = (...numbers: number[]) => () => numbers.shift() ?? 0;
    expect(chosen(sequence(0.1, 0.2, 0.3, 0.4, 0.5))).toEqual(chosen(sequence(0.1, 0.2, 0.3, 0.4, 0.5)));
    expect(chosen(sequence(0.1, 0.2, 0.3, 0.4, 0.5))).not.toEqual(chosen(sequence(0.5, 0.4, 0.3, 0.2, 0.1)));
    const seen = new Set(Array.from({ length: 300 }, () => chosen()).flat());
    expect([...seen].sort((a, b) => a - b)).toEqual([8, 9, 10, 11, 12]);
  });

  it("also chooses the critical questions of the reserve at random", () => {
    const lastPlaces = Array.from({ length: 100 }, () => places(retake("nnnnnnnncccc", [6]).drawn).at(-1));
    expect([...new Set(lastPlaces)].sort()).toEqual([11, 12]);
  });

  it("leaves the reserve as it was", () => {
    const reserve = bankOf("nnnn");
    const copy = structuredClone(reserve);
    drawRetake(bankOf("n"), reserve, () => 0);
    expect(reserve).toEqual(copy);
  });
});
