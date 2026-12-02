import { OrderStatus, ProductionStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AppError, NotFoundError } from '../../utils/errors';

/**
 * Ficha técnica (quanto de cada insumo uma unidade do produto consome), custo, margem e
 * CMV. A regra honesta que atravessa este arquivo: **nenhum número é apresentado como se
 * fosse exato quando ele não é**.
 *
 * - O custo de um produto vem da ficha técnica quando ela existe (acompanha o preço dos
 *   insumos sozinho) e, só na falta dela, do custo direto digitado no produto.
 * - Um produto sem ficha e sem custo não tem custo: ele fica de fora da conta e aparece na
 *   cobertura como descoberto, em vez de entrar valendo zero e puxar o CMV pra baixo.
 * - Todo retorno de CMV carrega a cobertura (quanto do que foi vendido tem custo
 *   conhecido). Sem isso o número parece medição e é estimativa.
 */

const dec = (value: unknown): number => Number(value);
const money = (n: number): number => Math.round(n * 100) / 100;

export interface RecipeLineInput {
  ingredientId: string;
  quantity: number;
}

/** Custo de uma unidade do produto pela ficha técnica, ou null se não há como saber. */
function recipeCost(
  lines: { quantity: unknown; ingredient: { cost: unknown } }[],
): { cost: number; complete: boolean } | null {
  if (lines.length === 0) return null;
  let cost = 0;
  let complete = true;
  for (const line of lines) {
    if (line.ingredient.cost === null || line.ingredient.cost === undefined) {
      // Insumo sem custo cadastrado: a ficha existe, mas o custo dela está incompleto.
      complete = false;
      continue;
    }
    cost += dec(line.quantity) * dec(line.ingredient.cost);
  }
  return { cost: Math.round(cost * 10000) / 10000, complete };
}

export const recipeService = {
  /** Ficha técnica de um produto, com o custo de cada linha. */
  async get(tenantId: string, productId: string) {
    const product = await prisma.product.findFirst({
      where: { id: productId, restaurantId: tenantId },
      select: {
        id: true,
        name: true,
        price: true,
        cost: true,
        recipeLines: {
          orderBy: { ingredient: { name: 'asc' } },
          select: {
            id: true,
            quantity: true,
            ingredient: { select: { id: true, name: true, unit: true, cost: true } },
          },
        },
      },
    });
    if (!product) throw new NotFoundError('Produto');

    const fromRecipe = recipeCost(product.recipeLines);
    const directCost = product.cost !== null ? dec(product.cost) : null;
    const unitCost = fromRecipe ? fromRecipe.cost : directCost;
    const price = dec(product.price);

    return {
      product: { id: product.id, name: product.name, price },
      lines: product.recipeLines.map((line) => ({
        id: line.id,
        quantity: dec(line.quantity),
        ingredient: {
          ...line.ingredient,
          cost: line.ingredient.cost !== null ? dec(line.ingredient.cost) : null,
        },
        lineCost:
          line.ingredient.cost !== null
            ? money(dec(line.quantity) * dec(line.ingredient.cost))
            : null,
      })),
      directCost,
      unitCost: unitCost !== null ? money(unitCost) : null,
      // De onde o custo saiu, pra tela poder dizer isso em vez de mostrar um número solto.
      costSource: fromRecipe ? 'recipe' : directCost !== null ? 'direct' : 'none',
      // Ficha existe mas algum insumo não tem custo: o custo acima está subestimado.
      costIncomplete: fromRecipe ? !fromRecipe.complete : false,
      margin:
        unitCost !== null && price > 0
          ? { value: money(price - unitCost), percent: Math.round(((price - unitCost) / price) * 1000) / 10 }
          : null,
    };
  },

  /** Substitui a ficha técnica do produto pelas linhas informadas. */
  async replace(tenantId: string, productId: string, lines: RecipeLineInput[]) {
    const product = await prisma.product.findFirst({
      where: { id: productId, restaurantId: tenantId },
      select: { id: true },
    });
    if (!product) throw new NotFoundError('Produto');

    const ids = lines.map((line) => line.ingredientId);
    if (new Set(ids).size !== ids.length) throw new AppError('Insumo repetido na ficha técnica');
    if (lines.some((line) => line.quantity <= 0)) {
      throw new AppError('A quantidade de cada insumo tem que ser maior que zero');
    }

    if (ids.length > 0) {
      const found = await prisma.ingredient.count({
        where: { id: { in: ids }, restaurantId: tenantId },
      });
      if (found !== ids.length) throw new AppError('Insumo não encontrado');
    }

    await prisma.$transaction([
      prisma.recipeLine.deleteMany({ where: { productId } }),
      ...(lines.length > 0
        ? [
            prisma.recipeLine.createMany({
              data: lines.map((line) => ({
                productId,
                ingredientId: line.ingredientId,
                quantity: line.quantity,
              })),
            }),
          ]
        : []),
    ]);

    return recipeService.get(tenantId, productId);
  },

  /**
   * CMV do período: quanto custou o que foi vendido, contra o que entrou de venda.
   *
   * É CMV **teórico** — sai da ficha técnica vezes a quantidade vendida, não da contagem
   * de estoque. Por isso o retorno traz a cobertura: enquanto nem todo produto vendido
   * tiver custo conhecido, o número é uma estimativa do que está coberto, e a tela precisa
   * dizer isso. Comparar com o consumo real de estoque é o passo seguinte.
   */
  async cmv(tenantId: string, period: { from: Date; to: Date }) {
    const items = await prisma.orderItem.findMany({
      where: {
        status: { not: ProductionStatus.CANCELLED },
        order: {
          restaurantId: tenantId,
          status: OrderStatus.PAID,
          closedAt: { gte: period.from, lte: period.to },
        },
      },
      select: {
        quantity: true,
        unitPrice: true,
        product: {
          select: {
            id: true,
            name: true,
            cost: true,
            recipeLines: { select: { quantity: true, ingredient: { select: { cost: true } } } },
          },
        },
      },
    });

    let soldValue = 0;
    let coveredSoldValue = 0;
    let cost = 0;
    let coveredUnits = 0;
    let totalUnits = 0;
    const uncovered = new Map<string, { name: string; quantity: number }>();

    for (const item of items) {
      const lineValue = dec(item.unitPrice) * item.quantity;
      soldValue += lineValue;
      totalUnits += item.quantity;

      const fromRecipe = recipeCost(item.product.recipeLines);
      const unitCost = fromRecipe
        ? fromRecipe.cost
        : item.product.cost !== null
          ? dec(item.product.cost)
          : null;

      if (unitCost === null) {
        const current = uncovered.get(item.product.id) ?? { name: item.product.name, quantity: 0 };
        current.quantity += item.quantity;
        uncovered.set(item.product.id, current);
        continue;
      }

      cost += unitCost * item.quantity;
      coveredSoldValue += lineValue;
      coveredUnits += item.quantity;
    }

    return {
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      soldValue: money(soldValue),
      cost: money(cost),
      // CMV sobre o que tem custo conhecido — não sobre a venda inteira, que daria um
      // percentual artificialmente baixo por causa do que está descoberto.
      cmvPercent: coveredSoldValue > 0 ? Math.round((cost / coveredSoldValue) * 1000) / 10 : null,
      coverage: {
        unitsWithCost: coveredUnits,
        unitsTotal: totalUnits,
        percent: totalUnits > 0 ? Math.round((coveredUnits / totalUnits) * 1000) / 10 : 0,
        // Os produtos que faltam cadastrar custo ou ficha, do mais vendido pro menos.
        missing: [...uncovered.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 20),
      },
    };
  },
};
