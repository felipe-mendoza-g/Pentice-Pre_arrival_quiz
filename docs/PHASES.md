# Challenge phases

Marks: `[ ]` pending, `[~]` in progress, `[x]` done. Claude Code updates this file.
Times in minutes, approximate. Core total: about 4 hours.

## Before building

- [x] **P. Plan review**: done on the night of Dec 28 with a supportive agent and an adversarial
  agent; Pipe decided the changes and they are already in DECISIONS and SPEC.

## Tuesday Dec 29

- [x] **0. Startup and tools** (15 + skills)
  - Create the folder structure from `docs/SPEC.md` section 10.
  - `package.json`, strict tsconfig, Vitest, `.env.example`, `.gitignore` (includes `.env`,
    `.data/`), `AI_LOG.md`, `TIME_LOG.md`, rules in `data/`.
  - Look for useful skills with find-skills (writing TypeScript code, REST APIs, tests, code
    review, project context). Propose a short list to Pipe with what each one is for.
    **Install only what Pipe approves.**
  - Pipe creates his Groq key and puts it in his local `.env`. Check Groq's models page and
    limits page and propose the model.
  - Pipe publishes the two house-rules `.md` files himself (Gist or raw files) and gives Claude
    Code the two URLs for `HOUSE_RULES_URLS`. Until then, tests use the local copies in `data/`.
  - Status Dec 29: done. The Groq key is a network secret of the cloud environment.
    Published rules, for `HOUSE_RULES_URLS`:
    - `harbor-lofts=https://gist.githubusercontent.com/felipe-mendoza-g/c464b717c833d34d9fb8cb9ca7a1d044/raw/31849bbdb9e1f0431c94951f00d029a88cf2f223/house-rules-harbor-lofts.md`
    - `pine-court=https://gist.githubusercontent.com/felipe-mendoza-g/c464b717c833d34d9fb8cb9ca7a1d044/raw/31849bbdb9e1f0431c94951f00d029a88cf2f223/house-rules-pine-court.md`
- [x] **1. Scoring** (40): `src/scoring.ts` with all the vectors from spec section 6 green.
- [x] **2. Schema and validation** (30): `quiz/schema.ts`, `quiz/validate.ts`, `quiz/critical.ts`.
  Each rule in section 7.3 with its test; a broken fixture does not throw an exception.
- [x] **3. LLM and generation** (45): `llm/client.ts` (Groq + fake), `sources/`, `quiz/prompt.ts`,
  `quiz/generate.ts` with timeout, retries and fallback to a stored quiz with the same hash, and
  `quiz/deterministic.ts` (no-LLM fallback, core). Timeout tested with a slow fake LLM.
  Run a real test with Groq here to measure how many questions validation rejects.
  - Real test, Dec 29, 3 banks per building with low reasoning: Harbor Lofts accepted 36 of 36 in 1.8 to
    2.8 s; Pine Court accepted 33 of 41 in 2.2 to 4.5 s (5 critical ones were "multi", 3 were over the
    critical limit). All 6 banks valid. Known limit: in at least 2 of the 6 banks the model invented a consequence
    that the quoted rule does not state.
  - Looking up a stored quiz by hash needs the database, so it is done and tested in phase 4.
- [x] **4. Database** (40): migration runs in PGlite (the phase closes with PGlite); reload returns
  the same attempt; 409 after submitting; `generation_runs` logs every generation.
- [x] **5. Bank and draw** (20): `quiz/draw.ts`; fixed first attempt of 7 (5 non-critical + 2
  critical at the end), questions frozen per attempt.
- [x] **6. API and security** (40): routes from section 8, operations key, allowed URL list
  (section 17) and `requests.http`; `test/flow.test.ts` green.

## Wednesday Dec 30 (base in place at 12:00 noon Bogota time)

- [x] **7. Reports** (25): most failed (by times shown) and per-guest report.
- [x] **8. Real test** (15): Groq against the two URLs without changing code; save an example.
  - Saved in `docs/EXAMPLE.md`, and repeated with the final code: Harbor Lofts 12 questions and Pine Court 11, all from
    the LLM and reviewed. The weak ones are listed at the end of the example.
- [x] **9. README** (25): HOW TO RUN, ASSUMPTIONS, NOT BUILT, AI LOG, TIME SPENT and the 5 decisions.
  - Notes to include: the reservation code is not checked against real bookings (no booking data was provided);
    one quiz per reservation and building, taken by the guest who made the booking.
  - The most-missed report shows only the current quiz of the building; older quizzes stay reachable by quiz id.
  - A building is its id in `HOUSE_RULES_URLS`. Its rules and its link can change, but changing the id makes a new
    building.

## If time allows (in this order)

- [x] E3. Second reviewer LLM: reviews the whole bank in one call, to stay under Groq's token limit.
  - Tried first on 8 real banks saved on Dec 29 (90 questions): it disagreed on 4, and the 4 were wrong. It missed
    at least 2 other weak ones. In 26 correct questions with two answers, it dropped none.
- [x] E1. Retake (only one, for guests who did not pass): repeats failed questions and fills up to 7 with random ones from the reserve.

## Full review before the submission

- [x] Two reviews with a clean context that only report: the whole code, and the compliance with the brief. Pipe chooses
  what gets fixed.

## Old rules and retry of the LLM (asked by Pipe after the review)

- [x] We never send a new guest a quiz built from outdated rules; a guest who already started keeps their attempt's quiz, including the retake.
  The new guest gets the current quiz with a notice, or a clear message if there is none.
- [x] A quiz made without the LLM is tried again on a later request, with 15 minutes between tries.

## Web screen (E4, asked by Pipe on Dec 30)

- [x] A page for guests and a page for the staff, over the same API, without new dependencies.

## Change 1: updates when the rules change every week (Pentice, Dec 31, branch `change-1`)

- [x] A guest who already got the pre-arrival message gets an update only if a rule that affects their stay changed.

## Next steps, not built (decided by Pipe, Dec 29)

The README has the full list, as the steps to take it to production (Dec 30). It includes E2 (notice for guests with an
attempt on an old rules version) and detecting whether a change of the rules is minor or major.

## Submission (no later than Wed Dec 30, 3:00 p.m. Bogota time)

- [ ] Pipe reviews the repo, publishes it on GitHub and replies to Pentice's email. Claude Code
  does not publish or send anything.

## Pending, no fixed time

- [x] TIME SPENT in the README: about 1 h 30 min of planning and about 4 h of build, without the waits (Pipe, Dec 30).
- [ ] Connect and test Supabase (run the migration against `DATABASE_URL`, about 15 min). Decided
  by Pipe on Dec 28: it stays as a pending item at the end, with no fixed time. If it is not done,
  the README says the app was verified on PGlite and that Supabase only needs `DATABASE_URL`.
- [x] What is not published: `docs/LEARNINGS.md`, the brief PDF and `.claude/skills` were removed from this repo and its
  whole history, and Pipe's email in the commits is the GitHub noreply address (Dec 30). `CLAUDE.md` stays.

