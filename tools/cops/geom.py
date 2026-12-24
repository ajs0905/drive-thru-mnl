"""Low poly geometry helpers for the cop car builder.

Axes as in the game: +Y up, +Z forward, +X the car's left. Meters.
Every helper returns a Mesh: per-triangle positions, colors (linear) and shine.
Triangles are wound counter-clockwise seen from outside (the game draws front faces only).
"""
import numpy as np

from glbio import hex_lin


class Mesh:
    def __init__(self, tris=None, cols=None, shine=None):
        self.t = np.zeros((0, 3, 3)) if tris is None else np.asarray(tris, float).reshape(-1, 3, 3)
        self.c = np.zeros((0, 3)) if cols is None else np.asarray(cols, float).reshape(-1, 3)
        self.s = np.zeros(0) if shine is None else np.asarray(shine, float).reshape(-1)
        # for decals: which way they were projected, and each corner's height over the body
        self.d = np.zeros((len(self.t), 3))
        self.o = np.zeros((len(self.t), 3))

    def add(self, other):
        self.t = np.concatenate([self.t, other.t])
        self.c = np.concatenate([self.c, other.c])
        self.s = np.concatenate([self.s, other.s])
        self.d = np.concatenate([self.d, other.d])
        self.o = np.concatenate([self.o, other.o])
        return self

    def __len__(self):
        return len(self.t)

    def mirrored_x(self):
        t = self.t.copy()
        t[..., 0] *= -1
        t = t[:, ::-1]  # keep winding outward after the mirror
        return Mesh(t, self.c.copy(), self.s.copy())

    def clean(self):
        n = np.cross(self.t[:, 1] - self.t[:, 0], self.t[:, 2] - self.t[:, 0])
        keep = np.linalg.norm(n, axis=1) > 1e-7
        m = Mesh(self.t[keep], self.c[keep], self.s[keep])
        m.d, m.o = self.d[keep], self.o[keep]
        return m


def tri_normals(t):
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def orient(t, outward):
    """Flips triangles whose normal points against `outward` (per-triangle vectors)."""
    t = np.array(t, float)
    flip = (tri_normals(t) * outward).sum(1) < 0
    t[flip] = t[flip][:, ::-1]
    return t


def solid(tris, color, shine, center=None):
    """Mesh of a closed-ish solid, oriented away from its center."""
    t = np.asarray(tris, float).reshape(-1, 3, 3)
    c = t.reshape(-1, 3).mean(0) if center is None else np.asarray(center, float)
    t = orient(t, t.mean(1) - c)
    col = hex_lin(color) if isinstance(color, str) else np.asarray(color)
    return Mesh(t, np.tile(col, (len(t), 1)), np.full(len(t), shine))


def quad(a, b, c, d):
    return [[a, b, c], [a, c, d]]


def box(center, size, color, shine=1, bevel=0.0):
    """Axis box; bevel chamfers the four top edges (low poly rounded look)."""
    cx, cy, cz = center
    sx, sy, sz = np.asarray(size) / 2
    b = min(bevel, sx * 0.9, sz * 0.9, sy * 1.8)
    lo = [(cx - sx, cy - sy, cz - sz), (cx + sx, cy - sy, cz - sz), (cx + sx, cy - sy, cz + sz), (cx - sx, cy - sy, cz + sz)]
    mid = [(cx - sx, cy + sy - b, cz - sz), (cx + sx, cy + sy - b, cz - sz), (cx + sx, cy + sy - b, cz + sz), (cx - sx, cy + sy - b, cz + sz)]
    top = [(cx - sx + b, cy + sy, cz - sz + b), (cx + sx - b, cy + sy, cz - sz + b), (cx + sx - b, cy + sy, cz + sz - b), (cx - sx + b, cy + sy, cz + sz - b)]
    t = []
    t += quad(*lo)
    t += quad(*top)
    for i in range(4):
        j = (i + 1) % 4
        t += quad(lo[i], lo[j], mid[j], mid[i])
        if b > 0:
            t += quad(mid[i], mid[j], top[j], top[i])
    return solid(t, color, shine, (cx, cy, cz))


def prism(p0, p1, radius, sides, color, shine=0, caps=True, rot=0.0):
    """Tube from p0 to p1 with a `sides`-gon cross-section."""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    ax = p1 - p0
    ax /= np.linalg.norm(ax)
    ref = np.array([0, 1, 0]) if abs(ax[1]) < 0.9 else np.array([1, 0, 0])
    u = np.cross(ax, ref)
    u /= np.linalg.norm(u)
    v = np.cross(ax, u)
    ang = rot + np.arange(sides) * 2 * np.pi / sides
    ring = [radius * (np.cos(a) * u + np.sin(a) * v) for a in ang]
    t = []
    for i in range(sides):
        j = (i + 1) % sides
        t += quad(p0 + ring[i], p0 + ring[j], p1 + ring[j], p1 + ring[i])
    tris = orient(np.array(t), np.array(t).mean(1) - (p0 + p1) / 2 - ((np.array(t).mean(1) - p0) @ ax)[:, None] * ax)
    m = Mesh(tris, np.tile(hex_lin(color), (len(tris), 1)), np.full(len(tris), shine))
    if caps:
        for p, d in ((p0, -ax), (p1, ax)):
            ct = np.array([[p, p + ring[i], p + ring[(i + 1) % sides]] for i in range(sides)])
            ct = orient(ct, np.tile(d, (len(ct), 1)))
            m.add(Mesh(ct, np.tile(hex_lin(color), (len(ct), 1)), np.full(len(ct), shine)))
    return m


def tube_path(points, radius, sides, color, shine=0):
    m = Mesh()
    for a, b in zip(points[:-1], points[1:]):
        m.add(prism(a, b, radius, sides, color, shine, caps=True))
    return m


def extrude_x(profile_zy, x0, x1, color, shine=0):
    """Extrudes a convex polygon given in (z, y) from x0 to x1 (light bar lenses, wings)."""
    P = np.asarray(profile_zy, float)
    n = len(P)
    a = np.c_[np.full(n, x0), P[:, 1], P[:, 0]]
    b = np.c_[np.full(n, x1), P[:, 1], P[:, 0]]
    t = []
    for i in range(n):
        j = (i + 1) % n
        t += quad(a[i], a[j], b[j], b[i])
    for k in range(1, n - 1):
        t.append([a[0], a[k], a[k + 1]])
        t.append([b[0], b[k], b[k + 1]])
    c = np.r_[a, b].mean(0)
    return solid(t, color, shine, c)


# ---------- body loft ----------

SEG_NAMES = ['floor', 'rocker', 'lower', 'upper', 'green', 'top']


_PCHIP = {}


def interp(curve, z):
    """Smooth (monotone cubic) curve through the key points, so shapes come out rounded."""
    key = id(curve)
    if key not in _PCHIP or _PCHIP[key][0] is not curve:
        from scipy.interpolate import PchipInterpolator
        pts = sorted(curve)
        zs, vs = np.array([p[0] for p in pts]), np.array([p[1] for p in pts])
        _PCHIP[key] = (curve, PchipInterpolator(zs, vs, extrapolate=False) if len(zs) > 1 else None, zs, vs)
    _, f, zs, vs = _PCHIP[key]
    if f is None:
        return float(vs[0])
    return float(f(np.clip(z, zs[0], zs[-1])))


def _round_corner(a, p, b, t, k):
    """Points of a rounded corner at p (quadratic Bezier between the cut points)."""
    la, lb = np.linalg.norm(a - p), np.linalg.norm(b - p)
    r = t * min(la, lb)
    A = p + (a - p) / max(la, 1e-9) * r
    B = p + (b - p) / max(lb, 1e-9) * r
    s = np.linspace(0, 1, k + 2)
    return [(1 - u) ** 2 * A + 2 * (1 - u) * u * p + u * u * B for u in s]


# segment labels of the base profile P0..P6
BASE_LABELS = ['floor', 'rocker', 'lower', 'upper', 'green', 'top']
ROUND = {2: (0.45, 2, None), 3: (0.55, 3, None), 5: (0.16, 2, ['frame', 'edge', 'top'])}  # corner: (cut, samples, labels)


def _smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _arch_window(dz, R):
    """1 over the wheel, easing to 0 a little past the arch (cosine), so lifts stay smooth."""
    a = abs(dz)
    if a <= 0.6 * R:
        return 1.0
    if a >= 1.5 * R:
        return 0.0
    return 0.5 + 0.5 * np.cos(np.pi * (a - 0.6 * R) / (0.9 * R))


def ends(spec):
    zs = [z for z, _ in spec['top']]
    return max(zs), min(zs)


def station(spec, z):
    """Half cross-section (x >= 0) at z: points and the label of each segment after a point."""
    g = {k: interp(spec[k], z) for k in ('top', 'crown', 'wtop', 'belt', 'wbelt', 'sh', 'wsh', 'sill', 'wsill', 'bottom')}
    zf, zr = ends(spec)
    # gentle taper toward both ends (plan view), on top of the key-point widths
    u = z / zf if z > 0 else z / zr
    k = 1 - spec.get('taper', 0.045) * _smoothstep(0.45, 1.0, u) ** 2
    for w in ('wsill', 'wsh', 'wbelt', 'wtop'):
        g[w] *= k
    bottom, sill = g['bottom'], g['sill']
    flare = spec.get('flare', 0.018)
    for (wz, wy, R) in spec['arches']:
        dz = z - wz
        w = _arch_window(dz, R)
        # smooth shoulder over the wheel (never squeezed by the arch), slight fender flare
        need = wy + R + 0.06 - g['sh']
        if need > 0:
            g['sh'] += need * w
        g['wsh'] += flare * w
        g['wsill'] += flare * 0.6 * w
        if abs(dz) < R:
            ay = wy + np.sqrt(R * R - dz * dz)
            bottom = max(bottom, ay)
            sill = max(sill, ay + 0.005)
    sh = max(g['sh'], sill + 0.02)
    belt = max(g['belt'], sh + 0.035)
    top = max(g['top'], belt + 0.02)
    crown = max(g['crown'], spec.get('min_crown', 0.035))
    base = [np.array(p, float) for p in (
        (0.0, bottom), (g['wsill'] - 0.07, bottom), (g['wsill'], sill), (g['wsh'], sh),
        (g['wbelt'], belt), (g['wtop'], top - crown), (0.0, top))]
    pts, labels = [base[0]], []
    for i in range(1, 6):
        if i in ROUND:
            t, kk, lab = ROUND[i]
            if i == 3 and spec.get('sculpt'):
                t, kk = spec['sculpt'].get('shoulder', 0.3), 2
            elif i == 3 and 'round_sh' in spec:
                t, kk = spec['round_sh'], 4
            if spec.get('lod'):
                kk = {2: 1, 3: 1, 5: 1}[i]
            curve = _round_corner(base[i - 1], base[i], base[i + 1], t, kk)
            if i == 3 and spec.get('sculpt'):
                # more rows down the doors, so they can be shaped (sculpt below)
                a0, m = pts[-1], (2 if spec.get('lod') else 4)
                for q in range(1, m):
                    labels.append('lower')
                    pts.append(a0 + (curve[0] - a0) * q / m)
            labels.append(BASE_LABELS[i - 1])
            n = len(curve) - 1
            for j in range(n):
                if isinstance(lab, list):
                    labels.append(lab[j])
                else:
                    labels.append(lab or (BASE_LABELS[i - 1] if j < n / 2 else BASE_LABELS[i]))
            pts += curve
        else:
            labels.append(BASE_LABELS[i - 1])
            pts.append(base[i])
    # crowned roof / hood: a circular-ish arc from the edge to the center line
    p5 = pts[-1]
    fs = (0.5,) if spec.get('lod') else (0.72, 0.45, 0.2)
    for f in fs:
        pts.append(np.array([p5[0] * f, top - crown * f * f]))
    labels += ['top'] * (len(fs) + 1)
    pts.append(base[6])
    return np.array(pts), labels


def make_deform(spec):
    """Bends the straight stations so nothing reads as a box from above: the nose and tail
    bow out in the middle, and the windshield and rear glass edges curve."""
    zf, zr = ends(spec)
    k_end = spec.get('bow', 0.07)
    k_cab = spec.get('cabin_bow', 0.06)
    half = spec.get('half_width', 1.0)

    def f(p):
        p = np.array(p, float)
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        u = np.where(z > 0, z / zf, z / zr)
        xn = np.clip(np.abs(x) / half, 0, 1)
        end = np.sign(z) * k_end * _smoothstep(0.5, 1.0, u)
        belt = np.array([interp(spec['belt'], zz) for zz in np.ravel(z)]).reshape(np.shape(z))
        cab = k_cab * np.tanh(z / 0.6) * _smoothstep(belt - 0.02, belt + 0.14, y)
        out = p.copy()
        out[..., 2] = z + (end + cab) * (1 - xn * xn)
        return out
    return f


def make_sculpt(spec):
    """Shapes the finished car, livery and lamps with it: the cabin's height, hollowed doors under a
    sharp shoulder, sills tucked under, fenders swelling over the wheels, corners pulled round, a
    nose and tail that aren't flat, and a raised hood."""
    s = spec['sculpt']
    zf, zr = ends(spec)
    belt, roof, arch = s['belt'], s['roof'], s['arch']
    S = _smoothstep
    # how far from each wheel (in arch radii) the fender's swell starts to fade and is gone into the doors
    full, gone = s.get('blend', (0.95, 1.75))

    def f(p):
        p = np.array(p, float)
        x, y, z = p[..., 0].copy(), p[..., 1].copy(), p[..., 2].copy()
        ax = np.abs(x)
        near = np.zeros_like(z)
        for wz, _, R in spec['arches']:
            near = np.maximum(near, 1 - S(full * R, gone * R, np.abs(z - wz)))
        # behind the rear wheels the fender runs on into the bumper, instead of pinching in after the arch
        _, (wr, _, Rr) = spec['arches']
        tail = S(wr - 0.1 * Rr, wr - 0.9 * Rr, z)
        near = np.maximum(near, tail * (1 - S(1.2 * Rr, 3.2 * Rr, wr - z)))
        mid = 1 - near
        inner = (z < spec['arches'][0][0]) & (z > spec['arches'][1][0])
        side = S(0.55, 0.88, ax) * (ax < 1.12)
        h = s.get('hollow', 0.05) * np.exp(-((y - s['hollow_y']) / s.get('hollow_h', 0.12)) ** 2) * mid * inner
        t = s.get('tuck', 0.06) * (1 - S(s['sill'], s['hollow_y'], y)) * (0.35 + 0.65 * mid) * (1 - 0.85 * tail)
        swell = np.where(z < 0, s.get('swell_r', s.get('swell', 0.02)), s.get('swell', 0.02)) * near * np.exp(-((y - arch) / np.where((y < arch) & (z < 0), 0.2 + 0.35 * tail, 0.2)) ** 2)
        x2 = np.sign(x) * (ax - side * (h + t - swell))
        u = np.where(z > 0, S(0.6, 1.0, z / zf), S(0.66, 1.0, z / zr))
        k = np.where(z > 0, s.get('nose', 0.07), s.get('tail', 0.05))
        c = np.where(z > 0, s.get('corner', 0.12), s.get('corner_r', 0.08))
        yc = np.where(z > 0, s['nose_y'], s['tail_y'])
        bulge = np.clip(np.abs(y - yc) / 0.42, 0, 1) ** 2
        z2 = z - np.sign(z) * u * (c * np.clip(ax, 0, 1.05) ** 3 + k * bulge)
        y2 = y + s['low'] * S(arch, belt, y) + s['cab'] * np.clip((y - belt) / (roof - belt), 0, 1)
        # cabin: leans in more toward the roof
        x2 = x2 * (1 - s.get('lean', 0.045) * np.clip((y - belt) / (roof - belt), 0, 1) ** 1.3 * (z < s['cowl'] + 0.1))
        hood = S(s['cowl'] - 0.4, s['cowl'] + 0.05, z) * (1 - S(0.80, 0.97, z / zf)) * (y > arch)
        y2 = y2 + hood * s.get('hood', 0.028) * (1 - S(0.34, 0.60, ax))
        return np.stack([x2, y2, z2], -1)
    return f


def loft(spec, colorize):
    """Body shell from stations. colorize(label, z_mid, y_mid, deck) -> (hex, shine)."""
    zs = sorted(set(round(z, 4) for z in spec['stations']))
    rings, labels = [], None
    for z in zs:
        h, labels = station(spec, z)
        left = [(x, y, z) for x, y in h]
        right = [(-x, y, z) for x, y in h[1:-1][::-1]]
        rings.append(np.array(left + right))
    deform = spec.get('_deform')
    if deform:
        rings = [deform(r) for r in rings]
    seg_labels = labels + labels[::-1]
    n = len(rings[0])
    T, C, S, OUT = [], [], [], []
    for i in range(len(zs) - 1):
        r0, r1 = rings[i], rings[i + 1]
        zm = (zs[i] + zs[i + 1]) / 2
        area = 0.5 * sum(r0[k, 0] * r0[(k + 1) % n, 1] - r0[(k + 1) % n, 0] * r0[k, 1] for k in range(n))
        sgn = 1 if area > 0 else -1
        deck = (interp(spec['top'], zm) - interp(spec['belt'], zm)) < 0.12
        for k in range(n):
            k2 = (k + 1) % n
            a, b, c, d = r0[k], r0[k2], r1[k2], r1[k]
            ym = (a[1] + b[1] + c[1] + d[1]) / 4
            col, sh = colorize(seg_labels[k], zm, ym, deck)
            e = (b - a) if np.linalg.norm((b - a)[:2]) > 1e-6 else (c - d)
            out = np.array([sgn * e[1], -sgn * e[0], 0.0])
            for tri in ([a, b, c], [a, c, d]):
                T.append(tri)
                C.append(hex_lin(col))
                S.append(sh)
                OUT.append(out)
    T = np.array(T)
    T = orient(T, np.array(OUT))
    body = Mesh(T, C, S)
    for ring_, d, z in ((rings[0], -1, zs[0]), (rings[-1], 1, zs[-1])):
        c0 = ring_.mean(0)
        ct = np.array([[c0, ring_[k], ring_[(k + 1) % n]] for k in range(n)])
        ct = orient(ct, np.tile([0, 0, d], (n, 1)))
        col, sh = colorize('cap', z, c0[1], True)
        body.add(Mesh(ct, np.tile(hex_lin(col), (n, 1)), np.full(n, sh)))
    return body.clean(), rings, zs


def wheel_wells(spec, x_in, color='#151515'):
    """Dark inner walls behind each arch so you can't see through the car."""
    m = Mesh()
    for (wz, wy, R) in spec['arches']:
        floor = interp(spec['bottom'], wz)
        # round below the axle too, so no square corner of it hangs out between the tire and the body
        pts = [(wz - R * np.cos(a), max(floor, wy + R * np.sin(a))) for a in np.linspace(-0.6, np.pi + 0.6, 17)]
        c = np.mean(pts, axis=0)
        for side in (1, -1):
            t = np.array([[(side * x_in, c[1], c[0]), (side * x_in, p[1], p[0]), (side * x_in, q[1], q[0])] for p, q in zip(pts, pts[1:] + pts[:1])])
            t = orient(t, np.tile([side, 0, 0], (len(t), 1)))
            m.add(Mesh(t, np.tile(hex_lin(color), (len(t), 1)), np.zeros(len(t))))
    return m.clean()


# ---------- decals ----------

def _ray_hits(origins, d, tris):
    """Nearest hit distance of rays (origins, shared dir d) against tris; inf if none."""
    v0, v1, v2 = tris[:, 0], tris[:, 1], tris[:, 2]
    e1, e2 = v1 - v0, v2 - v0
    p = np.cross(d, e2)
    det = (e1 * p).sum(1)
    ok = np.abs(det) > 1e-12
    inv = np.where(ok, 1 / np.where(ok, det, 1), 0)
    s = origins[:, None, :] - v0[None]
    u = (s * p[None]).sum(2) * inv
    q = np.cross(s, e1[None])
    v = (q * d).sum(2) * inv
    t = (q * e2[None]).sum(2) * inv
    hit = ok & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > 0)
    t = np.where(hit, t, np.inf)
    return t.min(1)


def _split(tri2d, maxlen):
    out, stack = [], [np.asarray(tri2d, float)]
    while stack:
        t = stack.pop()
        e = [np.linalg.norm(t[(i + 1) % 3] - t[i]) for i in range(3)]
        i = int(np.argmax(e))
        if e[i] <= maxlen:
            out.append(t)
            continue
        a, b, c = t[i], t[(i + 1) % 3], t[(i + 2) % 3]
        m = (a + b) / 2
        stack += [np.array([a, m, c]), np.array([m, b, c])]
    return out


VIEWS = {
    # name: (ray dir, (u, v) -> point on a plane outside the car), u = viewer's right, v = up
    'left': (np.array([-1.0, 0, 0]), lambda u, v: (4.0, v, -u)),
    'right': (np.array([1.0, 0, 0]), lambda u, v: (-4.0, v, u)),
    'hood': (np.array([0, -1.0, 0]), lambda u, v: (u, 4.0, -v)),   # read from in front of the car
    'trunk': (np.array([0, -1.0, 0]), lambda u, v: (-u, 4.0, v)),  # read from behind
    'front': (np.array([0, 0, -1.0]), lambda u, v: (u, v, 5.0)),
    'rear': (np.array([0, 0, 1.0]), lambda u, v: (-u, v, -5.0)),
}


def _clip(poly, axis, value, keep_below):
    out = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        ina = (a[axis] <= value) if keep_below else (a[axis] >= value)
        inb = (b[axis] <= value) if keep_below else (b[axis] >= value)
        if ina:
            out.append(a)
        if ina != inb:
            t = (value - a[axis]) / (b[axis] - a[axis])
            out.append(a + t * (b - a))
    return out


def cut_polys(polys, cuts):
    """Splits convex polygons along lines u = c or v = c (body creases), so a decal
    never bridges a crease and sinks into the body."""
    out = [np.asarray(p, float) for p in polys]
    for axis_name, c in cuts:
        axis = 0 if axis_name == 'u' else 1
        nxt = []
        for p in out:
            for below in (True, False):
                q = _clip(p, axis, c, below)
                if len(q) >= 3:
                    nxt.append(np.array(q))
        out = nxt
    return out


def dir_view(d):
    """A view looking along direction d (for decals that wrap round a corner)."""
    d = np.asarray(d, float)
    d = d / np.linalg.norm(d)
    right = np.cross(d, [0, 1, 0])
    right /= np.linalg.norm(right)
    up = np.cross(right, d)
    return d, (lambda u, v: tuple(-d * 6 + u * right + v * up)), right, up


def corner_polys(d, polys3d):
    """3D outline points -> (view, uv polygons) for a decal looking along d."""
    dv, plane, right, up = dir_view(d)
    return (dv, plane), [[(np.asarray(p) @ right, np.asarray(p) @ up) for p in poly] for poly in polys3d]


def corner_decal(target, d, pts3d, color, shine=0, layer=1, maxlen=0.06, thick=0.0, side_color=None):
    """Convex polygon given by approximate 3D points, projected along d onto the body."""
    dv, plane, right, up = dir_view(d)
    P = np.asarray(pts3d, float)
    uv = [(p @ right, p @ up) for p in P]
    return decal(target, (dv, plane), [uv], color, shine, layer, maxlen, base=0.010, thick=thick, side_color=side_color)


DECALS = []      # (group, Mesh) of every decal, for the overlap check
LOD_K = [1.0]    # far-away version: decals are cut this many times coarser
GROUP = ['misc']  # current group; set with `group(name)`


def group(name):
    GROUP[0] = name


def _project(target, d, plane, pts2d, off, view):
    origins = np.array([plane(u, v) for u, v in pts2d], float)
    dist = _ray_hits(origins, d, target.t)
    if np.isinf(dist).any():
        bad = np.asarray(pts2d)[np.isinf(dist)][:3]
        raise ValueError(f'decal on {view if isinstance(view, str) else "corner"} misses the body at (u, v) {np.round(bad, 3).tolist()}')
    return origins + (dist - off)[:, None] * d


def decal(target, view, polys, color, shine=1, layer=0, maxlen=0.12, base=0.008, cuts=(), thick=0.0, side_color=None):
    """Projects convex polygons (in the view's (u, v) plane, meters) onto `target` (Mesh).
    `layer` stacks decals 3 mm apart. `cuts` split the polygons along body creases first.
    `thick` raises the decal into a 3D slab with side walls (lamps, grille frames)."""
    d, plane = VIEWS[view] if isinstance(view, str) else view
    # The nose, tail and corners are curved, so their pieces stay finer than the flat sides'.
    flat = view in ('left', 'right', 'hood', 'trunk')
    maxlen = maxlen * (LOD_K[0] if flat or LOD_K[0] > 3.5 else min(LOD_K[0], 2.0))
    if LOD_K[0] > 3.5:
        thick = 0.0  # far away nobody sees the raised edges
    pieces = cut_polys(polys, cuts)
    tris2d = []
    for P in pieces:
        for k in range(1, len(P) - 1):
            tris2d += _split([P[0], P[k], P[k + 1]], maxlen)
    if not tris2d:
        return Mesh()
    off = base + 0.003 * layer
    pts2d = np.array(tris2d).reshape(-1, 2)
    hits = _project(target, d, plane, pts2d, off + thick, view)
    t = hits.reshape(-1, 3, 3)
    t = orient(t, np.tile(-d, (len(t), 1)))
    col = hex_lin(color)
    m = Mesh(t, np.tile(col, (len(t), 1)), np.full(len(t), shine))
    m.d[:], m.o[:] = d, off + thick
    DECALS.append((GROUP[0], m.clean()))
    if thick > 0:
        # side walls along the outline (edges not shared between pieces)
        edges = []
        for P in pieces:
            for i in range(len(P)):
                edges.append((P[i], P[(i + 1) % len(P)], P.mean(0)))
        def key(a, b):
            ka, kb = tuple(np.round(a, 4)), tuple(np.round(b, 4))
            return (ka, kb) if ka < kb else (kb, ka)
        count = {}
        for a, b, c in edges:
            count[key(a, b)] = count.get(key(a, b), 0) + 1
        walls, outs, offs = [], [], []
        for a, b, c in edges:
            if count[key(a, b)] > 1:
                continue
            n = max(1, int(np.ceil(np.linalg.norm(b - a) / maxlen)))
            ps = [a + (b - a) * k / n for k in range(n + 1)]
            lo = _project(target, d, plane, ps, off, view)
            hi = _project(target, d, plane, ps, off + thick, view)
            mid2 = (a + b) / 2
            for k in range(n):
                walls += [[lo[k], lo[k + 1], hi[k + 1]], [lo[k], hi[k + 1], hi[k]]]
                o3 = np.array(plane(*(mid2 + (mid2 - c) * 0.01))) - np.array(plane(*mid2))
                outs += [o3, o3]
                lo_, hi_ = off, off + thick
                offs += [[lo_, lo_, hi_], [lo_, hi_, hi_]]
        if walls:
            raw = np.array(walls)
            wt = orient(raw, np.array(outs))
            wo = np.array(offs)
            flipped = np.abs(wt[:, 0] - raw[:, 0]).max(1) > 1e-12
            wo[flipped] = wo[flipped][:, ::-1]
            wc = hex_lin(side_color or color)
            wm = Mesh(wt, np.tile(wc, (len(wt), 1)), np.full(len(wt), shine))
            wm.d[:], wm.o = d, wo
            m.add(wm)
    return m.clean()


# How far (m) the middle of a livery edge may dip toward the body, or stand off it, before the edge is cut in two
# (stacked pieces are 3 mm apart), and for the far versions.
SINK, FLOAT = 0.0025, 0.004
FAR_SINK, FAR_FLOAT = 0.010, 0.03


def snap(m, f, shell):
    """Shapes a mesh with `f`, then lays its decals back on the shaped shell at the height they had.
    The decals are cut coarse; an edge whose middle sinks into the body or stands off it is split
    and its middle laid on the body too, so the livery is only fine where the body bends."""
    on = np.abs(m.d).sum(1) > 0
    out = Mesh(f(m.t[~on]), m.c[~on], m.s[~on])
    if not on.any():
        m.__dict__.update(out.__dict__)
        return m
    normals = tri_normals(shell.t)
    t, c, s, D, O = f(m.t[on]), m.c[on], m.s[on], np.round(m.d[on], 6), m.o[on]
    fronts = {tuple(d): shell.t[(normals @ d) < -0.02] for d in np.unique(D, axis=0)}

    def height(P, d):
        """How far each point stands off the body, looking along `d` (inf: no body there)."""
        q, inv = np.unique(np.round(P, 5), axis=0, return_inverse=True)
        tris = fronts[tuple(d)]
        h = np.concatenate([_ray_hits(q[i:i + 400] - d * 0.25, d, tris) for i in range(0, len(q), 400)]) - 0.25
        return np.where(np.abs(h) < 0.09, h, np.inf)[inv.reshape(-1)]

    for d in fronts:
        d = np.array(d)
        ids = np.nonzero((D == d).all(1))[0]
        P, o = t[ids].reshape(-1, 3), O[ids].reshape(-1)
        h = height(P, d)
        ok = np.isfinite(h)
        P[ok] += (h[ok] - o[ok])[:, None] * d
        t[ids] = P.reshape(-1, 3, 3)
    far = LOD_K[0] > 3.5
    sink, stand = (FAR_SINK, FAR_FLOAT) if far else (SINK, FLOAT)
    for _ in range(1 if far else 4):
        mid, mo = (t + np.roll(t, -1, 1)) / 2, (O + np.roll(O, -1, 1)) / 2  # the middle of edge k -> k + 1
        cut = np.zeros((len(t), 3), bool)
        for d in fronts:
            d = np.array(d)
            ids = np.nonzero((D == d).all(1))[0]
            if not len(ids):
                continue
            P, o = mid[ids].reshape(-1, 3), mo[ids].reshape(-1)
            h = height(P, d)
            ok = np.isfinite(h)
            long_ = np.linalg.norm(t[ids] - np.roll(t[ids], -1, 1), axis=2).reshape(-1) > 0.03
            bad = ok & long_ & ((h < o - sink) | (h > o + stand))
            P[bad] += (h[bad] - o[bad])[:, None] * d
            mid[ids], cut[ids] = P.reshape(-1, 3, 3), bad.reshape(-1, 3)
        if not cut.any():
            break
        T, K, OO = [], [], []
        for i in np.nonzero(cut.any(1))[0]:
            # walk round the triangle with its new middles, and fan it from a middle
            ring_ = []
            for k in range(3):
                ring_.append((t[i, k], O[i, k], False))
                if cut[i, k]:
                    ring_.append((mid[i, k], mo[i, k], True))
            first = next(j for j, r in enumerate(ring_) if r[2])
            ring_ = ring_[first:] + ring_[:first]
            if cut[i].all():
                a, A, b, B, c_, C_ = ring_
                parts = [(a, b, c_), (a, A, b), (b, B, c_), (c_, C_, a)]
            else:
                parts = [(ring_[0], ring_[j], ring_[j + 1]) for j in range(1, len(ring_) - 1)]
            for q in parts:
                T.append([v[0] for v in q])
                OO.append([v[1] for v in q])
                K.append(i)
        keep = ~cut.any(1)
        K = np.array(K)
        t, O = np.concatenate([t[keep], T]), np.concatenate([O[keep], OO])
        c, s, D = np.concatenate([c[keep], c[K]]), np.concatenate([s[keep], s[K]]), np.concatenate([D[keep], D[K]])
    m.__dict__.update(out.add(Mesh(t, c, s)).__dict__)
    return m


def strip(polyline, lo, hi):
    """Convex quads along a 2D polyline between offsets lo..hi (mitred joints)."""
    P = np.asarray(polyline, float)
    n = len(P)
    normals = []
    for i in range(n):
        if i == 0:
            dvec = P[1] - P[0]
        elif i == n - 1:
            dvec = P[-1] - P[-2]
        else:
            d0 = (P[i] - P[i - 1]) / np.linalg.norm(P[i] - P[i - 1])
            d1 = (P[i + 1] - P[i]) / np.linalg.norm(P[i + 1] - P[i])
            dvec = d0 + d1
        dvec = dvec / np.linalg.norm(dvec)
        nrm = np.array([-dvec[1], dvec[0]])
        if 0 < i < n - 1:
            d0 = (P[i] - P[i - 1]) / np.linalg.norm(P[i] - P[i - 1])
            nrm = nrm / max(0.3, abs(nrm @ np.array([-d0[1], d0[0]])))
        normals.append(nrm)
    quads = []
    for i in range(n - 1):
        a, b = P[i], P[i + 1]
        na, nb = normals[i], normals[i + 1]
        quads.append([a + na * lo, b + nb * lo, b + nb * hi, a + na * hi])
    return quads


def disc(cx, cy, r, n=12, rot=0.0):
    a = rot + np.arange(n) * 2 * np.pi / n
    return [list(zip(cx + r * np.cos(a), cy + r * np.sin(a)))]


def ring(cx, cy, r0, r1, n=12, rot=0.0):
    a = rot + np.arange(n + 1) * 2 * np.pi / n
    out = []
    for i in range(n):
        out.append([(cx + r1 * np.cos(a[i]), cy + r1 * np.sin(a[i])), (cx + r0 * np.cos(a[i]), cy + r0 * np.sin(a[i])),
                    (cx + r0 * np.cos(a[i + 1]), cy + r0 * np.sin(a[i + 1])), (cx + r1 * np.cos(a[i + 1]), cy + r1 * np.sin(a[i + 1]))])
    return out


# Block font: glyph rectangles on a 4 x 5 grid (x0, y0, x1, y1), plus advance.
FONT = {
    'T': ([(0, 4, 3.8, 5), (1.4, 0, 2.4, 4)], 3.8),
    'P': ([(0, 0, 1, 5), (1, 4, 3.2, 5), (3, 2.2, 4, 4.4), (1, 2, 3.2, 3)], 4),
    'O': ([(0, 0.4, 1, 4.6), (3, 0.4, 4, 4.6), (0.6, 0, 3.4, 1), (0.6, 4, 3.4, 5)], 4),
    'L': ([(0, 0, 1, 5), (1, 0, 3.6, 1)], 3.6),
    'I': ([(0, 0, 1, 5)], 1),
    'C': ([(0, 0.4, 1, 4.6), (0.6, 0, 3.8, 1), (0.6, 4, 3.8, 5)], 3.8),
    'E': ([(0, 0, 1, 5), (1, 0, 3.6, 1), (1, 4, 3.6, 5), (1, 2, 3, 3)], 3.6),
    'R': ([(0, 0, 1, 5), (1, 4, 3.2, 5), (3, 2.6, 4, 4.4), (1, 2, 3.2, 3), (2.8, 0, 3.9, 2.2)], 4),
    '-': ([(0.3, 2, 2.3, 3)], 2.6),
    '0': ([(0, 0.4, 1, 4.6), (3, 0.4, 4, 4.6), (0.6, 0, 3.4, 1), (0.6, 4, 3.4, 5)], 4),
    '1': ([(1.4, 0, 2.6, 5), (0.4, 3.6, 1.4, 4.6)], 3),
    '2': ([(0, 4, 3.4, 5), (3, 2.4, 4, 4.6), (0, 2, 3.6, 3), (0, 0, 1, 2.2), (1, 0, 4, 1)], 4),
    '3': ([(0, 4, 3.4, 5), (3, 0.4, 4, 4.6), (1, 2, 3.2, 3), (0, 0, 3.4, 1)], 4),
    '4': ([(0, 2, 1, 5), (1, 2, 3, 3), (3, 0, 4, 5)], 4),
    '5': ([(0, 4, 4, 5), (0, 2.4, 1, 4.2), (0, 2, 3.4, 3), (3, 0.4, 4, 2.6), (0, 0, 3.4, 1)], 4),
    'S': ([(0.6, 4, 4, 5), (0, 2.4, 1, 4.6), (0.6, 2, 3.4, 3), (3, 0.4, 4, 2.6), (0, 0, 3.4, 1)], 4),
    'W': ([(0, 0.6, 1, 5), (4, 0.6, 5, 5), (2, 0.6, 3, 3.4), (0.6, 0, 4.4, 1)], 5),
    'A': ([(0, 0, 1, 4.4), (3, 0, 4, 4.4), (0.6, 4, 3.4, 5), (1, 2, 3, 3)], 4),
    '6': ([(0, 0.4, 1, 4.6), (0.6, 4, 3.8, 5), (0.6, 0, 3.4, 1), (3, 0.4, 4, 2.6), (1, 2, 3.4, 3)], 4),
}


def text(s, u0, v0, height, center=True, gap=0.9):
    """Rectangles spelling `s` (block font), lower-left at (u0, v0), or centered on u0."""
    k = height / 5
    width = sum(FONT[ch][1] + gap for ch in s) - gap
    x = u0 - width * k / 2 if center else u0
    polys = []
    for ch in s:
        rects, adv = FONT[ch]
        for (a, b, c, d) in rects:
            polys.append([(x + a * k, v0 + b * k), (x + c * k, v0 + b * k), (x + c * k, v0 + d * k), (x + a * k, v0 + d * k)])
        x += (adv + gap) * k
    return polys


def rect(u0, v0, u1, v1):
    return [[(u0, v0), (u1, v0), (u1, v1), (u0, v1)]]


def smooth_path(points, iters=3):
    """Chaikin-smoothed polyline (keeps the end points)."""
    P = [np.asarray(p, float) for p in points]
    for _ in range(iters):
        Q = [P[0]]
        for a, b in zip(P[:-1], P[1:]):
            Q += [0.75 * a + 0.25 * b, 0.25 * a + 0.75 * b]
        Q.append(P[-1])
        P = Q
    return np.array(P)


def swoosh(points, widths, scale=1.0, iters=3, inner=None):
    """Smooth band of varying width: control points (z, y) with a half width at each.
    With `inner`, returns only the two edge strips between inner*w and scale*w."""
    P = smooth_path(points, iters if LOD_K[0] < 3.5 else 2)
    cl = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.asarray(points, float), axis=0), axis=1))]
    pl = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    W = np.interp(pl / pl[-1], cl / cl[-1], widths) * scale
    quads = []
    for i in range(len(P) - 1):
        a, b = P[i], P[i + 1]
        t = (b - a) / np.linalg.norm(b - a)
        n = np.array([-t[1], t[0]])
        ta = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)])
        ta /= np.linalg.norm(ta)
        tb = (P[min(i + 2, len(P) - 1)] - P[i])
        tb /= np.linalg.norm(tb)
        na, nb = np.array([-ta[1], ta[0]]), np.array([-tb[1], tb[0]])
        if inner is None:
            quads.append([a - na * W[i], b - nb * W[i + 1], b + nb * W[i + 1], a + na * W[i]])
        else:
            wi, wj = W[i] * inner / scale, W[i + 1] * inner / scale
            quads.append([a - na * W[i], b - nb * W[i + 1], b - nb * wj, a - na * wi])
            quads.append([a + na * wi, b + nb * wj, b + nb * W[i + 1], a + na * W[i]])
    return quads


def ball(c, r, color, shine=0, n=8):
    """Low poly sphere (joints for tubes)."""
    c = np.asarray(c, float)
    T = []
    lat = np.linspace(-np.pi / 2, np.pi / 2, n // 2 + 1)
    lon = np.linspace(0, 2 * np.pi, n + 1)
    for i in range(len(lat) - 1):
        for j in range(n):
            pts = []
            for a, b in ((lat[i], lon[j]), (lat[i], lon[j + 1]), (lat[i + 1], lon[j + 1]), (lat[i + 1], lon[j])):
                pts.append(c + r * np.array([np.cos(a) * np.cos(b), np.sin(a), np.cos(a) * np.sin(b)]))
            T += [[pts[0], pts[1], pts[2]], [pts[0], pts[2], pts[3]]]
    return solid(T, color, shine, c).clean()
