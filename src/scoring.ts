/** Scoring formulas from the brief. Pure functions: no I/O, no dates, no randomness. */

export type QuestionKind = "single" | "multi";

export interface QuestionMarks {
  kind: QuestionKind;
  correctMarked: number;
  wrongMarked: number;
  totalCorrect: number;
}

export interface ScoredQuestion {
  score: number;
  weight: number;
  isCritical: boolean;
}

export interface AttemptResult {
  finalScore: number;
  finalPct: number;
  passed: boolean;
}

/** Points of a question with every correct option marked. */
export const MAX_SCORE = 4;
const WEIGHT_GROWTH = 1.1;

/** Counts how many marked options are correct and incorrect. A repeated id counts once. */
export function countMarks(selectedIds: readonly string[], correctIds: readonly string[]) {
  const selected = new Set(selectedIds);
  const correct = new Set(correctIds);
  const correctMarked = [...selected].filter((id) => correct.has(id)).length;
  return { correctMarked, wrongMarked: selected.size - correctMarked };
}

/** Score of one question: all or nothing for single, proportional to the correct marks for multi. */
export function scoreQuestion({ kind, correctMarked, wrongMarked, totalCorrect }: QuestionMarks): number {
  if (totalCorrect < 1) throw new RangeError("A question needs at least one correct option");
  if (kind === "single") return correctMarked === 1 && wrongMarked === 0 ? MAX_SCORE : 0;
  return (MAX_SCORE * correctMarked) / totalCorrect;
}

/** Geometric weight: 1.0 for the first question and 10% more for each one after it. */
export function questionWeight(position: number): number {
  if (!Number.isInteger(position) || position < 1) {
    throw new RangeError("A position must be a whole number starting at 1");
  }
  return WEIGHT_GROWTH ** (position - 1);
}

/**
 * Weighted average of the scores. Passing needs every critical question right and the threshold,
 * compared with the percentage that is shown (one decimal).
 */
export function scoreAttempt(questions: readonly ScoredQuestion[], passThresholdPct: number): AttemptResult {
  if (questions.length === 0) throw new RangeError("An attempt needs at least one question");
  const totalWeight = sum(questions.map((question) => question.weight));
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) throw new RangeError("Weights must be positive numbers");
  const weightedScore = sum(questions.map((question) => question.weight * question.score));
  const score = weightedScore / totalWeight;
  const finalPct = roundTo((score / MAX_SCORE) * 100, 1);
  const missedCritical = questions.some((question) => question.isCritical && question.score < MAX_SCORE);
  return {
    finalScore: roundTo(score, 4),
    finalPct,
    passed: finalPct >= passThresholdPct && !missedCritical,
  };
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
