"""Leitura de OBJ/MTL (pistas do Mario Kart DS) -> triangulos por material."""
import os, re, glob, collections
import numpy as np

def fl(x):
    try:
        v = float(x)
        return v if v == v and abs(v) < 1e9 else 0.0
    except ValueError:
        return 0.0

def read_mtl(path):
    mats = collections.OrderedDict(); cur = None
    for l in open(path, errors='ignore'):
        p = l.split(None, 1)
        if not p: continue
        if p[0] == 'newmtl': cur = p[1].strip(); mats[cur] = {}
        elif cur and p[0] == 'map_Kd': mats[cur]['tex'] = os.path.splitext(os.path.basename(p[1].strip().replace('\\', '/')))[0]
        elif cur and p[0] == 'Kd': mats[cur]['kd'] = [float(x) for x in p[1].split()[:3]]
    return mats

def read_obj(path, root):
    """-> dict(mats={name:{tex,kd}}, tris=[(mat, P[3,3], UV[3,2], N[3,3])])"""
    V = []; VT = []; VN = []; faces = []; cur = None; mtllib = None
    for l in open(path, errors='ignore'):
        if l.startswith('v '): V.append([fl(x) for x in l.split()[1:4]])
        elif l.startswith('vt '): VT.append([fl(x) for x in l.split()[1:3]])
        elif l.startswith('vn '): VN.append([fl(x) for x in l.split()[1:4]])
        elif l.startswith('usemtl'): cur = l.split(None, 1)[1].strip()
        elif l.startswith('mtllib'): mtllib = l.split(None, 1)[1].strip()
        elif l.startswith('f '):
            c = []
            for t in l.split()[1:]:
                a = t.split('/'); c.append((int(a[0]) - 1, int(a[1]) - 1 if len(a) > 1 and a[1] else -1, int(a[2]) - 1 if len(a) > 2 and a[2] else -1))
            for k in range(1, len(c) - 1): faces.append((cur, c[0], c[k], c[k + 1]))
    V = np.array(V, float); VT = np.array(VT, float) if VT else np.zeros((1, 2)); VN = np.array(VN, float) if VN else None
    mats = collections.OrderedDict()
    cands = []
    if mtllib: cands += [os.path.join(os.path.dirname(path), mtllib), os.path.join(os.path.dirname(path), os.path.basename(mtllib))]
    cands += [path[:-4] + '.mtl', path + '.mtl']
    for c in cands:
        if os.path.exists(c): mats = read_mtl(c); break
    tris = []
    for m, a, b, c in faces:
        P = V[[a[0], b[0], c[0]]]; UV = VT[[max(a[1], 0), max(b[1], 0), max(c[1], 0)]] if a[1] >= 0 else np.zeros((3, 2))
        N = VN[[a[2], b[2], c[2]]] if (VN is not None and a[2] >= 0) else None
        tris.append((m, P, UV, N))
    return {'mats': mats, 'tris': tris}

def find_tex(root, name):
    for f in glob.glob(os.path.join(root, '**', name), recursive=True): return f
    for f in glob.glob(os.path.join(root, '**', name.lower()), recursive=True): return f
    return None

def is_checker(path):
    """textura de linha de largada: xadrez preto e branco"""
    from PIL import Image
    try: im = Image.open(path).convert('RGBA')
    except Exception: return False
    a = np.asarray(im).astype(float); g = a[..., :3].mean(2); al = a[..., 3]
    if g.size < 64 or (al < 128).mean() > 0.2: return False
    dark = g < 70; light = g > 185
    if (dark | light).mean() < 0.85 or not (0.3 < dark.mean() < 0.7): return False
    tr = ((dark[:, 1:] != dark[:, :-1]).mean() + (dark[1:] != dark[:-1]).mean()) / 2
    return tr > 0.012 and dark.mean() > 0.4 and light.mean() > 0.4


def checker_bands(path, nb=8):
    """faixas horizontais (fracao de linhas da imagem, topo=0) cheias de xadrez preto/branco: texturas atlas com a linha de largada numa faixa"""
    from PIL import Image
    try: im = Image.open(path).convert('RGBA')
    except Exception: return []
    a = np.asarray(im).astype(float); H = a.shape[0]; out = []
    if H < 16: return []
    for b in range(nb):
        r0, r1 = int(b * H / nb), int((b + 1) * H / nb); g = a[r0:r1, :, :3].mean(2); al = a[r0:r1, :, 3]
        if g.size < 64 or (al < 128).mean() > 0.2: continue
        dark = g < 80; light = g > 175
        if (dark | light).mean() < 0.9 or not (0.3 < dark.mean() < 0.7): continue
        tr = ((dark[:, 1:] != dark[:, :-1]).mean() + (dark[1:] != dark[:-1]).mean()) / 2
        if tr > 0.03: out.append((b / nb, (b + 1) / nb))
    return out
