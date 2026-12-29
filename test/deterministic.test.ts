import { describe, expect, it } from "vitest";
import { deterministicQuestions } from "../src/quiz/deterministic.ts";
import { validateLlmOutput } from "../src/quiz/validate.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

const correctOption = (question: { options: string[]; correct: number[] }) =>
  question.options[question.correct[0] ?? -1];

const validate = (markdown: string) =>
  validateLlmOutput(JSON.stringify({ questions: deterministicQuestions(markdown) }), markdown);

describe("deterministicQuestions", () => {
  it("turns a bold value into a question with the sentence blanked out", () => {
    const [first] = deterministicQuestions(harborLofts);

    expect(first).toMatchObject({
      text: 'Complete the rule: "Check-in opens at ____."',
      kind: "single",
      section: "Check-in and check-out",
      quote: "Check-in opens at 4:00 PM.",
    });
    expect(first && correctOption(first)).toBe("4:00 PM");
  });

  it("takes the wrong options from values of the same type in the same file", () => {
    const questions = deterministicQuestions(harborLofts);
    const deposit = questions.find((question) => correctOption(question) === "$300");

    expect(deposit?.options).toHaveLength(4);
    expect(deposit?.options.every((option) => option.startsWith("$"))).toBe(true);
  });

  it("asks only one question about a sentence with two values, so that none shows the answer of another", () => {
    const answers = deterministicQuestions(pineCourt)
      .filter((question) => question.quote.startsWith("On Friday"))
      .map((question) => [correctOption(question), question.text]);

    expect(answers).toEqual([
      ["1:00 PM", 'Complete the rule: "On Friday and Saturday it can be booked until ____ for $50, subject to the next arrival."'],
    ]);
  });

  it("uses the second value of a sentence when the first one has no wrong options", () => {
    const dogs = deterministicQuestions(pineCourt).filter((question) => question.quote.startsWith("Dogs up to"));
    expect(dogs.map(correctOption)).toEqual(["$30 per stay"]);
  });

  it("does not always put the correct option in the same place", () => {
    const places = new Set(deterministicQuestions(harborLofts).map((question) => question.correct[0]));
    expect(places.size).toBe(4);
  });

  describe("with other rules files", () => {
    const optionsFor = (rules: string[], answer: string) =>
      deterministicQuestions(`## Rules\n\n- ${rules.join("\n- ")}`).find((question) => correctOption(question) === answer)?.options;

    it("ignores bold words without a number, such as labels and emphasis", () => {
      const rules = ["Smoking is **not allowed**.", "Pets are **forbidden**.", "Parties are **prohibited**.", "**Note:** drones are **never allowed**."];
      expect(deterministicQuestions(`## Rules\n\n- ${rules.join("\n- ")}`)).toEqual([]);
    });

    it("ignores a sentence that is all in bold", () => {
      const rules = ["**Pay $5 at the desk.**", "Towels cost **$6**.", "Keys cost **$7**.", "Bikes cost **$8**.", "Beds cost **$9**."];
      expect(optionsFor(rules, "Pay $5 at the desk.")).toBeUndefined();
      expect(optionsFor(rules, "$6")).toHaveLength(4);
    });

    it("does not offer the correct amount in other words as a wrong option", () => {
      const rules = ["Parking costs **$18**.", "A bike costs **$18 each**.", "Towels cost **$6**.", "Keys cost **$7**.", "Beds cost **$9**."];
      expect(optionsFor(rules, "$18")).not.toContain("$18 each");
    });

    it("knows 24-hour times and amounts with the symbol at the end", () => {
      const times = ["Quiet hours start at **22:00**.", "Check-in is at **15:00**.", "The gym closes at **21:00**.", "Check-out is at **11:00**."];
      const amounts = ["Late check-out costs **50 €**.", "Keys cost **20 €**.", "Parking costs **15 €**.", "Smoking costs **300 €**."];
      const rules = [...times, ...amounts];

      expect(optionsFor(rules, "22:00")?.every((option) => option.includes(":"))).toBe(true);
      expect(optionsFor(rules, "50 €")?.every((option) => option.includes("€"))).toBe(true);
    });

    it("stays fast with thousands of bold values", () => {
      const markdown = `## Fees\n\n${Array.from({ length: 4000 }, (_, index) => `- Item ${index} costs **$${index}** per stay.`).join("\n")}`;
      const start = performance.now();
      deterministicQuestions(markdown);
      deterministicQuestions(`## Fees\n\n${"*".repeat(200_000)}`);
      expect(performance.now() - start).toBeLessThan(2000);
    });
  });

  it("gives the same questions every time", () => {
    expect(deterministicQuestions(pineCourt)).toEqual(deterministicQuestions(pineCourt));
  });

  it.each([
    { building: "Harbor Lofts", markdown: harborLofts },
    { building: "Pine Court", markdown: pineCourt },
  ])("gives enough valid questions for a bank of $building", ({ markdown }) => {
    const { accepted, rejected } = validate(markdown);

    expect(rejected).toEqual([]);
    expect(accepted.length).toBeGreaterThanOrEqual(11);
    expect(accepted.filter((question) => !question.isCritical).length).toBeGreaterThanOrEqual(8);
  });

  it.each(["", "## Rules\n\n- No bold values here.", "## Rules\n\n- Only **one** value."])(
    "returns no questions when there are not enough values: %j",
    (markdown) => {
      expect(deterministicQuestions(markdown)).toEqual([]);
    },
  );
});
