#!/usr/bin/env python3
"""Rysuje ikony aplikacji (tarcza zegara). Wymaga Pillow (pipx/pip install pillow)."""
import math, pathlib, sys
from PIL import Image, ImageDraw

def icon(size):
    im = Image.new("RGB", (size, size), "#0f1420")
    d = ImageDraw.Draw(im)
    s = size / 100
    d.ellipse([18*s, 18*s, 82*s, 82*s], outline="#f5b942", width=max(2, int(6*s)))
    c = 50*s
    for ang, length, w in ((-90 + 7*30, 18, 6), (-90, 24, 4)):  # 7:00
        a = math.radians(ang)
        d.line([c, c, c + length*s*math.cos(a), c + length*s*math.sin(a)], fill="#e8ecf4", width=max(2, int(w*s)))
    d.ellipse([c-4*s, c-4*s, c+4*s, c+4*s], fill="#f5b942")
    return im

out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "test")
for n in (180, 192, 512):
    icon(n).save(out / f"icon-{n}.png")
print("OK", out)
