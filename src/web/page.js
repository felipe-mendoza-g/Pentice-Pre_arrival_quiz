// What both pages share. Text always goes in as text, never as HTML, because an LLM wrote the questions.

export const byId = (id) => document.getElementById(id);

export function element(tag, properties, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children.filter(Boolean));
  return node;
}

export function show(place, ...children) {
  place.replaceChildren(...children.filter(Boolean));
}

/** Longer than the slowest answer, which is a new quiz. */
const TIMEOUT_MS = 90_000;

/**
 * Always answers with { ok, status, data }. Status 0 means that no answer came back, so it is not known if the
 * server did the work.
 */
export async function callApi(method, path, { body, key } = {}) {
  const headers = { ...(body && { "content-type": "application/json" }), ...(key && { "x-ops-token": key }) };
  try {
    const response = await fetch(path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await response.text();
    return { ok: response.ok, status: response.status, data: text ? JSON.parse(text) : undefined };
  } catch {
    const message = "The server did not answer. Check that it is running and try again.";
    return { ok: false, status: 0, data: { message } };
  }
}

export const message = (kind, text) => element("p", { className: `message ${kind}`, textContent: text });

/** Blocks the button while the work runs, so that it is not sent twice. */
export async function whileBusy(button, busyText, work) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = busyText;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = text;
  }
}

export function questionTitle({ position, text, kind, isCritical }) {
  return element(
    "div",
    {},
    element("h3", { textContent: position ? `${position}. ${text}` : text }),
    kind === "multi" && element("span", { className: "tag", textContent: "Two correct answers" }),
    isCritical && element("span", { className: "tag critical", textContent: "Critical" }),
  );
}

export const optionResult = (text, isCorrect, isMarked) =>
  element("li", {
    className: isCorrect ? "correct" : isMarked ? "wrong" : "",
    textContent: `${isCorrect ? "✓ " : isMarked ? "✗ " : ""}${text}${isMarked ? " (your answer)" : ""}`,
  });

/** The rules are in Markdown, and the page shows them without the bold marks. */
export const rule = ({ section, quote }) =>
  element("blockquote", { textContent: `${section}: ${quote.replaceAll("**", "")}` });
