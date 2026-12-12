"""Small software renderer for previews of the game's car GLBs (flat shaded, z-buffer,
soft ground shadow). Usage: python3 -I render.py model.glb out.png [view ...]"""
import sys

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, __import__('os').path.dirname(__file__))
from glbio import read_glb, flat_normals  # noqa: E402

GLOW = {'headlights', 'taillights', 'sirenRed', 'sirenBlue'}


def load_world(path, lit=False):
    parts = read_glb(path)
    T, C, S, G, N = [], [], [], [], []
    for name, p in parts.items():
        m = p['matrix']
        t = p['tris'].reshape(-1, 3)
        t = (np.c_[t, np.ones(len(t))] @ m.T)[:, :3].reshape(-1, 3, 3)
        T.append(t)
        C.append(p['colors'].mean(1))
        S.append(p['shine'].mean(1))
        G.append(np.full(len(t), lit and name in GLOW))
        n = p.get('normals')
        if n is None:
            n = np.repeat(flat_normals(t)[:, None, :], 3, 1)
        else:
            n = (n.reshape(-1, 3) @ m[:3, :3].T).reshape(-1, 3, 3)
        N.append(n)
    return np.concatenate(T), np.concatenate(C), np.concatenate(S), np.concatenate(G), np.concatenate(N)


def lin_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def look_at(eye, target):
    f = target - eye
    f /= np.linalg.norm(f)
    r = np.cross(f, [0, 1, 0]) if abs(f[1]) < 0.98 else np.cross(f, [0, 0, -1])
    r /= np.linalg.norm(r)
    u = np.cross(r, f)
    return r, u, f


def render(tris, cols, shine, glow, normals, eye, target, size=(900, 600), fov=26, ss=2, bg=('#e9edf2', '#c9d1dc'), cull=True):
    W, H = size[0] * ss, size[1] * ss
    eye = np.asarray(eye, float)
    r, u, f = look_at(eye, np.asarray(target, float))
    sun = np.array([0.45, 0.85, 0.35])
    sun /= np.linalg.norm(sun)
    focal = (H / 2) / np.tan(np.radians(fov) / 2)

    def project(p):
        d = p - eye
        x, y, z = d @ r, d @ u, d @ f
        return np.stack([W / 2 + focal * x / z, H / 2 - focal * y / z, z], -1)

    # background gradient + ground plane with shadow
    top = np.array([int(bg[0][i:i + 2], 16) for i in (1, 3, 5)], float)
    bot = np.array([int(bg[1][i:i + 2], 16) for i in (1, 3, 5)], float)
    t = np.linspace(0, 1, H)[:, None, None]
    img = np.broadcast_to(top * (1 - t) + bot * t, (H, W, 3)).copy()

    # shadow: project tris to y=0 along sun, rasterize to a mask
    sh_t = tris - (tris[..., 1:2] / sun[1]) * sun
    mask = Image.new('L', (W, H), 0)
    from PIL import ImageDraw
    dr = ImageDraw.Draw(mask)
    ps = project(sh_t.reshape(-1, 3)).reshape(-1, 3, 3)
    for tri in ps:
        if (tri[:, 2] > 0.1).all():
            dr.polygon([(float(a), float(b)) for a, b, _ in tri], fill=255)
    mask = np.asarray(mask.filter(ImageFilter.GaussianBlur(5 * ss)), float) / 255
    img *= (1 - 0.35 * mask)[..., None]

    zbuf = np.full((H, W), np.inf)
    n = flat_normals(tris)
    centers = tris.mean(1)
    view = centers - eye
    view /= np.linalg.norm(view, axis=1, keepdims=True)
    back = ((n * view).sum(1) > 0) if cull else np.zeros(len(n), bool)
    # per-corner lighting from the stored (smooth) normals
    vn = normals.reshape(-1, 3).copy()
    vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-9)
    vp = tris.reshape(-1, 3)
    vv = vp - eye
    vv /= np.linalg.norm(vv, axis=1, keepdims=True)
    fl = (vn * vv).sum(1) > 0
    vn[fl] *= -1
    diff = np.clip(vn @ sun, 0, 1)
    sky = 0.5 + 0.5 * vn[:, 1]
    light = 0.38 + 0.22 * sky + 0.62 * diff
    vc = np.repeat(cols, 3, axis=0)
    vs = np.repeat(shine, 3)
    shade = vc * light[:, None]
    refl = vv - 2 * (vv * vn).sum(1, keepdims=True) * vn
    fres = (1 - np.clip(-(vv * vn).sum(1), 0, 1)) ** 3
    glint = np.clip(refl @ sun, 0, 1) ** 40
    gloss = np.isin(vs, [1, 2, 3])
    shade += (gloss * (0.10 * fres + 0.35 * glint * (vs != 2) + 0.12 * glint * (vs == 2)))[:, None]
    vg = np.repeat(glow, 3)
    shade = np.where(vg[:, None], vc * 1.25 + 0.05, shade)
    rgb = (lin_to_srgb(shade) * 255).reshape(-1, 3, 3)

    P = project(tris.reshape(-1, 3)).reshape(-1, 3, 3)
    for i in range(len(P)):
        a, b, c = P[i]
        if back[i] or min(a[2], b[2], c[2]) <= 0.05:
            continue
        x0, x1 = int(max(0, np.floor(min(a[0], b[0], c[0])))), int(min(W - 1, np.ceil(max(a[0], b[0], c[0]))))
        y0, y1 = int(max(0, np.floor(min(a[1], b[1], c[1])))), int(min(H - 1, np.ceil(max(a[1], b[1], c[1]))))
        if x1 < x0 or y1 < y0:
            continue
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        w0 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den
        w1 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den
        w2 = 1 - w0 - w1
        inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not inside.any():
            continue
        # perspective-correct depth: interpolate 1/z
        iz = w0 / a[2] + w1 / b[2] + w2 / c[2]
        z = 1 / iz
        sub = zbuf[y0:y1 + 1, x0:x1 + 1]
        win = inside & (z < sub)
        sub[win] = z[win]
        col = w0[..., None] * rgb[i, 0] + w1[..., None] * rgb[i, 1] + w2[..., None] * rgb[i, 2]
        img[y0:y1 + 1, x0:x1 + 1][win] = col[win]
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    return im.resize(size, Image.LANCZOS)


VIEWS = {
    'front34': lambda L: ((5.6, 2.3, 6.6), (0, 0.65, 0.2)),
    'rear34': lambda L: ((-5.4, 2.4, -6.8), (0, 0.65, -0.2)),
    'side': lambda L: ((10.5, 1.2, 0.0), (0, 0.72, 0.0)),
    'front': lambda L: ((0.0, 1.3, 8.5), (0, 0.72, 0)),
    'rear': lambda L: ((0.0, 1.1, -10.0), (0, 0.8, 0)),
    'top': lambda L: ((0.01, 12, 0.0), (0, 0, 0)),
    'arch': lambda L: ((3.2, 0.45, 2.6), (0.6, 0.55, 1.1)),
    'nose': lambda L: ((2.6, 1.35, 5.2), (0, 0.62, 1.7)),
    'tail': lambda L: ((-2.6, 1.45, -5.2), (0, 0.72, -1.7)),
}

if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    views = sys.argv[3:] or ['front34']
    data = load_world(src)
    ims = []
    for v in views:
        eye, tgt = VIEWS[v](None)
        ims.append(render(*data, eye, tgt))
    w, h = ims[0].size
    sheet = Image.new('RGB', (w * len(ims), h))
    for i, im in enumerate(ims):
        sheet.paste(im, (i * w, 0))
    sheet.save(out)
    print(out)
