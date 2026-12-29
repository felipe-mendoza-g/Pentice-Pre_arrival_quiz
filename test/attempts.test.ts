import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveAnswer, startAttempt, submitAttempt } from "../src/attempts.ts";
import type { Db } from "../src/db/client.ts";
import { getAttempt, getQuiz, type StoredQuestion } from "../src/db/repo.ts";
import { getQuizForRules } from "../src/quiz/publish.ts";
import { countingLlm, openTestDb, rulesFrom } from "./helpers/db.ts";
import { harborLofts } from "./helpers/house-rules.ts";

const harborAnswer = readFileSync(new URL("./fixtures/llm-harbor-lofts.json", import.meta.url), "utf8");
const PASS = 75;
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

let db: Db;
let quizId: string;
let drawn: StoredQuestion[];
let guestNumber = 0;

beforeAll(async () => {
  db = await openTestDb();
  quizId = (await getQuizForRules(db, rulesFrom(harborLofts), countingLlm(harborAnswer).llm)).quizId ?? "";
  const questions = (await getQuiz(db, quizId))?.questions ?? [];
  const multi = questions.filter((question) => question.kind === "multi").slice(0, 1);
  const single = questions.filter((question) => question.kind === "single" && !question.isCritical).slice(0, 3);
  const critical = questions.filter((question) => question.isCritical).slice(0, 1);
  drawn = [...multi, ...single, ...critical];
});
afterAll(() => db.close());

const newGuest = () => ({ quizId, reservationCode: `HB-${++guestNumber}`, lastName: "Lopez" });

async function newAttempt(): Promise<string> {
  return (await startAttempt(db, newGuest(), drawn)).id;
}

const correctIds = (question: StoredQuestion) => question.options.filter((o) => o.isCorrect).map((o) => o.id);
const wrongIds = (question: StoredQuestion) => question.options.filter((o) => !o.isCorrect).map((o) => o.id);
const at = (index: number) => drawn[index] as StoredQuestion;

async function answerAll(attemptId: string, wrong: StoredQuestion[] = []) {
  for (const question of drawn) {
    const ids = wrong.includes(question) ? wrongIds(question).slice(0, 1) : correctIds(question);
    await saveAnswer(db, attemptId, question.id, ids);
  }
}

describe("startAttempt", () => {
  it("freezes the questions, their order and their weights", async () => {
    const attempt = await getAttempt(db, await newAttempt());

    expect(attempt).toMatchObject({ status: "in_progress", attemptNo: 1, criticalCount: 1, finalScore: null });
    expect(attempt?.questions.map((question) => question.id)).toEqual(drawn.map((question) => question.id));
    expect(attempt?.questions.map((question) => question.weight)).toEqual([1, 1.1, 1.1 ** 2, 1.1 ** 3, 1.1 ** 4]);
  });

  it("returns the same attempt with its answers after a reload", async () => {
    const guest = newGuest();
    const first = await startAttempt(db, guest, drawn);
    await saveAnswer(db, first.id, at(1).id, correctIds(at(1)));
    const reload = await startAttempt(db, { ...guest, reservationCode: ` ${guest.reservationCode.toLowerCase()}`, lastName: "LÓPEZ" }, drawn);

    expect(reload).toEqual({ id: first.id, status: "in_progress" });
    const answers = (await getAttempt(db, first.id))?.questions.map((question) => question.selectedOptionIds);
    expect(answers).toEqual([null, correctIds(at(1)), null, null, null]);
    expect(await getAttempt(db, first.id)).toMatchObject({ lastName: "Lopez", reservationCode: guest.reservationCode });
  });

  it("creates only one attempt when two requests arrive at once", async () => {
    const guest = newGuest();
    const [a, b] = await Promise.all([startAttempt(db, guest, drawn), startAttempt(db, guest, drawn)]);
    expect(a.id).toBe(b.id);
  });

  it.each([0, 2])("stores that the attempt has %i critical questions", async (criticalCount) => {
    const questions = (await getQuiz(db, quizId))?.questions ?? [];
    const critical = questions.filter((question) => question.isCritical).slice(0, criticalCount);
    const { id } = await startAttempt(db, newGuest(), [at(1), ...critical]);
    expect((await getAttempt(db, id))?.criticalCount).toBe(criticalCount);
  });

  it("returns the submitted attempt instead of creating another first one", async () => {
    const guest = newGuest();
    const { id } = await startAttempt(db, guest, drawn);
    await answerAll(id);
    await submitAttempt(db, id, PASS);

    const otherSpelling = { ...guest, reservationCode: guest.reservationCode.toLowerCase(), lastName: "López" };
    expect(await startAttempt(db, guest, drawn)).toEqual({ id, status: "submitted" });
    expect(await startAttempt(db, otherSpelling, drawn)).toEqual({ id, status: "submitted" });
  });
});

describe("saveAnswer", () => {
  it("replaces an earlier answer", async () => {
    const id = await newAttempt();
    await saveAnswer(db, id, at(1).id, wrongIds(at(1)).slice(0, 1));
    await saveAnswer(db, id, at(1).id, correctIds(at(1)));
    expect((await getAttempt(db, id))?.questions[1]?.selectedOptionIds).toEqual(correctIds(at(1)));
  });

  it("rejects marks that the question does not allow and saves nothing", async () => {
    const id = await newAttempt();
    const [multi, single] = [at(0), at(1)];
    const invalid: [string, string[]][] = [
      [single.id, []],
      [single.id, single.options.slice(0, 2).map((option) => option.id)],
      [multi.id, multi.options.slice(0, 3).map((option) => option.id)],
      [single.id, correctIds(at(2))],
      [multi.id, [multi.options[0]?.id ?? "", multi.options[0]?.id ?? ""]],
    ];
    for (const [questionId, optionIds] of invalid) {
      await expect(saveAnswer(db, id, questionId, optionIds)).rejects.toMatchObject({ kind: "invalid_answer" });
    }
    expect((await getAttempt(db, id))?.questions.every((question) => question.selectedOptionIds === null)).toBe(true);
  });

  it("does not find an unknown attempt or a question that this attempt does not have", async () => {
    const outside = (await getQuiz(db, quizId))?.questions.find((question) => !drawn.some(({ id }) => id === question.id));
    const id = await newAttempt();
    const answer = correctIds(at(1));

    await expect(saveAnswer(db, UNKNOWN_ID, at(1).id, answer)).rejects.toMatchObject({ kind: "not_found" });
    await expect(saveAnswer(db, id, outside?.id ?? "", answer)).rejects.toMatchObject({ kind: "not_found" });
  });

  it("does not change an answer after submitting", async () => {
    const id = await newAttempt();
    await answerAll(id);
    const submitted = await submitAttempt(db, id, PASS);

    const change = saveAnswer(db, id, at(1).id, wrongIds(at(1)).slice(0, 1));
    await expect(change).rejects.toMatchObject({ kind: "already_submitted" });
    expect(await getAttempt(db, id)).toEqual(submitted);
  });
});

describe("rules of the attempts table", () => {
  const insert = (code: string, no: number, status: string, parent: string | null = null) =>
    db.query(
      `insert into attempts (quiz_id, reservation_code, guest_last_name, guest_key, attempt_no, critical_count, status,
         parent_attempt_id, final_score, final_pct, passed, submitted_at)
       values ($1, $2, 'Diaz', $2, $3, 0, $4, $5, 4, 100, true, now()) returning id`,
      [quizId, code, no, status, parent],
    ) as Promise<{ id: string }[]>;

  it("allows one open attempt per guest", async () => {
    await insert("open", 1, "in_progress");
    await expect(insert("open", 2, "in_progress")).rejects.toThrow("one_open_attempt");
  });

  it("allows one first attempt per guest, also after submitting", async () => {
    await insert("first", 1, "submitted");
    await expect(insert("first", 1, "in_progress")).rejects.toThrow("one_attempt_per_number");
  });

  it("allows one retake per attempt", async () => {
    const [first] = await insert("retake", 1, "submitted");
    await insert("retake", 2, "submitted", first?.id);
    await expect(insert("retake", 3, "submitted", first?.id)).rejects.toThrow("one_retake");
  });

  it("does not allow a submitted attempt without its result", async () => {
    const [open] = await insert("result", 1, "in_progress");
    const change = db.query("update attempts set status = 'submitted', final_score = null where id = $1", [open?.id]);
    await expect(change).rejects.toThrow("submitted_has_result");
  });
});

describe("submitAttempt", () => {
  it("scores a perfect attempt", async () => {
    const id = await newAttempt();
    await answerAll(id);
    const attempt = await submitAttempt(db, id, PASS);

    expect(attempt).toMatchObject({ status: "submitted", finalScore: 4, finalPct: 100, passed: true });
    expect(attempt.questions.map((question) => question.score)).toEqual([4, 4, 4, 4, 4]);
  });

  it("gives 2 points for one correct mark in a multi question", async () => {
    const id = await newAttempt();
    await answerAll(id);
    await saveAnswer(db, id, at(0).id, correctIds(at(0)).slice(0, 1));
    const attempt = await submitAttempt(db, id, PASS);

    // (1.0 * 2 + 5.1051 * 4) / 6.1051
    expect(attempt).toMatchObject({ finalScore: 3.6724, finalPct: 91.8, passed: true });
    expect(attempt.questions[0]?.score).toBe(2);
  });

  it("does not pass with 76% when the missed question is critical", async () => {
    const id = await newAttempt();
    await answerAll(id, [at(4)]);
    expect(await submitAttempt(db, id, PASS)).toMatchObject({ finalScore: 3.0407, finalPct: 76, passed: false });
  });

  it("stores when it was submitted and which questions were wrong", async () => {
    const id = await newAttempt();
    await answerAll(id, [at(2)]);
    await submitAttempt(db, id, PASS);

    const [attempt] = await db.query<{ at: Date | null }>("select submitted_at as at from attempts where id = $1", [id]);
    const wrong = await db.query("select question_id from answers where attempt_id = $1 and is_wrong", [id]);
    expect(attempt?.at).not.toBeNull();
    expect(wrong).toEqual([{ question_id: at(2).id }]);
  });

  it("needs every question answered, and the attempt stays open", async () => {
    const id = await newAttempt();
    await saveAnswer(db, id, at(1).id, correctIds(at(1)));

    await expect(submitAttempt(db, id, PASS)).rejects.toMatchObject({ kind: "unanswered" });
    expect(await getAttempt(db, id)).toMatchObject({ status: "in_progress", finalScore: null });
  });

  it("returns the same result when it is repeated, even with another threshold", async () => {
    const id = await newAttempt();
    await answerAll(id, [at(1)]);
    const [first, second] = await Promise.all([submitAttempt(db, id, PASS), submitAttempt(db, id, 100)]);
    expect(second).toEqual(first);
  });

  it("does not find an unknown attempt", async () => {
    await expect(submitAttempt(db, UNKNOWN_ID, PASS)).rejects.toMatchObject({ kind: "not_found" });
  });
});
