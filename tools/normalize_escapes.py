"""Replace literal ESC / BOM characters inside source files with explicit JS escapes.

Usage: python tools/normalize_escapes.py [paths...]   (default: app/src tests)
"""
import pathlib
import sys

ESC_TEXT = b"\\u001b"
BOM_TEXT = b"\\uFEFF"
BOM_BYTES = b"\xef\xbb\xbf"

roots = [pathlib.Path(p) for p in (sys.argv[1:] or ["app/src", "tests"])]
for root in roots:
    files = [root] if root.is_file() else (
        list(root.rglob("*.js")) + list(root.rglob("*.mjs")) + list(root.rglob("*.cjs")))
    for path in files:
        data = path.read_bytes()
        fixed = data.replace(b"\x1b", ESC_TEXT)
        if fixed.startswith(BOM_BYTES):
            fixed = fixed[3:]
        fixed = fixed.replace(BOM_BYTES, BOM_TEXT)
        if fixed != data:
            path.write_bytes(fixed)
            print("normalized", path.as_posix(), "ESC:", data.count(b"\x1b"), "BOM:", data.count(BOM_BYTES))
print("done")
