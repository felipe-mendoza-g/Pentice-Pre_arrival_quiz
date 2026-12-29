import { describe, expect, it } from "vitest";
import { inventsConsequence, isCriticalRule } from "../src/quiz/critical.ts";
import { harborLofts, pineCourt, ruleSentences } from "./helpers/house-rules.ts";

const HARBOR_LOFTS_CRITICAL = [
  "The building door and the elevator need the same code.",
  "Do not share it with delivery drivers; use the lobby locker instead.",
  "The maximum occupancy printed on your booking is the legal maximum for the unit, including children.",
  "Anyone staying past 10:00 PM counts as a guest and must be registered at the front desk with an ID.",
  "Two noise complaints in one stay end the stay without a refund.",
  "A car parked in the garage without a booking is towed at the owner's expense.",
  "Report anything broken on the day you arrive using the link in your welcome message; anything reported later is assumed to have happened during your stay.",
  "Do not leave bags in the hallway; the building has been fined for it.",
  "For a building emergency call the front desk at the number in your welcome message; it is answered 24 hours a day.",
  "Fire exits are at both ends of every hallway.",
  "Do not use the elevator during a fire alarm.",
];

const PINE_COURT_CRITICAL = [
  "There is no self check-in: the concierge meets you, checks an ID for every adult on the reservation, and hands over two physical keys.",
  "A missing key costs $60 and forces a lock change.",
  "Only the people named on the reservation may sleep in the unit.",
  "Guests under 18 must be accompanied by an adult on the reservation.",
  "The second ends the stay.",
  "Children under 12 must be with an adult.",
  "No glass near the pool.",
  "A second car costs $12 per night and needs a permit from the concierge; without a permit it is ticketed by the city.",
  "Smoking in a unit, on a balcony or by the pool costs a $250 cleaning fee and may end the stay.",
  "After 11:00 PM, the emergency number in your welcome message reaches the building manager for urgent issues only: no water, no power, a lockout or a safety problem.",
];

const CRITICAL_PHRASES = [
  // Consequences
  "end the stay",
  "ends the stay",
  "without a refund",
  "towed",
  "ticketed",
  "fined",
  "lock change",
  "assumed to have happened",
  // Safety
  "fire",
  "emergency",
  "elevator",
  "glass near the pool",
  // Minors
  "under 18",
  "under 12",
  "children",
  // Identity and access
  "ID",
  "legal maximum",
  "only the people named",
  "do not share",
];

describe("isCriticalRule", () => {
  // Comparing the whole list checks both directions: nothing is missed and nothing else is marked.
  it.each([
    { building: "Harbor Lofts", markdown: harborLofts, critical: HARBOR_LOFTS_CRITICAL },
    { building: "Pine Court", markdown: pineCourt, critical: PINE_COURT_CRITICAL },
  ])("marks exactly the critical sentences of $building", ({ markdown, critical }) => {
    expect(ruleSentences(markdown).filter(isCriticalRule)).toEqual(critical);
  });

  it.each(CRITICAL_PHRASES)("matches %j in any letter case and across a line break", (phrase) => {
    const brokenPhrase = phrase.replaceAll(" ", "\n  ");

    expect(isCriticalRule(`The rule says ${phrase} here.`)).toBe(true);
    expect(isCriticalRule(`The rule says ${phrase.toUpperCase()} here.`)).toBe(true);
    expect(isCriticalRule(`The rule says ${brokenPhrase} here.`)).toBe(true);
  });

  it.each([
    ["'id' inside 'provided'", "Towels are in the unit; pool towels are not provided."],
    ["'fined' inside 'defined'", "The quiet area is defined on the map in the lobby."],
    ["the door code sentence", "Your door code arrives by SMS **two hours before check-in**."],
    ["a bare price", "A spot must be booked in advance and costs **$18 per night**."],
    ["an empty quote", ""],
  ])("does not mark %s", (_case, quote) => {
    expect(isCriticalRule(quote)).toBe(false);
  });
});

describe("inventsConsequence", () => {
  const numberedSpace = "Do not park in a resident's numbered space even for a minute.";

  it.each([
    ["Your car will be towed", numberedSpace],
    ["You will be ticketed by the city", numberedSpace],
    ["You will get a $60 fine", "A missing key costs $60 and forces a lock change."],
    ["Your stay ends immediately", "The first noise complaint is a written warning."],
    ["You are evicted", "The first noise complaint is a written warning."],
    ["You leave without a refund", "The second complaint ends the stay."],
    ["A tow truck takes your car", numberedSpace],
    ["Your car may be impounded", numberedSpace],
    ["You get a parking ticket", numberedSpace],
    ["You receive a parking citation", numberedSpace],
    ["You will be asked to leave", "The first noise complaint is a written warning."],
    ["Your stay is terminated", "The first noise complaint is a written warning."],
  ])("finds %j when the rule does not say it", (answer, rule) => {
    expect(inventsConsequence(answer, rule)).toBe(true);
  });

  it.each([
    ["The car is towed", "A car parked in the garage without a booking is towed at the owner's expense."],
    ["You get a ticket", "Without a permit it is ticketed by the city."],
    ["You can be fined by the city", "Without a permit it is ticketed by the city."],
    ["The end of your stay, with no refund", "Two noise complaints in one stay end the stay without a refund."],
    ["You are asked to leave, ending the stay", "The second complaint ends the stay."],
    ["It is refunded within 7 days", "A $250 deposit is held at check-in and released within 7 days after check-out."],
    ["You must define the end time", "Quiet hours end at 8:00 AM."],
    ["Bags go to the shed", numberedSpace],
  ])("accepts %j when the rule says it or it is not a consequence", (answer, rule) => {
    expect(inventsConsequence(answer, rule)).toBe(false);
  });
});
