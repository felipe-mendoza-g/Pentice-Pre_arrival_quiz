import type { Attempt } from "../db/repo.ts";

/**
 * What a guest sees while answering. Every field is written out one by one: a new column in the database is
 * not shown by accident, and the correct answers and the quotes stay out.
 */
export function toGuestView(attempt: Attempt) {
  return {
    id: attempt.id,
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
      options: question.options.map(({ id, text }) => ({ id, text })),
      selectedOptionIds: question.selectedOptionIds,
    })),
  };
}

/**
 * What a guest sees after submitting: also the score, the correct answers and the rule of each question, and
 * which ones were critical, because missing one of those fails the quiz with any score.
 */
export function toResultView(attempt: Attempt) {
  const view = toGuestView(attempt);
  return {
    ...view,
    questions: attempt.questions.map((question, index) => ({
      ...view.questions[index],
      isCritical: question.isCritical,
      score: question.score,
      correctOptionIds: question.options.filter((option) => option.isCorrect).map((option) => option.id),
      section: question.section,
      quote: question.quote,
    })),
  };
}
