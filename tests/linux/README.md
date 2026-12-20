# Linux browser checks

Tooling to reproduce and check **Linux-only** behaviour of the app's UI
(layout differences such as classic scrollbars, Linux fonts, ...) in a real
Chromium: the app from the Vite dev server, driven over CDP, with a screenshot
and layout measurements as the result.

Run it on a Linux machine. The container that used to bring Linux to any host
(`tests/linux/run.sh`, on the `jacarium-builder` image of the root
`Containerfile`) was removed together with that image; the scripts themselves
never needed it.

## Prerequisites

- a Linux machine with Chromium or Chrome (`/usr/bin/chromium`,
  `chromium-browser`, `google-chrome`; `CHROME_BIN=/path` names another one)
- the checkout's own `node_modules` (`npm ci`), installed on that machine

## Usage

```bash
# Screenshot + layout measurements of a page in Linux Chromium
node tests/linux/screenshot.mjs --page Documents --out documents
node tests/linux/screenshot.mjs --page Documents --selector 'div[style*="width"]' \
    --measure 'div.flex-1.overflow-y-auto' --out documents-sidebar
node tests/linux/screenshot.mjs --page Kanban --overlay-scrollbars --dark --out kanban-overlay

# Worked example: the Documents sidebar right-hand gap
node tests/linux/examples/documents-sidebar.mjs                      # classic scrollbars (Linux default)
node tests/linux/examples/documents-sidebar.mjs --overlay-scrollbars # what the Electron fix enables
```

Outputs (PNG + JSON with the measurements) go to `tests/linux/out/`, which is
git-ignored (`LINUX_OUT` names another folder). `tests/run-all.sh` only picks
up `tests/*.test.mjs` / `tests/*.test.py`, so nothing under `tests/linux/` runs
as part of the normal suite - these are run by hand.

## Reusing it for a new issue

1. Reproduce interactively first:
   `node tests/linux/screenshot.mjs --page <Page> --measure '<css selector>'`
   prints, for the element and each ancestor, `scrollWidth`/`clientWidth`/
   `offsetWidth`, the scrollbar gutter and whether it overflows horizontally.
   Compare with `--overlay-scrollbars` (macOS-like zero-width scrollbars) to
   tell "classic scrollbar gutter" apart from real content overflow.
2. If the page needs state (seeded records, an expanded tree, an open dialog),
   write a small setup module and pass it with `--setup`:
   ```js
   // tests/linux/setups/my-issue.mjs  (synthetic data only - never real records)
   export default async function ({ evaluate, send, sleep }) {
     await evaluate(`(async () => {
       const m = await import('/src/utils/documents.js');
       await m.createDocument({ title: 'Synthetic title', content: 'x', category: 'General' });
     })()`);
     await send('Page.reload'); await sleep(4000);
   }
   ```
   Anything served by Vite can be imported inside `evaluate` (the app's own
   IndexedDB helpers are the easiest way to seed data).
3. Turn it into a repeatable check: copy `examples/documents-sidebar.mjs`,
   keep the header comment describing the bug and what the checks prove, and
   run it before and after the fix.
   The helpers in `lib/harness.mjs` (`startVite`, `launchChromium`, `connect`,
   `measureChainExpr`, `clickNavPage`, `makeChecker`) are the whole API.

The scripts also run on macOS (`CHROME_BIN=... node tests/linux/...`), which is
useful for a side-by-side macOS vs Linux comparison of the same measurements.

Notes:
- The harness starts Vite with `lib/vite.config.mjs` (the repo config with file
  watching disabled): watching the whole repo can exceed a machine's inotify
  limit, and the headless browser never needs HMR. The first Vite start
  pre-bundles all dependencies, which can take a couple of minutes; the
  harness waits for that before opening the browser.
- Chromium on Linux uses classic scrollbars, like the Electron build on Linux,
  so scrollbar-gutter layout differences reproduce faithfully.
- As root or in a container (`LINUX_CONTAINER=1`, `/run/.containerenv`,
  `/.dockerenv`) Chromium is started without its sandbox.
