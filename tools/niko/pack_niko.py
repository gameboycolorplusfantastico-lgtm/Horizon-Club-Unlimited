"""python3 tools/niko/pack_niko.py <origem: /home/claude/niko>  -> assets/niko/{niko.json,niko.bin,tex/*.webp,voz/*.ogg}
Pecas (cabeca, cabelo, camisas, calcas, tenis, jaquetas, dentes, maos) com o mesmo esqueleto de 90 ossos + animacoes retargetadas."""
import sys, os, re, glob, json, base64, shutil, subprocess, numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..')); sys.path.insert(0, HERE)
from retarget import *
SRC = sys.argv[1] if len(sys.argv) > 1 else '/home/claude/niko'
PC = SRC + '/Playable_Characters_-_Niko_Bellic-part%d-of2/PC _ Computer - Grand Theft Auto 4 - Playable Characters - Niko Bellic/'
OUT = ROOT + '/assets/niko'; TEXD = OUT + '/tex'
CATS = {'Head': 'head', 'Hair': 'hair', 'Hands': 'hands', 'Feet': 'feet', 'Lower': 'lower', 'Upper': 'upper', 'Suse': 'jacket', 'Sus2': 'jacket', 'Teef': 'teeth'}
UAL1 = SRC + '/Universal_Animation_LibraryStandard/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb'
UAL2 = SRC + '/Universal_Animation_Library_2Standard/Universal Animation Library 2[Standard]/Unreal-Godot/UAL2_Standard.glb'
ANIMS1 = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Jump_Start', 'Jump_Loop', 'Jump_Land', 'Crouch_Idle_Loop', 'Crouch_Fwd_Loop', 'Driving_Loop', 'Sitting_Enter', 'Sitting_Exit', 'Sitting_Idle_Loop', 'Swim_Fwd_Loop', 'Swim_Idle_Loop', 'Death01', 'Hit_Chest', 'Hit_Head', 'Interact', 'Dance_Loop', 'Punch_Cross', 'Punch_Jab', 'Roll', 'Pistol_Idle_Loop', 'Idle_Talking_Loop', 'Push_Loop', 'PickUp_Table', 'Walk_Formal_Loop']
ANIMS2 = ['Idle_FoldArms_Loop', 'Idle_TalkingPhone_Loop', 'Hit_Knockback', 'ClimbUp_1m', 'Walk_Carry_Loop', 'Yes', 'Idle_No_Loop', 'Slide_Loop', 'LayToIdle']

def tex_variants(d, kind):
    """arquivos *_diff_NNN_<var>_*.png da pasta"""
    return sorted(glob.glob(d + '/*diff*.png'))
def save_tex(src, name, maxs):
    im = Image.open(src).convert('RGBA'); w, h = im.size
    if max(w, h) > maxs: s = maxs / max(w, h); im = im.resize((max(1, int(w * s)), max(1, int(h * s))), Image.LANCZOS)
    has_a = np.asarray(im)[..., 3].min() < 250
    im.save(TEXD + '/' + name + '.webp', 'WEBP', quality=82, method=6, lossless=False) if has_a or True else None
    return has_a

def build_mesh(dpath, skel_ix, to_game):
    """junta todas as primitivas de um .dae em uma malha (vertices em coordenadas do jogo, pose de repouso)."""
    d = read_dae(dpath); verts = []; idxs = []; base = 0; mats = []
    for cid, c in d['ctl'].items():
        # pesos por vertice-fonte
        jn = [s.split('_odr_', 1)[-1] for s in c['joints']]; v = c['v']; vc = c['vc']; W = c['W']; off = np.concatenate([[0], np.cumsum(vc)])
        nvs = len(vc); Jw = np.zeros((nvs, 4), np.uint8); Ww = np.zeros((nvs, 4), float)
        for i in range(nvs):
            e = v[off[i]:off[i + 1]]; pairs = sorted([(W[w], skel_ix[jn[j]] if jn[j] in skel_ix else 0) for j, w in e], reverse=True)[:4]
            tot = sum(p[0] for p in pairs) or 1
            for k, (w, j) in enumerate(pairs): Ww[i, k] = w / tot; Jw[i, k] = j
        bsm = c['bsm']
        for pr in d['geos'][c['skin']]:
            P = (np.c_[pr['P'], np.ones(len(pr['P']))] @ bsm.T)[:, :3]; Pg = (to_game @ np.c_[P, np.ones(len(P))].T).T[:, :3]
            Nn = pr.get('N'); Ng = (to_game[:3, :3] @ Nn.T).T if Nn is not None else np.zeros_like(Pg)
            UV = pr.get('UV'); UV = UV[:, :2].copy() if UV is not None else np.zeros((len(Pg), 2)); UV[:, 1] = 1 - UV[:, 1]
            vi = pr['vidx']
            row = np.c_[Pg.round(5), Ng.round(3), UV.round(5), vi]
            uq, first, inv = np.unique(row, axis=0, return_index=True, return_inverse=True)
            inv = inv.reshape(-1)
            tri = inv.reshape(-1, 3)
            # inverte enrolamento (a conversao DAE->jogo e rotacao propria, mas conferimos pela normal depois)
            verts.append(np.c_[uq[:, :8], Jw[vi[first]], Ww[vi[first]]]); idxs.append(tri.reshape(-1) + base); base += len(uq)
            mats.append(pr['mat'])
    V = np.concatenate(verts); I = np.concatenate(idxs)
    return d, V, I

def pack_vertices(V):
    n = len(V); b = np.zeros((n, 32), np.uint8)
    b[:, 0:12] = V[:, 0:3].astype('<f4').view(np.uint8).reshape(n, 12)
    nn = np.clip(np.round(V[:, 3:6] * 127), -127, 127).astype(np.int8); b[:, 12:15] = nn.view(np.uint8); b[:, 15] = 0
    b[:, 16:24] = V[:, 6:8].astype('<f4').view(np.uint8).reshape(n, 8)
    b[:, 24:28] = V[:, 8:12].astype(np.uint8)
    w = np.round(V[:, 12:16] * 255).astype(np.int32); w[:, 0] += 255 - w.sum(1); b[:, 28:32] = np.clip(w, 0, 255).astype(np.uint8)
    return b.tobytes()

def main():
    shutil.rmtree(OUT, ignore_errors=True); os.makedirs(TEXD)
    dh = PC % 1 + 'Head/head_000_r/head_000_r.dae'
    skel = load_skeleton(dh); names = skel['names']; sx = {n: i for i, n in enumerate(names)}
    # (coordenadas do jogo ja aplicadas em CM)
    parts = []; blob = bytearray()
    dirs = []
    for p in (1, 2):
        for cat in CATS:
            for d in sorted(glob.glob(PC % p + cat + '/*/')): dirs.append((cat, d.rstrip('/')))
    seen = set()
    for cat, d in dirs:
        pid = os.path.basename(d); 
        if pid in seen: continue
        seen.add(pid)
        dae = glob.glob(d + '/*.dae')[0]
        info, V, I = build_mesh(dae, sx, CM)
        # confere enrolamento: normal media vs normal geometrica
        P = V[:, 0:3]; tri = I.reshape(-1, 3); gn = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]]); vn = V[tri[:, 0], 3:6] + V[tri[:, 1], 3:6] + V[tri[:, 2], 3:6]
        flip = float((gn * vn).sum()) < 0
        if flip: tri = tri[:, [0, 2, 1]]; I = tri.reshape(-1)
        vo = len(blob); vb = pack_vertices(V); blob += vb; io = len(blob); blob += I.astype('<u2').tobytes()
        while len(blob) % 4: blob += b'\0'
        # texturas (variantes)
        tv = tex_variants(d, cat); texs = []
        maxs = 1024 if cat == 'head' else 512
        for f in tv:
            nm = os.path.basename(f)[:-4]; var = re.search(r'_([a-z])_', nm); var = var.group(1) if var else 'a'
            save_tex(f, nm, maxs); texs.append({'v': var, 'f': 'niko/tex/' + nm + '.webp'})
        parts.append({'id': pid, 'cat': CATS[cat], 'nv': len(V), 'ni': len(I), 'vo': vo, 'io': io, 'tex': texs, 'flip': flip,
                      'bb': [float(x) for x in (*P.min(0), *P.max(0))]})
        print(pid, len(V), len(I) // 3, 'tris', [t['v'] for t in texs], 'flip' if flip else '')
    # props (chapeus/oculos): OBJ estatico no espaco local do osso da cabeca
    H = PC % 1 + 'Hats/player_p/'; head = sx['Char_Head']; Wh = skel['W'][head]; props = []
    for f in sorted(glob.glob(H + '*.obj')):
        nm = os.path.basename(f)[:-4]; V = []; VT = []; VN = []; F = []
        for l in open(f):
            t = l.split()
            if not t: continue
            if t[0] == 'v': V.append([float(x) for x in t[1:4]])
            elif t[0] == 'vt': VT.append([float(t[1]), float(t[2])])
            elif t[0] == 'vn': VN.append([float(x) for x in t[1:4]])
            elif t[0] == 'f': F.append([[int(x) if x else 0 for x in (w.split('/') + ['', ''])[:3]] for w in t[1:]])
        rows = []
        for fc in F:
            for k in range(1, len(fc) - 1):
                for c in (fc[0], fc[k], fc[k + 1]): rows.append((c[0] - 1, c[1] - 1 if c[1] else -1, c[2] - 1 if c[2] else -1))
        rows = np.array(rows); uq, inv = np.unique(rows, axis=0, return_inverse=True); inv = inv.reshape(-1)
        Vr = np.array(V)[uq[:, 0]]; Pm = (CM @ Wh0(Wh) @ np.c_[Vr, np.ones(len(Vr))].T).T[:, :3] if False else None
        # vertices ficam no espaco do osso da cabeca (a malha ja converte no runtime: osso * v). Convertemos eixos do osso (DAE) -> jogo aqui.
        Pl = Vr  # espaco local do osso (eixos do DAE)
        Wl = np.linalg.inv(CM @ np.eye(4))  # nao usado
        # transforma para o espaco do jogo no repouso e depois para local do osso no jogo (osso em repouso no jogo = skel['W'][head])
        Pw = (CM @ Wh_dae(skel, head) @ np.c_[Pl, np.ones(len(Pl))].T).T[:, :3]
        Pb = (np.linalg.inv(skel['W'][head]) @ np.c_[Pw, np.ones(len(Pw))].T).T[:, :3]
        Nl = np.array(VN)[uq[:, 2]] if len(VN) and (uq[:, 2] >= 0).all() else np.zeros((len(uq), 3))
        Nw = (CM[:3, :3] @ Wh_dae(skel, head)[:3, :3] @ Nl.T).T; Nb = (np.linalg.inv(skel['W'][head])[:3, :3] @ Nw.T).T
        UVp = np.array(VT)[uq[:, 1]] if len(VT) and (uq[:, 1] >= 0).all() else np.zeros((len(uq), 2)); UVp = UVp.copy(); UVp[:, 1] = 1 - UVp[:, 1]
        Vv = np.c_[Pb.round(5), Nb.round(3), UVp.round(5), np.zeros((len(uq), 8))]
        Vv[:, 12] = 1.0; Vv[:, 8] = head
        tri = inv.reshape(-1, 3)
        gn = np.cross(Pb[tri[:, 1]] - Pb[tri[:, 0]], Pb[tri[:, 2]] - Pb[tri[:, 0]]); vn = Nb[tri[:, 0]] + Nb[tri[:, 1]] + Nb[tri[:, 2]]
        if float((gn * vn).sum()) < 0: tri = tri[:, [0, 2, 1]]
        vo = len(blob); blob += pack_vertices(Vv); io = len(blob); blob += tri.reshape(-1).astype('<u2').tobytes()
        while len(blob) % 4: blob += b'\0'
        m = re.search(r'p_(head|eyes)_(\d+)', nm); kind = m.group(1); num = m.group(2)
        texs = []
        for tf in sorted(glob.glob(H + 'p_%s_diff_%s_*.png' % (kind, num))):
            tn = os.path.basename(tf)[:-4]; var = re.search(r'_([a-z])$', tn); save_tex(tf, tn, 256); texs.append({'v': var.group(1) if var else 'a', 'f': 'niko/tex/' + tn + '.webp'})
        props.append({'id': nm, 'cat': 'hat' if kind == 'head' else 'glasses', 'nv': len(uq), 'ni': len(tri) * 3, 'vo': vo, 'io': io, 'tex': texs, 'bb': [float(x) for x in (*Pb.min(0), *Pb.max(0))]})
        print(nm, len(uq), len(tri), 'tris', [t['v'] for t in texs])
    # esqueleto
    par = skel['parent']; rest = []
    for k in range(len(names)):
        p = par[k]
        if p < 0: lq = skel['Wq'][k]; lp = skel['Wp'][k]
        else: lq = qmul(qinv(skel['Wq'][p]), skel['Wq'][k]); lp = qrot(qinv(skel['Wq'][p]), skel['Wp'][k] - skel['Wp'][p])
        rest.append([round(float(x), 6) for x in (*lp, *lq)])
    # animacoes
    anims = {}; ual1 = UAL(UAL1); ual2 = UAL(UAL2); mapped = None
    for u, lst in ((ual1, ANIMS1), (ual2, ANIMS2)):
        for a in lst:
            if a not in u.anims: print('sem anim', a); continue
            r = retarget(skel, u, a); mapped = r['mapped']
            qq = r['q'][:, mapped, :]; qi = np.clip(np.round(qq * 32767), -32767, 32767).astype('<i2')
            anims[a] = {'fps': r['fps'], 'n': r['n'], 'loop': r['loop'], 'q': base64.b64encode(qi.tobytes()).decode(), 'root': base64.b64encode(r['root'].astype('<f4').tobytes()).decode()}
    man = {'bones': [{'n': n, 'p': int(par[k])} for k, n in enumerate(names)], 'rest': rest, 'animBones': [int(x) for x in mapped], 'parts': parts, 'props': props, 'anims': anims, 'height': 1.78}
    json.dump(man, open(OUT + '/niko.json', 'w'), separators=(',', ':')); open(OUT + '/niko.bin', 'wb').write(blob)
    print('niko.bin', len(blob) // 1024, 'KB; json', os.path.getsize(OUT + '/niko.json') // 1024, 'KB; texs', len(os.listdir(TEXD)))

def Wh_dae(skel, k):
    """matriz de mundo do osso no espaco original do DAE (inversa da conversao)"""
    return np.linalg.inv(CM) @ skel['W'][k] @ CM
def Wh0(W): return W
if __name__ == '__main__': main()
