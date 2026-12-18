/**
 * The browser preflight of tests/run-all.sh: are the browser builds that the
 * repo's own playwright-core expects installed?
 *
 * Every real-browser test SKIPs with exit code 0 when its browser cannot
 * start. After a playwright-core bump (1.65.2 -> 1.66.0, 2026-12-18) the new
 * builds were not in the browser cache, so 167 tests skipped and the whole
 * suite "passed" in a quarter of its time. run-all.sh therefore asks this
 * script before the first test and stops when a browser is missing.
 *
 * What is checked, with node_modules/playwright-core as installed:
 *   - chromium, webkit, firefox (the engines the tests launch: chromium
 *     everywhere, webkit and firefox through the *_ENGINES lists): the file
 *     at <engine>.executablePath() exists - no launch;
 *   - chromium-headless-shell (what chromium.launch() really starts, headless
 *     being the default): playwright-core has no public path for it, so
 *     headless Chromium is launched once and closed.
 * PLAYWRIGHT_BROWSERS_PATH is honoured, as playwright-core itself does.
 *
 * Output: one line per browser; when one is missing, the install command.
 * Exit code 0 = all four present, 1 = a browser is missing (or
 * playwright-core cannot be loaded).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const firstLine = (e) => String((e && e.message) || e).split('\n')[0];

let pw;
let version = '';
try {
  pw = require('playwright-core');
  version = require('playwright-core/package.json').version;
} catch (e) {
  console.log(`❌ playwright-core cannot be loaded (${firstLine(e)})`);
  console.log('   Fix: npm install --no-save jsdom fake-indexeddb playwright-core');
  process.exit(1);
}

const missing = [];
for (const engine of ['chromium', 'webkit', 'firefox']) {
  let file = '';
  try { file = pw[engine].executablePath(); } catch (e) { file = ''; }
  if (file && fs.existsSync(file)) {
    console.log(`✓ ${engine}: ${file}`);
  } else {
    console.log(`❌ ${engine}: not installed for playwright-core ${version}${file ? ` (no file at ${file})` : ''}`);
    missing.push(engine);
  }
}

try {
  const browser = await pw.chromium.launch();
  const shell = browser.version();
  await browser.close();
  console.log(`✓ chromium-headless-shell: starts (${shell})`);
} catch (e) {
  console.log(`❌ chromium-headless-shell: headless Chromium could not start (${firstLine(e)})`);
  missing.splice(missing.includes('chromium') ? 1 : 0, 0, 'chromium-headless-shell');
}

if (missing.length) {
  console.log('');
  console.log(`❌ Browsers missing for playwright-core ${version}: ${missing.join(', ')}`);
  console.log(`   Fix: npx playwright-core install ${missing.join(' ')}`);
  process.exit(1);
}
process.exit(0);
