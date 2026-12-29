import { describe, expect, it } from "vitest";
import { countMarks, questionWeight, scoreAttempt, scoreQuestion } from "../src/scoring.ts";

const PASS_THRESHOLD = 75;

const positions = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

const sumOfWeights = (count: number) =>
  positions(count).reduce((sum, position) => sum + questionWeight(position), 0);

/** Builds an attempt where every question scores 4 except the missed positions. */
function buildAttempt(options: {
  count: number;
  missed?: number[];
  missedScore?: number;
  critical?: number[];
}) {
  const { count, missed = [], missedScore = 0, critical = [] } = options;
  return positions(count).map((position) => ({
    score: missed.includes(position) ? missedScore : 4,
    weight: questionWeight(position),
    isCritical: critical.includes(position),
  }));
}

/** Equal weights and no critical questions, so the percentage is easy to follow. */
const equalWeights = (scores: number[]) =>
  scores.map((score) => ({ score, weight: 1, isCritical: false }));

describe("countMarks", () => {
  it.each([
    { name: "nothing marked", selected: [], correct: ["a", "b"], correctMarked: 0, wrongMarked: 0 },
    { name: "one correct", selected: ["a"], correct: ["a", "b"], correctMarked: 1, wrongMarked: 0 },
    { name: "both correct, any order", selected: ["b", "a"], correct: ["a", "b"], correctMarked: 2, wrongMarked: 0 },
    { name: "one correct and one incorrect", selected: ["a", "c"], correct: ["a", "b"], correctMarked: 1, wrongMarked: 1 },
    { name: "two incorrect", selected: ["c", "d"], correct: ["a", "b"], correctMarked: 0, wrongMarked: 2 },
    { name: "a repeated correct id", selected: ["a", "a"], correct: ["a", "b"], correctMarked: 1, wrongMarked: 0 },
    { name: "a repeated incorrect id", selected: ["c", "c"], correct: ["a", "b"], correctMarked: 0, wrongMarked: 1 },
  ])("counts $name", ({ selected, correct, correctMarked, wrongMarked }) => {
    expect(countMarks(selected, correct)).toEqual({ correctMarked, wrongMarked });
  });
});

describe("scoreQuestion", () => {
  it.each([
    { name: "the correct option", correctMarked: 1, wrongMarked: 0, expected: 4 },
    { name: "an incorrect option", correctMarked: 0, wrongMarked: 1, expected: 0 },
    { name: "the correct option and another", correctMarked: 1, wrongMarked: 1, expected: 0 },
    { name: "no answer", correctMarked: 0, wrongMarked: 0, expected: 0 },
  ])("single: $name scores $expected", ({ correctMarked, wrongMarked, expected }) => {
    expect(scoreQuestion({ kind: "single", correctMarked, wrongMarked, totalCorrect: 1 })).toBe(expected);
  });

  it.each([
    { name: "1 correct", correctMarked: 1, wrongMarked: 0, expected: 2 },
    { name: "2 correct", correctMarked: 2, wrongMarked: 0, expected: 4 },
    { name: "1 correct and 1 incorrect", correctMarked: 1, wrongMarked: 1, expected: 2 },
    { name: "2 incorrect", correctMarked: 0, wrongMarked: 2, expected: 0 },
    { name: "no answer", correctMarked: 0, wrongMarked: 0, expected: 0 },
  ])("multi: $name scores $expected", ({ correctMarked, wrongMarked, expected }) => {
    expect(scoreQuestion({ kind: "multi", correctMarked, wrongMarked, totalCorrect: 2 })).toBe(expected);
  });

  it("multi: divides by the total of correct options, as in the brief", () => {
    expect(scoreQuestion({ kind: "multi", correctMarked: 1, wrongMarked: 0, totalCorrect: 4 })).toBe(1);
  });

  it("multi: keeps the decimals of a proportional score", () => {
    const score = scoreQuestion({ kind: "multi", correctMarked: 1, wrongMarked: 0, totalCorrect: 3 });
    expect(score).toBeCloseTo(4 / 3, 10);
  });

  it.each(["single", "multi"] as const)("%s: rejects a question without correct options", (kind) => {
    const question = { kind, correctMarked: 0, wrongMarked: 0, totalCorrect: 0 };
    expect(() => scoreQuestion(question)).toThrow(RangeError);
  });
});

describe("questionWeight", () => {
  it.each([
    { position: 1, expected: 1 },
    { position: 2, expected: 1.1 },
    { position: 5, expected: 1.4641 },
    { position: 7, expected: 1.771561 },
    { position: 8, expected: 1.9487171 },
  ])("position $position weighs $expected", ({ position, expected }) => {
    expect(questionWeight(position)).toBeCloseTo(expected, 7);
  });

  it.each([
    { count: 5, expected: 6.1051 },
    { count: 7, expected: 9.4872 },
    { count: 8, expected: 11.4359 },
  ])("the weights of $count questions add up to $expected", ({ count, expected }) => {
    expect(sumOfWeights(count)).toBeCloseTo(expected, 4);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects position %s", (position) => {
    expect(() => questionWeight(position)).toThrow(RangeError);
  });
});

describe("scoreAttempt: score and percentage", () => {
  it.each([
    { name: "5 questions, all right", count: 5, missed: [], finalScore: 4, finalPct: 100, passed: true },
    { name: "5 questions, all wrong", count: 5, missed: [1, 2, 3, 4, 5], finalScore: 0, finalPct: 0, passed: false },
    { name: "5 questions, only the last one missed", count: 5, missed: [5], finalScore: 3.0407, finalPct: 76, passed: true },
    { name: "5 questions, only the first one missed", count: 5, missed: [1], finalScore: 3.3448, finalPct: 83.6, passed: true },
    { name: "7 questions, 1 and 2 missed", count: 7, missed: [1, 2], finalScore: 3.1146, finalPct: 77.9, passed: true },
    { name: "7 questions, 4 and 5 missed", count: 7, missed: [4, 5], finalScore: 2.8215, finalPct: 70.5, passed: false },
  ])("$name: $finalScore, $finalPct%, passed $passed", ({ count, missed, finalScore, finalPct, passed }) => {
    const result = scoreAttempt(buildAttempt({ count, missed }), PASS_THRESHOLD);
    expect(result).toEqual({ finalScore, finalPct, passed });
  });

  it("uses the weights it receives, not the ones of the formula", () => {
    const questions = [
      { score: 4, weight: 1, isCritical: false },
      { score: 0, weight: 3, isCritical: false },
    ];
    expect(scoreAttempt(questions, PASS_THRESHOLD)).toEqual({ finalScore: 1, finalPct: 25, passed: false });
  });

  it("calculates the percentage from the exact score, not from the rounded one", () => {
    const questions = [4, 4, 0, 2, 0, 0, 0].map((score, index) => ({
      score,
      weight: questionWeight(index + 1),
      isCritical: false,
    }));
    expect(scoreAttempt(questions, PASS_THRESHOLD)).toEqual({ finalScore: 1.166, finalPct: 29.1, passed: false });
  });

  it("rejects weights that arrive as text, as some database drivers return them", () => {
    const questions = ["1.0", "1.1"].map((text) => ({
      score: 4,
      weight: text as unknown as number,
      isCritical: false,
    }));
    expect(() => scoreAttempt(questions, PASS_THRESHOLD)).toThrow(RangeError);
  });

  it("rejects an attempt without questions", () => {
    expect(() => scoreAttempt([], PASS_THRESHOLD)).toThrow(RangeError);
  });
});

describe("scoreAttempt: pass threshold", () => {
  it("passes with a percentage exactly at the threshold", () => {
    const result = scoreAttempt(equalWeights([4, 4, 4, 0]), PASS_THRESHOLD);
    expect(result).toEqual({ finalScore: 3, finalPct: 75, passed: true });
  });

  // The only mix of 0, 2 and 4 in 7 questions that lands between 74.95% and 75%.
  const scoresAt7496 = [2, 4, 0, 2, 4, 4, 4];
  const attemptAt7496 = (scores: number[]) =>
    scores.map((score, index) => ({ score, weight: questionWeight(index + 1), isCritical: index >= 5 }));

  it("passes with 74.96%, because it is shown as 75.0%", () => {
    const result = scoreAttempt(attemptAt7496(scoresAt7496), PASS_THRESHOLD);
    expect(result).toEqual({ finalScore: 2.9984, finalPct: 75, passed: true });
  });

  it("fails with 74.9%, the closest value shown below the threshold", () => {
    const questions = [
      { score: 4, weight: 7494, isCritical: false },
      { score: 0, weight: 2506, isCritical: false },
    ];
    expect(scoreAttempt(questions, PASS_THRESHOLD)).toEqual({ finalScore: 2.9976, finalPct: 74.9, passed: false });
  });

  it("fails with 75.0% shown when the missed question is critical", () => {
    const questions = attemptAt7496(scoresAt7496).map((question) => ({
      ...question,
      isCritical: question.score === 0,
    }));
    expect(scoreAttempt(questions, PASS_THRESHOLD)).toEqual({ finalScore: 2.9984, finalPct: 75, passed: false });
  });

  it.each([
    { threshold: 70, passed: true },
    { threshold: 75, passed: false },
  ])("70.5% with a threshold of $threshold: passed $passed", ({ threshold, passed }) => {
    const questions = buildAttempt({ count: 7, missed: [4, 5] });
    expect(scoreAttempt(questions, threshold).passed).toBe(passed);
  });
});

describe("scoreAttempt: critical questions", () => {
  it("5 questions, only the last one missed: does not pass if it is critical", () => {
    const questions = buildAttempt({ count: 5, missed: [5], critical: [5] });
    expect(scoreAttempt(questions, PASS_THRESHOLD)).toEqual({ finalScore: 3.0407, finalPct: 76, passed: false });
  });

  it("a critical question with a partial score counts as missed", () => {
    const questions = buildAttempt({ count: 7, missed: [7], missedScore: 2, critical: [6, 7] });
    expect(scoreAttempt(questions, PASS_THRESHOLD)).toEqual({ finalScore: 3.6265, finalPct: 90.7, passed: false });
  });

  it("passes when the critical questions are right and another one is missed", () => {
    const questions = buildAttempt({ count: 7, missed: [1], critical: [6, 7] });
    expect(scoreAttempt(questions, PASS_THRESHOLD).passed).toBe(true);
  });

  it("does not pass below the threshold even with the critical questions right", () => {
    const questions = buildAttempt({ count: 7, missed: [4, 5], critical: [6, 7] });
    expect(scoreAttempt(questions, PASS_THRESHOLD).passed).toBe(false);
  });
});

describe("scoreAttempt: determinism", () => {
  it("gives the same result twice and does not change its input", () => {
    const questions = buildAttempt({ count: 7, missed: [2], critical: [6, 7] });
    const copy = structuredClone(questions);

    const first = scoreAttempt(questions, PASS_THRESHOLD);
    const second = scoreAttempt(questions, PASS_THRESHOLD);

    expect(second).toEqual(first);
    expect(questions).toEqual(copy);
  });
});
