#!/usr/bin/env node
// Runs every seed file listed in supabase/config.toml against the linked project.
// `supabase db push --include-seed` runs a seed only once and skips it after it changes,
// so new or edited built-in levels would never arrive. Every seed is an idempotent upsert.
// Usage: npm run db:seed (also part of npm run db:push).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const supabaseDir = join(import.meta.dirname, "..", "supabase");
const config = readFileSync(join(supabaseDir, "config.toml"), "utf8");
const list = config.match(/\[db\.seed\][\s\S]*?sql_paths\s*=\s*\[([^\]]*)\]/)?.[1];
const seeds = [...(list ?? "").matchAll(/"([^"]+)"/g)].map((match) => join("supabase", match[1]));
if (!seeds.length) throw new Error("No [db.seed] sql_paths found in supabase/config.toml");

for (const seed of seeds) {
  // Output is the query result, which is empty for seeds; show it only when something fails.
  // One command string: npx needs a shell on Windows, and the paths come from config.toml.
  const run = spawnSync(`npx supabase db query --linked -f "${seed}"`, { cwd: join(supabaseDir, ".."), encoding: "utf8", shell: true });
  if (run.status !== 0) {
    process.stderr.write(`${run.stdout}${run.stderr}`);
    console.error(`Seeding failed: ${seed}`);
    process.exit(run.status ?? 1);
  }
  console.log(`Seeded ${seed}`);
}
