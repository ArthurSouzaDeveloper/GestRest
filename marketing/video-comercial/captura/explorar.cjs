// Captura de reconhecimento: uma imagem de cada tela do painel (dados de demonstração).
const { chromium } = require('playwright');
const OUT = process.argv[2] || '/tmp/cap';
const BASE = 'http://127.0.0.1:5173';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-05T20:41:00-03:00') });
  await page.goto(BASE + '/login');
  await page.fill('input[type=email]', 'admin@gestrest.com');
  await page.fill('input[type=password]', '123456');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  for (const r of ['/', '/cozinha', '/suqueiros', '/caixa', '/produtos', '/entregas', '/relatorios', '/usuarios', '/clientes', '/estoque', '/compras', '/custos', '/financeiro', '/auditoria', '/motoboy']) {
    await page.goto(BASE + r); await page.waitForTimeout(1800);
    await page.screenshot({ path: `${OUT}/${r === '/' ? 'home' : r.slice(1)}.png` });
  }
  await page.goto(BASE + '/pedido/rei-do-suco'); await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/site.png` });
  await b.close();
})();
