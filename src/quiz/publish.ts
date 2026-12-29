import { createHash } from "node:crypto";
import type { Db } from "../db/client.ts";
import { findQuizByContent, lockRules, saveGenerationRun, saveQuiz, saveSource } from "../db/repo.ts";
import type { LlmClient } from "../llm/client.ts";
import type { FetchedRules } from "../sources/fetchRules.ts";
import { generateBank, type TimeLimits } from "./generate.ts";
import type { ValidQuestion } from "./validate.ts";

export interface PublishedQuiz {
  /** Undefined when the rules do not give enough questions. */
  quizId: string | undefined;
  /** True when the quiz already existed for the same rules. */
  reused: boolean;
}

/** Returns the stored quiz for these rules, or generates and stores a new one. Logs every generation. */
export async function getQuizForRules(
  db: Db,
  rules: FetchedRules,
  llm: LlmClient | undefined,
  limits?: Partial<TimeLimits>,
): Promise<PublishedQuiz> {
  const stored = await findQuizByContent(db, rules.contentHash);
  if (stored) {
    // The URL has these rules now, even if the quiz comes from another URL or from an earlier day.
    await saveSource(db, rules);
    return { quizId: stored, reused: true };
  }

  const { bank, run } = await generateBank(rules.markdown, llm, limits);
  return db.tx(async (tx) => {
    // Two requests can generate the same rules at once: the second one uses the quiz of the first.
    await lockRules(tx, rules.contentHash);
    const sourceId = await saveSource(tx, rules);
    const existing = await findQuizByContent(tx, rules.contentHash);
    const created = bank && !existing ? await saveQuiz(tx, sourceId, bank.map(mixOptions), run) : undefined;
    await saveGenerationRun(tx, sourceId, created, run);
    return { quizId: existing ?? created, reused: existing !== undefined };
  });
}

/**
 * The LLM almost always writes the correct option in the same place. This order depends only on the
 * text, so it looks random and is the same every time.
 */
function mixOptions(question: ValidQuestion): ValidQuestion {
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
