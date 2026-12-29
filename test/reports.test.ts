import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import { getQuiz, type StoredQuestion } from "../src/db/repo.ts";
import { BROKEN_URL, buildTestApp, HARBOR_URL, OPS, PINE_URL } from "./helpers/app.ts";
import { openTestDb, rulesFrom } from "./helpers/db.ts";
import { pineCourt } from "./helpers/house-rules.ts";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

let db: Db;
let app: ReturnType<typeof buildTestApp>;
let quizId: string;
let otherQuizId: string;
/** The 7 questions that every guest of the quiz sees, with their correct answers. */
let shown: StoredQuestion[];

const mostMissed = (sourceUrl: string, query = "") => get(`/reports/most-missed?sourceUrl=${sourceUrl}${query}`);
const guestReport = (code: string, sourceUrl = PINE_URL) =>
  get(`/reports/guests?reservationCode=${code}&sourceUrl=${sourceUrl}`);
const get = async (url: string) => {
  const response = await app.inject({ url, headers: OPS });
  return { status: response.statusCode, body: response.json() };
};
const createQuiz = async (sourceUrl: string): Promise<string> =>
  (await app.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { sourceUrl } })).json().quizId;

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
  quizId = await createQuiz(PINE_URL);
  otherQuizId = await createQuiz(HARBOR_URL);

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
    const { status, body } = await mostMissed(PINE_URL);

    expect(status).toBe(200);
    expect(body).toMatchObject({ quizId, sourceUrl: PINE_URL, submittedAttempts: 6 });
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
    const { body } = await mostMissed(PINE_URL);
    const neverMissed = shown.filter((_, index) => index !== 6 && index !== multiPlace());
    expect(body.questions.slice(2).map(({ id }: { id: string }) => id)).toEqual(
      neverMissed.toSorted((a, b) => a.position - b.position).map(({ id }) => id),
    );
  });

  it("shows the current quiz of the building, and an older one only by its id", async () => {
    const versions = [pineCourt, pineCourt.replace("3:00 PM", "2:00 PM")];
    const versionsDb = await openTestDb();
    const fetchRules = async (url: string) => rulesFrom(versions[0] ?? "", url);
    const versionsApp = buildTestApp(versionsDb, { fetchRules });
    const create = async () =>
      (await versionsApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { sourceUrl: PINE_URL } })).json().quizId;
    const shownQuiz = async (query = "") =>
      (await versionsApp.inject({ url: `/reports/most-missed?sourceUrl=${PINE_URL}${query}`, headers: OPS })).json().quizId;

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

  it("has no questions before anybody submits", async () => {
    const empty = await openTestDb();
    const emptyApp = buildTestApp(empty);
    const created = await emptyApp.inject({ method: "POST", url: "/quizzes", headers: OPS });
    const url = `/reports/most-missed?sourceUrl=${HARBOR_URL}&quizId=${created.json().quizId}`;
    const response = await emptyApp.inject({ url, headers: OPS });
    expect(response.json()).toMatchObject({ submittedAttempts: 0, questions: [] });
    await emptyApp.close();
    await empty.close();
  });

  it.each([
    ["an unknown quiz", `sourceUrl=${PINE_URL}&quizId=${UNKNOWN_ID}`, 404],
    ["a building without a quiz", `sourceUrl=${BROKEN_URL}`, 404],
    ["no building", "", 400],
    ["a quiz without its building", `quizId=${UNKNOWN_ID}`, 400],
    ["a building that is not in the configuration", "sourceUrl=https://example.com/other.md", 400],
    ["characters that the database does not store", "sourceUrl=%00", 400],
    ["a malformed id", `sourceUrl=${PINE_URL}&quizId=1`, 400],
  ])("answers %s with an error", async (_case, query, status) => {
    expect((await get(`/reports/most-missed?${query}`)).status).toBe(status);
  });

  it("does not show the quiz of another building", async () => {
    expect((await mostMissed(PINE_URL, `&quizId=${otherQuizId}`)).status).toBe(404);
  });
});

describe("GET /reports/guests", () => {
  it("shows the front desk the result and the rules that the guest missed", async () => {
    const { status, body } = await guestReport("pc%203");
    const [multi, last] = [shown[multiPlace()], shown[6]];

    expect(status).toBe(200);
    expect(body).toEqual({
      attemptId: expect.any(String),
      sourceUrl: PINE_URL,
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

  it("shows only the guest of this building when two buildings share a reservation code", async () => {
    await takeQuiz({ reservationCode: "SAME-1", lastName: "Pine" });
    await takeQuiz({ quiz: otherQuizId, reservationCode: "SAME-1", lastName: "Harbor" });

    expect((await guestReport("SAME-1", PINE_URL)).body).toMatchObject({ sourceUrl: PINE_URL, lastName: "Pine" });
    expect((await guestReport("SAME-1", HARBOR_URL)).body).toMatchObject({ sourceUrl: HARBOR_URL, lastName: "Harbor" });
    expect((await guestReport("PC-1", HARBOR_URL)).status).toBe(404);
  });

  it.each([
    ["an attempt that is not submitted", `reservationCode=OPEN-1&sourceUrl=${PINE_URL}`, 404],
    ["an unknown reservation", `reservationCode=NOPE&sourceUrl=${PINE_URL}`, 404],
    ["no code", `sourceUrl=${PINE_URL}`, 400],
    ["a code without letters or digits", `reservationCode=--&sourceUrl=${PINE_URL}`, 400],
    ["no building", "reservationCode=PC-1", 400],
    ["a building that is not in the configuration", "reservationCode=PC-1&sourceUrl=https://example.com/other.md", 400],
  ])("answers %s with an error", async (_case, query, status) => {
    expect((await get(`/reports/guests?${query}`)).status).toBe(status);
  });
});

describe("the reports", () => {
  it.each([`/reports/most-missed?sourceUrl=${PINE_URL}`, `/reports/guests?reservationCode=PC-1&sourceUrl=${PINE_URL}`])(
    "need the operations key: %s",
    async (url) => {
      expect((await app.inject(url)).statusCode).toBe(401);
    },
  );
});
