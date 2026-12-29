import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import { buildTestApp, OPS, PINE } from "./helpers/app.ts";
import { openTestDb } from "./helpers/db.ts";

let db: Db;
let app: ReturnType<typeof buildTestApp>;
beforeAll(async () => {
  db = await openTestDb();
  app = buildTestApp(db);
});
afterAll(async () => {
  await app.close();
  await db.close();
});

interface GuestQuestion {
  id: string;
  maxSelections: number;
  options: { id: string }[];
  selectedOptionIds: string[] | null;
}
interface OpsQuestion {
  id: string;
  isCritical: boolean;
  options: { id: string; isCorrect: boolean }[];
}

describe("a guest takes the quiz of Pine Court", () => {
  it("goes from the rules to a stored result", async () => {
    // Operations creates the quiz.
    const created = await app.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } });
    expect(created.statusCode).toBe(201);
    const { quizId } = created.json();
    expect(created.json()).toEqual({ quizId, reused: false, generatedBy: "llm", questionCount: 12 });
    const again = await app.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } });
    expect([again.statusCode, again.json().quizId, again.json().reused]).toEqual([200, quizId, true]);

    // The guest starts and sees 7 questions.
    const guest = { quizId, reservationCode: "PC-77", lastName: "Gómez" };
    const started = await app.inject({ method: "POST", url: "/attempts", body: guest });
    expect(started.statusCode).toBe(200);
    const attempt: { id: string; attemptNo: number; questions: GuestQuestion[] } = started.json();
    expect(attempt.questions).toHaveLength(7);

    const quiz = await app.inject({ url: `/quizzes/${quizId}`, headers: OPS });
    const answerKey: OpsQuestion[] = quiz.json().questions;
    const correctIds = (questionId: string) =>
      answerKey.find(({ id }) => id === questionId)?.options.filter((o) => o.isCorrect).map((o) => o.id) ?? [];
    const answer = (questionId: string, optionIds: string[]) =>
      app.inject({ method: "PUT", url: `/attempts/${attempt.id}/answers/${questionId}`, body: { optionIds } });

    // The guest answers three questions, reloads, and the answers are still there.
    for (const question of attempt.questions.slice(0, 3)) {
      expect((await answer(question.id, correctIds(question.id))).statusCode).toBe(204);
    }
    const reloaded = await app.inject({ method: "POST", url: "/attempts", body: { ...guest, reservationCode: "pc 77" } });
    expect(reloaded.json().id).toBe(attempt.id);
    expect(reloaded.json().questions.filter((question: GuestQuestion) => question.selectedOptionIds)).toHaveLength(3);

    // Submitting too early does not close the attempt.
    const early = await app.inject({ method: "POST", url: `/attempts/${attempt.id}/submit` });
    expect([early.statusCode, early.json().error]).toEqual([422, "unanswered"]);

    // A third mark is not saved, not even in a question with two correct answers.
    const multi = attempt.questions.find((question) => question.maxSelections === 2);
    const tooMany = await answer(multi?.id ?? "", multi?.options.slice(0, 3).map((option) => option.id) ?? []);
    expect([tooMany.statusCode, tooMany.json().error]).toEqual([422, "invalid_answer"]);

    // The guest misses only the last question, which is critical.
    for (const question of attempt.questions.slice(3)) await answer(question.id, correctIds(question.id));
    const last = attempt.questions[6] as GuestQuestion;
    const wrong = last.options.map((option) => option.id).filter((id) => !correctIds(last.id).includes(id));
    await answer(last.id, wrong.slice(0, 1));
    const submitted = await app.inject({ method: "POST", url: `/attempts/${attempt.id}/submit` });

    expect(submitted.statusCode).toBe(200);
    expect(submitted.json()).toMatchObject({ status: "submitted", finalScore: 3.2531, finalPct: 81.3, passed: false });
    const missed = submitted.json().questions[6];
    expect(missed).toMatchObject({ isCritical: true, score: 0, selectedOptionIds: wrong.slice(0, 1), correctOptionIds: correctIds(last.id) });
    expect(missed.quote.length).toBeGreaterThan(20);

    // From here nothing changes.
    const repeated = await app.inject({ method: "POST", url: `/attempts/${attempt.id}/submit` });
    expect(repeated.json()).toEqual(submitted.json());
    const late = await answer(last.id, correctIds(last.id));
    expect([late.statusCode, late.json().error]).toEqual([409, "already_submitted"]);
    const secondStart = await app.inject({ method: "POST", url: "/attempts", body: guest });
    expect([secondStart.statusCode, secondStart.json()]).toEqual([
      409,
      { error: "already_submitted", message: expect.any(String), attemptId: attempt.id },
    ]);

    // The guest takes the only retake: the missed question comes back, without its answer.
    const retakeUrl = `/attempts/${attempt.id}/retake`;
    const retaken = await app.inject({ method: "POST", url: retakeUrl });
    expect([attempt.attemptNo, retaken.statusCode, retaken.json().attemptNo]).toEqual([1, 201, 2]);
    const retake: typeof attempt = retaken.json();
    expect(retake.questions.map((question) => question.id)).toContain(last.id);
    expect(retaken.body).not.toMatch(/"(correctOptionIds|quote|section|score)":/);
    const onRetake = (questionId: string) =>
      app.inject({
        method: "PUT",
        url: `/attempts/${retake.id}/answers/${questionId}`,
        body: { optionIds: correctIds(questionId) },
      });
    for (const question of retake.questions) expect((await onRetake(question.id)).statusCode).toBe(204);
    const passed = await app.inject({ method: "POST", url: `/attempts/${retake.id}/submit` });
    expect(passed.json()).toMatchObject({ attemptNo: 2, finalPct: 100, passed: true });

    // There is no third one, and the first result is still there.
    const third = await app.inject({ method: "POST", url: retakeUrl });
    expect([third.statusCode, third.json()]).toEqual([
      409,
      { error: "already_retaken", message: expect.any(String), attemptId: retake.id },
    ]);
    const firstAgain = await app.inject({ method: "POST", url: `/attempts/${attempt.id}/submit` });
    expect(firstAgain.json()).toEqual(submitted.json());
  });
});
