/** One common spelling for comparing texts: lowercase, no Markdown marks, plain quotes and hyphens. */
export function normalizeText(text: string): string {
  return text
    .replace(/^[ \t]*[-*+][ \t]+/gm, "")
    .replace(/\*\*|`/g, "")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};

const NUMBER_WORD = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join("|")})\\b`, "g");

// A digit right after a letter, as in "B1", is a label and not a number.
const NUMBER = /(?<![a-z\d.:])(\d+(?:[.:]\d+)?)(?:\s*(am|pm)\b)?/g;

/** Writes every number one way: "2.0" as "2", "4 p.m." and "04:00 PM" as "16:00", "two" as "2". */
function unifyNumbers(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b([ap])\.\s?m\b\.?/g, "$1m")
    .replace(/(\d),(?=\d{3})/g, "$1")
    .replace(/\bno[ -]one\b/g, "nobody")
    .replace(NUMBER_WORD, (word) => String(NUMBER_WORDS[word]))
    .replace(NUMBER, (_match, digits: string, period?: string) => unifyNumber(digits, period));
}

function unifyNumber(digits: string, period?: string): string {
  if (!period && !digits.includes(":")) return String(Number(digits));
  const [hour, minutes = "00"] = digits.split(":");
  return `${period ? to24Hours(Number(hour), period) : Number(hour)}:${minutes}`;
}

function to24Hours(hour: number, period: string): number {
  return (hour % 12) + (period === "pm" ? 12 : 0);
}

/** The values in a text, to compare what they say and not how they are written. */
export function findNumbers(text: string): Set<string> {
  return new Set([...unifyNumbers(text).matchAll(NUMBER)].map(([number]) => number));
}

/** The numbers of a text in one line, to compare two texts. Empty when there are none. */
export function numbersKey(text: string): string {
  return [...findNumbers(text)].sort().join("|");
}

/** Two options with the same key say the same, such as "10:00 PM" and "10 PM." */
export function optionKey(option: string): string {
  return unifyNumbers(normalizeText(option))
    .replace(/[^\p{L}\p{N}:.]+/gu, " ")
    .replace(/\.(?!\d)/g, "")
    .trim();
}
