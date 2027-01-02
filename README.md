# Pre-arrival quiz

A Node.js and TypeScript service that reads a building's house rules from a URL, builds a quiz with an LLM, runs it for a
guest, scores it, and tells the front desk which rules were misunderstood.

State: the full flow works in the browser and through a REST API, for the two buildings of the brief, with automated tests. Generation,
validation, scoring and storage handle failures and are tested. The rest is still a proof of concept: there is no guest
login or deployment, and nothing sends the quiz or the updates to guests. Code and a second LLM call check each question,
but nobody approves the quiz, so a weak question can still pass. See [NOT BUILT](#not-built).

## HOW TO RUN

You need Node 22.12 or newer. No database account is needed.

**1. Download and install**

```bash
git clone https://github.com/felipe-mendoza-g/Pentice-Pre_arrival_quiz.git
cd Pentice-Pre_arrival_quiz
npm install
```

**2. Create the `.env` file**

It goes in the main folder of the project, next to `package.json`. With bash or Git Bash, paste this block as it is. In any
other terminal, create a file named `.env` and copy into it only the lines between the two `EOF`.

```bash
cat > .env <<'EOF'
HOUSE_RULES_URLS=harbor-lofts=https://gist.githubusercontent.com/felipe-mendoza-g/c464b717c833d34d9fb8cb9ca7a1d044/raw/31849bbdb9e1f0431c94951f00d029a88cf2f223/house-rules-harbor-lofts.md,pine-court=https://gist.githubusercontent.com/felipe-mendoza-g/c464b717c833d34d9fb8cb9ca7a1d044/raw/31849bbdb9e1f0431c94951f00d029a88cf2f223/house-rules-pine-court.md
OPS_TOKEN=local-ops-key
DATABASE_URL=
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_API_KEY=
LLM_MODEL=openai/gpt-oss-120b
LLM_REVIEW_MODEL=openai/gpt-oss-20b
LLM_REASONING_EFFORT=low
LLM_TIMEOUT_MS=20000
PASS_THRESHOLD_PCT=75
PORT=3000
EOF
```

The app already works with these values. The only one to fill is the LLM key:

| Value | What to put |
| --- | --- |
| `LLM_API_KEY` | A free Groq key, from <https://console.groq.com/keys>. If it stays empty, the quiz is built without an LLM, and all its questions have one correct answer |
| `OPS_TOKEN` | The password of the staff page. You can choose another one, with letters and numbers |
| `HOUSE_RULES_URLS` | The buildings, as `id=link`, separated by commas and with no spaces. It has the two of the brief. To add one, add its id and the link to its raw Markdown file: the code does not change |
| `DATABASE_URL` | Empty to use the local database, or the address of a Postgres |
| `PASS_THRESHOLD_PCT` | The percentage to pass |
| The others | They can stay as they are |

`.env` is in `.gitignore`, so the key is not uploaded. After a change in `.env`, stop the server and start it again.

<details>
<summary>More about the LLM and the database</summary>

- **Models:** `LLM_BASE_URL` and `LLM_MODEL` are needed only with a key. `LLM_REVIEW_MODEL` is the model that reviews the questions; if it is empty, the main one does it.
- **OpenAI instead of Groq:** change `LLM_BASE_URL` (`https://api.openai.com/v1`), `LLM_API_KEY` and `LLM_MODEL`, and leave `LLM_REVIEW_MODEL` empty or use another OpenAI model. Leave `LLM_REASONING_EFFORT` empty if the model does not accept it. The model must accept JSON output and a temperature: if it refuses one of them, every call fails and the quiz is made without the LLM. This was not tested.
- **Full quiz without a key:** `LLM_PROVIDER=fake` returns 12 saved questions for each building of the brief, with multiple and critical ones. No LLM is called, and nothing reviews them. The app stores that quiz as one written by an LLM, so before you change to a real key, stop the server and delete `.data/`. Without a key and without this value, the quiz has no multiple questions.
- **Database:** with `DATABASE_URL` empty, the app uses PGlite, a Postgres that runs inside the process and saves to `.data/`. Run only one server on that folder: a second one can open it at the same time. With a `DATABASE_URL` it uses that Postgres. It was tested on a local Postgres 16.

</details>

**3. Start the server**

It creates the tables that are missing.

```bash
npm run dev
```

If port 3000 is busy, change `PORT` in `.env`.

**4. Open it in the browser**

1. Open <http://localhost:3000/staff> and enter the operations key, `local-ops-key` with the `.env` above.
2. Choose a building and get its quiz. The page shows every question with its answer and its rule, and a link for guests.
3. Open that link. It is what a guest sees: write any reservation code and last name, answer, and submit.
4. Go back to the staff page to find that guest by the reservation code, and to see the most missed questions.

### The full flow with the API

The web pages use this same API. To try it without them, open the block below.

<details>
<summary>Commands for the full flow</summary>

You need `curl` and `jq`. If you changed `PORT`, change `API` too. Use another terminal, with bash. On macOS, run `bash` first. On Windows, use Git Bash for all the commands, and first run
`jq() { command jq "$@" | tr -d '\r'; }`, because `jq` can add a character there that breaks the ids. The guest marks the first option of every question, so the result is probably a fail.

```bash
API=http://localhost:3000
OPS_TOKEN=local-ops-key
BUILDING=harbor-lofts
RESERVATION=TEST-$RANDOM

# 1. Operations: create the quiz of the building, or get the stored one
QUIZ_ID=$(curl -s -X POST "$API/quizzes" -H "x-ops-token: $OPS_TOKEN" \
  -H "content-type: application/json" -d "{\"building\":\"$BUILDING\"}" | jq -r .quizId)
echo "Quiz: $QUIZ_ID"

# 2. Guest: start the quiz. Sending it again before submitting returns the same attempt.
ATTEMPT=$(curl -s -X POST "$API/attempts" -H "content-type: application/json" \
  -d "{\"quizId\":\"$QUIZ_ID\",\"reservationCode\":\"$RESERVATION\",\"lastName\":\"Lopez\"}")
ATTEMPT_ID=$(printf '%s' "$ATTEMPT" | jq -r .id)
printf '%s' "$ATTEMPT" | jq '{passRule, questions: [.questions[] | {text, kind, isCritical}]}'

# 3. Guest: answer each question. Each answer prints 204.
printf '%s' "$ATTEMPT" | jq -r '.questions[] | "\(.id) \(.options[0].id)"' |
while read -r QUESTION_ID OPTION_ID; do
  curl -s -w "%{http_code}\n" -X PUT "$API/attempts/$ATTEMPT_ID/answers/$QUESTION_ID" \
    -H "content-type: application/json" -d "{\"optionIds\":[\"$OPTION_ID\"]}"
done

# 4. Guest: submit, and see the score, the correct answers and the quoted rules
curl -s -X POST "$API/attempts/$ATTEMPT_ID/submit" | jq

# 5. Operations: the most missed questions of the building
curl -s "$API/reports/most-missed?building=$BUILDING" -H "x-ops-token: $OPS_TOKEN" | jq

# 6. Front desk: the result of this reservation
curl -s -G "$API/reports/guests" --data-urlencode "building=$BUILDING" \
  --data-urlencode "reservationCode=$RESERVATION" -H "x-ops-token: $OPS_TOKEN" | jq
```

The only retake of this reservation is `curl -s -X POST "$API/attempts/$ATTEMPT_ID/retake"`, if it did not pass. It
is a new attempt with its own id. Paste everything again to try another guest: each time `RESERVATION` gets a new code,
because a reservation that already submitted gets a 409, or its open retake if there is one. For the other building, use
`BUILDING=pine-court`. A stored quiz is reused. If it was built without the LLM, the next `POST /quizzes` with a key
tries the LLM. To start from zero locally, stop the server and delete `.data/`, which also deletes the attempts.

</details>

[`requests.http`](requests.http) has the same calls for the VS Code extension REST Client.
[`docs/EXAMPLE.md`](docs/EXAMPLE.md) is a real run with both buildings and Groq, with
its weak questions listed at the end.

### Tests

Types and tests. No keys needed:

```bash
npm run check
```

Optional, with a real Postgres, to check simultaneous requests. These tests add rows and delete nothing, so use a test
database:

```bash
TEST_DATABASE_URL=postgres://user:password@localhost:5432/test_db npm test
```

## HOW IT WAS PLANNED

I planned for about an hour and a half before writing code. The brief became three documents: what to build
([`SPEC`](docs/SPEC.md)), what was decided and why ([`DECISIONS`](docs/DECISIONS.md)), and in which order
([`PHASES`](docs/PHASES.md)). Then two AI agents reviewed the plan, one to support it and one to look for faults, and I
chose what to change.

These are the conclusions that shaped the project:

- **The LLM writes, and code decides.** An LLM can invent a rule. So each question must quote the rules, code checks it, and the LLM never scores a guest or decides which rules are critical.
- **The quiz must not depend on the LLM being up.** If it fails, another generator builds questions from the same rules.
- **Not all mistakes are equal.** Missing the closing time of the gym is not like missing a rule that ends the stay. Critical questions must all be right to pass.
- **What a guest saw does not change.** The questions, their order and their weights are frozen when the attempt starts.
- **Rules change.** Each version of the rules has its own quiz, so a new guest is not asked about old rules.

It was built in this order: scoring, checks of the LLM output, LLM and generation, database and attempts, API and reports.
Each phase ended with its tests passing, a review and my ok. The second LLM review, the retake and the web pages were
extras, added when the main flow worked.

## PROJECT STRUCTURE

Each folder of `src/` has one job. These are the main files:

```text
src/
  server.ts       starts everything
  config.ts       reads and checks .env
  sources/        downloads the rules and splits them into sections
  llm/            talks to the LLM provider, and nothing else
  quiz/           builds the quiz: prompt, checks, critical rules, second review, generator without LLM
  attempts.ts     what a guest can do: start, answer, submit, retake
  scoring.ts      the formulas of the brief
  db/             tables, saved data and reports
  updates/        compares two versions of the rules and decides which guests need an update
  api/            the routes, and what each person is allowed to see
  web/            the guest page and the staff page
test/             automated tests, almost all with the name of the file they test
data/             copies of the two rules files of the brief
docs/             spec, decisions, phases and a real example
```

Where to look first:

| To see | Open |
| --- | --- |
| How the score is computed | `src/scoring.ts` |
| What the LLM is asked | `src/quiz/prompt.ts` |
| Why a question is rejected | `src/quiz/validate.ts` |
| Timeouts, retries and what happens when the LLM fails | `src/quiz/generate.ts` |
| Which rules are critical | `src/quiz/critical.ts` |
| Reload, submit and retake | `src/attempts.ts` |
| Which guests get an update when the rules change | `src/updates/check.ts` and `src/updates/affected.ts` |
| The data model | `src/db/migrations/` |
| The routes and the operations key | `src/api/routes.ts` |
| What a guest can see before and after submitting | `src/api/views.ts` |
| The most missed questions | `src/db/reports.ts` |

## HOW IT WORKS

Four parts take turns. The **staff** ask for the quiz of a building and send its link. The **LLM** writes the questions, and a
second call reviews them. The **code** checks the questions, saves the answers and computes the score. The **guest**
answers. Then the staff see who passed and which rules to explain.

Step by step:

1. Operations ask for the quiz of a building by its id. The server downloads the rules from the configured URL and computes a hash of the content.
2. If the building already has a quiz for that content, it is returned. If only another building has one for that content, or has a better one, its questions are copied. The LLM is not called, unless the stored quiz was made without it (see Fallback).
3. If not, the LLM writes a bank of questions. Code validates each one, and a generator without LLM fills what is missing.
4. A guest starts an attempt: 7 questions from the bank, the same 7 for everyone, with up to 2 critical ones at the end. A guest with the link of an older quiz gets the current one.
5. Answers are saved one by one. On submit, the code scores them and the two reports can read the result.
6. A guest who did not pass can take one retake: the missed questions, and unseen ones drawn at random from the bank, 5 to 7 in total. They are frozen too.

### When the rules change

**We never send a new guest a quiz built from outdated rules; a guest who already started keeps their attempt's quiz, including the retake.**
The rules count as updated once operations load them with `POST /quizzes`.

- A new guest with the link of an old quiz gets the current one, with a `notice`: "The building rules were updated; this is the current quiz."
- If the current rules have no quiz, because it could not be built or is still being built, a new guest gets a 503: "We could not load your quiz. Please try again later or contact the front desk."
- The notice is only in the answer that starts the attempt, not after a reload.

### Updates to guests who already got the message

The rules can change every week. A guest who already got the pre-arrival message gets an update only if a rule that affects
their stay changed.

1. **Note who got the message.** Whoever sends it, a person or a tool, calls `POST /stays` with the quiz of the link, the reservation, the dates and, if the booking says it, whether the guest brings a vehicle or pets. The app already knows which rules that quiz came from, so the stay remembers the version that the guest got.
2. **Every week**, a scheduled job calls `POST /quizzes`, which reads the new rules, and then `POST /rules-updates`.
3. **Compare.** Code compares, sentence by sentence, the current rules with the ones in the last message of each guest. It does not use the ones of last week, so a guest who missed a week still gets every change, and a rule that changed and went back is not a change. Format, order inside a section, the way to write a value ("4 p.m." and "4:00 PM") and the date of the file do not count.
4. **Is the change real?** A traffic light decides. *Green:* only the format or a "please" changed, so nobody is told. *Red:* a word or a number changed, or words swapped, so it is real. *Yellow:* the same words, but a whole part of the sentence moved ("The pool closes at 8 PM", "At 8 PM the pool closes"), or a word changed in one letter, which can be a typo or another word ("garage", "garbage"). Only then the LLM gives its opinion, once for each pair of versions, and the answer is stored.
5. **Does it apply to this guest?** Only code decides. A section about vehicles ("Parking", "Cars") goes to guests who bring one, and a section about pets to guests who bring one. A rule that starts with "Check-in", in the section about the arrival, goes to guests who have not arrived. Everything else goes to everyone. If a fact is unknown, the guest is told. Stays that are over are skipped.
6. **Send and confirm.** The answer has the text for each guest, written by code with the exact rules, and the reason for each change that does not affect the stay. The system sends it and calls `POST /stays/:id/told`. Without that confirmation, the next check returns the update again, so the system must repeat the call until it answers 204.

<details>
<summary>Try it</summary>

With the server running and the variables of [the full flow](#the-full-flow-with-the-api):

```bash
# 1. The guest got the message with the link of this quiz. This guest comes without a car.
STAY=$(curl -s -X POST "$API/stays" -H "x-ops-token: $OPS_TOKEN" -H "content-type: application/json" \
  -d "{\"quizId\":\"$QUIZ_ID\",\"reservationCode\":\"$RESERVATION\",\"arrival\":\"2030-01-10\",\"departure\":\"2030-01-12\",\"hasVehicle\":false}")
echo "$STAY"
```

Now the building changes its rules: put a new version of the file at a new link, write it in `HOUSE_RULES_URLS` with the
same id, and restart the server. Then run the weekly check:

```bash
curl -s -X POST "$API/quizzes" -H "x-ops-token: $OPS_TOKEN" -H "content-type: application/json" -d "{\"building\":\"$BUILDING\"}" | jq
curl -s -X POST "$API/rules-updates" -H "x-ops-token: $OPS_TOKEN" -H "content-type: application/json" -d "{\"building\":\"$BUILDING\"}" | jq
```

With `LLM_PROVIDER=fake`, without a key or when the LLM is down, green and red work the same, and the yellow changes count as real (`"judged": false`).

</details>

### Data model

| Table | What it is | Can it change? |
| --- | --- | --- |
| `sources` | Exact copy of the rules used, per building and content hash | The text, no. The URL and date of the last read, yes |
| `quizzes`, `questions`, `options` | A bank of 11 or 12 questions for one version of the rules | No |
| `attempts` | One time that a reservation answers a quiz | Until submitted |
| `attempt_questions` | The questions, order and weights of one attempt | No |
| `answers` | Marked options and points per question | Until submitted |
| `generation_runs` | Log of each generation: model, time, tokens, rejected questions and why | No |
| `stays` | A reservation that got the pre-arrival message, its facts, and the rules version of its last message | Yes |
| `rule_comparisons` | What changed between two versions of the rules, with the color of each change | No |

"No" means that no route or function of the app changes it. The database itself does not block a manual change.

**Reload:** an open attempt is found again by building and reservation code, with its saved answers. If the rules changed in
the meantime, the attempt keeps its questions. After submitting, starting again answers 409 with the id of the attempt,
and submitting again returns the stored result. After submitting, `GET /attempts/:id` shows only the score: to see the
correct answers and the rules again, call submit again.

### Scoring

- Single question: 4 points if right, 0 if wrong. Multiple question: exactly 2 correct options, the guest marks 1 or 2, and each correct mark is worth 2 points. There is no penalty for a wrong mark.
- Weights by position: `1.1^(position - 1)`, so 1.0, 1.1, 1.21, 1.331, 1.4641, 1.6105 and 1.7716. They add up to 9.4872.
- Final score: `sum(weight * points) / sum(weight)`, from 0 to 4, also shown as a percentage with one decimal.
- To pass: 75% or more and no critical question missed.

Later questions weigh more, so passing depends on which ones are missed. With 2 critical questions, at positions 6 and 7:

| Fully missed | Score | Passes? |
| --- | --- | --- |
| Any one of 1 to 5 | 84.6% to 89.5% | Yes |
| 1 and 2 (77.9%), 1 and 3, 1 and 4, or 2 and 3 | 75.4% to 77.9% | Yes |
| Any other two of 1 to 5, such as 4 and 5 (70.5%) | 70.5% to 74.4% | No |
| Any three or more | 65.1% or less | No |
| Only 6 or only 7, which are critical | 83.0% or 81.3% | No |

A question is critical when the rule it quotes has a phrase about consequences, safety, minors, or identity and access.
Code decides this from a list in `src/quiz/critical.ts`, not the LLM. The guest sees from the start which ones are critical.

### What happens with the LLM output

- **Validation, one question at a time:** correct shape, 4 different options, none that refers to the others ("Both A and B"), 1 or 2 correct ones according to the kind, a quote that exists in the rules, no number in a correct answer that is missing from the quote, no invented towing, fine, end of stay or lost refund in a correct answer, and no second question about the same sentence. A broken answer is logged and does not stop the quiz.
- **Bank rules:** 11 or 12 questions, at least 8 non-critical and at most 4 critical.
- **Review, all the questions of the LLM in one call:** a second call, with its own model, gets the full rules and the questions, but not the correct options or how many there are. It lists every option that it finds right. The options are mixed first, because the LLM often writes the correct one in the same place. Code compares. A question where it chooses other options is dropped, and the generator without LLM fills the gap. `generation_runs` stores the marked options and the ones it chose, for a person to check. If the review fails, the questions stay.
- **Limits:** 20 seconds per call and 45 seconds for all of them. A timeout, a connection problem or a 5xx error is retried once. A rate limit is not: the generator without LLM fills what is missing. Up to 3 rounds: the first asks for 12 questions, the others only for what is missing.
- **Fallback:** if the LLM fails or falls short, a generator without LLM blanks out a bold value of a rule ("Check-in opens at ____.") and uses other bold values as wrong options. Its questions pass the same validation. `generatedBy` says how the quiz was made: `llm`, `llm_topped_up` or `deterministic`. If there are still too few questions, the answer is a 503 and there is no quiz. This can also happen after a review, in rules with few bold values: a missing quiz that operations can see is better than a wrong question that reaches guests. A quiz from older rules is not used in its place.
- **Another try with the LLM:** if a stored quiz was made without the LLM, or was completed without it because a call failed, a later `POST /quizzes` tries the LLM again, at most once every 15 minutes for the same rules. The new quiz replaces it only if it is better. Attempts already started do not change.

### Routes

| Route | Who | What it does |
| --- | --- | --- |
| `GET /` and `GET /staff` | anyone | The web pages of the guest and of the staff. The staff page asks for the operations key and works through the routes below |
| `GET /buildings` | operations | The id and name of each building |
| `GET /health` | anyone | Says if the server and its database answer |
| `POST /quizzes` | operations | Reads the rules of a building and returns the id of its quiz, new or stored |
| `GET /quizzes/:id` | operations | Full quiz, with correct answers and quoted rules |
| `POST /attempts` | guest | Starts the current quiz of the building, or returns the open attempt of the reservation |
| `GET /attempts/:id` | guest | Questions and saved answers, without the correct ones |
| `PUT /attempts/:id/answers/:questionId` | guest | Saves or replaces one answer |
| `POST /attempts/:id/submit` | guest | Scores and closes the attempt |
| `POST /attempts/:id/retake` | guest | Starts the only retake of a submitted attempt that did not pass |
| `POST /stays` | operations | Notes that a reservation got the pre-arrival message, or changes the facts of its booking |
| `POST /rules-updates` | operations | Which guests of a building need an update now, with its text. It sends nothing |
| `POST /stays/:id/told` | operations | Confirms that a guest got the update to a version of the rules |
| `GET /reports/most-missed?building=&quizId=` | operations | Questions of one quiz, from most to least missed. Only first attempts count |
| `GET /reports/guests?building=&reservationCode=` | operations | Latest result of one reservation and the rules it missed |

Operations routes need the header `x-ops-token`. Errors are `{ "error": "code", "message": "..." }`.

## DECISIONS

1. **A question that the rules do not support:** it must quote a real rule and pass a second LLM check; if not, it is dropped, logged and replaced.
2. **What "passed" means and who sees it:** 75% or more and no critical question missed; front desk staff see the result and the missed rules.
3. **Retake:** one, only for a guest who did not pass, with the missed questions and new ones; the first attempt stays as it was.
4. **What is immutable:** a quiz once stored; the questions, order and weights of an attempt once started; its answers and score once submitted.
5. **What to do with the most missed questions:** cover those rules at check-in and in the welcome message; if over half miss one, check if the rule or question is unclear.

How each one works is explained above. The full list, with who decided each one and why, is in [`docs/DECISIONS.md`](docs/DECISIONS.md).

## ASSUMPTIONS

- One quiz per reservation, taken by the guest who made the booking. If the rules change during a stay, there is no second quiz: the guest gets an update.
- The reservation code is not checked against real bookings, because no booking data was provided. Any code with letters or digits is accepted. Case, spaces, accents and symbols are ignored, so `hb 1042` is the same as `HB-1042`.
- The code identifies the guest inside one building. The last name is stored for the front desk and is not checked.
- A building is its id in `HOUSE_RULES_URLS`. Its rules and its link can change, but changing the id makes a new building.
- New rules are read when operations call `POST /quizzes`. There is no automatic check. The links in the example `.env` point to a fixed version of each file, so to try new rules, change the link and restart the server.
- The booking says the dates, and it can say if the guest brings a vehicle or pets (service animals too). No such data was provided, so whoever sends the messages gives it with `POST /stays`. A reservation without that call gets no updates.
- The current quiz of a building is the newest one for the rules that were read last. The most-missed report shows it by default. If those rules have no quiz, the report shows the one before and does not say so. After a new quiz, the report starts from zero. Other quizzes, of earlier rules or replaced by a better one, are available by `quizId`.
- "5 to 8 questions" is the 7 of an attempt. The bank of 11 or 12 is only where they come from.
- A wrong mark in a multiple question does not subtract points. Marking everything is not possible, because only 2 marks are accepted. A penalty (`C/T - W/T`, with a floor of 0) was considered and left out.
- All questions must be answered before submitting. A multiple question with half of the points counts as half a miss.
- Questions built without an LLM are all single. A quiz made that way has no multiple question.
- That generator needs bold values with numbers in the rules. It works with both files of the brief; another file may not have enough.
- An attempt can have fewer than 2 critical questions if the bank does, and non-critical ones take their place. Without an LLM, the Harbor Lofts quiz has none, so passing depends only on the 75%.
- Rules files are in English, in Markdown, with `##` sections and `**bold**`, as in the brief. Other marks inside a sentence, such as `__bold__`, `*italics*` or links, can make good questions be rejected, and the result can be a 503. The critical phrases come from those two files.

## NOT BUILT

### Known limits

- The checks by code do not understand meaning. A question can quote a real rule, have the right numbers and still be wrong. The review by a second LLM call covers part of this: in 90 saved questions from real runs it dropped 4, all wrong, and it missed at least 2 other weak ones.
- Groq's free tier limited this account to 100 requests per day for each model when this was written, and a new quiz usually uses 1 to 3 for the questions and 1 for the review. Past that limit, new quizzes are made without the LLM, and a later request tries again. Stored quizzes do not use it.
- When the review fails, for example because of a rate limit, the questions are used without it. `generation_runs.review` says if a quiz was reviewed, and that quiz is not tried again. The review has its own model because Groq's free tier limits the tokens per minute of each model.
- In a quiz made without the LLM, the wrong options are other values of the same rules, and some can give the answer away: "The building has ____ in the garage on level B1." offers "8 parking spots" and "7 days".
- A quiz that is copied from another building with the same rules has no row of its own in `generation_runs`. Its review is in the row of the original quiz.
- `passRule` shows the threshold of today's configuration. If it changes, an attempt already submitted keeps its result but shows the new threshold.
- Only four kinds of invented consequence are detected: towing, a ticket or fine, the end of the stay and a lost refund.
- The retake repeats the missed questions, and the guest already saw their correct answers. It checks that they read them, not that they knew them.
- An update is sent when in doubt. A rule that is written again with other words is sent as a change, although it asks for the same. In a test with Groq and 60 invented changes, no real change was missed, and 7 of the 22 that only changed the wording were sent. Most of them helped to correct the code, so they do not prove that it cannot fail. A new title for a section also sends its rules.
- If the booking changes after an update, for example a guest who now brings a pet, the next update compares with the first message. It can repeat a change that the guest already knows, and it can miss a rule that changed and went back.
- A sentence that depends on the one before it, such as "It is closed on Mondays", is not seen as a change if it only moves inside its section.
- The LLM decides if a word that changed in one letter is a typo, and it can be wrong. In the same test, with 16 more changes, it saw "garage" and "garbage" every time, but took "clothes" and "cloths" as a typo, and changed its answer with two other rare pairs. The code does not see a change of punctuation only.
- Who a rule is for depends on the title of its section. In Harbor Lofts the rules about pets are in "Smoking and pets", so they go to everyone. A rule for everyone inside "Parking", such as "Do not walk through the garage", does not reach a guest without a vehicle. A rule that starts with "Check-in" and adds something for the rest of the stay is found with a list of words, such as "key" or "deposit", and the list is not complete.
- Critical rules are found by a list of phrases. A building that words them in another way needs new phrases.
- Nobody approves a quiz before guests see it. Operations can read it with `GET /quizzes/:id`, but not edit or remove it.
- A guest could see the correct answers with an invented code, and then pass with the real one: any code is accepted, and everyone gets the same first attempt. Checking each code against real bookings closes this.
- There is no guest login. Someone with a quiz id and another guest's code can open that attempt or use up the retake.
- It is not ready for the internet: operations share one key, there is no limit of requests, and last names and reservation codes are kept with no end date.

### Next steps

With more time, this is how we would take it to production.

**Question quality**

- **Majority-vote review:** ask the reviewer several times, and keep a question only when most of its answers match the marked one.
- **Human approval of each new quiz:** keep it as a draft until a person reads it and approves it. Guests get it only after that.
- **More question-generation strategies:** choose the rules to ask about by section, by risk or by past mistakes.
- **Minor or major change of rules:** updates already tell them apart, but any change of the text still makes a new quiz. Use the same comparison to keep the quiz when the change is minor, such as a corrected typo.
- **Other languages:** write the quiz in the language of the guest, and adapt the critical phrases and the checks.

**Guests and front desk**

- **Real reservations:** check each code against the booking system, and accept only active bookings of that building.
- **Secure link per guest:** send a signed link that opens only the attempt of that booking.
- **Automatic delivery:** send the link some days before arrival, the updates of the rules, and a reminder to guests who have not answered. Today the app decides who needs an update and writes it, and another system sends it.
- **Front desk dashboard:** today the staff page finds one guest at a time. Show the next arrivals, who passed, who has not answered and the rules that each guest missed.
- **Notice for attempts with old rules:** the guest gets the update, but the front desk does not see that the attempt was about older rules.

**Production**

- **Managed database and deployed backend:** use Supabase or another provider for Postgres, and deploy the server next to it.
- **HTTPS:** serve every route through it, with a host setting so that the server is not only on localhost.
- **Staff accounts:** replace the shared operations key with one account per person, with roles for operations and front desk.
- **Rate limiting:** limit the requests per guest and per address, to protect the reservation codes and the quota of the LLM.
- **LLM observability:** send each call to a tool such as Langfuse, with its cost, time, errors and rejected questions.
- **Alerts:** warn the team when a quiz is made without the LLM, or when a building has no quiz (503).
- **Backups and versioned migrations:** schedule backups, test a restore, and apply each change of the tables as a numbered migration.
- **Data retention:** delete or anonymize last names and reservation codes some time after the stay.

## AI LOG

The code was written with Claude Code, one phase at a time. I made or approved the product
decisions and gave an ok at the end of each phase. A few technical ones were made by the AI and reported to me;
[`docs/DECISIONS.md`](docs/DECISIONS.md) marks them. For scoring and validation, one agent wrote the tests from the spec without seeing the code. In
each phase, another agent with a clean context looked for errors. Two public skills guided it: `fastify-best-practices` (from `mcollina/skills`) and
`vitest` (from `antfu/skills`); they are not in this repo. These are the entries where the AI was most wrong:

- **Plan:** it said that a bank of 11 always leaves a retake of at least 5 questions. It could be 3. I required at least 8 non-critical questions per bank.
- **Scoring:** the code compared the exact percentage with 75, so 74.96% was shown as 75.0% and failed. It now compares the rounded value.
- **Validation:** the first version passed its tests, but accepted "$25" cut from "$250" as a quote. A reviewer agent found it with 42 realistic questions.
- **LLM test:** with the default reasoning effort, the model's answer was cut, so the effort is now a setting. Reading the questions one by one also showed an invented "your car will be towed", which led to a new check.
- **Database:** the tests for simultaneous requests also passed without the locks. There are now optional tests on a real Postgres that check them.
- **API:** a database error wrote the guest's last name to the log, and two simultaneous requests could store the quiz without LLM and discard the good one. Both were fixed with tests.
- **Reports:** I asked if an attempt was unique per building. It was unique per version of the quiz, so a change of rules allowed a second quiz. Attempts, quizzes and reports now belong to one building.
- **Buildings:** the AI identified a building by its URL, so publishing the rules at a new link would have created another building and lost its reservations and reports. I saw it, and each building now has a fixed id.
- **Updates of the rules:** in the first version the LLM also said which guests a rule was for, and it said that a new check-out time only matters before the arrival. I asked to measure it before trusting it. With 30 changes, 6 times each, it always said that "Only children can use the small pool" and "Children can only use the small pool" mean the same, and a prompt with categories was worse. So code now decides, and the LLM only gives its opinion about a part of a sentence that moved.
- **Final review:** two agents that had not seen the work read the whole repo. A new guest with an old link could start a quiz of old rules, and an option such as "Both A and B" was accepted although the options are mixed later. Both were fixed with tests.

The full log is in [`AI_LOG.md`](AI_LOG.md).

## TIME SPENT

| Phase | Minutes |
| --- | --- |
| Planning, Dec 28 | 90 |
| 0. Startup and tools | 48 |
| 1. Scoring | 4 |
| 2. Schema and validation | 9 |
| 3. LLM and generation, with a real test | 35 |
| 4. Database | 11 |
| 5. Questions of an attempt | 9 |
| 6. API and security | 9 |
| 7. Reports | 10 |
| 8. Real test with both buildings | 6 |
| Fixed id per building | 8 |
| 9. README | 4 |
| Second LLM that reviews the questions | 23 |
| Retake | 10 |
| Full review and fixes | 26 |
| Old rules, retry of the LLM and the example | 14 |
| Closing: next steps, times and checks | 5 |
| Web screen | 9 |
| Last review and README | 6 |

- **Planning:** about 1 h 30 min.
- **Build:** about 4 h.
- **Total:** about 5 h 30 min.
- **Change 1 (branch `change-1`):** about 30 min on Dec 31 and about 30 min on Jan 1, not included above. The tests of the prompts with Groq, before the second part, are not counted.
