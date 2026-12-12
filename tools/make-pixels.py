#!/usr/bin/env python3
# Pikselowe ramki przycisków i desenie (1-bitowe SVG) dla app.css: wypisuje zmienne CSS do wklejenia w :root.
# Użycie: python3 tools/make-pixels.py   (macOS i Linux, bez zależności)
import urllib.parse
INK='#ecebe4'
def rr(n, inset, r):
    # piksel (x,y) w zaokrąglonym prostokącie [inset, n-inset) z promieniem r
    def f(x, y):
        a, b = inset, n - inset
        if not (a <= x < b and a <= y < b): return False
        cx = min(max(x + .5, a + r), b - r); cy = min(max(y + .5, a + r), b - r)
        return (x + .5 - cx) ** 2 + (y + .5 - cy) ** 2 <= r * r + .3
    return f
def svg(n, on, color=INK):
    d = ''
    for y in range(n):
        x = 0
        while x < n:
            if on(x, y):
                e = x
                while e + 1 < n and on(e + 1, y): e += 1
                d += f'M{x} {y}h{e-x+1}v1h{-(e-x+1)}z'; x = e
            x += 1
    s = f"<svg xmlns='http://www.w3.org/2000/svg' width='{n}' height='{n}' viewBox='0 0 {n} {n}' shape-rendering='crispEdges'><path d='{d}' fill='{color}'/></svg>"
    return 'url("data:image/svg+xml,' + urllib.parse.quote(s, safe="=/:' ") + '")'
o = rr(9, 0, 3); i = rr(9, 1, 2)
print('--px-frame:', svg(9, lambda x, y: o(x, y) and not i(x, y)) + ';')
print('--px-fill:', svg(9, o) + ';')
O = rr(15, 0, 6); G = rr(15, 2, 4); B = rr(15, 3, 3)
print('--px-default:', svg(15, lambda x, y: (O(x, y) and not G(x, y)) or B(x, y)) + ';')
print('--px-default-frame:', svg(15, lambda x, y: (O(x, y) and not G(x, y)) or (B(x, y) and not rr(15, 4, 2)(x, y))) + ';')
# desenie 2x2 / 4x4
print('--dither50:', svg(2, lambda x, y: (x + y) % 2 == 0) + ';')
print('--dither25:', svg(4, lambda x, y: (x, y) in ((0, 0), (2, 2))) + ';')
print('--dither12:', svg(4, lambda x, y: (x, y) == (0, 0)) + ';')
print('--shadow50:', svg(2, lambda x, y: (x + y) % 2 == 0, '#6d6c66') + ';')
