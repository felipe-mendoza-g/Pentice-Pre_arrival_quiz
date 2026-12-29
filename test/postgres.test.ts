import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveAnswer, startAttempt, startRetake, submitAttempt } from "../src/attempts.ts";
import { type Db, openDb } from "../src/db/client.ts";
import { migrate } from "../src/db/migrate.ts";
import { getAttempt, getQuiz } from "../src/db/repo.ts";
import { drawFirstAttempt } from "../src/quiz/draw.ts";
import { getQuizForRules } from "../src/quiz/publish.ts";
import { rulesFrom } from "./helpers/db.ts";
import { pineCourt } from "./helpers/house-rules.ts";

// PGlite runs one transaction at a time, so only a real Postgres can prove the locks.
// Skipped unless TEST_DATABASE_URL points to a test database. It adds rows and deletes nothing.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("with a real Postgres", () => {
  const run = Date.now();
  const rules = `${pineCourt}\nTest run ${run}.`;
  let db: Db;
  beforeAll(async () => {
    db = await openDb(url);
    await migrate(db);
  });
  afterAll(() => db.close());

  it("stores one quiz per building when 8 requests for 2 buildings generate the same rules at once", async () => {
    const buildings = [`${run}-a`, `${run}-b`];
    const requests = [...buildings, ...buildings, ...buildings, ...buildings].map((building) =>
      getQuizForRules(db, rulesFrom(rules, building), undefined),
    );
    const ids = (await Promise.all(requests)).map((result) => result.quizId);
    expect(new Set(ids).size).toBe(2);
    expect(ids.map((id) => ids.indexOf(id))).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
  });

  it("keeps one attempt, and a score that matches its answers, when requests arrive at once", async () => {
    const { quizId = "" } = await getQuizForRules(db, rulesFrom(rules), undefined);
    const questions = drawFirstAttempt((await getQuiz(db, quizId))?.questions ?? []);
    const optionId = (index: number, isCorrect: boolean) =>
      questions[index]?.options.find((option) => option.isCorrect === isCorrect)?.id ?? "";

    for (let round = 0; round < 20; round++) {
      const guest = { quizId, reservationCode: `${run}-${round}`, lastName: "Ruiz" };
      const starts = await Promise.all(Array.from({ length: 6 }, () => startAttempt(db, guest)));
      expect(new Set(starts.map((attempt) => attempt.id)).size).toBe(1);

      const id = starts[0]?.id ?? "";
      for (const [index, question] of questions.entries()) await saveAnswer(db, id, question.id, [optionId(index, true)]);
      const lateChange = saveAnswer(db, id, questions[0]?.id ?? "", [optionId(0, false)]).catch(() => undefined);
      await Promise.all([lateChange, submitAttempt(db, id, 75), submitAttempt(db, id, 75)]);

      const first = (await getAttempt(db, id))?.questions[0];
      expect(first?.score).toBe(first?.selectedOptionIds?.[0] === optionId(0, true) ? 4 : 0);
    }
  });

  it("creates one retake when requests arrive at once, and says which one to the others", async () => {
    const { quizId = "" } = await getQuizForRules(db, rulesFrom(rules), undefined);
    for (let round = 0; round < 10; round++) {
      const { id } = await startAttempt(db, { quizId, reservationCode: `${run}-again-${round}`, lastName: "Ruiz" });
      for (const { id: questionId, options } of (await getAttempt(db, id))?.questions ?? []) {
        await saveAnswer(db, id, questionId, [options.find((option) => !option.isCorrect)?.id ?? ""]);
      }
      await submitAttempt(db, id, 75);

      const results = await Promise.allSettled(Array.from({ length: 6 }, () => startRetake(db, id)));
      const [created, ...others] = results.toSorted((a, b) => a.status.localeCompare(b.status));
      const retakeId = created?.status === "fulfilled" ? created.value : undefined;
      expect(retakeId).toBeDefined();
      for (const other of others) {
        expect(other).toMatchObject({ status: "rejected", reason: { kind: "already_retaken", attemptId: retakeId } });
      }
    }
  });

  it("reports an error, without stopping the process, when the connection drops in a transaction", async () => {
    const dropped = db.tx((tx) => tx.query("select pg_terminate_backend(pg_backend_pid())"));
    await expect(dropped).rejects.toThrow();
    expect(await db.query("select 1 as ok")).toEqual([{ ok: 1 }]);
  });

  it("undoes the transaction and keeps the connection when a request is not allowed", async () => {
    const pid = async () => (await db.query<{ pid: number }>("select pg_backend_pid() as pid"))[0]?.pid;
    const before = await pid();
    await expect(db.tx(() => Promise.reject(new Error("not allowed")))).rejects.toThrow("not allowed");
    expect(await pid()).toBe(before);
  });
});
