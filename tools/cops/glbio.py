"""Read and write the game's car GLB format.

Format (same as public/models/sedan.glb, written by tools/car-to-glb.ts):
- one material, colors baked per vertex (COLOR_0, linear float RGB)
- `_SHINE` float per vertex: 0 matte, 1 paint, 2 glass, 3 metal
- non-indexed triangles, flat normals
- node tree: car > body (> headlights, taillights, extra lamp parts) + wheelFL/FR/RL/RR
"""
import json
import struct

import numpy as np


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hex_lin(h):
    h = h.lstrip('#')
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return np.maximum(srgb_to_linear(rgb), 0.012)


def read_glb(path):
    """Returns {name: dict(matrix=4x4 world, tris=(N,3,3), colors=(N,3,3), shine=(N,3))}."""
    d = open(path, 'rb').read()
    jl = struct.unpack('<I', d[12:16])[0]
    j = json.loads(d[20:20 + jl])
    binoff = 20 + jl + 8
    buf = d[binoff:]

    def acc(i):
        a = j['accessors'][i]
        bv = j['bufferViews'][a['bufferView']]
        n = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}[a['type']]
        off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        dt = {5126: np.float32, 5121: np.uint8, 5123: np.uint16}[a['componentType']]
        arr = np.frombuffer(buf, dtype=dt, count=a['count'] * n, offset=off).astype(np.float64)
        if a.get('normalized'):
            arr = arr / {5121: 255.0, 5123: 65535.0}[a['componentType']]
        return arr.reshape(a['count'], n) if n > 1 else arr

    out = {}

    def local(node):
        if 'matrix' in node:
            return np.array(node['matrix'], dtype=np.float64).reshape(4, 4).T
        m = np.eye(4)
        if 'translation' in node:
            m[:3, 3] = node['translation']
        if 'scale' in node:
            m[:3, :3] = m[:3, :3] @ np.diag(node['scale'])
        return m

    def walk(i, parent):
        node = j['nodes'][i]
        w = parent @ local(node)
        if 'mesh' in node:
            p = j['meshes'][node['mesh']]['primitives'][0]
            at = p['attributes']
            pos = acc(at['POSITION']).astype(np.float64)
            col = acc(at['COLOR_0'])[:, :3].astype(np.float64) if 'COLOR_0' in at else np.ones_like(pos)
            sh = acc(at['_SHINE']).astype(np.float64) if '_SHINE' in at else np.zeros(len(pos))
            if 'indices' in p:
                a = j['accessors'][p['indices']]
                bv = j['bufferViews'][a['bufferView']]
                dt = {5123: np.uint16, 5125: np.uint32}[a['componentType']]
                idx = np.frombuffer(buf, dtype=dt, count=a['count'], offset=bv.get('byteOffset', 0) + a.get('byteOffset', 0))
                pos, col, sh = pos[idx], col[idx], sh[idx]
            nrm = acc(at['NORMAL']).astype(np.float64) if 'NORMAL' in at else None
            if nrm is not None and 'indices' in p:
                nrm = nrm[idx]
            out[node.get('name', f'n{i}')] = dict(matrix=w, tris=pos.reshape(-1, 3, 3), colors=col.reshape(-1, 3, 3), shine=sh.reshape(-1, 3),
                                                  normals=None if nrm is None else nrm.reshape(-1, 3, 3))
        for c in node.get('children', []):
            walk(c, w)

    for r in j['scenes'][j.get('scene', 0)]['nodes']:
        walk(r, np.eye(4))
    return out


def flat_normals(tris):
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    l = np.linalg.norm(n, axis=1, keepdims=True)
    return n / np.maximum(l, 1e-12)


def auto_smooth(tris, angle=34.0):
    """Per-corner normals: averaged over faces that share the vertex, except across creases
    sharper than `angle` (those corners keep the face normal), like auto smooth."""
    t = np.asarray(tris, float)
    cr = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    area = np.linalg.norm(cr, axis=1, keepdims=True)
    fn = cr / np.maximum(area, 1e-12)
    pos = t.reshape(-1, 3)
    keys = np.round(pos / 2e-4).astype(np.int64)
    _, inv = np.unique(keys, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    cos_t = np.cos(np.radians(angle))
    face_of = np.repeat(np.arange(len(t)), 3)
    # pass 1: average of all faces at the vertex
    acc = np.zeros((inv.max() + 1, 3))
    np.add.at(acc, inv, np.repeat(cr, 3, axis=0))
    avg = acc[inv]
    avg /= np.maximum(np.linalg.norm(avg, axis=1, keepdims=True), 1e-12)
    # pass 2: only faces close to the average (drops the far side of a crease)
    near = (np.repeat(fn, 3, axis=0) * avg).sum(1) > cos_t
    acc2 = np.zeros_like(acc)
    np.add.at(acc2, inv[near], np.repeat(cr, 3, axis=0)[near])
    avg2 = acc2[inv]
    avg2 /= np.maximum(np.linalg.norm(avg2, axis=1, keepdims=True), 1e-12)
    own = np.repeat(fn, 3, axis=0)
    ok = (own * avg2).sum(1) > cos_t
    out = np.where(ok[:, None], avg2, own)
    return out.reshape(-1, 3, 3)


def write_glb(path, parts, tree):
    """parts: {name: (tris (N,3,3), colors (N,3), shine (N,))}, per-triangle color and shine.
    tree: list of (name, translation, [children]) for the root's children; root is 'car'."""
    nodes, meshes, accessors, views = [], [], [], []
    blob = bytearray()

    def add(arr, typ, ctype=5126, normalized=False, target=34962, minmax=True):
        dt = {5126: np.float32, 5121: np.uint8, 5123: np.uint16, 5125: np.uint32}[ctype]
        arr = np.ascontiguousarray(arr, dtype=dt)
        while len(blob) % 4:
            blob.append(0)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=arr.nbytes, target=target))
        blob.extend(arr.tobytes())
        acc_ = dict(bufferView=len(views) - 1, componentType=ctype, count=int(arr.size // {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}[typ]), type=typ)
        if normalized:
            acc_['normalized'] = True
        if minmax:
            flat = arr.reshape(acc_['count'], -1).astype(np.float64)
            acc_['min'] = [float(x) for x in flat.min(0)]
            acc_['max'] = [float(x) for x in flat.max(0)]
        accessors.append(acc_)
        return len(accessors) - 1

    def mesh_of(name):
        tris, col, sh = parts[name][:3]
        tris = np.asarray(tris, dtype=np.float64)
        if len(parts[name]) > 3 and parts[name][3] is not None:
            nrm = np.asarray(parts[name][3], float).reshape(-1, 3)
        else:
            nrm = np.repeat(flat_normals(tris)[:, None, :], 3, 1).reshape(-1, 3)
        pos = tris.reshape(-1, 3)
        c = np.repeat(np.asarray(col)[:, None, :], 3, 1).reshape(-1, 3)
        s = np.repeat(np.asarray(sh, dtype=np.float64)[:, None], 3, 1).reshape(-1)
        # share identical corners (same position, normal, color and shine) and draw by index
        c8 = np.clip(np.round(c * 255), 0, 255).astype(np.uint8)
        key = np.c_[np.round(pos / 1e-5), np.round(nrm / 1e-3), c8, np.round(s * 10)].astype(np.int64)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        inv = inv.reshape(-1)
        upos, unrm, uc, us = pos[first], nrm[first], c8[first], s[first]
        unrm = unrm / np.maximum(np.linalg.norm(unrm, axis=1, keepdims=True), 1e-9)
        rgba = np.c_[uc, np.full(len(uc), 255, np.uint8)]
        attrs = dict(POSITION=add(upos, 'VEC3'), NORMAL=add(unrm, 'VEC3', minmax=False),
                     COLOR_0=add(rgba, 'VEC4', 5121, normalized=True, minmax=False), _SHINE=add(us, 'SCALAR', minmax=False))
        idx_type = 5123 if len(upos) < 65536 else 5125
        ind = add(inv, 'SCALAR', idx_type, target=34963, minmax=False)
        meshes.append(dict(primitives=[dict(attributes=attrs, indices=ind, material=0, mode=4)]))
        return len(meshes) - 1

    def add_node(name, t, children):
        idx = len(nodes)
        nodes.append(None)
        node = dict(name=name)
        if t is not None and any(abs(v) > 0 for v in t):
            node['translation'] = [float(v) for v in t]
        if name in parts:
            node['mesh'] = mesh_of(name)
        kids = [add_node(*c) for c in children]
        if kids:
            node['children'] = kids
        nodes[idx] = node
        return idx

    root = add_node('car', None, tree)
    while len(blob) % 4:
        blob.append(0)
    j = dict(asset=dict(version='2.0', generator='drive-thru-mnl cop builder'), scene=0,
             scenes=[dict(name='AuxScene', nodes=[root])], nodes=nodes, meshes=meshes,
             materials=[dict(pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=0.75))],
             accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    js = json.dumps(j, separators=(',', ':')).encode()
    while len(js) % 4:
        js += b' '
    out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob))
    out += struct.pack('<II', len(js), 0x4E4F534A) + js
    out += struct.pack('<II', len(blob), 0x004E4942) + bytes(blob)
    open(path, 'wb').write(out)
    return len(out)
