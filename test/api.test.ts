import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import { getQuiz } from "../src/db/repo.ts";
import { createLlmClient, type LlmClient, LlmError } from "../src/llm/client.ts";
import { BROKEN, buildTestApp, HARBOR, OPS, PINE, SHORT } from "./helpers/app.ts";
import { openTestDb, rulesFrom } from "./helpers/db.ts";
import { pineCourt } from "./helpers/house-rules.ts";

const FAKE_LLM = {
  provider: "fake" as const,
  baseUrl: undefined,
  apiKey: undefined,
  model: undefined,
  reviewModel: undefined,
  reasoningEffort: undefined,
  timeoutMs: 1000,
};
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

let db: Db;
let app: ReturnType<typeof buildTestApp>;
let quizId: string;
beforeAll(async () => {
  db = await openTestDb();
  app = buildTestApp(db);
  // Without a body, the first configured building is used.
  quizId = (await app.inject({ method: "POST", url: "/quizzes", headers: OPS })).json().quizId;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

let reservation = 0;
const startAttempt = async () => {
  const body = { quizId, reservationCode: `API-${++reservation}`, lastName: "Lopez" };
  return (await app.inject({ method: "POST", url: "/attempts", body })).json();
};

describe("GET /health", () => {
  it("answers with the database mode", async () => {
    const response = await app.inject("/health");
    expect([response.statusCode, response.json()]).toEqual([200, { status: "ok", database: "pglite" }]);
  });
});

describe("operations key", () => {
  it.each([
    ["POST", "/quizzes", {}],
    ["POST", "/quizzes", { "x-ops-token": "wrong" }],
    ["POST", "/quizzes", { "x-ops-token": "" }],
    ["GET", `/quizzes/${UNKNOWN_ID}`, {}],
  ] as const)("is needed for %s %s with %j", async (method, url, headers) => {
    const response = await app.inject({ method, url, headers });
    expect([response.statusCode, response.json().error]).toEqual([401, "unauthorized"]);
  });
});

describe("POST /quizzes", () => {
  it("uses the first configured building by default", async () => {
    const quiz = await app.inject({ url: `/quizzes/${quizId}`, headers: OPS });
    expect(quiz.json()).toMatchObject({ id: quizId, building: HARBOR, sourceUrl: "https://example.com/harbor-lofts.md", generatedBy: "llm" });
    expect(quiz.json().questions[0]).toMatchObject({ quote: expect.any(String), options: expect.any(Array) });
  });

  it.each([
    ["a building that is not in the configuration", { building: "other" }, 400, "invalid_request"],
    ["a URL in place of a building", { building: "https://evil.example.com/rules.md" }, 400, "invalid_request"],
    ["a wrong field name", { sourceUrl: HARBOR }, 400, "invalid_request"],
    ["rules that cannot be fetched", { building: BROKEN }, 502, "rules_unavailable"],
    ["rules that are too short for a quiz", { building: SHORT }, 503, "no_valid_quiz"],
  ])("rejects %s", async (_case, body, status, error) => {
    const response = await app.inject({ method: "POST", url: "/quizzes", headers: OPS, body });
    expect([response.statusCode, response.json().error]).toEqual([status, error]);
  });
});

describe("LLM_TIMEOUT_MS", () => {
  it("limits each LLM call of POST /quizzes", async () => {
    const llm: LlmClient = { provider: "test", model: "hangs", reviewModel: "reviewer", complete: () => new Promise(() => {}) };
    const slowDb = await openTestDb();
    const slowApp = buildTestApp(slowDb, { llm, env: { LLM_TIMEOUT_MS: "20" } });
    const created = await slowApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } });

    expect(created.json()).toMatchObject({ generatedBy: "deterministic" });
    await slowApp.close();
    await slowDb.close();
  });
});

describe("simultaneous POST /quizzes", () => {
  it("generate once, so that a request that hits the rate limit does not replace the LLM quiz", async () => {
    let calls = 0;
    const llm: LlmClient = {
      provider: "test",
      model: "first-slow-then-limited",
      reviewModel: "reviewer",
      complete: async (prompt) => {
        if (++calls > 1) throw new LlmError("rate_limit");
        await new Promise((resolve) => setTimeout(resolve, 50));
        return (createLlmClient({ ...FAKE_LLM }) as LlmClient).complete(prompt, AbortSignal.timeout(1000));
      },
    };
    const twoRequestsApp = buildTestApp(db, { llm });
    const post = () => twoRequestsApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } });
    const [first, second] = await Promise.all([post(), post()]);

    // One to write the questions and one to review them.
    expect(calls).toBe(2);
    expect(first.json()).toMatchObject({ generatedBy: "llm", questionCount: 12 });
    expect(second.json().quizId).toBe(first.json().quizId);
  });

  it("make the last rules the current ones when they go back to a version that is still being generated", async () => {
    let finishFirst = () => {};
    const firstIsSlow = new Promise<void>((resolve) => (finishFirst = resolve));
    const fake = createLlmClient(FAKE_LLM) as LlmClient;
    const llm: LlmClient = {
      ...fake,
      complete: async (prompt, signal) => {
        if (!prompt.user.includes("2:00 PM")) await firstIsSlow;
        return fake.complete(prompt, signal);
      },
    };
    const [first, second] = [pineCourt, pineCourt.replace("3:00 PM", "2:00 PM")];
    const downloads = [first, second, first];
    const versionsDb = await openTestDb();
    const versionsApp = buildTestApp(versionsDb, { llm, fetchRules: async (url) => rulesFrom(downloads.shift() ?? "", "", url) });
    const post = () => versionsApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } });

    const slow = post().then((response) => response.json());
    await new Promise((resolve) => setTimeout(resolve, 50));
    const other = (await post()).json();
    const last = post().then((response) => response.json());
    await new Promise((resolve) => setTimeout(resolve, 50));
    finishFirst();
    const { quizId } = await last;

    expect(quizId).toBe((await slow).quizId);
    expect(quizId).not.toBe(other.quizId);
    const report = await versionsApp.inject({ url: `/reports/most-missed?building=${PINE}`, headers: OPS });
    expect(report.json().quizId).toBe(quizId);
    await versionsApp.close();
    await versionsDb.close();
  });

  it("give each building its own quiz when both read the same rules from the same link", async () => {
    const sameRulesDb = await openTestDb();
    const sameRules = async () => rulesFrom(pineCourt, "", "https://example.com/shared.md");
    const sameRulesApp = buildTestApp(sameRulesDb, { fetchRules: sameRules });
    const buildings = [HARBOR, PINE];
    const created = await Promise.all(
      buildings.map((building) => sameRulesApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building } })),
    );

    expect(created[0]?.json().quizId).not.toBe(created[1]?.json().quizId);
    for (const [index, building] of buildings.entries()) {
      const report = await sameRulesApp.inject({ url: `/reports/most-missed?building=${building}`, headers: OPS });
      expect(report.json()).toMatchObject({ building: { id: building }, quizId: created[index]?.json().quizId });
    }
    await sameRulesApp.close();
    await sameRulesDb.close();
  });
});

describe("POST /attempts", () => {
  const valid = { reservationCode: "HB-1", lastName: "Lopez" };

  it.each([
    ["a quiz id that is not an id", { ...valid, quizId: "1" }, 400],
    ["an unknown quiz", { ...valid, quizId: UNKNOWN_ID }, 404],
    ["no last name", { reservationCode: "HB-1" }, 400],
    ["a blank last name", { ...valid, lastName: "  " }, 400],
    ["a code without letters or digits", { ...valid, reservationCode: "--" }, 400],
    ["a very long code", { ...valid, reservationCode: "x".repeat(101) }, 400],
    ["characters that the database does not store", { ...valid, lastName: "Lo\0pez" }, 400],
    ["half of an emoji", { ...valid, lastName: "Lo\ud83dpez" }, 400],
  ])("rejects %s", async (_case, body, status) => {
    const response = await app.inject({ method: "POST", url: "/attempts", body: { quizId, ...body } });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error: expect.any(String), message: expect.any(String) });
  });
});

describe("a guest with the link of a quiz of old rules", () => {
  it("gets the current quiz with a notice, or a clear message when there is none", async () => {
    let rules = pineCourt;
    const versionsDb = await openTestDb();
    const versionsApp = buildTestApp(versionsDb, { fetchRules: async (url) => rulesFrom(rules, "", url) });
    const publish = (markdown: string) => {
      rules = markdown;
      return versionsApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } });
    };
    const oldQuizId = (await publish(pineCourt)).json().quizId;
    const start = async (reservationCode: string) => {
      const body = { quizId: oldQuizId, reservationCode, lastName: "Lopez" };
      const response = await versionsApp.inject({ method: "POST", url: "/attempts", body });
      return { status: response.statusCode, body: response.json() };
    };
    const early = await start("EARLY");
    expect(early.status).toBe(200);
    expect(early.body).not.toHaveProperty("notice");

    expect((await publish("## Noise\n\nBe quiet.")).statusCode).toBe(503);
    expect(await start("LATE")).toEqual({
      status: 503,
      body: {
        error: "quiz_unavailable",
        message: "We could not load your quiz. Please try again later or contact the front desk.",
      },
    });
    expect(await start("EARLY")).toEqual(early);

    expect((await publish(pineCourt.replace("3:00 PM", "2:00 PM"))).statusCode).toBe(201);
    const late = await start("LATE");
    expect(late.status).toBe(200);
    expect(late.body.notice).toBe("The building rules were updated; this is the current quiz.");
    expect(await start("EARLY")).toEqual(early);
    await versionsApp.close();
    await versionsDb.close();
  });
});

describe("rules that go back to a version that is still being generated and fails", () => {
  it("do not leave a new guest with the quiz of the rules in between", async () => {
    let finishFirst = () => {};
    const firstIsSlow = new Promise<void>((resolve) => (finishFirst = resolve));
    const short = "## Noise\n\nBe quiet.";
    const fake = createLlmClient(FAKE_LLM) as LlmClient;
    const llm: LlmClient = {
      ...fake,
      complete: async (prompt, signal) => {
        if (prompt.user.includes("Be quiet.")) await firstIsSlow;
        return fake.complete(prompt, signal);
      },
    };
    const downloads = [short, pineCourt, short];
    const versionsDb = await openTestDb();
    const versionsApp = buildTestApp(versionsDb, { llm, fetchRules: async (url) => rulesFrom(downloads.shift() ?? "", "", url) });
    const post = () => versionsApp.inject({ method: "POST", url: "/quizzes", headers: OPS, body: { building: PINE } });
    const start = async (reservationCode: string) => {
      const body = { quizId, reservationCode, lastName: "Lopez" };
      return (await versionsApp.inject({ method: "POST", url: "/attempts", body })).statusCode;
    };

    const first = post().then((response) => response.statusCode);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const { quizId } = (await post()).json();
    expect(await start("BETWEEN")).toBe(200);
    const last = post().then((response) => response.statusCode);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Already while the quiz is being made, and also after it fails.
    expect(await start("DURING")).toBe(503);
    finishFirst();
    expect([await first, await last]).toEqual([503, 503]);
    expect(await start("AFTER")).toBe(503);
    await versionsApp.close();
    await versionsDb.close();
  });
});

describe("names and codes from other languages and devices", () => {
  it("accepts a last name with an invisible joiner", async () => {
    const body = { quizId, reservationCode: "FA-1", lastName: "\u0639\u0644\u06cc\u200c\u067e\u0648\u0631" };
    expect((await app.inject({ method: "POST", url: "/attempts", body })).statusCode).toBe(200);
  });
});

describe("what a guest sees before submitting", () => {
  it("says how to pass and which questions are critical", async () => {
    const { passRule, questions } = await startAttempt();
    expect(passRule).toBe("75% or more and all critical questions correct");
    const bank = (await getQuiz(db, quizId))?.questions ?? [];
    const critical = bank.filter((question) => question.isCritical).map((question) => question.id);
    for (const question of questions) expect(question.isCritical).toBe(critical.includes(question.id));
    expect(questions.map((question: { isCritical: boolean }) => question.isCritical)).toContain(true);
  });

  it("uses the configured threshold in the pass rule", async () => {
    const body = { quizId, reservationCode: "RULE-1", lastName: "Lopez" };
    const strictApp = buildTestApp(db, { env: { PASS_THRESHOLD_PCT: "95" } });
    const { passRule } = (await strictApp.inject({ method: "POST", url: "/attempts", body })).json();
    expect(passRule).toBe("95% or more and all critical questions correct");
  });

  it("does not have the correct answers or the quoted rules", async () => {
    const started = await startAttempt();
    const bodies = [JSON.stringify(started), (await app.inject(`/attempts/${started.id}`)).body];
    const bank = (await getQuiz(db, quizId))?.questions ?? [];
    for (const body of bodies) {
      expect(body).not.toMatch(/"(correctOptionIds|correct|isCorrect|quote|section|score)":/i);
      for (const { quote } of bank) expect(body).not.toContain(JSON.stringify(quote).slice(1, -1));
    }
  });

  it("has only the allowed fields", async () => {
    const started = await startAttempt();
    const loaded = (await app.inject(`/attempts/${started.id}`)).json();

    expect(loaded).toEqual(started);
    expect(Object.keys(started).sort()).toEqual([
      "attemptNo", "finalPct", "finalScore", "id", "passRule", "passed", "questions", "status",
    ]);
    for (const question of started.questions) {
      expect(Object.keys(question).sort()).toEqual(
        ["id", "isCritical", "kind", "maxSelections", "options", "position", "selectedOptionIds", "text"],
      );
      for (const option of question.options) expect(Object.keys(option).sort()).toEqual(["id", "text"]);
    }
  });
});

describe("the result", () => {
  /** Misses only the first question, which is not critical. */
  async function takeQuiz(target: typeof app, reservationCode: string) {
    const quiz = (await getQuiz(db, quizId))?.questions ?? [];
    const body = { quizId, reservationCode, lastName: "Lopez" };
    const { id, questions } = (await target.inject({ method: "POST", url: "/attempts", body })).json();
    for (const question of questions) {
      const options = quiz.find((stored) => stored.id === question.id)?.options ?? [];
      const right = options.filter((option) => option.isCorrect).map((option) => option.id);
      const wrong = options.filter((option) => !option.isCorrect).map((option) => option.id).slice(0, 1);
      const url = `/attempts/${id}/answers/${question.id}`;
      await target.inject({ method: "PUT", url, body: { optionIds: question === questions[0] ? wrong : right } });
    }
    return (await target.inject({ method: "POST", url: `/attempts/${id}/submit` })).json();
  }

  it("has the score, the correct answers and the rule of each question", async () => {
    const result = await takeQuiz(app, "RES-1");
    const stored = (await getQuiz(db, quizId))?.questions ?? [];
    for (const question of result.questions) {
      const { section, quote } = stored.find(({ id }) => id === question.id) ?? {};
      expect(question).toMatchObject({ section, quote });
      expect(Object.keys(question).sort()).toEqual(
        ["correctOptionIds", "id", "isCritical", "kind", "maxSelections", "options", "position", "quote", "score", "section",
          "selectedOptionIds", "text"],
      );
    }
  });

  it("does not give a retake to an attempt that is open or that passed", async () => {
    const open = await startAttempt();
    const passed = await takeQuiz(app, "RES-4");
    for (const [id, error] of [[open.id, "not_submitted"], [passed.id, "already_passed"]]) {
      const response = await app.inject({ method: "POST", url: `/attempts/${id}/retake` });
      expect([response.statusCode, response.json().error]).toEqual([409, error]);
    }
  });

  it("uses the configured pass threshold", async () => {
    const normal = await takeQuiz(app, "RES-2");
    const strict = await takeQuiz(buildTestApp(db, { env: { PASS_THRESHOLD_PCT: "95" } }), "RES-3");
    expect([normal.finalPct, normal.passed]).toEqual([89.5, true]);
    expect([strict.finalPct, strict.passed]).toEqual([89.5, false]);
  });
});

describe("answers", () => {
  it.each([
    ["an option of another question", 1, 422],
    ["something that is not an id", "x", 400],
  ])("rejects %s", async (_case, option, status) => {
    const { id, questions } = await startAttempt();
    const optionId = option === 1 ? questions[1].options[0].id : option;
    const url = `/attempts/${id}/answers/${questions[0].id}`;
    const response = await app.inject({ method: "PUT", url, body: { optionIds: [optionId] } });
    expect(response.statusCode).toBe(status);
  });

  it("accepts an id in capital letters", async () => {
    const { id, questions } = await startAttempt();
    const url = `/attempts/${id}/answers/${questions[0].id.toUpperCase()}`;
    const optionIds = [questions[0].options[0].id.toUpperCase()];
    expect((await app.inject({ method: "PUT", url, body: { optionIds } })).statusCode).toBe(204);
  });

  it.each([
    ["GET", `/attempts/${UNKNOWN_ID}`],
    ["POST", `/attempts/${UNKNOWN_ID}/submit`],
    ["POST", `/attempts/${UNKNOWN_ID}/retake`],
    ["GET", `/quizzes/${UNKNOWN_ID}`],
    ["GET", "/nothing-here"],
  ] as const)("answers 404 to %s %s", async (method, url) => {
    const response = await app.inject({ method, url, headers: OPS });
    expect([response.statusCode, response.json().error]).toEqual([404, "not_found"]);
  });
});

describe("errors", () => {
  it("answers 400 to a body that is not JSON", async () => {
    const headers = { "content-type": "application/json" };
    const response = await app.inject({ method: "POST", url: "/attempts", headers, body: "{oops" });
    expect([response.statusCode, response.json().error]).toEqual([400, "invalid_request"]);
  });

  it.each([
    ["a malformed URL", "/attempts/%zz", 400],
    ["an id that is too long", `/attempts/${"a".repeat(101)}`, 414],
  ])("has the usual shape for %s", async (_case, url, status) => {
    const response = await app.inject({ url });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error: "invalid_request", message: expect.any(String) });
  });

  it("logs something unexpected without showing it to the client or logging personal data", async () => {
    const lines: string[] = [];
    const details = { code: "23514", params: ["SECRET-9"], detail: "Failing row contains (SECRET-9, Privatename)" };
    const brokenDb: Db = { ...db, tx: () => Promise.reject(Object.assign(new Error("constraint failed"), details)) };
    const brokenApp = buildTestApp(brokenDb, { logTo: { write: (line) => void lines.push(line) } });
    const body = { quizId, reservationCode: "SECRET-9", lastName: "Privatename" };
    const response = await brokenApp.inject({ method: "POST", url: "/attempts?code=SECRET-9", body });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "internal", message: "Something went wrong" });
    expect(lines.join("")).toContain("constraint failed");
    expect(lines.join("")).toContain("23514");
    expect(lines.join("")).toContain('"url":"/attempts"');
    expect(lines.join("")).not.toMatch(/SECRET-9|Privatename/);
  });
});
