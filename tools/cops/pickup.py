"""The Ram Pickup, a chaser at alert 5 (build.py has the shared parts, passed in as `B`).

A big off-road pickup of our own design, all black with white text and all blue lights: an
upright face with square lamps in one black band, a tall ram bumper in one piece round the
corners with a full guard over the grille and the lamps, wide plain arch flares, a hood scoop
and vents, thick side steps, and an open bed with a roll bar, four lights on it and the spare
wheel standing in it. No plates, bolts or dots on it: from far away they only looked spotty.
"""
import numpy as np

from geom import Mesh, box, decal, extrude_x, group, orient, rect, strip, text
from glbio import hex_lin
from wheels import make_wheel

NUMBER = 'CTP-51'
JET = '#16181c'
CHARCOAL = '#2c2f34'
GUARD = '#202327'
TEXT = '#f4f4f2'
DARK = '#0c0d0f'
ROCKER = '#23262b'
STEEL = '#9aa1a9'
MESH = '#08090a'
# The bed's opening: half its width, its front and rear ends (z), and its rails' height.
BED = (0.80, -1.10, -2.62, 1.318)


def bulk(secs, color, shine=0):
    """A solid through matching (x, y, z) outlines, one per station."""
    R = np.array(secs, float)
    m = R.shape[1]
    c = R.mean(1)
    T, O = [], []
    for i in range(len(R) - 1):
        for j in range(m):
            a, b, d, e = R[i, j], R[i, (j + 1) % m], R[i + 1, (j + 1) % m], R[i + 1, j]
            mid = (a + b + d + e) / 4 - (c[i] + c[i + 1]) / 2
            for t in ([a, b, d], [a, d, e]):
                T.append(t)
                O.append(mid)
    for i, k in ((0, 1), (-1, -2)):
        for j in range(m):
            T.append([c[i], R[i, j], R[i, (j + 1) % m]])
            O.append(c[i] - c[k])
    T = orient(np.array(T), np.array(O))
    return Mesh(T, np.tile(hex_lin(color), (len(T), 1)), np.full(len(T), shine))


def split(m, at, axis):
    """Every triangle cut along the plane `axis` = `at`."""
    T, C, S = [], [], []
    for t, c, sh in zip(m.t, m.c, m.s):
        d = t[:, axis] - at
        if (d >= -1e-7).all() or (d <= 1e-7).all():
            T.append(t)
            C.append(c)
            S.append(sh)
            continue
        for side in (1, -1):
            q = []
            for i in range(3):
                p0, p1, d0, d1 = t[i], t[(i + 1) % 3], side * d[i], side * d[(i + 1) % 3]
                if d0 >= 0:
                    q.append(p0)
                if (d0 >= 0) != (d1 >= 0):
                    q.append(p0 + (p1 - p0) * (d0 / (d0 - d1)))
            for i in range(1, len(q) - 1):
                T.append(np.array([q[0], q[i], q[i + 1]]))
                C.append(c)
                S.append(sh)
    return Mesh(np.array(T), np.array(C), np.array(S))


def open_bed(m):
    """The body with the bed cut open between its rails."""
    x, z0, z1, _ = BED
    for at in (-x, x):
        m = split(m, at, 0)
    for at in (z0, z1):
        m = split(m, at, 2)
    c = m.t.mean(1)
    n = np.cross(m.t[:, 1] - m.t[:, 0], m.t[:, 2] - m.t[:, 0])
    up = n[:, 1] / np.maximum(np.linalg.norm(n, axis=1), 1e-12)
    keep = ~((np.abs(c[:, 0]) < x) & (c[:, 2] < z0) & (c[:, 2] > z1) & (c[:, 1] > 1.1) & (up > 0.5))
    return Mesh(m.t[keep], m.c[keep], m.s[keep])


def tub(floor, lod):
    """The inside of the bed: its walls, floor and the floor's ribs."""
    x, z0, z1, top = BED
    n = 3 if lod else 10
    T, O = [], []
    corners = [np.array([sx * x, top, z]) for sx, z in ((1, z0), (1, z1), (-1, z1), (-1, z0))]
    down = np.array([0, floor - top, 0.0])
    for i, out in enumerate(([-1, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, -1])):
        p, q = corners[i], corners[(i + 1) % 4]
        for k in range(n):
            a, b = p + (q - p) * k / n, p + (q - p) * (k + 1) / n
            for t in ([a, b, b + down], [a, b + down, a + down]):
                T.append(t)
                O.append(out)
    f = [p + down for p in corners]
    for t in ([f[0], f[1], f[2]], [f[0], f[2], f[3]]):
        T.append(t)
        O.append([0, 1, 0])
    T = orient(np.array(T), np.array(O, float))
    m = Mesh(T, np.tile(hex_lin('#101114'), (len(T), 1)), np.zeros(len(T)))
    if not lod:
        for rx in np.linspace(-0.6, 0.6, 7):
            m.add(box((rx, floor + 0.012, (z0 + z1) / 2), (0.06, 0.02, z0 - z1 - 0.04), '#1d1f23', 0))
    return m


def nose_guard(B, body, zn, h0, h1, X):
    """A second skin on the bumper, its ribs, and a full guard over the grille and the lamps."""
    lod = B.LOD[0]
    back = lambda x: np.interp(abs(x), [0, 0.62, 0.98], [-0.015, 0.02, 0.26])
    for x in () if lod else (-0.80, -0.70, 0.70, 0.80):
        z = zn - back(x)
        body.add(extrude_x([(z + 0.05, h0 - 0.02), (z + 0.215, h0 + 0.07), (z + 0.215, h1 - 0.08), (z + 0.13, h1 + 0.03), (z - 0.02, h1 + 0.03), (z - 0.02, h0)],
                           x - 0.018, x + 0.018, GUARD, 0))
    body.add(bulk([[(x, h1 - 0.005, zn - k - 0.06), (x, h1 - 0.005, zn - k + 0.135), (x, h1 + 0.035, zn - k + 0.115), (x, h1 + 0.035, zn - k - 0.06)] for x, k in X], GUARD))
    body.add(bulk([[(x, h0 - 0.005, zn - k - 0.02), (x, h0 - 0.005, zn - k + 0.10), (x, h0 + 0.055, zn - k + 0.185), (x, h0 + 0.085, zn - k + 0.185), (x, h0 + 0.085, zn - k + 0.15)]
                   for x, k in X[1:-1]], GUARD))
    top = 1.27

    def at(x, y):
        return (x, y, zn + 0.085 - 0.10 * max(0, abs(x) - 0.45) - 0.03 * (y - h1))

    for x in (-0.86, -0.40, 0.40, 0.86):
        low, high = at(x, h1)[2], at(x, top)[2]
        body.add(extrude_x([(low - 0.05, h1 - 0.02), (low + 0.04, h1 - 0.02), (high + 0.035, top - 0.03), (high + 0.005, top), (high - 0.045, top)], x - 0.034, x + 0.034, CHARCOAL, 0))
    for y, r in ((top - 0.035, 0.034), (h1 + 0.175, 0.022)):
        body.add(B.pipe([at(-0.86, y), at(-0.45, y), at(0.45, y), at(0.86, y)], r, CHARCOAL, 0, sides=8))
    if lod:
        return
    for sx in (1, -1):
        for x in (0.56, 0.70):
            body.add(B.pipe([at(sx * x, h1 + 0.02), at(sx * x, top - 0.05)], 0.012, CHARCOAL, 0, sides=6))
        body.add(B.pipe([at(sx * 0.13, h1 + 0.02), at(sx * 0.13, top - 0.05)], 0.018, CHARCOAL, 0, sides=6))


def build(B, outdir):
    lod = B.LOD[0]
    B.SIDE_CUTS[:] = []
    R, radius = 0.53, 0.46
    wy = radius - 0.005
    W = (0.95, wy, 1.68, -1.66)
    zf, zr = 2.58, -2.80
    roof = 1.86
    spec = dict(
        # Level from nose to tail: the hood, the belt and the bed's rails at one height, an upright windshield, a flat roof.
        top=[(zf, 1.24), (zf - 0.02, 1.285), (zf - 0.07, 1.315), (2.2, 1.325), (1.24, 1.335), (0.98, 1.55), (0.70, 1.815), (0.56, 1.86), (-0.66, 1.86), (-0.80, 1.80), (-0.96, 1.34),
             (-1.06, 1.32), (-2.66, 1.32), (zr + 0.03, 1.31), (zr, 1.27)],
        crown=[(zf, 0.012), (1.24, 0.02), (0.45, 0.028), (-0.80, 0.025), (-1.0, 0.01), (zr, 0.01)], min_crown=0.01,
        wtop=[(zf, 0.82), (zf - 0.12, 0.90), (1.24, 0.92), (0.70, 0.855), (-0.66, 0.855), (-0.80, 0.86), (-0.96, 0.94), (-1.06, 0.96), (-2.66, 0.96), (zr, 0.92)],
        belt=[(zf, 1.18), (zf - 0.02, 1.225), (zf - 0.07, 1.255), (2.2, 1.265), (1.24, 1.27), (-0.80, 1.27), (-0.96, 1.27), (-2.66, 1.26), (zr + 0.03, 1.25), (zr, 1.21)],
        wbelt=[(zf, 0.86), (zf - 0.12, 0.955), (1.9, 0.985), (0, 0.975), (-0.9, 0.975), (-2.66, 0.975), (zr, 0.93)],
        sh=[(zf, 1.02), (2.2, 1.09), (0, 1.10), (zr, 1.08)],
        wsh=[(zf, 0.88), (zf - 0.12, 0.98), (1.68, 1.03), (0.2, 1.0), (-1.66, 1.03), (zr + 0.1, 1.0), (zr, 0.95)],
        sill=[(zf, 0.60), (2.3, 0.56), (-2.5, 0.56), (zr, 0.62)],
        wsill=[(zf, 0.81), (zf - 0.12, 0.92), (1.68, 0.99), (-1.66, 0.99), (zr + 0.1, 0.97), (zr, 0.92)],
        bottom=[(zf, 0.54), (2.3, 0.46), (1.9, 0.42), (-2.4, 0.44), (zr, 0.56)],
        arches=[(W[2], wy, R), (W[3], wy, R)], extra_stations=[1.02, 0.90, 0.30, 0.22, -0.50, -0.62, -0.88, -0.93],
        overlap_ok=('grille',), well_x=0.60, flare=0.05, taper=0.05, bow=0.03, cabin_bow=0.03, round_sh=0.45, sag=0.0876, open=open_bed,
        sculpt=dict(belt=1.27, roof=roof, arch=1.02, sill=0.52, hollow_y=0.82, low=0.0, cab=0.0, cowl=1.24, nose_y=0.92, tail_y=0.95, hollow=0.035, tuck=0.035, swell=0.03, lean=0.0,
                    nose=0.02, corner=0.07, corner_r=0.06, hood=0.02, tail=0.02),
    )
    inside = lambda z, runs: any(a < z < b for a, b in runs)

    def colorize(seg, z, y, deck):
        if seg == 'floor':
            return DARK, 0
        if seg == 'rocker':
            return ROCKER, 0
        if not deck and -1.0 < z < 1.24 and seg in ('green', 'frame', 'edge', 'top'):
            if seg == 'top' and inside(z, [(0.70, 1.24), (-0.95, -0.80)]):
                return B.GLASS, 2
            if seg == 'green' and inside(z, [(-0.50, 0.90)]) and not inside(z, [(0.22, 0.30)]):
                return B.GLASS, 2
            return B.BLACK, 1
        return JET, 1

    def parts(shell, body, lamps):
        mirrored = lambda sx, q: [(sx * x, y) for x, y in q][::sx]
        both = ((1, 'sirenRed'), (-1, 'sirenBlue'))
        body.add(tub(0.90, lod))
        # ---- sides
        group('text')
        body.add(B.side_text(shell, 'SWAT', 0.02, 0.76, 0.23, TEXT))
        group('text-small')
        body.add(B.side_text(shell, 'POLICE', 0.0, 1.035, 0.09, TEXT))
        if not lod:
            group('bed-unit')
            body.add(B.side_text(shell, NUMBER, -2.48, 1.10, 0.085, TEXT))
            body.add(B.handles(shell, [0.40, -0.40], 1.165))
            body.add(B.seams(shell, [[(0.95, 0.59), (0.95, 1.25)], [(0.26, 0.58), (0.26, 1.25)], [(-0.95, 0.59), (-0.95, 1.24)], [(-1.04, 0.59), (-1.04, 1.22)]]))
        group('arch')
        wide = 0.105
        for wz, y_, Ra in spec['arches']:
            r0 = Ra + 0.012
            r1 = r0 + wide
            a0 = np.arcsin(min(1, ((0.61 if lod else 0.58) - y_) / r0))
            mid = [(wz + (r0 + r1) / 2 * np.cos(t), y_ + (r0 + r1) / 2 * np.sin(t)) for t in np.linspace(a0, np.pi - a0, 9 if lod else 17)]
            mid = [(z, min(y, 1.25 - wide / 2)) for z, y in mid]
            body.add(B.both_sides(shell, strip(mid, -wide / 2, wide / 2), CHARCOAL, 0, shine=0, maxlen=0.06, thick=0.055, base=0.006))
        for sx in (1, -1):
            body.add(box((sx * 1.04, 0.46, 0), (0.17, 0.13, 2.06), CHARCOAL, 0, bevel=0.0 if lod else 0.014))
            for z in () if lod else (0.75, -0.75):
                body.add(box((sx * 0.95, 0.50, z), (0.16, 0.05, 0.06), DARK, 0))
        # ---- front: one wide black band from lamp to lamp, square lamps in it, a steel bar across
        group('grille')
        B.front_rear_frame(shell, 'front', [(-0.50, 0.80), (0.50, 0.80), (0.53, 1.19), (-0.53, 1.19)], 0.028, CHARCOAL, MESH,
                           slats=[] if lod else [(0.855 + i * 0.052, 0.016) for i in range(7)], slat_color='#4b5057', body=body, depth=0.022)
        body.add(decal(shell, 'front', rect(-0.50, 1.00, 0.50, 1.04), STEEL, 3, 7, thick=0.020))
        for sx in (1, -1):
            group(f'lamp{sx}')
            body.add(decal(shell, 'front', [mirrored(sx, [(0.565, 0.96), (0.83, 0.96), (0.83, 1.16), (0.565, 1.16)])], DARK, 1, 0, maxlen=0.06, thick=0.014))
            for x0, x1 in ((0.585, 0.695), (0.710, 0.815)):
                lamps['headlights'].add(decal(shell, 'front', [mirrored(sx, [(x0, 0.985), (x1, 0.985), (x1, 1.085), (x0, 1.085)])], B.HEAD, 0, 8, maxlen=0.06))
            lamps['headlights'].add(decal(shell, 'front', [mirrored(sx, [(0.585, 1.105), (0.815, 1.105), (0.815, 1.135), (0.585, 1.135)])], B.LED, 0, 8, maxlen=0.06))
        for sx, node in both:
            body.add(decal(shell, 'front', rect(sx * 0.28 - 0.10, 0.86, sx * 0.28 + 0.10, 0.93), B.BLACK, 1, 9, thick=0.012))
            lamps[node].add(decal(shell, 'front', rect(sx * 0.28 - 0.085, 0.873, sx * 0.28 + 0.085, 0.917), B.SIREN_BLUE, 0, 15))
        group('hood')
        body.add(decal(shell, 'hood', text('POLICE', 0, -2.28, 0.13), TEXT, 1, 2, cuts=[('u', 0.0)]))
        for sx in (1, -1):
            edge, vent = B.frame(None, [(sx * 0.50, -2.02), (sx * 0.68, -1.98), (sx * 0.66, -1.56), (sx * 0.54, -1.54)][::sx], 0.018)
            body.add(decal(shell, 'hood', [vent], MESH, 0, 1, maxlen=0.08))
            body.add(decal(shell, 'hood', edge, CHARCOAL, 0, 1, maxlen=0.08, thick=0.014))
        y = B.roof_y(0, 1.72)
        body.add(extrude_x([(1.98, y - 0.02), (1.95, y + 0.045), (1.50, y + 0.075), (1.46, y + 0.01)], -0.27, 0.27, JET, 1))
        body.add(box((0, y + 0.018, 1.972), (0.46, 0.034, 0.02), DARK, 0))
        # ---- the ram bumper, in one piece round the corners
        zn = max(B.front_z(x, 0.66) for x in (0, 0.2, 0.4))
        h0, h1 = 0.42, 0.80
        X = [(-1.08, 0.40), (-0.98, 0.26), (-0.62, 0.02), (0, -0.015), (0.62, 0.02), (0.98, 0.26), (1.08, 0.40)]
        body.add(bulk([[(x, h0 + 0.02, zn - k - 0.05), (x, h0, zn - k + 0.07), (x, h0 + 0.06, zn - k + 0.17), (x, h1 - 0.07, zn - k + 0.17), (x, h1, zn - k + 0.12), (x, h1, zn - k - 0.05)]
                       for x, k in X], CHARCOAL))
        yc, zc = (h0 + h1) / 2, zn + 0.172
        for sx in (1, -1):
            body.add(box((sx * 0.50, yc, zc + 0.008), (0.17, 0.095, 0.03), DARK, 0))
            lamps['headlights'].add(box((sx * 0.50, yc, zc + 0.026), (0.14, 0.065, 0.012), B.LED, 0))
            body.add(box((sx * 0.40, yc, zn - 0.04), (0.10, 0.12, 0.24), DARK, 0))
            if not lod:
                body.add(B.pipe([(sx * 0.30, h0 + 0.03, zc - 0.03), (sx * 0.30, h0 + 0.03, zc + 0.06), (sx * 0.30, h0 + 0.10, zc + 0.06), (sx * 0.30, h0 + 0.10, zc - 0.02)], 0.016, CHARCOAL, 1, sides=8))
        body.add(box((0, yc + 0.02, zc + 0.018), (0.46, 0.125, 0.02), DARK, 0))
        plate = box((0, yc + 0.02, zc + 0.030), (0.42, 0.10, 0.012), B.PLATE, 0)
        body.add(plate)
        if not lod:
            body.add(decal(plate, 'front', text(NUMBER, 0, yc - 0.011, 0.062), '#14161a', 0, 1, maxlen=0.1))
        nose_guard(B, body, zn, h0, h1, X)
        body.add(extrude_x([(zn + 0.02, h0 + 0.02), (zn + 0.10, h0 - 0.01), (zn - 0.36, h0 - 0.05), (zn - 0.40, h0 - 0.01)], -0.46, 0.46, CHARCOAL, 0))
        # ---- rear
        for sx in (1, -1):
            group(f'tail{sx}')
            body.add(decal(shell, 'rear', [mirrored(sx, [(0.70, 0.86), (0.865, 0.865), (0.865, 1.16), (0.70, 1.17)])], B.SMOKE, 1, 0, maxlen=0.08, thick=0.014))
            lamps['taillights'].add(decal(shell, 'rear', [mirrored(sx, [(0.72, 0.985), (0.85, 0.985), (0.85, 1.145), (0.72, 1.15)])], B.TAIL, 0, 6, maxlen=0.08))
            lens = [mirrored(sx, [(0.72, 0.88), (0.85, 0.88), (0.85, 0.955), (0.72, 0.955)])]
            body.add(decal(shell, 'rear', lens, B.REVERSE_LENS, 2, 6, maxlen=0.08))
            lamps['reverselights'].add(decal(shell, 'rear', lens, '#ffffff', 0, 8, maxlen=0.08))
        group('gate')
        if not lod:
            body.add(B.rear_seams(shell, [[(-0.66, 1.19), (-0.66, 0.74), (0.66, 0.74), (0.66, 1.19)]]))
            body.add(decal(shell, 'rear', rect(-0.13, 1.115, 0.13, 1.165), B.BLACK, 1, 2, thick=0.012))
        body.add(decal(shell, 'rear', text('SWAT', 0, 0.98, 0.15), TEXT, 1, 3, maxlen=0.1))
        body.add(decal(shell, 'rear', text('POLICE', 0, 0.87, 0.075), TEXT, 1, 3, maxlen=0.1))
        yb, zz = 0.72, B.rear_z(0, 0.70)
        body.add(bulk([[(x, yb - 0.20, zz + k + 0.10), (x, yb - 0.20, zz + k - 0.12), (x, yb - 0.03, zz + k - 0.17), (x, yb, zz + k - 0.15), (x, yb, zz + k + 0.10)]
                       for x, k in ((-1.03, 0.16), (-0.80, 0.02), (0, 0), (0.80, 0.02), (1.03, 0.16))], CHARCOAL))
        body.add(box((0, yb - 0.095, zz - 0.160), (0.50, 0.125, 0.02), DARK, 0))
        plate = box((0, yb - 0.095, zz - 0.172), (0.44, 0.10, 0.012), B.PLATE, 0)
        body.add(plate)
        if not lod:
            body.add(decal(plate, 'rear', text(NUMBER, 0, yb - 0.126, 0.062), '#14161a', 0, 1, maxlen=0.1))
        # ---- the light bar on the roof, the roll bar over the bed with four lights on it (white ahead, blue behind), the spare
        bar, lens = B.lightbar(0.02, B.roof_y(0, 0.02), half=0.62, depth=0.27, height=0.10, foot=0.025)
        B.all_blue(bar, lens)
        body.add(bar)
        for k, m in lens.items():
            lamps[k].add(m)
        yr, yh = 1.32, roof - 0.06
        for sx in (1, -1):
            body.add(B.pipe([(sx * 0.86, yr - 0.02, -1.16), (sx * 0.74, yh - 0.04, -1.14), (sx * 0.74, yh - 0.04, -1.30), (sx * 0.86, yr - 0.02, -1.95)], 0.036, CHARCOAL, 0))
            body.add(box((sx * 0.87, yr + 0.008, -1.60), (0.10, 0.03, 1.05), CHARCOAL, 0))
        body.add(B.pipe([(-0.76, yh - 0.03, -1.18), (-0.66, yh + 0.01, -1.18), (0.66, yh + 0.01, -1.18), (0.76, yh - 0.03, -1.18)], 0.038, CHARCOAL, 0))
        for x in (-0.42, -0.14, 0.14, 0.42):
            yl = yh + 0.075
            body.add(box((x, yl, -1.18), (0.21, 0.085, 0.09), DARK, 0, bevel=0.0 if lod else 0.012))
            lamps['headlights'].add(box((x, yl, -1.13), (0.17, 0.055, 0.012), B.HEAD, 0))
            lamps['sirenBlue' if x < 0 else 'sirenRed'].add(box((x, yl, -1.23), (0.17, 0.055, 0.012), B.SIREN_BLUE, 0))
        w, _ = make_wheel(0.43, 0.28, 'ram', lod=True)
        t = w.t.copy()[..., [1, 0, 2]][:, ::-1]
        t[..., 1] += 1.13
        t[..., 2] -= 1.86
        body.add(Mesh(t, w.c, w.s))
        body.add(B.mirrors(1.06, 1.36, 0.90))

    return B.assemble('ram-pickup', spec, colorize, W, dict(radius=radius, width=0.36, design='ram'), parts, outdir)
