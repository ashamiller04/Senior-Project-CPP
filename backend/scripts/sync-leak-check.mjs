#!/usr/bin/env node
// Copies the frontend's Lobster engine adapter and leak checker into the Edge Function tree,
// so the deployed bundle contains them (functions cannot import files outside supabase/).
// Usage: npm run sync:leak-check. tests/leak-check-copy.test.ts fails when the copies drift.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SHARED_FILES = ["engine.js", "leak-check.js", "leak-check.d.ts"];
const source = new URL("../../src/", import.meta.url);
const target = new URL("../supabase/functions/_shared/lobster/", import.meta.url);
const header = (name) => name.endsWith(".d.ts") ? "" : `// Copied from src/${name} by backend/scripts/sync-leak-check.mjs. Edit the original, then rerun npm run sync:leak-check.\n`;

/** The text a copy must have: the original with LF line endings and a provenance line. */
export function expectedCopy(name) {
  const text = readFileSync(new URL(name, source), "utf8").replace(/\r\n/g, "\n");
  // The self-types directive must stay the first comment, so the provenance line goes after it.
  const [first, ...rest] = text.split("\n");
  return first.startsWith("/* @ts-self-types") ? [first, header(name) + rest.join("\n")].join("\n") : header(name) + text;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(target, { recursive: true });
  for (const name of SHARED_FILES) writeFileSync(new URL(name, target), expectedCopy(name));
  console.log(`Copied ${SHARED_FILES.join(", ")} into ${fileURLToPath(target)}`);
}
