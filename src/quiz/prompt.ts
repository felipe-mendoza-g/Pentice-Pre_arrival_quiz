import type { LlmPrompt } from "../llm/client.ts";

export const PROMPT_VERSION = "quiz-v2";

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
  acceptedTexts: readonly string[];
}

export function buildPrompt({ markdown, count, criticalCount, acceptedTexts }: PromptRequest): LlmPrompt {
  const user = `Building house rules (Markdown):
<<<
${markdown}
>>>

Write ${count} ${count === 1 ? "question" : "questions"}. Mix sections, prefer rules guests often get wrong: check-in steps,
parking, noise, deposits and fees, visitors, pets, smoking.
Each question: exactly 4 options. "single" has exactly 1 correct option. "multi" has exactly 2
correct options. ${multiRequest(count, criticalCount)}${criticalRequest(criticalCount)}
Distractors must be plausible and must be
clearly wrong according to the rules (for example the value from another rule).
Do not repeat these questions: ${acceptedTexts.length > 0 ? JSON.stringify(acceptedTexts) : "none"}

Schema:
${SCHEMA}`;
  return { system: SYSTEM, user };
}

const CRITICAL_RULES = `rules
with consequences (ending the stay, towing, tickets, fines), safety, minors, or identity and access`;

/** Critical questions are always single, so a multi one is asked for only when there is room for it. */
function multiRequest(count: number, criticalCount: number): string {
  return count > criticalCount ? 'Include at least 1 "multi" question. ' : "";
}

function criticalRequest(count: number): string {
  if (count === 0) return `Do not write questions about ${CRITICAL_RULES}.`;
  return `At least ${count} ${count === 1 ? "question" : "questions"} must be about ${CRITICAL_RULES};
those must be "single".`;
}
