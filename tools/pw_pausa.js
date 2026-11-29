// node tools/pw_pausa.js  -> abre o jogo, inicia, pausa e tira prints das abas + minimapa em /tmp/shots
const { chromium } = require('playwright'); const fs = require('fs'); fs.mkdirSync('/tmp/shots', { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errs = [];
  for (const [name, vp, touch] of [['pc', { width: 1280, height: 720 }, false], ['cel', { width: 780, height: 360 }, true]]) {
    const ctx = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 }), p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(name + ' pageerror ' + e.message.slice(0, 300))); p.on('console', (m) => { if (m.type() === 'error') errs.push(name + ' console ' + m.text().slice(0, 200)); });
    await p.goto('http://localhost:8766/?q=low', { waitUntil: 'load' });
    await p.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 280000 });
    await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
    await p.evaluate(() => window.__game.start()); await p.waitForTimeout(6000);
    const mode = await p.evaluate(() => window.__game.mode); console.log(name, 'modo', mode);
    await p.screenshot({ path: `/tmp/shots/${name}_jogo.png` });
    await p.evaluate(() => document.getElementById('b-pause').click()); await p.waitForTimeout(700);
    for (const t of ['pausa', 'carro', 'opcoes', 'controles']) { await p.evaluate((t) => document.querySelector(`.pz-tab[data-tab=${t}]`).click(), t); await p.waitForTimeout(300); await p.screenshot({ path: `/tmp/shots/${name}_pausa_${t}.png` }); }
    const foc = await p.evaluate(() => { const L = [...document.querySelectorAll('#p-pause button')].filter(x => x.offsetParent !== null).length; return L; }); console.log(name, 'botoes visiveis na aba', foc);
    await ctx.close();
  }
  console.log(errs.slice(0, 10)); await b.close();
})();
