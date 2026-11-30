// ===================== NIKO BELLIC: personagem a pe, roupas trocaveis, entrar/sair do carro =====================
// Modelo GTA IV (pecas separadas, mesmo esqueleto de 90 ossos) + animacoes da Universal Animation Library retargetadas (tools/niko/pack_niko.py).
// Este arquivo: carregamento, esqueleto/animacao, render (skinning na GPU), visual (roupas), controle a pe e ganchos do jogo.
// A interface de customizacao (aba "Niko" da pausa) fica em niko_ui.js. Notas de continuidade: PROGRESSO.md item [7].
const Niko = (() => {
  const A = 'assets/niko/', KEY = 'hcu_niko_v1';
  const N = { man: null, bin: null, ready: false, loading: null, active: false, listeners: [] };
  const DEF = { upper: 'uppr_000_u', lower: 'lowr_000_u', feet: 'feet_000_u', hair: 'hair_000_u', jacket: null, hat: null, glasses: null, hands: 'hand_000_r', v: {} };
  try { N.look = Object.assign({}, DEF, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { N.look = Object.assign({}, DEF); }
  N.look.v = N.look.v || {};
  N.saveLook = () => { try { localStorage.setItem(KEY, JSON.stringify(N.look)); } catch (e) {} };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // ---------- matematica (mat4 coluna-maior, float64 internamente) ----------
  const m4 = {
    id() { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    mul(o, a, b) { for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
    trs(o, t, q) { const x = q[0], y = q[1], z = q[2], w = q[3]; o[0] = 1 - 2 * (y * y + z * z); o[1] = 2 * (x * y + z * w); o[2] = 2 * (x * z - y * w); o[3] = 0; o[4] = 2 * (x * y - z * w); o[5] = 1 - 2 * (x * x + z * z); o[6] = 2 * (y * z + x * w); o[7] = 0; o[8] = 2 * (x * z + y * w); o[9] = 2 * (y * z - x * w); o[10] = 1 - 2 * (x * x + y * y); o[11] = 0; o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; o[15] = 1; return o; },
    rigidInv(o, m) { o[0] = m[0]; o[1] = m[4]; o[2] = m[8]; o[3] = 0; o[4] = m[1]; o[5] = m[5]; o[6] = m[9]; o[7] = 0; o[8] = m[2]; o[9] = m[6]; o[10] = m[10]; o[11] = 0; o[12] = -(m[0] * m[12] + m[1] * m[13] + m[2] * m[14]); o[13] = -(m[4] * m[12] + m[5] * m[13] + m[6] * m[14]); o[14] = -(m[8] * m[12] + m[9] * m[13] + m[10] * m[14]); o[15] = 1; return o; },
  };
  const nlerp = (o, oi, a, ai, b, bi, t) => {
    let d = a[ai] * b[bi] + a[ai + 1] * b[bi + 1] + a[ai + 2] * b[bi + 2] + a[ai + 3] * b[bi + 3], s = d < 0 ? -1 : 1, l = 0;
    for (let k = 0; k < 4; k++) { o[oi + k] = a[ai + k] * (1 - t) + b[bi + k] * t * s; l += o[oi + k] * o[oi + k]; }
    l = 1 / Math.sqrt(l || 1); for (let k = 0; k < 4; k++) o[oi + k] *= l;
  };

  // ---------- carregamento ----------
  N.load = (onProg) => {
    if (N.loading) return N.loading;
    N.loading = (async () => {
      const man = await fetch(A + 'niko.json').then((r) => { if (!r.ok) throw new Error('niko.json ' + r.status); return r.json(); });
      onProg && onProg(0.3);
      const bin = await fetch(A + 'niko.bin').then((r) => r.arrayBuffer()); onProg && onProg(0.6);
      const nb = man.bones.length, nab = man.animBones.length, b64 = (s) => { const t = atob(s), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u.buffer; };
      for (const k in man.anims) {
        const a = man.anims[k], q16 = new Int16Array(b64(a.q)), q = new Float32Array(q16.length);
        for (let i = 0; i < q16.length; i += 4) { const x = q16[i] / 32767, y = q16[i + 1] / 32767, z = q16[i + 2] / 32767, w = q16[i + 3] / 32767, l = 1 / (Math.hypot(x, y, z, w) || 1); q[i] = x * l; q[i + 1] = y * l; q[i + 2] = z * l; q[i + 3] = w * l; }
        a.Q = q; a.R = new Float32Array(b64(a.root)); a.dur = a.loop ? a.n / a.fps : (a.n - 1) / a.fps; delete a.q; delete a.root;
      }
      // repouso: matrizes de mundo e inversas
      const rest = man.rest, W = [], IBM = [], tmp = m4.id();
      for (let k = 0; k < nb; k++) { const r = rest[k], L = m4.trs(m4.id(), [r[0], r[1], r[2]], [r[3], r[4], r[5], r[6]]), p = man.bones[k].p; W[k] = p < 0 ? L : m4.mul(m4.id(), W[p], L); IBM[k] = m4.rigidInv(m4.id(), W[k]); }
      man.W = W; man.IBM = IBM; man.nb = nb; man.nab = nab; man.byId = {}; for (const p of man.parts.concat(man.props)) man.byId[p.id] = p;
      man.boneIx = {}; man.bones.forEach((b, i) => { man.boneIx[b.n] = i; });
      N.man = man; N.bin = bin; N.ready = true; onProg && onProg(1); N.listeners.forEach((f) => f()); return man;
    })();
    N.loading.catch((e) => { console.error(e); N.loading = null; });
    return N.loading;
  };

  // ---------- esqueleto / animador ----------
  class Rig {
    constructor(man) {
      this.m = man; this.nb = man.nb; this.nab = man.nab; this.Q = new Float32Array(man.nab * 4); this.root = new Float32Array(3);
      this.Wb = []; this.tmpL = m4.id(); for (let k = 0; k < this.nb; k++) this.Wb.push(m4.id());
      this.skin = new Float32Array(this.nb * 16); this.ab = new Int16Array(this.nb).fill(-1); man.animBones.forEach((b, i) => { this.ab[b] = i; });
      this.cur = null; this.t = 0; this.speed = 1; this.prev = null; this.pt = 0; this.fade = 0; this.fadeT = 0; this.over = null;
      this.qa = new Float32Array(man.nab * 4); this.qb = new Float32Array(man.nab * 4); this.ra = new Float32Array(3); this.rb = new Float32Array(3); this.done = false;
      for (let i = 0; i < this.Q.length; i += 4) this.Q.set([man.rest[man.animBones[i / 4]][3], man.rest[man.animBones[i / 4]][4], man.rest[man.animBones[i / 4]][5], man.rest[man.animBones[i / 4]][6]], i);
    }
    play(name, o) {
      o = o || {}; const a = this.m.anims[name]; if (!a) return; if (this.name === name && !o.restart) { if (o.speed) this.speed = o.speed; return; }
      if (this.cur && (o.fade === undefined ? 0.2 : o.fade) > 0) { this.prev = this.cur; this.pt = this.t; this.fade = o.fade === undefined ? 0.2 : o.fade; this.fadeT = 0; this.prevLoop = this.cur.loop; } else this.prev = null;
      this.cur = a; this.name = name; this.t = o.t || 0; this.speed = o.speed || 1; this.done = false; this.once = !!o.once;
    }
    sampleAnim(a, t, Q, R) {
      const f = a.loop ? (((t * a.fps) % a.n) + a.n) % a.n : clamp(t * a.fps, 0, a.n - 1), i0 = Math.floor(f), i1 = a.loop ? (i0 + 1) % a.n : Math.min(i0 + 1, a.n - 1), u = f - i0, nab = this.nab;
      for (let b = 0; b < nab; b++) nlerp(Q, b * 4, a.Q, (i0 * nab + b) * 4, a.Q, (i1 * nab + b) * 4, u);
      for (let k = 0; k < 3; k++) R[k] = a.R[i0 * 3 + k] * (1 - u) + a.R[i1 * 3 + k] * u;
    }
    update(dt) {
      if (!this.cur) return; const a = this.cur;
      this.t += dt * this.speed; if (!a.loop && this.t >= a.dur) { this.t = a.dur; this.done = true; }
      this.sampleAnim(a, this.t, this.Q, this.root);
      if (this.prev) {
        this.fadeT += dt; const k = clamp(this.fadeT / this.fade, 0, 1); this.pt += dt * this.speed;
        this.sampleAnim(this.prev, this.pt, this.qb, this.rb);
        for (let b = 0; b < this.nab; b++) nlerp(this.Q, b * 4, this.qb, b * 4, this.Q, b * 4, k);
        for (let j = 0; j < 3; j++) this.root[j] = this.rb[j] * (1 - k) + this.root[j] * k; if (k >= 1) this.prev = null;
      }
    }
    // calcula matrizes de pele (mundo do osso * inversa de repouso) em this.skin
    compute() {
      const m = this.m, L = this.tmpL, t = [0, 0, 0], q = [0, 0, 0, 1];
      for (let k = 0; k < this.nb; k++) {
        const r = m.rest[k], ai = this.ab[k];
        if (ai >= 0) { q[0] = this.Q[ai * 4]; q[1] = this.Q[ai * 4 + 1]; q[2] = this.Q[ai * 4 + 2]; q[3] = this.Q[ai * 4 + 3]; } else { q[0] = r[3]; q[1] = r[4]; q[2] = r[5]; q[3] = r[6]; }
        if (k === 1) { t[0] = this.root[0]; t[1] = this.root[1]; t[2] = this.root[2]; } else { t[0] = r[0]; t[1] = r[1]; t[2] = r[2]; }
        m4.trs(L, t, q); const p = m.bones[k].p; if (p < 0) this.Wb[k].set(L); else m4.mul(this.Wb[k], this.Wb[p], L);
        const S = m4.mul(this.tmpS || (this.tmpS = m4.id()), this.Wb[k], m.IBM[k]); for (let i = 0; i < 16; i++) this.skin[k * 16 + i] = S[i];
      }
    }
  }
  N.Rig = Rig;

  // ---------- GL ----------
  const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos; layout(location=1) in vec4 a_nrm; layout(location=2) in vec2 a_uv; layout(location=3) in uvec4 a_j; layout(location=4) in vec4 a_w;
uniform mat4 u_vp, u_model, u_flat; uniform sampler2D u_bones; uniform float u_shadow;
out vec3 v_wp; out vec3 v_n; out vec2 v_uv;
mat4 B(uint i){ int r = int(i); return mat4(texelFetch(u_bones, ivec2(0, r), 0), texelFetch(u_bones, ivec2(1, r), 0), texelFetch(u_bones, ivec2(2, r), 0), texelFetch(u_bones, ivec2(3, r), 0)); }
void main(){
  mat4 s = B(a_j.x) * a_w.x + B(a_j.y) * a_w.y + B(a_j.z) * a_w.z + B(a_j.w) * a_w.w;
  vec4 p = u_model * (s * vec4(a_pos, 1.)); v_n = mat3(u_model) * (mat3(s) * a_nrm.xyz); v_wp = p.xyz; v_uv = a_uv;
  if (u_shadow > 0.) p = u_flat * p;
  gl_Position = u_vp * p;
}`;
  const FS = `#version 300 es
precision highp float;
in vec3 v_wp; in vec3 v_n; in vec2 v_uv;
uniform sampler2D u_tex; uniform float u_atest, u_shadow, u_flatLight; out vec4 o;
${typeof GLSL_COMMON !== 'undefined' ? GLSL_COMMON : ''}
void main(){
  if (u_shadow > 0.) { o = vec4(0., 0., 0.02, u_shadow); return; }
  vec4 t = texture(u_tex, v_uv); if (t.a < u_atest) discard;
  vec3 n = normalize(v_n); if (!gl_FrontFacing) n = -n;
  float ndl = max(dot(n, u_sun), 0.), wrap = clamp(dot(n, u_sun) * 0.5 + 0.5, 0., 1.);
  vec3 amb = mix(u_ambGround, u_ambSky, n.y * 0.5 + 0.5);
  vec3 V = normalize(u_cam - v_wp); float rim = pow(1. - max(dot(n, V), 0.), 3.) * 0.10;
  vec3 col = t.rgb * (u_sunCol * (ndl * 0.85 + wrap * 0.12) + amb * 1.05) + rim * u_horizon;
  col = applyFog(col, v_wp);
  o = vec4(tonemap(col), 1.);
}`;
  const CATS = ['head', 'teeth', 'hands', 'hair', 'upper', 'lower', 'feet', 'jacket', 'hat', 'glasses'];
  const ATEST = { hair: 0.32, hat: 0.5, glasses: 0.5 };
  N.GL = class {
    constructor(gl, shared) {
      this.gl = gl; this.cache = shared || (gl.__nikoCache = gl.__nikoCache || { tex: new Map(), mesh: new Map() });
      const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('niko shader: ' + gl.getShaderInfoLog(sh)); return sh; };
      const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('niko link: ' + gl.getProgramInfoLog(p));
      this.p = p; this.u = {}; for (const n of ['u_vp', 'u_model', 'u_flat', 'u_bones', 'u_shadow', 'u_tex', 'u_atest', 'u_sun', 'u_sunCol', 'u_zenith', 'u_horizon', 'u_ground', 'u_ambSky', 'u_ambGround', 'u_cam', 'u_fogD', 'u_exposure']) this.u[n] = gl.getUniformLocation(p, n);
      this.boneTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.boneTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, N.man.nb, 0, gl.RGBA, gl.FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.aniso = gl.getExtension('EXT_texture_filter_anisotropic'); this.white = this.solid([255, 255, 255, 255]);
    }
    solid(c) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(c)); return t; }
    mesh(p) {
      const gl = this.gl, c = this.cache.mesh; if (c.has(p.id)) return c.get(p.id);
      const vbo = gl.createBuffer(), ibo = gl.createBuffer(), vao = gl.createVertexArray();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(N.bin, p.vo, p.nv * 32), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, 32, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 16);
      gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_BYTE, 32, 24);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, 32, 28);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(N.bin.slice(p.io, p.io + p.ni * 2)), gl.STATIC_DRAW); gl.bindVertexArray(null);
      const m = { vao, n: p.ni }; c.set(p.id, m); return m;
    }
    texFor(url) {
      const c = this.cache.tex; if (c.has(url)) return c.get(url).t;
      const gl = this.gl, t = this.white, e = { t, loading: true }; c.set(url, e);
      fetch(A.replace('niko/', '') + url).then((r) => r.blob()).then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })).then((bmp) => {
        const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp); gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(this.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        e.t = tx; e.loading = false; if (bmp.close) bmp.close(); (this.onTex || (() => {}))();
      }).catch((er) => { console.warn('niko tex', url, er); });
      return t;
    }
    // lista de pecas visiveis para o visual atual: [{p, tex}]
    outfit(look) {
      const man = N.man, ids = ['head_000_r', 'teef_000_u', look.hands, look.hair, look.upper, look.lower, look.feet, look.jacket, look.hat, look.glasses], out = [];
      ids.forEach((id, i) => {
        const p = id && man.byId[id]; if (!p) return; const v = look.v[id] || 'a', tx = p.tex.find((t) => t.v === v) || p.tex[0]; out.push({ p, cat: p.cat, url: tx ? tx.f : null });
      });
      return out;
    }
    uploadBones(rig) { const gl = this.gl; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.boneTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, N.man.nb, gl.RGBA, gl.FLOAT, rig.skin); }
    setEnv(env, cam, drawDist) {
      const gl = this.gl, u = this.u; gl.uniform3fv(u.u_sun, env.sun); gl.uniform3fv(u.u_sunCol, env.sunCol); gl.uniform3fv(u.u_zenith, env.zenith); gl.uniform3fv(u.u_horizon, env.horizon);
      gl.uniform3fv(u.u_ground, env.ground); gl.uniform3fv(u.u_ambSky, env.ambSky); gl.uniform3fv(u.u_ambGround, env.ambGround); gl.uniform3fv(u.u_cam, cam); gl.uniform1f(u.u_fogD, 2.2 / drawDist); gl.uniform1f(u.u_exposure, env.exposure);
    }
    // F: {vp(Float32Array16), model(Float32Array16), rig, look, env, cam, drawDist, shadow:{a, L:[x,y,z], n:[..], d0}}
    draw(F) {
      const gl = this.gl, u = this.u, list = this.outfit(F.look); gl.useProgram(this.p); this.uploadBones(F.rig);
      gl.uniformMatrix4fv(u.u_vp, false, F.vp); gl.uniformMatrix4fv(u.u_model, false, F.model); gl.uniform1i(u.u_bones, 1); gl.uniform1i(u.u_tex, 0); this.setEnv(F.env, F.cam, F.drawDist || 600);
      const sh = F.shadow;
      if (sh) {
        const n = sh.n, L = sh.L, nl = n[0] * L[0] + n[1] * L[1] + n[2] * L[2];
        if (nl < -0.05) {
          const m = new Float32Array(16); for (let i = 0; i < 3; i++) { for (let jx = 0; jx < 3; jx++) m[jx * 4 + i] = (i === jx ? 1 : 0) - L[i] * n[jx] / nl; m[12 + i] = L[i] * sh.d0 / nl; } m[15] = 1;
          gl.uniformMatrix4fv(u.u_flat, false, m); gl.uniform1f(u.u_shadow, sh.a);
          gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-3, -3); gl.enable(gl.STENCIL_TEST); gl.clear(gl.STENCIL_BUFFER_BIT); gl.stencilFunc(gl.EQUAL, 0, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
          for (const o of list) { if (o.cat === 'teeth' || o.cat === 'glasses') continue; const m2 = this.mesh(o.p); gl.bindVertexArray(m2.vao); gl.drawElements(gl.TRIANGLES, m2.n, gl.UNSIGNED_SHORT, 0); }
          gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.POLYGON_OFFSET_FILL);
        }
        gl.uniform1f(u.u_shadow, 0);
      } else gl.uniform1f(u.u_shadow, 0);
      gl.activeTexture(gl.TEXTURE0);
      for (const o of list) {
        const m2 = this.mesh(o.p); gl.bindTexture(gl.TEXTURE_2D, o.url ? this.texFor(o.url) : this.white); gl.uniform1f(u.u_atest, ATEST[o.cat] || 0); gl.bindVertexArray(m2.vao); gl.drawElements(gl.TRIANGLES, m2.n, gl.UNSIGNED_SHORT, 0);
      }
      gl.bindVertexArray(null);
    }
  };

  // ===================== personagem a pe =====================
  const S = N.S = { pos: [0, 0, 0], yaw: 0, vy: 0, ground: true, spd: 0, rig: null, st: 'idle', swimT: 0, water: false, inCar: true, hitT: 0, safe: [0, 0, 0], sprintT: 0, camYaw: 0, camPitch: 0.18, seat: null, voiceT: 0, stepT: 0, anim: 'Idle_Loop', cdEnter: 0, prompt: false, fade: 0, jumpHold: 0, landT: 0 };
  const SCALE = 1;
  N.scale = SCALE; N.radius = 0.32; N.eye = 1.55;
  N.ensureRig = () => { if (!S.rig && N.ready) { S.rig = new Rig(N.man); S.rig.play('Idle_Loop', { fade: 0 }); } return S.rig; };
  const G = () => window.__game;
  const norm2 = (x, z) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };

  // vozes
  const voz = { idx: null, last: {} };
  N.say = (kind, vol) => {
    try {
      const g = G(); if (g && g.cfg && g.cfg.sound === false) return; if (S.voiceT > 0 && kind !== 'death' && kind !== 'pain') return;
      if (!voz.idx) { fetch(A + 'voz/index.json').then((r) => r.json()).then((j) => { voz.idx = j; }); return; }
      const L = voz.idx[kind]; if (!L || !L.length) return; let i = Math.floor(Math.random() * L.length); if (i === voz.last[kind]) i = (i + 1) % L.length; voz.last[kind] = i;
      const a = new Audio(A.replace('niko/', '') + L[i]); a.volume = vol === undefined ? 0.8 : vol; a.play().catch(() => {}); S.voiceT = 2.2;
    } catch (e) {}
  };

  const doorLocal = (v) => { const s = v.P.scale; return [1.12 * s, 0, 0.15 * s]; };
  const l2w = (v, x, y, z) => { const R = v.R; return [v.p[0] + R[0] * x + R[1] * y + R[2] * z, v.p[1] + R[3] * x + R[4] * y + R[5] * z, v.p[2] + R[6] * x + R[7] * y + R[8] * z]; };
  const groundAt = (w, x, y, z, up, down) => { if (w.raycast(x, y + up, z, 0, -1, 0, up + down, 0.45)) return y + up - w.hit.t; return null; };

  // posicao a pe valida ao lado do carro
  N.exitSpot = (v, w) => {
    const s = v.P.scale, cands = [[1.5 * s, 0.1 * s], [-1.5 * s, 0.1 * s], [1.5 * s, -1.2 * s], [-1.5 * s, -1.2 * s], [0, -3.1 * s], [0, 3.1 * s]];
    for (const c of cands) {
      const p = l2w(v, c[0], 0, c[1]), g = groundAt(w, p[0], p[1], p[2], 1.2, 3.0); if (g === null) continue;
      if (Math.abs(g - v.p[1]) > 1.8) continue; if (WaterY() > -1e4 && g < WaterY() - 0.3) continue; return [p[0], g, p[2]];
    }
    return null;
  };
  const WaterY = () => (typeof getWaterY === 'function' ? getWaterY() : 0);

  // entra/sai do carro. Retorna true se trocou de estado
  N.exitCar = (veh, world) => {
    if (!N.ready || !S.inCar) return false;
    const spot = N.exitSpot(veh, world); if (!spot) { N.toast('Sem espaço para sair aqui'); return false; }
    if (veh.speed > 3.2) { N.toast('Pare o carro para sair'); return false; }
    S.pos = spot; S.yaw = veh.yaw + Math.PI * 0.5; S.vy = 0; S.inCar = false; N.active = true; S.ground = true; S.spd = 0; S.st = 'exit'; S.exitT = 0; S.camYaw = veh.yaw; S.safe = spot.slice();
    N.ensureRig(); S.rig.play('Idle_Loop', { fade: 0 }); document.body.classList.add('onfoot'); N.say('jacked', 0.7); return true;
  };
  N.enterCar = (veh) => {
    if (S.inCar) return false; S.inCar = true; N.active = false; document.body.classList.remove('onfoot'); S.rig && S.rig.play('Driving_Loop', { fade: 0 });
    veh.v[0] = veh.v[1] = veh.v[2] = 0; N.say('jack', 0.7); return true;
  };
  N.toast = (m) => { try { const t = document.getElementById('toast'); if (t) { t.textContent = m; t.classList.add('show'); clearTimeout(N._tt); N._tt = setTimeout(() => t.classList.remove('show'), 1600); } } catch (e) {} };

  // distancia (no plano) do ponto ao retangulo do carro (negativa se dentro)
  const carDist = (v, x, z) => {
    const s = v.P.scale, hl = 2.2 * s, hw = 0.95 * s, R = v.R, dx = x - v.p[0], dz = z - v.p[2], lx = dx * R[0] + dz * R[6], lz = dx * R[2] + dz * R[8];
    const ox = Math.abs(lx) - hw, oz = Math.abs(lz) - hl; return { d: Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) + Math.min(Math.max(ox, oz), 0), lx, lz, hw, hl };
  };

  // passo do personagem a pe
  N.step = (dt, inp, veh, world) => {
    const rig = N.ensureRig(); if (!rig) return; const p = S.pos, rad = N.radius;
    S.voiceT = Math.max(0, S.voiceT - dt); S.cdEnter = Math.max(0, S.cdEnter - dt);
    // direcao desejada
    let fwd = inp.throttle - inp.brake, turn = inp.steer, mx = 0, mz = 0, mag = 0;
    const cy = S.camYaw, sx = Math.sin(cy), cz = Math.cos(cy);
    if (inp.ax !== undefined && (Math.abs(inp.ax) > 0.18 || Math.abs(inp.ay) > 0.18) && inp.lastDevice === 'pad') {
      const ax = inp.ax, ay = -inp.ay; mag = Math.min(1, Math.hypot(ax, ay)); mx = sx * ay - cz * ax * -1; mz = cz * ay + sx * ax * -1;
      mx = sx * ay + cz * ax; mz = cz * ay - sx * ax; const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
    } else {
      mag = Math.abs(fwd) > 0.05 ? Math.min(1, Math.abs(fwd)) : 0; if (mag) { mx = Math.sin(S.yaw) * Math.sign(fwd); mz = Math.cos(S.yaw) * Math.sign(fwd); }
      if (inp.lastDevice !== 'pad') S.yaw -= turn * 2.4 * dt * (fwd < 0 ? -1 : 1) * (mag ? 1 : 1.3);
    }
    const run = inp.sprint || (inp.lastDevice === 'touch' && S.sprintT > 1.1) || (inp.lastDevice === 'pad' && mag > 0.92 && inp.sprintPad);
    S.sprintT = mag > 0.5 && inp.lastDevice === 'touch' ? S.sprintT + dt : 0;
    let target = 0; if (mag > 0.04) target = run ? 6.4 : (mag > 0.55 || inp.lastDevice === 'kbd' ? 3.7 : 1.7); if (mag > 0.04 && inp.lastDevice === 'kbd' && inp.walk) target = 1.7;
    if (fwd < -0.05 && inp.lastDevice !== 'pad') target = Math.min(target, 1.7);
    const water = WaterY() > -1e4, wy = WaterY();
    // chao
    let gy = groundAt(world, p[0], p[1], p[2], 0.7, 4.0); const deep = water && (gy === null || gy < wy - 0.95) && p[1] < wy + 0.35;
    S.water = deep;
    if (deep) target = Math.min(target, mag > 0.04 ? (run ? 3.4 : 2.0) : 0); else if (water && gy !== null && gy < wy - 0.2) target *= 0.78;
    if (S.hitT > 0) { S.hitT -= dt; target = 0; }
    if (S.st === 'exit') { S.exitT += dt; if (S.exitT > 0.35) S.st = 'idle'; }
    const acc = target > S.spd ? 11 : 15; S.spd += clamp(target - S.spd, -acc * dt, acc * dt);
    // gira o corpo para a direcao do movimento (modo analogico/camera)
    if (inp.lastDevice === 'pad' && mag > 0.04) { const want = Math.atan2(mx, mz); let d = want - S.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; S.yaw += d * (1 - Math.exp(-dt * 12)); }
    // movimento horizontal com colisao (raios em 3 alturas) + carro
    let vx = mx * S.spd, vz = mz * S.spd; if (mag < 0.04) { vx = Math.sin(S.yaw) * S.spd * 0.0; vz = 0; }
    if (mag < 0.04 && S.spd > 0.05) { vx = Math.sin(S.yaw) * S.spd; vz = Math.cos(S.yaw) * S.spd; }
    let dx = vx * dt, dz = vz * dt; const len = Math.hypot(dx, dz);
    if (len > 1e-5) {
      for (let it = 0; it < 2 && Math.hypot(dx, dz) > 1e-5; it++) {
        const L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L; let hit = null, ht = L + rad;
        for (const h of [0.45, 1.0, 1.55]) {
          const oy = p[1] + h; if (world.raycast(p[0], oy, p[2], ux, 0, uz, L + rad, -2)) { const hh = world.hit; if (Math.abs(hh.ny) < 0.62 && hh.t < ht) { ht = hh.t; hit = { nx: hh.nx, nz: hh.nz }; } }
        }
        if (hit) { const allow = Math.max(0, ht - rad - 0.01); const k = Math.min(L, allow); p[0] += ux * k; p[2] += uz * k; const rem = L - k, nl = Math.hypot(hit.nx, hit.nz) || 1, nx = hit.nx / nl, nz = hit.nz / nl, dot = ux * nx + uz * nz; dx = (ux - nx * dot) * rem * 0.9; dz = (uz - nz * dot) * rem * 0.9; if (it === 1) { dx = dz = 0; } }
        else { p[0] += dx; p[2] += dz; dx = dz = 0; }
      }
    }
    if (veh) { const c = carDist(veh, p[0], p[2]); if (c.d < rad && Math.abs(p[1] - veh.p[1]) < 2.2) { const R = veh.R, over = rad - c.d; let ox = c.lx, oz = c.lz, nlx = Math.abs(c.lx) / c.hw > Math.abs(c.lz) / c.hl ? Math.sign(c.lx) : 0, nlz = nlx ? 0 : Math.sign(c.lz); p[0] += (R[0] * nlx + R[2] * nlz) * over; p[2] += (R[6] * nlx + R[8] * nlz) * over; } }
    // vertical
    gy = groundAt(world, p[0], p[1], p[2], 0.65, 3.0);
    const sw = deep;
    if (sw) { const ty = wy - 0.62; p[1] += (ty - p[1]) * Math.min(1, 6 * dt); S.vy = 0; S.ground = false; S.swimT += dt; }
    else {
      S.swimT = Math.max(0, S.swimT - dt * 2);
      if (S.ground) {
        if (gy !== null && gy - p[1] < 0.6) { p[1] += (gy - p[1]) * Math.min(1, 24 * dt); if (gy - p[1] > 0.0 && gy - p[1] < 0.02) p[1] = gy; if (p[1] < gy - 0.0) p[1] = gy; }
        else { S.ground = false; }
      }
      if (!S.ground) { S.vy -= 22 * dt; p[1] += S.vy * dt; if (gy !== null && p[1] <= gy && S.vy <= 0) { p[1] = gy; if (S.vy < -9) { N.say('pain', 0.7); S.hitT = 0.5; rig.play('Hit_Chest', { fade: 0.1 }); } S.vy = 0; S.ground = true; S.landT = 0.25; } }
      if (inp.jump && S.ground && !S.hitT) { S.vy = 6.1; S.ground = false; S.jumpAnimT = 0; rig.play('Jump_Start', { fade: 0.08, once: true }); }
    }
    // seguranca: caiu do mapa / longe demais nadando
    if (gy !== null && S.ground && !deep) { S.safe[0] = p[0]; S.safe[1] = p[1]; S.safe[2] = p[2]; }
    const cityTrack = typeof city !== 'undefined' ? null : null;
    let lost = p[1] < (veh ? veh.p[1] - 40 : -60) || S.swimT > 22; if (G() && G().city && G().city.track && p[1] < G().city.track.minY - 40) lost = true;
    if (lost) { if (S.swimT > 22) N.say('drown', 0.8); p[0] = S.safe[0]; p[1] = S.safe[1] + 0.2; p[2] = S.safe[2]; S.vy = 0; S.swimT = 0; N.toast('Voltando para terra firme'); }
    // animacao
    let an = 'Idle_Loop', sp = 1;
    if (S.hitT > 0 && rig.name === 'Hit_Chest') an = 'Hit_Chest';
    else if (sw) { an = S.spd > 0.4 ? 'Swim_Fwd_Loop' : 'Swim_Idle_Loop'; sp = 1; }
    else if (!S.ground) { an = S.vy > 1 ? 'Jump_Start' : 'Jump_Loop'; }
    else if (S.landT > 0) { S.landT -= dt; an = S.spd > 2 ? 'Jog_Fwd_Loop' : 'Jump_Land'; if (an === 'Jump_Land' && rig.name !== 'Jump_Land') rig.play('Jump_Land', { fade: 0.06, once: true }); }
    else if (S.spd > 5) { an = 'Sprint_Loop'; sp = S.spd / 6.4; }
    else if (S.spd > 2.6) { an = 'Jog_Fwd_Loop'; sp = S.spd / 3.7; }
    else if (S.spd > 0.25) { an = 'Walk_Loop'; sp = S.spd / 1.7; }
    if (S.hitT > 0 && rig.name === 'Hit_Chest') { /* deixa tocar */ } else if (an !== rig.name || an === 'Walk_Loop' || an === 'Jog_Fwd_Loop' || an === 'Sprint_Loop') rig.play(an, { speed: sp, fade: 0.18 });
    if (rig.name === 'Hit_Chest' && rig.done) { rig.play('Idle_Loop'); }
    rig.speed = (an === 'Walk_Loop' || an === 'Jog_Fwd_Loop' || an === 'Sprint_Loop') ? sp : 1; rig.update(dt);
    // visual: pe sempre no chao -> o root do pelve compensa; mantemos o deslocamento horizontal do pelve zerado (sem root motion)
    rig.root[0] = N.man.rest[1][0]; rig.root[2] = N.man.rest[1][2] + (rig.root[2] - N.man.rest[1][2]) * 0.0;
    // interacao com o carro
    S.prompt = false; if (veh) { const c = carDist(veh, p[0], p[2]); S.prompt = c.d < 2.1 && Math.abs(p[1] - veh.p[1]) < 2.5; S.nearCar = c.d; }
    if (inp.enter && S.cdEnter <= 0) { S.cdEnter = 0.5; if (S.prompt) return 'enter'; }
    return null;
  };

  // camera de terceira pessoa a pe: devolve {pos, f, fov}
  N.cam = (dt, inp, world, out) => {
    const p = S.pos, orbit = (inp.orbit || 0) + (inp.camL || 0);
    if (Math.abs(orbit) > 0.02) { S.camYaw -= orbit * 2.4 * dt; S.camIdle = 0; } else S.camIdle = (S.camIdle || 0) + dt;
    if (Math.abs(inp.orbitY || 0) > 0.05) S.camPitch = clamp(S.camPitch + inp.orbitY * 1.4 * dt, -0.15, 0.85);
    // acompanha a direcao do personagem quando anda (ou quando o jogador nao mexeu na camera)
    if (S.spd > 0.6 && S.camIdle > 0.6) { let d = S.yaw - S.camYaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; S.camYaw += d * (1 - Math.exp(-dt * (inp.lastDevice === 'pad' ? 0.6 : 1.7))); }
    const ty = p[1] + (S.water ? 0.4 : 1.35), dist = 3.4, cy = S.camYaw, cp = S.camPitch, hz = Math.cos(cp) * dist;
    S.camT = S.camT || [p[0], ty, p[2]]; const k = 1 - Math.exp(-dt * 14); S.camT[0] += (p[0] - S.camT[0]) * k; S.camT[1] += (ty - S.camT[1]) * (1 - Math.exp(-dt * 8)); S.camT[2] += (p[2] - S.camT[2]) * k;
    const tg = S.camT; let des = [tg[0] - Math.sin(cy) * hz, tg[1] + Math.sin(cp) * dist, tg[2] - Math.cos(cy) * hz];
    const dx = des[0] - tg[0], dy = des[1] - tg[1], dz = des[2] - tg[2], L = Math.hypot(dx, dy, dz);
    if (world.raycast(tg[0], tg[1], tg[2], dx / L, dy / L, dz / L, L + 0.3, -2)) { const t = Math.max(0.6, world.hit.t - 0.3); des = [tg[0] + dx / L * t, tg[1] + dy / L * t, tg[2] + dz / L * t]; }
    if (world.raycast(des[0], des[1] + 1.0, des[2], 0, -1, 0, 1.3, 0.2)) des[1] = Math.max(des[1], des[1] + 1.0 - world.hit.t + 0.35);
    const wy = WaterY(); if (wy > -1e4 && des[1] < wy + 0.35 && !S.water) des[1] = wy + 0.35;
    const f = [tg[0] - des[0], tg[1] + 0.05 - des[1], tg[2] - des[2]], fl = Math.hypot(f[0], f[1], f[2]); out.pos = des; out.f = [f[0] / fl, f[1] / fl, f[2] / fl]; out.fov = 1.0; return out;
  };

  // ---------- quadro de render ----------
  const tmpM = new Float32Array(16), mm = m4.id();
  N.modelFor = (pos, yaw, out, scale) => { const c = Math.cos(yaw), s = Math.sin(yaw), k = scale || 1; out.set([c * k, 0, -s * k, 0, 0, k, 0, 0, s * k, 0, c * k, 0, pos[0], pos[1] + 1.0 * k + 0.0, pos[2], 1]); return out; };
  // origem do modelo fica na cintura (z=0 do DAE): sola do pe em y=-0.973 no repouso -> sobe 0.975
  N.FOOT = 0.975;
  N.frame = (veh, camMode, mode) => {
    if (!N.ready || !N.look) return null; const rig = N.ensureRig(); if (!rig) return null;
    let pos, yaw;
    if (N.active) { pos = S.pos; yaw = S.yaw; if (!S.inCar) rig.compute(); }
    else {
      // sentado no carro (Driving_Loop): cabeca na altura dos olhos da camera do motorista
      if (!veh || N.hideSeat || mode === 'menu') return null; const cs = veh.P.scale;
      if (rig.name !== 'Driving_Loop') rig.play('Driving_Loop', { fade: 0 }); rig.speed = 0; rig.update(0.0); rig.compute();
      const hp = rig.Wb[N.man.boneIx['Char_Head']], Hx = hp[12], Hy = hp[13], Hz = hp[14];
      // alvo da cabeca no referencial do carro: olho (0.34,0.62,0.10)*cs
      const tx = 0.34 * cs - Hx * 0, ty = 0.62 * cs - 0.1 * cs, tz = 0.1 * cs - 0.1 * cs;
      const lp = [tx, ty, tz]; const w = [veh.p[0], veh.p[1], veh.p[2]]; const Rm = veh.R; const o = [Rm[0] * lp[0] + Rm[1] * lp[1] + Rm[2] * lp[2], Rm[3] * lp[0] + Rm[4] * lp[1] + Rm[5] * lp[2], Rm[6] * lp[0] + Rm[7] * lp[1] + Rm[8] * lp[2]];
      pos = [w[0] + o[0], w[1] + o[1], w[2] + o[2]]; yaw = veh.yaw; N.seatOff = [Hx, Hy, Hz];
      const h = N.seatHead; const m = tmpM; const R = veh.R; // modelo = carro (rot) * translacao
      const mcar = [R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, veh.p[0] + R[0] * (0.34 * cs - Hx) + R[1] * (0.62 * cs - Hy - 0.1 * cs) + R[2] * (0.08 * cs - Hz), veh.p[1] + R[3] * (0.34 * cs - Hx) + R[4] * (0.62 * cs - Hy - 0.1 * cs) + R[5] * (0.08 * cs - Hz), veh.p[2] + R[6] * (0.34 * cs - Hx) + R[7] * (0.62 * cs - Hy - 0.1 * cs) + R[8] * (0.08 * cs - Hz), 1];
      return { rig, look: N.look, model: new Float32Array(mcar), seated: true, noShadow: true, hide: camMode !== undefined && N.hideInDrv && N.hideInDrv(camMode) };
    }
    const model = N.modelFor(pos, yaw, new Float32Array(16), SCALE); model[13] = pos[1] + N.FOOT * SCALE;
    return { rig, look: N.look, model, pos, yaw };
  };

  // ---------- desenho dentro do renderizador principal ----------
  N.drawMain = (R, f) => {
    if (!N.ready || !f || f.hide) return; try {
      if (!R.__nk) R.__nk = new N.GL(R.gl); const nk = R.__nk, e = R.env;
      let shadow = null; if (!f.noShadow && f.pos && !G().cfg.shadowsOff && G().cfg.shadows !== 'off' && R.__nkGround !== undefined) {
        const L0 = [-e.sun[0], -Math.max(e.sun[1], 0.42), -e.sun[2]], ln = Math.hypot(L0[0], L0[1], L0[2]); shadow = { a: 0.5, L: [L0[0] / ln, L0[1] / ln, L0[2] / ln], n: R.__nkGround.n, d0: R.__nkGround.d };
      }
      nk.draw({ vp: R.vp, model: f.model, rig: f.rig, look: f.look, env: e, cam: R.camPos, drawDist: R.drawDist, shadow });
    } catch (er) { if (!N._err) { N._err = 1; console.error('Niko draw', er); } }
  };
  N.groundFor = (R, world, pos) => { if (!pos) return; if (world.raycast(pos[0], pos[1] + 0.6, pos[2], 0, -1, 0, 3, 0.4)) { const h = world.hit; R.__nkGround = { n: [h.nx, h.ny, h.nz], d: h.nx * pos[0] + h.ny * (pos[1] + 0.6 - h.t) + h.nz * pos[2] }; } else R.__nkGround = undefined; };

  N.setPart = (cat, id, variant) => {
    const L = N.look; L[cat] = id || null; if (id && variant) L.v[id] = variant; N.saveLook();
  };
  N.setVariant = (id, v) => { N.look.v[id] = v; N.saveLook(); };
  N.randomize = () => {
    const by = {}; for (const p of N.man.parts.concat(N.man.props)) (by[p.cat] = by[p.cat] || []).push(p); const pick = (c) => by[c][Math.floor(Math.random() * by[c].length)];
    const L = N.look; L.upper = pick('upper').id; L.lower = pick('lower').id; L.feet = pick('feet').id; L.hair = pick('hair').id; L.jacket = Math.random() < 0.3 ? pick('jacket').id : null; L.hat = Math.random() < 0.3 ? pick('hat').id : null; L.glasses = Math.random() < 0.25 ? pick('glasses').id : null;
    for (const c of ['upper', 'lower', 'feet', 'jacket', 'hat', 'glasses']) { const p = L[c] && N.man.byId[L[c]]; if (p) L.v[p.id] = p.tex[Math.floor(Math.random() * p.tex.length)].v; }
    N.saveLook();
  };
  N.reset = () => { N.look = Object.assign({}, DEF, { v: {} }); N.saveLook(); };
  return N;
})();
window.Niko = Niko;
