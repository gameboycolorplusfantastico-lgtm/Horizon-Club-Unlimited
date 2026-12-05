#!/usr/bin/env python3
"""
addcar.py  —  converte um modelo .glb de carro para o formato do Horizon Club Unlimited.

Uso (local):
    python3 tools/cars/addcar.py caminho/modelo.glb [--id audi-s5] [--meta modelo.json]
Uso (GitHub): coloque o .glb (e opcionalmente um .json de mesmo nome) em  incoming/cars/  e faca push.
              O workflow .github/workflows/add-car.yml roda  addcar.py --incoming  sozinho.

Saida:
    assets/cars/<id>/car.json  car.wasm  tex/*  (+ entrada nova em assets/cars/cars.json)
    docs/cars/<id>/ANALISE.md  analysis.json  vistas.png  roda.png   (relatorio; NAO vai para o jogo)
Dependencias: numpy, pillow  (scipy opcional, mais rapido)
"""
import argparse, io, json, math, os, re, shutil, struct, sys, time
import numpy as np
from PIL import Image, ImageDraw

try:
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
except Exception:  # fallback sem scipy
    connected_components = None

CT = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16, 'MAT3': 9, 'MAT2': 4}
WN = ['FL', 'FR', 'RL', 'RR']
LOG = []
def log(*a):
    s = ' '.join(str(x) for x in a); LOG.append(s); print(s)

# ------------------------------------------------------------------ GLB
class GLB:
    def __init__(s, path):
        d = open(path, 'rb').read()
        if d[:4] != b'glTF': raise SystemExit('Arquivo nao e .glb (binario glTF).')
        off = 12; s.bin = b''
        while off < len(d):
            l, t = struct.unpack_from('<II', d, off); c = d[off + 8:off + 8 + l]; off += 8 + l
            if t == 0x4E4F534A: s.j = json.loads(c)
            elif t == 0x004E4942: s.bin = c
        ext = s.j.get('extensionsRequired', [])
        if 'KHR_draco_mesh_compression' in ext or 'EXT_meshopt_compression' in ext:
            raise SystemExit('Modelo comprimido (Draco/meshopt). Exporte o GLB sem compressao.')
    def acc(s, i):
        a = s.j['accessors'][i]; dt = np.dtype(CT[a['componentType']]); n = NC[a['type']]
        if 'bufferView' not in a: arr = np.zeros((a['count'], n), dt)
        else:
            bv = s.j['bufferViews'][a['bufferView']]; st = bv.get('byteStride', 0); base = bv.get('byteOffset', 0) + a.get('byteOffset', 0); es = dt.itemsize * n
            if st and st != es:
                raw = np.frombuffer(s.bin, np.uint8, count=st * (a['count'] - 1) + es, offset=base)
                arr = np.lib.stride_tricks.as_strided(raw, (a['count'], es), (st, 1)).copy().view(dt).reshape(a['count'], n)
            else: arr = np.frombuffer(s.bin, dt, count=a['count'] * n, offset=base).reshape(a['count'], n).copy()
        if a.get('normalized'): arr = arr.astype(np.float32) / {'b': 127, 'B': 255, 'h': 32767, 'H': 65535}[CT[a['componentType']]]
        return arr
    def image(s, ti):
        im = s.j['images'][s.j['textures'][ti]['source']]
        if 'bufferView' in im:
            bv = s.j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0); return Image.open(io.BytesIO(s.bin[o:o + bv['byteLength']]))
        if 'uri' in im and im['uri'].startswith('data:'):
            import base64; return Image.open(io.BytesIO(base64.b64decode(im['uri'].split(',', 1)[1])))
        return None

def qmat(q):
    x, y, z, w = q
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
def local_m(n):
    if 'matrix' in n: return np.array(n['matrix'], float).reshape(4, 4).T
    M = np.eye(4); M[:3, :3] = qmat(n.get('rotation', [0, 0, 0, 1])) @ np.diag(n.get('scale', [1, 1, 1])); M[:3, 3] = n.get('translation', [0, 0, 0]); return M
def world_mats(j):
    par = {}
    for i, n in enumerate(j['nodes']):
        for c in n.get('children', []): par[c] = i
    W = {}
    def w(i):
        if i in W: return W[i]
        L = local_m(j['nodes'][i]); W[i] = w(par[i]) @ L if i in par else L; return W[i]
    for i in range(len(j['nodes'])): w(i)
    return W, par

def node_path(j, par, i):
    names = []
    while True:
        names.append(j['nodes'][i].get('name', '')); 
        if i not in par: break
        i = par[i]
    return ' / '.join(reversed(names))

# ------------------------------------------------------------------ carga de triangulos
def load_triangles(g):
    """devolve lista de prims com triangulos 'soltos' (T,3,*) em coordenadas de mundo do glTF"""
    j = g.j; W, par = world_mats(j); out = []
    reach = set()
    def mark(i):
        reach.add(i)
        for c in j['nodes'][i].get('children', []): mark(c)
    for r in j['scenes'][j.get('scene', 0)]['nodes']: mark(r)
    for i, n in enumerate(j['nodes']):
        if 'mesh' not in n or i not in reach: continue
        path = node_path(j, par, i)
        for p in j['meshes'][n['mesh']]['primitives']:
            if p.get('mode', 4) != 4: continue
            a = p['attributes']; pos = g.acc(a['POSITION']).astype(np.float64)
            if 'JOINTS_0' in a and n.get('skin') is not None:  # pose de repouso com a pele aplicada
                sk = j['skins'][n['skin']]; ibm = g.acc(sk['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1) if 'inverseBindMatrices' in sk else np.tile(np.eye(4), (len(sk['joints']), 1, 1))
                jm = np.stack([W[jn] @ ibm[k] for k, jn in enumerate(sk['joints'])])
                ji = g.acc(a['JOINTS_0']).astype(int); wt = g.acc(a['WEIGHTS_0']).astype(float); ph = np.concatenate([pos, np.ones((len(pos), 1))], 1)
                pos = sum(wt[:, k:k + 1] * np.einsum('nij,nj->ni', jm[ji[:, k]], ph)[:, :3] for k in range(4))
            else: pos = pos @ W[i][:3, :3].T + W[i][:3, 3]
            idx = g.acc(p['indices']).astype(np.int64).ravel() if 'indices' in p else np.arange(len(pos))
            idx = idx.reshape(-1, 3)
            if 'NORMAL' in a:
                try: NM = np.linalg.inv(W[i][:3, :3]).T
                except Exception: NM = W[i][:3, :3]
                nr = g.acc(a['NORMAL']).astype(np.float64) @ NM.T
            else: nr = None
            uv = g.acc(a['TEXCOORD_0']).astype(np.float64) if 'TEXCOORD_0' in a else None
            out.append(dict(pos=pos, idx=idx, nr=nr, uv=uv, mat=p.get('material', -1), path=path, node=i))
    return out

def components_of(idx, nv, pos=None):
    if pos is not None:  # solda vertices na mesma posicao (cortes de UV/normal quebram a conectividade)
        q = np.round(pos / 1e-5).astype(np.int64); _, inv = np.unique(q, axis=0, return_inverse=True); idx = inv.reshape(-1)[idx]; nv = int(inv.max()) + 1
    if connected_components is not None:
        e = np.concatenate([idx[:, [0, 1]], idx[:, [1, 2]]]); m = coo_matrix((np.ones(len(e), np.int8), (e[:, 0], e[:, 1])), shape=(nv, nv))
        _, lab = connected_components(m, directed=False); return lab[idx[:, 0]]
    lab = np.arange(nv)
    for _ in range(200):
        m = lab[idx].min(1); new = lab.copy()
        for k in range(3): np.minimum.at(new, idx[:, k], m)
        if (new == lab).all(): break
        lab = new
    return lab[idx[:, 0]]

# ------------------------------------------------------------------ materiais
def srgb(c): return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 0), 1 / 2.4) - 0.055)
def clean_name(s, common):
    s = re.sub(r'[^A-Za-z0-9_]+', '_', s or 'mat'); 
    if common and s.startswith(common) and len(s) > len(common): s = s[len(common):]
    s = re.sub(r'(_?Material\d*)$', '', s).strip('_') or 'mat'; return s

def prefix_common(names):
    """prefixo repetido na maioria dos nomes (ex.: 'SMini_CooperSElite_2014'); remove ruido de exportacao"""
    best = ''; score = 0
    for n in names[:1] + names:
        for m in names:
            p = os.path.commonprefix([n, m])
            if len(p) >= 6:
                cnt = sum(1 for x in names if x.startswith(p))
                if cnt >= max(3, len(names) * 0.4) and cnt * len(p) > score: best, score = p, cnt * len(p)
    return best

class Mat:
    pass

def read_materials(g, texdir):
    j = g.j; mats = []; names = [m.get('name', 'mat%d' % i) for i, m in enumerate(j.get('materials', []))]
    common = prefix_common([re.sub(r'[^A-Za-z0-9_]+', '_', n) for n in names])
    used = set()
    for i, m in enumerate(j.get('materials', [])):
        o = Mat(); pb = m.get('pbrMetallicRoughness', {}); ex = m.get('extensions', {})
        o.src = names[i]; nm = clean_name(names[i], common); base = nm; k = 2
        while nm in used: nm = '%s_%d' % (base, k); k += 1
        used.add(nm); o.name = nm
        o.color = [float(x) for x in pb.get('baseColorFactor', [1, 1, 1, 1])]
        o.metal = float(pb.get('metallicFactor', 1.0)); o.rough = float(pb.get('roughnessFactor', 1.0))
        o.mode = {'OPAQUE': 'opaque', 'MASK': 'mask', 'BLEND': 'blend'}[m.get('alphaMode', 'OPAQUE')]
        o.coat = float(ex.get('KHR_materials_clearcoat', {}).get('clearcoatFactor', 0)) > 0.05
        o.transm = float(ex.get('KHR_materials_transmission', {}).get('transmissionFactor', 0))
        o.emis = m.get('emissiveFactor', [0, 0, 0]); o.tex = None; o.img = None; o.avg = None; o.alpha_info = None; o.double = m.get('doubleSided', False)
        if 'baseColorTexture' in pb:
            im = g.image(pb['baseColorTexture']['index'])
            if im is not None:
                im = im.convert('RGBA'); o.img = im; a = np.asarray(im)
                o.avg = srgb_to_lin_avg(a); amin = a[:, :, 3].min(); o.alpha_info = (int(amin), float((a[:, :, 3] < 250).mean()), float(((a[:, :, 3] > 5) & (a[:, :, 3] < 250)).mean()))
        if 'metallicRoughnessTexture' in pb:
            im = g.image(pb['metallicRoughnessTexture']['index'])
            if im is not None:
                a = np.asarray(im.convert('RGB')).astype(float) / 255; o.rough *= float(a[:, :, 1].mean()); o.metal *= float(a[:, :, 2].mean())
        mats.append(o)
    return mats

def srgb_to_lin_avg(a):
    rgb = a[:, :, :3].astype(float) / 255; return (np.power(rgb, 2.2).reshape(-1, 3).mean(0)).tolist()

# ------------------------------------------------------------------ quantizacao / saida binaria
class Bin:
    def __init__(s): s.chunks = []; s.off = 0
    def pad(s):
        while s.off % 4: s.chunks.append(b'\0'); s.off += 1
    def add(s, b): s.pad(); o = s.off; s.chunks.append(b); s.off += len(b); return o

def emit_prim(binw, P, N, UV, mat_index):
    """P,N,UV: (T,3,*) triangulos soltos -> prim soldada e quantizada"""
    pp = P.reshape(-1, 3); nn = N.reshape(-1, 3); uu = UV.reshape(-1, 2)
    bmin = pp.min(0); bmax = pp.max(0); ext = np.maximum(bmax - bmin, 1e-5)
    qp = np.round((pp - bmin) / ext * 65535).astype(np.uint16)
    ub = np.array([uu[:, 0].min(), uu[:, 1].min(), uu[:, 0].max(), uu[:, 1].max()]); ue = np.maximum(ub[2:] - ub[:2], 1e-6)
    qu = np.round((uu - ub[:2]) / ue * 65535).astype(np.uint16)
    qn = np.clip(np.round(nn * 127), -127, 127).astype(np.int8)
    row = np.concatenate([qp.astype(np.uint32), qu.astype(np.uint32), (qn.astype(np.int32) + 128).astype(np.uint32)], 1)
    rv = np.ascontiguousarray(row).view([('', row.dtype)] * row.shape[1]).ravel()
    _, first, inv = np.unique(rv, return_index=True, return_inverse=True)
    nvert = len(first); vp = np.zeros((nvert, 4), np.uint16); vp[:, :3] = qp[first]; vp[:, 3] = 65535
    vn = np.zeros((nvert, 4), np.int8); vn[:, :3] = qn[first]
    it = 2 if nvert <= 65535 else 4; ind = inv.reshape(-1).astype(np.uint16 if it == 2 else np.uint32)
    po = binw.add(vp.tobytes()); no = binw.add(vn.tobytes()); uo = binw.add(qu[first].tobytes()); io_ = binw.add(ind.tobytes())
    return {'m': int(mat_index), 'p': po, 'nr': no, 'u': uo, 'i': io_, 'n': int(nvert), 'ni': int(len(ind)), 'it': it,
            'bb': [round(float(x), 4) for x in list(bmin) + list(bmax)], 'uvb': [float(x) for x in ub]}

def decode_prim(buf, pr):
    n = pr['n']; vp = np.frombuffer(buf, np.uint16, n * 4, pr['p']).reshape(n, 4)[:, :3].astype(float) / 65535
    bb = np.array(pr['bb']); pos = bb[:3] + vp * (bb[3:] - bb[:3])
    ind = np.frombuffer(buf, np.uint16 if pr['it'] == 2 else np.uint32, pr['ni'], pr['i']).astype(np.int64).reshape(-1, 3); return pos, ind

# ------------------------------------------------------------------ analise principal
def guess_names(stem):
    s = re.sub(r'\.glb$', '', stem, flags=re.I); s = re.sub(r'[_\-]+', ' ', s).strip(); year = ''
    m = re.search(r'\b(19|20)\d\d\b', s)
    if m: year = m.group(0); s = (s[:m.start()] + s[m.end():]).strip()
    s = re.sub(r'\b(free|model|3d|lowpoly|low poly|obj|fbx|glb|sketchfab)\b', '', s, flags=re.I).strip()
    words = [w.capitalize() if len(w) > 3 else w.upper() for w in s.split()]
    return ' '.join(words) or stem, (words[0] if words else ''), year

def classify_light_and_glass(mats, use, L):
    """decide brake/head/lamp/nolight/glass por nome + posicao + cor. use[mi] = (z0,z1)"""
    rep = []
    for mi, o in enumerate(mats):
        o.flags = {}; u = use.get(mi)
        if not u: continue
        nm = o.name.lower(); cz = (u[0] + u[1]) / 2; rear = cz < -0.25 * L; front = cz > 0.25 * L; both = u[0] < -0.25 * L and u[1] > 0.25 * L
        c = o.color; red = c[0] > 0.25 and c[1] < 0.15 and c[2] < 0.15 and c[3] < 1
        glass = bool(re.search(r'glass|window|windsh|windsc|lens|vidro|cristal', nm)) or o.transm > 0.3
        why = ''
        if re.search(r'mirror|reverse|backup|reflector|indicator|blink|signal|orange|amber|seta|badge|plate|logo|emblem', nm): o.flags['nolight'] = True; why = 'nome de peca que nao acende'
        elif red and (rear or not front): o.flags['brake'] = True; why = 'vidro vermelho na traseira'
        elif re.search(r'(tail|rear|stop|brake)_?(light|lamp|glass|lens)|red_?(glass|light|lens)|(glass|lens|light)_?red', nm):
            if rear or (not front): o.flags['brake'] = True; why = 'nome de lanterna + posicao traseira'
        elif re.search(r'head_?(light|lamp)|headlamp|fog|drl', nm) and front: o.flags['head'] = True; why = 'nome de farol + posicao dianteira'
        elif glass: o.flags['nolight'] = True; why = 'vidro/lente sem luz propria'
        elif re.search(r'(^|_)(lights?|lamps?|leds?)(_|\d|$)|light_?[a-z]?_?(mat|material)', nm) or re.search(r'lights?', nm):
            if both: o.flags['lamp'] = True; why = 'atlas de luzes cobrindo frente e traseira (shader separa)'
            elif rear: o.flags['brake'] = True; why = 'luzes na traseira'
            elif front: o.flags['head'] = True; why = 'luzes na frente'
            else: o.flags['lamp'] = True; why = 'luzes (posicao ambigua)'
        if glass: o.is_glass = True
        else: o.is_glass = False
        rep.append((o.name, list(o.flags) or ['-'], why or '-'))
    return rep

def find_wheels(pieces, gmin_y, report):
    """acha as 4 rodas: ilhas redondas (vistas de lado) agrupadas pelo mesmo eixo; a uniao tem que ter tamanho de roda e tocar o chao"""
    cands = []
    for k, p in enumerate(pieces):
        ex = p['mx'] - p['mn']; dia = (ex[1] + ex[2]) / 2
        if dia >= 0.25 and dia <= 1.15 and ex[0] <= 0.5 and abs(ex[1] - ex[2]) / max(ex[1], ex[2]) < 0.12 and p['tris'] >= 8: cands.append(k)
    cl = []
    for k in cands:
        p = pieces[k]; c = (p['mn'] + p['mx']) / 2
        hit = None
        for g in cl:
            gc = (g['mn'] + g['mx']) / 2
            if math.hypot(gc[1] - c[1], gc[2] - c[2]) < 0.06 and (p['mn'][0] <= g['mx'][0] + 0.12 and p['mx'][0] >= g['mn'][0] - 0.12) and abs(gc[0] - c[0]) < 0.3: hit = g; break
        if hit is None: cl.append(dict(ids=[k], mn=p['mn'].copy(), mx=p['mx'].copy()))
        else: hit['ids'].append(k); hit['mn'] = np.minimum(hit['mn'], p['mn']); hit['mx'] = np.maximum(hit['mx'], p['mx'])
    good = []
    for g in cl:
        ex = g['mx'] - g['mn']; dia = (ex[1] + ex[2]) / 2
        if 0.5 <= dia <= 1.15 and 0.10 <= ex[0] <= 0.5 and g['mn'][1] < gmin_y + 0.12 and abs(ex[1] - ex[2]) / max(ex[1], ex[2]) < 0.1: g['c'] = (g['mn'] + g['mx']) / 2; good.append(g)
    report['wheel_candidates'] = len(good)
    if len(good) < 4: raise SystemExit('Nao achei 4 rodas (candidatos validos: %d). As rodas precisam ser geometria separada do corpo (ilhas), com eixo ao longo de X.' % len(good))
    good.sort(key=lambda g: -(g['mx'][1] - g['mn'][1])); ref = good[0]['mx'][1] - good[0]['mn'][1]
    good = [g for g in good if abs((g['mx'][1] - g['mn'][1]) - ref) < 0.12 * ref]
    if len(good) != 4: raise SystemExit('Encontrei %d rodas do mesmo tamanho em vez de 4.' % len(good))
    zmid = np.mean([g['c'][2] for g in good]); out = {}
    for g in good: out[('F' if g['c'][2] > zmid else 'R') + ('L' if g['c'][0] > 0 else 'R')] = g
    if sorted(out) != sorted(WN): raise SystemExit('As 4 rodas nao formam frente/tras e esquerda/direita: %s' % list(out))
    return out

def run(glb_path, car_id, meta, out_assets, out_docs, make_preview=True):
    t0 = time.time(); g = GLB(glb_path); j = g.j; rep = {'fonte': os.path.basename(glb_path)}
    log('== Lendo', os.path.basename(glb_path)); lic = j.get('asset', {}).get('extras', {})
    mats = read_materials(g, None); prims = load_triangles(g)
    log('materiais:', len(mats), '| primitivas:', len(prims), '| triangulos:', sum(len(p['idx']) for p in prims))
    # ---- unidades e eixos
    allv = np.concatenate([p['pos'] for p in prims]); ext = allv.max(0) - allv.min(0)
    horiz = max(ext[0], ext[2]); scale = None
    for s in (1.0, 0.01, 100.0, 0.001, 1000.0, 0.0254, 0.1, 10.0):
        if 2.0 <= horiz * s <= 8.5: scale = s; break
    if scale is None: raise SystemExit('Nao consegui descobrir a escala (extensao %.3f). Informe "scale" no .json.' % horiz)
    if meta.get('realLength'): scale = float(meta['realLength']) / horiz; log('redimensionado ao comprimento real de %.3f m' % float(meta['realLength']))
    if meta.get('scale'): scale = float(meta['scale'])
    rep['escala_unidade'] = scale; log('escala de unidade:', scale)
    for p in prims: p['pos'] = p['pos'] * scale
    rot = 0
    ext = (allv.max(0) - allv.min(0)) * scale
    if ext[0] > ext[2] * 1.15: rot = 1   # comprimento esta em X -> gira 90 graus
    def rotY(v, k):
        v = v.copy()
        if k == 1: x, z = v[..., 0].copy(), v[..., 2].copy(); v[..., 0] = z; v[..., 2] = -x
        elif k == 2: v[..., 0] *= -1; v[..., 2] *= -1
        return v
    for p in prims:
        p['pos'] = rotY(p['pos'], rot)
        if p['nr'] is not None: p['nr'] = rotY(p['nr'], rot)
    # frente: vidros ficam atras do centro do carro
    gl = [i for i, o in enumerate(mats) if re.search(r'glass|window|windsh|vidro', o.name.lower()) or o.transm > 0.3]
    allv = np.concatenate([p['pos'] for p in prims]); zc = (allv[:, 2].min() + allv[:, 2].max()) / 2
    gz = [p['pos'][:, 2].mean() for p in prims if p['mat'] in gl and len(p['pos']) > 50]
    flip = bool(meta.get('flip', False))
    if gz and np.mean(gz) > zc + 0.05 * (allv[:, 2].max() - allv[:, 2].min()): flip = not flip
    if flip:
        for p in prims:
            p['pos'] = rotY(p['pos'], 2)
            if p['nr'] is not None: p['nr'] = rotY(p['nr'], 2)
    rep['rotacao_90'] = bool(rot); rep['girado_180'] = flip
    log('eixo do comprimento girado:', bool(rot), '| frente invertida:', flip)
    # ---- triangulos soltos por prim
    tris = []
    for pi, p in enumerate(prims):
        idx = p['idx']; P = p['pos'][idx]
        if p['nr'] is not None: N = p['nr'][idx]
        else:
            fn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12); N = np.repeat(fn[:, None, :], 3, 1)
        N = N / np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)
        UV = p['uv'][idx] if p['uv'] is not None else np.zeros((len(idx), 3, 2))
        comp = components_of(idx, len(p['pos']), p['pos'])
        tris.append(dict(P=P, N=N, UV=UV, mat=p['mat'], path=p['path'], comp=comp))
    gmin_y = min(t['P'][:, :, 1].min() for t in tris)
    # ---- ilhas (componentes) -> procura rodas
    pieces = []
    for pi, t in enumerate(tris):
        for c in np.unique(t['comp']):
            sel = t['comp'] == c; Q = t['P'][sel].reshape(-1, 3)
            pieces.append(dict(pi=pi, c=int(c), mn=Q.min(0), mx=Q.max(0), tris=int(sel.sum())))
    rep['ilhas'] = len(pieces)
    wh = find_wheels(pieces, gmin_y, rep)
    # ---- shifts: x centrado nas rodas, z = ponto medio dos eixos, y = chao
    cxs = np.mean([abs(wh[n]['c'][0]) for n in WN]); zf = np.mean([wh['FL']['c'][2], wh['FR']['c'][2]]); zr = np.mean([wh['RL']['c'][2], wh['RR']['c'][2]])
    xoff = -np.mean([wh[n]['c'][0] for n in WN]); zoff = -(zf + zr) / 2
    R = np.mean([(wh[n]['mx'][1] - wh[n]['mn'][1]) / 2 for n in WN]); ygr = np.mean([wh[n]['mn'][1] for n in WN]); yoff = -ygr
    shift = np.array([xoff, yoff, zoff])
    for t in tris: t['P'] = t['P'] + shift
    for n in WN: wh[n]['mn'] = wh[n]['mn'] + shift; wh[n]['mx'] = wh[n]['mx'] + shift; wh[n]['c'] = wh[n]['c'] + shift
    for p in pieces: p['mn'] = p['mn'] + shift; p['mx'] = p['mx'] + shift
    rep.update(raio_pneu=round(float(R), 4), bitola=round(float(cxs * 2), 3), entre_eixos=round(float(zf - zr), 3), deslocamento=[round(float(x), 4) for x in shift])
    log('raio do pneu %.3f m | bitola %.3f m | entre-eixos %.3f m' % (R, cxs * 2, zf - zr))
    # ---- atribuicao de triangulos: roda / corpo / oculto
    nomeoculto = re.compile(r'engine|motor|undercar|underbody|transmission|gearbox|chassis_?floor', re.I)
    calip = re.compile(r'calip|calliper|caliper|pin[cç]a', re.I)
    group = []   # por prim: array de rotulos por triangulo: -1 oculto, 0 corpo, 1..4 rodas
    wcyl = {n: (wh[n]['c'], (wh[n]['mx'][1] - wh[n]['mn'][1]) / 2, (wh[n]['mx'][0] - wh[n]['mn'][0]) / 2) for n in WN}
    hidden_tris = 0; hidden_names = set(); piece_by = {(p['pi'], p['c']): p for p in pieces}
    for pi, t in enumerate(tris):
        lab = np.zeros(len(t['P']), np.int8); matname = mats[t['mat']].src if t['mat'] >= 0 else ''
        for c in np.unique(t['comp']):
            p = piece_by[(pi, int(c))]; ctr = (p['mn'] + p['mx']) / 2; sel = t['comp'] == c; label = 0
            nm = t['path'] + ' ' + matname
            if nomeoculto.search(nm): label = -1; hidden_names.add(matname or t['path'].split('/')[-1].strip())
            elif not calip.search(nm):
                for k, n in enumerate(WN):
                    cc, rr, hw = wcyl[n]
                    if abs(ctr[0] - cc[0]) <= hw + 0.02 and math.hypot(ctr[1] - cc[1], ctr[2] - cc[2]) <= rr + 0.02 and (p['mx'][1] - p['mn'][1]) <= 2 * rr + 0.05: label = k + 1; break
            lab[sel] = label
        group.append(lab); hidden_tris += int((lab == -1).sum())
    rep['partes_ocultas'] = sorted(hidden_names); rep['triangulos_ocultos'] = hidden_tris
    if hidden_names: log('removido (escondido sob o capo/chao):', ', '.join(sorted(hidden_names)), '->', hidden_tris, 'triangulos')
    # ---- separacao pneu x aro (por raio) dentro de cada roda
    rim_ratio = float(meta.get('rimRatio', 0.725)); tire_idx_marker = -2
    tire_tri = {}
    for pi, t in enumerate(tris):
        for k, n in enumerate(WN):
            sel = group[pi] == k + 1
            if not sel.any(): continue
            c = wcyl[n][0]; ctr = t['P'][sel].mean(1) - c; r = np.hypot(ctr[:, 1], ctr[:, 2]); tire_tri[(pi, k)] = (sel, r > rim_ratio * wcyl[n][1])
    nt = sum(int(v[1].sum()) for v in tire_tri.values()); nr_ = sum(int((~v[1]).sum()) for v in tire_tri.values())
    rep['roda_tris'] = dict(pneu=nt, aro=nr_); log('rodas: %d triangulos de pneu + %d de aro (corte em %.0f%% do raio)' % (nt, nr_, rim_ratio * 100))
    # ---- materiais finais (adiciona material de pneu)
    for o in mats:
        o.used = False
    use = {}
    for pi, t in enumerate(tris):
        sel = group[pi] == 0
        if sel.any() and t['mat'] >= 0:
            z = t['P'][sel][:, :, 2]; u = use.get(t['mat'], (1e9, -1e9)); use[t['mat']] = (min(u[0], z.min()), max(u[1], z.max()))
    L = float(np.concatenate([t['P'][group[i] >= 0].reshape(-1, 3) for i, t in enumerate(tris)])[:, 2].ptp()) if False else float(np.ptp(np.concatenate([t["P"][group[i] >= 0].reshape(-1, 3) for i, t in enumerate(tris)])[:, 2]))
    light_rep = classify_light_and_glass(mats, use, L)
    # pintura
    body_area = {}
    for pi, t in enumerate(tris):
        sel = group[pi] == 0
        if not sel.any() or t['mat'] < 0: continue
        P = t['P'][sel]; a = 0.5 * np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1); body_area[t['mat']] = body_area.get(t['mat'], 0) + float(a.sum())
    tot_area = sum(body_area.values()) or 1
    wheel_mats = set(t['mat'] for pi, t in enumerate(tris) if (group[pi] > 0).any())
    BAD = re.compile(r'glass|window|windsh|lens|light|lamp|led|brake|calip|rotor|disc|tyre|tire|rubber|wheel|rim|chrom|trim|interior|seat|leather|carbon|cockpit|gauge|dash|steer|badge|logo|emblem|plate|grill|exhaust|engine|motor|under|chassis|misc|wood|mirror|metal|plastic|detail|belt|coloured|colour_?zone|base', re.I)
    good = re.compile(r'paint|lacquer|varnish|body_?colou?r|carroceria|pintura|carp_|car_?paint|^body$|exterior|shell', re.I)
    pcand = []
    for mi, o in enumerate(mats):
        if mi not in body_area or mi in wheel_mats or o.mode == 'blend' or o.flags or o.is_glass: continue
        if o.tex and not good.search(o.name): continue
        if good.search(o.name) or (not BAD.search(o.name) and not o.tex and body_area[mi] > 0.08 * tot_area): pcand.append(mi)
    pcand.sort(key=lambda m: -body_area[m]); zones = []
    for k, mi in enumerate(pcand):
        zy = np.concatenate([t['P'][group[pi] == 0][:, :, 1].ravel() for pi, t in enumerate(tris) if t['mat'] == mi and (group[pi] == 0).any()])
        frac = body_area[mi] / tot_area; high = zy.mean() > 0.78 * (allv[:, 1].max() - allv[:, 1].min()) 
        zones.append(dict(mat=mi, name=('Teto' if (k > 0 and high) else 'Carroceria' if k == 0 else 'Detalhes %d' % k), frac=frac))
        mats[mi].coat = True
    rep['pintura'] = [dict(material=mats[z['mat']].name, zona=z['name'], area_pct=round(z['frac'] * 100, 1)) for z in zones]
    log('pintura:', ', '.join('%s=%s (%.0f%%)' % (z['name'], mats[z['mat']].name, z['frac'] * 100) for z in zones) or 'nenhuma detectada')
    # material de pneu
    tire_mat = Mat(); tire_mat.name = 'tire_rubber'; tire_mat.src = 'tire'; tire_mat.color = [0.025, 0.025, 0.027, 1]; tire_mat.metal = 0.0; tire_mat.rough = 0.92; tire_mat.mode = 'opaque'; tire_mat.coat = False
    tire_mat.tex = None; tire_mat.img = None; tire_mat.flags = {}; tire_mat.is_glass = False; tire_mat.transm = 0; tire_mat.alpha_info = None; tire_mat.avg = None
    # ---- modo de mistura por analise de alfa da textura
    notes = []
    used_alpha = {}
    for pi, t in enumerate(tris):
        o = mats[t['mat']] if t['mat'] >= 0 else None
        if o is None or o.img is None or o.mode != 'blend': continue
        ta = np.asarray(o.img)[:, :, 3]; h, w = ta.shape; cu = t['UV'][:, :, 0].mean(1); cv = t['UV'][:, :, 1].mean(1)
        used_alpha.setdefault(id(o), []).append(ta[(cv % 1.0 * h).astype(int) % h, (cu % 1.0 * w).astype(int) % w])
    for o in mats:
        if o.mode == 'blend' and o.img is not None and id(o) in used_alpha:
            ua = np.concatenate(used_alpha[id(o)]); low = float((ua < 250).mean()); mid = float(((ua > 12) & (ua < 243)).mean())
            if low < 0.01: o.mode = 'opaque'; notes.append('%s: alfa da textura so e usado em texels opacos -> opaque (evita ordenacao de transparencia)' % o.name)
            elif mid < 0.08: o.mode = 'mask'; notes.append('%s: alfa binario (recorte) -> mask' % o.name)
            else: notes.append('%s: transparencia real mantida (blend)' % o.name)
        elif o.mode == 'blend' and o.img is None and o.color[3] >= 0.98: o.mode = 'opaque'
        if o.transm > 0.3 and o.mode == 'opaque': o.mode = 'blend'; o.color[3] = min(o.color[3], 0.3)
        # materiais de interior/plastico: brilho metalico nao faz sentido
        if re.search(r'interior|seat|dash|plastic|rubber|belt|cockpit|leather', o.name.lower()) and o.metal > 0.2: notes.append('%s: metal %.2f -> 0.12 (plastico/tecido)' % (o.name, o.metal)); o.metal = 0.12
    # ---- escreve prims
    binw = Bin(); body_prims = []; wheel_prims = {n: [] for n in WN}; matlist = []; matmap = {}
    def mat_slot(o):
        if id(o) in matmap: return matmap[id(o)]
        matmap[id(o)] = len(matlist); matlist.append(o); return matmap[id(o)]
    # pequenos grupos por material
    def add_group(P, N, UV, o, dest, cx=None):
        if len(P) == 0: return
        mi = mat_slot(o)
        # divide se passar de ~65k vertices (em chunks de triangulos)
        step = 20000
        for s0 in range(0, len(P), step):
            Pp = P[s0:s0 + step]; 
            if cx is not None: Pp = Pp - cx
            dest.append(emit_prim(binw, Pp, N[s0:s0 + step], UV[s0:s0 + step], mi))
    # corpo: agrupa por material e por celula espacial grosseira para culling
    for mi_ in sorted(set(t['mat'] for t in tris)):
        o = mats[mi_] if mi_ >= 0 else None
        if o is None: continue
        Ps = []; Ns = []; Us = []
        for pi, t in enumerate(tris):
            if t['mat'] != mi_: continue
            sel = group[pi] == 0
            if sel.any(): Ps.append(t['P'][sel]); Ns.append(t['N'][sel]); Us.append(t['UV'][sel])
        if Ps: add_group(np.concatenate(Ps), np.concatenate(Ns), np.concatenate(Us), o, body_prims)
        for k, n in enumerate(WN):
            Pr = []; Nr = []; Ur = []; Pt = []; Nt = []; Ut = []
            for pi, t in enumerate(tris):
                if t['mat'] != mi_ or (pi, k) not in tire_tri: continue
                sel, istire = tire_tri[(pi, k)]; ii = np.where(sel)[0]
                a = ii[~istire]; b = ii[istire]
                if len(a): Pr.append(t['P'][a]); Nr.append(t['N'][a]); Ur.append(t['UV'][a])
                if len(b): Pt.append(t['P'][b]); Nt.append(t['N'][b]); Ut.append(t['UV'][b])
            cx = wcyl[n][0]
            if Pr: add_group(np.concatenate(Pr), np.concatenate(Nr), np.concatenate(Ur), o, wheel_prims[n], cx)
            if Pt: add_group(np.concatenate(Pt), np.concatenate(Nt), np.concatenate(Ut), tire_mat, wheel_prims[n], cx)
    # ---- texturas
    texdir = os.path.join(out_assets, car_id, 'tex'); os.makedirs(texdir, exist_ok=True)
    for f in os.listdir(texdir): os.remove(os.path.join(texdir, f))
    mans = []; tex_bytes = 0; tmax = int(meta.get('maxTex', 1024))
    for o in matlist:
        d = {'name': o.name, 'color': [round(float(x), 4) for x in o.color], 'mode': o.mode, 'metal': round(float(min(max(o.metal, 0), 1)), 3), 'rough': round(float(min(max(o.rough, 0.04), 1)), 3)}
        if o.coat: d['coat'] = True
        d.update({k: True for k in o.flags})
        if o.img is not None:
            im = o.img
            if max(im.size) > tmax: r_ = tmax / max(im.size); im = im.resize((max(1, int(im.size[0] * r_)), max(1, int(im.size[1] * r_))), Image.LANCZOS)
            has_a = o.mode in ('mask', 'blend') and o.alpha_info and o.alpha_info[0] < 250
            fn = o.name + ('.png' if max(im.size) <= 128 else '.webp'); fp = os.path.join(texdir, fn)
            im = im if has_a else im.convert('RGB')
            if fn.endswith('.png'): im.save(fp, optimize=True)
            else: im.save(fp, 'WEBP', quality=92, method=6)
            d['tex'] = 'tex/' + fn; tex_bytes += os.path.getsize(fp)
        mans.append(d)
    buf = b''.join(binw.chunks)
    # ---- medidas finais
    bodyP = np.concatenate([t['P'][group[i] == 0].reshape(-1, 3) for i, t in enumerate(tris) if (group[i] == 0).any()])
    allP = np.concatenate([np.concatenate([bodyP] + [t['P'][group[i] > 0].reshape(-1, 3) for i, t in enumerate(tris) if (group[i] > 0).any()])])
    height = float(np.percentile(bodyP[:, 1], 99.7)); width = float(np.ptp(bodyP[:, 0])); length = float(np.ptp(allP[:, 2]))
    man = {'mats': mans, 'body': body_prims, 'wheels': {n: {'pivot': [round(float(x), 4) for x in wcyl[n][0]], 'prims': wheel_prims[n]} for n in WN},
           'radius': round(float(R), 4), 'length': round(length, 3), 'width': round(width, 3), 'height': round(height, 3), 'track': round(float(cxs * 2), 3), 'wheelbase': round(float(zf - zr), 3)}
    # luzes: nada a mais; flags ja nos materiais
    cdir = os.path.join(out_assets, car_id); os.makedirs(cdir, exist_ok=True)
    json.dump(man, open(os.path.join(cdir, 'car.json'), 'w'), separators=(',', ':')); open(os.path.join(cdir, 'car.wasm'), 'wb').write(buf)
    # ---- verificacao: decodifica o binario de volta
    chk = np.concatenate([decode_prim(buf, pr)[0] for pr in body_prims]); err = max(abs(chk.min(0) - bodyP.min(0)).max(), abs(chk.max(0) - bodyP.max(0)).max())
    rep['verificacao_bbox_erro_m'] = round(float(err), 5); log('verificacao do binario: erro maximo de caixa %.5f m' % err)
    rep.update(comprimento=man['length'], largura=man['width'], altura=man['height'], triangulos_corpo=sum(p['ni'] for p in body_prims) // 3, triangulos_rodas=sum(p['ni'] for n in WN for p in wheel_prims[n]) // 3,
               vertices=sum(p['n'] for p in body_prims) + sum(p['n'] for n in WN for p in wheel_prims[n]), bytes_wasm=len(buf), bytes_texturas=tex_bytes, prims=len(body_prims) + sum(len(wheel_prims[n]) for n in WN))
    rep['luzes'] = [dict(material=a, tipo=b, motivo=c) for a, b, c in light_rep]; rep['notas'] = notes
    rep['licenca'] = lic
    # ---- registro
    entry = build_entry(car_id, meta, man, zones, mats, rep, glb_path)
    entry['bytes'] = len(buf) + tex_bytes + os.path.getsize(os.path.join(cdir, 'car.json'))
    # ---- relatorio
    if out_docs:
        os.makedirs(out_docs, exist_ok=True)
        if make_preview:
            try: previews(tris, group, mats, tire_tri, wcyl, out_docs, rim_ratio)
            except Exception as e: log('preview falhou:', e)
        write_report(out_docs, entry, rep, man)
    log('pronto em %.1fs' % (time.time() - t0)); return entry, rep, man

def torque_curve(meta):
    """gera a curva de torque [[rpm, Nm],...] a partir de cv, torque maximo e rpms (aproximacao honesta, nao dinamometro)"""
    hp = float(meta['hp']); rmax = float(meta.get('rpmMax', 7000)); rp = float(meta.get('rpmPower', rmax * 0.8)); idle = float(meta.get('idle', 850))
    w = lambda r: r * 2 * math.pi / 60.0; P = hp * 745.7; Tp = P / w(rp)
    nm = float(meta.get('nm') or Tp * 1.12); nm = max(nm, Tp); rt = float(meta.get('rpmTorque') or rp * 0.55)
    if rt >= rp: rt = rp * 0.6
    pts = [[0, nm * 0.35], [idle, nm * 0.5], [rt * 0.6, nm * 0.85], [rt, nm], [(rt + rp) / 2, (nm + Tp) / 2], [rp, Tp], [rmax - 250, Tp * 0.6], [rmax, 0]]
    out = []
    for a, b in pts:   # rpm estritamente crescente
        if not out or a > out[-1][0] + 50: out.append([int(a), int(round(b))])
    pts = out
    return {'torque': pts, 'rpmMax': int(rmax), 'rpmCut': int(rmax - 250), 'idle': int(idle)}

def build_entry(car_id, meta, man, zones, mats, rep, glb_path):
    name, brand, year = guess_names(os.path.basename(glb_path))
    vol = man['length'] * man['width'] * man['height']
    mass = int(meta.get('mass', max(800, min(2600, round(vol * 130, -1)))))
    params = {'mass': mass, 'susp': meta.get('susp', 'sport')}
    dr = str(meta.get('drive', '')).upper()
    if dr == 'FWD': params['fwd'] = True
    elif dr == 'AWD': params['awd'] = True
    if meta.get('hp') and 'torque' not in meta: params.update(torque_curve(meta))
    for k in ('awd', 'fwd', 'torque', 'rpmMax', 'rpmCut', 'idle', 'vMax', 'gears', 'final', 'shiftUp', 'shiftDn', 'steerMax', 'cdA', 'brakeT', 'offroad'): 
        if k in meta: params[k] = meta[k]
    if isinstance(meta.get('params'), dict): params.update(meta['params'])
    names = {id(m): m.name for m in mats}
    paint = {'zones': [{'name': z['name'], 'mats': [mats[z['mat']].name]} for z in zones]} if zones else False
    if paint and meta.get('colors'): paint['colors'] = meta['colors']
    elif paint: paint['colors'] = [{'name': n, 'hex': h} for n, h in [('Branco', '#f2f2f0'), ('Preto', '#0d0e10'), ('Prata', '#a9adb2'), ('Cinza', '#5b6066'), ('Vermelho', '#b3121f'), ('Azul', '#1f4fa8'), ('Verde', '#1d5a3a'), ('Amarelo', '#e5b81a'), ('Laranja', '#e2571c')]]
    e = {'id': car_id, 'dir': car_id, 'name': meta.get('name', name), 'brand': meta.get('brand', brand), 'class': meta.get('class', 'Compacto'), 'specs': meta.get('specs', ''),
         'scale': float(meta.get('scale_game', 1.2)), 'realH': round(man['height'], 3), 'params': params, 'paint': paint, 'cyl': int(meta.get('cyl', 4)), 'v2': True}
    if year: e['year'] = int(year)
    for k in ('engine', 'electric', 'year'):
        if k in meta: e[k] = meta[k]
    return e

# ------------------------------------------------------------------ previa (software)
def previews(tris, group, mats, tire_tri, wcyl, out_docs, rim_ratio):
    def colr(o, UV):
        c = np.array(o.color[:3]); 
        if o.avg is not None: c = c * np.array(o.avg)
        return c
    P = []; C = []; A = []
    for pi, t in enumerate(tris):
        keep = group[pi] >= 0
        if not keep.any(): continue
        o = mats[t['mat']]; n = int(keep.sum()); base = np.array(o.color[:3])
        if o.img is not None:
            ta = np.asarray(o.img); h, w = ta.shape[:2]; cu = t['UV'][keep][:, :, 0].mean(1); cv = t['UV'][keep][:, :, 1].mean(1)
            smp = ta[(cv % 1.0 * h).astype(int) % h, (cu % 1.0 * w).astype(int) % w, :3].astype(float) / 255; col = base * np.power(smp, 2.2)
        else: col = np.tile(base, (n, 1))
        P.append(t['P'][keep]); C.append(col); A.append(np.full(n, o.color[3] if o.mode == 'blend' else 1.0))
    P = np.concatenate(P); C = np.concatenate(C); A = np.concatenate(A)
    def view(yaw, pitch, size=(820, 400), sel=None, colors=None):
        cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
        Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]); Rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]]); Rm = Rx @ Ry
        Pp = P if sel is None else P[sel]; Cc = (C if colors is None else colors) if sel is None else (C if colors is None else colors)[sel]; Aa = A if sel is None else A[sel]
        Q = (Pp.reshape(-1, 3) @ Rm.T).reshape(-1, 3, 3); n = np.cross(Q[:, 1] - Q[:, 0], Q[:, 2] - Q[:, 0]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        lam = np.abs(n[:, 2]) * 0.55 + 0.45; sc = min(size[0] / (np.ptp(Q[:, :, 0]) * 1.08), size[1] / (np.ptp(Q[:, :, 1]) * 1.08)); order = np.argsort(Q[:, :, 2].mean(1))
        xs = (Q[:, :, 0] - (Q[:, :, 0].min() + Q[:, :, 0].max()) / 2) * sc + size[0] / 2; ys = size[1] / 2 - (Q[:, :, 1] - (Q[:, :, 1].min() + Q[:, :, 1].max()) / 2) * sc
        img = Image.new('RGB', size, (214, 222, 230)); d = ImageDraw.Draw(img, 'RGBA')
        for k in order:
            c = np.clip(np.power(Cc[k], 1 / 2.2) * lam[k], 0, 1) * 255
            d.polygon([(xs[k, 0], ys[k, 0]), (xs[k, 1], ys[k, 1]), (xs[k, 2], ys[k, 2])], fill=(int(c[0]), int(c[1]), int(c[2]), int(255 * min(1, max(Aa[k], 0.35)))))
        return img
    vs = [view(math.pi / 2, 0), view(math.pi / 2 - 0.6, 0.3), view(-math.pi / 2 + 0.6 + math.pi, 0.3), view(0, math.pi / 2 - 0.01)]
    sheet = Image.new('RGB', (1640, 800))
    for k, im in enumerate(vs): sheet.paste(im, ((k % 2) * 820, (k // 2) * 400))
    sheet.save(os.path.join(out_docs, 'vistas.png'))
    # roda: pneu (vermelho) x aro (azul)
    n = 'FL'; k = 0; c0 = wcyl[n][0]; Rw = wcyl[n][1]; items = []
    for pi, t in enumerate(tris):
        if (pi, k) in tire_tri:
            sel, ist = tire_tri[(pi, k)]; ii = np.where(sel)[0]
            for idx, col in ((ii[~ist], (60, 80, 210)), (ii[ist], (200, 50, 50))):
                for q in t['P'][idx] - c0: items.append((q, col))
    im = Image.new('RGB', (560, 560), (235, 235, 235)); d = ImageDraw.Draw(im); items.sort(key=lambda it: it[0][:, 0].mean())
    for q, col in items: d.polygon([(280 + v[2] / Rw * 250, 280 - v[1] / Rw * 250) for v in q], fill=col)
    im.save(os.path.join(out_docs, 'roda.png'))

def write_report(out_docs, entry, rep, man):
    json.dump(rep, open(os.path.join(out_docs, 'analysis.json'), 'w'), indent=1, ensure_ascii=False, default=float)
    L = ['# Analise: %s' % entry['name'], '', '*Gerado automaticamente por tools/cars/addcar.py*', '',
         '## Dimensoes', '- Comprimento %.2f m | largura %.2f m | altura %.2f m' % (rep['comprimento'], rep['largura'], rep['altura']),
         '- Entre-eixos %.3f m | bitola %.3f m | raio do pneu %.3f m' % (rep['entre_eixos'], rep['bitola'], rep['raio_pneu']),
         '- Escala de unidade aplicada: %s | eixo girado 90: %s | frente invertida: %s' % (rep['escala_unidade'], rep['rotacao_90'], rep['girado_180']), '',
         '## Rodas', '- 4 rodas detectadas por geometria (cilindros: diametro/largura/altura do chao), %d ilhas de malha analisadas.' % rep['ilhas'],
         '- Pneu x aro separados por raio: %d tris de pneu (borracha fosca) + %d de aro (liga metalica). Veja `roda.png` (azul = aro, vermelho = pneu).' % (rep['roda_tris']['pneu'], rep['roda_tris']['aro']),
         '- Pinças de freio ficam no corpo (nao giram com a roda).', '',
         '## Luzes e vidros', '| Material | Tipo | Motivo |', '|---|---|---|']
    for x in rep['luzes']: L.append('| %s | %s | %s |' % (x['material'], ', '.join(x['tipo']), x['motivo']))
    L += ['', '## Pintura', ] + ['- **%s**: material `%s` (%.1f%% da area)' % (z['zona'], z['material'], z['area_pct']) for z in rep['pintura']] + ['',
          '## Geometria', '- Triangulos: corpo %d + rodas %d | vertices %d | prims %d' % (rep['triangulos_corpo'], rep['triangulos_rodas'], rep['vertices'], rep['prims']),
          '- Removido por estar escondido: %s (%d triangulos)' % (', '.join(rep['partes_ocultas']) or 'nada', rep['triangulos_ocultos']),
          '- car.wasm %.1f MB + texturas %.1f MB' % (rep['bytes_wasm'] / 1e6, rep['bytes_texturas'] / 1e6), '- Verificacao do binario (erro de caixa): %s m' % rep['verificacao_bbox_erro_m'], '', '## Notas']
    L += ['- ' + n for n in rep['notas']] or ['- (nenhuma)']
    if rep.get('licenca'): L += ['', '## Licenca / credito do modelo', '```', json.dumps(rep['licenca'], indent=1, ensure_ascii=False), '```']
    L += ['', '## Entrada em cars.json', '```json', json.dumps(entry, indent=1, ensure_ascii=False), '```']
    open(os.path.join(out_docs, 'ANALISE.md'), 'w', encoding='utf8').write('\n'.join(L))

# ------------------------------------------------------------------ registro + manifest
def update_registry(root, entry, block_legacy=True):
    cp = os.path.join(root, 'assets', 'cars', 'cars.json'); reg = json.load(open(cp, encoding='utf8')) if os.path.exists(cp) else {'cars': []}
    cars = reg.get('cars', []); blocked_now = []
    if block_legacy:
        for c in cars:
            if not c.get('v2') and not c.get('blocked'): c['blocked'] = True; blocked_now.append(c['id'])
    cars = [c for c in cars if c['id'] != entry['id']]; cars.append(entry); reg['cars'] = cars
    json.dump(reg, open(cp, 'w', encoding='utf8'), indent=1, ensure_ascii=False); return reg, blocked_now

def update_manifest(root, car_id, blocked_dirs):
    mp = os.path.join(root, 'assets', 'manifest.json')
    if not os.path.exists(mp): return
    man = json.load(open(mp, encoding='utf8')); files = man.get('files')
    if not isinstance(files, list): return
    drop = ['assets/cars/%s/' % d for d in blocked_dirs] + ['assets/cars/%s/' % car_id]
    files = [f for f in files if not any(str(f[0]).startswith(p) for p in drop)]
    base = os.path.join(root, 'assets', 'cars', car_id)
    for dp, _, fs in os.walk(base):
        for f in fs: fp = os.path.join(dp, f); files.append(['assets/' + os.path.relpath(fp, os.path.join(root, 'assets')).replace(os.sep, '/'), os.path.getsize(fp)])
    cj = os.path.join(root, 'assets', 'cars', 'cars.json'); files = [f for f in files if f[0] != 'assets/cars/cars.json']; files.append(['assets/cars/cars.json', os.path.getsize(cj)])
    man['files'] = files
    for k in ('v', 'version', 'ver'):
        if k in man: man[k] = time.strftime('%Y%m%d%H%M%S')
    json.dump(man, open(mp, 'w', encoding='utf8'), separators=(',', ':'))

def process(path, root, car_id=None, meta_path=None, preview=True, block=True):
    stem = os.path.splitext(os.path.basename(path))[0]
    cid = car_id or re.sub(r'[^a-z0-9]+', '-', re.sub(r'^(19|20)\d\d[_\- ]+', '', stem.lower())).strip('-')
    meta = {}
    mp = meta_path or os.path.splitext(path)[0] + '.json'
    if os.path.exists(mp): meta = json.load(open(mp, encoding='utf8')); log('metadados:', os.path.basename(mp))
    assets = os.path.join(root, 'assets', 'cars'); docs = os.path.join(root, 'docs', 'cars', cid)
    entry, rep, man = run(path, cid, meta, assets, docs, preview)
    reg, blocked = update_registry(root, entry, block)
    if blocked: log('carros antigos bloqueados (nao carregam nem baixam):', ', '.join(blocked))
    blocked_dirs = [c['dir'] for c in reg['cars'] if c.get('blocked')]
    update_manifest(root, cid, blocked_dirs)
    return cid

def main():
    ap = argparse.ArgumentParser(description='GLB -> carro do Horizon Club Unlimited')
    ap.add_argument('glb', nargs='?'); ap.add_argument('--id'); ap.add_argument('--meta'); ap.add_argument('--root', default='.')
    ap.add_argument('--incoming', action='store_true', help='processa tudo em incoming/cars/*.glb'); ap.add_argument('--no-preview', action='store_true'); ap.add_argument('--keep-legacy', action='store_true', help='nao bloqueia os carros antigos')
    ap.add_argument('--purge-blocked', action='store_true', help='APAGA as pastas e entradas dos carros bloqueados')
    a = ap.parse_args(); root = os.path.abspath(a.root)
    if a.purge_blocked:
        cp = os.path.join(root, 'assets', 'cars', 'cars.json'); reg = json.load(open(cp, encoding='utf8')); keep = []
        for c in reg['cars']:
            if c.get('blocked'): shutil.rmtree(os.path.join(root, 'assets', 'cars', c['dir']), ignore_errors=True); log('apagado:', c['id'])
            else: keep.append(c)
        reg['cars'] = keep; json.dump(reg, open(cp, 'w', encoding='utf8'), indent=1, ensure_ascii=False); return
    if a.incoming:
        d = os.path.join(root, 'incoming', 'cars'); done = os.path.join(d, 'processed'); os.makedirs(done, exist_ok=True); n = 0
        for f in sorted(os.listdir(d)):
            if f.lower().endswith('.glb'):
                p = os.path.join(d, f); process(p, root, preview=not a.no_preview, block=not a.keep_legacy); n += 1
                shutil.move(p, os.path.join(done, f)); mj = os.path.splitext(p)[0] + '.json'
                if os.path.exists(mj): shutil.move(mj, os.path.join(done, os.path.basename(mj)))
        log('%d carro(s) processado(s).' % n); return
    if not a.glb: ap.error('informe o .glb ou use --incoming')
    process(a.glb, root, a.id, a.meta, not a.no_preview, not a.keep_legacy)

if __name__ == '__main__':
    main()
