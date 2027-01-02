# SPEC: Pentice pre-arrival quiz (Forward Engineer, Type A)

Guide document for Claude Code. Read it in full before writing any code. Source of truth:
the brief `Pentice_Forward-Engineer_Challenge_Type-A.pdf` and the two rules files. If this
document contradicts the brief, the brief wins and Pipe is told.

Language: this document is in English. Everything that goes into the repo (code, comments, README,
commit messages, AI_LOG) is in English.

Decision status: decisions marked **[OPEN]** have a default proposal. Use it unless
Pipe says otherwise, and write it down in ASSUMPTIONS.

---

## 1. Context and deadlines

- Challenge received Mon Dec 28, 2026, 5:10 p.m. Bogota time. Due Wed Dec 30, 5:10 p.m. Bogota time.
- Internal goal: base in place on Wed Dec 30 at 12:00 noon; sent no later than 3:00 p.m.
- Budget: about 4 hours of building. The brief says that building everything takes longer on
  purpose: they grade what was chosen to be built first as much as the code.
- Delivery: reply to the email with a public GitHub repo (or a .zip) and a README with these
  exact headings: `HOW TO RUN`, `ASSUMPTIONS`, `NOT BUILT`, `AI LOG`, `TIME SPENT`.
- The live session in the PDF was replaced by a short asynchronous defense. The README and the
  plan for what was not built have to defend themselves.
- Pipe answers for every line. Nothing goes into the repo unless Pipe can explain it.

## 2. What the product is

Pentice sends each guest a short quiz before arrival, generated from the building's house rules,
so the front desk knows which rules are misunderstood.

A Node/TypeScript service that:
1. Fetches a rules Markdown file from a configurable URL. It must work with both files
   (Harbor Lofts and Pine Court) without code changes.
2. Uses an LLM to generate a quiz of 5 to 8 questions, each with exactly 4 options; some
   with more than one correct option.
3. Gives the quiz to a guest, stores their answers and grades each question.
4. Computes the final score as a weighted average with geometric weights.
5. Stores questions, answers and scores in a database.
6. Exposes everything through a REST API (UI optional; if there is none, documented HTTP calls).
7. Records, per attempt, which questions were missed and exposes the most missed ones.

## 3. What they grade (global acceptance checklist)

- [x] The LLM output is validated, not trusted. A malformed generation does not take down the quiz.
- [x] The score is deterministic and covered by tests.
- [x] The LLM call has a timeout and a fallback.
- [x] Secrets only as names in `.env.example`. Never a real value in the repo or in the history.
- [x] The README is honest about what is a proof of concept.
- [x] The 5 decisions from the brief written in the README, one line each (section 9).
- Extras that add points (only if time is left): LLM observability, more than one generation
  strategy, a retake that does not repeat questions already answered correctly.

## 4. Stack (decided)

| Piece | Choice | Why |
| --- | --- | --- |
| Runtime | Node 22.12+ and TypeScript `strict` | The brief requires Node and TypeScript; the minimum version comes from the `openai` and Vitest packages |
| Dev execution | `tsx` | Runs TS without a build step |
| API | Fastify | Built-in schema validation and `inject()` for tests without opening a port |
| Validation | Zod | Same schema for LLM output and HTTP bodies |
| Database | Postgres on Supabase; **PGlite** locally when there is no `DATABASE_URL` (proposed, no objection from Pipe) | Pipe uses Supabase; PGlite lets everything run without an account (see 4.1) |
| Data access | Plain SQL with a minimal adapter `db.query(sql, params)` | Easy to explain in the defense; no ORM |
| Tests | Vitest | Fast, native TS |
| LLM | Groq free tier (decided by Pipe, Dec 28) with the `openai` package and Groq's `baseURL` | The brief asks for a free-tier LLM; switching providers is only .env |
| Logs | The Fastify logger (pino) | Included out of the box |

### 4.1 Database: Supabase + PGlite

- A single migration file in Postgres SQL: `src/db/migrations/001_init.sql`.
- `DATABASE_URL` set: connects to Postgres (Supabase, pooler connection string) with `pg`.
- `DATABASE_URL` empty: uses `@electric-sql/pglite` (embedded in-process Postgres, in
  `./.data/pglite` or in memory for tests). Same SQL, zero configuration for the reviewer.
- Tests use in-memory PGlite, except the optional `test/postgres.test.ts` (section 16).
- Do not use the `@supabase/supabase-js` client or Supabase keys: only the connection string.

### 4.2 LLM (decided by Pipe, Dec 28)

- Groq free tier, as the brief asks ("any free-tier LLM"). Pipe has not used it: in phase 0
  the key is created in the Groq console and the models page and the limits page are checked before choosing.
- OpenAI stays as an alternative documented in the README (same client, changing 3 variables).
- [not verified] Available model names change; the model always goes in
  `LLM_MODEL`, never in the code.
- A `fake` provider (`LLM_PROVIDER=fake`) that returns fixed JSON from `test/fixtures/`. It is used
  for tests and for running without a key. One fixture must be broken on purpose.

## 5. Data model

```sql
-- sources: exact copy of the Markdown used
sources(id uuid pk, building text, url text, content_hash text, raw_markdown text, fetched_at timestamptz,
        unique(building, content_hash))
-- building: the id in HOUSE_RULES_URLS; url: where these rules were last read (decided by Pipe, Dec 29)

-- quizzes: a frozen version of the questions for one content
quizzes(id uuid pk, source_id uuid fk, strategy text, model text, prompt_version text,
        generated_by text check in ('llm','llm_topped_up','deterministic'), status text check in ('published'),
        created_at timestamptz)
-- a source can have a newer quiz when the LLM works again after a quiz made without it (7.4)

questions(id uuid pk, quiz_id uuid fk, position int, text text, kind text check in ('single','multi'),
          max_selections int check in (1,2), is_critical boolean, rule_section text, rule_quote text,
          unique(quiz_id, position))
-- is_critical is set when the bank is published and never recalculated: changing the phrase list does not alter past attempts

options(id uuid pk, question_id uuid fk, position int check between 1 and 4, text text,
        is_correct boolean, unique(question_id, position))

-- attempts: one time a guest answers a quiz
attempts(id uuid pk, quiz_id uuid fk, building text, reservation_code text, guest_last_name text, reservation_key text, attempt_no int, parent_attempt_id uuid null,
         status text check in ('in_progress','submitted'), final_score double precision null,
         final_pct double precision null, passed boolean null, started_at timestamptz, submitted_at timestamptz null)
-- reservation_key: only the letters and digits of the code, in capitals and without accents. It identifies the
-- reservation inside a building (its id in the configuration): two buildings can share a code. The last name
-- is stored for the front desk and is not part of the key (decided by Pipe, Dec 29)
-- only one open attempt per building and reservation (reload = same attempt)
unique index on attempts(building, reservation_key) where status = 'in_progress'
-- only one first attempt per building and reservation, also after submitting it or when the rules change
unique index on attempts(building, reservation_key, attempt_no)
-- a submitted attempt always has submitted_at, final_score, final_pct and passed (check)
-- only one retake per attempt
unique index on attempts(parent_attempt_id) where parent_attempt_id is not null
-- attempts also stores critical_count int

-- attempt_questions: which questions, in what order and with what weight THIS attempt sees
attempt_questions(attempt_id uuid fk, question_id uuid fk, position int, weight double precision,
                  primary key(attempt_id, question_id))

answers(attempt_id uuid fk, question_id uuid fk, selected_option_ids uuid[], score double precision null,
        is_wrong boolean null, answered_at timestamptz, primary key(attempt_id, question_id))

-- generation_runs: minimal LLM observability
generation_runs(id uuid pk, source_id uuid fk, quiz_id uuid null, provider text, model text,
                prompt_version text, latency_ms int, tokens_in int null, tokens_out int null,
                outcome text, from_llm int, from_deterministic int, rejected jsonb, error text null, review_model text null, review text,
                created_at timestamptz)

-- stays (change-1): a reservation that already got the pre-arrival message
stays(id uuid pk, building text, reservation_code text, reservation_key text, arrival date, departure date,
      has_vehicle boolean null, has_pets boolean null,
      first_source_id uuid fk sources, told_source_id uuid fk sources, told_at timestamptz, created_at timestamptz, unique(building, reservation_key))
-- first_source_id: the rules of the pre-arrival message. told_source_id: the rules of the last message. It only moves when an update is confirmed as sent

-- rule_comparisons (change-1): what changed between two versions, so that the LLM is asked at most once for each pair
rule_comparisons(from_source_id uuid fk, to_source_id uuid fk, changes jsonb, created_at timestamptz,
                 primary key(from_source_id, to_source_id))
```

Rules:
- There are no endpoints that modify `quizzes`, `questions`, `options` or `attempt_questions`.
- `answers` can be rewritten only while the attempt is `in_progress`. After that: 409.
- `is_correct` never appears in responses to guests.
- Optional if time is left: a trigger that rejects UPDATE on `questions` and `options`.

## 6. Formulas

Per question, with `C` = correct options marked, `W` = incorrect options marked, `T` = total correct options:

- `single`: 4 if exactly the correct option is marked; 0 in any other case (including no answer).
- `multi` (decided by Pipe, Dec 28): always 2 correct options, the guest marks 1 or 2 at most, no subtraction: `s = 4 * C / 2`. Marking more than 2 is not possible: each question stores `max_selections` (1 or 2), the guest view includes it so any screen can block a third mark, and the server responds 422 if more than allowed arrives.
- All questions are mandatory (decided by Pipe): `submit` responds 422 if any is missing. Answers are saved one by one, so if the system goes down midway, on reload the guest returns to the same attempt with what they already answered.
- A partial answer counts as partial (decided by Pipe): in the report, a question's miss rate is the average of `1 - score/4`, and the number of guests who got it fully right is also shown. `is_wrong = score < 4` is stored only as auxiliary data.

Final, with `n` questions in the attempt and `w_i = 1.1^(i-1)` according to `attempt_questions.position`:

```
S = sum(w_i * s_i) / sum(w_i)        (scale 0 to 4)
pct = S / 4 * 100
```

- Compute in `number`, store `final_score` rounded to 4 decimals and `final_pct` to 1.
- `passed = pct >= 75 AND no critical question missed` (decided by Pipe, Dec 28), with `pct` rounded to 1 decimal: 74.96% is shown as 75.0% and passes (decided by Pipe, Dec 29). A critical question counts as missed if its score is below 4.
- Critical questions (decided by Pipe after the review): they are marked by code in `quiz/critical.ts`, never by the LLM, by searching for phrases in the full sentence of the rules that contains `rule_quote` (which has already passed the verbatim quote validation), so a partial quote cannot hide a critical rule (updated Dec 29). Four groups: consequences ("end(s) the stay", "without a refund", "towed", "ticketed", "fined", "lock change", "assumed to have happened"), safety ("fire", "emergency", "elevator", "glass near the pool"), minors ("under 18", "under 12", "children"), identity or access ("ID", "legal maximum", "only the people named", "do not share"). A normal price ("$18 per night") is not critical. Critical questions are always `single`. At most 2 critical questions per attempt, in the last 2 positions. `test/critical.test.ts` lists the sentences that must come out critical in each building and checks for false positives. The prompt asks for at least 4 questions about critical sentences.
- N = 7 questions per attempt (decided by Pipe). Bank of 12 per rules version (minimum 11), 4 to 5 in reserve. Bank mix (decided by Pipe, Dec 29): at least 8 non-critical and at most 4 critical. Sum of weights with 7: 9.4872.
- First attempt (decided by Pipe): always the same 7 for everyone, no randomness: the 5 non-critical questions with the lowest bank positions and then the 2 critical questions with the lowest positions. If the first non-critical `multi` question of the bank comes later, it moves to fifth place, so that every attempt has at least one when the bank does (decided by Pipe, Dec 29). Reproducible and testable without a seed.
- Retake (decided by Pipe, extra E1): only one per building and reservation, and only after an attempt that did not pass (decided by Pipe, Dec 29). It repeats the questions missed in the previous attempt and fills up to 7 with random non-critical questions from the reserve; if those run out, it fills with random critical questions from the reserve, never more than 2 critical per attempt, counting the missed ones (updated Dec 29). Critical questions still go last. With a bank of at least 11 and at least 8 non-critical, the retake always has at least 5 questions, so it is never blocked. The draw is frozen in `attempt_questions`, so no seed needs to be stored; in tests the random generator is injected.
- If the bank has 0 or 1 critical questions (this happens with the deterministic fallback on Harbor Lofts), `draw.ts` fills in with non-critical questions and the attempt stores `critical_count`; the README explains it.
- Critical questions go at the end for two reasons: they weigh more and they also block passing.
- `scoring.ts` is pure: no I/O, no dates, no randomness.

Required test vectors (`test/scoring.test.ts`):

| Case | Expected |
| --- | --- |
| 5 questions, all right | 4.0, 100% |
| 5 questions, all wrong | 0.0, 0% |
| 5 questions, sum of weights | 6.1051 |
| 5 questions, only the last one missed (weight 1.4641) | 3.0407, 76.0% (passed only if the last one is not critical) |
| 5 questions, only the first one missed (weight 1.0) | 4 * 5.1051 / 6.1051 = 3.3448 |
| multi: marks 1 correct | 2 |
| multi: marks 2 correct | 4 |
| multi: marks 1 correct and 1 incorrect | 2 |
| multi: marks 2 incorrect | 0 |
| multi: tries to mark 3 | 422, not saved |
| single: marks the correct one and another | 0 |
| 8 questions: weights 1.0 to 1.1^7 | sum 11.4359 (rounded to 4) |

## 7. Quiz generation

### 7.1 Flow

1. `fetchRules(url)`: https only, 10 s timeout, 200 KB maximum, text. Redirects are not
   followed. Compute the `sha256` of the content, ignoring blank space at the end. If a published quiz already
   exists for that building and hash, return it. If another building has the only quiz with the same hash, or a better one, its questions are
   copied to a new quiz for this building. The LLM is not called in either case (decided by Pipe, Dec 29), except
   for the retry of 7.4.
2. Split the Markdown by `##` headings: a list of `{section, text}`.
3. Call the LLM (7.2) with a 20 s timeout (`AbortSignal.timeout`). One retry on timeout or 5xx.
4. Parse the JSON and validate with Zod (shape) and with `validateQuestion` (content, 7.3).
5. 12 are requested. If the valid ones do not make a valid bank (11 in total, 8 non-critical): request only the
   missing ones up to 12, at most 2 rounds, passing the already accepted questions in the prompt to avoid repeats. Total budget of about 45 s.
   At most 4 critical questions are kept, in the order received; extra ones are discarded and logged in
   `generation_runs.rejected` with reason `critical_limit` (decided by Pipe, Dec 29). Discarded ones do
   not count towards the 12.
6. If the bank still has fewer than 11 valid questions or fewer than 8 non-critical ones, top it up with
   questions from the deterministic generator (7.4, step 2), built from the same rules text and checked by
   the same validator and the same critical limit, until it has at least 11 in total and at least 8
   non-critical (decided by Pipe, Dec 28 and 29). The bank never goes above 12. If the LLM failed entirely: fallback (7.4).
7. Save everything in one transaction; record `generation_runs` with what was rejected and why.

### 7.2 Prompt (version `quiz-v5`)

System:
```
You write short pre-arrival quizzes for short-term rental guests.
Use ONLY the house rules provided. Never use outside knowledge.
Every question must be answerable from one exact sentence of the rules, and you must copy
that sentence verbatim into "quote".
Return JSON only, matching the schema. No prose.
```

User:
```
Building house rules (Markdown):
<<<
{markdown}
>>>

Write {k} questions. Mix sections, prefer rules guests often get wrong: check-in steps,
parking, noise, deposits and fees, visitors, pets, smoking.
Each question: exactly 4 options. "single" has exactly 1 correct option. "multi" has exactly 2
correct options. At least 2 questions must be "multi", about any other kind of rule. At least 4 questions must be about rules
with consequences (ending the stay, towing, tickets, fines), safety, minors, or identity and access;
those must be "single".
Use each sentence of the rules for only one question. Distractors must be plausible and must be
clearly wrong according to the rules (for example the value from another rule).
The options are shown in another order: never write an option that refers to other options, such as "Both A and B",
"All of the above" or "None of these".
Do not repeat these questions: {already_accepted_texts}

Schema:
{"questions":[{"text":string,"kind":"single"|"multi","section":string,"quote":string,
"options":[string,string,string,string],"correct":[int]}]}
"correct" holds 0-based indexes into "options".
```

Prompt version: `quiz-v5`. Parameters: `response_format: {type: "json_object"}` always,
`temperature: 0.3`, `reasoning_effort` from `LLM_REASONING_EFFORT` when it is set. Store `prompt_version` in the quiz.

In the extra rounds the prompt asks only for the critical questions still missing (or for none), and only for the
"multi" ones still missing up to 2, when there is room for non-critical ones, because critical questions are always
"single". A bank with fewer than 2 "multi" questions is accepted anyway (decided by Pipe, Dec 29).

### 7.3 Validation (each rule has a test in `test/validate.test.ts`)

A question is rejected, with a reason, if:
- It does not pass the Zod schema (types, 4 options, indexes 0 to 3 without repeats).
- `single` without exactly 1 correct option, or `multi` without exactly 2 correct options (decided by Pipe: maximum 2).
- Repeated options after normalizing, or two options with the same value, such as "10:00 PM" and "10 PM".
- An option refers to other options, such as "Both A and B", "All of the above" or "None of these", because the options
  are mixed later (decided by Pipe, Dec 29).
- `quote` has fewer than 20 characters or does not appear in the normalized Markdown
  (lowercase, no `**`, no backticks, collapsed whitespace, unified quotes and dashes). Quotation marks
  around the quote and its final punctuation are ignored. A heading, the introduction before the first `##`,
  or a word or number cut in half does not count as a quote.
- A correct option contains a number (time, amount, quantity) that does not appear in `quote`.
- A correct option mentions a consequence (towing, a ticket or fine, the end of the stay, losing the refund) that
  the full quoted sentence does not say (decided by Pipe, Dec 29).
- Question text repeated within the quiz, or a sentence of the rules that another question of the bank already uses,
  because one question would show the answer of the other (decided by Pipe, Dec 29).
- `multi` about a critical rule, because critical questions are always `single` (section 6).

The code sets two fields and ignores what the LLM says about them: `section`, from where the quote is found,
and `is_critical`, from the full sentence that contains the quote (decided by Pipe, Dec 29).

The bank is published with 11 to 12 valid questions (decided by Pipe, Dec 28): 12 are requested, up to 2
extra rounds fill gaps, and if it is still short the deterministic generator tops it up. It must have at
least 8 non-critical and at most 4 critical questions (decided by Pipe, Dec 29). With that mix, a retake
(missed questions plus reserve, up to 7, at most 2 critical) always has at least 5 questions and is never
blocked. If the LLM sends more than 12, the first 12 valid ones within the critical limit are taken.
`generation_runs` records how many questions came from the LLM and how many from the deterministic top-up. The quiz the brief refers to ("5 to 8 questions") is
the 7 drawn questions; the bank is only where they are drawn from (written in ASSUMPTIONS).

### 7.4 Fallback, in this order

We never send a new guest a quiz built from outdated rules; a guest who already started keeps their attempt's quiz, including the retake.
Decided by Pipe, Dec 29 and 30. The rules count as updated once `POST /quizzes` reads them. From then on:

- A new guest with the link of an old quiz gets the current quiz, with the notice "The building rules were updated;
  this is the current quiz."
- If the current rules have no quiz, because the generation failed or has not ended, a new guest gets a 503 with "We
  could not load your quiz. Please try again later or contact the front desk."

Order of the fallback:

1. Last published quiz for the same `content_hash` (copied when it is from another building).
2. Deterministic generator `deterministicQuestions(markdown)`: for each sentence with a bold value (`**...**`)
   that contains a number, one question per sentence and never about a sentence already in the bank,
   it builds a `single` question with the sentence blanked out ("Check-in opens at ____."), the correct
   answer and 3 distractors of the same type taken from other bold values in the same
   file (times with times, amounts with amounts, others with others). The full sentence is the
   `quote`. It goes through the same validator. Stable order (no randomness) so it is testable.
3. If there are not 11 valid questions, or not 8 non-critical ones, even after the top-up: `503` with a clear message. The server does not go down.

The deterministic generator is part of the core (decided by Pipe, Dec 28): without it, new rules with the LLM down would produce an error.

`quizzes.generated_by` says which path was used, and the API returns it.

**Retry (decided by Pipe, Dec 29).** The next `POST /quizzes` tries the LLM again when the stored quiz is
`deterministic`, or `llm_topped_up` and the last generation with the LLM ended in an error. It waits 15 minutes after the last
generation with the LLM for the same rules, by any building, to save its daily limit. If another building
already has a better quiz for the same rules, it is copied and the LLM is not called. The result is stored as a new quiz only if it is better
(`llm`, then `llm_topped_up`, then `deterministic`), and new guests get the newest quiz. The old one and its attempts do not
change. A quiz whose review failed is not tried again.

### 7.5 Review by a second LLM call (extra E3)

The checks of 7.3 do not understand meaning. After the rounds, one call sends the full text of the rules and every
question that the LLM wrote, with its options but without the correct ones, the quoted rule or the kind. Without the
quote, the reviewer can also find another rule that makes a wrong option right. The reviewer returns the options
that are right for each question, from none to four, also the ones that are right only in part. It is not told how many
are correct:
`{"answers":[{"id":1,"right":["A"]}]}`.

- The code compares. If the options are not exactly the correct ones, the question is dropped and logged as
  `reviewer_disagrees`, with the options marked as correct (`marked`) and the ones the reviewer chose (`chosen`), so that
  a person can check who was right.
- The model is `LLM_REVIEW_MODEL`, or the main one when it is empty. On Groq, another model has its own token limit, so
  the generation does not use up the tokens of the review.
- Temperature 0 and a fixed seed, to get the same review for the same questions (decided by Pipe, Dec 29). Groq turns 0
  into 1e-8 and describes the seed as best effort, so it can still change. `top_p` stays at its default, as Groq advises
  when the temperature changes.
- The generator without LLM fills the gap. The LLM is not asked again, because nobody would review the new questions. If
  the bank is still too small, there is no quiz and the answer is a 503 (decided by Pipe, Dec 29).
- The call has the same timeout and shares the 45 s of the generation. It is not retried.
- If it fails or its answer cannot be read, the questions stay as they are. `generation_runs.review` says `done`,
  `skipped` (no questions from the LLM), `invalid` or the kind of error. A review that leaves out a question is
  `invalid` too.
- The options are mixed before the review, because the LLM often writes the correct one in the same place.

## 8. API

| Method and route | What it does | Errors |
| --- | --- | --- |
| `GET /health` | Status and DB mode (postgres or pglite) | |
| `GET /`, `GET /staff`, `GET /web/*` | The web screen (8.1). Only the listed files, no key | 404 other files |
| `GET /buildings` (operations key) | The id and name of each building, in the order of `HOUSE_RULES_URLS` | |
| `POST /quizzes` `{building?}` (operations key) | Fetches the rules of a building (an id from `HOUSE_RULES_URLS`; the first one by default), returns the existing quiz for the hash or generates one | 400 unknown building, 502 could not fetch, 503 no valid quiz |
| `GET /quizzes/:id` (operations key) | Operations view: questions, options, correct answers, quotes, `generated_by` | 404 |
| `POST /attempts` `{quizId, reservationCode, lastName}` | Creates an attempt or returns the open one of this reservation in the building (reload), also if the rules changed after it started. A new attempt uses the current quiz of the building, also when `quizId` is an older one; if the rules changed, the response that starts the attempt has a `notice` (decided by Pipe, Dec 29) | 404 quiz; 503 `quiz_unavailable` if the current rules have no quiz |
|  | If that reservation already submitted an attempt in that building, responds 409 with the id of the submitted attempt (does not create another first attempt) | |
| `GET /attempts/:id` | The rule to pass (`passRule`), the attempt questions with their critical mark and without correct answers or quotes, saved answers, status (decided by Pipe, Dec 29) | 404 |
| `PUT /attempts/:id/answers/:questionId` `{optionIds}` | Saves or replaces the answer | 409 submitted, 422 option from another question or more marks than `max_selections` |
| `POST /attempts/:id/submit` | Requires all questions answered (otherwise 422). Grades, freezes and returns score, passed and per-question detail with the correct quote (only here, never before submitting). Repeating returns the same | 404, 422 |
| `POST /attempts/:id/retake` | New attempt: repeats the missed questions and fills up to 7 from the reserve, non-critical first (section 6); weights by position | 404; 409 `not_submitted`, `already_passed` or `already_retaken` (with the `attemptId` of the retake) |
| `GET /reports/most-missed?building=&quizId=` | For one building (its id, required; the response has its id and name): questions sorted by miss rate, with times shown, misses, fully right, rate and quoted rule. Only submitted first attempts count. It shows the newest quiz for the rules read last or, if they have none, for the ones before; an older one with its `quizId` | 400 no building, or not in `HOUSE_RULES_URLS`; 404 the building does not have that quiz |
| `GET /reports/guests?building=&reservationCode=` | For the front desk of one building (required; the response has its id and name): last submitted attempt, last name, passed or not, missed rules | 400 no building or code; 404 nothing submitted |

An id that is not a UUID gets a 400 on every route, and 404 means that the id is valid but nothing has it (decided by
Pipe, Dec 29). Every error has the shape `{ "error": "code", "message": "..." }`; the 409 of `POST /attempts` also has
`attemptId`. Without the operations key: 401. The guest view and the front desk report have
`attemptNo`: 1, or 2 in a retake.

API documentation deliverables: `requests.http` (VS Code REST Client) and the same
examples in curl in `HOW TO RUN`.

### 8.1 Web screen (extra E4, decided by Pipe, Dec 30)

Two pages in plain HTML, CSS and JavaScript, with no build step and no new dependency. The same server serves them, and
they use the API like any other client.

- Guest, `/?quiz=<quizId>`: starts or continues an attempt, saves each answer when it is marked, blocks a third mark,
  submits, shows the result with the rules, and offers the retake. An answer that was not saved goes back to the last
  saved one and says so. If no answer came back from the server, the page reads the saved answers again before it
  submits, so that nothing is graded that the guest does not see marked.
- Staff, `/staff`: asks for the operations key and keeps it only in memory. Gets the quiz of a building with its
  answers and the link for guests, finds the result of a guest, and shows the most missed questions.
- The pages never get the key or the correct answers from the server by themselves. Texts are inserted as text, never as
  HTML, because an LLM wrote them. A content security policy only allows files and data from the same server.

### 8.2 Updates when the rules change every week (change-1, Dec 31)

Requirement of Pentice: "The building now updates its house rules every week. A guest who already got the pre-arrival
message must get an update only if a rule that affects their stay changed."

| Method and route (operations key) | What it does | Errors |
| --- | --- | --- |
| `POST /stays` `{quizId, reservationCode, arrival, departure, hasVehicle?, hasPets?}` | Notes that the reservation got the message with this quiz. Sent again, it only changes the facts of the booking, not the rules that the guest was told. If the booking had ruled out a group and now it does not, the guest is compared again with the first message, because no update told those rules | 400 dates; 404 quiz |
| `POST /rules-updates` `{building}` | For each stay that is not over and whose last message had other rules: the changes, the text to send (null when none affects the stay) and why each other change does not affect it. It sends nothing | 400 building |
| `POST /stays/:id/told` `{rulesVersion}` | The guest got the update, so the next checks compare with that version | 404 stay, or version of another building |

- **Change:** a sentence that is new, removed or different inside its section, after ignoring format, order and the way to
  write a value. Signs such as "$" or "<" count. The text above the first section is compared too, every heading starts a
  section, and the date of the file is ignored. Two sentences with at least half of their words in common are two
  versions of one rule.
- **Is it real?** A traffic light in `light.ts`:
  - green: the same words in the same order, without the filler ("the", "please"). Not real.
  - red: new, removed, in another section, or with another word, number or sign, or with words that swapped. Real.
  - yellow: one letter of a word is missing, or its letters changed places (a typo, or "garage" and "garbage"), or the
    words are the same but the end of the sentence moved to the start. The LLM gives its opinion. A move is red
    with "only", "just", "exclusively", "solely", "and" or "or", or when a version ends in "not": there the moved part can
    refer to something else, and the LLM failed.
- **Does it apply to the guest?** Code only, in `affected.ts`. When every word of the title of the section is about
  vehicles or about pets, only guests who bring one. When the title is about the arrival, and the sentence starts with
  "Check-in" and does not name something of the rest of the stay (check-out, deposit, key, door, visitors), only guests who have
  not arrived. Everything else, everyone. A null fact counts as yes.
- Without a usable answer of the LLM, with exactly one verdict for each change, the yellow changes are real, `judged` is false, and nothing is stored, so that the
  next check asks again.
- **Measured with Groq on Jan 1:** 60 invented changes, 6 times each. No real change was missed (0 of 228 answers), and 7
  of the 22 that only changed the wording were sent. Then, with one letter in yellow, 76 changes 5 times each (a sixth
  time had no answer): the first 60 gave the same result. Of the 7 pairs where one letter makes another word, 4 were
  always told, 2 sometimes and 1 never ("clothes" and "cloths"); of the 9 typos, 7 were never told.
- "Today" is in UTC, so an arrival rule is sent until one day after the arrival.

## 9. README decisions (draft, one line each)

1. Unsupported question: every question must quote a sentence that exists in the rules; if the
   quote is not found it is dropped and logged, missing ones are regenerated, and if the bank
   is still below 11 the deterministic generator fills it from the same rules text.
2. Passed: final score at or above 75% and no critical question missed (critical questions sit
   last, where weights are highest); the front desk looks up a guest by reservation
   code and sees the last name, passed or not and the rules missed, to go over at check-in; the guest sees the
   score and the correct rule for each miss.
3. Retake: allowed once, only to a guest who did not pass; it creates a new attempt that repeats the missed questions, never repeats the
   ones answered right, and fills the rest with unseen questions from the bank; the previous
   attempt stays untouched, and the front desk sees the latest submitted attempt.
4. Immutable: once a question bank is published its questions, options and correct answers never
   change (a rules change creates a new bank); each attempt freezes its own questions, order and
   weights when it starts; answers are frozen at submit.
5. Most missed: the front desk covers those rules at check-in and in the welcome message, and a
   question missed by more than half of guests is reviewed in case the rule or question is unclear.

## 10. Repo structure (reviewed by the agents)

```
pre-arrival-quiz/
  src/
    building.ts            reads the id, name and rules URL of a building from the configuration
    config.ts              reads and validates .env (fails at startup if something essential is missing)
    server.ts              starts the API
    app.ts                 builds the API and turns every error into a safe answer
    scoring.ts             scoring formulas (pure, no I/O)
    db/
      client.ts            connects to Supabase or PGlite
      migrate.ts           runs the migrations
      migrations/          001_init.sql, and 002_rules_updates.sql for the updates
      repo.ts              SQL for rules, quizzes and attempts
      reports.ts           SQL for the two reports
      stays.ts             SQL for the guests who got a message and the comparisons of rules
    reservation.ts         recognizes the same reservation code written in another way
    attempts.ts            starts, answers and submits an attempt, and starts its retake
    sources/
      fetchRules.ts        fetches the Markdown and computes its hash
      sections.ts          splits the Markdown by ## sections
    quiz/
      schema.ts            expected shape of the LLM output (Zod)
      validate.ts          rules against invented questions
      critical.ts          flags critical questions and invented consequences
      findRule.ts          finds the section and full sentence of a quote
      text.ts              compares texts and numbers by value, not by spelling
      prompt.ts            prompt text, version quiz-v5
      generate.ts          builds the bank: LLM, retries, review, fallback
      mixOptions.ts        order of the options, the same every time
      review.ts            compares the reviewer's answers with the correct options
      bank.ts              bank limits and mix: 11 to 12 questions, normal and critical
      publish.ts           returns the stored quiz for the same rules, or generates and stores one
      deterministic.ts     no-LLM fallback generator
      draw.ts              draws N questions from the bank for an attempt (and for the retake)
    updates/
      changes.ts           compares two versions of the rules, sentence by sentence
      light.ts             the traffic light: how sure the code is that a change is real
      judge.ts             asks the LLM about the yellow changes
      affected.ts          decides if a change affects a stay, and writes the update
      check.ts             the weekly check of a building
    llm/
      client.ts            real provider (OpenAI-compatible) and fake provider
    api/
      routes.ts            the API routes
      web.ts               serves the files of the web screen
      views.ts             what a guest sees before and after submitting
      errors.ts            an error with its HTTP status
    web/                   the guest page and the staff page (HTML, CSS and JavaScript)
  test/
    *.test.ts              one file for each module with logic, and one for the API
    flow.test.ts           end-to-end flow with fake LLM and PGlite
    postgres.test.ts       optional, simultaneous requests on a real Postgres
    helpers/               test app, database and rules
    fixtures/              fake LLM responses (one broken on purpose)
  data/
    house-rules-harbor-lofts.md
    house-rules-pine-court.md
  docs/
    SPEC.md                this document
    DECISIONS.md           decisions and who made them
    PHASES.md              phases with checkboxes
    EXAMPLE.md             a real run with both buildings
    LEARNINGS.md           mistakes log (not in the repo, .gitignore)
  requests.http            example requests
  .env.example
  CLAUDE.md                rules for Claude Code
  AI_LOG.md
  TIME_LOG.md
  README.md
```

Order in which the folders are filled: root (config, .env.example, logs) > `scoring.ts` > `quiz/schema.ts` and `quiz/validate.ts` > `quiz/critical.ts` > `llm/` > `sources/` > `quiz/generate.ts` and `quiz/deterministic.ts` > `db/` > `quiz/draw.ts` > `api/` > `requests.http` > `README.md`. Every file in `src` with logic has its test in `test/` before moving on.

`.env.example` (names only):
```
HOUSE_RULES_URLS=
OPS_TOKEN=
DATABASE_URL=
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=
LLM_API_KEY=
LLM_MODEL=
LLM_REVIEW_MODEL=
LLM_REASONING_EFFORT=
LLM_TIMEOUT_MS=20000
PASS_THRESHOLD_PCT=75
PORT=3000
```

`package.json` scripts: `dev`, `start`, `db:migrate`, `test`, `typecheck`, `check`
(`typecheck` + `test`).

Publishing the rules: copy the two .md files as they are to `data/` and use their GitHub raw URLs
(`raw.githubusercontent.com/...`) in `HOUSE_RULES_URLS`, each one with the id of its building:
`harbor-lofts=https://...,pine-court=https://...`. Pipe does this when creating the repo.

## 11. Phases and work order

Each phase ends with the "definition of done" from section 12. If a phase goes past 50% of its
time, scope is cut by priority and noted in NOT BUILT.

The phases, times and order live in `docs/PHASES.md` (it overrides this section).

Core (decided by Pipe, Dec 28): scoring, validation, critical questions, timeout and cache fallback,
deterministic generator, DB and attempts, bank and draw, security, API, most-missed report,
per-guest report. The 4 hours are a guide, not a limit: the core is not cut, and TIME SPENT
states the real time.

Extras "if time goes well", in this order: 1) second reviewer LLM, 2) retake, 3) notice for guests
with an attempt on an old version of the rules, 4) web screen (order updated by Pipe, Dec 29). Rule: the
second LLM and the screen are not started until the
core has green tests and a README draft. Cutoff (decided by Pipe): on Wed Dec 30 at 12:00 noon the
base has to be in place; from then on only details and extras, without dropping anything
abruptly, and the submission goes out no later than 3:00 p.m. The first two and the screen were built (the screen
decided by Pipe on Dec 30); the notice is a next step and is not built.
Whatever is not reached stays in NOT BUILT with its plan.

NOT BUILT (written plan, not code): the README has the list, as the steps to take it to production in three blocks:
question quality, guests and front desk, and production (decided by Pipe, Dec 30).

## 12. Claude Code work harness

### 12.1 and 12.2 Rules and per-phase cycle

They live in `CLAUDE.md` (the orchestrator). If this document and `CLAUDE.md` differ on how to work, `CLAUDE.md` wins.

### 12.3 Agents and subagents

- Core in sequence, not parallelized: scoring, validation, generation, DB and API depend
  on each other.
- "test-writer" subagent in phases 1 and 2: receives only section 6 or 7.3 and writes the
  tests without seeing the implementation. That way the tests check the spec, not the code.
- "reviewer" subagent at the close of each phase: clean context, receives the spec and the diff, reviews
  against section 3 and looks for errors. If available, the `/code-review` command works for this.
  [not verified] That your Claude Code installation has that command.
- In parallel only once the DB exists: deterministic generator and reports.
- "readme" subagent in phase 8: builds the draft from the spec, `AI_LOG.md` and `TIME_LOG.md`;
  Pipe edits it.
- Model: the strongest available for planning and for phases 1 to 4; a faster one for
  mechanical tasks (fixtures, `requests.http`, README formatting).

### 12.4 AI LOG

Format of each entry in `AI_LOG.md`:
```
## HH:MM - Phase N - short title
Tool: Claude Code (model) | Asked: ... | Accepted: ... | Changed or rejected: ... and why
```
Record each AI error detected at the moment it happens and how it was detected. This is what Pentice
asked about in the written screening and what helps most in the defense.

### 12.5 TIME SPENT

`TIME_LOG.md` with start and end time per phase. The README adds up the real total and says what
was left out because of time.

## 13. Questions for Pentice

- None for now: subtraction in multi-answer questions was resolved with the cap of 2 marks (no subtraction,
  documented in ASSUMPTIONS with the discarded alternative C/T - W/T with a floor of 0).
- The brief leaves the decisions to the candidate on purpose.

## 14. Decision log

| Topic | Status | Value |
| --- | --- | --- |
| Window | Decided (Dec 28) | Due Wed Dec 30 5:10 p.m. |
| Submission time | Decided by Pipe (Dec 28) | Base in place on Wed Dec 30 at 12:00 noon; after that only details and extras; sent no later than 3:00 p.m. |
| Language and API | Decided | Node 22.12+, TypeScript strict, Fastify, Zod, Vitest |
| Database | Decided by Pipe: Supabase; local PGlite proposed without objection | Check with the adversarial review |
| LLM | Decided by Pipe (Dec 28) | Groq free tier; OpenAI as an alternative in the README |
| Subtraction in multi | Decided by Pipe (Dec 28) | No subtraction; cap of 2 marks on screen and on the server |
| Pass threshold | Decided by Pipe (Dec 28) | 75% and no critical question missed |
| What is critical | Decided by Pipe (Dec 28) | Key phrases in the full sentence of the quote, by code (updated Dec 29); 4 groups; always single; at most 2, at the end |
| Questions per attempt | Decided by Pipe (Dec 28) | 7; first attempt the same for everyone |
| Question bank | Decided by Pipe (Dec 28) | 12 requested per rules version, minimum 11, at least 8 non-critical and at most 4 critical (Dec 29); gaps filled by up to 2 LLM rounds and then the deterministic generator |
| Fallback without LLM | Decided by Pipe (Dec 28) | In the core |
| Retake | Decided by Pipe (Dec 28) | Only one; repeats missed questions and fills with random questions from the reserve, non-critical first, at most 2 critical (Dec 29) |
| Security | Decided by Pipe (Dec 28) | See section 17 |
| Second reviewer LLM | Decided by Pipe (Dec 28) | First extra, only if time is left; reviews the whole bank in one call (Dec 29) |
| UI | Decided by Pipe (Dec 30) | Built as an extra: a page for guests and one for the staff (8.1) |
| Mandatory questions | Decided by Pipe (Dec 28) | Submit requires all; saved question by question |
| Partial answer | Decided by Pipe (Dec 28) | Counts as partial in the score and in the report |
| Correct options in multi | Decided by Pipe (Dec 28) | Exactly 2 |
| Scale | Decided by Pipe (Dec 28) | 0 to 4 as in the brief, also as a percentage |
| Guest | Decided by Pipe (Dec 28) | One quiz per reservation, identified by its code; the last name is stored for the front desk (Dec 29); no identity document; internal ID per attempt |
| Reuse quiz by hash and generation log | Decided by Pipe (Dec 28) | Same content reuses the stored quiz; if it changes, it is generated and validated again; if that fails, the deterministic generator builds it from the new rules and a quiz from old rules is never sent to a new guest (Dec 29); a quiz made without the LLM is tried again (7.4); each attempt is recorded in `generation_runs` with the path used and the errors |

## 15. Plan review before building (last planning step)

When Pipe considers the plan understood, run two agents with clean context on this document and the brief:
- Supporting agent: what is well solved and what is worth highlighting in the README and the defense.
- Adversarial agent: what can fail, which brief requirement is weak, which decision looks weak, and how to strengthen it without going over time.
Done on the night of Dec 28 (supporting and adversarial agents). Pipe decided the changes; they are already in this document and in DECISIONS.

## 16. Technical adjustments from the adversarial review (applied Dec 28, they do not change Pipe's decisions)

- Quotes: normalize by removing `- ` bullets, `**`, backticks, line breaks and repeated spaces, and
  unifying quotes and dashes. Required test: every sentence in the two rules files
  finds itself after normalizing. Try real Groq as early as phase 3 to measure how many
  questions are rejected.
- Groq: treat 429 (limit) and 400 (invalid JSON) as a failed generation. Total budget of about
  45 s per generation before moving to the fallback.
- Database: scores in `double precision`, not `numeric` (avoids them arriving as text);
  `db.tx(fn)` in the adapter for transactions; on Supabase use the session pooler connection string.
- Concurrency: if two `POST /attempts` arrive at the same time, `ON CONFLICT DO NOTHING` keeps one and the
  other request re-reads it. Saving an answer, submitting and starting the retake lock the attempt row (`FOR UPDATE`), so an answer
  cannot change while it is being scored.
- `test/postgres.test.ts` checks the locks on a real Postgres. It runs only with `TEST_DATABASE_URL`, because
  PGlite runs one transaction at a time and cannot prove them.
- Most missed: rate = average of the points lost in submitted attempts, so half of the points is half a miss
  (updated Dec 29); only first attempts, so retakes do not count twice.
- `scoring.ts` receives T (total correct options) as a parameter even though today it is always 2, so it
  reads as the brief's literal formula. The 3-mark case (422) is tested in `flow.test.ts`.
- README: add a short table of the data model and the data flow, because the defense is
  asynchronous and the brief asks to be able to explain it.

## 17. Security (decided by Pipe, Dec 28)

- The guest view (`GET /attempts/:id`) never includes `is_correct` or the quote. It does say which questions are
  critical and the rule to pass (decided by Pipe, Dec 29). The correct answers and the
  quote only appear in the `submit` response, and only for that attempt.
- IDs as random UUIDs; there are no attempt listings without a key.
- Header `x-ops-token` with `OPS_TOKEN` on `GET /buildings`, `POST /quizzes`, `GET /quizzes/:id` and `/reports/*`. Without it: 401.
- `building` can only be an id of `HOUSE_RULES_URLS` (prevents fetching outside URLs and spending the LLM).
- Every body and parameter is validated with Zod; errors do not return internal stack traces.
- Minimal personal data: reservation code and last name.
- NOT BUILT: HTTPS (depends on deployment), real guest authentication, request rate limiting.

## 18. Technical adjustments from the second review (applied Dec 28)

- Critical phrases as word-boundary expressions (`\bID\b`, case-insensitive)
  on the full sentence that contains the quote (updated Dec 29): "id" must not match inside "provided".
  False-positive test with the towels sentence from Pine Court and the door code sentence from
  Harbor Lofts (decide case by case in the test what is expected).
- `buildApp(services)` so tests build the app with their own configuration, database and LLM; `fetchRules`
  injectable so tests do not depend on published URLs.
- Without `LLM_API_KEY`, the app starts with `LLM_PROVIDER=fake` or goes straight to the deterministic
  fallback, and says so in the log. `config.ts` only requires what is essential.
- HOW TO RUN includes an example `OPS_TOKEN` for local use and the curl commands with the `x-ops-token` header.
- Questions from the deterministic fallback are all `single`: this goes in ASSUMPTIONS.
- README: explain with numbers that with 7 questions passing depends on which ones are missed (missing questions 1 and
  2 leaves 77.9% and passes; missing 4 and 5 leaves 70.5% and does not), and that the brief's quiz ("5 to 8")
  is the 7 questions of the attempt.
