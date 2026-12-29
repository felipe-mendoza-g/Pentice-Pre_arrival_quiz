import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createLlmClient, type LlmClient, LlmError, type LlmPrompt } from "../src/llm/client.ts";
import { generateBank } from "../src/quiz/generate.ts";
import type { DraftQuestion } from "../src/quiz/schema.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

const readFixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const harborQuestions: DraftQuestion[] = JSON.parse(readFixture("llm-harbor-lofts.json")).questions;
const answer = (questions: unknown[]) => JSON.stringify({ questions });

type Step = string | LlmError | "hang";

/** Fake LLM that follows a script, one step per call, and keeps the prompts it received. */
function scriptedLlm(...steps: Step[]) {
  const prompts: LlmPrompt[] = [];
  const llm: LlmClient = {
    provider: "fake",
    model: "scripted",
    complete: async (prompt) => {
      const step = steps[prompts.length] ?? answer([]);
      prompts.push(prompt);
      if (step === "hang") return new Promise(() => {});
      if (step instanceof LlmError) throw step;
      return { text: step, tokensIn: 100, tokensOut: 50 };
    },
  };
  return { llm, prompts };
}

const criticalCount = (bank: { isCritical: boolean }[] = []) => bank.filter((question) => question.isCritical).length;

describe("generateBank with a working LLM", () => {
  it.each([
    { building: "Harbor Lofts", markdown: harborLofts },
    { building: "Pine Court", markdown: pineCourt },
  ])("builds the bank of $building with the fake provider in one call", async ({ markdown }) => {
    const llm = createLlmClient({ provider: "fake", baseUrl: undefined, apiKey: undefined, model: undefined, reasoningEffort: undefined, timeoutMs: 1000 });
    const { bank, run } = await generateBank(markdown, llm);

    expect(bank).toHaveLength(12);
    expect(criticalCount(bank)).toBe(4);
    expect(run).toMatchObject({ outcome: "llm", fromLlm: 12, fromDeterministic: 0, rejected: [], error: null });
  });

  it("asks only for the missing questions and names the accepted ones", async () => {
    const { llm, prompts } = scriptedLlm(answer(harborQuestions.slice(0, 9)), answer(harborQuestions.slice(9)));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(bank).toHaveLength(12);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]?.user).toContain("Write 12 questions.");
    expect(prompts[1]?.user).toContain("Write 3 questions.");
    expect(prompts[1]?.user).toContain(harborQuestions[0]?.text);
    expect(run).toMatchObject({ outcome: "llm", tokensIn: 200, tokensOut: 100 });
  });

  it("asks in the extra round only for the multi questions that are missing, and accepts a bank without them", async () => {
    const singles = harborQuestions.filter((question) => question.kind === "single");
    const { llm, prompts } = scriptedLlm(answer(singles.slice(0, 5)), answer(singles.slice(5)));
    const { bank } = await generateBank(harborLofts, llm);

    expect(prompts[0]?.user).toContain('At least 2 questions must be "multi"');
    expect(prompts[1]?.user).toContain('At least 2 questions must be "multi"');
    expect(bank?.length).toBeGreaterThanOrEqual(11);
  });

  it("does not ask for question 12 when 11 already make a valid bank", async () => {
    const { llm, prompts } = scriptedLlm(answer(harborQuestions.slice(0, 11)));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(prompts).toHaveLength(1);
    expect(bank).toHaveLength(11);
    expect(run).toMatchObject({ outcome: "llm", fromLlm: 11, fromDeterministic: 0 });
  });

  it("stops after 2 extra rounds and tops up without the LLM", async () => {
    const { llm, prompts } = scriptedLlm(answer(harborQuestions.slice(0, 5)));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(prompts).toHaveLength(3);
    expect(bank).toHaveLength(11);
    expect(run).toMatchObject({ outcome: "llm_topped_up", fromLlm: 5, fromDeterministic: 6 });
  });

  it("keeps at most 4 critical questions and logs the extra ones", async () => {
    const extra = {
      text: "Where are the fire exits?",
      kind: "single",
      section: "Emergencies",
      quote: "Fire exits are at both ends of every hallway.",
      options: ["At both ends of every hallway", "On the roof", "In the garage", "In the lobby"],
      correct: [0],
    };
    const { llm } = scriptedLlm(answer([...harborQuestions.slice(8), extra, ...harborQuestions.slice(0, 8)]));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(bank).toHaveLength(12);
    expect(criticalCount(bank)).toBe(4);
    expect(run.rejected).toEqual([{ reason: "critical_limit", text: extra.text }]);
  });
});

describe("generateBank with a failing LLM", () => {
  it.each([
    ["an answer that was cut off", readFixture("llm-broken.txt")],
    ["text that is not JSON", "Sorry, I cannot help."],
  ])("recovers from %s in the next round", async (_case, broken) => {
    const { llm } = scriptedLlm(broken, answer(harborQuestions));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(bank).toHaveLength(12);
    expect(run.rejected).toEqual([{ reason: "invalid_json" }]);
  });

  it.each([
    ["a timeout", "hang" as const],
    ["a 5xx", new LlmError("unavailable")],
  ])("retries once after %s", async (_case, failure) => {
    const { llm, prompts } = scriptedLlm(failure, answer(harborQuestions));
    const { run } = await generateBank(harborLofts, llm, { timeoutMs: 20 });

    expect(prompts).toHaveLength(2);
    expect(run).toMatchObject({ outcome: "llm", fromLlm: 12 });
  });

  it.each([
    { name: "two timeouts", steps: ["hang", "hang"] as Step[], calls: 2, error: "timeout" },
    { name: "a rate limit", steps: [new LlmError("rate_limit")], calls: 1, error: "rate_limit" },
    { name: "a rejected request", steps: [new LlmError("rejected")], calls: 1, error: "rejected" },
  ])("uses the generator without LLM after $name", async ({ steps, calls, error }) => {
    const { llm, prompts } = scriptedLlm(...steps);
    const { bank, run } = await generateBank(harborLofts, llm, { timeoutMs: 20 });

    expect(prompts).toHaveLength(calls);
    expect(bank).toHaveLength(11);
    expect(run).toMatchObject({ outcome: "deterministic", fromLlm: 0, fromDeterministic: 11, error });
  });

  it("keeps what the LLM already gave when a later round fails", async () => {
    const { llm } = scriptedLlm(answer(harborQuestions.slice(0, 9)), new LlmError("rate_limit"));
    const { run } = await generateBank(harborLofts, llm);
    expect(run).toMatchObject({ outcome: "llm_topped_up", fromLlm: 9, error: "rate_limit" });
  });

  it("does not go over the total time budget", async () => {
    // Each call is on time, but the third one would end after the budget.
    const prompts: LlmPrompt[] = [];
    const slowLlm: LlmClient = {
      provider: "fake",
      model: "slow",
      complete: async (prompt) => {
        prompts.push(prompt);
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { text: answer(harborQuestions.slice(0, 5)), tokensIn: 0, tokensOut: 0 };
      },
    };
    const { run } = await generateBank(harborLofts, slowLlm, { timeoutMs: 5000, budgetMs: 150 });

    expect(prompts).toHaveLength(2);
    expect(run).toMatchObject({ outcome: "llm_topped_up", fromLlm: 5, error: "timeout" });
  });
});

describe("generateBank with difficult input", () => {
  it("does not lose the good questions when one has a huge quote", async () => {
    const huge = { ...harborQuestions[0], text: "Huge", quote: "a ".repeat(200_000) };
    const { llm } = scriptedLlm(answer([huge, ...harborQuestions]));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(bank).toHaveLength(12);
    expect(run.rejected).toEqual([{ reason: "quote_not_found", text: "Huge" }]);
  });

  it("does not fail with a huge paragraph in the rules", async () => {
    const paragraph = `## More\n\n${"a very long rule without an end ".repeat(4000)} **$1** **$2** **$3** **$4**`;
    const { bank } = await generateBank(`${harborLofts}\n${paragraph}`, undefined);
    expect(bank).toHaveLength(11);
  });

  it("does not ask again without the LLM what the LLM already asked", async () => {
    const checkIn = {
      text: "What time does check-in open?",
      kind: "single",
      section: "Check-in and check-out",
      quote: "Check-in opens at 4:00 PM.",
      options: ["At 4:00 PM", "At 11:00 AM", "At 8:00 PM", "At 10:00 PM"],
      correct: [0],
    };
    const { llm } = scriptedLlm(answer([checkIn]));
    const { bank } = await generateBank(harborLofts, llm);

    expect(bank?.filter((question) => question.quote.startsWith("Check-in opens"))).toHaveLength(1);
  });
});

describe("top-up after the LLM", () => {
  it("does not use a sentence that the LLM already used, even with another answer", async () => {
    const lateCheckOut = {
      text: "How much is late check-out on a Friday?",
      kind: "single",
      section: "Money",
      quote: "On Friday and Saturday it can be booked until 1:00 PM for $50, subject to the next arrival.",
      options: ["$50", "$60", "$80", "It is free"],
      correct: [0],
    };
    const { llm } = scriptedLlm(answer([lateCheckOut]));
    const { bank } = await generateBank(pineCourt, llm);

    expect(bank).toHaveLength(11);
    expect(bank?.filter((question) => question.quote.startsWith("On Friday"))).toHaveLength(1);
  });
});

describe("generateBank without an LLM", () => {
  it.each([
    { building: "Harbor Lofts", markdown: harborLofts, critical: 0 },
    { building: "Pine Court", markdown: pineCourt, critical: 3 },
  ])("builds the bank of $building", async ({ markdown, critical }) => {
    const { bank, run } = await generateBank(markdown, undefined);

    expect(bank).toHaveLength(11);
    expect(criticalCount(bank)).toBe(critical);
    expect(11 - criticalCount(bank)).toBeGreaterThanOrEqual(8);
    expect(new Set(bank?.map((question) => question.quote)).size).toBe(11);
    expect(run).toMatchObject({ outcome: "deterministic", provider: null, model: null, error: null });
  });

  it("returns no bank when the rules do not give enough questions", async () => {
    const { bank, run } = await generateBank("## Noise\n\n- Be quiet, please.", undefined);
    expect(bank).toBeUndefined();
    expect(run.outcome).toBe("failed");
  });
});
