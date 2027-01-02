import { optionKey } from "../quiz/text.ts";
import { splitBlocks, splitSections, splitSentences } from "../sources/sections.ts";

/** One sentence of the rules that changed. Without "before" it is new, and without "after" it was removed. */
export interface RuleChange {
  section: string;
  /** Only when the rule was in another section, or its section had another title. */
  previousSection?: string;
  before?: string;
  after?: string;
}

interface Rule {
  section: string;
  text: string;
  /** Equal for two rules of a section that differ only in format or in how they write a value. */
  key: string;
}

// With fewer words in common, they are two different rules and not two versions of one.
const MIN_LIKENESS = 0.5;

// "Last updated: January 4, 2027." changes every week and is not a rule.
const DATE_OF_THE_FILE =
  /^(last )?(updated?|revised|version)( on)?:?( |\d|[.,/:-]|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)+$/i;

// "After 9 p.m. Residents report it." has two sentences, like "After 9 PM. Residents report it." But "8 p.m. Saturdays" has one.
const DAY_OR_MONTH = "Mon|Tue|Wed|Thu|Fri|Sat|Sun|Weekday|Weekend|Holiday|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
const AFTER_TIME = new RegExp(`(?<=\\d [AaPp]\\.[Mm]\\. )(?=[A-Z])(?!${DAY_OR_MONTH})`);

/** Compares two versions of the rules sentence by sentence. The order inside a section does not matter. */
export function findRuleChanges(oldMarkdown: string, newMarkdown: string): RuleChange[] {
  const oldRules = splitRules(oldMarkdown);
  const newRules = splitRules(newMarkdown);
  const removed = withoutThose(oldRules, newRules);
  const added = withoutThose(newRules, oldRules);
  const previous = matchVersions(removed, added);
  const replaced = new Set(previous.values());
  return [
    ...added.map((rule) => describe(rule, previous.get(rule))),
    ...removed.filter((rule) => !replaced.has(rule)).map(({ section, text }) => ({ section, before: text })),
  ];
}

function describe({ section, text }: Rule, before: Rule | undefined): RuleChange {
  if (!before) return { section, after: text };
  const isSameSection = compareKey(before.section) === compareKey(section);
  return { section, ...(!isSameSection && { previousSection: before.section }), before: before.text, after: text };
}

function splitRules(markdown: string): Rule[] {
  return splitSections(unifyFormat(markdown)).flatMap(({ title, text }) =>
    splitBlocks(text)
      .flatMap(splitSentences)
      .flatMap((sentence) => sentence.replaceAll("**", "").split(AFTER_TIME))
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence && !DATE_OF_THE_FILE.test(sentence))
      .map((sentence) => ({ section: title, text: sentence, key: `${compareKey(title)}\n${compareKey(sentence)}` })),
  );
}

/** Every heading starts a section, a numbered list is like any other, the text above the first section counts, and "9p.m." has a space. */
function unifyFormat(markdown: string): string {
  const sections = markdown.replace(/^#[ \t].*$/m, "## General").replace(/^#+[ \t]+/gm, "## ");
  return `## General\n${sections}`.replace(/^([ \t]*)\d+[.)][ \t]+/gm, "$1- ").replace(/(\d)([ap]\.m\.)/gi, "$1 $2");
}

/** One spelling to compare two texts, such as "4 p.m." and "4:00 PM". It keeps the signs that change a rule, such as "$" or "<". */
export function compareKey(text: string): string {
  const signs = text.match(/[^\p{L}\p{M}\p{N}\p{P}\s`]/gu) ?? [];
  return [optionKey(text.replaceAll("&", "and")), ...signs].join(" ");
}

function withoutThose(rules: readonly Rule[], others: readonly Rule[]): Rule[] {
  const keys = new Set(others.map(({ key }) => key));
  return rules.filter(({ key }) => !keys.has(key));
}

/** Gives each new rule the removed one that it is most like, starting with the closest pairs. */
function matchVersions(removed: readonly Rule[], added: readonly Rule[]): Map<Rule, Rule> {
  const pairs = added
    .flatMap((after) => removed.map((before) => ({ before, after, likeness: likeness(before, after) })))
    .filter((pair) => pair.likeness >= MIN_LIKENESS)
    .sort((a, b) => b.likeness - a.likeness);
  const previous = new Map<Rule, Rule>();
  const used = new Set<Rule>();
  for (const { before, after } of pairs) {
    if (previous.has(after) || used.has(before)) continue;
    previous.set(after, before);
    used.add(before);
  }
  return previous;
}

/** From 0 to 1: the part of their words that both rules have. */
function likeness(a: Rule, b: Rule): number {
  const wordsOfA = new Set(compareKey(a.text).split(/\s+/));
  const wordsOfB = new Set(compareKey(b.text).split(/\s+/));
  const shared = [...wordsOfA].filter((word) => wordsOfB.has(word)).length;
  return (2 * shared) / (wordsOfA.size + wordsOfB.size);
}
