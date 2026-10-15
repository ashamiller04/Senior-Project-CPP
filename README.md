# Memory Mapper

A C++ memory learning game with five ordered puzzles and an editable, Lobster-powered sandbox. The full numbered program stays visible with the current line highlighted. Students drag compact memory pieces into function frames, allocations, or existing objects.

## Run locally

Requires a current Node.js installation (Node 20+ recommended).

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4173/. The dev command builds once and serves `dist/` on localhost. After changing source, run `npm run build` and reload. Use `PORT=4174 npm run dev` if 4173 is occupied. The app needs HTTP for its module worker; opening `index.html` directly is not supported.

## Portable advisor demo

```sh
npm run build:portable
npm run test:portable
```

Open `portable/Memory Mapper.html` directly in a current desktop browser. This single-file export embeds the interface, lesson catalog, CSS, and the real Lobster compiler in a Blob worker, so it runs offline without a terminal, Node.js, or an HTTP server. Send the HTML or a ZIP of `portable/` through Discord; the recipient should download and open it, rather than use the attachment preview. Mobile file-preview apps may not execute it, so use a desktop browser for the presentation. The portable browser test repeats the complete exercise and Sandbox journey with networking disabled and asserts no HTTP requests.

This remains a functional teaching prototype: compilation and memory simulation run in the browser; no separate application server, accounts, or cloud database are included. Student usability/learning evaluation and broader browser/C++ compatibility checks remain future work.

## What is implemented

- **Exercises:** five objectives, 34 ordered steps, hints, a four-piece tray with authored distractors for each step, completion questions, and locally saved progress. Drag a piece or select it and activate a labeled destination with mouse, touch, or keyboard. Pieces use an action title and a labeled variable/function field, with candidate values or targets when needed, arranged in equal columns. Cleanup commands are not repeated on the pieces; cleanup feedback explains specific misconceptions. Prompts do not name the answer, both region targets remain available, and direct guidance stays behind Hint. Large New function, New heap object, and New variable zones identify destinations. Destinations use one stationary dashed border. Clicking or dragging a piece sends a bright wave along those same dashes; placing or deselecting it stops the wave. Value cues surround the tile, leaving its name and type unhighlighted. All destinations receive the same treatment, and reduced-motion preferences disable the animation. Calls and allocations accept drops throughout their memory region; local creation accepts the whole function box; existing values accept their names and type labels as well as the tile. Delete can be dropped anywhere on its heap box, and function removal anywhere on its stack box. Wrong actions and destinations leave memory intact; Continue unlocks only after the correct move.
- **Memory view:** stack frames ordered with the active call at the top; heap objects with independent lifetimes; contiguous array cells; pointer arrows; reference aliases on the original object; uninitialized cells shown as `?`; dangling/invalid pointer warnings. Full source is always shown; simulated addresses are optional. User global variables remain visible, while library I/O objects and library initialization frames are hidden from the view and stepping sequence.
- **Sandbox:** edit C++ source; compile, step, run/stop, reset; observe actual Lobster state. Presets cover the five lessons, lost allocations, null access, and input-driven array sizing. Compile and runtime diagnostics, output, and input appear as needed. Editing source disables execution until it is recompiled.
- **Responsive layout:** desktop source beside memory; source above memory on smaller screens. Plain Arial/system type, solid dark surfaces, thin borders, compact tabs, an obvious help button, UF orange/blue, and an original small alligator illustration. Keyboard placement, visible focus, and live feedback support alternatives to dragging. There are no remote fonts, copied game assets, decorative animations, gradients, glass surfaces, or background dot grids.

Lobster supports a subset of C++, not a native compiler's complete language/library. The model uses simulated addresses. Runs are bounded and arrays display at most 64 elements; see [engine integration](docs/lobster-integration.md) and the in-app About the model dialog.

## Learning objectives

| Puzzle | Skill |
| --- | --- |
| A function’s workspace | Local variables, call frames, return |
| Two places, one allocation | Local pointer versus heap pointee, dereference, delete |
| One value, three ways to reach it | Pointer writes and reference aliases |
| Room for three scores | Runtime-sized contiguous arrays, indexes, delete[] |
| What survives a return? | Dynamic lifetime across calls, dangling pointers, lost allocations |

[Design research and rationale](docs/ui-and-learning-design.md) explains the changes and their connection to the supplied course materials. Student testing is still needed to measure usability and learning gains.

## Verify

```sh
npm test
npm run build
# Leave npm run dev running in another terminal:
npm run test:ui
```

The browser suite uses an installed Google Chrome through Playwright. It exercises all five puzzles, wrong placement, keyboard and drag/drop, always-visible source and current-line marker, plain pieces, animated destination outlines and reduced motion, library-memory filtering and user globals, enlarged drop zones, full-box and object-header drops, equal mobile columns, optional addresses, pointer connections, sandbox edits/errors/leaks/bounded loops, mobile layout, and saved progress. Engine tests cover the actual compiled checkpoints and memory semantics.

## Files

- `src/app.js`, `src/style.css`: interface and shared memory renderer.
- `src/engine.js`, `src/worker.js`: normalized Lobster adapter and isolated execution.
- `content/puzzles.json`: authored C++ lessons, ordered actions, hints, and checkpoint conditions.
- `docs/`: research, integration notes, and final screenshots.

## Local Git history

The requested remote `https://github.com/ashamiller04/Senior-Project-CPP` was empty when cloned. The supplied original HTML was preserved in local `main` at `a19093c`; the implementation is on `FMuss/guided-memory-ui`, based on that baseline.

Lobster by James Juett powers both lesson checkpoints and Sandbox execution. See [third-party notices](THIRD_PARTY.md).

## Backend

The Supabase backend lives in [`backend/`](backend/README.md), with a separate lockfile and test suite. To check it from the repository root:

```sh
npm --prefix backend ci
npm --prefix backend run check
```

The frontend does not yet call the backend. See [the API contract](backend/API.md) and [backend setup](backend/README.md).
