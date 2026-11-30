"""Esqueleto GTA IV (Niko) + retarget das animacoes da Universal Animation Library (Quaternius) -> quaternios locais por osso.
Coordenadas de saida: Y para cima, frente +Z, esquerda +X (igual ao glTF/jogo)."""
import sys, os, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from dae import read_dae
from glbpy import GLB

CM = np.array([[-1, 0, 0, 0], [0, 0, 1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], float)   # DAE (X dir, Y frente, Z cima) -> jogo
def q_from_mat(R):
    m = R; t = np.trace(m)
    if t > 0: s = np.sqrt(t + 1) * 2; q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, .25 * s]
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]: s = np.sqrt(1 + m[0, 0] - m[1, 1] - m[2, 2]) * 2; q = [.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s, (m[2, 1] - m[1, 2]) / s]
    elif m[1, 1] > m[2, 2]: s = np.sqrt(1 + m[1, 1] - m[0, 0] - m[2, 2]) * 2; q = [(m[0, 1] + m[1, 0]) / s, .25 * s, (m[1, 2] + m[2, 1]) / s, (m[0, 2] - m[2, 0]) / s]
    else: s = np.sqrt(1 + m[2, 2] - m[0, 0] - m[1, 1]) * 2; q = [(m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, .25 * s, (m[1, 0] - m[0, 1]) / s]
    q = np.array(q); return q / np.linalg.norm(q)
def mat_from_q(q):
    x, y, z, w = q; return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])
def qinv(q): return np.array([-q[0], -q[1], -q[2], q[3]])
def qrot(q, v): return mat_from_q(q) @ v
def qarc(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); d = float(a @ b)
    if d > 0.999999: return np.array([0, 0, 0, 1.0])
    if d < -0.999999:
        ax = np.cross(a, [1, 0, 0]); ax = np.cross(a, [0, 0, 1]) if np.linalg.norm(ax) < 1e-3 else ax; ax /= np.linalg.norm(ax); return np.array([*ax, 0.0])
    c = np.cross(a, b); q = np.array([*c, 1 + d]); return q / np.linalg.norm(q)
def qslerp(a, b, t):
    d = float(a @ b)
    if d < 0: b = -b; d = -d
    if d > 0.9995: q = a + t * (b - a); return q / np.linalg.norm(q)
    th = np.arccos(d); return (np.sin((1 - t) * th) * a + np.sin(t * th) * b) / np.sin(th)

# ---------- esqueleto alvo (GTA IV) ----------
def load_skeleton(dae_path):
    d = read_dae(dae_path); N = d['nodes']; ids = [i for i in N if N[i]['type'] == 'JOINT']
    short = lambda i: i.split('_odr_', 1)[-1]
    W = {}
    def world(i):
        if i in W: return W[i]
        n = N[i]; W[i] = (world(n['parent']) if n['parent'] in N else np.eye(4)) @ n['M']; return W[i]
    names = [short(i) for i in ids]; idx = {i: k for k, i in enumerate(ids)}
    Wg = [CM @ world(i) @ np.linalg.inv(CM) for i in ids]
    par = [idx.get(N[i]['parent'], -1) for i in ids]
    Q = []; Pw = []
    for k in range(len(ids)):
        R = Wg[k][:3, :3]; sc = np.linalg.norm(R, axis=0); Rn = R / sc; Q.append(q_from_mat(Rn)); Pw.append(Wg[k][:3, 3])
    return {'names': names, 'parent': par, 'Wq': np.array(Q), 'Wp': np.array(Pw), 'W': Wg}

# ---------- mapa GTA -> UAL ----------
def side_map():
    m = {'Char_Pelvis': 'pelvis', 'Char_Spine1': 'spine_01', 'Char_Spine2': 'spine_02', 'Char_Spine3': 'spine_03', 'Char_Neck': 'neck_01', 'Char_Head': 'Head'}
    ch = {'Char_Pelvis': 'Char_Spine1', 'Char_Spine1': 'Char_Spine2', 'Char_Spine2': 'Char_Spine3', 'Char_Spine3': 'Char_Neck', 'Char_Neck': 'Char_Head'}
    for S, s in (('L', 'l'), ('R', 'r')):
        m.update({f'Char_{S}_Clavicle': f'clavicle_{s}', f'Char_{S}_UpperArm': f'upperarm_{s}', f'Char_{S}_Forearm': f'lowerarm_{s}', f'Char_{S}_Hand': f'hand_{s}',
                  f'Char_{S}_Thigh': f'thigh_{s}', f'Char_{S}_Calf': f'calf_{s}', f'Char_{S}_Foot': f'foot_{s}', f'Char_{S}_Toe0': f'ball_{s}'})
        ch.update({f'Char_{S}_Clavicle': f'Char_{S}_UpperArm', f'Char_{S}_UpperArm': f'Char_{S}_Forearm', f'Char_{S}_Forearm': f'Char_{S}_Hand', f'Char_{S}_Hand': f'Char_{S}_Finger2',
                   f'Char_{S}_Thigh': f'Char_{S}_Calf', f'Char_{S}_Calf': f'Char_{S}_Foot', f'Char_{S}_Foot': f'Char_{S}_Toe0'})
        for g, u in ((0, 'thumb'), (1, 'index'), (2, 'middle'), (3, 'ring'), (4, 'pinky')):
            a, b, c = (f'Char_{S}_Finger{g}', f'Char_{S}_Finger{g}1', f'Char_{S}_Finger{g}2') if g else (f'Char_{S}_Finger0', f'Char_{S}_Finger01', f'Char_{S}_Finger02')
            m[a] = f'{u}_01_{s}'; m[b] = f'{u}_02_{s}'; m[c] = f'{u}_03_{s}'; ch[a] = b; ch[b] = c
    return m, ch

# ---------- animacoes UAL ----------
class UAL:
    def __init__(self, path):
        self.g = GLB(path); j = self.g.j; self.nodes = j['nodes']; self.name = {n['name']: i for i, n in enumerate(self.nodes)}
        self.par = {}
        for i, n in enumerate(self.nodes):
            for c in n.get('children', []): self.par[c] = i
        self.order = []
        def rec(i): self.order.append(i); [rec(c) for c in self.nodes[i].get('children', [])]
        for r in j['scenes'][0]['nodes']: rec(r)
        self.anims = {a['name']: a for a in j['animations']}
    def rest_local(self, i):
        n = self.nodes[i]; return np.array(n.get('translation', [0, 0, 0]), float), np.array(n.get('rotation', [0, 0, 0, 1]), float)
    def channels(self, anim):
        a = self.anims[anim]; ch = {}
        for c in a['channels']:
            s = a['samplers'][c['sampler']]; t = self.g.acc(s['input'])[:, 0].astype(float); v = self.g.acc(s['output']).astype(float)
            ch[(c['target']['node'], c['target']['path'])] = (t, v)
        dur = max(v[0][-1] for v in ch.values()); return ch, dur
    def sample(self, ch, t):
        out = {}
        for (i, path), (ts, vs) in ch.items():
            if path == 'scale': continue
            k = int(np.searchsorted(ts, t, side='right') - 1); k = min(max(k, 0), len(ts) - 1); k2 = min(k + 1, len(ts) - 1)
            f = 0.0 if k2 == k else (t - ts[k]) / (ts[k2] - ts[k])
            if path == 'translation': val = vs[k] * (1 - f) + vs[k2] * f
            else: val = qslerp(vs[k] / np.linalg.norm(vs[k]), vs[k2] / np.linalg.norm(vs[k2]), f)
            out[(i, path)] = val
        return out
    def fk(self, pose):
        Wq = {}; Wp = {}
        for i in self.order:
            tr, q = self.rest_local(i); tr = pose.get((i, 'translation'), tr); q = pose.get((i, 'rotation'), q)
            p = self.par.get(i)
            if p is None: Wq[i] = q; Wp[i] = tr
            else: Wq[i] = qmul(Wq[p], q); Wp[i] = Wp[p] + qrot(Wq[p], tr)
        return Wq, Wp

def retarget(skel, ual, anim, fps=30):
    m, ch = side_map(); names = skel['names']; ix = {n: k for k, n in enumerate(names)}; par = skel['parent']; nb = len(names)
    mapped = [ix[n] for n in names if n in m]
    chn, dur = ual.channels(anim); loop = anim.endswith('_Loop') or 'Loop' in anim
    nf = max(2, int(round(dur * fps)) + (0 if loop else 1))
    # repouso da fonte (pose de repouso dos nos = T-pose)
    Rq, Rp = ual.fk({})
    sc = ((skel['Wp'][ix['Char_Pelvis']][1] - min(skel['Wp'][ix['Char_L_Toe0']][1], skel['Wp'][ix['Char_L_Foot']][1]) + 0.03)) / max(Rp[ual.name['pelvis']][1], 1e-3)
    Q = np.zeros((nf, nb, 4)); Q[..., 3] = 1; root = np.zeros((nf, 3))
    order = list(range(nb))   # a ordem do DAE ja e pai antes de filho
    Wrest_q = skel['Wq']; Wrest_p = skel['Wp']
    for f in range(nf):
        t = f / fps if not loop else (f / nf) * dur
        Sq, Sp = ual.fk(ual.sample(chn, t))
        Wt = [None] * nb; Pt = [None] * nb
        for k in order:
            p = par[k]; n = names[k]
            if n in m:
                s = ual.name[m[n]]
                D = qmul(Sq[s], qinv(Rq[s]))           # delta no mundo
                Wt0 = qmul(D, Wrest_q[k])
                if n in ch:
                    c = ix[ch[n]]; cs = ual.name[m[ch[n]]]
                    a = Sp[cs] - Sp[s]; dr = Wrest_p[c] - Wrest_p[k]
                    d0 = qrot(D, dr / np.linalg.norm(dr))
                    if np.linalg.norm(a) > 1e-6: Wt0 = qmul(qarc(d0, a), Wt0)
                Wt[k] = Wt0
            else:
                Wt[k] = qmul(Wt[p], qmul(qinv(Wrest_q[p]), Wrest_q[k])) if p >= 0 else Wrest_q[k]
            L = qmul(qinv(Wt[p]), Wt[k]) if p >= 0 else Wt[k]
            Q[f, k] = L if (f == 0 or float(L @ Q[f - 1, k]) >= 0) else -L
            if n == 'Char_Pelvis':
                s = ual.name['pelvis']; wpos = Wrest_p[k] + (Sp[s] - Rp[s]) * sc
                Pp = Pt[p] if Pt[p] is not None else Wrest_p[p]
                root[f] = qrot(qinv(Wt[p]), wpos - Pp)
            Pt[k] = Wrest_p[k] if n != 'Char_Pelvis' else None
            if Pt[k] is None: Pt[k] = Wrest_p[k]
    return {'q': Q, 'root': root, 'fps': fps, 'n': nf, 'loop': bool(loop), 'mapped': mapped}
