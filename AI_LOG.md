# AI log

What was asked of the AI, what was accepted, and what was changed or rejected and why.

## 10:37 - Phase 0 - Plan check before coding
Tool: Claude Code (Opus 5.6) | Asked: read the brief, spec and decisions, and report contradictions | Accepted: critical reserve questions can fill a retake, at most 4 critical questions per bank, never use a quiz built from old rules | Changed or rejected: the AI-assisted plan claimed that a bank of 11 always gives a retake of at least 5 questions, which was false (it could be 3); the AI proposed accepting a shorter retake, and Pipe instead required at least 8 non-critical questions per bank

## 11:26 - Phase 0 - Config, dependencies and skills
Tool: Claude Code | Asked: finish the project setup and install the two approved skills | Accepted: `src/config.ts` with tests written first, the Fastify and Vitest skills, Node 22.12+ in the spec | Changed or rejected: the first version accepted an LLM base URL without https and a list of rules URLs split with the wrong separator; the reviewer agent found both and they now fail at startup with a test each

## 11:43 - Phase 1 - Scoring
Tool: Claude Code | Asked: scoring formulas, with tests written by an agent that only saw the spec | Accepted: the formulas; a second agent compared 9,720 score combinations with an independent calculation and found no difference | Changed or rejected: the code compared the exact percentage with 75, so 74.96% was shown as 75.0% and failed; Pipe decided to compare the rounded value. The spec stored weights as `numeric`, which arrives as text and gave a `NaN` score; it is now `double precision`, and scoring rejects weights that are not numbers

## 11:57 - Phase 2 - Validation of the LLM output
Tool: Claude Code | Asked: check every LLM question against the rules text, with tests written by an agent that only saw the spec | Accepted: one check per rule with a reason for each rejection, and critical questions decided by code | Changed or rejected: the first version passed its tests but accepted a heading or "$25" cut from "$250" as a quote, and rejected good quotes that ended in their own period; a reviewer agent found it by trying 42 realistic questions. Pipe approved four extra rules: critical from the full sentence, section set by code, no near repeats, no two options with the same value
