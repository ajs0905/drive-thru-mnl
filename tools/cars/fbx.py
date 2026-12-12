"""A small reader for binary FBX files (version 7.x), enough for the low poly car packs:
the meshes, their materials (name and diffuse color) and each model's placement.

Only what tools/cars/build.py needs: no animation, skinning, UVs or normals.
"""
import struct
import zlib

import numpy as np

_SCALARS = {'Y': '<h', 'C': '<?', 'I': '<i', 'F': '<f', 'D': '<d', 'L': '<q'}
_ARRAYS = {'f': 'f', 'd': 'd', 'l': 'q', 'i': 'i', 'b': '?'}


def _node(b, o, wide):
    if wide:
        end, count, _ = struct.unpack_from('<QQQ', b, o)
        o += 24
    else:
        end, count, _ = struct.unpack_from('<III', b, o)
        o += 12
    name_len = b[o]
    o += 1
    if end == 0:
        return None, o
    name = b[o:o + name_len].decode()
    o += name_len
    props = []
    for _ in range(count):
        t = chr(b[o])
        o += 1
        if t in _SCALARS:
            props.append(struct.unpack_from(_SCALARS[t], b, o)[0])
            o += struct.calcsize(_SCALARS[t])
        elif t in _ARRAYS:
            n, enc, size = struct.unpack_from('<III', b, o)
            o += 12
            data = b[o:o + size]
            o += size
            if enc == 1:
                data = zlib.decompress(data)
            props.append(list(struct.unpack('<%d%s' % (n, _ARRAYS[t]), data)))
        elif t in 'SR':
            n = struct.unpack_from('<I', b, o)[0]
            o += 4
            raw = b[o:o + n]
            o += n
            props.append(raw.decode('utf8', 'replace') if t == 'S' else raw)
        else:
            raise ValueError(f'unknown FBX property type {t!r}')
    children = []
    while o < end:
        child, o = _node(b, o, wide)
        if child is None:
            break
        children.append(child)
    return {'name': name, 'props': props, 'children': children}, end


def _find(nodes, name):
    out = []
    for n in nodes:
        if n['name'] == name:
            out.append(n)
        out += _find(n['children'], name)
    return out


def _clean(s):
    """FBX object names are 'Name\\x00\\x01Class': just the name."""
    return s.split('\x00')[0]


def _p70(node, key):
    for p in _find([node], 'P'):
        if p['props'][0] == key:
            return p['props'][4:]
    return None


def load(path):
    """The meshes in a binary FBX: a list of dicts with
    - name: the model's name
    - translation, rotation, scaling: the model's Lcl Translation (file units), Lcl Rotation
      (degrees, applied X then Y then Z) and Lcl Scaling
    - tris: (N, 3, 3) triangles in the geometry's own space (polygons fanned)
    - material: (N,) index into `materials` per triangle
    - materials: [(name, (r, g, b) diffuse, linear)] in the model's connection order
    """
    b = open(path, 'rb').read()
    if not b.startswith(b'Kaydara FBX Binary'):
        raise ValueError(f'{path}: not a binary FBX')
    version = struct.unpack_from('<I', b, 23)[0]
    wide = version >= 7500
    o, top = 27, []
    while o < len(b) - 160:
        n, o = _node(b, o, wide)
        if n is None:
            break
        top.append(n)
    objects = {}
    for kind in ('Geometry', 'Model', 'Material'):
        for n in _find(top, kind):
            if n['props'] and isinstance(n['props'][0], int):
                objects[n['props'][0]] = n
    links = [c['props'] for c in _find(top, 'C') if c['props'][0] == 'OO']
    meshes = []
    for gid, g in objects.items():
        if g['name'] != 'Geometry':
            continue
        ch = {c['name']: c for c in g['children']}
        if 'Vertices' not in ch:
            continue
        model_id = next((l[2] for l in links if l[1] == gid), None)
        model = objects.get(model_id)
        mats = [objects[l[1]] for l in links if l[2] == model_id and objects.get(l[1], {}).get('name') == 'Material']
        materials = [(_clean(m['props'][1]), tuple((_p70(m, 'DiffuseColor') or _p70(m, 'Diffuse') or (0.6, 0.6, 0.6))[:3])) for m in mats]
        v = np.array(ch['Vertices']['props'][0], float).reshape(-1, 3)
        per_poly = [0]
        if 'LayerElementMaterial' in ch:
            layer = {c['name']: c for c in ch['LayerElementMaterial']['children']}
            per_poly = layer['Materials']['props'][0]
        tris, mat, poly, face = [], [], [], 0
        for i in ch['PolygonVertexIndex']['props'][0]:
            if i < 0:
                poly.append(~i)
                for k in range(1, len(poly) - 1):
                    tris.append(v[[poly[0], poly[k], poly[k + 1]]])
                    mat.append(per_poly[face] if len(per_poly) > 1 else per_poly[0])
                poly = []
                face += 1
            else:
                poly.append(i)
        meshes.append({
            'name': _clean(model['props'][1]) if model else _clean(g['props'][1]),
            'translation': tuple((_p70(model, 'Lcl Translation') if model else None) or (0, 0, 0))[:3],
            'rotation': tuple((_p70(model, 'Lcl Rotation') if model else None) or (0, 0, 0))[:3],
            'scaling': tuple((_p70(model, 'Lcl Scaling') if model else None) or (1, 1, 1))[:3],
            'tris': np.array(tris),
            'material': np.array(mat, int),
            'materials': materials,
        })
    return meshes
