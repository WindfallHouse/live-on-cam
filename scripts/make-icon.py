#!/usr/bin/env python3
"""Builds build/icon.icns (macOS app icon) from build/icon.svg. Needs rsvg-convert.
Run after changing icon.svg; the .icns is committed so the Mac needs no extra tools."""
import struct, subprocess, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent / 'build'
svg = root / 'icon.svg'
# (icns type, pixel size). PNG data is accepted for all of these on current macOS.
TYPES = [(b'ic04', 16), (b'ic05', 32), (b'ic11', 32), (b'ic12', 64), (b'ic07', 128),
         (b'ic13', 256), (b'ic08', 256), (b'ic14', 512), (b'ic09', 512), (b'ic10', 1024)]

def png(size: int) -> bytes:
    return subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), str(svg)], check=True, capture_output=True).stdout

chunks = b''
cache: dict[int, bytes] = {}
for kind, size in TYPES:
    data = cache.setdefault(size, png(size))
    chunks += kind + struct.pack('>I', 8 + len(data)) + data
(root / 'icon.icns').write_bytes(b'icns' + struct.pack('>I', 8 + len(chunks)) + chunks)
(root / 'icon.png').write_bytes(cache[1024] if 1024 in cache else png(1024))
print(f'Wrote {root / "icon.icns"} ({8 + len(chunks)} bytes)', file=sys.stderr)
