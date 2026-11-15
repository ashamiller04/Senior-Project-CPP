import { build } from 'esbuild';
import { readFile, readdir, writeFile, mkdir, cp } from 'node:fs/promises';
import { authTreeShaking } from './esbuild-auth.mjs';

// Bundle the real compiler into a Blob worker so the demo works from file://.
const worker = await build({ entryPoints: ['src/worker.js'], bundle: true,
  format: 'iife', target: ['es2022'], minify: true, write: false, legalComments: 'inline' });
const workerCode = worker.outputFiles[0].text;
// The portable demo is always offline: backend constants are empty, so no requests are made.
const offline = { __SUPABASE_URL__: '""', __SUPABASE_ANON_KEY__: '""', __MEMORY_MAPPER_API__: '""', __MEMORY_MAPPER_ANON_KEY__: '""', __MEMORY_MAPPER_TOKEN__: '""', __MEMORY_MAPPER_INSTRUCTOR_TOKEN__: '""' };
const app = await build({ entryPoints: ['src/app.js'], bundle: true, define: offline,
  format: 'iife', target: ['es2022'], minify: true, write: false, legalComments: 'inline',
  plugins: [authTreeShaking, { name: 'embedded-worker', setup(builder) {
    builder.onResolve({ filter: /worker-url\.js$/ }, () => ({ path: 'embedded-worker', namespace: 'portable' }));
    builder.onLoad({ filter: /.*/, namespace: 'portable' }, () => ({
      contents: `export default URL.createObjectURL(new Blob([${JSON.stringify(workerCode)}], {type:'text/javascript'})); export const workerType = 'classic';`,
      loader: 'js'
    }));
  }}, { name: 'embedded-treasure-art', setup(builder) {
    // The single file has no assets folder, so artwork is inlined as data URIs.
    builder.onResolve({ filter: /treasure-assets\.js$/ }, () => ({ path: 'treasure-assets', namespace: 'portable-art' }));
    builder.onLoad({ filter: /.*/, namespace: 'portable-art' }, async () => {
      const types = { '.png': 'image/png', '.webp': 'image/webp' }, urls = {};
      for (const name of await readdir('assets/treasure')) {
        const type = types[name.slice(name.lastIndexOf('.'))];
        if (type) urls[name] = `data:${type};base64,${(await readFile(`assets/treasure/${name}`)).toString('base64')}`;
      }
      return { contents: `const urls = ${JSON.stringify(urls)}; export const treasureAsset = name => urls[name];`, loader: 'js' };
    });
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
await writeFile('portable/C++ Puzzles.html', html);
await writeFile('portable/START HERE.txt', `C++ Puzzles: portable demo

1. Download and extract the ZIP (if using the ZIP).
2. Open "C++ Puzzles.html" in a current desktop browser, such as Chrome or Edge.
   Double-click it, or drag it into a browser window.
3. No installation, Node.js, terminal, or local server is needed.

Sign-in is simulated, so any valid email and password continue:
- Sign in with any email, or continue as a guest, to play as a student.
- Sign in as instructor@ufl.edu to also get Create a level on the home page.

For a demonstration: sign in, start Memory Mapper, begin with Function frames,
and select or drag a piece. Then show Sandbox by editing a value and clicking
Compile & reset. To show level creation, sign out, sign in as the instructor,
paste a C++ program into Create a level, play it, and publish it.

This is a functional teaching prototype powered by Lobster's C++ compiler and
simulator. It supports a subset of C++, with bounded execution and simulated
addresses. It has no server, real accounts, or cloud storage: accounts, progress,
and published levels are saved only in this browser. Mobile file-preview apps
may not run the demo, so use a desktop browser for the presentation.

The single HTML file includes the interface, all lessons, styling, and compiler.
It does not need the other files to run. Third-party notices and license files
are included separately for attribution.
`);
await writeFile('portable/THIRD_PARTY.md', notices);
await cp('licenses', 'portable/licenses', { recursive: true });
console.log(`Portable demo: portable/C++ Puzzles.html (${Math.round(Buffer.byteLength(html) / 1024)} KiB)`);
