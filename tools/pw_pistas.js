// node tools/pw_pistas.js [ids...] -> carrega cada pista, dirige um pouco, tira prints em /tmp/shots/pista_<id>_*.png
const { chromium } = require('playwright'); const fs = require('fs'); fs.mkdirSync('/tmp/shots', { recursive: true });
(async () => {
  const ids = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1000, height: 560 } }), p = await ctx.newPage(); const errs = [];
  p.on('response', (r) => { if (r.status() >= 400) errs.push('HTTP ' + r.status() + ' ' + r.url().slice(-80)); }); p.on('pageerror', (e) => errs.push('pageerror ' + e.message.slice(0, 300))); p.on('console', (m) => { if (m.type() === 'error') errs.push('console ' + m.text().slice(0, 200)); });
  await p.goto('http://localhost:8766/?q=low', { waitUntil: 'load' });
  await p.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 280000 });
  await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
  await p.evaluate(() => window.__game.start()); await p.waitForTimeout(3000);
  for (const id of ids) {
    await p.evaluate((id) => window.__game.setMap(id), id); await p.waitForTimeout(2500);
    const info = await p.evaluate(() => { const v = window.__game.veh; return { map: window.__game.map, p: v.p.map((x) => +x.toFixed(1)), onG: v.wheels ? v.wheels.map((w) => w.contact ? 1 : 0).join('') : '?' }; });
    await p.screenshot({ path: `/tmp/shots/pista_${id}_0.png` });
    await p.keyboard.down('KeyW'); await p.waitForTimeout(5000); await p.keyboard.up('KeyW');
    const info2 = await p.evaluate(() => ({ p: window.__game.veh.p.map((x) => +x.toFixed(1)), spd: +(Math.hypot(...window.__game.veh.v) * 3.6).toFixed(0) }));
    await p.screenshot({ path: `/tmp/shots/pista_${id}_1.png` });
    console.log(id, JSON.stringify(info), '->', JSON.stringify(info2));
  }
  console.log(errs.slice(0, 10)); await b.close();
})();
