import type { QuestionKind } from "../scoring.ts";

const QUESTIONS_PER_ATTEMPT = 7;
const MAX_CRITICAL_PER_ATTEMPT = 2;
const FIRST_NORMAL = QUESTIONS_PER_ATTEMPT - MAX_CRITICAL_PER_ATTEMPT;

interface BankQuestion {
  position: number;
  isCritical: boolean;
  kind: QuestionKind;
}

/**
 * The same 7 questions for every guest, with no randomness: the first normal ones of the bank and then up to
 * 2 critical ones. If the bank has fewer than 2 critical ones, more normal ones take their place.
 */
export function drawFirstAttempt<Question extends BankQuestion>(bank: readonly Question[]): Question[] {
  const inOrder = bank.toSorted((a, b) => a.position - b.position);
  const critical = inOrder.filter((question) => question.isCritical).slice(0, MAX_CRITICAL_PER_ATTEMPT);
  const normal = multiInFirstFive(inOrder.filter((question) => !question.isCritical));
  const drawn = [...normal.slice(0, QUESTIONS_PER_ATTEMPT - critical.length), ...critical];
  if (drawn.length < QUESTIONS_PER_ATTEMPT) {
    throw new Error(`The bank is too small for an attempt of ${QUESTIONS_PER_ATTEMPT} questions`);
  }
  return drawn;
}

/** If the first multi question comes later, it moves to fifth place, so that every attempt has one if possible. */
function multiInFirstFive<Question extends BankQuestion>(normal: readonly Question[]): Question[] {
  const place = normal.findIndex((question) => question.kind === "multi");
  if (place < FIRST_NORMAL) return [...normal];
  return normal.toSpliced(place, 1).toSpliced(FIRST_NORMAL - 1, 0, ...normal.slice(place, place + 1));
}
