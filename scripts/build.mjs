import { build } from 'esbuild';
import { mkdir, copyFile, cp } from 'node:fs/promises';
import { authTreeShaking } from './esbuild-auth.mjs';

// Optional backend. Unset variables build a fully offline app with preview sign-in.
// Values may come from the ignored root .env.local; variables already set take precedence.
try { process.loadEnvFile('.env.local'); } catch { /* The file is optional. */ }
// SUPABASE_URL turns on real sign-in and, unless MEMORY_MAPPER_API is set, the hosted game API.
// Only public values belong here: the URL and the anon/publishable key ship in the bundle.
const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const apiBase = process.env.MEMORY_MAPPER_API || (supabaseUrl ? `${supabaseUrl}/functions/v1/game-api` : '');
const anonKey = process.env.MEMORY_MAPPER_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
// The demo tokens are baked into the bundle: use only the local demo server's tokens here.
const env = name => JSON.stringify(process.env[name] || '');
export const define = {
  __SUPABASE_URL__: JSON.stringify(supabaseUrl),
  __SUPABASE_ANON_KEY__: JSON.stringify(process.env.SUPABASE_ANON_KEY || ''),
  __MEMORY_MAPPER_API__: JSON.stringify(apiBase),
  __MEMORY_MAPPER_ANON_KEY__: JSON.stringify(anonKey),
  __MEMORY_MAPPER_TOKEN__: env('MEMORY_MAPPER_TOKEN'),
  __MEMORY_MAPPER_INSTRUCTOR_TOKEN__: env('MEMORY_MAPPER_INSTRUCTOR_TOKEN')
};
await mkdir('dist', { recursive: true });
await build({ entryPoints: ['src/app.js', 'src/worker.js'], outdir: 'dist', bundle: true,
  format: 'esm', target: ['es2022'], minify: true, sourcemap: true,
  legalComments: 'linked', logLevel: 'info', define, plugins: [authTreeShaking] });
await copyFile('index.html', 'dist/index.html');
await copyFile('src/style.css', 'dist/style.css');
await copyFile('THIRD_PARTY.md', 'dist/THIRD_PARTY.md');
await cp('licenses', 'dist/licenses', { recursive: true });
await cp('assets', 'dist/assets', { recursive: true });
console.log(supabaseUrl ? `Sign-in: Supabase Auth at ${supabaseUrl}` : 'Sign-in: preview (SUPABASE_URL unset).');
if (apiBase) console.log(`Recording guided moves to ${apiBase}`);
else console.log('Backend recording off (MEMORY_MAPPER_API and SUPABASE_URL unset).');
