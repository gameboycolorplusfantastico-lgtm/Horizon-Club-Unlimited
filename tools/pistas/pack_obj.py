#!/usr/bin/env python3
"""Empacota as pistas do Mario Kart DS (OBJ+MTL+PNG) para o jogo: assets/tracks/<id>/{track.json,track.wasm,minimap.png,tex/}.
uso: python3 tools/pistas/pack_obj.py ORIGEM [id ...]      (ORIGEM = pasta com uma subpasta por pista; sem ids = todas)
Escala automatica: a linha de largada (textura xadrez/start/goal) ou a largura media da pista vira ~ROAD_W metros. Tudo pode ser forcado em tracks.json.
"""
import sys, os, re, json, math, io, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw
from objlib import read_obj, find_tex, is_checker

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
ROAD_W = 17.0       # largura alvo da pista em metros (carro ~5,8 m)
START = re.compile(r'itimatu|goal|startline|^start$|start_line', re.I)
R_WATER = re.compile(r'water|^sea\d?$|nami|mizu', re.I); R_LAVA = re.compile(r'yougan|lava', re.I)
R_GRASS = re.compile(r'kusa|grass|siba|kadan', re.I); R_DIRT = re.compile(r'suna|sand|dirt|doro|mud', re.I)
R_SNOW = re.compile(r'yuki|snow', re.I); R_ICE = re.compile(r'(^|_)ice', re.I); R_BOOST = re.compile(r'dash', re.I)
R_DECO = re.compile(r'sky_sky|sky_tx|vr_sky|^sky\d*$|pasted__sky|cloud|^back|haikei|mount|yama|milky|space|fog|star$|logo|woods|^tree|^ki_|flower|kanban|moon|shadow|shdw|^mado|glass', re.I)
R_AMBIG = re.compile(r'^(lambert|material_)\d+$|^ol6_|^mc_comb|^comp', re.I)
R_SOLID_ALPHA = re.compile(r'ami|saku|fence|toge', re.I)
SURF = {'road': 1, 'grass': 2, 'dirt': 3, 'ice': 4, 'boost': 5, 'wall': 0}

class Writer:
    def __init__(s): s.buf = bytearray()
    def put(s, arr):
        while len(s.buf) % 4: s.buf.append(0)
        o = len(s.buf); s.buf += arr.tobytes(); return o
def qpos(P, mn, mx):
    size = np.maximum(mx - mn, 1e-6); q = np.round((P - mn) / size * 65535).clip(0, 65535).astype('<u2'); out = np.zeros((len(P), 4), '<u2'); out[:, :3] = q; return out
def qnrm(N):
    n = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9); out = np.zeros((len(N), 4), 'i1'); out[:, :3] = np.round(n * 127).clip(-127, 127); return out
def quv(U):
    mn = U.min(0); mx = U.max(0); size = np.maximum(mx - mn, 1e-6)
    return np.round((U - mn) / size * 65535).clip(0, 65535).astype('<u2'), [float(mn[0]), float(mn[1]), float(mx[0]), float(mx[1])]

def color_kind(avg):
    import colorsys
    r, g, b = [x / 255.0 for x in avg]; h, sat, v = colorsys.rgb_to_hsv(r, g, b); h *= 360
    if sat < 0.16 or v < 0.15: return 'road'
    if 70 <= h <= 175 and sat >= 0.22: return 'grass'
    if 10 <= h <= 55 and sat >= 0.22 and v < 0.85: return 'dirt'
    return 'road'

def classify(name, tex, alpha_frac, avg=None):
    n = (tex or name or '').lower()
    amb = bool(R_AMBIG.search(n)) or not R_GRASS.search(n) and not R_DIRT.search(n) and not R_SNOW.search(n) and not R_ICE.search(n) and not R_BOOST.search(n) and not re.search(r'road|ro\d|line|goal|start|itimatu|bridge|hasi|yuka|dash|kaido|rainbow|newroad|comb', n)
    if R_LAVA.search(n): return 'lava'
    if R_WATER.search(n): return 'water'
    if R_DECO.search(n) or (alpha_frac > 0.05 and not R_SOLID_ALPHA.search(n)): return 'deco'
    if R_BOOST.search(n): return 'boost'
    if R_ICE.search(n): return 'ice'
    if R_SNOW.search(n): return 'ice'
    if R_GRASS.search(n): return 'grass'
    if R_DIRT.search(n): return 'dirt'
    if amb and avg is not None: return color_kind(avg)
    return 'road'

def load_model(src_dir, rel, prefix):
    o = read_obj(os.path.join(src_dir, rel), src_dir); mats = {}
    for m, v in o['mats'].items():
        tp = find_tex(src_dir, (v.get('tex') or '') + '.png') if v.get('tex') else None
        a = 0.0; avg = None
        if tp:
            try:
                im = Image.open(tp).convert('RGBA'); arr = np.asarray(im).astype(float); a = float((arr[..., 3] < 250).mean()); w_ = arr[..., 3:4] / 255.0
                avg = tuple(((arr[..., :3] * w_).sum((0, 1)) / max(w_.sum(), 1e-6)).tolist())
            except Exception: pass
        mats[m] = {'avg': avg, 'tex': tp, 'alpha': a, 'kd': v.get('kd'), 'checker': bool(tp and is_checker(tp)), 'start': bool(START.search(v.get('tex') or ''))}
    return o, mats

def robust_filter(tris):
    C = np.array([t[1].mean(0) for t in tris]); lo = np.percentile(C, 0.8, axis=0); hi = np.percentile(C, 99.2, axis=0); sp = hi - lo
    keep = []
    for t, c in zip(tris, C):
        ok = all(lo[k] - 0.35 * sp[k] <= c[k] <= hi[k] + 0.35 * sp[k] for k in (0, 2))
        keep.append(ok)
    return [t for t, k in zip(tris, keep) if k], len(keep) - sum(keep)

def tri_normals(P):
    n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); l = np.linalg.norm(n, axis=1); return n / np.maximum(l, 1e-12)[:, None], l / 2

def find_start(tris, kinds, mats, names=None, uvband=None):
    """-> dict(c, along, width, y, known) a partir das texturas de largada (checker/start ou materiais manuais 'start'); None se nao houver.
    Portico vertical (placa Mario Kart): along = -normal horizontal (os carros chegam olhando a face com o texto)."""
    if names and uvband:
        def inband(t):
            v = 1.0 - float(np.mean(np.asarray(t[2])[:, 1])); v -= math.floor(v); return uvband[0] <= v <= uvband[1]
        ck = [t for t in tris if t[0] in names and inband(t) and abs(np.cross(t[1][1] - t[1][0], t[1][2] - t[1][0])[1]) > 0.5 * np.linalg.norm(np.cross(t[1][1] - t[1][0], t[1][2] - t[1][0]))]
    else: ck = None
    if ck: pass
    elif names: ck = [t for t in tris if t[0] in names]
    else: ck = ([t for t in tris if mats[t[0]]['checker']] or [t for t in tris if mats[t[0]]['start']])
    _unused =  ([t for t in tris if mats[t[0]]['checker']] or [t for t in tris if mats[t[0]]['start']])
    if not ck: return None
    if not names and len(ck) > 2:
        # varias faixas xadrez (ex.: zebras laterais de demarcacao): agrupa por proximidade e fica com a faixa que cruza a pista
        cen = np.array([t[1].mean(0)[[0, 2]] for t in ck]); par = list(range(len(ck)))
        def fnd(i):
            while par[i] != i: par[i] = par[par[i]]; i = par[i]
            return i
        for i in range(len(ck)):
            d = np.linalg.norm(cen - cen[i], axis=1)
            for j in np.where(d < 0.04 * max(np.ptp(np.concatenate([t[1] for t in tris])[:, 0]), np.ptp(np.concatenate([t[1] for t in tris])[:, 2])))[0]: par[fnd(j)] = fnd(i)
        cl = {}
        for i in range(len(ck)): cl.setdefault(fnd(i), []).append(ck[i])
        best = None
        for g in cl.values():
            q = np.concatenate([t[1] for t in g])[:, [0, 2]]; sv = np.linalg.svd(q - q.mean(0), compute_uv=False); ln = np.ptp(q @ np.linalg.svd(q - q.mean(0))[2][0])
            sc_ = (ln if len(g) <= 12 else ln * 0.2) / (1 + 0.15 * len(g))
            if best is None or sc_ > best[0]: best = (sc_, g)
        ck = best[1]
    pts = np.concatenate([t[1] for t in ck]); xz = pts[:, [0, 2]]; c = xz.mean(0); u, s, vt = np.linalg.svd(xz - c, full_matrices=False)
    pr = (xz - c) @ vt.T; ext = pr.max(0) - pr.min(0)
    across = vt[0]; along = vt[1]
    if ext[1] > ext[0]: across, along = along, across; ext = ext[::-1]
    known = False; ycen = float(pts[:, 1].mean())
    P3 = np.array([t[1] for t in ck]); fn, _ = tri_normals(P3)
    if np.abs(fn[:, 1]).mean() < 0.5:
        vn = np.array([np.mean(t[3], axis=0) if t[3] is not None else np.zeros(3) for t in ck])
        h = vn[:, [0, 2]].sum(0) if np.linalg.norm(vn[:, [0, 2]]) > 1e-6 else None
        if h is not None and np.linalg.norm(h) > 1e-6: along = -h / np.linalg.norm(h); known = True; ycen = float(pts[:, 1].min())
        else:
            h = fn[np.abs(fn[:, 1]) < 0.5][:, [0, 2]]
            if len(h) and np.linalg.norm(h[0]) > 1e-6:
                h = h * np.sign((h @ h[0])[:, None] + 1e-9); h = h.sum(0); along = h / max(np.linalg.norm(h), 1e-9)
        across = np.array([-along[1], along[0]]); ext = np.array([np.ptp(pr[:, 0]) if False else float(np.ptp((xz - c) @ across)), float(np.ptp((xz - c) @ along))])
    return {'c': c, 'along': along, 'width': float(ext[0]), 'y': ycen, 'known': known}

def make_bounds(drv, cell=2.0, H=12.0):
    """paredes invisiveis no contorno EXTERNO da area dirigivel (pista+grama+terra+gelo); buracos internos (lagos) ficam livres"""
    from scipy import ndimage
    A = np.array(drv); mn = A.reshape(-1, 3).min(0) - cell * 3; mx = A.reshape(-1, 3).max(0) + cell * 3
    gx = int((mx[0] - mn[0]) / cell) + 1; gz = int((mx[2] - mn[2]) / cell) + 1
    if gx * gz > 6e6: return []
    occ = np.zeros((gx, gz), bool); ys = {}
    for T3 in A:
        e = max(np.linalg.norm(T3[1] - T3[0]), np.linalg.norm(T3[2] - T3[1]), np.linalg.norm(T3[0] - T3[2])); n = max(1, int(math.ceil(e / (cell * 0.7))))
        for i in range(n + 1):
            for j in range(n + 1 - i):
                a, b = i / n, j / n; p = T3[0] * (1 - a - b) + T3[1] * a + T3[2] * b
                ix, iz = int((p[0] - mn[0]) // cell), int((p[2] - mn[2]) // cell); occ[ix, iz] = True; ys.setdefault((ix, iz), set()).add(int(round(p[1] / 3.0)))
    occ = ndimage.binary_closing(occ, iterations=1) | occ
    lab, nl = ndimage.label(~occ); border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    ext = np.isin(lab, list(border))
    items = []; z0 = np.zeros((3, 2)); n0 = np.zeros((3, 3))
    for (ix, iz), lv in ys.items():
        for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            jx, jz = ix + dx, iz + dz
            if 0 <= jx < gx and 0 <= jz < gz and not ext[jx, jz]: continue
            if dx: x = mn[0] + (ix + (1 if dx > 0 else 0)) * cell; za, zb = mn[2] + iz * cell, mn[2] + (iz + 1) * cell; q = lambda y: [np.array([x, y, za]), np.array([x, y, zb])]
            else: z = mn[2] + (iz + (1 if dz > 0 else 0)) * cell; xa, xb = mn[0] + ix * cell, mn[0] + (ix + 1) * cell; q = lambda y: [np.array([xa, y, z]), np.array([xb, y, z])]
            for l in lv:
                yl, yh = l * 3.0 - 3.0, l * 3.0 + H; a_, b_ = q(yl); c_, d_ = q(yh)
                items.append((np.array([a_, b_, c_]), z0, n0)); items.append((np.array([b_, d_, c_]), z0, n0))
    return items

def pack(track, src_root, outdir):
    sd = os.path.join(src_root, track['dir']); o, mats = load_model(sd, track['obj'], '')
    tris = o['tris']; tris, dropped = robust_filter(tris)
    sky = None
    if track.get('sky'):
        sk, smats = load_model(sd, track['sky'], 'sky_'); sky = (sk, smats)
    # classes por material
    kinds = {m: classify(m, os.path.splitext(os.path.basename(mats[m]['tex'] or ''))[0], mats[m]['alpha'], mats[m]['avg']) for m in mats}
    for nm in track.get('solid', []):
        if nm in kinds: kinds[nm] = 'road'
    solid = set(track.get('solid', []))
    tris_st = tris
    if track.get('start_near') and track.get('scale'):
        _v = np.concatenate([t[1] for t in tris]); _mn = np.percentile(_v, 0.5, axis=0); _mx = np.percentile(_v, 99.5, axis=0); _o = np.array([(_mn[0] + _mx[0]) / 2, float(np.percentile(_v[:, 1], 1)), (_mn[2] + _mx[2]) / 2]); nx, nz, nr = track['start_near']
        tris_st = [t for t in tris if math.hypot((t[1].mean(0)[0] - _o[0]) * track['scale'] - nx, (t[1].mean(0)[2] - _o[2]) * track['scale'] - nz) < nr]
    st = find_start(tris_st, kinds, mats, track.get('start'), track.get('start_uv'))
    # escala
    sc = track.get('scale')
    if not sc:
        if st and 4 < st['width'] < 60: sc = ROAD_W / st['width'] if st['width'] > 8 else ROAD_W / max(st['width'] * 1.8, 1)
        else:
            # largura media da pista: 2*area/perimetro dos triangulos 'road' planos
            P = np.array([t[1] for t in tris if kinds[t[0]] == 'road']); n, a = tri_normals(P); flat = np.abs(n[:, 1]) > 0.9
            area = a[flat].sum(); allp = P[flat]; ex = allp.reshape(-1, 3).max(0) - allp.reshape(-1, 3).min(0); sc = 0.0
            # perimetro aproximado pelas arestas que aparecem uma vez
            E = {}
            for T in allp:
                for i in range(3):
                    p, q = tuple(np.round(T[i], 2)), tuple(np.round(T[(i + 1) % 3], 2)); k = (p, q) if p < q else (q, p); E[k] = E.get(k, 0) + 1
            per = sum(np.linalg.norm(np.array(k[0]) - np.array(k[1])) for k, c in E.items() if c == 1)
            w = 2 * area / max(per, 1e-6); sc = ROAD_W / max(w, 1e-6); print('   largura estimada', round(w, 2), 'unid')
    track['_scale'] = sc
    if not track.get('scale'):
        ex0 = np.concatenate([t[1] for t in tris]); ext = max(np.percentile(ex0[:, 0], 99.5) - np.percentile(ex0[:, 0], 0.5), np.percentile(ex0[:, 2], 99.5) - np.percentile(ex0[:, 2], 0.5)) * sc
        k = float(np.clip(math.sqrt(650.0 / max(ext, 1.0)), 1.0, 22.0 / ROAD_W)); sc *= k; print('   ajuste por tamanho x%.2f' % k)
    track['_scale'] = sc
    # transformacao: escala, centraliza xz no centro robusto
    allv = np.concatenate([t[1] for t in tris]); mn = np.percentile(allv, 0.5, axis=0); mx = np.percentile(allv, 99.5, axis=0)
    cx, cz = (mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2; y0 = float(np.percentile(allv[:, 1], 1))
    T = lambda p: (p - np.array([cx, y0, cz])) * sc
    # agrupa por material
    groups = {}
    for m, P, UV, N in tris: groups.setdefault(m, []).append((P, UV, N))
    W = Writer(); prims = []; matlist = []; texdir = os.path.join(outdir, 'tex'); os.makedirs(texdir, exist_ok=True)
    wy = []; surf_by_prim = {}
    def add_mat(key, info, kind, prefix):
        nm = prefix + re.sub(r'[^a-zA-Z0-9_]+', '_', key)
        d = {'name': nm, 'mode': 'opaque', 'kind': kind}
        if info['tex']:
            fn = nm + '.webp'; im = Image.open(info['tex']).convert('RGBA')
            if info['alpha'] > 0.01 and kind in ('deco', 'road', 'grass', 'dirt', 'ice', 'boost') and info['alpha'] > 0.01: d['mode'] = 'mask'
            elif kind == 'water' and info['alpha'] > 0.01: d['mode'] = 'blend'
            if d['mode'] == 'opaque': im = im.convert('RGB')
            im.save(os.path.join(texdir, fn), lossless=True, method=4); d['tex'] = 'tex/' + fn
        else:
            kd = info.get('kd') or [0.6, 0.6, 0.6]; im = Image.new('RGB', (4, 4), tuple(int(255 * x) for x in kd)); fn = nm + '.webp'; im.save(os.path.join(texdir, fn), lossless=True); d['tex'] = 'tex/' + fn
        if kind == 'water': d['water'] = True
        matlist.append(d); return len(matlist) - 1
    def emit(items, mi, cat, kind, surf, raw=False):
        P = np.array([x[0] for x in items]); UV = np.array([x[1] for x in items]); N = np.array([x[2] if x[2] is not None else np.zeros((3, 3)) for x in items])
        P = (P if raw else T(P.reshape(-1, 3))).reshape(-1, 3, 3)
        fn, _ = tri_normals(P)
        vn = N.mean(1); has = np.linalg.norm(vn, axis=1) > 1e-6
        # sentido do triangulo: vira para onde aponta a normal original do OBJ
        flip = has & ((fn * vn).sum(1) < 0)
        P[flip] = P[flip][:, [0, 2, 1]]; UV[flip] = UV[flip][:, [0, 2, 1]]; fn, _ = tri_normals(P)
        nn = np.repeat(fn[:, None, :], 3, axis=1)
        UV = UV.copy(); UV[..., 1] = 1.0 - UV[..., 1]
        Pf = P.reshape(-1, 3); Nf = nn.reshape(-1, 3); Uf = UV.reshape(-1, 2); idx = np.arange(len(Pf), dtype=np.int64)
        bmin, bmax = Pf.min(0), Pf.max(0); d = {'m': mi, 'n': int(len(Pf)), 'ni': int(len(idx)), 'bb': [float(x) for x in (*bmin, *bmax)], 'c': cat, 's': surf}
        d['p'] = W.put(qpos(Pf, bmin, bmax)); d['nr'] = W.put(qnrm(Nf)); u, uvb = quv(Uf); d['u'] = W.put(u); d['uvb'] = uvb
        if len(Pf) < 65536: d['it'] = 2; d['i'] = W.put(idx.astype('<u2'))
        else: d['it'] = 4; d['i'] = W.put(idx.astype('<u4'))
        prims.append(d); return Pf, fn
    allflat = []; roadtris = []; drv = []
    for m, items in groups.items():
        kind = kinds[m]; mi = add_mat(m, mats[m], kind, '')
        if kind in ('water', 'lava'):
            Pf, fn = emit(items, mi, 'Water', kind, 0); wy.append(float(np.mean(Pf[:, 1]))) if kind == 'water' else None
        elif kind == 'deco': emit(items, mi, 'Deco', kind, 0)
        else:
            Pf, fn = emit(items, mi, 'Track', kind, SURF[kind])
            for k in range(0, len(Pf), 3):
                if fn[k // 3][1] > 0.5: drv.append(Pf[k:k + 3])
            if kind in ('road', 'boost', 'ice') and m not in solid:
                for k in range(0, len(Pf), 3):
                    if fn[k // 3][1] > 0.9: roadtris.append(Pf[k:k + 3])
    if not track.get('nobound') and drv:
        wl = make_bounds(drv)
        if wl: emit(wl, 0, 'Wall', 'deco', 0, True); print('   paredes invisiveis:', len(wl), 'tris')
    sky_n = 0
    if sky:
        sk, smats = sky
        sg = {}
        for m, P_, UV, N in sk['tris']: sg.setdefault(m, []).append((P_, UV, N))
        for m, items in sg.items():
            mi = add_mat(m, smats[m], 'deco', 'sky_'); matlist[mi]['mode'] = 'opaque' if smats[m]['alpha'] < 0.01 else 'mask'
            # ceu: normalizado em torno da origem (raio 1), sem escala da pista
            P = np.array([x[0] for x in items]); ctr = (P.reshape(-1, 3).min(0) + P.reshape(-1, 3).max(0)) / 2; rad = np.abs(P.reshape(-1, 3) - ctr).max()
            items2 = [(((x[0] - ctr) / rad) / sc + np.array([cx, y0, cz]), x[1], x[2]) for x in items]
            emit(items2, mi, 'Sky', 'deco', 0); sky_n += len(items)
    for p in prims: pass
    # limites e agua
    Pall = np.concatenate([np.array(r) for r in roadtris]) if roadtris else np.zeros((1, 3))
    gmin = float(Pall[:, 1].min()); bb = np.array([p['bb'] for p in prims if p['c'] != 'Sky']); bmin = bb[:, :3].min(0); bmax = bb[:, 3:].max(0)
    waterY = float(np.min(wy)) if wy else None
    if waterY is not None and gmin > waterY - 0.6 and float(np.percentile(Pall[:, 1], 30)) < waterY + 0.6: waterY -= 0.5  # agua rasa no nivel da pista: afunda um pouco p/ nao virar piscina
    # largada
    spawn = None
    if st:
        c = np.array([(st['c'][0] - cx) * sc, (st['y'] - y0) * sc, (st['c'][1] - cz) * sc]); al = np.array([st['along'][0], st['along'][1]]); al /= np.linalg.norm(al)
        spawn = {'c': c, 'along': al, 'known': st.get('known', False)}
    man = {'prims': prims, 'mats': matlist, 'bounds': [float(x) for x in (*bmin, *bmax)], 'track': {'id': track['id'], 'nome': track['nome'], 'scale': sc, 'waterY': waterY, 'minY': gmin, 'env': track.get('env', 'day'), 'sky': sky_n > 0, 'dropped': dropped}}
    return man, W, roadtris, spawn, kinds

def find_spawn(roadtris, st, bmin, bmax):
    """celula 5 m: asfalto plano; escolhe onde ha mais pista reta (em volta da linha de largada, se houver)"""
    cell = 5.0; cg = {}
    for T3 in roadtris:
        e = max(np.linalg.norm(T3[1] - T3[0]), np.linalg.norm(T3[2] - T3[1]), np.linalg.norm(T3[0] - T3[2])); n = max(1, int(math.ceil(e / 2.0)))
        for i in range(n + 1):
            for j in range(n + 1 - i):
                a, b = i / n, j / n; p = T3[0] * (1 - a - b) + T3[1] * a + T3[2] * b
                cg.setdefault((int(p[0] // cell), int(p[2] // cell)), []).append(p[1])
    def run(px, pz, a):
        r = 0
        for s_ in range(1, 80):
            k = (int((px + math.sin(a) * s_ * cell) // cell), int((pz + math.cos(a) * s_ * cell) // cell))
            if k in cg: r = s_
            else: break
        return r
    if st is not None:
        c = st['c']; al = st['along']; a0 = math.atan2(al[0], al[1]); best = None
        for yaw in (a0, a0 + math.pi):
            r = run(c[0], c[2] if len(c) > 2 else c[1], yaw)
            if best is None or r > best[0]: best = (r, yaw)
        if st.get('known'):
            rf = run(c[0], c[2], a0); rb = run(c[0], c[2], a0 + math.pi)
            best = (rf, a0) if not (rf < 6 and rb > rf + 6) else (rb, a0 + math.pi)
        yaw = best[1]
        if st.get('refine'):
            r0 = run(c[0], c[2], yaw); cand = [(run(c[0], c[2], yaw + d * math.pi / 180), -abs(d), d) for d in range(-40, 41, 5)]
            mx = max(cand)
            if mx[0] >= r0 + 2: yaw = yaw + mx[2] * math.pi / 180
        for off in (7.0, 5.0, 3.0, 1.5, 0.0, -2.0, -4.0):
            px = c[0] - math.sin(yaw) * off; pz = c[2] - math.cos(yaw) * off
            if all((int((px + dx) // cell), int((pz + dz) // cell)) in cg for dx in (-2, 2) for dz in (-2, 2)): break
        else:
            px = c[0] - math.sin(yaw) * 7.0; pz = c[2] - math.cos(yaw) * 7.0
        ys = cg.get((int(px // cell), int(pz // cell))) or cg.get((int(c[0] // cell), int(c[2] // cell))) or [c[1]]
        below = [y for y in ys if y <= c[1] + 0.5]
        yv = float(max(below)) if below else float(min(ys, key=lambda y: abs(y - c[1])))
        return {'pos': [float(px), yv, float(pz)], 'yaw': float(yaw), 'run': best[0] * cell}
    best = None; mid = (bmin + bmax) / 2
    for (ix, iz), ys in cg.items():
        px, pz = ix * cell + cell / 2, iz * cell + cell / 2
        if not all((ix + dx, iz + dz) in cg for dx in (-1, 0, 1) for dz in (-1, 0, 1)): continue
        if any(max(cg[(ix + dx, iz + dz)]) - min(cg[(ix + dx, iz + dz)]) > 0.8 for dx in (-1, 0, 1) for dz in (-1, 0, 1)): continue
        bl, bh = 0, 0
        for hh in range(24):
            a = hh * math.pi / 12; r = run(px, pz, a)
            if r > bl: bl, bh = r, a
        sc_ = bl
        if best is None or sc_ > best[0]: best = (sc_, px, float(np.median(ys)), pz, bh)
    return {'pos': [best[1], best[2], best[3]], 'yaw': best[4], 'run': best[0] * cell}

def minimap(outdir, man, prims_geo, bmin, bmax, res):
    x0, z0 = bmin[0], bmin[2]; w = int((bmax[0] - x0) / res) + 2; h = int((bmax[2] - z0) / res) + 2
    im = Image.new('RGB', (w, h), (11, 22, 40)); dr = ImageDraw.Draw(im)
    pal = {'water': (20, 52, 92), 'lava': (150, 50, 20), 'grass': (40, 78, 54), 'dirt': (120, 100, 66), 'ice': (190, 215, 230), 'road': (178, 196, 214), 'boost': (255, 215, 60), 'wall': (60, 70, 82)}
    tp = lambda t: [((p[0] - x0) / res, (p[2] - z0) / res) for p in t]
    items = []
    for kind, T3, fl in prims_geo: items.append((T3[:, 1].mean(), kind, T3, fl))
    items.sort(key=lambda x: x[0])
    order = {'water': 0, 'lava': 0, 'grass': 1, 'dirt': 2, 'ice': 3, 'wall': 4, 'road': 5, 'boost': 6}
    for _, kind, T3, fl in sorted(items, key=lambda x: (order.get(x[1] if fl else 'wall', 4), x[0])):
        dr.polygon(tp(T3), fill=pal[kind if (fl or kind in ('water', 'lava')) else 'wall'])
    # contorno escuro ao redor da pista (legibilidade no radar)
    from PIL import ImageFilter
    rm = Image.new('L', im.size, 0); rd = ImageDraw.Draw(rm)
    for _, kind, T3, fl in items:
        if fl and kind in ('road', 'boost', 'ice'): rd.polygon(tp(T3), fill=255)
    ol = rm.filter(ImageFilter.MaxFilter(5)); base = Image.new('RGB', im.size, (4, 10, 22)); im = Image.composite(base, im, ol)
    dr = ImageDraw.Draw(im)
    for kind_, T3, fl in [(k, T3, f) for _, k, T3, f in sorted(items, key=lambda x: x[0]) if f and k in ('road', 'boost', 'ice')]: dr.polygon(tp(T3), fill=pal[kind_])
    im.save(os.path.join(outdir, 'minimap.png'), optimize=True)
    return {'img': 'tracks/%s/minimap.png' % os.path.basename(outdir), 'res': res, 'ox': float(x0), 'oz': float(z0)}

def main():
    src = sys.argv[1]; want = set(sys.argv[2:]); cfg = json.load(open(os.path.join(HERE, 'tracks.json')))['tracks']; index = []
    for tr in cfg:
        if want and tr['id'] not in want: continue
        out = os.path.join(ROOT, 'assets', 'tracks', tr['id']); shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
        print('==', tr['id']); man, W, roadtris, st, kinds = pack(tr, src, out)
        bmin = np.array(man['bounds'][:3]); bmax = np.array(man['bounds'][3:])
        spawn = find_spawn(roadtris, ({'c': st['c'], 'along': st['along'], 'known': st.get('known'), 'refine': tr.get('refine')} if st else None), bmin, bmax) if roadtris else {'pos': [0, 2, 0], 'yaw': 0, 'run': 50}
        man['spawn'] = spawn
        # geometria para o minimapa
        geo = []
        for pr in man['prims']:
            if pr['c'] in ('Sky', 'Wall'): continue
            pos = np.frombuffer(bytes(W.buf), dtype='<u2', count=pr['n'] * 4, offset=pr['p']).reshape(-1, 4)[:, :3].astype(float) / 65535.0
            bb = pr['bb']; P = np.array(bb[:3]) + pos * (np.array(bb[3:]) - np.array(bb[:3])); kind = man['mats'][pr['m']]['kind']
            if kind == 'deco': continue
            for k in range(0, len(P), 3):
                n = np.cross(P[k + 1] - P[k], P[k + 2] - P[k]); l = np.linalg.norm(n); geo.append((kind, P[k:k + 3], l > 0 and abs(n[1]) / l > 0.7))
        span = max(bmax[0] - bmin[0], bmax[2] - bmin[2]); res = max(1.0, span / 900)
        man['minimap'] = minimap(out, man, geo, bmin, bmax, res)
        open(os.path.join(out, 'track.wasm'), 'wb').write(W.buf); json.dump(man, open(os.path.join(out, 'track.json'), 'w'), separators=(',', ':'))
        t = man['track']; sz = bmax - bmin
        print('   escala %.4f  tamanho %.0f x %.0f x %.0f m  agua %s  spawn %s  prims %d  %d KB' % (t['scale'], sz[0], sz[1], sz[2], t['waterY'], [round(x, 1) for x in spawn['pos']], len(man['prims']), len(W.buf) // 1024))
        index.append({'id': tr['id'], 'nome': tr['nome'], 'thumb': 'tracks/%s/minimap.png' % tr['id'], 'size': [round(float(sz[0])), round(float(sz[2]))]})
    if not want:
        json.dump({'tracks': index}, open(os.path.join(ROOT, 'assets', 'tracks', 'index.json'), 'w'), ensure_ascii=False, indent=1)
if __name__ == '__main__': main()
