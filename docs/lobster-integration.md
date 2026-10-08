# Lobster integration

## Engine and version

The application uses [James Juett's Lobster](https://github.com/jamesjuett/lobster), the educational C++ compiler/simulator, through the pinned npm dependency `lobster-vis@1.0.34`. This is the actual parser, compiler, and runtime, used for both Play checkpoints and edited Sandbox programs. There is no regex-based execution imitation or embedded public-site iframe.

Upstream source was inspected at revision `5bfb6d105a2440092295ec87597b90dd7feb69f1` (source package version 1.0.33). Installed distribution paths were verified separately for the pinned 1.0.34 npm release. The adapter imports the engine modules directly rather than Lobster's legacy frontend.

## Adapter structure

| File | Responsibility |
| --- | --- |
| `src/engine.js` | Compile source, advance simulation, normalize memory and diagnostics, enforce execution limits, derive lesson checkpoints. |
| `src/worker.js` | Isolated request/response execution for lesson preparation, compile, step, run, reset-by-recompile, and stdin. |
| `src/app.js` | Cancel obsolete workers, discard stale replies, show status, render shared normalized state, validate puzzle actions. |
| `content/puzzles.json` | Authored source and expected semantic conditions; no fixed object addresses or rendered state. |

The adapter uses `SourceFile`, `Program`, `Program.isRunnable()`, `program.notes.allNotes`, `Simulation`, `stepForward()`, `memory.stack.frames`, heap `objectMap`, static objects, source references, runtime events, output, and input blocking. Deep package imports and observable events are internal APIs, so upgrades require adapter verification.

Memory snapshots preserve object identity, type, simulated address/size, initialized/valid state, array members, pointers, reference aliases, frames, static storage, output, current source line, and runtime events. Frames and static objects also carry library-source provenance. The UI displays user frames and global variables while hiding library I/O internals; all objects remain in the underlying snapshot for simulation and reachability. The UI observes values without simulating extra program reads. References are tracked through binding/unbinding events because a frame's historical lookup table can retain aliases after their block scope ends.

Pointer targets are resolved by object identity and address, preferring a pointed-to array element over the enclosing array at the same address. One-past pointers are not falsely connected to an unrelated allocation. Uninitialized values are shown as `?`, never as known random numeric answers. Class members and static storage are available for supported sandbox programs.

## Guided checkpoints and Sandbox stepping

Play compiles each authored program, executes it until its checkpoint conditions hold, then stores those authoritative snapshots. The user must choose the correct action and target to reveal the next snapshot. This teaching sequence can split one statement into multiple moves without claiming that those moves are separate C++ statements.

Sandbox Step runs until the displayed memory, source location, output, events, or end state changes, or reaches a 400-operation chunk boundary. Library-only initialization changes are excluded from the displayed-memory comparison, so Step reaches the learner’s program without pausing on I/O constructors. It can expose an intermediate expression/call/return on the same source line. Run works in 200-operation chunks so Stop can be honored between chunks. Lobster-reported undefined behavior, crash, or assertion failure stops execution and exposes diagnostics.

Editing source labels the run as stale, cancels its worker, and disables Step/Run until a fresh compile. Each replacement has a generation token so obsolete replies cannot replace the current state. Input-blocked programs show an input form and resume through Lobster's input stream.

## Portable export

`npm run build:portable` bundles the same adapter and compiler into an inline Blob worker and the interface into an inline script. The exported HTML can be opened directly with `file://`; it requires no external assets or network requests. The normal served build keeps its separate module worker. `npm run test:portable` runs the same complete browser journey against the HTML file with networking disabled, including all 34 puzzle steps, edited Sandbox code, diagnostics, I/O, and persistence.

## Bounds and caveats

- Maximum 12,000 source characters, 20,000 engine operations, 32 frames, and 32 KiB of live dynamic storage.
- Dynamic objects are checked before constructing oversized arrays: maximum 256 elements / 32 KiB per object.
- Every worker request has a six-second timeout and terminates the worker on expiry, including a nonreturning compile.
- Display limited to 64 array elements, 32 class subobjects, and nesting depth 4; truncation is labeled.
- Lobster implements a subset of C++. Unsupported constructs appear through compiler diagnostics; native platform layout and performance are not represented.
- Simulated addresses and object sizes are teaching artifacts. The frame stack depicts call order, not physical address growth.
- Program-end live heap allocations are flagged as leaks. Active-program heap blocks are not automatically called leaks merely because an allocation is not yet connected during a teaching substep.

## Verification

`npm test` passes 23 checks covering all five compiled lessons, reference identity/scope, dangling pointers, uninitialized arrays, dynamic lifetime after return, edited programs with changed names/values/functions/branches, null versus delete, diagnostic lines, invalid access, input-driven allocation, classes/statics, oversized allocations, one-past pointer identity, bounded loops, interaction ordering, library provenance, user globals with library-like names, and skipping library-only setup.

`npm run test:ui` completes every lesson through the actual interface and verifies sandbox edits, stale-source handling, compile failure, leak rendering, bounded runs, mouse/keyboard/drag placement, optional details, pointer arrows, narrow layout, and persistence. This is prototype verification; broader C++ compatibility and student testing are still future work.

## Attribution

`lobster-vis` declares MIT in its package metadata and credits James Juett. Bundled transitive dependency notices and license files are retained with the distribution; see `THIRD_PARTY.md`.
