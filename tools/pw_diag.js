// node tools/pw_diag.js id... -> sem entrada: amostra posicao/orientacao/velocidade por 4 s apos setMap
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 640, height: 360 } })).newPage();
  await p.goto('http://localhost:8766/?q=low'); await p.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 280000 });
  await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} window.__game.start(); }); await p.waitForTimeout(2000);
  for (const id of process.argv.slice(2)) {
    await p.evaluate((id) => window.__game.setMap(id), id); await p.waitForTimeout(800); await p.keyboard.down('KeyW');
    const out = [];
    for (let i = 0; i < 5; i++) { out.push(await p.evaluate(() => { const v = window.__game.veh; return { p: v.p.map((x) => +x.toFixed(1)), up: [v.throttle, v.brake, v.hb, v.gear, Math.round(v.rpm), v.stuckT, v.flipT, +(Math.hypot(...v.v)*3.6).toFixed(0), v.onGround, +v.inWater.toFixed(1), v.wheels.map((w) => (w.surf !== undefined ? w.surf : '?') + (w.contact ? 'c' : '-')).join(' ')] }; })); await p.waitForTimeout(1000); }
    console.log(id, JSON.stringify(out.map((o) => [o.p, o.up])));
  }
  console.log(await p.evaluate(() => Object.keys(window.__game.veh).join(','))); await b.close();
})();
