"""Builds the Kamote Mode cop cars as game-ready GLBs (same format as public/models/sedan.glb).

    python3 tools/cops/build.py public/models/cops [car ...]

Cars: patrol-sedan (Alerts 1 and 2), highway-sedan (Alerts 3 and 4), light-suv (the rammer at
Alert 3), heavy-suv (the rammer at Alert 4, most chasers at 5), and three with bodies of their
own: patrol-hatch (Alert 2, hatch.py), ram-pickup (a chaser at Alert 5, pickup.py) and
armored-truck (the rammer at Alert 5, truck.py). Two bodies besides those: the Highway Sedan is the Patrol
Sedan's with its own nose, push bumper and lights, the Heavy SUV the Light SUV's with a ram
bumper, a spare wheel and bigger tires. Each is written twice: <car>.glb (full detail) and
<car>-far.glb (the version for cops far away). Every name, seal and number on the cars is
fictional. No logos. See tools/cops/README.md.

The cars are designed at the sizes below and written at SCALE of them, so they sit with the
traffic and the player's cars (src/car/cops.ts scales their specs the same way).
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geom  # noqa: E402
from geom import (ball, make_deform, make_sculpt, snap, station, _ray_hits, swoosh, Mesh, box, corner_polys, decal, disc, extrude_x, group, interp, loft, orient,  # noqa: E402
                  prism, rect, ring, strip, text, tube_path, wheel_wells)
from glbio import auto_smooth, hex_lin, write_glb  # noqa: E402
from wheels import make_wheel  # noqa: E402
import hatch  # noqa: E402
import pickup  # noqa: E402
import truck  # noqa: E402

# Written at this share of the designed size (the cars looked too big next to the traffic).
SCALE = 0.95

# How much coarser than drawn the livery is cut (it's laid back on the body afterwards, geom.snap).
DETAIL = 3.0

# Fleet colors (sRGB hex)
WHITE = '#f2f3f1'
BLUE = '#1c3c9e'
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
REVERSE_LENS = '#aab1bb'
SIREN_RED = '#e3242b'
SIREN_BLUE = '#1f5bff'
CHROME = '#c6cad0'
STEEL = '#9aa0a8'

BEZEL = '#1a1d24'  # lamp housings and the trim that ties them to the grille
PLATE = '#e8e8e2'  # number plates, as on the player's cars (tools/cars/plates.py)
SMOKE = '#1b1216'  # tail lamp borders
CLAD = '#1f2226'   # side skirts and cladding
CHARCOAL = '#2c2f34'  # the steel bumpers
GRILLE = '#b4bac2'    # the Highway Sedan's bright grille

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


def band(target, points, widths):
    """Two blue stripes with a white gap, along smooth control points, tapering with `widths`."""
    m = Mesh()
    m.add(both_sides(target, swoosh(points, [w * 1.12 for w in widths]), BLUE, layer=0, maxlen=0.04, base=0.015))
    m.add(both_sides(target, swoosh(points, [w * 0.20 for w in widths]), WHITE, layer=2, maxlen=0.04, base=0.015))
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
    m.add(decal(target, view, ring(u, v, r * 0.74, r, 16), BLUE, 1, layer + 2, cuts=cuts, maxlen=0.08))
    m.add(decal(target, view, disc(u, v, r * 0.76, 16), WHITE, 1, layer + 1, cuts=cuts, maxlen=0.08))
    k = r * 0.42
    shield = [[(u - k, v + k * 0.9), (u + k, v + k * 0.9), (u + k, v - k * 0.1), (u, v - k * 1.05), (u - k, v - k * 0.1)]]
    m.add(decal(target, view, shield, BLUE, 1, layer + 4, cuts=cuts, maxlen=0.04))
    m.add(decal(target, view, rect(u - k, v + k * 0.35, u + k, v + k * 0.9), RED_TEXT, 1, layer + 6, cuts=cuts, maxlen=0.04))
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


SEAM = '#5b6069'


def rear_seams(target, lines, w=0.006):
    """Shut lines on the rear face (trunk lid), polylines in rear-view (u, v)."""
    if LOD[0]:
        return Mesh()
    group('seams')
    m = Mesh()
    for line in lines:
        m.add(decal(target, 'rear', strip(line, -w / 2, w / 2), SEAM, 0, 7, maxlen=0.2))
    return m


def seams(target, lines, w=0.008):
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


def far_glass(side, pillars):
    """make_colorize's side glass: only for the far version, up close it's side_windows' work."""
    return dict(glass_side=side, pillars=pillars) if LOD[0] else dict(glass_side=[], pillars=[])


def side_windows(target, body, spec, front, rear, pillars, gap=0.028, width=0.02):
    """The side glass as one shape set into the doors: a black frame between the belt line and the
    roof, following the windshield pillar in front and slanting with the rear pillar behind, with
    the glass inside it, parted by the pillars. `rear`: where the frame ends at the belt and at the
    roof (z), so it stays inside the door's shut line and clear of the rear glass."""
    if LOD[0]:
        return  # far away the glass is only colored onto the body (far_glass)
    group('windows')
    z_low, z_high = rear

    def heights(z):
        pts, labels = station(spec, z)
        lo, hi = labels.index('green'), len(labels) - 1 - labels[::-1].index('green')
        return pts[lo][1], pts[hi + 1][1]

    def shape(pad, a, b):
        """Quads of the opening moved in by `pad`, from z = a (back) to b (front)."""
        back, top_back = z_low + pad * 1.2, z_high + pad * 0.6
        a = max(a, back)
        zs = sorted({a, b, *[z for z in np.linspace(a, b, 9)], *([b - k for k in (0.20, 0.15, 0.10, 0.07, 0.045, 0.02)] if b > 0.8 else []), *[z for z in (top_back,) if a < z < b]})
        cols = []
        for z in zs:
            belt, roof = heights(z)
            lo, hi = belt + gap * 0.5 + pad, roof - gap - pad
            if z < top_back:  # the slanted back edge, from a short upright at the belt
                foot = heights(back)[0] + gap * 0.5 + pad + 0.05
                head = heights(top_back)[1] - gap - pad
                hi = min(hi, foot + (head - foot) * (z - back) / (top_back - back))
            if hi - lo > 0.012:
                cols.append((z, lo, hi))
        return [[(p[0], p[1]), (q[0], q[1]), (q[0], q[2]), (p[0], p[2])] for p, q in zip(cols, cols[1:])]

    body.add(both_sides(target, shape(0.0, z_low, front), BLACK, 0, 1, maxlen=0.2, base=0.005))
    edges = [z_low, *[z for p in sorted(pillars) for z in p], front - width * 1.5]
    for a, b in zip(edges[::2], edges[1::2]):
        body.add(both_sides(target, shape(width, a, b), GLASS, 1, 2, maxlen=0.2, base=0.010))


def wheel_set(pos, radius, width, design):
    """Four wheel nodes (the right ones mirrored)."""
    x, y, zf, zr = pos
    w, _ = make_wheel(radius, width, design, lod=LOD[0])
    return {name: ((s * x, y, z), w if s > 0 else mirror_x(w)) for name, (s, z) in {'wheelFL': (1, zf), 'wheelFR': (-1, zf), 'wheelRL': (1, zr), 'wheelRR': (-1, zr)}.items()}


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


def all_blue(bar, lens):
    """A light bar with both halves blue and a flat black middle. The game smokes the lenses
    (`LAMPS.smoked`), so the whole bar is black until it flashes."""
    lens['sirenRed'].c[:] = hex_lin(SIREN_BLUE)
    middle = np.abs(bar.c - hex_lin(CHROME)).max(1) < 1e-3
    bar.c[middle], bar.s[middle] = hex_lin(BLACK), 0


def window_strobes(shell, body, lamps, view, v0, v1, half):
    """A black bar inside the rear window with two blue strobes a side (the all blue cars)."""
    group('window-strobes')
    body.add(decal(shell, view, rect(-half, v0, half, v1), '#08090a', 0, 4, maxlen=0.08))
    e = (v1 - v0) * 0.2
    for s, node in ((1, 'sirenRed'), (-1, 'sirenBlue')):
        for a, b in ((0.22, 0.48), (0.62, 0.88)):  # u runs to the viewer's right, so the car's left is at -u
            u0, u1 = sorted((-s * a * half, -s * b * half))
            lamps[node].add(decal(shell, view, rect(u0, v0 + e, u1, v1 - e), SIREN_BLUE, 0, 6, maxlen=0.08))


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
    zs |= set(np.arange(zr, zf, 0.45 if lod else 0.21))
    for k in ((0.04, 0.12, 0.26) if lod else (0.015, 0.045, 0.09, 0.15, 0.23)):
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
        gap = 0.03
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


# Pieces that are meant to lie over others: shut lines, trims, skirts, arch lips, the plate recess and dark panels.
LAID_OVER = ('window-strobes', 'seams', 'trim', 'skirt', 'skirt-line', 'arch-lip', 'plate', 'rear-panel', 'tailgate', 'windows')


def assemble(name, spec, colorize, wheel_pos, wheel_kw, parts_fn, outdir):
    geom.DECALS.clear()
    spec['lod'] = LOD[0]
    geom.LOD_K[0] = 4.0 if LOD[0] else DETAIL
    if LOD[0]:
        name = name + '-far'
    spec['stations'] = stations_for(spec)
    spec['_deform'] = make_deform(spec)
    shell, rings, zs = loft(spec, colorize)
    if spec.get('open'):  # a body cut open (the pickup's bed)
        shell = spec['open'](shell)
    CUR.clear()
    CUR.update(shell=shell, deform=spec['_deform'], spec=spec)
    body = Mesh().add(shell)
    body.add(bend(wheel_wells(spec, spec.get('well_x', 0.64), '#07080a')))
    lamps = {'headlights': Mesh(), 'taillights': Mesh(), 'reverselights': Mesh(), 'sirenRed': Mesh(), 'sirenBlue': Mesh(), 'runninglights': Mesh()}
    CUR['reverse'] = lamps['reverselights']
    parts_fn(shell, body, lamps)
    if spec.get('sculpt'):
        f = make_sculpt(spec)
        shaped = Mesh(f(shell.t), shell.c, shell.s)
        snap(body, f, shaped)
        for m in lamps.values():
            snap(m, f, shaped)
        for m in (body, *lamps.values()):
            m.t[..., 1] -= spec.get('drop', 0.0)
    wh = wheel_set(wheel_pos, **wheel_kw)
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
    # Drawn as it sits at rest in the game: the springs give by SAG under the weight (like tools/cars/build.py).
    sag = np.array([0, spec.get('sag', 0.0818), 0])
    wheel_names = set(wh)
    parts = {k: (v[0] * SCALE + (0 if k in wheel_names else sag),) + tuple(v[1:]) for k, v in parts.items()}
    tree = [(n, None if t is None else tuple(np.asarray(t, float) * SCALE + sag), kids) for n, t, kids in tree]
    path = os.path.join(outdir, f'{name}.glb')
    size = write_glb(path, parts, tree)
    total = sum(len(v[0]) for v in parts.values())
    print(f'{name}: {total} tris (body {len(body)}, lamps {sum(len(m) for m in lamps.values())}, '
          f'wheels {sum(len(m) for _, m in wh.values())}), {size / 1024:.0f} KB, {len(zs)} stations')
    if not LOD[0]:
        check_overlaps(name, allow=tuple(spec.get('overlap_ok', ())) + LAID_OVER)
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


def framed(target, view, uv, body, color, border):
    """Raised border round a lamp with a dark floor inside, so the lens sits back in it."""
    for b in (border, border * 0.6, border * 0.3):
        try:
            outer = inset(uv, -b)
            ring_ = [[outer[i], outer[(i + 1) % len(uv)], uv[(i + 1) % len(uv)], uv[i]] for i in range(len(uv))]
            m = decal(target, view, ring_, color, 1, 0, maxlen=0.05, thick=0.016)
            break
        except ValueError:
            m = Mesh()
    body.add(m)
    body.add(decal(target, view, [uv], '#0c0e11', 0, 0, maxlen=0.05))


def lamp_axes(outline3d, uv3):
    """(inner point, unit vector outward, unit vector up, length, height) of a lamp in its view's plane."""
    x = np.abs(np.asarray(outline3d, float)[:, 0])
    Q = np.asarray(uv3, float)
    inner, outer = Q[x < x.min() + 0.06].mean(0), Q[x > x.max() - 0.09].mean(0)
    e = outer - inner
    L = np.linalg.norm(e)
    e = e / L
    up = np.array([-e[1], e[0]])
    if up[1] < 0:
        up = -up
    h = (Q - inner) @ up
    return inner, e, up, L, h


def headlamp(target, d, outline3d, glow, body, border=0.018):
    """Narrow lamp set back in a charcoal housing: smoked lens, a light blade along the bottom, two projectors."""
    view, polys = corner_polys(d, [outline3d])
    uv = hull(polys[0])
    framed(target, view, uv, body, BEZEL, border)
    lens = [np.array(p) for p in inset(uv, 0.006)]
    body.add(decal(target, view, [lens], '#39414d', 2, 1, maxlen=0.05))
    inner, e, up, L, h = lamp_axes(outline3d, polys[0])
    lo, hi = h.min(), h.max()
    H = hi - lo
    blade = _clip_half(lens, inner + up * (lo + 0.36 * H), -up)
    if len(blade) >= 3:
        glow.add(decal(target, view, [blade], LED, 0, 3, maxlen=0.05))
    for t0, t1 in ((0.30, 0.46), (0.54, 0.72)):
        q = _clip_half(lens, inner + up * (lo + 0.46 * H), up)
        q = _clip_half(q, inner + e * t0 * L, e) if len(q) >= 3 else q
        q = _clip_half(q, inner + e * t1 * L, -e) if len(q) >= 3 else q
        if len(q) >= 3:
            glow.add(decal(target, view, [q], HEAD, 0, 3, maxlen=0.05))


def taillamp(target, d, outline3d, glow, body, border=0.02, reverse=0.30):
    """Smoked border, red lens with two light lines, and the reverse light flush in the lens's inner lower corner."""
    view, polys = corner_polys(d, [outline3d])
    uv = hull(polys[0])
    framed(target, view, uv, body, SMOKE, border)
    lens = [np.array(p) for p in inset(uv, 0.006)]
    inner, e, up, L, h = lamp_axes(outline3d, polys[0])
    lo, hi = h.min(), h.max()
    H = hi - lo
    cut, mid = inner + e * reverse * L, inner + up * (lo + 0.50 * H)
    outer_, inner_ = _clip_half(lens, cut, e), _clip_half(lens, cut, -e)
    top_, low_ = _clip_half(inner_, mid, up), _clip_half(inner_, mid, -up)
    for q in (outer_, top_):
        if len(q) >= 3:
            glow.add(decal(target, view, [q], TAIL, 0, 1, maxlen=0.05))
    if len(low_) >= 3:
        # the unlit lens is part of the body; the lit one lies over it and only shows while backing up
        body.add(decal(target, view, [inset(low_, 0.003)], REVERSE_LENS, 2, 1, maxlen=0.05))
        CUR['reverse'].add(decal(target, view, [inset(low_, 0.003)], '#ffffff', 0, 2, maxlen=0.05))
    for a, b in ((0.10, 0.24), (0.70, 0.84)):
        q = _clip_half(outer_ if a < 0.5 else lens, inner + up * (lo + a * H), up)
        q = _clip_half(q, inner + up * (lo + b * H), -up) if len(q) >= 3 else q
        if len(q) >= 3:
            glow.add(decal(target, view, [q], TAIL_LED, 0, 2, maxlen=0.05))


def trim(target, body, quads, color=BEZEL, view='front', thick=0.008):
    group('trim')
    for q in quads:
        body.add(decal(target, view, [q], color, 1, 1, maxlen=0.06, thick=thick))


def plate_recess(target, body, y0, number, half=0.27, h=0.115):
    """The number plate in the rear bumper: the car's own unit number, dark on white, in a dark recess with a raised frame."""
    group('plate')
    o = [(-half, y0), (half, y0), (half, y0 + h), (-half, y0 + h)]
    ring_, inner_ = frame(None, o, 0.016)
    body.add(decal(target, 'rear', ring_, BEZEL, 1, 1, maxlen=0.1, thick=0.014))
    body.add(decal(target, 'rear', [inner_], '#0c0e11', 0, 1, maxlen=0.1))
    body.add(decal(target, 'rear', [inset(inner_, 0.005)], PLATE, 0, 2, maxlen=0.1, thick=0.01))
    if not LOD[0]:  # too small to read from far away
        body.add(decal(target, 'rear', text(number, 0, y0 + h / 2 - 0.026, 0.052), '#14161a', 0, 3, maxlen=0.1, base=0.02))


def skirts_on(target, body, spec, y0, y1, color=CLAD, thick=0.02):
    """Thin cladding along the bottom of the doors, between the arches."""
    group('skirt')
    (zf, _, R), (zr, _, _) = spec['arches']
    a, b = zr + R + 0.05, zf - R - 0.05
    body.add(both_sides(target, [[(a, y0), (b, y0), (b - 0.03, y1), (a + 0.03, y1)]], color, 0, 0, maxlen=0.1, thick=thick, base=0.004))


def arch_lips(target, body, spec, color, ymin, r0=0.018, r1=0.048, thick=0.016):
    """A raised lip round each wheel arch."""
    if LOD[0]:
        return
    group('arch-lip')
    for wz, wy, Ra in spec['arches']:
        rm = Ra + (r0 + r1) / 2
        a0 = np.arcsin(np.clip((ymin - wy) / rm, -0.9, 0.9))
        angs = np.linspace(a0, np.pi - a0, 9 if LOD[0] else 15)
        pts = [(wz + rm * np.cos(a), wy + rm * np.sin(a)) for a in angs]
        body.add(both_sides(target, strip(pts, -(r1 - r0) / 2, (r1 - r0) / 2), color, 0, 1 if color == WHITE else 0, maxlen=0.06, thick=thick, base=0.003))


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


# ---------------------------------------------------------------- the sedans

def highway_kit(shell, body, lamps, number):
    """What makes the Highway Sedan: a bright steel grille with the strobes in it, light blades
    under the headlamps, hood vents, a push bumper round the number plate, a spotlight on the
    left pillar, a trunk antenna and a rear guard."""
    far = LOD[0]
    group('face-grille')
    front_rear_frame(shell, 'front', [(-0.345, 0.565), (0.345, 0.565), (0.345, 0.722), (-0.345, 0.722)], 0.020, GRILLE, '#0a0b0c',
                     slats=[(0.604, 0.013), (0.640, 0.013), (0.676, 0.013)], slat_color=GRILLE, body=body, depth=0.016)
    for s, node in ((1, 'sirenRed'), (-1, 'sirenBlue')):
        body.add(decal(shell, 'front', rect(s * 0.215 - 0.075, 0.618, s * 0.215 + 0.075, 0.668), BLACK, 1, 6, thick=0.010))
        lamps[node].add(decal(shell, 'front', rect(s * 0.215 - 0.062, 0.627, s * 0.215 + 0.062, 0.659), SIREN_BLUE, 0, 11))
    if not far:
        for s in (1, -1):  # light blades: under each headlamp and down the corner
            for q in ([(0.47, 0.618), (0.80, 0.655), (0.80, 0.672), (0.47, 0.636)], [(0.785, 0.555), (0.805, 0.555), (0.80, 0.672), (0.778, 0.672)]):
                blade = [[(s * x, y) for x, y in q][::s]]
                body.add(decal(shell, 'front', blade, BLACK, 1, 1, maxlen=0.05, thick=0.006))
                lamps['runninglights'].add(decal(shell, 'front', blade, LED, 0, 4, maxlen=0.05, base=0.010))
        group('hood-vents')
        for s in (1, -1):
            edge, inner = frame(None, [(s * 0.50, -1.62), (s * 0.66, -1.58), (s * 0.63, -1.24), (s * 0.53, -1.22)][::s], 0.014)
            body.add(decal(shell, 'hood', [inner], '#08090a', 0, 1, maxlen=0.08))
            body.add(decal(shell, 'hood', edge, '#5b6168', 1, 1, maxlen=0.08, thick=0.010))
            for t in (0.2, 0.4, 0.6, 0.8):
                v = -1.60 + 0.36 * t
                fin = [(s * 0.525, v - 0.014), (s * 0.635, v - 0.005), (s * 0.632, v + 0.016), (s * 0.525, v + 0.007)]
                body.add(decal(shell, 'hood', [fin[::s]], '#5b6168', 1, 2, maxlen=0.08, thick=0.008))
    group('push-bumper')
    # Push bumper: two thick uprights beside the grille, two crossbars, the plate between them.
    x0 = 0.395
    zt = max(front_z(x, y) for x in (0, 0.2, x0) for y in (0.30, 0.45, 0.60, 0.72)) + 0.05
    upright = [(zt - 0.03, 0.262), (zt + 0.035, 0.262), (zt + 0.072, 0.31), (zt + 0.078, 0.56), (zt + 0.040, 0.775), (zt + 0.005, 0.800), (zt - 0.035, 0.785)]
    pad = [(zt + 0.066, 0.325), (zt + 0.090, 0.325), (zt + 0.095, 0.56), (zt + 0.060, 0.755), (zt + 0.036, 0.755), (zt + 0.070, 0.56)]
    for s in (1, -1):
        body.add(extrude_x(upright, s * x0 - 0.042, s * x0 + 0.042, CHARCOAL, 0))
        if not far:
            body.add(extrude_x(pad, s * x0 - 0.024, s * x0 + 0.024, CHARCOAL, 0))
            for y in (0.34, 0.50):
                z = front_z(s * x0, y)
                body.add(box((s * x0, y, (z + zt) / 2 - 0.01), (0.05, 0.06, max(0.05, zt - z + 0.05)), BLACK, 0))
    for y in (0.325, 0.530):
        body.add(tube_path([(-x0, y, zt + 0.030), (x0, y, zt + 0.030)], 0.034, 6 if far else 12, CHARCOAL, 0))
    body.add(box((0, 0.4275, zt + 0.020), (0.46, 0.128, 0.016), '#0b0c0d', 0))
    plate = box((0, 0.4275, zt + 0.031), (0.43, 0.105, 0.010), PLATE, 0)
    body.add(plate)
    if not far:
        body.add(decal(plate, 'front', text(number, 0, 0.4275 - 0.031, 0.062), '#14161a', 0, 1, maxlen=0.1))
        lamp = np.array([0.90, 1.10, 1.00])
        body.add(pipe([tuple(lamp + (-0.10, -0.06, -0.04)), tuple(lamp)], 0.014, CHROME, 3, sides=6))
        body.add(prism(tuple(lamp + (0, 0, -0.05)), tuple(lamp + (0, 0, 0.06)), 0.062, 14, BLACK, 1))
        body.add(prism(tuple(lamp + (0, 0, 0.06)), tuple(lamp + (0, 0, 0.066)), 0.05, 14, HEAD, 2))
        x, z = -0.35, -1.75
        y = roof_y(x, z)
        body.add(prism((x, y - 0.01, z), (x, y + 0.03, z), 0.02, 8, BLACK, 0))
        body.add(pipe([(x, y, z), (x, y + 0.46, z - 0.10)], 0.0065, BLACK, 0, sides=6))
    z = rear_z(0, 0.5) - 0.065
    if not far:
        for s in (1, -1):
            body.add(pipe([(s * 0.50, 0.40, z + 0.06), (s * 0.50, 0.40, z)], 0.02, CHARCOAL, 0, sides=8))
    body.add(pipe([(-0.92, 0.40, z + 0.22), (-0.74, 0.40, z + 0.03), (0.74, 0.40, z + 0.03), (0.92, 0.40, z + 0.22)], 0.028, CHARCOAL, 1, sides=8))


def sedan(outdir, highway=False):
    number = 'CTP-11' if highway else 'CTP-01'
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
        wsill=[(zf, 0.70), (2.215, 0.82), (2.17, 0.89), (2.08, 0.935), (1.85, 0.955), (-2.0, 0.965), (-2.12, 0.95), (-2.18, 0.91), (zr, 0.82)],
        bottom=[(zf, 0.25), (2.17, 0.21), (2.0, 0.20), (-2.0, 0.20), (-2.17, 0.23), (zr, 0.27)],
        arches=[(W[2], W[1], R), (W[3], W[1], R)],
        overlap_ok=('face-grille', 'push-bumper') if highway else (),
        extra_stations=[-0.30, -0.38], flare=0.035, taper=0.07, bow=0.10,
        sculpt=dict(belt=0.97, roof=1.48, arch=0.76, sill=0.26, hollow_y=0.60, low=0.03, cab=0.075, cowl=1.05, nose_y=0.46, tail_y=0.66, hollow=0.07, tuck=0.07, swell=0.03, corner=0.17, corner_r=0.13, nose=0.09, tail=0.07),
    )
    SIDE_CUTS[:] = []
    colorize = make_colorize(WHITE, glass_top=[(0.25, 1.05), (-1.55, -0.95)], **far_glass([(-1.10, 0.90)], [(0.90, 1.06), (-0.38, -0.30)]))

    def parts(shell, body, lamps):
        # livery: the band leaves the tail lamp over the rear wheel, dips low along the doors and
        # sweeps up the front fender into the headlamp (Manila style), so it never just stops
        group('band')
        body.add(band(shell, [(-1.95, 0.885), (-1.50, 0.885), (-1.20, 0.87), (-1.00, 0.70), (-0.80, 0.60), (-0.30, 0.575), (0.30, 0.59),
                              (0.80, 0.70), (1.10, 0.80), (1.45, 0.835), (1.75, 0.835), (1.89, 0.820)],
                      [0.05, 0.065, 0.07, 0.075, 0.075, 0.075, 0.075, 0.07, 0.058, 0.045, 0.038, 0.03]))
        group('door-text')
        body.add(side_text(shell, 'POLICE', 0.315, 0.765, 0.12, RED_TEXT))
        group('door-seal')
        body.add(side_seals(shell, -0.66, 0.825, 0.085))
        group('handles')
        body.add(handles(shell, [-0.21, -0.96], 0.885))
        body.add(seams(shell, [[(0.97, 0.52), (0.975, 0.935)], [(-0.34, 0.33), (-0.34, 0.965)], [(-1.04, 0.60), (-1.075, 0.80), (-1.092, 0.99)],
                               [(-0.95, 0.335), (0.95, 0.335)]]))
        side_windows(shell, body, spec, 0.98, (-1.10, -0.86), [(-0.375, -0.305)])
        group('hood-seal')
        body.add(seal(shell, 'hood', 0, -1.30, 0.12))
        group('hood-text')
        body.add(decal(shell, 'hood', text('POLICE', 0, -1.77, 0.13), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('hood-unit')
        body.add(decal(shell, 'hood', text(number, 0, -1.95, 0.085), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('trunk-unit')
        body.add(decal(shell, 'trunk', text(number, 0, -2.10, 0.07), RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        # front
        group('upper-grille')
        if not highway:
            front_rear_frame(shell, 'front', [(-0.37, 0.66), (0.37, 0.66), (0.41, 0.715), (-0.41, 0.715)], 0.012, BLACK, MESH, body=body, depth=0.008)
        group('lower-grille')
        front_rear_frame(shell, 'front', [(-0.56, 0.28), (0.56, 0.28), (0.64, 0.42), (0.52, 0.585), (-0.52, 0.585), (-0.64, 0.42)], 0.03,
                         BLACK, MESH, slats=[(0.335, 0.022), (0.40, 0.022), (0.465, 0.022), (0.53, 0.022)], body=body)
        for s in (1, -1):
            group(f'intake{s}')
            front_rear_frame(shell, 'front', [(s * 0.68, 0.30), (s * 0.81, 0.31), (s * 0.80, 0.52), (s * 0.69, 0.47)][::s], 0.018, BLACK, MESH, body=body)
            group(f'head{s}')
            headlamp(shell, (-s * 0.62, -0.10, -0.78), [(s * 0.46, 0.655, zf), (s * 0.84, 0.712, 2.15), (s * 0.95, 0.785, 1.97), (s * 0.91, 0.80, 2.02),
                                                        (s * 0.46, 0.708, zf)], lamps['headlights'], body)
            trim(shell, body, [[(s * 0.385, 0.672), (s * 0.45, 0.672), (s * 0.45, 0.692), (s * 0.385, 0.692)][::s]])
        skirts_on(shell, body, spec, 0.30, 0.375)
        arch_lips(shell, body, spec, WHITE, 0.36, r1=0.042)
        plate_recess(shell, body, 0.475, number)
        group('lip')
        body.add(bend(extrude_x([(2.13, 0.205), (2.245, 0.205), (2.255, 0.22), (2.13, 0.225)], -0.78, 0.78, BLACK, 0)))
        # rear
        for s in (1, -1):
            group(f'tail{s}')
            taillamp(shell, (-s * 0.62, -0.05, 0.78), [(s * 0.44, 0.80, zr), (s * 0.86, 0.80, -2.15), (s * 0.97, 0.86, -2.03), (s * 0.96, 0.93, -2.04),
                                                       (s * 0.44, 0.915, zr)], lamps['taillights'], body)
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
        if highway:
            all_blue(b, lens)
        body.add(b)
        for k, m in lens.items():
            lamps[k].add(m)
        if highway:
            highway_kit(shell, body, lamps, number)
            window_strobes(shell, body, lamps, 'trunk', -1.50, -1.42, 0.46)

    return assemble('highway-sedan' if highway else 'patrol-sedan', spec, colorize, W, dict(radius=0.349, width=0.27, design='highway' if highway else 'sedan'), parts, outdir)


# ---------------------------------------------------------------- the SUVs: our own mid-size SUV

def heavy_kit(shell, body, lamps, number):
    """What makes the Heavy SUV: a ram bumper with angled wings, its lamps and strobes, a hoop and
    a winch, a step bumper at the back and the spare wheel on the tailgate."""
    far = LOD[0]
    zn = max(front_z(x, y) for x in (0, 0.25) for y in (0.49, 0.68, 0.92))
    lo, hi, half = 0.40, 0.70, 0.86
    x0, x1, back = half * 0.72, half * 1.16, 0.30
    body.add(extrude_x([(zn - 0.06, lo), (zn + 0.06, lo), (zn + 0.135, lo + 0.07), (zn + 0.135, hi - 0.05), (zn + 0.10, hi), (zn - 0.06, hi)], -x0, x0, CHARCOAL, 1))
    for s in (1, -1):
        def at(x, z, y):
            return np.array([s * x, y, z])
        face = [at(x0, zn + 0.135, lo + 0.07), at(x1, zn + 0.135 - back, lo + 0.10), at(x1, zn + 0.135 - back, hi - 0.05), at(x0, zn + 0.135, hi - 0.05)]
        top = [at(x0, zn + 0.10, hi), at(x1, zn + 0.10 - back, hi - 0.01), at(x1 - 0.05, zn - 0.06 - back, hi - 0.01), at(x0, zn - 0.06, hi)]
        low = [at(x0, zn + 0.06, lo), at(x1, zn + 0.06 - back, lo + 0.05), at(x1 - 0.05, zn - 0.06 - back, lo + 0.05), at(x0, zn - 0.06, lo)]
        quads = [face, [face[3], face[2], top[1], top[0]], top, [low[0], low[1], face[1], face[0]], low, [face[1], low[1], top[1], face[2]],
                 [low[1], low[2], top[2], top[1]], [low[0], face[0], face[3], top[0]], [low[0], top[0], top[3], low[3]]]
        tris = np.array([t for a, b, c, d in quads for t in ([a, b, c], [a, c, d])], float)
        tris = orient(tris, tris.mean(1) - tris.mean((0, 1)))
        body.add(Mesh(tris, np.tile(hex_lin(CHARCOAL), (len(tris), 1)), np.full(len(tris), 1)))
        xl, yl = half * 0.56, (lo + hi) / 2 + 0.01
        body.add(box((s * xl, yl, zn + 0.135), (0.17, 0.085, 0.02), BLACK, 0))
        lamps['runninglights'].add(box((s * xl, yl, zn + 0.147), (0.14, 0.055, 0.008), LED, 0))
        if not far:
            for y in (lo + 0.05, hi - 0.06):
                body.add(pipe([(s * 0.4, y, zn - 0.12), (s * 0.4, y, zn)], 0.03, CHARCOAL, 0, sides=8))
    z, y = zn + 0.075, 1.10
    body.add(pipe([(-0.46, hi - 0.02, z), (-0.42, y - 0.10, z - 0.015), (-0.33, y, z - 0.03), (0.33, y, z - 0.03), (0.42, y - 0.10, z - 0.015), (0.46, hi - 0.02, z)], 0.037, CHARCOAL, 1, sides=8))
    for s, node in ((1, 'sirenRed'), (-1, 'sirenBlue')):
        body.add(box((s * 0.13, (lo + hi) / 2 + 0.01, zn + 0.14), (0.15, 0.052, 0.04), BLACK, 0, bevel=0.008))
        lamps[node].add(box((s * 0.13, (lo + hi) / 2 + 0.01, zn + 0.16), (0.125, 0.034, 0.015), SIREN_BLUE, 0))
    body.add(box((0, hi + 0.03, zn + 0.06), (0.40, 0.09, 0.13), CHARCOAL, 0, bevel=0.02))
    body.add(prism((-0.15, hi + 0.05, zn + 0.09), (0.15, hi + 0.05, zn + 0.09), 0.05, 6 if far else 12, '#34383d', 3))
    # Behind: a step bumper with two hooks, and the spare.
    z = rear_z(0, 0.5)
    body.add(extrude_x([(z + 0.05, 0.36), (z - 0.13, 0.38), (z - 0.15, 0.43), (z - 0.13, 0.485), (z + 0.05, 0.485)], -0.84, 0.84, CHARCOAL, 1))
    if not far:
        body.add(extrude_x([(z - 0.12, 0.486), (z - 0.02, 0.486), (z - 0.02, 0.494), (z - 0.12, 0.494)], -0.6, 0.6, '#34383d', 3))
        for s in (1, -1):
            body.add(box((s * 0.36, 0.415, z - 0.15), (0.07, 0.06, 0.06), RED_TEXT, 1, bevel=0.01))
    z, y, n = rear_z(0, 0.92), 1.05, 12 if far else 16
    body.add(box((0, y, z), (0.22, 0.22, 0.10), BLACK, 0))
    body.add(prism((0, y, z - 0.04), (0, y, z - 0.20), 0.31, n, '#17181a', 0))
    body.add(prism((0, y, z - 0.06), (0, y, z - 0.18), 0.33, n, '#17181a', 0))
    cover = prism((0, y, z - 0.16), (0, y, z - 0.215), 0.26, n, WHITE, 1)
    body.add(cover)
    if not far:
        body.add(decal(cover, 'rear', text(number, 0, y - 0.034, 0.068), RED_TEXT, 1, 0))


def suv(outdir, heavy=False):
    """Generic mid-size SUV (the class seen all over the Philippines), not any one model:
    split face with slim lamps over a big lower grille, rising shoulder, kinked rear
    quarter window, black floating roof, slim bar, grille strobes, road wheels. `heavy`: the
    ram bumper and the rest of `heavy_kit`, bigger tires, and no roof rails or spoiler."""
    number = 'CTP-41' if heavy else 'CTP-31'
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
        well_x=0.63, flare=0.04, taper=0.075, bow=0.085, cabin_bow=0.05, round_sh=0.7,
        sculpt=dict(belt=1.13, roof=1.71, arch=0.84, sill=0.38, hollow_y=0.68, low=0.015, cab=0.03, cowl=1.25, nose_y=0.62, tail_y=0.80, hollow=0.075, tuck=0.07, swell=0.045, nose=0.07, corner=0.15, corner_r=0.12, hood=0.04, tail=0.06), sag=0.0876,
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
                              (1.05, 0.92), (1.45, 0.975), (1.80, 0.98), (1.97, 0.97)],
                      [0.04, 0.06, 0.065, 0.065, 0.072, 0.075, 0.075, 0.075, 0.07, 0.06, 0.05, 0.035]))
        group('door-text')
        body.add(side_text(shell, 'POLICE', 0.275, 0.895, 0.13, RED_TEXT))
        group('door-seal')
        body.add(side_seals(shell, -0.74, 0.96, 0.09))
        group('handles')
        body.add(handles(shell, [-0.27, -1.14], 1.05))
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
        for s, node, col in ((1, 'sirenRed', SIREN_BLUE if heavy else SIREN_RED), (-1, 'sirenBlue', SIREN_BLUE)):
            body.add(decal(shell, 'front', rect(s * 0.30 - 0.06, 0.918, s * 0.30 + 0.06, 0.972), BLACK, 1, 4, thick=0.006))
            lamps[node].add(decal(shell, 'front', rect(s * 0.30 - 0.05, 0.925, s * 0.30 + 0.05, 0.965), col, 0, 7))
        for s in (1, -1):
            group(f'head{s}')
            headlamp(shell, (-s * 0.6, -0.12, -0.79), [(s * 0.48, 0.918, zf - 0.005), (s * 0.86, 0.957, 2.27), (s * 1.0, 1.01, 2.12), (s * 0.97, 1.037, 2.13),
                                                       (s * 0.48, 0.968, zf - 0.005)], lamps['headlights'], body)
            trim(shell, body, [[(s * 0.415, 0.932), (s * 0.47, 0.932), (s * 0.47, 0.952), (s * 0.415, 0.952)][::s]])
        group('lower-grille')
        front_rear_frame(shell, 'front', [(-0.50, 0.41), (0.50, 0.41), (0.60, 0.62), (0.55, 0.84), (-0.55, 0.84), (-0.60, 0.62)], 0.03,
                         BLACK, MESH, slats=[(0.47, 0.018), (0.54, 0.018), (0.61, 0.018), (0.68, 0.018), (0.75, 0.018)], body=body)
        for s in (1, -1):
            group(f'pocket{s}')
            front_rear_frame(shell, 'front', [(s * 0.645, 0.44), (s * 0.79, 0.455), (s * 0.79, 0.74), (s * 0.67, 0.71)][::s], 0.018, BLACK, MESH, body=body)
        body.add(bend(extrude_x([(2.10, 0.28), (2.30, 0.31), (2.37, 0.37), (2.34, 0.385), (2.10, 0.30)], -0.62, 0.62, STEEL, 3)))
        # rear: tall L-shaped wrap lamps joined by a bright garnish, recessed number panel, white bumper
        # rear (after the reference): big black-framed window with a chrome line under it, slim lamps
        # wrapping the corners and joined across the tailgate by a black bar with a light line,
        # rounded tailgate, white bumper with black corner pockets and a black lip. No badges.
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
            taillamp(shell, (-s * 0.62, 0, 0.78), [(s * 0.40, 1.065, zr), (s * 0.92, 1.06, -2.32), (s * 1.0, 1.11, -2.20), (s * 0.95, 1.175, -2.30),
                                                   (s * 0.40, 1.155, zr)], lamps['taillights'], body)
        group('tail-bar')
        body.add(decal(shell, 'rear', [[(-0.405, 1.09), (0.405, 1.09), (0.405, 1.135), (-0.405, 1.135)]], BLACK, 1, 0, thick=0.012))
        lamps['taillights'].add(decal(shell, 'rear', [[(-0.39, 1.107), (0.39, 1.107), (0.39, 1.117), (-0.39, 1.117)]], TAIL_LED, 0, 5))
        body.add(rear_seams(shell, [[(-0.62, 1.06), (-0.585, 0.76), (-0.50, 0.685), (0.50, 0.685), (0.585, 0.76), (0.62, 1.06)]]))
        group('recess')
        body.add(decal(shell, 'rear', text(number, 0, 0.80, 0.07), RED_TEXT, 1, 3))
        trim(shell, body, [[(-0.46, 0.715), (0.46, 0.715), (0.46, 0.735), (-0.46, 0.735)]], STEEL, 'rear')
        plate_recess(shell, body, 0.525, number, h=0.125)
        skirts_on(shell, body, spec, 0.46, 0.555)
        group('rear-bumper')
        body.add(decal(shell, 'rear', rect(-0.84, 0.41, 0.84, 0.48), BLACK, 1, 0, thick=0.014))
        for s in (1, -1):
            body.add(decal(shell, 'rear', [[(s * 0.70, 0.50), (s * 0.78, 0.50), (s * 0.78, 0.74), (s * 0.72, 0.74)][::s]], BLACK, 1, 0, thick=0.01))
            body.add(decal(shell, 'rear', [[(s * 0.715, 0.52), (s * 0.765, 0.52), (s * 0.765, 0.58), (s * 0.715, 0.58)][::s]], TAIL_DARK, 1, 5))
        # exhaust tucked under the bumper, just peeking out
        body.add(exhaust(-0.62, 0.30, -2.31, 0.042, length=0.11))
        # rear wiper resting at the bottom of the tailgate glass
        zw = rear_z(0.0, 1.30)
        body.add(box((0.0, 1.30, zw - 0.012), (0.04, 0.04, 0.03), BLACK, 1))
        body.add(box((-0.22, 1.305, zw - 0.018), (0.44, 0.012, 0.012), BLACK, 1))
        if not heavy:
            # roof: slim spoiler over the tailgate, slim rails, low light bar
            yt = roof_y(0.0, -2.12)
            body.add(bend(extrude_x([(-2.24, yt - 0.02), (-2.05, yt - 0.01), (-2.08, yt + 0.02), (-2.235, yt + 0.008)], -0.70, 0.70, BLACK, 1)))
            lamps['taillights'].add(bend(extrude_x([(-2.243, yt - 0.006), (-2.236, yt - 0.006), (-2.236, yt + 0.004), (-2.243, yt + 0.004)], -0.18, 0.18, TAIL_LED, 0)))
            for s in (1, -1):
                rail = []
                for z in (0.30, -0.50, -1.30, -1.95):
                    rail.append((s * 0.70, roof_y(s * 0.70, z) + 0.045, z))
                body.add(pipe(rail, 0.018, '#1b1c1e', 1, sides=8))
                for z in (0.30, -1.95):
                    y0 = roof_y(s * 0.70, z)
                    body.add(box((s * 0.70, y0 + 0.022, z), (0.045, 0.05, 0.09), '#1b1c1e', 1, bevel=0.01))
        if heavy:
            b_, lens = lightbar(-0.05, roof_y(0.0, -0.05), half=0.62, depth=0.26, height=0.10, foot=0.02)
            all_blue(b_, lens)
        else:
            b_, lens = lightbar(-0.05, roof_y(0.0, -0.05), half=0.52, depth=0.18, height=0.06, foot=0.015)
        body.add(b_)
        for k, m in lens.items():
            lamps[k].add(m)
        if heavy:
            heavy_kit(shell, body, lamps, number)
            window_strobes(shell, body, lamps, 'rear', 1.525, 1.58, 0.50)
        # side steps
        for s in (1, -1):
            body.add(box((s * 1.0, 0.40, 0.0), (0.12, 0.035, 1.75), BLACK, 0, bevel=0.01))
            body.add(box((s * 1.055, 0.41, 0.0), (0.012, 0.022, 1.74), STEEL, 3))
        body.add(mirrors(1.02, 1.19, 0.95))

    return assemble('heavy-suv' if heavy else 'light-suv', spec, colorize, (W[0], 0.391, *W[2:]) if heavy else W,
                    dict(radius=0.40, width=0.33, design='heavy') if heavy else dict(radius=0.385, width=0.30, design='light-suv'), parts, outdir)


CARS = {
    'patrol-sedan': sedan,
    'highway-sedan': lambda outdir: sedan(outdir, highway=True),
    'light-suv': suv,
    'heavy-suv': lambda outdir: suv(outdir, heavy=True),
    'ram-pickup': lambda outdir: pickup.build(sys.modules[__name__], outdir),
    'patrol-hatch': lambda outdir: hatch.hatch(sys.modules[__name__], outdir),
    'armored-truck': lambda outdir: truck.build(sys.modules[__name__], outdir),
}

if __name__ == '__main__':
    outdir = sys.argv[1]
    os.makedirs(outdir, exist_ok=True)
    for c in sys.argv[2:] or CARS:
        for far in (False, True):
            LOD[0] = far
            CARS[c](outdir)
        LOD[0] = False
