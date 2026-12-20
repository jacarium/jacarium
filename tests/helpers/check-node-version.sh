#!/bin/bash
# The Node.js preflight of tests/run-all.sh: the `node` and the `npm` on the
# PATH must be the version .nvmrc pins, the one the server image and the
# builds run.
#
# Why: rebuild.sh switches to the .nvmrc version through nvm inside its own
# process only. `./rebuild.sh && npm ci && tests/run-all.sh` in a shell whose
# default node is another version therefore ran `npm ci` and every test on
# that other version (Node.js 24.18.0 against the pinned 26.15.1, found
# 2026-12-20), and nothing said so.
#
# Exit code 0 = node and npm are on the pinned version (or
# ALLOW_NODE_MISMATCH is set, with a warning), 1 = they are not; the fix is
# printed. Nothing is installed or changed.
#
# An .nvmrc that is missing, cannot be read or names no version is exit 1
# whatever ALLOW_NODE_MISMATCH says: there is no pinned version to compare
# with, and an empty one would match a node that printed nothing.
#
# set -e: a node or an npm that fails to report its version is an answer this
# script reports itself (`|| true`, then the comparison with the pinned
# version fails and prints the fix); a version that is empty never matches.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NVMRC="${NVMRC_FILE:-$REPO_ROOT/.nvmrc}"

if [ ! -f "$NVMRC" ]; then
    echo "❌ $NVMRC not found: the Node.js version to test with is not known"
    exit 1
fi
if [ ! -r "$NVMRC" ]; then
    echo "❌ $NVMRC cannot be read: the Node.js version to test with is not known"
    echo "   Fix: make it readable (chmod u+r), or restore it with git checkout -- .nvmrc"
    exit 1
fi
WANT="$(tr -d ' \t\r\n' < "$NVMRC" 2>/dev/null)" || true
WANT="${WANT#v}"
if [ -z "$WANT" ]; then
    echo "❌ $NVMRC is empty: the Node.js version to test with is not known"
    echo "   Fix: restore it with git checkout -- .nvmrc (one line, the version, for example 26.15.1)"
    exit 1
fi

problem() {
    if [ -n "${ALLOW_NODE_MISMATCH:-}" ]; then
        echo "⚠️  $1"
        echo "⚠️  ALLOW_NODE_MISMATCH is set: the tests run all the same, and their result does not count for Node.js $WANT"
        exit 0
    fi
    echo "❌ $1"
    echo "   Fix: nvm use                 (in $REPO_ROOT; nvm install first when $WANT is not installed)"
    echo "    or: export PATH=\"\$HOME/.nvm/versions/node/v$WANT/bin:\$PATH\""
    echo "   then run npm ci again when it ran on the other version."
    echo "   ALLOW_NODE_MISMATCH=1 runs the tests on another version on purpose."
    exit 1
}

if ! command -v node >/dev/null 2>&1; then
    problem "node is not on the PATH; .nvmrc pins Node.js $WANT"
fi
HAVE="$(node --version 2>/dev/null | tr -d ' \t\r\n')" || true
HAVE="${HAVE#v}"
if [ -z "$HAVE" ] || [ "$HAVE" != "$WANT" ]; then
    problem "node is ${HAVE:-unknown} ($(command -v node)), .nvmrc pins $WANT"
fi
echo "✓ node $HAVE ($(command -v node)) is the version in .nvmrc"

# npm is a script run by a node of its own choosing (its shebang): `npm
# version --json` reports the Node.js it really runs on.
if ! command -v npm >/dev/null 2>&1; then
    problem "npm is not on the PATH; .nvmrc pins Node.js $WANT"
fi
NPM_NODE="$(cd "$REPO_ROOT" && npm version --json 2>/dev/null | sed -n 's/^ *"node": *"\([^"]*\)".*/\1/p' | head -1)" || true
if [ -z "$NPM_NODE" ] || [ "$NPM_NODE" != "$WANT" ]; then
    problem "npm ($(command -v npm)) runs on Node.js ${NPM_NODE:-unknown}, .nvmrc pins $WANT"
fi
echo "✓ npm ($(command -v npm)) runs on Node.js $NPM_NODE"
exit 0
