import { describe, expect, it } from "vitest";
import { updateText, whyNotAffected } from "../src/updates/affected.ts";
import { findRuleChanges, type RuleChange } from "../src/updates/changes.ts";
import { type JudgedChange, judgeChanges } from "../src/updates/judge.ts";
import { lightOf } from "../src/updates/light.ts";
import { type LlmClient, LlmError } from "../src/llm/client.ts";
import { countingLlm } from "./helpers/db.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

const edit = (markdown: string, before: string, after: string) => {
  if (!markdown.includes(before)) throw new Error(`The rules do not have: ${before}`);
  return markdown.replace(before, after);
};

describe("findRuleChanges", () => {
  it("finds nothing when only the format, the order or the way to write a value changes", () => {
    const rewritten = edit(harborLofts, "**4:00 PM**", "4 p.m.").replaceAll("\n", "\r\n");
    expect(findRuleChanges(harborLofts, rewritten)).toEqual([]);
    const trash = "- Do not leave bags in the hallway; the building has been fined for it.\n";
    const moved = edit(edit(harborLofts, trash, ""), "- Trash goes down", `${trash}- Trash goes down`);
    expect(findRuleChanges(harborLofts, moved)).toEqual([]);
  });

  it.each([
    ["after 9 PM. Residents report it.", "after 9 p.m. Residents report it."],
    ["after **9:00 PM**. Residents report it.", "after **9 p.m.** Residents report it."],
    ["after 9 PM. Residents report it.", "after 9:00 P.M. Residents report it."],
    ["after 9 PM. Residents report it.", "after 9p.m. Residents report it."],
    ["from 4 PM Monday to Friday.", "from 4 p.m. Monday to Friday."],
    ["after 8 PM Sundays.", "after 8 p.m. Sundays."],
  ])("finds nothing when only the way to write a time changed: %s", (before, after) => {
    expect(findRuleChanges(`## Quiet\n\nNo music ${before}`, `## Quiet\n\nNo music ${after}`)).toEqual([]);
  });

  it.each([
    ["Saturdays", "Sundays"],
    ["Mon to Fri", "Sat and Sun"],
    ["December to March", "June to August"],
  ])("finds the change when two hours swap %s and %s", (one, two) => {
    const rules = (gym: string, sauna: string) => `## Hours\n\nThe gym closes at 8 p.m. ${gym}. The sauna closes at 8 p.m. ${sauna}.`;
    expect(findRuleChanges(rules(one, two), rules(two, one))).toHaveLength(2);
  });

  it("does not say that the next rule was removed when the time before it changed", () => {
    const changes = findRuleChanges("## Quiet\n\nNo music after 9 PM. Residents report it.", "## Quiet\n\nNo music after 8 p.m. Residents report it.");
    expect(changes).toEqual([{ section: "Quiet", before: "No music after 9 PM.", after: "No music after 8 p.m." }]);
  });

  it("finds nothing when a title has & and then the word", () => {
    expect(findRuleChanges(harborLofts, edit(harborLofts, "## Check-in and check-out", "## Check-in & check-out"))).toEqual([]);
  });

  it("finds only the sentence that changed, with both versions", () => {
    expect(findRuleChanges(pineCourt, edit(pineCourt, "**$12 per night**", "**$15 per night**"))).toEqual([
      {
        section: "Cars",
        before: "A second car costs $12 per night and needs a permit from the concierge; without a permit it is ticketed by the city.",
        after: "A second car costs $15 per night and needs a permit from the concierge; without a permit it is ticketed by the city.",
      },
    ]);
  });

  it("finds new and removed rules", () => {
    const line = "- Lost key cards cost **$25** each.\n";
    const added = edit(harborLofts, line, `${line}- Broken windows are paid by the guest.\n`);
    expect(findRuleChanges(harborLofts, added)).toEqual([
      { section: "Deposits and damages", after: "Broken windows are paid by the guest." },
    ]);
    expect(findRuleChanges(harborLofts, edit(harborLofts, line, ""))).toEqual([
      { section: "Deposits and damages", before: "Lost key cards cost $25 each." },
    ]);
  });

  it.each([
    ["the text above the first section", "you invite in. Reading", "you invite in. The elevator is closed until March 1. Reading"],
    ["a currency", "The cleaning fee for smoking\n  is **$300**.", "The cleaning fee for smoking\n  is **€300**."],
  ])("finds a change in %s", (_name, before, after) => {
    expect(findRuleChanges(harborLofts, edit(harborLofts, before, after))).toHaveLength(1);
  });

  it("finds a change in an inner heading, and in a sign", () => {
    const rules = "## Pool\n\n### December to March\n\nClosed.\n\n## Pets\n\nOnly dogs < 15 kg.";
    expect(findRuleChanges(rules, edit(rules, "December to March", "November to April"))).toEqual([
      { section: "November to April", previousSection: "December to March", before: "Closed.", after: "Closed." },
    ]);
    expect(findRuleChanges(rules, edit(rules, "<", ">"))).toHaveLength(1);
  });

  it("finds nothing when only the title, the level of the headings, the numbers of a list or the date of the file change", () => {
    const rules = "# House rules 2026\n\nLast updated: December 28, 2026.\n\nBe kind.\n\n## List\n\n1. No smoking\n2. No parties";
    const after = "# House rules 2027\n\nLast updated: January 4, 2027.\n\nBe kind.\n\n### List\n\n1. No parties\n2. No smoking";
    expect(findRuleChanges(rules, after)).toEqual([]);
    expect(findRuleChanges(rules, edit(after, "January 4, 2027.", "January 4, 2027 pool hours."))).toHaveLength(1);
  });

  it("does not hide a rule that moves to a section where it means something else", () => {
    const before = "## Pool\n\nIt is closed on Mondays.\n\n## Gym\n\nBring a towel.";
    const after = "## Pool\n\nBring a towel.\n\n## Gym\n\nIt is closed on Mondays.";
    expect(findRuleChanges(before, after)).toEqual([
      { section: "Pool", previousSection: "Gym", before: "Bring a towel.", after: "Bring a towel." },
      { section: "Gym", previousSection: "Pool", before: "It is closed on Mondays.", after: "It is closed on Mondays." },
    ]);
  });

  it("does not join two different rules as if one had replaced the other", () => {
    const before = "## Pool\n\nNo glass near the pool.";
    const after = "## Pool\n\nChildren under 12 must be with an adult.";
    expect(findRuleChanges(before, after)).toEqual([
      { section: "Pool", after: "Children under 12 must be with an adult." },
      { section: "Pool", before: "No glass near the pool." },
    ]);
  });
});

describe("findRuleChanges with similar rules", () => {
  it("joins each new rule with the closest old one, and uses each old one once", () => {
    const before = "## Fees\n\n- A lost key costs $20.\n- A lost pool card costs $30.";
    const after = "## Fees\n\n- A lost pool card costs $35.\n- A lost key costs $25.\n- A lost key ring costs $5.";
    expect(findRuleChanges(before, after).map((change) => [change.before, change.after])).toEqual([
      ["A lost pool card costs $30.", "A lost pool card costs $35."],
      ["A lost key costs $20.", "A lost key costs $25."],
      [undefined, "A lost key ring costs $5."],
    ]);
  });

  it("does not count the words of the title to join two rules", () => {
    const before = "## Smoking and pets in the building\n\nPets need documentation sent before arrival.";
    const after = "## Smoking and pets in the building\n\nCandles are not allowed.";
    expect(findRuleChanges(before, after)).toHaveLength(2);
  });
});

const rule = (before: string, after: string): RuleChange => ({ section: "Rules", before, after });

describe("lightOf", () => {
  it.each([
    ["Please do not leave bags in the hallway.", "Don't leave bags in the hallway."],
    ["The gate closes at 8 p.m.", "Gate closes at 8:00 PM, please."],
    ["Only guests may enter after 8 p.m.", "Only guests may enter after **8:00 PM**."],
  ])("is green when only the format or the filler changed: %s", (before, after) => {
    expect(lightOf(rule(before, after))).toBe("green");
  });

  it.each([
    ["The pool closes at 8 PM.", "At 8 PM the pool closes."],
    ["Do not use the elevator during a fire alarm.", "During a fire alarm, do not use the elevator."],
    ["If you lose your key, call the front desk.", "Call the front desk if you lose your key."],
    // A typo and another word look the same to the code.
    ["Guests will recieve a code.", "Guests will receive a code."],
    ["Only guests will receve a code.", "Only guests will receive a code."],
    ["Boxes go in the garage.", "Boxes go in the garbage."],
    ["Reserve the spot.", "Reverse the spot."],
  ])("is yellow when a whole part moved, or a letter of a word changed: %s", (before, after) => {
    expect(lightOf(rule(before, after))).toBe("yellow");
  });

  it.each([
    ["a number", "The pool closes at 8:00 PM.", "The pool closes at 9:00 PM."],
    ["a currency", "A towel costs $5.", "A towel costs €5."],
    ["a floor", "Bins are on level B1.", "Bins are on level B2."],
    ["a time with the same digits", "The bus leaves at 10:30 AM.", "The bus leaves at 1:00 PM."],
    ["a missing no", "No visitors after 10 PM.", "Visitors after 10 PM."],
    ["an obligation", "You must register.", "You can register."],
    ["how often", "Always lock the gate.", "Lock the gate."],
    ["who it includes", "All guests pay the fee.", "Guests pay the fee."],
    ["every week or once", "The pool is closed Monday.", "The pool is closed this Monday."],
    ["whose space", "Park only in your space.", "Park only in the space."],
    ["whose space again", "Park each car in its space.", "Park each car in the space."],
    ["the place", "Do not park there.", "Do not park."],
    ["which card", "Use that card.", "Use the card."],
    ["a plural", "Guests pay the fee.", "Guest pay the fee."],
    ["the name of the elevator", "Use elevator A.", "Use the elevator."],
    ["a letter, and a part that moved,", "Boxes go in the garage after 6 PM.", "After 6 PM boxes go in the garbage."],
    ["a word without its first letter", "Leave the bikes by the stable.", "Leave the bikes by the table."],
    ["a place", "Leave the key in the box.", "Leave the key on the box."],
    ["a negation", "You can smoke here.", "You can't smoke here."],
    ["a condition", "Bring your ID and your card.", "Bring your ID or your card."],
    ["a word that is not a typo", "It is legal to park here.", "It is illegal to park here."],
    ["a short word", "Use the coast door.", "Use the cost door."],
    // The next ones are real mistakes of Groq: it said that they mean the same.
    ["what it covers", "Only registered service animals are allowed.", "Only registered service dogs are allowed."],
    ["the place of only", "Only guests can use the pool.", "Guests can only use the pool."],
    ["the place of only again", "Only children can use the small pool.", "Children can only use the small pool."],
    ["the place of only, when a whole part moved", "Parking for guests only.", "Only parking for guests."],
    ["the place of just", "Parking for guests just.", "Just parking for guests."],
    ["the place of solely", "Parking is for guests solely.", "Solely parking is for guests."],
    ["what not refers to", "Cats, not dogs, are allowed.", "Dogs are allowed, cats not."],
    ["what not refers to, the other way", "Dogs are allowed, cats not.", "Cats, not dogs, are allowed."],
    ["the place of exclusively", "Parking is exclusively for guests.", "For guests parking is exclusively."],
    ["the place of or", "Cats or dogs need a permit.", "Dogs need a permit cats or."],
    ["what the day refers to", "On Mondays the pool is closed and the gym closes at 8 PM.", "The pool is closed and the gym closes at 8 PM on Mondays."],
    ["what the time refers to", "No visitors, and no music after 10 PM.", "After 10 PM, no visitors and no music."],
    ["the number of visitors", "A guest can invite a visitor.", "A guest can invite visitors."],
    ["two words that swap", "Keep the door locked and the window open.", "Keep the door open and the window locked."],
    ["two bins that swap", "Glass goes in the blue bin and paper in the green bin.", "Paper goes in the blue bin and glass in the green bin."],
    ["the order of two times", "Quiet hours are 10:00 PM to 8:00 AM.", "Quiet hours are 8:00 AM to 10:00 PM."],
  ])("is red when %s changed", (_name, before, after) => {
    expect(lightOf(rule(before, after))).toBe("red");
  });

  it("is red when the rule is new, was removed or is now in another section", () => {
    expect(lightOf({ section: "Pool", after: "No glass." })).toBe("red");
    expect(lightOf({ section: "Pool", before: "No glass." })).toBe("red");
    expect(lightOf({ section: "Roof", previousSection: "Pool", before: "No glass.", after: "No glass." })).toBe("red");
  });
});

describe("judgeChanges", () => {
  const green = rule("Please lock the gate.", "Lock the gate.");
  const yellow = rule("The pool closes at 8 PM.", "At 8 PM the pool closes.");
  const red = rule("A spot costs $18.", "A spot costs $20.");
  const answer = (...verdicts: boolean[]) => JSON.stringify({ answers: verdicts.map((sameMeaning, index) => ({ id: index + 1, sameMeaning })) });
  const realOnes = async (llm: LlmClient | undefined, ...changes: RuleChange[]) =>
    (await judgeChanges(changes, llm, 1000)).changes.map(({ light, isReal }) => `${light} ${isReal}`);

  it("asks the LLM only about the yellow ones, and keeps the order", async () => {
    const prompts: string[] = [];
    const llm: LlmClient = {
      ...countingLlm("").llm,
      complete: async ({ user }) => {
        prompts.push(user);
        return { text: answer(true, false), tokensIn: 1, tokensOut: 1 };
      },
    };
    expect(await realOnes(llm, red, yellow, green, { ...yellow })).toEqual(["red true", "yellow false", "green false", "yellow true"]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("The pool closes at 8 PM.");
    expect(prompts[0]).not.toContain("$18");
    expect(prompts[0]).not.toContain("gate");
  });

  it("does not use the LLM when nothing is yellow", async () => {
    const { llm, calls } = countingLlm("");
    expect(await judgeChanges([red, green], llm, 1000)).toMatchObject({ judged: true });
    expect(await judgeChanges([], llm, 1000)).toEqual({ judged: true, changes: [] });
    expect(calls()).toBe(0);
  });

  it.each([
    ["is not JSON", "sorry"],
    ["does not answer every change", JSON.stringify({ answers: [] })],
    ["has two answers for one change", JSON.stringify({ answers: [{ id: 1, sameMeaning: false }, { id: 1, sameMeaning: true }] })],
    ["has another shape", JSON.stringify({ answers: [{ id: 1, sameMeaning: "yes" }] })],
  ])("takes the yellow ones as real when the answer %s", async (_name, text) => {
    const { llm } = countingLlm(text);
    expect(await realOnes(llm, yellow, green)).toEqual(["yellow true", "green false"]);
    expect(await judgeChanges([yellow], llm, 1000)).toMatchObject({ judged: false });
  });

  it("does the same without an LLM, and when the call fails", async () => {
    const failing: LlmClient = { ...countingLlm("").llm, complete: async () => Promise.reject(new LlmError("rate_limit")) };
    for (const llm of [undefined, failing]) expect(await realOnes(llm, yellow, green, red)).toEqual(["yellow true", "green false", "red true"]);
  });
});

describe("whyNotAffected", () => {
  const today = "2027-01-10";
  const stay = { arrival: "2027-01-12", departure: "2027-01-15", hasVehicle: false, hasPets: false };
  const inside = { ...stay, arrival: "2027-01-08" };
  const change = (section: string, extra: Partial<JudgedChange> = {}): JudgedChange => ({ section, after: "New.", light: "red", isReal: true, ...extra });

  it("tells nobody when only the wording changed", () => {
    expect(whyNotAffected(change("Pool", { light: "green", isReal: false }), stay, today)).toMatch(/wording/);
  });

  it.each([
    ["Parking", "hasVehicle"],
    ["Cars and garage", "hasVehicle"],
    ["Pets", "hasPets"],
  ] as const)("tells about the section %s unless the booking says that there is none", (section, fact) => {
    expect(whyNotAffected(change(section), stay, today)).toMatch(/only for guests with/);
    expect(whyNotAffected(change(section), { ...stay, [fact]: true }, today)).toBeUndefined();
    expect(whyNotAffected(change(section), { ...stay, [fact]: null }, today)).toBeUndefined();
  });

  it.each([
    ["a section about more things", change("Smoking and pets", { after: "Pets are not allowed." })],
    ["a rule that names a car in another section", change("Waste", { after: "Bags go to the shed by the parking lot." })],
    ["a rule that leaves the section", change("Pool", { previousSection: "Parking" })],
    ["a rule that enters the section", change("Parking", { previousSection: "Pool" })],
  ])("tells everyone about %s", (_name, everyone) => {
    expect(whyNotAffected(everyone, stay, today)).toBeUndefined();
  });

  const checkIn = change("Check-in and check-out", { before: "Check-in opens at 3 PM.", after: "Check-in opens at 4 PM." });

  it("tells about the check-in until one day after the arrival, because of the time zones", () => {
    expect(whyNotAffected(checkIn, stay, today)).toBeUndefined();
    expect(whyNotAffected(checkIn, { ...stay, arrival: "2027-01-09" }, today)).toBeUndefined();
    expect(whyNotAffected(checkIn, inside, today)).toMatch(/already arrived/);
    const early = change("Arrival", { before: "Early check-in is free.", after: "Early check-in costs $20." });
    expect(whyNotAffected(early, inside, today)).toMatch(/already arrived/);
    const late = change("Arrival", { after: "Late check-in costs $20." });
    expect(whyNotAffected(late, inside, today)).toMatch(/already arrived/);
    expect(whyNotAffected({ ...checkIn, previousSection: "Gym" }, inside, today)).toBeUndefined();
  });

  it.each([
    ["Arrival", "Check-out is at 9:00 AM."],
    ["Arrival", "You get two keys at check-in."],
    ["Arrival", "Visitors must show the same ID as at check-in."],
    ["Arrival", "Keep the door closed."],
    ["Arrival", "If you arrive before that, leave your bags with the concierge, who is on site from 7:00 AM to 8:00 PM."],
    ["Check-in and check-out", "Your door code changes every Monday and the new one arrives by SMS."],
    ["Arrival", "Check-in includes a $250 deposit."],
    ["Arrival", "Check-in opens at 4 PM; the building door is locked at 11 PM."],
    ["Arrival", "Check-in is at 4 PM and your code changes every day."],
    ["Arrival", "Check-in is at 4 PM, and quiet hours start at 9 PM."],
    ["Arrival", "Check-in covers damages."],
    ["Arrival", "Check-in gives you two keys."],
    ["Arrival", "Check-in is also for visitors."],
    ["Arrival", "Check-in includes animals."],
    ["Arrival", "Check-in and check-out are at the front desk."],
    ["Arrival", "Check-in cars at the gate."],
    ["Kitchen and laundry", "The laundry takes coins; the concierge explains it at check-in."],
  ])("tells a guest who is inside about a rule of %s that still matters: %s", (section, after) => {
    expect(whyNotAffected(change(section, { after }), inside, today)).toBeUndefined();
    expect(whyNotAffected(change(section, { before: after, after: "Check-in opens at 4 PM." }), inside, today)).toBeUndefined();
  });
});

describe("updateText", () => {
  it("quotes the exact rules, new, changed and removed", () => {
    const text = updateText("Harbor Lofts", [
      { section: "Parking", before: "A spot costs $18.", after: "A spot costs $20." },
      { section: "Pool", after: "No glass." },
      { section: "Trash", before: "Use the chute." },
      { section: "Gym", previousSection: "Roof", before: "Closed.", after: "Closed." },
    ]);
    expect(text).toBe(
      [
        "The house rules of Harbor Lofts changed since our last message. These changes affect your stay:",
        '- Parking: A spot costs $20. (Before: "A spot costs $18.")',
        "- Pool: No glass. (New rule)",
        '- Trash: this rule no longer applies: "Use the chute."',
        '- Gym: Closed. (Before, in "Roof": "Closed.")',
      ].join("\n"),
    );
  });
});
