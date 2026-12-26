#!/usr/bin/env python3
"""Converte um mod de carro do GTA San Andreas (.dff + .txd, formato RenderWare)
para o formato de carro do Horizon Club Unlimited (assets/cars/<id>/car.json +
car.wasm + tex/), preservando as PECAS SEPARAVEIS do modelo (capo, porta-malas,
para-choques, portas, paralamas, para-brisa) e suas versoes danificadas (_dam),
para o sistema de dano do jogo (ver LEIA-ME-DANO.md).

Uso basico:
    python3 tools/dff2car.py carro.dff carro.txd --id meu-carro --length 4.8 --paint "#c8102e"

O que ele faz:
  1. le a hierarquia de frames do DFF (nomes tipo bonnet_ok, door_lf_dam, wheel...);
  2. escolhe uma variante quando o mod traz varias (ex.: [rt] x [srt]: fica a primeira
     de --variant, padrao rt) e descarta LOD distante (chassis_vlo), extras de tuning
     (ug_*), dummies sem geometria e pecas de efeito (f_shake, wipers...);
  3. a roda (frame "wheel") vira as 4 rodas nos wheel_*_dummy (espelhada do outro lado);
  4. texturas do TXD (DXT1/DXT3/DXT5 e formatos crus) sao decodificadas, reduzidas
     para --tex-size e gravadas em tex/ (jpg, ou webp quando tem alfa);
  5. a cor primaria/secundaria do GTA (verde/magenta marcadores) vira material de
     pintura do jogo ("Paint"/"Paint2"), entao a troca de cor da garagem funciona;
  6. normaliza para 4,49 m de comprimento, origem no chao entre os eixos
     (+Z frente, +X esquerda), igual ao tools/add_car.py.

Depois rode o registro no catalogo (assets/cars/cars.json) — ver
LEIA-ME-CATALOGO-CARROS.md. Este script NAO mexe no cars.json.
"""
import sys, os, re, json, struct, argparse
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..'))
sys.path.insert(0, HERE)
from pack import Writer

UNIT_LEN = 4.49

# ---------------------------------------------------------------- RenderWare
def read_chunks(data, off, end):
    out = []
    while off + 12 <= end:
        typ, size, ver = struct.unpack_from('<III', data, off)
        out.append((typ, off + 12, size))
        off += 12 + size
    return out

def parse_dff(path):
    data = open(path, 'rb').read()
    top = read_chunks(data, 0, len(data))
    if not top or top[0][0] != 0x10:
        raise ValueError('nao parece um DFF (chunk raiz nao e Clump)')
    _, co, cs = top[0]
    frames, geoms, atomics = [], [], []
    for typ, off, size in read_chunks(data, co, co + cs):
        if typ == 0x0E:  # FrameList
            sub = read_chunks(data, off, off + size)
            so = sub[0][1]
            n = struct.unpack_from('<I', data, so)[0]
            exts = [s for s in sub[1:] if s[0] == 3]
            for i in range(n):
                v = struct.unpack_from('<12f2i', data, so + 4 + i * 56)
                name = ''
                if i < len(exts):
                    for t2, o2, s2 in read_chunks(data, exts[i][1], exts[i][1] + exts[i][2]):
                        if t2 == 0x253F2FE:
                            name = data[o2:o2 + s2].split(b'\0')[0].decode('latin1')
                frames.append({'rot': np.array(v[:9]).reshape(3, 3), 'pos': np.array(v[9:12]),
                               'parent': v[12], 'name': name})
        elif typ == 0x1A:  # GeometryList
            for t2, o2, s2 in read_chunks(data, off, off + size):
                if t2 == 0x0F:
                    geoms.append((o2, s2))
        elif typ == 0x14:  # Atomic
            sub = read_chunks(data, off, off + size)
            fi, gi, fl, un = struct.unpack_from('<4i', data, sub[0][1])
            atomics.append({'frame': fi, 'geom': gi})
    return data, frames, geoms, atomics

def frame_world(frames):
    """Matriz 4x4 (GTA: x direita, y frente, z cima) de cada frame."""
    W = [None] * len(frames)
    def solve(i):
        if W[i] is not None:
            return W[i]
        f = frames[i]
        M = np.eye(4)
        M[:3, :3] = f['rot'].T  # linhas do DFF sao os eixos right/up/at
        M[:3, 3] = f['pos']
        if f['parent'] >= 0:
            M = solve(f['parent']) @ M
        W[i] = M
        return M
    for i in range(len(frames)):
        solve(i)
    return W

def parse_geom(data, off, size):
    sub = read_chunks(data, off, off + size)
    so = sub[0][1]
    fmt, ntris, nverts, nmorph = struct.unpack_from('<I3i', data, so)
    p = so + 16
    if fmt & 0x100:
        raise ValueError('geometria nativa (console) nao suportada')
    prelit = None
    if fmt & 8:
        prelit = np.frombuffer(data, dtype=np.uint8, count=nverts * 4, offset=p).reshape(-1, 4).copy()
        p += nverts * 4
    uv = np.zeros((nverts, 2))
    if fmt & 4:
        uv = np.frombuffer(data, dtype='<f4', count=nverts * 2, offset=p).reshape(-1, 2).astype(np.float64)
        p += nverts * 8
    if fmt & 128:
        p += nverts * 8
    p += ntris * 8  # triangulos crus (o BinMesh abaixo e a fonte dos indices por material)
    P = N = None
    for _ in range(nmorph):
        hasv, hasn = struct.unpack_from('<2I', data, p + 16)
        p += 24
        if hasv:
            P = np.frombuffer(data, dtype='<f4', count=nverts * 3, offset=p).reshape(-1, 3).astype(np.float64)
            p += nverts * 12
        if hasn:
            N = np.frombuffer(data, dtype='<f4', count=nverts * 3, offset=p).reshape(-1, 3).astype(np.float64)
            p += nverts * 12
    if N is None:
        N = np.tile([0.0, 0.0, 1.0], (nverts, 1))
    mats, splits = [], []
    for typ, o, s in sub[1:]:
        if typ == 8:  # MaterialList
            msub = read_chunks(data, o, o + s)
            for t2, o2, s2 in msub[1:]:
                if t2 != 7:
                    continue
                mm = read_chunks(data, o2, o2 + s2)
                fl, r, g, b, a, unk, texd, amb, spec, diff = struct.unpack_from('<I4BiI3f', data, mm[0][1])
                tex = ''
                for t3, o3, s3 in mm[1:]:
                    if t3 == 6:  # Texture
                        for t4, o4, s4 in read_chunks(data, o3, o3 + s3):
                            if t4 == 2 and not tex:
                                tex = data[o4:o4 + s4].split(b'\0')[0].decode('latin1')
                mats.append({'color': [r, g, b, a], 'tex': tex, 'spec': spec})
        elif typ == 3:  # Extension -> BinMesh
            for t2, o2, s2 in read_chunks(data, o, o + s):
                if t2 == 0x50E:
                    fl, nm, tot = struct.unpack_from('<3I', data, o2)
                    q = o2 + 12
                    for _i in range(nm):
                        ni, mi = struct.unpack_from('<2I', data, q)
                        q += 8
                        idx = np.frombuffer(data, dtype='<u4', count=ni, offset=q).astype(np.int64)
                        q += ni * 4
                        if fl & 1:  # triangle strip -> lista
                            tris = []
                            for k in range(len(idx) - 2):
                                a, b, c = idx[k], idx[k + 1], idx[k + 2]
                                if a == b or b == c or a == c:
                                    continue
                                tris.append((a, b, c) if k % 2 == 0 else (b, a, c))
                            idx = np.array(tris, dtype=np.int64).reshape(-1) if tris else np.zeros(0, dtype=np.int64)
                        splits.append((mi, idx))
    if not splits:  # sem BinMesh: usa os triangulos crus com material 0
        raise ValueError('geometria sem BinMesh')
    return {'P': P, 'N': N, 'U': uv, 'prelit': prelit, 'mats': mats, 'splits': splits}

# ---------------------------------------------------------------- TXD / DXT
def _rgb565(c):
    r = ((c >> 11) & 31) * 255 // 31
    g = ((c >> 5) & 63) * 255 // 63
    b = (c & 31) * 255 // 31
    return r, g, b

def decode_dxt(data, w, h, fourcc):
    bw, bh = max(1, (w + 3) // 4), max(1, (h + 3) // 4)
    block = 8 if fourcc == 'DXT1' else 16
    out = np.zeros((bh * 4, bw * 4, 4), dtype=np.uint8)
    out[..., 3] = 255
    for by in range(bh):
        for bx in range(bw):
            o = (by * bw + bx) * block
            blk = data[o:o + block]
            if len(blk) < block:
                continue
            alpha = np.full((4, 4), 255, dtype=np.uint8)
            co = 0
            if fourcc == 'DXT3':
                for i in range(16):
                    byte = blk[i // 2]
                    v = (byte & 15) if i % 2 == 0 else (byte >> 4)
                    alpha[i // 4, i % 4] = v * 17
                co = 8
            elif fourcc == 'DXT5':
                a0, a1 = blk[0], blk[1]
                if a0 > a1:
                    tab = [a0, a1] + [((7 - i) * a0 + i * a1) // 7 for i in range(1, 7)]
                else:
                    tab = [a0, a1] + [((5 - i) * a0 + i * a1) // 5 for i in range(1, 5)] + [0, 255]
                bits = int.from_bytes(blk[2:8], 'little')
                for i in range(16):
                    alpha[i // 4, i % 4] = tab[(bits >> (3 * i)) & 7]
                co = 8
            c0, c1 = struct.unpack_from('<2H', blk, co)
            idx = struct.unpack_from('<I', blk, co + 4)[0]
            col0, col1 = _rgb565(c0), _rgb565(c1)
            if c0 > c1 or fourcc != 'DXT1':
                cols = [col0, col1,
                        tuple((2 * col0[i] + col1[i]) // 3 for i in range(3)),
                        tuple((col0[i] + 2 * col1[i]) // 3 for i in range(3))]
                alphas = [255, 255, 255, 255]
            else:
                cols = [col0, col1,
                        tuple((col0[i] + col1[i]) // 2 for i in range(3)),
                        (0, 0, 0)]
                alphas = [255, 255, 255, 0]
            for i in range(16):
                k = (idx >> (2 * i)) & 3
                y, x = by * 4 + i // 4, bx * 4 + i % 4
                out[y, x, :3] = cols[k]
                out[y, x, 3] = alpha[i // 4, i % 4] if fourcc != 'DXT1' else alphas[k]
    return out[:h, :w]

def decode_raw(data, w, h, raster, depth):
    fmt = raster & 0xF00
    n = w * h
    if fmt == 0x500:      # 8888 (BGRA no arquivo)
        a = np.frombuffer(data, dtype=np.uint8, count=n * 4).reshape(h, w, 4)
        return a[:, :, [2, 1, 0, 3]].copy()
    if fmt == 0x600:      # 888
        a = np.frombuffer(data, dtype=np.uint8, count=n * 3).reshape(h, w, 3)
        out = np.dstack([a[:, :, [2, 1, 0]], np.full((h, w), 255, np.uint8)])
        return out
    if fmt in (0x200, 0x100, 0x300, 0x700):  # 565 / 1555 / 4444 / 555
        c = np.frombuffer(data, dtype='<u2', count=n).astype(np.uint32).reshape(h, w)
        if fmt == 0x200:
            r, g, b, a = (c >> 11) & 31, (c >> 5) & 63, c & 31, np.full_like(c, 255)
            r, g, b = r * 255 // 31, g * 255 // 63, b * 255 // 31
        elif fmt == 0x300:
            r, g, b, a = (c >> 12) & 15, (c >> 8) & 15, (c >> 4) & 15, c & 15
            r, g, b, a = r * 17, g * 17, b * 17, a * 17
        else:
            r, g, b = (c >> 10) & 31, (c >> 5) & 31, c & 31
            r, g, b = r * 255 // 31, g * 255 // 31, b * 255 // 31
            a = np.where(c & 0x8000, 255, 0) if fmt == 0x100 else np.full_like(c, 255)
        return np.dstack([r, g, b, a]).astype(np.uint8)
    raise ValueError('formato de textura nao suportado: raster=%#x depth=%d' % (raster, depth))

def parse_txd(path):
    data = open(path, 'rb').read()
    top = read_chunks(data, 0, len(data))
    texs = {}
    if not top or top[0][0] != 0x16:
        return texs
    _, off, size = top[0]
    for typ, o, s in read_chunks(data, off, off + size):
        if typ != 0x15:
            continue
        sub = read_chunks(data, o, o + s)
        so = sub[0][1]
        plat, filt = struct.unpack_from('<2I', data, so)
        name = data[so + 8:so + 40].split(b'\0')[0].decode('latin1')
        raster, d3d = struct.unpack_from('<2I', data, so + 72)
        w, h = struct.unpack_from('<2H', data, so + 80)
        depth, levels, rtype, alpha = struct.unpack_from('<4B', data, so + 84)
        p = so + 88
        if raster & 0x2000:  # PAL8
            pal = np.frombuffer(data, dtype=np.uint8, count=256 * 4, offset=p).reshape(256, 4)
            p += 1024
            sz = struct.unpack_from('<I', data, p)[0]
            idx = np.frombuffer(data, dtype=np.uint8, count=w * h, offset=p + 4)
            img = pal[idx].reshape(h, w, 4)[:, :, [2, 1, 0, 3]].copy()
        elif raster & 0x4000:  # PAL4
            pal = np.frombuffer(data, dtype=np.uint8, count=16 * 4, offset=p).reshape(16, 4)
            p += 64
            sz = struct.unpack_from('<I', data, p)[0]
            raw = np.frombuffer(data, dtype=np.uint8, count=(w * h + 1) // 2, offset=p + 4)
            idx = np.zeros(w * h, dtype=np.uint8)
            idx[0::2] = raw & 15
            idx[1::2] = raw[:len(idx[1::2])] >> 4
            img = pal[idx].reshape(h, w, 4)[:, :, [2, 1, 0, 3]].copy()
        else:
            sz = struct.unpack_from('<I', data, p)[0]
            raw = data[p + 4:p + 4 + sz]
            fourcc = d3d.to_bytes(4, 'little').decode('latin1')
            if fourcc in ('DXT1', 'DXT3', 'DXT5'):
                img = decode_dxt(raw, w, h, fourcc)
            else:
                img = decode_raw(raw, w, h, raster, depth)
        texs[name.lower()] = img
    return texs

# ---------------------------------------------------------------- conversao
PART_RE = [
    (re.compile(r'^bonnet(_ok)?$'), 'bonnet'),
    (re.compile(r'^boot(_ok)?$'), 'boot'),
    (re.compile(r'^bump_front(_ok)?$'), 'bump_front'),
    (re.compile(r'^bump_rear(_ok)?$'), 'bump_rear'),
    (re.compile(r'^door_lf(_ok)?$'), 'door_lf'),
    (re.compile(r'^door_rf(_ok)?$'), 'door_rf'),
    (re.compile(r'^door_lr(_ok)?$'), 'door_lr'),
    (re.compile(r'^door_rr(_ok)?$'), 'door_rr'),
    (re.compile(r'^wing_lf(_ok)?$'), 'wing_lf'),
    (re.compile(r'^wing_rf(_ok)?$'), 'wing_rf'),
    (re.compile(r'^windscreen(_ok)?$'), 'windscreen'),
    (re.compile(r'^(fbmprt|gls|glas|badge_front)(_ok)?$'), 'bump_front'),  # para-choque dianteiro "extra" de alguns mods
    (re.compile(r'^badge_rear(_ok)?$'), 'bump_rear'),
    (re.compile(r'^(decal|glass)_lf(_ok)?$'), 'door_lf'),
    (re.compile(r'^(decal|glass)_rf(_ok)?$'), 'door_rf'),
]
# ATENCAO: frame "lights" NAO entra aqui — em varios mods ele e a geometria das
# lentes dos farois/lanternas (ex.: Challenger), nao um dummy. Pula-lo apaga a lanterna.
SKIP_RE = re.compile(r'(?i)(_vlo$|^ug_|^f_shake|^f_extras|dvor|movsteer|speedo|hub_|'
                     r'steering|wiper|_dummy$|ped_|exhaust|nitro|spoiler$)')

def gta_to_game(P):
    """GTA (x direita, y frente, z cima) -> jogo (x esquerda, y cima, z frente)."""
    return np.stack([-P[:, 0], P[:, 2], P[:, 1]], axis=1)

def hexrgb(h):
    h = h.lstrip('#')
    return [(int(h[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)]  # sRGB -> linear (padrao do jogo)

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('dff')
    ap.add_argument('txd', nargs='*')
    ap.add_argument('--id', required=True)
    ap.add_argument('--length', type=float, default=4.49, help='comprimento real em metros (so p/ relatorio; a escala vai no cars.json)')
    ap.add_argument('--paint', default='#b3121f', help='cor padrao da carroceria')
    ap.add_argument('--paint2', default='', help='cor padrao secundaria (se o modelo tiver)')
    ap.add_argument('--paint2-dark', action='store_true', help='cor secundaria vira cinza escuro (rodas)')
    ap.add_argument('--variant', default='rt', help='variante preferida quando o mod traz [rt]/[srt] etc.')
    ap.add_argument('--max-tris', type=int, default=65000, help='teto de triangulos (simplifica por agrupamento de vertices)')
    ap.add_argument('--tex-size', type=int, default=512)
    ap.add_argument('--tex-dir', default='', help='pasta com texturas soltas .png (mods mobile): nome = primeira palavra do arquivo')
    ap.add_argument('--skip', default='', help='regex extra de frames a descartar')
    ap.add_argument('--out', default=os.path.join(ROOT, 'assets', 'cars'))
    a = ap.parse_args()

    data, frames, geoms, atomics = parse_dff(a.dff)
    W = frame_world(frames)
    texs = {}
    for t in reversed(a.txd):  # o primeiro TXD da lista vence
        texs.update(parse_txd(t))
    if a.tex_dir:
        for dp, _dn, fn in os.walk(a.tex_dir):
            for f in fn:
                if f.lower().endswith(('.png', '.jpg', '.jpeg')):
                    key = os.path.splitext(f)[0].lower()
                    if key not in texs:
                        texs[key] = np.array(Image.open(os.path.join(dp, f)).convert('RGBA'))
    print('frames', len(frames), 'geometrias', len(geoms), 'texturas', len(texs))

    def path_names(i):
        out = []
        while i >= 0:
            out.append(frames[i]['name'])
            i = frames[i]['parent']
        return out

    skip_re = re.compile(a.skip) if a.skip else None
    # variantes [xxx]: se existe a preferida, descarta as outras
    variants = set()
    for f in frames:
        m = re.search(r'\[([a-z0-9]+)\]', f['name'].lower())
        if m:
            variants.add(m.group(1))
    drop_variants = variants - {a.variant} if a.variant in variants else set()
    if drop_variants:
        print('variantes descartadas:', sorted(drop_variants))

    body, parts, dam_parts, wheel_geom = [], {}, {}, None
    report = []
    for at in atomics:
        fi, gi = at['frame'], at['geom']
        name = frames[fi]['name']
        lname = name.lower()
        path = '/'.join(reversed(path_names(fi))).lower()
        if any(('[' + v + ']') in path for v in drop_variants):
            continue
        if skip_re and skip_re.search(path):
            continue
        is_dam = lname.endswith('_dam')
        base = lname[:-4] if is_dam else lname
        part = next((pn for rx, pn in PART_RE if rx.match(base + ('_ok' if not base.endswith('_ok') else '')) or rx.match(base)), None)
        if lname in ('wheel', 'wheel1', 'wheels') and wheel_geom is None:
            wheel_geom = (fi, gi)
            report.append(('RODA', name))
            continue
        if lname in ('wheel', 'wheel1', 'wheels'):
            continue  # roda alternativa do mod
        if SKIP_RE.search(lname) and not part:
            report.append(('skip', name))
            continue
        g = parse_geom(data, *geoms[gi])
        M = W[fi]
        P = (np.c_[g['P'], np.ones(len(g['P']))] @ M.T)[:, :3]
        N = g['N'] @ M[:3, :3].T
        item = {'name': name, 'P': gta_to_game(P), 'N': gta_to_game(N), 'U': g['U'],
                'mats': g['mats'], 'splits': g['splits']}
        if part and is_dam:
            dam_parts.setdefault(part, []).append(item)
            report.append(('DAM', name))
        elif part:
            parts.setdefault(part, []).append(item)
            report.append(('PECA', name))
        elif is_dam:
            report.append(('skip-dam', name))
        else:
            body.append(item)
            report.append(('corpo', name))
    for tag, nm in report:
        print(' %-8s %s' % (tag, nm))
    if wheel_geom is None:
        sys.exit('nenhum frame "wheel" encontrado')

    # ---- rodas: posicao dos dummies (GTA) ----
    dummies = {}
    for i, f in enumerate(frames):
        m = re.match(r'wheel_([lr])([fb])_dummy', f['name'].lower())
        if m:
            dummies[('FL' if m.group(1) == 'l' and m.group(2) == 'f' else
                     'FR' if m.group(1) == 'r' and m.group(2) == 'f' else
                     'RL' if m.group(1) == 'l' else 'RR')] = W[i][:3, 3]
    if len(dummies) != 4:
        sys.exit('wheel_*_dummy incompletos: %s' % sorted(dummies))
    fi, gi = wheel_geom
    wg = parse_geom(data, *geoms[gi])
    # geometria da roda ja vem centrada no eixo (x = largura, y/z = circulo no GTA)
    wheel_items = []
    for side in (1, -1):  # 1 = lado do modelo, -1 = espelhado
        P = wg['P'].copy()
        N = wg['N'].copy()
        P[:, 0] *= side
        N[:, 0] *= side
        splits = []
        for mi, idx in wg['splits']:
            idx = idx.copy()
            if side < 0:
                idx = idx.reshape(-1, 3)[:, [0, 2, 1]].reshape(-1)
            splits.append((mi, idx))
        wheel_items.append({'P': gta_to_game(P), 'N': gta_to_game(N), 'U': wg['U'],
                            'mats': wg['mats'], 'splits': splits})
    # Qual lado a roda "olha"? A media de x de todos os vertices engana (pneu e
    # barril sao simetricos; no Challenger ela da -0,008 e a roda entrava virada
    # pra dentro, com o disco de freio na frente dos raios). O cubo/raios (raio
    # pequeno, so vertices usados) ficam do lado da face: sinal do x medio deles.
    _used = np.unique(np.concatenate([idx for _mi, idx in wg['splits']]))
    _P = wg['P'][_used]
    _rad = np.hypot(_P[:, 1], _P[:, 2])
    _hub = _P[_rad < 0.5 * _rad.max(), 0]
    wheel_side = 1 if (_hub.mean() if len(_hub) else _P[:, 0].mean()) >= 0 else -1
    print('roda: face para %s no GTA (cubo x medio %.3f)' % ('+x/direita' if wheel_side > 0 else '-x/esquerda', _hub.mean()))

    # ---- normalizacao: comprimento 4,49, origem no chao entre os eixos ----
    allP = [it['P'] for it in body] + [it['P'] for v in parts.values() for it in v]
    Pall = np.concatenate(allP)
    zmin, zmax = Pall[:, 2].min(), Pall[:, 2].max()
    S = UNIT_LEN / (zmax - zmin)
    piv_gta = {k: gta_to_game(v.reshape(1, 3))[0] for k, v in dummies.items()}
    xcar = np.mean([p[0] for p in piv_gta.values()])
    zcar = (np.mean([piv_gta['FL'][2], piv_gta['FR'][2]]) + np.mean([piv_gta['RL'][2], piv_gta['RR'][2]])) / 2
    wr_gta = (wheel_items[0]['P'][:, 1].max() - wheel_items[0]['P'][:, 1].min()) / 2
    ground = min(Pall[:, 1].min(), min(p[1] for p in piv_gta.values()) - wr_gta)  # fundo do pneu
    origin = np.array([xcar, ground, zcar])
    print('comprimento GTA %.2f m -> escala %.3f | chao %.3f | eixos z %.2f/%.2f' %
          (zmax - zmin, S, ground, piv_gta['FL'][2], piv_gta['RL'][2]))

    # ---- materiais + texturas ----
    outdir = os.path.join(a.out, a.id)
    texdir = os.path.join(outdir, 'tex')
    os.makedirs(texdir, exist_ok=True)
    mats, mat_map, tex_files = [], {}, {}

    def export_tex(name):
        key = name.lower()
        if key not in texs and ' ' in key:
            key = key.split(' ')[0]
        if key in tex_files:
            return tex_files[key]
        img = texs.get(key)
        if img is None:
            print('  textura nao encontrada no TXD:', name)
            tex_files[key] = None
            return None
        I = Image.fromarray(img, 'RGBA')
        if max(I.size) > a.tex_size:
            I.thumbnail((a.tex_size, a.tex_size), Image.LANCZOS)
        has_alpha = I.split()[3].getextrema()[0] < 250
        safe = re.sub(r'[^A-Za-z0-9_.-]', '_', key)
        if has_alpha:
            fn = 'tex/%s.webp' % safe
            I.save(os.path.join(outdir, fn), quality=85, method=6)
        else:
            fn = 'tex/%s.jpg' % safe
            I.convert('RGB').save(os.path.join(outdir, fn), quality=86, optimize=True)
        tex_files[key] = fn
        return fn

    def mat_id(m):
        r, g, b, al = m['color']
        tex = m['tex']
        # marcadores de cor do GTA: primario ~verde puro, secundario ~magenta puro
        primary = g > 200 and r < 140 and b < 140
        secondary = r > 180 and b > 110 and g < 90  # magenta do GTA e variantes (255,0,175)
        key = (tex.lower(), r, g, b, al)
        if key in mat_map:
            return mat_map[key]
        if primary:
            d = {'name': 'Paint', 'color': hexrgb(a.paint) + [1.0], 'metal': 0.15, 'rough': 0.32, 'mode': 'opaque', 'coat': True}
            if tex and tex.lower() != 'remap':
                fn = export_tex(tex)
                if fn:
                    d['tex'] = fn
        elif secondary:
            d = {'name': 'Paint2', 'color': ([0.02, 0.02, 0.022] if a.paint2_dark else hexrgb(a.paint2 or a.paint)) + [1.0], 'metal': 0.15, 'rough': 0.32, 'mode': 'opaque', 'coat': True}
            if tex and tex.lower() != 'remap':
                fn = export_tex(tex)
                if fn:
                    d['tex'] = fn
        else:
            tl = tex.lower()
            glass = 'glass' in tl or al < 200
            d = {'name': (tex or 'mat').replace(' ', '_'),
                 'color': [(r / 255) ** 2.2, (g / 255) ** 2.2, (b / 255) ** 2.2, al / 255],
                 'metal': 0.55 if 'chrome' in tl or 'metal' in tl else 0.05,
                 'rough': 0.35 if m.get('spec', 0) > 0.5 else 0.65,
                 'mode': 'blend' if glass else 'opaque'}
            # Luzes: a cor do material no DFF e marcador/funcao (ciano, azul, amarelo...)
            # ou cinza 127 neutro — a textura da lente ja vem colorida. Aplicar a cor
            # literal pinta o farol de ciano e apaga a lanterna; o certo e branco e
            # deixar o shader "lamp" tingir por posicao (frente branco, tras vermelho).
            if 'light' in tl and not tl.endswith('_dam'):
                d['lamp'] = True
                d['mode'] = 'opaque'
                d['color'] = [1.0, 1.0, 1.0, al / 255]
            # Rodas: aro/disco sao metal (reflexo do ceu acende os raios, que a textura
            # sozinha deixa pretos); pneu com cor 127 escurece a borracha a toa.
            if re.search(r'wheel|rim|disk|disc', tl):
                d['metal'] = 0.7
                d['rough'] = 0.32
                if 'disk' in tl or 'disc' in tl:
                    d['color'] = [1.8, 1.8, 1.8, al / 255]  # disco de freio nao e um buraco preto
                elif max(d['color'][:3]) > 0.5:
                    d['color'] = [1.35, 1.35, 1.35, al / 255]  # aro claro: textura cinza-medio apaga no jogo
            if 'tyre' in tl or 'tire' in tl:
                d['color'] = [1.0, 1.0, 1.0, al / 255]
                d['rough'] = 0.9
            if tex:
                fn = export_tex(tex)
                if fn:
                    d['tex'] = fn
                else:  # textura generica do GTA (vehicle.txd) que nao veio no mod
                    if 'plate' in tl:
                        d['color'] = [0.85, 0.85, 0.85, 1]
                    elif 'vehiclelights' in tl or 'vehlights' in tl:
                        d['color'] = [1.0, 1.0, 1.0, al / 255]  # shader lamp tinge
                    elif 'vehiclegeneric' in tl:
                        d['color'] = [0.32, 0.32, 0.32, al / 255]  # aro de aco/interior generico
                        d['metal'] = 0.4
                        d['rough'] = 0.45
                    elif 'vehicletyres' in tl or 'tyre' in tl:
                        d['color'] = [0.025, 0.025, 0.025, al / 255]
                        d['rough'] = 0.9
                    elif 'steering' in tl:
                        d['color'] = [0.05, 0.05, 0.05, al / 255]
                    else:
                        d['color'] = [0.12, 0.12, 0.12, al / 255]
        mats.append(d)
        mat_map[key] = len(mats) - 1
        return mat_map[key]

    # ---- simplificacao para web/mobile (modelos de GTA vem com 200k+ tris) ----
    def cluster(P, N, U, idx, cell):
        key = np.floor(P / cell).astype(np.int64)
        _u, inv = np.unique(key, axis=0, return_inverse=True)
        inv = inv.reshape(-1)
        n = inv.max() + 1
        cnt = np.bincount(inv, minlength=n).astype(np.float64)
        P2 = np.zeros((n, 3)); N2 = np.zeros((n, 3)); U2 = np.zeros((n, 2))
        for c in range(3):
            np.add.at(P2[:, c], inv, P[:, c]); np.add.at(N2[:, c], inv, N[:, c])
        for c in range(2):
            np.add.at(U2[:, c], inv, U[:, c])
        P2 /= cnt[:, None]; N2 /= cnt[:, None]; U2 /= cnt[:, None]
        tri = inv[idx.reshape(-1, 3)]
        ok = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
        tri = np.unique(np.sort(tri[ok], axis=1), axis=0)
        # devolve com a orientacao original aproximada (normal media decide o lado)
        return P2, N2, U2, tri.reshape(-1)
    all_items = body + [it for v in parts.values() for it in v] + [it for v in dam_parts.values() for it in v]
    total_tris = sum(len(idx) // 3 for it in all_items for _mi, idx in it['splits']) + \
        4 * sum(len(idx) // 3 for _mi, idx in wg['splits'])
    if total_tris > a.max_tris:
        ratio = a.max_tris / total_tris
        print('simplificando: %d -> ~%d tris (razao %.2f)' % (total_tris, a.max_tris, ratio))
        def simplify_item(it, Poff=None):
            new_splits = []
            # agrupa por material para nao misturar UVs de texturas diferentes
            P, N, U = it['P'], it['N'], it['U']
            diag = np.linalg.norm(P.max(0) - P.min(0)) or 1
            for mi, idx in it['splits']:
                if len(idx) // 3 < 400:
                    new_splits.append((mi, idx, None))
                    continue
                lo, hi = diag / 4000, diag / 20
                best = None
                for _ in range(14):
                    cell = (lo + hi) / 2
                    P2, N2, U2, idx2 = cluster(P, N, U, idx, cell)
                    best = (P2, N2, U2, idx2)
                    if len(idx2) // 3 > len(idx) // 3 * ratio:
                        lo = cell
                    else:
                        hi = cell
                new_splits.append((mi, best[3], best))
            it['splits2'] = new_splits
        for it in all_items + wheel_items:
            simplify_item(it)
    Wtr = Writer()
    tris = 0

    def prims_of(item, offset):
        nonlocal tris
        out = []
        P = (item['P'] - offset) * S
        for mi, idx, simp in item.get('splits2', [(mi, idx, None) for mi, idx in item['splits']]):
            if simp is not None:
                P2, N2, U2, idx2 = simp
                out.append(Wtr.prim((P2 - offset) * S, N2, U2, None, idx2.astype(np.int64), mat_id(item['mats'][mi])))
                tris += len(idx2) // 3
                continue
            if len(idx) == 0:
                continue
            used, inv = np.unique(idx, return_inverse=True)
            out.append(Wtr.prim(P[used], item['N'][used], item['U'][used], None,
                                inv.astype(np.int64), mat_id(item['mats'][mi])))
            tris += len(idx) // 3
        return out

    body_prims = []
    for it in body:
        body_prims += prims_of(it, origin)

    # pecas: pivo = centro da caixa da peca (x/z) na base dela; prims relativas ao pivo
    parts_json = []
    for pname in sorted(set(list(parts) + list(dam_parts))):
        items = parts.get(pname, [])
        if not items:
            continue
        P = np.concatenate([it['P'] for it in items])
        pivot = np.array([(P[:, 0].min() + P[:, 0].max()) / 2,
                          P[:, 1].min(),
                          (P[:, 2].min() + P[:, 2].max()) / 2])
        # capo/porta-malas: pivo na dobradica (borda de tras do capo, da frente do porta-malas)
        if pname == 'bonnet':
            pivot[2] = P[:, 2].min()
            pivot[1] = P[:, 1].max() - 0.05
        if pname == 'boot':
            pivot[2] = P[:, 2].max()
            pivot[1] = P[:, 1].max() - 0.05
        if pname.startswith('door_'):
            pivot[2] = P[:, 2].max()  # dobradica na frente da porta
        # prims relativas ao pivo (ja normalizadas)
        prims, dam = [], []
        for it in items:
            P2 = (it['P'] - pivot) * S
            for mi, idx, simp in it.get('splits2', [(mi, idx, None) for mi, idx in it['splits']]):
                if simp is not None:
                    Ps, Ns, Us, idxs = simp
                    prims.append(Wtr.prim((Ps - pivot) * S, Ns, Us, None, idxs.astype(np.int64), mat_id(it['mats'][mi])))
                    tris += len(idxs) // 3
                    continue
                if len(idx) == 0:
                    continue
                used, inv = np.unique(idx, return_inverse=True)
                prims.append(Wtr.prim(P2[used], it['N'][used], it['U'][used], None,
                                      inv.astype(np.int64), mat_id(it['mats'][mi])))
                tris += len(idx) // 3
        for it in dam_parts.get(pname, []):
            P2 = (it['P'] - pivot) * S
            for mi, idx, simp in it.get('splits2', [(mi, idx, None) for mi, idx in it['splits']]):
                if simp is not None:
                    Ps, Ns, Us, idxs = simp
                    dam.append(Wtr.prim((Ps - pivot) * S, Ns, Us, None, idxs.astype(np.int64), mat_id(it['mats'][mi])))
                    tris += len(idxs) // 3
                    continue
                if len(idx) == 0:
                    continue
                used, inv = np.unique(idx, return_inverse=True)
                dam.append(Wtr.prim(P2[used], it['N'][used], it['U'][used], None,
                                    inv.astype(np.int64), mat_id(it['mats'][mi])))
                tris += len(idx) // 3
        parts_json.append({'name': pname,
                           'pivot': [float(x) for x in (pivot - origin) * S],
                           'prims': prims, 'dam': dam})
        print('peca %-12s prims %d dam %d pivo %s' % (pname, len(prims), len(dam),
                                                     np.round((pivot - origin) * S, 2)))

    # rodas
    wj = {}
    # raio pela geometria da roda (circulo y/z no GTA -> y/z no jogo apos conversao: altura)
    wr = (wheel_items[0]['P'][:, 1].max() - wheel_items[0]['P'][:, 1].min()) / 2
    for k in ('FL', 'FR', 'RL', 'RR'):
        # lado esquerdo do jogo (x>0) = lado esquerdo do GTA (x<0)
        gta_left = k in ('FL', 'RL')
        model_left = wheel_side < 0
        item = wheel_items[0] if gta_left == model_left else wheel_items[1]
        prims = []
        P2 = item['P'] * S  # ja centrado no eixo
        for mi, idx, simp in item.get('splits2', [(mi, idx, None) for mi, idx in item['splits']]):
            if simp is not None:
                Ps, Ns, Us, idxs = simp
                prims.append(Wtr.prim(Ps * S, Ns, Us, None, idxs.astype(np.int64), mat_id(item['mats'][mi])))
                tris += len(idxs) // 3
                continue
            if len(idx) == 0:
                continue
            used, inv = np.unique(idx, return_inverse=True)
            prims.append(Wtr.prim(P2[used], item['N'][used], item['U'][used], None,
                                  inv.astype(np.int64), mat_id(item['mats'][mi])))
            tris += len(idx) // 3
        pv = (piv_gta[k] - origin) * S
        pv[1] = wr * S  # centro da roda = raio (chao em y=0)
        wj[k] = {'pivot': [float(x) for x in pv], 'prims': prims}

    width = float((Pall[:, 0].max() - Pall[:, 0].min()) * S)
    height = float((Pall[:, 1].max() - ground) * S)
    man = {'body': body_prims, 'parts': parts_json, 'wheels': wj, 'mats': mats,
           'radius': float(wr * S), 'length': UNIT_LEN, 'width': width, 'height': height,
           'track': float(abs(wj['FL']['pivot'][0] - wj['FR']['pivot'][0])),
           'wheelbase': float(abs(wj['FL']['pivot'][2] - wj['RL']['pivot'][2]))}
    open(os.path.join(outdir, 'car.wasm'), 'wb').write(Wtr.buf)
    json.dump(man, open(os.path.join(outdir, 'car.json'), 'w'), separators=(',', ':'))
    tex_bytes = sum(os.path.getsize(os.path.join(outdir, f)) for f in tex_files.values() if f)
    print('car.wasm %d KB | texturas %d KB (%d) | %d triangulos | raio %.3f largura %.2f altura %.2f' %
          (len(Wtr.buf) // 1024, tex_bytes // 1024, len([f for f in tex_files.values() if f]),
           tris, man['radius'], width, height))
    print('pecas separaveis:', [p['name'] + ('(+dam)' if p['dam'] else '') for p in parts_json])

if __name__ == '__main__':
    main()
