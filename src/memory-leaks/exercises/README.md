# Adding memory-leak exercises

Add one `.json` file per exercise to this folder. The filename determines the
build order alphabetically; it is not shown to students.

Each file must contain these fields:

```json
{
  "title": "A short exercise title",
  "prompt": "Tell the student what memory leak to fix.",
  "code": "int main() {\n  int* value = new int(1);\n  return *value;\n}",
  "solution": "int main() {\n  int* value = new int(1);\n  int result = *value;\n  delete value;\n  return result;\n}",
  "addedLines": ["  int result = *value;", "  delete value;"]
}
```

`code` is the starting program. `solution` is the corrected program shown
after an incorrect submission. `addedLines` lists the lines added by the
solution and is used to highlight the suggested fix.

After adding or changing a file, run:

```sh
npm run build
```

The build validates the files and embeds them into
`src/memory-leaks/js/main.js`, so the exercise page remains usable offline.
