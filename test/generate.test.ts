import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlmClient, type LlmClient, LlmError, type LlmPrompt } from "../src/llm/client.ts";
import { generateBank } from "../src/quiz/generate.ts";
import type { DraftQuestion } from "../src/quiz/schema.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

const readFixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const harborQuestions: DraftQuestion[] = JSON.parse(readFixture("llm-harbor-lofts.json")).questions;
const answer = (questions: unknown[]) => JSON.stringify({ questions });

type Step = string | LlmError | "hang";

/**
 * Fake LLM that follows a script, one step per call, and keeps the prompts it received.
 * Its reviews cannot be read, so they change nothing.
 */
function scriptedLlm(...steps: Step[]) {
  return reviewedLlm("no review", ...steps);
}

/** The same, with its own answer to the reviews. */
function reviewedLlm(review: Step | ((prompt: LlmPrompt) => string), ...steps: Step[]) {
  const prompts: LlmPrompt[] = [];
  const reviews: LlmPrompt[] = [];
  const llm: LlmClient = {
    provider: "fake",
    model: "scripted",
    reviewModel: "reviewer",
    complete: async (prompt) => {
      const isReview = prompt.role === "reviewer";
      const reply = isReview ? review : (steps[prompts.length] ?? answer([]));
      const step = typeof reply === "function" ? reply(prompt) : reply;
      (isReview ? reviews : prompts).push(prompt);
      if (step === "hang") return new Promise(() => {});
      if (step instanceof LlmError) throw step;
      return { text: step, tokensIn: 100, tokensOut: 50 };
    },
  };
  return { llm, prompts, reviews };
}

const criticalCount = (bank: { isCritical: boolean }[] = []) => bank.filter((question) => question.isCritical).length;

describe("generateBank with a working LLM", () => {
  it.each([
    { building: "Harbor Lofts", markdown: harborLofts },
    { building: "Pine Court", markdown: pineCourt },
  ])("builds the bank of $building with the fake provider in one call", async ({ markdown }) => {
    const llm = createLlmClient({ provider: "fake", baseUrl: undefined, apiKey: undefined, model: undefined, reviewModel: undefined, reasoningEffort: undefined, timeoutMs: 1000 });
    const { bank, run } = await generateBank(markdown, llm);

    expect(bank).toHaveLength(12);
    expect(criticalCount(bank)).toBe(4);
    expect(run).toMatchObject({ outcome: "llm", fromLlm: 12, fromDeterministic: 0, rejected: [], error: null, review: "invalid" });
  });

  it("asks only for the missing questions and names the accepted ones", async () => {
    const { llm, prompts } = scriptedLlm(answer(harborQuestions.slice(0, 9)), answer(harborQuestions.slice(9)));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(bank).toHaveLength(12);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]?.user).toContain("Write 12 questions.");
    expect(prompts[1]?.user).toContain("Write 3 questions.");
    expect(prompts[1]?.user).toContain(harborQuestions[0]?.text);
    // Two rounds and one review.
    expect(run).toMatchObject({ outcome: "llm", tokensIn: 300, tokensOut: 150 });
  });

  it("asks in the extra round only for the multi questions that are missing, and accepts a bank without them", async () => {
    const singles = harborQuestions.filter((question) => question.kind === "single");
    const { llm, prompts } = scriptedLlm(answer(singles.slice(0, 5)), answer(singles.slice(5)));
    const { bank } = await generateBank(harborLofts, llm);

    expect(prompts[0]?.user).toContain('At least 2 questions must be "multi"');
    expect(prompts[1]?.user).toContain('At least 2 questions must be "multi"');
    expect(bank?.length).toBeGreaterThanOrEqual(11);
  });

  it("asks in the extra round only for the critical questions that are missing", async () => {
    const critical = harborQuestions.slice(8);
    const { llm, prompts } = scriptedLlm(answer(critical.slice(0, 3)), answer(harborQuestions));
    await generateBank(harborLofts, llm);

    expect(prompts[0]?.user).toContain("At least 4 questions must be about rules");
    expect(prompts[1]?.user).toContain("Write 9 questions.");
    expect(prompts[1]?.user).toContain("At least 1 question must be about rules");
  });

  it("does not ask for multi questions in the extra round when the bank has 2", async () => {
    const multi = harborQuestions.filter((question) => question.kind === "multi").slice(0, 2);
    const { llm, prompts } = scriptedLlm(answer(multi), answer(harborQuestions));
    await generateBank(harborLofts, llm);

    expect(prompts[1]?.user).toContain("Write 10 questions.");
    expect(prompts[1]?.user).not.toContain('must be "multi"');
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

describe("the default time limits", () => {
  afterEach(() => vi.restoreAllMocks());

  it("give 20 seconds to each call and 45 to all of them", async () => {
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const waits = vi.spyOn(AbortSignal, "timeout");
    const { llm } = scriptedLlm();
    const slowLlm: LlmClient = {
      ...llm,
      complete: (prompt, signal) => {
        clock += 18_000;
        return llm.complete(prompt, signal);
      },
    };
    await generateBank(harborLofts, slowLlm);

    expect(waits.mock.calls).toEqual([[20_000], [20_000], [9_000]]);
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
      reviewModel: "reviewer",
      complete: async (prompt) => {
        if (prompt.role === "writer") prompts.push(prompt);
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { text: answer(harborQuestions.slice(0, 5)), tokensIn: 0, tokensOut: 0 };
      },
    };
    const { run } = await generateBank(harborLofts, slowLlm, { timeoutMs: 5000, budgetMs: 150 });

    expect(prompts).toHaveLength(2);
    expect(run).toMatchObject({ outcome: "llm_topped_up", fromLlm: 5, error: "timeout" });
  });
});

describe("review by a second LLM call", () => {
  /** A reviewer that reads the prompt and is right, except in some questions, where it finds no right option. */
  const reviewer = (...disagreesWith: (DraftQuestion | undefined)[]) => ({ user }: LlmPrompt): string => {
    const list: { id: number; question: string; options: Record<string, string> }[] = JSON.parse(/^\[\{.*$/m.exec(user)?.[0] ?? "");
    const answers = list.map(({ id, question, options }) => {
      const draft = harborQuestions.find(({ text }) => text === question);
      const right = Object.keys(options).filter((letter) => draft?.correct.some((index) => draft.options[index] === options[letter]));
      return { id, right: disagreesWith.includes(draft) ? [] : right };
    });
    return JSON.stringify({ answers });
  };

  it("reviews the whole bank in one call, without telling which options are marked as correct", async () => {
    const { llm, reviews } = reviewedLlm(reviewer(), answer(harborQuestions));
    const { bank, run } = await generateBank(harborLofts, llm);

    expect(bank).toHaveLength(12);
    expect(run).toMatchObject({ outcome: "llm", model: "scripted", review: "done", reviewModel: "reviewer", rejected: [] });
    expect(reviews).toHaveLength(1);
    for (const { text } of harborQuestions) expect(reviews[0]?.user).toContain(text);
    expect(reviews[0]?.user).toContain(harborLofts);
    // A question can have one or two right options, and the reviewer must not have to guess how many.
    expect(reviews[0]?.user).toContain("from zero to four letters");
    expect(reviews[0]).toMatchObject({ temperature: 0, seed: expect.any(Number) });
    expect(reviews[0]?.user).not.toMatch(/"correct"|"quote"|"kind"/);
  });

  it("shows the reviewer the options in another order, because the LLM often writes the correct one first", async () => {
    const correctFirst = harborQuestions.map((question) => {
      const isCorrect = (_option: string, index: number) => question.correct.includes(index);
      const wrong = question.options.filter((option, index) => !isCorrect(option, index));
      return { ...question, options: [...question.options.filter(isCorrect), ...wrong], correct: question.correct.map((_, i) => i) };
    });
    const firstLetters = new Set<string>();
    const { llm } = reviewedLlm((prompt) => {
      const reply = reviewer()(prompt);
      for (const { right } of JSON.parse(reply).answers) firstLetters.add(right[0]);
      return reply;
    }, answer(correctFirst));

    expect((await generateBank(harborLofts, llm)).run).toMatchObject({ review: "done", fromLlm: 12 });
    expect(firstLetters.size).toBeGreaterThan(2);
  });

  it("shares the total time with the rounds", async () => {
    const slowLlm: LlmClient = {
      provider: "fake",
      model: "slow",
      reviewModel: "reviewer",
      complete: async (prompt) => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { text: prompt.role === "reviewer" ? reviewer()(prompt) : answer(harborQuestions), tokensIn: 0, tokensOut: 0 };
      },
    };
    const { bank, run } = await generateBank(harborLofts, slowLlm, { timeoutMs: 5000, budgetMs: 150 });

    expect(bank).toHaveLength(12);
    expect(run).toMatchObject({ outcome: "llm", review: "timeout" });
  });

  it("drops the questions where the reviewer finds other right options, and logs them", async () => {
    const { llm, prompts } = reviewedLlm(reviewer(harborQuestions[1], harborQuestions[4]), answer(harborQuestions));
    const { bank, run } = await generateBank(harborLofts, llm);

    const texts = bank?.map(({ text }) => text);
    expect(texts).not.toContain(harborQuestions[1]?.text);
    expect(texts).not.toContain(harborQuestions[4]?.text);
    expect(prompts).toHaveLength(1);
    // Both were normal questions, and a bank needs 8 of them.
    expect(bank).toHaveLength(12);
    expect(run).toMatchObject({ outcome: "llm_topped_up", fromLlm: 10, fromDeterministic: 2, review: "done" });
    expect(run.rejected).toEqual([
      // With the marked and the chosen options, so that a person can check who was right.
      { reason: "reviewer_disagrees", text: harborQuestions[1]?.text, marked: ["$40 per hour"], chosen: [] },
      { reason: "reviewer_disagrees", text: harborQuestions[4]?.text, marked: ["10:00 PM to 8:00 AM"], chosen: [] },
    ]);
  });

  it.each([
    ["the provider's limit", new LlmError("rate_limit"), "rate_limit"],
    ["a timeout", "hang" as const, "timeout"],
    ["an answer that is not JSON", "All good!", "invalid"],
    ["an answer with another shape", '{"answers":[{"id":1,"right":"A"}]}', "invalid"],
  ])("keeps the bank after %s, and logs that nobody reviewed it", async (_case, review, logged) => {
    const { llm, reviews } = reviewedLlm(review, answer(harborQuestions));
    const { bank, run } = await generateBank(harborLofts, llm, { timeoutMs: 20 });

    expect(reviews).toHaveLength(1);
    expect(bank).toHaveLength(12);
    expect(run).toMatchObject({ outcome: "llm", rejected: [], error: null, review: logged });
  });

  it("also reviews the questions of the LLM when they are not enough, but not the ones made without it", async () => {
    const { llm, reviews } = reviewedLlm(reviewer(), answer(harborQuestions.slice(0, 5)));
    const { run } = await generateBank(harborLofts, llm);

    expect(run).toMatchObject({ outcome: "llm_topped_up", fromLlm: 5, review: "done" });
    expect(reviews[0]?.user).toContain(harborQuestions[4]?.text);
    expect(reviews[0]?.user).not.toContain("Complete the rule");
  });

  it("is skipped when no question comes from the LLM", async () => {
    const { llm, reviews } = reviewedLlm(reviewer(), new LlmError("rejected"));
    expect((await generateBank(harborLofts, llm)).run.review).toBe("skipped");
    expect((await generateBank(harborLofts, undefined)).run.review).toBe("skipped");
    expect(reviews).toHaveLength(0);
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
