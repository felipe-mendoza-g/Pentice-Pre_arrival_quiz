import { splitBlocks, splitSections, splitSentences } from "../sources/sections.ts";
import { normalizeText } from "./text.ts";

export interface Rule {
  section: string;
  /** The full sentences that contain the quote, normalized. Almost always one. */
  sentences: string[];
  /** The same sentences as one text. */
  sentence: string;
}

/** An LLM often wraps a quote in quotation marks or closes it with its own period. */
export function cleanQuote(quote: string): string {
  return normalizeText(quote).replace(/^["'\s]+/, "").replace(/["'\s.,;:!\u2026]+$/, "");
}

// Longer than any real sentence. It also keeps the search pattern small.
const MAX_QUOTE_LENGTH = 1000;

/** Finds the rule that a quote comes from. The words must be the same, inside a section. */
export function findRule(markdown: string, quote: string): Rule | undefined {
  const words = cleanQuote(quote);
  if (words.length > MAX_QUOTE_LENGTH) return undefined;
  const pattern = wholeWords(words);
  for (const { title, text } of splitSections(markdown)) {
    for (const block of splitBlocks(text).map(normalizeText)) {
      const match = pattern.exec(block);
      if (match) {
        const sentences = sentencesBetween(block, match.index, match.index + match[0].length);
        return { section: title, sentences, sentence: sentences.join(" ") };
      }
    }
  }
  return undefined;
}

/** Matches the text without cutting a word or a number in half, as in "$25" inside "$250". */
function wholeWords(text: string): RegExp {
  const literal = text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}]|[.,:]\\p{N})`, "u");
}

function sentencesBetween(block: string, start: number, end: number): string[] {
  let position = 0;
  const touched = splitSentences(block).filter((sentence) => {
    const sentenceStart = position;
    position += sentence.length;
    return sentenceStart < end && position > start;
  });
  return touched.map((sentence) => sentence.trim());
}
