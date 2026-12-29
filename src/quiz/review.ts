import { z } from "zod";
import { OPTION_LETTERS } from "./prompt.ts";
import { parseJson, type ValidQuestion } from "./validate.ts";

const reviewSchema = z.object({
  answers: z.array(z.object({ id: z.int(), right: z.array(z.enum(OPTION_LETTERS)) })),
});

export interface Disagreement {
  question: ValidQuestion;
  /** The options that the reviewer chose. */
  chosen: string[];
}

/**
 * The questions where the reviewer, who does not know the correct options, chose others.
 * Undefined when the review cannot be read or does not answer every question.
 */
export function findDisagreements(raw: string, questions: readonly ValidQuestion[]): Disagreement[] | undefined {
  const json = parseJson(raw);
  const review = reviewSchema.safeParse(json.ok ? json.value : undefined);
  if (!review.success) return undefined;
  const rightById = new Map(review.data.answers.map(({ id, right }) => [id, right]));
  if (questions.some((_question, index) => !rightById.has(index + 1))) return undefined;
  return questions
    .map((question, index) => ({ question, chosen: optionsOf(question, rightById.get(index + 1) ?? []) }))
    .filter(({ question, chosen }) => chosen.join("\n") !== markedOptions(question).join("\n"));
}

/** The options marked as correct, in the order of the question. */
export function markedOptions({ options, correct }: ValidQuestion): string[] {
  return options.filter((_option, index) => correct.includes(index));
}

function optionsOf({ options }: ValidQuestion, letters: readonly string[]): string[] {
  return options.filter((_option, index) => letters.includes(OPTION_LETTERS[index] ?? ""));
}
