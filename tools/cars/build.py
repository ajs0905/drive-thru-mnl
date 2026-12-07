"""The player's cars (the CARS tab): converts IceMaan's free low poly cars (CC0, itch.io,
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

# Across, up, along (x, y, z).
SCALE = np.array([1.43, 1.38, 1.34])
WHEEL_SCALE = SCALE[1]
GAP = 0.02
# How far the springs give at rest: gravity / (4 wheels x suspensionStiffness 30), as restLift in src/car/spec.ts.
SAG = 9.81 / (4 * 30)

CARS = {
    'hot-hatch': dict(pack='Gc14_Coupe', body='Body/Gc14_Body_1.fbx', left='Rims/Gc14_Rims_1_L.fbx', right='Rims/Gc14_Rims_1_R.fbx', paint='#1f4f8f'),
    'compact-coupe': dict(pack='S64Compact_v1_C', body='Body/S64Compact_Body_1.fbx', left='Rims/Rims_3_L.fbx', right='Rims/Rims_3_R.fbx', paint='#c2561b'),
    'supercar': dict(pack='A_R7', body='Body/A_R7_Body_1.fbx', left='Rims/Rims_2_L.fbx', right='Rims/Rims_1_R.fbx', paint='#a8141c'),
}

GLASS = '#1d1e30'
BLACK = '#1d1d1d'
HEAD = '#ece8dc'
TAIL = '#b31d1d'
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


def ray_z(tris, x, y, toward):
    """Where a ray along z (from far behind, toward +z if `toward` > 0) first meets the triangles at (x, y)."""
    a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
    # barycentric in the xy plane
    d = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1])
    ok = np.abs(d) > 1e-12
    d = np.where(ok, d, 1)
    l1 = ((b[:, 1] - c[:, 1]) * (x - c[:, 0]) + (c[:, 0] - b[:, 0]) * (y - c[:, 1])) / d
    l2 = ((c[:, 1] - a[:, 1]) * (x - c[:, 0]) + (a[:, 0] - c[:, 0]) * (y - c[:, 1])) / d
    l3 = 1 - l1 - l2
    hit = ok & (l1 >= 0) & (l2 >= 0) & (l3 >= 0)
    z = l1 * a[:, 2] + l2 * b[:, 2] + l3 * c[:, 2]
    z = z[hit]
    return (z.min() if toward > 0 else z.max()) if len(z) else None


def build(name, packs, outdir):
    car = CARS[name]
    folder = os.path.join(packs, car['pack'])
    body = fbx.load(os.path.join(folder, car['body']))[0]
    tris = to_game(body)
    roles = [body_role(n, np.array(c), car['paint']) for n, c in body['materials']]
    mat = body['material']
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
    for part in ('body', 'headlights', 'taillights'):
        sel = np.array([roles[m][0] == part for m in mat])
        t = tris[sel]
        col = np.array([roles[m][1] for m in mat[sel]])
        sh = np.array([roles[m][2] for m in mat[sel]], float)
        parts[part] = (t, col, sh, auto_smooth(t, 30))
        if part != 'body':
            children.append((part, None, []))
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
    tail = parts['taillights'][0].reshape(-1, 3)
    tail_left = tail[tail[:, 0] > 0]
    rx_ = max(0.1, tail_left[:, 0].min() - 0.08)
    ry_ = tail_left[:, 1].mean() - 0.03
    rz_ = ray_z(parts['body'][0], rx_, ry_, 1)
    total = sum(len(v[0]) for v in parts.values())
    print(f'{name}: {total} tris, {size / 1024:.0f} KB')
    print(f'  size: length {np.ptp(allb[:, 2]):.3f}, width {np.ptp(allb[:, 0]):.3f}, height {allb[:, 1].max() - SAG:.3f} (all heights below are in the car\'s frame, the ground at {SAG:.4f})')
    print(f'  body half width at the arches {fhw * sx:.3f} / {rhw * sx:.3f}, bottom of the paint {tris[is_paint][..., 1].min():.3f}')
    print(f'  wheels: radius {radius * WHEEL_SCALE:.4f}, front ({spots["wheelFL"][0]:.4f}, {spots["wheelFL"][2]:.4f}), rear ({spots["wheelRL"][0]:.4f}, {spots["wheelRL"][2]:.4f})')
    print(f'  glass: x {glass[:, 0].max():.3f}, y {glass[:, 1].min():.3f} to {glass[:, 1].max():.3f}, z {glass[:, 2].min():.3f} to {glass[:, 2].max():.3f}; roof {allb[:, 1].max():.3f}')
    print(f'  reverse lamp: x {rx_:.3f}, y {ry_:.3f}, z {rz_ - 0.008 if rz_ is not None else float("nan"):.3f}')
    return path


if __name__ == '__main__':
    packs, outdir = sys.argv[1], sys.argv[2]
    os.makedirs(outdir, exist_ok=True)
    for c in sys.argv[3:] or CARS:
        build(c, packs, outdir)
