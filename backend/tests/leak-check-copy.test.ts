import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error The sync script is plain JavaScript without type declarations.
import { expectedCopy, SHARED_FILES } from "../scripts/sync-leak-check.mjs";

// The Edge Function grades with a copy of the browser's checker; the two must never differ.
test("the function's Lobster files match src/ (run npm run sync:leak-check after editing them)", () => {
  for (const name of SHARED_FILES as string[]) {
    const copy = readFileSync(new URL(`../supabase/functions/_shared/lobster/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    assert.equal(copy, expectedCopy(name), `${name} is out of date`);
  }
});
