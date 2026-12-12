"""Detailed low poly wheels, one design per car.

Wheel space: axle along X, the outer face toward +X (a left wheel); right wheels are
mirrored. Origin at the hub center, like the pack's wheel nodes (outer face at +0.09 m
for a 0.27 m wide wheel).
"""
import numpy as np

from geom import Mesh, orient, quad
from glbio import hex_lin

N = 28  # segments around the wheel (the pack wheel had 10)


def _mesh(tris, outward, color, shine):
    t = orient(np.asarray(tris, float), np.asarray(outward, float))
    return Mesh(t, np.tile(hex_lin(color), (len(t), 1)), np.full(len(t), shine))


def lathe(profile, center, color, shine, n=N, inward=False):
    """Revolves (x, r) points round the X axis. Faces point away from `center` (x, r)
    in the profile plane, or toward the axis with inward=True."""
    P = np.asarray(profile, float)
    ang = np.arange(n + 1) * 2 * np.pi / n
    T, O = [], []
    for i in range(len(P) - 1):
        (x0, r0), (x1, r1) = P[i], P[i + 1]
        for a, b in zip(ang[:-1], ang[1:]):
            p00 = (x0, r0 * np.cos(a), r0 * np.sin(a))
            p01 = (x0, r0 * np.cos(b), r0 * np.sin(b))
            p10 = (x1, r1 * np.cos(a), r1 * np.sin(a))
            p11 = (x1, r1 * np.cos(b), r1 * np.sin(b))
            m = (a + b) / 2
            xm, rm = (x0 + x1) / 2, (r0 + r1) / 2
            if inward:
                o = (0, -np.cos(m), -np.sin(m))
            else:
                o = (xm - center[0], (rm - center[1]) * np.cos(m), (rm - center[1]) * np.sin(m))
            for tri in quad(p00, p01, p11, p10):
                T.append(tri)
                O.append(o)
    return _mesh(T, O, color, shine)


def disc_x(x, r0, r1, color, shine, n=N, facing=1):
    """Flat annulus (or disc when r0 = 0) at x, facing +X (or -X)."""
    ang = np.arange(n + 1) * 2 * np.pi / n
    T = []
    for a, b in zip(ang[:-1], ang[1:]):
        if r0 <= 0:
            T.append([(x, 0, 0), (x, r1 * np.cos(a), r1 * np.sin(a)), (x, r1 * np.cos(b), r1 * np.sin(b))])
        else:
            T += quad((x, r0 * np.cos(a), r0 * np.sin(a)), (x, r1 * np.cos(a), r1 * np.sin(a)),
                      (x, r1 * np.cos(b), r1 * np.sin(b)), (x, r0 * np.cos(b), r0 * np.sin(b)))
    return _mesh(T, np.tile([facing, 0, 0], (len(T), 1)), color, shine)


def hexa(corners, color, shine):
    """Closed 8-corner block: corners = 4 back (x low) then 4 front, same order."""
    c = np.asarray(corners, float)
    b, f = c[:4], c[4:]
    T = quad(*b) + quad(*f)
    for i in range(4):
        j = (i + 1) % 4
        T += quad(b[i], b[j], f[j], f[i])
    T = np.array(T)
    return _mesh(T, T.mean(1) - c.mean(0), color, shine)


def spoke(angle, r_in, r_out, w_in, w_out, x_in, x_out, thick, color, shine):
    """A tapered spoke from the hub (r_in, x_in) to the rim (r_out, x_out)."""
    d = np.array([0, np.cos(angle), np.sin(angle)])
    s = np.array([0, -np.sin(angle), np.cos(angle)])
    pts = []
    for dx in (-thick, 0.0):
        pts += [np.array([x_in + dx, 0, 0]) + d * r_in - s * w_in / 2,
                np.array([x_out + dx, 0, 0]) + d * r_out - s * w_out / 2,
                np.array([x_out + dx, 0, 0]) + d * r_out + s * w_out / 2,
                np.array([x_in + dx, 0, 0]) + d * r_in + s * w_in / 2]
    return hexa(pts, color, shine)


def block_on_tire(angle, r, x0, x1, h, length, color):
    d = np.array([0, np.cos(angle), np.sin(angle)])
    s = np.array([0, -np.sin(angle), np.cos(angle)])
    pts = []
    for rr in (r - 0.01, r + h):
        pts += [np.array([x0, 0, 0]) + d * rr - s * length / 2, np.array([x1, 0, 0]) + d * rr - s * length / 2,
                np.array([x1, 0, 0]) + d * rr + s * length / 2, np.array([x0, 0, 0]) + d * rr + s * length / 2]
    return hexa(pts, color, 0)


DESIGNS = {
    # rim size as a share of the radius, spoke layout, colors
    'sedan': dict(rim=0.64, kind='double', count=5, spread=0.16, w=(0.030, 0.024), color='#3a3f45', lip='#4a5058',
                  cap='#151617', concave=0.012, rotor='#7d8187'),
    'tuner': dict(rim=0.70, kind='single', count=10, w=(0.026, 0.020), color='#b38b3a', lip='#cfae62',
                  cap='#2a2b2e', concave=0.024, rotor='#7d8187'),
    'suv': dict(rim=0.56, kind='wide', count=6, w=(0.055, 0.085), color='#1f2124', lip='#2b2e32',
                cap='#2b2e32', concave=0.0, rotor='#5f6368', beadlock=True, tread=True),
    'light-suv': dict(rim=0.64, kind='split', count=6, spread=0.20, w=(0.042, 0.022), color='#c3c8ce', lip='#d6dade',
                      cap='#2a2c30', concave=0.016, rotor='#7d8187'),
    'interceptor': dict(rim=0.72, kind='split', count=6, spread=0.14, w=(0.034, 0.020), color='#17181a', lip='#26282b',
                        cap='#0f1011', concave=0.030, rotor='#8a8e94'),
}


def make_wheel(radius, width, design, lod=False):
    D = DESIGNS[design]
    n_ = 12 if lod else N
    xo = 0.09 * width / 0.27
    xi = xo - width
    rim_r = radius * D['rim']
    m = Mesh()
    tire = '#1b1b1c'
    # tire: rounded tread and bulged sidewalls
    sw = radius - rim_r
    prof = [(xi + 0.014, rim_r - 0.004), (xi + 0.002, rim_r + 0.25 * sw), (xi - 0.004, rim_r + 0.62 * sw), (xi + 0.012, radius - 0.016),
            (xi + 0.035, radius), (xo - 0.035, radius), (xo - 0.012, radius - 0.016), (xo + 0.004, rim_r + 0.62 * sw),
            (xo - 0.002, rim_r + 0.25 * sw), (xo - 0.014, rim_r - 0.004)]
    if lod:  # simpler tire cross-section far away
        prof = [prof[0], prof[2], prof[4], prof[5], prof[7], prof[9]]
    m.add(lathe(prof, ((xi + xo) / 2, (rim_r + radius) / 2), tire, 0, n=n_))
    if D.get('tread') and not lod:
        for k in range(22):
            a = k * 2 * np.pi / 22
            off = 0.035 if k % 2 else -0.035
            c = (xi + xo) / 2 + off
            m.add(block_on_tire(a, radius, c - width * 0.27, c + width * 0.27, 0.018, 0.075, tire))
    # rim: outer lip, barrel seen through the spokes, dark dish behind
    face = xo - 0.022
    m.add(lathe([(xo - 0.010, rim_r + 0.006), (face + 0.004, rim_r - 0.010)], (face - 0.05, rim_r + 0.05), D['lip'], 3, n=n_))
    m.add(lathe([(face + 0.004, rim_r - 0.010), (xi + 0.03, rim_r - 0.016)], (0, 0), '#2b2d30', 0, inward=True, n=n_))
    m.add(disc_x(xi + 0.03, 0, rim_r - 0.012, '#1e1f21', 0, n=n_))
    # brake disc and hub hat
    rotor_x = face - 0.075 - D['concave']
    m.add(disc_x(rotor_x, rim_r * 0.30, rim_r * 0.84, D['rotor'], 3, n=n_))
    if not lod:
        m.add(disc_x(rotor_x - 0.012, rim_r * 0.30, rim_r * 0.84, D['rotor'], 3, facing=-1))
        m.add(lathe([(rotor_x, rim_r * 0.84), (rotor_x - 0.012, rim_r * 0.84)], (rotor_x - 0.006, 0), D['rotor'], 3))
    m.add(disc_x(rotor_x + 0.004, 0, rim_r * 0.30, '#3a3c40', 0))
    # spokes
    r_hub, r_out = rim_r * 0.24, rim_r - 0.008
    x_hub, x_rim = face - D['concave'], face
    n = D['count']
    for k in range(n):
        a = k * 2 * np.pi / n
        if D['kind'] == 'double':
            for s in (-1, 1):
                m.add(spoke(a + s * D['spread'] / 2, r_hub, r_out, D['w'][0], D['w'][1], x_hub, x_rim, 0.022, D['color'], 3))
        elif D['kind'] == 'split':
            r_mid = rim_r * 0.55
            m.add(spoke(a, r_hub, r_mid, D['w'][0], D['w'][0] * 1.1, x_hub, (x_hub + x_rim) / 2 + 0.004, 0.024, D['color'], 3))
            for s in (-1, 1):
                m.add(spoke(a + s * D['spread'] / 2, r_mid - 0.01, r_out, D['w'][1] * 1.2, D['w'][1], (x_hub + x_rim) / 2 + 0.004, x_rim, 0.022, D['color'], 3))
        else:
            m.add(spoke(a, r_hub, r_out, D['w'][0], D['w'][1], x_hub, x_rim, 0.024 if D['kind'] == 'wide' else 0.02, D['color'], 3))
    # hub, center cap, lug nuts
    m.add(lathe([(x_hub - 0.03, r_hub + 0.004), (x_hub + 0.004, r_hub + 0.004), (x_hub + 0.010, r_hub * 0.6)], (x_hub - 0.03, 0), D['color'], 3, n=8 if lod else 16))
    m.add(disc_x(x_hub + 0.010, 0, r_hub * 0.6, D['cap'], 1, n=16))
    for k in range(0 if lod else 5):
        a = k * 2 * np.pi / 5 + np.pi / 5
        c = np.array([0, np.cos(a), np.sin(a)]) * r_hub * 0.75
        s = 0.013
        pts = [c + (x_hub - 0.005, -s, -s), c + (x_hub - 0.005, s, -s), c + (x_hub - 0.005, s, s), c + (x_hub - 0.005, -s, s),
               c + (x_hub + 0.012, -s, -s), c + (x_hub + 0.012, s, -s), c + (x_hub + 0.012, s, s), c + (x_hub + 0.012, -s, s)]
        m.add(hexa(pts, '#9aa0a8', 3))
    if D.get('beadlock') and not lod:
        for k in range(16):
            a = k * 2 * np.pi / 16
            c = np.array([0, np.cos(a), np.sin(a)]) * (rim_r - 0.004)
            s = 0.009
            pts = [c + (xo - 0.012, -s, -s), c + (xo - 0.012, s, -s), c + (xo - 0.012, s, s), c + (xo - 0.012, -s, s),
                   c + (xo + 0.002, -s, -s), c + (xo + 0.002, s, -s), c + (xo + 0.002, s, s), c + (xo + 0.002, -s, s)]
            m.add(hexa(pts, '#9aa0a8', 3))
    return m.clean(), dict(face=face, rotor_x=rotor_x, rim_r=rim_r, x_hub=x_hub)


def caliper(design_info, radius, color):
    """Brake caliper for a left wheel at angle `a` (wheel space), fixed to the body."""
    rr = design_info['rim_r'] * 0.70
    x0 = design_info['rotor_x'] - 0.022
    x1 = design_info['rotor_x'] + 0.030
    m = Mesh()
    angs = np.linspace(-0.42, 0.42, 4)
    for a0, a1 in zip(angs[:-1], angs[1:]):
        pts = []
        for x in (x0, x1):
            for (a, r) in ((a0, rr - 0.04), (a0, rr + 0.045), (a1, rr + 0.045), (a1, rr - 0.04)):
                pts.append((x, r * np.cos(a), r * np.sin(a)))
        m.add(hexa(pts, color, 1))
    return m
