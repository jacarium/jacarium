#!/bin/bash

# Runs every test in tests/ and prints a summary.
#
# .mjs tests are run with `node`. .py tests are run with the backend's own
# venv interpreter (backend/venv/bin/python) since they import Flask modules
# from backend/ - falls back to plain `python3` with a warning if that venv
# doesn't exist.
#
# Checks dependencies up front (see check_dependencies below) and reports
# anything missing with the exact command to fix it, rather than letting each
# test fail one at a time with its own scattered error. jsdom/fake-indexeddb
# are auto-installed if missing (npm install --no-save, per the convention
# documented in each test file's header - safe, doesn't touch package.json).
# Everything else (node_modules, backend/venv, the TaskWarrior CLI) is only
# reported, never auto-installed, since those touch the system or need a
# deliberate setup step.
#
# Real-browser tests (export-import-theme.test.mjs,
# documents-import-theme.test.mjs, notice-banner-theme.test.mjs,
# documents-find-in-files-live.test.mjs, tailwind-visual-regression.test.mjs,
# editor-codemirror-live.test.mjs, browser-mode.test.mjs: Vite dev server +
# headless Chrome, see tests/helpers/live-documents-app.mjs)
# and the real-Electron tests (pdf-export-electron.test.mjs,
# documents-mermaid-live.test.mjs, documents-pdf-trailing-page.test.mjs,
# documents-code-highlight-live.test.mjs, electron-spellcheck-live.test.mjs,
# editor-codemirror-electron.test.mjs, editor-codemirror-performance.test.mjs:
# Vite dev server + the Electron app
# via Playwright on a throwaway profile, see tests/helpers/electron-app.mjs;
# the PDF export only exists in the desktop app; SKIPs on
# SKIP_ELECTRON_TESTS=1 or when playwright-core / a GUI is unavailable)
# SKIP with exit code 0 and a
# "SKIP:" line when no Chrome/Chromium binary is found or
# SKIP_BROWSER_TESTS=1 is set; set CHROME_BIN to run them there.
#
# The browsers of playwright-core (chromium, chromium-headless-shell, webkit,
# firefox) are checked before the first test (check_browsers below,
# tests/helpers/check-playwright-browsers.mjs): when one is missing the run
# stops with the install command instead of passing on SKIPs. On a machine
# without them, SKIP_BROWSER_TESTS=1 says so on purpose.
#
# Usage:
#   ./tests/run-all.sh
#
# Exit code: 0 if every test passed, 1 if any failed, or node/npm are not the
# version in .nvmrc, or a browser of playwright-core is missing (then no test
# is run).

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
VENV_PYTHON="$REPO_ROOT/backend/venv/bin/python"

cd "$REPO_ROOT" || exit 1

# node and npm must be the version .nvmrc pins: rebuild.sh switches to it
# inside its own process only, so a suite started from a shell with another
# default node ran on that one unnoticed (Node.js 24 against the pinned 26,
# 2026-12-20). Nothing runs on another version; ALLOW_NODE_MISMATCH=1, which
# prints a warning, is the one way past. Before check_dependencies, which
# runs node and may run npm install.
check_node() {
    echo "Checking Node.js against .nvmrc..."
    echo ""
    if bash "$SCRIPT_DIR/helpers/check-node-version.sh"; then
        echo ""
        return 0
    fi
    echo ""
    echo "❌ No test was run: the suite must run on the Node.js version in .nvmrc."
    exit 1
}

check_node

MISSING=0

check_dependencies() {
    echo "Checking dependencies..."
    echo ""

    # Needed by every .mjs test (socket.io-client, yjs, ...)
    if [ ! -d "$REPO_ROOT/node_modules" ]; then
        echo "❌ node_modules/ missing at repo root"
        echo "   Fix: npm install"
        MISSING=1
    else
        echo "✓ node_modules/ present"
    fi

    # Needed by the jacarium-central-backed .mjs tests (they spawn a real
    # server instance)
    if [ ! -d "$REPO_ROOT/jacarium-central/node_modules" ]; then
        echo "❌ jacarium-central/node_modules/ missing"
        echo "   Fix: cd jacarium-central && npm install"
        MISSING=1
    else
        echo "✓ jacarium-central/node_modules/ present"
    fi

    # Needed by the tests that mount real React components in jsdom
    # (cloud-upload-live-sync, collab-cursor-rendering,
    # yjs-server-doc-load-failure) and by the real-browser / Electron tests
    # (playwright-core) - deliberately not in package.json, see those test
    # files' header comments. Safe to auto-install: --no-save never touches
    # package.json/package-lock.json. The three are installed TOGETHER: an
    # `npm install --no-save` prunes every other extraneous package, so
    # installing them one at a time evicts the others (jsdom vanished mid-run
    # once, after playwright-core was installed on its own).
    # This is the one `npm install` left in the scripts (rebuild.sh and run.sh
    # use `npm ci`): jsdom and fake-indexeddb are in no lock file, so there is
    # nothing for `npm ci` to install them from; .npmrc's min-release-age=7
    # applies to them, and nothing of them is built into the app or the image
    # (tests/build_requirements_pinned.test.py lists it with the other known
    # installs that carry no hash).
    if [ -d "$REPO_ROOT/node_modules/jsdom" ] && [ -d "$REPO_ROOT/node_modules/fake-indexeddb" ] && [ -d "$REPO_ROOT/node_modules/playwright-core" ]; then
        echo "✓ jsdom + fake-indexeddb + playwright-core present"
    else
        echo "⚠️  jsdom, fake-indexeddb and/or playwright-core missing (needed by the jsdom-based and browser tests)"
        # playwright-core is a devDependency: install the LOCKED version, or a
        # bare --no-save install upgrades it past the Chromium build on disk
        PW_SPEC=$(cd "$REPO_ROOT" && node -e "const v=(require('./package-lock.json').packages||{})['node_modules/playwright-core']?.version; process.stdout.write(v ? 'playwright-core@'+v : 'playwright-core')" 2>/dev/null || echo playwright-core)
        echo "   Installing now: npm install --no-save jsdom fake-indexeddb $PW_SPEC"
        if (cd "$REPO_ROOT" && npm install --no-save jsdom fake-indexeddb "$PW_SPEC" > /dev/null 2>&1); then
            echo "✓ installed"
        else
            echo "❌ install failed - run it yourself: npm install --no-save jsdom fake-indexeddb playwright-core"
            MISSING=1
        fi
    fi

    # Needed by the .py tests (they import Flask/requests from backend/)
    if [ -x "$VENV_PYTHON" ]; then
        echo "✓ backend/venv present"
        PYTHON="$VENV_PYTHON"
    else
        echo "⚠️  backend/venv missing - falling back to plain python3 for .py tests"
        echo "   Fix: cd backend && python3.14 -m venv venv && venv/bin/pip install -r requirements.txt -c requirements.lock"
        PYTHON="python3"
    fi

    # Needed specifically by taskwarrior_purge.test.py
    if command -v task >/dev/null 2>&1; then
        echo "✓ TaskWarrior CLI present ($(task --version 2>/dev/null))"
    else
        echo "❌ TaskWarrior CLI ('task') not found (needed by taskwarrior_purge.test.py)"
        echo "   Fix: brew install task   (macOS)   /   sudo apt install taskwarrior   (Debian/Ubuntu)"
        MISSING=1
    fi

    # Needed specifically by ai_chat_timeout.test.py, taskwarrior_purge.test.py
    # (they spin up the real Flask app briefly)
    if command -v curl >/dev/null 2>&1; then
        echo "✓ curl present"
    else
        echo "❌ curl not found (needed by the Python test suite)"
        MISSING=1
    fi
    if command -v podman >/dev/null 2>&1 || command -v docker >/dev/null 2>&1; then
        echo "✓ container engine present (container-deploy.test.mjs builds and runs the browser deployment)"
    else
        echo "⚠️  no podman/docker: container-deploy.test.mjs will SKIP"
    fi

    echo ""
    if [ "$MISSING" -ne 0 ]; then
        echo "⚠️  One or more required dependencies are missing (see ❌ above)."
        echo "   Tests that need them will fail until they're installed."
    fi
    echo ""
}

check_dependencies

# The browsers the real-browser tests launch must be installed for the
# playwright-core in node_modules: those tests SKIP with exit code 0 when
# their browser cannot start, so after a playwright-core bump without
# `npx playwright-core install` the whole suite "passed" with 167 SKIPs
# (2026-12-18). Nothing runs until they are there; SKIP_BROWSER_TESTS=1, which
# makes those tests skip on purpose, is the one way past.
check_browsers() {
    if [ -n "${SKIP_BROWSER_TESTS:-}" ]; then
        echo "⚠️  SKIP_BROWSER_TESTS is set: the browsers are not checked, the real-browser tests will SKIP"
        echo ""
        return 0
    fi
    echo "Checking the browsers of playwright-core..."
    echo ""
    if node "$SCRIPT_DIR/helpers/check-playwright-browsers.mjs"; then
        echo ""
        return 0
    fi
    echo ""
    echo "❌ No test was run: with a browser missing, the real-browser tests would SKIP and the suite would pass without them."
    echo "   Install the browsers (the Fix line above), or set SKIP_BROWSER_TESTS=1 to run without the real-browser tests."
    exit 1
}

check_browsers

declare -a RESULTS=()
FAILED=0
# The test-only packages must survive the whole run: a test or script that
# runs `npm install` / `npm ci` / `npm prune` in the repo root evicts them,
# and every jsdom test after it fails for the wrong reason. Each test is
# checked afterwards; the first one after which they are gone is named.
TEST_ONLY_PKGS="jsdom fake-indexeddb playwright-core"
test_only_pkgs_present() {
    local p
    for p in $TEST_ONLY_PKGS; do
        [ -d "$REPO_ROOT/node_modules/$p" ] || return 1
    done
    return 0
}
PKGS_AT_START=0
test_only_pkgs_present && PKGS_AT_START=1
PKGS_VANISHED_AFTER=""

run_test() {
    local file="$1"
    local runner="$2"
    local name
    name="$(basename "$file")"

    echo ""
    echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
    echo "  $name"
    echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

    if "$runner" "$file"; then
        RESULTS+=("PASS  $name")
    else
        RESULTS+=("FAIL  $name")
        FAILED=1
    fi

    if [ "$PKGS_AT_START" = 1 ] && [ -z "$PKGS_VANISHED_AFTER" ] && ! test_only_pkgs_present; then
        PKGS_VANISHED_AFTER="$name"
        echo "❌ $TEST_ONLY_PKGS: one or more vanished from node_modules during $name - it ran npm install/ci/prune in the repo root"
        FAILED=1
    fi
}

run_node() { node "$1"; }
run_python() { "$PYTHON" "$1"; }

for file in "$SCRIPT_DIR"/*.test.mjs; do
    [ -e "$file" ] || continue
    run_test "$file" run_node
done

for file in "$SCRIPT_DIR"/*.test.py; do
    [ -e "$file" ] || continue
    run_test "$file" run_python
done

# maintainer-local tests, when present (not part of the published source)
for file in "$SCRIPT_DIR"/../.publish-hooks/tests/*.test.py; do
    [ -e "$file" ] || continue
    run_test "$file" run_python
done

echo ""
echo "═══════════════════════════════════════════════════"
echo "  Summary"
echo "═══════════════════════════════════════════════════"
for line in "${RESULTS[@]}"; do
    echo "  $line"
done
if [ -n "$PKGS_VANISHED_AFTER" ]; then
    echo ""
    echo "❌ The test-only packages ($TEST_ONLY_PKGS) vanished from node_modules after: $PKGS_VANISHED_AFTER"
    echo "   That test (or a script it runs) touched the repo's node_modules (npm install / ci / prune)."
    echo "   Every jsdom-based test after it failed for that reason. Reinstall: npm install --no-save $TEST_ONLY_PKGS"
elif [ "$PKGS_AT_START" = 1 ] && ! test_only_pkgs_present; then
    echo ""
    echo "❌ The test-only packages ($TEST_ONLY_PKGS) are gone at the end of the run."
    FAILED=1
fi
echo ""

if [ "$FAILED" -eq 0 ]; then
    echo "✅ All tests passed"
else
    echo "❌ One or more tests failed"
fi

exit "$FAILED"
