"""The EV Hatchback, the chaser at alert 2: an electric patrol hatchback (build.py has the shared
parts, passed in as `B`). It wears the white two-stripe livery with red lettering, red and blue bars.
Our own shapes, no real car's face or badges."""
import numpy as np

from geom import box, decal, extrude_x, group, interp, rect, text


def hatch(B, outdir):
    """A small electric hatchback: short overhangs, a round closed nose (no grille, only a low intake),
    slim lamps, a tall cabin under a long flat roof, a steep hatch with one light line across it,
    a black floating C pillar, aero wheels."""
    lod = B.LOD[0]
    number = 'CTP-21'
    W = (0.845, 0.335, 1.38, -1.46)
    R = 0.40
    zf, zr = 2.20, -2.28
    spec = dict(
        top=[(zf, 0.66), (2.175, 0.75), (2.12, 0.82), (2.0, 0.875), (1.6, 0.93), (1.05, 0.985), (0.62, 1.25), (0.15, 1.53), (-0.20, 1.59),
             (-0.80, 1.58), (-1.30, 1.535), (-1.62, 1.45), (-1.92, 1.31), (-2.12, 1.17), (-2.22, 1.07), (-2.26, 0.98), (zr, 0.88)],
        crown=[(zf, 0.015), (1.05, 0.02), (0.15, 0.05), (-1.30, 0.05), (-1.92, 0.025), (zr, 0.015)],
        wtop=[(zf, 0.58), (2.12, 0.74), (1.6, 0.84), (1.05, 0.86), (0.15, 0.72), (-1.0, 0.71), (-1.62, 0.68), (-2.0, 0.71), (-2.20, 0.75), (zr, 0.68)],
        belt=[(zf, 0.62), (2.175, 0.71), (2.12, 0.78), (2.0, 0.835), (1.6, 0.885), (1.05, 0.93), (0.15, 0.95), (-0.9, 0.985), (-1.45, 1.04),
              (-1.92, 1.06), (-2.12, 1.04), (-2.22, 1.0), (-2.26, 0.94), (zr, 0.80)],
        wbelt=[(zf, 0.66), (2.175, 0.79), (2.12, 0.855), (2.0, 0.895), (1.6, 0.92), (1.05, 0.93), (-1.6, 0.93), (-2.08, 0.915), (-2.20, 0.88),
               (-2.255, 0.82), (zr, 0.73)],
        sh=[(zf, 0.56), (2.12, 0.62), (2.0, 0.70), (1.6, 0.76), (1.0, 0.79), (-1.8, 0.82), (-2.2, 0.79), (zr, 0.74)],
        wsh=[(zf, 0.72), (2.175, 0.85), (2.12, 0.92), (2.0, 0.955), (1.6, 0.97), (1.38, 0.98), (0.2, 0.965), (-1.46, 0.985), (-2.0, 0.975),
             (-2.18, 0.935), (zr, 0.82)],
        sill=[(zf, 0.30), (2.12, 0.29), (-2.2, 0.30), (zr, 0.34)],
        wsill=[(zf, 0.68), (2.175, 0.80), (2.12, 0.87), (2.0, 0.92), (1.6, 0.94), (-2.0, 0.95), (-2.18, 0.92), (zr, 0.82)],
        bottom=[(zf, 0.25), (2.12, 0.21), (2.0, 0.20), (-2.1, 0.20), (-2.24, 0.23), (zr, 0.28)],
        arches=[(W[2], W[1], R), (W[3], W[1], R)],
        extra_stations=[-0.28, -0.36, 1.80, 0.96, -1.06, -1.88], flare=0.035, taper=0.06, bow=0.12, cabin_bow=0.05,
        sculpt=dict(belt=0.96, roof=1.59, arch=0.75, sill=0.26, hollow_y=0.60, low=0.02, cab=0.05, cowl=1.05, nose_y=0.48, tail_y=0.66,
                    hollow=0.05, tuck=0.07, swell=0.035, corner=0.20, corner_r=0.15, nose=0.10, tail=0.06),
    )
    B.SIDE_CUTS[:] = []
    glass_top = [(0.15, 1.05), (-2.18, -1.66)]
    colorize = B.make_colorize(B.WHITE, glass_top=glass_top, **B.far_glass([(-1.34, 0.92)], [(0.92, 1.06), (-0.36, -0.28)]))

    def parts(shell, body, lamps):
        group('band')
        body.add(B.band(shell, [(-1.98, 0.925), (-1.60, 0.93), (-1.32, 0.91), (-1.10, 0.76), (-0.86, 0.63), (-0.30, 0.595), (0.30, 0.61),
                                (0.80, 0.70), (1.05, 0.78), (1.40, 0.805), (1.70, 0.80), (1.86, 0.785)],
                        [0.05, 0.062, 0.068, 0.072, 0.072, 0.072, 0.072, 0.068, 0.056, 0.045, 0.038, 0.03]))
        group('door-text')
        body.add(B.side_text(shell, 'POLICE', 0.30, 0.775, 0.115, B.RED_TEXT))
        group('door-seal')
        body.add(B.side_seals(shell, -0.70, 0.835, 0.08))
        group('handles')
        body.add(B.handles(shell, [-0.20, -0.98], 0.895))
        body.add(B.seams(shell, [[(0.95, 0.52), (0.955, 0.93)], [(-0.32, 0.33), (-0.32, 0.975)], [(-1.06, 0.62), (-1.09, 0.82), (-1.10, 1.0)],
                                 [(-0.95, 0.335), (0.95, 0.335)]]))
        B.side_windows(shell, body, spec, 0.97, (-1.36, -1.16), [(-0.36, -0.28)])
        group('hood-seal')
        body.add(B.seal(shell, 'hood', 0, -1.25, 0.11))
        group('hood-text')
        body.add(decal(shell, 'hood', text('POLICE', 0, -1.72, 0.12), B.RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        group('hood-unit')
        body.add(decal(shell, 'hood', text(number, 0, -1.90, 0.08), B.RED_TEXT, 1, 2, cuts=[('u', 0.0)]))
        # ---- front: closed nose, a black strip between the lamps with the strobes in it, a low intake
        group('lamp-strip')
        body.add(decal(shell, 'front', [[(-0.40, 0.625), (0.40, 0.625), (0.42, 0.665), (-0.42, 0.665)]], B.BLACK, 1, 0, thick=0.008))
        for s, node, col in ((1, 'sirenRed', B.SIREN_RED), (-1, 'sirenBlue', B.SIREN_BLUE)):
            lamps[node].add(decal(shell, 'front', rect(s * 0.25 - 0.08, 0.632, s * 0.25 + 0.08, 0.658), col, 0, 7))
        for s in (1, -1):
            group(f'head{s}')
            B.headlamp(shell, (-s * 0.62, -0.10, -0.78), [(s * 0.43, 0.62, zf - 0.01), (s * 0.80, 0.66, 2.11), (s * 0.93, 0.735, 1.94), (s * 0.90, 0.76, 1.98),
                                                          (s * 0.43, 0.67, zf - 0.01)], lamps['headlights'], body)
        group('lower-grille')
        B.front_rear_frame(shell, 'front', [(-0.46, 0.27), (0.46, 0.27), (0.54, 0.36), (0.46, 0.45), (-0.46, 0.45), (-0.54, 0.36)], 0.025,
                           B.BLACK, B.MESH, slats=[] if lod else [(0.32, 0.02), (0.39, 0.02)], body=body)
        for s in (1, -1):
            group(f'corner{s}')
            B.front_rear_frame(shell, 'front', [(s * 0.64, 0.30), (s * 0.80, 0.32), (s * 0.80, 0.48), (s * 0.68, 0.44)][::s], 0.016, B.BLACK, B.MESH, body=body)
        B.skirts_on(shell, body, spec, 0.30, 0.375)
        B.arch_lips(shell, body, spec, B.WHITE, 0.38, r1=0.040)
        B.plate_recess(shell, body, 0.46, number)
        group('lip')
        body.add(B.bend(extrude_x([(2.10, 0.205), (2.21, 0.205), (2.22, 0.22), (2.10, 0.225)], -0.74, 0.74, B.BLACK, 0)))
        # ---- rear: wrap lamps joined by one light line across the hatch, a black diffuser
        for s in (1, -1):
            group(f'tail{s}')
            B.taillamp(shell, (-s * 0.62, -0.05, 0.78), [(s * 0.40, 0.92, -2.265), (s * 0.82, 0.915, -2.21), (s * 0.95, 0.96, -2.10), (s * 0.92, 1.02, -2.13),
                                                         (s * 0.40, 1.005, -2.26)], lamps['taillights'], body)
        group('light-line')
        body.add(decal(shell, 'rear', rect(-0.405, 0.95, 0.405, 0.985), B.BLACK, 1, 0, thick=0.01))
        lamps['taillights'].add(decal(shell, 'rear', rect(-0.39, 0.962, 0.39, 0.973), B.TAIL_LED, 0, 5))
        body.add(B.rear_seams(shell, [[(-0.40, 0.925), (-0.42, 0.42), (0.42, 0.42), (0.40, 0.925)]]))
        group('diffuser')
        body.add(decal(shell, 'rear', [[(-0.78, 0.28), (0.78, 0.28), (0.74, 0.40), (-0.74, 0.40)]], B.BLACK, 0, 1, thick=0.01))
        for s in (1, -1):
            body.add(decal(shell, 'rear', rect(s * 0.64 - 0.06, 0.425, s * 0.64 + 0.06, 0.445), B.TAIL_DARK, 1, 1))
        # roof spoiler over the hatch glass
        yt = interp(spec['top'], -1.62)
        body.add(B.bend(extrude_x([(-1.70, yt - 0.035), (-1.48, yt - 0.005), (-1.52, yt + 0.025), (-1.70, yt + 0.005)], -0.64, 0.64, B.WHITE, 1)))
        body.add(B.mirrors(0.93, 1.02, 0.93))
        b, lens = B.lightbar(-0.35, interp(spec['top'], -0.35), half=0.54, depth=0.22, height=0.09)
        body.add(b)
        for k, m in lens.items():
            lamps[k].add(m)

    return B.assemble('patrol-hatch', spec, colorize, W, dict(radius=0.335, width=0.25, design='aero'), parts, outdir)
