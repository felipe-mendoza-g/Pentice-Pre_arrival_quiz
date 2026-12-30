import { byId, callApi, element, message, optionResult, questionTitle, rule, show, whileBusy } from "./page.js";

const quizId = new URLSearchParams(location.search).get("quiz");
const content = byId("content");
const startForm = byId("start");
const hasValidLink = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(quizId ?? "");
byId(hasValidLink ? "start" : "no-link").hidden = false;

startForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const { code, lastName } = startForm.elements;
  whileBusy(startForm.querySelector("button"), "Starting...", async () => {
    const body = { quizId, reservationCode: code.value, lastName: lastName.value };
    const { ok, data } = await callApi("POST", "/attempts", { body });
    if (ok) return showAttempt(data);
    // Submitting again does not change anything: it returns the stored result.
    if (data.error === "already_submitted") return showResult(await submit(data.attemptId));
    const isUnknownQuiz = data.error === "not_found";
    show(content, message("bad", isUnknownQuiz ? "This link does not work. Ask the hotel for a new one." : readable(data.message)));
  });
});

/** The API names the field as its clients write it. */
const readable = (text) => text.replace("reservationCode:", "The reservation code").replace("lastName:", "The last name");

const submit = (attemptId) => callApi("POST", `/attempts/${attemptId}/submit`);

/** Opens an attempt that is already on the server, at the point where the guest left it. */
async function openAttempt(attemptId, note) {
  const { ok, data } = await callApi("GET", `/attempts/${attemptId}`);
  if (!ok) return data.message;
  if (data.status === "submitted") showResult(await submit(attemptId));
  else showAttempt(data, note);
}

function showAttempt(attempt, note) {
  startForm.hidden = true;
  const saver = answerSaver(attempt, refresh);
  const answered = element("span", { className: "soft" });
  const send = element("button", { textContent: "Submit my answers" });
  const problem = element("div", { role: "alert" });
  let isSubmitting = false;
  function refresh() {
    const count = [...saver.saved.values()].filter((ids) => ids.length > 0).length;
    answered.textContent = `${count} of ${attempt.questions.length} answered`;
    send.disabled = isSubmitting || count < attempt.questions.length;
  }
  send.addEventListener("click", async () => {
    isSubmitting = true;
    show(problem);
    const text = await whileBusy(send, "Submitting...", () => submitSaved(attempt.id, saver));
    isSubmitting = false;
    refresh();
    if (text) show(problem, message("bad", text));
  });
  refresh();
  show(
    content,
    note && message("warning", note),
    attempt.notice && message("warning", attempt.notice),
    attempt.attemptNo === 2 && message("info", "Second and last attempt: the questions you missed, and new ones."),
    message("info", `To pass: ${attempt.passRule}. Answers are saved as you mark them.`),
    ...attempt.questions.map((question) => questionForm(question, saver)),
    element("div", { className: "row" }, send, answered),
    problem,
  );
  goToTop();
}

/** Shows the result, or returns the text of the problem. Nothing is graded that the guest does not see marked. */
async function submitSaved(attemptId, saver) {
  const allSaved = await saver.finish();
  if (saver.unsure.size > 0) return openAttempt(attemptId, "The connection failed. These are the answers that were saved: check them and submit again.");
  if (!allSaved) return "One answer was not saved. Check it and submit again.";
  const result = await submit(attemptId);
  if (!result.ok) return result.data.message;
  showResult(result);
}

/** Saves one answer at a time, so that the last mark is also the last one to arrive. */
function answerSaver({ id: attemptId, questions }, onChange) {
  const saved = new Map(questions.map(({ id, selectedOptionIds }) => [id, selectedOptionIds ?? []]));
  /** Questions whose last answer may have arrived or not. */
  const unsure = new Set();
  let last = Promise.resolve();
  let failures = 0;

  async function send(questionId, optionIds) {
    const { ok, status, data } = await callApi("PUT", `/attempts/${attemptId}/answers/${questionId}`, { body: { optionIds } });
    if (ok) {
      saved.set(questionId, optionIds);
      unsure.delete(questionId);
    } else {
      failures++;
      if (status === 0) unsure.add(questionId);
    }
    onChange();
    return ok ? undefined : data.message;
  }

  return {
    saved,
    unsure,
    /** Returns the text of the problem, if any. */
    save: (questionId, optionIds) => (last = last.then(() => send(questionId, optionIds))),
    /** Waits for the answers on their way. False when one of them fails. */
    finish: async () => {
      const before = failures;
      await last;
      return failures === before;
    },
  };
}

function questionForm(question, saver) {
  const isMulti = question.kind === "multi";
  const status = element("span", { className: "soft", role: "status" });
  const inputs = question.options.map(({ id }) =>
    element("input", { type: isMulti ? "checkbox" : "radio", name: question.id, value: id }),
  );
  const marked = () => inputs.filter((input) => input.checked).map((input) => input.value);
  const mark = (ids) => {
    for (const input of inputs) input.checked = ids.includes(input.value);
    blockExtraMarks();
  };
  const blockExtraMarks = () => {
    const isFull = isMulti && marked().length >= question.maxSelections;
    for (const input of inputs) input.disabled = isFull && !input.checked;
  };
  let changes = 0;
  const onChange = async (event) => {
    if (marked().length === 0) {
      event.target.checked = true;
      status.textContent = "Keep at least one marked. To change it, mark the other one first.";
      return;
    }
    blockExtraMarks();
    status.textContent = "Saving...";
    const change = ++changes;
    const problem = await saver.save(question.id, marked());
    // A newer change is on its way, and it will write its own status.
    if (change !== changes) return;
    status.textContent = problem ? `Not saved. ${problem}` : "Saved";
    if (problem) mark(saver.saved.get(question.id));
  };
  for (const input of inputs) input.addEventListener("change", onChange);
  mark(saver.saved.get(question.id));
  const options = question.options.map(({ text }, index) => element("label", { className: "option" }, inputs[index], text));
  return element("fieldset", { ariaLabel: question.text }, questionTitle(question), ...options, status);
}

function showResult({ ok, data: attempt }) {
  if (!ok) return show(content, message("bad", attempt.message));
  startForm.hidden = true;
  const canRetake = !attempt.passed && attempt.attemptNo === 1;
  const problem = element("div");
  const retake = element("button", { textContent: "Try again with the questions I missed" });
  retake.addEventListener("click", () =>
    whileBusy(retake, "Preparing...", async () => {
      const next = await callApi("POST", `/attempts/${attempt.id}/retake`);
      if (next.ok) return showAttempt(next.data);
      // It was started before, in another tab or in a request whose answer got lost.
      const exists = next.data.error === "already_retaken";
      const text = exists ? await openAttempt(next.data.attemptId) : next.data.message;
      if (text) show(problem, message("bad", text));
    }),
  );
  show(
    content,
    element("h2", { textContent: attempt.passed ? "You passed" : "You did not pass this time" }),
    message(attempt.passed ? "good" : "bad", `Your score: ${attempt.finalPct}%. To pass: ${attempt.passRule}.`),
    canRetake && element("div", { className: "row" }, retake),
    problem,
    ...attempt.questions.map((question) =>
      element(
        "section",
        {},
        questionTitle(question),
        element("p", { className: "soft", textContent: `${question.score} of 4 points` }),
        element(
          "ul",
          {},
          ...question.options.map(({ id, text }) =>
            optionResult(text, question.correctOptionIds.includes(id), question.selectedOptionIds.includes(id)),
          ),
        ),
        rule(question),
      ),
    ),
  );
  goToTop();
}

function goToTop() {
  scrollTo(0, 0);
  content.focus({ preventScroll: true });
}
