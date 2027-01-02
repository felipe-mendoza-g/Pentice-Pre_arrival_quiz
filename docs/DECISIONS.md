# Challenge decisions

Made with Pipe on Mon Dec 28, 2026. Claude Code does not change any of them without asking him.
Each one says who made it and why.

## Deadlines and scope

| Topic | Decision | Who | Why |
| --- | --- | --- | --- |
| Time | Base in place Wed Dec 30 at 12:00 noon Bogota time; then details and extras without a hard cutoff; submission no later than 3:00 p.m. Bogota time | Pipe | Leaves time for a last review; the deadline is 5:10 p.m. |
| Extras | In this order: second reviewer LLM (one call for the whole bank, to stay under Groq's token limit), retake, notice for guests with old rules, web screen (updated Dec 29). The first two and the web screen were built; the notice is a next step (updated Dec 30) | Pipe | The no-LLM fallback and the per-guest report moved to the core |
| Bank and critical questions | Move to the core (phases 2 and 5) | Pipe, on Claude's proposal | The pass rule needs the critical questions and each attempt draws its questions from the bank |

## Stack

| Topic | Decision | Who | Why |
| --- | --- | --- | --- |
| Language | Node 22.12+ (was 20+, updated Dec 29) and TypeScript strict | Brief (Node and TypeScript); minimum version proposed by Claude, approved by Pipe | The brief sets no Node version; the current `openai` and Vitest packages need Node 22 or newer |
| API, validation, tests | Fastify, Zod, Vitest | Claude, explained to Pipe | Equivalent to FastAPI, Pydantic and pytest, which Pipe knows |
| Database | Supabase (Postgres); local PGlite if there is no `DATABASE_URL` | Pipe (Supabase); PGlite proposed with no objection | Pipe works with Supabase; PGlite lets everything run without an account |
| Supabase test | Pending item at the end, no fixed time; work and phase 4 run on PGlite | Pipe (Dec 28) | Not tied to a specific hour |
| Publishing the rules files | Pipe uploads the two `.md` files himself | Pipe (Dec 28) | He controls what goes public |
| LLM | Groq on the free tier; OpenAI as a documented alternative | Pipe | The brief asks for a free-tier LLM |

## Quiz and scoring

| Topic | Decision | Who | Why |
| --- | --- | --- | --- |
| Reusing the quiz | Same content (hash) reuses the stored bank; if it changes, it is generated and validated again; if that fails, the no-LLM generator builds it from the new rules, and a quiz built from old rules is never sent to a new guest (updated Dec 29); each generation is logged | Pipe | Repeatability and traceability; a guest is never asked about rules that no longer exist |
| Question types | Single: 1 correct, 1 is marked. Multiple: exactly 2 correct, at most 2 are marked | Pipe | With 3 correct, guessing at random is easy |
| Mark cap | The screen does not allow marking more than the maximum; the server responds 422 if more arrive | Pipe and Claude | The screen is optional; the server is the real defense |
| Penalty | No penalty: each correct option marked in a multiple question is worth 2 points | Pipe | With the cap of 2 it is no longer possible to mark everything |
| Scale | 0 to 4 per question as in the brief; final score also as a percentage | Pipe | Follow the brief and keep it easy to read |
| Required | All questions required; answers saved one by one | Pipe | If the system goes down, nothing is lost |
| Partial | Partial credit counts in the score and in the report | Pipe | Reflects what the guest did understand |
| Pass | 75% and no critical question failed; critical questions at the end of the attempt | Pipe | Failing a single question should not force a retake, failing a critical one should |
| Bank | About 12 validated questions per rules version (see the bank row below) | Pipe | Allows new questions on a retake |
| Guest | Booking code + last name; no ID document (since Dec 29 only the code identifies the attempt) | Pipe, on Claude's proposal | An ID document is sensitive data the quiz does not need |
| Language | Everything in English | Pipe | The company is from the US |

## Decided after the agent review (Dec 28, night)

| Topic | Decision | Who | Why |
| --- | --- | --- | --- |
| Questions per attempt | 7, from a bank of 12 (5 in reserve) | Pipe, with the two agents | Leaves new questions for a retake and the guest takes less time |
| First attempt | Always the same 7 questions for everyone, no randomness (confirmed Dec 30) | Pipe | Reproducibility and a comparable most-failed report. The cost is that guests can share answers |
| Retake | Only one (extra E1), only for guests who did not pass; repeats the failed ones and fills up to 7 with random non-critical questions from the reserve, then with critical ones from the reserve if those run out, never more than 2 critical per attempt (updated Dec 29) | Pipe | A guest who passed could lose the result. It reinforces what was failed without repeating what was right |
| Critical questions | Decided by code by searching for phrases in the full sentence that contains the quote (updated Dec 29) (consequences, safety, minors, identity or access); always single answer; at most 2 per attempt, at the end | Pipe, with the two agents | Does not depend on the LLM and can be tested |
| Time | 4 hours is a guide, not a hard limit; honest TIME SPENT | Pipe | The email says "about 4 hours" |
| Security | The guest view never includes the correct answers or the quoted rules; correct answers are shown only on submit and only for that attempt; random IDs; operations key for operations views and reports; only the configured buildings are accepted; validation of everything that comes in | Pipe asked for security; details proposed by Claude | So the answers are not visible and the API does not give information away |
| No-LLM fallback | In the core | Pipe, on the adversarial agent's proposal | Without it, new rules with the LLM down give an error, and the brief grades the fallback |
| Bank | 12 requested, up to 2 extra rounds; minimum 11, topped up with the no-LLM generator from the same rules text if needed; a single retake, never blocked (missed + reserve, at least 5 questions) | Pipe (Dec 28) | With at least 11, and the bank mix decided on Dec 29 (below), the retake is never short |

## Decided before phase 0 (Dec 29)

| Topic | Decision | Who | Why |
| --- | --- | --- | --- |
| Bank mix | At least 8 non-critical questions per bank, topped up with the no-LLM generator if needed; at most 4 critical, extra ones are discarded and logged in `generation_runs` | Pipe (the minimum of 8); the maximum of 4 proposed by Claude, approved by Pipe | The first attempt needs 5 non-critical questions, and the other 3 or more guarantee a retake of at least 5 |
| Retake fill | Critical questions from the reserve are used when non-critical ones run out, at most 2 critical per attempt | Claude, approved by Pipe | Filling only with non-critical questions could leave a retake of 3 |
| Failed generation after a rules change | SPEC 7.4: same-content quiz or no-LLM generator, never a quiz from old rules for a new guest | Claude, approved by Pipe | DECISIONS and SPEC contradicted each other |
| LLM model | `openai/gpt-oss-120b` on Groq, set in `LLM_MODEL`, never in the code | Claude, approved by Pipe | Production model with no shutdown date listed on Dec 29; supports strict JSON schema output |
| Skill `mcollina/skills/fastify-best-practices` | Used by Claude Code during the build | Claude, approved by Pipe | Guidance for the API: routes, validation, errors and tests with `inject()` (phase 6) |
| Skill `antfu/skills/vitest` | Used by Claude Code during the build | Claude, approved by Pipe | Guidance for writing the tests (from phase 1) |
| Commits and pushes | Claude commits and pushes to its `claude/` branch at the end of each phase, after Pipe's ok at the pause; never to `main` without asking | Pipe | Work is saved per phase and Pipe controls `main` |
| What is not published | The working notes, the PDF of the brief and `.claude/skills` are removed from the repo and its history. `CLAUDE.md`, the rules that the AI worked with, stays (Dec 29) | Pipe | The notes are internal, and the PDF and the skills belong to others |
| Pass threshold comparison | The percentage rounded to one decimal is compared with 75, so 74.96% is shown as 75.0% and passes; critical questions must still all be correct | Pipe, on Claude's proposal | What the guest sees matches the result |
| Scores and weights in the database | `double precision`, not `numeric` | Claude, approved by Pipe | `numeric` arrives as text and breaks the scoring math |
| Critical from the full sentence | A question is critical when the full sentence that contains its quote has a critical phrase | Claude, approved by Pipe | A partial quote such as "Two noise complaints in one stay" hid that the stay ends |
| Section set by code | The section comes from where the quote is found, not from the LLM | Claude, approved by Pipe | A wrong but existing section was accepted |
| Near repeats | The same rule with the same correct answer is rejected even if the wording changes. Replaced by "One question per rule sentence", below (Dec 29) | Claude, approved by Pipe | A retake could repeat something the guest already got right |
| Options with the same value | Options such as "10:00 PM" and "10 PM" in one question are rejected | Claude, approved by Pipe | A guest could be right and score 0 |
| Extra LLM rounds | They stop when the bank is valid (11 questions, 8 non-critical), even if there are not 12 | Pipe, on Claude's proposal | Question 12 is optional and could add up to 40 seconds of waiting |
| Prompt of the extra rounds | Asks only for the critical questions still missing, and for a "multi" one only when there is room for a non-critical one | Pipe, on Claude's proposal | A round of one question asked for a "multi" that also had to be critical, which is always "single" |
| One question per rule sentence | For the LLM and for the generator without LLM: a question about a sentence that the bank already uses is rejected. The prompt asks for it too (updated Dec 29) | Pipe, on Claude's proposal | One question showed the answer of the other in 2 of 10 real banks |
| Building id | Each building has a fixed id in the configuration (`harbor-lofts=https://...`), and its name in the reports comes from the id ("Harbor Lofts"). The URL is only where the rules are read | Pipe; the name from the id proposed by Claude | A change of rules or a new link is still the same building |
| Second LLM review | One call reviews all the questions that the LLM wrote. It answers them without knowing the correct options, and the code compares: a question where it chooses other options is dropped and logged, and the generator without LLM fills the gap | Pipe (the extra, in one call); answering blind and the way to fill the gap proposed by Claude | A reviewer that sees the answers tends to agree with them |
| When the review fails | The questions stay as they are, and `generation_runs.review` says why | Claude, on Pipe's rule that an LLM failure must not leave a guest without a quiz | The checks by code already passed |
| Settings and log of the review | Temperature 0 and a fixed seed, `top_p` by default. For each dropped question, `generation_runs` stores the marked options and the ones the reviewer chose | Pipe | The same questions should get the same review, and a person can check a wrong rejection |
| Model of the review | Optional `LLM_REVIEW_MODEL`, `openai/gpt-oss-20b` on Groq; without it, the main model | Pipe, on Claude's proposal | Groq counts tokens per model, and 2 of 10 real quizzes were left without a review because the generation had used the limit |
| One or two correct options | The reviewer is told to list from zero to four options, and not how many are correct | Pipe | In 26 correct questions with two answers, `openai/gpt-oss-20b` dropped none |
| Too few questions after the review | 503 and no quiz, when the generator without LLM cannot replace the dropped ones | Pipe, on Claude's proposal | Operations see the problem before the guests; a wrong question would reach them |
| Looking up a stored quiz | By building id and content hash, so the same rules at a new link keep their quiz. If another building has the same content, its questions are copied to a quiz of this building, without using the LLM (updated Dec 29) | Pipe; the copy proposed by Claude, reported to Pipe | A quiz shared by two buildings mixed their guests and their reports |
| Rules hash | Ignores blank space at the end of the file | Pipe | The Gist removes the final newline, so the same rules had two hashes |
| Values without LLM | Only bold values with a number are used | Claude, reported to Pipe | "not allowed" and "forbidden" were both right in the same question |
| Reasoning effort | Optional `LLM_REASONING_EFFORT`; `low` for `openai/gpt-oss-120b` | Claude, reported to Pipe | By default the model spent up to 2,552 of its 3,072 output tokens on reasoning and the JSON was cut |
| Same reservation, other spelling | Only letters and digits of the reservation code are compared: case, spaces, accents and symbols are ignored | Pipe, on Claude's proposal | A guest who failed could change one character of the code and repeat the same 7 questions after seeing the answers |
| Who takes the quiz | One quiz per reservation, taken by the guest who made the booking. The reservation code identifies the attempt inside its building; the last name is stored for the front desk but is not part of the key (updated Dec 29) | Pipe | One result per booking for the front desk, and two buildings can share a code |
| Rules that change during a stay | The reservation keeps its attempt, its questions and its result; it does not get a second quiz | Follows from one attempt per building and reservation (Pipe) | Each attempt freezes its questions when it starts |
| Reports | Always for one building; without it, 400. Most missed shows the current quiz of the building; the quiz of earlier rules, with its id | Pipe | Two buildings can share a reservation code, and mixing versions would compare different questions |
| Multi questions in the first attempt | At least 1 among the first 5 questions when the bank has one | Pipe, on Claude's proposal | In 3 of 6 real banks the first attempt had none |
| Multi questions in the prompt | At least 2 non-critical ones are asked for per bank; a bank with fewer is accepted | Pipe | Partial credit is part of the brief, but it should not block a bank |
| Invented consequences | A question is rejected when its correct answer mentions towing, a ticket or fine, the end of the stay or losing the refund and the quoted rule does not | Pipe, on Claude's proposal | Groq invented a consequence twice for a rule that states none; other inventions can still pass (extra E3) |
| Order of the options | Mixed when the quiz is stored, always in the same order for the same text | Claude, reported to Pipe | The LLM wrote the correct option in the same place in 34 of 35 questions for Pine Court |
| Transparency for the guest | From the start the guest sees the rule to pass ("75% or more and all critical questions correct") and which questions are critical, like the single or multiple mark. The correct answers and the quoted rules stay hidden until submitting (updated Dec 29) | Pipe | A guest with 81.3% who did not pass could not tell why, and knows the rules of the quiz before answering |
| Malformed ids | 400, not 404 | Pipe, on Claude's proposal | It tells "badly written" apart from "does not exist" |
| Same quiz requested twice at once | The requests share one generation | Claude, reported to Pipe | A request that hit the Groq limit could store the quiz without LLM and discard the good one |
| Logs | Requests are logged without the query string, and unexpected errors with only their name, code, message and stack | Claude, reported to Pipe | Database errors carry the values of the row, such as the last name |
| Options about other options | "Both A and B", "All of the above" and similar are forbidden in the prompt and rejected in the validation | Pipe | The options are mixed later, so they would point to the wrong ones |
| Outdated rules | We never send a new guest a quiz built from outdated rules; a guest who already started keeps their attempt's quiz, including the retake. A new guest with an old link gets the current quiz, with the notice "The building rules were updated; this is the current quiz." If the current rules have no quiz, the guest gets "We could not load your quiz. Please try again later or contact the front desk." | Pipe | The guest would answer about rules that no longer apply |
| Retry of the LLM | A quiz made without the LLM, or completed without it because a call failed, is tried again on a later request, with 15 minutes between tries for the same rules. A better quiz replaces it for new guests; attempts already started do not change | Pipe; the 15 minutes and the condition proposed by Claude | One short failure of the LLM left a building with the weaker quiz until its rules changed |
| Minor or major change of rules | Not detected: any change of the text gives a new quiz. Next step, out of scope for now | Pipe | It needs an LLM or another method to compare both versions |
| Web screen | Two pages over the same API: one for guests and one for the staff, who enter the operations key. Plain HTML, CSS and JavaScript, with no new dependency (Dec 30) | Pipe asked for the screen; two pages and no framework proposed by Claude | In a terminal it was hard to see who does what. Two pages show that the guest answers, and that only the staff see the answers before |
| Which rules are the current ones | The ones downloaded last, not the ones whose quiz was stored last | Pipe, on Claude's proposal | A slow generation of old rules could end after the one of the new rules |
| Graphify | Not used | Pipe | Not needed for this project |

## Change 1: updates when the rules change every week (Dec 31)

| Topic | Decision | Who | Why |
| --- | --- | --- | --- |
| Who already got the message | Whoever sends it, a person or a tool, says so with `POST /stays`, with the quiz of the link and the facts of the booking | Claude, reported to Pipe | The app sends no messages and has no booking data |
| Compared with what | The rules of the last message of each guest, not those of last week | Claude, reported to Pipe | A guest who missed a week still gets every change, and nobody gets one twice |
| Is a change real? | A traffic light: green (format or filler) is not, red (a word, a number, or words that swap) is, and yellow (a whole part moved, or one letter of a word changed) is for the LLM | Pipe asked to measure the LLM and to mix it with code; the colors were proposed by Claude, approved by Pipe | With 30 changes, 6 times each, the LLM failed in 14 of 120 answers about real changes, always with the same words in another order. A prompt with categories failed in 35 |
| Who a change is for | Code decides with the title of the section: vehicles, pets, not arrived yet, or everyone. The LLM does not take part | Pipe | An LLM can make mistakes or change its answer, and this decides if a guest finds out |
| Facts of the booking | Dates, vehicle and pets. Not children | Claude, approved by Pipe | Neither building has a section only about children, so nobody would use that fact |
| Role of the LLM | Only its opinion about the yellow changes | Pipe, on Claude's proposal | It was right every time with the parts that moved. It failed with "only" and with "Cats, not dogs", so those are red. With one letter it can fail in rare pairs, but before this the code took all of them as typos |
| If in doubt | The guest is told | Claude, reported to Pipe | One message too many is better than a guest who does not know a rule |
| The booking changes | If it had ruled out a group, such as pets, and now it does not, or if a guest who had arrived now has not, the guest is compared again with the first message | Claude, reported to Pipe | No earlier update told those rules. It can repeat a change. Only a rule that changed and went back can be missed |
| Sending | The app writes the update and does not send it. The guest counts as told only when the sender confirms it | Claude, reported to Pipe | If a message fails, the next check returns it again |

## Open

- Nothing open.
