# Architecture

```text
Browser (static site)                       Supabase
┌───────────────────────────────┐           ┌──────────────────────────────────┐
│ shell.js  login, home, routes │  Auth     │ Auth         accounts, sessions  │
│ auth.js   Supabase Auth client├──────────►│                                  │
│                               │           │ Edge Function  game-api          │
│ Memory Mapper  app.js         │  HTTPS    │   catalog, submissions, grading, │
│ Treasure       treasure.js    ├──────────►│   progress, leaderboard,         │
│ Leak Fix-It    memory-leaks.js│           │   instructor levels              │
│                               │           │                                  │
│ Lobster C++ simulator         │           │ Postgres                         │
│ (Web Workers)                 │           │   games, levels, attempts,       │
└───────────────────────────────┘           │   progress, profiles (RLS)       │
                                            └──────────────────────────────────┘
```

## Frontend

A single page (`index.html`) with one view per screen. `src/shell.js` owns login, the home page, and hash routing (`#/home`, `#/memory-mapper`, `#/treasure-map`, `#/memory-leaks`, `#/author`). Each game registers a handler in `src/app.js` with `enter()`, `sessionChanged()`, and `progress()`, and the catalog in `src/games.js` drives the home cards and routes.

C++ runs in Web Workers using `lobster-vis`. The UI never invents addresses or values; everything it draws comes from an engine snapshot. Details: [frontend.md](frontend.md) and [lobster-integration.md](lobster-integration.md).

Progress is stored in the browser for everyone. Signed-in accounts also send each answer to the API, and their server progress is loaded at sign-in. Guests never contact the API.

## Builds

| Build | When | Sign-in | Saves progress to |
| --- | --- | --- | --- |
| Supabase | `SUPABASE_URL` set | Supabase Auth | Browser and server |
| Preview | Nothing set | Any email and password | Browser only |
| Portable | `npm run build:portable` | Preview | Browser only, fully offline |

## Backend

One Edge Function, `game-api` (`backend/supabase/functions/game-api/handler.ts`), serves every route. Public routes return the game and level catalog. Signed-in routes verify the user's token with Supabase Auth on every request. The full contract is in [backend/API.md](../backend/API.md).

Answers are graded on the server by a per-game grader (`backend/supabase/functions/_shared/graders/`):

| Game | Grader | Checks |
| --- | --- | --- |
| Memory Mapper | `guided-step` | Each move against the authored lesson step |
| Point the Way to Treasure | `pick-target` | The chosen chest |
| Memory Leak Fix-It | `leak-fix` | Runs the submitted C++ in Lobster: no leaks, same result as the reference fix |

Attempts and progress are written in one database transaction (`record_attempt`). Solutions live in a private schema that the browser cannot read. Row-level security limits each user to their own rows, and the role column can only be changed from the SQL editor.

## Accounts and roles

Every new account is a student. An instructor is promoted with one SQL statement ([setup](setup.md#make-an-instructor)). Instructors see **Create a level** and can author Memory Mapper and Memory Leak Fix-It levels; published levels appear for all students. There are no separate classes: the platform is one group, sized for a single course section.

## Leaderboard

`GET /leaderboard` calls the `get_leaderboard` database function. It ranks student accounts only, counting each level once, and only levels that are currently published. Newly published instructor levels count immediately; retired ones drop out. Ties share a rank. No account IDs are returned.
