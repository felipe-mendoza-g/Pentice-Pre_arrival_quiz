import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { saveAnswer, startAttempt, startRetake, submitAttempt } from "../src/attempts.ts";
import type { Db } from "../src/db/client.ts";
import { getAttempt, getQuiz, type StoredQuestion } from "../src/db/repo.ts";
import { drawFirstAttempt } from "../src/quiz/draw.ts";
import { getQuizForRules } from "../src/quiz/publish.ts";
import { countingLlm, openTestDb, rulesFrom } from "./helpers/db.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

const fixture = readFileSync(new URL("./fixtures/llm-harbor-lofts.json", import.meta.url), "utf8");
const harborQuestions: { kind: string }[] = JSON.parse(fixture).questions;
// The bank starts with a critical question and a multi one. The attempt must be: 1 multi, 4 single, 2 critical.
const first = [harborQuestions.at(-1), harborQuestions.find((question) => question.kind === "multi")];
const harborAnswer = JSON.stringify({ questions: [...first, ...harborQuestions.filter((q) => !first.includes(q))] });
const PASS = 75;
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

let db: Db;
let quizId: string;
let drawn: StoredQuestion[];
let guestNumber = 0;

beforeAll(async () => {
  db = await openTestDb();
  quizId = (await getQuizForRules(db, rulesFrom(harborLofts), countingLlm(harborAnswer).llm)).quizId ?? "";
  drawn = drawFirstAttempt((await getQuiz(db, quizId))?.questions ?? []);
});
// Some tests change the rules of the building. The first rules are the current ones again for the next test.
afterEach(() => getQuizForRules(db, rulesFrom(harborLofts), undefined));
afterAll(() => db.close());

const newGuest = () => ({ quizId, reservationCode: `HB-${++guestNumber}`, lastName: "Lopez" });

async function newAttempt(): Promise<string> {
  return (await startAttempt(db, newGuest())).id;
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

    expect(attempt).toMatchObject({ status: "in_progress", attemptNo: 1, criticalCount: 2, finalScore: null });
    expect(attempt?.questions.map((question) => question.id)).toEqual(drawn.map((question) => question.id));
    expect(attempt?.questions.map((question) => question.weight)).toEqual(
      [0, 1, 2, 3, 4, 5, 6].map((power) => 1.1 ** power),
    );
  });

  it("returns the same attempt with its answers after a reload", async () => {
    const guest = newGuest();
    const first = await startAttempt(db, guest);
    await saveAnswer(db, first.id, at(1).id, correctIds(at(1)));
    const reload = await startAttempt(db, { ...guest, reservationCode: ` ${guest.reservationCode.toLowerCase()}.` });

    expect(reload).toEqual({ id: first.id, status: "in_progress" });
    const answers = (await getAttempt(db, first.id))?.questions.map((question) => question.selectedOptionIds);
    expect(answers).toEqual([null, correctIds(at(1)), null, null, null, null, null]);
    expect(await getAttempt(db, first.id)).toMatchObject({ lastName: "Lopez", reservationCode: guest.reservationCode });
  });

  it("keeps the last name of the guest who started when another person of the reservation comes later", async () => {
    const guest = newGuest();
    const { id } = await startAttempt(db, guest);

    expect(await startAttempt(db, { ...guest, lastName: "Perez" })).toEqual({ id, status: "in_progress" });
    expect((await getAttempt(db, id))?.lastName).toBe("Lopez");
  });

  it("gives each building its own attempt when they share a reservation code, also with the same rules", async () => {
    const guest = newGuest();
    const { id } = await startAttempt(db, guest);
    const [copy, other] = [
      await getQuizForRules(db, rulesFrom(harborLofts, "same-rules"), undefined),
      await getQuizForRules(db, rulesFrom(pineCourt, "pine-court"), undefined),
    ];
    const ids = [id];
    for (const { quizId: otherQuiz } of [copy, other]) {
      ids.push((await startAttempt(db, { ...guest, quizId: otherQuiz ?? "" })).id);
    }
    expect(new Set(ids).size).toBe(3);
  });

  it("keeps the attempt and its questions when the rules of the building change during the stay", async () => {
    const guest = newGuest();
    const { id } = await startAttempt(db, guest);
    const before = await getAttempt(db, id);
    const newRules = harborLofts.replace("4:00 PM", "5:00 PM");
    const changed = await getQuizForRules(db, rulesFrom(newRules, "test-building", "https://example.com/new-link.md"), undefined);
    const newQuiz = { ...guest, quizId: changed.quizId ?? "" };

    expect(newQuiz.quizId).not.toBe(quizId);
    expect(await startAttempt(db, newQuiz)).toEqual({ id, status: "in_progress" });
    expect(await getAttempt(db, id)).toEqual(before);
    await answerAll(id);
    await submitAttempt(db, id, PASS);
    expect(await startAttempt(db, newQuiz)).toEqual({ id, status: "submitted" });
  });

  it("starts a new guest with the current quiz of the building, also with the link of an older one", async () => {
    const changed = harborLofts.replace("4:00 PM", "5:00 PM");
    const old = await getQuizForRules(db, rulesFrom(harborLofts, "changing"), undefined);
    const current = await getQuizForRules(db, rulesFrom(changed, "changing"), undefined);
    const guest = { quizId: old.quizId ?? "", reservationCode: "NEW-1", lastName: "Lopez" };
    const { id, rulesUpdated } = await startAttempt(db, guest);

    expect(current.quizId).not.toBe(old.quizId);
    expect(await getAttempt(db, id)).toMatchObject({ quizId: current.quizId });
    expect(rulesUpdated).toBe(true);
    expect(await startAttempt(db, guest)).toEqual({ id, status: "in_progress" });
    const withNewLink = { ...guest, quizId: current.quizId ?? "", reservationCode: "NEW-2" };
    expect((await startAttempt(db, withNewLink)).rulesUpdated).toBe(false);
  });

  it("does not start a new guest when the current rules have no quiz, and keeps the attempts already started", async () => {
    const old = await getQuizForRules(db, rulesFrom(harborLofts, "failing"), undefined);
    const early = { quizId: old.quizId ?? "", reservationCode: "EARLY-1", lastName: "Lopez" };
    const started = await startAttempt(db, early);
    const failed = await getQuizForRules(db, rulesFrom("## Noise\n\nBe quiet.", "failing"), undefined);

    expect(failed.quizId).toBeUndefined();
    await expect(startAttempt(db, { ...early, reservationCode: "LATE-1" })).rejects.toMatchObject({ kind: "quiz_unavailable" });
    expect(await startAttempt(db, early)).toEqual({ id: started.id, status: "in_progress" });
    expect(await getAttempt(db, started.id)).toMatchObject({ quizId: old.quizId });
  });

  it("starts with the newest quiz of the same rules, without saying that the rules changed", async () => {
    const without = await getQuizForRules(db, rulesFrom(`${harborLofts}\nOne more line.`, "retried"), undefined);
    const withLlm = await getQuizForRules(db, rulesFrom(`${harborLofts}\nOne more line.`, "retried"), countingLlm(harborAnswer).llm);
    const guest = { quizId: without.quizId ?? "", reservationCode: "SAME-1", lastName: "Lopez" };
    const { id, rulesUpdated } = await startAttempt(db, guest);

    expect(withLlm.quizId).not.toBe(without.quizId);
    expect(await getAttempt(db, id)).toMatchObject({ quizId: withLlm.quizId });
    expect(rulesUpdated).toBe(false);
  });

  it("creates only one attempt when two requests arrive at once", async () => {
    const guest = newGuest();
    const [a, b] = await Promise.all([startAttempt(db, guest), startAttempt(db, guest)]);
    expect(a.id).toBe(b.id);
  });

  it("stores that an attempt has no critical questions, as with Harbor Lofts without LLM", async () => {
    const other = await getQuizForRules(db, rulesFrom(`${harborLofts}\nWithout LLM.`), undefined);
    const { id } = await startAttempt(db, { ...newGuest(), quizId: other.quizId ?? "" });
    const attempt = await getAttempt(db, id);
    expect(attempt?.criticalCount).toBe(0);
    expect(attempt?.questions).toHaveLength(7);
  });

  it("gives the same questions to every guest", async () => {
    const [a, b] = [await getAttempt(db, await newAttempt()), await getAttempt(db, await newAttempt())];
    expect(a?.questions).toEqual(b?.questions);
  });

  it("does not find an unknown quiz", async () => {
    await expect(startAttempt(db, { ...newGuest(), quizId: UNKNOWN_ID })).rejects.toMatchObject({ kind: "not_found" });
  });

  it("returns the submitted attempt instead of creating another first one", async () => {
    const guest = newGuest();
    const { id } = await startAttempt(db, guest);
    await answerAll(id);
    await submitAttempt(db, id, PASS);

    const otherSpelling = { ...guest, reservationCode: guest.reservationCode.replace("-", " ") };
    const otherLastName = { ...guest, lastName: "Perez" };
    expect(await startAttempt(db, guest)).toEqual({ id, status: "submitted" });
    expect(await startAttempt(db, otherLastName)).toEqual({ id, status: "submitted" });
    expect(await startAttempt(db, otherSpelling)).toEqual({ id, status: "submitted" });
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

describe("startRetake", () => {
  /** A submitted first attempt where these questions were missed. The last one is critical, so missing it is not passing. */
  async function submitted(wrong: StoredQuestion[], guest = newGuest()) {
    const { id } = await startAttempt(db, guest);
    await answerAll(id, wrong);
    return { id, guest, result: await submitAttempt(db, id, PASS) };
  }

  it("creates a second attempt with the missed questions, new ones and the weights of their new places", async () => {
    const { id, guest } = await submitted([at(1), at(6)]);
    const retake = await getAttempt(db, await startRetake(db, id));
    const ids = retake?.questions.map((question) => question.id) ?? [];
    const right = drawn.filter((question) => ![at(1), at(6)].includes(question)).map((question) => question.id);

    expect(retake).toMatchObject({ quizId, attemptNo: 2, status: "in_progress", finalScore: null, passed: null });
    expect(retake).toMatchObject({ reservationCode: guest.reservationCode, lastName: "Lopez" });
    expect(ids).toEqual(expect.arrayContaining([at(1).id, at(6).id]));
    expect(ids.filter((question) => right.includes(question))).toEqual([]);
    expect(ids.length).toBeGreaterThanOrEqual(5);
    expect(retake?.criticalCount).toBe(retake?.questions.filter((question) => question.isCritical).length);
    expect(retake?.questions.every((question) => question.selectedOptionIds === null)).toBe(true);
    expect(retake?.questions.map(({ position, weight }) => [position, weight])).toEqual(
      ids.map((_, index) => [index + 1, 1.1 ** index]),
    );
  });

  it("also repeats a question with half of the points", async () => {
    const { id } = await startAttempt(db, newGuest());
    await answerAll(id, [at(6)]);
    await saveAnswer(db, id, at(0).id, correctIds(at(0)).slice(0, 1));
    await submitAttempt(db, id, PASS);
    const retake = await getAttempt(db, await startRetake(db, id));
    expect(retake?.questions.map((question) => question.id)).toContain(at(0).id);
  });

  it("leaves the first attempt as it was, also after the retake is submitted", async () => {
    const { id, result } = await submitted([at(6)]);
    const retakeId = await startRetake(db, id);
    const retake = await getAttempt(db, retakeId);
    for (const question of retake?.questions ?? []) await saveAnswer(db, retakeId, question.id, correctIds(question));

    expect(await submitAttempt(db, retakeId, PASS)).toMatchObject({ attemptNo: 2, finalPct: 100, passed: true });
    expect(await getAttempt(db, id)).toEqual(result);
  });

  it("is also for a guest below the threshold with every critical question right", async () => {
    const { id, result } = await submitted([at(2), at(3), at(4)]);
    expect(result).toMatchObject({ passed: false });
    expect((await getAttempt(db, await startRetake(db, id)))?.attemptNo).toBe(2);
  });

  it("is the attempt that the guest gets back after a reload", async () => {
    const { id, guest } = await submitted([at(6)]);
    const retakeId = await startRetake(db, id);
    expect(await startAttempt(db, guest)).toEqual({ id: retakeId, status: "in_progress" });
  });

  it("uses the quiz of the first attempt when the rules of the building changed", async () => {
    const { id } = await submitted([at(6)]);
    await getQuizForRules(db, rulesFrom(harborLofts.replace("$300", "$350")), undefined);
    expect((await getAttempt(db, await startRetake(db, id)))?.quizId).toBe(quizId);
  });

  it("is only one: asking again gives the id of the retake, from any of the two attempts", async () => {
    const { id } = await submitted([at(6)]);
    const retakeId = await startRetake(db, id);
    const refused = { kind: "already_retaken", attemptId: retakeId };
    await expect(startRetake(db, id)).rejects.toMatchObject(refused);
    await expect(startRetake(db, retakeId)).rejects.toMatchObject(refused);

    for (const question of (await getAttempt(db, retakeId))?.questions ?? []) {
      await saveAnswer(db, retakeId, question.id, wrongIds(question).slice(0, 1));
    }
    await submitAttempt(db, retakeId, PASS);
    await expect(startRetake(db, retakeId)).rejects.toMatchObject(refused);
  });

  it("creates only one when two requests arrive at once", async () => {
    const { id } = await submitted([at(6)]);
    const results = await Promise.allSettled([startRetake(db, id), startRetake(db, id)]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("needs a submitted attempt that did not pass", async () => {
    await expect(startRetake(db, await newAttempt())).rejects.toMatchObject({ kind: "not_submitted" });
    for (const wrong of [[], [at(1)]]) {
      const { id, result } = await submitted(wrong);
      expect(result.passed).toBe(true);
      await expect(startRetake(db, id)).rejects.toMatchObject({ kind: "already_passed" });
    }
    await expect(startRetake(db, UNKNOWN_ID)).rejects.toMatchObject({ kind: "not_found" });
  });
});

describe("rules of the attempts table", () => {
  const insert = (code: string, no: number, status: string, parent: string | null = null) =>
    db.query(
      `insert into attempts (quiz_id, building, reservation_code, guest_last_name, reservation_key, attempt_no, critical_count, status,
         parent_attempt_id, final_score, final_pct, passed, submitted_at)
       values ($1, 'test-building', $2, 'Diaz', $2, $3, 0, $4, $5, 4, 100, true, now()) returning id`,
      [quizId, code, no, status, parent],
    ) as Promise<{ id: string }[]>;

  it("allows one open attempt per reservation", async () => {
    await insert("open", 1, "in_progress");
    await expect(insert("open", 2, "in_progress")).rejects.toThrow("one_open_attempt");
  });

  it("does not allow a reservation code without letters or digits", async () => {
    await expect(startAttempt(db, { ...newGuest(), reservationCode: "--" })).rejects.toThrow("reservation_key");
  });

  it("allows one first attempt per reservation, also after submitting", async () => {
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
    expect(attempt.questions.map((question) => question.score)).toEqual([4, 4, 4, 4, 4, 4, 4]);
  });

  it("gives 2 points for one correct mark in a multi question", async () => {
    const id = await newAttempt();
    await answerAll(id);
    await saveAnswer(db, id, at(0).id, correctIds(at(0)).slice(0, 1));
    const attempt = await submitAttempt(db, id, PASS);

    // (1.0 * 2 + 8.4872 * 4) / 9.4872
    expect(attempt).toMatchObject({ finalScore: 3.7892, finalPct: 94.7, passed: true });
    expect(attempt.questions[0]?.score).toBe(2);
  });

  it("does not pass with 81.3% when the missed question is critical", async () => {
    const id = await newAttempt();
    await answerAll(id, [at(6)]);
    // (9.4872 - 1.7716) * 4 / 9.4872
    expect(await submitAttempt(db, id, PASS)).toMatchObject({ finalScore: 3.2531, finalPct: 81.3, passed: false });
  });

  it.each([
    { missed: [0, 1], finalPct: 77.9, passed: true },
    { missed: [3, 4], finalPct: 70.5, passed: false },
  ])("passes or not depending on which normal questions are missed: $missed", async ({ missed, finalPct, passed }) => {
    const id = await newAttempt();
    await answerAll(id, missed.map(at));
    expect(await submitAttempt(db, id, PASS)).toMatchObject({ finalPct, passed });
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

  it("says how many answers are missing", async () => {
    const id = await newAttempt();
    for (const question of drawn.slice(2)) await saveAnswer(db, id, question.id, correctIds(question));
    await expect(submitAttempt(db, id, PASS)).rejects.toThrow("2 questions have no answer yet");
    await saveAnswer(db, id, at(1).id, correctIds(at(1)));
    await expect(submitAttempt(db, id, PASS)).rejects.toThrow("1 question has no answer yet");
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
