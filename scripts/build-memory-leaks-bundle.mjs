import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(root, 'src', 'memory-leaks', 'js');

await mkdir(outputDirectory, { recursive: true });
await build({
  entryPoints: [path.join(root, 'src', 'memory-leaks', 'source', 'main.js')],
  outfile: path.join(outputDirectory, 'main.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  sourcemap: false,
  minify: false,
  logLevel: 'info'
});

console.log(`Built memory-leaks bundle in ${outputDirectory}`);
