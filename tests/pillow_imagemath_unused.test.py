"""The reason behind the VEX decision for pillow GHSA-rr9w-vmjp-9cg9 (CVE-2026-137940), checked in the code.

The advisory: PIL.ImageMath's integer division and modulo raise a hardware exception for INT32_MIN by -1, so a
process that evaluates an ImageMath expression over an image an attacker supplied can be killed. pillow 13.0.0
is the newest release and has no fix yet (it is on Pillow's main for 13.1.0). vex/decisions.yaml says
not_affected, vulnerable_code_not_in_execute_path: nothing here evaluates ImageMath. That holds while

1. no module of the backend imports PIL (pillow is in the lock because fastembed requires it);
2. the backend uses fastembed's text embedding alone, never its image models;
3. in the environment the lock installs, no package other than pillow itself names ImageMath or its C module
   (skipped when pillow is not installed in the interpreter that runs this test);
4. the lock still holds the pillow version the decision names - when the lock moves to a release with the fix
   the decision is to be closed (fixed from that release on), and this test says so instead of passing.

The scanner is exercised against invented modules first, so a check that stopped seeing imports would not pass
silently.

Run: backend/venv/bin/python tests/pillow_imagemath_unused.test.py
"""
import ast
import importlib.util
import os
import re
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BACKEND = os.path.join(ROOT, "backend")
ADVISORY = "GHSA-rr9w-vmjp-9cg9"
NAMES_IMAGEMATH = re.compile(r"\bImageMath\b|\b_imagingmath\b")
SKIP_DIRS = {"venv", ".venv", "__pycache__", "node_modules", "build", "dist", "uploads", "static", "templates"}
results = []


def check(label, ok, detail=""):
    results.append(ok)
    print(("PASS" if ok else "FAIL") + ": " + label + ("" if ok else f" | {str(detail)[:600]}"))


def python_files(top, skip=SKIP_DIRS):
    for base, dirs, files in os.walk(top):
        dirs[:] = sorted(d for d in dirs if d not in skip)
        for name in sorted(files):
            if name.endswith(".py"):
                yield os.path.join(base, name)


def imported_modules(source):
    """Every module name a source file imports: `import a.b`, `from a.b import c` (as a.b and a.b.c), and the
    string handed to importlib.import_module / __import__ when it is a literal."""
    out = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            out.update(a.name for a in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            out.add(node.module)
            out.update(f"{node.module}.{a.name}" for a in node.names)
        elif isinstance(node, ast.Call) and node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
            fn = node.func
            name = fn.attr if isinstance(fn, ast.Attribute) else getattr(fn, "id", "")
            if name in ("import_module", "__import__"):
                out.add(node.args[0].value)
    return out


def imports_of(top, prefix):
    """{relative path: [module names]} for the files under `top` that import `prefix` or a submodule of it."""
    found = {}
    for path in python_files(top):
        with open(path, encoding="utf-8") as fh:
            mods = sorted(m for m in imported_modules(fh.read()) if m == prefix or m.startswith(prefix + "."))
        if mods:
            found[os.path.relpath(path, top)] = mods
    return found


def naming_imagemath(site_packages, own=("PIL",)):
    """The .py files under `site_packages`, pillow's own package aside, whose text names ImageMath."""
    found = []
    for path in python_files(site_packages, skip={"__pycache__"}):
        rel = os.path.relpath(path, site_packages)
        if rel.split(os.sep)[0] in own:
            continue
        try:
            with open(path, encoding="utf-8", errors="replace") as fh:
                if NAMES_IMAGEMATH.search(fh.read()):
                    found.append(rel)
        except OSError:
            continue
    return found


# ---- 0. the scanner against invented modules
with tempfile.TemporaryDirectory(prefix="pillow-imagemath-") as work:
    def write(rel, text):
        path = os.path.join(work, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)

    write("app/thumbs.py", "from PIL import Image, ImageMath\n\ndef halve(a, b):\n    return ImageMath.lambda_eval(lambda args: args['a'] / args['b'], a=a, b=b)\n")
    write("app/lazy.py", "import importlib\n\ndef load():\n    return importlib.import_module('PIL.Image')\n")
    write("app/plain.py", "import json\nPILLOW = 'a word, not an import'\n")
    write("app/venv/lib/skipped.py", "import PIL\n")
    write("site/PIL/ImageMath.py", "def lambda_eval(expression, **kw):\n    return expression(kw)\n")
    write("site/examplepkg/ops.py", "from PIL import ImageMath\n")
    write("site/otherpkg/resize.py", "from PIL import Image\n")
    seen = imports_of(os.path.join(work, "app"), "PIL")
    check("scanner: a module that imports PIL is found, with the names it imports; a lazy importlib import too; a string and a venv directory are not",
          seen == {"lazy.py": ["PIL.Image"], "thumbs.py": ["PIL", "PIL.Image", "PIL.ImageMath"]}, seen)
    named = naming_imagemath(os.path.join(work, "site"))
    check("scanner: a package that names ImageMath is found; pillow's own files and a package that only uses PIL.Image are not",
          named == [os.path.join("examplepkg", "ops.py")], named)

# ---- 1. the backend imports no PIL
backend_pil = imports_of(BACKEND, "PIL")
check("no module of the backend imports PIL (pillow is installed for fastembed alone)", not backend_pil, backend_pil)
shipping_scripts = {}
for top in ("scripts", "electron", "deploy", "packaging"):
    if os.path.isdir(os.path.join(ROOT, top)):
        shipping_scripts.update({os.path.join(top, k): v for k, v in imports_of(os.path.join(ROOT, top), "PIL").items()})
check("nor does a script that ships or builds (scripts/, electron/, deploy/, packaging/)", not shipping_scripts, shipping_scripts)

# ---- 2. fastembed: text embedding alone
fastembed_names = {}
for path in python_files(BACKEND):
    with open(path, encoding="utf-8") as fh:
        source = fh.read()
    mods = sorted(m for m in imported_modules(source) if m == "fastembed" or m.startswith("fastembed."))
    if mods:
        fastembed_names[os.path.relpath(path, BACKEND)] = mods
image_users = {k: v for k, v in fastembed_names.items() if any(re.search(r"image|multimodal", m, re.I) for m in v)}
check("the backend takes TextEmbedding from fastembed and none of its image or multimodal models",
      fastembed_names.get("vector_db.py") == ["fastembed", "fastembed.TextEmbedding"] and not image_users, fastembed_names)

# ---- 3. the installed environment: nobody but pillow names ImageMath
spec = importlib.util.find_spec("PIL")
if spec is None or not spec.submodule_search_locations:
    print("SKIP: pillow is not installed in this interpreter (run with backend/venv/bin/python): the installed packages were not read")
else:
    site_packages = os.path.dirname(list(spec.submodule_search_locations)[0])
    check("pillow's own ImageMath module is where this test looks (the scan below reads the same site-packages)", os.path.isfile(os.path.join(site_packages, "PIL", "ImageMath.py")), site_packages)
    named = naming_imagemath(site_packages)
    check("no installed package other than pillow names ImageMath or _imagingmath (fastembed's image transforms use PIL.Image and numpy)", not named, named)

# ---- 4. the lock and the decision agree
with open(os.path.join(BACKEND, "requirements.lock"), encoding="utf-8") as fh:
    locked = re.search(r"^pillow==(\S+)", fh.read(), re.M | re.I)
with open(os.path.join(ROOT, "vex", "decisions.yaml"), encoding="utf-8") as fh:
    blocks = [b for b in re.split(r"\n(?=  - id: )", fh.read()) if re.match(rf"  - id: {ADVISORY}\b", b)]
check("backend/requirements.lock pins pillow", bool(locked), "no pillow== line")
check(f"vex/decisions.yaml holds one decision for {ADVISORY}, with its CVE as an alias", len(blocks) == 1 and "aliases: [CVE-2026-137940]" in blocks[0], len(blocks))
if locked and blocks:
    block = blocks[0]
    status = (re.search(r"^    status: (\S+)", block, re.M) or [None, ""])[1]
    component = (re.search(r"^    components: \[pkg:pypi/pillow@([^\]\s,]+)\]", block, re.M) or [None, ""])[1]
    if status == "not_affected":
        check("the not_affected decision names the pillow version the lock holds - when the lock moves to a release with the fix, close the decision (fixed from that release on; "
              "docs/security/urgent-updates.md, 2026-12-22) instead of moving the version here",
              component == locked.group(1) and "justification: vulnerable_code_not_in_execute_path" in block, (component, locked.group(1)))
    else:
        check("the decision is closed (fixed) and names the release that carries the fix in its notes", status == "fixed" and re.search(r"^    notes: .*\d+\.\d+", block, re.M), status)

failed = results.count(False)
print(f"\n{len(results) - failed} passed, {failed} failed")
sys.exit(1 if failed else 0)
