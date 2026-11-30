"""python3 tools/pistas/where.py <id> mat1 mat2 ... -> bbox (coords do jogo) de cada componente do material"""
import sys, json, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pack_obj as P, numpy as np
exec(open('/tmp/gate.py').read().split('def analyse')[0].split('cfg=')[0]) if False else None
def comps(tris):
    key = lambda p: (round(p[0], 2), round(p[1], 2), round(p[2], 2)); par = {}
    def f(a):
        while par.setdefault(a, a) != a: par[a] = par[par[a]]; a = par[a]
        return a
    for m, Pt, _, _ in tris:
        k = [key(v) for v in Pt]
        for j in (1, 2): par[f(k[j])] = f(k[0])
    g = {}
    for t in tris: g.setdefault((t[0], f(key(t[1][0]))), []).append(t)
    return g
def game_tf(tr, tris):
    sc = tr['scale']; allv = np.concatenate([t[1] for t in tris]); mn = np.percentile(allv, 0.5, axis=0); mx = np.percentile(allv, 99.5, axis=0)
    cx, cz = (mn[0] + mx[0]) / 2, (mn[2] + mx[2]) / 2; y0 = float(np.percentile(allv[:, 1], 1))
    return lambda p: (p - np.array([cx, y0, cz])) * sc
if __name__ == '__main__':
    cfg = {t['id']: t for t in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tracks.json')))['tracks']}; tr = cfg[sys.argv[1]]
    o, mats = P.load_model(os.path.join('/home/claude/mk', tr['dir']), tr['obj'], ''); tris, _ = P.robust_filter(o['tris']); T = game_tf(tr, tris)
    for (m, _), L in comps(tris).items():
        if m in sys.argv[2:]:
            A = T(np.concatenate([t[1] for t in L])); print(m, len(L), 'min', np.round(A.min(0), 1), 'max', np.round(A.max(0), 1))
