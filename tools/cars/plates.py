"""Number plates for the player's cars, and what goes round them: built into the body's own
triangles and vertex colors, so they cost no texture and no draw call.

tools/cars/build.py calls `dress` on each car it builds. On its own, this adds them to
models that are already built (no packs needed):

    python3 tools/cars/plates.py public/models/cars

- A plate is a flat white board in a dark holder, sitting just over whatever is behind it
  (it never bends with the body), with block letters a little over that.
- The Hot Hatch's tailgate came as one blank panel: it gets a recess cut into it for the
  plate, a handle strip over it and its shut line. The Compact Coupe's plate goes in the
  black panel it already has, the Supercar's over its slot.
- Lines and strips are cut out of the body's triangles and recolored in place, so they're
  flush and nothing flickers.

The numbers are made up (the game's MNL and the car's place in the Showroom), and short of
the real format on purpose.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'cops'))
from glbio import flat_normals, hex_lin, read_glb, write_glb  # noqa: E402

WHITE = '#e8e8e2'
INK = '#14161a'
HOLDER = '#101114'
SEAM = '#0a1626'
PANEL = '#0f1216'

# Width and height (m): a little over a real plate's, to read from the chase camera.
PLATE = (0.46, 0.165)

PLATES = {
    'hot-hatch': dict(text='MNL 01', rear=0.80, front=0.525, tailgate=True),
    'compact-coupe': dict(text='MNL 02', rear=0.838, front=0.54),
    'supercar': dict(text='MNL 03', rear=0.515, front=0.44),
}

# Strokes on a 4 x 6 grid, each a convex polygon.
_L, _R, _T, _B = ([(0, 0), (1, 0), (1, 6), (0, 6)], [(3, 0), (4, 0), (4, 6), (3, 6)], [(1, 5), (3, 5), (3, 6), (1, 6)], [(1, 0), (3, 0), (3, 1), (1, 1)])
GLYPHS = {
    'M': ([[(0, 0), (1, 0), (1, 6), (0, 6)], [(4, 0), (5, 0), (5, 6), (4, 6)], [(1, 4.3), (2.5, 2), (2.5, 3.8), (1, 6)], [(2.5, 2), (4, 4.3), (4, 6), (2.5, 3.8)]], 5),
    'N': ([_L, _R, [(1, 4.1), (3, 0), (3, 1.9), (1, 6)]], 4),
    'L': ([_L, [(1, 0), (3.7, 0), (3.7, 1), (1, 1)]], 3.7),
    '0': ([_L, _R, _T, _B], 4),
    '1': ([[(1.2, 0), (2.3, 0), (2.3, 6), (1.2, 6)], [(0.1, 4.2), (1.2, 4.9), (1.2, 6), (0.1, 5.2)]], 2.4),
    '2': ([[(0, 5), (3, 5), (3, 6), (0, 6)], [(3, 2.5), (4, 2.5), (4, 6), (3, 6)], [(0, 2.5), (3, 2.5), (3, 3.5), (0, 3.5)], [(0, 0), (1, 0), (1, 2.5), (0, 2.5)], [(1, 0), (4, 0), (4, 1), (1, 1)]], 4),
    '3': ([[(0, 5), (3, 5), (3, 6), (0, 6)], _R, [(0.8, 2.5), (3, 2.5), (3, 3.5), (0.8, 3.5)], [(0, 0), (3, 0), (3, 1), (0, 1)]], 4),
    ' ': ([], 1.6),
}
GLYPH_GAP = 0.95


class Body:
    """A body's triangles with their corner normals, colors and shine."""

    def __init__(self, tris, colors, shine, normals):
        self.t, self.c, self.s, self.n = (np.asarray(a, float).copy() for a in (tris, colors, shine, normals))

    def add(self, tris, color, shine=0, normals=None):
        tris = np.asarray(tris, float).reshape(-1, 3, 3)
        if normals is None:
            normals = np.repeat(flat_normals(tris)[:, None], 3, 1)
        self.t = np.concatenate([self.t, tris])
        self.n = np.concatenate([self.n, normals])
        self.c = np.concatenate([self.c, np.tile(hex_lin(color) if isinstance(color, str) else color, (len(tris), 1))])
        self.s = np.concatenate([self.s, np.full(len(tris), float(shine))])

    def end(self, way):
        """Which triangles face the rear (way -1) or the front (+1), at that end."""
        return (flat_normals(self.t)[:, 2] * way > 0.3) & (self.t[..., 2].mean(1) * way > 1.6)

    def take(self, poly, way):
        """Cuts what's inside a convex (x, y) polygon, seen from that end, out of the body:
        its triangles and their corner normals. What's around it stays as it was."""
        poly = np.array(poly, float)
        if cross2(poly[1] - poly[0], poly[2] - poly[1]) < 0:
            poly = poly[::-1]
        sel = np.nonzero(self.end(way))[0]
        lo, hi = poly.min(0), poly.max(0)
        box = self.t[sel][..., :2]
        sel = sel[((box.max(1) > lo) & (box.min(1) < hi)).all(1)]
        inside, outside, gone = [], [], []
        for i in sel:
            poly3 = [np.r_[p, n] for p, n in zip(self.t[i], self.n[i])]
            rest = []
            for a, b in zip(poly, np.roll(poly, -1, 0)):
                normal = np.array([-(b - a)[1], (b - a)[0]])
                poly3, off = _halves(poly3, lambda q: (q[:2] - a) @ normal)
                if off:
                    rest.append(off)
                if not poly3:
                    break
            if poly3:
                gone.append(i)
                inside += _fan(poly3)
                outside += [(t, i) for p in rest for t in _fan(p)]
        if outside:
            o = np.array([t for t, _ in outside])
            at = [i for _, i in outside]
            t, n, c, s = o[..., :3], o[..., 3:], self.c[at], self.s[at]
        keep = np.ones(len(self.t), bool)
        keep[gone] = False
        self.t, self.n, self.c, self.s = self.t[keep], self.n[keep], self.c[keep], self.s[keep]
        if outside:
            self.t, self.n = np.concatenate([self.t, t]), np.concatenate([self.n, n])
            self.c, self.s = np.concatenate([self.c, c]), np.concatenate([self.s, s])
        o = np.array(inside).reshape(-1, 3, 6)
        return o[..., :3], o[..., 3:]

    def paint(self, poly, way, color, shine=0):
        """Recolors what's inside the polygon, flush with the body."""
        t, n = self.take(poly, way)
        self.add(t, color, shine, n)

    def strip(self, points, width, way, color, shine=0):
        """A thin line along (x, y) points."""
        for a, b in zip(points, points[1:]):
            a, b = np.array(a, float), np.array(b, float)
            d = (b - a) / np.linalg.norm(b - a) * width / 2
            side = np.array([-d[1], d[0]])
            d = d * 0.4  # just enough to close the corners
            self.paint([a - d - side, b + d - side, b + d + side, a - d + side], way, color, shine)

    def depth(self, poly, way):
        """The body's corner points inside the polygon."""
        copy = Body(self.t, self.c, self.s, self.n)
        t, _ = copy.take(poly, way)
        return t.reshape(-1, 3)


def cross2(a, b):
    return a[0] * b[1] - a[1] * b[0]


def _halves(poly, f):
    """A polygon split where f = 0: (f >= 0, f < 0)."""
    yes, no = [], []
    for p, q in zip(poly, poly[1:] + poly[:1]):
        a, b = f(p), f(q)
        (yes if a >= 0 else no).append(p)
        if (a >= 0) != (b >= 0):
            m = p + (q - p) * (a / (a - b))
            yes.append(m)
            no.append(m)
    return (yes if len(yes) > 2 else []), (no if len(no) > 2 else [])


def _fan(poly):
    out = []
    for i in range(1, len(poly) - 1):
        t = np.array([poly[0], poly[i], poly[i + 1]])
        if np.linalg.norm(np.cross(t[1, :3] - t[0, :3], t[2, :3] - t[0, :3])) > 1e-9:
            out.append(t)
    return out


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def _face(poly, way):
    """A flat polygon's triangles, turned to face `way` (a vector)."""
    p = np.array(poly, float)
    t = np.array([[p[0], p[i], p[i + 1]] for i in range(1, len(p) - 1)])
    flip = flat_normals(t) @ np.asarray(way, float) < 0
    t[flip] = t[flip][:, ::-1]
    return t


def board(body, at, right, up, n, w, h, back, front, color, shine=0):
    """A box on a plane: its face `front` over it, its sides reaching `back`."""
    c = [at + right * x + up * y for x, y in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2))]
    tris = [_face([p + n * front for p in c], n)]
    for a, b, out in zip(c, c[1:] + c[:1], (-up, right, up, -right)):
        tris.append(_face([a + n * back, b + n * back, b + n * front, a + n * front], out))
    body.add(np.concatenate(tris), color, shine)


def plate(body, text, y, way):
    """A plate centered at height `y` on the rear (way -1) or the front (+1)."""
    w, h = PLATE
    pts = body.depth(rect(-w / 2, y - h / 2, w / 2, y + h / 2), way)
    # Leans with the body behind it: the line through how far it reaches at each height.
    zs = pts[:, 2] * way
    ys = np.linspace(y - h / 2, y + h / 2, 4)
    reach = np.array([zs[np.abs(pts[:, 1] - v) < h / 4].max() if (np.abs(pts[:, 1] - v) < h / 4).any() else zs.max() for v in ys])
    slope = np.clip(np.polyfit(ys, reach, 1)[0], -0.25, 0.25)
    n = np.array([0, -slope, way]) / np.hypot(slope, 1)
    right = np.cross([0, 1, 0], [0, 0, way])
    up = np.cross(n, right)
    # at that height, just touching what sticks out the most
    at = np.array([0, y, ((pts @ n).max() - y * n[1]) / n[2]])
    board(body, at, right, up, n, w + 0.022, h + 0.022, -0.03, 0.008, HOLDER)
    board(body, at, right, up, n, w, h, 0.008, 0.012, WHITE)
    units = sum(GLYPHS[c][1] + GLYPH_GAP for c in text) - GLYPH_GAP
    k = min(h * 0.58 / 6, w * 0.84 / units)
    width = units * k
    x = -width / 2
    letters = []
    for c in text:
        strokes, advance = GLYPHS[c]
        for s in strokes:
            letters.append(_face([at + right * (x + a * k) + up * ((b - 3) * k) + n * 0.0145 for a, b in s], n))
        x += (advance + GLYPH_GAP) * k
    body.add(np.concatenate(letters), INK)


def recess(body, poly, way, deep, color, shine=0):
    """Pushes the body inside the polygon in by `deep`, with walls round it."""
    t, n = body.take(poly, way)
    push = np.array([0, 0, -way * deep])
    poly = np.array(poly, float)
    if cross2(poly[1] - poly[0], poly[2] - poly[1]) < 0:
        poly = poly[::-1]
    count = {}
    for tri in t:
        for a, b in zip(tri, np.roll(tri, -1, 0)):
            k = frozenset((tuple(np.round(a, 4)), tuple(np.round(b, 4))))
            count[k] = [*count.get(k, []), (a, b)]
    middle = poly.mean(0)
    for pairs in count.values():
        if len(pairs) > 1:
            continue
        a, b = pairs[0]
        # only edges on the outline
        on = any(abs(cross2(q - p, a[:2] - p)) / np.linalg.norm(q - p) < 1e-4 and abs(cross2(q - p, b[:2] - p)) / np.linalg.norm(q - p) < 1e-4 for p, q in zip(poly, np.roll(poly, -1, 0)))
        if on:
            inward = np.r_[middle - (a[:2] + b[:2]) / 2, 0]
            body.add(_face([a, b, b + push, a + push], inward), color)
    body.add(t + push, color, shine, n)


def tailgate(body):
    """The Hot Hatch's tailgate: the plate's recess, the handle strip over it and the shut line."""
    way = -1
    # the shut line: from the window's corners, down inside the lamps, along the bumper
    body.strip([(0.537, 1.158), (0.556, 0.95), (0.487, 0.692), (-0.487, 0.692), (-0.556, 0.95), (-0.537, 1.158)], 0.009, way, SEAM)
    top, bottom = 0.905, 0.702
    recess(body, [(-0.29, bottom), (0.29, bottom), (0.33, top), (-0.33, top)], way, 0.03, PANEL)
    # the handle strip: three pieces along the tailgate's gentle curve, 16 mm proud of it
    half, low, high = 0.36, top - 0.004, top + 0.034
    pts = body.depth(rect(-half, top, half, high), way)
    xs = [-half, -half / 3, half / 3, half]
    edge = [pts[np.abs(pts[:, 0] - x) < 0.09][:, 2].min() for x in xs]
    edge = [(a + b) / 2 - 0.016 for a, b in zip(edge, edge[::-1])]
    lean, deep = 0.006, 0.05
    tris = []
    for x0, x1, z0, z1 in zip(xs, xs[1:], edge, edge[1:]):
        tris.append(_face([(x0, low, z0), (x1, low, z1), (x1, high, z1 + lean), (x0, high, z0 + lean)], (0, 0, way)))
        tris.append(_face([(x0, high, z0 + lean), (x1, high, z1 + lean), (x1, high, z1 + deep), (x0, high, z0 + deep)], (0, 1, 0)))
        tris.append(_face([(x0, low, z0), (x1, low, z1), (x1, low, z1 + deep), (x0, low, z0 + deep)], (0, -1, 0)))
    for x, z in ((xs[0], edge[0]), (xs[-1], edge[-1])):
        tris.append(_face([(x, low, z), (x, high, z + lean), (x, high, z + deep), (x, low, z + deep)], (np.sign(x), 0, 0)))
    body.add(np.concatenate(tris), HOLDER, 1)


def dress(name, tris, colors, shine, normals):
    """A car's body with its plates on: (triangles, colors, shine, normals)."""
    p = PLATES[name]
    body = Body(tris, colors, shine, normals)
    if (np.abs(body.c - hex_lin(WHITE)).max(1) < 0.003).any():
        raise ValueError(f'{name} already has its plates on: start from the model without them')
    if p.get('tailgate'):
        tailgate(body)
    plate(body, p['text'], p['rear'], -1)
    plate(body, p['text'], p['front'], 1)
    return body.t, body.c, body.s, body.n


def add_to(path, out):
    """Puts the plates on a built model."""
    parts = read_glb(path)
    wheels = [k for k in parts if k.startswith('wheel')]
    lamps = [k for k in parts if k != 'body' and k not in wheels]
    flat = {k: (p['tris'], p['colors'][:, 0], p['shine'][:, 0], p['normals']) for k, p in parts.items()}
    before = sum(len(v[0]) for v in flat.values())
    name = os.path.splitext(os.path.basename(path))[0]
    flat['body'] = dress(name, *flat['body'])
    tree = [('body', None, [(k, None, []) for k in lamps])] + [(k, tuple(parts[k]['matrix'][:3, 3]), []) for k in wheels]
    size = write_glb(out, flat, tree)
    print(f'{name}: {before} -> {sum(len(v[0]) for v in flat.values())} tris, {size / 1024:.0f} KB')


if __name__ == '__main__':
    for car in PLATES:
        f = os.path.join(sys.argv[1], f'{car}.glb')
        add_to(f, f)
