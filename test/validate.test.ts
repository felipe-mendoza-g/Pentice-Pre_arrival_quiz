import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DraftQuestion } from "../src/quiz/schema.ts";
import { normalizeText } from "../src/quiz/text.ts";
import { validateLlmOutput, validateQuestion } from "../src/quiz/validate.ts";
import { harborLofts, pineCourt, ruleSentences } from "./helpers/house-rules.ts";

const validQuestion: DraftQuestion = {
  text: "When do quiet hours start?",
  kind: "single",
  section: "Noise",
  quote: "Quiet hours are 10:00 PM to 8:00 AM every day.",
  options: ["10:00 PM", "At sunset", "11:00 PM", "7:00 PM"],
  correct: [0],
};

const validMultiQuestion: DraftQuestion = {
  text: "Which of these are not allowed on a balcony?",
  kind: "multi",
  section: "Smoking and pets",
  quote: "Smoking and vaping are not allowed anywhere in the building, including balconies.",
  options: ["Smoking", "Reading", "Vaping", "Having breakfast"],
  correct: [0, 2],
};

/** "accepted", or the reason why the question was rejected. */
function verdict(candidate: unknown, markdown = harborLofts, accepted: DraftQuestion[] = []): string {
  const result = validateQuestion(candidate, markdown, accepted);
  return result.ok ? "accepted" : result.reason;
}

/** Verdict for a rules file with one rule and a question with one correct option. */
function verdictForRule(rule: string, quote: string, correctOption: string): string {
  const question = {
    text: "What does the rule say?",
    kind: "single",
    section: "Rules",
    quote,
    options: [correctOption, "Nothing", "Ask a neighbor", "It depends"],
    correct: [0],
  };
  return verdict(question, `## Rules\n\n- ${rule}\n`);
}

const verdictForNumbers = (quote: string, correctOption: string) => verdictForRule(quote, quote, correctOption);

function summarize(raw: string, inBank: DraftQuestion[] = []) {
  const { accepted, rejected } = validateLlmOutput(raw, harborLofts, inBank);
  return {
    accepted: accepted.map((question) => question.text),
    reasons: rejected.map((rejection) => rejection.reason),
  };
}

function readFixture(fileName: string): string {
  return readFileSync(new URL(`./fixtures/${fileName}`, import.meta.url), "utf8");
}

describe("normalizeText", () => {
  it.each([
    ["letter case", "Quiet Hours", "quiet hours"],
    ["bullets", "- Quiet hours\n- No parties", "quiet hours no parties"],
    ["bold and backticks", "**8 parking** `spots`", "8 parking spots"],
    ["spaces and line breaks", "must be  booked\n  in\tadvance", "must be booked in advance"],
    ["curly quotes", "\u201Cowner\u2019s\u201D", "\"owner's\""],
    ["long dashes", "9\u201310 \u2014 daily", "9-10 - daily"],
    ["a hyphen that is not a bullet", "check-in - daily", "check-in - daily"],
  ])("handles %s", (_case, text, expected) => {
    expect(normalizeText(text)).toBe(expected);
  });

  it("stays fast with a file full of blank lines", () => {
    const start = performance.now();
    normalizeText("\n".repeat(100_000));
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    { building: "Harbor Lofts", markdown: harborLofts },
    { building: "Pine Court", markdown: pineCourt },
  ])("lets every sentence of $building be found in its own file", ({ markdown }) => {
    const normalizedRules = normalizeText(markdown);
    const sentences = ruleSentences(markdown);

    const notFound = sentences.filter((sentence) => !normalizedRules.includes(normalizeText(sentence)));

    expect(sentences.length).toBeGreaterThan(30);
    expect(notFound).toEqual([]);
  });
});

describe("validateQuestion", () => {
  it.each([validQuestion, validMultiQuestion])("accepts a valid $kind question", (question) => {
    expect(verdict(question)).toBe("accepted");
  });

  it("returns an accepted question with its original text", () => {
    const question = {
      ...validQuestion,
      text: "When do **Quiet Hours**  start?",
      quote: "- Quiet hours are **10:00 PM to 8:00 AM** every day.",
    };

    expect(validateQuestion(question, harborLofts)).toEqual({
      ok: true,
      question: { ...question, isCritical: false },
    });
  });

  describe("shape", () => {
    it.each([null, undefined, 7, "", "text", [], {}, { text: {}, options: 4, correct: "0" }])(
      "rejects %j without throwing",
      (candidate) => {
        expect(verdict(candidate)).toBe("invalid_shape");
      },
    );

    it.each([
      ["an unknown kind", { kind: "boolean" }],
      ["three options", { options: ["10:00 PM", "9:00 PM", "11:00 PM"] }],
      ["five options", { options: ["10:00 PM", "9:00 PM", "11:00 PM", "7:00 PM", "6:00 PM"] }],
      ["options that are not text", { options: [10, 9, 11, 7] }],
      ["an index above 3", { correct: [4] }],
      ["a negative index", { correct: [-1] }],
      ["an index that is not an integer", { correct: [0.5] }],
      ["blank text", { text: "  " }],
      ["a blank section", { section: "  " }],
      ["a blank quote", { quote: "  " }],
      ["a blank option", { options: ["10:00 PM", "9:00 PM", "11:00 PM", "  "] }],
    ])("rejects %s", (_case, change) => {
      expect(verdict({ ...validQuestion, ...change })).toBe("invalid_shape");
    });

    it("rejects a repeated index", () => {
      expect(verdict({ ...validMultiQuestion, correct: [0, 0] })).toBe("invalid_shape");
    });
  });

  it.each([
    { question: validQuestion, correct: [] },
    { question: validQuestion, correct: [0, 1] },
    { question: validMultiQuestion, correct: [0] },
    { question: validMultiQuestion, correct: [0, 1, 2] },
  ])("rejects a $question.kind question with correct = $correct", ({ question, correct }) => {
    expect(verdict({ ...question, correct })).toBe("wrong_correct_count");
  });

  it.each([
    ["the same text", ["10:00 PM", "At **nine**", "at  nine", "7:00 PM"]],
    ["the same time", ["10:00 PM", "10 PM", "11:00 PM", "7:00 PM"]],
    ["the same time with a zero", ["10:00 PM", "7:00 AM", "07:00 AM", "7:00 PM"]],
    ["the same time in 24 hours", ["10:00 PM", "22:00", "11:00 PM", "7:00 PM"]],
    ["the same amount", ["10:00 PM", "$2.50", "2.5", "7:00 PM"]],
    ["the same number in words", ["10:00 PM", "Two hours later", "2 hours later.", "7:00 PM"]],
  ])("rejects options with %s", (_case, options) => {
    expect(verdict({ ...validQuestion, options })).toBe("repeated_options");
  });

  it("accepts options with the same number and different words", () => {
    const options = ["10:00 PM", "10:00 AM", "After 10:00 PM", "10 minutes later"];
    expect(verdict({ ...validQuestion, options })).toBe("accepted");
  });

  it("does not take a percentage and an amount as the same value", () => {
    expect(verdict({ ...validQuestion, options: ["10:00 PM", "$25", "25%", "11:00 PM"] })).toBe("accepted");
    expect(verdict({ ...validQuestion, options: ["10:00 PM", "25 percent", "25 %", "11:00 PM"] })).toBe("repeated_options");
  });

  // The options are shown in another order, so these would point to the wrong ones.
  it.each([
    "Both A and B", "A and C", "A, B and C", "A & B", "Neither A nor B.", "Only (A) and (B)", "Both A and B are correct",
    "Option A", "The same as option B", "Options 1 and 2",
    "All of the above", "None of the above.", "All the above", "Any of these", "None of these", "Both of them",
    "None of the other options", "All of the answers", "The options above", "None of these are allowed",
    "Only A", "A only", "A and B only", "A and/or B", "Same as A", "Both 1 and 2", "Options A, B and C",
    "Both are correct", "All are correct.", "All apply", "Two of the above", "The first two options",
    "None of the listed options", "All of the previous", "Every option above",
  ])("rejects the option %j, which refers to other options", (option) => {
    const options = ["10:00 PM", "At sunset", "11:00 PM", option];
    expect(verdict({ ...validQuestion, options })).toBe("refers_to_options");
  });

  it.each([
    "Both visitors and guests", "All of the guests", "None of the other guests", "Any of the two front doors",
    "Answer a call from the front desk", "The apartment above", "Level B1", "Building A and the garage", "A call and a text", "C",
    "Both of them on the kitchen counter", "Any of those staying overnight", "None of these areas", "1 or 2", "Only 2",
    "None above the second floor", "Both are allowed", "Answer 2 questions", "None",
  ])("accepts the option %j, which does not", (option) => {
    const options = ["10:00 PM", "At sunset", "11:00 PM", option];
    expect(verdict({ ...validQuestion, options })).toBe("accepted");
  });

  describe("quote", () => {
    const petsQuestion = {
      text: "Can you bring your cat?",
      kind: "single",
      section: "Smoking and pets",
      quote: "Pets are not allowed",
      options: ["No", "Yes", "Only at night", "Only on the terrace"],
      correct: [0],
    };

    it("needs at least 20 characters", () => {
      expect(petsQuestion.quote).toHaveLength(20);
      expect(verdict(petsQuestion)).toBe("accepted");
      expect(verdict({ ...petsQuestion, quote: petsQuestion.quote.slice(0, 19) })).toBe("quote_too_short");
    });

    it("is found when the file has it in bold and broken over two lines", () => {
      const question = {
        text: "How much does a parking spot cost?",
        kind: "single",
        section: "Parking",
        quote: "A spot must be booked in advance and costs $18 per night; it is not included in the reservation.",
        options: ["$18 per night", "$12 per night", "$25 per night", "It is free"],
        correct: [0],
      };

      expect(harborLofts).not.toContain(question.quote);
      expect(verdict(question)).toBe("accepted");
    });

    const parkingQuestion = {
      text: "How much does a parking spot cost?",
      kind: "single",
      section: "Parking",
      quote: "A spot must be booked in advance and costs $18 per night",
      options: ["$18 per night", "$12 per night", "$25 per night", "It is free"],
      correct: [0],
    };

    it.each([
      ["ends in a period where the file has more text", `${parkingQuestion.quote}.`],
      ["ends in dots", `${parkingQuestion.quote}...`],
      ["is wrapped in quotation marks", `"${parkingQuestion.quote};"`],
    ])("is found when it %s", (_case, quote) => {
      expect(verdict({ ...parkingQuestion, quote })).toBe("accepted");
    });

    it("cannot be a heading", () => {
      const quote = "Check-in and check-out";
      expect(verdict({ ...petsQuestion, section: quote, quote })).toBe("quote_not_found");
      expect(verdict({ ...petsQuestion, quote: `## ${quote}` })).toBe("quote_not_found");
    });

    it.each([
      ["a number", "or by the pool costs a $25", "$25"],
      ["a word", "Smoking is allowed only in the mark", "In a marked area"],
    ])("cannot cut %s in half", (_case, quote, correctOption) => {
      const options = [correctOption, "Yes", "Only at night", "Only on the terrace"];
      expect(verdict({ ...petsQuestion, section: "Smoking", quote, options }, pineCourt)).toBe("quote_not_found");
    });

    it("cannot cut the decimals of a number", () => {
      expect(verdictForRule("Laundry tokens cost $2.50 each.", "Laundry tokens cost $2", "$2")).toBe("quote_not_found");
    });

    it.each([
      ["has a changed word", "Pets are always allowed in the building."],
      ["comes from the other building", "Cats and other animals are not allowed."],
    ])("is rejected when it %s", (_case, quote) => {
      expect(verdict({ ...petsQuestion, quote })).toBe("quote_not_found");
    });
  });

  it.each(["Noise", "Parking", "Not a section"])("takes the section from the quote when the LLM says %j", (section) => {
    const result = validateQuestion({ ...validQuestion, section }, harborLofts);
    expect(result).toMatchObject({ ok: true, question: { section: "Noise" } });
  });

  it("rejects a quote from the introduction, which is not a rule", () => {
    const quote = "Reading them takes five minutes and saves you a phone call at midnight.";
    expect(verdict({ ...validQuestion, quote, options: ["Five", "Six", "Ten", "Two"] })).toBe("quote_not_found");
  });

  describe("numbers in correct options", () => {
    it.each([
      { quote: "Late check-out costs $40 per hour.", option: "40 dollars per hour" },
      { quote: "Vehicles taller than 2.0 m do not fit.", option: "Up to 2 m" },
      { quote: "Check-in opens at 4:00 PM every day.", option: "4 PM" },
      { quote: "Check-in opens at 4:00 PM every day.", option: "4:00 p.m." },
      { quote: "The gym closes at 9:00 PM every day.", option: "At 21:00" },
      { quote: "The code arrives two hours before check-in.", option: "2 hours before" },
      { quote: "The code arrives 2 hours before check-in.", option: "Two hours before" },
      { quote: "Glass and cardboard go to the blue bins.", option: "The blue bins on level B1" },
      { quote: "The deposit is $1,000 for each stay.", option: "$1000" },
      { quote: "Parties are not allowed in any unit.", option: "No one can have a party" },
      { quote: "Parties are not allowed in any unit.", option: "Someone must ask first" },
    ])("accepts '$option' for '$quote'", ({ quote, option }) => {
      expect(verdictForNumbers(quote, option)).toBe("accepted");
    });

    it.each([
      { quote: "Late check-out costs $40 per hour.", option: "$50 per hour" },
      { quote: "Late check-out costs $40 per hour.", option: "$4 per hour" },
      { quote: "Check-in opens at 4:00 PM every day.", option: "4:00 AM" },
      { quote: "Visitors are welcome between 9:00 AM and 10:00 PM.", option: "Until 9:00 PM" },
      { quote: "Quiet hours are 10:00 PM to 8:00 AM.", option: "10:00 PM to 9:00 AM" },
      { quote: "The code arrives two hours before check-in.", option: "Three hours before" },
      { quote: "The deposit is released within 7 days.", option: "Within fifteen days" },
      { quote: "A lost key card costs $25 each time.", option: "Twenty dollars" },
    ])("rejects '$option' for '$quote'", ({ quote, option }) => {
      expect(verdictForNumbers(quote, option)).toBe("number_not_in_quote");
    });

    it("checks every correct option of a multi question", () => {
      const options = ["Smoking", "Reading", "Vaping after 9:00 PM", "Having breakfast"];
      expect(verdict({ ...validMultiQuestion, options })).toBe("number_not_in_quote");
    });
  });

  describe("repeated questions", () => {
    const otherAnswer = { ...validQuestion, options: ["8:00 AM", "At noon", "7:00 AM", "9:00 AM"] };

    it("rejects the same text, compared after normalizing", () => {
      const repeated = { ...otherAnswer, text: "When do  QUIET hours start?" };
      expect(verdict(repeated, harborLofts, [validQuestion])).toBe("repeated_question");
    });

    it.each([
      ["the same answer in other words", ["6 PM", "7 PM", "9 PM", "10 PM"], 3],
      ["another answer, because one question would show the answer of the other", ["8:00 AM", "At noon", "7:00 AM", "9:00 AM"], 0],
    ])("rejects a second question about the same sentence with %s", (_case, options, correct) => {
      const question = {
        ...validQuestion,
        text: "What do the rules say about quiet hours?",
        quote: "Quiet hours are 10:00 PM to 8:00 AM",
        options,
        correct: [correct],
      };
      expect(verdict(question, harborLofts, [validQuestion])).toBe("repeated_question");
    });

    it("rejects a question when only one of its two sentences is already used", () => {
      const fee: DraftQuestion = {
        text: "How much is the cleaning fee for smoking?",
        kind: "single",
        section: "Smoking",
        quote: "The cleaning fee for smoking is $300.",
        options: ["$300", "$200", "$100", "$50"],
        correct: [0],
      };
      const both = {
        ...validMultiQuestion,
        quote: "Smoking and vaping are not allowed anywhere in the building, including balconies. The cleaning fee for smoking is $300.",
      };
      expect(verdict(both)).toBe("accepted");
      expect(verdict(fee, harborLofts, [both])).toBe("repeated_question");
      expect(verdict(both, harborLofts, [fee])).toBe("repeated_question");
    });

    it("rejects the second question about a sentence inside the same LLM answer", () => {
      const second = { ...validQuestion, text: "When do quiet hours end?", options: otherAnswer.options };
      const raw = JSON.stringify({ questions: [validQuestion, second] });
      const { accepted, rejected } = validateLlmOutput(raw, harborLofts);
      expect(accepted).toHaveLength(1);
      expect(rejected).toEqual([{ reason: "repeated_question", text: "When do quiet hours end?" }]);
    });

    it("accepts another rule with the same answer", () => {
      const question = {
        ...validQuestion,
        text: "When does the roof terrace close?",
        quote: "The roof terrace closes at 10:00 PM and has no lighting after that.",
      };
      expect(verdict(question, harborLofts, [validQuestion])).toBe("accepted");
    });
  });

  it("accepts a critical quote only in a single question", () => {
    const criticalQuestion = {
      text: "What must you avoid during a fire alarm?",
      kind: "single",
      section: "Emergencies",
      quote: "Do not use the elevator during a fire alarm.",
      options: ["Using the elevator", "Using the fire exits", "Leaving the unit", "Calling the front desk"],
      correct: [0],
    };

    expect(verdict(criticalQuestion)).toBe("accepted");
    expect(verdict({ ...criticalQuestion, kind: "multi", correct: [0, 1] })).toBe("critical_not_single");
  });

  it("accepts a consequence that is in the full sentence, even if the quote is only a part of it", () => {
    const question = {
      text: "What happens after two noise complaints?",
      kind: "single",
      section: "Noise",
      quote: "Two noise complaints in one stay",
      options: ["The stay ends without a refund", "Nothing", "A written warning", "A call from the desk"],
      correct: [0],
    };
    expect(verdict(question)).toBe("accepted");
  });

  it("rejects a correct answer with a consequence that the quoted rule does not say, as Groq wrote it", () => {
    const question = {
      text: "What is the consequence of parking in a resident's numbered space even for a minute?",
      kind: "single",
      section: "Parking",
      quote: "Do not park in a resident's numbered space even for a minute.",
      options: ["You will be fined $60", "Your car will be towed", "You will receive a warning", "No consequence"],
      correct: [1],
    };
    const check = validateQuestion(question, pineCourt);
    expect(check).toEqual({ ok: false, reason: "invented_consequence" });
    // The same words are fine in a wrong option.
    expect(validateQuestion({ ...question, options: ["Never", "Your car will be towed", "Yes", "On Mondays"], correct: [0] }, pineCourt).ok).toBe(true);
  });

  it.each([
    ["the start of a critical sentence", "Two noise complaints in one stay", true],
    ["a normal sentence next to a critical one", "Quiet hours are 10:00 PM to 8:00 AM every day.", false],
  ])("decides if a rule is critical from the full sentence: %s", (_case, quote, isCritical) => {
    const question = { ...validQuestion, quote, options: ["Yes", "No", "Never", "Always"] };
    expect(validateQuestion(question, harborLofts)).toMatchObject({ ok: true, question: { isCritical } });
  });

  it("does not end a sentence at p.m.", () => {
    const rule = "A visitor who stays past 10:00 p.m. must show an ID.";
    const question = { ...validQuestion, quote: "A visitor who stays past", options: ["Yes", "No", "Never", "Always"] };
    const result = validateQuestion(question, `## Visitors\n\n${rule} Ask for help.`);
    expect(result).toMatchObject({ ok: true, question: { isCritical: true } });
  });
});

describe("validateLlmOutput", () => {
  it("keeps the valid questions of a mixed answer and gives a reason for each of the others", () => {
    expect(summarize(readFixture("llm-mixed.json"))).toEqual({
      accepted: [
        "When do quiet hours start?",
        "Which of these are not allowed on a balcony?",
        "How much does a lost key card cost?",
      ],
      reasons: [
        "wrong_correct_count",
        "invalid_shape",
        "repeated_options",
        "quote_too_short",
        "quote_not_found",
        "number_not_in_quote",
        "critical_not_single",
        "repeated_question",
      ],
    });
  });

  it.each([
    ["an answer that was cut off", readFixture("llm-broken.txt")],
    ["plain text", "Sorry, I cannot help with that."],
    ["an empty answer", ""],
  ])("rejects %s as invalid_json", (_case, raw) => {
    expect(summarize(raw)).toEqual({ accepted: [], reasons: ["invalid_json"] });
  });

  it.each(["null", "7", "[]", "{}", '{"questions":"none"}'])(
    "rejects %s, which has no questions array, as invalid_shape",
    (raw) => {
      expect(summarize(raw)).toEqual({ accepted: [], reasons: ["invalid_shape"] });
    },
  );

  it("rejects entries that are not questions without losing the valid one", () => {
    const raw = JSON.stringify({ questions: [null, 7, validQuestion] });
    expect(summarize(raw)).toEqual({
      accepted: [validQuestion.text],
      reasons: ["invalid_shape", "invalid_shape"],
    });
  });

  it("rejects a question that is already in the bank", () => {
    const raw = JSON.stringify({ questions: [validQuestion, validMultiQuestion] });
    expect(summarize(raw, [validQuestion])).toEqual({
      accepted: [validMultiQuestion.text],
      reasons: ["repeated_question"],
    });
  });

  it("keeps the text of a rejected question for the log", () => {
    const raw = JSON.stringify({ questions: [{ ...validQuestion, correct: [] }] });
    expect(validateLlmOutput(raw, harborLofts).rejected).toEqual([
      { reason: "wrong_correct_count", text: validQuestion.text },
    ]);
  });

  it("does not count a rejected question as already used", () => {
    const invalidVersion = { ...validQuestion, correct: [0, 1] };
    const raw = JSON.stringify({ questions: [invalidVersion, validQuestion] });
    expect(summarize(raw)).toEqual({
      accepted: [validQuestion.text],
      reasons: ["wrong_correct_count"],
    });
  });
});
