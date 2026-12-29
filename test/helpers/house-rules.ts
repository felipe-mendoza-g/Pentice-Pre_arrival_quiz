import { readFileSync } from "node:fs";

function readRules(fileName: string): string {
  return readFileSync(new URL(`../../data/${fileName}`, import.meta.url), "utf8");
}

export const harborLofts = readRules("house-rules-harbor-lofts.md");
export const pineCourt = readRules("house-rules-pine-court.md");

/**
 * Every sentence of a rules file as an LLM would quote it: on one line, without bold or bullets.
 * It does not use normalizeText on purpose, so the tests do not depend on the code they check.
 */
export function ruleSentences(markdown: string): string[] {
  return markdown
    .split(/\n\s*\n|\n(?=- )/)
    .filter((block) => !block.startsWith("#"))
    .map((block) => block.replace(/^- /, "").replaceAll("**", "").replace(/\s+/g, " ").trim())
    .flatMap((block) => block.split(/(?<=\.) (?=[A-Z])/));
}
