# Guided-step API (frontend ↔ backend)

Guided lessons record each move separately. The browser shows feedback immediately from its own engine checkpoint. The backend records each move and returns a server-calculated result. A lesson is never graded as one whole-exercise submission.

The backend package lives on the `FMuss/game-backend` branch under `backend/`. Its `API.md` is the authoritative description of the route, envelope, errors, and rate limits. This page covers what the frontend relies on.

## Content identity

- Game: `memory-map`. Each guided level uses the `guided-step` grader, set per level. The game's own grader applies to levels that do not name one.
- Each lesson in `content/puzzles.json` becomes one backend level: `levelId = "guided-" + lesson.id` (for example `guided-lifetime`), with `levelVersion` equal to the file's top-level `version`.
- Public config: `{ "kind": "guided-step", "lessonId", "title", "stepCount" }`.
- The private solution is generated from `content/puzzles.json`. For each step it stores the line, the authored choices, the correct choice (the first authored one), the target, `errors`, `hint`, and `targetError` when present. The frontend shuffles the display order.
- To regenerate the seed after changing lessons, run `npm --prefix backend run seed:guided -- <path to content/puzzles.json>`. Bump `version` for a content release.

## Submission

`POST /submissions` uses the same envelope, authentication, idempotency, and rate limit as other submissions:

```json
{
  "submissionId": "uuid, one per deliberate placement",
  "gameId": "memory-map",
  "levelId": "guided-lifetime",
  "levelVersion": 2,
  "answer": { "stepIndex": 4, "choice": "delete numberPtr", "target": "heap:0" }
}
```

- `choice` is the card label exactly as authored. `target` is the destination ID the move was dropped on: `stack`, `heap`, `heap:N`, `heap:N:M`, `frame:NAME`, `object:FRAME:NAME`, and so on.
- Unknown fields are rejected, and `stepIndex` must be an integer within the lesson.

## Result feedback

```json
{
  "correct": false,
  "score": 0,
  "feedback": {
    "kind": "guided-step",
    "stepIndex": 4,
    "stepCount": 8,
    "status": "wrong_choice",
    "message": "This action frees an array. Check whether the object is a single value or an array."
  }
}
```

- `status` is one of:
  - `correct`
  - `wrong_choice`: the operation is not right for this line.
  - `wrong_target`: the operation is right, but the destination is wrong.
  - `unknown_choice`: the label is not offered on this step.
- `message` is the authored `errors[index]` text for a wrong choice, or the step's `targetError` for a wrong destination. Otherwise it is a specific default. Messages never name the correct choice or a destination ID.
- A correct move scores `round(100 * (stepIndex + 1) / stepCount)`, and a wrong move scores 0. Progress `best_score` is therefore the furthest step reached.
- A level is completed when an attempt scores 100, which is a correct final step. Wrong moves increase `attempt_count` but never lower the best score.
- Steps are graded independently. The server does not require earlier steps to have been recorded.

## Frontend behavior

- `src/api.js` posts every guided move in the background. That includes correct moves, wrong choices, and wrong destinations. Recording never blocks or delays feedback.
- Each deliberate move gets a new `submissionId`. Transport retries reuse it: two retries on network errors, 408, 429, or 5xx.
- Configure the API at build time with `MEMORY_MAPPER_API` (base URL), `MEMORY_MAPPER_ANON_KEY`, and `MEMORY_MAPPER_TOKEN`. When these are unset, and always in the portable build, the app makes no network requests.
- A small badge shows Offline, Saving…, Saved, or Not saved. When online, the lesson menu shows recorded progress from `GET /progress?gameId=memory-map`.
- Step back is local navigation and does not delete recorded attempts.
- The token is built into the bundle, so use only local demo tokens until a sign-in flow exists.

## Local demo without Docker

On the backend branch, `npm --prefix backend run dev:local` starts a Node HTTP server on `127.0.0.1:54329`. The server wraps the real `game-api` handler with a PGlite store that runs the real migrations and seeds. It accepts the fixed bearer token `demo-student`, and allows the origins `http://127.0.0.1:4173` and `http://localhost:4173`. It refuses to start when `NODE_ENV=production` and is not part of the deployed function.

Run the frontend against it:

```sh
MEMORY_MAPPER_API=http://127.0.0.1:54329/functions/v1/game-api MEMORY_MAPPER_ANON_KEY=demo-anon-key MEMORY_MAPPER_TOKEN=demo-student npm run dev
```

This has not been verified against a real Supabase stack (Auth, PostgREST, Deno). See the backend's `README.md`.
