# Memory Mapper: research and applied design

## Scope and evidence

The advisor feedback supplied by the user drives this implementation: clearer UI, minimal clutter, five objectives, an editable Lobster sandbox, and ordered per-line puzzles. The supplied pitch and presentation provide context; their historical feature lists do not expand the work into accounts or leaderboards. The supplied original HTML is preserved in the baseline Git commit.

The original prototype gave code, memory regions, a large reusable palette, challenge text, explanations, and controls similar visual prominence. A learner had to decide both what to do and where to begin. That is a design observation, not a measured usability finding. The initial revision simplified those controls but retained the same dashboard structure. This revision changes the information hierarchy and the interaction surface.

## References and the decisions they informed

| Primary source | Observed technique | Applied here |
| --- | --- | --- |
| [Python Tutor: C/C++ visualizer](https://pythontutor.com/articles/c-cpp-visualizer.html) | Distinct storage regions, stack frames, object relationships, and optional low-level details. | Values live inside named frames; heap allocations occupy independent blocks; pointer arrows connect actual objects. Addresses are off by default. |
| [Human Resource Machine, Tomorrow Corporation](https://tomorrowcorporation.com/humanresourcemachine) | Data represented as concrete pieces, memory slots, and progressively introduced commands. | Compact pieces have a name/value payload; memory values are tangible tiles. We borrow the representation, without copying assets or implying a C++ object is literally a physical box. |
| [Brilliant: decomposition and abstraction](https://blog.brilliant.org/decomposition-and-abstraction/) | Small operations build a larger concept through interactive activity and immediate visual feedback. | Each puzzle is a series of small moves; a correct move reveals the resulting memory before the learner advances. |
| [Progressive disclosure, Nielsen Norman Group](https://www.nngroup.com/articles/progressive-disclosure/) | Present the essential information first and reveal secondary detail on request. | The full program stays visible. Secondary details such as addresses, hints, output, and model explanations remain optional. |
| [Recognition rather than recall, Nielsen Norman Group](https://www.nngroup.com/articles/recognition-and-recall/) | Make relevant choices and context visible instead of requiring remembered commands. | The highlighted line, a compact tray, named destinations, and objective path remain visible. No global tool palette needs to be learned. |
| [Visibility of system status, Nielsen Norman Group](https://www.nngroup.com/articles/visibility-system-status/) | Keep people informed about the state and effects of an action. | Ready / Updated, a move counter, immediate explanations, compile/run/input status, and source-changed feedback are explicit. |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Accessible interaction alternatives, focus, labels, and feedback. | All placement works without dragging. Buttons have descriptive names and focus styles; feedback is announced; meaning is not conveyed by color alone; reduced motion is respected. This is not a claim of a complete conformance audit. |

These references support the design rationale. Their effectiveness in those tools does not establish that this implementation improves learning; student evaluation remains necessary.

## Current interface structure

The user's review refined the goal: the full program must remain visible, the activity must feel like drag-and-drop rather than a pair of answer buttons, and the surrounding UI should be plain and easy to scan. The provided style reference images were used as aesthetic feedback, not as instructions to implement every item in a social-media checklist.

1. **Navigation:** Exercises / Sandbox tabs and one prominent How to use button. A compact rail holds the five objectives. There are no marketing-style headings or onboarding banners before the task.
2. **Source:** the full numbered program is always present. A background highlight and gutter marker identify the current line. Source is beside memory on larger screens and above it on smaller screens. The separate current-line strip and program disclosure control have been removed.
3. **Memory:** named frames and allocations, object values, references, and pointer relationships. Solid colors and simple borders replace translucent panels, layered shadows, and the dotted board background.
4. **Piece tray:** four draggable pieces with a consistent action title and a labeled variable/function field. The abstract removal, frame, and null-pointer symbols were removed after user review found them confusing. Value pieces show the actual candidate number; pointer/reference pieces name a candidate target, and array pieces state their element count. All pieces share the same neutral color treatment. The tray has four equal columns on a wide workbench and two equal columns on smaller screens. Distractors are authored for the expression or operation, including wrong values, array indices, pointer targets, and cleanup types. Clicking a piece alone never solves the step.
5. **Step result:** one explanation and Continue. Wrong placements leave memory and the source marker unchanged. Hints and longer model explanations are available on request. A new error closes the hint so the same explanation is not repeated in two panels.

Every exercise prompt is neutral: “Update memory for the highlighted line.” It does not name the expected action, destination, or result. “End main frame” becomes a “Remove function” piece labeled with the function name; the first exercise and How to use define a stack frame as a function’s box of local variables. Cleanup pieces use “Remove value”, “Remove array”, and “Clear pointer”, with a labeled Pointer field rather than sentence fragments such as “through kept”. The lifetime program uses numberPtr for the caller’s pointer and localPtr for the function’s local pointer. Source, checkpoint names, hints, feedback, and memory labels use those names consistently. The cleanup command is not repeated on the piece: learners interpret the highlighted C++ rather than matching identical syntax. Delete-step feedback distinguishes the specific mistake: an action for the wrong object type, setting a pointer to nullptr, or removing a function that is still running. Ordinary errors do not automatically include the hint. Direct instructions remain available through the optional Hint button; the result explanation appears only after a correct move. Plain labels replace "Your move", long type-category captions, and playful slogans. One title and a small step count replace the objective/title/description/coach stack. Arial and normal code typography replace display fonts. The small-radius buttons and panels are ordinary application controls. No decorative shadows, gradients, dot grids, neon effects, or hover animations are used.

The lesson navigation uses [Atlassian's standard component patterns](https://atlassian.design/components/) for tabs and consistent controls as a reference; labels follow its [clear and concise content guidance](https://atlassian.design/foundations/content/). This is an adaptation of familiar conventions, not use of the Atlassian component package. [UF's official palette](https://brandcenter.ufl.edu/colors/) supplies orange `#FA4616` and blue `#0021A5`; an original UF badge and small alligator illustration provide a restrained university connection. The header contains the product name without a senior-project subtitle. The full numbered source pane follows familiar editor/code-review conventions.

The cognitive-load goal is to minimize decisions about the interface itself. The student should spend effort interpreting C++ and choosing a correct memory representation. This is a design aim, not a measured reduction in cognitive load.

## Visual memory conventions

- **Stack:** function frames form a vertical stack. The active function is at the top, its caller waits below, and locals appear inside their owning frame. Frames use simple borders and names to communicate separate workspaces. Return removes the relevant frame. This illustrates call order, not a universal physical growth direction.
- **Heap:** each live allocation is an independent block, labeled “Heap value” or “Heap array”. The block remains across a function return and disappears after the matching delete. Separate blocks do not imply contiguous addresses.
- **Arrays:** adjacent indexed cells belong to one enclosing allocation. `?` means uninitialized. An optional address view shows simulated element addresses and sizes; the default emphasizes indices and values.
- **Pointers:** the pointer remains a distinct local object. A cable connects it to its live target. A null pointer has no cable; a dangling/invalid pointer displays a warning. A one-past pointer is labeled and is not falsely connected to the next allocation.
- **References:** an alias label sits on the original object, with no extra value tile suggesting a copy. Scope exit removes the alias even if the original survives.
- **Feedback:** a new or changed value receives a static outline until Continue. Existing frames stay still. There are no decorative transitions or animated pointer arrows. Status and explanation remain visible.
- **Global variables:** only variables declared by the learner are shown. Library I/O objects and library initialization frames are hidden using their source provenance, rather than a name blacklist. Their real engine state remains intact, so input, output, reachability, and user globals still work. Step skips library-only setup.
- **Model boundaries:** About the model explains the simulated layout, supported C++ subset, execution bounds, and array truncation.

## Five measurable learning objectives

| Objective | Learner demonstrates | Puzzle / moves | Course alignment |
| --- | --- | --- | --- |
| 1. Automatic storage and frames | Place locals in the correct function; push a call and remove its frame on return. | A function’s workspace / 5 | M3L1 pp. 3–14, 25–27 |
| 2. Pointer versus dynamic object | Distinguish a local pointer from its heap allocation; write through it and free its pointee. | Two places, one allocation / 7 | M3L1 pp. 21–27; M3L3 pp. 2, 5–8 |
| 3. Indirect access and aliasing | Trace pointer and reference writes to one original object. | One value, three ways to reach it / 6 | M3L2 pp. 12–18, 26–28, 35–43 |
| 4. Runtime-sized arrays | Allocate using a runtime count, select an indexed cell, and match new[] with delete[]. | Room for three scores / 9 | M3L3 pp. 3–7, 10–11 |
| 5. Dynamic lifetime and cleanup | Preserve data across return, distinguish delete from nullptr, and recognize a lost allocation. | What survives a return? / 7 | M3L1 pp. 25–27; M3L3 pp. 8–16 |

The lesson catalog contains source programs and semantic checkpoint conditions, not hardcoded diagrams. Lobster compiles and runs them to derive the displayed states. A declaration such as `int* p = new int(8);` has a teaching substep for allocation and another for storing its address; the current line remains the same until both are done.

Drop targets follow the object being changed: delete accepts the whole heap box (including any cell in an array), and returning accepts the whole function box. The keyboard-accessible value and frame buttons remain available. Large, labeled New function and New heap object areas stay available on every unsolved step. New-variable areas sit inside each function box. Dashed borders identify interactive function/heap boxes; each destination has one stationary dashed border. Clicking or dragging a piece sends a bright wave along the existing dashes, and the area under the cursor brightens. Placing, deselecting, or pressing Escape stops the wave. Value cues surround the actual tile rather than its name/type header; forgiving header drops remain supported without an extra visual border. A traveling mask brightens a section of the same border instead of adding an offset outline or moving the dashes. Reduced-motion preferences keep the cue static. Every destination receives the same cue, without consulting the correct answer. Function calls accept drops throughout the Stack region, while new allocations accept drops throughout the Heap region. A new local can be dropped anywhere inside its function box, including over existing variables. Existing-object updates accept the name/type area as well as the value tile. Array-element writes still require selecting the individual indexed cell. Routing uses the selected piece and visible memory, never the expected answer. The presence and styling of targets are independent of the correct move. Wrong actions and destinations preserve the diagram and progress. Future moves are unavailable. Dragging, clicking, and keyboard placement use the same guard. Sandbox offers variations through editable source and presets, including lost addresses, null access, and input-controlled array sizes.

## Verification and remaining evaluation

The implementation was checked with 23 engine/interaction tests and a browser journey completing all 34 moves. The browser checks also cover incorrect placement, keyboard and native drag/drop, always-visible full source and its current-line highlight, plain pieces without action symbols, single dashed destination borders with a traveling highlight, unhighlighted name/type headers, deselection and reduced motion, library-source provenance, preserved user globals and I/O output, large drop zones, full-region and object-header drops, equal mobile columns, renamed lifetime pointer checkpoints, wrong-value drag/drop, whole-box deletion/return drops, specific nullptr-versus-delete feedback, nonduplicated hints, neutral prompts and consistently available region targets, prominent help, optional addresses, a pointer cable, sandbox source changes, compile errors, leaks, a bounded infinite loop, saved progress, and a 390px layout including a populated array. Desktop and phone screenshots were visually reviewed. These checks establish functional behavior, not student learning outcomes.

A useful next evaluation is a formative comparison with 3–5 students using the original and revised UI. Ask each to identify the next line, place the first local, explain the difference between a pointer and its pointee, and predict what survives a return. Record first-correct-action time, wrong placements, help requests, and their explanation. Counterbalance which design is seen first; report the sample size and observations without treating a small sample as statistically established improvement.

## Teaching material reviewed

- Project pitch: target learners and historical project scope.
- First presentation: initial design, project architecture, team context.
- M3L1: call frames, scope, automatic/dynamic storage and passing data.
- M3L2: pointers, addresses, dereferencing, null, and reference rules.
- M3L3: runtime arrays, new/delete, leaks, null versus deallocation.
- User's pasted topic outline: supplemental topic coverage.

The documents were used as source material. The user's request and subsequent feedback govern the implementation.
