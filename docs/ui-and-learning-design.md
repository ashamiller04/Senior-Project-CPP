# UI and learning design

The activity asks students to translate a C++ statement into a memory change. Source, current location, memory, and the piece tray remain visible together. The move panel's header repeats the highlighted line and, when one statement spans several moves, which part is current. A successful move replaces the pieces with its explanation; hints are optional. Prompts do not name the answer.

## Lessons

| Lesson | Concept | Moves |
| --- | --- | --- |
| A function’s workspace | Locals, parameters, call frames, return | 5 |
| Calls inside calls | Nested calls, return values, last-in first-out frames | 10 |
| A variable’s scope ends at its brace | Block scope ending inside a running function | 6 |
| Two places, one allocation | Local pointer versus heap pointee, writes, delete | 7 |
| One pointer, two targets | nullptr, &, reassigning one pointer between targets | 9 |
| One value, three ways to reach it | Pointer writes and reference aliases | 6 |
| A reference stays bound | References cannot be rebound; assignment copies | 6 |
| Copy, reference, or pointer? | Pass by value, by reference, and by pointer | 11 |
| Two pointers, one target | Copied pointers share one pointee; one delete leaves both dangling | 8 |
| An object on the heap | new on a struct, -> member access, delete | 8 |
| Room for three scores | Runtime-sized contiguous arrays and delete[] | 9 |
| Walking an array with a pointer | Stack array, pointer + 1, indexing from a pointer | 7 |
| Passing an array and its size | Passing an array as pointer plus count | 10 |
| What survives a return? | Heap data outliving the frame that created it | 8 |
| Losing a heap address | Leaking by overwriting the only pointer | 7 |

The 15 lessons are ordered by difficulty and draw on the COP3503 M3 lectures (call stack, stack/heap, pointers and references, dynamic memory). Every frame push or pop is its own move; a function's return and the caller's use of its result are separate moves. Every distractor has an authored `errors` message that explains why it does not fit the line without naming the answer, and each step carries a `targetError` describing what the right kind of destination is. These are functional checks of the content, not measured student outcomes.

One C++ statement can span multiple teaching moves, such as allocating an object and then storing its address. Each displayed state is a compiled engine checkpoint, not an authored diagram.

## Memory conventions

- Stack frames build downward in call order: main() at the top, each new call below its caller, and the New function destination last. Heap allocations likewise append above the New heap object destination. This does not assert a physical direction of address growth.
- Heap allocations have separate lifetimes. Adjacent heap boxes do not imply contiguous storage.
- Array cells touch, share one allocation, and show indexed starting addresses. A single byte-count caption communicates contiguity; inspection provides the element range and offset calculation. Long arrays scroll instead of shrinking address text.
- A pointer has its own storage location and separately displays the address it contains. A static arrow connects it to a live target. Null, dangling, and one-past states remain distinct. Deleting an allocation does not clear surviving pointers.
- A reference appears as an alias on the original object, not as a copied value tile. `?` means uninitialized, not an unanswered puzzle slot.
- Library I/O objects and setup frames are hidden by source provenance. Their simulation state remains intact. User globals are still shown.

## Placement and feedback

Students can drag or select the piece and destination in either order. The selected destination uses the same pale-blue outline as a selected piece and stops its own border animation. Escape, Cancel selection (in the move panel footer), or selecting the same destination again clears it. An incorrect placement clears both selections and inspection, keeps memory/progress unchanged, and preserves the error message.

Proximity cues start within 40px, before the cursor enters a destination. Outer boxes respond independently. Within each frame/allocation, only the closest inner destination animates; a selected inner destination occupies that slot without animation. Keyboard focus provides an equivalent cue. Reduced-motion settings replace the moving border with a stationary highlight.

Placement remains forgiving: calls and allocations accept their whole region, new locals accept their frame, and existing values accept their name/type header as well as their tile. Deleting accepts the allocation, including an array member; return accepts the frame. Array-element writes still require the indexed destination. Routing uses the selected operation and visible memory, never the expected answer.

Selecting a value also opens inspection. Related addresses, source names, and pointer connections help explain shared storage. Source-name highlighting is textual matching, not declaration resolution. Sandbox clicks only inspect and never submit a guided move.

## Visual conventions and evaluation

The interface uses system fonts, solid surfaces, a restrained UF palette, and a header badge. The full numbered source remains visible; a line marker identifies the current statement. On wide screens, code and the move panel share the left column and memory fills the height beside them; narrow layouts stack code, move panel, and memory in that order, matching focus order. Existing objects have solid borders; dashed borders mark only empty New … slots, and destination outlines appear while placing. Stack and Heap are tinted columns whose headings carry their lifetime notes.

Layout geometry stays fixed during a step: a reserved message area holds hints and errors, the explanation box matches the pieces' height, and empty slots remain (inactive) after a correct move. Piece cards share one format: an action title, then the name and a payload chip. Completing an exercise keeps the last state with live frames and lets students review memory after each step. Shape, labels, focus, and feedback supplement color.

Useful references are [Python Tutor's C/C++ memory visualizer](https://pythontutor.com/articles/c-cpp-visualizer.html), [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/), and [UF's color palette](https://brandcenter.ufl.edu/colors/). These inform the design; they do not establish learning outcomes for this game. Functional browser checks cover interaction and layout. Student evaluation should check whether learners can explain pointer contents versus pointees, contiguous elements, and object lifetime after using the lessons.
