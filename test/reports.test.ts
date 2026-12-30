import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import { saveAnswer, startRetake, submitAttempt } from "../src/attempts.ts";
import { getMostMissed } from "../src/db/reports.ts";
import { getAttempt, getQuiz, type StoredQuestion } from "../src/db/repo.ts";
import { getQuizForRules } from "../src/quiz/publish.ts";
import { BROKEN, buildTestApp, HARBOR, OPS, PINE } from "./helpers/app.ts";
import { countingLlm, openTestDb, rulesFrom } from "./helpers/db.ts";
import { pineCourt } from "./helpers/house-rules.ts";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

let db: Db;
let app: ReturnType<typeof buildTestApp>;
let quizId: string;
let otherQuizId: string;
/** The 7 questions that every guest of the quiz sees, with their correct answers. */
let shown: StoredQuestion[];

const mostMissed = (building: string, query = "") => get(`/reports/most-missed?building=${building}${query}`);
const guestReport = (code: string, building = PINE) =>
  get(`/reports/guests?reservationCode=${code}&building=${building}`);
const get = async (url: string) => {
  const response = await app.inject({ url, headers: OPS });
  return { status: response.statusCode, body: response.json() };
};
const createQuiz = async (building: string): Promise<string> =>
  (await app.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building } })).json().quizId;

/** Takes a quiz and misses the questions in these places. "half" marks only one of two correct options. */
async function takeQuiz(
  { quiz = quizId, reservationCode, lastName = "Lopez" }: { quiz?: string; reservationCode: string; lastName?: string },
  missed: Record<number, "all" | "half"> = {},
  submit = true,
) {
  const started = await app.inject({ method: "POST", url: "/attempts", body: { quizId: quiz, reservationCode, lastName } });
  const { id, questions } = started.json();
  const bank = (await getQuiz(db, quiz))?.questions ?? [];
  for (const [index, question] of questions.entries()) {
    const options = bank.find((stored) => stored.id === question.id)?.options ?? [];
    const right = options.filter((option) => option.isCorrect).map((option) => option.id);
    const wrong = options.filter((option) => !option.isCorrect).map((option) => option.id);
    const optionIds = { all: wrong.slice(0, 1), half: right.slice(0, 1), none: right }[missed[index] ?? "none"];
    await app.inject({ method: "PUT", url: `/attempts/${id}/answers/${question.id}`, body: { optionIds } });
  }
  if (submit) await app.inject({ method: "POST", url: `/attempts/${id}/submit` });
  return questions.map(({ id }: { id: string }) => bank.find((stored) => stored.id === id));
}

const multiPlace = () => shown.findIndex((question) => question.kind === "multi");

beforeAll(async () => {
  db = await openTestDb();
  app = buildTestApp(db);
  quizId = await createQuiz(PINE);
  otherQuizId = await createQuiz(HARBOR);

  // Six submitted attempts: 3 guests miss the last question, and 5 get half of the points in the multi one.
  shown = await takeQuiz({ reservationCode: "PC-1", lastName: "Gómez" });
  for (const code of ["PC-2", "PC-3", "PC-4"]) {
    await takeQuiz({ reservationCode: code }, { 6: "all", [multiPlace()]: "half" });
  }
  for (const code of ["PC-5", "PC-6"]) await takeQuiz({ reservationCode: code }, { [multiPlace()]: "half" });
  // These must not count in the report of this quiz.
  await takeQuiz({ reservationCode: "OPEN-1" }, { 0: "all" }, false);
  await takeQuiz({ quiz: otherQuizId, reservationCode: "HB-1" }, { 0: "all" });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe("GET /reports/most-missed", () => {
  it("sorts the questions by how much guests missed them, with half credit counting as half", async () => {
    const { status, body } = await mostMissed(PINE);

    expect(status).toBe(200);
    expect(body).toMatchObject({ building: { id: PINE, name: "Pine Court" }, quizId, submittedAttempts: 6 });
    expect(body.questions).toHaveLength(7);
    const last = shown[6];
    expect(body.questions[0]).toEqual({
      id: last?.id,
      text: last?.text,
      section: last?.section,
      quote: last?.quote,
      isCritical: true,
      timesShown: 6,
      misses: 3,
      fullyRight: 3,
      missRatePct: 50,
    });
    // More guests missed it, but each one lost only half of the points: 5 * (1 - 2/4) / 6.
    expect(body.questions[1]).toMatchObject({ id: shown[multiPlace()]?.id, misses: 5, fullyRight: 1, missRatePct: 41.7 });
    expect(body.questions[2]).toMatchObject({ timesShown: 6, misses: 0, missRatePct: 0 });
  });

  it("keeps the order of the quiz when the rate is the same", async () => {
    const { body } = await mostMissed(PINE);
    const neverMissed = shown.filter((_, index) => index !== 6 && index !== multiPlace());
    expect(body.questions.slice(2).map(({ id }: { id: string }) => id)).toEqual(
      neverMissed.toSorted((a, b) => a.position - b.position).map(({ id }) => id),
    );
  });

  it("shows the current quiz of the building, and an older one only by its id", async () => {
    const versions = [pineCourt, pineCourt.replace("3:00 PM", "2:00 PM")];
    const versionsDb = await openTestDb();
    const fetchRules = async (url: string) => rulesFrom(versions[0] ?? "", "", url);
    const versionsApp = buildTestApp(versionsDb, { fetchRules });
    const create = async () =>
      (await versionsApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } })).json().quizId;
    const shownQuiz = async (query = "") =>
      (await versionsApp.inject({ url: `/reports/most-missed?building=${PINE}${query}`, headers: OPS })).json().quizId;

    const old = await create();
    versions.reverse();
    const current = await create();
    expect(current).not.toBe(old);
    expect(await shownQuiz()).toBe(current);
    expect(await shownQuiz(`&quizId=${old}`)).toBe(old);
    // The rules go back to the first version.
    versions.reverse();
    expect(await create()).toBe(old);
    expect(await shownQuiz()).toBe(old);
    await versionsApp.close();
    await versionsDb.close();
  });

  it("does not go back to old rules when their slow generation ends after a newer one", async () => {
    const versionsDb = await openTestDb();
    const readFirst = rulesFrom(pineCourt, PINE);
    const readLater = rulesFrom(pineCourt.replace("3:00 PM", "2:00 PM"), PINE);
    const current = await getQuizForRules(versionsDb, readLater, undefined);
    await getQuizForRules(versionsDb, readFirst, undefined);
    expect((await getMostMissed(versionsDb, PINE))?.quizId).toBe(current.quizId);

    // An old download of the current rules does not make them older either.
    await getQuizForRules(versionsDb, { ...readLater, fetchedAt: new Date(0) }, undefined);
    expect((await getMostMissed(versionsDb, PINE))?.quizId).toBe(current.quizId);
    await versionsDb.close();
  });

  it("shows the newest quiz of the same rules, and the one before when new rules have no quiz", async () => {
    const versionsDb = await openTestDb();
    await getQuizForRules(versionsDb, rulesFrom(pineCourt, PINE), undefined);
    const answer = readFileSync(new URL("./fixtures/llm-pine-court.json", import.meta.url), "utf8");
    const newest = await getQuizForRules(versionsDb, rulesFrom(pineCourt, PINE), countingLlm(answer).llm);
    expect(newest.reused).toBe(false);
    expect((await getMostMissed(versionsDb, PINE))?.quizId).toBe(newest.quizId);

    const failed = await getQuizForRules(versionsDb, rulesFrom("## Noise\n\nBe quiet.", PINE), undefined);
    expect(failed.quizId).toBeUndefined();
    expect((await getMostMissed(versionsDb, PINE))?.quizId).toBe(newest.quizId);
    await versionsDb.close();
  });

  it("has no questions before anybody submits", async () => {
    const empty = await openTestDb();
    const emptyApp = buildTestApp(empty);
    const created = await emptyApp.inject({ method: "POST", url: "/quizzes", headers: OPS });
    const url = `/reports/most-missed?building=${HARBOR}&quizId=${created.json().quizId}`;
    const response = await emptyApp.inject({ url, headers: OPS });
    expect(response.json()).toMatchObject({ submittedAttempts: 0, questions: [] });
    await emptyApp.close();
    await empty.close();
  });

  it.each([
    ["an unknown quiz", `building=${PINE}&quizId=${UNKNOWN_ID}`, 404],
    ["a building without a quiz", `building=${BROKEN}`, 404],
    ["no building", "", 400],
    ["a quiz without its building", `quizId=${UNKNOWN_ID}`, 400],
    ["a building that is not in the configuration", "building=other", 400],
    ["characters that the database does not store", "building=%00", 400],
    ["a malformed id", `building=${PINE}&quizId=1`, 400],
  ])("answers %s with an error", async (_case, query, status) => {
    expect((await get(`/reports/most-missed?${query}`)).status).toBe(status);
  });

  it("does not show the quiz of another building", async () => {
    expect((await mostMissed(PINE, `&quizId=${otherQuizId}`)).status).toBe(404);
  });
});

describe("GET /reports/guests", () => {
  it("shows the front desk the result and the rules that the guest missed", async () => {
    const { status, body } = await guestReport("pc%203");
    const [multi, last] = [shown[multiPlace()], shown[6]];

    expect(status).toBe(200);
    expect(body).toEqual({
      attemptId: expect.any(String),
      attemptNo: 1,
      building: { id: PINE, name: "Pine Court" },
      reservationCode: "PC-3",
      lastName: "Lopez",
      submittedAt: expect.any(String),
      finalPct: expect.any(Number),
      passed: false,
      missedRules: [
        { question: multi?.text, section: multi?.section, quote: multi?.quote, isCritical: false, score: 2 },
        { question: last?.text, section: last?.section, quote: last?.quote, isCritical: true, score: 0 },
      ],
    });
  });

  it("has no missed rules when every answer is right", async () => {
    const { body } = await guestReport("PC-1");
    expect(body).toMatchObject({ lastName: "Gómez", passed: true, finalPct: 100, missedRules: [] });
  });

  it("lists the missed rules in the order in which the guest saw them", async () => {
    await takeQuiz({ reservationCode: "ORDER-1" }, { 0: "all", 1: "all" });
    const report = async () => (await guestReport("ORDER-1")).body;
    // In this bank both orders are the same, so the first question of this attempt moves to the end.
    await db.query("update attempt_questions set position = 99 where attempt_id = $1 and question_id = $2", [
      (await report()).attemptId,
      shown[0]?.id,
    ]);

    const questions = (await report()).missedRules.map((rule: { question: string }) => rule.question);
    expect(questions).toEqual([shown[1]?.text, shown[0]?.text]);
  });

  it("shows the retake once it is submitted, and the first attempt until then", async () => {
    await takeQuiz({ reservationCode: "AGAIN-1" }, { 6: "all" });
    const first = (await guestReport("AGAIN-1")).body;
    const countedBefore = (await mostMissed(PINE)).body;
    const retakeId = await startRetake(db, first.attemptId);
    expect((await guestReport("AGAIN-1")).body).toEqual(first);

    for (const question of (await getAttempt(db, retakeId))?.questions ?? []) {
      const right = question.options.filter((option) => option.isCorrect).map((option) => option.id);
      await saveAnswer(db, retakeId, question.id, right);
    }
    await submitAttempt(db, retakeId, 75);
    const after = (await guestReport("AGAIN-1")).body;
    expect(first).toMatchObject({ attemptNo: 1, passed: false });
    expect(after).toMatchObject({ attemptId: retakeId, attemptNo: 2, passed: true, missedRules: [] });
    // A guest counts once in the questions that guests miss most.
    expect((await mostMissed(PINE)).body).toEqual(countedBefore);
  });

  it("shows only the guest of this building when two buildings share a reservation code", async () => {
    await takeQuiz({ reservationCode: "SAME-1", lastName: "Pine" });
    await takeQuiz({ quiz: otherQuizId, reservationCode: "SAME-1", lastName: "Harbor" });

    expect((await guestReport("SAME-1", PINE)).body).toMatchObject({ building: { id: PINE }, lastName: "Pine" });
    expect((await guestReport("SAME-1", HARBOR)).body).toMatchObject({ building: { id: HARBOR }, lastName: "Harbor" });
    expect((await guestReport("PC-1", HARBOR)).status).toBe(404);
  });

  it.each([
    ["an attempt that is not submitted", `reservationCode=OPEN-1&building=${PINE}`, 404],
    ["an unknown reservation", `reservationCode=NOPE&building=${PINE}`, 404],
    ["no code", `building=${PINE}`, 400],
    ["a code without letters or digits", `reservationCode=--&building=${PINE}`, 400],
    ["no building", "reservationCode=PC-1", 400],
    ["a building that is not in the configuration", "reservationCode=PC-1&building=other", 400],
  ])("answers %s with an error", async (_case, query, status) => {
    expect((await get(`/reports/guests?${query}`)).status).toBe(status);
  });
});

describe("the reports", () => {
  it.each([`/reports/most-missed?building=${PINE}`, `/reports/guests?reservationCode=PC-1&building=${PINE}`])(
    "need the operations key: %s",
    async (url) => {
      expect((await app.inject(url)).statusCode).toBe(401);
    },
  );
});
