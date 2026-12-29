import { splitBlocks, splitSections, splitSentences } from "../sources/sections.ts";
import type { DraftQuestion } from "./schema.ts";
import { numbersKey, optionKey } from "./text.ts";

/** A value with a number, in bold in the rules, with the sentence it comes from. */
interface BoldValue {
  value: string;
  section: string;
  sentence: string;
  /** The sentence with this value replaced by a blank. */
  blanked: string;
}

type ValueType = "time" | "time range" | "amount" | "other";

const BOLD = /\*\*([^*]+)\*\*/g;
const TIME = /\d{1,2}:\d{2}|\d\s*[ap]\.?m\b/gi;
const AMOUNT = /[$€£]\s?\d|\d\s?([$€£]|(usd|eur|gbp|cop)\b)/i;
const WRONG_OPTIONS = 3;
// Far more than a bank needs. It keeps the work small with a huge file.
const MAX_VALUES = 60;

/**
 * Builds questions without an LLM: each bold value with a number becomes the blank of its own sentence, and the
 * wrong options are other bold values of the same type. The same rules always give the same questions.
 * Each sentence is used once: a second question would show the answer of the first one.
 */
export function deterministicQuestions(markdown: string): DraftQuestion[] {
  const values = findBoldValues(markdown).filter(isUsable).slice(0, MAX_VALUES);
  const usedSentences = new Set<string>();
  return values
    .map((bold, index) => ({ bold, wrong: pickWrongOptions(values, index) }))
    .filter(({ bold, wrong }) => {
      if (wrong.length < WRONG_OPTIONS || usedSentences.has(bold.sentence)) return false;
      usedSentences.add(bold.sentence);
      return true;
    })
    .map(({ bold, wrong }, index) => buildQuestion(bold, wrong, index % (WRONG_OPTIONS + 1)));
}

function findBoldValues(markdown: string): BoldValue[] {
  return splitSections(markdown).flatMap(({ title, text }) =>
    splitBlocks(text)
      .flatMap(splitSentences)
      .flatMap((sentence) =>
        [...sentence.matchAll(BOLD)].map((match) => ({
          value: match[1] ?? "",
          section: title,
          sentence: withoutBold(sentence),
          blanked: withoutBold(`${sentence.slice(0, match.index)}____${sentence.slice(match.index + match[0].length)}`),
        })),
      ),
  );
}

/** Emphasis such as "**not allowed**" has no number, and blanking a full sentence leaves no question. */
function isUsable({ value, sentence }: BoldValue): boolean {
  return numbersKey(value) !== "" && value !== sentence;
}

/** Values of the same type, starting with the ones after the answer. Ranges and single times mix only if needed. */
function pickWrongOptions(values: readonly BoldValue[], answerIndex: number): string[] {
  const answer = values[answerIndex]?.value ?? "";
  const others = [...values.slice(answerIndex + 1), ...values.slice(0, answerIndex)]
    .map(({ value }) => value)
    // "$18" and "$18 each" could both be right.
    .filter((value) => numbersKey(value) !== numbersKey(answer));
  const sameType = others.filter((value) => typeOf(value) === typeOf(answer));
  const similarType = others.filter((value) => isTime(value) && isTime(answer));
  return uniqueOptions([...sameType, ...similarType]).slice(0, WRONG_OPTIONS);
}

function uniqueOptions(options: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const option of options) {
    if (!byKey.has(optionKey(option))) byKey.set(optionKey(option), option);
  }
  return [...byKey.values()];
}

function typeOf(value: string): ValueType {
  const times = value.match(TIME)?.length ?? 0;
  if (times > 0) return times > 1 ? "time range" : "time";
  return AMOUNT.test(value) ? "amount" : "other";
}

function isTime(value: string): boolean {
  return typeOf(value).startsWith("time");
}

function buildQuestion(bold: BoldValue, wrong: readonly string[], correctIndex: number): DraftQuestion {
  return {
    text: `Complete the rule: "${bold.blanked}"`,
    kind: "single",
    section: bold.section,
    quote: bold.sentence,
    options: wrong.toSpliced(correctIndex, 0, bold.value),
    correct: [correctIndex],
  };
}

function withoutBold(text: string): string {
  return text.replaceAll("**", "").trim();
}
