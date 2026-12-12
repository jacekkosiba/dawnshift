#!/usr/bin/env python3
"""Rysuje ikony aplikacji: czarne tło, wschodzące słońce nad horyzontem, prążki jak w pasku tytułu.
Wymaga Pillow (pipx/pip install pillow). Użycie: tools/make-icons.py [katalog] (domyślnie icons)."""
import pathlib, sys
from PIL import Image, ImageDraw

INK = "#ecebe4"

def icon(size, scale=4):
    S = size * scale
    im = Image.new("RGB", (S, S), "#000000")
    d = ImageDraw.Draw(im)
    u = S / 100
    for i in range(5):  # prążki nad słońcem
        y = (22 + i * 5) * u
        d.rectangle([24 * u, y, 76 * u, y + 1.4 * u], fill=INK)
    cx, cy, r = 50 * u, 70 * u, 22 * u
    d.pieslice([cx - r, cy - r, cx + r, cy + r], 180, 360, fill=INK)  # półkole słońca
    d.rectangle([16 * u, 70 * u, 84 * u, 73.5 * u], fill=INK)        # horyzont
    return im.resize((size, size), Image.LANCZOS)

out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "icons")
out.mkdir(parents=True, exist_ok=True)
for n in (180, 192, 512):
    icon(n).save(out / f"icon-{n}.png")
print("OK", out)
