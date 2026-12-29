import { describe, expect, it } from "vitest";
import { findDisagreements } from "../src/quiz/review.ts";
import type { ValidQuestion } from "../src/quiz/validate.ts";

const question = (text: string, correct: number[]): ValidQuestion => ({
  text,
  kind: correct.length === 1 ? "single" : "multi",
  section: "Noise",
  quote: "Quiet hours are 10:00 PM to 8:00 AM every day.",
  options: ["One", "Two", "Three", "Four"],
  correct,
  isCritical: false,
});
const bank = [question("first", [0]), question("second", [3, 1])];
const review = (...answers: unknown[]) => JSON.stringify({ answers });
const texts = (raw: string) => findDisagreements(raw, bank)?.map(({ question }) => question.text);

describe("findDisagreements", () => {
  it("finds nothing when the reviewer chose the same options, in any order", () => {
    expect(texts(review({ id: 2, right: ["B", "D"] }, { id: 1, right: ["A"] }))).toEqual([]);
  });

  it.each([
    ["another option", ["B"]],
    ["one option more", ["A", "C"]],
    ["no option", []],
  ])("finds the question where the reviewer chose %s", (_case, right) => {
    expect(texts(review({ id: 1, right }, { id: 2, right: ["B", "D"] }))).toEqual(["first"]);
  });

  it("finds a multi question where the reviewer chose only one of the two", () => {
    expect(texts(review({ id: 1, right: ["A"] }, { id: 2, right: ["B"] }))).toEqual(["second"]);
  });

  it("finds a multi question where only one of the two options is the same", () => {
    expect(texts(review({ id: 1, right: ["A"] }, { id: 2, right: ["A", "B"] }))).toEqual(["second"]);
  });

  it("tells which options the reviewer chose, in the order of the question", () => {
    const found = findDisagreements(review({ id: 1, right: ["C", "A"] }, { id: 2, right: [] }), bank);
    expect(found).toEqual([
      { question: bank[0], chosen: ["One", "Three"] },
      { question: bank[1], chosen: [] },
    ]);
  });

  it("does not mind a repeated letter", () => {
    expect(texts(review({ id: 1, right: ["A", "A"] }, { id: 2, right: ["B", "D"] }))).toEqual([]);
  });

  it.each([
    ["text", "The questions are fine."],
    ["JSON that was cut", '{"answers":[{"id":1,'],
    ["another shape", '{"questions":[]}'],
    ["a letter that is not an option", review({ id: 1, right: ["E"] })],
    ["null", "null"],
    ["a review without answers", review()],
    ["a review that left out a question", review({ id: 1, right: ["A"] })],
    ["ids that start at 0", review({ id: 0, right: ["A"] }, { id: 1, right: ["B", "D"] })],
  ])("is undefined for %s", (_case, raw) => {
    expect(findDisagreements(raw, bank)).toBeUndefined();
  });
});
