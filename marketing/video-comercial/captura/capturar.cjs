// Grava as telas REAIS do GestRest (rodando local, dados de demonstração) que o vídeo usa.
// Cada passo salva um PNG em alta (DPR 2) e as caixas dos elementos que o vídeo destaca
// (botões clicados, cards em foco) em boxes.json, em pixels CSS da tela.
//
// Uso: node capturar.cjs <pasta-de-saida>
const { chromium, devices } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');

const OUT = process.argv[2] || '/tmp/shots';
const BASE = 'http://127.0.0.1:5173';
const NOW = new Date('2026-12-05T20:41:00-03:00');
fs.mkdirSync(OUT, { recursive: true });
const boxes = {};
const sql = (q) => execSync(`psql -h /tmp/pg -U gestrest gestrest -q -c "${q.replace(/"/g, '\\"')}"`);

async function bb(loc) {
  const b = await loc.first().boundingBox();
  return b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null;
}
async function shot(page, name, marks = {}, opts = {}) {
  await page.waitForTimeout(opts.wait ?? 700);
  await page.mouse.move(-10, -10);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: !!opts.full });
  const m = {};
  for (const [k, loc] of Object.entries(marks)) {
    try { m[k] = await bb(loc); } catch { m[k] = null; }
  }
  const vp = page.viewportSize();
  boxes[name] = { w: vp.width, h: opts.full ? await page.evaluate(() => document.documentElement.scrollHeight) : vp.height, marks: m };
  console.log('ok', name);
}


// Para cada rótulo (ex.: "Entrou"), acha o card e o número grande dele: caixa do card,
// caixa do número e o texto do número — o vídeo faz a contagem em cima deste número real.
async function kpis(page, labels) {
  return page.evaluate((labels) => {
    const out = {};
    const all = [...document.querySelectorAll('body *')];
    for (const label of labels) {
      const el = all.find((e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === label.toLowerCase());
      if (!el) continue;
      let card = el; for (let i = 0; i < 4 && card.parentElement; i++) { card = card.parentElement; if (card.getBoundingClientRect().height > 60) break; }
      let best = null, size = 0;
      for (const c of card.querySelectorAll('*')) {
        if (c.children.length) continue;
        const fs = parseFloat(getComputedStyle(c).fontSize);
        if (/\d/.test(c.textContent) && fs > size) { size = fs; best = c; }
      }
      const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y + scrollY), Math.round(b.width), Math.round(b.height)]; };
      out[label] = { card: r(card), value: best ? r(best) : null, text: best ? best.textContent.trim() : null,
        color: best ? getComputedStyle(best).color : null, size, weight: best ? getComputedStyle(best).fontWeight : null };
    }
    return out;
  }, labels);
}
// Colunas de uma tabela pelo título (th): x/largura da coluna, y/altura da tabela.
async function cols(page, names) {
  return page.evaluate((names) => {
    const out = {};
    const t = document.querySelector('table'); if (!t) return out;
    const tb = t.getBoundingClientRect();
    for (const th of t.querySelectorAll('th')) {
      const n = th.textContent.trim().toLowerCase();
      for (const want of names) if (n === want.toLowerCase()) {
        const b = th.getBoundingClientRect();
        out[want] = [Math.round(b.x), Math.round(tb.y + scrollY), Math.round(b.width), Math.round(tb.height)];
      }
    }
    out._rows = [...t.querySelectorAll('tbody tr')].slice(0, 12).map((tr) => { const b = tr.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y + scrollY), Math.round(b.width), Math.round(b.height)]; });
    return out;
  }, names);
}
// Caixa de um bloco pelo título que ele tem dentro (em coordenadas da página inteira).
async function blocks(page, titles) {
  return page.evaluate((titles) => {
    const out = {};
    const all = [...document.querySelectorAll('body *')];
    for (const t of titles) {
      const el = all.find((e) => e.children.length === 0 && e.textContent.trim() === t);
      if (!el) continue;
      const card = el.closest('.card') || el.parentElement;
      const b = card.getBoundingClientRect();
      out[t] = [Math.round(b.x), Math.round(b.y + scrollY), Math.round(b.width), Math.round(b.height)];
    }
    return out;
  }, titles);
}
const extra = {};
(async () => {
  const browser = await chromium.launch();
  const desk = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const page = await desk.newPage();
  page.on('dialog', (d) => d.accept());
  await page.clock.install({ time: NOW });
  await page.goto(BASE + '/login');
  await page.waitForTimeout(800);
  await shot(page, 'login');
  await page.fill('input[type=email]', 'admin@gestrest.com');
  await page.fill('input[type=password]', '123456');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);

  // ── Visão geral ──
  await shot(page, 'dash', {
    online: page.getByText('Pedidos online', { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded")][1]'),
    kpis: page.getByText('Faturamento hoje').locator('xpath=ancestor::div[contains(@class,"grid")][1]'),
    agora: page.getByText('Agora na operação').locator('xpath=ancestor::section[1] | ancestor::div[contains(@class,"rounded")][1]'),
    atividade: page.getByText('Atividade recente').locator('xpath=ancestor::div[contains(@class,"rounded")][1]'),
    vendidos: page.getByText(/Mais vendidos/).locator('xpath=ancestor::div[contains(@class,"rounded")][1]'),
    sidebar: page.locator('aside').first(),
    navCozinha: page.locator('aside').getByText('Cozinha', { exact: true }),
  }, { wait: 1500 });

  extra.dash = { kpis: await kpis(page, ['Faturamento hoje', 'Ticket médio hoje', 'Últimos 7 dias', 'Últimos 30 dias', 'Cancelados hoje']),
    blocks: await blocks(page, ['Agora na operação', 'Atividade recente', 'Mais vendidos · 30 dias']) };
  // ── Cozinha antes do pedido novo ──
  await page.goto(BASE + '/cozinha');
  await shot(page, 'kitchen0', {
    online: page.getByText('Pedidos Online'),
    tabs: page.getByRole('button', { name: /Em preparo/ }).locator('xpath=..'),
    cozinha: page.getByText('Cozinha', { exact: true }).last(),
  }, { wait: 1500 });

  // ── Cliente faz o pedido pelo celular ──
  const phone = await browser.newContext({ ...devices['iPhone 13'], locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const m = await phone.newPage();
  await m.clock.install({ time: NOW });
  await m.goto(BASE + '/pedido/rei-do-suco');
  await shot(m, 'm1', { retirada: m.getByText('Retirada', { exact: true }), comecar: m.getByText('Começar pedido') }, { wait: 2000 });
  await m.getByText('Retirada', { exact: true }).click();
  await m.getByText('Começar pedido').click();
  await m.waitForTimeout(600);
  await shot(m, 'm2a', { nome: m.getByPlaceholder('Seu nome'), tel: m.getByPlaceholder('(21) 9 9999-9999') });
  await m.getByPlaceholder('Seu nome').pressSequentially('Marina Alves', { delay: 20 });
  await m.getByPlaceholder('(21) 9 9999-9999').pressSequentially('19991234567', { delay: 20 });
  const cont = m.locator('button:visible', { hasText: 'Continuar para o cardápio' });
  await shot(m, 'm2b', { continuar: cont });
  await cont.click();
  await shot(m, 'm3', { prod: m.locator('div', { hasText: /^3 Queijos/ }).locator('button').last() }, { wait: 1500 });
  await m.locator('div', { hasText: /^3 Queijos/ }).locator('button').last().click();
  await shot(m, 'm4', { salvar: m.getByRole('button', { name: 'Salvar' }) });
  await m.getByRole('button', { name: 'Salvar' }).click();
  // um suco também
  await m.getByRole('button', { name: /Sucos e Bebidas/ }).click();
  await m.waitForTimeout(800);
  await shot(m, 'm5', { carrinho: m.getByRole('button', { name: /Ver carrinho/ }), sucos: m.getByRole('button', { name: /Sucos e Bebidas/ }) });
  await m.getByRole('button', { name: /Ver carrinho/ }).click();
  await shot(m, 'm6', { continuar: m.getByRole('button', { name: /Continuar/ }) });
  await m.getByRole('button', { name: /Continuar/ }).click();
  await m.waitForTimeout(500);
  await m.getByText('Cartão de Crédito').click();
  await shot(m, 'm7', { credito: m.getByText('Cartão de Crédito'), continuar: m.getByRole('button', { name: /^Continuar/ }) });
  await m.getByRole('button', { name: /^Continuar/ }).click();
  await shot(m, 'm8', { fazer: m.getByRole('button', { name: /Fazer Pedido/ }) });
  await m.getByRole('button', { name: /Fazer Pedido/ }).click();
  await shot(m, 'm9', {}, { wait: 1800 });
  sql("update orders set \"createdAt\"=timestamp '2026-12-05 23:41', \"openedAt\"=timestamp '2026-12-05 23:41' where number=(select max(number) from orders)");
  sql("update order_items set \"createdAt\"=timestamp '2026-12-05 23:41' where \"orderId\"=(select id from orders where number=(select max(number) from orders))");

  // site no computador, para a cena do Rei do Suco
  const site = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const sp = await site.newPage();
  await sp.clock.install({ time: NOW });
  await sp.goto(BASE + '/pedido/rei-do-suco');
  await shot(sp, 'siteDesk', {}, { wait: 2000 });

  // ── Cozinha recebe, aceita, conclui, entrega ──
  await page.reload();
  const novo = page.getByRole('button', { name: 'Aceitar Pedido' });
  await shot(page, 'kitchen1', { aceitar: novo, card: page.locator('div.card').filter({ has: novo }).first() }, { wait: 1500 });
  await novo.click();
  await page.waitForTimeout(1500);
  const num = String(execSync(`psql -h /tmp/pg -U gestrest gestrest -tA -c "select max(number) from orders"`)).trim();
  const online = (n) => page.locator('div.card').filter({ has: page.getByText(`#${n}`, { exact: true }) }).first();
  const fila = page.locator('article').filter({ has: page.getByText(`#${num}`, { exact: true }) }).first();
  await shot(page, 'kitchen2', {
    cardOnline: online(num),
    cardFila: fila,
    concluir: fila.getByRole('button', { name: /Concluir pedido/ }),
  }, { wait: 1200 });
  await fila.scrollIntoViewIfNeeded();
  await shot(page, 'kitchen2b', { cardFila: fila, concluir: fila.getByRole('button', { name: /Concluir pedido/ }) }, { wait: 500 });
  await fila.getByRole('button', { name: /Concluir pedido/ }).click();
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'kitchen3', { prontos: page.getByRole('button', { name: /^Prontos/ }) });
  await page.getByRole('button', { name: /^Prontos/ }).click();
  await shot(page, 'kitchen4', { card: online(num), acao: online(num).getByRole('button', { name: 'Marcar Entregue' }) });
  await online(num).getByRole('button', { name: 'Marcar Entregue' }).click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /^Concluídos/ }).click();
  await shot(page, 'kitchen5', { card: online(num) });

  // ── Cardápio ──
  await page.goto(BASE + '/produtos');
  const linha = page.locator('tr', { hasText: '3 Queijos' }).first();
  await shot(page, 'menu1', {
    tabela: page.locator('table').first(),
    linha,
    lapis: linha.locator('button').last(),
    tabs: page.locator('button', { hasText: 'Sabores e adicionais' }).first().locator('xpath=..'),
    novo: page.getByRole('button', { name: /Novo produto/ }),
    situacao: linha.locator('td').nth(5),
  }, { wait: 1500 });
  extra.menu1 = await cols(page, ['Produto', 'Categoria', 'Preço', 'Preparo', 'Situação', 'Novidade']);
  await linha.locator('button').last().click();
  await shot(page, 'menu2', { modal: page.locator('[role=dialog], .fixed .rounded-xl, .fixed .rounded-2xl').last() }, { wait: 1000 });
  await page.goto(BASE + '/produtos');
  await page.waitForTimeout(1200);
  await page.locator('button', { hasText: 'Sabores e adicionais' }).first().click();
  await shot(page, 'menu3', { tabela: page.locator('table').first() });
  await page.locator('button', { hasText: /^Insumos/ }).first().click();
  await shot(page, 'menu4', { tabela: page.locator('table').first() });

  // ── Estoque, compras, custos ──
  await page.goto(BASE + '/estoque');
  await page.getByText('Só o que precisa repor').click().catch(() => {});
  await shot(page, 'stock1', { tabela: page.locator('table').first(), alerta: page.getByText(/no mínimo ou abaixo/) }, { wait: 1200 });
  await page.getByText('Só o que precisa repor').click().catch(() => {});
  await shot(page, 'stock0', { tabela: page.locator('table').first() }, { wait: 800 });
  const lar = page.locator('tr', { hasText: 'Laranja' }).first();
  await lar.getByText('Extrato').click().catch(() => {});
  await shot(page, 'stock2', {}, { wait: 1000 });
  await page.goto(BASE + '/compras');
  await shot(page, 'buy1', { tabela: page.locator('table').first() }, { wait: 1200 });
  await page.goto(BASE + '/custos');
  await shot(page, 'cost1', {
    kpis: page.getByText(/^Vendido$/i).first().locator('xpath=ancestor::div[contains(@class,"grid")][1]'),
    falta: page.getByText(/Falta cadastrar/).locator('xpath=ancestor::div[contains(@class,"rounded")][1]'),
    ficha: page.getByText(/Ficha técnica/).first(),
  }, { wait: 1500 });
  await shot(page, 'cost1full', {}, { full: true });
  extra.cost1 = { kpis: await kpis(page, ['Vendido', 'Custo da mercadoria', 'CMV', 'Cobertura']), blocks: await blocks(page, ['Ficha técnica por produto']) };

  // ── Financeiro (senha própria) ──
  await page.goto(BASE + '/financeiro');
  const pwd = page.locator('input[type=password]');
  await shot(page, 'fin0', { campo: pwd, cadeado: page.getByText('Financeiro bloqueado') }, { wait: 1200 });
  const senha = 'demo1234';
  for (let i = 1; i <= senha.length; i += 2) {
    await pwd.fill(senha.slice(0, i + 1));
    await shot(page, `fin0_${i}`, {}, { wait: 80 });
  }
  const entrar = page.getByRole('button', { name: 'Entrar' });
  await shot(page, 'fin0_btn', { entrar });
  await entrar.click();
  await shot(page, 'fin1', {
    kpis: page.getByText(/^Entrou$/i).first().locator('xpath=ancestor::div[contains(@class,"grid")][1]'),
    entrou: page.getByText(/^Entrou$/i).first().locator('xpath=..'),
    saiu: page.getByText(/^Saiu$/i).first().locator('xpath=..'),
    sobrou: page.getByText(/Sobrou/i).first().locator('xpath=..'),
    apagar: page.getByText(/^A pagar$/i).first().locator('xpath=..'),
    paraonde: page.getByText(/Para onde foi/).locator('xpath=ancestor::div[contains(@class,"rounded")][1]'),
    dia: page.getByText(/^Dia a dia$/).locator('xpath=ancestor::div[contains(@class,"rounded")][1]'),
  }, { wait: 1800 });
  await shot(page, 'fin1full', {}, { full: true });
  extra.fin1 = { kpis: await kpis(page, ['Entrou', 'Saiu', 'Sobrou no caixa', 'A pagar']), blocks: await blocks(page, ['Para onde foi o dinheiro', 'Dia a dia', 'Contas a pagar']) };

  // ── Relatórios ──
  await page.goto(BASE + '/relatorios');
  await page.waitForTimeout(1200);
  if (await page.locator('input[type=password]').count()) {
    await page.locator('input[type=password]').fill(senha);
    await page.getByRole('button', { name: 'Entrar' }).click();
  }
  await page.getByRole('button', { name: /^7 dias$|^30 dias$/ }).last().click().catch(() => {});
  await shot(page, 'rep1', {
    kpis: page.getByText(/^Faturamento$/i).first().locator('xpath=ancestor::div[contains(@class,"grid")][1]'),
  }, { wait: 1800 });
  await shot(page, 'rep1full', {}, { full: true });
  extra.rep1 = { kpis: await kpis(page, ['Faturamento', 'Ticket médio', 'Taxas de entrega', 'Desconto dado']),
    blocks: await blocks(page, ['Dia a dia', 'Por horário', 'Por canal', 'Por forma de pagamento', 'Mais vendidos', 'Por aba do cardápio']) };

  // ── Equipe e auditoria ──
  await page.goto(BASE + '/usuarios');
  await shot(page, 'team1', { tabela: page.locator('table').first(), perfis: page.locator('table').first().locator('td:nth-child(3)').first() }, { wait: 1200 });
  extra.team1 = await cols(page, ['Nome', 'E-mail', 'Perfil', 'Ativo']);
  const caixa = page.locator('tr', { hasText: 'caixa@' }).first();
  await caixa.locator('button').first().click().catch(() => {});
  await shot(page, 'team2', {}, { wait: 900 });
  await page.keyboard.press('Escape');
  // a auditoria grava com o relógio do motor do Prisma: alinha os registros desta gravação
  sql("update audit_logs set \"createdAt\" = timestamp '2026-12-05 23:41' + (\"createdAt\" - (select min(\"createdAt\") from audit_logs where \"createdAt\" between '2026-12-05 12:00' and '2026-12-05 21:00')) where \"createdAt\" between '2026-12-05 12:00' and '2026-12-05 21:00'");
  await page.goto(BASE + '/auditoria');
  await shot(page, 'audit1', { tabela: page.locator('table').first() }, { wait: 1500 });
  extra.audit1 = await cols(page, ['Data/hora', 'Usuário', 'Ação', 'Detalhes']);

  // painel no celular (menu do dono)
  const pm = await browser.newContext({ ...devices['iPhone 13'], locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const pmp = await pm.newPage();
  await pmp.clock.install({ time: NOW });
  await pmp.goto(BASE + '/login');
  await pmp.fill('input[type=email]', 'admin@gestrest.com');
  await pmp.fill('input[type=password]', '123456');
  await pmp.keyboard.press('Enter');
  await pmp.waitForTimeout(2000);
  await pmp.goto(BASE + '/cozinha');
  await shot(pmp, 'mKitchen', {}, { wait: 1500 });

  fs.writeFileSync(`${OUT}/boxes.json`, JSON.stringify(boxes, null, 1));
  fs.writeFileSync(`${OUT}/extra.json`, JSON.stringify(extra, null, 1));
  await browser.close();
})().catch((e) => { console.error(e); fs.writeFileSync(`${OUT}/boxes.json`, JSON.stringify(boxes, null, 1)); process.exit(1); });
