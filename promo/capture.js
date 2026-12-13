// Deterministic gameplay capture: virtual clock, autopilot, screenshot per frame.
const { chromium } = require('playwright');
const fs = require('fs');
const [,, orient, outDir, clipsJson] = process.argv;
const W = orient === 'portrait' ? 720 : 1280, H = orient === 'portrait' ? 1280 : 720;
const clips = JSON.parse(fs.readFileSync(clipsJson, 'utf8'));
const FPS = 30;
const INIT = `
(() => {
  let vnow = 1000; const rafQ = []; let timers = []; let tid = 1;
  performance.now = () => vnow;
  const D0 = Date.now(); Date.now = () => D0 + vnow;
  window.requestAnimationFrame = (cb) => { rafQ.push(cb); return rafQ.length; };
  window.cancelAnimationFrame = () => {};
  const rST = window.setTimeout.bind(window);
  window.setTimeout = (cb, ms) => { const id = tid++; timers.push({ id, at: vnow + (ms || 0), cb }); return id; };
  window.clearTimeout = (id) => { timers = timers.filter(t => t.id !== id); };
  window.__rST = rST;
  window.__step = (ms) => {
    vnow += ms;
    const due = timers.filter(t => t.at <= vnow); timers = timers.filter(t => t.at > vnow);
    for (const t of due) try { t.cb(); } catch (e) {}
    if (window.__auto) window.__auto();
    const q = rafQ.splice(0); for (const cb of q) cb(vnow);
  };
})();`;
(async () => {
  const LAUNCH = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let browser;
  for (const clip of clips) {
    browser = await LAUNCH();
    const dir = `${outDir}/${clip.name}`; fs.mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, hasTouch: orient === 'portrait', isMobile: orient === 'portrait' });
    const page = await ctx.newPage();
    page.on('pageerror', e => console.error('pageerror', e.message));
    await page.addInitScript(INIT);
    await page.addInitScript(() => { try { localStorage.setItem('tiltrace-music', '0'); } catch {} });
    await page.goto(`http://127.0.0.1:8765/?${clip.q || ''}${clip.zoom ? '&zoom=' + clip.zoom : ''}${clip.orbit ? '&orbit=' + clip.orbit : ''}`);
    await page.waitForFunction(() => window.__game && window.__game.path);
    await page.addStyleTag({ content: '#banner,#pace{display:none!important} #left,#right{opacity:.55}' + (orient==='portrait'?'':' #left,#right{display:none!important}') });
    await page.evaluate((c) => {
      const g = window.__game;
      g.startRace(); g.timeLeft = c.time || 41;
      if (c.clock != null) g.clock = c.clock;
      if (c.weather != null) g.setWeather(c.weather);
      const ang = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
      window.__auto = () => {
        const p = g.player, path = g.path; if (g.state !== 'race') return;
        const look = c.look || 7; const t = path[Math.min(p.idx + look, path.length - 1)];
        const want = Math.atan2(t.x - p.x, t.z - p.z);
        let d = ang(want - p.h) + (c.wobble ? Math.sin(performance.now() / 600) * c.wobble : 0);
        if (c.drift) { // rally style: point the nose into the bend ahead so the car slides through it
          const a = path[Math.min(p.idx + 3, path.length - 1)], b = path[Math.min(p.idx + 16, path.length - 1)];
          const turn = ang(b.h - a.h);
          if (Math.abs(turn) > 0.5) d += Math.sign(turn) * c.drift;
          window.__maxSlip = Math.max(window.__maxSlip || 0, p.slip || 0);
        }
        const dz = c.dead != null ? c.dead : 0.05;
        g.input.left = d > dz; g.input.right = d < -dz;
      };
    }, clip);
    const warm = Math.round((clip.warm || 3) * FPS);
    for (let i = 0; i < warm; i++) await page.evaluate(() => window.__step(1000 / 30));
    if (clip.seek) { // teleport the race to just before the first stretch that matches, then let it settle
      await page.evaluate((c) => {
        const g = window.__game, P = g.path, p = g.player;
        let i = P.findIndex((q, k) => k > (c.from || 40) && (c.seek === 'pin' ? q.pin : c.seek === 'pingravel' ? q.pin && q.surf === 'gravel' : c.seek === 'pinice' ? q.pin && q.surf === 'ice' : c.seek === 'jump' || c.seek === 'bridge' ? q.feat === c.seek : q.surf === c.seek));
        i = Math.max(25, i - (c.back || 30)) + (c.skip || 0);
        const q = P[i]; p.x = q.x; p.z = q.z; p.y = q.y; p.h = p.va = q.h; p.idx = i; p.s = 24;
        g.rivals.forEach((r, k) => { r.t = i + 16 + k * 10; });
      }, clip);
      for (let k = 0; k < Math.round((clip.settle || 1.2) * FPS); k++) await page.evaluate(() => window.__step(1000 / 30));
    }
    if (clip.lipAhead) { // run on (no frames) until the jump lip is just ahead, so the take is all approach + air
      await page.evaluate((c) => { const g = window.__game; for (let k = 0; k < 900; k++) { const p = g.player; let near = false;
        for (let j = p.idx; j <= p.idx + c.lipAhead && j < g.path.length; j++) if (g.path[j].lip) near = true;
        if (near) break; window.__step(1000 / 30); } }, clip);
    }
    await page.evaluate((c) => { window.__game.timeLeft = c.time || 41; }, clip);
    const n = Math.round(clip.secs * FPS);
    const air = [];
    for (let i = 0; i < n; i++) {
      air.push(await page.evaluate(() => { window.__step(1000 / 30); const p = window.__game.player; return [p.air ? 1 : 0, +(p.slip || 0).toFixed(2)]; }));
      await page.screenshot({ path: `${dir}/f${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 92 });
    }
    fs.writeFileSync(`${dir}/meta.json`, JSON.stringify(air));
    console.log('done', clip.name);
    await ctx.close(); await browser.close();
  }
})();
