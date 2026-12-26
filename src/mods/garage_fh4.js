// ---------- GARAGEM ESTILO FORZA HORIZON 4 ----------
// Catalogo data-driven: vem de assets/cars/cars.json (ver LEIA-ME-CATALOGO-CARROS.md).
// Carros agrupados por MARCA em ordem alfabetica, filtro por categoria/marca,
// busca por nome e ordenacao. Carro novo no catalogo aparece sozinho aqui.
const Garage = (() => {
  const $ = (id) => document.getElementById(id);
  // categorias simplificadas (ordem de exibicao); so aparecem as que tem carro
  const CATEGORIES = ['Supercar', 'Sport', 'Muscle', 'Sedan', 'Hatchback', 'SUV', 'Pickup', 'Classic', 'Off-Road'];
  const STAT_LABELS = [['speed', 'Velocidade'], ['handling', 'Direção'], ['accel', 'Aceleração'], ['launch', 'Largada'], ['braking', 'Frenagem'], ['offroad', 'Off-road']];
  let state = { cars: [], current: null, loading: null, busy: false };
  let open_ = false, selId = null, catFilter = 'Todas', brandFilter = 'Todas', sortMode = 'brand', query = '';
  const thumbs = {}; // id -> dataURL capturado do modelo 3D
  try { const raw = localStorage.getItem('hcu-thumbs-8'); if (raw) Object.assign(thumbs, JSON.parse(raw)); } catch (e) {}
  const saveThumbs = () => { try { localStorage.setItem('hcu-thumbs-8', JSON.stringify(thumbs)); } catch (e) {} };
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const brandOf = (c) => c.brand || (c.name || '').split(' ')[0] || '—';
  const catOf = (c) => c.category || c.class || 'Sport';
  const modelOf = (c) => c.model || (c.name || '').replace(new RegExp('^' + brandOf(c) + '\\s*', 'i'), '') || c.name;

  function statsFor(c) {
    if (c.stats && c.pi) return { st: c.stats, pi: c.pi, cls: c.piClass || piClass(c.pi) };
    const p = (c.params) || {};
    let peak = 0; if (p.torque) for (const t of p.torque) peak = Math.max(peak, t[1]);
    const pw = peak ? peak * 0.55 : 300; // aprox. cv a partir do torque
    const mass = p.mass || 1500, mu = p.mu || 1.3;
    const st = {
      speed: clamp10(((p.vMax || 70) * 3.6 - 120) / 22),
      handling: clamp10((mu - 0.8) * 11 + (p.susp === 'super' ? 1.2 : p.susp === 'sport' ? 0.7 : 0)),
      accel: clamp10(pw / mass * 16),
      launch: clamp10(pw / mass * 13 + (p.awd ? 1.6 : 0)),
      braking: clamp10(3 + mu * 3.4),
      offroad: clamp10(2 + ((p.offroad || 1) - 0.9) * 14 + (p.awd ? 1.5 : 0)),
    };
    const avg = (st.speed + st.handling + st.accel + st.launch + st.braking) / 5;
    const pi = Math.round(100 + avg * 90);
    return { st, pi, cls: piClass(pi) };
  }
  const clamp10 = (v) => Math.max(0.5, Math.min(10, v));
  const piClass = (pi) => pi >= 900 ? 'X' : pi >= 800 ? 'S2' : pi >= 700 ? 'S1' : pi >= 600 ? 'A' : pi >= 500 ? 'B' : pi >= 400 ? 'C' : 'D';
  const piColor = (cls) => ({ D: '#3aa7e0', C: '#f2c200', B: '#f26b1d', A: '#e0342b', S1: '#8a3ffc', S2: '#1f7a3a', X: '#19c37d' }[cls] || '#888');

  function visibleCars() {
    let list = state.cars.filter((c) =>
      (catFilter === 'Todas' || catOf(c) === catFilter) &&
      (brandFilter === 'Todas' || brandOf(c) === brandFilter) &&
      (!query || (brandOf(c) + ' ' + modelOf(c) + ' ' + (c.year || '')).toLowerCase().includes(query)));
    const byName = (a, b) => (brandOf(a) + modelOf(a)).localeCompare(brandOf(b) + modelOf(b), 'pt-BR');
    if (sortMode === 'pi') list.sort((a, b) => statsFor(b).pi - statsFor(a).pi || byName(a, b));
    else if (sortMode === 'power') list.sort((a, b) => (b.powerHp || 0) - (a.powerHp || 0) || byName(a, b));
    else if (sortMode === 'year') list.sort((a, b) => (b.year || 0) - (a.year || 0) || byName(a, b));
    else list.sort(byName);
    return list;
  }
  function grouped(list) {
    if (sortMode !== 'brand') return [[null, list]];
    const map = new Map();
    for (const c of list) { const b = brandOf(c); if (!map.has(b)) map.set(b, []); map.get(b).push(c); }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  }

  let root = null;
  function build() {
    root = document.createElement('div');
    root.id = 'garage-fh4'; root.hidden = true;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Garagem — escolher carro');
    root.innerHTML =
      '<div class="g-head"><div class="g-title"><small>HORIZON CLUB UNLIMITED</small><h2>Garagem</h2></div>' +
      '<div class="g-tools">' +
      '<input id="g-search" type="search" placeholder="Buscar carro…" aria-label="Buscar carro">' +
      '<label>Ordenar <select id="g-sort" aria-label="Ordenar carros">' +
      '<option value="brand">Marca (A–Z)</option><option value="pi">Classe / PI</option>' +
      '<option value="power">Potência</option><option value="year">Ano</option></select></label>' +
      '<button id="g-close" type="button" aria-label="Fechar garagem">✕</button></div></div>' +
      '<div class="g-filters" id="g-cats" role="tablist" aria-label="Categoria"></div>' +
      '<div class="g-filters g-brands" id="g-brands" aria-label="Marca"></div>' +
      '<div class="g-body"><section class="g-detail" id="g-detail" aria-live="polite"></section>' +
      '<section class="g-list" id="g-list"></section></div>' +
      '<div class="g-foot"><span><b>←→↑↓</b> escolher</span><span><b>Enter</b> usar o carro</span>' +
      '<span><b>Esc</b> voltar</span><span class="g-count" id="g-count"></span></div>';
    document.body.appendChild(root);
    $('g-close').addEventListener('click', close);
    $('g-search').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); render(); });
    $('g-sort').addEventListener('change', (e) => { sortMode = e.target.value; render(); });
    root.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-cat],[data-brand]');
      if (chip) {
        if (chip.dataset.cat) catFilter = chip.dataset.cat;
        if (chip.dataset.brand) brandFilter = chip.dataset.brand;
        render(); return;
      }
      const card = e.target.closest('[data-car]');
      if (card) { if (selId === card.dataset.car) confirm(); else { selId = card.dataset.car; render(); } return; }
      if (e.target.id === 'g-use') confirm();
      if (e.target.id === 'g-repair' && window.__game) { window.__game.repair(); render(); }
      const sw = e.target.closest('[data-paint]');
      if (sw && window.__game) { window.__game.setPaintColor(+sw.dataset.zone, sw.dataset.paint || null); setTimeout(render, 60); }
    });
    document.addEventListener('keydown', (e) => {
      if (!open_) return;
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName || '');
      if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
      if (typing) return;
      const list = visibleCars(); if (!list.length) return;
      let i = Math.max(0, list.findIndex((c) => c.id === selId));
      const move = (d) => { i = (i + d + list.length) % list.length; selId = list[i].id; render(); focusCard(); };
      if (e.code === 'ArrowRight' || e.code === 'KeyD') { e.preventDefault(); e.stopImmediatePropagation(); move(1); }
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') { e.preventDefault(); e.stopImmediatePropagation(); move(-1); }
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); e.stopImmediatePropagation(); move(4); }
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); e.stopImmediatePropagation(); move(-4); }
      else if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); e.stopImmediatePropagation(); confirm(); }
    }, true);
    // controle: D-pad / analógico esquerdo, A confirma, B volta
    let padPrev = [];
    const padLoop = () => {
      requestAnimationFrame(padLoop);
      if (!open_) return;
      const gp = (navigator.getGamepads ? [...navigator.getGamepads()] : []).find(Boolean);
      if (!gp) return;
      const b = gp.buttons.map((x) => x.pressed);
      const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
      const now = [b[14] || ax < -0.6, b[15] || ax > 0.6, b[12] || ay < -0.6, b[13] || ay > 0.6, b[0], b[1]];
      const edge = now.map((v, i) => v && !padPrev[i]); padPrev = now;
      const list = visibleCars(); if (!list.length) return;
      let i = Math.max(0, list.findIndex((c) => c.id === selId));
      const move = (d) => { selId = list[(i + d + list.length) % list.length].id; render(); focusCard(); };
      if (edge[0]) move(-1); else if (edge[1]) move(1);
      else if (edge[2]) move(-4); else if (edge[3]) move(4);
      else if (edge[4]) confirm(); else if (edge[5]) close();
    };
    requestAnimationFrame(padLoop);
  }
  function focusCard() {
    const el = root && root.querySelector('[data-car="' + selId + '"]');
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }
  function thumbUrl(c) { return thumbs[c.id] || ('assets/cars/' + (c.dir || c.id) + '/thumb.png?v=8'); }
  function detailHtml(c) {
    if (!c) return '<p class="g-empty">Nenhum carro com esse filtro.</p>';
    const { st, pi, cls } = statsFor(c);
    const isCur = c.id === state.current, loading = c.id === state.loading;
    const rows = [
      ['Motor', c.engine], ['Potência', c.powerHp ? c.powerHp + ' hp' : null],
      ['Torque', c.torqueNm ? c.torqueNm + ' Nm' : null], ['Peso', c.weightKg ? c.weightKg.toLocaleString('pt-BR') + ' kg' : null],
      ['0–100 km/h', c.zeroTo100 ? String(c.zeroTo100).replace('.', ',') + ' s' : null],
      ['Vel. máxima', c.topSpeedKmh ? c.topSpeedKmh + ' km/h' : null],
      ['Tração', c.drivetrain], ['Câmbio', c.gearbox], ['Origem', c.country],
      ['Preço', c.priceCr ? 'CR ' + c.priceCr.toLocaleString('pt-BR') : null],
    ].filter((r) => r[1]);
    const dmg = window.__game && window.__game.damage;
    const paint = isCur && c.paint && c.paint.colors ? c.paint.colors : null;
    const curPaint = window.__game ? window.__game.paintOf(c.id) : [];
    return '<div class="g-hero"><img alt="" src="' + thumbUrl(c) + '" onerror="this.style.opacity=0">' +
      '<span class="g-pi" style="--pi:' + piColor(cls) + '"><b>' + cls + '</b>' + pi + '</span></div>' +
      '<div class="g-name"><small>' + esc(brandOf(c)) + (c.year ? ' · ' + c.year : '') + ' · ' + esc(catOf(c)) + '</small>' +
      '<h3>' + esc(modelOf(c)) + '</h3>' + (c.specs ? '<p>' + esc(c.specs) + '</p>' : '') + '</div>' +
      '<div class="g-stats">' + STAT_LABELS.map(([k, label]) =>
        '<div><span>' + label + '</span><i><b style="width:' + Math.round((st[k] || 0) * 10) + '%"></b></i><em>' + (st[k] || 0).toFixed(1).replace('.', ',') + '</em></div>').join('') + '</div>' +
      '<dl class="g-specs">' + rows.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>').join('') + '</dl>' +
      (paint ? '<div class="g-paint"><span>Pintura</span><div>' +
        '<button type="button" data-zone="0" data-paint="" title="Original" class="g-sw orig' + (!curPaint[0] ? ' on' : '') + '"></button>' +
        paint.map((col) => '<button type="button" data-zone="0" data-paint="' + col.hex + '" title="' + esc(col.name) +
          '" class="g-sw' + ((curPaint[0] || '').toLowerCase() === col.hex.toLowerCase() ? ' on' : '') + '" style="background:' + col.hex + '"></button>').join('') +
        '</div></div>' : '') +
      '<div class="g-actions">' +
      (isCur ? '<button type="button" class="g-use cur" disabled>Carro atual</button>'
             : '<button type="button" id="g-use" class="g-use"' + (loading || state.busy ? ' disabled' : '') + '>' + (loading ? 'Carregando…' : 'Usar este carro') + '</button>') +
      (isCur && dmg && dmg.total() > 0.04 ? '<button type="button" id="g-repair" class="g-repair">Reparar dano</button>' : '') +
      '</div>';
  }
  function render() {
    if (!root) build();
    const cats = ['Todas', ...CATEGORIES.filter((cat) => state.cars.some((c) => catOf(c) === cat)),
      ...[...new Set(state.cars.map(catOf))].filter((cat) => !CATEGORIES.includes(cat)).sort()];
    $('g-cats').innerHTML = cats.map((cat) =>
      '<button type="button" role="tab" data-cat="' + esc(cat) + '" class="' + (cat === catFilter ? 'on' : '') + '">' + esc(cat) + '</button>').join('');
    const brands = ['Todas', ...[...new Set(state.cars.map(brandOf))].sort((a, b) => a.localeCompare(b, 'pt-BR'))];
    $('g-brands').innerHTML = brands.map((b) =>
      '<button type="button" data-brand="' + esc(b) + '" class="' + (b === brandFilter ? 'on' : '') + '">' + esc(b) + '</button>').join('');
    const list = visibleCars();
    if (!list.some((c) => c.id === selId)) selId = (list.find((c) => c.id === state.current) || list[0] || {}).id || null;
    $('g-detail').innerHTML = detailHtml(list.find((c) => c.id === selId) || null);
    $('g-list').innerHTML = grouped(list).map(([brand, cars]) =>
      (brand ? '<h4 class="g-brand">' + esc(brand) + '</h4>' : '') +
      '<div class="g-row">' + cars.map((c) => {
        const { pi, cls } = statsFor(c);
        return '<button type="button" data-car="' + esc(c.id) + '" class="g-card' +
          (c.id === selId ? ' sel' : '') + (c.id === state.current ? ' cur' : '') + '" aria-label="' + esc(c.name) + '">' +
          '<img alt="" loading="lazy" src="' + thumbUrl(c) + '" onerror="this.style.opacity=0">' +
          '<span class="g-pi sm" style="--pi:' + piColor(cls) + '"><b>' + cls + '</b>' + pi + '</span>' +
          (c.id === state.current ? '<span class="g-cur">ATUAL</span>' : '') +
          (c.id === state.loading ? '<span class="g-load">carregando…</span>' : '') +
          '<span class="g-card-name"><small>' + esc(brandOf(c)) + (c.year ? ' · ' + c.year : '') + '</small>' + esc(modelOf(c)) + '</span></button>';
      }).join('') + '</div>').join('') || '<p class="g-empty">Nenhum carro encontrado.</p>';
    $('g-count').textContent = list.length + (list.length === 1 ? ' carro' : ' carros');
  }
  function confirm() {
    if (!selId || selId === state.current || state.busy) { if (selId === state.current) close(); return; }
    if (window.__game) window.__game.selectCar(selId);
  }
  function open() {
    if (!root) build();
    selId = state.current || selId;
    render();
    root.hidden = false; open_ = true;
    document.body.classList.add('garage-open');
    focusCard();
  }
  function close() {
    if (root) root.hidden = true;
    open_ = false;
    document.body.classList.remove('garage-open');
  }
  // foto do carro a partir do modelo 3D (quando nao ha thumb.png na pasta do carro)
  function capture(R, veh, c) {
    try {
      if (!R || !R.captureCar || !c || !c.man) return;
      const url = R.captureCar({ R: veh.R, p: veh.p, wheels: veh.wheels, steerA: 0, hModel: veh.P.hCom, scale: veh.P.scale, anchorY: veh.P.anchorY, brake: 0, shadow: null });
      if (url && url.length > 1000) { thumbs[c.id] = url; saveThumbs(); if (open_) render(); }
    } catch (e) {}
  }
  return {
    update(s) { state = Object.assign(state, s); if (open_) render(); },
    open, close, capture, statsFor,
    get isOpen() { return open_; },
    hasThumb(c) { return !!thumbs[c.id]; },
  };
})();
(() => {
  const hook = () => { for (const id of ['open-garage', 'garage-btn']) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', () => Garage.open());
  } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hook); else hook();
})();
