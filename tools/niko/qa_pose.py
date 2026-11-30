# python3 tools/niko/qa_pose.py -> /tmp/shots/niko_qa.png (skinning em numpy: repouso + animacoes)
import sys, os, json, base64, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from retarget import mat_from_q, qmul
from PIL import Image, ImageDraw
A = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'niko')
M = json.load(open(A + '/niko.json')); B = open(A + '/niko.bin', 'rb').read()
nb = len(M['bones']); par = [b['p'] for b in M['bones']]
def fk(Q, root):
    W = [None] * nb
    for k in range(nb):
        r = M['rest'][k]; p = np.array(r[:3]); q = np.array(r[3:])
        if k in Q: q = Q[k]
        if k == 1 and root is not None: p = root
        T = np.eye(4); T[:3, :3] = mat_from_q(q); T[:3, 3] = p
        W[k] = T if par[k] < 0 else W[par[k]] @ T
    return W
rest = fk({}, None); IBM = [np.linalg.inv(w) for w in rest]
def anim_pose(name, f):
    a = M['anims'][name]; q = np.frombuffer(base64.b64decode(a['q']), '<i2').reshape(a['n'], len(M['animBones']), 4) / 32767.0; r = np.frombuffer(base64.b64decode(a['root']), '<f4').reshape(a['n'], 3)
    f = f % a['n']; return {b: q[f, i] / np.linalg.norm(q[f, i]) for i, b in enumerate(M['animBones'])}, r[f]
def load(p):
    n = p['nv']; v = np.frombuffer(B, np.uint8, n * 32, p['vo']).reshape(n, 32)
    pos = v[:, :12].copy().view('<f4').reshape(n, 3); j = v[:, 24:28]; w = v[:, 28:32] / 255.0
    return pos, j, w
def skin(part, W):
    pos, j, w = load(part); out = np.zeros_like(pos)
    for k in range(4):
        for b in np.unique(j[w[:, k] > 0, k]):
            m = (j[:, k] == b) & (w[:, k] > 0); Mx = W[b] @ IBM[b]; out[m] += w[m, k, None] * (pos[m] @ Mx[:3, :3].T + Mx[:3, 3])
    return out
def render(outfit, W, view, size=420):
    im = Image.new('RGB', (size, size), (30, 34, 44)); d = ImageDraw.Draw(im)
    cols = {'head': (240, 190, 160), 'hair': (90, 60, 40), 'hands': (240, 190, 160), 'feet': (200, 200, 200), 'lower': (70, 90, 160), 'upper': (200, 80, 80), 'jacket': (80, 160, 80), 'teeth': (255, 255, 255)}
    for p in outfit:
        P = skin(p, W); c = cols[p['cat']]
        x = (-P[:, 0]) if view == 'front' else P[:, 2]; y = P[:, 1]
        px = (x * 200 + size / 2).astype(int); py = (size - 40 - (y + 1.0) * 200).astype(int)
        for a, b in zip(px, py): d.point((a, b), fill=c)
    return im
parts = {p['id']: p for p in M['parts']}
outfit = [parts[i] for i in ['head_000_r', 'hair_000_u', 'uppr_000_u', 'lowr_000_u', 'feet_000_u', 'hand_000_r', 'teef_000_u']]
frames = [('rest', {}, None)]
for name, f in [('Idle_Loop', 0), ('Walk_Loop', 10), ('Jog_Fwd_Loop', 5), ('Sprint_Loop', 8), ('Driving_Loop', 0), ('Death01', 40), ('Swim_Fwd_Loop', 10)]:
    q, r = anim_pose(name, f); frames.append((name, q, r))
img = Image.new('RGB', (420 * len(frames), 840))
for i, (n, q, r) in enumerate(frames):
    W = fk(q, r) if n != 'rest' else rest
    img.paste(render(outfit, W, 'front'), (i * 420, 0)); img.paste(render(outfit, W, 'side'), (i * 420, 420))
    ImageDraw.Draw(img).text((i * 420 + 8, 8), n, fill=(255, 255, 255))
os.makedirs('/tmp/shots', exist_ok=True); img.save('/tmp/shots/niko_qa.png')
img.crop((0, 0, 420 * 4, 840)).save('/tmp/shots/niko_qa1.png'); img.crop((420 * 4, 0, 420 * 8, 840)).save('/tmp/shots/niko_qa2.png'); print('ok')
