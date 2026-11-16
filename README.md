# C++ Puzzles

Browser games that teach C++ memory concepts for UF COP3503 (Programming Fundamentals 2). Students sign in, play three puzzle games, and appear on a class leaderboard. Instructors can create new levels from the home page.

| Game | What students do |
| --- | --- |
| **Memory Mapper** | Build the stack and heap line by line: frames, pointers, references, arrays, and object lifetime. 15 guided lessons plus a Sandbox. |
| **Point the Way to Treasure** | Read the address a pointer stores, then open the chest at that address. |
| **Memory Leak Fix-It** | Edit C++ programs so every `new` has a matching `delete`, then run them to check for leaks. |

C++ runs in the browser through the [Lobster](https://github.com/jamesjuett/lobster) simulator, so addresses, values, and errors come from a real execution, not hand-drawn diagrams. Memory Leak Fix-It answers are also checked on the server with the same engine.

## Tech stack

- **Frontend:** vanilla JavaScript, HTML, and CSS, bundled with esbuild. No framework.
- **Backend:** one Supabase Edge Function (TypeScript, Deno) in front of Supabase Postgres and Supabase Auth. Lives in [`backend/`](backend/) with its own `package.json`.
- **Tests:** Node's built-in test runner and Playwright browser journeys.

## Quick start

Requires Node.js 24.6 or later and Google Chrome (for browser tests).

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4173. With no configuration this is the **preview build**: any email and password sign in, nothing is saved to a server, and `instructor@ufl.edu` signs in as an instructor.

`npm run dev` builds once. After editing source, run `npm run build` and refresh.

To connect real accounts, saved progress, and the leaderboard, follow **[docs/setup.md](docs/setup.md)** (about 15 minutes).

## Configuration

Copy [`.env.example`](.env.example) to `.env.local` (ignored by git) and fill in:

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Project URL, `https://<ref>.supabase.co`. Turns on real sign-in and the game API. |
| `SUPABASE_ANON_KEY` | The project's publishable/anon key. Public by design. |

Never put the `service_role` or secret key in this file or anywhere in the frontend.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build and serve on http://127.0.0.1:4173 (`PORT` changes the port) |
| `npm run build` | Build the site into `dist/` |
| `npm run build:portable` | Build one offline HTML file, `portable/C++ Puzzles.html` |
| `npm test` | Unit tests |
| `npm run test:ui` | Memory Mapper browser journey (needs a running `npm run dev`) |
| `npm run test:treasure`, `test:leaks`, `test:author` | Browser journeys for the other games and the level editor |
| `npm run test:portable` (and `test:*:portable`) | The same journeys against the offline file |
| `npm --prefix backend run check` | Backend type checks, tests, and coverage |

## Offline copy

`npm run build:portable` produces `portable/C++ Puzzles.html`, a single file that runs all three games with no server or internet connection. It always uses preview sign-in and does not save progress to a server. Open it in a desktop browser after downloading; email previews may not run it.

## Project structure

```text
index.html            Page markup for every view
src/                  Frontend modules and styles (see docs/frontend.md)
content/              Built-in lessons and exercises (JSON)
assets/treasure/      Point the Way to Treasure artwork
scripts/              Build, portable export, and dev server
tests/                Unit tests (*.test.mjs) and browser journeys
backend/              Supabase Edge Function, migrations, seeds, and tests
docs/                 Setup and maintainer documentation
licenses/             Third-party license texts
```

## Documentation

| Document | Contents |
| --- | --- |
| [Setup](docs/setup.md) | Supabase project, database, API, and auth, end to end |
| [Architecture](docs/architecture.md) | How the pieces fit together |
| [Contributing](CONTRIBUTING.md) | Workflow, checks, and the CSS layout |
| [Frontend](docs/frontend.md) | Module guide and Memory Mapper internals |
| [Instructor levels](docs/instructor-levels.md) | How the level editor builds and stores levels |
| [Engine integration](docs/lobster-integration.md) | Lobster worker, snapshots, and limits |
| [UI and learning design](docs/ui-and-learning-design.md) | Teaching rationale and visual conventions |
| [Guided-step API](docs/guided-step-api.md) | How Memory Mapper moves are recorded |
| [Backend](backend/README.md) and [API](backend/API.md) | Backend package and HTTP contract |

## Team

Built for CIS4914 (Senior Project) by the C++ Puzzle Producers:

- **FMuss**: platform, Memory Mapper, backend, and integration
- **ashamiller04**: Point the Way to Treasure design and artwork
- **jonah-d22**: Memory Leak Fix-It exercises

Third-party software and artwork credits are in [THIRD_PARTY.md](THIRD_PARTY.md).
