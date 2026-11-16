# Frontend

Module guide for the browser app. Most of this document covers Memory Mapper, the largest game; the other games follow the same structure in fewer files.

## Module boundaries

| Module | Responsibility |
| --- | --- |
| `src/shell.js` | Login, home (game cards and leaderboard tabs), and hash routing (`#/login`, `#/signup`, `#/reset`, `#/home`, `#/author`, and one route per game); each game starts on first entry |
| `src/login-code.js` | The login page's example program and the trace it steps through |
| `src/auth.js` | Sign-in through Supabase Auth when `SUPABASE_URL` is set, otherwise the preview adapter (format checks only; no account is created and passwords are never stored). Reads the role from the API's `/me` |
| `src/games.js` | Home-page catalog and the site name; add a game here |
| `src/leaderboard.js` | Leaderboard request and table markup |
| `src/game-api.js` | Submission and progress client shared by Point the Way to Treasure and Memory Leak Fix-It |
| `src/treasure.js`, `src/treasure-logic.js`, `src/treasure-assets.js` | Point the Way to Treasure view, rules, and artwork paths (`content/treasure.json`) |
| `src/memory-leaks.js`, `src/leak-logic.js`, `src/leak-memory.js`, `src/leak-worker.js`, `src/leak-check.js` | Memory Leak Fix-It view, rules, heap diagram, worker, and the leak checker shared with the server grader (`content/memory-leaks.json`) |
| `src/leak-author.js` | The level editor's Memory Leak Fix-It tab |
| `src/app.js` | UI state, worker requests, lesson navigation, selection, shared memory rendering, and DOM measurements |
| `src/interaction.js` | Guard and validate a guided move |
| `src/pieces.js` | Translate authored operation labels into piece descriptions and routing metadata |
| `src/memory-view.js` | Format addresses/ranges, filter displayed objects, label array elements, and describe pointer targets/peers from snapshots |
| `src/cpp-highlight.js` | Display-only C++ tokenizer for the numbered source, the move prompt, and the Sandbox editor overlay |
| `src/api.js` | Optional guided-step recording client ([contract](guided-step-api.md)); offline unless configured at build time |
| `src/connection-layout.js` | Route orthogonal arrows around measured rectangles; no engine or DOM dependency |
| `src/engine.js`, `src/worker.js` | Compile/execute C++, normalize runtime state, and prepare checkpoints; see [engine integration](lobster-integration.md) |
| `src/level-generator.js`, `src/feedback.js` | Turn a C++ program into a level from engine snapshots; standard messages for each misconception ([instructor levels](instructor-levels.md)) |
| `src/author.js`, `src/level-store.js` | Level editor screen; saving levels to this browser or the backend |
| `content/puzzles.json` | Programs, ordered steps, candidate actions, semantic checkpoint conditions, hints, and feedback |

Both Exercises and Sandbox use the same renderer and snapshot format. UI code must not guess addresses, sizes, pointer targets, or execution results. localStorage records completed objective IDs, per account for signed-in sessions (`progressStorageKey()` in `src/auth.js`); guests keep the original device-wide key and are not merged into an account. When built with `MEMORY_MAPPER_API`, each guided placement attempt is also posted asynchronously to `/submissions` (see Backend recording below); local feedback never waits for it.

## Selection and validation

`chosen` is an authored choice index. `selectedDestination` stores a target, label, and CSS selector so a display rebuild can restore selection without retaining a detached DOM node. Inspection has separate state in `inspectedId`.

Piece-first placement resolves the clicked destination through `placementTarget()`. Destination-first placement resolves the saved destination through that same function after the piece is known. This matters when a deletion is selected after an array member: its destination is the owning allocation. Do not cache the final routed target before the operation is known.

All input paths call `place()`, which delegates to `validateMove()` before revealing a checkpoint. Failure uses `resetSelection()` to clear both selections, inspection, and drag hover while preserving error feedback. Success advances only the displayed snapshot; Step forward moves to the next teaching step. The memory key under the diagram appears only when at least two object kinds are visible (the last-move outline does not count as a kind). Starting a native drag clears a prior destination selection. Lesson/step/mode changes clear pending selection; address-visibility changes preserve it.

The correct authored action is `choices[0]`. Presentation shuffles the tray while retaining those indices. Neither destination presence, proximity styling, nor routing should inspect `step.target` or the correct action; only validation may use the answer.

## Memory presentation and arrows

`pointerDetails()` distinguishes a pointer's own storage from its stored address and live target. Invalid, null, uninitialized, and one-past pointers do not expose a dereferenced value. Array ranges use each engine object's actual size; do not assume every type occupies four bytes. Object IDs identify objects independently of repeated values or addresses.

`drawConnections()` measures visible values and text relative to the memory canvas. Array scroll windows clip those rectangles. Hidden targets are omitted rather than connected to a different visible element. Redraws are scheduled after rendering and on size/scroll changes.

`routeConnection()` accepts canvas-relative rectangles. It expands obstacles by a clearance margin, tries ports along the source/target edges, and searches an orthogonal coordinate grid. Search state includes the last travel axis so turns carry a cost; path length plus a bend penalty favors direct connections. The result is an edge-to-edge point sequence, or `null` when blocked. A blocked path must not fall back to drawing through a value or label.

When changing memory markup, keep the measured text/value selectors in `drawConnections()` aligned with it. Recheck interior array targets, shared targets, mobile layouts, and horizontal scrolling. Geometry tests cover these cases without involving C++ execution; browser checks verify the actual rendered endpoints and collisions.

## Proximity cues

`refreshProximity()` measures distance from the pointer to each visible destination rectangle, including from outside it. The activation radius is 40px. `limitNestedCues()` groups inner destinations by their closest enclosing cue, retaining one closest child per frame/allocation. A selected child occupies that group even when the cursor approaches a sibling. Outer cues remain independent.

Only changed cue memberships update classes. Selection and proximity styles do not resize destinations during a drag. The selected box's own SVG sweep is disabled; other nearby boxes retain their cues. Keyboard focus uses the same grouping rule, and CSS handles reduced motion.

## Addresses, labels, and colors

`formatAddress()` is the only address formatter in the UI: lowercase hex with no padding, matching Lobster's `cout << pointer` output (`0x1869c`). Negative raw values from invalid pointer arithmetic are shown as their 64-bit pattern rather than `0x-7d0`. Inspection writes element offsets in the same base (`0x18694 + 1 × 4 B = 0x18694 + 0x4 = 0x18698`). Every address comes from `object.address`/`object.value` in the snapshot; the UI does not use the engine's `display` string for pointers.

`objectLabels()` names array elements after their array (`temps[1]`). A heap object has no name, so it records a live pointer storing its address as `via`; heap-array elements borrow that name (`scores[1]`, matching the source), and the header says "reached through scores". Without such a pointer, elements keep `[1]`. Element cells show their engine size (`4 B`) in the corner; the contiguity caption sits above the cells so the space below them stays free for arrows. `pointerSummary()` produces the pointer card's second line: `→ heap int (7)`, `→ temps[1] (75)`, `→ nullptr`, `→ one past end`, or `dangling: freed` / `dangling: out of scope` (from addresses remembered with `rememberStorage()` over the run's snapshots).

Tile color follows object kind (`kind-value`, `kind-heap`, `kind-element`, `kind-pointer`, reference `has-alias`, dangling `invalid`); the Stack column is UF blue and the Heap column UF orange. A key under the diagram lists only kinds currently shown. The object changed by the last move and the applied code line share an orange accent; inspecting a pointer whitens its arrow, double-outlines its target, and dims other arrows. Arrows attach only to cells fully visible in a scrolling array window.

## Step back

Guided step back (button or Ctrl/Cmd+Z outside text fields) undoes the most recent move: a solved step becomes unsolved, otherwise the cursor moves to the previous step. Memory is restored from `prepared.checkpoints` (or `prepared.initial`), which the worker computed when the lesson loaded, so no engine request is made and no worker reply can be stale. It does not remove completion records or recorded attempts. Sandbox Back shows earlier snapshots from a bounded local history (400 states); Step walks forward through that history before asking the worker for new states, Run jumps to the latest state first, and input is accepted only at the latest state. Compile, reset, and edits clear the history; the generation token still discards replies for older runs.

## Feedback and backend recording

A wrong action uses the authored `errors[index]` (or `errors[label]`) message. A wrong destination uses `targetErrors[target]`, then the step's `targetError`, then a generated message describing the chosen destination; none of these name the expected destination.

`src/api.js` reads `__MEMORY_MAPPER_API__`, `__MEMORY_MAPPER_ANON_KEY__`, and `__MEMORY_MAPPER_TOKEN__`, which `scripts/build.mjs` defines from the environment variables of the same names. The portable build always defines them as empty strings, so it makes no requests. When configured, every deliberate placement (correct, wrong action, or wrong destination) posts `{stepIndex, choice, target}` with `levelId: "guided-" + lesson.id` and `levelVersion` = catalog `version`. `choice` is the authored label and `target` is the routed destination ID passed to `validateMove()`. Each move gets a new `crypto.randomUUID()`; transport retries (network errors, 408, 429, 5xx; two retries) reuse it. Posts are serialized and never awaited by the UI. The heading shows Offline, Saving…, Saved, or Not saved. On load, `GET /progress?gameId=memory-map` adds "saved n/N" or "saved ✓" to the lesson list for the current catalog version. In a Supabase build the signed-in user's token replaces the build-time token; a compiled-in token is only for the local demo server.

## Adding or changing a lesson

New levels normally do not need this section: paste the code into the level editor instead ([instructor levels](instructor-levels.md)). Edit `content/puzzles.json` only to change the built-in lessons.

1. Add a unique lesson ID, supported C++ source, title, objective, steps, and completion question to `content/puzzles.json`. Set `navTitle` for the short navigation caption. Changing a published ID affects locally saved completion records.
2. For each step, supply its source `line`, neutral `prompt`, correct action as `choices[0]`, distractors, destination `target`, and semantic `when` condition. Add a hint, success explanation, `errors` keyed by every wrong choice index (`"1"`–`"3"`), and a `targetError` string that explains the right kind of destination without naming it. app.js shows an optional keyed `targetErrors[target]` first, then `targetError`, then generated destination feedback; `targetError` also serves the backend `wrong_target` message.
3. Use `matches()` in `src/engine.js` as the supported checkpoint schema: `frames`, `heapCount`, `local`, `heapValue`, `arraySize`, `element`, `pointer`, `alias`, `absent`, and `unreachableCount`. `local`/`absent` names accept `name[i]` for a local array element. `pointer` targets may be `heap`, `heap:I`, `heap:I:J`, or a local; `pointer` and `alias` take an optional fourth element naming the target's frame (for parameters that refer to a caller variable). Heap indices follow allocation order. Checkpoints must occur in order. Lesson preparation rejects a program that ends or blocks on input before reaching a checkpoint.
4. Write cards with the real value, not the source text, and use the same forms in every lesson:
   - Calls pass values: `addOne(5)`, `addByPointer(0x2710)`, `fillScores(0x18694, 3)`.
   - Pointer cards name the target and its address: `p → x at 0x2710`, `first → heap int (5) at 0x1869c`, `cursor → temps[1] at 0x2714`. Only `→ nullptr` has no address.
   - Array writes name the element: `scores[0] = 10`.
   - Use `Set to nullptr` (`p = nullptr`) to make a pointer null.

   Take addresses from the simulation, never invent them. `tests/engine.test.mjs` fails when a card's address does not match the engine. After changing lessons, regenerate the backend seed (see [guided-step-api.md](guided-step-api.md)).
5. Extend `describePiece()` if adding an operation. Its metadata and some authored label forms drive placement routing, so changing labels can change behavior. Allocation routing uses `operation: 'allocate'` rather than its displayed title.
6. Run the root tests/build and both browser journeys. Engine tests iterate the lesson catalog; browser tests also contain lesson-specific interactions and layout cases that may need updating.

Destination strings are `stack`, `heap`, `frame:<function>`, `object:<function>:<name>`, and `heap:<allocationIndex>`. Child indices append `:<index>`; globals use `static:<name>`. They are placement identifiers, not backend content IDs.

Lesson-specific browser checks look lessons up by ID. For UI-only changes, focus checks on both selection orders, reset after a wrong action/destination, native drag, keyboard placement, selection persistence, proximity grouping, and reduced motion. Build/test commands and prerequisites are in the [README](../README.md).
