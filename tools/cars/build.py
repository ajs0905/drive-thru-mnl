"""The player's cars (the Showroom): converts IceMaan's free low poly cars (CC0, itch.io,
binary FBX, see public/models/CREDITS.md) into the game's car format.

    python3 tools/cars/build.py "<folder with the unzipped packs>" public/models/cars

The folder holds the three packs as they unzip: `Gc14_Coupe/`, `S64Compact_v1_C/` and
`A_R7/`. The packs aren't in the repo. Needs Python 3 with numpy and Pillow.

- Scale: the packs' cars are small (about 3.3 m long) and slim, so they're scaled by SCALE,
  most across and least along, to sit with the traffic and the cops (4.4 to 4.6 m long,
  1.9 to 2 m across the body). The wheels keep their shape: they're scaled by the height's
  share, to fill the arches.
- Axes: +Y up, +Z forward, +X to the car's left, meters, the origin on the ground under the
  middle of the body (same as the Sedan and the cops).
- Wheels: the packs' wheel files carry no placement, so each wheel goes in the middle of
  its arch, found from the body itself: the left side's paint is drawn as a side view, and
  a circle is fitted to each raised run of its bottom edge (the arch openings). The wheels
  are tucked in GAP inside the body's side there, and all four sit at one height.
- Ride height: the car is drawn as it sits at rest in the game. The springs give under the
  car's weight (src/car/spec.ts `restLift`), so the body sits SAG lower on its wheels than
  where they meet the ground; the whole car is lifted by SAG here, which puts the ground at
  y = SAG in the car's frame and each wheel in the middle of its arch once it has settled.
  The spec's `wheelY` stays the wheel radius (where the wheels are with the springs unloaded).
- Nodes: `car` > `body` (> `headlights`, `taillights`) and `wheelFL`, `wheelFR`, `wheelRL`,
  `wheelRR`, each wheel with its origin at its center (tools/cops/glbio.py writes them).
- Colors: the materials are baked into vertex colors with a `_SHINE` per vertex (0 matte,
  1 paint, 2 glass, 3 metal). The paint is each car's own color (PAINT below); the glass,
  lamps and rims take the colors the Sedan and the cops use.
- Number plates, and the Hot Hatch's tailgate: plates.py (it can also add them to models that
  are already built, without the packs).

Prints each car's numbers for its spec (src/car/playerCars.ts); tests/playerModels.test.ts
checks the files and the specs still match.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'cops'))
from glbio import auto_smooth, hex_lin, write_glb  # noqa: E402
import fbx  # noqa: E402
import plates  # noqa: E402

# Across, up, along (x, y, z).
SCALE = np.array([1.43, 1.38, 1.34])
WHEEL_SCALE = SCALE[1]
GAP = 0.02
# How far the springs give at rest: gravity / (4 wheels x suspensionStiffness 30), as restLift in src/car/spec.ts.
SAG = 9.81 / (4 * 30)

CARS = {
    'hot-hatch': dict(pack='Gc14_Coupe', body='Body/Gc14_Body_1.fbx', left='Rims/Gc14_Rims_1_L.fbx', right='Rims/Gc14_Rims_1_R.fbx', paint='#1f4f8f', one_exhaust=True),
    'compact-coupe': dict(pack='S64Compact_v1_C', body='Body/S64Compact_Body_1.fbx', left='Rims/Rims_3_L.fbx', right='Rims/Rims_3_R.fbx', paint='#c2561b'),
    'supercar': dict(pack='A_R7', body='Body/A_R7_Body_1.fbx', left='Rims/Rims_2_L.fbx', right='Rims/Rims_1_R.fbx', paint='#a8141c'),
}

# The tail lamps (m, from the lamp's outline in): the smoked edge, then red, a thin light line, red again; the reverse
# light's share of the lamp (its inner, lower corner) and the dark line round it.
LENS = dict(edge=0.013, line=(0.026, 0.036), reverse=(0.36, 0.46), divider=0.011)
HEAD_EDGE = 0.010

GLASS = '#1d1e30'
BLACK = '#1d1d1d'
HEAD = '#ece8dc'
TAIL = '#b31d1d'
TAIL_LINE = '#ff4a3d'
SMOKE = '#0e0b0d'
REVERSE = '#aab1bb'
RIM = '#b9bec6'


def body_role(name, diffuse, paint):
    """Where a body material goes: (part, color (linear), shine)."""
    n = name.lower()
    if n.startswith('headlight'):
        return 'headlights', hex_lin(HEAD), 0
    if n.startswith('rearlight') or n.startswith('rear_light'):
        return 'taillights', hex_lin(TAIL), 0
    if n == 'car':
        return 'body', hex_lin(paint), 1
    if n.startswith('glass'):
        return 'body', hex_lin(GLASS), 2
    if n.startswith('hood'):
        return 'body', hex_lin(BLACK), 1
    if n.startswith('exhaust'):
        return 'body', np.maximum(diffuse, 0.05), 3
    return 'body', np.maximum(diffuse, 0.012), 0


def wheel_role(name, diffuse):
    n = name.lower()
    if n.startswith('tire'):
        return hex_lin(BLACK), 0
    if n.startswith('rims') and not n.startswith('rims_det'):
        return hex_lin(RIM), 3
    return np.maximum(diffuse, 0.012), 3


def to_game(mesh):
    """A mesh's triangles in the game's frame, meters: the model's scale, rotation (X, then Y,
    then Z) and translation, from the packs' centimeters and Y-up, +X-forward file space."""
    rx, ry, rz = np.radians(mesh['rotation'])
    Rx = np.array([[1, 0, 0], [0, np.cos(rx), -np.sin(rx)], [0, np.sin(rx), np.cos(rx)]])
    Ry = np.array([[np.cos(ry), 0, np.sin(ry)], [0, 1, 0], [-np.sin(ry), 0, np.cos(ry)]])
    Rz = np.array([[np.cos(rz), -np.sin(rz), 0], [np.sin(rz), np.cos(rz), 0], [0, 0, 1]])
    p = (mesh['tris'] * np.array(mesh['scaling'])) @ (Rz @ Ry @ Rx).T + np.array(mesh['translation'])
    p = p / 100
    # file (forward, up, right) -> game (left, up, forward)
    return np.stack([-p[..., 2], p[..., 1], p[..., 0]], -1)


def arches(tris, is_paint, px=200):
    """The wheel arches: [(z, y, radius, body half width there)], front first."""
    side = tris[is_paint & (tris[..., 0].mean(1) > 0)]
    z0, top = tris[..., 2].min() - 0.1, tris[..., 1].max() + 0.1
    w = int((tris[..., 2].max() + 0.1 - z0) * px)
    img = Image.new('L', (w, int((top + 0.2) * px)), 0)
    draw = ImageDraw.Draw(img)
    for t in side:
        draw.polygon([((p[2] - z0) * px, (top - p[1]) * px) for p in t], fill=255)
    a = np.array(img) > 0
    zs = z0 + np.arange(a.shape[1]) / px
    bottom = np.array([(top - np.nonzero(c)[0].max() / px) if c.any() else np.nan for c in a.T])
    sill = np.nanpercentile(bottom, 30)
    idx = np.nonzero(bottom > sill + 0.08)[0]
    runs = [r for r in np.split(idx, np.nonzero(np.diff(idx) > 3)[0] + 1) if len(r) > 40]
    v = tris.reshape(-1, 3)
    out = []
    for r in runs:
        Z, Y = zs[r], bottom[r]
        cz, cy, c = np.linalg.lstsq(np.c_[2 * Z, 2 * Y, np.ones_like(Z)], Z ** 2 + Y ** 2, rcond=None)[0]
        radius = np.sqrt(c + cz ** 2 + cy ** 2)
        if 0.2 < radius < 0.35:
            near = (np.abs(v[:, 2] - cz) < 0.3) & (v[:, 1] < cy + 0.3)
            out.append((cz, cy, radius, np.abs(v[near][:, 0]).max()))
    if len(out) != 2:
        raise ValueError(f'expected two wheel arches, found {len(out)}')
    return sorted(out, key=lambda a: -a[0])


def one_exhaust(tris, is_exhaust):
    """Which triangles stay, with the two right-hand tips turned into one bigger one in their middle."""
    e = np.nonzero(is_exhaust)[0]
    x = tris[e].mean(1)[:, 0]
    right = e[x < 0]
    edge = np.median(tris[right][..., 0])
    inner = right[tris[right].mean(1)[:, 0] > edge]
    keep = np.ones(len(tris), bool)
    keep[e] = False
    keep[inner] = True
    p = tris[inner].reshape(-1, 3)
    mid = (p.min(0) + p.max(0)) / 2
    tris = tris.copy()
    tris[inner] = (tris[inner] - mid) * [1.3, 1.3, 1.0] + [edge, mid[1], mid[2]]
    return tris, keep


def cut(polys, f):
    """Splits polygons [(point, flat point)] where f(flat point) = 0: (f >= 0, f < 0)."""
    yes, no = [], []
    for poly in polys:
        a, b = [], []
        for (p, q), (p2, q2) in zip(poly, poly[1:] + poly[:1]):
            s, t = f(q), f(q2)
            (a if s >= 0 else b).append((p, q))
            if (s >= 0) != (t >= 0):
                k = s / (s - t)
                m = (p + (p2 - p) * k, q + (q2 - q) * k)
                a.append(m)
                b.append(m)
        if len(a) > 2:
            yes.append(a)
        if len(b) > 2:
            no.append(b)
    return yes, no


def lens(tris, tail):
    """A lamp cut into its pieces: [(part, triangles, color)]. Each side's lamp is laid flat and
    cut along lines that follow its outline, so the pieces stay flush."""
    out = {}

    def add(part, polys, color):
        t = [[p[0][0], p[i][0], p[i + 1][0]] for p in polys for i in range(1, len(p) - 1)]
        if t:
            out.setdefault((part, color), []).append(np.array(t))

    for side in (1, -1):
        T = tris[np.sign(tris.mean(1)[:, 0]) == side]
        n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]).sum(0)
        n /= np.linalg.norm(n)
        across = np.cross([0, 1, 0], n)
        across /= np.linalg.norm(across)
        across *= np.sign(across[0]) * side  # from the car's middle outward
        up = np.cross(n, across)
        up *= np.sign(up[1])
        flat = np.stack([T @ across, T @ up], -1)
        polys = [list(zip(a, b)) for a, b in zip(T, flat)]
        # the outline: a convex hull
        pts = sorted({tuple(np.round(p, 5)) for p in flat.reshape(-1, 2)})

        def half(ps):
            h = []
            for p in ps:
                while len(h) > 1 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 1e-7:
                    h.pop()
                h.append(p)
            return h[:-1]
        hull = np.array(half(pts) + half(pts[::-1]))
        edges = [(a, np.array([-(b - a)[1], (b - a)[0]]) / np.linalg.norm(b - a)) for a, b in zip(hull, np.roll(hull, -1, 0))]

        def inside(ps, depth):
            rest = []
            for a, nrm in edges:
                ps, off = cut(ps, lambda q, a=a, nrm=nrm: (q - a) @ nrm - depth)
                rest += off
            return ps, rest
        ps, edge = inside(polys, LENS['edge'] if tail else HEAD_EDGE)
        add('body', edge, SMOKE)
        if not tail:
            add('headlights', ps, HEAD)
            continue
        lo, hi = hull.min(0), hull.max(0)
        u1, v1 = lo + (hi - lo) * LENS['reverse']
        w = LENS['divider']
        red, corner = cut(ps, lambda q: q[0] - u1)
        more, corner = cut(corner, lambda q: q[1] - v1)
        red += more
        bar, corner = cut(corner, lambda q: q[0] - (u1 - w))
        bar2, corner = cut(corner, lambda q: q[1] - (v1 - w))
        add('body', bar + bar2, SMOKE)
        add('body', corner, REVERSE)
        # the lit reverse light lies just over its lens
        add('reverselights', [[(p + n * 0.004, q) for p, q in poly] for poly in corner], '#ffffff')
        a, b = LENS['line']
        ps, ring = inside(red, a)
        add('taillights', ring, TAIL)
        ps, line = inside(ps, b)
        add('taillights', line, TAIL_LINE)
        add('taillights', ps, TAIL)
    return [(part, np.concatenate(t), color) for (part, color), t in out.items()]


def build(name, packs, outdir):
    car = CARS[name]
    folder = os.path.join(packs, car['pack'])
    body = fbx.load(os.path.join(folder, car['body']))[0]
    tris = to_game(body)
    roles = [body_role(n, np.array(c), car['paint']) for n, c in body['materials']]
    mat = body['material']
    if car.get('one_exhaust'):
        tris, keep = one_exhaust(tris, np.array([body['materials'][m][0].lower() == 'exhaust' for m in mat]))
        tris, mat = tris[keep], mat[keep]
    is_paint = np.array([body['materials'][m][0].lower() == 'car' for m in mat])
    head = np.array([roles[m][0] == 'headlights' for m in mat])
    if tris[head][..., 2].mean() < 0:
        raise ValueError(f'{name}: the headlights should be at the front (+z)')

    wheels = {}
    for side, key in ((1, 'left'), (-1, 'right')):
        w = fbx.load(os.path.join(folder, car[key]))[0]
        wt = to_game(w)
        rim = np.array([w['materials'][m][0].lower().startswith('rims') for m in w['material']])
        if np.sign(wt[rim][..., 0].mean()) != side:
            raise ValueError(f'{name}: the {key} wheel should face outward')
        cols = [wheel_role(n, np.array(c)) for n, c in w['materials']]
        wheels[side] = (wt, np.array([cols[m][0] for m in w['material']]), np.array([cols[m][1] for m in w['material']]))
    radius = max(np.abs(wheels[s][0][..., 1]).max() for s in wheels)
    half_width = max(np.abs(wheels[s][0][..., 0]).max() for s in wheels)

    (fz, fy, _, fhw), (rz, ry, _, rhw) = arches(tris, is_paint)
    hub = (fy + ry) / 2
    # On the ground, centered along the body.
    shift = np.array([0, radius - hub, -(tris[..., 2].max() + tris[..., 2].min()) / 2])
    tris = (tris + shift) * SCALE + np.array([0, SAG, 0])
    sx, sy, sz = SCALE
    front = fhw * sx - half_width * WHEEL_SCALE - GAP
    rear = rhw * sx - half_width * WHEEL_SCALE - GAP
    spots = {'wheelFL': (front, fz), 'wheelFR': (-front, fz), 'wheelRL': (rear, rz), 'wheelRR': (-rear, rz)}
    spots = {k: (x, radius * WHEEL_SCALE + SAG, (z + shift[2]) * sz) for k, (x, z) in spots.items()}

    parts, children = {}, []
    names = [n.lower() for n, _ in body['materials']]
    pieces = {p: [] for p in ('body', 'headlights', 'taillights', 'reverselights')}
    sel = np.array([roles[m][0] == 'body' for m in mat])
    t = tris[sel]
    pieces['body'].append((t, np.array([roles[m][1] for m in mat[sel]]), np.array([roles[m][2] for m in mat[sel]], float), auto_smooth(t, 30)))
    for lamp in ('headlights', 'taillights'):
        sel = np.array([roles[m][0] == lamp for m in mat])
        for part, t, color in lens(tris[sel], lamp == 'taillights'):
            pieces[part].append((t, np.tile(hex_lin(color), (len(t), 1)), np.full(len(t), 2.0 if color == REVERSE else 0.0), auto_smooth(t, 30)))
    for part, ps in pieces.items():
        parts[part] = tuple(np.concatenate([p[i] for p in ps]) for i in range(4))
        if part != 'body':
            children.append((part, None, []))
    parts['body'] = plates.dress(name, *parts['body'])
    tree = [('body', None, children)]
    for wname, (x, y, z) in spots.items():
        wt, col, sh = wheels[1 if x > 0 else -1]
        wt = wt * WHEEL_SCALE
        parts[wname] = (wt, col, sh, auto_smooth(wt, 40))
        tree.append((wname, (x, y, z), []))
    path = os.path.join(outdir, f'{name}.glb')
    size = write_glb(path, parts, tree)

    # Numbers for the spec (src/car/playerCars.ts).
    allb = tris.reshape(-1, 3)
    glass = tris[np.array([roles[m][2] == 2 for m in mat])].reshape(-1, 3)
    total = sum(len(v[0]) for v in parts.values())
    print(f'{name}: {total} tris, {size / 1024:.0f} KB')
    print(f'  size: length {np.ptp(allb[:, 2]):.3f}, width {np.ptp(allb[:, 0]):.3f}, height {allb[:, 1].max() - SAG:.3f} (all heights below are in the car\'s frame, the ground at {SAG:.4f})')
    print(f'  body half width at the arches {fhw * sx:.3f} / {rhw * sx:.3f}, bottom of the paint {tris[is_paint][..., 1].min():.3f}')
    print(f'  wheels: radius {radius * WHEEL_SCALE:.4f}, front ({spots["wheelFL"][0]:.4f}, {spots["wheelFL"][2]:.4f}), rear ({spots["wheelRL"][0]:.4f}, {spots["wheelRL"][2]:.4f})')
    print(f'  glass: x {glass[:, 0].max():.3f}, y {glass[:, 1].min():.3f} to {glass[:, 1].max():.3f}, z {glass[:, 2].min():.3f} to {glass[:, 2].max():.3f}; roof {allb[:, 1].max():.3f}')
    return path


if __name__ == '__main__':
    packs, outdir = sys.argv[1], sys.argv[2]
    os.makedirs(outdir, exist_ok=True)
    for c in sys.argv[3:] or CARS:
        build(c, packs, outdir)
