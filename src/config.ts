import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { z } from "zod";
import { isBuildingId, parseBuilding } from "./building.ts";

const optionalText = z.string().optional();
const requiredText = z.string({ error: "is required" });
const wholeNumber = z.coerce.number({ error: "must be a number" }).int("must be a whole number");

const envSchema = z
  .object({
    HOUSE_RULES_URLS: requiredText
      .transform((text) => splitList(text).map(parseBuilding))
      .refine((buildings) => buildings.length > 0, "needs at least one building")
      .refine(
        (buildings) => buildings.every(({ id, rulesUrl }) => isBuildingId(id) && isHttpsUrl(rulesUrl)),
        "must be a list such as harbor-lofts=https://..., separated by commas",
      )
      .refine((buildings) => new Set(buildings.map(({ id }) => id)).size === buildings.length, "must not repeat an id"),
    OPS_TOKEN: requiredText,
    DATABASE_URL: optionalText,
    LLM_PROVIDER: z
      .enum(["openai-compatible", "fake"], { error: "must be openai-compatible or fake" })
      .default("openai-compatible"),
    LLM_BASE_URL: z
      .string()
      .refine(isHttpsOrLocalUrl, "must be an https URL (http only for localhost)")
      .optional(),
    LLM_API_KEY: optionalText,
    LLM_MODEL: optionalText,
    LLM_REVIEW_MODEL: optionalText,
    LLM_REASONING_EFFORT: z.enum(["low", "medium", "high"], { error: "must be low, medium or high" }).optional(),
    LLM_TIMEOUT_MS: wholeNumber
      .min(1, "must be between 1 and 120000")
      .max(120000, "must be between 1 and 120000")
      .default(20000),
    PASS_THRESHOLD_PCT: z.coerce
      .number({ error: "must be a number" })
      .min(0, "must be between 0 and 100")
      .max(100, "must be between 0 and 100")
      .default(75),
    PORT: wholeNumber.min(0, "must be a valid port").max(65535, "must be a valid port").default(3000),
  })
  // A key alone is not enough: without the URL it could be sent to the wrong provider.
  .refine((env) => !usesRealLlm(env) || env.LLM_BASE_URL, {
    path: ["LLM_BASE_URL"],
    message: "is required when LLM_API_KEY is set",
  })
  .refine((env) => !usesRealLlm(env) || env.LLM_MODEL, {
    path: ["LLM_MODEL"],
    message: "is required when LLM_API_KEY is set",
  });

export const CONFIG_KEYS = Object.keys(envSchema.shape);

export type Config = ReturnType<typeof parseConfig>;

type Env = Record<string, string | undefined>;

/** Validates environment values. The error names the keys that are wrong, never their values. */
export function parseConfig(env: Env) {
  const result = envSchema.safeParse(withoutBlanks(env));
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `- ${issue.path.join(".")} ${issue.message}`);
    throw new Error(`Invalid configuration:\n${problems.join("\n")}`);
  }
  const values = result.data;
  return {
    buildings: values.HOUSE_RULES_URLS,
    opsToken: values.OPS_TOKEN,
    databaseUrl: values.DATABASE_URL,
    llm: {
      provider: values.LLM_PROVIDER,
      baseUrl: values.LLM_BASE_URL,
      apiKey: values.LLM_API_KEY,
      model: values.LLM_MODEL,
      reviewModel: values.LLM_REVIEW_MODEL ?? values.LLM_MODEL,
      reasoningEffort: values.LLM_REASONING_EFFORT,
      timeoutMs: values.LLM_TIMEOUT_MS,
    },
    passThresholdPct: values.PASS_THRESHOLD_PCT,
    port: values.PORT,
  };
}

/** Reads .env when it exists; variables already set in the environment win over the file. */
export function loadConfig(): Config {
  if (existsSync(".env")) loadEnvFile(".env");
  return parseConfig(process.env);
}

/** `KEY=` in a .env file means "not set", so defaults apply. */
function withoutBlanks(env: Env): Env {
  const entries = Object.entries(env).map(([key, value]) => [key, value?.trim()] as const);
  return Object.fromEntries(entries.filter(([, value]) => value));
}

function splitList(text: string): string[] {
  return text.split(",").map((item) => item.trim()).filter(Boolean);
}

function usesRealLlm(env: { LLM_PROVIDER: string; LLM_API_KEY?: string | undefined }): boolean {
  return env.LLM_PROVIDER === "openai-compatible" && Boolean(env.LLM_API_KEY);
}

/** Spaces and semicolons are rejected because they mean a list was split with the wrong separator. */
function isHttpsUrl(text: string): boolean {
  return !/[\s;]/.test(text) && URL.canParse(text) && new URL(text).protocol === "https:";
}

function isHttpsOrLocalUrl(text: string): boolean {
  if (isHttpsUrl(text)) return true;
  if (!URL.canParse(text)) return false;
  const { protocol, hostname } = new URL(text);
  return protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname);
}
