import type { Db, Queryable } from "./db/client.ts";
import {
  type Attempt,
  type AttemptQuestion,
  type AttemptStatus,
  closeAttempt,
  findCurrentQuiz,
  findLatestAttempt,
  getAttempt,
  getQuiz,
  findRetake,
  type Guest,
  insertAttempt,
  insertAttemptQuestions,
  insertRetake,
  lockAttempt,
  type StoredQuestion,
  upsertAnswer,
} from "./db/repo.ts";
import { countCritical } from "./quiz/bank.ts";
import { drawFirstAttempt, drawRetake } from "./quiz/draw.ts";
import { countMarks, MAX_SCORE, questionWeight, scoreAttempt, scoreQuestion } from "./scoring.ts";

export type AttemptErrorKind =
  | "not_found"
  | "quiz_unavailable"
  | "already_submitted"
  | "invalid_answer"
  | "unanswered"
  | "not_submitted"
  | "already_passed"
  | "already_retaken";

/** A request that the attempt does not allow. The API turns the kind into a status code. */
export class AttemptError extends Error {
  override name = "AttemptError";
  readonly kind: AttemptErrorKind;
  /** The attempt to use instead, when there is one. */
  readonly attemptId: string | undefined;

  constructor(kind: AttemptErrorKind, message: string, attemptId?: string) {
    super(message);
    this.kind = kind;
    this.attemptId = attemptId;
  }
}

export interface StartedAttempt {
  id: string;
  status: AttemptStatus;
  /** Only in a new attempt: true when the link of the guest was for older rules. */
  rulesUpdated?: boolean;
}

/**
 * Starts the first attempt and freezes its questions, or returns the attempt that this reservation already has
 * in the building, also when the rules changed after it started. A new attempt always uses the current quiz of the
 * building. We never send a new guest a quiz built from outdated rules; a guest who already started keeps their
 * attempt's quiz, including the retake.
 */
export async function startAttempt(db: Db, guest: Guest): Promise<StartedAttempt> {
  return db.tx(async (tx) => {
    const { building } = (await getQuiz(tx, guest.quizId)) ?? notFound();
    const existing = await findLatestAttempt(tx, building, guest.reservationCode);
    if (existing) return existing;

    const current = (await findCurrentQuiz(tx, guest.quizId)) ?? quizUnavailable();
    const questions = drawFirstAttempt((await getQuiz(tx, current.id))?.questions ?? notFound());
    const id = await insertAttempt(tx, building, { ...guest, quizId: current.id }, countCritical(questions));
    if (!id) return (await findLatestAttempt(tx, building, guest.reservationCode)) ?? notFound();
    await freezeQuestions(tx, id, questions);
    return { id, status: "in_progress", rulesUpdated: !current.hasSameRules };
  });
}

/**
 * Starts the only retake of an attempt that did not pass, with the questions that it missed and others that the
 * guest has not seen. It uses the same quiz, also when the rules changed. The first attempt does not change.
 */
export async function startRetake(db: Db, attemptId: string): Promise<string> {
  return db.tx(async (tx) => {
    await lockAttempt(tx, attemptId);
    const attempt = (await getAttempt(tx, attemptId)) ?? notFound();
    const retakeId = attempt.attemptNo > 1 ? attempt.id : await findRetake(tx, attemptId);
    if (retakeId) throw new AttemptError("already_retaken", "This reservation already used its retake", retakeId);
    if (attempt.status !== "submitted") {
      throw new AttemptError("not_submitted", "This attempt is still open: submit it before the retake");
    }
    if (attempt.passed) throw new AttemptError("already_passed", "This attempt passed, so it does not need a retake");

    const missed = attempt.questions.filter((question) => (question.score ?? 0) < MAX_SCORE);
    const quiz = (await getQuiz(tx, attempt.quizId)) ?? notFound();
    const seen = new Set(attempt.questions.map((question) => question.id));
    const reserve = quiz.questions.filter((question) => !seen.has(question.id));
    const questions = drawRetake<StoredQuestion>(missed, reserve);
    const id = await insertRetake(tx, attemptId, countCritical(questions));
    await freezeQuestions(tx, id, questions);
    return id;
  });
}

async function freezeQuestions(tx: Queryable, attemptId: string, questions: readonly StoredQuestion[]): Promise<void> {
  const frozen = questions.map(({ id }, index) => ({
    id,
    position: index + 1,
    weight: questionWeight(index + 1),
  }));
  await insertAttemptQuestions(tx, attemptId, frozen);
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
    if (missing > 0) {
      throw new AttemptError("unanswered", `${missing} ${missing === 1 ? "question has" : "questions have"} no answer yet`);
    }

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

/** The current rules have no quiz, or it is still being made. */
function quizUnavailable(): never {
  const message = "We could not load your quiz. Please try again later or contact the front desk.";
  throw new AttemptError("quiz_unavailable", message);
}

function notFound(): never {
  throw new AttemptError("not_found", "This quiz, attempt or question does not exist");
}
