# Memory Mapper

A C++ memory learning game with five ordered puzzles and an editable, Lobster-powered sandbox. The interface is organized around a memory workbench: one current code line, layered function frames, independent heap blocks, connected pointers, and tangible action cards.

## Run locally

Requires a current Node.js installation (Node 20+ recommended).

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4173/. The dev command builds once and serves `dist/` on localhost. After changing source, run `npm run build` and reload. Use `PORT=4174 npm run dev` if 4173 is occupied. The app needs HTTP for its module worker; opening `index.html` directly is not supported.

## What is implemented

- **Play:** five objectives, 34 ordered moves, hints, a dismissible first-use coach, completion questions, and locally saved progress. Drag a card or select it and activate a labeled destination with mouse, touch, or keyboard. Wrong actions and destinations leave memory intact; Continue unlocks only after the correct move.
- **Workbench:** stack frames ordered with the active call at the top; heap objects with independent lifetimes; contiguous array cells; pointer arrows; reference aliases on the original object; uninitialized cells shown as `?`; dangling/invalid pointer warnings. Full source and simulated addresses are optional.
- **Sandbox:** edit C++ source; compile, step, run/stop, reset; observe actual Lobster state. Presets cover the five lessons, lost allocations, null access, and input-driven array sizing. Compile and runtime diagnostics, output, and input appear as needed. Editing source disables execution until it is recompiled.
- **Responsive layout:** desktop lesson rail, compact objective path on small screens, keyboard placement, visible focus, live feedback, and reduced-motion support. There are no remote fonts or copied game assets.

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

The browser suite uses an installed Google Chrome through Playwright. It exercises all five puzzles, wrong placement, keyboard and drag/drop, optional source/addresses, pointer connections, sandbox edits/errors/leaks/bounded loops, mobile layout, and saved progress. Engine tests cover the actual compiled checkpoints and memory semantics.

## Files

- `src/app.js`, `src/style.css`: interface and shared memory renderer.
- `src/engine.js`, `src/worker.js`: normalized Lobster adapter and isolated execution.
- `content/puzzles.json`: authored C++ lessons, ordered actions, hints, and checkpoint conditions.
- `docs/`: research, integration notes, and final screenshots.

## Local Git history

The requested remote `https://github.com/ashamiller04/Senior-Project-CPP` was empty when cloned. The supplied original HTML was preserved in local `main` at `a19093c`; the implementation is on `codex/guided-memory-ui`, branched from that baseline. No changes have been pushed.

Lobster by James Juett powers both lesson checkpoints and Sandbox execution. See [third-party notices](THIRD_PARTY.md).
