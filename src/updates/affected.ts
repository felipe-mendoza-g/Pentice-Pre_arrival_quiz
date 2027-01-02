import type { RuleChange } from "./changes.ts";
import type { JudgedChange } from "./judge.ts";

/** What the booking says. Null means that it is not known, and then the guest is told. */
export interface StayFacts {
  /** Dates as "2027-01-12". */
  arrival: string;
  departure: string;
  hasVehicle: boolean | null;
  hasPets: boolean | null;
}

/** The reason not to tell a guest about a change. Undefined when the change affects the stay. */
export function whyNotAffected(change: JudgedChange, stay: StayFacts, today: string): string | undefined {
  if (!change.isReal) return "Only the wording changed";
  if (stay.hasVehicle === false && isSectionAbout(VEHICLE, change)) return "It is only for guests with a vehicle";
  if (stay.hasPets === false && isSectionAbout(PETS, change)) return "It is only for guests with pets";
  // "Today" is in UTC, and where the building is it can still be yesterday.
  if (stay.arrival < dayBefore(today) && isOnlyForArrival(change)) return "The guest has already arrived";
  return undefined;
}

const VEHICLE = /^(cars?|vehicles?|garages?|parking|and|&)$/i;
const PETS = /^(pets?|dogs?|cats?|animals?|and|&)$/i;

/** Every word of the title must be about the group: "Parking" is, and "Smoking and pets" is for everyone. */
function isSectionAbout(group: RegExp, { section, previousSection = section }: RuleChange): boolean {
  return [section, previousSection].every((title) => title.split(/\s+/).every((word) => group.test(word)));
}

const ARRIVAL_SECTION = /\b(check-?in|arrival)\b/i;
const CHECK_IN_RULE = /^(early |late )?check-?in\b/i;
// Such a rule can still matter to a guest who is inside.
const REST_OF_THE_STAY = /\b(check-?out|deposits?|damages?|keys?|doors?|codes?|quiet|visitors?|cars?|parking|pets?|animals?)\b/i;

/** Every version must start with the check-in. "Your door code arrives by SMS" can matter during the whole stay. */
function isOnlyForArrival({ section, previousSection = section, before, after }: RuleChange): boolean {
  const versions = [before, after].filter((version) => version !== undefined);
  return (
    [section, previousSection].every((title) => ARRIVAL_SECTION.test(title)) &&
    versions.every((version) => CHECK_IN_RULE.test(version) && !REST_OF_THE_STAY.test(version))
  );
}

function dayBefore(date: string): string {
  return new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
}

/** Written by code with the exact rules, so the LLM cannot change what a guest reads. */
export function updateText(buildingName: string, changes: readonly RuleChange[]): string {
  return [
    `The house rules of ${buildingName} changed since our last message. These changes affect your stay:`,
    ...changes.map(describeChange),
  ].join("\n");
}

function describeChange({ section, previousSection, before, after }: RuleChange): string {
  if (after === undefined) return `- ${section}: this rule no longer applies: "${before}"`;
  if (before === undefined) return `- ${section}: ${after} (New rule)`;
  return `- ${section}: ${after} (Before${previousSection === undefined ? "" : `, in "${previousSection}"`}: "${before}")`;
}
