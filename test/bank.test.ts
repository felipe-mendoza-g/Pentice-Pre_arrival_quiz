import { describe, expect, it } from "vitest";
import { addToBank, isBankReady, topUpBank } from "../src/quiz/bank.ts";
import type { ValidQuestion } from "../src/quiz/validate.ts";

const makeQuestions = (count: number, isCritical: boolean, name: string): ValidQuestion[] =>
  Array.from({ length: count }, (_, index) => ({
    text: `${name} ${index + 1}`,
    kind: "single",
    section: "Rules",
    quote: "A quote",
    options: ["a", "b", "c", "d"],
    correct: [0],
    isCritical,
  }));

const normal = (count: number, name = "normal") => makeQuestions(count, false, name);
const critical = (count: number, name = "critical") => makeQuestions(count, true, name);

const mixOf = (bank: ValidQuestion[]) => {
  const criticalCount = bank.filter((question) => question.isCritical).length;
  return { normal: bank.length - criticalCount, critical: criticalCount };
};

describe("addToBank", () => {
  it("keeps at most 4 critical questions, in the order received, and reports the extra ones", () => {
    const result = addToBank(normal(2), critical(6));

    expect(mixOf(result.bank)).toEqual({ normal: 2, critical: 4 });
    expect(result.overLimit.map((question) => question.text)).toEqual(["critical 5", "critical 6"]);
  });

  it("never goes above 12 questions", () => {
    const result = addToBank([], normal(15));
    expect(result.bank).toEqual(normal(15).slice(0, 12));
    expect(result.overLimit).toEqual([]);
  });

  it("does not let extra critical questions take the place of the ones after them", () => {
    const { bank } = addToBank([], [...critical(6), ...normal(8)]);
    expect(mixOf(bank)).toEqual({ normal: 8, critical: 4 });
  });
});

describe("isBankReady", () => {
  it.each([
    { normalCount: 8, criticalCount: 3, ready: true },
    { normalCount: 8, criticalCount: 4, ready: true },
    { normalCount: 11, criticalCount: 0, ready: true },
    { normalCount: 7, criticalCount: 4, ready: false },
    { normalCount: 8, criticalCount: 2, ready: false },
    { normalCount: 0, criticalCount: 0, ready: false },
  ])("$normalCount normal and $criticalCount critical: $ready", ({ normalCount, criticalCount, ready }) => {
    expect(isBankReady([...normal(normalCount), ...critical(criticalCount)])).toBe(ready);
  });
});

describe("topUpBank", () => {
  const spare = [...critical(4, "spare critical"), ...normal(12, "spare normal")];

  it("does not touch a bank that is ready", () => {
    const bank = [...normal(8), ...critical(3)];
    expect(topUpBank(bank, spare)).toEqual(bank);
  });

  it.each([
    { from: { normal: 7, critical: 4 }, to: { normal: 8, critical: 4 } },
    { from: { normal: 3, critical: 4 }, to: { normal: 8, critical: 4 } },
    { from: { normal: 8, critical: 1 }, to: { normal: 8, critical: 3 } },
    { from: { normal: 0, critical: 0 }, to: { normal: 8, critical: 3 } },
  ])("completes $from to $to", ({ from, to }) => {
    const bank = [...normal(from.normal), ...critical(from.critical)];
    expect(mixOf(topUpBank(bank, spare))).toEqual(to);
  });

  it("uses normal questions when there are no spare critical ones", () => {
    expect(mixOf(topUpBank([], normal(12)))).toEqual({ normal: 11, critical: 0 });
  });

  it("completes every mix the LLM can leave", () => {
    for (let normalCount = 0; normalCount <= 12; normalCount++) {
      for (let criticalCount = 0; criticalCount <= Math.min(4, 12 - normalCount); criticalCount++) {
        const bank = topUpBank([...normal(normalCount), ...critical(criticalCount)], spare);
        expect(isBankReady(bank)).toBe(true);
        expect(bank.length).toBeLessThanOrEqual(12);
        expect(mixOf(bank).critical).toBeLessThanOrEqual(4);
      }
    }
  });
});
