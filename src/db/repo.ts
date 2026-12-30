import { randomUUID } from "node:crypto";
import type { GenerationRun } from "../quiz/generate.ts";
import type { ValidQuestion } from "../quiz/validate.ts";
import { reservationKey } from "../reservation.ts";
import type { QuestionKind } from "../scoring.ts";
import type { FetchedRules } from "../sources/fetchRules.ts";
import type { Queryable } from "./client.ts";

export interface BuildingRules extends FetchedRules {
  building: string;
}

export interface StoredOption {
  id: string;
  text: string;
  isCorrect: boolean;
}

export interface StoredQuestion {
  id: string;
  position: number;
  text: string;
  kind: QuestionKind;
  maxSelections: number;
  isCritical: boolean;
  section: string;
  quote: string;
  options: StoredOption[];
}

export interface StoredQuiz {
  id: string;
  building: string;
  sourceUrl: string;
  model: string | null;
  promptVersion: string;
  generatedBy: GenerationRun["outcome"];
  createdAt: Date;
  questions: StoredQuestion[];
}

export interface Guest {
  quizId: string;
  reservationCode: string;
  /** Stored for the front desk. It does not identify the attempt. */
  lastName: string;
}

export type AttemptStatus = "in_progress" | "submitted";

export interface AttemptQuestion extends StoredQuestion {
  weight: number;
  /** Null when the guest has not answered it yet. */
  selectedOptionIds: string[] | null;
  /** Null until the attempt is submitted. */
  score: number | null;
}

export interface Attempt {
  id: string;
  quizId: string;
  reservationCode: string;
  lastName: string;
  attemptNo: number;
  criticalCount: number;
  status: AttemptStatus;
  finalScore: number | null;
  finalPct: number | null;
  passed: boolean | null;
  questions: AttemptQuestion[];
}

// Quizzes

/** The newest quiz for these rules. */
export async function findQuizBySource(
  db: Queryable,
  sourceId: string,
): Promise<Pick<StoredQuiz, "id" | "generatedBy"> | undefined> {
  const rows = await db.query<Pick<StoredQuiz, "id" | "generatedBy">>(
    `select id, generated_by as "generatedBy" from quizzes where source_id = $1 order by created_at desc limit 1`,
    [sourceId],
  );
  return rows[0];
}

/**
 * The quiz that a new guest with a link to this one must get: the newest one for the rules that the building has
 * now. Undefined when those rules have no quiz, because a quiz of older rules must not be used.
 */
export async function findCurrentQuiz(
  db: Queryable,
  linkedQuizId: string,
): Promise<{ id: string; hasSameRules: boolean } | undefined> {
  const rows = await db.query<{ id: string; hasSameRules: boolean }>(
    `select q.id, q.source_id = linked.source_id as "hasSameRules"
     from quizzes linked
     join sources old on old.id = linked.source_id
     join quizzes q on q.source_id = (
       select id from sources where building = old.building order by fetched_at desc limit 1)
     where linked.id = $1 order by q.created_at desc limit 1`,
    [linkedQuizId],
  );
  return rows[0];
}

/** The best quiz of any building for the same rules: the more it comes from the LLM, the better. */
export async function findBestQuizByContent(
  db: Queryable,
  contentHash: string,
): Promise<Pick<StoredQuiz, "id" | "generatedBy"> | undefined> {
  const rows = await db.query<Pick<StoredQuiz, "id" | "generatedBy">>(
    `select q.id, q.generated_by as "generatedBy" from quizzes q join sources s on s.id = q.source_id
     where s.content_hash = $1
     order by array_position(array['llm', 'llm_topped_up', 'deterministic'], q.generated_by), q.created_at desc
     limit 1`,
    [contentHash],
  );
  return rows[0];
}

/**
 * Until the transaction ends, another one with the same building and rules waits here. It keeps the time of the
 * download, because a slow generation can end after the one of newer rules.
 */
export async function saveSource(db: Queryable, rules: BuildingRules): Promise<string> {
  const rows = await db.query<{ id: string }>(
    `insert into sources (building, url, content_hash, raw_markdown, fetched_at) values ($1, $2, $3, $4, $5)
     on conflict (building, content_hash) do update
       set url = excluded.url, fetched_at = greatest(sources.fetched_at, excluded.fetched_at)
     returning id`,
    [rules.building, rules.url, rules.contentHash, rules.markdown, rules.fetchedAt],
  );
  return firstId(rows);
}

/** Saves the questions in the order of the bank. The options must already be in their final order. */
export async function saveQuiz(
  tx: Queryable,
  sourceId: string,
  bank: readonly ValidQuestion[],
  run: Pick<GenerationRun, "model" | "promptVersion" | "outcome">,
): Promise<string> {
  const rows = await tx.query<{ id: string }>(
    // now() is when the transaction started, and it can have waited for another one that saved its own quiz.
    `insert into quizzes (source_id, model, prompt_version, generated_by, created_at)
     values ($1, $2, $3, $4, clock_timestamp()) returning id`,
    [sourceId, run.model, run.promptVersion, run.outcome],
  );
  const quizId = firstId(rows);
  const questions = bank.map((question, index) => ({ ...question, id: randomUUID(), position: index + 1 }));
  const options = questions.flatMap((question) =>
    question.options.map((text, index) => ({
      question_id: question.id,
      position: index + 1,
      text,
      is_correct: question.correct.includes(index),
    })),
  );
  await tx.query(
    `insert into questions (id, quiz_id, position, text, kind, max_selections, is_critical, rule_section, rule_quote)
     select id, $1, position, text, kind, case kind when 'multi' then 2 else 1 end, "isCritical", section, quote
     from jsonb_to_recordset($2::jsonb)
       as q(id uuid, position int, text text, kind text, "isCritical" boolean, section text, quote text)`,
    [quizId, JSON.stringify(questions)],
  );
  await tx.query(
    `insert into options (question_id, position, text, is_correct)
     select question_id, position, text, is_correct
     from jsonb_to_recordset($1::jsonb) as o(question_id uuid, position int, text text, is_correct boolean)`,
    [JSON.stringify(options)],
  );
  return quizId;
}

export async function saveGenerationRun(
  db: Queryable,
  sourceId: string,
  quizId: string | undefined,
  run: GenerationRun,
): Promise<void> {
  await db.query(
    `insert into generation_runs (source_id, quiz_id, provider, model, prompt_version, outcome, from_llm,
       from_deterministic, rejected, error, review_model, review, latency_ms, tokens_in, tokens_out)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15)`,
    [
      sourceId,
      quizId ?? null,
      run.provider,
      run.model,
      run.promptVersion,
      run.outcome,
      run.fromLlm,
      run.fromDeterministic,
      JSON.stringify(run.rejected),
      run.error,
      run.reviewModel,
      run.review,
      run.latencyMs,
      run.tokensIn,
      run.tokensOut,
    ],
  );
}

/** The last time that the LLM was asked for a quiz for these rules, by any building. */
export async function findLastLlmRun(
  db: Queryable,
  contentHash: string,
): Promise<{ hadError: boolean; minutesAgo: number } | undefined> {
  const rows = await db.query<{ hadError: boolean; minutesAgo: number }>(
    `select r.error is not null as "hadError",
       (extract(epoch from now() - r.created_at) / 60)::double precision as "minutesAgo"
     from generation_runs r join sources s on s.id = r.source_id
     where s.content_hash = $1 and r.provider is not null order by r.created_at desc limit 1`,
    [contentHash],
  );
  return rows[0];
}

const QUESTION_COLUMNS = `
  q.id, q.text, q.kind, q.max_selections as "maxSelections", q.is_critical as "isCritical",
  q.rule_section as section, q.rule_quote as quote,
  (select json_agg(json_build_object('id', o.id, 'text', o.text, 'isCorrect', o.is_correct) order by o.position)
   from options o where o.question_id = q.id) as options`;

/** Full quiz with its correct answers: only for operations. */
export async function getQuiz(db: Queryable, quizId: string): Promise<StoredQuiz | undefined> {
  const rows = await db.query<Omit<StoredQuiz, "questions">>(
    `select q.id, s.building, s.url as "sourceUrl", q.model, q.prompt_version as "promptVersion",
       q.generated_by as "generatedBy", q.created_at as "createdAt"
     from quizzes q join sources s on s.id = q.source_id where q.id = $1`,
    [quizId],
  );
  if (!rows[0]) return undefined;
  const questions = await db.query<StoredQuestion>(
    `select ${QUESTION_COLUMNS}, q.position from questions q where q.quiz_id = $1 order by q.position`,
    [quizId],
  );
  return { ...rows[0], questions };
}

// Attempts

export async function findLatestAttempt(
  db: Queryable,
  building: string,
  reservationCode: string,
): Promise<{ id: string; status: AttemptStatus } | undefined> {
  const rows = await db.query<{ id: string; status: AttemptStatus }>(
    `select id, status from attempts
     where building = $1 and reservation_key = $2 order by attempt_no desc limit 1`,
    [building, reservationKey(reservationCode)],
  );
  return rows[0];
}

/** Returns undefined when another request has just created the attempt of this reservation. */
export async function insertAttempt(
  tx: Queryable,
  building: string,
  guest: Guest,
  criticalCount: number,
): Promise<string | undefined> {
  const rows = await tx.query<{ id: string }>(
    `insert into attempts (quiz_id, building, reservation_code, guest_last_name, reservation_key, critical_count)
     values ($1, $2, $3, $4, $5, $6) on conflict do nothing returning id`,
    [
      guest.quizId,
      building,
      guest.reservationCode,
      guest.lastName,
      reservationKey(guest.reservationCode),
      criticalCount,
    ],
  );
  return rows[0]?.id;
}

export async function findRetake(db: Queryable, attemptId: string): Promise<string | undefined> {
  const rows = await db.query<{ id: string }>("select id from attempts where parent_attempt_id = $1", [attemptId]);
  return rows[0]?.id;
}

/** A second attempt of the same guest and quiz, linked to the first one. */
export async function insertRetake(tx: Queryable, firstAttemptId: string, criticalCount: number): Promise<string> {
  const rows = await tx.query<{ id: string }>(
    `insert into attempts (quiz_id, building, reservation_code, guest_last_name, reservation_key, attempt_no,
       parent_attempt_id, critical_count)
     select quiz_id, building, reservation_code, guest_last_name, reservation_key, attempt_no + 1, id, $2
     from attempts where id = $1 returning id`,
    [firstAttemptId, criticalCount],
  );
  return firstId(rows);
}

export async function insertAttemptQuestions(
  tx: Queryable,
  attemptId: string,
  questions: readonly { id: string; position: number; weight: number }[],
): Promise<void> {
  await tx.query(
    `insert into attempt_questions (attempt_id, question_id, position, weight)
     select $1, id, position, weight
     from jsonb_to_recordset($2::jsonb) as q(id uuid, position int, weight double precision)`,
    [attemptId, JSON.stringify(questions)],
  );
}

/** Full attempt with its correct answers: a guest must not see it as it is before submitting. */
export async function getAttempt(db: Queryable, attemptId: string): Promise<Attempt | undefined> {
  const rows = await db.query<Omit<Attempt, "questions">>(
    `select id, quiz_id as "quizId", reservation_code as "reservationCode", guest_last_name as "lastName",
       attempt_no as "attemptNo", critical_count as "criticalCount", status, final_score as "finalScore",
       final_pct as "finalPct", passed
     from attempts where id = $1`,
    [attemptId],
  );
  if (!rows[0]) return undefined;
  const questions = await db.query<AttemptQuestion>(
    `select ${QUESTION_COLUMNS}, aq.position, aq.weight, a.selected_option_ids as "selectedOptionIds", a.score
     from attempt_questions aq
     join questions q on q.id = aq.question_id
     left join answers a on a.attempt_id = aq.attempt_id and a.question_id = aq.question_id
     where aq.attempt_id = $1 order by aq.position`,
    [attemptId],
  );
  return { ...rows[0], questions };
}

/** Until the transaction ends, any other change to the same attempt waits here. */
export async function lockAttempt(tx: Queryable, attemptId: string): Promise<AttemptStatus | undefined> {
  const rows = await tx.query<{ status: AttemptStatus }>("select status from attempts where id = $1 for update", [
    attemptId,
  ]);
  return rows[0]?.status;
}

export async function upsertAnswer(
  tx: Queryable,
  attemptId: string,
  questionId: string,
  optionIds: readonly string[],
): Promise<void> {
  await tx.query(
    `insert into answers (attempt_id, question_id, selected_option_ids) values ($1, $2, $3)
     on conflict (attempt_id, question_id)
     do update set selected_option_ids = excluded.selected_option_ids, answered_at = now()`,
    [attemptId, questionId, optionIds],
  );
}

export async function closeAttempt(
  tx: Queryable,
  attemptId: string,
  scores: readonly { questionId: string; score: number; isWrong: boolean }[],
  result: { finalScore: number; finalPct: number; passed: boolean },
): Promise<void> {
  await tx.query(
    `update answers a set score = s.score, is_wrong = s."isWrong"
     from jsonb_to_recordset($2::jsonb) as s("questionId" uuid, score double precision, "isWrong" boolean)
     where a.attempt_id = $1 and a.question_id = s."questionId"`,
    [attemptId, JSON.stringify(scores)],
  );
  await tx.query(
    `update attempts
     set status = 'submitted', submitted_at = now(), final_score = $2, final_pct = $3, passed = $4
     where id = $1 and status = 'in_progress'`,
    [attemptId, result.finalScore, result.finalPct, result.passed],
  );
}

function firstId(rows: { id: string }[]): string {
  if (!rows[0]) throw new Error("The database did not return the new id");
  return rows[0].id;
}
