# Frontend maintenance

## Module boundaries

| Module | Responsibility |
| --- | --- |
| `src/app.js` | UI state, worker requests, lesson navigation, selection, shared memory rendering, and DOM measurements |
| `src/interaction.js` | Guard and validate a guided move |
| `src/pieces.js` | Translate authored operation labels into piece descriptions and routing metadata |
| `src/memory-view.js` | Format locations/ranges, filter displayed objects, and identify pointer targets/peers from snapshots |
| `src/connection-layout.js` | Route orthogonal arrows around measured rectangles; no engine or DOM dependency |
| `src/engine.js`, `src/worker.js` | Compile/execute C++, normalize runtime state, and prepare checkpoints; see [engine integration](lobster-integration.md) |
| `content/puzzles.json` | Programs, ordered steps, candidate actions, semantic checkpoint conditions, hints, and feedback |

Both Exercises and Sandbox use the same renderer and snapshot format. UI code must not guess addresses, sizes, pointer targets, or execution results. The frontend currently has no backend calls; localStorage records completed objective IDs, not authoritative grades or attempt history.

## Selection and validation

`chosen` is an authored choice index. `selectedDestination` stores a target, label, and CSS selector so a display rebuild can restore selection without retaining a detached DOM node. Inspection has separate state in `inspectedId`.

Piece-first placement resolves the clicked destination through `placementTarget()`. Destination-first placement resolves the saved destination through that same function after the piece is known. This matters when a deletion is selected after an array member: its destination is the owning allocation. Do not cache the final routed target before the operation is known.

All input paths call `place()`, which delegates to `validateMove()` before revealing a checkpoint. Failure uses `resetSelection()` to clear both selections, inspection, and drag hover while preserving error feedback. Success advances only the displayed snapshot; Continue moves to the next teaching step. Starting a native drag clears a prior destination selection. Lesson/step/mode changes clear pending selection; address-visibility changes preserve it.

The correct authored action is `choices[0]`. Presentation shuffles the tray while retaining those indices. Neither destination presence, proximity styling, nor routing should inspect `step.target` or the correct action; only validation may use the answer.

## Memory presentation and arrows

`pointerDetails()` distinguishes a pointer's own storage from its stored address and live target. Invalid, null, uninitialized, and one-past pointers do not expose a dereferenced value. Array ranges use each engine object's actual size; do not assume every type occupies four bytes. Object IDs identify objects independently of repeated values or addresses.

`drawConnections()` measures visible values and text relative to the memory canvas. Array scroll windows clip those rectangles. Hidden targets are omitted rather than connected to a different visible element. Redraws are scheduled after rendering and on size/scroll changes.

`routeConnection()` accepts canvas-relative rectangles. It expands obstacles by a clearance margin, tries ports along the source/target edges, and searches an orthogonal coordinate grid. Search state includes the last travel axis so turns carry a cost; path length plus a bend penalty favors direct connections. The result is an edge-to-edge point sequence, or `null` when blocked. A blocked path must not fall back to drawing through a value or label.

When changing memory markup, keep the measured text/value selectors in `drawConnections()` aligned with it. Recheck interior array targets, shared targets, mobile layouts, and horizontal scrolling. Geometry tests cover these cases without involving C++ execution; browser checks verify the actual rendered endpoints and collisions.

## Proximity cues

`refreshProximity()` measures distance from the pointer to each visible destination rectangle, including from outside it. The activation radius is 40px. `limitNestedCues()` groups inner destinations by their closest enclosing cue, retaining one closest child per frame/allocation. A selected child occupies that group even when the cursor approaches a sibling. Outer cues remain independent.

Only changed cue memberships update classes. Selection and proximity styles do not resize destinations during a drag. The selected box's own SVG sweep is disabled; other nearby boxes retain their cues. Keyboard focus uses the same grouping rule, and CSS handles reduced motion.

## Adding or changing a lesson

1. Add a unique lesson ID, supported C++ source, title, objective, steps, and completion question to `content/puzzles.json`. Navigation captions currently also live in `pathNames` in `src/app.js`; update both. Changing a published ID affects locally saved completion records.
2. For each step, supply its source `line`, neutral `prompt`, correct action as `choices[0]`, distractors, destination `target`, and semantic `when` condition. Add a hint, success explanation, and optional per-distractor errors.
3. Use `matches()` in `src/engine.js` as the supported checkpoint schema: `frames`, `heapCount`, `local`, `heapValue`, `arraySize`, `element`, `pointer`, and `alias`. Checkpoints must occur in order. Lesson preparation rejects a program that ends or blocks on input before reaching a checkpoint.
4. Extend `describePiece()` if adding an operation. Its metadata and some authored label forms drive placement routing, so changing labels can change behavior. Allocation routing uses `operation: 'allocate'` rather than its displayed title.
5. Run the root tests/build and both browser journeys. Engine tests iterate the lesson catalog; browser tests also contain lesson-specific interactions and layout cases that may need updating.

Destination strings are `stack`, `heap`, `frame:<function>`, `object:<function>:<name>`, and `heap:<allocationIndex>`. Child indices append `:<index>`; globals use `static:<name>`. They are placement identifiers, not backend content IDs.

For UI-only changes, focus checks on both selection orders, reset after a wrong action/destination, native drag, keyboard placement, selection persistence, proximity grouping, and reduced motion. Build/test commands and prerequisites are in the [README](../README.md).
