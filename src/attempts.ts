import type { Db } from "./db/client.ts";
import {
  type Attempt,
  type AttemptQuestion,
  type AttemptStatus,
  closeAttempt,
  findLatestAttempt,
  getAttempt,
  getQuiz,
  type Guest,
  insertAttempt,
  insertAttemptQuestions,
  lockAttempt,
  type StoredQuestion,
  upsertAnswer,
} from "./db/repo.ts";
import { drawFirstAttempt } from "./quiz/draw.ts";
import { countMarks, questionWeight, scoreAttempt, scoreQuestion } from "./scoring.ts";

export type AttemptErrorKind = "not_found" | "already_submitted" | "invalid_answer" | "unanswered";

/** A request that the attempt does not allow. The API turns the kind into a status code. */
export class AttemptError extends Error {
  override name = "AttemptError";
  readonly kind: AttemptErrorKind;

  constructor(kind: AttemptErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

const MAX_SCORE = 4;

/**
 * Starts the first attempt and freezes its questions, or returns the attempt that this reservation already has
 * in the building, also when the rules changed after it started.
 */
export async function startAttempt(db: Db, guest: Guest): Promise<{ id: string; status: AttemptStatus }> {
  return db.tx(async (tx) => {
    const quiz = (await getQuiz(tx, guest.quizId)) ?? notFound();
    const existing = await findLatestAttempt(tx, quiz.sourceUrl, guest.reservationCode);
    if (existing) return existing;

    const questions = drawFirstAttempt(quiz.questions);
    const criticalCount = questions.filter((question) => question.isCritical).length;
    const id = await insertAttempt(tx, quiz.sourceUrl, guest, criticalCount);
    if (!id) return (await findLatestAttempt(tx, quiz.sourceUrl, guest.reservationCode)) ?? notFound();
    const frozen = questions.map((question, index) => ({
      id: question.id,
      position: index + 1,
      weight: questionWeight(index + 1),
    }));
    await insertAttemptQuestions(tx, id, frozen);
    return { id, status: "in_progress" };
  });
}

/** Saves or replaces the answer to one question. */
export async function saveAnswer(
  db: Db,
  attemptId: string,
  questionId: string,
  optionIds: readonly string[],
): Promise<void> {
  await db.tx(async (tx) => {
    const status = await lockAttempt(tx, attemptId);
    if (status === "submitted") {
      throw new AttemptError("already_submitted", "This attempt was already submitted and cannot change");
    }
    const attempt = await getAttempt(tx, attemptId);
    const question = attempt?.questions.find(({ id }) => id === questionId) ?? notFound();
    checkMarks(question, optionIds);
    await upsertAnswer(tx, attemptId, questionId, optionIds);
  });
}

/** Scores the attempt and closes it. Repeating it returns the stored result. */
export async function submitAttempt(db: Db, attemptId: string, passThresholdPct: number): Promise<Attempt> {
  return db.tx(async (tx) => {
    await lockAttempt(tx, attemptId);
    const attempt = (await getAttempt(tx, attemptId)) ?? notFound();
    if (attempt.status === "submitted") return attempt;

    const missing = attempt.questions.filter((question) => !question.selectedOptionIds).length;
    if (missing > 0) throw new AttemptError("unanswered", `${missing} questions have no answer yet`);

    const scored = attempt.questions.map((question) => ({ ...question, score: scoreAnswer(question) }));
    const scores = scored.map(({ id, score }) => ({ questionId: id, score, isWrong: score < MAX_SCORE }));
    await closeAttempt(tx, attemptId, scores, scoreAttempt(scored, passThresholdPct));
    return (await getAttempt(tx, attemptId)) ?? notFound();
  });
}

function checkMarks({ options, maxSelections }: StoredQuestion, optionIds: readonly string[]): void {
  const allowed = new Set(options.map((option) => option.id));
  if (optionIds.length < 1 || optionIds.length > maxSelections) {
    throw new AttemptError("invalid_answer", `This question needs ${maxSelections === 1 ? "1 marked option" : "1 or 2 marked options"}`);
  }
  if (new Set(optionIds).size < optionIds.length || !optionIds.every((id) => allowed.has(id))) {
    throw new AttemptError("invalid_answer", "Mark different options of this question");
  }
}

function scoreAnswer({ kind, options, selectedOptionIds }: AttemptQuestion): number {
  const correctIds = options.filter((option) => option.isCorrect).map((option) => option.id);
  return scoreQuestion({ kind, ...countMarks(selectedOptionIds ?? [], correctIds), totalCorrect: correctIds.length });
}

function notFound(): never {
  throw new AttemptError("not_found", "This quiz, attempt or question does not exist");
}
