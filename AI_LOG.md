# AI log

What was asked of the AI, what was accepted, and what was changed or rejected and why.

## 10:37 - Phase 0 - Plan check before coding
Tool: Claude Code | Asked: read the brief, spec and decisions, and report contradictions | Accepted: critical reserve questions can fill a retake, at most 4 critical questions per bank, never use a quiz built from old rules | Changed or rejected: the AI-assisted plan claimed that a bank of 11 always gives a retake of at least 5 questions, which was false (it could be 3); the AI proposed accepting a shorter retake, and Pipe instead required at least 8 non-critical questions per bank

## 11:26 - Phase 0 - Config, dependencies and skills
Tool: Claude Code | Asked: finish the project setup and install the two approved skills | Accepted: `src/config.ts` with tests written first, the Fastify and Vitest skills, Node 22.12+ in the spec | Changed or rejected: the first version accepted an LLM base URL without https and a list of rules URLs split with the wrong separator; the reviewer agent found both and they now fail at startup with a test each

## 11:43 - Phase 1 - Scoring
Tool: Claude Code | Asked: scoring formulas, with tests written by an agent that only saw the spec | Accepted: the formulas; a second agent compared 9,720 score combinations with an independent calculation and found no difference | Changed or rejected: the code compared the exact percentage with 75, so 74.96% was shown as 75.0% and failed; Pipe decided to compare the rounded value. The spec stored weights as `numeric`, which arrives as text and gave a `NaN` score; it is now `double precision`, and scoring rejects weights that are not numbers

## 11:57 - Phase 2 - Validation of the LLM output
Tool: Claude Code | Asked: check every LLM question against the rules text, with tests written by an agent that only saw the spec | Accepted: one check per rule with a reason for each rejection, and critical questions decided by code | Changed or rejected: the first version passed its tests but accepted a heading or "$25" cut from "$250" as a quote, and rejected good quotes that ended in their own period; a reviewer agent found it by trying 42 realistic questions. Pipe approved four extra rules: critical from the full sentence, section set by code, no near repeats, no two options with the same value

## 12:58 - Phase 3 - LLM client and quiz generation
Tool: Claude Code | Asked: call the LLM with a timeout, retries and a time budget, validate its answer, and complete the quiz without an LLM when needed | Accepted: 12 questions per request, extra rounds only for what is missing, and a generator without LLM that builds a valid bank for both buildings | Changed or rejected: a reviewer agent found that a rules file with 300 bold values froze the server for 80 seconds and that one huge quote lost the whole bank; both were fixed with tests. Pipe approved four changes, such as one question per sentence so that no question shows the answer of another

## 12:58 - Phase 3 - Real test with Groq
Tool: Claude Code, `openai/gpt-oss-120b` | Asked: generate a bank for each building and measure rejections | Accepted: with low reasoning effort, 6 of 6 banks were valid, 69 of 77 questions passed validation, and each bank took 2 to 5 seconds | Changed or rejected: with the default reasoning effort the answer was cut and the bank had to be completed without the LLM, so the effort is now a setting. Reading the questions one by one showed a limit of the validation: the model invented a consequence ("your car will be towed") for a rule that does not state one

## 14:32 - Phase 4 - Database and attempts
Tool: Claude Code | Asked: store rules, quizzes, attempts and generation runs, with one attempt per guest and answers frozen at submit | Accepted: one SQL file for Postgres and PGlite, all the SQL in one module, and scoring inside a transaction with the attempt locked | Changed or rejected: a reviewer agent stopped the server by dropping a connection in the middle of a transaction, and showed that the tests of simultaneous requests also passed without the locks; both are now tested on a real Postgres. Pipe approved two rules: the same guest is recognized with another spelling, and answers with an invented consequence are rejected

## 14:57 - Phase 5 - Questions of an attempt
Tool: Claude Code | Asked: always draw the same 7 questions, with the critical ones at the end | Accepted: a pure function with no randomness; a reviewer agent compared all 1,026 possible banks with the spec and found no difference | Changed or rejected: the AI proposed to recognize a guest by code and last name; Pipe decided on one quiz per reservation, identified only by its code. The first version of the rule about invented consequences rejected a correct answer about the deposit being refunded, found by the reviewer. Pipe also asked for "multi" questions in the prompt and in the first attempt, after 3 of 6 real attempts had none

## 15:16 - Phase 6 - API and security
Tool: Claude Code | Asked: the routes for guests and operations, with an operations key, validation of everything that comes in, and no answers visible before submitting | Accepted: guest views written field by field, one error handler, and a test of the full flow; the real server was killed in the middle of an attempt and kept the answers | Changed or rejected: a reviewer agent showed that two simultaneous requests could store the quiz without LLM and discard the good one, and that a database error wrote the guest's last name to the log; both were fixed with tests. Pipe approved showing which questions were critical in the final result, because 81.3% without passing looked like a mistake

## 15:43 - Phase 7 - Reports
Tool: Claude Code | Asked: the most missed questions and a report per guest for the front desk | Accepted: two queries where half of the points counts as half a miss, checked against a count by hand with 60 simultaneous guests on a real Postgres | Changed or rejected: a reviewer agent found that the test of the order also passed with a wrong order. Pipe asked if an attempt was unique per building, and it was not: it was unique per version of the quiz, so a change of rules allowed a second quiz and two buildings with the same rules shared guests. Now attempts, quizzes and reports belong to one building. Pipe also decided to show guests the rule to pass and which questions are critical from the start

## 16:03 - Phase 8 - Real test with both buildings
Tool: Claude Code, `openai/gpt-oss-120b` | Asked: run both buildings from their public URLs without changing the code, and save an example | Accepted: one server built each quiz in about 4 seconds and completed one of them without the LLM after a rate limit error; the scores were recalculated by hand | Changed or rejected: the first version of the example named one weak question, and a reviewer agent that read all 23 against the rules found more, one of them critical. The run was kept with its flaws explained. Pipe extended the rule of one question per sentence to the LLM, after 2 of 10 real banks had a question that showed the answer of another

## 16:35 - Before phase 9 - Fixed id per building
Tool: Claude Code | Asked: identify each building by a fixed id in the configuration instead of by its URL | Accepted: Pipe's proposal, with the name of the reports taken from the id; tried on the real server with a new link and with new rules | Changed or rejected: the design by the AI used the URL as the identity of a building, so publishing the rules at a new link would have created another building and lost its reservations and reports; Pipe saw it. A reviewer agent changed the code in 18 ways and the tests missed 3 of them, so two tests were made stricter

## 16:47 - Phase 9 - README
Tool: Claude Code | Asked: a README with the headings of the brief, drafted by an agent that read the documents and the code | Accepted: the structure, and shell steps that were run twice in a clean copy, without a key and with Groq | Changed or rejected: a reviewer agent found that one command failed in the default macOS shell, that the draft said the author had approved every decision when a few technical ones were only reported, and that the plan for the retake left out a change in the most-missed report
