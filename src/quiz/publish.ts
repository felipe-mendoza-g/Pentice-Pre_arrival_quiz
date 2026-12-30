import type { Db, Queryable } from "../db/client.ts";
import {
  type BuildingRules,
  findLastLlmRun,
  findBestQuizByContent,
  findQuizBySource,
  getQuiz,
  saveGenerationRun,
  saveQuiz,
  saveSource,
  type StoredQuestion,
  type StoredQuiz,
} from "../db/repo.ts";
import type { LlmClient } from "../llm/client.ts";
import { generateBank, type TimeLimits } from "./generate.ts";
import { mixOptions } from "./mixOptions.ts";
import type { ValidQuestion } from "./validate.ts";

export interface PublishedQuiz {
  /** Undefined when the rules do not give enough questions. */
  quizId: string | undefined;
  /** True when the quiz already existed for the same rules. */
  reused: boolean;
}

const RETRY_WAIT_MINUTES = 15;
const QUALITY = { failed: 0, deterministic: 1, llm_topped_up: 2, llm: 3 };

/**
 * Returns the quiz of this building for these rules, or generates and stores a new one. A stored quiz that was made
 * without the LLM gets another try, and stays if the new one is not better. Logs every generation.
 */
export async function getQuizForRules(
  db: Db,
  rules: BuildingRules,
  llm: LlmClient | undefined,
  limits?: Partial<TimeLimits>,
): Promise<PublishedQuiz> {
  const { quiz: stored } = await db.tx((tx) => reuseStoredBank(tx, rules));
  if (stored && !(llm && (await deservesRetry(db, rules.contentHash, stored)))) return { quizId: stored.id, reused: true };

  const { bank, run } = await generateBank(rules.markdown, llm, limits);
  return db.tx(async (tx) => {
    // Two requests can generate the same rules at once: the second one keeps the quiz of the first, unless its own is better.
    const { sourceId, quiz: existing } = await reuseStoredBank(tx, rules);
    const isBetter = QUALITY[run.outcome] > QUALITY[existing?.generatedBy ?? "failed"];
    const created = bank && isBetter ? await saveQuiz(tx, sourceId, bank.map(mixOptions), run) : undefined;
    await saveGenerationRun(tx, sourceId, created, run);
    return { quizId: created ?? existing?.id, reused: !created && existing !== undefined };
  });
}

type QuizOrigin = Pick<StoredQuiz, "id" | "generatedBy">;

/** Only when the LLM did not write the quiz, or a failed call left it short. The wait saves calls of its daily limit. */
async function deservesRetry(db: Queryable, contentHash: string, { generatedBy }: QuizOrigin): Promise<boolean> {
  if (generatedBy === "llm") return false;
  const lastRun = await findLastLlmRun(db, contentHash);
  if (lastRun && lastRun.minutesAgo < RETRY_WAIT_MINUTES) return false;
  return generatedBy === "deterministic" || lastRun?.hadError === true;
}

/**
 * Each building has its own quiz, so that its guests and reports do not mix with those of another building.
 * If another building has a better quiz for the same rules, its questions are copied instead of generated again.
 */
async function reuseStoredBank(tx: Queryable, rules: BuildingRules): Promise<{ sourceId: string; quiz?: QuizOrigin }> {
  const sourceId = await saveSource(tx, rules);
  const own = await findQuizBySource(tx, sourceId);
  const best = await findBestQuizByContent(tx, rules.contentHash);
  if (own && best && QUALITY[own.generatedBy] >= QUALITY[best.generatedBy]) return { sourceId, quiz: own };

  const twin = best && (await getQuiz(tx, best.id));
  if (!twin) return { sourceId };
  const { model, promptVersion, generatedBy } = twin;
  const id = await saveQuiz(tx, sourceId, twin.questions.map(toBankQuestion), { model, promptVersion, outcome: generatedBy });
  return { sourceId, quiz: { id, generatedBy } };
}

function toBankQuestion({ options, ...question }: StoredQuestion): ValidQuestion {
  return {
    ...question,
    options: options.map(({ text }) => text),
    correct: options.flatMap(({ isCorrect }, index) => (isCorrect ? [index] : [])),
  };
}
