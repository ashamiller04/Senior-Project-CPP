# Instructor-created levels

An instructor pastes a C++ program and gets a playable level. Nothing about a new level is hardcoded, and it uses the same player, grading, and progress as the built-in lessons.

## How a level is made

`src/level-generator.js` runs the program in the same Lobster engine students use and compares memory before and after each engine step. Those differences become moves:

| Move | Example card | Destination |
| --- | --- | --- |
| Call | `addOne(5)`, `swap(0x2710, 0x2714)` | `stack` |
| Return | `Remove addOne() from stack` | `frame:addOne` |
| New variable | `x = 5`, `p → x at 0x2710`, `temps = {1, 2}` | `frame:main` |
| Write | `x = 6`, `*p = 11`, `scores[0] = 10`, `p.x = 3` | The object written |
| Allocate | `new int(8)`, `int[3]`, `new Hero` | `heap` |
| Free | `delete p`, `delete[] scores` | The allocation |
| Reference | `alias names x` | The object named |
| End of block | `bonus goes out of scope` | The variable |

Because every value and address is read from the simulation, a card cannot disagree with what the program does. `tests/level-generator.test.mjs` pastes the code of all 15 built-in lessons and requires the same line, correct card, and destination as the hand-written step.

Several engine events merge into one move: a frame and its parameters, an allocation and its initial value, constructor and destructor frames, and locals destroyed by a return.

Generated checkpoints use `when: { step: N }`, the exact engine step. Hand-written lessons keep their semantic conditions, and `matches()` in `src/engine.js` accepts both.

## Standard feedback

`src/feedback.js` holds one message per misconception, such as `nullDoesNotFree` or `pointerStoresAddress`. Each generated wrong card carries a code, so the same mistake reads the same way in every level. Messages explain why a card is wrong and never name the correct card or destination. `TARGET_ERRORS` does the same for wrong destinations, by move kind.

To add a misconception, add its message, then offer it from a builder in `level-generator.js`. Tests fail if a message is never offered, or if one reveals the answer or has an unfilled value.

The 15 built-in lessons keep their hand-written messages. Those are more specific than the standard ones because they can refer to a particular lesson's story.

## What the instructor can change

Only a title and the code are required. In the editor (`src/author.js`) an instructor can also:

- Rename the file shown above the code. It defaults to `main.cpp` and is only a label: the engine compiles the same way whatever it is called.
- Turn any step on or off. Loop counters and iterations after the third start off.
- Rewrite, add, or remove wrong cards and their messages.
- Rewrite a step's hint and its explanation.
- Play the level as a student before publishing. Preview moves are not recorded.

Pasting into the code box builds the level right away; after typing, use **Build level** or Ctrl+Enter. Pointing at a step marks its line in the code.

Edits are keyed by line, kind, and card. If the code changes so that a step no longer matches, its edit is dropped and the editor says how many were lost.

## Programs that cannot become a level

The instructor gets a message explaining each of these, with a line number where there is one:

- Compile errors, or no `main()`.
- Reading input with `cin`. A level runs without typing.
- Library types that manage the heap themselves, such as `std::string` and `std::vector`.
- Programs that stop with an error, such as a null dereference.
- Loops that do not finish within 20,000 engine steps.
- More than 64 visible steps, the grader's limit.

Two behaviors produce a warning rather than an error, or are simply how the engine works:

- A declaration with no value (`int a;`) takes no engine step, so it appears together with the next statement.
- Recursive frames share a destination name, so dropping on either copy of a frame is accepted.

## Accounts and storage

`src/level-store.js` has two stores with the same interface:

- **Offline or portable:** levels are saved in this browser's localStorage. They are visible only in this browser.
- **With `MEMORY_MAPPER_API`:** levels are saved through the instructor routes in the backend's `API.md`.

Instructor status is `profiles.role`. Signing up can never set it, and clients have no write access to the column. Until an admin screen exists, grant it in SQL:

```sql
update public.profiles set role = 'instructor' where id = '<user id>';
```

Real sign-in is not connected yet. `src/auth.js` is a preview adapter that treats `instructor@ufl.edu` as an instructor. A real adapter must return `role` and `token` on the session; `/me` on the backend returns the role. The editor being hidden from students is a convenience only. The backend checks the role on every call, and its database functions check the role and ownership again.

## Versions

- Saving a draft of a live level creates a new version. Students keep playing the published version until the instructor publishes the new one.
- Published versions are never rewritten, because attempts and progress refer to them.
- Publishing a new version starts students' progress on that level again, since progress belongs to a version.
- Unpublishing hides a level and keeps past attempts.

## Known limits

- **The server cannot run C++.** It checks a level's structure and limits and confirms the grader accepts it, but it cannot confirm that the steps match the program. It trusts the instructor's browser.
- **Answers are readable by a determined student.** The browser needs the answer for immediate feedback, so published levels include it, as the built-in lessons do. Do not use these recorded scores for high-stakes grading.
- **Levels are tied to the engine version.** `when.step` counts engine steps, and each level stores the Lobster version in `engine`. Before upgrading `lobster-vis`, regenerate instructor levels and check them.
- **Levels belong to Memory Mapper.** The storage and routes take a `gameId`, but generating levels for another game needs its own generator and player.

## Running it

Offline, sign in as `instructor@ufl.edu`, then choose **Create a level**:

```sh
npm run dev
```

With the local demo backend (from the backend branch, `npm --prefix backend run dev:local`):

```sh
MEMORY_MAPPER_API=http://127.0.0.1:54329/functions/v1/game-api MEMORY_MAPPER_ANON_KEY=demo-anon-key MEMORY_MAPPER_TOKEN=demo-student MEMORY_MAPPER_INSTRUCTOR_TOKEN=demo-instructor npm run dev
```

Checks:

```sh
npm test
npm run test:author            # against a running dev server
npm run build:portable && npm run test:author:portable
```

Setting `MEMORY_MAPPER_API` for `npm run test:author` also confirms through the API that the published level and its recorded moves reached the backend.
