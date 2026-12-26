// ===================== JOGO: carga, HUD, câmera, laço principal =====================
(function () {
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const isTouch = (matchMedia && matchMedia('(pointer:coarse)').matches) || 'ontouchstart' in window;
  const cfg = { quality: 'auto', units: 'kmh', sound: true, camStyle: 'mlc', fx: 'on', mirror: 'on', shadows: 'on', traffic: 'on', trafficLvl: 'med', trans: 'auto', paint: {} };
  const KEY = 'horizon-club-unlimited'; // (migra as configurações do nome antigo, 'asfalto-livre')
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || localStorage.getItem('asfalto-livre') || '{}')); } catch (e) {}
  if (qs.get('q')) cfg.quality = qs.get('q');
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} };
  const QUAL = { low: { scale: 0.62, dist: 420, aniso: 1, tex: 0.5, ao: false, dpr: 1 }, med: { scale: 0.85, dist: 760, aniso: 4, tex: 1, ao: true, dpr: 1.5 }, high: { scale: 1, dist: 1250, aniso: 8, tex: 1, ao: true, dpr: 2 } };
  const canvas = $('c'); let R, world, veh, city, scenic = false, CARS = [], carBusy = false, mode = 'loading', hudOn = true, camMode = (cfg.camStyle === 'simple' ? 1 : 0), minimapImg = null;
  document.body.classList.toggle('touch', isTouch);
  Input.init(); if (isTouch) Input.bindTouch();
  Sound.on = cfg.sound;
  const toastEl = $('toast'); let toastT = 0; if (toastEl && toastEl.parentElement !== document.body) document.body.appendChild(toastEl); // toast visivel tambem nos menus
  function toast(msg, ms) { toastEl.textContent = msg; toastEl.classList.add('show'); toastT = (ms || 2200) / 1000; }
  function setProg(f, txt) { if (typeof Hub !== 'undefined') Hub.prep(f, txt); $('bar').style.transform = 'scaleX(' + Math.max(0.02, Math.min(1, f)) + ')'; if (txt) $('ptxt').textContent = txt; }
  async function fetchBuf(url, cb) {
    const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
    if (!r.body || !cb) return r.arrayBuffer();
    const rd = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; cb(got); }
    const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out.buffer;
  }
  const tick = () => new Promise((r) => setTimeout(r, 16));

  // ---------- qualidade / resolução dinâmica ----------
  let qName = 'med', dynScale = 1, ema = 16, lastAdj = 0, W = 0, H = 0;
  function pickQuality() { if (cfg.quality !== 'auto') return cfg.quality; return isTouch ? 'med' : 'high'; }
  function applyQuality() { const q = QUAL[qName = pickQuality()]; R.drawDist = q.dist; R.opt.ao = q.ao; R.setAniso(q.aniso); resize(); }
  function resize() {
    const q = QUAL[qName], dpr = Math.min(window.devicePixelRatio || 1, q.dpr), cw = canvas.clientWidth || innerWidth, ch = canvas.clientHeight || innerHeight;
    const s = q.scale * dynScale * dpr; W = Math.max(320, Math.round(cw * s)); H = Math.max(180, Math.round(ch * s)); R.resize(W, H);
  }
  addEventListener('resize', () => R && resize());

  // ---------- carros (assets/cars/cars.json) ----------
  const carBase = (c) => 'assets/cars/' + c.dir + '/';
  async function fetchCar(c, cb) { // baixa car.json + car.wasm de um carro
    const [man, buf] = await Promise.all([fetch(carBase(c) + 'car.json').then((r) => { if (!r.ok) throw new Error(c.dir + '/car.json ' + r.status); return r.json(); }), fetchBuf(carBase(c) + 'car.wasm', cb)]);
    return { man, buf };
  }
  // cria o veículo de um carro: geometria das rodas vem do próprio modelo; o resto vem de cars.json (params)
  function makeVehicle(c) {
    const man = c.man, S = c.scale || 1.2, FL = man.wheels.FL.pivot, RL = man.wheels.RL.pivot, FR = man.wheels.FR.pivot;
    const geo = { tx: (Math.abs(FL[0]) + Math.abs(FR[0])) / 2 * S, tz: (FL[2] - RL[2]) / 2 * S, wr: man.radius * S };
    const v = new Vehicle(world, { scale: S, roof: c.realH ? c.realH * 1.2 : 0, params: Object.assign(geo, c.params || {}) }); v.cyl = c.cyl || 6; v.carId = c.id; return v;
  }
  const trafficOn = () => typeof Traffic !== 'undefined' && Traffic.ok && cfg.traffic !== 'off' && !(city && city.track);
  const settle = (v) => { for (let i = 0; i < 180; i++) v.step(1 / 120, { throttle: 0, brake: 0, hb: 0, steer: 0 }); };
  // limites reais do mapa atual (city.bounds = [xmin,ymin,zmin,xmax,ymax,zmax]); os numeros fixos antigos
  // eram de outro mapa e o spawn de Miami (x=-572) caia "fora" -> respawn em loop zerando a velocidade
  const outOfMap = (x, z) => { const b = city && city.bounds; if (!b) return false; const m = 80; return x < b[0] - m || x > b[3] + m || z < b[2] - m || z > b[5] + m; };
  const backToStreet = () => { // volta para a ultima rua segura; se ela estiver fora do mapa, usa o spawn
    const s = veh.safe;
    if (!s || outOfMap(s.x, s.z)) { const sp = city.spawn; veh.place(sp.pos[0], sp.pos[1] + 0.8, sp.pos[2], sp.yaw); settle(veh); veh.safe = { x: veh.p[0], y: veh.p[1], z: veh.p[2], yaw: sp.yaw }; camYaw = sp.yaw; }
    else veh.respawn(true);
  };
  async function selectCar(id) {
    const c = CARS.find((x) => x.id === id); if (!c || carBusy || (veh && veh.carId === id)) return; carBusy = true; renderCars(id);
    try {
      if (!c.man) { const kk = await fetchCar(c); await R.loadCar(kk.man, kk.buf, QUAL[qName].tex, carBase(c), c.paint); c.man = kk.man; }
      const prev = veh, nv = makeVehicle(c), sp = city.spawn;
      if (prev) { nv.place(prev.p[0], prev.p[1] + 0.8, prev.p[2], prev.yaw); settle(nv); nv.safe = prev.safe || { x: nv.p[0], y: nv.p[1], z: nv.p[2], yaw: prev.yaw }; }
      else { nv.place(sp.pos[0], sp.pos[1] + 0.8, sp.pos[2], sp.yaw); settle(nv); nv.safe = { x: nv.p[0], y: nv.p[1], z: nv.p[2], yaw: sp.yaw }; }
      veh = nv; R.setCar(c.man); applyPaint(c); cfg.car = id; save(); Damage.reset(); if (typeof Garage !== 'undefined') { Garage.capture(R, veh, c); resize(); }
    } catch (e) { console.error(e); toast('Não consegui carregar ' + c.name, 3000); }
    carBusy = false; renderCars();
  }
  function renderCars(loadingId) { // desenha os cartões de seleção (menu inicial e menu de pausa)
    const t = $('tagline'); if (t) t.textContent = 'Mundo aberto · ' + CARS.length + (CARS.length === 1 ? ' carro' : ' carros');
    renderPaint();
    if (typeof Garage !== 'undefined') Garage.update({ cars: CARS, current: veh && veh.carId, loading: loadingId, busy: carBusy });
    for (const box of [$('cars-start'), $('cars-pause')]) {
      if (!box) continue; box.hidden = CARS.length < 2; box.innerHTML = '';
      for (const c of CARS) {
        const b = document.createElement('button'); b.className = 'car' + (veh && veh.carId === c.id ? ' on' : '') + (loadingId === c.id ? ' loading' : ''); b.dataset.id = c.id; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', veh && veh.carId === c.id ? 'true' : 'false');
        const cls = document.createElement('span'); cls.className = 'cls'; cls.textContent = [c.brand, c['class']].filter(Boolean).join(' · ');
        const nm = document.createElement('b'); nm.textContent = c.name; const sm = document.createElement('small');
        sm.textContent = loadingId === c.id ? 'Baixando ' + Math.round((c.bytes || 0) / 1048576 * 10) / 10 + ' MB…' : (c.specs || ''); b.append(cls, nm, sm); b.disabled = carBusy; box.appendChild(b);
      }
    }
  }
  for (const id of ['cars-start', 'cars-pause']) $(id).addEventListener('click', (e) => { const b = e.target.closest('button.car'); if (b) selectCar(b.dataset.id); });

  // ---------- pintura: troca so a cor da carroceria (rodas, vidros, luzes e interior nao mudam) ----------
  const PAINT_COLORS = [['Branco', '#f2f2f2'], ['Preto', '#0d0d10'], ['Cinza', '#6f757d'], ['Prata', '#c3c7cd'], ['Vermelho', '#c8102e'], ['Laranja', '#f26b1d'], ['Amarelo', '#f2c200'], ['Verde', '#1f7a3a'], ['Azul', '#1f4fd1'], ['Azul-claro', '#3aa7e0'], ['Roxo', '#6a2cc9'], ['Rosa', '#e8478f']];
  const paintOf = (id) => { const p = cfg.paint && cfg.paint[id]; return Array.isArray(p) ? p : []; };
  const curCar = () => veh && CARS.find((x) => x.id === veh.carId);
  function applyPaint(c) { if (!c || !c.man) return; (c.man.paintZones || []).forEach((z, i) => R.setPaint(c.man, i, paintOf(c.id)[i] || null)); }
  let paintT = 0;
  function setZoneColor(c, zi, hex, quiet) {
    const arr = paintOf(c.id).slice(); arr[zi] = hex || null; cfg.paint = cfg.paint || {};
    if (arr.every((v) => !v)) delete cfg.paint[c.id]; else cfg.paint[c.id] = Array.from(arr, (v) => v || null);
    save(); applyPaint(c); if (!quiet) renderPaint();
    clearTimeout(paintT); paintT = setTimeout(() => { if (veh && veh.carId === c.id && typeof Garage !== 'undefined') { try { Garage.capture(R, veh, c); resize(); } catch (e) {} } }, 700); // atualiza a foto do carro na garagem
  }
  function renderPaint() {
    const c = curCar(), zones = (c && c.man && c.man.paintZones) || [];
    for (const box of [$('paint-start'), $('paint-pause')]) {
      if (!box) continue; box.innerHTML = ''; box.hidden = !zones.length; if (!zones.length) continue;
      const cur = paintOf(c.id), presets = c.paint && c.paint.colors ? c.paint.colors.map((x) => [x.name, x.hex]) : PAINT_COLORS;
      const head = document.createElement('div'); head.className = 'ptitle'; head.textContent = 'Pintura · ' + c.name; box.appendChild(head);
      zones.forEach((z, zi) => {
        const row = document.createElement('div'); row.className = 'prow';
        if (zones.length > 1) { const lb = document.createElement('span'); lb.textContent = z.name; row.appendChild(lb); }
        const sw = document.createElement('div'); sw.className = 'swatches';
        const mk = (label, hex) => {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'sw' + (hex ? '' : ' orig') + ((cur[zi] || '').toLowerCase() === (hex || '').toLowerCase() ? ' on' : '');
          b.title = label; b.setAttribute('aria-label', label); if (hex) b.style.background = hex; b.dataset.zi = zi; b.dataset.hex = hex || ''; sw.appendChild(b);
        };
        mk('Original', null); for (const [n, h] of presets) mk(n, h);
        const inp = document.createElement('input'); inp.type = 'color'; inp.className = 'swcustom'; inp.value = cur[zi] || '#808080'; inp.title = 'Outra cor'; inp.setAttribute('aria-label', 'Outra cor'); inp.dataset.zi = zi; sw.appendChild(inp);
        row.appendChild(sw); box.appendChild(row);
      });
    }
  }
  for (const id of ['paint-start', 'paint-pause']) {
    const box = $(id); if (!box) continue;
    box.addEventListener('click', (e) => { const b = e.target.closest('button.sw'), c = curCar(); if (b && c) setZoneColor(c, +b.dataset.zi, b.dataset.hex || null); });
    box.addEventListener('input', (e) => { const i = e.target.closest('input.swcustom'), c = curCar(); if (i && c) setZoneColor(c, +i.dataset.zi, i.value, true); });
    box.addEventListener('change', (e) => { const i = e.target.closest('input.swcustom'), c = curCar(); if (i && c) { setZoneColor(c, +i.dataset.zi, i.value, true); renderPaint(); } });
  }

  // ---------- carga ----------
  async function boot() {
    try { R = new Renderer(canvas, { aa: !isTouch && pickQuality() === 'high', preserve: !!qs.get('shot') }); }
    catch (e) { console.error(e); $('ptxt').textContent = 'Seu navegador não suporta WebGL2. Tente Chrome, Edge, Firefox ou Safari recentes.'; $('bar').style.background = 'var(--hot)'; return; }
    const q0 = QUAL[pickQuality()]; setProg(0.02, 'Baixando mapa e carro…');
    if (typeof Preload !== 'undefined') await Preload.init();
    const reg = await fetch('assets/cars/cars.json').then((r) => r.json()); CARS = reg.cars || [];
    if (!CARS.length) throw new Error('assets/cars/cars.json está vazio');
    window.__savedCar = cfg.car; const dbg = qs.get('auto') || qs.get('at') || qs.get('shot'); // tela inicial: carro sorteado (o carro salvo volta ao entrar no hub)
    const first = (qs.get('car') && CARS.find((c) => c.id === qs.get('car'))) || (dbg ? (CARS.find((c) => c.id === cfg.car) || CARS[0]) : CARS[Math.floor(Math.random() * CARS.length)]);
    if (typeof Preload !== 'undefined' && typeof Hub !== 'undefined') await Preload.run((s) => Hub.dl(s), first.dir); // baixa TODOS os arquivos (fica salvo no navegador)
    let gotC = 0, gotK = 0; const upd = () => setProg(0.04 + 0.5 * Math.min(1, (gotC + gotK) / (6.93e6 + (first.bytes || 4e6))), 'Baixando mapa e carro…');
    const [cm, cb, kk] = await Promise.all([
      fetch('assets/city.json').then((r) => r.json()), fetchBuf('assets/city.wasm', (g) => { gotC = g; upd(); }),
      fetchCar(first, (g) => { gotK = g; upd(); }),
    ]);
    city = cm; setProg(0.56, 'Carregando texturas…'); await tick();
    await R.loadCar(kk.man, kk.buf, q0.tex, carBase(first), first.paint); first.man = kk.man; setProg(0.66); await R.loadCity(cm, cb, q0.tex, (f) => setProg(0.66 + 0.2 * f));
    try { const [pm, pb] = await Promise.all([fetch('assets/props.json').then((r) => r.json()), fetchBuf('assets/props.wasm')]); await R.loadProps(pm, pb, q0.tex); window.__props = pm; } catch (e) { console.warn('props indisponíveis', e); R.props = null; }
    try { if (typeof Traffic !== 'undefined') { const jf = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }); const [tj, nm, nb] = await Promise.all([jf('assets/traffic.json'), jf('assets/npc/npc.json'), fetchBuf('assets/npc/npc.wasm')]); await Traffic.init(R, tj, window.__props, nm, nb, q0.tex); } } catch (e) { console.warn('trafego indisponivel', e); window.__trafficErr = String(e && e.message || e); }
    setProg(0.88, 'Construindo colisão do mapa…'); await tick();
    const col = buildCollision(cm, cb, window.__props); world = new World(col.V, col.surf, 16); if (typeof Traffic !== 'undefined') Traffic.world = world;
    cityPack = { man: cm, buf: cb, props: R.props }; R.env0 = Object.assign({}, R.env); fetch('assets/tracks/index.json').then((r) => r.json()).then((j) => { window.__tracks = j.tracks; }).catch(() => { window.__tracks = []; });
    const sp = cm.spawn; veh = makeVehicle(first); const sc0 = (!dbg && typeof Hub !== 'undefined') ? Hub.SCENE : null;
    if (sc0) { veh.place(sc0.x, sc0.y + 0.8, sc0.z, sc0.yaw); } else veh.place(sp.pos[0], sp.pos[1] + 0.8, sp.pos[2], sp.yaw); settle(veh);
    veh.safe = { x: veh.p[0], y: veh.p[1], z: veh.p[2], yaw: sp.yaw }; cfg.car = first.id; applyPaint(first); renderCars(); if (typeof Garage !== 'undefined') Garage.capture(R, veh, first);
    minimapImg = new Image(); minimapImg.src = 'assets/' + cm.minimap.img;
    camYaw = sp.yaw; camPos = [veh.p[0] - Math.sin(sp.yaw) * 6, veh.p[1] + 2, veh.p[2] - Math.cos(sp.yaw) * 6]; camTgt = veh.p.slice(); scenic = !!sc0; if (typeof Hub !== 'undefined') Hub.sceneOn = scenic;
    applyQuality(); setProg(1, 'Pronto');
    mode = 'menu'; $('start').disabled = false; $('start').textContent = isTouch ? 'Toque para começar' : 'Começar a dirigir'; $('ptxt').textContent = 'Mapa com ' + ((col.V.length / 9 / 1000) | 0) + ' mil triângulos de colisão';
    last = performance.now(); requestAnimationFrame(frame); if (typeof Hub !== 'undefined') { Hub.ready(); if (window.__trafficErr && typeof Traffic !== 'undefined') console.warn('Tráfego não carregou:', window.__trafficErr); }
    if (qs.get('at')) { const a = qs.get('at').split(',').map(Number); veh.place(a[0], a[1] + 1, a[2], a[3] || 0); settle(veh); camYaw = a[3] || 0; camPos = [a[0] - Math.sin(camYaw) * 6, a[1] + 3, a[2] - Math.cos(camYaw) * 6]; } // depuração: ?at=x,y,z,yaw
    if (qs.get('auto')) startGame();
  }

  // ---------- câmera ----------
  let blurK = 0, camYaw = 0, camPos = [0, 0, 0], camTgt = [0, 0, 0], orbitYaw = 0, orbitPitch = 0, shake = 0, fovCur = 1.05, menuAng = 0;
  const CAMS = [{ n: 'Midnight Club', mlc: true, fov: 1.0 }, { n: 'Simples', d: 6.4, h: 2.1, fov: 1.0 }, { n: 'Perto', d: 4.4, h: 1.35, fov: 1.05 }, { n: 'Motorista', drv: true, d: 0, h: 0, fov: 1.12 }];
  const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; };
  let lastCam = -1;
  const camOut = { pos: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, -1], fov: 1 };
  function nrm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function updateCamera(dt) {
    const c = CAMS[camMode], p = veh.p, sp = Math.hypot(veh.v[0], veh.v[2]), cs = veh.P.scale;
    const fovT = c.fov + Math.min(0.2, sp / 90 * 0.2); fovCur += (fovT - fovCur) * Math.min(1, 3 * dt);
    let pos, f = [0, 0, -1], up = [0, 1, 0];
    if (mode === 'menu' && scenic && typeof Hub !== 'undefined') { const o = Hub.cam(dt, veh); pos = o.pos; f = o.f; fovCur = o.fov; }
    else if (mode === 'menu') {
      menuAng += dt * 0.25; const d = 7.2 * cs, tg = [p[0], p[1] + 0.6 * cs, p[2]];
      pos = [tg[0] + Math.sin(menuAng) * d, tg[1] + 1.9 * cs, tg[2] + Math.cos(menuAng) * d]; f = nrm([tg[0] - pos[0], tg[1] - pos[1], tg[2] - pos[2]]);
    } else if (c.mlc) {
      if (lastCam !== camMode) { CamMLC.reset(); }
      const o = CamMLC.update(dt, veh, world, orbitYaw); pos = o.pos; f = o.f; up = o.up; fovCur = o.fov; blurK = o.blur;
    } else if (c.drv) {
      const Rm = veh.R, lx = 0.34 * cs, ly = 0.62 * cs, lz = 0.1 * cs;
      pos = [p[0] + Rm[0] * lx + Rm[1] * ly + Rm[2] * lz, p[1] + Rm[3] * lx + Rm[4] * ly + Rm[5] * lz, p[2] + Rm[6] * lx + Rm[7] * ly + Rm[8] * lz];
      f = [Rm[2], Rm[5], Rm[8]]; up = nrm([Rm[1] * 0.6, Rm[4] * 0.6 + 0.4, Rm[7] * 0.6]);
      if (orbitYaw) { const cy = Math.cos(orbitYaw), sy = Math.sin(orbitYaw); f = nrm([f[0] * cy + f[2] * sy, f[1], -f[0] * sy + f[2] * cy]); }
      camYaw = Math.atan2(f[0], f[2]);
    } else {
      const yaw = veh.yaw; let hd = yaw;
      if (sp > 5 && veh.fwdSpeed > 0) { const vh = Math.atan2(veh.v[0], veh.v[2]); hd = yaw + angDiff(vh, yaw) * clamp((sp - 5) / 16, 0, 0.55); }
      camYaw += angDiff(hd, camYaw) * (1 - Math.exp(-dt * (veh.drifting ? 2.2 : 3.6)));
      camTgt[0] += (p[0] - camTgt[0]) * (1 - Math.exp(-dt * 24)); camTgt[1] += (p[1] + 1.0 * cs - camTgt[1]) * (1 - Math.exp(-dt * 12)); camTgt[2] += (p[2] - camTgt[2]) * (1 - Math.exp(-dt * 24));
      const ya = camYaw + orbitYaw, dist = c.d * cs + Math.min(2.2, sp * 0.03), hh = c.h * cs + Math.min(0.5, sp * 0.004), tg = camTgt;
      const des = [tg[0] - Math.sin(ya) * dist, tg[1] + hh, tg[2] - Math.cos(ya) * dist];
      const dx = des[0] - tg[0], dy = des[1] - tg[1], dz = des[2] - tg[2], L = Math.hypot(dx, dy, dz);
      if (world.raycast(tg[0], tg[1], tg[2], dx / L, dy / L, dz / L, L + 0.4, -2)) { const t = Math.max(1.0, world.hit.t - 0.45); des[0] = tg[0] + dx / L * t; des[1] = tg[1] + dy / L * t + 0.1; des[2] = tg[2] + dz / L * t; }
      if (world.raycast(des[0], des[1] + 1.2, des[2], 0, -1, 0, 1.9, 0.2)) des[1] = Math.max(des[1], des[1] + 1.2 - world.hit.t + 0.55);
      const k = 1 - Math.exp(-dt * 16); camPos[0] += (des[0] - camPos[0]) * k; camPos[1] += (des[1] - camPos[1]) * (1 - Math.exp(-dt * 9)); camPos[2] += (des[2] - camPos[2]) * k;
      pos = camPos.slice(); f = nrm([tg[0] - pos[0], tg[1] - 0.3 - pos[1], tg[2] - pos[2]]);
    }
    if (mode !== 'menu' && pos[1] < 1.3) { // a camera nunca desce para dentro da agua: sobre o mar, fica pelo menos 1,1 m acima da superficie
      const over = !world.raycast(pos[0], pos[1] + 0.5, pos[2], 0, -1, 0, 80, 0.3) || (pos[1] + 0.5 - world.hit.t) < 0.2; if (over) pos[1] = Math.max(pos[1], 1.1);
    }
    if (shake > 0.001) { pos[0] += (Math.random() - 0.5) * shake * 0.25; pos[1] += (Math.random() - 0.5) * shake * 0.25; pos[2] += (Math.random() - 0.5) * shake * 0.25; shake *= Math.exp(-dt * 6); }
    const r = nrm(cross(f, up)); up = cross(r, f);
    camOut.pos = pos; camOut.fwd = f; camOut.right = r; camOut.up = up; camOut.fov = fovCur;
    lastCam = camMode;
  }

  // ---------- partículas ----------
  const NP = 380, P = { n: 0, data: new Float32Array(NP * 4), alpha: new Float32Array(NP), fov: 1 };
  const pp = new Float32Array(NP * 9); let pn = 0, emitAcc = 0;
  function emit(x, y, z, vx, vy, vz, size, life) { if (pn >= NP) return; const o = pn++ * 9; pp[o] = x; pp[o + 1] = y; pp[o + 2] = z; pp[o + 3] = vx; pp[o + 4] = vy; pp[o + 5] = vz; pp[o + 6] = life; pp[o + 7] = life; pp[o + 8] = size; }
  function updateParticles(dt) {
    if (mode === 'play' && QUAL[qName].scale > 0.5) {
      for (const w of veh.wheels) {
        if (w.py < getWaterY() + 0.3 && veh.speed > 3) { emitAcc += Math.min(1, veh.speed / 18) * 40 * dt; const n2 = emitAcc | 0; emitAcc -= n2; for (let i = 0; i < n2; i++) emit(w.px + (Math.random() - .5) * .5, getWaterY() + 0.05, w.pz + (Math.random() - .5) * .5, veh.v[0] * 0.15 + (Math.random() - .5) * 2.2, 1.6 + Math.random() * 2.2, veh.v[2] * 0.15 + (Math.random() - .5) * 2.2, 0.5, 0.8); continue; }
        if (!w.ground) continue; const dust = w.surf === 2 || w.surf === 3, rate = dust ? Math.min(1, veh.speed / 14) * 22 : w.skid * 70;
        if (rate < 2) continue; emitAcc += rate * dt; const n = emitAcc | 0; emitAcc -= n;
        for (let i = 0; i < n; i++) emit(w.px + (Math.random() - .5) * .3, w.py + 0.1, w.pz + (Math.random() - .5) * .3, veh.v[0] * 0.25 + (Math.random() - .5) * 1.2, 0.7 + Math.random() * 1.2, veh.v[2] * 0.25 + (Math.random() - .5) * 1.2, dust ? 0.9 : 0.7, dust ? 0.9 : 1.2);
      }
    }
    for (let i = 0; i < pn;) {
      const o = i * 9; pp[o + 6] -= dt; if (pp[o + 6] <= 0) { pn--; if (i < pn) pp.copyWithin(o, pn * 9, pn * 9 + 9); continue; }
      const dk = Math.exp(-1.6 * dt); pp[o + 3] *= dk; pp[o + 4] = pp[o + 4] * dk + 0.5 * dt; pp[o + 5] *= dk; pp[o] += pp[o + 3] * dt; pp[o + 1] += pp[o + 4] * dt; pp[o + 2] += pp[o + 5] * dt; pp[o + 8] += dt * 1.6; i++;
    }
    for (let i = 0; i < pn; i++) { const o = i * 9, t = pp[o + 6] / pp[o + 7]; P.data[i * 4] = pp[o]; P.data[i * 4 + 1] = pp[o + 1]; P.data[i * 4 + 2] = pp[o + 2]; P.data[i * 4 + 3] = pp[o + 8]; P.alpha[i] = Math.min(1, t * 1.6) * 0.38; }
    P.n = pn; P.fov = fovCur;
  }


  // ---------- dano do carro (amassado por zona + pecas separaveis; ver LEIA-ME-DANO.md) ----------
  // zones: [frente, traseira, esquerda, direita] 0..1. parts: estado por peca do modelo
  // (bonnet/boot/door_*/bump_*/wing_*/windscreen) quando o carro tem pecas separaveis.
  const Damage = {
    zones: [0, 0, 0, 0], parts: {}, fallen: [],
    reset() { this.zones = [0, 0, 0, 0]; this.parts = {}; this.fallen = []; this.syncHud(); },
    total() { return Math.max(...this.zones); },
    part(name) { return this.parts[name] || (this.parts[name] = { open: 0, dam: false, gone: false, drop: 0, tilt: 0, fwd: 0 }); },
    hasPart(name) { const c = curCar(); return !!(c && c.man && (c.man.parts || []).some((x) => x.name === name)); },
    apply(info) {
      if (!info || info.v < 2.2) return; // toquinho leve nao amassa
      const R = veh.R, S = veh.P.scale;
      const lnx = R[0] * info.nx + R[3] * info.ny + R[6] * info.nz;
      const lny = R[1] * info.nx + R[4] * info.ny + R[7] * info.nz;
      const lnz = R[2] * info.nx + R[5] * info.ny + R[8] * info.nz;
      const halfL = 2.245 * S, halfW = 0.95 * S;
      const scores = [
        -lnz + Math.max(0, info.lz / halfL) * 0.7,          // frente
        lnz + Math.max(0, -info.lz / halfL) * 0.7,          // traseira
        -lnx + Math.max(0, info.lx / halfW) * 0.7,          // esquerda (+x)
        lnx + Math.max(0, -info.lx / halfW) * 0.7,          // direita
      ];
      let zi = 0; for (let i = 1; i < 4; i++) if (scores[i] > scores[zi]) zi = i;
      const sev = clamp((info.v - 2.2) / 13, 0, 1);
      const inc = 0.05 + 0.52 * Math.pow(sev, 1.25);
      if (lny < -0.55) { // caiu de teto: amassa tudo um pouco e trinca o para-brisa
        for (let i = 0; i < 4; i++) this.zones[i] = Math.min(1, this.zones[i] + inc * 0.45);
        if (this.hasPart('windscreen')) this.part('windscreen').dam = true;
      } else {
        this.zones[zi] = Math.min(1, this.zones[zi] + inc);
        for (let i = 0; i < 4; i++) if (i !== zi && scores[i] > 0.55) this.zones[i] = Math.min(1, this.zones[i] + inc * 0.3);
      }
      this.updateParts(info);
      this.syncHud();
    },
    updateParts(info) {
      const [f, r, l, rt] = this.zones;
      const set = (name, fn) => { if (this.hasPart(name)) fn(this.part(name)); };
      set('bonnet', (p) => { p.dam = p.dam || f > 0.5; p.open = Math.max(p.open, clamp((f - 0.38) * 1.5, 0, 1)); });
      set('boot', (p) => { p.dam = p.dam || r > 0.5; p.open = Math.max(p.open, clamp((r - 0.45) * 1.3, 0, 1)); });
      set('windscreen', (p) => { p.dam = p.dam || f > 0.72 || l > 0.85 || rt > 0.85; });
      set('door_lf', (p) => { p.dam = p.dam || l > 0.35; p.open = Math.max(p.open, clamp((l - 0.62) * 1.1, 0, 0.55)); });
      set('door_rf', (p) => { p.dam = p.dam || rt > 0.35; p.open = Math.max(p.open, clamp((rt - 0.62) * 1.1, 0, 0.55)); });
      set('door_lr', (p) => { p.dam = p.dam || l > 0.45; });
      set('door_rr', (p) => { p.dam = p.dam || rt > 0.45; });
      set('wing_lf', (p) => { p.dam = p.dam || l > 0.3 || f > 0.55; });
      set('wing_rf', (p) => { p.dam = p.dam || rt > 0.3 || f > 0.55; });
      const bumper = (name, z, dir) => set(name, (p) => {
        if (p.gone) return;
        p.dam = p.dam || z > 0.28;
        if (z > 0.55) { p.drop = Math.min(0.16, (z - 0.55) * 0.4); p.tilt = dir * Math.min(0.22, (z - 0.55) * 0.6); p.fwd = dir * Math.min(0.10, (z - 0.55) * 0.3); }
        if ((info && info.v > 12.5 && z > 0.62) || z >= 0.97) this.dropPart(name, info);
      });
      bumper('bump_front', f, 1); bumper('bump_rear', r, -1);
    },
    dropPart(name, info) {
      const c = curCar(), part = c && c.man && (c.man.parts || []).find((x) => x.name === name);
      const st = this.part(name); if (!part || st.gone) return;
      st.gone = true;
      const S = veh.P.scale, R = veh.R, pv = part.pivot;
      const q = [pv[0] * S, pv[1] * S - veh.P.hCom, pv[2] * S];
      const pos = [veh.p[0] + R[0] * q[0] + R[1] * q[1] + R[2] * q[2],
                   veh.p[1] + R[3] * q[0] + R[4] * q[1] + R[5] * q[2],
                   veh.p[2] + R[6] * q[0] + R[7] * q[1] + R[8] * q[2]];
      const n = info ? [info.nx, info.ny, info.nz] : [0, 0, 0];
      this.fallen.push({ name, pos, vel: [veh.v[0] * 0.55 + n[0] * 2.2, 1.6, veh.v[2] * 0.55 + n[2] * 2.2],
        quat: veh.q.slice(), angVel: [(Math.random() - 0.5) * 7, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 7],
        scale: S, age: 0, rest: false, M: new Float32Array(16) });
      if (this.fallen.length > 4) this.fallen.shift();
      toast(name === 'bump_front' ? 'O para-choque dianteiro caiu!' : 'O para-choque traseiro caiu!', 1800);
    },
    step(dt) {
      for (let i = this.fallen.length - 1; i >= 0; i--) {
        const f = this.fallen[i]; f.age += dt;
        if (f.age > 50) { this.fallen.splice(i, 1); continue; }
        if (!f.rest) {
          f.vel[1] -= 9.81 * dt;
          f.pos[0] += f.vel[0] * dt; f.pos[1] += f.vel[1] * dt; f.pos[2] += f.vel[2] * dt;
          const [x, y, z, w] = f.quat, [ax, ay, az] = f.angVel;
          f.quat = [x + 0.5 * dt * (ax * w + ay * z - az * y), y + 0.5 * dt * (ay * w + az * x - ax * z),
                    z + 0.5 * dt * (az * w + ax * y - ay * x), w + 0.5 * dt * (-ax * x - ay * y - az * z)];
          const ql = Math.hypot(...f.quat) || 1; f.quat = f.quat.map((v) => v / ql);
          let gy = -1e5;
          if (world && world.raycast(f.pos[0], f.pos[1] + 1.5, f.pos[2], 0, -1, 0, 60, 0.2)) gy = f.pos[1] + 1.5 - world.hit.t;
          if (f.pos[1] < gy + 0.16) {
            f.pos[1] = gy + 0.16;
            if (Math.abs(f.vel[1]) > 1.6) { f.vel[1] = -f.vel[1] * 0.32; f.vel[0] *= 0.6; f.vel[2] *= 0.6; f.angVel = f.angVel.map((v) => v * 0.45); }
            else { f.rest = true; f.vel = [0, 0, 0]; }
          }
        }
        const [x, y, z, w] = f.quat, S = f.scale, M = f.M;
        M[0] = (1 - 2 * (y * y + z * z)) * S; M[1] = 2 * (x * y + z * w) * S; M[2] = 2 * (x * z - y * w) * S; M[3] = 0;
        M[4] = 2 * (x * y - z * w) * S; M[5] = (1 - 2 * (x * x + z * z)) * S; M[6] = 2 * (y * z + x * w) * S; M[7] = 0;
        M[8] = 2 * (x * z + y * w) * S; M[9] = 2 * (y * z - x * w) * S; M[10] = (1 - 2 * (x * x + y * y)) * S; M[11] = 0;
        M[12] = f.pos[0]; M[13] = f.pos[1]; M[14] = f.pos[2]; M[15] = 1;
      }
      // fumaca do motor com a frente muito amassada
      if (mode === 'play' && this.zones[0] > 0.62 && Math.random() < dt * 22) {
        const R = veh.R, S = veh.P.scale, q = [0, 0.55 * S - veh.P.hCom, 1.75 * S];
        emit(veh.p[0] + R[0] * q[0] + R[1] * q[1] + R[2] * q[2], veh.p[1] + R[3] * q[0] + R[4] * q[1] + R[5] * q[2],
             veh.p[2] + R[6] * q[0] + R[7] * q[1] + R[8] * q[2],
             veh.v[0] * 0.3 + (Math.random() - 0.5), 1.8 + Math.random(), veh.v[2] * 0.3 + (Math.random() - 0.5), 0.55, 1.5);
      }
    },
    syncHud() {
      const el = document.getElementById('dmg');
      if (!el) return;
      const t = this.total();
      el.hidden = t < 0.04;
      if (el.hidden) return;
      const names = ['frente', 'traseira', 'esquerda', 'direita'];
      el.innerHTML = '<b>DANO</b>' + this.zones.map((z, i) =>
        '<span title="' + names[i] + '"><i style="width:' + Math.round(z * 100) + '%"></i></span>').join('') +
        '<small>V repara</small>';
    },
    repair(say) {
      const had = this.total() > 0.04 || this.fallen.length;
      this.reset();
      if (say !== false) toast(had ? 'Carro reparado' : 'O carro já está inteiro', 1600);
      return had;
    },
  };

  // ---------- HUD ----------
  const mm = $('mm'), mctx = mm.getContext('2d');
  // destino marcado no mapa grande (aparece no minimapa); { x, z } em metros do jogo, ou null
  let waypoint = null, mapOpen = false, mapFrom = 'play';
  let mmSpan = 420, mmPrev = null, mmZoom = 1; // zoom manual do radar (tecla Z): 0.55 perto, 1 normal, 1.7 longe
  function drawMinimap() {
    const dpr = Math.min(3, window.devicePixelRatio || 1), css = mm.clientWidth || 170, px = Math.round(css * dpr); if (mm.width !== px) mm.width = mm.height = px;
    const s = px / 2, u = dpr; mctx.setTransform(1, 0, 0, 1, 0, 0); mctx.clearRect(0, 0, px, px); mctx.fillStyle = '#0e2c4c'; mctx.fillRect(0, 0, px, px);
    // o mapa afasta com a velocidade (suave, sem pulos) e gira com o carro (frente para cima)
    const spdK = Math.hypot(veh.v[0], veh.v[2]) * 3.6, spanT = ((city && city.track ? 230 : 330) + Math.min(city && city.track ? 220 : 320, spdK * 1.35)) * mmZoom; mmSpan += (spanT - mmSpan) * 0.08;
    const kpm = px / mmSpan, rot = veh.yaw - Math.PI, cR = Math.cos(rot), sR = Math.sin(rot);
    const toM = (x, z) => { const dx = (x - veh.p[0]) * kpm, dz = (z - veh.p[2]) * kpm; return [dx * cR - dz * sR, dx * sR + dz * cR]; };
    if (minimapImg && minimapImg.complete && city) {
      const mi = city.minimap, res = mi.res, ox = mi.ox !== undefined ? mi.ox : city.bounds[0], oz = mi.oz !== undefined ? mi.oz : city.bounds[2], mx = (veh.p[0] - ox) / res, my = (veh.p[2] - oz) / res, scale = kpm * res;
      mctx.save(); mctx.imageSmoothingEnabled = true; mctx.imageSmoothingQuality = 'high'; mctx.translate(s, s); mctx.rotate(rot); mctx.scale(scale, scale); mctx.translate(-mx, -my);
      const half = (s / scale) * 1.45, sx0 = Math.max(0, mx - half), sy0 = Math.max(0, my - half);
      const sx1 = Math.min(minimapImg.naturalWidth, mx + half), sy1 = Math.min(minimapImg.naturalHeight, my + half);
      if (sx1 > sx0 && sy1 > sy0) mctx.drawImage(minimapImg, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0, sy0, sx1 - sx0, sy1 - sy0);
      mctx.restore();
    }
    // aneis de distancia (100 m e 250 m) e cone de visao
    mctx.save(); mctx.translate(s, s); mctx.strokeStyle = 'rgba(255,255,255,.16)'; mctx.lineWidth = 1 * u; mctx.setLineDash([3 * u, 5 * u]);
    for (const rm of [100, 250]) { const rr = rm * kpm; if (rr < s - 4 * u) { mctx.beginPath(); mctx.arc(0, 0, rr, 0, 6.2832); mctx.stroke(); } }
    mctx.setLineDash([]); const cone = mctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.8); cone.addColorStop(0, 'rgba(255,176,46,.30)'); cone.addColorStop(1, 'rgba(255,176,46,0)');
    mctx.fillStyle = cone; mctx.beginPath(); mctx.moveTo(0, 0); mctx.arc(0, 0, s * 0.8, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); mctx.closePath(); mctx.fill(); mctx.restore();
    // trafego: pontos dos NPCs proximos (viaturas piscam vermelho/azul)
    if (trafficOn()) {
      const tt = performance.now() / 180 | 0;
      for (const c of Traffic.cars) {
        if (c.hit > 0 && c.hitT > 3) continue; const [qx, qy] = toM(c.x, c.z); if (Math.hypot(qx, qy) > s - 6 * u) continue;
        const pol = c.model && c.model.kind === 'police', big = c.model && (c.model.kind === 'truck');
        mctx.fillStyle = pol ? (tt & 1 ? '#ff4040' : '#4aa8ff') : (big ? '#c9b27a' : 'rgba(230,238,250,.85)'); mctx.strokeStyle = 'rgba(8,12,20,.8)'; mctx.lineWidth = 1 * u;
        mctx.save(); mctx.translate(s + qx, s + qy); mctx.rotate(Math.atan2(c.hx * cR - c.hz * sR, -(c.hx * sR + c.hz * cR))); const L = (big ? 3.4 : 2.6) * u, Wd = 1.6 * u; mctx.beginPath(); mctx.rect(-Wd, -L, Wd * 2, L * 2); mctx.fill(); mctx.stroke(); mctx.restore();
      }
    }
    if (city && city.spawn && !city.track) { // casa / ponto inicial
      const [hx, hy] = toM(city.spawn.pos[0], city.spawn.pos[2]);
      if (Math.hypot(hx, hy) < s - 10 * u) { mctx.save(); mctx.translate(s + hx, s + hy); mctx.fillStyle = '#19c37d'; mctx.strokeStyle = '#0a0e14'; mctx.lineWidth = 1.6 * u;
        mctx.beginPath(); mctx.moveTo(0, -6 * u); mctx.lineTo(5.5 * u, 0); mctx.lineTo(3.5 * u, 0); mctx.lineTo(3.5 * u, 5 * u); mctx.lineTo(-3.5 * u, 5 * u); mctx.lineTo(-3.5 * u, 0); mctx.lineTo(-5.5 * u, 0); mctx.closePath(); mctx.stroke(); mctx.fill(); mctx.restore(); }
    }
    if (waypoint) { // rota tracejada ate o destino
      const [rx2, ry2] = toM(waypoint.x, waypoint.z), rd = Math.hypot(rx2, ry2), k2 = Math.min(1, (s - 8 * u) / Math.max(rd, 1));
      mctx.save(); mctx.translate(s, s); mctx.strokeStyle = 'rgba(255,226,26,.75)'; mctx.lineWidth = 2.4 * u; mctx.setLineDash([6 * u, 5 * u]); mctx.lineCap = 'round';
      mctx.beginPath(); mctx.moveTo(0, 0); mctx.lineTo(rx2 * k2, ry2 * k2); mctx.stroke(); mctx.restore();
    }
    if (waypoint) { // marcador de destino: pino sobre o mapa ou seta na borda quando fora de alcance
      const [wx, wy] = toM(waypoint.x, waypoint.z), d = Math.hypot(wx, wy), Rm = s - 12 * u, dm = Math.hypot(waypoint.x - veh.p[0], waypoint.z - veh.p[2]);
      mctx.save(); mctx.translate(s, s);
      if (d > Rm) { const a = Math.atan2(wy, wx); mctx.rotate(a); mctx.fillStyle = '#ffe21a'; mctx.strokeStyle = '#0a0e14'; mctx.lineWidth = 2 * u; mctx.beginPath(); mctx.moveTo(Rm + 6 * u, 0); mctx.lineTo(Rm - 6 * u, -6 * u); mctx.lineTo(Rm - 6 * u, 6 * u); mctx.closePath(); mctx.stroke(); mctx.fill(); }
      else { mctx.fillStyle = '#ffe21a'; mctx.strokeStyle = '#0a0e14'; mctx.lineWidth = 2 * u; mctx.beginPath(); mctx.arc(wx, wy - 8 * u, 6 * u, Math.PI * 0.85, Math.PI * 2.15); mctx.lineTo(wx, wy); mctx.closePath(); mctx.stroke(); mctx.fill(); mctx.fillStyle = '#0a0e14'; mctx.beginPath(); mctx.arc(wx, wy - 8 * u, 2.2 * u, 0, 6.2832); mctx.fill(); }
      mctx.restore();
      mctx.save(); mctx.font = '700 ' + Math.round(9 * u) + 'px system-ui,sans-serif'; mctx.textAlign = 'center'; mctx.fillStyle = '#ffe21a'; mctx.strokeStyle = 'rgba(8,12,20,.9)'; mctx.lineWidth = 3 * u;
      const lab = dm >= 1000 ? (dm / 1000).toFixed(1) + ' km' : Math.round(dm / 10) * 10 + ' m'; mctx.strokeText(lab, s, px - 8 * u); mctx.fillText(lab, s, px - 8 * u); mctx.restore();
    }
    /* pistas: bandeira quadriculada na largada/chegada (seta na borda quando longe) */
    if (city && city.track && city.spawn) {
      const sp = city.spawn, fx = sp.pos[0] + Math.sin(sp.yaw) * 7, fz = sp.pos[2] + Math.cos(sp.yaw) * 7, [qx, qy] = toM(fx, fz), d = Math.hypot(qx, qy), Rm = s - 11 * u;
      mctx.save(); mctx.translate(s, s);
      if (d > Rm) { mctx.rotate(Math.atan2(qy, qx)); mctx.fillStyle = '#fff'; mctx.strokeStyle = '#0a0e14'; mctx.lineWidth = 1.5 * u; mctx.beginPath(); mctx.moveTo(Rm + 5 * u, 0); mctx.lineTo(Rm - 4 * u, -5 * u); mctx.lineTo(Rm - 4 * u, 5 * u); mctx.closePath(); mctx.stroke(); mctx.fill(); }
      else { mctx.translate(qx, qy); mctx.rotate(rot * 0); const q = 3.2 * u; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { mctx.fillStyle = (i + j) & 1 ? '#10151d' : '#fff'; mctx.fillRect((i - 2) * q, (j - 2) * q, q, q); } mctx.strokeStyle = '#ffb02e'; mctx.lineWidth = 1.5 * u; mctx.strokeRect(-2 * q, -2 * q, 4 * q, 4 * q); }
      mctx.restore();
    }
    // jogador
    mctx.save(); mctx.translate(s, s); mctx.shadowColor = 'rgba(255,176,46,.8)'; mctx.shadowBlur = 8 * u; mctx.fillStyle = '#ffb02e'; mctx.strokeStyle = '#0a0e14'; mctx.lineWidth = 2 * u;
    mctx.beginPath(); mctx.moveTo(0, -10 * u); mctx.lineTo(7 * u, 8 * u); mctx.lineTo(0, 4 * u); mctx.lineTo(-7 * u, 8 * u); mctx.closePath(); mctx.stroke(); mctx.fill(); mctx.restore();
    // bussola: o "N" gira com o mapa; marcas a cada 45 graus; sombra nas bordas
    mctx.save(); mctx.translate(s, s); const nA = Math.atan2(-cR, sR); /* direcao do norte (-z) do mapa em tela */
    for (let k = 0; k < 8; k++) { const a = nA + k * Math.PI / 4, r0 = s - (k % 2 ? 4 : 7) * u; mctx.strokeStyle = k === 0 ? '#ff5a4a' : 'rgba(255,255,255,.45)'; mctx.lineWidth = (k % 2 ? 1 : 1.6) * u; mctx.beginPath(); mctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); mctx.lineTo(Math.cos(a) * (s - 1.5 * u), Math.sin(a) * (s - 1.5 * u)); mctx.stroke(); }
    mctx.font = '800 ' + Math.round(10 * u) + 'px system-ui,sans-serif'; mctx.textAlign = 'center'; mctx.textBaseline = 'middle'; mctx.fillStyle = '#ff5a4a'; mctx.strokeStyle = 'rgba(8,12,20,.9)'; mctx.lineWidth = 3 * u; const nr = s - 17 * u; mctx.strokeText('N', Math.cos(nA) * nr, Math.sin(nA) * nr); mctx.fillText('N', Math.cos(nA) * nr, Math.sin(nA) * nr);
    mctx.beginPath(); mctx.arc(0, 0, s - 1.2 * u, 0, 6.2832); mctx.strokeStyle = 'rgba(255,255,255,.55)'; mctx.lineWidth = 2 * u; mctx.stroke();
    mctx.beginPath(); mctx.arc(0, 0, s - 4.5 * u, 0, 6.2832); mctx.strokeStyle = 'rgba(255,176,46,.5)'; mctx.lineWidth = 1 * u; mctx.stroke();
    const vg = mctx.createRadialGradient(0, 0, s * 0.62, 0, 0, s); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.45)'); mctx.fillStyle = vg; mctx.globalCompositeOperation = 'source-over'; mctx.beginPath(); mctx.arc(0, 0, s, 0, 6.2832); mctx.fill(); mctx.restore();
  }
  const el = { spd: $('spd'), unit: $('unit'), gear: $('gear'), rpm: $('rpmfill') }; let hudT = 0;
  function updateHud(dt) {
    hudT -= dt; if (hudT > 0) return; hudT = 0.05;
    const mph = cfg.units === 'mph', sp = Math.abs(veh.fwdSpeed) * (mph ? 2.23694 : 3.6);
    el.spd.textContent = Math.round(sp); el.unit.textContent = mph ? 'mph' : 'km/h';
    el.gear.textContent = veh.gear < 0 ? 'R' : (Math.abs(veh.fwdSpeed) < 0.4 && veh.throttle < 0.05 ? 'N' : veh.gear);
    const pI = veh.P.idle, pM = veh.P.rpmMax; el.rpm.style.transform = 'scaleX(' + clamp((veh.rpm - pI) / (pM - pI), 0, 1).toFixed(3) + ')'; el.rpm.classList.toggle('red', veh.rpm > pM - 900);
    drawMinimap();
  }

  // ---------- troca de mapa: cidade (mundo aberto) ou uma das pistas (assets/tracks, geradas por tools/pistas/pack_obj.py) ----------
  const ENVS = {
    city: {},
    day: { sunCol: [1.9, 1.75, 1.5], ambSky: [0.62, 0.7, 0.85], ambGround: [0.46, 0.43, 0.38], zenith: [0.2, 0.42, 0.8], horizon: [0.62, 0.78, 0.95], exposure: 0.95 },
    night: { sunCol: [0.55, 0.6, 0.95], ambSky: [0.26, 0.3, 0.5], ambGround: [0.18, 0.18, 0.28], zenith: [0.02, 0.03, 0.1], horizon: [0.09, 0.11, 0.24], exposure: 1.1 },
    lava: { sunCol: [1.9, 1.0, 0.55], ambSky: [0.55, 0.28, 0.2], ambGround: [0.45, 0.22, 0.14], zenith: [0.16, 0.04, 0.03], horizon: [0.5, 0.18, 0.08], exposure: 0.95 },
    snow: { sunCol: [1.7, 1.7, 1.8], ambSky: [0.82, 0.87, 0.97], ambGround: [0.66, 0.69, 0.76], zenith: [0.3, 0.5, 0.85], horizon: [0.76, 0.86, 0.96], exposure: 0.9 },
    desert: { sunCol: [2.2, 1.9, 1.4], ambSky: [0.72, 0.66, 0.56], ambGround: [0.55, 0.46, 0.34], zenith: [0.28, 0.5, 0.85], horizon: [0.86, 0.8, 0.66], exposure: 0.92 },
    space: { sunCol: [1.2, 1.2, 1.7], ambSky: [0.5, 0.42, 0.85], ambGround: [0.35, 0.3, 0.6], zenith: [0, 0, 0.03], horizon: [0.05, 0.02, 0.12], exposure: 1.05 },
  };
  let cityPack = null, mapBusy = false; const trackCache = {};
  async function setMap(id) {
    id = id && id !== 'city' ? id : null; if (mapBusy || !cityPack || (id || 'city') === (cfg.map || 'city')) return false; mapBusy = true;
    const wasMenu = mode === 'menu'; let okMap = true; toast(id ? 'Carregando pista…' : 'Carregando a cidade…', 15000);
    try {
      let man, buf;
      if (!id) { man = cityPack.man; R.city = man; }
      else if (trackCache[id]) { man = trackCache[id].man; buf = trackCache[id].buf; R.city = man; }
      else {
        man = await fetch('assets/tracks/' + id + '/track.json').then((r) => { if (!r.ok) throw new Error('pista ' + id + ' ' + r.status); return r.json(); }); buf = await fetchBuf('assets/tracks/' + id + '/track.wasm');
        for (const m of man.mats) m.tex = 'tracks/' + id + '/' + m.tex; man.minimap.bigRes = man.minimap.res; man.minimap.big = null; await R.loadCity(man, buf, 1); trackCache[id] = { man, buf };
      }
      city = man; R.props = id ? null : cityPack.props;
      const col = buildCollision(man, id ? buf : cityPack.buf, id ? null : window.__props); world = new World(col.V, col.surf, 16); veh.world = world; if (typeof Traffic !== 'undefined') { Traffic.world = world; Traffic.clear(); }
      setWaterY(id ? (man.track.waterY != null ? man.track.waterY : -1e5) : 0);
      R.env = Object.assign({}, R.env0, ENVS[id ? (man.track.env || 'day') : 'city'] || {});
      minimapImg = new Image(); minimapImg.src = 'assets/' + man.minimap.img; if (typeof BigMap !== 'undefined' && BigMap.reset) BigMap.reset(); waypoint = null;
      const sp = man.spawn, sc0 = (!id && wasMenu && typeof Hub !== 'undefined') ? Hub.SCENE : null;
      veh.v[0] = veh.v[1] = veh.v[2] = 0; if (sc0) veh.place(sc0.x, sc0.y + 0.8, sc0.z, sc0.yaw); else veh.place(sp.pos[0], sp.pos[1] + 0.8, sp.pos[2], sp.yaw); settle(veh);
      const yw = sc0 ? sc0.yaw : sp.yaw; veh.safe = { x: veh.p[0], y: veh.p[1], z: veh.p[2], yaw: yw }; camYaw = yw; camPos = [veh.p[0] - Math.sin(yw) * 6, veh.p[1] + 2, veh.p[2] - Math.cos(yw) * 6]; camTgt = veh.p.slice(); CamMLC.reset();
      scenic = !!sc0; if (typeof Hub !== 'undefined') Hub.sceneOn = scenic; cfg.map = id || 'city'; save();
      toast(id ? man.track.nome : 'Cidade · mundo aberto', 2600);
    } catch (e) { okMap = false; console.error(e); toast('Não consegui carregar o mapa: ' + (e && e.message || e), 4500); }
    mapBusy = false; return okMap;
  }
  const mapName = () => (city && city.track ? city.track.nome : 'Cidade · mundo aberto');
  // ---------- menu ----------
  const show = (id, on) => { $(id).hidden = !on; };
  function startGame() {
    if (mode !== 'menu') return;
    if (scenic) { // sai do cenário da tela inicial e vai para o ponto de largada escolhido (padrão: centro)
      scenic = false; if (typeof Hub !== 'undefined') Hub.sceneOn = false; const sp = city.spawn, ch = typeof Hub !== 'undefined' && !city.track ? Hub.spawn() : null, q = ch || { x: sp.pos[0], y: sp.pos[1], z: sp.pos[2], yaw: sp.yaw };
      veh.v[0] = veh.v[1] = veh.v[2] = 0; veh.place(q.x, q.y + 0.8, q.z, q.yaw); settle(veh); veh.safe = { x: veh.p[0], y: veh.p[1], z: veh.p[2], yaw: q.yaw }; camYaw = q.yaw; camPos = [veh.p[0] - Math.sin(q.yaw) * 6, veh.p[1] + 2, veh.p[2] - Math.cos(q.yaw) * 6]; camTgt = veh.p.slice(); CamMLC.reset();
    }
    Sound.start(); Sound.setOn(cfg.sound); mode = 'play'; show('p-opts', false); show('menu', false); show('hud', true); if (isTouch) show('touch', true); Input.edge = {}; if (window.__trafficErr && cfg.traffic !== 'off') setTimeout(() => toast('Tráfego indisponível: ' + window.__trafficErr, 6000), 800);
    toast(isTouch ? 'Arraste a faixa para esterçar' : 'WASD ou setas · Espaço: freio de mão · C: câmera · G: câmbio auto/manual · R: desvirar', 4200); $('hint').classList.add('show'); setTimeout(() => $('hint').classList.remove('show'), 14000);
    try { if (isTouch && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); } catch (e) {}
  }
  function openMap() {
    if (mapOpen || (mode !== 'play' && mode !== 'pause')) return; mapFrom = mode; mapOpen = true;
    if (mode === 'play') { mode = 'pause'; Sound.update({ rpm: 900, throttle: 0, skidAmt: 0, speed: 0, onGround: 0 }, true); }
    if (typeof BigMap !== 'undefined') BigMap.show(true);
  }
  function closeMap() {
    if (!mapOpen) return; mapOpen = false; if (typeof BigMap !== 'undefined') BigMap.show(false);
    if (mapFrom === 'play' && mode === 'pause') { mode = 'play'; last = performance.now(); }
  }
  function setPause(p) {
    if (mode === 'play' && p) { mode = 'pause'; Input.edge = {}; show('menu', true); show('p-start', false); show('p-opts', false); show('p-pause', true); Sound.update({ rpm: 900, throttle: 0, skidAmt: 0, speed: 0, onGround: 0 }, true); }
    else if (mode === 'pause' && !p) { mode = 'play'; show('menu', false); show('p-pause', false); show('p-opts', false); Input.edge = {}; last = performance.now(); }
  }
  $('start').addEventListener('click', startGame); $('resume').addEventListener('click', () => setPause(false)); $('b-pause').addEventListener('click', () => setPause(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden && !mapOpen) setPause(true); });
  function sync() {
    for (const b of document.querySelectorAll('.seg-q button')) b.classList.toggle('on', b.dataset.v === cfg.quality);
    for (const b of document.querySelectorAll('.seg-u button')) b.classList.toggle('on', b.dataset.v === cfg.units);
    for (const b of document.querySelectorAll('.seg-s button')) b.classList.toggle('on', (b.dataset.v === 'on') === !!cfg.sound);
    $('camname').textContent = CAMS[camMode].n;
    for (const b of document.querySelectorAll('.seg-cs button')) b.classList.toggle('on', b.dataset.v === (camMode === 0 ? 'mlc' : 'simple'));
    for (const b of document.querySelectorAll('.seg-fx button')) b.classList.toggle('on', b.dataset.v === (cfg.fx === 'off' ? 'off' : 'on'));
    for (const b of document.querySelectorAll('.seg-tf button')) b.classList.toggle('on', b.dataset.v === (cfg.traffic === 'off' ? 'off' : 'on'));
    for (const b of document.querySelectorAll('.seg-sh button')) b.classList.toggle('on', b.dataset.v === (cfg.shadows === 'off' ? 'off' : 'on'));
    for (const b of document.querySelectorAll('.seg-mr button')) b.classList.toggle('on', b.dataset.v === (cfg.mirror === 'off' ? 'off' : 'on'));
    for (const b of document.querySelectorAll('.seg-tr button')) b.classList.toggle('on', b.dataset.v === (cfg.trans === 'manual' ? 'manual' : 'auto'));
    document.body.classList.toggle('manual', cfg.trans === 'manual');
  }
  // ---------- câmbio: automático (padrão) / manual ----------
  const setTrans = (t, say) => { cfg.trans = t === 'manual' ? 'manual' : 'auto'; save(); sync(); if (say) toast(cfg.trans === 'manual' ? 'Câmbio MANUAL · E sobe · Q desce · G volta ao automático' : 'Câmbio AUTOMÁTICO', 1800); };
  document.addEventListener('pointerdown', (e) => { // botões do HUD (mouse ou toque): ▲ ▼ e AUTO/MANUAL
    const b = e.target.closest && e.target.closest('#b-up, #b-dn, #b-trans'); if (!b || mode !== 'play') return; e.preventDefault();
    if (b.id === 'b-trans') setTrans(cfg.trans === 'manual' ? 'auto' : 'manual', true); else Input.edge[b.id === 'b-up' ? 'shUp' : 'shDn'] = 1;
  });
  const segBind = (cls, key, fn) => { for (const box of document.querySelectorAll(cls)) box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; cfg[key] = key === 'sound' ? b.dataset.v === 'on' : b.dataset.v; save(); if (key === 'sound') Sound.setOn(cfg.sound); sync(); fn && fn(); }); };
  segBind('.seg-q', 'quality', () => { dynScale = 1; R && applyQuality(); }); segBind('.seg-u', 'units'); segBind('.seg-s', 'sound'); segBind('.seg-fx', 'fx'); segBind('.seg-mr', 'mirror'); segBind('.seg-sh', 'shadows'); segBind('.seg-tf', 'traffic', () => { if (typeof Traffic !== 'undefined') Traffic.clear(); });
  segBind('.seg-tr', 'trans');
  segBind('.seg-cs', 'camStyle', () => { camMode = cfg.camStyle === 'mlc' ? 0 : 1; if (typeof CamMLC !== 'undefined') CamMLC.reset(); sync(); });
  $('cam-btn').addEventListener('click', () => { camMode = (camMode + 1) % CAMS.length; if (camMode < 2) { cfg.camStyle = camMode === 0 ? 'mlc' : 'simple'; save(); } sync(); });
  $('reset-btn').addEventListener('click', () => { veh.respawn(false); setPause(false); });
  $('home-btn').addEventListener('click', () => { const s = city.spawn; veh.place(s.pos[0], s.pos[1] + 1, s.pos[2], s.yaw); camYaw = s.yaw; setPause(false); });
  $('fs-btn').addEventListener('click', () => { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); } catch (e) {} });
  sync();

  // ---------- laço ----------
  let last = 0, acc = 0, stuckT = 0, frames = 0, skidAmt = 0; const HZ = 1 / 120;
  function frame(now) {
    requestAnimationFrame(frame); let dt = (now - last) / 1000; last = now; if (!(dt > 0)) dt = 0.016; if (dt > 0.1) dt = 0.1; frames++;
    const inp = Input.poll(dt);
    if (Input.take('mute')) { cfg.sound = !cfg.sound; save(); Sound.setOn(cfg.sound); sync(); toast(cfg.sound ? 'Som ligado' : 'Som desligado', 1200); }
    if (Input.take('hud')) { hudOn = !hudOn; $('hud').style.visibility = hudOn ? '' : 'hidden'; }
    if (mode === 'menu') { if (Input.take('padA') || Input.take('pause')) { if (!$('start').disabled) startGame(); } }
    else if (Input.take('pause')) { if (mapOpen) closeMap(); else setPause(mode === 'play'); }
    if (Input.take('map')) { if (mapOpen) closeMap(); else if (mode === 'play') openMap(); }
    if (mode !== 'play') { for (const k of ['cam', 'reset', 'respawn', 'trans', 'repair', 'mmzoom', 'shUp', 'shDn']) Input.take(k); } // comandos de menu nao vazam para o jogo
    if (mode === 'play' && city && city.track && veh && (veh.p[1] < city.track.minY - 40 || veh.inWater > 3.5)) { backToStreet(); toast('De volta à pista', 1600); }
    if (mode === 'play') {
      if (Input.take('cam')) { camMode = (camMode + 1) % CAMS.length; if (camMode < 2) { cfg.camStyle = camMode === 0 ? 'mlc' : 'simple'; save(); } sync(); toast('Câmera: ' + CAMS[camMode].n, 1100); }
      if (Input.take('reset')) { veh.respawn(false); toast('Carro desvirado', 1200); }
      if (Input.take('respawn')) { backToStreet(); toast('De volta à última rua segura', 1500); }
      if (Input.take('trans')) setTrans(cfg.trans === 'manual' ? 'auto' : 'manual', true);
      if (Input.take('repair')) Damage.repair();
      if (Input.take('mmzoom')) { mmZoom = mmZoom === 1 ? 0.55 : mmZoom === 0.55 ? 1.7 : 1; toast('Radar: ' + (mmZoom === 0.55 ? 'perto' : mmZoom === 1.7 ? 'longe' : 'normal'), 900); }
      veh.manual = cfg.trans === 'manual';
      if (Input.take('shUp')) { if (veh.manual) veh.shiftReq = 1; } if (Input.take('shDn')) { if (veh.manual) veh.shiftReq = -1; }
      acc += dt; let n = 0; const trf = trafficOn(); while (acc >= HZ && n < 10) { veh.step(HZ, inp); if (trf) Traffic.collide(veh, HZ); acc -= HZ; n++; } if (n === 10) acc = 0;
      if (trf) Traffic.step(dt, veh, now / 1000); else if (typeof Traffic !== 'undefined' && Traffic.cars.length) Traffic.clear();
      orbitYaw += ((inp.orbit || 0) * 1.4 - orbitYaw) * Math.min(1, 6 * dt) * (inp.orbit ? 1 : 0.4); if (!inp.orbit) orbitYaw *= Math.exp(-2.5 * dt);
      if (veh.impact > 2.2) Damage.apply(veh.impactInfo || { v: veh.impact, nx: 0, ny: 0, nz: 0, lx: 0, ly: 0, lz: 1 });
      if (veh.impact > 3.5) { Sound.crash(veh.impact); Input.rumble(veh.impact / 20, 180); shake = Math.min(1.6, veh.impact / 9); if (veh.impact > 8) toast('Batida!', 700); }
      veh.impact = 0; veh.impactInfo = null;
      let sk = 0; for (const w of veh.wheels) if (w.ground) sk = Math.max(sk, w.skid); skidAmt += (sk - skidAmt) * Math.min(1, 10 * dt);
      if (veh.floatT > 3.4 || veh.p[1] < -4) { backToStreet(); toast('Caiu na água · voltando para a rua', 2200); }
      if (veh.p[1] < -60 || outOfMap(veh.p[0], veh.p[2])) { backToStreet(); toast('Fora do mapa · voltando para a rua', 2200); }
      if (veh.flipT > 3) { veh.respawn(false); toast('Carro desvirado', 1200); }
      if ((inp.throttle > 0.5 || inp.brake > 0.5) && veh.speed < 0.7 && veh.onGround) { stuckT += dt; if (stuckT > 5) { toast('Preso? R desvira o carro, T volta para a rua', 3500); stuckT = -6; } } else if (stuckT > 0) stuckT = 0;
      veh.skidAmt = skidAmt; Sound.update(veh, false);
    }
    if (mode === 'play' || mode === 'menu') updateCamera(dt); else if (mode === 'pause') updateCamera(0);
    if (mode !== 'pause') { Damage.step(dt); updateParticles(dt); }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) toastEl.classList.remove('show'); }
    if (mode === 'play') updateHud(dt);
    if (typeof HudBlur !== 'undefined' && (mode === 'play' || mode === 'pause')) HudBlur.update(mode === 'play' ? dt : 0, veh, cfg, mode);
    let shadow = null;
    if (world.raycast(veh.p[0], veh.p[1], veh.p[2], 0, -1, 0, 25, 0.4)) {
      const h = world.hit, n = [h.nx, h.ny, h.nz], Rm = veh.R; let f = [Rm[2], Rm[5], Rm[8]]; const d = f[0] * n[0] + f[1] * n[1] + f[2] * n[2]; f = nrm([f[0] - n[0] * d, f[1] - n[1] * d, f[2] - n[2] * d]);
      shadow = { c: [veh.p[0], veh.p[1] - h.t, veh.p[2]], n, f, r: nrm(cross(f, n)), a: clamp(0.62 - (h.t - 0.55) * 0.09, 0, 0.62) };
    }
    if (cfg.shadows === 'off') shadow = null;
    R.npcShadow = cfg.shadows !== 'off'; const npcs = mode !== 'menu' && trafficOn() ? Traffic.frame(veh) : null;
    R.render({ cam: camOut, time: now / 1000, npcs, particles: P, car: { R: veh.R, p: veh.p, wheels: veh.wheels, steerA: veh.steerA, hModel: veh.P.hCom, scale: veh.P.scale, anchorY: veh.P.anchorY, brake: mode === 'play' ? (veh.gear < 0 ? veh.throttle : veh.brake) : 0, shadow, damage: Damage, hideBody: mode === 'play' && !!CAMS[camMode].drv } });
    if (mode === 'menu' && typeof Hub !== 'undefined' && Hub.wantSnap) Hub.snap(canvas);
    if (mode === 'play' || mode === 'pause') {
      const rc = typeof HudBlur !== 'undefined' ? HudBlur.mirrorRect(cfg, mode) : null; if (rc && (qName !== 'low' || qs.get('mirror'))) { const dd = R.drawDist; R.drawDist = Math.min(dd, 380); R.render({ cam: HudBlur.mirrorCam(veh), time: now / 1000, rect: rc, flipX: true, npcs, car: Object.assign({}, { R: veh.R, p: veh.p, wheels: veh.wheels, steerA: veh.steerA, hModel: veh.P.hCom, scale: veh.P.scale, anchorY: veh.P.anchorY, brake: 0, shadow: null, hideBody: true }) }); R.drawDist = dd; }
    }
    if (typeof HudBlur !== 'undefined') HudBlur.fx(cfg, mode, CAMS[camMode].mlc ? blurK : Math.min(1, Math.max(0, (Math.hypot(veh.v[0], veh.v[2]) - 22) / 48)));
    ema += (dt * 1000 - ema) * 0.05; lastAdj += dt;
    if (cfg.quality === 'auto' && mode === 'play' && lastAdj > 1.5) {
      if (ema > 24 && dynScale > 0.5) { dynScale = Math.max(0.5, dynScale - 0.1); resize(); lastAdj = 0; }
      else if (ema < 13.5 && dynScale < 1) { dynScale = Math.min(1, dynScale + 0.05); resize(); lastAdj = 0; }
    }
    if (qs.get('debug')) $('dbg').textContent = ema.toFixed(1) + ' ms · ' + R.stats.calls + ' draws · ' + W + 'x' + H + ' · ' + qName + ' x' + dynScale.toFixed(2);
  }
  // informacoes do carro atual para o menu de pausa (src/mods/pause_fh.js)
  window.__carInfo = () => { const c = curCar(); return c ? { name: c.name, brand: c.brand, cls: c['class'], specs: c.specs, susp: (c.params || {}).susp, scale: c.scale, mass: (c.params || {}).mass, awd: (c.params || {}).awd } : null; };
  window.__game = { damage: Damage, repair: () => Damage.repair(), setPaintColor(zi, hex) { const c = curCar(); if (c) setZoneColor(c, zi, hex); }, paintOf: (id) => paintOf(id), paintReport() { const c = curCar(), m = c && c.man; return m ? { car: c.id, zonas: (m.paintZones || []).map((z) => ({ nome: z.name, materiais: z.mats.map((i) => m.mats[i].name) })), materiais: m.mats.map((x, i) => i + ': ' + x.name + (x.pz !== undefined ? '  <== PINTURA' : '')) } : null; }, save, selectCar, setMap, mapName, get map() { return cfg.map || 'city'; }, get cars() { return CARS; }, get veh() { return veh; }, get world() { return world; }, get R() { return R; }, get mode() { return mode; }, get city() { return city; }, get waypoint() { return waypoint; }, set waypoint(w) { waypoint = w; }, get mapOpen() { return mapOpen; }, openMap, closeMap, cfg, start: startGame, setCam(m) { camMode = m; }, get frames() { return frames; }, get cam() { return camOut; } };
  boot().catch((e) => { console.error(e); $('ptxt').textContent = 'Erro ao carregar: ' + e.message; $('bar').style.background = 'var(--hot)'; });
})();
