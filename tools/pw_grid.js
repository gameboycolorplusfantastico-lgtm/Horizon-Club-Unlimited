// node tools/pw_grid.js id -> mapa de alturas/superficie ao redor do spawn (raios p/ baixo, 2 m)
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 640, height: 360 } })).newPage();
  await p.goto('http://localhost:8766/?q=low'); await p.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 280000 });
  await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} window.__game.start(); }); await p.waitForTimeout(2000);
  const id = process.argv[2]; await p.evaluate((id) => window.__game.setMap(id), id); await p.waitForTimeout(800);
  console.log(await p.evaluate(() => { const g = window.__game, w = g.world, v = g.veh, o = []; const yaw = g.city.spawn.yaw;
    for (const h of [0.15, 0.4, 0.8, 1.3]) for (const da of [-0.5, 0, 0.5]) { const a = yaw + da, ok = w.raycast(v.p[0], v.p[1] - 0.3 + h, v.p[2], Math.sin(a), 0, Math.cos(a), 8, -1), t = w.hit; o.push('h' + h + ' da' + da + ': ' + (ok ? t.t.toFixed(2) + ' s' + w.surf[t.tri] + ' ny' + w.N[t.tri * 3 + 1].toFixed(2) : '--')); } return o.join('\n'); }));
  await b.close();
})();
