import type { ValidQuestion } from "./validate.ts";

export const MAX_BANK = 12;
export const MAX_CRITICAL = 4;
const MIN_BANK = 11;
const MIN_NORMAL = 8;

export function countCritical(questions: readonly { isCritical: boolean }[]): number {
  return questions.filter((question) => question.isCritical).length;
}

/** Enough questions for a first attempt of 7 and a retake of at least 5. */
export function isBankReady(bank: readonly ValidQuestion[]): boolean {
  return bank.length >= MIN_BANK && bank.length - countCritical(bank) >= MIN_NORMAL;
}

/** Adds questions in order until the bank is full. Critical ones over the limit are returned apart. */
export function addToBank(bank: readonly ValidQuestion[], candidates: readonly ValidQuestion[]) {
  const result = { bank: [...bank], overLimit: [] as ValidQuestion[] };
  for (const question of candidates) {
    if (result.bank.length >= MAX_BANK) break;
    const overLimit = question.isCritical && countCritical(result.bank) >= MAX_CRITICAL;
    (overLimit ? result.overLimit : result.bank).push(question);
  }
  return result;
}

/** Completes a bank with spare questions: first the minimum of normal ones, then critical ones, then any. */
export function topUpBank(bank: readonly ValidQuestion[], spare: readonly ValidQuestion[]): ValidQuestion[] {
  const spareNormal = spare.filter((question) => !question.isCritical);
  const spareCritical = spare.filter((question) => question.isCritical);
  const missingNormal = Math.max(0, MIN_NORMAL - (bank.length - countCritical(bank)));

  let result = addToBank(bank, spareNormal.slice(0, missingNormal)).bank;
  for (const question of [...spareCritical, ...spareNormal.slice(missingNormal)]) {
    if (result.length >= MIN_BANK) break;
    result = addToBank(result, [question]).bank;
  }
  return result;
}
