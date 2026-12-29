# Example of a real run

Both buildings, from their two public URLs, with Groq (`openai/gpt-oss-120b`, low reasoning effort) and PGlite.
One server ran both buildings without any change in the code: a building is only a URL in `HOUSE_RULES_URLS`.
Run on 2026-12-29 through the HTTP API, on commit `4febe58`. The answers below are copied from the
responses, with some fields left out; `...` marks questions that were cut. The guests are invented, and the correct
answers shown here come from a local test database.

`/quizzes` and `/reports` need the operations key in `x-ops-token`. Guests do not have it.

## Harbor Lofts

### 1. Operations create the quiz

`POST /quizzes` answered 201 in 4.2 seconds. The same request again answered 200 in 24 ms with the same quiz, without using the LLM.

```json
{
  "quizId": "ec443165-6846-4fa2-8a70-459cdbe24870",
  "reused": false,
  "generatedBy": "llm",
  "questionCount": 11
}
```

### 2. A guest starts

`POST /attempts`, with the first of the 7 questions. The correct answers are not there.

```json
{
  "id": "265cc363-53bd-4bae-92a2-f8c0ad6f13af",
  "passRule": "75% or more and all critical questions correct",
  "status": "in_progress",
  "questions": [
    {
      "id": "a114169d-d330-4082-899c-b699cd52cc94",
      "position": 1,
      "text": "What are the quiet hours?",
      "kind": "single",
      "maxSelections": 1,
      "isCritical": false,
      "options": [
        {
          "id": "0a438502-e659-4ee4-b229-44e548222451",
          "text": "10:00 PM to 9:00 AM"
        },
        {
          "id": "9c346094-b462-4d4e-8cab-34c3d1410219",
          "text": "11:00 PM to 9:00 AM"
        },
        {
          "id": "968b7a7a-e076-45b8-a7fa-a92fbeed4b36",
          "text": "9:00 PM to 7:00 AM"
        },
        {
          "id": "8a650e7e-ef99-4f16-8ac6-45cc146e9a52",
          "text": "10:00 PM to 8:00 AM"
        }
      ],
      "selectedOptionIds": null
    },
    "..."
  ]
}
```

### 3. Two guests submit

Reservation `STAY-1001`: **88.4%, passed** (final score 3.5362 of 4). The missed question is not critical.

| # | Question | Kind | Critical | Points |
| --- | --- | --- | --- | --- |
| 1 | What are the quiet hours? | single |  | 4 |
| 2 | Which vehicles are prohibited from the garage? | single |  | 0 |
| 3 | When must a late check-out be requested? | single |  | 4 |
| 4 | Which statements about smoking are correct? (Select two) | multi |  | 4 |
| 5 | What is the security deposit amount and release timeframe? | single |  | 4 |
| 6 | What happens if a car is parked in the garage without a booking? | single | yes | 4 |
| 7 | What are the consequences of two noise complaints in one stay? | single | yes | 4 |

Reservation `STAY-1002`: **100%, passed** (final score 4.0000 of 4).

| # | Question | Kind | Critical | Points |
| --- | --- | --- | --- | --- |
| 1 | What are the quiet hours? | single |  | 4 |
| 2 | Which vehicles are prohibited from the garage? | single |  | 4 |
| 3 | When must a late check-out be requested? | single |  | 4 |
| 4 | Which statements about smoking are correct? (Select two) | multi |  | 4 |
| 5 | What is the security deposit amount and release timeframe? | single |  | 4 |
| 6 | What happens if a car is parked in the garage without a booking? | single | yes | 4 |
| 7 | What are the consequences of two noise complaints in one stay? | single | yes | 4 |

Only after submitting, a guest sees the correct answer and the rule of each question:

```json
{
  "text": "Which vehicles are prohibited from the garage?",
  "options": [
    {
      "id": "ddd4c0cd-78e2-4543-a065-a51e0ed323e0",
      "text": "Vehicles heavier than 2,000 kg"
    },
    {
      "id": "509b6637-8036-47cc-bc5f-cb30b56bb5ca",
      "text": "Vehicles longer than 5.0 m"
    },
    {
      "id": "09c5aed9-8aa5-429e-b20a-609191fcf2f8",
      "text": "Vehicles taller than 2.0 m"
    },
    {
      "id": "fce98e58-475b-4724-9135-c4bd7636c9e5",
      "text": "Vehicles with a roof rack"
    }
  ],
  "selectedOptionIds": [
    "ddd4c0cd-78e2-4543-a065-a51e0ed323e0"
  ],
  "score": 0,
  "correctOptionIds": [
    "09c5aed9-8aa5-429e-b20a-609191fcf2f8"
  ],
  "section": "Parking",
  "quote": "Vehicles taller than **2.0 m** do not fit in the garage."
}
```

### 4. Reports

`GET /reports/most-missed?sourceUrl=...` (2 submitted attempts):

```json
{
  "quizId": "ec443165-6846-4fa2-8a70-459cdbe24870",
  "sourceUrl": "https://gist.githubusercontent.com/felipe-mendoza-g/c464b717c833d34d9fb8cb9ca7a1d044/raw/31849bbdb9e1f0431c94951f00d029a88cf2f223/house-rules-harbor-lofts.md",
  "submittedAttempts": 2,
  "questions": [
    {
      "id": "57c07dbe-836a-44af-bfb4-babdc5c661e4",
      "text": "Which vehicles are prohibited from the garage?",
      "section": "Parking",
      "quote": "Vehicles taller than **2.0 m** do not fit in the garage.",
      "isCritical": false,
      "timesShown": 2,
      "misses": 1,
      "fullyRight": 1,
      "missRatePct": 50
    },
    "..."
  ]
}
```

`GET /reports/guests?sourceUrl=...&reservationCode=stay 1001`, for the front desk. The
code is written differently on purpose: case, spaces and symbols are ignored.

```json
{
  "attemptId": "265cc363-53bd-4bae-92a2-f8c0ad6f13af",
  "sourceUrl": "https://gist.githubusercontent.com/felipe-mendoza-g/c464b717c833d34d9fb8cb9ca7a1d044/raw/31849bbdb9e1f0431c94951f00d029a88cf2f223/house-rules-harbor-lofts.md",
  "reservationCode": "STAY-1001",
  "lastName": "Lopez",
  "submittedAt": "2026-12-29T20:44:07.656Z",
  "finalPct": 88.4,
  "passed": true,
  "missedRules": [
    {
      "question": "Which vehicles are prohibited from the garage?",
      "section": "Parking",
      "quote": "Vehicles taller than **2.0 m** do not fit in the garage.",
      "isCritical": false,
      "score": 0
    }
  ]
}
```

## Pine Court

### 1. Operations create the quiz

`POST /quizzes` answered 201 in 3.8 seconds. The same request again answered 200 in 22 ms with the same quiz, without using the LLM.

```json
{
  "quizId": "d212b05c-546a-43a6-bb8d-5d664667a70d",
  "reused": false,
  "generatedBy": "llm_topped_up",
  "questionCount": 12
}
```

`llm_topped_up`: Groq answered the request for more questions with a rate limit error, so the last 2 questions of the
bank were written without the LLM, from the same rules.

### 2. Two guests submit

Reservation `STAY-1001`: **81.3%, not passed** (final score 3.2531 of 4).
This is above 75%, but question 7 is critical and was missed, so the guest does not pass.

| # | Question | Kind | Critical | Points |
| --- | --- | --- | --- | --- |
| 1 | What must you do with the keys at check-out? | single |  | 4 |
| 2 | Which statements about pets are correct? | multi |  | 4 |
| 3 | When are visitors allowed to stay without being turned away? | single |  | 4 |
| 4 | Which of the following are true about waste disposal? | single |  | 4 |
| 5 | When can you request a late check-out without extra charge? | single |  | 4 |
| 6 | When can you park a second car without a ticket? | single | yes | 4 |
| 7 | Which of the following actions will end a guest's stay? | single | yes | 0 |

Reservation `STAY-1002`: **87.2%, passed** (final score 3.4898 of 4).

| # | Question | Kind | Critical | Points |
| --- | --- | --- | --- | --- |
| 1 | What must you do with the keys at check-out? | single |  | 4 |
| 2 | Which statements about pets are correct? | multi |  | 4 |
| 3 | When are visitors allowed to stay without being turned away? | single |  | 0 |
| 4 | Which of the following are true about waste disposal? | single |  | 4 |
| 5 | When can you request a late check-out without extra charge? | single |  | 4 |
| 6 | When can you park a second car without a ticket? | single | yes | 4 |
| 7 | Which of the following actions will end a guest's stay? | single | yes | 4 |

### 3. Report for the front desk

`GET /reports/guests?sourceUrl=...&reservationCode=stay 1001`, for the front desk. The
code is written differently on purpose: case, spaces and symbols are ignored.

```json
{
  "attemptId": "3c2301cc-1400-4fe6-a001-449ca7c2c5fd",
  "sourceUrl": "https://gist.githubusercontent.com/felipe-mendoza-g/c464b717c833d34d9fb8cb9ca7a1d044/raw/31849bbdb9e1f0431c94951f00d029a88cf2f223/house-rules-pine-court.md",
  "reservationCode": "STAY-1001",
  "lastName": "Lopez",
  "submittedAt": "2026-12-29T20:44:11.502Z",
  "finalPct": 81.3,
  "passed": false,
  "missedRules": [
    {
      "question": "Which of the following actions will end a guest's stay?",
      "section": "Quiet",
      "quote": "The second ends the stay.",
      "isCritical": true,
      "score": 0
    }
  ]
}
```

## What this run shows about the limits

Every question quotes a real rule and has the right numbers, because the code checks that. But validation does not
understand meaning, and reading the 23 questions one by one showed weak ones. In Pine Court:

- "When can you request a late check-out without extra charge?": its correct answer costs $50, so no option is right.
- "Which of the following actions will end a guest's stay?": the correct answer is the second noise complaint, but one
  wrong option, smoking in the pool area, *may* end the stay according to the rules. This question is critical.
- "When can you park a second car without a ticket?": the wrong option about the street is not covered by the rules.
- The quote "The second ends the stay." is a full sentence, but alone it does not say that it is about noise.

In Harbor Lofts, two questions of the bank came from the same sentence and one shows the answer of the other. Only one
of them is in the first attempt. After this run, the validation also rejects a second question about the same sentence.

This run was kept as it came out, instead of choosing a cleaner one. A second LLM that reviews the questions is the
first extra planned in `docs/PHASES.md`, and it is not built yet.

Groq answered the request for more Pine Court questions with a rate limit error, seconds after the calls for Harbor
Lofts. The quiz was completed without the LLM instead of failing.
