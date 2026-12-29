# AI log

What was asked of the AI, what was accepted, and what was changed or rejected and why.

## 10:37 - Phase 0 - Plan check before coding
Tool: Claude Code (Opus 5.6) | Asked: read the brief, spec and decisions, and report contradictions | Accepted: critical reserve questions can fill a retake, at most 4 critical questions per bank, never use a quiz built from old rules | Changed or rejected: the AI-assisted plan claimed that a bank of 11 always gives a retake of at least 5 questions, which was false (it could be 3); the AI proposed accepting a shorter retake, and Pipe instead required at least 8 non-critical questions per bank

## 11:26 - Phase 0 - Config, dependencies and skills
Tool: Claude Code | Asked: finish the project setup and install the two approved skills | Accepted: `src/config.ts` with tests written first, the Fastify and Vitest skills, Node 22.12+ in the spec | Changed or rejected: the first version accepted an LLM base URL without https and a list of rules URLs split with the wrong separator; the reviewer agent found both and they now fail at startup with a test each
