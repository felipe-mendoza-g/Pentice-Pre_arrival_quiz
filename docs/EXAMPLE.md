# Example of a real run

Both buildings, from their two public URLs, with Groq and PGlite: `openai/gpt-oss-120b` writes the questions, with low
reasoning effort, and `openai/gpt-oss-20b` reviews them. One server ran both buildings without any change in the code: a
building is only an id and a URL in `HOUSE_RULES_URLS`.

Run once on 2026-12-29 through the HTTP API. The second building was requested one minute after the first, because of
Groq's limit of tokens per minute. The answers below are copied from the responses, with some fields left out; `...`
marks questions that were cut. The guests are invented, and the correct answers shown here come from a local test database.

`/quizzes` and `/reports` need the operations key in `x-ops-token`. Guests do not have it.

## Harbor Lofts

### 1. Operations create the quiz

`POST /quizzes` with `{"building": "harbor-lofts"}` answered 201 in 4.3 seconds, with the review included. The same
request again answered 200 in 27 ms with the same quiz, without using the LLM.

```json
{
  "quizId": "afa2ba17-8075-4774-a942-951f9004e990",
  "reused": false,
  "generatedBy": "llm",
  "questionCount": 12
}
```

### 2. A guest starts

`POST /attempts`, with the first of the 7 questions. The correct answers are not there.

```json
{
  "id": "96188895-0c18-4a06-9200-e11642a25b6e",
  "attemptNo": 1,
  "passRule": "75% or more and all critical questions correct",
  "status": "in_progress",
  "questions": [
    {
      "id": "45462d45-9de4-4108-84de-69cd17f181cb",
      "position": 1,
      "text": "When does the door code arrive for guests?",
      "kind": "single",
      "maxSelections": 1,
      "isCritical": false,
      "options": [
        {
          "id": "0cd52735-4ef3-4895-9c1c-2a2f48752a8d",
          "text": "It is given at the front desk on arrival"
        },
        {
          "id": "55fc0ff3-f491-4dd1-87df-34eb56566a3a",
          "text": "It arrives by SMS two hours before check-in"
        },
        {
          "id": "758bc936-9245-4def-b1f6-c0f09d33db59",
          "text": "It is posted on the door lock"
        },
        {
          "id": "1bbdc120-ba4b-4fd7-972c-6f16aac3ab7a",
          "text": "It is sent the day before arrival"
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
| 1 | When does the door code arrive for guests? | single |  | 4 |
| 2 | What is the cost and request deadline for a late check-out? | single |  | 0 |
| 3 | How much does a parking spot cost and is it included in the reservation? | single |  | 4 |
| 4 | What is the maximum vehicle height that fits in the garage? | single |  | 4 |
| 5 | Which statements about pets are correct? | multi |  | 4 |
| 6 | What happens if there are two noise complaints during a stay? | single | yes | 4 |
| 7 | What must you avoid using during a fire alarm? | single | yes | 4 |

Reservation `STAY-1002`: **100%, passed** (final score 4.0000 of 4).

| # | Question | Kind | Critical | Points |
| --- | --- | --- | --- | --- |
| 1 | When does the door code arrive for guests? | single |  | 4 |
| 2 | What is the cost and request deadline for a late check-out? | single |  | 4 |
| 3 | How much does a parking spot cost and is it included in the reservation? | single |  | 4 |
| 4 | What is the maximum vehicle height that fits in the garage? | single |  | 4 |
| 5 | Which statements about pets are correct? | multi |  | 4 |
| 6 | What happens if there are two noise complaints during a stay? | single | yes | 4 |
| 7 | What must you avoid using during a fire alarm? | single | yes | 4 |

Only after submitting, a guest sees the correct answer and the rule of each question:

```json
{
  "text": "What is the cost and request deadline for a late check-out?",
  "options": [
    {
      "id": "061b85c6-4c63-4cb5-b465-198876e94356",
      "text": "No fee, request at any time"
    },
    {
      "id": "fcddc7ea-48a9-4fbf-bd8f-764b5f11b6bf",
      "text": "$40 per hour, request before 8:00 PM the night before"
    },
    {
      "id": "37f51b47-df62-4d5c-b90e-63e56b256836",
      "text": "$40 flat fee, request at check-out"
    },
    {
      "id": "d1dbe25e-7cfb-4f2a-b544-af18631b464b",
      "text": "$20 per hour, request any time"
    }
  ],
  "selectedOptionIds": [
    "061b85c6-4c63-4cb5-b465-198876e94356"
  ],
  "score": 0,
  "correctOptionIds": [
    "fcddc7ea-48a9-4fbf-bd8f-764b5f11b6bf"
  ],
  "section": "Check-in and check-out",
  "quote": "Late check-out costs $40 per hour and must be requested before 8:00 PM the night before."
}
```

### 4. Reports

`GET /reports/most-missed?building=harbor-lofts` (2 submitted attempts):

```json
{
  "building": {
    "id": "harbor-lofts",
    "name": "Harbor Lofts"
  },
  "quizId": "afa2ba17-8075-4774-a942-951f9004e990",
  "submittedAttempts": 2,
  "questions": [
    {
      "id": "04b15c7e-9b23-4809-973a-8e8cfaf1585b",
      "text": "What is the cost and request deadline for a late check-out?",
      "section": "Check-in and check-out",
      "quote": "Late check-out costs $40 per hour and must be requested before 8:00 PM the night before.",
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

`GET /reports/guests?building=harbor-lofts&reservationCode=stay 1001`, for the front desk. The
code is written differently on purpose: case, spaces and symbols are ignored.

```json
{
  "building": {
    "id": "harbor-lofts",
    "name": "Harbor Lofts"
  },
  "attemptId": "96188895-0c18-4a06-9200-e11642a25b6e",
  "attemptNo": 1,
  "reservationCode": "STAY-1001",
  "lastName": "Lopez",
  "submittedAt": "2026-12-30T00:16:24.989Z",
  "finalPct": 88.4,
  "passed": true,
  "missedRules": [
    {
      "question": "What is the cost and request deadline for a late check-out?",
      "section": "Check-in and check-out",
      "quote": "Late check-out costs $40 per hour and must be requested before 8:00 PM the night before.",
      "isCritical": false,
      "score": 0
    }
  ]
}
```

## Pine Court

### 1. Operations create the quiz

`POST /quizzes` with `{"building": "pine-court"}` answered 201 in 2.6 seconds, with the review included. The same
request again answered 200 in 25 ms with the same quiz, without using the LLM.

```json
{
  "quizId": "d3abe03d-7477-475b-b44f-b27f280e842d",
  "reused": false,
  "generatedBy": "llm",
  "questionCount": 11
}
```

### 2. Two guests submit

Reservation `STAY-1001`: **81.3%, not passed** (final score 3.2531 of 4).
This is above 75%, but question 7 is critical and was missed, so the guest does not pass.

| # | Question | Kind | Critical | Points |
| --- | --- | --- | --- | --- |
| 1 | What time does check‑in begin? | single |  | 4 |
| 2 | What must you do with the keys at check‑out? | single |  | 4 |
| 3 | When may visitors stay in the building? | single |  | 4 |
| 4 | What are the pool’s operating hours? | single |  | 4 |
| 5 | Which pets are allowed and under what conditions? | single |  | 4 |
| 6 | What is the fee for a second car without a permit? | single | yes | 4 |
| 7 | What is the penalty for smoking in a unit? | single | yes | 0 |

Reservation `STAY-1002`: **87.2%, passed** (final score 3.4898 of 4).

| # | Question | Kind | Critical | Points |
| --- | --- | --- | --- | --- |
| 1 | What time does check‑in begin? | single |  | 4 |
| 2 | What must you do with the keys at check‑out? | single |  | 4 |
| 3 | When may visitors stay in the building? | single |  | 0 |
| 4 | What are the pool’s operating hours? | single |  | 4 |
| 5 | Which pets are allowed and under what conditions? | single |  | 4 |
| 6 | What is the fee for a second car without a permit? | single | yes | 4 |
| 7 | What is the penalty for smoking in a unit? | single | yes | 4 |

### 3. The retake

`POST /attempts/:id/retake` for `STAY-1001` answered 201 with attempt number 2: the missed question, and the 4 questions of the bank
that this guest had not seen. It does not repeat the ones answered well.

| # | Question | Critical |
| --- | --- | --- |
| 1 | What is the cost for a lockout after 11:00 PM? |  |
| 2 | What must be done with waste bags? |  |
| 3 | When can laundry be used? |  |
| 4 | What is the penalty for smoking in a unit? | yes |
| 5 | What are the consequences of a missing key? | yes |

### 4. Report for the front desk

`GET /reports/guests?building=pine-court&reservationCode=stay 1001`, for the front desk, before the retake. The
code is written differently on purpose: case, spaces and symbols are ignored.

```json
{
  "building": {
    "id": "pine-court",
    "name": "Pine Court"
  },
  "attemptId": "4d58b3a3-b669-4d98-a81e-53664b2f6476",
  "attemptNo": 1,
  "reservationCode": "STAY-1001",
  "lastName": "Lopez",
  "submittedAt": "2026-12-30T00:17:29.802Z",
  "finalPct": 81.3,
  "passed": false,
  "missedRules": [
    {
      "question": "What is the penalty for smoking in a unit?",
      "section": "Smoking",
      "quote": "Smoking in a unit, on a balcony or by the pool costs a **$250** cleaning fee and may end the stay.",
      "isCritical": true,
      "score": 0
    }
  ]
}
```

## The review by the second LLM

It answers every question by reading only the rules, and a question is rejected when its answer is not the marked one. In
this run it rejected one, from Pine Court. This is its record in `generation_runs.rejected`:

```json
{
  "text": "Which of the following are quiet‑hour restrictions?",
  "chosen": [
    "Hard shoes are prohibited indoors after 9:00 PM"
  ],
  "marked": [
    "Hard shoes are prohibited indoors after 9:00 PM",
    "No loud music after 9:00 PM"
  ],
  "reason": "reviewer_disagrees"
}
```

The rules do ban hard shoes after 9:00 PM, but they say nothing about loud music. The question was wrong and the review was right.

## What this run shows about the limits

The code checks that every question quotes a real rule and has its numbers, but it does not understand meaning. After the
run, every option of the 23 questions was read against the rules. In all of them the marked answer is the best option, but
some are weak:

- Pine Court, "What is the fee for a second car without a permit?": the marked answer is "$12 per night without a permit,
  ticketed by the city". The rule says $12 per night *and* a permit; without it, the city gives a ticket. The answer mixes
  both cases, this question is critical, and the review did not reject it.
- Pine Court, "When can laundry be used?": the options say when it closes, not when it can be used.
- Harbor Lofts, "Which statements about pets are correct?": the marked answer says that service animals need documentation
  before arrival, but not that they must be registered.

This run was kept as it came out, instead of choosing a cleaner one.
