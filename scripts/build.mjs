import { build } from 'esbuild';
import { mkdir, copyFile, cp } from 'node:fs/promises';
await mkdir('dist', { recursive: true });
await build({ entryPoints: ['src/app.js', 'src/worker.js'], outdir: 'dist', bundle: true,
  format: 'esm', target: ['es2022'], minify: true, sourcemap: true,
  legalComments: 'linked', logLevel: 'info' });
await copyFile('index.html', 'dist/index.html');
await copyFile('src/style.css', 'dist/style.css');
await copyFile('THIRD_PARTY.md', 'dist/THIRD_PARTY.md');
await cp('licenses', 'dist/licenses', { recursive: true });
