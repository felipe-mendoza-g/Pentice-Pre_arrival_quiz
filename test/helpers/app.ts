import { buildApp } from "../../src/app.ts";
import { parseConfig } from "../../src/config.ts";
import type { Db } from "../../src/db/client.ts";
import { createLlmClient, type LlmClient } from "../../src/llm/client.ts";
import { type FetchedRules, RulesFetchError } from "../../src/sources/fetchRules.ts";
import { rulesFrom } from "./db.ts";
import { harborLofts, pineCourt } from "./house-rules.ts";

export const HARBOR_URL = "https://example.com/harbor.md";
export const PINE_URL = "https://example.com/pine.md";
export const BROKEN_URL = "https://example.com/broken.md";
export const SHORT_URL = "https://example.com/short.md";
export const OPS = { "x-ops-token": "test-ops-key" };

const files: Record<string, string> = {
  [HARBOR_URL]: harborLofts,
  [PINE_URL]: pineCourt,
  [SHORT_URL]: "## Noise\n\nBe quiet.",
};

async function fetchTestRules(url: string): Promise<FetchedRules> {
  const markdown = files[url];
  if (!markdown) throw new RulesFetchError("The rules URL answered with status 404");
  return rulesFrom(markdown, url);
}

interface TestOptions {
  llm?: LlmClient;
  env?: Record<string, string>;
  logTo?: { write(line: string): void };
  fetchRules?: (url: string) => Promise<FetchedRules>;
}

/** The real app with the fake LLM and with rules that do not come from the internet. */
export function buildTestApp(db: Db, { llm, env, logTo, fetchRules = fetchTestRules }: TestOptions = {}) {
  const config = parseConfig({
    HOUSE_RULES_URLS: [HARBOR_URL, PINE_URL, BROKEN_URL, SHORT_URL].join(","),
    OPS_TOKEN: OPS["x-ops-token"],
    LLM_PROVIDER: "fake",
    ...env,
  });
  return buildApp({ config, db, llm: llm ?? createLlmClient(config.llm), fetchRules }, logTo);
}
