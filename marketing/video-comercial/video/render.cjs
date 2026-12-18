// Renderiza o vídeo quadro a quadro: abre index.html num Chromium, chama render(t)
// e grava cada quadro. Uso:
//   node render.cjs quadros <pasta> [fps] [inicio] [fim]   -> PNGs/JPGs numerados
//   node render.cjs eventos <arquivo.json>                 -> eventos de som para a trilha
//   node render.cjs previa <pasta> t1,t2,...               -> quadros soltos para conferir
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      fs.readFile(f, (err, buf) => {
        if (err) { rsp.writeHead(404); rsp.end(); return; }
        rsp.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
        rsp.end(buf);
      });
    }).listen(0, '127.0.0.1', () => res(srv));
  });
}

(async () => {
  const [mode, out, a, b, c] = process.argv.slice(2);
  const srv = await serve();
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--disable-gpu-vsync'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on('console', (m) => m.type() === 'error' && console.error('page:', m.text()));
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  const info = await page.evaluate(() => window.ready);
  const stage = await page.$('#stage');
  if (mode === 'eventos') {
    fs.writeFileSync(out, JSON.stringify(info.events, null, 1));
  } else if (mode === 'previa') {
    fs.mkdirSync(out, { recursive: true });
    for (const t of a.split(',').map(Number)) {
      await page.evaluate((t) => window.render(t), t);
      await stage.screenshot({ path: `${out}/t${t.toFixed(2).padStart(6, '0')}.png` });
    }
  } else {
    const fps = Number(a || 30), t0 = Number(b || 0), t1 = Number(c || info.total);
    fs.mkdirSync(out, { recursive: true });
    const n0 = Math.round(t0 * fps), n1 = Math.round(t1 * fps);
    for (let n = n0; n < n1; n++) {
      await page.evaluate((t) => window.render(t), n / fps);
      await stage.screenshot({ path: `${out}/f${String(n).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 94 });
      if (n % 150 === 0) console.log('quadro', n, 'de', n1);
    }
  }
  await browser.close();
  srv.close();
})();
