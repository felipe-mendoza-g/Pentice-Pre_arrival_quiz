import { createHash } from "node:crypto";
import { type Db, openMemoryDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";
import type { LlmClient } from "../../src/llm/client.ts";

export async function openTestDb(): Promise<Db> {
  const db = await openMemoryDb();
  await migrate(db);
  return db;
}

// Always later than the one before, also inside one millisecond.
let lastDownload = Date.now();

export function rulesFrom(markdown: string, building = "test-building", url = `https://example.com/${building}.md`) {
  const contentHash = createHash("sha256").update(markdown.trimEnd()).digest("hex");
  return { building, url, markdown, contentHash, fetchedAt: new Date(++lastDownload) };
}

/** Counts its calls, to check that a stored quiz does not use the LLM. */
export function countingLlm(answer: string): { llm: LlmClient; calls: () => number } {
  let calls = 0;
  const llm: LlmClient = {
    provider: "test",
    model: "test-model",
    reviewModel: "reviewer",
    complete: async () => {
      calls++;
      return { text: answer, tokensIn: 100, tokensOut: 200 };
    },
  };
  return { llm, calls: () => calls };
}
