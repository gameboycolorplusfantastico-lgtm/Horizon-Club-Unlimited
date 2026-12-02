"""python3 tools/pistas/gates.py [ids] -> candidatos a portico/placa de largada: componente largo (10-45 m), fino, suspenso 3-15 m acima de pista que passa por baixo do centro e das pontas"""
import sys, os, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pack_obj as P, where as Wh, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
def find(tr):
    o, mats = P.load_model(os.path.join('/home/claude/mk', tr['dir']), tr['obj'], ''); tris, _ = P.robust_filter(o['tris']); T = Wh.game_tf(tr, tris)
    kinds = {m: P.classify(m, os.path.splitext(os.path.basename(mats[m]['tex'] or ''))[0], mats[m]['alpha'], mats[m]['avg']) for m in mats}
    cell = 2.0; grid = {}
    for m, Pt, _, _ in tris:
        if kinds[m] not in ('road', 'boost', 'ice', 'dirt'): continue
        A = T(Pt); n = np.cross(A[1] - A[0], A[2] - A[0]); l = np.linalg.norm(n)
        if l < 1e-9 or abs(n[1]) / l < 0.8: continue
        e = max(np.linalg.norm(A[1] - A[0]), np.linalg.norm(A[2] - A[1]), np.linalg.norm(A[0] - A[2])); k = max(1, int(math.ceil(e / 1.5)))
        for i in range(k + 1):
            for j in range(k + 1 - i):
                a, b = i / k, j / k; p = A[0] * (1 - a - b) + A[1] * a + A[2] * b; grid.setdefault((int(p[0] // cell), int(p[2] // cell)), []).append(p[1])
    def below(x, z, y):
        v = [yy for yy in grid.get((int(x // cell), int(z // cell)), []) if yy < y - 0.5]; return max(v) if v else None
    out = []
    for (m, _), L in Wh.comps(tris).items():
        if len(L) > 120: continue
        A = T(np.concatenate([t[1] for t in L])); xz = A[:, [0, 2]]; c = xz.mean(0); u, s, vt = np.linalg.svd(xz - c, full_matrices=False); pr = (xz - c) @ vt.T; ext = np.ptp(pr, axis=0)
        if not (10 <= ext[0] <= 45 and ext[1] <= 3): continue
        ax = vt[0]; ys = A[:, 1]; ymin = ys.min()
        # beiral: pista abaixo no centro e nas duas pontas
        pts = [c, c + ax * ext[0] * 0.4, c - ax * ext[0] * 0.4]; rs = [below(x, z, ymin + 0.5) for x, z in pts]
        if any(r is None for r in rs): continue
        gap = ymin - rs[0]
        if 3.0 <= gap <= 16 and max(rs) - min(rs) < 2.0: out.append((m, len(L), round(float(ext[0]), 1), round(float(gap), 1), np.round(np.array([c[0], rs[0], c[1]]), 0).tolist(), mats[m]['tex'] and os.path.basename(mats[m]['tex'])))
    return out
if __name__ == '__main__':
    cfg = json.load(open(os.path.join(HERE, 'tracks.json')))['tracks']
    for tr in cfg:
        if len(sys.argv) > 1 and tr['id'] not in sys.argv[1:]: continue
        r = find(tr); print('==', tr['id'], len(r))
        for x in r[:8]: print('  ', x)
