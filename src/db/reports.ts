import { reservationKey } from "../reservation.ts";
import { MAX_SCORE } from "../scoring.ts";
import type { Queryable } from "./client.ts";

export interface MissedQuestion {
  id: string;
  text: string;
  section: string;
  quote: string;
  isCritical: boolean;
  timesShown: number;
  /** Guests who did not get all the points. */
  misses: number;
  fullyRight: number;
  /** Average of the points lost, so an answer with half the points counts as half a miss. */
  missRatePct: number;
}

export interface MostMissedReport {
  quizId: string;
  submittedAttempts: number;
  questions: MissedQuestion[];
}

/**
 * The report of one quiz of a building: the given one, or the newest one for the rules read last. If
 * those rules have no quiz, the one before.
 * Only submitted first attempts count, so that a guest with a retake counts once. Only questions that some guest
 * saw are listed.
 */
export async function getMostMissed(
  db: Queryable,
  building: string,
  quizId?: string,
): Promise<MostMissedReport | undefined> {
  const [quiz] = await db.query<Omit<MostMissedReport, "questions">>(
    `select q.id as "quizId",
       (select count(*)::int from attempts
        where quiz_id = q.id and status = 'submitted' and attempt_no = 1) as "submittedAttempts"
     from quizzes q join sources s on s.id = q.source_id
     where s.building = $1 and ($2::uuid is null or q.id = $2)
     order by s.fetched_at desc, q.created_at desc limit 1`,
    [building, quizId ?? null],
  );
  if (!quiz) return undefined;
  const questions = await db.query<MissedQuestion>(
    `select q.id, q.text, q.rule_section as section, q.rule_quote as quote, q.is_critical as "isCritical",
       count(*)::int as "timesShown",
       count(*) filter (where a.is_wrong)::int as misses,
       count(*) filter (where not a.is_wrong)::int as "fullyRight",
       round((avg(1 - a.score / $2) * 100)::numeric, 1)::double precision as "missRatePct"
     from answers a
     join attempts t on t.id = a.attempt_id and t.status = 'submitted' and t.attempt_no = 1
     join questions q on q.id = a.question_id
     where t.quiz_id = $1
     group by q.id
     order by avg(1 - a.score / $2) desc, q.position`,
    [quiz.quizId, MAX_SCORE],
  );
  return { ...quiz, questions };
}

export interface GuestReport {
  attemptId: string;
  /** 1, or 2 when it is the retake. */
  attemptNo: number;
  reservationCode: string;
  lastName: string;
  submittedAt: Date;
  finalPct: number;
  passed: boolean;
  /** In the order in which the guest saw them. */
  missedRules: { question: string; section: string; quote: string; isCritical: boolean; score: number }[];
}

/** The latest submitted attempt of a reservation in a building. */
export async function getGuestReport(
  db: Queryable,
  building: string,
  reservationCode: string,
): Promise<GuestReport | undefined> {
  const [attempt] = await db.query<Omit<GuestReport, "missedRules">>(
    `select id as "attemptId", attempt_no as "attemptNo", reservation_code as "reservationCode",
       guest_last_name as "lastName", submitted_at as "submittedAt", final_pct as "finalPct", passed
     from attempts
     where building = $1 and reservation_key = $2 and status = 'submitted' order by submitted_at desc limit 1`,
    [building, reservationKey(reservationCode)],
  );
  if (!attempt) return undefined;
  const missedRules = await db.query<GuestReport["missedRules"][number]>(
    `select q.text as question, q.rule_section as section, q.rule_quote as quote, q.is_critical as "isCritical",
       a.score
     from answers a
     join attempt_questions aq on aq.attempt_id = a.attempt_id and aq.question_id = a.question_id
     join questions q on q.id = a.question_id
     where a.attempt_id = $1 and a.is_wrong order by aq.position`,
    [attempt.attemptId],
  );
  return { ...attempt, missedRules };
}
