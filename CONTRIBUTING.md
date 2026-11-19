# Contributing

## Setup

```sh
npm ci
npm --prefix backend ci
npm run dev
```

The dev server builds once and does not reload. After editing, run `npm run build` and refresh the page. For a backend to test against, see [docs/setup.md](docs/setup.md).

## Before you push

Run the checks that match what you changed:

| Changed | Run |
| --- | --- |
| Anything in `src/`, `content/`, `index.html` | `npm test` and `npm run build` |
| Layout or interaction | The matching browser journey (`npm run test:ui`, `test:treasure`, `test:leaks`, `test:author`) with `npm run dev` running |
| Offline export | `npm run build:portable` and `npm run test:portable` |
| `backend/` | `npm --prefix backend run check` |
| `src/engine.js` or `src/leak-check.js` | `npm --prefix backend run sync:leak-check` (the server grades with its own copy), then the backend check |
| `content/treasure.json` | Add or change the problem in `backend/supabase/seed-treasure.sql` too. Unfinished problems get `"draft": true`: hidden in the game and left out of the seed until ready |

Browser journeys need Google Chrome installed. If a check fails because behavior changed on purpose, update the test along with the change.

## Conventions

- **npm only.** The root and `backend/` each have their own `package-lock.json`; commit both when they change.
- **No secrets in git.** `.env.local` is ignored. Only the Supabase URL and publishable/anon key may appear in the frontend.
- **Generated folders stay out of git:** `dist/`, `portable/`, `test-results/`, `backend/coverage/`.
- **Commit messages** use the imperative mood and describe the change: `Add the leaderboard tab`, not `updates`.
- **Engine values are never faked.** Addresses, sizes, and values on screen come from the Lobster simulation.
- **Database changes** go in a new file in `backend/supabase/migrations/`, never by editing an old migration.

## Styles

All styles are in `src/style.css`, one plain CSS file with no preprocessor. Sections start with a `/* ---- Name ---- */` comment:

| Lines (approx.) | Section |
| --- | --- |
| 1–500 | Base layout shared by every game: rail, top bar, panels, code, move panel |
| 500–670 | Memory diagram colors, syntax colors, step controls |
| 670–810 | Login and home pages, game cards |
| 810–970 | Level editor, leaderboard |
| 970–1090 | **Theme**: final colors, borders, and radii for everything above |
| 1090 onward | Point the Way to Treasure, Memory Leak Fix-It, and the game 3 thumbnail |

Things to know when changing a layout:

- **Later rules win.** The Theme section comes after the base rules and overrides many of them. If an edit near the top has no effect, search the file for the same selector further down.
- **Put game-specific rules in that game's section** at the bottom, using that game's class prefix (`.treasure-*`, `.leaks-*`).
- **Let the grid size things.** All three games share Memory Mapper's layout classes. Avoid fixed widths and absolute positions; if a grid child overflows, give it `min-width: 0`.
- **Use the variables:** `--bg`, `--panel`, `--border`, `--text`, `--muted`. The neutrals are `#18191d` (page), `#1f2125` (panels), and `#111215` (code). Blue `#3366ff` is reserved for the main action and active states.
- **Text is at least 13px.** The type scale is 13, 15, 18, and 26px.
- **Breakpoints** are 1150px (the rail stacks above the content) and 720px (phone). Check both; nothing may scroll the page sideways.
- **C++ syntax colors** use the `.tok-*` classes from `src/cpp-highlight.js`. Reuse them for any code you display.
