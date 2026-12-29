import type { Attempt } from "../db/repo.ts";

/**
 * What a guest sees while answering, with the rule to pass and which questions are critical. Every field is
 * written out one by one: a new column in the database is not shown by accident, and the correct answers and
 * the quotes stay out.
 */
export function toGuestView(attempt: Attempt, passThresholdPct: number) {
  return {
    id: attempt.id,
    /** 1, or 2 in a retake. */
    attemptNo: attempt.attemptNo,
    passRule: `${passThresholdPct}% or more and all critical questions correct`,
    status: attempt.status,
    finalScore: attempt.finalScore,
    finalPct: attempt.finalPct,
    passed: attempt.passed,
    questions: attempt.questions.map((question) => ({
      id: question.id,
      position: question.position,
      text: question.text,
      kind: question.kind,
      maxSelections: question.maxSelections,
      isCritical: question.isCritical,
      options: question.options.map(({ id, text }) => ({ id, text })),
      selectedOptionIds: question.selectedOptionIds,
    })),
  };
}

/**
 * What a guest sees after submitting: also the score, the correct answers and the rule of each question.
 */
export function toResultView(attempt: Attempt, passThresholdPct: number) {
  const view = toGuestView(attempt, passThresholdPct);
  return {
    ...view,
    questions: attempt.questions.map((question, index) => ({
      ...view.questions[index],
      score: question.score,
      correctOptionIds: question.options.filter((option) => option.isCorrect).map((option) => option.id),
      section: question.section,
      quote: question.quote,
    })),
  };
}
