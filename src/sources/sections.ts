export interface Section {
  title: string;
  text: string;
}

const HEADING = /^##\s+(.+)$/;

/** Splits Markdown by "## " headings. Text before the first one is not part of any section. */
export function splitSections(markdown: string): Section[] {
  const sections: { title: string; lines: string[] }[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const title = HEADING.exec(line)?.[1];
    if (title) sections.push({ title: title.trim(), lines: [] });
    else sections.at(-1)?.lines.push(line);
  }
  return sections.map(({ title, lines }) => ({ title, text: lines.join("\n").trim() }));
}

/** Paragraphs and bullets of a section, each on one line and without inner headings. */
export function splitBlocks(sectionText: string): string[] {
  return sectionText
    .replace(/^#+[ \t].*$/gm, "")
    .split(/\n[ \t]*\n|\n(?=[ \t]*[-*+][ \t])/)
    .map((block) => block.replace(/^\s*[-*+][ \t]+/, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

// Splits after a period, except the one in "a.m." and "p.m.". Each piece keeps its last space.
const SENTENCE_START = /(?<=[.!?] )(?<!\b[ap]\.m\. )/i;

export function splitSentences(block: string): string[] {
  return block.split(SENTENCE_START);
}
