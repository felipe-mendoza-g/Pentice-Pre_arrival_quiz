import { type LlmClient, LlmError, type LlmErrorKind, type LlmPrompt, type LlmReply } from "../llm/client.ts";
import { addToBank, countCritical, isBankReady, MAX_BANK, MAX_CRITICAL, topUpBank } from "./bank.ts";
import { deterministicQuestions } from "./deterministic.ts";
import { mixOptions } from "./mixOptions.ts";
import { buildPrompt, buildReviewPrompt, PROMPT_VERSION } from "./prompt.ts";
import { type Disagreement, findDisagreements } from "./review.ts";
import { correctOptions, type RejectReason, type ValidQuestion, validateLlmOutput } from "./validate.ts";

export interface RejectedQuestion {
  reason: RejectReason | "critical_limit" | "reviewer_disagrees";
  text?: string;
  /** Only when the reviewer disagrees: the options marked as correct and the ones it chose. */
  marked?: string[];
  chosen?: string[];
}

/** What happened in one generation, saved in generation_runs. */
export interface GenerationRun {
  provider: string | null;
  model: string | null;
  promptVersion: string;
  outcome: "llm" | "llm_topped_up" | "deterministic" | "failed";
  fromLlm: number;
  fromDeterministic: number;
  rejected: RejectedQuestion[];
  error: string | null;
  reviewModel: string | null;
  /** What happened with the review of the questions. Only "done" means that they were reviewed. */
  review: "done" | "skipped" | "invalid" | "unexpected" | LlmErrorKind;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
}

export interface Generation {
  /** Undefined when the rules do not give enough questions. */
  bank: ValidQuestion[] | undefined;
  run: GenerationRun;
}

export interface TimeLimits {
  /** For each LLM call. */
  timeoutMs: number;
  /** For all the LLM calls of one generation. */
  budgetMs: number;
}

type LlmResult = Pick<GenerationRun, "rejected" | "error" | "review" | "tokensIn" | "tokensOut"> & { bank: ValidQuestion[] };

const DEFAULT_LIMITS: TimeLimits = { timeoutMs: 20_000, budgetMs: 45_000 };
const MAX_ROUNDS = 3;
// Asked for in the prompt. A bank with fewer is accepted anyway.
const WANTED_MULTI = 2;
// With less time than this left in the budget, another call is not worth starting.
const MIN_CALL_MS = 10;

/** Builds a question bank with the LLM and completes it without the LLM when needed. */
export async function generateBank(
  markdown: string,
  llm: LlmClient | undefined,
  limits: Partial<TimeLimits> = {},
): Promise<Generation> {
  const startedAt = performance.now();
  const fromLlm = llm ? await askAndReview(markdown, llm, { ...DEFAULT_LIMITS, ...limits }) : emptyResult();
  const bank = isBankReady(fromLlm.bank) ? fromLlm.bank : completeWithoutLlm(fromLlm.bank, markdown);
  return {
    bank: isBankReady(bank) ? bank : undefined,
    run: {
      provider: llm?.provider ?? null,
      model: llm?.model ?? null,
      promptVersion: PROMPT_VERSION,
      outcome: describeOutcome(bank, fromLlm.bank.length),
      fromLlm: fromLlm.bank.length,
      fromDeterministic: bank.length - fromLlm.bank.length,
      rejected: fromLlm.rejected,
      error: fromLlm.error,
      reviewModel: fromLlm.review === "skipped" ? null : (llm?.reviewModel ?? null),
      review: fromLlm.review,
      latencyMs: Math.round(performance.now() - startedAt),
      tokensIn: fromLlm.tokensIn,
      tokensOut: fromLlm.tokensOut,
    },
  };
}

function emptyResult(): LlmResult {
  return { bank: [], rejected: [], error: null, review: "skipped", tokensIn: 0, tokensOut: 0 };
}

async function askAndReview(markdown: string, llm: LlmClient, { timeoutMs, budgetMs }: TimeLimits): Promise<LlmResult> {
  const deadline = performance.now() + budgetMs;
  const result = await askInRounds(markdown, llm, timeoutMs, deadline);
  // Mixed before the review, so that the place of the correct option does not help the reviewer.
  result.bank = result.bank.map(mixOptions);
  if (result.bank.length > 0) await review(result, markdown, llm, timeoutMs, deadline);
  return result;
}

/** Asks for the full bank and then only for what is missing. A valid bank or a failed call ends the rounds. */
async function askInRounds(markdown: string, llm: LlmClient, timeoutMs: number, deadline: number): Promise<LlmResult> {
  const result = emptyResult();
  for (let round = 1; round <= MAX_ROUNDS && !isBankReady(result.bank); round++) {
    try {
      const reply = await completeWithRetry(llm, nextPrompt(markdown, result.bank), timeoutMs, deadline);
      addReply(result, reply, markdown);
    } catch (error) {
      result.error = error instanceof LlmError ? error.kind : `unexpected: ${error instanceof Error ? error.name : "unknown"}`;
      break;
    }
  }
  return result;
}

function nextPrompt(markdown: string, bank: readonly ValidQuestion[]): LlmPrompt {
  const count = MAX_BANK - bank.length;
  const criticalCount = Math.min(count, MAX_CRITICAL - countCritical(bank));
  const missingMulti = Math.max(0, WANTED_MULTI - bank.filter((question) => question.kind === "multi").length);
  return buildPrompt({
    markdown,
    count,
    criticalCount,
    // Critical questions are always single, so multi ones only fit in the rest.
    multiCount: Math.min(missingMulti, count - criticalCount),
    acceptedTexts: bank.map((question) => question.text),
  });
}

function addReply(result: LlmResult, reply: LlmReply, markdown: string): void {
  const { accepted, rejected } = validateLlmOutput(reply.text, markdown, result.bank);
  const { bank, overLimit } = addToBank(result.bank, accepted);
  result.bank = bank;
  result.rejected.push(...rejected, ...overLimit.map(({ text }) => ({ reason: "critical_limit" as const, text })));
  addTokens(result, reply);
}

function addTokens(result: LlmResult, reply: LlmReply): void {
  result.tokensIn += reply.tokensIn ?? 0;
  result.tokensOut += reply.tokensOut ?? 0;
}

/** One call for all the questions, to stay under the token limit. If it fails, the questions stay as they are. */
async function review(result: LlmResult, markdown: string, llm: LlmClient, timeoutMs: number, deadline: number): Promise<void> {
  try {
    const reply = await completeInTime(llm, buildReviewPrompt(markdown, result.bank), timeoutMs, deadline);
    addTokens(result, reply);
    const wrong = findDisagreements(reply.text, result.bank);
    result.review = wrong ? "done" : "invalid";
    if (!wrong) return;
    result.bank = result.bank.filter((question) => !wrong.some((disagreement) => disagreement.question === question));
    result.rejected.push(...wrong.map(describeDisagreement));
  } catch (error) {
    result.review = error instanceof LlmError ? error.kind : "unexpected";
  }
}

/** One retry, only for problems that can pass on their own: a timeout or a provider error. */
export async function completeWithRetry(
  llm: LlmClient,
  prompt: LlmPrompt,
  timeoutMs: number,
  deadline: number,
): Promise<LlmReply> {
  try {
    return await completeInTime(llm, prompt, timeoutMs, deadline);
  } catch (error) {
    const canRetry = error instanceof LlmError && (error.kind === "timeout" || error.kind === "unavailable");
    if (!canRetry) throw error;
    return completeInTime(llm, prompt, timeoutMs, deadline);
  }
}

/** Stops waiting at the timeout or at the end of the budget, even if the client ignores the signal. */
async function completeInTime(
  llm: LlmClient,
  prompt: LlmPrompt,
  timeoutMs: number,
  deadline: number,
): Promise<LlmReply> {
  const waitMs = Math.floor(Math.min(timeoutMs, deadline - performance.now()));
  if (waitMs < MIN_CALL_MS) throw new LlmError("timeout");
  const signal = AbortSignal.timeout(waitMs);
  const reply = llm.complete(prompt, signal);
  const timeout = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new LlmError("timeout")), { once: true });
  });
  return Promise.race([reply, timeout]);
}

/** The validation skips the sentences that the bank already uses. */
function completeWithoutLlm(bank: readonly ValidQuestion[], markdown: string): ValidQuestion[] {
  const drafts = JSON.stringify({ questions: deterministicQuestions(markdown) });
  return topUpBank(bank, validateLlmOutput(drafts, markdown, bank).accepted);
}

/** Has what a person needs to check who was right. */
function describeDisagreement({ question, chosen }: Disagreement): RejectedQuestion {
  return { reason: "reviewer_disagrees", text: question.text, marked: correctOptions(question), chosen };
}

function describeOutcome(bank: readonly ValidQuestion[], fromLlm: number): GenerationRun["outcome"] {
  if (!isBankReady(bank)) return "failed";
  if (fromLlm === 0) return "deterministic";
  return bank.length > fromLlm ? "llm_topped_up" : "llm";
}
