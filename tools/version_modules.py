"""Append a per-deploy version query to every module URL of a built site copy.

GitHub Pages serves files with Cache-Control: max-age=600 and no way to change it. If only the
entry script is versioned, a browser can combine a fresh index.html with modules cached from the
previous deploy (mixed versions), which breaks the app at start-up. Rewriting every relative
import specifier (and the worker URL) makes each deploy a self-consistent module graph.

Usage: python tools/version_modules.py <site-dir> <version>
Rewrites <site-dir>/index.html and every .js file under <site-dir>/src in place.
"""
from __future__ import annotations

import pathlib
import re
import sys

IMPORT_RE = re.compile(r'((?:\bfrom|\bimport)\s*)(["\'])(\.{1,2}/[^"\'?]+\.js)\2')
WORKER_RE = re.compile(r'new URL\((["\'])(\.{1,2}/[^"\'?]+\.js)\1,\s*import\.meta\.url\)')


def version_js(text: str, version: str) -> tuple[str, int]:
    count = 0

    def add(match: re.Match) -> str:
        nonlocal count
        count += 1
        return f"{match.group(1)}{match.group(2)}{match.group(3)}?v={version}{match.group(2)}"

    def worker(match: re.Match) -> str:
        nonlocal count
        count += 1
        return f"new URL({match.group(1)}{match.group(2)}?v={version}{match.group(1)}, import.meta.url)"

    text = IMPORT_RE.sub(add, text)
    text = WORKER_RE.sub(worker, text)
    return text, count


def version_html(text: str, version: str) -> tuple[str, int]:
    count = 0

    def add(match: re.Match) -> str:
        nonlocal count
        count += 1
        return f'{match.group(1)}="{match.group(2)}?v={version}"'

    text = re.sub(r'\b(href|src)="((?:assets/css/[^"?]+\.css|src/[^"?]+\.js))"', add, text)
    return text, count


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    site = pathlib.Path(sys.argv[1])
    version = re.sub(r"[^A-Za-z0-9._-]", "", sys.argv[2]) or "0"
    total = 0
    for path in sorted((site / "src").rglob("*.js")):
        text, count = version_js(path.read_text(encoding="utf-8"), version)
        if count:
            path.write_text(text, encoding="utf-8", newline="\n")
            total += count
    index = site / "index.html"
    text, count = version_html(index.read_text(encoding="utf-8"), version)
    index.write_text(text, encoding="utf-8", newline="\n")
    total += count
    print(f"versioned {total} module references with ?v={version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
