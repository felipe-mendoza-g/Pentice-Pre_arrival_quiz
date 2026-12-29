import { createHash } from "node:crypto";
import type { ValidQuestion } from "./validate.ts";

/**
 * The LLM almost always writes the correct option in the same place. This order depends only on the
 * text, so it looks random and is the same every time.
 */
export function mixOptions(question: ValidQuestion): ValidQuestion {
  const mixed = question.options
    .map((text, index) => ({ text, isCorrect: question.correct.includes(index), order: hash(question.text + text) }))
    .sort((a, b) => a.order.localeCompare(b.order));
  return {
    ...question,
    options: mixed.map(({ text }) => text),
    correct: mixed.flatMap(({ isCorrect }, index) => (isCorrect ? [index] : [])),
  };
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
