#!/bin/bash
# Jacarium - build the desktop app (backend + UI + Electron packages).
#
#   ./rebuild.sh                       Linux AppImage, on a Linux host
#   ./rebuild.sh --format deb          another package format
#   ./rebuild.sh --platform mac        macOS dmg, on a Mac (--format zip, "dmg zip" or all for more)
#   ./rebuild.sh --testing             a TESTING build (see below)
#
# Options:
#   -p, --platform PLATFORM   linux (default), mac, windows, all
#   -f, --format FORMAT       the package format(s) for the platform; without it the
#                             platform's default is built:
#                               Linux:   AppImage (default), deb, rpm, tar.gz, dir
#                               macOS:   dmg (default), zip, pkg, mas, dir
#                               Windows: nsis (default), portable, msi, zip, dir
#                             'all' builds every format of the platform; a format that
#                             the platform has no target for is refused before the build
#   --print-targets           print the electron-builder target arguments and exit
#                             (what the options above resolve to; nothing is built)
#   --testing                 testing build: unminified UI with source maps, DevTools open,
#                             the MACHINE_ID environment variable is honoured (several
#                             identities on one machine, see ./run.sh --help). Never ship
#                             it. build-mode.cjs is restored to production afterwards.
#   --no-container            accepted and ignored (the build always runs on this host;
#                             the container build it once switched off is gone)
#   -h, --help                this text
#
# The build runs on this host: Node.js per .nvmrc, Python 3.14 with venv
# (requirements.lock is resolved for 3.14) and what electron-builder needs for
# the target. Each platform's packages are built on that platform: Linux
# packages on a Linux host, macOS packages on a Mac, Windows packages on
# Windows. Output: dist-electron/.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
# shellcheck source=scripts/lib.sh
. "$SCRIPT_DIR/scripts/lib.sh"

usage() { sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'; }

PLATFORM="linux"
FORMAT=""               # empty = the platform's default (see default_format)
PRINT_TARGETS=false
TESTING=false

while [ $# -gt 0 ]; do
    case "$1" in
        -p|--platform) PLATFORM="${2:-}"; shift ;;
        -f|--format) FORMAT="${2:-}"; shift ;;
        --print-targets) PRINT_TARGETS=true ;;
        --no-container) ;;      # ignored: every build runs on this host (kept for existing commands)
        --testing) TESTING=true ;;
        -h|--help) usage; exit 0 ;;
        *) log_error "unknown option: $1"; echo "Use --help for usage information"; exit 1 ;;
    esac
    shift
done
case "$PLATFORM" in
    linux|mac|windows|all) ;;
    *) die "invalid platform '$PLATFORM' - must be linux, mac, windows or all" ;;
esac
# The package formats electron-builder knows per platform, and each platform's
# default when --format is not given (several formats may be listed, space
# separated, e.g. --format "dmg zip").
formats_for() {
    case "$1" in
        linux) echo "AppImage deb rpm tar.gz dir" ;;
        mac) echo "dmg zip pkg mas dir" ;;
        windows) echo "nsis portable msi zip dir" ;;
    esac
}
default_format() {
    case "$1" in
        linux) echo "AppImage" ;;
        mac) echo "dmg" ;;
        windows) echo "nsis" ;;
    esac
}
validate_format() {   # $1 platform, $2 format list - every entry must be a target of the platform
    local f known
    known=" $(formats_for "$1") "
    for f in $2; do
        case "$known" in *" $f "*) ;; *) die "--format $f: not a $1 package format (choose from:$known'all' for every one)" ;; esac
    done
}
if [ "$PLATFORM" = all ]; then
    case "$FORMAT" in ""|all) ;; *) die "--platform all takes no --format other than 'all' (each platform builds its default: AppImage, dmg, nsis)" ;; esac
else
    if [ -z "$FORMAT" ]; then FORMAT="$(default_format "$PLATFORM")"; fi
    [ "$FORMAT" = all ] || validate_format "$PLATFORM" "$FORMAT"
fi

BUILD_MODE_LABEL=PRODUCTION; [ "$TESTING" = true ] && BUILD_MODE_LABEL=TESTING
UI_BUILD_ARGS=(); [ "$TESTING" = true ] && UI_BUILD_ARGS=(--testing)

echo "========================================="
echo "Jacarium - Complete Rebuild"
echo "BUILD MODE: $BUILD_MODE_LABEL"
echo "Platform: $PLATFORM"
echo "Format: $FORMAT"
echo "========================================="
echo ""

# A testing build rewrites the tracked build-mode.cjs; put it back whatever
# happens, once packaging is over (electron-builder reads it before that).
restore_build_mode() {
    [ "$TESTING" = true ] || return 0
    bash scripts/build-ui.sh --reset >/dev/null 2>&1 || true
}
trap restore_build_mode EXIT

# electron-builder targets for the platform / format
electron_targets() {
    case "$PLATFORM" in
        linux)
            if [ "$FORMAT" = all ]; then echo "--linux AppImage deb rpm tar.gz"; else echo "--linux $FORMAT"; fi ;;
        mac)
            if [ "$FORMAT" = all ]; then
                echo "--mac dmg zip"
            else echo "--mac $FORMAT"; fi ;;
        windows)
            if [ "$FORMAT" = all ]; then
                echo "--win nsis portable msi zip"
            else echo "--win $FORMAT"; fi ;;
        all)
            if [ "$FORMAT" = all ]; then echo "--linux AppImage deb rpm tar.gz --mac dmg zip --win nsis portable msi zip"
            else echo "--linux AppImage --mac dmg --win nsis"; fi ;;
    esac
}
if [ "$PRINT_TARGETS" = true ]; then
    electron_targets
    trap - EXIT
    exit 0
fi

# ---------------------------------------------------------------------------
# the build itself, on this host
# ---------------------------------------------------------------------------
load_nvm() {
    [ -f "$HOME/.nvm/nvm.sh" ] || return 0
    log_info "loading nvm"
    export NVM_DIR="$HOME/.nvm"
    # shellcheck disable=SC1091
    . "$NVM_DIR/nvm.sh"
    if [ -f .nvmrc ]; then
        local want; want="$(cat .nvmrc)"
        if ! nvm ls "$want" >/dev/null 2>&1; then
            log_info "installing Node.js $want via nvm"
            nvm install "$want"
        fi
        nvm use "$want" >/dev/null
    elif ! command -v node >/dev/null 2>&1; then
        log_warning "Node.js not found - installing the LTS version via nvm"
        nvm install --lts && nvm use --lts >/dev/null
    fi
}

# The Python the backend venv is made with. Pinned to 3.14: requirements.lock
# is resolved for 3.14, the version the container (Red Hat's python3.14 on
# ubi9-minimal) runs too.
# Homebrew's unversioned python3 tracks whatever `brew upgrade` last made
# current, so the versioned formula is resolved explicitly (brew install
# python@3.14).
find_python() {
    local p
    # A python3.14 on the PATH first: Homebrew's own here, the one
    # actions/setup-python installs on a CI runner
    command -v python3.14 && return 0
    if [ "$(uname -s)" = Darwin ]; then
        for p in /opt/homebrew/opt/python@3.14/bin/python3.14 /usr/local/opt/python@3.14/bin/python3.14; do
            [ -x "$p" ] && { echo "$p"; return 0; }
        done
        for p in /opt/homebrew/bin/python3 /usr/local/bin/python3; do
            [ -x "$p" ] && { log_warning "python@3.14 not found via Homebrew - falling back to $p"; echo "$p"; return 0; }
        done
    fi
    command -v python3.14 || command -v python3 || true
}

build_backend() {
    local system_python
    system_python="$(find_python)"
    if [ -z "$system_python" ]; then
        log_warning "Python 3 not found - skipping the backend build (the app falls back to its Node backend, fewer features)"
        return 0
    fi
    log_info "Python: $system_python ($("$system_python" --version))"
    (
        cd backend
        # Empty the venv rather than deleting it (it may be a mount point,
        # which cannot be removed, only emptied)
        reset_venv() { [ -d venv ] && find venv -mindepth 1 -maxdepth 1 -exec rm -rf {} + ; return 0; }
        if [ -d venv ]; then
            local venv_version system_version
            venv_version="$(venv/bin/python3 --version 2>/dev/null || echo unknown)"
            system_version="$("$system_python" --version)"
            if [ "$venv_version" != "$system_version" ]; then
                log_warning "venv Python ($venv_version) differs from $system_version - recreating the venv"
                reset_venv
            fi
        fi
        if [ ! -x venv/bin/python3 ]; then     # missing, or emptied above
            log_info "creating the Python virtual environment"
            "$system_python" -m venv venv
        fi
        local python_bin="$PWD/venv/bin/python3"
        rm -rf build/ dist/

        # Supply-chain cooldown for every pip install (pip counterpart of .npmrc
        # min-release-age=7): only versions uploaded to PyPI at least 7 days ago.
        # Needs pip >= 26.1; a bootstrapped pip older than that cannot express the
        # cooldown for its own upgrade, so probe for the option offline first.
        # pip itself comes at the one version requirements-pip.txt pins, checked
        # against the sha256 digests there (scripts/lock-build-requirements.py
        # writes the file) - with or without the cooldown, never "the newest".
        local cooldown="--uploaded-prior-to=P7D"
        if "$python_bin" -m pip install "$cooldown" --help >/dev/null 2>&1; then
            "$python_bin" -m pip install -q --disable-pip-version-check "$cooldown" --require-hashes --no-deps --only-binary=:all: -r requirements-pip.txt
        else
            echo "Bootstrapped pip predates 26.1 - installing the pinned pip without the release cooldown"
            "$python_bin" -m pip install -q --disable-pip-version-check --require-hashes --no-deps --only-binary=:all: -r requirements-pip.txt
        fi
        # Versions locked past the cooldown on the maintainer's request (cooldown-exceptions.txt):
        # installed first at exactly those versions, so the cooldown install below keeps them.
        if grep -qvE '^[[:space:]]*(#|$)' cooldown-exceptions.txt 2>/dev/null; then
            log_info "installing the approved cooldown exceptions: $(grep -vE '^[[:space:]]*(#|$)' cooldown-exceptions.txt | tr '\n' ' ')"
            "$python_bin" -m pip install -q --disable-pip-version-check --no-deps -r cooldown-exceptions.txt -c requirements.lock
        fi
        "$python_bin" -m pip install -q --disable-pip-version-check "$cooldown" -r requirements.txt -c requirements.lock
        # PyInstaller and what it needs: exact versions and sha256 digests
        # (requirements-build.txt, the whole set but `packaging`, which the
        # lock above installed - hence --no-deps)
        "$python_bin" -m pip install -q --disable-pip-version-check "$cooldown" --require-hashes --no-deps --only-binary=:all: -r requirements-build.txt

        # the pages this backend serves itself need their vendored assets
        # (PyInstaller packages backend/static)
        node ../scripts/vendor-assets.mjs --strict

        echo "Building Flask backend for platform: $(uname -s)"
        echo "Running PyInstaller with spec file (excludes system libraries)..."
        "$python_bin" -m PyInstaller flask-backend.spec

        # onedir build: dist/flask-backend/ holds the launcher plus _internal/
        [ -f dist/flask-backend/flask-backend ] || die "backend build failed"
        # The Python frozen into the backend is the venv's (what PyInstaller ran under): the frozen
        # binary prints its own version (app_standalone.py --runtime-version), build.yml compares it
        # to the workflow's pin, the installers' SBOM gets it from the bundled libpython on Linux only.
        local frozen_python venv_python
        frozen_python="$(dist/flask-backend/flask-backend --runtime-version)" || die "the frozen backend cannot report its Python version"
        venv_python="$("$python_bin" -c 'import platform; print(platform.python_version())')"
        [ "$frozen_python" = "$venv_python" ] || die "the frozen backend carries Python $frozen_python, the venv has $venv_python"
        log_info "frozen backend: Python $frozen_python"
        log_success "backend built ($(du -sh dist/flask-backend | cut -f1)) - backend/dist/flask-backend/flask-backend"
    )
}

build_here() {
    CALLER_NODE="$(node --version 2>/dev/null || true)"
    load_nvm
    need_cmd node "install Node.js (see .nvmrc), or install nvm: https://github.com/nvm-sh/nvm"
    need_cmd npm
    log_info "Node.js $(node --version), npm $(npm --version)"

    log_info "configuring npm timeouts for electron-builder"
    npm config set fetch-timeout 600000
    npm config set fetch-retry-mintimeout 20000
    npm config set fetch-retry-maxtimeout 120000
    log_info "clearing the electron-builder cache"
    rm -rf ~/.cache/electron-builder/

    log_info "cleaning previous builds"
    rm -rf dist/ dist-electron/

    # npm ci, not npm install: exactly what package-lock.json holds (integrity
    # hashes included), and a failure when package.json and the lock disagree
    # rather than a rewritten lock. It empties node_modules first, so the
    # test-only packages (jsdom, fake-indexeddb, playwright-core) go with it:
    # tests/run-all.sh puts them back.
    log_info "installing npm dependencies (npm ci: package-lock.json as it is)"
    npm ci

    log_info "building the Python backend"
    build_backend
    # the licence list's Python side (scripts/generate-licences.mjs): the packages the frozen backend
    # bundles, read from PyInstaller's analysis - --strict fails on one without an entry. No backend
    # built (no Python here), no Python side.
    if [ -f backend/build/flask-backend/Analysis-00.toc ]; then
        export JACARIUM_LICENCES_PYTHON=frozen
    fi

    log_info "building the UI ($BUILD_MODE_LABEL)"
    bash scripts/build-ui.sh "${UI_BUILD_ARGS[@]+"${UI_BUILD_ARGS[@]}"}"
    [ -f dist/index.html ] || die "frontend build failed"
    log_success "frontend built ($(du -sh dist | cut -f1))"

    # The spell checker's dictionaries for the Linux and Windows packages
    # (resources/dictionaries; electron/spellcheck.cjs): fetched from the
    # Electron release in package-lock.json and checked against the sha256
    # pinned in electron/spellcheck-dictionaries.json - nothing is fetched
    # when build/dictionaries already verifies. macOS uses the system
    # checker and packages none.
    case "$PLATFORM" in
        linux|windows|all)
            log_info "the spell checker's dictionaries (pinned, verified)"
            node scripts/fetch-spellcheck-dictionaries.mjs || die "the spell-checking dictionaries did not verify"
            ;;
    esac

    log_info "packaging the Electron application"
    # --publish never: this script only builds. On a CI runner electron-builder
    # would otherwise try to upload to GitHub on its own when it sees a tag; the
    # release workflow publishes the files itself, after checking them.
    # shellcheck disable=SC2046  # the target list is deliberately word-split
    npx electron-builder $(electron_targets) --publish never
    [ -d dist-electron ] || die "Electron packaging failed"
    log_success "Electron packaging complete"
}

# The frozen backend and the native modules are built for this machine, so a
# platform's packages are built on that platform (Linux packages on a Linux
# host); said once, the build goes on.
case "$(uname -s)" in Linux) HOST_PLATFORM=linux ;; Darwin) HOST_PLATFORM=mac ;; MINGW*|MSYS*|CYGWIN*) HOST_PLATFORM=windows ;; *) HOST_PLATFORM="" ;; esac
if [ "$PLATFORM" != "$HOST_PLATFORM" ]; then
    log_warning "building $PLATFORM packages on $(uname -s): the Python backend and the native modules are built for this machine -"
    log_warning "build each platform's packages on that platform (Linux packages on a Linux host)"
fi
log_warning "building on this host (dependencies must be installed)"
build_here

echo ""
echo "========================================="
log_success "Build complete!"
echo "========================================="
echo ""
echo "Packages in dist-electron/:"
found=false
for f in dist-electron/*; do
    [ -f "$f" ] || continue
    case "$f" in *.yml|*.yaml|*.blockmap) continue ;; esac
    ls -lh "$f"; found=true
done
[ "$found" = true ] || echo "No files found"
echo ""
echo "Build mode: $BUILD_MODE_LABEL  (platform: $PLATFORM, format: $FORMAT)"
if [ "$TESTING" = true ]; then
    echo "  - MACHINE_ID override: ENABLED - this is a TESTING build, do not ship it"
    echo "  - run it:   ./run.sh --packaged --profile alice --port 8080 --machine-id alice@test"
    echo "              ./run.sh --packaged --profile bob   --port 8081 --machine-id bob@test"
    echo "  - build-mode.cjs was restored to production (git status is clean again)"
else
    echo "  - MACHINE_ID override: DISABLED (secure)"
    echo "  - testing builds: ./rebuild.sh --testing"
fi
if [ -f .nvmrc ] && [ "${CALLER_NODE#v}" != "$(tr -d ' \t\r\nv' < .nvmrc)" ]; then
    log_warning "this shell's node is ${CALLER_NODE:-not found}, the build ran on $(node --version) (.nvmrc): run 'nvm use' before npm ci or tests/run-all.sh in this shell"
fi
echo ""
