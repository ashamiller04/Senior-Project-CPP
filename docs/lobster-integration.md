# Lobster integration

## Engine and version

The application uses [James Juett's Lobster](https://github.com/jamesjuett/lobster) through the pinned npm dependency `lobster-vis@1.0.34`. Its parser, compiler, and runtime power both guided checkpoints and edited Sandbox programs. The adapter imports engine modules directly rather than using Lobster's frontend.

## Adapter structure

| File | Responsibility |
| --- | --- |
| `src/engine.js` | Compile source, advance simulation, normalize memory and diagnostics, enforce execution limits, derive lesson checkpoints. |
| `src/worker.js` | Isolated request/response execution for lesson preparation, compile, step, run, reset-by-recompile, and stdin. |
| `src/app.js` | Cancel obsolete workers, discard stale replies, show status, render shared normalized state, validate puzzle actions. |
| `content/puzzles.json` | Authored source and expected semantic conditions; no fixed object addresses or rendered state. |

The adapter uses `SourceFile`, `Program`, `Program.isRunnable()`, `program.notes.allNotes`, `Simulation`, `stepForward()`, `memory.stack.frames`, heap `objectMap`, static objects, source references, runtime events, output, and input blocking. Deep package imports and observable events are internal APIs, so upgrades require adapter verification.

Memory snapshots preserve object identity, type, simulated address/size, initialized/valid state, array members, pointers, reference aliases, frames, static storage, output, current source line, and runtime events. Frames and static objects also carry library-source provenance. The UI displays user frames and global variables while hiding library I/O internals; all objects remain in the underlying snapshot for simulation and reachability. The UI observes values without simulating extra program reads. References are tracked through binding/unbinding events because a frame's historical lookup table can retain aliases after their block scope ends.

Heap allocations are listed in allocation order (engine object ID), not by address; Lobster allocates heap addresses downward, so address order would label a newer allocation first. Pointer targets are resolved by object identity and address, preferring a pointed-to array element over the enclosing array at the same address. One-past pointers are not falsely connected to an unrelated allocation. Uninitialized values are shown as `?`, never as known random numeric answers. Class members and static storage are available for supported sandbox programs.

## Guided checkpoints and Sandbox stepping

Guided exercises compile each authored program, execute it until its checkpoint conditions hold, then store the resulting snapshots. The student must choose the correct action and target to reveal the next snapshot. This teaching sequence can split one statement into multiple moves without claiming that those moves are separate C++ statements.

Sandbox Step runs until the displayed memory, source location, output, events, or end state changes, or reaches a 400-operation chunk boundary. Library-only initialization changes are excluded from the displayed-memory comparison, so Step reaches the learner’s program without pausing on I/O constructors. It can expose an intermediate expression/call/return on the same source line. Run works in 200-operation chunks so Stop can be honored between chunks. Lobster-reported undefined behavior, crash, or assertion failure stops execution and exposes diagnostics.

Editing source labels the run as stale, cancels its worker, and disables Step/Run until a fresh compile. Each replacement has a generation token so obsolete replies cannot replace the current state. Input-blocked programs show an input form and resume through Lobster's input stream.

## Worker messages and snapshots

Requests use `{ id, command, ...payload }`. Success replies use `{ id, result }`; errors use `{ id, error, state }`, where `state` is the last available snapshot or `null`. The UI correlates replies by ID, terminates replaced/timed-out workers, and rejects their pending requests.

| Command | Payload | Result |
| --- | --- | --- |
| `lesson` | `lesson` definition | `{ initial, checkpoints }` |
| `compile` | `source` string | `{ runnable, notes, state }` |
| `step` | none | `{ state }` after a meaningful step |
| `run` | none | `{ state }` after a bounded execution chunk |
| `input` | `text` string | `{ state }` after supplying stdin |

Snapshots contain `frames`, `heap`, `statics`, `line`, `steps`, `atEnd`, `blocked`, `output`, `events`, and `unreachable`. Frames contain their `name`, library provenance, local `objects`, and reference `aliases`. Objects have string `id`, `name`, `type`, simulated `address`/`size`, `alive`, `kind`, and recursive `children`. Atomic values also carry `initialized`, `valid`, `value`, and `display`; pointers can include target identity/name and one-past state. Arrays carry `count` and labeled truncation. IDs are meaningful within a simulation; different compiler instances may assign different IDs to equivalent programs.

## Portable export

`npm run build:portable` bundles the same adapter and compiler into an inline Blob worker and the interface into an inline script. The exported HTML can be opened directly with `file://`; it requires no external assets or network requests. The normal served build keeps its separate module worker. `npm run test:portable` runs the same complete browser journey against the HTML file with networking disabled, including every guided puzzle step, edited Sandbox code, diagnostics, I/O, and persistence.

## Bounds and caveats

- Maximum 12,000 source characters, 20,000 engine operations, 32 frames, and 32 KiB of live dynamic storage.
- Dynamic objects are checked before constructing oversized arrays: maximum 256 elements / 32 KiB per object.
- Every worker request has a six-second timeout and terminates the worker on expiry, including a nonreturning compile.
- Display limited to 64 array elements, 32 class subobjects, and nesting depth 4; truncation is labeled.
- Lobster implements a subset of C++. Unsupported constructs appear through compiler diagnostics; native platform layout and performance are not represented.
- Simulated addresses and object sizes are teaching artifacts. The frame stack depicts call order, not physical address growth.
- Program-end live heap allocations are flagged as leaks. Active-program heap blocks are not automatically called leaks merely because an allocation is not yet connected during a teaching substep.

## Verification

`npm test` covers compiled lesson checkpoints, reference lifetime, dangling/null/one-past pointers, uninitialized arrays, edited programs, diagnostics, I/O, classes/statics, execution limits, library provenance, placement guards, presentation helpers, and connection geometry.

`npm run test:ui` completes every lesson through the actual interface and verifies sandbox edits, stale-source handling, compile failure, leak rendering, bounded runs, mouse/keyboard/drag placement, optional details, pointer arrows, narrow layout, and persistence. This is prototype verification; broader C++ compatibility and student testing are still future work.

## Attribution

`lobster-vis` declares MIT in its package metadata and credits James Juett. Bundled transitive dependency notices and license files are retained with the distribution; see `THIRD_PARTY.md`.

## Presentation boundary

`src/memory-view.js` derives locations, ranges, and pointer relationships from snapshots without executing program reads. Geometry in `src/connection-layout.js` consumes measured rectangles, not C++ state. See the [frontend guide](frontend.md) for rendering, selection, connection routing, and lesson-extension rules.
