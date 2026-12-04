/**
 * Vite's import suffixes, for the tests that bundle the app with esbuild (the jsdom harnesses: one CommonJS
 * file, so a lazily imported part - a viewer of the Documents page - is bundled with it).
 *
 * The app is built by Vite, and Vite gives two suffixes a meaning that plain esbuild does not know:
 *
 *   import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';   // the URL the file is served at
 *   import source from '../some/file.js?raw';                          // the file's text
 *
 * esbuild drops the suffix and bundles the file as a module, and the default import then names an export that
 * is not there ("No matching export ... for import default"). This plugin answers them as Vite does:
 *
 *   ?url  -> a string, '/assets/<file name>' (no test serves it: nothing in jsdom starts a worker or loads it);
 *   ?raw  -> the file's text, as the default export.
 *
 * Put it FIRST in `plugins`: a test's own resolver for bare names would otherwise take the import first.
 * `?worker` and import.meta.glob are not used in src/; a `new Worker(new URL('./x.js', import.meta.url))` is
 * left to esbuild as before (it stays a runtime expression, which no jsdom test reaches).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const SUFFIX = /\?(url|raw)$/;

/** @param {{ repo?: string }} [options] the checkout whose node_modules bare names are resolved from (default: the importer's) */
export function viteImports({ repo = null } = {}) {
  return {
    name: 'vite-imports',
    setup(build) {
      build.onResolve({ filter: SUFFIX }, (args) => {
        const kind = SUFFIX.exec(args.path)[1];
        const bare = args.path.replace(SUFFIX, '');
        let file;
        if (bare.startsWith('.') || path.isAbsolute(bare)) file = path.resolve(args.resolveDir, bare);
        else {
          const from = createRequire(path.join(repo || args.resolveDir, 'package.json'));
          try { file = from.resolve(bare); } catch { file = path.join(repo || args.resolveDir, 'node_modules', bare); }   // (a file the package does not export by name)
        }
        if (!fs.existsSync(file)) return { errors: [{ text: `vite-imports: ${args.path} is not a file (${file})` }] };
        return { path: file, namespace: `vite-${kind}` };
      });
      build.onLoad({ filter: /.*/, namespace: 'vite-url' }, (args) => ({ contents: `export default ${JSON.stringify(`/assets/${path.basename(args.path)}`)};`, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'vite-raw' }, (args) => ({ contents: fs.readFileSync(args.path, 'utf8'), loader: 'text' }));
    },
  };
}
