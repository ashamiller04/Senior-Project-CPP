import { build } from 'esbuild';
import { mkdir, copyFile, cp } from 'node:fs/promises';

// Optional backend recording. Unset variables build a fully offline app.
// The token is baked into the bundle: use only local demo tokens here.
const env = name => JSON.stringify(process.env[name] || '');
export const define = {
  __MEMORY_MAPPER_API__: env('MEMORY_MAPPER_API'),
  __MEMORY_MAPPER_ANON_KEY__: env('MEMORY_MAPPER_ANON_KEY'),
  __MEMORY_MAPPER_TOKEN__: env('MEMORY_MAPPER_TOKEN'),
  __MEMORY_MAPPER_INSTRUCTOR_TOKEN__: env('MEMORY_MAPPER_INSTRUCTOR_TOKEN'),
  __MEMORY_MAPPER_PORTABLE__: 'false'
};
await mkdir('dist', { recursive: true });
await build({ entryPoints: ['src/app.js', 'src/worker.js'], outdir: 'dist', bundle: true,
  format: 'esm', target: ['es2022'], minify: true, sourcemap: true,
  legalComments: 'linked', logLevel: 'info', define });
await copyFile('index.html', 'dist/index.html');
await copyFile('src/style.css', 'dist/style.css');
await copyFile('THIRD_PARTY.md', 'dist/THIRD_PARTY.md');
await cp('licenses', 'dist/licenses', { recursive: true });
if (process.env.MEMORY_MAPPER_API) console.log(`Recording guided moves to ${process.env.MEMORY_MAPPER_API}`);
else console.log('Backend recording off (MEMORY_MAPPER_API unset).');
