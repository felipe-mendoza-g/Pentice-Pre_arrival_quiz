import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { saveAnswer, startAttempt, startRetake, submitAttempt } from "../attempts.ts";
import type { Building } from "../building.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { type Attempt, type BuildingRules, getAttempt, getQuiz, saveSource } from "../db/repo.ts";
import { getGuestReport, getMostMissed } from "../db/reports.ts";
import { markTold, saveStay } from "../db/stays.ts";
import type { LlmClient } from "../llm/client.ts";
import { getQuizForRules, type PublishedQuiz } from "../quiz/publish.ts";
import { reservationKey } from "../reservation.ts";
import type { FetchedRules } from "../sources/fetchRules.ts";
import { checkGuests } from "../updates/check.ts";
import { ApiError } from "./errors.ts";
import { toGuestView, toResultView } from "./views.ts";
import { registerWebRoutes } from "./web.ts";

export interface Services {
  config: Config;
  db: Db;
  llm: LlmClient | undefined;
  fetchRules: (url: string) => Promise<FetchedRules>;
}

const uuid = z.uuid().toLowerCase();
const idParams = z.object({ id: uuid });
const answerParams = z.object({ id: uuid, questionId: uuid });
const answerBody = z.strictObject({ optionIds: z.array(uuid) });

const shortText = z
  .string()
  .trim()
  .min(1, "must not be blank")
  .max(100, "must have at most 100 characters")
  .regex(/^[^\p{Cc}\p{Surrogate}]*$/u, "must not have control characters");
const reservationCode = shortText.refine((code) => reservationKey(code) !== "", "must have letters or digits");
const guestBody = z.strictObject({ quizId: uuid, reservationCode, lastName: shortText });

// Postgres rejects the year 0.
const stayDate = z.iso.date().refine((date) => date >= "2000-01-01", "must be from the year 2000 on");
// Null or missing means that the booking does not say it.
const fact = z.boolean().nullable().default(null);
const stayBody = z
  .strictObject({
    quizId: uuid,
    reservationCode,
    arrival: stayDate,
    departure: stayDate,
    hasVehicle: fact,
    hasPets: fact,
  })
  .refine(({ arrival, departure }) => arrival <= departure, { path: ["departure"], message: "must not be before the arrival" });
const toldBody = z.strictObject({ rulesVersion: uuid });

const RULES_UPDATED = "The building rules were updated; this is the current quiz.";

export function registerRoutes(app: FastifyInstance, services: Services): void {
  const { db, config } = services;

  app.get("/health", async () => {
    await db.query("select 1");
    return { status: "ok", database: db.mode };
  });
  registerWebRoutes(app);
  registerGuestRoutes(app, db, config.passThresholdPct);
  // Inside its own register, the key is needed for these routes and not for the others.
  app.register(async (operations) => {
    operations.addHook("onRequest", async (request) => checkOpsKey(request, config.opsToken));
    registerOperationsRoutes(operations, services);
    registerReportRoutes(operations, services);
    registerUpdateRoutes(operations, services);
  });
}

function registerGuestRoutes(app: FastifyInstance, db: Db, passThresholdPct: number): void {
  app.post("/attempts", async (request) => {
    const attempt = await startAttempt(db, guestBody.parse(request.body));
    if (attempt.status === "submitted") {
      const message = "This reservation already submitted the quiz";
      throw new ApiError(409, "already_submitted", message, { attemptId: attempt.id });
    }
    const view = toGuestView(await findAttempt(db, attempt.id), passThresholdPct);
    return attempt.rulesUpdated ? { notice: RULES_UPDATED, ...view } : view;
  });

  app.get("/attempts/:id", async (request) => {
    return toGuestView(await findAttempt(db, idParams.parse(request.params).id), passThresholdPct);
  });

  app.put("/attempts/:id/answers/:questionId", async (request, reply) => {
    const { id: attemptId, questionId } = answerParams.parse(request.params);
    await saveAnswer(db, attemptId, questionId, answerBody.parse(request.body).optionIds);
    return reply.status(204).send();
  });

  app.post("/attempts/:id/submit", async (request) => {
    const attempt = await submitAttempt(db, idParams.parse(request.params).id, passThresholdPct);
    return toResultView(attempt, passThresholdPct);
  });

  app.post("/attempts/:id/retake", async (request, reply) => {
    const retakeId = await startRetake(db, idParams.parse(request.params).id);
    return reply.status(201).send(toGuestView(await findAttempt(db, retakeId), passThresholdPct));
  });
}

/** Turns an id into its building. Only the configured ones, so that nobody can make the server read other sites. */
function configuredBuilding({ buildings }: Config) {
  const message = "must be the id of a building in HOUSE_RULES_URLS";
  return z
    .string(message)
    .transform((wanted) => buildings.find((building) => building.id === wanted))
    .pipe(z.custom<Building>(Boolean, message));
}

function registerOperationsRoutes(app: FastifyInstance, { config, db, llm, fetchRules }: Services): void {
  const quizBody = z.strictObject({ building: configuredBuilding(config).prefault(config.buildings[0]?.id ?? "") });

  // Requests for the same quiz at the same time share one generation, which also saves LLM calls.
  const inProgress = new Map<string, Promise<PublishedQuiz>>();
  async function publishOnce(rules: BuildingRules): Promise<PublishedQuiz> {
    const key = `${rules.building} ${rules.contentHash}`;
    // From here on these are the current rules, also if this request only waits for the one that is running.
    await saveSource(db, rules);
    const running = inProgress.get(key);
    if (running) return running;
    const started = getQuizForRules(db, rules, llm, { timeoutMs: config.llm.timeoutMs }).finally(() =>
      inProgress.delete(key),
    );
    inProgress.set(key, started);
    return started;
  }

  app.get("/buildings", async () => config.buildings.map(({ id, name }) => ({ id, name })));

  app.post("/quizzes", async (request, reply) => {
    const { building } = quizBody.parse(request.body ?? {});
    const rules = await fetchRules(building.rulesUrl);
    const { quizId, reused } = await publishOnce({ ...rules, building: building.id });
    if (!quizId) throw new ApiError(503, "no_valid_quiz", "These rules do not give enough valid questions");
    const { generatedBy, questions } = await findQuiz(db, quizId);
    return reply.status(reused ? 200 : 201).send({ quizId, reused, generatedBy, questionCount: questions.length });
  });

  app.get("/quizzes/:id", async (request) => findQuiz(db, idParams.parse(request.params).id));
}

function registerReportRoutes(app: FastifyInstance, { config, db }: Services): void {
  // Every report is about one building, because two buildings can use the same reservation code.
  const buildingId = configuredBuilding(config);
  const mostMissedQuery = z.strictObject({ building: buildingId, quizId: uuid.optional() });
  const guestReportQuery = z.strictObject({ building: buildingId, reservationCode });

  app.get("/reports/most-missed", async (request) => {
    const { building, quizId } = mostMissedQuery.parse(request.query);
    const report = await getMostMissed(db, building.id, quizId);
    if (!report) throw new ApiError(404, "not_found", "This building does not have this quiz");
    return { building: { id: building.id, name: building.name }, ...report };
  });

  app.get("/reports/guests", async (request) => {
    const { building, reservationCode } = guestReportQuery.parse(request.query);
    const report = await getGuestReport(db, building.id, reservationCode);
    if (!report) throw new ApiError(404, "not_found", "This reservation has not submitted a quiz in this building");
    return { building: { id: building.id, name: building.name }, ...report };
  });
}

/** For the rules that change every week: who already got a message, and who needs an update. */
function registerUpdateRoutes(app: FastifyInstance, { config, db, llm }: Services): void {
  const checkBody = z.strictObject({ building: configuredBuilding(config) });

  app.post("/stays", async (request) => {
    const stayId = await saveStay(db, stayBody.parse(request.body));
    if (!stayId) throw new ApiError(404, "not_found", "This quiz does not exist");
    return { stayId };
  });

  app.post("/rules-updates", async (request) => {
    const { building } = checkBody.parse(request.body);
    const today = new Date().toISOString().slice(0, 10);
    const check = await checkGuests(db, building, llm, { timeoutMs: config.llm.timeoutMs, today });
    return { building: { id: building.id, name: building.name }, ...check };
  });

  app.post("/stays/:id/told", async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const found = await markTold(db, id, toldBody.parse(request.body).rulesVersion);
    if (!found) throw new ApiError(404, "not_found", "This building does not have this stay or this version of the rules");
    return reply.status(204).send();
  });
}

async function findAttempt(db: Db, attemptId: string): Promise<Attempt> {
  const attempt = await getAttempt(db, attemptId);
  if (!attempt) throw new ApiError(404, "not_found", "This attempt does not exist");
  return attempt;
}

async function findQuiz(db: Db, quizId: string) {
  const quiz = await getQuiz(db, quizId);
  if (!quiz) throw new ApiError(404, "not_found", "This quiz does not exist");
  return quiz;
}

/** The hashes have the same length, and comparing them takes the same time whatever the key is. */
function checkOpsKey(request: FastifyRequest, opsToken: string): void {
  const key = request.headers["x-ops-token"];
  if (typeof key !== "string" || !timingSafeEqual(sha256(key), sha256(opsToken))) {
    throw new ApiError(401, "unauthorized", "This route needs the operations key in x-ops-token");
  }
}

function sha256(text: string): Buffer {
  return createHash("sha256").update(text).digest();
}
