import { reservationKey } from "../reservation.ts";
import type { StayFacts } from "../updates/affected.ts";
import type { JudgedChange } from "../updates/judge.ts";
import type { Queryable } from "./client.ts";

/** A reservation that already got the pre-arrival message, with the link to a quiz. */
export interface ToldStay extends StayFacts {
  quizId: string;
  reservationCode: string;
}

export interface OutdatedStay extends StayFacts {
  id: string;
  reservationCode: string;
  /** The version of the rules in the last message to this guest: an id of "sources". */
  toldVersion: string;
}

/**
 * Notes that a guest got the pre-arrival message. If the reservation is already there, only its facts change: the guest
 * still knows the rules of the last message. But an earlier update did not tell the rules about pets to a guest without
 * them, or the new check-in to one who had arrived. If that is no longer so, the guest is compared with the first message.
 * Returns undefined when the quiz does not exist.
 */
export async function saveStay(db: Queryable, stay: ToldStay): Promise<string | undefined> {
  const rows = await db.query<{ id: string }>(
    `insert into stays (building, reservation_code, reservation_key, arrival, departure, has_vehicle, has_pets,
       first_source_id, told_source_id)
     select s.building, $2, $3, $4::date, $5::date, $6::boolean, $7::boolean, s.id, s.id
     from quizzes q join sources s on s.id = q.source_id where q.id = $1
     on conflict (building, reservation_key) do update
       set reservation_code = excluded.reservation_code, arrival = excluded.arrival, departure = excluded.departure,
         has_vehicle = excluded.has_vehicle, has_pets = excluded.has_pets,
         told_source_id = case
           when (stays.has_vehicle = false and excluded.has_vehicle is distinct from false)
             or (stays.has_pets = false and excluded.has_pets is distinct from false)
             or (stays.arrival < (now() at time zone 'utc')::date - 1 and excluded.arrival >= (now() at time zone 'utc')::date - 1)
           then stays.first_source_id else stays.told_source_id end
     returning id`,
    [
      stay.quizId,
      stay.reservationCode,
      reservationKey(stay.reservationCode),
      stay.arrival,
      stay.departure,
      stay.hasVehicle,
      stay.hasPets,
    ],
  );
  return rows[0]?.id;
}

/** Notes that a guest got the update to this version. False when the stay or the version is not of the same building. */
export async function markTold(db: Queryable, stayId: string, rulesVersion: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `update stays set told_source_id = s.id, told_at = now()
     from sources s where stays.id = $1 and s.id = $2 and s.building = stays.building returning stays.id`,
    [stayId, rulesVersion],
  );
  return rows.length > 0;
}

/** The rules of a building that were downloaded last. */
export async function findCurrentRules(db: Queryable, building: string): Promise<{ id: string; readAt: Date } | undefined> {
  const rows = await db.query<{ id: string; readAt: Date }>(
    `select id, fetched_at as "readAt" from sources where building = $1 order by fetched_at desc limit 1`,
    [building],
  );
  return rows[0];
}

/** Guests whose last message had another version of the rules, and whose stay is not over. */
export async function findOutdatedStays(
  db: Queryable,
  building: string,
  currentVersion: string,
  today: string,
): Promise<OutdatedStay[]> {
  return db.query<OutdatedStay>(
    `select id, reservation_code as "reservationCode", told_source_id as "toldVersion",
       to_char(arrival, 'YYYY-MM-DD') as arrival, to_char(departure, 'YYYY-MM-DD') as departure,
       has_vehicle as "hasVehicle", has_pets as "hasPets"
     from stays where building = $1 and told_source_id <> $2 and departure >= $3::date
     order by created_at, id`,
    [building, currentVersion, today],
  );
}

export async function getRulesText(db: Queryable, version: string): Promise<string> {
  const rows = await db.query<{ text: string }>("select raw_markdown as text from sources where id = $1", [version]);
  if (!rows[0]) throw new Error("This version of the rules does not exist");
  return rows[0].text;
}

export async function findComparison(db: Queryable, from: string, to: string): Promise<JudgedChange[] | undefined> {
  const rows = await db.query<{ changes: JudgedChange[] }>(
    "select changes from rule_comparisons where from_source_id = $1 and to_source_id = $2",
    [from, to],
  );
  return rows[0]?.changes;
}

/** Returns the stored changes: if two checks run at once, both get the ones of the first. */
export async function saveComparison(
  db: Queryable,
  from: string,
  to: string,
  changes: readonly JudgedChange[],
): Promise<JudgedChange[]> {
  await db.query(
    `insert into rule_comparisons (from_source_id, to_source_id, changes) values ($1, $2, $3::jsonb)
     on conflict do nothing`,
    [from, to, JSON.stringify(changes)],
  );
  return (await findComparison(db, from, to)) ?? [...changes];
}
