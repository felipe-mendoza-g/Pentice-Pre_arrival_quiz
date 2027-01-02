import { compareKey, type RuleChange } from "./changes.ts";

/**
 * How sure the code is about a change:
 * - green: only the format or the filler changed. Nobody is told.
 * - yellow: a whole part moved, or a word has one letter less or its letters in another order:
 *   a typo, or "garage" and "garbage". The LLM gives its opinion.
 * - red: a word or a number changed, or two words swapped. It is a real change, without asking the LLM.
 */
export type Light = "green" | "yellow" | "red";

/**
 * In real tests the serious mistakes of the LLM were in red ones, such as "Only guests can use the pool" and "Guests can
 * only use the pool", so it is not asked about them.
 */
export function lightOf({ previousSection, before, after }: RuleChange): Light {
  if (previousSection !== undefined || before === undefined || after === undefined) return "red";
  if (signsOf(before) !== signsOf(after)) return "red";
  const oldWords = wordsOf(before);
  const newWords = wordsOf(after);
  if (areSame(oldWords, newWords)) return "green";
  if (differInLetters(oldWords, newWords)) return "yellow";
  if (oldWords.some((word) => LINKING.has(word)) || endsInNot(oldWords) || endsInNot(newWords)) return "red";
  return isMoved(oldWords, newWords) ? "yellow" : "red";
}

// Words that do not change what a rule asks for. Not "a", because of "elevator A".
const FILLER = new Set("an the is are be it do does please also".split(" "));

// When a part moves, these words can refer to something else: "parking for guests only" and "only parking for guests".
const LINKING = new Set(["only", "just", "exclusively", "solely", "and", "or"]);

function wordsOf(rule: string): string[] {
  const spelledOut = rule.replace(/\bcan(['\u2019]t|not)\b/gi, "can not").replace(/n['\u2019]t\b/gi, " not");
  return compareKey(spelledOut)
    .split(" ")
    .filter((word) => /[\p{L}\p{N}]/u.test(word) && !FILLER.has(word));
}

/** In "dogs are allowed, cats not" the "not" is for the word before, and in "not dogs" for the one after. */
function endsInNot(words: readonly string[]): boolean {
  return ["not", "no"].includes(words.at(-1) ?? "");
}

/** Such as "$" or "<", in their order. */
function signsOf(rule: string): string {
  return compareKey(rule).replace(/[\p{L}\p{N}:. ]/gu, "");
}

function areSame(oldWords: readonly string[], newWords: readonly string[]): boolean {
  return oldWords.join(" ") === newWords.join(" ");
}

function differInLetters(oldWords: readonly string[], newWords: readonly string[]): boolean {
  return (
    oldWords.length === newWords.length &&
    oldWords.every((word, index) => word === newWords[index] || canBeTypo(word, newWords[index] ?? ""))
  );
}

/** True when the end of the old rule, put at the start, gives the new one: "the pool closes | at 8 PM". */
function isMoved(oldWords: readonly string[], newWords: readonly string[]): boolean {
  return oldWords.some((_word, cut) => areSame([...oldWords.slice(cut), ...oldWords.slice(0, cut)], newWords));
}

/** The same letters in another order, or one letter missing. The first letter, a short word or a final "s" make another word. */
function canBeTypo(a: string, b: string): boolean {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (!/^\p{L}{5,}$/u.test(short) || short[0] !== long[0] || long === `${short}s`) return false;
  const sameLetters = [...short].sort().join("") === [...long].sort().join("");
  const missesOne = [...long].some((_letter, index) => long.slice(0, index) + long.slice(index + 1) === short);
  return sameLetters || missesOne;
}
