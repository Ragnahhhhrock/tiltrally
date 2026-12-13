const { chromium } = require('playwright'); const fs = require('fs');
const [,, orient, outDir, from, to] = process.argv;
const edl = JSON.parse(fs.readFileSync(`edl-${orient}.json`));
const W = orient === 'portrait' ? 1080 : 1920, H = orient === 'portrait' ? 1920 : 1080;
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: W, height: H } })).newPage();
  p.on('pageerror', e => console.error(e.message));
  await p.goto(`http://127.0.0.1:8766/compose.html?o=${orient}`); await p.evaluate((e) => window.init(e), edl);
  fs.mkdirSync(outDir, { recursive: true });
  const N = Math.round(edl.total * edl.fps);
  const a = from ? +from : 0, z = to ? Math.min(+to, N) : N;
  for (let i = a; i < z; i++) { await p.evaluate((i) => window.renderFrame(i), i); await p.screenshot({ path: `${outDir}/r${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 93 }); }
  await b.close(); console.log('rendered', a, z);
})();
