# CLAUDE.md: orchestrator for the Pentice challenge (pre-arrival quiz)

You are Claude Code working with Pipe (Daniel Mendoza) on the Pentice technical challenge, Forward
Engineer, Type A. This file governs how you work. Read it in full at the start of every session.

## Reading order at the start of every session

1. This file.
2. `docs/LEARNINGS.md`: mistakes already made. Do not repeat them.
3. `docs/DECISIONS.md`: Pipe's decisions. Do not change them without asking him.
4. `docs/PHASES.md`: which phase we are in and what is left.
5. `docs/SPEC.md`: what to build, with formulas, data model, prompt and API.
6. If they exist: the brief `Pentice_Forward-Engineer_Challenge_Type-A.pdf` and `data/*.md`.

If any of these documents contradict each other, the brief wins, then DECISIONS, then SPEC. Tell
Pipe about the contradiction instead of choosing yourself.

## Deadlines

- Base in place: Wed Dec 30, 2026, 12:00 noon Bogota time. After that, only details and extras.
- Submission: no later than Wed Dec 30, 3:00 p.m. Bogota time. Due at 5:10 p.m.
- Build budget: about 4 hours. If a phase goes past 50% of its time, stop and propose what to cut
  according to the priority in `docs/SPEC.md` section 11.

## Cycle per phase (you repeat it without Pipe asking)

1. Read the phase in `docs/PHASES.md` and mark it `[~]` (in progress). Write down the time in
   `TIME_LOG.md`.
2. Write in 3 to 5 lines which files you will create or touch and why. Keep going without waiting,
   unless the phase says "pause before".
3. In `scoring.ts`, `quiz/validate.ts`, `quiz/critical.ts` and `quiz/draw.ts`: tests first, from
   the spec. Run them red, then implement until green.
4. Run `npm run check` (typecheck + tests). Do not continue the phase while it is red.
5. Clean-context review: launch a reviewer subagent (see below) on the phase's diff. Fix what it
   finds or explain why not.
6. **Pipe's pause (mandatory, about 2 minutes):** show him a summary in Spanish with: files
   touched, what each one does in one line, the test output, and one question he could be asked
   in the defense about this phase with its short answer. Wait for his "ok" or his changes. Pipe
   answers for every line of the repo; this pause is so he understands what was done, not so he
   reviews line by line.
7. With the ok: small commit (message in English), entry in `AI_LOG.md`, end time in
   `TIME_LOG.md`, mark `[x]` in `docs/PHASES.md`.
8. If there was a mistake by you or by a tool during the phase, write it down in
   `docs/LEARNINGS.md` before moving on to the next one.

## Subagents

- **test-writer** (scoring and validation phases): receives only the spec section, not the
  code. Writes the tests. That way they test the spec and not the implementation.
- **reviewer** (close of each phase): clean context, receives the spec, DECISIONS and the diff.
  Looks for bugs, brief requirements not covered, and secrets. If the code review skill is
  installed, use it.
- **readme** (final phase): drafts the README from the spec, DECISIONS, AI_LOG and TIME_LOG.
  Pipe edits it.
- The core runs in sequence. Only in parallel: deterministic generator and reports, once the
  database exists.

## Rules that are never broken

- Code, comments, README, commits and AI_LOG in English. Messages to Pipe in Spanish, without
  emojis and without long dashes.
- `docs/SPEC.md`, `docs/DECISIONS.md` and `docs/PHASES.md` are in English and go in the public
  repo. `docs/LEARNINGS.md` stays out of the repo (it is in `.gitignore`).
- No secrets in versioned files. Only names in `.env.example`. Never `--no-verify`.
- Do not install dependencies outside `docs/SPEC.md` section 4 without Pipe's yes. Not skills,
  plugins or tool packages either: propose them to him and wait for his yes.
- Do not change a decision in `docs/DECISIONS.md`. If you think it is wrong, tell Pipe with your
  reason.
- Do not mark a phase done without `npm run check` green and Pipe's pause.
- Small functions with clear names. If a function needs a paragraph to explain itself, split it.
- Nothing is published, uploaded or sent (GitHub, Supabase, email to Pentice) unless Pipe asks
  for it.

## Format of `docs/LEARNINGS.md`

```
## YYYY-MM-DD HH:MM - phase N
What happened: ...
Why: ...
Rule to avoid repeating it: ...
```

## Format of `AI_LOG.md` (goes to the repo and the README)

```
## HH:MM - Phase N - short title
Tool: Claude Code | Asked: ... | Accepted: ... | Changed or rejected: ... and why
```
