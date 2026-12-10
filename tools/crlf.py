"""Convert the given text files to CRLF line endings (used for Windows batch files)."""
import pathlib
import sys

for name in sys.argv[1:]:
    path = pathlib.Path(name)
    data = path.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    path.write_bytes(data)
    print("CRLF:", path.as_posix())
