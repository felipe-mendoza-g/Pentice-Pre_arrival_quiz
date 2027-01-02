# Time log

Bogota time. Planning on Dec 28, about 1 h 30 min, is not included in this table. Start and end are clock times, so they
include the waits for Pipe's ok. TIME SPENT in the README does not count those waits.

| Phase | Date | Start | End | Notes |
| --- | --- | --- | --- | --- |
| 0. Startup and tools | 2026-12-29 | 10:37 | 11:26 | Groq key pending, added at the start of phase 3 |
| 1. Scoring | 2026-12-29 | 11:26 | 11:43 | |
| 2. Schema and validation | 2026-12-29 | 11:43 | 11:57 | Includes four rules added at the pause |
| 3. LLM and generation | 2026-12-29 | 11:57 | 12:58 | Includes the real test with Groq and four changes from the pause |
| 4. Database | 2026-12-29 | 12:58 | 14:32 | Also tested on a temporary Postgres 16 |
| 5. Bank and draw | 2026-12-29 | 14:32 | 14:57 | Includes the wait for Pipe's ok |
| 6. API and security | 2026-12-29 | 14:57 | 15:16 | Includes the wait for Pipe's ok |
| 7. Reports | 2026-12-29 | 15:16 | 15:43 | Includes the wait for Pipe's ok and the change to one attempt per building |
| 8. Real test | 2026-12-29 | 15:43 | 16:03 | Includes the wait for Pipe's ok |
| Fixed id per building | 2026-12-29 | 16:27 | 16:35 | Proposed by Pipe before phase 9; the README draft started in parallel |
| 9. README | 2026-12-29 | 16:35 | 16:47 | Includes the wait for Pipe's ok |
| E3. Second LLM that reviews the questions | 2026-12-29 | 16:47 | 17:31 | Includes the tests with real questions and two pauses with Pipe |
| E1. Retake | 2026-12-29 | 17:31 | 17:44 | Includes the wait for Pipe's ok |
| Full review before the submission | 2026-12-29 | 17:44 | 19:04 | Two reviews, the fixes that Pipe chose and the wait for Pipe's ok |
| Old rules, retry of the LLM and the example | 2026-12-29 | 19:04 | 19:18 | Pipe's ok came the next morning, at 08:44, and that wait is not included |
| Closing: next steps, times and checks | 2026-12-30 | 08:44 | 09:04 | Two turns, with a wait for Pipe's ok between them |
| E4. Web screen | 2026-12-30 | 10:36 | 10:45 | Pipe's ok came at 11:21, and that wait is not included |
| Last review | 2026-12-30 | 11:32 | 11:36 | |
| README: plan, folders and setup | 2026-12-30 | 15:07 | 15:09 | |
| Change 1: updates when the rules change every week | 2026-12-31 | 11:20 | 11:51 | Branch `change-1`. The wait for Pipe's ok is not included |
| Change 1: the traffic light, its tests with Groq and the review | 2027-01-01 | 18:44 | 19:02 | The tests of the prompts before this are not included |
| Change 1: one letter, the time at the end of a sentence and the second review | 2027-01-01 | 19:05 | 19:17 | |
