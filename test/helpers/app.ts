import { buildApp } from "../../src/app.ts";
import { parseConfig } from "../../src/config.ts";
import type { Db } from "../../src/db/client.ts";
import { createLlmClient, type LlmClient } from "../../src/llm/client.ts";
import { type FetchedRules, RulesFetchError } from "../../src/sources/fetchRules.ts";
import { rulesFrom } from "./db.ts";
import { harborLofts, pineCourt } from "./house-rules.ts";

export const HARBOR = "harbor-lofts";
export const PINE = "pine-court";
export const BROKEN = "broken";
export const SHORT = "short";
export const OPS = { "x-ops-token": "test-ops-key" };

const urlOf = (building: string) => `https://example.com/${building}.md`;
const files: Record<string, string> = {
  [urlOf(HARBOR)]: harborLofts,
  [urlOf(PINE)]: pineCourt,
  [urlOf(SHORT)]: "## Noise\n\nBe quiet.",
};

async function fetchTestRules(url: string): Promise<FetchedRules> {
  const markdown = files[url];
  if (!markdown) throw new RulesFetchError("The rules URL answered with status 404");
  return rulesFrom(markdown, "", url);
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
    HOUSE_RULES_URLS: [HARBOR, PINE, BROKEN, SHORT].map((id) => `${id}=${urlOf(id)}`).join(","),
    OPS_TOKEN: OPS["x-ops-token"],
    LLM_PROVIDER: "fake",
    ...env,
  });
  return buildApp({ config, db, llm: llm ?? createLlmClient(config.llm), fetchRules }, logTo);
}
