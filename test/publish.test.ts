import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import { migrate } from "../src/db/migrate.ts";
import { getQuiz, saveQuiz, saveSource, type StoredQuestion } from "../src/db/repo.ts";
import { deterministicQuestions } from "../src/quiz/deterministic.ts";
import { getQuizForRules } from "../src/quiz/publish.ts";
import { type LlmClient, LlmError } from "../src/llm/client.ts";
import { countingLlm, openTestDb, rulesFrom } from "./helpers/db.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

const harborAnswer = readFileSync(new URL("./fixtures/llm-harbor-lofts.json", import.meta.url), "utf8");

let db: Db;
beforeAll(async () => {
  db = await openTestDb();
});
afterAll(() => db.close());

const lastRun = async () => {
  const runs = await db.query<Record<string, unknown>>("select * from generation_runs order by created_at desc limit 1");
  return runs[0];
};
const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`))[0]?.n;

/** Moves every generation to the past, as if this time had passed. */
const pass = (time: string) => db.query("update generation_runs set created_at = created_at - $1::interval", [time]);
/** Fails like the free tier when its limit is used up. */
const limitedLlm = () => {
  let calls = 0;
  const llm: LlmClient = {
    ...countingLlm("").llm,
    complete: async () => {
      calls++;
      throw new LlmError("rate_limit");
    },
  };
  return { llm, calls: () => calls };
};

const withoutIds = ({ id: _id, options, ...question }: StoredQuestion) => ({
  ...question,
  options: options.map(({ text, isCorrect }) => ({ text, isCorrect })),
});

describe("migrate", () => {
  it("can run again without errors", async () => {
    await expect(migrate(db)).resolves.toBeUndefined();
  });
});

describe("getQuizForRules", () => {
  it("stores the generated bank as it was validated", async () => {
    const { llm } = countingLlm(harborAnswer);
    const { quizId, reused } = await getQuizForRules(db, rulesFrom(harborLofts), llm);
    const quiz = await getQuiz(db, quizId ?? "");

    expect(reused).toBe(false);
    expect(quiz).toMatchObject({ generatedBy: "llm", model: "test-model", promptVersion: "quiz-v5" });
    expect(quiz?.questions.map((question) => question.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const [index, draft] of JSON.parse(harborAnswer).questions.entries()) {
      const stored = quiz?.questions[index];
      const correct = stored?.options.filter((option) => option.isCorrect).map((option) => option.text);
      expect(stored).toMatchObject({ text: draft.text, kind: draft.kind, quote: draft.quote });
      expect(stored?.maxSelections).toBe(draft.kind === "multi" ? 2 : 1);
      expect(stored?.options.map((option) => option.text).sort()).toEqual([...draft.options].sort());
      expect(correct?.sort()).toEqual(draft.correct.map((option: number) => draft.options[option]).sort());
    }
    expect(await lastRun()).toMatchObject({
      quiz_id: quizId,
      provider: "test",
      outcome: "llm",
      review: "invalid",
      review_model: "reviewer",
      from_llm: 12,
      from_deterministic: 0,
      rejected: [],
      tokens_in: 200,
      tokens_out: 400,
    });
  });

  it("returns the stored quiz for the same building and content, without using the LLM", async () => {
    const { llm, calls } = countingLlm(harborAnswer);
    const first = await getQuizForRules(db, rulesFrom(harborLofts), llm);

    expect(await getQuizForRules(db, rulesFrom(harborLofts), llm)).toEqual({ quizId: first.quizId, reused: true });
    expect(calls()).toBe(0);
  });

  it("copies the bank for another building with the same rules, without using the LLM", async () => {
    const { llm, calls } = countingLlm(harborAnswer);
    const first = await getQuizForRules(db, rulesFrom(harborLofts), llm);
    const runs = await count("generation_runs");
    const second = await getQuizForRules(db, rulesFrom(harborLofts, "copy"), llm);

    expect(second.reused).toBe(true);
    expect(second.quizId).not.toBe(first.quizId);
    const [original, copy] = [await getQuiz(db, first.quizId ?? ""), await getQuiz(db, second.quizId ?? "")];
    expect(copy).toMatchObject({ building: "copy", generatedBy: original?.generatedBy, model: original?.model });
    expect(copy?.questions.map(withoutIds)).toEqual(original?.questions.map(withoutIds));
    expect(calls()).toBe(0);
    expect(await count("generation_runs")).toBe(runs);
  });

  it("keeps the quiz when the same rules move to another link, and records the new link", async () => {
    const { llm, calls } = countingLlm(harborAnswer);
    const old = await getQuizForRules(db, rulesFrom(harborLofts, "moved"), llm);
    const newUrl = "https://example.com/new-link.md";

    expect(await getQuizForRules(db, rulesFrom(harborLofts, "moved", newUrl), llm)).toEqual({ quizId: old.quizId, reused: true });
    expect(calls()).toBe(0);
    expect(await getQuiz(db, old.quizId ?? "")).toMatchObject({ building: "moved", sourceUrl: newUrl });
  });

  it("logs what the reviewer chose and what was marked as correct, for a person to check", async () => {
    const answers = Array.from({ length: 12 }, (_, index) => ({ id: index + 1, right: [] }));
    const { llm } = countingLlm(JSON.stringify({ ...JSON.parse(harborAnswer), answers }));
    await getQuizForRules(db, rulesFrom(`${harborLofts}\nReviewed.`), llm);

    const { rejected, review } = (await lastRun()) as { rejected: unknown[]; review: string };
    expect(review).toBe("done");
    expect(rejected).toHaveLength(12);
    expect(rejected).toContainEqual({
      reason: "reviewer_disagrees",
      text: "How much does late check-out cost?",
      marked: ["$40 per hour"],
      chosen: [],
    });
  });

  it("does not lose the bank when a rejected question has characters that Postgres does not accept", async () => {
    const questions = [{ text: "Bad \u0000 and \ud83d here" }, ...JSON.parse(harborAnswer).questions];
    const { llm } = countingLlm(JSON.stringify({ questions }));
    const { quizId } = await getQuizForRules(db, rulesFrom(`${harborLofts}\nOdd characters.`), llm);

    expect(quizId).toBeDefined();
    expect((await lastRun())?.rejected).toEqual([{ reason: "invalid_shape", text: "Bad  and  here" }]);
  });

  it("generates a new quiz when the rules change and leaves the old one as it was", async () => {
    const old = await getQuizForRules(db, rulesFrom(harborLofts), undefined);
    const before = await getQuiz(db, old.quizId ?? "");
    const changed = await getQuizForRules(db, rulesFrom(harborLofts.replace("4:00 PM", "5:00 PM")), undefined);

    expect(changed.reused).toBe(false);
    expect(changed.quizId).not.toBe(old.quizId);
    expect(await getQuiz(db, old.quizId ?? "")).toEqual(before);
  });

  it("logs a generation that failed, with no quiz", async () => {
    const quizzes = await count("quizzes");
    const { llm } = countingLlm("not json");
    const result = await getQuizForRules(db, rulesFrom("## Noise\n\nBe quiet."), llm);

    expect(result).toEqual({ quizId: undefined, reused: false });
    expect(await count("quizzes")).toBe(quizzes);
    expect(await lastRun()).toMatchObject({ quiz_id: null, outcome: "failed", from_llm: 0 });
    expect((await lastRun())?.rejected).toContainEqual({ reason: "invalid_json" });
  });

  it("stores only one quiz when two requests generate the same rules at once", async () => {
    const quizzes = (await count("quizzes")) ?? 0;
    const runs = (await count("generation_runs")) ?? 0;
    const rules = rulesFrom(pineCourt);
    const results = await Promise.all([getQuizForRules(db, rules, undefined), getQuizForRules(db, rules, undefined)]);

    expect(results[0]?.quizId).toBe(results[1]?.quizId);
    expect(results.map((result) => result.reused).sort()).toEqual([false, true]);
    expect(await count("quizzes")).toBe(quizzes + 1);
    expect(await count("generation_runs")).toBe(runs + 2);
  });

  it("does not leave the correct option in the place where the generator without LLM writes it", async () => {
    const written = new Map(deterministicQuestions(pineCourt).map(({ text, options }) => [text, options]));
    const { quizId } = await getQuizForRules(db, rulesFrom(pineCourt), undefined);
    const questions = (await getQuiz(db, quizId ?? ""))?.questions ?? [];
    const moved = questions.filter(({ text, options }) => options.map((o) => o.text).join() !== written.get(text)?.join());

    expect(questions.length).toBeGreaterThanOrEqual(11);
    expect(moved.length).toBeGreaterThan(questions.length / 2);
  });

  it("does not leave the correct option in the place where the LLM wrote it", async () => {
    const alwaysFirst = JSON.parse(harborAnswer);
    for (const question of alwaysFirst.questions) {
      const correct = question.correct.map((index: number) => question.options[index]);
      const wrong = question.options.filter((option: string) => !correct.includes(option));
      question.options = [...correct, ...wrong];
      question.correct = correct.map((_: string, index: number) => index);
    }
    const { llm } = countingLlm(JSON.stringify(alwaysFirst));
    const { quizId } = await getQuizForRules(db, rulesFrom(`${harborLofts}\nNew line.`), llm);
    const quiz = await getQuiz(db, quizId ?? "");
    const places = quiz?.questions
      .filter((question) => question.kind === "single")
      .map((question) => question.options.findIndex((option) => option.isCorrect));

    expect(new Set(places).size).toBe(4);
  });
});

describe("a stored quiz that was made without the LLM", () => {
  it("is replaced once the LLM works, and the old one stays as it was", async () => {
    const rules = () => rulesFrom(`${harborLofts}\nVersion 1.`, "retry-1");
    const old = await getQuizForRules(db, rules(), undefined);
    const before = await getQuiz(db, old.quizId ?? "");
    // Nobody asked the LLM yet, so there is nothing to wait for.
    const { llm, calls } = countingLlm(harborAnswer);
    const better = await getQuizForRules(db, rules(), llm);

    expect(better).toEqual({ quizId: expect.any(String), reused: false });
    expect(better.quizId).not.toBe(old.quizId);
    expect(await getQuiz(db, better.quizId ?? "")).toMatchObject({ generatedBy: "llm" });
    expect(await getQuiz(db, old.quizId ?? "")).toEqual(before);
    const callsOfOneQuiz = calls();
    await pass("1 day");
    expect(await getQuizForRules(db, rules(), llm)).toEqual({ quizId: better.quizId, reused: true });
    expect(calls()).toBe(callsOfOneQuiz);
  });

  it("waits 15 minutes between tries, and stays when the LLM fails again", async () => {
    const rules = () => rulesFrom(`${harborLofts}\nVersion 2.`, "retry-2");
    const { llm, calls } = limitedLlm();
    const { quizId } = await getQuizForRules(db, rules(), llm);
    expect(calls()).toBe(1);

    await pass("14 minutes");
    expect(await getQuizForRules(db, rules(), llm)).toEqual({ quizId, reused: true });
    expect(calls()).toBe(1);
    await pass("2 minutes");
    expect(await getQuizForRules(db, rules(), llm)).toEqual({ quizId, reused: true });
    expect(calls()).toBe(2);
    expect(await lastRun()).toMatchObject({ quiz_id: null, outcome: "deterministic", error: "rate_limit" });
    // The failed try also starts a new wait.
    expect(await getQuizForRules(db, rules(), llm)).toEqual({ quizId, reused: true });
    expect(calls()).toBe(2);
  });

  it("is not tried again without an LLM", async () => {
    const { quizId } = await getQuizForRules(db, rulesFrom(`${harborLofts}\nVersion 3.`, "retry-3"), undefined);
    const runs = await count("generation_runs");
    expect(await getQuizForRules(db, rulesFrom(`${harborLofts}\nVersion 3.`, "retry-3"), undefined)).toEqual({ quizId, reused: true });
    expect(await count("generation_runs")).toBe(runs);
  });
});

/** An answer with fewer questions than a bank needs. */
const someQuestions = JSON.stringify({ questions: JSON.parse(harborAnswer).questions.slice(0, 5) });
/** Answers once with some questions and then fails. */
const cutOffLlm = (): LlmClient => {
  let calls = 0;
  const complete = async () => {
    if (++calls > 1) throw new LlmError("rate_limit");
    return { text: someQuestions, tokensIn: 0, tokensOut: 0 };
  };
  return { ...countingLlm("").llm, complete };
};
const madeBy = async ({ quizId }: { quizId: string | undefined }) => (await getQuiz(db, quizId ?? ""))?.generatedBy;

describe("a stored quiz that was completed without the LLM", () => {
  it("is tried again when a call had failed", async () => {
    const rules = () => rulesFrom(`${harborLofts}\nVersion 4.`, "retry-4");
    const old = await getQuizForRules(db, rules(), cutOffLlm());
    expect(await getQuiz(db, old.quizId ?? "")).toMatchObject({ generatedBy: "llm_topped_up" });
    await pass("16 minutes");
    const better = await getQuizForRules(db, rules(), countingLlm(harborAnswer).llm);
    expect(await getQuiz(db, better.quizId ?? "")).toMatchObject({ generatedBy: "llm" });
  });

  it("is not tried again when the LLM answered and its questions were not enough", async () => {
    const rules = () => rulesFrom(`${harborLofts}\nVersion 5.`, "retry-5");
    const { quizId } = await getQuizForRules(db, rules(), countingLlm(someQuestions).llm);
    await pass("16 minutes");
    const { llm, calls } = countingLlm(harborAnswer);
    expect(await getQuizForRules(db, rules(), llm)).toEqual({ quizId, reused: true });
    expect(calls()).toBe(0);
  });
});

describe("the retry", () => {
  it("also keeps a quiz with some questions of the LLM in place of one with none", async () => {
    const rules = () => rulesFrom(`${harborLofts}\nVersion 6.`, "retry-6");
    await getQuizForRules(db, rules(), undefined);
    const better = await getQuizForRules(db, rules(), cutOffLlm());
    expect([better.reused, await madeBy(better)]).toEqual([false, "llm_topped_up"]);
  });

  it("works in a database from before there could be two quizzes for the same rules", async () => {
    const oldDb = await openTestDb();
    await oldDb.query("alter table quizzes add constraint quizzes_source_id_key unique (source_id)");
    await migrate(oldDb);
    await getQuizForRules(oldDb, rulesFrom(harborLofts), undefined);
    expect(await getQuizForRules(oldDb, rulesFrom(harborLofts), countingLlm(harborAnswer).llm)).toMatchObject({ reused: false });
    await oldDb.close();
  });

  it("gives the quiz the time when it is saved, not when a transaction that had to wait started", async () => {
    const isLater = await db.tx(async (tx) => {
      const sourceId = await saveSource(tx, rulesFrom("## Any\n\nText.", "waited"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      const id = await saveQuiz(tx, sourceId, [], { model: null, promptVersion: "test", outcome: "deterministic" });
      const rows = await tx.query<{ later: boolean }>("select created_at > now() as later from quizzes where id = $1", [id]);
      return rows[0]?.later;
    });
    expect(isLater).toBe(true);
  });
});

describe("the retry with two buildings that have the same rules", () => {
  it("shares the wait, so that a limit that was just used up is not tried again", async () => {
    const rules = (building: string) => rulesFrom(`${harborLofts}\nVersion 7.`, building);
    await getQuizForRules(db, rules("twin-1"), limitedLlm().llm);
    const { llm, calls } = countingLlm(harborAnswer);
    const copy = await getQuizForRules(db, rules("twin-2"), llm);

    expect([copy.reused, await madeBy(copy), calls()]).toEqual([true, "deterministic", 0]);
    await pass("16 minutes");
    expect(await madeBy(await getQuizForRules(db, rules("twin-2"), llm))).toBe("llm");
  });

  it("copies the better quiz of the other building without using the LLM", async () => {
    const rules = (building: string) => rulesFrom(`${harborLofts}\nVersion 8.`, building);
    await getQuizForRules(db, rules("twin-3"), cutOffLlm());
    expect(await madeBy(await getQuizForRules(db, rules("twin-4"), undefined))).toBe("llm_topped_up");
    await pass("16 minutes");
    await getQuizForRules(db, rules("twin-3"), countingLlm(harborAnswer).llm);

    const { llm, calls } = countingLlm(harborAnswer);
    const copy = await getQuizForRules(db, rules("twin-4"), llm);
    expect([await madeBy(copy), calls()]).toEqual(["llm", 0]);
    expect(await getQuiz(db, copy.quizId ?? "")).toMatchObject({ building: "twin-4" });
    // A third building also copies the best one, not the newest.
    await getQuizForRules(db, rules("twin-5"), undefined);
    expect(await madeBy(await getQuizForRules(db, rules("twin-5"), undefined))).toBe("llm");
  });

  it("retries a copied quiz that a failed call had left short", async () => {
    const rules = (building: string) => rulesFrom(`${harborLofts}\nVersion 9.`, building);
    await getQuizForRules(db, rules("twin-6"), cutOffLlm());
    await getQuizForRules(db, rules("twin-7"), undefined);
    await pass("16 minutes");
    expect(await madeBy(await getQuizForRules(db, rules("twin-7"), countingLlm(harborAnswer).llm))).toBe("llm");
  });
});
