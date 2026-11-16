# Game API contract

Base: `<supabase-url>/functions/v1/game-api`. The Docker-free demo server (`npm run dev:local`, see README) serves the same routes at `http://127.0.0.1:54329/functions/v1/game-api`.

Requests through the Supabase gateway include `apikey: <publishable-or-anon-key>`. Protected routes also include `Authorization: Bearer <user-access-token>`. A project key is not a user session. The function verifies user sessions through Auth `getUser`; it never trusts a client-supplied user ID or decoded, unverified claims.

## Routes

| Method/path | User session | Response |
|---|---|---|
| `GET /health` | No | `{status:"ok", apiVersion:1}`; liveness only, not a database availability check |
| `GET /games` | No | `{games:[{id,title,description,status,submissionSupported}]}` |
| `GET /games/:gameId/levels` | No | `{levels:[PublicLevel]}`; planned games return an empty array |
| `GET /levels/:levelId?version=1` | No | `{level:PublicLevel}`; omitted version selects the published version |
| `POST /submissions` | Yes | Calculated result and updated progress; `201` new, `200` replay |
| `GET /progress?gameId=memory-map` | Yes | `{progress:[Progress]}` for the caller; game filter optional |
| `GET /leaderboard` | Yes | `{games:[{id,title}], entries:[{rank,name,total,byGame,isYou}], you}` for any role; top 50 students, `you` is the caller's row or `null` |

The leaderboard ranks students only. A student's total is the number of distinct levels with a completed progress row (any version) whose level currently has a published version in an active game. Ties on total and the time that total was reached share a rank. User IDs are never returned.

Unknown or repeated query parameters are rejected. IDs use lowercase letters, digits, and hyphens. Version numbers are positive 32-bit integers. Catalog and progress reads currently use the Supabase API's configured 1,000-row cap, suitable for the initial small level catalog; add explicit pagination before growing an individual result set beyond that size.

`PublicLevel` follows `contracts.ts`: `id`, `version`, `game_id`, `title`, `sort_order`, and `public_config`. No solution, revision token, or expected-answer array is returned by the catalog API. The source code naturally contains the information students need to solve an exercise; this is a practice platform, not a claim of hidden or cheat-proof answers.

## Memory-game submission

```json
{
  "submissionId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "gameId": "memory-map",
  "levelId": "memory-map-01",
  "levelVersion": 1,
  "answer": {
    "placements": [
      {"slotId":"x", "value":"5"},
      {"slotId":"ptr", "value":"0x1000"},
      {"slotId":"arr", "value":"0x2000"},
      {"slotId":"arr0", "value":"10"},
      {"slotId":"arr1", "value":"20"},
      {"slotId":"arr2", "value":"30"}
    ]
  }
}
```

Generate `submissionId` once for each deliberate check, and reuse it only when retrying that same request. Never regenerate it for a transport retry. Do not retry `546` or a body with `WORKER_LIMIT`: the function ran out of memory or CPU, and the same answer would again; `src/game-api.js` reports it as not saved. It is scoped to the user. Object key order is ignored by hashing; array order and value string representation are significant. A changed payload with the same ID is a conflict, not a replacement.

Empty cells are omitted from `placements`, not sent as null. An empty placements array is a valid incomplete check. Values must be strings: signed 32-bit decimal integers or `0x` hexadecimal addresses up to 64 bits. Hex case/leading zeros compare numerically during grading. Duplicate destination IDs, unknown cells, malformed values, and extra answer fields are rejected. Repeated values at different destinations are allowed. Tile IDs are frontend identities; they are not used to claim correctness or enforce a one-use value pool.

The grading checkpoint is immediately before deletion. The current grader evaluates scalar placements against an authored expected state; it does not execute C++, validate arbitrary code edits, or grade every state of the demonstration walkthrough.

## Result

```json
{
  "attemptId": "server-generated-uuid",
  "submissionId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "gameId": "memory-map",
  "levelId": "memory-map-01",
  "levelVersion": 1,
  "createdAt": "server timestamp",
  "correct": true,
  "score": 100,
  "feedback": {
    "kind": "memory-map",
    "correctCount": 6,
    "totalCount": 6,
    "cells": [{"slotId":"x","status":"correct","message":"Correct."}]
  },
  "progress": {
    "gameId":"memory-map",
    "levelId":"memory-map-01",
    "levelVersion":1,
    "completed":true,
    "bestScore":100,
    "lastScore":100,
    "attemptCount":1,
    "firstCompletedAt":"server timestamp",
    "updatedAt":"server timestamp"
  },
  "replayed":false
}
```

The shortened example shows one feedback cell; real memory responses include all six. Cell states are `correct`, `misplaced`, `wrong_type`, and `missing`. `misplaced` means the type fits but the value is incorrect at that checkpoint; it does not promise that the value is correct somewhere else.

An idempotent replay returns the original attempt/result and current progress, without increasing attempt count. Best score/completion survive weaker later attempts. Completion is set by an attempt scoring 100; a grader may report a correct partial move (guided steps) below 100. A new level version has separate progress; historic attempts retain their original result.

## Guided-step submission

Each guided lesson in `content/puzzles.json` is published as one level of the `memory-map` game: `levelId = "guided-" + lesson.id`, `levelVersion` = the file's top-level `version`, level grader key `guided-step`. The backend records **one move per submission**. It never grades a whole lesson at once, and the browser's own engine checkpoint remains the immediate source of feedback.

Public configuration from `GET /games/memory-map/levels` or `GET /levels/guided-lifetime`:

```json
{"kind":"guided-step","lessonId":"lifetime","title":"What survives a return?","stepCount":8}
```

The expected choice, destination, authored `errors`/`targetError` messages, and hints are a private solution and are not returned. (The frontend already ships the lesson content, so this is practice integrity, not secrecy.)

```json
{
  "submissionId": "uuid, one per deliberate placement",
  "gameId": "memory-map",
  "levelId": "guided-lifetime",
  "levelVersion": 2,
  "answer": {"stepIndex": 5, "choice": "delete numberPtr", "target": "heap:0"}
}
```

- `stepIndex`: integer from 0 to `stepCount - 1`.
- `choice`: the operation label exactly as authored (1-120 characters, no control characters). Comparison is exact and case-sensitive.
- `target`: the destination ID the piece was dropped on, such as `stack`, `heap`, `heap:0`, `heap:0:1`, `frame:main`, `object:main:numberPtr` (pattern `[A-Za-z0-9_][A-Za-z0-9_:.[]-]{0,127}`).
- Exactly these three fields; anything else, or an out-of-range step, is `422 INVALID_ANSWER`.

The example is a wrong move (`delete[] numberPtr` instead of `delete numberPtr`); the correct move for step 5 of 8 scores `round(100 * 6 / 8) = 75`.

Result `feedback` (the rest of the result envelope is the same as above):

```json
{"kind":"guided-step","stepIndex":5,"stepCount":8,"status":"wrong_choice",
 "message":"This action frees an array. Check whether the object is a single value or an array."}
```

| `status` | Meaning | `correct` | `score` |
|---|---|---|---|
| `correct` | Right operation on the right destination | true | `round(100 * (stepIndex + 1) / stepCount)` |
| `wrong_choice` | An offered operation that is not right for this line | false | 0 |
| `wrong_target` | Right operation, wrong destination | false | 0 |
| `unknown_choice` | Label not offered on this step | false | 0 |

The operation is checked before the destination, as in the frontend. `wrong_choice` uses the authored `errors[index]` message for that choice's index in the authored `choices` array when one exists; otherwise, and for the other statuses, a fixed default is used. `wrong_target` uses the step's authored `targetError` when present. Defaults never name the correct piece or destination. Authored messages are used verbatim: tests check that no current wrong-choice message names the expected piece and that no message contains a structured destination ID (`heap:0`, `frame:main`, `object:main:p`); some `targetError` texts for `stack` destinations mention the stack in prose, which is the authors' choice. `correct` is about this move, not the lesson.

Progress for guided levels: `bestScore` is the furthest correct step reached (a correct earlier step does not lower it); `completed` becomes true only when the last step is answered correctly (score 100). Wrong moves add to `attemptCount` and set `lastScore` to 0 without lowering `bestScore`. Every move, including wrong ones, counts toward the 30-per-60-seconds cap. Steps are graded independently: the server does not require earlier steps to have been recorded first. Step back in the UI is local navigation and does not remove recorded attempts.

## Treasure-map submission

Game `treasure-map` (Point the Way to Treasure, grader key `pick-target`) publishes the three problems of `content/treasure.json` as levels `treasure-ex1-p1`..`treasure-ex1-p3`, version 1, from `supabase/seed-treasure.sql`. Public configuration names the pointer and each chest's address, never the answer:

```json
{"kind":"pick-target","pointer":{"name":"map","address":"0x00500BA1"},"targets":[{"id":"chest1","name":"chest_1","address":"0x00500BA1"},{"id":"chest2","name":"chest_2","address":"0x001200FF"}]}
```

The answer is exactly `{ "choice": "<target id>" }`; an unlisted choice or any extra field answers `422 INVALID_ANSWER`. The private solution is `{ "choice": "chest1" }`, and the level is a configuration error unless that target's address equals the pointer's. Feedback is `{ "kind": "pick-target", "choice", "status": "correct" | "wrong_target", "message" }`; score is 100 or 0, so one correct answer completes the level. The browser records one submission per **Open chest** and reads `GET /progress?gameId=treasure-map`.

## Memory Leak Fix-It submission

Game `memory-leaks` (grader key `leak-fix`) publishes the five exercises of `content/memory-leaks.json` as levels `memory-leaks-<id>`, version 1, from the generated `supabase/seed-memory-leaks.sql`. The seed replaces the former `game-3` placeholder (kept only if it has levels). Public configuration is the starter program and nothing else:

```json
{"kind":"leak-fix","title":"A score that never gets released","prompt":"…","code":"int main() {\n  int* score = new int(42);\n  int result = *score;\n  return result;\n}"}
```

The private solution is the reference fix, `{ "code": "<full program>" }`. The answer is exactly `{ "code": "<full program>" }`: a string of 1 to 12,000 characters with no control characters other than tab and line breaks. Anything else answers `422 INVALID_ANSWER`. The whole request must still fit the 16 KiB body limit.

**The server runs the program.** The grader runs the submitted program in the same Lobster engine as the browser (`lobster-vis@1.0.34`; `_shared/lobster/` is a test-checked copy of `src/leak-check.js` and `src/engine.js`), runs the reference fix for the expected result, and runs the starter for the allocations a fix must keep. The starter comes from the level's public configuration (`public_config.code`), the same program the student received, so this check needs no private data. The browser runs it with the same starter. Reference results and starter profiles are cached per function instance.

The engine's limits bound the work, and each runs before Lobster allocates the memory involved:

- 20,000 steps, 32 frames, and 1 second of wall time per check (read every 64 steps).
- 32 KiB per object (static, stack, temporary, or heap; arrays included), 32 KiB of globals, 32 KiB of stack, and 32 KiB of live heap. Heap arrays may have at most 256 elements.
- 65,536 declared array elements in total, checked while compiling, because Lobster expands array initialization per element.
- 50,000 objects created per run, counting each element and member, because Lobster keeps freed objects reachable.
- 64 KB of output.

Exceeding a limit is a `runtime_error` with its own message, such as "The program declares an array of 10,000,000 elements (40,000,000 bytes). Each object in this sandbox is limited to 32 KiB (32,768 bytes)." An unexpected failure inside the checker answers `422 INVALID_ANSWER` ("The program could not be checked within the server's limits. Simplify it and try again.") rather than a 500.

Checks run in this order:

| `status` | When | Example message |
| --- | --- | --- |
| `compile_error` | The program does not compile | `The program does not compile. Line 3: …` |
| `runtime_error` | Undefined behavior, a crash, a failed assertion, a step/frame/heap limit, or input with `cin` | `Line 5 deletes memory that was already freed. Delete each allocation exactly once.` |
| `leaked` | A heap object is still allocated after `main` returns | `The program finishes, but 1 allocation is never freed: the int[3] created on line 2.` |
| `removed_allocation` | The run makes fewer allocations than the starter, or lacks one of its allocated types (a multiset of types such as `int[3]`, `int`, `Record`; extra freed allocations are allowed) | `Your program no longer allocates the int[3] that the original creates. Keep the allocation and free it.` |
| `wrong_result` | `main` returns a different or invalid value (such as one read after `delete`), or prints different output, than the reference. The expected value and output are never shown. | `No memory leaks, but main returns 0, a different value than the original program. A fix should only add cleanup.` |
| `correct` | None of the above | `Every allocation is freed, and main still returns 42.` |

Double `delete`, `delete` on memory from `new[]`, `delete[]` on a single object, and deleting an address that did not come from `new` each have their own `runtime_error` message. A `main` without `return` returns 0.

```json
{"kind":"leak-fix","status":"leaked","message":"…","leaks":[{"type":"int","size":4,"line":2}]}
```

`leaks` lists allocations still live after `main` returned: type, size in bytes, and the line of their `new` (or `null`). Score is 100 or 0, so one correct fix completes the level. The browser runs the same check first for immediate feedback, and alone when offline. With a backend it posts one submission per **Check fix**, and the server's verdict is the one recorded. A level whose reference fails or leaks, or whose starter cannot run, is `500 INVALID_LEVEL_CONFIGURATION`.

## Instructor levels

Every route below needs a bearer token. Instructor routes answer `403 NOT_INSTRUCTOR` for other accounts. A level that is missing or belongs to someone else answers `404 LEVEL_NOT_FOUND`.

| Route | Purpose |
| --- | --- |
| `GET /me` | `{ id, role }` for the signed-in account. `role` is `student`, `instructor`, or `admin`. |
| `GET /instructor/levels` | The account's levels, one row each, showing the newest version. |
| `POST /instructor/levels` | Creates a draft. The server chooses the ID. Answers 201. |
| `POST /instructor/levels/:id/draft` | Updates the draft. If the newest version is published or retired, starts a new draft version. |
| `POST /instructor/levels/:id/publish` | Publishes the newest version and retires the one it replaces. |
| `POST /instructor/levels/:id/retire` | Removes the level from the catalog. Attempts and progress are kept. |

Create and draft requests may be up to 256 KiB:

```json
{ "gameId": "memory-map", "title": "Swap", "objective": "", "lesson": { "source": "...", "steps": [] }, "authoring": { "hidden": {}, "edits": {} } }
```

`gameId` must be `memory-map` or `memory-leaks`; other games, including `treasure-map`, answer `404 GAME_NOT_FOUND`. A Memory Leak Fix-It level has its own body:

```json
{ "gameId": "memory-leaks", "title": "Lost total", "prompt": "Free the heap value before main returns.", "code": "<starter program>", "solution": "<reference fix>" }
```

The title is up to 120 characters, the prompt 1 to 300, and each program 1 to 12,000. **The server runs both programs** before saving: the starter must compile, run, and leak, and the solution must pass the leak-fix check above, including keeping every allocation the starter makes ("The solution no longer allocates the int that the starter creates. A fix should only add cleanup."). Otherwise it answers `422 INVALID_LEVEL` with the reason, such as "The starter program already frees all of its memory. It needs a leak to fix." Publishing publishes the newest saved version, which has passed this check.

`lesson` has the shape of a `content/puzzles.json` lesson, plus an optional `fileName`: the name shown above the code, up to 60 characters, defaulting to `main.cpp`. Each step's `when` must be `{ "step": n }`, and every wrong card needs a message. Invalid content answers `422 INVALID_LEVEL` with a message naming the problem. The server stores the title and objective from the request, and derives the grader's private solution from the steps.

Responses carry `{ "level": { id, gameId, version, status, title, objective, lesson, authoring, publishedVersion, updatedAt } }`, or `{ "levels": [...] }` for the list, which covers all of the account's games (filter by `gameId`). For a leak level, `lesson` is its public configuration and `authoring` is `{ "solution": "<reference fix>" }`, so its author can reopen it.

A published instructor level appears in `GET /games/:id/levels`. A Memory Mapper level carries the playable lesson at `public_config.lesson` and uses the guided-step format above; a leak level carries the public configuration above and is graded by its game's `leak-fix` grader. IDs start with `guided-` or `memory-leaks-`. `created_by` and `authoring` are not readable by clients.

An account has at most 200 levels (`409 LEVEL_LIMIT`). For Memory Mapper levels the server checks structure and limits but does not regenerate the steps from the program; leak levels are run as described above. Migration `20261115000300_memory_leaks.sql` adds `gameId` to the level summary and stores no grader override for levels outside Memory Mapper.

## Public memory configuration

`public_config` includes source/checkpoint, the explicit model/engine identifier, six cells with type/region/address/byte size/lifetime, the array allocation and its element IDs, a 20-byte surrounding memory window, and value tiles with independent IDs. The frontend may use these to improve address readability and contiguous-byte presentation without new endpoints. `memory-model.ts` supplies the separate richer snapshot contract for a future Lobster adapter; no executable provider is supplied yet.

## Errors

```json
{"error":{"code":"INVALID_ANSWER","message":"Each placement must identify one known cell exactly once.","requestId":"server-generated-id"}}
```

| Status | Examples |
|---|---|
| 400 | Invalid envelope/query, extra fields, malformed JSON, mismatched level/game |
| 401 | Missing/expired user token, account no longer available |
| 403 | Browser origin not allowed |
| 404 | Unknown route/game or unavailable published level/version |
| 405 | Unsupported HTTP method |
| 409 | Changed replay payload, game or level grader not configured, in-flight level change/retirement |
| 413 | Request body over 16 KiB |
| 415 | Content type is not JSON |
| 422 | Invalid game-specific answer, including an out-of-range guided `stepIndex` |
| 429 | 30 unique submissions per user in 60 seconds; `Retry-After: 60` |
| 500/503 | Safe internal/configuration, database, or Auth-service failure |

Responses include `X-Request-Id`, `Cache-Control: no-store`, and exact-origin CORS headers when applicable. Logs contain only a request ID and error code. API response bodies do not contain raw SQL errors, request hashes, service keys, or another user's records.
