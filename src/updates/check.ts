import type { Building } from "../building.ts";
import type { Db } from "../db/client.ts";
import { findComparison, findCurrentRules, findOutdatedStays, getRulesText, type OutdatedStay, saveComparison } from "../db/stays.ts";
import type { LlmClient } from "../llm/client.ts";
import { updateText, whyNotAffected } from "./affected.ts";
import { findRuleChanges, type RuleChange } from "./changes.ts";
import { type Judgement, judgeChanges } from "./judge.ts";
import type { Light } from "./light.ts";

export interface GuestCheck {
  stayId: string;
  reservationCode: string;
  /** To send back when the update was delivered. */
  rulesVersion: string;
  /** The message to send. Null when no change affects this stay. */
  text: string | null;
  /** Every change since the last message to this guest. "reason" says why one does not affect the stay. */
  changes: (RuleChange & { light: Light; reason: string | null })[];
}

export interface RulesCheck {
  /** When the current rules were read. Undefined when the building has none yet. */
  rulesReadAt: Date | undefined;
  /** False when some comparison had no answer of the LLM. Another check tries it again. */
  judged: boolean;
  guests: GuestCheck[];
}

/**
 * Decides which guests need an update. Each one is compared with the rules of their own last message, not with the
 * rules of last week. It sends nothing and changes nothing, so it can be repeated.
 */
export async function checkGuests(
  db: Db,
  building: Building,
  llm: LlmClient | undefined,
  { timeoutMs, today }: { timeoutMs: number; today: string },
): Promise<RulesCheck> {
  const current = await findCurrentRules(db, building.id);
  if (!current) return { rulesReadAt: undefined, judged: true, guests: [] };

  const stays = await findOutdatedStays(db, building.id, current.id, today);
  const comparisons = new Map<string, Judgement>();
  // One by one, because the free tier of the LLM limits the requests per minute.
  for (const version of new Set(stays.map((stay) => stay.toldVersion))) {
    comparisons.set(version, await compareVersions(db, version, current.id, llm, timeoutMs));
  }
  const guests = stays.map((stay) => checkGuest(stay, comparisons.get(stay.toldVersion)?.changes ?? [], building, current.id, today));
  return {
    rulesReadAt: current.readAt,
    judged: [...comparisons.values()].every(({ judged }) => judged),
    guests: guests.filter(({ changes }) => changes.length > 0),
  };
}

/** Stored, so that the LLM is asked once for each pair of versions and every guest gets the same decision. */
async function compareVersions(db: Db, from: string, to: string, llm: LlmClient | undefined, timeoutMs: number): Promise<Judgement> {
  const stored = await findComparison(db, from, to);
  if (stored) return { judged: true, changes: stored };
  const changes = findRuleChanges(await getRulesText(db, from), await getRulesText(db, to));
  const judgement = await judgeChanges(changes, llm, timeoutMs);
  if (!judgement.judged) return judgement;
  return { judged: true, changes: await saveComparison(db, from, to, judgement.changes) };
}

function checkGuest(stay: OutdatedStay, judged: Judgement["changes"], building: Building, rulesVersion: string, today: string): GuestCheck {
  const changes = judged.map((change) => ({ ...change, reason: whyNotAffected(change, stay, today) ?? null }));
  const affecting = changes.filter(({ reason }) => reason === null);
  return {
    stayId: stay.id,
    reservationCode: stay.reservationCode,
    rulesVersion,
    text: affecting.length > 0 ? updateText(building.name, affecting) : null,
    changes: changes.map(({ isReal: _isReal, ...change }) => change),
  };
}
