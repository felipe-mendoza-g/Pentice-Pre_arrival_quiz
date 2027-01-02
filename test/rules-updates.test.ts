import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import type { LlmClient } from "../src/llm/client.ts";
import { buildTestApp, HARBOR, OPS, PINE } from "./helpers/app.ts";
import { countingLlm, openTestDb, rulesFrom } from "./helpers/db.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

// The rules that the building publishes each week. Changing them is what the building does.
let published: string;
let db: Db;
let app: ReturnType<typeof buildTestApp>;
let judgeCalls: number;
let judgeAnswer: () => string;

const sameMeaning = (value: boolean) => JSON.stringify({ answers: [{ id: 1, sameMeaning: value }] });

beforeEach(async () => {
  // With a section only about pets, as in Pine Court.
  published = harborLofts.replace("- Pets are", "\n## Pets\n\n- Pets are");
  judgeCalls = 0;
  judgeAnswer = () => sameMeaning(true);
  db = await openTestDb();
  const quizzes = countingLlm("").llm;
  const llm: LlmClient = {
    ...quizzes,
    complete: async (prompt, signal) => {
      if (!prompt.user.includes("sameMeaning")) return quizzes.complete(prompt, signal);
      judgeCalls++;
      return { text: judgeAnswer(), tokensIn: 1, tokensOut: 1 };
    },
  };
  app = buildTestApp(db, { llm, fetchRules: async (url) => rulesFrom(url.includes(PINE) ? pineCourt : published, "", url) });
});
afterEach(async () => {
  await app.close();
  await db.close();
});

const post = (url: string, payload: object = {}) => app.inject({ method: "POST", url, headers: OPS, payload });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const publish = async (building = HARBOR): Promise<string> => (await post("/quizzes", { building })).json().quizId;

async function changeRule(before: string, after: string): Promise<void> {
  if (!published.includes(before)) throw new Error(`The rules do not have: ${before}`);
  published = published.replace(before, after);
  await publish();
}

interface GuestCheck {
  stayId: string;
  reservationCode: string;
  rulesVersion: string;
  text: string | null;
  changes: { section: string; reason: string | null }[];
}

async function tell(reservationCode: string, facts: object = {}, quizId?: string): Promise<string> {
  const body = { quizId: quizId ?? (await publish()), reservationCode, arrival: day(3), departure: day(6), ...facts };
  const response = await post("/stays", body);
  expect(response.statusCode).toBe(200);
  return response.json().stayId;
}
const check = async (building = HARBOR) => (await post("/rules-updates", { building })).json() as { judged: boolean; guests: GuestCheck[] };
const whoGetsUpdate = async () => (await check()).guests.filter(({ text }) => text).map(({ reservationCode }) => reservationCode);
const confirm = ({ stayId, rulesVersion }: GuestCheck) => post(`/stays/${stayId}/told`, { rulesVersion });

describe("who gets an update", () => {
  it("tells only the guests whose stay the change affects, with the exact rule", async () => {
    await tell("CAR", { hasVehicle: true });
    await tell("NO-CAR", { hasVehicle: false });
    await tell("UNKNOWN");
    await tell("GONE", { arrival: day(-5), departure: day(-1), hasVehicle: true });
    await changeRule("**$18 per night**", "**$20 per night**");
    const { guests, judged } = await check();
    expect(judged).toBe(true);
    expect(guests.map(({ reservationCode }) => reservationCode)).toEqual(["CAR", "NO-CAR", "UNKNOWN"]);
    const [car, noCar, unknown] = guests;
    expect(car?.text).toContain("costs $20 per night");
    expect(unknown?.text).toBe(car?.text);
    expect(noCar).toMatchObject({ text: null, changes: [{ section: "Parking", reason: "It is only for guests with a vehicle" }] });
  });

  it("tells nobody when the rules only change their wording, format or order", async () => {
    await tell("A");
    await changeRule("Do not use the elevator during a fire alarm.", "During a fire alarm, do not use the elevator.");
    await changeRule("**11:00 AM**", "11 a.m.");
    expect(await whoGetsUpdate()).toEqual([]);
  });

  it("does not tell about check-in to a guest who is already inside", async () => {
    await tell("INSIDE", { arrival: day(-3), departure: day(2) });
    await tell("COMING");
    await changeRule("**4:00 PM**", "**5:00 PM**");
    expect(await whoGetsUpdate()).toEqual(["COMING"]);
  });

  it("tells a guest who leaves today, and one whose booking is extended", async () => {
    const quizId = await publish();
    await tell("TODAY", { arrival: day(-2), departure: day(0) });
    await tell("EXTENDED", { arrival: day(-4), departure: day(-1) });
    await changeRule("**$300**", "**$400**");
    expect(await whoGetsUpdate()).toEqual(["TODAY"]);
    await tell("EXTENDED", { arrival: day(-4), departure: day(3) }, quizId);
    expect(await whoGetsUpdate()).toEqual(["TODAY", "EXTENDED"]);
  });

  it("tells about a notice above the first section", async () => {
    await tell("A");
    await changeRule("Reading them takes", "The elevator is closed until March 1. Reading them takes");
    expect(await whoGetsUpdate()).toEqual(["A"]);
  });

  it("lists nobody when the rules are the same", async () => {
    await tell("A");
    expect((await check()).guests).toEqual([]);
  });

  it("does not mix the guests of two buildings", async () => {
    await tell("A");
    await tell("P", {}, await publish(PINE));
    await changeRule("**$300**", "**$400**");
    expect((await check(PINE)).guests).toEqual([]);
    expect(await whoGetsUpdate()).toEqual(["A"]);
  });
});

describe("several weeks", () => {
  it("compares with what each guest was told, not with last week", async () => {
    await tell("FIRST");
    await changeRule("**$300**", "**$400**");
    await tell("SECOND");
    await changeRule("**$25** each", "**$30** each");

    const { guests } = await check();
    const sections = Object.fromEntries(guests.map(({ reservationCode, changes }) => [reservationCode, changes.map(({ section }) => section)]));
    expect(sections).toEqual({ FIRST: ["Smoking and pets", "Deposits and damages"], SECOND: ["Deposits and damages"] });
  });

  it("repeats the update until it is confirmed, and never after that", async () => {
    await tell("A");
    await changeRule("**$300**", "**$400**");
    const [first] = (await check()).guests;
    expect(await whoGetsUpdate()).toEqual(["A"]);
    if (!first) throw new Error("There should be an update");
    expect((await confirm(first)).statusCode).toBe(204);
    expect((await confirm(first)).statusCode).toBe(204);
    expect((await check()).guests).toEqual([]);
  });

  it("tells nothing when the rule goes back before the guest was told", async () => {
    await tell("A");
    await changeRule("**$300**", "**$400**");
    await changeRule("**$400**", "**$300**");
    expect((await check()).guests).toEqual([]);
  });

  it("confirms the version that was sent, not a newer one", async () => {
    await tell("A");
    await changeRule("**$300**", "**$400**");
    const [first] = (await check()).guests;
    await changeRule("**$25** each", "**$30** each");
    if (first) await confirm(first);
    expect((await check()).guests[0]?.changes.map(({ section }) => section)).toEqual(["Deposits and damages"]);
  });

  it("tells about an earlier change when the booking changes later", async () => {
    await tell("A", { hasPets: false });
    const oldQuiz = await publish();
    await changeRule("Pets are not allowed, except", "Pets are not allowed in January, except");
    expect(await whoGetsUpdate()).toEqual([]);
    // The same reservation again: the booking changes, but not the rules that the guest was told.
    await tell("a", { hasPets: true });
    expect(await whoGetsUpdate()).toEqual(["a"]);
    await tell("A", { hasPets: true }, oldQuiz);
    expect(await whoGetsUpdate()).toEqual(["A"]);
  });
});

describe("a booking that changes after an update", () => {
  const pets = "Pets are not allowed, except";

  it.each([
    ["hasPets", pets, "Pets are not allowed in January, except"],
    ["hasVehicle", "**2.0 m**", "**1.9 m**"],
  ])("tells the change that %s had ruled out, although another one was confirmed", async (fact, before, after) => {
    await tell("A", { [fact]: false });
    await changeRule("**$300**", "**$400**");
    await changeRule(before, after);
    const [first] = (await check()).guests;
    if (first) await confirm(first);
    expect(await whoGetsUpdate()).toEqual([]);
    await tell("A", { [fact]: true });
    const [again] = (await check()).guests;
    expect(again?.text).toContain(after.replaceAll("**", ""));
  });

  it("tells the check-in change that the date had ruled out, when the arrival is postponed", async () => {
    await tell("A", { arrival: day(-3) });
    await changeRule("**$300**", "**$400**");
    await changeRule("**4:00 PM**", "**5:00 PM**");
    const [first] = (await check()).guests;
    expect(first?.text).not.toContain("5:00 PM");
    if (first) await confirm(first);
    await tell("A", { arrival: day(2) });
    expect((await check()).guests[0]?.text).toContain("5:00 PM");
  });

  it("repeats nothing when the arrival is corrected and the guest is still inside", async () => {
    await tell("A", { arrival: day(-5) });
    await changeRule("**$300**", "**$400**");
    const [first] = (await check()).guests;
    if (first) await confirm(first);
    await tell("A", { arrival: day(-3) });
    expect((await check()).guests).toEqual([]);
  });

  it("repeats nothing when only the dates change", async () => {
    await tell("A", { hasPets: false });
    await changeRule("**$300**", "**$400**");
    const [first] = (await check()).guests;
    if (first) await confirm(first);
    await tell("A", { hasPets: false, arrival: day(4) });
    expect((await check()).guests).toEqual([]);
  });
});

describe("the LLM", () => {
  const moveClause = () => changeRule("Do not use the elevator during a fire alarm.", "During a fire alarm, do not use the elevator.");

  it("is not asked when the code can decide", async () => {
    await tell("A");
    await changeRule("**$300**", "**$400**");
    expect(await check()).toMatchObject({ judged: true, guests: [{ changes: [{ light: "red" }] }] });
    expect(judgeCalls).toBe(0);
  });

  it("decides if a part that moved is a change", async () => {
    await tell("A");
    await moveClause();
    judgeAnswer = () => sameMeaning(false);
    expect(await check()).toMatchObject({ guests: [{ text: expect.stringContaining("During a fire alarm"), changes: [{ light: "yellow" }] }] });
  });

  it("is asked once for each pair of versions, whatever the number of guests and checks", async () => {
    for (const code of ["A", "B", "C"]) await tell(code);
    await moveClause();
    await check();
    await check();
    expect(judgeCalls).toBe(1);
  });

  it("gives one decision when two checks run at once and it answers something different", async () => {
    await tell("A");
    await moveClause();
    judgeAnswer = () => sameMeaning(judgeCalls === 1);
    const [one, two] = await Promise.all([check(), check()]);
    expect(two.guests).toEqual(one.guests);
  });

  it("is asked again after an answer that could not be used", async () => {
    await tell("A");
    await moveClause();
    judgeAnswer = () => "sorry";
    expect(await check()).toMatchObject({ judged: false, guests: [{ text: expect.stringContaining("During a fire alarm") }] });
    judgeAnswer = () => sameMeaning(true);
    expect(await check()).toMatchObject({ judged: true, guests: [{ text: null }] });
  });
});

describe("requests", () => {
  it("needs the operations key", async () => {
    for (const url of ["/stays", "/rules-updates", `/stays/${crypto.randomUUID()}/told`]) {
      expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(401);
    }
  });

  it("rejects dates that do not exist or are in the wrong order", async () => {
    const quizId = await publish();
    const stay = { quizId, reservationCode: "A", arrival: "2027-01-10", departure: "2027-01-12" };
    expect((await post("/stays", { ...stay, arrival: "2027-02-30" })).statusCode).toBe(400);
    expect((await post("/stays", { ...stay, arrival: "0000-01-01" })).statusCode).toBe(400);
    expect((await post("/stays", { ...stay, departure: "2027-01-09" })).statusCode).toBe(400);
  });

  it("answers 404 for a quiz or a stay that does not exist, and for the rules of another building", async () => {
    const missing = crypto.randomUUID();
    const dates = { arrival: day(1), departure: day(2) };
    expect((await post("/stays", { quizId: missing, reservationCode: "A", ...dates })).statusCode).toBe(404);
    const stayId = await tell("A");
    await tell("P", {}, await publish(PINE));
    const [pine] = await db.query<{ id: string }>("select id from sources where building = $1", [PINE]);
    expect((await post(`/stays/${stayId}/told`, { rulesVersion: pine?.id })).statusCode).toBe(404);
    expect((await post(`/stays/${missing}/told`, { rulesVersion: pine?.id })).statusCode).toBe(404);
  });
});
