/**
 * Tira do cardápio os 3 itens que o dono riscou no cardápio impresso novo (confirmado por
 * ele em 10/12/2026):
 *
 *   - Produto  "Doce de Leite (Frapê)"  (Sucos)
 *   - Adicional "Groselha"              (Sucos)
 *   - Produto  "Coca-Cola 290ml"        (Bebidas)
 *
 * Mesmo critério de segurança do resto dos scripts (ver split-bombom-additionals): item já
 * vendido alguma vez é ARQUIVADO (deletedAt + fora do cardápio), para não levar junto o
 * item do pedido antigo — inclusive venda já paga. Item que nunca foi vendido é apagado.
 *
 * Idempotente: rodar de novo não falha se já tiver saído.
 *
 * Uso:
 *   node dist/scripts/remove-itens-fora-cardapio-dez-2026-rei-do-suco.js --slug=rei-do-suco --dry-run
 *   node dist/scripts/remove-itens-fora-cardapio-dez-2026-rei-do-suco.js --slug=rei-do-suco
 */
import { PrismaClient } from '@prisma/client';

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

// [tabela, nomes aceitos no banco, categoria esperada (só para a mensagem)]
const ALVOS: { table: 'product' | 'additional'; names: string[]; where: string }[] = [
  { table: 'product', names: ['Doce de Leite (Frapê)', 'Frapê Doce de Leite'], where: 'Sucos' },
  { table: 'additional', names: ['Groselha'], where: 'Sucos' },
  { table: 'product', names: ['Coca-Cola 290ml', 'Coca-Cola 290 ml'], where: 'Bebidas' },
];

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const slug = typeof args.slug === 'string' ? args.slug : '';
  const dry = !!args['dry-run'];
  if (!slug) {
    console.error('Uso: node dist/scripts/remove-itens-fora-cardapio-dez-2026-rei-do-suco.js --slug=rei-do-suco [--dry-run]');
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
  const catName = new Map(categories.map((c) => [c.id, c.name]));

  for (const alvo of ALVOS) {
    const matches = alvo.names.map(norm);
    const label = `${alvo.names[0]} (${alvo.where})`;
    if (alvo.table === 'product') {
      const found = (await prisma.product.findMany({ where: { restaurantId: rid, deletedAt: null } })).filter((p) =>
        matches.includes(norm(p.name)),
      );
      if (found.length === 0) {
        console.log(`  ${label}: já não está no cardápio.`);
        continue;
      }
      for (const p of found) {
        const used = await prisma.orderItem.count({ where: { productId: p.id } });
        console.log(`  ${used ? 'arquiva' : 'apaga'} produto "${p.name}" (${catName.get(p.categoryId) ?? '?'})${used ? ` — já vendido ${used}x` : ''}`);
        if (dry) continue;
        if (used) {
          await prisma.product.update({
            where: { id: p.id },
            data: { deletedAt: new Date(), available: false, ingredients: { set: [] }, optionalIngredients: { set: [] } },
          });
        } else {
          await prisma.product.delete({ where: { id: p.id } });
        }
      }
    } else {
      const found = (await prisma.additional.findMany({ where: { restaurantId: rid, deletedAt: null } })).filter((a) =>
        matches.includes(norm(a.name)),
      );
      if (found.length === 0) {
        console.log(`  ${label}: já não está no cardápio.`);
        continue;
      }
      for (const a of found) {
        const used = await prisma.orderItemAdditional.count({ where: { additionalId: a.id } });
        console.log(`  ${used ? 'arquiva' : 'apaga'} adicional "${a.name}" (${catName.get(a.categoryId ?? '') ?? '?'})${used ? ` — já vendido ${used}x` : ''}`);
        if (dry) continue;
        if (used) {
          await prisma.additional.update({
            where: { id: a.id },
            data: { deletedAt: new Date(), active: false, ingredients: { set: [] } },
          });
        } else {
          await prisma.additional.delete({ where: { id: a.id } });
        }
      }
    }
  }

  console.log(dry ? '\nSimulação concluída. Rode sem --dry-run para gravar.' : '\nPronto.');
}

main()
  .catch((e) => {
    console.error('Erro:', e?.message ?? e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
