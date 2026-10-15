# Game API contract

Base: `<supabase-url>/functions/v1/game-api`.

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

Generate `submissionId` once for each deliberate check, and reuse it only when retrying that same request. Never regenerate it for a transport retry. It is scoped to the user. Object key order is ignored by hashing; array order and value string representation are significant. A changed payload with the same ID is a conflict, not a replacement.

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

An idempotent replay returns the original attempt/result and current progress, without increasing attempt count. Best score/completion survive weaker later attempts. A new level version has separate progress; historic attempts retain their original result.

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
| 409 | Changed replay payload, game not configured, in-flight level change/retirement |
| 413 | Request body over 16 KiB |
| 415 | Content type is not JSON |
| 422 | Invalid game-specific answer |
| 429 | 30 unique submissions per user in 60 seconds; `Retry-After: 60` |
| 500/503 | Safe internal/configuration, database, or Auth-service failure |

Responses include `X-Request-Id`, `Cache-Control: no-store`, and exact-origin CORS headers when applicable. Logs contain only a request ID and error code. API response bodies do not contain raw SQL errors, request hashes, service keys, or another user's records.
