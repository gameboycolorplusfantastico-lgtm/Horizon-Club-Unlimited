// ===================== RENDERIZADOR WebGL2 =====================
const M4 = {
  ident() { const o = new Float32Array(16); o[0] = o[5] = o[10] = o[15] = 1; return o; },
  persp(o, fovy, asp, n, f) { const t = 1 / Math.tan(fovy / 2); o.fill(0); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; },
  look(o, ex, ey, ez, fx, fy, fz, rx, ry, rz, ux, uy, uz) { // base ortonormal já pronta (direita, cima, frente)
    o[0] = rx; o[1] = ux; o[2] = -fx; o[3] = 0; o[4] = ry; o[5] = uy; o[6] = -fy; o[7] = 0; o[8] = rz; o[9] = uz; o[10] = -fz; o[11] = 0;
    o[12] = -(rx * ex + ry * ey + rz * ez); o[13] = -(ux * ex + uy * ey + uz * ez); o[14] = (fx * ex + fy * ey + fz * ez); o[15] = 1; return o;
  },
  mul(o, a, b) { for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
  fromRT(o, R, p) { o[0] = R[0]; o[1] = R[3]; o[2] = R[6]; o[3] = 0; o[4] = R[1]; o[5] = R[4]; o[6] = R[7]; o[7] = 0; o[8] = R[2]; o[9] = R[5]; o[10] = R[8]; o[11] = 0; o[12] = p[0]; o[13] = p[1]; o[14] = p[2]; o[15] = 1; return o; },
  trans(o, x, y, z) { o.fill(0); o[0] = o[5] = o[10] = o[15] = 1; o[12] = x; o[13] = y; o[14] = z; return o; },
  rotY(o, a) { const c = Math.cos(a), s = Math.sin(a); o.fill(0); o[0] = c; o[2] = -s; o[5] = 1; o[8] = s; o[10] = c; o[15] = 1; return o; },
  rotX(o, a) { const c = Math.cos(a), s = Math.sin(a); o.fill(0); o[0] = 1; o[5] = c; o[6] = s; o[9] = -s; o[10] = c; o[15] = 1; return o; },
};

const GLSL_COMMON = `
uniform vec3 u_sun, u_sunCol, u_zenith, u_horizon, u_ground, u_ambSky, u_ambGround, u_cam;
uniform float u_fogD, u_exposure;
vec3 skyCol(vec3 d){
  float h = d.y; vec3 c = mix(u_horizon, u_zenith, pow(clamp(h, 0., 1.), 0.5));
  c = mix(c, u_ground, smoothstep(0.0, -0.3, h));
  float s = max(dot(d, u_sun), 0.);
  c += u_sunCol * (pow(s, 900.) * 12. + pow(s, 40.) * 0.18 + pow(s, 6.) * 0.05);
  return c;
}
vec3 applyFog(vec3 c, vec3 wp){
  vec3 d = wp - u_cam; float dist = length(d); float f = 1. - exp(-pow(dist * u_fogD, 2.));
  vec3 dn = d / max(dist, 0.001);
  vec3 fc = mix(u_horizon, u_horizon * 0.6 + u_sunCol * 0.18, pow(max(dot(dn, u_sun), 0.), 6.));
  return mix(c, fc, f);
}
vec3 tonemap(vec3 x){ x *= u_exposure; x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14); return pow(clamp(x, 0., 1.), vec3(1. / 2.2)); }
`;
const VS_MESH = `#version 300 es
precision highp float;
layout(location=0) in vec4 a_pos; layout(location=1) in vec4 a_nrm; layout(location=2) in vec2 a_uv0; layout(location=3) in vec2 a_uv1;
uniform mat4 u_vp, u_model; uniform vec3 u_pmin, u_psize; uniform vec4 u_uvb0, u_uvb1;
out vec3 v_wp; out vec3 v_n; out vec2 v_uv; out vec2 v_uv1; out float v_lz; out vec3 v_lp;
void main(){
  vec3 p = u_pmin + a_pos.xyz * u_psize; vec4 wp = u_model * vec4(p, 1.);
  v_lz = p.z; v_lp = p; v_wp = wp.xyz; v_n = mat3(u_model) * a_nrm.xyz;
  v_uv = u_uvb0.xy + a_uv0 * (u_uvb0.zw - u_uvb0.xy); v_uv1 = u_uvb1.xy + a_uv1 * (u_uvb1.zw - u_uvb1.xy);
  gl_Position = u_vp * wp;
}`;
const VS_SHAD = `#version 300 es
precision highp float;
layout(location=0) in vec4 a_pos; layout(location=1) in vec4 a_nrm; layout(location=2) in vec2 a_uv0; layout(location=3) in vec2 a_uv1;
uniform mat4 u_vp, u_model, u_proj; uniform vec3 u_pmin, u_psize;
void main(){ vec3 p = u_pmin + a_pos.xyz * u_psize; gl_Position = u_vp * (u_proj * (u_model * vec4(p, 1.))); }`;
const FS_SHAD = `#version 300 es
precision mediump float; uniform float u_a; out vec4 o;
void main(){ o = vec4(0., 0., 0.02, u_a); }`;
// mar infinito: um quadrado que acompanha a camera (y = nivel do mar) ate sumir na neblina; usa a mesma textura/ondas do mar do mapa
const VS_SEA = `#version 300 es
precision highp float;
uniform mat4 u_vp; uniform vec2 u_c; uniform float u_r, u_y;
out vec3 v_wp; out vec3 v_n; out vec2 v_uv; out vec2 v_uv1;
const vec2 Q[6] = vec2[6](vec2(-1.,-1.), vec2(1.,-1.), vec2(-1.,1.), vec2(-1.,1.), vec2(1.,-1.), vec2(1.,1.));
void main(){ vec2 q = Q[gl_VertexID]; vec3 wp = vec3(u_c.x + q.x * u_r, u_y, u_c.y + q.y * u_r); v_wp = wp; v_n = vec3(0., 1., 0.); v_uv = vec2(wp.x * 0.01512, -wp.z * 0.01512); v_uv1 = v_uv; gl_Position = u_vp * vec4(wp, 1.); }`;
const FS_WORLD = `#version 300 es
precision highp float;
in vec3 v_wp; in vec3 v_n; in vec2 v_uv; in vec2 v_uv1;
uniform sampler2D u_tex, u_ao; uniform float u_hasAo, u_alphaTest, u_water, u_time, u_aoStr;
out vec4 o;
${GLSL_COMMON}
void main(){
  vec2 uv = v_uv; if (u_water > 0.5) uv += vec2(u_time * 0.010, u_time * 0.007);
  vec4 t = texture(u_tex, uv);
  if (u_alphaTest > 0. && t.a < u_alphaTest) discard;
  vec3 n = normalize(v_n); if (!gl_FrontFacing) n = -n;
  float ao = 1.; if (u_hasAo > 0.5) ao = mix(1., texture(u_ao, v_uv1).r, u_aoStr);
  float ndl = max(dot(n, u_sun), 0.);
  vec3 amb = mix(u_ambGround, u_ambSky, n.y * 0.5 + 0.5);
  vec3 col = t.rgb * (u_sunCol * ndl * mix(0.5, 1., ao) + amb * ao);
  if (u_water > 0.5) {
    vec3 V = normalize(u_cam - v_wp);
    vec3 nw = normalize(vec3(sin(v_wp.x * 0.07 + u_time * 0.9) * 0.07 + sin(v_wp.z * 0.13 + u_time * 1.3) * 0.05, 1., cos(v_wp.z * 0.09 + u_time) * 0.07));
    float fr = pow(1. - max(dot(V, nw), 0.), 4.) * 0.8 + 0.04; vec3 R = reflect(-V, nw);
    col = mix(col, skyCol(R), fr) + u_sunCol * pow(max(dot(R, u_sun), 0.), 250.) * 1.2;
  }
  col = applyFog(col, v_wp);
  o = vec4(tonemap(col), t.a);
}`;
const FS_SEA = FS_WORLD.replace('in vec3 v_wp; in vec3 v_n; in vec2 v_uv; in vec2 v_uv1;', 'in vec3 v_wp; in vec3 v_n; in vec2 v_uv; in vec2 v_uv1;'); // mesmo fragmento do mundo, com u_water=1

// Carro: igual ao VS_MESH + deformacao de dano por zona (frente/traseira/esquerda/direita, 0..1).
// u_pivot = posicao da peca no modelo (0 no corpo; pivo nas pecas separaveis), u_box = (meia-largura, altura, meio-comprimento).
const VS_CAR = `#version 300 es
precision highp float;
layout(location=0) in vec4 a_pos; layout(location=1) in vec4 a_nrm; layout(location=2) in vec2 a_uv0; layout(location=3) in vec2 a_uv1;
uniform mat4 u_vp, u_model; uniform vec3 u_pmin, u_psize, u_pivot, u_box; uniform vec4 u_uvb0, u_uvb1, u_dmg;
out vec3 v_wp; out vec3 v_n; out vec2 v_uv; out vec2 v_uv1; out float v_lz; out vec3 v_lp; out float v_scratch;
void main(){
  vec3 p = u_pmin + a_pos.xyz * u_psize;
  vec3 q = p + u_pivot; // posicao no modelo inteiro
  float zn = q.z / max(u_box.z, 0.001), xn = q.x / max(u_box.x, 0.001), yn = q.y / max(u_box.y, 0.001);
  float hf = smoothstep(0.0, 0.22, yn) * (1. - 0.35 * smoothstep(0.82, 1.05, yn));
  float fF = smoothstep(0.42, 1.0, zn), fR = smoothstep(0.42, 1.0, -zn);
  float fL = smoothstep(0.30, 1.0, xn), fRt = smoothstep(0.30, 1.0, -xn);
  float doorK = 0.45 + 0.55 * exp(-zn * zn * 2.6);
  vec3 disp = vec3(0.);
  disp.z -= u_dmg.x * fF * fF * u_box.z * 0.17 * hf;
  disp.y += u_dmg.x * fF * (1. - fF) * u_box.y * 0.16 * hf;
  disp.z += u_dmg.y * fR * fR * u_box.z * 0.17 * hf;
  disp.y += u_dmg.y * fR * (1. - fR) * u_box.y * 0.10 * hf;
  disp.x -= u_dmg.z * fL * fL * u_box.x * 0.30 * hf * doorK;
  disp.x += u_dmg.w * fRt * fRt * u_box.x * 0.30 * hf * doorK;
  float crumple = sin(q.x * 21.0 + q.y * 15.0) * sin(q.z * 17.0 - q.y * 9.0);
  disp += vec3(crumple * 0.012, crumple * 0.010, crumple * 0.014) * max(max(u_dmg.x * fF, u_dmg.y * fR), max(u_dmg.z * fL, u_dmg.w * fRt));
  v_scratch = clamp(max(max(u_dmg.x * fF, u_dmg.y * fR), max(u_dmg.z * fL * doorK, u_dmg.w * fRt * doorK)), 0., 1.);
  p += disp;
  vec4 wp = u_model * vec4(p, 1.);
  v_lz = q.z; v_lp = q; v_wp = wp.xyz; v_n = mat3(u_model) * a_nrm.xyz;
  v_uv = u_uvb0.xy + a_uv0 * (u_uvb0.zw - u_uvb0.xy); v_uv1 = u_uvb1.xy + a_uv1 * (u_uvb1.zw - u_uvb1.xy);
  gl_Position = u_vp * wp;
}`;
const FS_CAR = `#version 300 es
precision highp float;
in vec3 v_wp; in vec3 v_n; in vec2 v_uv; in vec2 v_uv1; in float v_lz; in vec3 v_lp; in float v_scratch;
uniform vec3 u_etint; uniform vec4 u_zh[3], u_zt[3]; uniform float u_nzh, u_nzt, u_zhE, u_ztE; // zonas de luz (car.json -> lightZones): brilho por POSICAO no modelo, para carros cujas luzes estao pintadas dentro da textura da carroceria
uniform sampler2D u_tex; uniform vec4 u_color; uniform vec4 u_paint, u_paint2, u_pref, u_pref2; uniform float u_atest; uniform float u_hasTex, u_metal, u_rough, u_coat, u_emis, u_lamp, u_headE, u_tailE, u_len;
out vec4 o;
${GLSL_COMMON}
float zoneG(vec3 p, vec4 z) { return 1. - smoothstep(z.w * 0.35, z.w, length(p - z.xyz)); }
void main(){
  vec4 t = u_hasTex > 0.5 ? texture(u_tex, v_uv) : vec4(1.);
  vec3 alb = u_color.rgb * t.rgb; float alpha = u_color.a * t.a;
  if (u_atest > 0.) { if (alpha < u_atest) discard; alpha = 1.; } // material "mask" (logos/emblemas recortados): pixel transparente some
  if (u_pref.w > 0.5) { // troca de pintura: so os pixels parecidos com a cor original da pintura (rodas, vidros, emblemas, grade e lanternas ficam como estao)
    // ate 2 tons por material (carro de duas cores): cada pixel vai para o tom mais proximo; u_paint.w / u_paint2.w = 1 quando aquele tom foi pintado
    vec3 LU = vec3(.2126, .7152, .0722);
    float d1 = length(alb - u_pref.rgb) / (length(u_pref.rgb) + 0.015), d2 = u_pref2.w > 0.5 ? length(alb - u_pref2.rgb) / (length(u_pref2.rgb) + 0.015) : 9.;
    bool f1 = d1 <= d2; vec4 pc = f1 ? u_paint : u_paint2; vec3 rf = f1 ? u_pref.rgb : u_pref2.rgb; float dd = f1 ? d1 : d2;
    if (pc.w > 0.5) {
      float wp = 1. - smoothstep(0.35, 0.75, dd);
      alb = mix(alb, pc.rgb * clamp(dot(alb, LU) / max(dot(rf, LU), 0.004), 0.55, 1.6), wp); // a razao de brilho mantem o relevo e a sujeira da textura original
    }
  }
  if (v_scratch > 0.01) { float g = dot(alb, vec3(.2126, .7152, .0722)); alb = mix(alb, vec3(g) * 0.42 + vec3(0.05, 0.045, 0.04), v_scratch * 0.62); }
  vec3 n = normalize(v_n); vec3 V = normalize(u_cam - v_wp); if (dot(n, V) < 0.) n = -n;
  float ndv = max(dot(n, V), 0.); float ndl = max(dot(n, u_sun), 0.);
  vec3 R = reflect(-V, n);
  vec3 env = skyCol(R);
  vec3 F0 = mix(vec3(0.04), alb, u_metal);
  vec3 fres = F0 + (1. - F0) * pow(1. - ndv, 5.);
  float sh = mix(6., 260., pow(1. - u_rough, 1.3));
  vec3 H = normalize(u_sun + V);
  vec3 spec = u_sunCol * pow(max(dot(n, H), 0.), sh) * (sh + 8.) / 25. * fres;
  vec3 amb = mix(u_ambGround, u_ambSky, n.y * 0.5 + 0.5);
  vec3 diff = alb * (1. - u_metal) * (u_sunCol * ndl + amb);
  vec3 col = diff + env * fres * mix(0.55, 1.0, 1. - u_rough) + spec;
  if (u_coat > 0.5) col += env * (0.04 + 0.96 * pow(1. - ndv, 5.)) * 0.55;
  col += u_emis * alb * u_etint * 6.;
  if (u_lamp > 0.5) { // material de luzes (atlas) com farol e lanterna juntos: frente acende branco, traseira acende vermelho
    float fz = smoothstep(0.32 * u_len, 0.38 * u_len, v_lz), rz = smoothstep(0.32 * u_len, 0.38 * u_len, -v_lz);
    col += alb * 6. * (fz * u_headE * vec3(1., 0.95, 0.82) + rz * u_tailE * vec3(1., 0.14, 0.09));
  }
  if (u_nzh + u_nzt > 0.) { // zonas de luz: farol branco (aceso sempre) e lanterna vermelha (forte ao frear), espelhadas em X
    vec3 pm = vec3(-v_lp.x, v_lp.y, v_lp.z); float gh = 0., gt = 0.;
    for (int i = 0; i < 3; i++) { float fi = float(i); if (fi < u_nzh) gh = max(gh, max(zoneG(v_lp, u_zh[i]), zoneG(pm, u_zh[i]))); if (fi < u_nzt) gt = max(gt, max(zoneG(v_lp, u_zt[i]), zoneG(pm, u_zt[i]))); }
    col += gh * u_zhE * vec3(1., .95, .8) + gt * u_ztE * vec3(1., .12, .07);
  }
  col = applyFog(col, v_wp);
  o = vec4(tonemap(col), alpha);
}`;
const VS_SKY = `#version 300 es
out vec2 v_p; void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); v_p = p * 2. - 1.; gl_Position = vec4(v_p, 0.9999, 1.); }`;
const FS_SKY = `#version 300 es
precision highp float; in vec2 v_p; out vec4 o;
uniform vec3 u_right, u_up, u_fwd; uniform float u_tanH, u_asp;
${GLSL_COMMON}
void main(){ vec3 d = normalize(u_fwd + u_right * v_p.x * u_tanH * u_asp + u_up * v_p.y * u_tanH); o = vec4(tonemap(skyCol(d)), 1.); }`;
const VS_QUAD = `#version 300 es
precision highp float; layout(location=0) in vec2 a_p; uniform mat4 u_vp; uniform vec3 u_c, u_r, u_f; uniform vec2 u_s; out vec2 v_q; out vec3 v_wp;
void main(){ vec3 wp = u_c + u_r * a_p.x * u_s.x + u_f * a_p.y * u_s.y; v_q = a_p; v_wp = wp; gl_Position = u_vp * vec4(wp, 1.); }`;
const FS_QUAD = `#version 300 es
precision highp float; in vec2 v_q; in vec3 v_wp; out vec4 o; uniform float u_a;
void main(){ vec2 q = abs(v_q); float d = pow(pow(q.x, 3.) + pow(q.y, 3.), 1. / 3.); float a = smoothstep(1., 0.35, d) * u_a; o = vec4(0., 0., 0., a); }`;
const VS_PART = `#version 300 es
precision highp float; layout(location=0) in vec4 a_p; layout(location=1) in float a_a; uniform mat4 u_vp; uniform float u_px; out float v_a;
void main(){ gl_Position = u_vp * vec4(a_p.xyz, 1.); v_a = a_a; gl_PointSize = clamp(a_p.w * u_px / max(gl_Position.w, 0.1), 1., 220.); }`;
const FS_PART = `#version 300 es
precision highp float; in float v_a; out vec4 o; uniform vec3 u_col;
void main(){ vec2 q = gl_PointCoord * 2. - 1.; float d = dot(q, q); if (d > 1.) discard; o = vec4(u_col, v_a * (1. - d) * (1. - d)); }`;

class Renderer {
  constructor(canvas, opt) {
    this.canvas = canvas; this.opt = opt || {};
    const gl = this.gl = canvas.getContext('webgl2', { antialias: !!this.opt.aa, alpha: false, depth: true, stencil: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!this.opt.preserve });
    if (!gl) throw new Error('WebGL2 indisponível');
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic'); this.maxAniso = this.aniso ? gl.getParameter(this.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
    this.anisoLevel = 4;
    this.progs = {}; this.vp = new Float32Array(16); this.view = new Float32Array(16); this.proj = new Float32Array(16);
    this.tmpA = new Float32Array(16); this.tmpB = new Float32Array(16); this.tmpC = new Float32Array(16); this.ident = M4.ident();
    this.planes = new Float64Array(24); this.drawDist = 900; this.time = 0; this.stats = { calls: 0, prims: 0 };
    this.env = { sun: normalize3([-0.55, 0.52, 0.40]), sunCol: [2.5, 1.95, 1.4], zenith: [0.10, 0.26, 0.58], horizon: [0.55, 0.70, 0.88], ground: [0.16, 0.17, 0.19], ambSky: [0.38, 0.50, 0.72], ambGround: [0.24, 0.21, 0.18], exposure: 0.82 };
    this.progs.world = this.prog(VS_MESH, FS_WORLD, ['u_vp', 'u_model', 'u_pmin', 'u_psize', 'u_uvb0', 'u_uvb1', 'u_tex', 'u_ao', 'u_hasAo', 'u_alphaTest', 'u_water', 'u_time', 'u_aoStr']);
    this.progs.car = this.prog(VS_CAR, FS_CAR, ['u_vp', 'u_model', 'u_pmin', 'u_psize', 'u_pivot', 'u_box', 'u_dmg', 'u_uvb0', 'u_uvb1', 'u_tex', 'u_color', 'u_paint', 'u_paint2', 'u_pref', 'u_pref2', 'u_atest', 'u_hasTex', 'u_metal', 'u_rough', 'u_coat', 'u_emis', 'u_etint', 'u_lamp', 'u_headE', 'u_tailE', 'u_len', 'u_zh[0]', 'u_zt[0]', 'u_nzh', 'u_nzt', 'u_zhE', 'u_ztE']);
    this.progs.sky = this.prog(VS_SKY, FS_SKY, ['u_right', 'u_up', 'u_fwd', 'u_tanH', 'u_asp']);
    this.progs.sea = this.prog(VS_SEA, FS_SEA, ['u_vp', 'u_c', 'u_r', 'u_y', 'u_tex', 'u_ao', 'u_hasAo', 'u_alphaTest', 'u_water', 'u_time', 'u_aoStr']);
    this.progs.shad = this.prog(VS_SHAD, FS_SHAD, ['u_vp', 'u_model', 'u_proj', 'u_pmin', 'u_psize', 'u_a']);
    this.progs.quad = this.prog(VS_QUAD, FS_QUAD, ['u_vp', 'u_c', 'u_r', 'u_f', 'u_s', 'u_a']);
    this.progs.part = this.prog(VS_PART, FS_PART, ['u_vp', 'u_px', 'u_col']);
    this.quadVao = gl.createVertexArray(); gl.bindVertexArray(this.quadVao);
    const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    this.maxPart = 400; this.partData = new Float32Array(this.maxPart * 4); this.partAlpha = new Float32Array(this.maxPart);
    this.partVao = gl.createVertexArray(); gl.bindVertexArray(this.partVao);
    this.partB1 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.partB1); gl.bufferData(gl.ARRAY_BUFFER, this.partData.byteLength, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    this.partB2 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.partB2); gl.bufferData(gl.ARRAY_BUFFER, this.partAlpha.byteLength, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.whiteTex = this.makeTex(new Uint8Array([255, 255, 255, 255]), 1, 1, false);
    this.emptyVao = gl.createVertexArray();
  }
  prog(vs, fs, uniforms) {
    const gl = this.gl, mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = { p };
    for (const n of uniforms.concat(['u_sun', 'u_sunCol', 'u_zenith', 'u_horizon', 'u_ground', 'u_ambSky', 'u_ambGround', 'u_cam', 'u_fogD', 'u_exposure', 'u_col'])) u[n] = gl.getUniformLocation(p, n);
    return u;
  }
  makeTex(data, w, h, srgb) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t;
  }
  texFromBitmap(bmp, srgb) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(this.anisoLevel, this.maxAniso));
    return t;
  }
  setAniso(level) { this.anisoLevel = level; const gl = this.gl; if (!this.aniso) return; for (const t of this.allTex || []) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(level, this.maxAniso)); } }
  medianColor(bmp) { // cor mediana (linear) da textura, em 32x32: e a cor "de fabrica" da pintura quando ela vem numa textura
    const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data, ch = [[], [], []]; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127) { ch[0].push(d[i]); ch[1].push(d[i + 1]); ch[2].push(d[i + 2]); }
    return ch.map((a) => { a.sort((x, y) => x - y); return Math.pow((a[a.length >> 1] || 0) / 255, 2.2); });
  }
  async loadTex(url, srgb, scale, info) {
    const r = await fetch(url); const b = await r.blob(); let bmp;
    const o = { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'none' };
    try {
      bmp = await createImageBitmap(b, o);
      if (scale && scale < 1) { const w = Math.max(64, Math.round(bmp.width * scale)), h = Math.max(64, Math.round(bmp.height * scale)); bmp.close && bmp.close(); bmp = await createImageBitmap(b, Object.assign({ resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' }, o)); }
    } catch (e) {
      bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(b); });
    }
    if (info) { try { info.med = this.medianColor(bmp); } catch (e) {} }
    const t = this.texFromBitmap(bmp, srgb); (this.allTex = this.allTex || []).push(t); return t;
  }
  makeVAO(vbo, ibo, pr) {
    const gl = this.gl, v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.UNSIGNED_SHORT, true, 8, pr.p);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, 4, pr.nr);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.UNSIGNED_SHORT, true, 4, pr.u);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.UNSIGNED_SHORT, true, 4, pr.u1 !== undefined ? pr.u1 : pr.u);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bindVertexArray(null); return v;
  }
  uploadBin(buf) { const gl = this.gl, b = gl.createBuffer(), i = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, buf, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, buf, gl.STATIC_DRAW); gl.bindVertexArray(null); return { v: b, i }; }
  prepPrim(vbo, pr) {
    pr.vao = this.makeVAO(vbo.v, vbo.i, pr); const bb = pr.bb;
    pr.cx = (bb[0] + bb[3]) / 2; pr.cy = (bb[1] + bb[4]) / 2; pr.cz = (bb[2] + bb[5]) / 2; pr.rad = 0.5 * Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]);
    pr.gl = pr.it === 2 ? this.gl.UNSIGNED_SHORT : this.gl.UNSIGNED_INT;
  }
  async loadCity(man, buf, texScale, onProg) {
    this.cityVbo = this.uploadBin(buf); const nT = man.mats.length * 2 + 0; let done = 0;
    for (const pr of man.prims) this.prepPrim(this.cityVbo, pr);
    // agrupa primitivas por material, ordem de desenho: opaco, máscara, blend
    man.groups = man.mats.map(() => []); man.skyPrims = []; for (const pr of man.prims) { if (pr.c === 'Sky') man.skyPrims.push(pr); else if (pr.c !== 'Wall') man.groups[pr.m].push(pr); }
    man.order = man.mats.map((m, i) => i).sort((a, b) => ({ opaque: 0, mask: 1, blend: 2 })[man.mats[a].mode] - ({ opaque: 0, mask: 1, blend: 2 })[man.mats[b].mode]);
    for (const m of man.mats) {
      m.glTex = await this.loadTex('assets/' + m.tex, true, texScale); if (m.ao) m.glAo = await this.loadTex('assets/' + m.ao, false, texScale); onProg && onProg(++done / man.mats.length);
    }
    this.city = man;
  }

  // ---- trafego de NPCs (assets/npc/npc.json): modelos simples (carroceria + rodas que giram em X), desenhados com o programa do carro ----
  async loadNpc(man, buf, texScale) {
    const vbo = this.uploadBin(buf); this.npc = man; const cache = {};
    for (const md of man.models) {
      for (const pr of md.body) this.prepPrim(vbo, pr);
      for (const w of md.wheels) for (const pr of w.prims) this.prepPrim(vbo, pr);
      for (const m of md.mats) if (m.tex) { if (!cache[m.tex]) cache[m.tex] = await this.loadTex('assets/' + m.tex, true, texScale); m.glTex = cache[m.tex]; }
    }
  }
  drawNpcs(list, blendPass) {
    if (!list || !list.length) return; const gl = this.gl;
    if (!blendPass && this.npcShadow !== false) { // sombra suave (mancha) sob cada NPC
      const q = this.progs.quad, cp0 = this.camPos; gl.useProgram(q.p); gl.uniformMatrix4fv(q.u_vp, false, this.vp); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2); gl.bindVertexArray(this.quadVao);
      for (const n of list) {
        const dx = n.M[12] - cp0[0], dz = n.M[14] - cp0[2]; if (dx * dx + dz * dz > 160 * 160 || !this.visible(n.M[12], n.M[13], n.M[14], n.r)) continue;
        gl.uniform3f(q.u_c, n.M[12], n.gy + 0.06, n.M[14]); gl.uniform3f(q.u_r, n.fx * 0 + n.rx, 0, n.rz); gl.uniform3f(q.u_f, n.fx, 0, n.fz); gl.uniform2f(q.u_s, n.model.width * 0.62, n.model.length * 0.6); gl.uniform1f(q.u_a, 0.42); gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    const p = this.progs.car; gl.useProgram(p.p); this.setEnv(p); gl.uniformMatrix4fv(p.u_vp, false, this.vp); gl.uniform1i(p.u_tex, 0);
    gl.uniform1f(p.u_lamp, 0); gl.uniform1f(p.u_coat, 0); gl.uniform4f(p.u_pref, 0, 0, 0, 0); gl.uniform1f(p.u_nzh, 0); gl.uniform1f(p.u_nzt, 0); gl.uniform3f(p.u_etint, 1, 1, 1);
    if (blendPass) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); } else { gl.disable(gl.BLEND); gl.depthMask(true); }
    const cp = this.camPos, lim = Math.min(this.drawDist, 420);
    for (const n of list) {
      const dx = n.M[12] - cp[0], dz = n.M[14] - cp[2]; if (dx * dx + dz * dz > lim * lim || !this.visible(n.M[12], n.M[13] + 0.8, n.M[14], n.r)) continue;
      const md = n.model, grp = (prims, M) => {
        gl.uniformMatrix4fv(p.u_model, false, M);
        for (const pr of prims) {
          const m = md.mats[pr.m]; if ((m.mode === 'blend') !== blendPass) continue;
          gl.uniform4f(p.u_color, m.color[0], m.color[1], m.color[2], m.color[3]); gl.uniform1f(p.u_metal, m.metal); gl.uniform1f(p.u_rough, m.rough); gl.uniform1f(p.u_atest, m.mode === 'mask' ? 0.5 : 0);
          gl.uniform1f(p.u_emis, n.brake && /tail|brake|rear|red/i.test(m.name) ? 0.9 : 0);
          if (m.glTex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.glTex); gl.uniform1f(p.u_hasTex, 1); } else gl.uniform1f(p.u_hasTex, 0);
          this.drawPrim(p, pr);
        }
      };
      grp(md.body, n.M); for (let i = 0; i < md.wheels.length; i++) grp(md.wheels[i].prims, n.W[i]);
    }
    gl.disable(gl.BLEND); gl.depthMask(true);
  }
  // ---- postes de luz e sinaleiras (assets/props.json): modelos instanciados, desenhados com o programa do carro ----
  async loadProps(man, buf, texScale) {
    this.props = man; const vbo = this.uploadBin(buf);
    for (const k of ['lamp', 'sig']) for (const pr of man[k].prims) this.prepPrim(vbo, pr);
    for (const m of man.mats) m.glTex = await this.loadTex('assets/' + m.tex, true, texScale);
    this.propM = new Float32Array(16); this.propM[5] = this.propM[15] = 1;
  }
  // estado do semáforo (0 vermelho, 1 amarelo, 2 verde): ciclo de 26 s por cruzamento, eixos opostos defasados
  sigState(j, axis, t) {
    const p = (t + j * 7.3 + axis * 13) % 26; return p < 10 ? 2 : (p < 12 ? 1 : 0);
  }
  drawProps() {
    const man = this.props; if (!man) return; const gl = this.gl, p = this.progs.car, cp = this.camPos, lim = Math.min(this.drawDist, 520);
    gl.useProgram(p.p); this.setEnv(p); gl.uniformMatrix4fv(p.u_vp, false, this.vp); gl.uniform1i(p.u_tex, 0); gl.uniform1f(p.u_lamp, 0); gl.uniform1f(p.u_coat, 0); gl.uniform1f(p.u_hasTex, 1); gl.uniform4f(p.u_pref, 0, 0, 0, 0); gl.uniform1f(p.u_atest, 0);
    gl.disable(gl.BLEND); gl.depthMask(true); const M = this.propM, T = this.time || 0;
    const run = (model, st) => {
      for (const pr of model.prims) {
        if (pr.lens >= 0) { const lit = pr.lens === st; if ((pr.on ? 1 : 0) !== (lit ? 1 : 0)) continue; }
        const m = man.mats[pr.m]; gl.uniform4f(p.u_color, 1, 1, 1, 1); gl.uniform1f(p.u_metal, m.metal); gl.uniform1f(p.u_rough, m.rough);
        gl.uniform1f(p.u_emis, pr.lens >= 0 ? (pr.on ? 0.55 : 0) : m.emis); gl.uniform3f(p.u_etint, 1, 1, 1);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.glTex); this.drawPrim(p, pr);
      }
    };
    const near = (x, y, z, r) => { const dx = x - cp[0], dz = z - cp[2]; return dx * dx + dz * dz < lim * lim && this.visible(x, y + 4, z, r); };
    for (const l of man.lamps) {
      if (!near(l[0], l[1], l[2], 8)) continue;
      M[0] = l[3]; M[2] = l[4]; M[8] = -l[4]; M[10] = l[3]; M[12] = l[0]; M[13] = l[1]; M[14] = l[2]; gl.uniformMatrix4fv(p.u_model, false, M); run(man.lamp, -1);
    }
    for (const s of man.sigs) {
      if (!near(s[0], s[1], s[2], 14)) continue;
      M[0] = s[4]; M[2] = -s[3]; M[8] = -s[3]; M[10] = -s[4]; M[12] = s[0]; /* modelo espelhado em X: poste no canto DIREITO de quem chega (mao direita), braco sobre a pista */ M[13] = s[1]; M[14] = s[2]; gl.uniformMatrix4fv(p.u_model, false, M); run(man.sig, this.sigState(s[5], s[6], T));
    }
  }

  // Descobre sozinho, pelos nomes dos materiais e pela posicao na carroceria, quais pecas sao luzes. Vale para QUALQUER carro novo.
  //  brake = lanterna traseira (acende ao frear) | head = farol (aceso sempre) | lamp = material com farol e lanterna juntos (separa por frente/traseira no shader)
  // Para mandar na mao, ponha no material do car.json "brake"/"head"/"lamp": true (ou "nolight": true), ou "lights": false no carro todo.
  classifyLights(man) {
    if (man.lightsDone) return; man.lightsDone = true; if (man.lights === false) return;
    const L = man.length || 4.49, use = {};
    for (const pr of man.body) { const u = use[pr.m] || (use[pr.m] = { z0: 1e9, z1: -1e9 }); u.z0 = Math.min(u.z0, pr.bb[2]); u.z1 = Math.max(u.z1, pr.bb[5]); }
    for (const pt of man.parts || []) for (const pr of pt.prims) { const u = use[pr.m] || (use[pr.m] = { z0: 1e9, z1: -1e9 }); u.z0 = Math.min(u.z0, pr.bb[2] + pt.pivot[2]); u.z1 = Math.max(u.z1, pr.bb[5] + pt.pivot[2]); }
    const man2 = man.lightsMap || {}; // opcional: "lightsMap": {"Material.004": "brake", "Material.002": "head"} para carros com materiais sem nome
    man.mats.forEach((m, mi) => {
      const u = use[mi]; if (!u || m.brake || m.head || m.lamp || m.nolight) return;
      const nm = (m.name || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
      if (man2[m.name]) { m[man2[m.name]] = true; return; }
      if (nm.indexOf('detailglassred') >= 0) { m.brake = true; return; }
      const cz = (u.z0 + u.z1) / 2, rear = cz < -0.25 * L, front = cz > 0.25 * L, c = m.color || [1, 1, 1, 1];
      const redTint = c[0] > 0.4 && c[1] < 0.12 && c[2] < 0.12 && c[3] < 1;
      if (/mirror|windshield|windscreen|reverse|backup|reflector|indicator|blink|signal|orange|amber|ambas|ambar|badge|plate/.test(nm)) return;
      if (/(tail|rear_?(light|lamp)|stop_?(light|lamp)|brake_?(light|lamp)|red_?(glass|light|lens)|(glass|light|lens)_?red)/.test(nm) || redTint) { if (rear || (!front && redTint)) m.brake = true; return; }
      if (/(^|_)brakes?(_|$)/.test(nm)) { if (cz < -0.38 * L) m.brake = true; return; } // pacotes "LOD_A_BRAKES_LEFT": no traseiro sao as lanternas
      if (/head_?(light|lamp)|headlamp|(^|_)hl(_|$)|fog_?(light|lamp)|front_?(light|lamp)/.test(nm)) { if (front) m.head = true; return; }
      if (/glass|(^|_)g$/.test(nm)) return;
      if (/(^|_)(lights?|lamps?|leds?)(_|$)|light[a-z]?_?(material|mat)(_|$|\d)|light_?bucket|light_?emissive|^emiss[a-z_]*light/.test(nm)) { if (rear) m.brake = true; else if (front) m.head = true; else m.lamp = true; }
    });
  }
  // Descobre sozinho quais materiais sao a PINTURA da carroceria (nunca roda, vidro, luz, pneu, interior, cromados). Vale para QUALQUER carro novo.
  // Para mandar na mao, ponha no carro em cars.json:  "paint": false  (sem troca de cor)
  //   "paint": { "mats": "REGEX" }  ou  { "mats": ["Nome1", "Nome2"] }  (um grupo de pintura)
  //   "paint": { "zones": [ { "name": "Carroceria", "mats": "REGEX" }, { "name": "Detalhes", "mats": "REGEX" } ] }  (carros de duas cores: uma cor por zona)
  //   "paint": { "exclude": "REGEX", "colors": [ { "name": "Azul Bugatti", "hex": "#1f3a93" } ] }  (tira pecas / cores oficiais do carro)
  classifyPaint(man, hint) {
    if (man.paintDone) return; man.paintDone = true; man.paintZones = [];
    const h = hint === undefined ? man.paint : hint; if (h === false) return;
    const mats = man.mats, bodyUse = {}, wheelUse = {}; let total = 0;
    for (const pr of man.body) { bodyUse[pr.m] = (bodyUse[pr.m] || 0) + pr.ni; total += pr.ni; }
    for (const pt of man.parts || []) for (const pr of pt.prims) { bodyUse[pr.m] = (bodyUse[pr.m] || 0) + pr.ni; total += pr.ni; }
    for (const k in man.wheels) for (const pr of man.wheels[k].prims) wheelUse[pr.m] = true; // material que tambem aparece na roda nunca e pintura
    const nm = (m) => (m.name || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase(); // 'body.001' vira 'body_001'
    const ok = (i) => bodyUse[i] && !wheelUse[i] && mats[i].mode !== 'blend' && !mats[i].brake && !mats[i].head && !mats[i].lamp;
    const BAD = /glass|window|windshield|lens|light|lamp|(^|_)led|brake|calip|rotor|disc|disk|tyre|tire|rubber|wheel|(^|_)rim|chrom|trim|interior|(^|_)int(_|$)|(^|_)cab(_|$)|seat|leather|carbon|cockpit|gauge|dash|steering|badge|logo|emblem|plate|grill|exhaust|engine|(^|_)motor|under|chassis|misc|wood|reflect|mirror$|(^|_)mirror_?(glass|surr)|metal|plastic|detail/;
    const want = (spec) => { if (Array.isArray(spec)) return (m) => spec.indexOf(m.name) >= 0; const re = new RegExp(spec, 'i'); return (m) => re.test(m.name || ''); };
    let defs = []; const slots = {};
    if (h && typeof h === 'object') {
      if (Array.isArray(h.zones)) defs = h.zones.map((z) => ({ name: z.name || 'Pintura', sel: want(z.mats || '$^'), ref: z.ref, idx: [] }));
      else if (h.mats) defs = [{ name: h.name || 'Pintura', sel: want(h.mats), ref: h.ref, idx: [] }];
    }
    // "ref" (opcional, '#rrggbb') = cor ORIGINAL dessa zona na textura. Carro de duas cores com os dois tons no mesmo material: duas zonas com o mesmo "mats" e um "ref" para cada.
    if (defs.length) { for (let i = 0; i < mats.length; i++) if (ok(i)) { const ds = defs.filter((z) => z.sel(mats[i])).slice(0, 2); if (ds.length) { ds.forEach((d) => d.idx.push(i)); slots[i] = ds; } } }
    else {
      const ex = h && h.exclude ? new RegExp(h.exclude, 'i') : null, all = mats.map((m, i) => i).filter((i) => ok(i) && !(ex && ex.test(mats[i].name || '')));
      let pick = all.filter((i) => /paint|lacquer|varnish|body_?colou?r|carroceria|pintura/.test(nm(mats[i])) && !/glass|light|wheel|rim|tire|tyre|brake|calip|plate|badge/.test(nm(mats[i])));
      if (!pick.length) pick = all.filter((i) => /(^|_)(ext|exterior|body|bodywork|shell)(_|$)/.test(nm(mats[i])) && !BAD.test(nm(mats[i])));
      if (!pick.length) { // sem nomes uteis: material com verniz (clearcoat) ou, senao, o maior material liso do corpo
        const c = all.filter((i) => !BAD.test(nm(mats[i])) && bodyUse[i] >= 0.08 * total); // so materiais grandes: peca pequena nunca vira "a pintura"
        let pool = c.filter((i) => mats[i].coat); if (!pool.length) pool = c.filter((i) => !mats[i].tex);
        if (!pool.length) pool = c.filter((i) => mats[i].mode !== 'mask'); // so texturas: o maior material (com bonus se for metalico), a troca so pega os pixels da cor da pintura
        const sc = (i) => bodyUse[i] * (mats[i].metal > 0.05 ? 1.5 : 1); pool.sort((a, b) => sc(b) - sc(a)); if (pool.length) pick = [pool[0]];
      }
      if (pick.length) { defs = [{ name: 'Pintura', idx: pick }]; pick.forEach((i) => { slots[i] = [defs[0]]; }); }
    }
    const lin = (hex, c) => { const n = parseInt(String(hex).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v, k) => Math.pow(v / 255, 2.2) * c[k]); };
    for (const d of defs) if (d.idx.length) { d.zi = man.paintZones.length; man.paintZones.push({ name: d.name, mats: d.idx, tint: null }); }
    for (const i in slots) {
      const m = mats[i], c = m.color, [d1, d2] = slots[i], base = [c[0], c[1], c[2]];
      m.pz = d1.zi; m.pref = d1.ref && /^#[0-9a-f]{6}$/i.test(d1.ref) ? lin(d1.ref, c) : base; m.pfix = !!(d1.ref && /^#[0-9a-f]{6}$/i.test(d1.ref));
      if (d2) { m.pz2 = d2.zi; m.pref2 = d2.ref && /^#[0-9a-f]{6}$/i.test(d2.ref) ? lin(d2.ref, c) : base; }
    }
  }
  // zi = zona de pintura (0 = a principal); hex = '#rrggbb' ou null para voltar a cor original
  setPaint(man, zi, hex) {
    const z = man && man.paintZones && man.paintZones[zi]; if (!z) return;
    if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) { z.tint = null; return; }
    const n = parseInt(hex.slice(1), 16); z.tint = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.pow(v / 255, 2.2));
  }
  // carrega um carro (geometria + texturas) sem trocar o carro em uso; base = pasta do carro, ex.: 'assets/cars/bmw-m3-gtr/'
  async loadCar(man, buf, texScale, base, paintHint) {
    const vbo = this.uploadBin(buf); man.vbo = vbo; this.classifyLights(man); this.classifyPaint(man, paintHint);
    for (const pr of man.body) this.prepPrim(vbo, pr);
    for (const pt of man.parts || []) { for (const pr of pt.prims) this.prepPrim(vbo, pr); for (const pr of pt.dam || []) this.prepPrim(vbo, pr); }
    for (const k in man.wheels) for (const pr of man.wheels[k].prims) this.prepPrim(vbo, pr);
    for (const m of man.mats) if (m.tex) {
      const info = m.pz !== undefined && !m.pfix ? {} : null; m.glTex = await this.loadTex((base || 'assets/') + m.tex, true, texScale, info);
      if (info && info.med) m.pref = [m.color[0] * info.med[0], m.color[1] * info.med[1], m.color[2] * info.med[2]]; // cor original da pintura = fator x cor mediana da textura
    }
    if (!this.car) this.car = man;
    return man;
  }
  setCar(man) { this.car = man; }
  resize(w, h) { this.canvas.width = w; this.canvas.height = h; this.gl.viewport(0, 0, w, h); this.aspect = w / h; }
  setEnv(p) {
    const gl = this.gl, e = this.env; gl.uniform3fv(p.u_sun, e.sun); gl.uniform3fv(p.u_sunCol, e.sunCol); gl.uniform3fv(p.u_zenith, e.zenith); gl.uniform3fv(p.u_horizon, e.horizon);
    gl.uniform3fv(p.u_ground, e.ground); gl.uniform3fv(p.u_ambSky, e.ambSky); gl.uniform3fv(p.u_ambGround, e.ambGround); gl.uniform3fv(p.u_cam, this.camPos);
    gl.uniform1f(p.u_fogD, 2.2 / this.drawDist); gl.uniform1f(p.u_exposure, e.exposure);
  }
  frustum() { // planos de Gribb-Hartmann a partir de vp
    const m = this.vp, P = this.planes; let k = 0;
    const set = (a, b, c, d) => { const l = Math.hypot(a, b, c) || 1; P[k++] = a / l; P[k++] = b / l; P[k++] = c / l; P[k++] = d / l; };
    set(m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]); set(m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]);
    set(m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]); set(m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]);
    set(m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]); set(m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]);
  }
  visible(cx, cy, cz, r) { const P = this.planes; for (let i = 0; i < 24; i += 4) if (P[i] * cx + P[i + 1] * cy + P[i + 2] * cz + P[i + 3] < -r) return false; return true; }
  drawPrim(p, pr) {
    const gl = this.gl, bb = pr.bb; gl.uniform3f(p.u_pmin, bb[0], bb[1], bb[2]); gl.uniform3f(p.u_psize, bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]);
    const u = pr.uvb, u1 = pr.uvb1 || u; gl.uniform4f(p.u_uvb0, u[0], u[1], u[2], u[3]); gl.uniform4f(p.u_uvb1, u1[0], u1[1], u1[2], u1[3]);
    gl.bindVertexArray(pr.vao); gl.drawElements(gl.TRIANGLES, pr.ni, pr.gl, pr.i); this.stats.calls++;
  }
  // frame: {cam:{pos,right,up,fwd,fov}, car:{...} , particles, time, shadow}
  render(F) {
    const gl = this.gl, cam = F.cam, e = this.env; this.time = F.time; this.stats.calls = 0; this.stats.prims = 0;
    // F.rect {x,y,w,h} (frações, y do topo) desenha só numa região (retrovisor); F.flipX espelha; F.studio {bg} = só o carro em fundo liso
    let aspect = this.aspect, rectOn = false;
    if (F.rect) { const CW = this.canvas.width, CH = this.canvas.height, rw = Math.max(2, Math.round(F.rect.w * CW)), rh = Math.max(2, Math.round(F.rect.h * CH)), rx = Math.round(F.rect.x * CW), ry = Math.round(CH - F.rect.y * CH - rh); gl.enable(gl.SCISSOR_TEST); gl.viewport(rx, ry, rw, rh); gl.scissor(rx, ry, rw, rh); aspect = rw / rh; rectOn = true; }
    this.camPos = cam.pos; M4.persp(this.proj, cam.fov, aspect, 0.35, 3600); if (F.flipX) this.proj[0] = -this.proj[0];
    M4.look(this.view, cam.pos[0], cam.pos[1], cam.pos[2], cam.fwd[0], cam.fwd[1], cam.fwd[2], cam.right[0], cam.right[1], cam.right[2], cam.up[0], cam.up[1], cam.up[2]);
    M4.mul(this.vp, this.proj, this.view); this.frustum();
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); if (F.studio) gl.clearColor(F.studio.bg, F.studio.bg, F.studio.bg, 1); else gl.clearColor(0.4, 0.55, 0.75, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // céu
    let s = this.progs.sky; if (!F.studio) { gl.useProgram(s.p); this.setEnv(s); gl.uniform3fv(s.u_right, cam.right); gl.uniform3fv(s.u_up, cam.up); gl.uniform3fv(s.u_fwd, cam.fwd);
    gl.uniform1f(s.u_tanH, Math.tan(cam.fov / 2)); gl.uniform1f(s.u_asp, aspect); gl.depthMask(false); gl.bindVertexArray(this.emptyVao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true); }
    // cidade / pista (a pista tem ceu proprio: malha que acompanha a camera)
    if (this.city && !F.studio) { this.drawTrackSky(); this.drawSea(); this.drawCity(false); }
    // sombra
    if (this.props && !F.studio) this.drawProps();
    if (F.car && !F.studio) this.drawShadow(F.car);
    // carro opaco
    if (F.car) this.drawCar(F.car, false);
    if (F.npcs && !F.studio) this.drawNpcs(F.npcs, false);
    // partículas
    if (F.particles && F.particles.n) this.drawParticles(F.particles);
    // blend
    if (this.city && !F.studio) this.drawCity(true);
    if (F.car) this.drawCar(F.car, true);
    if (F.npcs && !F.studio) this.drawNpcs(F.npcs, true);
    if (rectOn) { gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, this.canvas.width, this.canvas.height); }
  }
  // foto 2D do carro com fundo transparente: renderiza sobre fundo preto e sobre fundo branco e calcula o alfa pela diferença
  captureCar(car, o) {
    o = o || {}; const gl = this.gl, cv = this.canvas, oW = cv.width, oH = cv.height, W = 1280, H = 640, S = car.scale || 1;
    // vista LATERAL padrao (frente para a direita), lente quase telefoto: todos os carros ficam com o mesmo enquadramento
    const az = o.az == null ? -Math.PI / 2 : o.az, el = o.el == null ? 0.04 : o.el, dist = (o.dist || 19) * S, tgt = [0, 0.6 * S, 0];
    const pos = [tgt[0] + Math.sin(az) * Math.cos(el) * dist, tgt[1] + Math.sin(el) * dist, tgt[2] + Math.cos(az) * Math.cos(el) * dist];
    const f = normalize3([tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]]), r = normalize3([-f[2], 0, f[0]]), up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    cv.width = W; cv.height = H; this.aspect = W / H; gl.viewport(0, 0, W, H);
    const px = [new Uint8Array(W * H * 4), new Uint8Array(W * H * 4)], fr = Object.assign({}, car, { p: [0, car.hModel, 0] });
    for (let i = 0; i < 2; i++) { this.render({ cam: { pos, right: r, up, fwd: f, fov: o.fov || 0.3 }, time: 0, car: fr, studio: { bg: i } }); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px[i]); }
    cv.width = oW; cv.height = oH; this.aspect = oW / oH; gl.viewport(0, 0, oW, oH);
    const out = new Uint8ClampedArray(W * H * 4); let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4, j = (y * W + x) * 4, B = px[0], Wt = px[1];
      let a = 1 - ((Wt[i] - B[i]) + (Wt[i + 1] - B[i + 1]) + (Wt[i + 2] - B[i + 2])) / 765; if (a < 0) a = 0; if (a > 1) a = 1;
      if (a > 0.02) { out[j] = Math.min(255, B[i] / a); out[j + 1] = Math.min(255, B[i + 1] / a); out[j + 2] = Math.min(255, B[i + 2] / a); out[j + 3] = a * 255; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return null;
    const big = document.createElement('canvas'); big.width = W; big.height = H; big.getContext('2d').putImageData(new ImageData(out, W, H), 0, 0);
    const m = 8, sx = Math.max(0, x0 - m), sy = Math.max(0, y0 - m), sw = Math.min(W, x1 + m) - sx, sh = Math.min(H, y1 + m) - sy, ow = o.out || 560, oh = Math.round(ow * sh / sw);
    const c2 = document.createElement('canvas'); c2.width = ow; c2.height = oh; const g2 = c2.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(big, sx, sy, sw, sh, 0, 0, ow, oh);
    return c2.toDataURL('image/png');
  }

  drawSea() {
    const gl = this.gl, p = this.progs.sea, man = this.city, mt = man.mats.find((m) => m.name === 'sea'); if (!mt || !mt.glTex) return; const cp = this.camPos;
    gl.useProgram(p.p); this.setEnv(p); gl.uniformMatrix4fv(p.u_vp, false, this.vp); gl.uniform2f(p.u_c, cp[0], cp[2]); gl.uniform1f(p.u_r, Math.min(3400, this.drawDist * 1.5)); gl.uniform1f(p.u_y, -0.03);
    gl.uniform1f(p.u_time, this.time); gl.uniform1f(p.u_water, 1); gl.uniform1f(p.u_alphaTest, 0); gl.uniform1f(p.u_hasAo, 0); gl.uniform1f(p.u_aoStr, 0); gl.uniform1i(p.u_tex, 0); gl.uniform1i(p.u_ao, 1);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mt.glTex); gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
  drawTrackSky() {
    const man = this.city, sp = man && man.skyPrims; if (!sp || !sp.length) return; const gl = this.gl, p = this.progs.world, cp = this.camPos, K = 1600;
    gl.useProgram(p.p); this.setEnv(p); gl.uniform1f(p.u_fogD, 0); gl.uniformMatrix4fv(p.u_vp, false, this.vp);
    const m = this.skyM || (this.skyM = new Float32Array(16)); m[0] = m[5] = m[10] = K; m[15] = 1; m[12] = cp[0]; m[13] = cp[1]; m[14] = cp[2]; gl.uniformMatrix4fv(p.u_model, false, m);
    gl.uniform1f(p.u_time, this.time); gl.uniform1f(p.u_aoStr, 0); gl.uniform1f(p.u_hasAo, 0); gl.uniform1f(p.u_water, 0); gl.uniform1i(p.u_tex, 0); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
    for (const pr of sp) { const mt = man.mats[pr.m]; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mt.glTex); gl.uniform1f(p.u_alphaTest, mt.mode === 'mask' ? 0.5 : 0); this.drawPrim(p, pr); }
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
  }
  drawCity(blendPass) {
    const gl = this.gl, p = this.progs.world, man = this.city, cp = this.camPos, dd = this.drawDist; gl.useProgram(p.p); this.setEnv(p);
    gl.uniformMatrix4fv(p.u_vp, false, this.vp); gl.uniformMatrix4fv(p.u_model, false, this.ident); gl.uniform1f(p.u_time, this.time); gl.uniform1f(p.u_aoStr, this.opt.ao === false ? 0 : 0.9);
    gl.uniform1i(p.u_tex, 0); gl.uniform1i(p.u_ao, 1);
    for (const mi of man.order) {
      const m = man.mats[mi]; if ((m.mode === 'blend') !== blendPass) continue;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.glTex);
      const hasAo = m.glAo && this.opt.ao !== false; gl.uniform1f(p.u_hasAo, hasAo ? 1 : 0); if (hasAo) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, m.glAo); }
      gl.uniform1f(p.u_alphaTest, m.mode === 'mask' ? 0.5 : 0); gl.uniform1f(p.u_water, m.name === 'sea' || m.water ? 1 : 0);
      if (m.mode === 'blend') { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -1); } else { gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.POLYGON_OFFSET_FILL); }
      for (const pr of man.groups[mi]) {
        const dx = pr.cx - cp[0], dy = pr.cy - cp[1], dz = pr.cz - cp[2], d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d - pr.rad > dd) continue; if (!this.visible(pr.cx, pr.cy, pr.cz, pr.rad)) continue; this.stats.prims++;
        this.drawPrim(p, pr);
      }
    }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  carMats(c) { // matrizes do chassi e das rodas
    const A = this.tmpA, B = this.tmpB, Cm = this.tmpC; const chassis = M4.fromRT(new Float32Array(16), c.R, c.p);
    const body = M4.mul(new Float32Array(16), chassis, M4.trans(A, 0, -c.hModel, 0)); const wheels = []; const S = c.scale || 1; for (let k = 0; k < 12; k++) body[k] *= S;
    const names = ['FL', 'FR', 'RL', 'RR'];
    for (let i = 0; i < 4; i++) {
      const w = c.wheels[i], pv = this.car.wheels[names[i]].pivot;
      M4.mul(A, chassis, M4.trans(B, pv[0] * S, c.anchorY - w.d, pv[2] * S)); M4.mul(B, A, M4.rotY(Cm, w.steer ? c.steerA : 0));
      const m = new Float32Array(16); M4.mul(m, B, M4.rotX(Cm, w.spin)); for (let k = 0; k < 12; k++) m[k] *= S; wheels.push(m);
    }
    return { body, wheels };
  }

  // matriz de uma peca separavel (capo, porta, para-choque...) a partir da matriz do corpo + estado de dano
  partMatrix(body, part, st) {
    const pv = part.pivot, rot = M4.ident();
    let ax = 0, ay = 0;
    const open = st ? (st.open || 0) : 0;
    if (part.name === 'bonnet') ax = -open * 0.85;
    else if (part.name === 'boot') ax = open * 0.72;
    else if (part.name === 'door_lf' || part.name === 'door_lr') ay = -open * 0.95;
    else if (part.name === 'door_rf' || part.name === 'door_rr') ay = open * 0.95;
    if (st && st.tilt) ax += st.tilt;
    if (st && st.yaw) ay += st.yaw;
    const Rx = M4.rotX(new Float32Array(16), ax), Ry = M4.rotY(new Float32Array(16), ay);
    M4.mul(rot, Ry, Rx);
    const m = new Float32Array(16);
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++)
      m[c * 4 + r] = body[r] * rot[c * 4] + body[4 + r] * rot[c * 4 + 1] + body[8 + r] * rot[c * 4 + 2];
    const drop = st ? (st.drop || 0) : 0, fwd = st ? (st.fwd || 0) : 0;
    for (let r = 0; r < 3; r++)
      m[12 + r] = body[12 + r] + body[r] * pv[0] + body[4 + r] * (pv[1] - drop) + body[8 + r] * (pv[2] + fwd);
    m[15] = 1;
    return m;
  }
  drawCar(c, blendPass) {
    const gl = this.gl, p = this.progs.car, man = this.car; if (!man) return; gl.useProgram(p.p); this.setEnv(p); gl.uniformMatrix4fv(p.u_vp, false, this.vp); gl.uniform1i(p.u_tex, 0);
    const mm = this.carM || (this.carM = null); const mats = this.carMats(c);
    const LZ = man.lightZones || {}, zh = LZ.head || [], zt = LZ.tail || [], zhA = new Float32Array(12), ztA = new Float32Array(12);
    zh.slice(0, 3).forEach((z, i) => zhA.set(z, i * 4)); zt.slice(0, 3).forEach((z, i) => ztA.set(z, i * 4));
    const dmg = c.damage || null, zones = dmg && dmg.zones ? dmg.zones : [0, 0, 0, 0];
    gl.uniform3f(p.u_box, (man.width || 1.9) / 2, man.height || 1.45, (man.length || 4.49) / 2);
    const drawGroup = (prims, model, isBody, pivot, dmgK) => {
      gl.uniformMatrix4fv(p.u_model, false, model);
      gl.uniform3f(p.u_pivot, pivot ? pivot[0] : 0, pivot ? pivot[1] : 0, pivot ? pivot[2] : 0);
      const dk = dmgK == null ? 1 : dmgK;
      gl.uniform4f(p.u_dmg, zones[0] * dk, zones[1] * dk, zones[2] * dk, zones[3] * dk);
      // zonas de luz (so na carroceria): farol sempre aceso, lanterna fraca e forte ao frear
      const hasZ = isBody && (zh.length || zt.length);
      if (hasZ) { gl.uniform4fv(p['u_zh[0]'], zhA); gl.uniform4fv(p['u_zt[0]'], ztA); gl.uniform1f(p.u_zhE, 1.8); gl.uniform1f(p.u_ztE, c.brake > 0.1 ? 2.6 : 0.45); }
      for (const pr of prims) {
        const m = man.mats[pr.m]; if ((m.mode === 'blend') !== blendPass) continue;
        const zOn = hasZ && m.pz === undefined; // a zona de luz nunca acende a PINTURA, so lente/carcaca/cromado (assim um erro de posicao nao suja a carroceria)
        gl.uniform1f(p.u_nzh, zOn ? Math.min(3, zh.length) : 0); gl.uniform1f(p.u_nzt, zOn ? Math.min(3, zt.length) : 0);
        gl.uniform4f(p.u_color, m.color[0], m.color[1], m.color[2], m.color[3]); gl.uniform1f(p.u_metal, m.metal); gl.uniform1f(p.u_rough, m.rough); gl.uniform1f(p.u_coat, m.coat ? 1 : 0);
        const isB = m.brake || m.name.indexOf('detailglassred') >= 0, emis = isB ? (c.brake > 0.1 ? 1.15 : 0.16) : (m.head ? 0.85 : 0); gl.uniform1f(p.u_emis, emis); if (isB) gl.uniform3f(p.u_etint, 1, 0.2, 0.14); else if (m.head) gl.uniform3f(p.u_etint, 1, 0.96, 0.84); else gl.uniform3f(p.u_etint, 1, 1, 1);
        const z1 = m.pz !== undefined && man.paintZones ? man.paintZones[m.pz] : null, z2 = m.pz2 !== undefined && man.paintZones ? man.paintZones[m.pz2] : null;
        if ((z1 && z1.tint) || (z2 && z2.tint)) {
          const t1 = z1 && z1.tint, t2 = z2 && z2.tint;
          gl.uniform4f(p.u_paint, t1 ? t1[0] : 0, t1 ? t1[1] : 0, t1 ? t1[2] : 0, t1 ? 1 : 0); gl.uniform4f(p.u_pref, m.pref[0], m.pref[1], m.pref[2], 1);
          if (z2) { gl.uniform4f(p.u_paint2, t2 ? t2[0] : 0, t2 ? t2[1] : 0, t2 ? t2[2] : 0, t2 ? 1 : 0); gl.uniform4f(p.u_pref2, m.pref2[0], m.pref2[1], m.pref2[2], 1); } else gl.uniform4f(p.u_pref2, 0, 0, 0, 0);
        } else gl.uniform4f(p.u_pref, 0, 0, 0, 0);
        gl.uniform1f(p.u_atest, m.mode === 'mask' ? 0.5 : 0);
        gl.uniform1f(p.u_lamp, m.lamp ? 1 : 0); if (m.lamp) { gl.uniform1f(p.u_headE, 0.85); gl.uniform1f(p.u_tailE, c.brake > 0.1 ? 1.15 : 0.16); gl.uniform1f(p.u_len, man.length || 4.49); }
        if (m.glTex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.glTex); gl.uniform1f(p.u_hasTex, 1); } else gl.uniform1f(p.u_hasTex, 0);
        this.drawPrim(p, pr);
      }
    };
    if (blendPass) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); } else { gl.disable(gl.BLEND); gl.depthMask(true); }
    if (!c.hideBody) {
      drawGroup(man.body, mats.body, true);
      for (const part of man.parts || []) {
        const st = dmg && dmg.parts ? dmg.parts[part.name] : null;
        if (st && st.gone) continue;
        const prims = st && st.dam && part.dam && part.dam.length ? part.dam : part.prims;
        drawGroup(prims, this.partMatrix(mats.body, part, st), true, part.pivot, st && st.dam ? 0.35 : 1);
      }
      if (dmg && dmg.fallen) for (const f of dmg.fallen) {
        const part = (man.parts || []).find((x) => x.name === f.name);
        if (part) drawGroup(part.dam && part.dam.length ? part.dam : part.prims, f.M, false, part.pivot, 0);
      }
    }
    const names = ['FL', 'FR', 'RL', 'RR']; if (!c.hideBody) for (let i = 0; i < 4; i++) drawGroup(man.wheels[names[i]].prims, mats.wheels[i], false, null, 0);
    gl.disable(gl.BLEND); gl.depthMask(true);
  }
  // sombra projetada no chao (silhueta real do carro, na direcao do sol). stencil: cada pixel escurece uma vez so. 2 passadas com sol levemente deslocado = borda suave
  drawCarShadow(c) {
    const gl = this.gl, s = c.shadow, man = this.car, p = this.progs.shad; if (!s || !man || c.noShadow) return; const e = this.env; if (!e || !e.sun) return;
    let L = [-e.sun[0], -Math.min(e.sun[1], -0.0) , -e.sun[2]]; L = [-e.sun[0], -Math.max(e.sun[1], 0.42), -e.sun[2]]; const ln = Math.hypot(L[0], L[1], L[2]); L = [L[0] / ln, L[1] / ln, L[2] / ln];
    const n = s.n, mats = this.carMats(c), passes = this.opt.ao === false ? 1 : 2, alpha = (s.a || 0) * 0.78 / passes * (passes === 2 ? 1.25 : 1);
    gl.useProgram(p.p); gl.uniformMatrix4fv(p.u_vp, false, this.vp);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-3, -3); gl.enable(gl.STENCIL_TEST);
    const d0 = n[0] * s.c[0] + n[1] * s.c[1] + n[2] * s.c[2];
    for (let k = 0; k < passes; k++) {
      const j = passes === 1 ? 0 : (k ? 0.07 : -0.07), Lk = [L[0] + j, L[1], L[2] + j * 0.6], nl = n[0] * Lk[0] + n[1] * Lk[1] + n[2] * Lk[2]; if (nl > -0.05) continue;
      const m = new Float32Array(16); for (let i = 0; i < 3; i++) { for (let jx = 0; jx < 3; jx++) m[jx * 4 + i] = (i === jx ? 1 : 0) - Lk[i] * n[jx] / nl; m[12 + i] = Lk[i] * d0 / nl; } m[15] = 1;
      gl.uniformMatrix4fv(p.u_proj, false, m); gl.uniform1f(p.u_a, alpha);
      gl.clear(gl.STENCIL_BUFFER_BIT); gl.stencilFunc(gl.EQUAL, 0, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      const draw = (prims, model) => { gl.uniformMatrix4fv(p.u_model, false, model); for (const pr of prims) { const mt = man.mats[pr.m]; if (mt.mode === 'blend') continue; this.drawPrim(p, pr); } };
      if (!c.hideBodyShadow) { draw(man.body, mats.body); const dmgS = c.damage || null;
        for (const part of man.parts || []) { const st = dmgS && dmgS.parts ? dmgS.parts[part.name] : null; if (st && st.gone) continue;
          draw(st && st.dam && part.dam && part.dam.length ? part.dam : part.prims, this.partMatrix(mats.body, part, st)); } }
      const names = ['FL', 'FR', 'RL', 'RR']; for (let i = 0; i < 4; i++) draw(man.wheels[names[i]].prims, mats.wheels[i]);
    }
    gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  drawShadow(c) {
    if (!c.shadow) return; const gl = this.gl, p = this.progs.quad, s = c.shadow; this.drawCarShadow(c); gl.useProgram(p.p); gl.uniformMatrix4fv(p.u_vp, false, this.vp);
    gl.uniform3f(p.u_c, s.c[0] + s.n[0] * 0.05, s.c[1] + s.n[1] * 0.05, s.c[2] + s.n[2] * 0.05); gl.uniform3fv(p.u_r, s.r); gl.uniform3fv(p.u_f, s.f); gl.uniform2f(p.u_s, 1.2 * (c.scale || 1), 2.45 * (c.scale || 1)); gl.uniform1f(p.u_a, s.a * 0.6);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
    gl.bindVertexArray(this.quadVao); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  drawParticles(P) {
    const gl = this.gl, p = this.progs.part; gl.useProgram(p.p); gl.uniformMatrix4fv(p.u_vp, false, this.vp); gl.uniform1f(p.u_px, this.canvas.height * 0.5 / Math.tan(0.5 * (P.fov || 1))); gl.uniform3f(p.u_col, 0.78, 0.78, 0.8);
    gl.bindVertexArray(this.partVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.partB1); gl.bufferSubData(gl.ARRAY_BUFFER, 0, P.data, 0, P.n * 4);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.partB2); gl.bufferSubData(gl.ARRAY_BUFFER, 0, P.alpha, 0, P.n);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.drawArrays(gl.POINTS, 0, P.n); gl.disable(gl.BLEND); gl.depthMask(true);
  }
}
function normalize3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
