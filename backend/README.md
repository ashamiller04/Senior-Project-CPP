# Backend

Backend-only Supabase package for the current Memory Mapper exercise, with an extension interface for the other games. The frontend and existing prototype are unchanged.

## Implemented

- Public game/level catalog; Games 2 and 3 are explicitly planned and cannot accept submissions.
- Verified Supabase user sessions on submissions and progress reads.
- Memory-map grading for the supplied six-cell exercise at the checkpoint before `delete[] arr`.
- Correct, misplaced, wrong-type, and missing feedback; server-calculated score and completion.
- Independent cells may contain repeated integers or addresses. Duplicate destination cells are rejected.
- Private grading solutions, row-level ownership policies, and client-read-only scores.
- Transactional attempt/progress writes, per-user idempotency, definition revision checks, and a 30-new-submissions-per-60-seconds user cap.
- Versioned progress, persistent best score/completion, and automatic profile creation.
- Framework-independent memory contracts for a later Lobster adapter.
- Unit/API/transport tests, real embedded PostgreSQL migration/RLS/RPC tests, and an opt-in full local Supabase suite.

This does **not** execute arbitrary C++, integrate Lobster, configure a hosted Auth provider, or connect the frontend automatically. The seeded level is identified as `authored-fixture`, version `1`, with illustrative addresses, four-byte integers, and eight-byte pointers. The optional pointer-write/deletion demonstration remains a frontend feature; this backend grades the original pre-deletion puzzle checkpoint.

## Architecture

One Supabase Edge Function handles the HTTP API; Supabase Auth verifies sessions and PostgreSQL stores content and results. No separate application server is required. The frontend's five guided lessons are not yet mapped to the backend fixture.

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

The [migration](supabase/migrations/20261014000100_game_backend.sql) defines public profiles, games, versioned levels, attempts, and progress. Expected answers live in `private.level_solutions`, outside the exposed API schemas. Auth signup creates a profile; account deletion cascades to that user's results.

The `record_attempt` SQL function writes an attempt and its progress update in one transaction. It locks the user's profile to serialize submissions and holds definition locks while checking the revision, preventing duplicate retries or content edits from producing inconsistent results. A matching replay leaves attempt counts unchanged; later weaker answers preserve best score and completion.

A level's `version` separates content releases and their progress histories. Its `revision` detects edits during grading. Publish changed exercises as a new version; once a migration has been applied, make schema changes in a new migration.

## Verify without Docker or cloud credentials

Requires Node 24.6+ and npm:

```sh
npm ci
npm run check
```

`check` runs strict TypeScript checking and the default test suite with coverage gates: 90% lines/functions and 85% V8 branches. SQL tests execute the real migration and seed in PGlite; they do not simply mock database policies. No external services are contacted by these tests. Transport tests use mocked HTTP responses for the real Supabase SDK.

The test harness's minimal `auth` schema/roles exist only in the disposable embedded database. Production always uses Supabase Auth. Type-only contracts and the Deno startup entrypoint are excluded from runtime coverage; the entrypoint is typechecked. PostgreSQL behavior is tested separately and is not included in the TypeScript coverage percentage.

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
  seed.sql
  functions/
    game-api/             HTTP handler and Deno entrypoint
    _shared/
      contracts.ts        Game, submission, result, and persistence contracts
      memory-model.ts     Object/allocation/lifetime types for a future adapter
      validation.ts       Bounded JSON input and idempotency hashing
      registry.ts         Explicit game-grader registration
      supabase-store.ts   Auth and database access
      graders/memory-map.ts
tests/
  api.test.ts             HTTP routes with a controlled store
  grader.test.ts          Memory semantics and authored-content checks
  validation.test.ts     Input boundaries and canonical hashing
  store.test.ts          Real SDK transport and key/user scoping
  database.test.ts       Real PostgreSQL migration, RLS, triggers, RPCs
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
