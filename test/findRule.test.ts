import { describe, expect, it } from "vitest";
import { findRule } from "../src/quiz/findRule.ts";
import { normalizeText } from "../src/quiz/text.ts";
import { harborLofts, pineCourt, ruleSentences } from "./helpers/house-rules.ts";

const withoutIntroduction = (markdown: string) => markdown.slice(markdown.indexOf("## "));

describe("findRule", () => {
  it.each([
    { building: "Harbor Lofts", markdown: harborLofts },
    { building: "Pine Court", markdown: pineCourt },
  ])("finds every sentence of $building as its own rule", ({ markdown }) => {
    const sentences = ruleSentences(withoutIntroduction(markdown));
    const found = sentences.map((sentence) => findRule(markdown, sentence)?.sentence);
    expect(found).toEqual(sentences.map(normalizeText));
  });

  it("returns both sentences when a quote joins them", () => {
    const quote = "Residents report noise directly to the concierge, and the first complaint is a written warning. The second ends the stay.";
    expect(findRule(pineCourt, quote)).toMatchObject({ section: "Quiet", sentence: normalizeText(quote) });
    expect(findRule(pineCourt, quote)?.sentences).toHaveLength(2);
  });

  it("does not join two bullets", () => {
    const quote = "music and TV must not be heard from the hallway. Two noise complaints";
    expect(findRule(harborLofts, quote)).toBeUndefined();
  });
});
