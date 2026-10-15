# UI and learning design

The activity asks students to translate a C++ statement into a memory change. Source, current location, memory, and the piece tray remain visible together. Explanations follow a successful move; hints are optional. Prompts do not name the answer.

## Lessons

| Lesson | Concept | Moves |
| --- | --- | --- |
| A function’s workspace | Locals, parameters, call frames, return | 5 |
| Two places, one allocation | Local pointer versus heap pointee, writes, delete | 7 |
| One value, three ways to reach it | Pointer writes and reference aliases | 6 |
| Room for three scores | Runtime-sized contiguous arrays and delete[] | 9 |
| What survives a return? | Dynamic lifetime, dangling pointers, lost allocations | 7 |

One C++ statement can span multiple teaching moves, such as allocating an object and then storing its address. Each displayed state is a compiled engine checkpoint, not an authored diagram.

## Memory conventions

- Stack frames show call order, with the active function above its caller. This does not assert a physical direction of address growth.
- Heap allocations have separate lifetimes. Adjacent heap boxes do not imply contiguous storage.
- Array cells touch, share one allocation, and show indexed starting addresses. A single byte-count caption communicates contiguity; inspection provides the element range and offset calculation. Long arrays scroll instead of shrinking address text.
- A pointer has its own storage location and separately displays the address it contains. A static arrow connects it to a live target. Null, dangling, and one-past states remain distinct. Deleting an allocation does not clear surviving pointers.
- A reference appears as an alias on the original object, not as a copied value tile. `?` means uninitialized, not an unanswered puzzle slot.
- Library I/O objects and setup frames are hidden by source provenance. Their simulation state remains intact. User globals are still shown.

## Placement and feedback

Students can drag or select the piece and destination in either order. The selected destination uses the same pale-blue outline as a selected piece and stops its own border animation. Escape, Cancel selection, or selecting the same destination again clears it. An incorrect placement clears both selections and inspection, keeps memory/progress unchanged, and preserves the error message.

Proximity cues start within 80px, before the cursor enters a destination. Outer boxes respond independently. Within each frame/allocation, only the closest inner destination animates; a selected inner destination occupies that slot without animation. Keyboard focus provides an equivalent cue. Reduced-motion settings replace the moving border with a stationary highlight.

Placement remains forgiving: calls and allocations accept their whole region, new locals accept their frame, and existing values accept their name/type header as well as their tile. Deleting accepts the allocation, including an array member; return accepts the frame. Array-element writes still require the indexed destination. Routing uses the selected operation and visible memory, never the expected answer.

Selecting a value also opens inspection. Related addresses, source names, and pointer connections help explain shared storage. Source-name highlighting is textual matching, not declaration resolution. Sandbox clicks only inspect and never submit a guided move.

## Visual conventions and evaluation

The interface uses system fonts, solid surfaces, a restrained UF palette, and a header badge. The full numbered source remains visible; a line marker identifies the current statement. Desktop places code beside memory, while narrow layouts stack them. Shape, labels, focus, and feedback supplement color.

Useful references are [Python Tutor's C/C++ memory visualizer](https://pythontutor.com/articles/c-cpp-visualizer.html), [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/), and [UF's color palette](https://brandcenter.ufl.edu/colors/). These inform the design; they do not establish learning outcomes for this game. Functional browser checks cover interaction and layout. Student evaluation should check whether learners can explain pointer contents versus pointees, contiguous elements, and object lifetime after using the lessons.
