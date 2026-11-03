import { build } from 'esbuild';
import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';

// Bundle the real compiler into a Blob worker so the demo works from file://.
const worker = await build({ entryPoints: ['src/worker.js'], bundle: true,
  format: 'iife', target: ['es2022'], minify: true, write: false, legalComments: 'inline' });
const workerCode = worker.outputFiles[0].text;
// The portable demo is always offline: backend constants are empty, so no requests are made.
const offline = { __MEMORY_MAPPER_API__: '""', __MEMORY_MAPPER_ANON_KEY__: '""', __MEMORY_MAPPER_TOKEN__: '""', __MEMORY_MAPPER_INSTRUCTOR_TOKEN__: '""', __MEMORY_MAPPER_PORTABLE__: 'true' };
const app = await build({ entryPoints: ['src/app.js'], bundle: true, define: offline,
  format: 'iife', target: ['es2022'], minify: true, write: false, legalComments: 'inline',
  plugins: [{ name: 'embedded-worker', setup(builder) {
    builder.onResolve({ filter: /worker-url\.js$/ }, () => ({ path: 'embedded-worker', namespace: 'portable' }));
    builder.onLoad({ filter: /.*/, namespace: 'portable' }, () => ({
      contents: `export default URL.createObjectURL(new Blob([${JSON.stringify(workerCode)}], {type:'text/javascript'})); export const workerType = 'classic';`,
      loader: 'js'
    }));
  }}] });
const escapeScript = text => text.replace(/<\/script/gi, '<\\/script');
const template = await readFile('index.html', 'utf8');
const css = await readFile('src/style.css', 'utf8');
const notices = await readFile('THIRD_PARTY.md', 'utf8');
const html = template
  .replace('<link rel="stylesheet" href="./style.css">', () => `<style>${css}</style>`)
  .replace('<script type="module" src="./app.js"></script>', () => `<script>${escapeScript(app.outputFiles[0].text)}</script>`)
  .replace('</body>', () => `<!--\n${notices.replace(/-->/g, '-- >')}\n-->\n</body>`);
await mkdir('portable', { recursive: true });
await writeFile('portable/Memory Mapper.html', html);
await writeFile('portable/START HERE.txt', `Memory Mapper — portable demo

1. Download and extract the ZIP (if using the ZIP).
2. Open "Memory Mapper.html" in a current desktop browser, such as Chrome or Edge.
   Double-click it, or drag it into a browser window.
3. The exercises and editable Sandbox work offline. No installation,
   Node.js, terminal, account, or local server is needed.

For Discord: send the ZIP or the HTML file. The recipient should download it
and open it in their browser, rather than use Discord's attachment preview.

For an advisor demonstration: start with Function frames, select or drag a
piece, then show Sandbox by editing a value and clicking Compile & reset.

This is a functional teaching prototype powered by Lobster's C++ compiler and
simulator. It supports a subset of C++, with bounded execution and simulated
addresses. It does not include a separate server, accounts, or cloud storage.
Progress is saved locally where the browser permits it. Mobile file-preview
apps may not execute the demo; use a desktop browser for the presentation.

The single HTML file includes the interface, all lessons, styling, and compiler.
It does not need the other files to run. Third-party notices and license files
are included separately for attribution.
`);
await writeFile('portable/THIRD_PARTY.md', notices);
await cp('licenses', 'portable/licenses', { recursive: true });
console.log(`Portable demo: portable/Memory Mapper.html (${Math.round(Buffer.byteLength(html) / 1024)} KiB)`);
