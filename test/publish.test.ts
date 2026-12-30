import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import { migrate } from "../src/db/migrate.ts";
import { getQuiz, type StoredQuestion } from "../src/db/repo.ts";
import { deterministicQuestions } from "../src/quiz/deterministic.ts";
import { getQuizForRules } from "../src/quiz/publish.ts";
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
