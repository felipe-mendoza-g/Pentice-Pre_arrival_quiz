import type { Db, Queryable } from "../db/client.ts";
import {
  type BuildingRules,
  findQuizByContent,
  findQuizBySource,
  getQuiz,
  saveGenerationRun,
  saveQuiz,
  saveSource,
  type StoredQuestion,
} from "../db/repo.ts";
import type { LlmClient } from "../llm/client.ts";
import { generateBank, type TimeLimits } from "./generate.ts";
import { mixOptions } from "./mixOptions.ts";
import type { ValidQuestion } from "./validate.ts";

export interface PublishedQuiz {
  /** Undefined when the rules do not give enough questions. */
  quizId: string | undefined;
  /** True when the questions already existed for the same rules. */
  reused: boolean;
}

/** Returns the quiz of this building for these rules, or generates and stores a new one. Logs every generation. */
export async function getQuizForRules(
  db: Db,
  rules: BuildingRules,
  llm: LlmClient | undefined,
  limits?: Partial<TimeLimits>,
): Promise<PublishedQuiz> {
  const stored = await db.tx(async (tx) => (await reuseStoredBank(tx, rules)).quizId);
  if (stored) return { quizId: stored, reused: true };

  const { bank, run } = await generateBank(rules.markdown, llm, limits);
  return db.tx(async (tx) => {
    // Two requests can generate the same rules at once: the second one uses the questions of the first.
    const { sourceId, quizId: existing } = await reuseStoredBank(tx, rules);
    const created = bank && !existing ? await saveQuiz(tx, sourceId, bank.map(mixOptions), run) : undefined;
    await saveGenerationRun(tx, sourceId, created, run);
    return { quizId: existing ?? created, reused: existing !== undefined };
  });
}

/**
 * Each building has its own quiz, so that its guests and reports do not mix with those of another building.
 * If another building has the same rules, its questions are copied instead of generated again.
 */
async function reuseStoredBank(tx: Queryable, rules: BuildingRules): Promise<{ sourceId: string; quizId?: string }> {
  const sourceId = await saveSource(tx, rules);
  const own = await findQuizBySource(tx, sourceId);
  if (own) return { sourceId, quizId: own };

  const twinId = await findQuizByContent(tx, rules.contentHash);
  const twin = twinId && (await getQuiz(tx, twinId));
  if (!twin) return { sourceId };
  const origin = { model: twin.model, promptVersion: twin.promptVersion, outcome: twin.generatedBy };
  return { sourceId, quizId: await saveQuiz(tx, sourceId, twin.questions.map(toBankQuestion), origin) };
}

function toBankQuestion({ options, ...question }: StoredQuestion): ValidQuestion {
  return {
    ...question,
    options: options.map(({ text }) => text),
    correct: options.flatMap(({ isCorrect }, index) => (isCorrect ? [index] : [])),
  };
}
