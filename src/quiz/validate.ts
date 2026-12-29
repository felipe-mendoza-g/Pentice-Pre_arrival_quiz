import { inventsConsequence, isCriticalRule } from "./critical.ts";
import { cleanQuote, findRule, type Rule } from "./findRule.ts";
import { type DraftQuestion, draftQuestionSchema, llmAnswerSchema } from "./schema.ts";
import { findNumbers, normalizeText, numbersKey, optionKey } from "./text.ts";

export type RejectReason =
  | "invalid_json"
  | "invalid_shape"
  | "wrong_correct_count"
  | "repeated_options"
  | "quote_too_short"
  | "quote_not_found"
  | "number_not_in_quote"
  | "invented_consequence"
  | "critical_not_single"
  | "repeated_question";

/** A question that passed every check. Its section and isCritical are set by code. */
export type ValidQuestion = DraftQuestion & { isCritical: boolean };

export type QuestionCheck = { ok: true; question: ValidQuestion } | { ok: false; reason: RejectReason };

export interface Rejection {
  reason: RejectReason;
  text?: string;
}

export interface OutputCheck {
  accepted: ValidQuestion[];
  rejected: Rejection[];
}

const MIN_QUOTE_LENGTH = 20;
const CORRECT_COUNT = { single: 1, multi: 2 };

/** Checks one candidate against the rules and the questions already in the bank. Never throws. */
export function validateQuestion(
  candidate: unknown,
  markdown: string,
  inBank: readonly DraftQuestion[] = [],
): QuestionCheck {
  const parsed = draftQuestionSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, reason: "invalid_shape" };
  const question = parsed.data;

  const formProblem = findFormProblem(question);
  if (formProblem) return { ok: false, reason: formProblem };

  const rule = findRule(markdown, question.quote);
  if (!rule) return { ok: false, reason: "quote_not_found" };

  const isCritical = isCriticalRule(rule.sentence);
  if (!numbersAreInQuote(question)) return { ok: false, reason: "number_not_in_quote" };
  if (correctOptions(question).some((answer) => inventsConsequence(answer, rule.sentence))) {
    return { ok: false, reason: "invented_consequence" };
  }
  if (isCritical && question.kind !== "single") return { ok: false, reason: "critical_not_single" };
  if (inBank.some((other) => isSameQuestion(question, rule, other, markdown))) {
    return { ok: false, reason: "repeated_question" };
  }
  return { ok: true, question: { ...question, section: rule.section, isCritical } };
}

/** Parses the raw LLM answer and checks every question on its own. Never throws. */
export function validateLlmOutput(
  raw: string,
  markdown: string,
  inBank: readonly DraftQuestion[] = [],
): OutputCheck {
  const json = parseJson(raw);
  if (!json.ok) return { accepted: [], rejected: [{ reason: "invalid_json" }] };
  const answer = llmAnswerSchema.safeParse(json.value);
  if (!answer.success) return { accepted: [], rejected: [{ reason: "invalid_shape" }] };

  const output: OutputCheck = { accepted: [], rejected: [] };
  for (const candidate of answer.data.questions) {
    const check = validateQuestion(candidate, markdown, [...inBank, ...output.accepted]);
    if (check.ok) output.accepted.push(check.question);
    else output.rejected.push({ reason: check.reason, ...textOf(candidate) });
  }
  return output;
}

/** Problems that can be seen without reading the rules. */
function findFormProblem({ kind, correct, options, quote }: DraftQuestion): RejectReason | undefined {
  if (correct.length !== CORRECT_COUNT[kind]) return "wrong_correct_count";
  if (new Set(options.map(optionKey)).size < options.length) return "repeated_options";
  if (cleanQuote(quote).length < MIN_QUOTE_LENGTH) return "quote_too_short";
  return undefined;
}

function numbersAreInQuote(question: DraftQuestion): boolean {
  const quoted = findNumbers(question.quote);
  return correctOptions(question).every((option) => [...findNumbers(option)].every((number) => quoted.has(number)));
}

/** Same text, or the same rule with the same answer in other words. */
function isSameQuestion(question: DraftQuestion, rule: Rule, other: DraftQuestion, markdown: string): boolean {
  if (normalizeText(question.text) === normalizeText(other.text)) return true;
  return hasSameAnswer(question, other) && findRule(markdown, other.quote)?.sentence === rule.sentence;
}

/** Same words, or the same numbers in other words, such as "4:00 PM" and "At 4 PM". */
function hasSameAnswer(question: DraftQuestion, other: DraftQuestion): boolean {
  const [answer, otherAnswer] = [correctOptions(question), correctOptions(other)];
  const numbers = numbersKey(answer.join(" | "));
  return wordsKey(answer) === wordsKey(otherAnswer) || (numbers !== "" && numbers === numbersKey(otherAnswer.join(" | ")));
}

function wordsKey(options: readonly string[]): string {
  return options.map(optionKey).sort().join("|");
}

function correctOptions({ options, correct }: DraftQuestion): string[] {
  return options.filter((_option, index) => correct.includes(index));
}

// The null character and half of an emoji: valid in JSON, but Postgres does not store them.
const NOT_STORABLE = /\0|\p{Surrogate}/gu;

function parseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value = JSON.parse(raw, (_key, item) => (typeof item === "string" ? item.replace(NOT_STORABLE, "") : item));
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

/** Keeps the question text in the log when there is one, to see what the LLM got wrong. */
function textOf(candidate: unknown): { text?: string } {
  const hasText = typeof candidate === "object" && candidate !== null && "text" in candidate;
  return hasText && typeof candidate.text === "string" ? { text: candidate.text } : {};
}
