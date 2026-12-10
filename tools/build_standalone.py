"""Bundle the app into one self-contained HTML file (opens from file://, no server needed).

Usage: python tools/build_standalone.py [output.html]
Default output: dist/ThinQ_ON_standalone.html

The ES modules under app/src are concatenated into a small module registry so the page
works from a file:// URL. Fonts and images are inlined as data URIs. The Web Worker is not
available from file://, so parsing falls back to the main thread automatically.
"""
from __future__ import annotations

import base64
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "app"
SRC = APP / "src"

IMPORT_RE = re.compile(r'^import\s*\{([^}]*)\}\s*from\s*"([^"]+)";', re.M)
EXPORT_STAR_RE = re.compile(r'^export \* from "([^"]+)";', re.M)
EXPORT_FUNCTION_RE = re.compile(r'^export (async function|function|class) ([A-Za-z_$][\w$]*)', re.M)
EXPORT_BINDING_RE = re.compile(r'^export (const|let|var) ([A-Za-z_$][\w$]*)', re.M)


def module_key(path: pathlib.Path) -> str:
    return path.resolve().relative_to(SRC).as_posix()


def resolve(from_path: pathlib.Path, spec: str) -> pathlib.Path:
    return (from_path.parent / spec).resolve()


def collect(entry: pathlib.Path) -> list[pathlib.Path]:
    order: list[pathlib.Path] = []
    seen: set[pathlib.Path] = set()

    def visit(path: pathlib.Path) -> None:
        path = path.resolve()
        if path in seen:
            return
        seen.add(path)
        text = path.read_text(encoding="utf-8")
        for match in IMPORT_RE.finditer(text):
            visit(resolve(path, match.group(2)))
        for match in EXPORT_STAR_RE.finditer(text):
            visit(resolve(path, match.group(1)))
        order.append(path)

    visit(entry)
    return order


def transform(path: pathlib.Path) -> str:
    text = path.read_text(encoding="utf-8")
    key = module_key(path)
    hoisted: list[str] = []
    bindings: list[str] = []
    star: list[str] = []

    def replace_import(match: re.Match) -> str:
        names = []
        for part in match.group(1).split(","):
            part = part.strip()
            if not part:
                continue
            if " as " in part:
                source, alias = [item.strip() for item in part.split(" as ")]
                names.append(f"{source}: {alias}")
            else:
                names.append(part)
        target = module_key(resolve(path, match.group(2)))
        return f'const {{{", ".join(names)}}} = __require("{target}");'

    text = IMPORT_RE.sub(replace_import, text)

    def replace_star(match: re.Match) -> str:
        target = module_key(resolve(path, match.group(1)))
        star.append(target)
        return f'Object.assign(exports, __require("{target}"));'

    text = EXPORT_STAR_RE.sub(replace_star, text)

    def replace_function(match: re.Match) -> str:
        hoisted.append(match.group(2))
        return f"{match.group(1)} {match.group(2)}"

    text = EXPORT_FUNCTION_RE.sub(replace_function, text)

    def replace_binding(match: re.Match) -> str:
        bindings.append(match.group(2))
        return f"{match.group(1)} {match.group(2)}"

    text = EXPORT_BINDING_RE.sub(replace_binding, text)
    if "import.meta" in text:
        text = text.replace("import.meta.url", '"about:blank"')
    if re.search(r"^(import|export)\b", text, re.M):
        raise SystemExit(f"unhandled import/export syntax in {key}")

    head = "".join(f"exports.{name} = {name};\n" for name in hoisted)
    tail = "".join(f"\nexports.{name} = {name};" for name in bindings)
    return (f'__modules[{key!r}] = function (exports, __require) {{\n'
            f'{head}{text}\n{tail}\n}};\n')


def data_uri(path: pathlib.Path, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def build(output: pathlib.Path) -> None:
    entry = SRC / "ui" / "app.js"
    modules = collect(entry)
    script = ["const __modules = {};", "const __registry = {};",
              "function __require(key) { if (!(key in __registry)) { const exports = {}; __registry[key] = exports; __modules[key](exports, __require); } return __registry[key]; }"]
    for path in modules:
        script.append(transform(path))
    script.append(f'__require({module_key(entry)!r});')
    bundle = "\n".join(script)
    if "</script" in bundle.lower():
        raise SystemExit("bundle contains a closing script tag")

    css = (APP / "assets" / "css" / "app.css").read_text(encoding="utf-8")
    css = css.replace('url("../fonts/PretendardVariable.woff2")', f'url("{data_uri(APP / "assets" / "fonts" / "PretendardVariable.woff2", "font/woff2")}")')
    css = css.replace('url("../img/device-sprite.png")', f'url("{data_uri(APP / "assets" / "img" / "device-sprite.png", "image/png")}")')

    html = (APP / "index.html").read_text(encoding="utf-8")
    html = re.sub(r'<link rel="preload"[^>]*>\n', "", html)
    html = html.replace('<link rel="icon" href="assets/img/favicon.svg" type="image/svg+xml">',
                        f'<link rel="icon" href="{data_uri(APP / "assets" / "img" / "favicon.svg", "image/svg+xml")}" type="image/svg+xml">')
    html = html.replace('<link rel="stylesheet" href="assets/css/app.css">', "<style>\n" + css + "\n</style>")
    html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n', "", html)  # CSS and JS are inlined below
    html = html.replace('<script type="module" src="src/ui/app.js"></script>', "<script>\n" + bundle + "\n</script>")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(html, encoding="utf-8")
    print(f"wrote {output} ({output.stat().st_size:,} bytes, {len(modules)} modules)")


if __name__ == "__main__":
    target = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist" / "ThinQ_ON_standalone.html"
    build(target)
