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
