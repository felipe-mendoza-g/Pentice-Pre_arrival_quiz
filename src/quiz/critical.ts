/** Phrases that make a rule critical. "\s+" lets a phrase match when it is broken over a line. */
const CRITICAL_PHRASES = [
  // Consequences
  /\bends?\s+the\s+stay\b/i,
  /\bwithout\s+a\s+refund\b/i,
  /\btowed\b/i,
  /\bticketed\b/i,
  /\bfined\b/i,
  /\block\s+change\b/i,
  /\bassumed\s+to\s+have\s+happened\b/i,
  // Safety
  /\bfire\b/i,
  /\bemergency\b/i,
  /\belevator\b/i,
  /\bglass\s+near\s+the\s+pool\b/i,
  // Minors
  /\bunder\s+18\b/i,
  /\bunder\s+12\b/i,
  /\bchildren\b/i,
  // Identity or access
  /\bID\b/i,
  /\blegal\s+maximum\b/i,
  /\bonly\s+the\s+people\s+named\b/i,
  /\bdo\s+not\s+share\b/i,
];

/** Decided by code from the full sentence of the rule, never by the LLM. */
export function isCriticalRule(rule: string): boolean {
  return CRITICAL_PHRASES.some((phrase) => phrase.test(rule));
}

/** Consequences that an answer cannot mention unless the rule does too. A ticket and a fine count as the same. */
const CONSEQUENCES = [
  /\b(tow(s|ed|ing)?|impound(s|ed)?)\b/i,
  /\b(ticket(s|ed)?|fine[sd]?|citation)\b/i,
  /\bevict|\basked to leave\b|\bend(s|ed|ing)?\b.*\bstay\b|\bstay\b.*\b(end(s|ed)?|terminated)\b/i,
  /\b(no|not|non|without|los(e|es|ing))\b.*\brefund/i,
];

/** True for "Your car will be towed" when the rule only says "Do not park in a numbered space". */
export function inventsConsequence(answer: string, rule: string): boolean {
  return CONSEQUENCES.some((consequence) => consequence.test(answer) && !consequence.test(rule));
}
