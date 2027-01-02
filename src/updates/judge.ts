import { z } from "zod";
import type { LlmClient, LlmPrompt } from "../llm/client.ts";
import { completeWithRetry } from "../quiz/generate.ts";
import { parseJson } from "../quiz/validate.ts";
import type { RuleChange } from "./changes.ts";
import { type Light, lightOf } from "./light.ts";

export interface JudgedChange extends RuleChange {
  light: Light;
  /** False when only the wording changed. */
  isReal: boolean;
}

export interface Judgement {
  /** False when the LLM had to give its opinion and there was no usable answer. Then the yellow changes count as real. */
  judged: boolean;
  changes: JudgedChange[];
}

const answerSchema = z.object({ answers: z.array(z.object({ id: z.int(), sameMeaning: z.boolean() })) });

/** The code decides the green and the red changes. The LLM is only asked about the yellow ones, all in one call. */
export async function judgeChanges(
  changes: readonly RuleChange[],
  llm: LlmClient | undefined,
  timeoutMs: number,
): Promise<Judgement> {
  const lights = changes.map((change) => ({ change, light: lightOf(change) }));
  const yellow = lights.filter(({ light }) => light === "yellow").map(({ change }) => change);
  const onlyWording = yellow.length > 0 ? await askLlm(yellow, llm, timeoutMs) : new Set<RuleChange>();
  return {
    judged: onlyWording !== undefined,
    changes: lights.map(({ change, light }) => ({
      ...change,
      light,
      isReal: light === "red" || (light === "yellow" && !onlyWording?.has(change)),
    })),
  };
}

/** The changes where the LLM says that only the wording changed. Undefined when it fails or does not answer for all. */
async function askLlm(
  changes: readonly RuleChange[],
  llm: LlmClient | undefined,
  timeoutMs: number,
): Promise<Set<RuleChange> | undefined> {
  if (!llm) return undefined;
  try {
    // Time for one retry.
    const { text } = await completeWithRetry(llm, buildJudgePrompt(changes), timeoutMs, performance.now() + 2 * timeoutMs);
    const json = parseJson(text);
    const answer = answerSchema.safeParse(json.ok ? json.value : undefined);
    if (!answer.success) return undefined;
    const verdicts = new Map(answer.data.answers.map(({ id, sameMeaning }) => [id, sameMeaning]));
    const isComplete = answer.data.answers.length === changes.length && changes.every((_change, index) => verdicts.has(index + 1));
    if (!isComplete) return undefined;
    return new Set(changes.filter((_change, index) => verdicts.get(index + 1)));
  } catch {
    return undefined;
  }
}

const SYSTEM = `You compare two versions of the house rules of a building, to decide if guests need an update.
Use ONLY the texts provided. Never use outside knowledge.
Return JSON only, matching the schema. No prose.`;

export function buildJudgePrompt(changes: readonly RuleChange[]): LlmPrompt {
  const list = changes.map(({ section, before, after }, index) => ({ id: index + 1, section, before, after }));
  const user = `These rules changed. "before" is the old version and "after" the new one. Both have the same words in
another order, or a word with a small difference, which can be a typo or another word:
${JSON.stringify(list)}

"sameMeaning" is true only if a guest would do exactly the same with both versions. Any change of a value, time, place,
permission, cost, condition or of who or what it covers is false. If you are not sure, it is false.
Schema: {"answers":[{"id":int,"sameMeaning":boolean}]}`;
  return { system: SYSTEM, user, role: "reviewer", temperature: 0, seed: 1 };
}
