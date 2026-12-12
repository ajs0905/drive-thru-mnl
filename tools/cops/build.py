"""Builds the Kamote Mode cop cars as game-ready GLBs (same format as public/models/sedan.glb).

    python3 tools/cops/build.py public/models/cops [car ...]

Cars: patrol-sedan (Alert 1), tuner (Alert 2), light-suv (Alert 3 ambusher), suv (Heavy),
interceptor (Fast). Each is written twice: <car>.glb (full detail) and <car>-far.glb (the
version for cops far away). Every name, seal and number on the cars is fictional. No logos.
See tools/cops/README.md.

The cars are designed at the sizes below and written at SCALE of them, so they sit with the
traffic and the player's cars (src/car/cops.ts scales their specs the same way).
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geom  # noqa: E402
from geom import (ball, make_deform, station, _ray_hits, swoosh, Mesh, box, corner_decal, corner_polys, decal, disc, extrude_x, group, interp, loft, orient,  # noqa: E402
                  prism, rect, strip, text, tube_path, wheel_wells)
from glbio import auto_smooth, hex_lin, write_glb  # noqa: E402
from wheels import caliper, make_wheel  # noqa: E402

# Written at this share of the designed size (the cars looked too big next to the traffic).
SCALE = 0.95

# Fleet colors (sRGB hex)
WHITE = '#f2f3f1'
BLUE = '#1c3c9e'
ORANGE = '#e4572e'
RED_TEXT = '#c8202a'
BLACK = '#161616'
DARK = '#26282b'
MESH = '#1d1f21'
SLAT = '#3a3d42'
TRIM = '#222324'
GLASS = '#1c2531'
HEAD = '#ece8dc'
LED = '#f7fbff'
PROJ = '#b9c0c9'
TAIL = '#b3121b'
TAIL_LED = '#ff4a3d'
TAIL_DARK = '#5a0a0f'
REVERSE = '#e9e9e9'
SIREN_RED = '#e3242b'
SIREN_BLUE = '#1f5bff'
CHROME = '#c6cad0'
STEEL = '#9aa0a8'

SIDE_CUTS = []  # crease heights (y) of the car being built, set by each car
CUR = {}        # the car being built: its shell and body deformation
LOD = [False]   # building the far-away version


def bend(m):
    """Applies the body's plan-view bend to a part, so it follows the bowed nose or tail."""
    f = CUR.get('deform')
    if not f or not len(m):
        return m
    return Mesh(f(m.t.reshape(-1, 3)).reshape(-1, 3, 3), m.c, m.s)


def hit(origin, d):
    o = np.array([origin], float)
    t = _ray_hits(o, np.asarray(d, float), CUR['shell'].t)[0]
    if np.isinf(t):
        raise ValueError(f'no body surface from {origin} along {d}')
    return o[0] + np.asarray(d, float) * t


def front_z(x, y):
    return hit((x, y, 6.0), (0, 0, -1))[2]


def rear_z(x, y):
    return hit((x, y, -6.0), (0, 0, 1))[2]


def roof_y(x, z):
    return hit((x, 5.0, z), (0, -1, 0))[1]


def pipe(points, r, color, shine=0, sides=10):
    """Tube through points with ball joints at every bend and capped ends."""
    if LOD[0]:
        sides = 6
    m = tube_path(points, r, sides, color, shine)
    for p in points[1:-1]:
        m.add(ball(p, r * 1.02, color, shine, n=4 if LOD[0] else sides))
    return m


def side_poly(view, pts_zy):
    """(z, y) points -> the side view's (u, v). Left side reads front to back (u = -z)."""
    s = -1 if view == 'left' else 1
    return [(s * z, y) for z, y in pts_zy]


def both_sides(target, polys_zy, color, layer=0, shine=1, maxlen=0.12, thick=0.0, side_color=None, base=0.008):
    m = Mesh()
    cuts = [('v', y) for y in SIDE_CUTS]
    for view in ('left', 'right'):
        m.add(decal(target, view, [side_poly(view, p) for p in polys_zy], color, shine, layer, maxlen, cuts=cuts,
                    thick=thick, side_color=side_color, base=base))
    return m


def band(target, points, widths, inner=0.62, maxlen=0.06):
    """Orange-red edged blue band along smooth control points, tapering with `widths`."""
    m = Mesh()
    m.add(both_sides(target, swoosh(points, widths, inner=inner), ORANGE, layer=0, maxlen=0.04, base=0.015))
    m.add(both_sides(target, swoosh(points, widths, inner), BLUE, layer=0, maxlen=0.04, base=0.015))
    return m


def side_text(target, s, zc, y0, h, color, layer=2):
    m = Mesh()
    for view in ('left', 'right'):
        u = -zc if view == 'left' else zc
        m.add(decal(target, view, text(s, u, y0, h), color, 1, layer, cuts=[('v', y) for y in SIDE_CUTS]))
    return m


def seal(target, view, u, v, r, layer=2):
    """Fictional round seal: blue ring, white field, red and blue shield. No real insignia."""
    m = Mesh()
    cuts = [('v', y) for y in SIDE_CUTS] if view in ('left', 'right') else [('u', 0.0)]
    m.add(decal(target, view, disc(u, v, r, 16), BLUE, 1, layer, cuts=cuts, maxlen=0.08))
    m.add(decal(target, view, disc(u, v, r * 0.76, 16), WHITE, 1, layer + 1, cuts=cuts, maxlen=0.08))
    k = r * 0.42
    shield = [[(u - k, v + k * 0.9), (u + k, v + k * 0.9), (u + k, v - k * 0.1), (u, v - k * 1.05), (u - k, v - k * 0.1)]]
    m.add(decal(target, view, shield, BLUE, 1, layer + 2, cuts=cuts, maxlen=0.08))
    m.add(decal(target, view, rect(u - k, v + k * 0.35, u + k, v + k * 0.9), RED_TEXT, 1, layer + 3, cuts=cuts, maxlen=0.08))
    return m


def side_seals(target, zc, yc, r):
    return seal(target, 'left', -zc, yc, r).add(seal(target, 'right', zc, yc, r))


def handles(target, zs, y, color=BLACK):
    """Door pull handles: dark recess and a raised handle, at the back of each door."""
    m = Mesh()
    if LOD[0]:
        return m
    for z in zs:
        m.add(both_sides(target, [[(z - 0.085, y - 0.018), (z + 0.085, y - 0.018), (z + 0.085, y + 0.026), (z - 0.085, y + 0.026)]], '#3c4046', 2, 0))
        m.add(both_sides(target, [[(z - 0.08, y - 0.006), (z + 0.08, y - 0.006), (z + 0.075, y + 0.02), (z - 0.075, y + 0.02)]], color, 3, 1, thick=0.016))
    return m


SEAM = '#8f949b'


def rear_seams(target, lines, w=0.006):
    """Shut lines on the rear face (trunk lid), polylines in rear-view (u, v)."""
    if LOD[0]:
        return Mesh()
    group('seams')
    m = Mesh()
    for line in lines:
        m.add(decal(target, 'rear', strip(line, -w / 2, w / 2), SEAM, 0, 7, maxlen=0.2))
    return m


def seams(target, lines, w=0.006):
    """Door shut lines: thin dark lines drawn over the livery (polylines in (z, y))."""
    if LOD[0]:
        return Mesh()
    group('seams')
    m = Mesh()
    for line in lines:
        m.add(both_sides(target, strip(line, -w / 2, w / 2), SEAM, layer=7, shine=0, maxlen=0.2))
    return m


def mirror_x(m):
    t = m.t.copy()
    t[..., 0] *= -1
    return Mesh(t[:, ::-1], m.c.copy(), m.s.copy())


def rot_x(m, a):
    c, s = np.cos(a), np.sin(a)
    R = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    return Mesh(m.t @ R.T, m.c.copy(), m.s.copy())


def moved(m, p):
    return Mesh(m.t + np.asarray(p, float), m.c.copy(), m.s.copy())


def wheel_set(pos, radius, width, design, caliper_color=None):
    """Four wheel nodes (right ones mirrored) and, optionally, calipers for the body."""
    x, y, zf, zr = pos
    w, info = make_wheel(radius, width, design, lod=LOD[0])
    nodes = {}
    for name, (sx, z) in {'wheelFL': (1, zf), 'wheelFR': (-1, zf), 'wheelRL': (1, zr), 'wheelRR': (-1, zr)}.items():
        nodes[name] = ((sx * x, y, z), w if sx > 0 else mirror_x(w))
    body = Mesh()
    if caliper_color:
        cal = caliper(info, radius, caliper_color)
        for sx, z, a in ((1, zf, np.radians(-35)), (1, zr, np.radians(35)), (-1, zf, np.radians(-35)), (-1, zr, np.radians(35))):
            c = moved(rot_x(cal, a), (x, y, z))
            body.add(c if sx > 0 else mirror_x(c))
    return nodes, body


def exhaust(x, y, z, r, color=CHROME, length=0.10):
    """Exhaust tip you can see into: outer tube, inner sleeve, dark back."""
    m = Mesh()
    m.add(prism((x, y, z + 0.06), (x, y, z - length + 0.06), r, 14, color, 3, caps=False))
    inner = prism((x, y, z + 0.06), (x, y, z - length + 0.06), r * 0.82, 14, '#2a2b2d', 0, caps=False)
    m.add(Mesh(inner.t[:, ::-1], inner.c, inner.s))
    ring = []
    a = np.arange(15) * 2 * np.pi / 14
    zz = z - length + 0.06
    for i in range(14):
        p = [(x + r * np.cos(a[i]), y + r * np.sin(a[i]), zz), (x + r * np.cos(a[i + 1]), y + r * np.sin(a[i + 1]), zz),
             (x + r * 0.82 * np.cos(a[i + 1]), y + r * 0.82 * np.sin(a[i + 1]), zz), (x + r * 0.82 * np.cos(a[i]), y + r * 0.82 * np.sin(a[i]), zz)]
        ring += [[p[0], p[1], p[2]], [p[0], p[2], p[3]]]
    ring = orient(np.array(ring), np.tile([0, 0, -1], (len(ring), 1)))
    m.add(Mesh(ring, np.tile(hex_lin(color), (len(ring), 1)), np.full(len(ring), 3)))
    back = prism((x, y, z + 0.02), (x, y, z + 0.0), r * 0.82, 14, '#0c0c0c', 0, caps=True)
    m.add(back)
    return m


def lightbar(zc, y_roof, half=0.62, depth=0.27, height=0.11, colors=('blue', 'red'), center=0.10, foot=0.03):
    """Roof light bar: chamfered black base, lens halves with dark dividers, feet."""
    body = Mesh()
    lens = {'sirenRed': Mesh(), 'sirenBlue': Mesh()}
    yb = y_roof + foot
    body.add(box((0, yb + 0.02, zc), (2 * half + 0.06, 0.04, depth + 0.04), BLACK, 0, bevel=0.015))
    for sx in (1, -1):
        body.add(box((sx * (half - 0.08), y_roof + foot / 2, zc), (0.07, foot + 0.02, depth * 0.8), BLACK, 0))
    y0 = yb + 0.04
    prof = [(zc - depth / 2, y0), (zc + depth / 2, y0), (zc + depth / 2, y0 + height * 0.55), (zc + depth / 2 - 0.035, y0 + height),
            (zc - depth / 2 + 0.035, y0 + height), (zc - depth / 2, y0 + height * 0.55)]
    names = {'blue': ('sirenBlue', SIREN_BLUE), 'red': ('sirenRed', SIREN_RED)}
    right, left = names[colors[0]], names[colors[1]]
    lens[right[0]].add(extrude_x(prof, -half, -center - 0.005, right[1], 0))
    lens[left[0]].add(extrude_x(prof, center + 0.005, half, left[1], 0))
    if center > 0:
        body.add(extrude_x(prof, -center, center, CHROME, 3))
    small = [(zc - depth / 2 - 0.003, y0 - 0.002), (zc + depth / 2 + 0.003, y0 - 0.002), (zc + depth / 2 + 0.003, y0 + height * 0.56),
             (zc + depth / 2 - 0.033, y0 + height + 0.003), (zc - depth / 2 + 0.033, y0 + height + 0.003), (zc - depth / 2 - 0.003, y0 + height * 0.56)]
    for s in (1, -1):
        body.add(extrude_x(small, s * half - 0.004 if s > 0 else -half - 0.008, s * half + 0.008 if s > 0 else -half + 0.004, BLACK, 0))
    return body, lens


def mirrors(z, y, x, color=BLACK):
    """Door mirrors: shaped housing on a stalk, dark glass facing back."""
    m = Mesh()
    for sx in (1, -1):
        prof = [(z - 0.06, y - 0.05), (z + 0.03, y - 0.055), (z + 0.07, y - 0.02), (z + 0.07, y + 0.03), (z + 0.03, y + 0.055), (z - 0.06, y + 0.05)]
        x0, x1 = (x + 0.04, x + 0.20) if sx > 0 else (-x - 0.20, -x - 0.04)
        m.add(extrude_x(prof, x0, x1, color, 1))
        g0, g1 = (x + 0.05, x + 0.19) if sx > 0 else (-x - 0.19, -x - 0.05)
        m.add(extrude_x([(z - 0.064, y - 0.04), (z - 0.061, y - 0.04), (z - 0.061, y + 0.04), (z - 0.064, y + 0.04)], g0, g1, GLASS, 2))
        m.add(box((sx * (x + 0.02), y - 0.04, z + 0.01), (0.07, 0.03, 0.06), BLACK, 0))
    return m


def make_colorize(paint, glass_top, glass_side, pillars, rocker=TRIM, floor=BLACK, extra=None):
    def inside(z, ranges):
        return any(a < z < b for a, b in ranges)

    def colorize(seg, z, y, deck):
        if extra:
            r = extra(seg, z, y, deck)
            if r:
                return r
        if seg == 'floor':
            return floor, 0
        if seg == 'rocker':
            return rocker, 0
        if seg == 'green' and not deck:
            if inside(z, pillars):
                return BLACK, 1
            if inside(z, glass_side):
                return GLASS, 2
            return paint, 1
        if seg == 'frame' and not deck and (inside(z, glass_side) or inside(z, pillars)):
            return BLACK, 1
        if seg == 'edge' and not deck and inside(z, glass_top):
            return BLACK, 1
        if seg == 'top' and not deck and inside(z, glass_top):
            return GLASS, 2
        return paint, 1
    return colorize


def stations_for(spec):
    zs = set()
    for k in ('top', 'belt', 'wbelt', 'wtop', 'sh', 'wsh', 'sill', 'wsill', 'bottom', 'crown'):
        zs |= {z for z, _ in spec[k]}
    zf, zr = max(zs), min(zs)
    lod = spec.get('lod')
    zs |= set(np.arange(zr, zf, 0.45 if lod else 0.13))
    for k in ((0.04, 0.12, 0.26) if lod else (0.012, 0.03, 0.055, 0.085, 0.12, 0.165, 0.22, 0.29)):
        zs |= {zf - k, zr + k}
    for (wz, wy, R) in spec['arches']:
        zs |= {wz + R * np.cos(a) for a in np.linspace(0, np.pi, 8 if lod else 19)}
        zs |= {wz + R * 1.03, wz - R * 1.03}
    zs |= set(spec.get('extra_stations', ()))
    zs = sorted(z for z in zs if zr <= z <= zf)
    must = {zf, zr} | set(spec.get('extra_stations', ())) | {z for z, _ in spec['top']}
    if lod:  # keep only the stations that shape the glass and the arches
        gap = 0.06
    else:
        gap = 0.018
    out = []
    for z in zs:
        if out and z - out[-1] < gap and z not in must:
            continue
        if out and z - out[-1] < gap and out[-1] not in must:
            out[-1] = z
            continue
        out.append(z)
    return out


def check_overlaps(name, grid=0.006, allow=()):
    """Rasterizes every decal group onto the six faces of the car and reports where two
    different groups overlap (they should only touch, never stack)."""
    from PIL import Image, ImageDraw
    masks = {}
    for g, m in geom.DECALS:
        if not len(m) or g in allow:
            continue
        n = np.cross(m.t[:, 1] - m.t[:, 0], m.t[:, 2] - m.t[:, 0])
        ax = np.abs(n).argmax(1)
        sg = np.sign(n[np.arange(len(n)), ax])
        for t, a, s in zip(m.t, ax, sg):
            cls = (int(a), int(s))
            uv = {0: (2, 1), 1: (0, 2), 2: (0, 1)}[int(a)]
            key = (g, cls)
            if key not in masks:
                masks[key] = Image.new('1', (int(6 / grid), int(6 / grid)), 0)
            pts = [((p[uv[0]] + 3) / grid, (p[uv[1]] + 3) / grid) for p in t]
            ImageDraw.Draw(masks[key]).polygon(pts, fill=1)
    arrs = {k: np.asarray(v, bool) for k, v in masks.items()}
    from scipy.ndimage import binary_dilation
    pad = int(round(0.02 / grid))  # seals and text keep at least ~2 cm from everything else
    grown = {k: (binary_dilation(v, iterations=pad) if any(w in k[0] for w in ('seal', 'text', 'unit')) else v) for k, v in arrs.items()}
    keys = sorted(arrs)
    problems = []
    for i in range(len(keys)):
        for j in range(i + 1, len(keys)):
            (g1, c1), (g2, c2) = keys[i], keys[j]
            if c1 != c2 or g1 == g2:
                continue
            ov = (arrs[keys[i]] & arrs[keys[j]]).sum()
            near = (grown[keys[i]] & grown[keys[j]]).sum() if (grown[keys[i]] is not arrs[keys[i]] or grown[keys[j]] is not arrs[keys[j]]) else 0
            if near > 6 and ov <= 6:
                print(f'  TOO CLOSE {name}: {g1} x {g2} on face {c1} (under 2 cm apart)')
            if ov > 6:
                problems.append((g1, g2, c1, round(ov * grid * grid * 1e4, 1)))
    for p in problems:
        print(f'  OVERLAP {name}: {p[0]} x {p[1]} on face {p[2]}: {p[3]} cm2')
    return problems


def assemble(name, spec, colorize, wheel_pos, wheel_kw, parts_fn, outdir):
    geom.DECALS.clear()
    spec['lod'] = LOD[0]
    geom.LOD_K[0] = 3.0 if LOD[0] else 1.0
    if LOD[0]:
        name = name + '-far'
    spec['stations'] = stations_for(spec)
    spec['_deform'] = make_deform(spec)
    shell, rings, zs = loft(spec, colorize)
    CUR.clear()
    CUR.update(shell=shell, deform=spec['_deform'], spec=spec)
    body = Mesh().add(shell)
    body.add(bend(wheel_wells(spec, spec.get('well_x', 0.64))))
    lamps = {'headlights': Mesh(), 'taillights': Mesh(), 'sirenRed': Mesh(), 'sirenBlue': Mesh()}
    parts_fn(shell, body, lamps)
    wh, cal = wheel_set(wheel_pos, **wheel_kw)
    body.add(cal)
    parts = {'body': (body.t, body.c, body.s, auto_smooth(body.t))}
    children = []
    for k, m in lamps.items():
        if len(m):
            parts[k] = (m.t, m.c, m.s, auto_smooth(m.t))
            children.append((k, None, []))
    tree = [('body', None, children)]
    wn = {}
    for wname, (p, m) in wh.items():
        if id(m) not in wn:
            wn[id(m)] = auto_smooth(m.t, 40)
        parts[wname] = (m.t, m.c, m.s, wn[id(m)])
        tree.append((wname, p, []))
    parts = {k: (v[0] * SCALE,) + tuple(v[1:]) for k, v in parts.items()}
    tree = [(n, None if t is None else tuple(np.asarray(t, float) * SCALE), kids) for n, t, kids in tree]
    path = os.path.join(outdir, f'{name}.glb')
    size = write_glb(path, parts, tree)
    total = sum(len(v[0]) for v in parts.values())
    print(f'{name}: {total} tris (body {len(body)}, lamps {sum(len(m) for m in lamps.values())}, '
          f'wheels {sum(len(m) for _, m in wh.values())}), {size / 1024:.0f} KB, {len(zs)} stations')
    if not LOD[0]:
        check_overlaps(name, allow=tuple(spec.get('overlap_ok', ())) + ('seams',))
    return path


# ---------------------------------------------------------------- shared detail helpers

def inset(poly, d):
    """Convex polygon moved inward by d (keeps the vertex order and count)."""
    P = np.asarray(poly, float)
    n = len(P)
    area = 0.5 * sum(P[i, 0] * P[(i + 1) % n, 1] - P[(i + 1) % n, 0] * P[i, 1] for i in range(n))
    sgn = 1 if area > 0 else -1
    lines = []
    for i in range(n):
        a, b = P[i], P[(i + 1) % n]
        t = (b - a) / np.linalg.norm(b - a)
        nrm = sgn * np.array([-t[1], t[0]])
        lines.append((a + nrm * d, t))
    out = []
    for i in range(n):
        (p1, t1), (p2, t2) = lines[i - 1], lines[i]
        A = np.array([t1, -t2]).T
        if abs(np.linalg.det(A)) < 1e-9:
            out.append(p2)
            continue
        s = np.linalg.solve(A, p2 - p1)
        out.append(p1 + t1 * s[0])
    return [tuple(p) for p in out]


def hull(uv):
    from scipy.spatial import ConvexHull
    P = np.asarray(uv, float)
    return [tuple(P[i]) for i in ConvexHull(P).vertices]


def frame(view_or_target_view, outer, width):
    """Ring of convex quads between a convex polygon and its inset (grille surrounds)."""
    inner = inset(outer, width)
    n = len(outer)
    return [[outer[i], outer[(i + 1) % n], inner[(i + 1) % n], inner[i]] for i in range(n)], inner


def lamp(target, d, outline3d, glow, body, color, housing=BLACK, led=None, led_edge=0, proj=None, depth=0.012, inset_by=0.012, led_edges=None):
    """Raised lamp: dark housing, lens, optional LED strip along one edge and projector discs.
    `proj` = list of (t, s, r): projector at a point between edge led_edge's ends."""
    view, polys = corner_polys(d, [outline3d])
    uv = hull(polys[0])
    body.add(decal(target, view, [uv], housing, 1, 0, maxlen=0.05, thick=depth))
    lens = inset(uv, inset_by)
    glow.add(decal(target, view, [lens], color, 0, int(depth / 0.003) + 1, maxlen=0.05, thick=0.003, side_color=housing))
    top = int(depth / 0.003) + 3
    if led:
        n = len(lens)
        for ei in (led_edges or [led_edge]):
            a, b = np.array(lens[ei % n]), np.array(lens[(ei + 1) % n])
            c = np.mean(lens, axis=0)
            k = 0.22
            strip_ = [tuple(a), tuple(b), tuple(b + (c - b) * k), tuple(a + (c - a) * k)]
            glow.add(decal(target, view, [strip_], led, 0, top, maxlen=0.05))
    for (t, s, r) in proj or ():
        c = np.mean(lens, axis=0)
        a, b = np.array(lens[led_edge]), np.array(lens[(led_edge + 1) % len(lens)])
        p = a + (b - a) * t
        p = p + (c - p) * s
        body.add(decal(target, view, disc(p[0], p[1], r, 12), '#2b2e33', 1, top, maxlen=0.05))
        glow.add(decal(target, view, disc(p[0], p[1], r * 0.7, 12), PROJ, 3, top + 1, maxlen=0.05))
    return uv


def front_rear_frame(target, view, outer, width, frame_color, fill_color, slats=(), slat_color=SLAT, depth=0.014, body=None):
    """Grille: dark fill, raised frame, raised slats (v positions) across the opening."""
    body.add(decal(target, view, [outer], fill_color, 0, 0, maxlen=0.1))
    ring_, inner = frame(view, outer, width)
    body.add(decal(target, view, ring_, frame_color, 1, 1, maxlen=0.1, thick=depth))
    us = [p[0] for p in inner]
    for v, h in slats:
        # clip the slat to the opening
        poly = [(min(us) - 1, v), (max(us) + 1, v), (max(us) + 1, v + h), (min(us) - 1, v + h)]
        from geom import _clip
        q = np.asarray(poly, float)
        for i in range(len(inner)):
            a, b_ = np.array(inner[i]), np.array(inner[(i + 1) % len(inner)])
            # keep the side of edge (a, b_) where the inner polygon lies
            c = np.mean(inner, axis=0)
            nrm = np.array([-(b_ - a)[1], (b_ - a)[0]])
            if (c - a) @ nrm < 0:
                nrm = -nrm
            # half-plane clip via rotation into axis form
            q = _clip_half(q, a, nrm)
            if len(q) < 3:
                break
        if len(q) >= 3:
            body.add(decal(target, view, [q], slat_color, 1, 1, maxlen=0.1, thick=depth * 0.6))
    return inner


def _clip_half(poly, a, nrm):
    out = []
    n = len(poly)
    for i in range(n):
        p, q = poly[i], poly[(i + 1) % n]
        dp, dq = (p - a) @ nrm, (q - a) @ nrm
        if dp >= 0:
            out.append(p)
        if (dp >= 0) != (dq >= 0):
            out.append(p + (q - p) * (dp / (dp - dq)))
    return np.array(out)


def fins(body, xs, y, z=None, h=0.08, depth=0.09):
    for x in xs:
        zz = rear_z(x, y + h / 2 + 0.01)
        body.add(box((x, y, zz + depth / 2 - 0.035), (0.018, h, depth), BLACK, 0))


def wing(body, z0, z1, y, half, color, plate=BLACK, struts=(0.52,), strut_h=0.2, y_base=None):
    """Airfoil wing on struts with shaped end plates."""
    c = z1 - z0
    prof = [(z0, y), (z0 + 0.3 * c, y - 0.012), (z1, y + 0.004), (z1 - 0.02, y + 0.03), (z0 + 0.35 * c, y + 0.034), (z0 + 0.02, y + 0.02)]
    body.add(extrude_x(prof, -half, half, color, 1))
    plate_p = [(z0 - 0.03, y - 0.06), (z1 + 0.01, y - 0.035), (z1 + 0.03, y + 0.05), (z0 + 0.05, y + 0.07), (z0 - 0.04, y + 0.03)]
    for s in (1, -1):
        x0, x1 = (half, half + 0.018) if s > 0 else (-half - 0.018, -half)
        body.add(extrude_x(plate_p, x0, x1, plate, 1))
        for xs in struts:
            yb = y - strut_h if y_base is None else y_base
            sp = [(z0 + 0.25 * c - 0.04, yb), (z0 + 0.25 * c + 0.05, yb), (z0 + 0.25 * c + 0.03, y - 0.005), (z0 + 0.25 * c - 0.03, y - 0.005)]
            body.add(extrude_x(sp, s * xs - 0.015, s * xs + 0.015, plate, 1))


# ---------------------------------------------------------------- Alert 1: patrol sedan

def patrol_sedan(outdir):
    W = (0.8726, 0.34, 1.3675, -1.3675)
    R = 0.415
    zf, zr = 2.24, -2.22
    spec = dict(
        top=[(zf, 0.74), (2.215, 0.82), (2.17, 0.87), (2.08, 0.90), (1.80, 0.94), (1.40, 0.97), (1.05, 1.00), (0.62, 1.24), (0.25, 1.44),
             (-0.10, 1.48), (-0.55, 1.47), (-0.95, 1.42), (-1.25, 1.25), (-1.55, 1.08), (-1.85, 1.065), (-2.08, 1.055), (-2.17, 1.02),
             (-2.205, 0.97), (zr, 0.90)],
        crown=[(zf, 0.015), (1.05, 0.02), (0.25, 0.05), (-0.95, 0.05), (-1.55, 0.02), (zr, 0.015)],
        wtop=[(zf, 0.60), (2.17, 0.76), (2.0, 0.82), (1.4, 0.86), (1.05, 0.87), (0.25, 0.72), (-0.30, 0.74), (-0.95, 0.69), (-1.55, 0.83),
              (-2.05, 0.82), (-2.17, 0.77), (zr, 0.66)],
        belt=[(zf, 0.70), (2.215, 0.78), (2.17, 0.83), (2.08, 0.86), (1.80, 0.895), (1.05, 0.94), (0.25, 0.955), (-0.95, 0.985),
              (-1.55, 1.01), (-2.08, 1.01), (-2.17, 0.98), (-2.205, 0.94), (zr, 0.86)],
        wbelt=[(zf, 0.68), (2.215, 0.80), (2.17, 0.86), (2.08, 0.90), (1.80, 0.925), (1.05, 0.935), (-1.55, 0.935), (-2.05, 0.925),
               (-2.17, 0.88), (-2.205, 0.82), (zr, 0.72)],
        sh=[(zf, 0.60), (2.17, 0.66), (2.0, 0.73), (1.75, 0.79), (1.2, 0.81), (-2.0, 0.82), (-2.17, 0.78), (zr, 0.72)],
        wsh=[(zf, 0.74), (2.215, 0.86), (2.17, 0.93), (2.08, 0.965), (1.85, 0.985), (1.37, 1.0), (0.2, 0.98), (-1.37, 1.0), (-2.0, 0.995), (-2.12, 0.975),
             (-2.18, 0.93), (zr, 0.82)],
        sill=[(zf, 0.30), (2.17, 0.29), (-2.15, 0.30), (zr, 0.33)],
        wsill=[(zf, 0.70), (2.215, 0.82), (2.17, 0.89), (2.08, 0.935), (1.85, 0.955), (-2.0, 0.955), (-2.12, 0.93), (-2.18, 0.88), (zr, 0.78)],
        bottom=[(zf, 0.25), (2.17, 0.21), (2.0, 0.20), (-2.0, 0.20), (-2.17, 0.23), (zr, 0.27)],
        arches=[(W[2], W[1], R), (W[3], W[1], R)],
        extra_stations=[-0.30, -0.38], flare=0.026, taper=0.07, bow=0.10,
    )
    SIDE_CUTS[:] = []
    colorize = make_colorize(WHITE, glass_top=[(0.25, 1.05), (-1.55, -0.95)], glass_side=[(-1.20, 0.90)], pillars=[(0.90, 1.06), (-0.38, -0.30)])

    def parts(shell, body, lamps):
        # livery: the band leaves the tail lamp over the rear wheel, dips low along the doors and
        # sweeps up the front fender into the headlamp (Manila style), so it never just stops
        group('band')
        body.add(band(shell, [(-1.95, 0.885), (-1.50, 0.885), (-1.20, 0.87), (-1.00, 0.70), (-0.80, 0.60), (-0.30, 0.575), (0.30, 0.59),
                              (0.80, 0.70), (1.10, 0.80), (1.45, 0.835), (1.75, 0.835), (1.93, 0.815)],
                      [0.05, 0.065, 0.07, 0.075, 0.075, 0.075, 0.075, 0.07, 0.058, 0.045, 0.038, 0.03]))
        group('door-text')
        body.add(side_text(shell, 'POLICE', -0.62, 0.745, 0.10, BLUE))
        group('door-seal')
        body.add(side_seals(shell, 0.50, 0.85, 0.08))
        group('handles')
        body.add(handles(shell, [-0.21, -0.96], 0.885))
        body.add(seams(shell, [[(0.97, 0.52), (0.975, 0.935)], [(-0.34, 0.33), (-0.34, 0.965)], [(-1.04, 0.60), (-1.05, 0.985)],
                               [(-0.95, 0.335), (0.95, 0.335)]]))
        group('hood-seal')
        body.add(seal(shell, 'hood', 0, -1.30, 0.12))
        group('hood-text')
        body.add(decal(shell, 'hood', text('POLICE', 0, -1.77, 0.13), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('hood-unit')
        body.add(decal(shell, 'hood', text('RP-01', 0, -1.95, 0.085), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('trunk-unit')
        body.add(decal(shell, 'trunk', text('RP-01', 0, -2.10, 0.07), BLUE, 1, 2, cuts=[('u', 0.0)]))
        # front
        group('upper-grille')
        front_rear_frame(shell, 'front', [(-0.37, 0.66), (0.37, 0.66), (0.41, 0.715), (-0.41, 0.715)], 0.012, BLACK, MESH, body=body, depth=0.008)
        group('lower-grille')
        front_rear_frame(shell, 'front', [(-0.56, 0.28), (0.56, 0.28), (0.64, 0.42), (0.52, 0.585), (-0.52, 0.585), (-0.64, 0.42)], 0.03,
                         BLACK, MESH, slats=[(0.335, 0.022), (0.40, 0.022), (0.465, 0.022), (0.53, 0.022)], body=body)
        for s in (1, -1):
            group(f'intake{s}')
            front_rear_frame(shell, 'front', [(s * 0.68, 0.30), (s * 0.81, 0.31), (s * 0.80, 0.52), (s * 0.69, 0.47)][::s], 0.018, BLACK, MESH, body=body)
            lamps['headlights'].add(decal(shell, 'front', [[(s * 0.715, 0.35), (s * 0.745, 0.35), (s * 0.745, 0.46), (s * 0.715, 0.45)][::s]], LED, 0, 5))
            group(f'head{s}')
            lamp(shell, (-s * 0.62, -0.10, -0.78), [(s * 0.43, 0.655, zf), (s * 0.84, 0.685, 2.15), (s * 0.95, 0.77, 1.97), (s * 0.92, 0.80, 2.02),
                                                    (s * 0.43, 0.735, zf)], lamps['headlights'], body, HEAD, led=LED, led_edge=0)
        group('lip')
        body.add(bend(extrude_x([(2.13, 0.205), (2.245, 0.205), (2.255, 0.22), (2.13, 0.225)], -0.78, 0.78, BLACK, 0)))
        # rear
        for s in (1, -1):
            group(f'tail{s}')
            lamp(shell, (-s * 0.62, -0.05, 0.78), [(s * 0.44, 0.80, zr), (s * 0.86, 0.80, -2.15), (s * 0.97, 0.86, -2.03), (s * 0.96, 0.93, -2.04),
                                                   (s * 0.44, 0.915, zr)], lamps['taillights'], body, TAIL, housing=TAIL_DARK,
                 led=TAIL_LED, led_edge=0)
        group('garnish')
        body.add(decal(shell, 'rear', [[(-0.42, 0.835), (0.42, 0.835), (0.42, 0.875), (-0.42, 0.875)]], CHROME, 3, 1, thick=0.008))
        body.add(rear_seams(shell, [[(-0.44, 0.80), (-0.44, 0.60), (0.44, 0.60), (0.44, 0.80)]]))
        group('diffuser')
        body.add(decal(shell, 'rear', [[(-0.80, 0.28), (0.80, 0.28), (0.76, 0.42), (-0.76, 0.42)]], BLACK, 0, 1, thick=0.01))
        for s in (1, -1):
            body.add(decal(shell, 'rear', rect(s * 0.66 - 0.06, 0.445, s * 0.66 + 0.06, 0.465), TAIL_DARK, 1, 1))
        fins(body, (-0.36, -0.12, 0.12, 0.36), 0.31, -2.20)
        yt = interp(spec['top'], -2.12)
        body.add(bend(extrude_x([(-2.175, yt - 0.03), (-2.03, yt - 0.02), (-2.07, yt + 0.012), (-2.17, yt + 0.01)], -0.70, 0.70, WHITE, 1)))
        body.add(exhaust(-0.55, 0.30, rear_z(-0.55, 0.30), 0.04))
        body.add(mirrors(0.98, 1.04, 0.92))
        b, lens = lightbar(-0.15, interp(spec['top'], -0.15))
        body.add(b)
        for k, m in lens.items():
            lamps[k].add(m)

    return assemble('patrol-sedan', spec, colorize, W, dict(radius=0.349, width=0.27, design='sedan'), parts, outdir)


# ---------------------------------------------------------------- Alert 2: tuner

def tuner(outdir):
    R = 0.425
    W = (0.88, 0.346, 1.37, -1.37)
    zf, zr = 2.27, -2.25
    spec = dict(
        top=[(zf, 0.80), (2.25, 0.86), (2.20, 0.895), (2.10, 0.915), (1.80, 0.945), (1.40, 0.97), (1.02, 1.00), (0.60, 1.23), (0.22, 1.43),
             (-0.15, 1.465), (-0.55, 1.455), (-0.92, 1.41), (-1.22, 1.24), (-1.50, 1.09), (-1.85, 1.08), (-2.10, 1.075), (-2.19, 1.05),
             (-2.235, 1.00), (zr, 0.93)],
        crown=[(zf, 0.015), (1.02, 0.02), (0.22, 0.05), (-0.92, 0.05), (-1.50, 0.02), (zr, 0.015)],
        wtop=[(zf, 0.62), (2.20, 0.78), (2.0, 0.83), (1.02, 0.87), (0.22, 0.72), (-0.30, 0.74), (-0.92, 0.69), (-1.50, 0.83), (-2.08, 0.83),
              (-2.19, 0.78), (zr, 0.68)],
        belt=[(zf, 0.76), (2.25, 0.82), (2.20, 0.855), (2.10, 0.875), (1.80, 0.905), (1.02, 0.95), (0.22, 0.97), (-0.92, 1.0), (-1.50, 1.02),
              (-2.10, 1.025), (-2.19, 1.0), (-2.235, 0.96), (zr, 0.88)],
        wbelt=[(zf, 0.66), (2.25, 0.78), (2.20, 0.85), (2.10, 0.89), (1.80, 0.925), (1.02, 0.935), (-1.50, 0.935), (-2.08, 0.925), (-2.19, 0.88),
               (-2.235, 0.82), (zr, 0.74)],
        sh=[(zf, 0.70), (2.20, 0.72), (2.0, 0.76), (1.70, 0.80), (1.2, 0.815), (-2.05, 0.825), (-2.19, 0.78), (zr, 0.72)],
        wsh=[(zf, 0.72), (2.25, 0.84), (2.20, 0.92), (2.10, 0.97), (1.85, 1.01), (1.37, 1.035), (0.95, 1.0), (-0.95, 1.0), (-1.37, 1.035),
             (-2.0, 1.01), (-2.13, 0.98), (-2.19, 0.93), (zr, 0.84)],
        sill=[(zf, 0.62), (2.25, 0.50), (2.20, 0.33), (2.10, 0.28), (-2.15, 0.29), (zr, 0.33)],
        wsill=[(zf, 0.68), (2.25, 0.80), (2.20, 0.88), (2.10, 0.93), (1.85, 0.965), (1.37, 0.99), (0.95, 0.965), (-0.95, 0.965), (-1.37, 0.99),
               (-2.0, 0.965), (-2.13, 0.93), (-2.19, 0.88), (zr, 0.80)],
        bottom=[(zf, 0.58), (2.25, 0.40), (2.20, 0.22), (2.10, 0.17), (-2.05, 0.18), (-2.17, 0.22), (zr, 0.27)],
        arches=[(W[2], W[1], R), (W[3], W[1], R)],
        extra_stations=[-0.30, -0.38], flare=0.03, taper=0.07, bow=0.10,
    )
    SIDE_CUTS[:] = []
    colorize = make_colorize(WHITE, glass_top=[(0.22, 1.02), (-1.50, -0.92)], glass_side=[(-1.20, 0.88)], pillars=[(0.88, 1.03), (-0.38, -0.30)])

    def parts(shell, body, lamps):
        # livery: one long band on the shoulder from tail lamp to headlamp, dipping into the headlamp
        group('band')
        body.add(band(shell, [(-1.99, 0.875), (-1.4, 0.874), (-0.4, 0.870), (0.6, 0.866), (1.40, 0.862), (1.75, 0.845), (1.95, 0.818)],
                      [0.035, 0.05, 0.05, 0.05, 0.045, 0.038, 0.03]))
        group('door-text')
        body.add(side_text(shell, 'POLICE', -0.64, 0.60, 0.105, BLUE))
        group('seal')
        body.add(side_seals(shell, 0.45, 0.66, 0.075))
        group('handles')
        body.add(handles(shell, [-0.21, -0.96], 0.765))
        body.add(seams(shell, [[(0.96, 0.52), (0.965, 0.93)], [(-0.34, 0.32), (-0.34, 0.965)], [(-1.04, 0.64), (-1.05, 0.985)],
                               [(-0.90, 0.325), (0.92, 0.325)]]))
        # hood: twin louvred vents, POLICE near the nose
        for s in (1, -1):
            group(f'vent{s}')
            vent = [(s * 0.11, -1.64), (s * 0.42, -1.60), (s * 0.45, -1.36), (s * 0.13, -1.40)][::s]
            body.add(decal(shell, 'hood', [vent], MESH, 0, 1, cuts=[('u', 0.0)]))
            ring_, inner = frame(None, vent, 0.018)
            body.add(decal(shell, 'hood', ring_, BLACK, 1, 2, thick=0.012))
            for k in range(4):
                v = -1.58 + k * 0.055
                body.add(decal(shell, 'hood', [[(s * 0.15, v), (s * 0.41, v + 0.004), (s * 0.41, v + 0.02), (s * 0.15, v + 0.016)][::s]], SLAT, 1, 2, thick=0.01))
        group('hood-text')
        body.add(decal(shell, 'hood', text('POLICE', 0, -2.03, 0.10), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('trunk-unit')
        body.add(decal(shell, 'trunk', text('RP-21', 0, -2.13, 0.07), BLUE, 1, 2, cuts=[('u', 0.0)]))
        # front: shark-nose trapezoid grille with a bar across, corner intakes with fog lamps, slim lamps
        group('grille')
        front_rear_frame(shell, 'front', [(-0.46, 0.25), (0.46, 0.25), (0.66, 0.73), (-0.66, 0.73)], 0.032, BLACK, MESH,
                         slats=[(0.31, 0.018), (0.37, 0.018), (0.43, 0.018), (0.60, 0.018), (0.66, 0.018)], body=body)
        body.add(decal(shell, 'front', [[(-0.58, 0.50), (0.58, 0.50), (0.60, 0.545), (-0.60, 0.545)]], WHITE, 1, 3, thick=0.02))
        for s in (1, -1):
            group(f'intake{s}')
            front_rear_frame(shell, 'front', [(s * 0.53, 0.25), (s * 0.85, 0.27), (s * 0.85, 0.50), (s * 0.63, 0.50)][::s], 0.022, BLACK, MESH, body=body)
            body.add(decal(shell, 'front', rect(s * 0.74 - 0.065, 0.355, s * 0.74 + 0.065, 0.395), BLACK, 1, 2, thick=0.006))
            lamps['headlights'].add(decal(shell, 'front', rect(s * 0.74 - 0.055, 0.365, s * 0.74 + 0.055, 0.385), LED, 0, 5))
            group(f'head{s}')
            lamp(shell, (-s * 0.6, -0.15, -0.78), [(s * 0.63, 0.75, zf - 0.01), (s * 0.88, 0.755, 2.17), (s * 0.98, 0.80, 2.03),
                                                   (s * 0.955, 0.845, 2.04), (s * 0.65, 0.805, zf - 0.01)], lamps['headlights'], body, HEAD,
                 led=LED, led_edge=0)
        group('lip')
        body.add(bend(extrude_x([(2.02, 0.17), (2.22, 0.17), (2.24, 0.185), (2.02, 0.195)], -0.82, 0.82, BLACK, 0)))
        # rear
        for s in (1, -1):
            group(f'tail{s}')
            lamp(shell, (-s * 0.62, -0.05, 0.78), [(s * 0.40, 0.83, zr), (s * 0.86, 0.84, -2.18), (s * 0.98, 0.90, -2.05), (s * 0.96, 0.965, -2.06),
                                                   (s * 0.40, 0.94, zr)], lamps['taillights'], body, TAIL, housing=TAIL_DARK, led=TAIL_LED, led_edge=0)
        group('garnish')
        body.add(decal(shell, 'rear', [[(-0.38, 0.865), (0.38, 0.865), (0.38, 0.90), (-0.38, 0.90)]], DARK, 1, 1, thick=0.008))
        body.add(rear_seams(shell, [[(-0.40, 0.83), (-0.40, 0.60), (0.40, 0.60), (0.40, 0.83)]]))
        group('diffuser')
        body.add(decal(shell, 'rear', [[(-0.82, 0.25), (0.82, 0.25), (0.78, 0.42), (-0.78, 0.42)]], BLACK, 0, 1, thick=0.012))
        body.add(decal(shell, 'rear', rect(-0.05, 0.36, 0.05, 0.39), TAIL, 1, 1))
        for s in (1, -1):
            body.add(decal(shell, 'rear', rect(s * 0.62 - 0.07, 0.30, s * 0.62 + 0.07, 0.36), BLACK, 1, 5, thick=0.006))
            lamps['taillights'].add(decal(shell, 'rear', rect(s * 0.62 - 0.06, 0.31, s * 0.62 + 0.06, 0.35), REVERSE, 0, 8))
            body.add(decal(shell, 'rear', rect(s * 0.70 - 0.07, 0.45, s * 0.70 + 0.07, 0.47), TAIL_DARK, 1, 1))
        fins(body, (-0.25, 0.0, 0.25), 0.30, -2.23)
        body.add(exhaust(-0.38, 0.31, rear_z(-0.38, 0.31), 0.052))
        yd = roof_y(0.50, -2.02)
        wing(body, -2.24, -1.90, yd + 0.25, 0.88, BLACK, struts=(0.50,), y_base=yd - 0.015)
        body.add(mirrors(0.96, 1.03, 0.92, color=WHITE))
        b, lens = lightbar(-0.15, interp(spec['top'], -0.15))
        body.add(b)
        for k, m in lens.items():
            lamps[k].add(m)

    return assemble('tuner', spec, colorize, W, dict(radius=0.355, width=0.27, design='tuner'), parts, outdir)


# ---------------------------------------------------------------- Heavy: SUV

def suv(outdir):
    R = 0.47
    W = (0.90, 0.391, 1.42, -1.40)
    zf, zr = 2.40, -2.46
    spec = dict(
        top=[(zf, 0.98), (2.38, 1.05), (2.33, 1.09), (2.20, 1.12), (1.75, 1.16), (1.15, 1.20), (0.80, 1.52), (0.50, 1.78), (-0.20, 1.82),
             (-1.85, 1.80), (-2.30, 1.75), (-2.40, 1.45), (-2.44, 1.28), (zr, 1.20)],
        crown=[(zf, 0.02), (1.15, 0.02), (0.50, 0.05), (-2.30, 0.05), (-2.42, 0.02), (zr, 0.02)],
        wtop=[(zf, 0.76), (2.33, 0.86), (2.20, 0.90), (1.15, 0.93), (0.50, 0.80), (-2.30, 0.80), (-2.40, 0.84), (zr, 0.78)],
        belt=[(zf, 0.95), (2.38, 1.01), (2.33, 1.05), (2.20, 1.08), (1.75, 1.12), (1.15, 1.16), (0.50, 1.18), (-1.85, 1.20), (-2.30, 1.20),
              (-2.42, 1.17), (zr, 1.12)],
        wbelt=[(zf, 0.82), (2.38, 0.90), (2.33, 0.95), (2.20, 0.975), (1.75, 0.985), (-2.32, 0.985), (-2.42, 0.94), (zr, 0.88)],
        sh=[(zf, 0.80), (2.20, 0.92), (1.75, 1.00), (-2.46, 1.00)],
        wsh=[(zf, 0.86), (2.38, 0.95), (2.33, 1.00), (2.20, 1.03), (1.75, 1.05), (-2.32, 1.05), (-2.42, 1.00), (zr, 0.92)],
        sill=[(zf, 0.46), (2.20, 0.46), (-2.40, 0.48), (zr, 0.50)],
        wsill=[(zf, 0.84), (2.38, 0.92), (2.33, 0.96), (2.20, 0.99), (-2.32, 1.00), (-2.42, 0.95), (zr, 0.88)],
        bottom=[(zf, 0.42), (2.30, 0.34), (2.20, 0.32), (-2.30, 0.32), (-2.40, 0.36), (zr, 0.44)],
        arches=[(W[2], W[1], R), (W[3], W[1], R)],
        extra_stations=[-0.22, -0.30, -1.22, -1.30, -1.95],
        well_x=0.62, bow=0.035, cabin_bow=0.03,
    )
    SIDE_CUTS[:] = []

    def flares(seg, z, y, deck):
        near = any(abs(z - wz) < R + 0.07 for wz in (W[2], W[3]))
        if seg == 'lower' and near and y < 0.95:
            return '#2b2d30', 0
        if seg == 'rocker':
            return '#2b2d30', 0
        return None
    colorize = make_colorize(WHITE, glass_top=[(0.50, 1.15), (-2.44, -2.30)], glass_side=[(-1.95, 1.00)],
                             pillars=[(1.00, 1.16), (-0.30, -0.22), (-1.30, -1.22)], extra=flares)

    def parts(shell, body, lamps):
        group('band')
        # band and pin line run from the tail lamp to the headlamp
        body.add(both_sides(shell, strip([(-2.29, 0.94), (2.02, 0.94)], -0.042, 0.042), BLUE, layer=0, maxlen=0.1, base=0.012))
        body.add(both_sides(shell, strip([(-2.29, 1.045), (2.05, 1.045)], -0.013, 0.013), BLUE, layer=0, maxlen=0.1, base=0.012))
        group('door-text')
        body.add(side_text(shell, 'POLICE', 0.40, 0.68, 0.12, BLUE))
        group('door-seal')
        body.add(side_seals(shell, -0.62, 0.72, 0.095))
        group('handles')
        body.add(handles(shell, [-0.08, -1.10], 0.86))
        body.add(seams(shell, [[(0.91, 0.50), (0.915, 1.15)], [(-0.26, 0.50), (-0.26, 1.18)], [(-1.25, 0.87), (-1.26, 1.19)],
                               [(-0.92, 0.505), (0.90, 0.505)]]))
        group('hood-seal')
        body.add(seal(shell, 'hood', 0, -1.38, 0.11))
        group('hood-text')
        body.add(decal(shell, 'hood', text('POLICE', 0, -1.78, 0.12), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('rear-unit')
        body.add(decal(shell, 'rear', text('RP-41', 0, 0.64, 0.08), BLUE, 1, 2))
        # front: wide grille with bright bars, wrap-round lamps, dark lower bumper with fog lamps
        group('grille')
        front_rear_frame(shell, 'front', [(-0.56, 0.67), (0.56, 0.67), (0.62, 0.95), (-0.62, 0.95)], 0.03, BLACK, MESH,
                         slats=[(0.72, 0.024), (0.79, 0.024), (0.86, 0.024)], slat_color=STEEL, body=body)
        for s in (1, -1):
            group(f'head{s}')
            lamp(shell, (-s * 0.6, -0.1, -0.79), [(s * 0.66, 0.875, zf - 0.005), (s * 0.90, 0.89, 2.30), (s * 1.02, 0.95, 2.16), (s * 1.01, 1.03, 2.17),
                                                  (s * 0.66, 0.99, zf - 0.005)], lamps['headlights'], body, HEAD, led=LED, led_edge=0)
        group('lower')
        body.add(decal(shell, 'front', rect(-0.88, 0.43, 0.88, 0.62), '#2b2d30', 0, 0, thick=0.012))
        for s in (1, -1):
            body.add(decal(shell, 'front', rect(s * 0.70 - 0.08, 0.50, s * 0.70 + 0.08, 0.55), BLACK, 1, 5, thick=0.006))
            lamps['headlights'].add(decal(shell, 'front', rect(s * 0.70 - 0.07, 0.51, s * 0.70 + 0.07, 0.54), HEAD, 0, 8))
        # rear: tall lamps, dark bumper with step, exhaust, tow hitch
        for s in (1, -1):
            group(f'tail{s}')
            lamp(shell, (-s * 0.62, 0, 0.78), [(s * 0.70, 0.90, zr), (s * 0.96, 0.90, -2.40), (s * 1.0, 1.17, -2.39), (s * 0.70, 1.16, zr)],
                 lamps['taillights'], body, TAIL, housing=TAIL_DARK, led=TAIL_LED, led_edge=2)
        group('rear-bumper')
        body.add(decal(shell, 'rear', rect(-0.88, 0.45, 0.88, 0.60), '#2b2d30', 0, 0, thick=0.012))
        zt = rear_z(0.0, 0.47)
        body.add(box((0, 0.43, zt - 0.05), (0.12, 0.08, 0.16), BLACK, 0))
        body.add(box((0, 0.43, zt - 0.13), (0.05, 0.05, 0.06), STEEL, 3))
        body.add(exhaust(-0.62, 0.40, rear_z(-0.62, 0.46), 0.04))
        # kit: bull bar bolted to the bumper, with winch and round lamps on the hoop
        zn = front_z(0.0, 0.80)
        zb = zn + 0.11
        hoop = [(-0.92, 0.46, zb - 0.07), (-0.90, 0.86, zb - 0.035), (-0.62, 1.04, zb), (0.62, 1.04, zb), (0.90, 0.86, zb - 0.035), (0.92, 0.46, zb - 0.07)]
        body.add(pipe(hoop, 0.035, STEEL, 3))
        body.add(pipe([(-0.92, 0.46, zb - 0.07), (0.92, 0.46, zb - 0.07)], 0.04, STEEL, 3))
        for x in (-0.30, 0.30):
            body.add(pipe([(x, 0.46, zb - 0.07), (x, 1.04, zb)], 0.03, STEEL, 3))
            body.add(ball((x, 1.04, zb), 0.036, STEEL, 3))
            body.add(ball((x, 0.46, zb - 0.07), 0.042, STEEL, 3))
        for x in (-0.86, -0.55, 0.55, 0.86):
            zs_ = front_z(x * 0.98, 0.52)
            body.add(pipe([(x, 0.52, zs_ - 0.04), (x, 0.52, zb - 0.06)], 0.03, STEEL, 3))
            body.add(box((x, 0.52, zs_ - 0.01), (0.10, 0.10, 0.03), BLACK, 0))
        body.add(box((0, 0.57, zb - 0.07), (0.46, 0.17, 0.15), BLACK, 0, bevel=0.02))
        body.add(prism((-0.17, 0.57, zb - 0.07), (0.17, 0.57, zb - 0.07), 0.055, 12, '#3a3c40', 1))
        body.add(box((0, 0.50, zb + 0.005), (0.14, 0.03, 0.03), STEEL, 3))
        for x in (-0.66, 0.66):
            body.add(prism((x, 1.115, zb - 0.04), (x, 1.115, zb + 0.05), 0.075, 14, BLACK, 1))
            body.add(prism((x, 1.035, zb - 0.01), (x, 1.045, zb - 0.01), 0.02, 8, BLACK, 0, caps=True))
            body.add(box((x, 1.055, zb - 0.01), (0.04, 0.04, 0.05), BLACK, 0))
            lamps['headlights'].add(prism((x, 1.115, zb + 0.05), (x, 1.115, zb + 0.056), 0.062, 14, HEAD, 0))
        # snorkel: from the right front fender, hugging the A pillar up to a raised intake
        F = spec['_deform']
        path = []
        for z, dy in ((1.70, -0.10), (1.42, -0.02)):
            pt = station(spec, z)[0]
            path.append(F(np.array([-(pt[:, 0].max() + 0.05), interp(spec['belt'], z) + dy, z])))
        pillar = []
        for z in (1.12, 0.95, 0.78, 0.62):
            pts, labs = station(spec, z)
            i = labs.index('edge')
            px, py = pts[i]
            p = F(np.array([-px, py, z]))
            pillar.append(p)
            path.append(p + np.array([-0.055, 0.035, 0.0]))
        body.add(pipe(path, 0.045, BLACK, 0))
        for p in pillar[1:3]:
            body.add(box(tuple(p + np.array([-0.03, 0.018, 0.0])), (0.06, 0.035, 0.06), BLACK, 0))
        top_ = path[-1]
        body.add(box(tuple(top_ + np.array([0.0, 0.07, 0.02])), (0.12, 0.14, 0.18), BLACK, 0, bevel=0.03))
        body.add(box(tuple(top_ + np.array([0.0, 0.08, 0.115])), (0.10, 0.08, 0.012), '#3a3c40', 0))
        body.add(box(tuple(path[0] + np.array([0.02, 0.0, 0.0])), (0.05, 0.10, 0.10), BLACK, 0))
        # side steps on brackets under the doors
        for s in (1, -1):
            body.add(pipe([(s * 1.03, 0.42, -0.86), (s * 1.03, 0.42, 0.88)], 0.035, STEEL, 3))
            for z in (-0.6, 0.0, 0.6):
                body.add(box((s * 0.955, 0.43, z), (0.15, 0.03, 0.05), BLACK, 0))
        # roof rack: rails and bars joined at every corner, legs standing on the roof
        yr = 1.93
        rack = '#1b1c1e'
        zs_bars = (0.36, -0.40, -1.15, -1.95)
        for s in (1, -1):
            body.add(pipe([(s * 0.76, yr, 0.40), (s * 0.76, yr, -1.99)], 0.025, rack, 0, sides=8))
            for z in zs_bars:
                body.add(ball((s * 0.76, yr, z), 0.03, rack, 0, n=8))
            for z in (0.30, -0.80, -1.90):
                y0 = roof_y(s * 0.72, z)
                body.add(pipe([(s * 0.75, yr - 0.02, z), (s * 0.72, y0 + 0.012, z)], 0.02, rack, 0, sides=6))
                body.add(box((s * 0.72, y0 + 0.006, z), (0.07, 0.02, 0.12), rack, 0))
        for z in zs_bars:
            body.add(pipe([(-0.76, yr, z), (0.76, yr, z)], 0.025, rack, 0, sides=8))
        b_, lens = lightbar(0.36, yr + 0.025, half=0.60, foot=0.0)
        body.add(b_)
        for k, m in lens.items():
            lamps[k].add(m)
        for s in (1, -1):
            body.add(box((s * 0.55, yr + 0.035, -1.95), (0.10, 0.02, 0.06), rack, 0))
            lamps['sirenBlue'].add(box((s * 0.55, yr + 0.075, -1.95), (0.16, 0.06, 0.07), SIREN_BLUE, 0, bevel=0.01))
        body.add(mirrors(0.88, 1.24, 0.96, color=CHROME))

    return assemble('suv', spec, colorize, W, dict(radius=0.40, width=0.33, design='suv'), parts, outdir)


# ---------------------------------------------------------------- Fast: interceptor

def interceptor(outdir):
    R = 0.43
    W = (0.89, 0.361, 1.40, -1.38)
    zf, zr = 2.37, -2.36
    spec = dict(
        top=[(zf, 0.58), (2.345, 0.66), (2.30, 0.71), (2.20, 0.76), (2.0, 0.82), (1.60, 0.88), (1.40, 0.905), (1.20, 0.92), (0.80, 0.945), (0.42, 1.15),
             (0.05, 1.30), (-0.30, 1.325), (-0.60, 1.31), (-1.00, 1.22), (-1.45, 1.10), (-1.80, 1.05), (-2.12, 1.03), (-2.25, 1.01),
             (-2.33, 0.96), (zr, 0.90)],
        crown=[(zf, 0.015), (0.80, 0.025), (0.05, 0.05), (-0.60, 0.05), (-1.45, 0.03), (zr, 0.015)],
        wtop=[(zf, 0.60), (2.30, 0.74), (2.10, 0.82), (1.60, 0.86), (0.80, 0.88), (0.05, 0.70), (-0.25, 0.72), (-0.60, 0.67), (-1.45, 0.78),
              (-2.12, 0.85), (-2.25, 0.81), (zr, 0.72)],
        belt=[(zf, 0.54), (2.345, 0.62), (2.30, 0.67), (2.20, 0.72), (2.0, 0.79), (1.60, 0.86), (1.40, 0.885), (1.20, 0.89), (0.80, 0.90), (0.05, 0.915),
              (-0.60, 0.935), (-1.45, 0.975), (-2.12, 0.98), (-2.25, 0.96), (-2.33, 0.92), (zr, 0.86)],
        wbelt=[(zf, 0.62), (2.345, 0.76), (2.30, 0.84), (2.20, 0.90), (2.0, 0.93), (1.60, 0.945), (0.80, 0.925), (-1.45, 0.93), (-2.12, 0.945),
               (-2.25, 0.91), (-2.33, 0.85), (zr, 0.78)],
        sh=[(zf, 0.46), (2.30, 0.52), (2.20, 0.60), (2.0, 0.70), (1.60, 0.79), (1.0, 0.77), (-1.0, 0.78), (-2.10, 0.80), (-2.25, 0.77), (zr, 0.70)],
        wsh=[(zf, 0.70), (2.345, 0.84), (2.30, 0.93), (2.20, 0.99), (2.0, 1.03), (1.40, 1.055), (0.75, 1.00), (-0.75, 1.01), (-1.38, 1.08),
             (-2.05, 1.065), (-2.20, 1.02), (-2.30, 0.95), (zr, 0.87)],
        sill=[(zf, 0.24), (2.30, 0.22), (-2.30, 0.25), (zr, 0.27)],
        wsill=[(zf, 0.66), (2.345, 0.80), (2.30, 0.89), (2.20, 0.955), (2.0, 0.99), (1.40, 1.005), (0.75, 0.975), (-0.75, 0.975),
               (-1.38, 1.01), (-2.05, 0.99), (-2.20, 0.95), (-2.30, 0.89), (zr, 0.82)],
        bottom=[(zf, 0.17), (2.30, 0.13), (2.0, 0.12), (-2.10, 0.13), (-2.28, 0.17), (zr, 0.21)],
        arches=[(W[2], W[1], R), (W[3], W[1], R)],
        extra_stations=[-0.34, -0.40, -1.0], flare=0.035, taper=0.07, bow=0.11, cabin_bow=0.07,
    )
    SIDE_CUTS[:] = []

    def skirts(seg, z, y, deck):
        if seg == 'rocker' and all(abs(z - wz) > R for wz in (W[2], W[3])):
            return ORANGE, 1
        return None
    colorize = make_colorize(WHITE, glass_top=[(0.05, 0.80), (-1.45, -0.60)], glass_side=[(-1.0, 0.66)],
                             pillars=[(0.66, 0.81), (-0.40, -0.34)], extra=skirts)

    def parts(shell, body, lamps):
        # livery: a blade that leaves the front wheel arch, rises over the rear wheel and runs into the tail lamp
        group('band')
        body.add(band(shell, [(0.95, 0.60), (0.40, 0.615), (-0.30, 0.645), (-0.80, 0.74), (-1.10, 0.83), (-1.50, 0.875), (-2.08, 0.858)],
                      [0.02, 0.045, 0.05, 0.05, 0.05, 0.045, 0.03]))
        group('door-text')
        body.add(side_text(shell, 'POLICE', 0.05, 0.72, 0.10, BLUE))
        group('seal')
        body.add(side_seals(shell, -0.40, 0.515, 0.055))
        group('handles')
        body.add(handles(shell, [-0.52], 0.855))
        body.add(seams(shell, [[(0.92, 0.27), (0.925, 0.895)], [(-0.66, 0.27), (-0.66, 0.935)], [(-0.66, 0.275), (0.92, 0.275)]]))
        group('hood-seal')
        body.add(seal(shell, 'hood', 0, -1.22, 0.11))
        group('hood-text')
        body.add(decal(shell, 'hood', text('POLICE', 0, -2.00, 0.10), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('trunk-unit')
        body.add(decal(shell, 'trunk', text('RP-51', 0, -2.22, 0.065), BLUE, 1, 2, cuts=[('u', 0.0)]))
        # front: wide grille, big corner intakes with LED blades, swept boomerang lamps on the corners
        group('grille')
        front_rear_frame(shell, 'front', [(-0.50, 0.19), (0.50, 0.19), (0.55, 0.42), (0.32, 0.52), (-0.32, 0.52), (-0.55, 0.42)], 0.028,
                         BLACK, MESH, slats=[(0.25, 0.016), (0.31, 0.016), (0.37, 0.016), (0.43, 0.016)], body=body)
        for s in (1, -1):
            group(f'intake{s}')
            front_rear_frame(shell, 'front', [(s * 0.59, 0.18), (s * 0.88, 0.20), (s * 0.90, 0.41), (s * 0.63, 0.45)][::s], 0.022, BLACK, MESH, body=body)
            lamps['headlights'].add(decal(shell, 'front', [[(s * 0.80, 0.24), (s * 0.83, 0.245), (s * 0.84, 0.38), (s * 0.81, 0.385)][::s]], LED, 0, 5))
            group(f'head{s}')
            lamp(shell, (-s * 0.50, -0.45, -0.74), [(s * 0.36, 0.575, 2.355), (s * 0.78, 0.625, 2.285), (s * 0.96, 0.75, 2.04),
                                                    (s * 0.90, 0.79, 1.99), (s * 0.40, 0.635, 2.33)], lamps['headlights'], body, HEAD,
                 led=LED, led_edges=[0, 2])
        group('splitter')
        body.add(bend(extrude_x([(2.18, 0.12), (2.375, 0.12), (2.385, 0.132), (2.18, 0.142)], -0.80, 0.80, BLACK, 0)))
        body.add(bend(extrude_x([(2.372, 0.118), (2.388, 0.118), (2.392, 0.134), (2.376, 0.136)], -0.80, 0.80, ORANGE, 1)))
        # rear: a gloss black panel joins slim twin-bar lamps that wrap the hips, ducktail, wide diffuser
        group('rear-panel')
        body.add(decal(shell, 'rear', [[(-0.36, 0.785), (0.36, 0.785), (0.36, 0.845), (-0.36, 0.845)]], BLACK, 1, 0, thick=0.008))
        lamps['taillights'].add(decal(shell, 'rear', rect(-0.34, 0.808, 0.34, 0.822), TAIL_LED, 0, 4))
        for s in (1, -1):
            group(f'tail{s}')
            lamp(shell, (-s * 0.62, -0.05, 0.78), [(s * 0.37, 0.775, zr), (s * 0.84, 0.785, -2.29), (s * 0.99, 0.85, -2.13), (s * 0.97, 0.905, -2.14),
                                                   (s * 0.37, 0.855, zr)], lamps['taillights'], body, TAIL, housing=TAIL_DARK,
                 led=TAIL_LED, led_edges=[0, 3])
        group('diffuser')
        diff = [(-0.78, 0.21), (0.78, 0.21), (0.74, 0.42), (-0.74, 0.42)]
        body.add(decal(shell, 'rear', [diff], BLACK, 0, 1, thick=0.014))
        ring_, _ = frame(None, diff, 0.022)
        body.add(decal(shell, 'rear', ring_[1:], STEEL, 3, 6, thick=0.008))
        body.add(decal(shell, 'rear', rect(-0.06, 0.35, 0.06, 0.38), TAIL, 1, 6))
        for s in (1, -1):
            lamps['taillights'].add(decal(shell, 'rear', rect(s * 0.30 - 0.05, 0.35, s * 0.30 + 0.05, 0.38), REVERSE, 0, 6))
        fins(body, (-0.18, 0.0, 0.18), 0.27, -2.35)
        for s in (1, -1):
            body.add(exhaust(s * 0.60, 0.29, rear_z(s * 0.60, 0.29), 0.055, color='#9a958e'))
        yd = interp(spec['top'], -2.28)
        body.add(bend(extrude_x([(-2.34, yd - 0.04), (-2.22, yd - 0.03), (-2.26, yd + 0.0), (-2.335, yd - 0.003)], -0.78, 0.78, WHITE, 1)))
        yd = roof_y(0.55, -2.10)
        wing(body, -2.30, -2.03, yd + 0.14, 0.84, WHITE, plate=BLACK, struts=(0.55,), y_base=yd - 0.015)
        body.add(mirrors(0.74, 0.97, 0.91, color=WHITE))
        b, lens = lightbar(-0.25, interp(spec['top'], -0.25), half=0.56, depth=0.22, height=0.08, colors=('red', 'red'), center=0.0, foot=0.02)
        body.add(b)
        for k, m in lens.items():
            lamps[k].add(m)

    return assemble('interceptor', spec, colorize, W, dict(radius=0.37, width=0.30, design='interceptor', caliper_color='#f2701d'), parts, outdir)


# ---------------------------------------------------------------- Light SUV: our own mid-size SUV

def light_suv(outdir):
    """Generic mid-size SUV (the class seen all over the Philippines), not any one model:
    split face with slim lamps over a big lower grille, rising shoulder, kinked rear
    quarter window, black floating roof, slim bar, grille strobes, road wheels."""
    R = 0.45
    W = (0.89, 0.376, 1.40, -1.40)
    zf, zr = 2.36, -2.39
    spec = dict(
        top=[(zf, 0.90), (2.335, 0.98), (2.29, 1.03), (2.18, 1.06), (1.80, 1.10), (1.25, 1.14), (0.85, 1.40), (0.45, 1.66), (0.0, 1.71),
             (-1.0, 1.71), (-1.75, 1.69), (-2.15, 1.64), (-2.28, 1.45), (-2.35, 1.25), (zr, 1.16)],
        crown=[(zf, 0.02), (1.25, 0.03), (0.45, 0.05), (-2.15, 0.05), (-2.28, 0.03), (zr, 0.02)],
        wtop=[(zf, 0.70), (2.29, 0.82), (2.18, 0.87), (1.25, 0.90), (0.45, 0.79), (-0.5, 0.80), (-1.75, 0.76), (-2.15, 0.76), (-2.28, 0.80), (zr, 0.76)],
        belt=[(zf, 0.88), (2.335, 0.95), (2.29, 0.99), (2.18, 1.02), (1.80, 1.06), (1.25, 1.10), (0.45, 1.12), (-0.8, 1.14), (-1.55, 1.17),
              (-1.95, 1.22), (-2.15, 1.22), (-2.28, 1.18), (zr, 1.10)],
        wbelt=[(zf, 0.72), (2.335, 0.82), (2.29, 0.88), (2.18, 0.925), (1.80, 0.955), (0.0, 0.96), (-2.10, 0.955), (-2.25, 0.93), (-2.33, 0.89), (zr, 0.80)],
        sh=[(zf, 0.74), (2.18, 0.86), (1.80, 0.93), (0.0, 0.96), (-1.6, 1.00), (-2.25, 0.99), (zr, 0.92)],
        wsh=[(zf, 0.76), (2.335, 0.87), (2.29, 0.93), (2.18, 0.975), (2.0, 1.005), (1.40, 1.03), (0.2, 1.005), (-1.40, 1.035), (-2.05, 1.02),
             (-2.20, 1.0), (-2.30, 0.95), (zr, 0.84)],
        sill=[(zf, 0.44), (2.25, 0.42), (-2.30, 0.44), (zr, 0.47)],
        wsill=[(zf, 0.74), (2.335, 0.85), (2.29, 0.91), (2.18, 0.95), (2.0, 0.975), (-2.05, 0.985), (-2.20, 0.965), (-2.33, 0.91), (zr, 0.81)],
        bottom=[(zf, 0.38), (2.28, 0.30), (2.10, 0.28), (-2.20, 0.28), (-2.32, 0.32), (zr, 0.40)],
        arches=[(W[2], W[1], R), (W[3], W[1], R)],
        extra_stations=[-0.34, -0.42, -1.22, -1.30, -1.95],
        well_x=0.63, flare=0.035, taper=0.075, bow=0.085, cabin_bow=0.05, round_sh=0.7,
    )
    SIDE_CUTS[:] = []
    glass_top = [(0.45, 1.25), (-2.30, -2.15)]
    glass_side = [(-1.95, 1.08)]
    pillars = [(1.08, 1.26), (-0.42, -0.34), (-1.30, -1.22)]

    def roof_and_cladding(seg, z, y, deck):
        inside = lambda rs: any(a < z < b for a, b in rs)
        # black floating roof: everything above the belt is glass or black
        if not deck and -2.30 < z < 1.26 and seg in ('green', 'frame', 'edge', 'top'):
            if seg == 'top' and inside(glass_top):
                return GLASS, 2
            if seg == 'green' and inside(glass_side) and not inside(pillars):
                return GLASS, 2
            return BLACK, 1
        if seg == 'rocker':
            return '#2b2d30', 0
        return None
    colorize = make_colorize(WHITE, glass_top=glass_top, glass_side=glass_side, pillars=pillars, extra=roof_and_cladding)

    def parts(shell, body, lamps):
        # livery: Manila swoosh, tail lamp -> over the rear wheel -> low on the doors -> up into the headlamp
        group('band')
        body.add(band(shell, [(-2.20, 0.995), (-1.60, 0.99), (-1.30, 0.965), (-1.10, 0.935), (-0.86, 0.79), (-0.66, 0.725), (0.20, 0.70), (0.75, 0.79),
                              (1.05, 0.92), (1.45, 0.975), (1.80, 0.98), (2.02, 0.965)],
                      [0.04, 0.06, 0.065, 0.065, 0.072, 0.075, 0.075, 0.075, 0.07, 0.06, 0.05, 0.035]))
        group('door-text')
        body.add(side_text(shell, 'POLICE', 0.30, 0.86, 0.11, BLUE))
        group('door-seal')
        body.add(side_seals(shell, -0.78, 1.005, 0.07))
        group('handles')
        body.add(handles(shell, [-0.27, -1.14], 1.035))
        # arch trims: raised dark flares that follow each wheel arch down to the dark sill
        group('arch-trim')
        for (wz, wy, Ra) in spec['arches']:
            r0, r1 = Ra + 0.018, Ra + 0.058
            a0 = np.arcsin(min(1.0, (0.50 - wy) / r0))
            angs = np.linspace(a0, np.pi - a0, 15)
            mid = [(wz + (r0 + r1) / 2 * np.cos(a), wy + (r0 + r1) / 2 * np.sin(a)) for a in angs]
            body.add(both_sides(shell, strip(mid, -(r1 - r0) / 2, (r1 - r0) / 2), '#2b2d30', layer=0, shine=0, maxlen=0.05,
                                thick=0.014, base=0.006))
        body.add(seams(shell, [[(0.93, 0.47), (0.935, 1.10)], [(-0.38, 0.46), (-0.38, 1.13)], [(-1.26, 0.83), (-1.26, 1.17)],
                               [(-0.93, 0.47), (0.92, 0.47)]]))
        group('hood-seal')
        body.add(seal(shell, 'hood', 0, -1.50, 0.11))
        group('hood-text')
        body.add(decal(shell, 'hood', text('POLICE', 0, -1.98, 0.12), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        # front: slim upper grille between sharp lamps, with the red and blue strobes in it
        group('upper-grille')
        front_rear_frame(shell, 'front', [(-0.40, 0.905), (0.40, 0.905), (0.43, 0.985), (-0.43, 0.985)], 0.014, BLACK, MESH,
                         slats=[(0.93, 0.012), (0.955, 0.012)], body=body, depth=0.008)
        for s, node, col in ((1, 'sirenRed', SIREN_RED), (-1, 'sirenBlue', SIREN_BLUE)):
            body.add(decal(shell, 'front', rect(s * 0.30 - 0.06, 0.918, s * 0.30 + 0.06, 0.972), BLACK, 1, 4, thick=0.006))
            lamps[node].add(decal(shell, 'front', rect(s * 0.30 - 0.05, 0.925, s * 0.30 + 0.05, 0.965), col, 0, 7))
        for s in (1, -1):
            group(f'head{s}')
            lamp(shell, (-s * 0.6, -0.12, -0.79), [(s * 0.45, 0.915, zf - 0.005), (s * 0.86, 0.945, 2.27), (s * 1.0, 1.0, 2.12), (s * 0.97, 1.04, 2.13),
                                                   (s * 0.45, 0.99, zf - 0.005)], lamps['headlights'], body, HEAD, led=LED, led_edges=[0, 3])
        group('lower-grille')
        front_rear_frame(shell, 'front', [(-0.50, 0.41), (0.50, 0.41), (0.60, 0.62), (0.55, 0.84), (-0.55, 0.84), (-0.60, 0.62)], 0.03,
                         BLACK, MESH, slats=[(0.47, 0.018), (0.54, 0.018), (0.61, 0.018), (0.68, 0.018), (0.75, 0.018)], body=body)
        for s in (1, -1):
            group(f'pocket{s}')
            front_rear_frame(shell, 'front', [(s * 0.645, 0.44), (s * 0.79, 0.455), (s * 0.79, 0.74), (s * 0.67, 0.71)][::s], 0.018, BLACK, MESH, body=body)
            lamps['headlights'].add(decal(shell, 'front', [[(s * 0.735, 0.49), (s * 0.76, 0.495), (s * 0.76, 0.69), (s * 0.735, 0.685)][::s]], LED, 0, 5))
        body.add(bend(extrude_x([(2.10, 0.28), (2.30, 0.31), (2.37, 0.37), (2.34, 0.385), (2.10, 0.30)], -0.62, 0.62, STEEL, 3)))
        # rear: tall L-shaped wrap lamps joined by a bright garnish, recessed number panel, white bumper
        # rear (after the reference): big black-framed window with a chrome line under it, slim lamps
        # wrapping the corners and joined across the tailgate by a black bar with a light line,
        # rounded tailgate, white bumper with black corner pockets and a black lip. No badges or plate.
        group('rear-window')
        rw = [(-0.64, 1.26), (0.64, 1.26), (0.56, 1.60), (-0.56, 1.60)]
        ring_, inner_ = frame(None, rw, 0.035)
        body.add(decal(shell, 'rear', ring_, BLACK, 1, 0, maxlen=0.08))
        body.add(decal(shell, 'rear', [inner_], '#2e3d50', 2, 0, maxlen=0.08))
        body.add(decal(shell, 'rear', [[(-0.44, 1.54), (-0.32, 1.54), (-0.40, 1.31), (-0.50, 1.31)]], '#3d5068', 2, 1, maxlen=0.08))
        group('chrome-line')
        body.add(decal(shell, 'rear', [[(-0.62, 1.222), (0.62, 1.222), (0.62, 1.236), (-0.62, 1.236)]], CHROME, 3, 1, thick=0.006))
        for s in (1, -1):
            group(f'tail{s}')
            lamp(shell, (-s * 0.62, 0, 0.78), [(s * 0.40, 1.075, zr), (s * 0.92, 1.07, -2.32), (s * 1.0, 1.12, -2.20), (s * 0.95, 1.17, -2.30),
                                               (s * 0.40, 1.15, zr)], lamps['taillights'], body, TAIL, housing=TAIL_DARK, led=TAIL_LED,
                 led_edges=[0], depth=0.01, inset_by=0.01)
        group('tail-bar')
        body.add(decal(shell, 'rear', [[(-0.405, 1.09), (0.405, 1.09), (0.405, 1.135), (-0.405, 1.135)]], BLACK, 1, 0, thick=0.012))
        lamps['taillights'].add(decal(shell, 'rear', [[(-0.39, 1.107), (0.39, 1.107), (0.39, 1.117), (-0.39, 1.117)]], TAIL_LED, 0, 5))
        body.add(rear_seams(shell, [[(-0.62, 1.06), (-0.585, 0.76), (-0.50, 0.685), (0.50, 0.685), (0.585, 0.76), (0.62, 1.06)]]))
        group('recess')
        body.add(decal(shell, 'rear', text('RP-31', 0, 0.80, 0.07), BLUE, 1, 3))
        group('rear-bumper')
        body.add(decal(shell, 'rear', rect(-0.84, 0.41, 0.84, 0.48), BLACK, 1, 0, thick=0.014))
        for s in (1, -1):
            body.add(decal(shell, 'rear', [[(s * 0.70, 0.50), (s * 0.78, 0.50), (s * 0.78, 0.74), (s * 0.72, 0.74)][::s]], BLACK, 1, 0, thick=0.01))
            lamps['taillights'].add(decal(shell, 'rear', [[(s * 0.715, 0.52), (s * 0.765, 0.52), (s * 0.765, 0.58), (s * 0.715, 0.58)][::s]], TAIL, 0, 5))
        # exhaust tucked under the bumper, just peeking out
        body.add(exhaust(-0.62, 0.30, -2.31, 0.042, length=0.11))
        # roof: slim spoiler over the tailgate, slim rails, low light bar
        yt = roof_y(0.0, -2.12)
        body.add(bend(extrude_x([(-2.24, yt - 0.02), (-2.05, yt - 0.01), (-2.08, yt + 0.02), (-2.235, yt + 0.008)], -0.70, 0.70, BLACK, 1)))
        lamps['taillights'].add(bend(extrude_x([(-2.243, yt - 0.006), (-2.236, yt - 0.006), (-2.236, yt + 0.004), (-2.243, yt + 0.004)], -0.18, 0.18, TAIL_LED, 0)))
        # rear wiper resting at the bottom of the tailgate glass
        zw = rear_z(0.0, 1.30)
        body.add(box((0.0, 1.30, zw - 0.012), (0.04, 0.04, 0.03), BLACK, 1))
        body.add(box((-0.22, 1.305, zw - 0.018), (0.44, 0.012, 0.012), BLACK, 1))
        for s in (1, -1):
            rail = []
            for z in (0.30, -0.50, -1.30, -1.95):
                rail.append((s * 0.70, roof_y(s * 0.70, z) + 0.045, z))
            body.add(pipe(rail, 0.018, '#1b1c1e', 1, sides=8))
            for z in (0.30, -1.95):
                y0 = roof_y(s * 0.70, z)
                body.add(box((s * 0.70, y0 + 0.022, z), (0.045, 0.05, 0.09), '#1b1c1e', 1, bevel=0.01))
        b_, lens = lightbar(-0.05, roof_y(0.0, -0.05), half=0.52, depth=0.18, height=0.06, foot=0.015)
        body.add(b_)
        for k, m in lens.items():
            lamps[k].add(m)
        # side steps
        for s in (1, -1):
            body.add(box((s * 1.0, 0.40, 0.0), (0.12, 0.035, 1.75), BLACK, 0, bevel=0.01))
            body.add(box((s * 1.055, 0.41, 0.0), (0.012, 0.022, 1.74), STEEL, 3))
        body.add(mirrors(1.02, 1.19, 0.95))

    return assemble('light-suv', spec, colorize, W, dict(radius=0.385, width=0.30, design='light-suv'), parts, outdir)


CARS = {'patrol-sedan': patrol_sedan, 'tuner': tuner, 'light-suv': light_suv, 'suv': suv, 'interceptor': interceptor}

if __name__ == '__main__':
    outdir = sys.argv[1]
    os.makedirs(outdir, exist_ok=True)
    for c in sys.argv[2:] or CARS:
        for far in (False, True):
            LOD[0] = far
            CARS[c](outdir)
        LOD[0] = False
