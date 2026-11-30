const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 640, height: 360 } })).newPage();
  await p.goto('http://localhost:8766/?q=low'); await p.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 280000 });
  await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} window.__game.start(); }); await p.waitForTimeout(2000);
  for (const id of process.argv.slice(2)) {
    await p.evaluate((id) => window.__game.setMap(id), id); await p.waitForTimeout(1500);
    console.log(id, await p.evaluate(() => { const g = window.__game, w = g.world, s = g.city.spawn, o = [];
      for (let l = -6; l <= 12; l += 6) for (let a = -6; a <= 6; a += 6) { const x = s.pos[0] + Math.sin(s.yaw) * l + Math.cos(s.yaw) * a, z = s.pos[2] + Math.cos(s.yaw) * l - Math.sin(s.yaw) * a; const ok = w.raycast(x, s.pos[1] + 8, z, 0, -1, 0, 60, -1); o.push(ok ? (s.pos[1] + 8 - w.hit.t).toFixed(1) + '/' + w.surf[w.hit.tri] : '--'); }
      return 'spawn ' + s.pos.map((v) => v.toFixed(1)) + ' car y ' + g.veh.p[1].toFixed(1) + ' | ' + o.join(' '); }));
  }
  await b.close();
})();
