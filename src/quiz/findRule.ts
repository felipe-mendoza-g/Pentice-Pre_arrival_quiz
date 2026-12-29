import { splitSections } from "../sources/sections.ts";
import { normalizeText } from "./text.ts";

export interface Rule {
  section: string;
  /** The full sentence or sentences that contain the quote, normalized. */
  sentence: string;
}

// Splits after a period, except the one in "a.m." and "p.m.". Each piece keeps its last space.
const SENTENCE_START = /(?<=[.!?] )(?<!\b[ap]\.m\. )/;

/** An LLM often wraps a quote in quotation marks or closes it with its own period. */
export function cleanQuote(quote: string): string {
  return normalizeText(quote).replace(/^["'\s]+/, "").replace(/["'\s.,;:!\u2026]+$/, "");
}

/** Finds the rule that a quote comes from. The words must be the same, inside a section. */
export function findRule(markdown: string, quote: string): Rule | undefined {
  const pattern = wholeWords(cleanQuote(quote));
  for (const { title, text } of splitSections(markdown)) {
    for (const block of splitBlocks(text)) {
      const match = pattern.exec(block);
      if (match) {
        const sentence = sentencesBetween(block, match.index, match.index + match[0].length);
        return { section: title, sentence };
      }
    }
  }
  return undefined;
}

/** Paragraphs and bullets of a section, normalized and without inner headings. */
function splitBlocks(text: string): string[] {
  return text
    .replace(/^#+[ \t].*$/gm, "")
    .split(/\n[ \t]*\n|\n(?=[ \t]*[-*+][ \t])/)
    .map(normalizeText);
}

/** Matches the text without cutting a word or a number in half, as in "$25" inside "$250". */
function wholeWords(text: string): RegExp {
  const literal = text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}]|[.,:]\\p{N})`, "u");
}

function sentencesBetween(block: string, start: number, end: number): string {
  let position = 0;
  const touched = block.split(SENTENCE_START).filter((sentence) => {
    const sentenceStart = position;
    position += sentence.length;
    return sentenceStart < end && position > start;
  });
  return touched.join("").trim();
}
