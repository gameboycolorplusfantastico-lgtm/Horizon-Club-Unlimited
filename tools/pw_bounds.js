// node tools/pw_bounds.js ids... -> para cada pista: teleporta o carro p/ perto do contorno e acelera para fora; mostra se foi bloqueado
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 480, height: 270 } })).newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
  await p.goto('http://localhost:8766/?q=low'); await p.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 280000 });
  await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} window.__game.start(); }); await p.waitForTimeout(2000);
  for (const id of process.argv.slice(2)) {
    await p.evaluate((id) => window.__game.setMap(id), id); await p.waitForTimeout(1200);
    const r = await p.evaluate(() => { const g = window.__game, w = g.world, s = g.city.spawn; let best = null;
      // acha, por raios horizontais a partir do spawn, a parede 'Wall' mais proxima em 16 direcoes
      for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, dx = Math.sin(a), dz = Math.cos(a); if (w.raycast(s.pos[0], s.pos[1] + 1.2, s.pos[2], dx, 0, dz, 600, -1)) { const t = w.hit.t; if (!best || t < best.t) best = { t, a, dx, dz }; } }
      return best ? { d: +best.t.toFixed(0), a: best.a } : null; });
    console.log(id, 'parede mais proxima (raio horizontal):', JSON.stringify(r));
  }
  console.log(errs); await b.close();
})();
