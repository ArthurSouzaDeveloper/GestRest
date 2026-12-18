/**
 * Preços do cardápio impresso novo de "O Rei do Suco" (fotos mandadas pelo dono em
 * 09/12/2026, preços novos escritos à mão por cima dos antigos). Só troca o PREÇO de quem
 * já existe: não cria, não apaga, não muda nome, descrição nem disponibilidade.
 *
 * Onde cada preço mora no banco:
 *  - Sucos: um produto por combinação "Fruta (Base)" na categoria Sucos.
 *  - Pastéis salgados simples: adicional BASE (sabor do "Monte o Seu Pastel").
 *  - "Adicione ingredientes": adicional ADDON, nos pastéis salgados E na Mini Pizza Salgada.
 *  - Pastéis doces: produto + adicional BASE com o mesmo nome (Monte o Seu Pastel Doce).
 *  - Mini pizzas (salgadas e doces): produto + adicional BASE com o mesmo nome (sabor do
 *    antigo "Monte a Sua Mini Pizza"). Até 15/12/2026 o script só mexia no produto e o
 *    sabor ficava com o preço antigo (ex.: Sensação R$15,50 em vez de R$16,00).
 *  - Adicionais de suco e de açaí: adicional ADDON da categoria.
 *
 * Os 6 preços que ficaram ilegíveis na foto foram confirmados pelo dono em 10/12/2026:
 * pastel de Frango e de Lombo R$15, Manga e Melancia com leite R$15, Salada de Frutas com
 * leite R$18,50 e mini pizza doce Sensação R$16 — nenhum item fica de fora.
 *
 * 18/12/2026: conferido contra o cardápio impresso final (R/2027). 5 preços mudaram em
 * relação às fotos de 09/12: Cajá (Água) 14,50, Uva (Laranja) 14,50, Tomate Seco 4,50,
 * Salada de Frutas (Leite) 18,00 e mini pizza doce Sensação 15,50.
 *
 * No fim sai a lista do que está à venda nessas categorias e não aparece no cardápio novo
 * (fica com o preço de hoje). Os 3 itens riscados pelo dono saem por outro script:
 * remove-itens-fora-cardapio-dez-2026-rei-do-suco.ts.
 *
 * Uso:
 *   node dist/scripts/update-prices-cardapio-dez-2026-rei-do-suco.js --slug=rei-do-suco --dry-run
 *   node dist/scripts/update-prices-cardapio-dez-2026-rei-do-suco.js --slug=rei-do-suco
 */
import { AdditionalKind, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

function parseArgs(argv: string[]) {
  const out: Record<string, string | true> = {};
  for (const raw of argv) {
    const m = raw.match(/^--([a-zA-Z-]+)(?:=(.*))?$/);
    if (m) out[m[1].toLowerCase()] = m[2] ?? true;
  }
  return out;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// ─── categorias ──────────────────────────────────────────────
type CatKey = 'sucos' | 'bebidas' | 'acai' | 'salgados' | 'doces' | 'miniSalgada' | 'miniDoce';
const CAT_MATCH: Record<CatKey, (n: string) => boolean> = {
  sucos: (n) => n === 'sucos',
  bebidas: (n) => n === 'bebidas',
  acai: (n) => n.includes('acai'),
  salgados: (n) => n.includes('sugest') || n.includes('pasteis salgados'),
  doces: (n) => n === 'pasteis doces',
  miniSalgada: (n) => n.includes('mini pizza salgada'),
  miniDoce: (n) => n.includes('mini pizza doce'),
};

// ─── tabela de preços novos ──────────────────────────────────
type Target = 'product' | 'base' | 'addon' | 'product+base';
type Item = {
  section: string;
  cats: CatKey[];
  target: Target;
  names: string[]; // primeiro = como está no cardápio; os outros = nomes aceitos no banco
  price: number | null; // null = não deu pra ler com certeza, não grava
  note?: string;
};
const ITEMS: Item[] = [];
const add = (section: string, cats: CatKey[], target: Target, rows: [string | string[], number | null, string?][]) => {
  for (const [n, price, note] of rows) {
    ITEMS.push({ section, cats, target, names: Array.isArray(n) ? n : [n], price, note });
  }
};

// Sucos 500 ml: Água, Laranja, Leite, Frapê, Vinho (null = não vendido ou duvidoso)
const BASES = ['Água', 'Laranja', 'Leite', 'Frapê', 'Vinho'];
type Cell = number | null | [null, string];
const SUCOS: [string, Cell[]][] = [
  ['Detox', [14.5, 15.5, 15.0, 18.5, 20.0]],
  ['Salada de Frutas', [null, 18.0, 18.0, 22.5, 23.0]],
  ['Salada Mista', [16.0, 18.0, 18.0, 22.5, 24.0]],
  ['Abacaxi', [13.5, 14.5, 14.5, 18.0, 20.0]],
  ['Abacaxi com Hortelã', [13.5, 15.0, 15.0, 18.0, 20.0]],
  ['Açaí', [16.0, 18.0, 18.0, 21.0, 23.0]],
  ['Acerola', [13.5, 14.0, 14.0, 17.5, 23.0]],
  ['Amora', [17.0, 19.0, 19.0, 23.5, 25.0]],
  ['Banana', [13.5, 14.0, 14.0, 17.0, 19.0]],
  ['Cajá', [14.5, 15.0, 15.0, 17.5, 18.5]],
  ['Caju', [14.0, 15.0, 15.0, 16.0, 18.5]],
  ['Coco', [14.5, 15.0, 15.0, 17.5, 19.0]],
  ['Cupuaçu', [14.5, 15.5, 15.5, 18.5, 20.0]],
  ['Framboesa', [19.5, 20.5, 20.5, 23.0, 24.0]],
  ['Goiaba', [14.0, 15.0, 15.0, 17.0, 21.0]],
  ['Graviola', [14.0, 15.0, 15.0, 18.0, 20.0]],
  ['Limão', [13.5, 14.5, 15.0, 17.0, 18.5]],
  ['Mamão', [14.0, 16.0, 16.0, 18.0, 20.0]],
  ['Manga', [14.0, 15.0, 15.0, 17.5, 19.0]],
  ['Maracujá', [14.5, 16.5, 16.5, 20.0, 21.0]],
  ['Melancia', [14.0, 15.0, 15.0, 18.0, 20.0]],
  ['Melão', [14.0, 15.0, 15.0, 18.0, 19.0]],
  ['Morango', [15.0, 17.5, 17.5, 20.0, 23.0]],
  ['Pêssego', [14.0, 15.0, 15.0, 18.0, 19.0]],
  ['Tamarindo', [14.0, 15.0, 15.0, 18.0, 19.0]],
  ['Tangerina', [14.0, 15.0, 15.0, 18.0, 19.0]],
  ['Uva', [14.0, 14.5, 15.0, 18.0, 19.0]],
];
type SucoItem = { fruit: string; base: string; price: number | null; note?: string };
const SUCO_ITEMS: SucoItem[] = [];
for (const [fruit, cells] of SUCOS) {
  cells.forEach((c, i) => {
    if (fruit === 'Salada de Frutas' && i === 0) return; // não tem com água
    if (Array.isArray(c)) SUCO_ITEMS.push({ fruit, base: BASES[i], price: null, note: c[1] });
    else SUCO_ITEMS.push({ fruit, base: BASES[i], price: c });
  });
}
SUCO_ITEMS.push({ fruit: 'Cappuccino', base: 'Frapê', price: 18.5 }); // Frappuccino
SUCO_ITEMS.push({ fruit: 'Ovomaltine', base: 'Frapê', price: 18.5 });

add('Adicionais de suco', ['sucos'], 'addon', [
  [['Bis (2 unidades) — Preto ou Branco', 'Bis (2 unidades)', 'Bis'], 3.0],
  ['Bombom Ouro Branco', 4.0],
  ['Bombom Sonho de Valsa', 4.0],
  [['Frutas (incluindo cenoura e beterraba)', 'Frutas', 'Fruta'], 1.0],
  ['Paçoquita', 2.5],
]);

add('Bebidas', ['bebidas'], 'product', [
  [['Água Mineral 500ml', 'Água Mineral 500 ml', 'Água Mineral'], 3.5],
  [['Água com Gás 500ml', 'Água com Gás 500 ml', 'Água com Gás'], 4.5],
  ['Água Tônica Lata', 6.5],
  ['Fanta Laranja Lata', 6.5],
  ['Fanta Uva Lata', 6.5],
  ['Guaraná Lata', 6.5],
  ['Coca-Cola Lata', 6.5],
  ['Coca-Cola Lata Zero', 6.5],
  ['Coca-Cola 600ml', 10.0],
  ['Coca-Cola 2L', 17.0],
  ['Coca-Cola 2L Zero', 18.0],
  ['Skol Lata', 6.5],
  ['Brahma Lata', 6.5],
  [['H2O (sabores)', 'H2O'], 7.5],
  ['Heineken', 8.5],
]);

add('Açaí e Cupuaçu no copo', ['acai'], 'product', [
  ['Açaí 500ml (Puro)', 19.5],
  ['Açaí 300ml (Puro)', 16.5],
  ['Cupuaçu 500ml (Puro)', 19.5],
  ['Cupuaçu 300ml (Puro)', 16.5],
  ['Casadinho (açaí e cupuaçu) 500ml', 20.0],
  ['Casadinho (açaí e cupuaçu) 300ml', 17.0],
]);

add('Adicionais do açaí', ['acai'], 'addon', [
  ['Banana', 3.0],
  ['Morango', 4.0],
  ['Granola', 2.5],
  ['Leite Condensado', 2.5],
  ['Leite em Pó', 3.5],
  ['Sucrilhos', 2.5],
  ['Confete', 3.5],
  ['Nutella', 7.5],
  ['Ovomaltine', 7.0],
  [['Sorvete (napolitano ou creme)', 'Sorvete'], 4.5],
  ['Paçoca', 2.5],
  ['Bombom Ouro Branco', 4.0],
  ['Bombom Sonho de Valsa', 4.0],
  ['Bis', 4.0],
  ['Cobertura', 1.5],
  ['Mel', 3.5],
]);

add('Pastéis salgados (sabor do Monte o Seu)', ['salgados'], 'base', [
  ['Salmão', 29.0],
  ['Linguiça', 15.0],
  ['Atum', 16.5],
  ['Pepperoni', 15.5],
  ['Brócolis', 14.5],
  ['Costela', 17.0],
  ['Calabresa', 15.0],
  ['Carne', 15.0],
  ['Carne Seca', 17.0],
  ['Camarão', 20.0],
  ['Frango', 15.0],
  ['Lombo', 15.0],
  ['Picanha', 19.5],
  ['Palmito', 15.0],
  ['Peito de Peru', 15.0],
  ['Pernil', 15.0],
  ['Pizza', 15.0],
  ['Presunto', 14.5],
  ['Mussarela', 15.0],
  ['Salame', 15.0],
  ['Salsicha', 14.5],
  ['Escarola', 14.5],
]);

add('Adicione ingredientes', ['salgados', 'miniSalgada'], 'addon', [
  ['Purê de Batata', 3.0],
  ['Molho de Alho', 2.5],
  ['Cream Cheese', 5.0],
  ['Cebola Caramelizada', 2.5],
  ['Cebola Defumada', 2.5],
  ['Alho Poró', 2.5],
  ['Pepperoni', 4.5],
  ['Alho Frito', 1.0],
  ['Azeitona Preta', 3.5],
  ['Azeitona Verde', 3.0],
  ['Bacon', 3.5],
  ['Batata Palha', 1.0],
  ['Catupiry', 4.0],
  ['Cebola', 1.0],
  ['Champignon', 4.0],
  ['Cheddar', 4.0],
  ['Ervilha', 1.0],
  ['Gorgonzola', 4.0],
  ['Milho', 1.0],
  ['Mussarela', 4.0],
  ['Orégano', 0.8],
  ['Ovo Cozido', 3.0],
  ['Parmesão', 4.0],
  ['Pimentão', 2.0],
  ['Provolone', 4.0],
  ['Pimenta Biquinho', 3.0],
  ['Tomate', 3.5],
  ['Tomate Seco', 4.5],
  ['Queijo Branco', 5.0],
  [['Vinagrete 200ml', 'Vinagrete'], 5.0],
]);

add('Sugestões da casa', ['salgados'], 'product', [
  ['Pastemaki', 39.5],
  ['Marguerita', 17.0],
  ['Caipira', 19.5],
  ['Churrasco do Rei', 26.0],
  ['Parmegiana do Rei', 24.0],
  ['Medalhão de Frango', 20.0],
  ['Churrasco do Rei 2', 19.0],
  ['Escarola da Casa', 17.0],
  ['Atum do Rei', 19.0],
  ['Nobre', 18.0],
  ['Clássico', 19.0],
  ['Catupperoni', 18.0],
  ['À Moda da Casa', 21.0],
  ['Costela do Rei', 23.0],
  ['Cocoricó', 19.0],
  ['Especial Vegetariano', 21.0],
  ['Estrogonofe de Frango', 19.0],
  ['Especial do Chefe', 22.0],
  ['Especial da Casa', 26.0],
  ['Escondidinho', 22.0],
  ['Frango Especial', 18.0],
  ['Hot Dog', 18.0],
  ['Nacho com Queijo', 18.0],
  ['Pastel X Burguer', 28.0],
  ['2 Queijos', 19.0],
  ['3 Queijos', 20.5],
  ['4 Queijos', 24.0],
  ['5 Queijos', 27.0],
  ['X-Tudo', 26.0],
  ['Xadrez', 18.0],
]);

add('Pastéis doces', ['doces'], 'product+base', [
  ['Pistache', 21.0],
  ['Maçã com Banana, Leite Condensado e Canela', 16.5],
  ['Doce de Leite com Nozes', 19.0],
  ['Especial de Banana com Açaí', 21.0],
  ['Meio Amargo', 18.0],
  ['Cappuccino', 17.0],
  ['Galak com Morango', 19.5],
  ['Ovomaltine com Ninho', 18.5],
  ['Trento Maracujá', 16.5],
  ['Trento Torta de Limão', 16.5],
  ['Banana, Canela e Leite Condensado', 16.0],
  ['Banana, Queijo e Canela', 16.0],
  ['Banana, Queijo e Goiabada', 17.0],
  ['Mineirinho', 19.0],
  ['Bis Branco', 17.0],
  ['Bis Preto', 17.0],
  ['Bombom Ouro Branco', 17.0],
  ['Bombom Sonho de Valsa', 17.0],
  ['Brigadeiro', 16.0],
  ['Caribe', 16.5],
  ['Charge', 17.0],
  ['Choco Ninho', 17.0],
  ['Chocoim', 17.0],
  ['Chocolate Branco, Leite em Pó e Morango', 20.0],
  ['Chocolate Preto com Paçoca', 16.5],
  ['Chocolate Preto com Confetes de Chocolate', 16.5],
  ['Chocomisto', 16.5],
  ['Choquito', 16.5],
  ['Doce de Leite com Coco', 16.5],
  ['Doce de Leite com Queijo', 17.0],
  ['Ferrero Rocher', 26.0],
  ['Floresta Negra', 19.0],
  ['Kit Kat', 17.0],
  ['Merengue', 16.5],
  ['Negresco', 17.0],
  ['Nutella', 20.0],
  ['Nutella com Ninho', 20.0],
  ['Prestígio', 17.5],
  ['Romeu e Julieta', 17.0],
  ['Sensação', 18.5],
  ['Suflair com Doce de Leite', 18.5],
  ['Suflair', 18.0],
  ['Talento', 20.0],
]);
add('Sorvete adicional', ['doces', 'miniDoce'], 'addon', [
  [['Sorvete Adicional (2 bolas, creme ou napolitano)', 'Sorvete Adicional'], 9.0],
]);

add('Mini pizzas salgadas', ['miniSalgada'], 'product+base', [
  ['Peito de Peru, Alho Poró, Mussarela e Cream Cheese', 17.5],
  ['Pepperoni, Mussarela e Catupiry', 17.0],
  ['Atum em Pedaços, Cebola, Orégano e Mussarela', 17.0],
  ['Calabresa, Cebola, Mussarela e Tomate', 17.0],
  ['Frango, Catupiry e Mussarela', 17.0],
  ['Frango, Mussarela, Milho e Ervilha', 17.0],
  ['Palmito com Mussarela', 17.0],
  ['Peito de Peru, Catupiry, Tomate e Mussarela', 17.0],
  ['Presunto, Mussarela, Tomate, Ovo e Orégano', 17.0],
  ['Quatro Queijos', 17.0],
  ['Mussarela, Bacon e Tomate', 17.0],
  ['Salame com Mussarela', 17.0],
]);

add('Mini pizzas doces', ['miniDoce'], 'product+base', [
  ['Chocolate Preto com Paçoca', 15.5],
  ['Chocolate Branco com Negresco', 15.5],
  [['Ferrero Rocher com Nutella', 'Ferreiro Rocher com Nutella'], 24.0],
  ['Brigadeiro', 15.0],
  ['Chocolate Preto com Confete', 15.0],
  ['Prestígio', 15.0],
  ['Sensação', 15.5],
  [['Banoffe (banana, doce de leite, canela e chantilly)', 'Banoffe'], 17.0],
]);
add('Dica do chefe', ['miniDoce'], 'addon', [
  [['Dica do Chefe (bola de sorvete = Grand Gateau)', 'Dica do Chefe'], 7.0],
]);

// ─── execução ────────────────────────────────────────────────
const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;
const sameName = (dbName: string, names: string[]) => names.some((n) => norm(n) === norm(dbName));
const fruitKey = (name: string) => norm(name.split(' (')[0]);
const baseKey = (name: string) => {
  const m = name.match(/\(([^()]*)\)\s*$/);
  return m ? norm(m[1]) : '';
};

type Row = { id: string; name: string; price: unknown; categoryId: string | null; table: 'product' | 'additional'; active: boolean; kind?: AdditionalKind };

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const slug = typeof args.slug === 'string' ? args.slug : '';
  const dry = !!args['dry-run'];
  if (!slug) {
    console.error('Uso: node dist/scripts/update-prices-cardapio-dez-2026-rei-do-suco.js --slug=rei-do-suco [--dry-run]');
    process.exit(1);
  }
  const restaurant = await prisma.restaurant.findUnique({ where: { slug } });
  if (!restaurant) {
    console.error(`Nenhum restaurante encontrado com o slug "${slug}".`);
    process.exit(1);
  }
  const rid = restaurant.id;
  if (dry) console.log('*** SIMULAÇÃO (--dry-run): nada será gravado ***\n');

  const categories = await prisma.category.findMany({ where: { restaurantId: rid } });
  const catIds: Record<CatKey, string[]> = { sucos: [], bebidas: [], acai: [], salgados: [], doces: [], miniSalgada: [], miniDoce: [] };
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  for (const c of categories) {
    for (const key of Object.keys(CAT_MATCH) as CatKey[]) if (CAT_MATCH[key](norm(c.name))) catIds[key].push(c.id);
  }
  for (const key of Object.keys(catIds) as CatKey[]) {
    if (catIds[key].length === 0) console.warn(`[aviso] nenhuma categoria encontrada para "${key}"`);
  }
  const allCatIds = [...new Set(Object.values(catIds).flat())];

  const products: Row[] = (
    await prisma.product.findMany({ where: { restaurantId: rid, categoryId: { in: allCatIds }, deletedAt: null } })
  ).map((p) => ({ id: p.id, name: p.name, price: p.price, categoryId: p.categoryId, table: 'product', active: p.available }));
  const additionals: Row[] = (
    await prisma.additional.findMany({ where: { restaurantId: rid, categoryId: { in: allCatIds }, deletedAt: null } })
  ).map((a) => ({ id: a.id, name: a.name, price: a.price, categoryId: a.categoryId, table: 'additional', active: a.active, kind: a.kind }));

  const touched = new Set<string>();
  const changes: { row: Row; to: number }[] = [];
  const notFound: string[] = [];
  const doubts: string[] = [];
  let same = 0;

  const apply = (label: string, rows: Row[], price: number) => {
    for (const row of rows) {
      touched.add(row.id);
      const from = Number(row.price);
      const where = `${catName.get(row.categoryId ?? '') ?? '?'}${row.kind ? `, ${row.kind === 'BASE' ? 'sabor' : 'adicional'}` : ''}${row.active ? '' : ', fora do cardápio'}`;
      if (Math.abs(from - price) < 0.005) {
        same++;
        continue;
      }
      const arrow = price < from ? '  ⚠ BAIXOU' : '';
      console.log(`  ${row.name}  (${where}): ${brl(from)} → ${brl(price)}${arrow}`);
      changes.push({ row, to: price });
    }
    if (rows.length === 0) notFound.push(label);
  };

  // Sucos
  console.log('== Sucos 500 ml ==');
  const sucoProducts = products.filter((p) => catIds.sucos.includes(p.categoryId ?? ''));
  for (const s of SUCO_ITEMS) {
    const label = `Sucos: ${s.fruit} (${s.base})`;
    const rows = sucoProducts.filter((p) => fruitKey(p.name) === norm(s.fruit) && baseKey(p.name) === norm(s.base));
    if (s.price === null) {
      doubts.push(`${label} — ${s.note}`);
      rows.forEach((r) => touched.add(r.id));
      continue;
    }
    apply(label, rows, s.price);
  }

  let lastSection = '';
  for (const it of ITEMS) {
    if (it.section !== lastSection) {
      console.log(`\n== ${it.section} ==`);
      lastSection = it.section;
    }
    const ids = it.cats.flatMap((k) => catIds[k]);
    const inCats = (r: Row) => ids.includes(r.categoryId ?? '') && sameName(r.name, it.names);
    let rows: Row[] = [];
    if (it.target === 'product' || it.target === 'product+base') rows.push(...products.filter(inCats));
    if (it.target === 'base' || it.target === 'product+base')
      rows.push(...additionals.filter((a) => a.kind === AdditionalKind.BASE && inCats(a)));
    if (it.target === 'addon') rows.push(...additionals.filter((a) => a.kind === AdditionalKind.ADDON && inCats(a)));
    const label = `${it.section}: ${it.names[0]}`;
    if (it.price === null) {
      doubts.push(`${label} — ${it.note}`);
      rows.forEach((r) => touched.add(r.id));
      continue;
    }
    apply(label, rows, it.price);
  }

  console.log(`\nResumo: ${changes.length} preço(s) ${dry ? 'a mudar' : 'mudado(s)'}, ${same} já estava(m) com o preço novo.`);
  if (notFound.length) {
    console.log(`\nNÃO ACHEI NO BANCO (${notFound.length}) — conferir o nome no painel:`);
    notFound.forEach((n) => console.log(`  - ${n}`));
  }
  if (doubts.length) {
    console.log(`\nPULADOS, PREÇO DUVIDOSO NA FOTO (${doubts.length}) — confirmar com o dono:`);
    doubts.forEach((n) => console.log(`  - ${n}`));
  }
  const leftovers = [...products, ...additionals].filter((r) => r.active && !touched.has(r.id) && !(r.table === 'product' && Number(r.price) === 0));
  if (leftovers.length) {
    console.log(`\nÀ VENDA HOJE E FORA DO CARDÁPIO NOVO — ficam com o preço de hoje:`);
    const groups = new Map<string, string[]>();
    for (const r of leftovers) {
      const kind = r.table === 'product' ? 'produto' : r.kind === 'BASE' ? 'sabor' : 'adicional';
      const key = `${kind}|${r.name} ${brl(Number(r.price))}`;
      groups.set(key, [...(groups.get(key) ?? []), catName.get(r.categoryId ?? '') ?? '?']);
    }
    for (const [key, cats] of [...groups.entries()].sort()) {
      const [kind, label] = key.split('|');
      console.log(`  - ${kind}: ${label} (${cats.join(' + ')})`);
    }
  }

  if (dry) {
    console.log('\nSimulação concluída. Rode sem --dry-run para gravar.');
    return;
  }
  await prisma.$transaction(
    changes.map(({ row, to }) =>
      row.table === 'product'
        ? prisma.product.update({ where: { id: row.id }, data: { price: to } })
        : prisma.additional.update({ where: { id: row.id }, data: { price: to } }),
    ),
  );
  console.log('\nPronto: preços gravados.');
}

main()
  .catch((e) => {
    console.error('Erro:', e?.message ?? e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
