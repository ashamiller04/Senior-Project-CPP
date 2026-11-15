# Backend

Backend-only Supabase package for the current Memory Mapper exercise, with an extension interface for the other games. The frontend and existing prototype are unchanged.

## Implemented

- Public game/level catalog for three active games.
- Memory Leak Fix-It (`memory-leaks`, `leak-fix` grader): five exercises from `content/memory-leaks.json`, seeded by the generated `seed-memory-leaks.sql` in place of the former `game-3` placeholder. The grader **runs the submitted C++ in Lobster** (`lobster-vis@1.0.34`, the browser's engine) and passes a program that compiles, runs to the end of `main` within the engine's limits without undefined behavior, frees every allocation, and returns and prints the same as the reference fix. Instructors can create these levels too; the server runs the starter and the solution before saving. See [API.md](API.md#memory-leak-fix-it-submission).
- Point the Way to Treasure (`treasure-map`, `pick-target` grader): three authored pointer problems from `content/treasure.json`, seeded by `seed-treasure.sql` in place of the former `game-2` placeholder. `tests/treasure-seed.test.ts` fails if the seed and the content file disagree. Point the Way to Treasure takes no instructor levels.
- Verified Supabase user sessions on submissions and progress reads.
- Memory-map grading for the supplied six-cell exercise at the checkpoint before `delete[] arr`.
- Correct, misplaced, wrong-type, and missing feedback; server-calculated score and completion.
- Per-move recording for the frontend's guided lessons (`guided-step` grader, levels `guided-<lesson.id>` generated from `content/puzzles.json`). Best score is the furthest step reached; completion requires a correct final step.
- A Docker-free local demo server (`npm run dev:local`) running the real handler, migrations, and seeds on PGlite.
- Independent cells may contain repeated integers or addresses. Duplicate destination cells are rejected.
- Private grading solutions, row-level ownership policies, and client-read-only scores.
- Transactional attempt/progress writes, per-user idempotency, definition revision checks, and a 30-new-submissions-per-60-seconds user cap.
- Versioned progress, persistent best score/completion, and automatic profile creation.
- Framework-independent memory contracts for a later Lobster adapter.
- Unit/API/transport tests, real embedded PostgreSQL migration/RLS/RPC tests, and an opt-in full local Supabase suite.

Only the Memory Leak Fix-It grader executes C++. This package does not configure a hosted Auth provider. The guided-step grader compares a move with the authored lesson step; it does not run the frontend engine. The seeded level is identified as `authored-fixture`, version `1`, with illustrative addresses, four-byte integers, and eight-byte pointers. The optional pointer-write/deletion demonstration remains a frontend feature; this backend grades the original pre-deletion puzzle checkpoint.

## Architecture

One Supabase Edge Function handles the HTTP API; Supabase Auth verifies sessions and PostgreSQL stores content and results. No separate application server is required in deployment; `dev/` holds a local-only Node demo server. Guided lessons map to backend levels as described in [API.md](API.md#guided-step-submission); `memory-map-01` remains a separate authored fixture.

A new submission follows this path:

```text
HTTP handler -> verify session -> validate submission -> grade answer -> record_attempt -> response
```

The handler checks for an existing submission before grading so retries can return their saved result even after content changes. See [API.md](API.md) for retry IDs, response fields, and errors.

### Access boundaries

- Catalog reads use a public client. Progress and prior-attempt reads use the caller's verified session and an owner filter, with row-level security enforcing ownership.
- A privileged client reads private solutions and calls the write transaction. The client cannot submit a trusted user ID, score, or completion flag.
- Gateway JWT verification is disabled for this function because it also serves public routes. Protected routes explicitly verify bearer tokens with Auth `getUser`.

### Persistence rules

The [initial migration](supabase/migrations/20261014000100_game_backend.sql) defines public profiles, games, versioned levels, attempts, and progress. Expected answers live in `private.level_solutions`, outside the exposed API schemas. Auth signup creates a profile; account deletion cascades to that user's results.

The `record_attempt` SQL function writes an attempt and its progress update in one transaction. It locks the user's profile to serialize submissions and holds definition locks while checking the revision, preventing duplicate retries or content edits from producing inconsistent results. A matching replay leaves attempt counts unchanged; later weaker answers preserve best score and completion.

[`20261026000100_guided_step_progress.sql`](supabase/migrations/20261026000100_guided_step_progress.sql) adds an optional per-level `grader_key` (overriding the game default) and makes completion grader-driven: an attempt completes its level when it scores 100, and a full score must be marked correct. `memory-map` results are unchanged because that grader is correct exactly at 100.

A level's `version` separates content releases and their progress histories. Its `revision` detects edits during grading. Publish changed exercises as a new version; once a migration has been applied, make schema changes in a new migration.

## Verify without Docker or cloud credentials

Requires Node 24.6+ and npm:

```sh
npm ci
npm run check
```

`check` runs strict TypeScript checking and the default test suite with coverage gates: 90% lines/functions and 85% V8 branches. SQL tests execute the real migrations and seeds in PGlite; they do not simply mock database policies. No external services are contacted by these tests. Transport tests use mocked HTTP responses for the real Supabase SDK.

The test harness's minimal `auth` schema/roles exist only in the disposable embedded database. Production always uses Supabase Auth. Type-only contracts and the Deno startup entrypoint are excluded from runtime coverage; the entrypoint is typechecked. PostgreSQL behavior is tested separately and is not included in the TypeScript coverage percentage.

## Local demo server without Docker

For frontend demos when Docker/Podman is unavailable:

```sh
npm run dev:local
```

From the repository root: `npm --prefix backend run dev:local`. This starts a Node HTTP server on `http://127.0.0.1:54329` (override with `LOCAL_API_PORT`) that wraps the real `supabase/functions/game-api/handler.ts`. Its store (`dev/local-store.ts`) runs every migration plus the seed files listed in `config.toml` in PGlite, under the same `anon`/`authenticated`/`service_role` roles, row policies, and `record_attempt` RPC as the tests.

- API base: `http://127.0.0.1:54329/functions/v1/game-api` (the same routes are also served without the prefix).
- Auth: exactly `Authorization: Bearer demo-student`, mapped to one seeded demo user. This is a stub, not Supabase Auth.
- `apikey`: any value is accepted; use `demo-anon-key` if the client needs one.
- CORS origins: `http://127.0.0.1:4173` and `http://localhost:4173`.
- Data is in memory and resets on restart. `LOCAL_API_PERSIST=1` keeps it in the ignored `backend/.local/pglite` directory; new migrations are applied on the next start and seeds are re-run.

```sh
curl http://127.0.0.1:54329/functions/v1/game-api/games/memory-map/levels
curl -X POST http://127.0.0.1:54329/functions/v1/game-api/submissions \
  -H "Authorization: Bearer demo-student" -H "Content-Type: application/json" \
  -d '{"submissionId":"4f8e3a6e-1c1b-4d2a-9c3e-2b6a7d8e9f01","gameId":"memory-map","levelId":"guided-lifetime","levelVersion":2,"answer":{"stepIndex":5,"choice":"delete numberPtr","target":"heap:0"}}'
curl -H "Authorization: Bearer demo-student" http://127.0.0.1:54329/functions/v1/game-api/progress
```

It is development-only: it binds to 127.0.0.1, refuses to start when `NODE_ENV=production`, and lives outside `supabase/functions/`, so the Edge Function bundle never imports it.

## Instructor accounts

Instructors create levels through the routes in [API.md](API.md#instructor-levels). A role can only be set by an administrator, not by signing up or by a client update:

```sql
update public.profiles set role = 'instructor' where id = '<user id>';
```

[`supabase/snippets/make-instructor.sql`](supabase/snippets/make-instructor.sql) does the same by email. The hosted setup, including deployment scripts `npm run db:push` and `npm run deploy:api`, is in [../docs/supabase-setup.md](../docs/supabase-setup.md).

The local demo server also accepts the fixed token `demo-instructor`. Role and ownership are enforced in the API and again in the database functions.

## Memory Leak Fix-It content and engine copy

`supabase/seed-memory-leaks.sql` is generated from `content/memory-leaks.json`; `tests/memory-leaks.test.ts` fails if they differ. After editing the exercises:

```sh
npm run seed:memory-leaks
```

The grader imports `supabase/functions/_shared/lobster/`, a copy of the frontend's `src/engine.js` and `src/leak-check.js` (a function bundle cannot reach files outside `supabase/`). `tests/leak-check-copy.test.ts` fails when the copy is stale; after changing either original, run `npm run sync:leak-check`. Under Deno, `game-api/deno.json` maps `lobster-vis/` to `npm:lobster-vis@1.0.34`; under Node the package's own `lobster-vis` dependency is used. The engine loads without a DOM. Each check is bounded by the engine's step, frame, and heap limits; on 2026-11-15 a check took about 15-75 ms in Node and Deno, and an endless loop stopped at 20,000 steps in about 60 ms. Edge Function CPU limits on the hosted plan were not measured.

## Regenerating guided lessons

`supabase/seed-guided.sql` is generated; do not edit it by hand. After lessons change in `content/puzzles.json`:

```sh
npm run seed:guided -- ../content/puzzles.json
```

An optional second argument chooses the output path (default `supabase/seed-guided.sql`). The output is deterministic, and `tests/guided-seed.test.ts` fails if the committed seed differs from the lessons it was generated from, or is older than the repository's `content/puzzles.json`. When this branch's `content/puzzles.json` is older than the seed (the lessons were authored on another branch), the exact-match tests are skipped with a message; set `PUZZLES_JSON=<path-to-matching-puzzles.json>` to run them. Publish changed lessons under a new top-level `version`: the seed retires other published versions of guided levels, and lessons removed from the file, so each level keeps one published version. Local Supabase loads it after `seed.sql` (`[db.seed] sql_paths` in `config.toml`).

## Run the full local backend

Install Docker Desktop (with Linux containers) or a compatible Docker/Podman environment first. The Supabase CLI is pinned as a local development dependency; no global installation is required.

From this package directory:

```sh
npm ci
npm run supabase:start
```

Create the ignored local function environment file:

```powershell
Copy-Item .env.example .env.local
```

For Bash, use `cp .env.example .env.local` instead. Supabase injects its local URL and default anon/service keys into the function. The template sets only the exact browser origins allowed by the API. Optional `GAME_BACKEND_PUBLIC_KEY` / `GAME_BACKEND_SECRET_KEY` overrides support modern API keys without using Supabase-reserved environment variable names.

For a fresh **disposable local database**, apply the migrations and example level:

```sh
npm run db:reset
```

That command explicitly targets the local database and resets its existing contents. It is not a hosted migration command. Then keep this running in a separate terminal:

```sh
npm run dev:api
```

Local API root: `http://127.0.0.1:54321/functions/v1/game-api`.

See [API.md](API.md) for the frontend contract. The Supabase gateway can require `apikey` even for the public catalog; protected routes additionally require the signed-in user's bearer token.

### Opt-in full local integration tests

These tests create and delete disposable local Auth users. They refuse any origin except the default localhost/127.0.0.1 Supabase port, and require an explicit opt-in. With the local stack and function running:

```powershell
npx supabase status --agent no -o env | Set-Content -Encoding utf8 .env.supabase
Add-Content .env.supabase 'RUN_LOCAL_SUPABASE_TESTS=1'
npm run test:live
```

For Bash:

```sh
npx supabase status --agent no -o env > .env.supabase
printf '\nRUN_LOCAL_SUPABASE_TESTS=1\n' >> .env.supabase
npm run test:live
```

The ignored `.env.supabase` contains local credentials. Never commit it. The full suite exercises real Auth login, PostgREST permissions, the Deno function, replay/conflict handling, and concurrent submissions. It is separate from the default Docker-free tests and is configured in CI, but was not run on the author's machine because Docker/Podman was unavailable.

## Structure

```text
supabase/
  config.toml
  migrations/20261014000100_game_backend.sql
  migrations/20261026000100_guided_step_progress.sql
  seed.sql                Authored memory-map-01 fixture
  seed-guided.sql         Generated guided lessons
  seed-treasure.sql       Point the Way to Treasure levels (matches content/treasure.json)
  seed-memory-leaks.sql   Generated Memory Leak Fix-It levels (content/memory-leaks.json)
  functions/
    game-api/             HTTP handler and Deno entrypoint
    _shared/
      contracts.ts        Game, submission, result, and persistence contracts
      memory-model.ts     Object/allocation/lifetime types for a future adapter
      validation.ts       Bounded JSON input and idempotency hashing
      registry.ts         Explicit game-grader registration
      supabase-store.ts   Auth and database access
      graders/memory-map.ts
      graders/guided-step.ts
      graders/pick-target.ts
      graders/leak-fix.ts Runs submitted C++ in Lobster
      lobster/            Copy of src/engine.js and src/leak-check.js (npm run sync:leak-check)
dev/                      Local-only demo server and PGlite store (not deployed)
scripts/generate-guided-seed.mjs
scripts/generate-memory-leaks-seed.mjs
scripts/sync-leak-check.mjs
tests/
  api.test.ts             HTTP routes with a controlled store
  grader.test.ts          Memory semantics and authored-content checks
  validation.test.ts     Input boundaries and canonical hashing
  store.test.ts          Real SDK transport and key/user scoping
  database.test.ts       Real PostgreSQL migration, RLS, triggers, RPCs
  guided-step.test.ts     Guided move statuses, scoring, validation, messages
  guided-seed.test.ts     Generated seed versus content/puzzles.json
  pick-target.test.ts     Treasure grader statuses, validation, and API recording
  treasure-seed.test.ts   Treasure seed versus content/treasure.json, over PGlite
  memory-leaks.test.ts    Leak grader on real Lobster runs, seed, API, instructor leak levels
  leak-check-copy.test.ts Engine copy matches src/
  local-server.test.ts    Demo server smoke test over HTTP
  live/supabase.test.ts   Opt-in full Supabase integration
```

## Adding another game

1. Agree on that game's public configuration and answer schema with its frontend developer.
2. Implement a `GameGrader` with a unique `key`; validate its unknown inputs at runtime. Its result uses the common `correct` and 0-100 `score` fields and game-defined JSON feedback. It does not have to return memory-cell feedback.
3. Register it in `createGraderRegistry`, and test valid/invalid/incomplete answers.
4. Publish a versioned level and its private solution in a reviewed migration/seed process. Change the corresponding game's status and grader key only when ready.

The catalog placeholders have no invented puzzle/answer format. The memory grader's integer/address-string schema is not imposed on other games.

## Deployment after review

No cloud project was created, no migrations were applied remotely, and no function was deployed by this work. To move forward after review, choose the team-owned Supabase project, apply the reviewed migration, publish the initial exercise, configure exact deployed frontend origins, and configure Supabase Auth/OAuth. Hosted email/password login requires a real SMTP setup; the local Auth settings are not a production email setup.

Keep secrets in Supabase's environment; only the publishable/anon key belongs in the frontend. Never expose the `private` schema through the Data API. Keep public configuration free of private solution data. Published content changes should normally create a new version; revisions also detect in-flight changes to a level, its solution, or the game's grader/status.

The submission cap prevents new persisted attempts above the per-user rate. It does not eliminate the cost of incoming requests/Auth checks or substitute for platform-level abuse protection. No Redis, paid database service, or always-running custom API server is required for this package.

From the repository root, run `npm --prefix backend ci` and `npm --prefix backend run check`. The backend has its own lockfile. CI is defined in `.github/workflows/backend.yml` and runs from `backend/`.
