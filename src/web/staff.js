import { byId, callApi, element, message, optionResult, questionTitle, rule, show, whileBusy } from "./page.js";

const MADE_BY = {
  llm: "An LLM wrote all the questions.",
  llm_topped_up: "An LLM wrote part of the questions, and the generator without LLM completed them.",
  deterministic: "No question comes from an LLM: the generator without LLM made them.",
};

/** Only in memory: it is not saved in the browser. */
let key = "";
const building = byId("building");
const buildingQuery = () => `building=${encodeURIComponent(building.value)}`;

byId("enter").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  whileBusy(form.querySelector("button"), "Checking...", async () => {
    key = form.elements.key.value.trim();
    // The browser cannot send other characters in a header, and it would look like a server that is off.
    if (!/^[ -~]+$/.test(key)) return show(byId("enter-error"), message("bad", "This key has characters that are not valid."));
    const { ok, data } = await callApi("GET", "/buildings", { key });
    if (!ok) return show(byId("enter-error"), message("bad", data.message));
    show(building, ...data.map(({ id, name }) => element("option", { value: id, textContent: name })));
    form.hidden = true;
    byId("tools").hidden = false;
    building.focus();
  });
});

building.addEventListener("change", () => {
  for (const id of ["quiz", "guest", "missed"]) show(byId(id));
});

let running = 0;

/** The building cannot change while any answer is on its way, or it would be shown under another name. */
function request(button, busyText, place, work) {
  running++;
  building.disabled = true;
  return whileBusy(button, busyText, async () => show(byId(place), ...(await work()))).finally(() => {
    running--;
    building.disabled = running > 0;
  });
}

byId("create").addEventListener("click", (event) =>
  request(event.currentTarget, "Working, it can take up to a minute...", "quiz", async () => {
    const quiz = await callApi("POST", "/quizzes", { key, body: { building: building.value } });
    if (!quiz.ok) return [message("bad", quiz.data.message)];
    const { quizId, reused, generatedBy, questionCount } = quiz.data;
    const bank = await callApi("GET", `/quizzes/${quizId}`, { key });
    const link = new URL(`/?quiz=${quizId}`, location.href).href;
    return [
      message("good", `${building.selectedOptions[0].text}: ${reused ? "this quiz was already stored." : "new quiz."} ${MADE_BY[generatedBy]} It has ${questionCount} questions, and each guest gets 7.`),
      element("p", {}, "Link for guests: ", element("a", { href: link, target: "_blank", rel: "noopener", textContent: link })),
      bank.ok ? bankDetails(bank.data.questions) : message("bad", bank.data.message),
    ];
  }),
);

function bankDetails(questions) {
  const items = questions.map((question) =>
    element(
      "section",
      {},
      questionTitle(question),
      element("ul", {}, ...question.options.map(({ text, isCorrect }) => optionResult(text, isCorrect, false))),
      rule(question),
    ),
  );
  return element("details", {}, element("summary", { textContent: "Read all the questions with their answers" }), ...items);
}

byId("find").addEventListener("submit", (event) => {
  event.preventDefault();
  const { code } = event.currentTarget.elements;
  request(event.currentTarget.querySelector("button"), "Searching...", "guest", async () => {
    const path = `/reports/guests?${buildingQuery()}&reservationCode=${encodeURIComponent(code.value)}`;
    const { ok, data } = await callApi("GET", path, { key });
    if (!ok) return [message("bad", data.message)];
    const { lastName, reservationCode, attemptNo, finalPct, passed, missedRules } = data;
    const attempt = attemptNo === 2 ? ", in the second attempt" : "";
    return [
      message(passed ? "good" : "bad", `${lastName}, ${reservationCode}: ${passed ? "passed" : "did not pass"} with ${finalPct}%${attempt}.`),
      element("p", { textContent: missedRules.length > 0 ? "Rules to explain at check-in:" : "No missed rules." }),
      ...missedRules.map((missed) => element("section", {}, questionTitle({ ...missed, text: missed.question }), rule(missed))),
    ];
  });
});

byId("missed-button").addEventListener("click", (event) =>
  request(event.currentTarget, "Loading...", "missed", async () => {
    const { ok, data } = await callApi("GET", `/reports/most-missed?${buildingQuery()}`, { key });
    if (!ok) return [message("bad", data.message)];
    if (data.submittedAttempts === 0) return [message("info", "Nobody has submitted this quiz yet.")];
    const cell = (textContent) => element("td", { textContent });
    const rows = data.questions.map(({ text, section, timesShown, missRatePct }) =>
      element("tr", {}, cell(text), cell(section), cell(timesShown), cell(`${missRatePct}%`)),
    );
    const titles = ["Question", "Rules section", "Times shown", "Missed"].map((textContent) => element("th", { textContent, scope: "col" }));
    return [
      element("p", { textContent: `First attempts submitted: ${data.submittedAttempts}. Retakes do not count.` }),
      element("div", { className: "scroll" }, element("table", {}, element("thead", {}, element("tr", {}, ...titles)), element("tbody", {}, ...rows))),
    ];
  }),
);
