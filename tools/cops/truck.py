"""The Armored Truck, the rammer at alert 5 (build.py has the shared parts, passed in as `B`).

Our own design after a city SWAT team's armored truck: a wide, low, heavy body of flat sloped armor
plates (no curves) on big truck wheels with duals at the back, angular flared fenders over them,
steel skirts and running boards, slit windows behind bar grates, a sloped hood with vents and grab
handles, external hinges, rivet rows and plate seams, a heavy steel bumper fitted across the nose,
headlamps sunk behind steel cages, a flat box rear with two doors,
grab bars, firing ports and a step, and a full roof cage with blue strobes all round, siren
speakers and antennas. Black with white SWAT and POLICE, all blue lights.
"""
import numpy as np

from geom import Mesh, box, decal, group, rect, text
from pickup import bulk
from wheels import make_wheel

NUMBER = 'CTP-61'
JET = '#17191d'
PANEL = '#202328'    # raised armor plates, a touch lighter than the hull
CHARCOAL = '#2c2f34'
STEEL = '#3b4047'    # grates, cages, braces
TEXT = '#f4f4f2'
DARK = '#0b0c0e'
RIVET = '#3a3e45'
AMBER = '#f0a020'

# design sizes (written at build.py's SCALE)
R = 0.58                        # tire radius
WF, WR = 1.85, -1.85            # axles
WY = R - 0.005
XS, XT = 1.22, 1.00             # hull side, roof edge (the upper plates slope in between)
YB, BELT, ROOF = 1.22, 1.55, 2.54
ZF, ZR = 2.85, -3.00            # fascia, rear face


def hull_section(z, ybelt, ytop, xs=XS, xt=XT, yb=YB):
    """One cross-section of the hull: vertical lower sides, plates sloping in above the belt, a flat top."""
    c = 0.06
    q = [(xs - c, yb), (xs, yb + c), (xs, ybelt), (xt, ytop - 0.10), (xt - 0.10, ytop)]
    pts = q + [(-x, y) for x, y in q[::-1]]
    return [(x, y, z) for x, y in pts]


def slab(z0, z1, y0, y1, x, c=0.05):
    """A solid lower block from z0 to z1 (chamfered bottom edges), full width."""
    q = [(x - c, y0), (x, y0 + c), (x, y1)]
    pts = q + [(-x, y) for x, y in q[::-1]]
    return [[(px, py, z) for px, py in pts] for z in (z0, z1)]


def fender(wz):
    """An angular flared fender: a trapezoid in side view, standing out from the hull and shrouding the tire's top."""
    out = []
    for dz, prof in ((-0.82, [(1.19, 1.00), (1.23, 1.00), (1.25, 1.30), (1.22, 1.34), (1.19, 1.34)]),
                     (-0.58, [(1.17, 0.90), (1.33, 0.90), (1.37, 1.22), (1.31, 1.36), (1.17, 1.36)]),
                     (0.58, [(1.17, 0.90), (1.33, 0.90), (1.37, 1.22), (1.31, 1.36), (1.17, 1.36)]),
                     (0.82, [(1.19, 1.00), (1.23, 1.00), (1.25, 1.30), (1.22, 1.34), (1.19, 1.34)])):
        out.append([(x, y, wz + dz) for x, y in prof])
    return out


def build(B, outdir):
    lod = B.LOD[0]
    B.SIDE_CUTS[:] = []

    # ---- the shell: the faceted hull, the lower blocks between the wheels, the fenders
    hull = bulk([hull_section(ZF, 1.62, 1.70, 1.14, 0.90),
                 hull_section(2.62, 1.66, 1.78, 1.21, 0.97),
                 hull_section(1.55, BELT, 1.92),
                 hull_section(1.00, BELT, ROOF),
                 hull_section(-2.92, BELT, ROOF),
                 hull_section(ZR, BELT - 0.02, ROOF - 0.06, XS - 0.03, XT - 0.03)], JET, 1)
    shell = Mesh().add(hull)
    shell.add(bulk(slab(ZF, 2.50, 0.56, YB + 0.01, 1.14), JET, 1))             # nose, behind the prow
    shell.add(bulk(slab(1.20, -1.20, 0.42, YB + 0.01, XS), JET, 1))           # between the wheels
    shell.add(bulk(slab(-2.50, ZR, 0.52, YB + 0.01, XS - 0.03), JET, 1))      # tail
    for wz in (WF, WR):
        for sx in (1, -1):
            f = fender(wz)
            shell.add(bulk([[(sx * x, y, z) for x, y, z in s] for s in f], PANEL, 1))

    spec = dict(
        top=[(ZF, 1.70), (1.55, 1.92), (1.00, ROOF), (ZR, ROOF)], crown=[(ZF, 0.01), (ZR, 0.01)], min_crown=0.01,
        wtop=[(ZF, 0.9), (ZR, 0.9)], belt=[(ZF, 1.6), (ZR, 1.5)], wbelt=[(ZF, 1.1), (ZR, 1.1)],
        sh=[(ZF, 1.3), (ZR, 1.3)], wsh=[(ZF, 1.15), (ZR, 1.15)], sill=[(ZF, 0.6), (ZR, 0.6)],
        wsill=[(ZF, 1.1), (ZR, 1.1)], bottom=[(ZF, 0.42), (ZR, 0.42)],
        arches=[(WF, WY, 0.65), (WR, WY, 0.65)], well_x=0.52, flare=0.0, taper=0.0, bow=0.0, cabin_bow=0.0,
        sag=0.0876, open=lambda _: shell, overlap_ok=('grate', 'window', 'door', 'plate', 'text', 'port'),
    )

    def colorize(seg, z, y, deck):
        return JET, 1

    def side(view, q):
        return B.side_poly(view, q)

    def grate(target, view, u0, v0, u1, v1, nh, nv, layer=6, r=0.014):
        """Thick bars over a window or port: a frame and bars across it (fewer far away)."""
        u0, u1 = sorted((u0, u1))
        conv = (lambda q: side(view, q)) if view in ('left', 'right') else (lambda q: q)
        f = 0.035
        bars = [[(u0, v0), (u1, v0), (u1, v0 + f), (u0, v0 + f)], [(u0, v1 - f), (u1, v1 - f), (u1, v1), (u0, v1)],
                [(u0, v0), (u0 + f, v0), (u0 + f, v1), (u0, v1)], [(u1 - f, v0), (u1, v0), (u1, v1), (u1 - f, v1)]]
        nh, nv = (min(nh, 1), max(1, nv // 2)) if lod else (nh, nv)
        for k in range(1, nh + 1):
            v = v0 + (v1 - v0) * k / (nh + 1)
            bars.append([(u0, v - r), (u1, v - r), (u1, v + r), (u0, v + r)])
        for k in range(1, nv + 1):
            u = u0 + (u1 - u0) * k / (nv + 1)
            bars.append([(u - r, v0), (u + r, v0), (u + r, v1), (u - r, v1)])
        return decal(target, view, [conv(q) for q in bars], STEEL, 3, layer, maxlen=0.25, thick=0.0 if lod else 0.03)

    def slit(target, view, u0, v0, u1, v1, nv):
        """A narrow window sunk in a dark frame, with a grate over it."""
        conv = (lambda q: side(view, q)) if view in ('left', 'right') else (lambda q: q)
        u0, u1 = sorted((u0, u1))
        m = Mesh()
        m.add(decal(target, view, [conv([(u0 - 0.05, v0 - 0.05), (u1 + 0.05, v0 - 0.05), (u1 + 0.05, v1 + 0.05), (u0 - 0.05, v1 + 0.05)])],
                    PANEL, 1, 1, maxlen=0.25, thick=0.0 if lod else 0.035))
        m.add(decal(target, view, [conv([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])], DARK, 0, 2, maxlen=0.25))
        m.add(decal(target, view, [conv([(u0 + 0.02, v0 + 0.02), (u1 - 0.02, v0 + 0.02), (u1 - 0.02, v1 - 0.02), (u0 + 0.02, v1 - 0.02)])], B.GLASS, 2, 3, maxlen=0.25))
        m.add(grate(target, view, u0, v0, u1, v1, 0, nv))
        return m

    def port(target, view, u, v, w=0.16, h=0.07):
        """A firing port: a small dark slit in a raised steel frame."""
        conv = (lambda q: side(view, q)) if view in ('left', 'right') else (lambda q: q)
        m = Mesh()
        m.add(decal(target, view, [conv([(u - w / 2 - 0.035, v - h / 2 - 0.035), (u + w / 2 + 0.035, v - h / 2 - 0.035),
                                          (u + w / 2 + 0.035, v + h / 2 + 0.035), (u - w / 2 - 0.035, v + h / 2 + 0.035)])], STEEL, 3, 1, thick=0.0 if lod else 0.025))
        m.add(decal(target, view, [conv([(u - w / 2, v - h / 2), (u + w / 2, v - h / 2), (u + w / 2, v + h / 2), (u - w / 2, v + h / 2)])], DARK, 0, 3))
        return m

    def rivets(points, size=0.03):
        m = Mesh()
        if lod:
            return m
        for p in points:
            m.add(box(p, (size, size, size), RIVET, 3))
        return m

    def handle(p0, p1, out, r=0.022):
        """A thick U grab handle standing off a plate by `out` (a vector)."""
        a, b = np.array(p0, float), np.array(p1, float)
        o = np.array(out, float)
        return B.pipe([tuple(a), tuple(a + o), tuple(b + o), tuple(b)], r, STEEL, 3, sides=8)

    def parts(shell, body, lamps):
        both = ((1, 'sirenRed'), (-1, 'sirenBlue'))
        # ---- sides
        for view, sx in (('left', 1), ('right', -1)):
            group('door')
            if not lod:
                body.add(B.seams(shell, [[(1.15, 0.44), (1.15, 2.30)], [(0.38, 0.44), (0.38, 2.50)]], w=0.014) if view == 'left' else Mesh())
            group('window')
            body.add(slit(shell, view, 1.02, 1.96, 0.50, 2.16, 3))               # the cab door's slit
            for z0, z1 in ((-0.20, -0.62), (-2.18, -2.60)):
                body.add(slit(shell, view, z0, 1.98, z1, 2.16, 3))
            group('port')
            for z in (-0.41, -2.39):
                body.add(port(shell, view, -z if view == 'left' else z, 1.66))
            # external hinges on the cab door's front edge, standing off it
            for y in (0.70, 1.30, 1.95) if not lod else ():
                body.add(box((sx * (XS + 0.03), y, 1.15), (0.06, 0.16, 0.10), PANEL, 1))
                body.add(B.pipe([(sx * (XS + 0.065), y - 0.09, 1.15), (sx * (XS + 0.065), y + 0.09, 1.15)], 0.022, STEEL, 3, sides=8))
            # grab handles beside the door and at the box's front corner
            body.add(handle((sx * XS, 0.95, 0.30), (sx * XS, 1.45, 0.30), (sx * 0.07, 0, 0)))
            body.add(handle((sx * XS, 0.95, -1.12), (sx * XS, 1.45, -1.12), (sx * 0.07, 0, 0)))
            # the steel skirt: a raised plate with two ribs, the running board below it
            body.add(box((sx * (XS + 0.025), 0.62, 0.0), (0.05, 0.36, 2.36), PANEL, 1))
            for y in (0.53, 0.71):
                body.add(box((sx * (XS + 0.055), y, 0.0), (0.02, 0.03, 2.30), STEEL, 3))
            body.add(box((sx * (XS + 0.10), 0.44, 0.0), (0.22, 0.05, 2.30), CHARCOAL, 0))
            body.add(box((sx * (XS + 0.10), 0.475, 0.0), (0.20, 0.02, 2.24), STEEL, 3))
            for z in (0.85, -0.85):
                body.add(box((sx * (XS + 0.04), 0.48, z), (0.12, 0.10, 0.10), DARK, 0))
            # plate seams and rivet rows along the belt and the skirt's top
            body.add(rivets([(sx * (XS + 0.012), BELT - 0.05, z) for z in np.arange(1.05, -2.95, -0.40)]))
            body.add(rivets([(sx * (XS + 0.06), 0.785, z) for z in np.arange(1.0, -1.05, -0.40)]))
        if not lod:
            body.add(B.seams(shell, [[(2.70, BELT - 0.01), (-2.95, BELT - 0.01)], [(-1.30, YB + 0.02), (-1.30, BELT - 0.02)]], w=0.014))
        group('text')
        body.add(B.side_text(shell, 'SWAT', -1.41, 1.80, 0.30, TEXT))
        body.add(B.side_text(shell, 'POLICE', -0.47, 0.88, 0.20, TEXT))
        group('unit')
        body.add(B.side_text(shell, NUMBER, 0.77, 1.36, 0.09, TEXT))
        # ---- the windshield: two narrow slits sunk in a thick sloped plate
        group('window')
        for sx in (1, -1):
            body.add(slit(shell, 'front', sx * 0.10, 2.14, sx * 0.86, 2.36, 4))
        # ---- the hood: a raised plate, vents, rivets, grab handles, the text
        group('plate')
        body.add(decal(shell, 'hood', [[(-0.86, -2.78), (0.86, -2.78), (0.90, -1.70), (-0.90, -1.70)]], PANEL, 1, 0, maxlen=0.3, thick=0.0 if lod else 0.03))
        group('vents')
        for sx in (1, -1):
            for k in range(3 if not lod else 1):
                v0 = -2.30 + k * 0.16
                body.add(decal(shell, 'hood', [[(sx * 0.30, v0), (sx * 0.74, v0), (sx * 0.74, v0 + 0.08), (sx * 0.30, v0 + 0.08)][::sx]], DARK, 0, 3, maxlen=0.2))
        group('text')
        body.add(decal(shell, 'hood', text('SWAT', 0, -2.68, 0.15), TEXT, 1, 3, cuts=[('u', 0.0)]))
        hy = lambda z: 1.70 + (1.92 - 1.70) * (ZF - z) / (ZF - 1.55)
        for sx in (1, -1):
            body.add(handle((sx * 0.62, hy(1.80) + 0.02, 1.80), (sx * 0.95, hy(1.80) + 0.02, 1.80), (0, 0.08, 0)))
            body.add(rivets([(sx * x, hy(z) + 0.035, z) for x, z in ((0.86, 2.72), (0.88, 2.25), (0.89, 1.80))]))
        # ---- the fascia: headlamps sunk behind cages, a vent grille with the blue strobes, amber markers
        for sx in (1, -1):
            group(f'lamp{sx}')
            body.add(box((sx * 0.78, 1.40, ZF + 0.035), (0.46, 0.26, 0.07), DARK, 0))
            for x0 in (0.62, 0.80):
                lamps['headlights'].add(box((sx * (x0 + 0.07), 1.40, ZF + 0.071), (0.13, 0.13, 0.01), B.HEAD, 0))
            body.add(box((sx * 1.08, 1.40, ZF + 0.02), (0.08, 0.14, 0.04), DARK, 0))
            lamps['headlights'].add(box((sx * 1.08, 1.40, ZF + 0.042), (0.06, 0.10, 0.01), AMBER, 0))
            cage = [(sx * x, 1.40, ZF + 0.13) for x in (0.56, 1.00)]
            body.add(B.pipe([(sx * 0.56, 1.26, ZF + 0.07), cage[0], (sx * 0.56, 1.54, ZF + 0.07)], 0.018, STEEL, 3, sides=6))
            body.add(B.pipe([(sx * 1.00, 1.26, ZF + 0.07), cage[1], (sx * 1.00, 1.54, ZF + 0.07)], 0.018, STEEL, 3, sides=6))
            for x in (0.71, 0.85) if not lod else ():
                body.add(B.pipe([(sx * x, 1.27, ZF + 0.07), (sx * x, 1.40, ZF + 0.13), (sx * x, 1.53, ZF + 0.07)], 0.014, STEEL, 3, sides=6))
            body.add(B.pipe([(sx * 0.56, 1.40, ZF + 0.13), (sx * 1.00, 1.40, ZF + 0.13)], 0.016, STEEL, 3, sides=6))
        group('grille')
        body.add(box((0, 1.40, ZF + 0.025), (0.84, 0.26, 0.05), DARK, 0))
        for y in (1.31, 1.36, 1.44, 1.49) if not lod else (1.36, 1.44):
            body.add(box((0, y, ZF + 0.055), (0.80, 0.022, 0.02), STEEL, 3))
        for sx, node in both:
            lamps[node].add(box((sx * 0.21, 1.40, ZF + 0.056), (0.30, 0.05, 0.012), B.SIREN_BLUE, 0))
        # ---- the front bumper: a heavy steel bumper fitted across the nose, its ends wrapping back
        X = np.linspace(-1.24, 1.24, 9)
        k = lambda x: 0.16 * max(0.0, (abs(x) - 0.96) / 0.28) ** 1.3

        def bumper_sec(x):
            zb = ZF - 0.08
            zf = ZF + 0.22 - k(x)
            return [(x, 0.44, zb), (x, 0.44, zf - 0.04), (x, 0.48, zf), (x, 0.88, zf), (x, 0.92, zf - 0.05), (x, 0.92, zb)]
        body.add(bulk([bumper_sec(x) for x in X], CHARCOAL))
        # a steel strip along its face, and the plate in the middle
        body.add(B.pipe([(x, 0.58, ZF + 0.225 - k(x)) for x in np.linspace(-1.16, 1.16, 9)], 0.016, STEEL, 3, sides=6))
        fp = box((0, 0.74, ZF + 0.236), (0.42, 0.10, 0.012), B.PLATE, 0)
        if not lod:
            body.add(box((0, 0.74, ZF + 0.226), (0.48, 0.125, 0.02), DARK, 0))
            body.add(fp)
            body.add(decal(fp, 'front', text(NUMBER, 0, 0.709, 0.062), '#14161a', 0, 1, maxlen=0.1))
        # big armored mirrors on stalks
        for sx in (1, -1):
            body.add(B.pipe([(sx * 1.10, 2.00, 1.30), (sx * 1.38, 2.05, 1.30)], 0.02, STEEL, 3, sides=6))
            body.add(box((sx * 1.42, 1.98, 1.30), (0.10, 0.34, 0.16), DARK, 1))
        # ---- rear: two doors, hinges, slits, ports, grab bars, a step, caged lamps, the text
        group('door')
        if not lod:
            body.add(B.rear_seams(shell, [[(0.0, 0.58), (0.0, 2.36)], [(-0.98, 0.58), (-0.98, 2.36), (0.98, 2.36), (0.98, 0.58)]], w=0.014))
        for sx in (1, -1):
            group('window')
            body.add(slit(shell, 'rear', sx * 0.18, 1.98, sx * 0.80, 2.18, 3))
            group('port')
            body.add(port(shell, 'rear', sx * 0.49, 1.36))
            for y in (0.80, 1.55, 2.20) if not lod else ():
                body.add(box((sx * 1.00, y, ZR - 0.03), (0.08, 0.16, 0.06), PANEL, 1))
                body.add(B.pipe([(sx * 1.02, y - 0.09, ZR - 0.065), (sx * 1.02, y + 0.09, ZR - 0.065)], 0.022, STEEL, 3, sides=8))
            body.add(handle((sx * 1.12, 0.95, ZR), (sx * 1.12, 2.05, ZR), (0, 0, -0.08)))
            body.add(handle((sx * 0.10, 0.72, ZR), (sx * 0.10, 1.04, ZR), (0, 0, -0.06), r=0.018))
            group(f'tail{sx}')
            body.add(box((sx * 0.80, 0.80, ZR - 0.03), (0.30, 0.34, 0.06), DARK, 0))
            lamps['taillights'].add(box((sx * 0.80, 0.86, ZR - 0.061), (0.24, 0.14, 0.01), B.TAIL, 0))
            lamps['reverselights'].add(box((sx * 0.74, 0.72, ZR - 0.061), (0.10, 0.07, 0.01), '#ffffff', 0))
            body.add(box((sx * 0.74, 0.72, ZR - 0.058), (0.10, 0.07, 0.01), B.REVERSE_LENS, 2))
            body.add(box((sx * 0.87, 0.72, ZR - 0.058), (0.10, 0.07, 0.01), AMBER, 0))
            for x in (0.68, 0.80, 0.92) if not lod else (0.80,):
                body.add(B.pipe([(sx * x, 0.64, ZR - 0.04), (sx * x, 0.80, ZR - 0.11), (sx * x, 0.96, ZR - 0.04)], 0.013, STEEL, 3, sides=6))
        group('text')
        body.add(decal(shell, 'rear', text('SWAT', 0, 1.62, 0.24), TEXT, 1, 4, cuts=[('u', 0.0)]))
        body.add(decal(shell, 'rear', text('POLICE', 0, 1.13, 0.12), TEXT, 1, 4, cuts=[('u', 0.0)]))
        body.add(rivets([(x, BELT - 0.05, ZR - 0.012) for x in (-0.90, -0.45, 0.45, 0.90)]))
        # the step: a deep steel bumper with a tread, the plate in it
        body.add(bulk([[(x, 0.36, ZR + 0.05), (x, 0.36, ZR - 0.30), (x, 0.50, ZR - 0.34), (x, 0.56, ZR - 0.30), (x, 0.56, ZR + 0.05)]
                       for x in (-1.20, -0.98, 0.98, 1.20)], CHARCOAL))
        body.add(box((0, 0.57, ZR - 0.16), (2.0, 0.02, 0.26), STEEL, 3))
        if not lod:
            body.add(box((0, 0.45, ZR - 0.345), (0.48, 0.125, 0.02), DARK, 0))
            rp = box((0, 0.45, ZR - 0.357), (0.42, 0.10, 0.012), B.PLATE, 0)
            body.add(rp)
            body.add(decal(rp, 'rear', text(NUMBER, 0, 0.419, 0.062), '#14161a', 0, 1, maxlen=0.1))
        # ---- roof: a full-length cage, blue strobes all round it, siren speakers, antennas
        y1, y2 = ROOF + 0.12, ROOF + 0.30
        zf_, zr_ = 0.92, -2.88
        xr = XT - 0.12
        corners = [(xr, zf_), (xr, zr_), (-xr, zr_), (-xr, zf_)]
        for y in (y1, y2):
            ring_ = [(x, y, z) for x, z in corners]
            body.add(B.pipe(ring_ + [ring_[0]], 0.028, STEEL, 3, sides=8))
        for x in (xr, -xr):
            for z in np.linspace(zf_, zr_, 6 if not lod else 3):
                body.add(B.pipe([(x, ROOF, z), (x, y2, z)], 0.024, STEEL, 3, sides=6))
        for z in np.linspace(zf_, zr_, 9) if not lod else ():
            body.add(box((0, ROOF + 0.05, z), (2 * xr, 0.035, 0.06), STEEL, 3))
        # the front bar across the cage, all blue (black until it flashes)
        bar, lens = B.lightbar(zf_ + 0.12, ROOF, half=0.84, depth=0.26, height=0.10, foot=0.03)
        B.all_blue(bar, lens)
        body.add(bar)
        for k_, m in lens.items():
            lamps[k_].add(m)
        # strobe strips along the cage's top rail, both sides and the back
        for sx in (1, -1):
            for i, z in enumerate(np.linspace(zf_ - 0.45, zr_ + 0.30, 6)):
                body.add(box((sx * (xr + 0.01), y2 + 0.05, z), (0.07, 0.06, 0.30), DARK, 0))
                lamps['sirenRed' if (i + (sx > 0)) % 2 else 'sirenBlue'].add(box((sx * (xr + 0.048), y2 + 0.05, z), (0.008, 0.04, 0.26), B.SIREN_BLUE, 0))
        for i, x in enumerate((-0.50, 0.0, 0.50)):
            body.add(box((x, y2 + 0.05, zr_ - 0.01), (0.30, 0.06, 0.07), DARK, 0))
            lamps['sirenRed' if i % 2 else 'sirenBlue'].add(box((x, y2 + 0.05, zr_ - 0.048), (0.26, 0.04, 0.008), B.SIREN_BLUE, 0))
        # siren speakers on the cab roof, ahead of the bar
        for sx in (1, -1):
            body.add(box((sx * 0.42, ROOF + 0.10, 0.62), (0.30, 0.18, 0.20), DARK, 0, bevel=0.0 if lod else 0.02))
            body.add(box((sx * 0.42, ROOF + 0.10, 0.725), (0.24, 0.12, 0.012), CHARCOAL, 0))
        # antennas off the cage's back corners
        for sx in (1, -1):
            body.add(B.pipe([(sx * xr, y2, zr_ + 0.10), (sx * xr, y2 + 0.85, zr_ + 0.10)], 0.008, '#111214', 0, sides=5))
            body.add(box((sx * xr, y2 + 0.02, zr_ + 0.10), (0.06, 0.04, 0.06), DARK, 0))

    # front tires single, rear on duals: a second tire inside each rear one
    orig = B.wheel_set

    def duals(pos, radius, width, design):
        x, y, zf, zr = pos
        wf, _ = make_wheel(radius, 0.44, design, lod=lod)
        wr, _ = make_wheel(radius, 0.34, design, lod=lod)
        rear = Mesh().add(wr).add(Mesh(wr.t + np.array([-0.37, 0, 0]), wr.c, wr.s))
        xr_ = x + 0.06
        return {'wheelFL': ((x, y, zf), wf), 'wheelFR': ((-x, y, zf), B.mirror_x(wf)),
                'wheelRL': ((xr_, y, zr), rear), 'wheelRR': ((-xr_, y, zr), B.mirror_x(rear))}
    B.wheel_set = duals
    try:
        return B.assemble('armored-truck', spec, colorize, (1.06, WY, WF, WR), dict(radius=R, width=0.44, design='ram'), parts, outdir)
    finally:
        B.wheel_set = orig
