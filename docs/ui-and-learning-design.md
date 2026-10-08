# Memory Mapper: research and applied design

## Scope and evidence

The advisor feedback supplied by the user drives this implementation: clearer UI, minimal clutter, five objectives, an editable Lobster sandbox, and ordered per-line puzzles. The supplied pitch and presentation provide context; their historical feature lists do not expand the work into accounts or leaderboards. The supplied original HTML is preserved in the baseline Git commit.

The original prototype gave code, memory regions, a large reusable palette, challenge text, explanations, and controls similar visual prominence. A learner had to decide both what to do and where to begin. That is a design observation, not a measured usability finding. The initial revision simplified those controls but retained the same dashboard structure. This revision changes the information hierarchy and the interaction surface.

## References and the decisions they informed

| Primary source | Observed technique | Applied here |
| --- | --- | --- |
| [Python Tutor: C/C++ visualizer](https://pythontutor.com/articles/c-cpp-visualizer.html) | Distinct storage regions, stack frames, object relationships, and optional low-level details. | Values live inside named frames; heap allocations occupy independent blocks; pointer arrows connect actual objects. Addresses are off by default. |
| [Human Resource Machine, Tomorrow Corporation](https://tomorrowcorporation.com/humanresourcemachine) | Data represented as concrete pieces, memory slots, and progressively introduced commands. | Action cards have a payload and a visual piece; memory values are tangible tiles. We borrow the representation, without copying assets or implying a C++ object is literally a physical box. |
| [Brilliant: decomposition and abstraction](https://blog.brilliant.org/decomposition-and-abstraction/) | Small operations build a larger concept through interactive activity and immediate visual feedback. | Each puzzle is a series of small moves; a correct move reveals the resulting memory before the learner advances. |
| [Progressive disclosure, Nielsen Norman Group](https://www.nngroup.com/articles/progressive-disclosure/) | Present the essential information first and reveal secondary detail on request. | Play initially shows one source line and the current choices. Full program, addresses, hints, output, and model details are optional. |
| [Recognition rather than recall, Nielsen Norman Group](https://www.nngroup.com/articles/recognition-and-recall/) | Make relevant choices and context visible instead of requiring remembered commands. | The current line, two action cards, named destinations, and objective path remain visible. No global tool palette needs to be learned. |
| [Visibility of system status, Nielsen Norman Group](https://www.nngroup.com/articles/visibility-system-status/) | Keep people informed about the state and effects of an action. | Your turn / Move complete, a move counter, immediate explanations, compile/run/input status, and source-changed feedback are explicit. |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Accessible interaction alternatives, focus, labels, and feedback. | All placement works without dragging. Buttons have descriptive names and focus styles; feedback is announced; meaning is not conveyed by color alone; reduced motion is respected. This is not a claim of a complete conformance audit. |

These references support the design rationale. Their effectiveness in those tools does not establish that this implementation improves learning; student evaluation remains necessary.

## A different interface structure

1. **Learning path:** a compact rail shows five skills, move counts, current objective, and completion. On phones it becomes a numbered path with accessible skill names.
2. **Current line:** a prominent strip identifies the operation and its source line. Full program opens a contextual drawer; Play starts with it closed.
3. **Memory workbench:** a large shared stage shows the state at that checkpoint. It uses a dark, restrained surface, mint stack frames, amber allocations, and blue pointer connections. Labels, shapes, and placement carry the distinctions as well as color.
4. **One move:** the learner chooses between two cards, then drags or activates a destination. A hint is optional. After success the cards disappear, leaving the updated memory and explanation; Continue advances deliberately.
5. **Sandbox:** the code drawer is always available, and compilation/execution controls replace puzzle cards. The visual model is the same, so exploration builds on the lesson.

There is no score strip, timer, global inventory, always-open instructions, or check-all button. A first-use coach introduces the actual interaction; How to play can be reopened at any time. Completion questions provide a chance to explain the concept rather than only place pieces.

## Visual memory conventions

- **Stack:** function frames form a vertical stack. The active function is at the top, its caller waits below, and locals appear inside their owning frame. Frames have layered edges to communicate separate workspaces. Return removes the relevant frame. This illustrates call order, not a universal physical growth direction.
- **Heap:** each live allocation is an independent block. The block remains across a function return and disappears after the matching delete. Separate blocks do not imply contiguous addresses.
- **Arrays:** adjacent indexed cells belong to one enclosing allocation. `?` means uninitialized. An optional address view shows simulated element addresses and sizes; the default emphasizes indices and values.
- **Pointers:** the pointer remains a distinct local object. A cable connects it to its live target. A null pointer has no cable; a dangling/invalid pointer displays a warning. A one-past pointer is labeled and is not falsely connected to the next allocation.
- **References:** an alias label sits on the original object, with no extra value tile suggesting a copy. Scope exit removes the alias even if the original survives.
- **Feedback:** a new or changed value briefly receives emphasis. Existing frames stay still when controls update. Motion is disabled with the operating system's reduced-motion preference. Status and explanation remain available without animation.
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

Wrong actions and destinations preserve the diagram and progress. Future moves are unavailable. Dragging, clicking, and keyboard placement use the same guard. Sandbox offers variations through editable source and presets, including lost addresses, null access, and input-controlled array sizes.

## Verification and remaining evaluation

The implementation was checked with 20 engine/interaction tests and a browser journey completing all 34 moves. The browser checks also cover incorrect placement, keyboard and native drag/drop, source and address disclosure, a pointer cable, sandbox source changes, compile errors, leaks, a bounded infinite loop, saved progress, and a 390px layout including a populated array. Desktop and phone screenshots were visually reviewed. These checks establish functional behavior, not student learning outcomes.

A useful next evaluation is a formative comparison with 3–5 students using the original and revised UI. Ask each to identify the next line, place the first local, explain the difference between a pointer and its pointee, and predict what survives a return. Record first-correct-action time, wrong placements, help requests, and their explanation. Counterbalance which design is seen first; report the sample size and observations without treating a small sample as statistically established improvement.

## Teaching material reviewed

- Project pitch: target learners and historical project scope.
- First presentation: initial design, project architecture, team context.
- M3L1: call frames, scope, automatic/dynamic storage and passing data.
- M3L2: pointers, addresses, dereferencing, null, and reference rules.
- M3L3: runtime arrays, new/delete, leaks, null versus deallocation.
- User's pasted topic outline: supplemental topic coverage.

The documents were used as source material. The user's request and subsequent feedback govern the implementation.
