import { readFile } from "node:fs/promises";
import OpenAI, { APIConnectionTimeoutError, APIError, APIUserAbortError } from "openai";
import type { Config } from "../config.ts";

export interface LlmPrompt {
  system: string;
  user: string;
}

export interface LlmReply {
  text: string;
  tokensIn: number | null;
  tokensOut: number | null;
}

export interface LlmClient {
  provider: string;
  model: string;
  complete(prompt: LlmPrompt, signal: AbortSignal): Promise<LlmReply>;
}

/** unavailable: 5xx, no connection or a connection that was cut. rejected: the provider refused the request (4xx). */
export type LlmErrorKind = "timeout" | "unavailable" | "rate_limit" | "rejected";

/** Carries only the kind and status: provider messages can include part of the key. */
export class LlmError extends Error {
  override name = "LlmError";
  readonly kind: LlmErrorKind;

  constructor(kind: LlmErrorKind, status?: number) {
    super(status ? `LLM call failed: ${kind} (${status})` : `LLM call failed: ${kind}`);
    this.kind = kind;
  }
}

/** Returns undefined without a key: the app then uses the generator without LLM. */
export function createLlmClient(llm: Config["llm"]): LlmClient | undefined {
  if (llm.provider === "fake") return createFakeClient();
  if (!llm.apiKey || !llm.baseUrl || !llm.model) return undefined;
  const { apiKey, baseUrl, model, reasoningEffort } = llm;
  return createOpenAiClient({ apiKey, baseUrl, model, reasoningEffort });
}

interface OpenAiSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  reasoningEffort: Config["llm"]["reasoningEffort"];
}

function createOpenAiClient({ apiKey, baseUrl, model, reasoningEffort }: OpenAiSettings): LlmClient {
  // Retries are decided in generate.ts, so that they fit in the total time budget.
  const openai = new OpenAI({ apiKey, baseURL: baseUrl, maxRetries: 0 });
  return {
    provider: new URL(baseUrl).hostname,
    model,
    async complete(prompt, signal) {
      try {
        const completion = await openai.chat.completions.create(
          {
            model,
            temperature: 0.3,
            // Long reasoning uses up the answer's token limit and cuts the JSON. Not every model accepts it.
            ...(reasoningEffort && { reasoning_effort: reasoningEffort }),
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: prompt.system },
              { role: "user", content: prompt.user },
            ],
          },
          { signal },
        );
        return {
          text: completion.choices[0]?.message.content ?? "",
          tokensIn: completion.usage?.prompt_tokens ?? null,
          tokensOut: completion.usage?.completion_tokens ?? null,
        };
      } catch (error) {
        throw toLlmError(error);
      }
    },
  };
}

function toLlmError(error: unknown): LlmError {
  if (error instanceof APIUserAbortError || error instanceof APIConnectionTimeoutError) return new LlmError("timeout");
  if (!(error instanceof APIError) || !error.status) return new LlmError("unavailable");
  if (error.status === 429) return new LlmError("rate_limit", 429);
  return new LlmError(error.status >= 500 ? "unavailable" : "rejected", error.status);
}

/** Answers with a saved file, to run the app and the tests without a key. */
function createFakeClient(): LlmClient {
  return {
    provider: "fake",
    model: "fixture",
    async complete(prompt) {
      const building = prompt.user.includes("Pine Court") ? "pine-court" : "harbor-lofts";
      const file = new URL(`../../test/fixtures/llm-${building}.json`, import.meta.url);
      return { text: await readFile(file, "utf8"), tokensIn: null, tokensOut: null };
    },
  };
}
