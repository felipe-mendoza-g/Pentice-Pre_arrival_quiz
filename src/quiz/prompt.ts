import type { LlmPrompt } from "../llm/client.ts";
import type { DraftQuestion } from "./schema.ts";

/** Covers both prompts of this file. */
export const PROMPT_VERSION = "quiz-v5";

const SYSTEM = `You write short pre-arrival quizzes for short-term rental guests.
Use ONLY the house rules provided. Never use outside knowledge.
Every question must be answerable from one exact sentence of the rules, and you must copy
that sentence verbatim into "quote".
Return JSON only, matching the schema. No prose.`;

const SCHEMA = `{"questions":[{"text":string,"kind":"single"|"multi","section":string,"quote":string,
"options":[string,string,string,string],"correct":[int]}]}
"correct" holds 0-based indexes into "options".`;

export interface PromptRequest {
  markdown: string;
  /** How many questions to ask for. */
  count: number;
  /** How many of them must be about critical rules. */
  criticalCount: number;
  /** How many must have two correct options. */
  multiCount: number;
  acceptedTexts: readonly string[];
}

export function buildPrompt({ markdown, count, criticalCount, multiCount, acceptedTexts }: PromptRequest): LlmPrompt {
  const user = `Building house rules (Markdown):
<<<
${markdown}
>>>

Write ${questions(count)}. Mix sections, prefer rules guests often get wrong: check-in steps,
parking, noise, deposits and fees, visitors, pets, smoking.
Each question: exactly 4 options. "single" has exactly 1 correct option. "multi" has exactly 2
correct options. ${multiRequest(multiCount)}${criticalRequest(criticalCount)}
Use each sentence of the rules for only one question. Distractors must be plausible and must be
clearly wrong according to the rules (for example the value from another rule).
The options are shown in another order: never write an option that refers to other options, such as "Both A and B",
"All of the above" or "None of these".
Do not repeat these questions: ${acceptedTexts.length > 0 ? JSON.stringify(acceptedTexts) : "none"}

Schema:
${SCHEMA}`;
  return { system: SYSTEM, user, role: "writer", temperature: 0.3 };
}

const CRITICAL_RULES = `rules
with consequences (ending the stay, towing, tickets, fines), safety, minors, or identity and access`;

function multiRequest(count: number): string {
  return count > 0 ? `At least ${questions(count)} must be "multi", about any other kind of rule. ` : "";
}

function criticalRequest(count: number): string {
  if (count === 0) return `Do not write questions about ${CRITICAL_RULES}.`;
  return `At least ${questions(count)} must be about ${CRITICAL_RULES};
those must be "single".`;
}

function questions(count: number): string {
  return `${count} ${count === 1 ? "question" : "questions"}`;
}

export const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

const REVIEW_SYSTEM = `You check multiple-choice questions about the house rules of a building.
Use ONLY the house rules provided. Never use outside knowledge.
Return JSON only, matching the schema. No prose.`;

/**
 * The reviewer gets all the rules and answers the questions. It does not get the correct options, so that it cannot just
 * agree with them, or the quoted rule, so that it can find another rule that makes a wrong option right.
 */
export function buildReviewPrompt(markdown: string, bank: readonly Pick<DraftQuestion, "text" | "options">[]): LlmPrompt {
  const list = bank.map(({ text, options }, index) => ({
    id: index + 1,
    question: text,
    options: Object.fromEntries(options.map((option, position) => [OPTION_LETTERS[position], option])),
  }));
  const user = `Building house rules (Markdown):
<<<
${markdown}
>>>
Answer these questions as a careful guest who has the rules at hand:
${JSON.stringify(list)}

For each question, "right" lists EVERY option that is a right answer according to the rules, also when it is
right only in part or in some cases. A question can have none, one or more right options: list from zero to four letters.
Schema: {"answers":[{"id":int,"right":["A"|"B"|"C"|"D"]}]}`;
  // The same questions should get the same review. Groq turns a temperature of 0 into 1e-8.
  return { system: REVIEW_SYSTEM, user, role: "reviewer", temperature: 0, seed: 1 };
}
