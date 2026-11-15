# Memory Mapper

A C++ memory learning game for UF COP3503. Fifteen guided lessons, ordered by difficulty, cover function frames and nested calls, scope, stack and heap storage, pointers and references, parameter passing, heap objects, dynamic arrays, pointer arithmetic, memory lifetime, and leaks. An editable Sandbox runs supported C++ through [Lobster](https://github.com/jamesjuett/lobster).

The frontend runs in the browser. Completed objectives are saved in localStorage. Optionally, each guided move can also be recorded by the backend (see [Backend recording](#backend-recording)); without configuration the app makes no network requests.

## Development

Use Node.js 24; development checks run with Node 24.6.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4173/. The server builds once. After editing source, run `npm run build` and refresh; there is no live reload.

Memory-leak exercises are maintained as individual JSON files in
`src/memory-leaks/exercises/`. The feature source is split into modules under
`src/memory-leaks/source/`; running `npm run build` validates the exercises and
builds the browser bundle at `src/memory-leaks/js/main.js`.

To use a different port in PowerShell:

```powershell
$env:PORT = '4174'
npm run dev
```

## Using the game

- Follow the highlighted source line and match a piece with a memory destination. Drag, or select the piece and destination in either order. Incorrect placement clears selection without changing memory or progress.
- Nearby boxes animate as the pointer approaches. Each frame/allocation highlights at most one inner destination. Selected destinations keep a solid outline and stop animating. Escape or Cancel selection clears a selection. Hints, errors, and explanations use reserved space, so the layout does not shift during a step.
- Inspect values to compare their storage location, pointer contents, targets, or array byte ranges. Arrays use joined cells with consecutive starting addresses. Addresses and sizes come from the engine.
- Step back (button or Ctrl+Z) undoes moves one at a time. After finishing an exercise, select a step number to review memory after that step.
- In Sandbox, edit and compile a program, then step or run it. Presets include pointer copying, lost allocations, null access, and input-driven array sizes. Source changes disable execution until recompiled.

## Backend recording

The backend lives on the `FMuss/game-backend` branch under `backend/`. To record moves against its local demo server, start it from that branch with `npm --prefix backend run dev:local`. Then build this frontend with:

```sh
MEMORY_MAPPER_API=http://127.0.0.1:54329/functions/v1/game-api MEMORY_MAPPER_ANON_KEY=demo-anon-key MEMORY_MAPPER_TOKEN=demo-student npm run dev
```

The badge next to the step counter shows Offline, Saving…, Saved, or Not saved. The token is compiled into the bundle, so use only demo tokens. See the [guided-step API](docs/guided-step-api.md) for the request and feedback format.

## Share an offline copy

```sh
npm run build:portable
npm run test:portable
```

Send `portable/Memory Mapper.html`. It embeds the UI, lessons, CSS, and compiler in one file, and always runs offline without backend recording. Recipients should download it and open it in a desktop browser; attachment previews may not execute it. No server or network connection is required. The export includes third-party notices; `portable/` also contains separate license files and opening instructions.

Generated files in `dist/`, `portable/`, and `test-results/` are not committed.

## Checks

| Command | Purpose |
| --- | --- |
| `npm test` | Engine checkpoints, placement guards, memory helpers, and arrow geometry |
| `npm run build` | Build the served frontend |
| `npm run test:ui` | Browser journey; requires installed Chrome and a server on port 4173 |
| `npm run build:portable` | Generate the standalone HTML |
| `npm run test:portable` | Repeat the browser journey from the HTML with networking disabled |

Browser checks complete every guided step in both selection orders, exercise native dragging and keyboard controls, and check memory connections at desktop and phone widths. These are functional checks, not measurements of student learning.

## Maintainer documentation

- [Frontend architecture and extension guide](docs/frontend.md): module ownership, selection state, routing, proximity cues, and adding lessons.
- [Engine integration](docs/lobster-integration.md): normalized snapshots, worker protocol, execution limits, and package coupling.
- [UI and learning design](docs/ui-and-learning-design.md): presentation rules and teaching rationale.
- [Guided-step API](docs/guided-step-api.md): how guided moves are recorded by the backend.
- [Third-party notices](THIRD_PARTY.md): Lobster and bundled dependencies.
