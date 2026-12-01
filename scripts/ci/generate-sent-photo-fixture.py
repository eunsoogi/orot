"""Write two synthetic PNGs for an owned test destination's system Photos picker."""

import argparse
from pathlib import Path
import struct
import zlib


def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def photo(color: bytes) -> bytes:
    side = 256
    # A dark border makes the zoom visible while the center identifies each image.
    dark = bytes((20, 20, 20))
    border = b"\x00" + dark * side
    center = b"\x00" + dark * 32 + color * 192 + dark * 32
    pixels = border * 32 + center * 192 + border * 32
    header = struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b"")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="existing disposable output directory")
    output = parser.parse_args().output
    for name, rgb in (("synthetic-sent-red", (220, 32, 32)), ("synthetic-sent-blue", (32, 32, 220))):
        with (output / f"{name}.png").open("xb") as file:
            file.write(photo(bytes(rgb)))
