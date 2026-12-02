import { Prisma, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { AppError, NotFoundError } from '../../utils/errors';

/**
 * Estoque de insumos por quantidade. Antes da fase de estoque, um insumo tinha só o
 * booleano `inStock` — dava pra dizer "acabou a laranja", não "tenho 8 kg de laranja".
 *
 * Duas regras que valem pra tudo aqui:
 *
 * 1. O saldo (`Ingredient.quantity`) nunca é editado direto: toda alteração nasce de uma
 *    StockMovement, dentro da mesma transação, e a movimentação guarda o saldo resultante.
 *    Um lançamento errado é corrigido por OUTRO lançamento (ADJUSTMENT), nunca apagando —
 *    é o que torna o estoque conferível.
 *
 * 2. O saldo não liga nem desliga o `inStock` sozinho. Quem tira um item do cardápio
 *    continua sendo uma pessoa: um saldo errado por falta de lançamento tiraria produto do
 *    ar no meio da noite, e o custo disso é maior que o do saldo negativo.
 */

const SIGN: Record<StockMovementType, 1 | -1> = {
  [StockMovementType.PURCHASE]: 1,
  [StockMovementType.RETURN]: 1,
  [StockMovementType.CONSUMPTION]: -1,
  [StockMovementType.LOSS]: -1,
  // ADJUSTMENT não soma nem subtrai: define o saldo. Tratado à parte em `record`.
  [StockMovementType.ADJUSTMENT]: 1,
};

const dec = (value: Prisma.Decimal | number | string): number => Number(value);
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export interface StockMovementInput {
  ingredientId: string;
  type: StockMovementType;
  /** Em ADJUSTMENT é a quantidade CONTADA no inventário, não a diferença. */
  quantity: number;
  unitCost?: number;
  note?: string;
  orderId?: string;
}

export const stockService = {
  /** Insumos com saldo, unidade, mínimo e custo — a lista da tela de estoque. */
  async list(tenantId: string, params: { lowOnly?: boolean } = {}) {
    const ingredients = await prisma.ingredient.findMany({
      where: { restaurantId: tenantId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        inStock: true,
        unit: true,
        quantity: true,
        minQuantity: true,
        cost: true,
        updatedAt: true,
      },
    });

    const rows = ingredients.map((ingredient) => {
      const quantity = dec(ingredient.quantity);
      const minQuantity = ingredient.minQuantity !== null ? dec(ingredient.minQuantity) : null;
      return {
        ...ingredient,
        quantity,
        minQuantity,
        cost: ingredient.cost !== null ? dec(ingredient.cost) : null,
        // "Repor" só faz sentido pra quem tem mínimo cadastrado; sem mínimo não há alerta.
        belowMinimum: minQuantity !== null && quantity <= minQuantity,
      };
    });

    return params.lowOnly ? rows.filter((row) => row.belowMinimum) : rows;
  },

  /** Extrato de um insumo: as movimentações que explicam o saldo atual. */
  async movements(tenantId: string, ingredientId: string, take = 50) {
    const ingredient = await prisma.ingredient.findFirst({
      where: { id: ingredientId, restaurantId: tenantId },
      select: { id: true, name: true, unit: true, quantity: true },
    });
    if (!ingredient) throw new NotFoundError('Insumo');

    const movements = await prisma.stockMovement.findMany({
      where: { restaurantId: tenantId, ingredientId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(take, 200),
      select: {
        id: true,
        type: true,
        quantity: true,
        balanceAfter: true,
        unitCost: true,
        note: true,
        createdAt: true,
        user: { select: { name: true } },
        order: { select: { number: true } },
      },
    });

    return {
      ingredient: { ...ingredient, quantity: dec(ingredient.quantity) },
      movements: movements.map((movement) => ({
        ...movement,
        quantity: dec(movement.quantity),
        balanceAfter: dec(movement.balanceAfter),
        unitCost: movement.unitCost !== null ? dec(movement.unitCost) : null,
        user: movement.user?.name ?? null,
        orderNumber: movement.order?.number ?? null,
      })),
    };
  },

  /**
   * Lança uma movimentação e atualiza o saldo, atomicamente. `tx` permite participar de
   * uma transação maior (é como a baixa por venda entra, junto do pedido).
   */
  async record(
    tenantId: string,
    input: StockMovementInput,
    actor: { userId?: string },
    tx?: Prisma.TransactionClient,
  ) {
    if (input.quantity < 0) throw new AppError('A quantidade não pode ser negativa');
    if (input.type !== StockMovementType.ADJUSTMENT && input.quantity === 0) {
      throw new AppError('Informe a quantidade');
    }

    const run = async (client: Prisma.TransactionClient) => {
      const ingredient = await client.ingredient.findFirst({
        where: { id: input.ingredientId, restaurantId: tenantId },
        select: { id: true, quantity: true, cost: true },
      });
      if (!ingredient) throw new NotFoundError('Insumo');

      const current = dec(ingredient.quantity);
      const balanceAfter =
        input.type === StockMovementType.ADJUSTMENT
          ? round3(input.quantity)
          : round3(current + SIGN[input.type] * input.quantity);

      const movement = await client.stockMovement.create({
        data: {
          restaurantId: tenantId,
          ingredientId: input.ingredientId,
          type: input.type,
          quantity: input.quantity,
          balanceAfter,
          unitCost: input.type === StockMovementType.PURCHASE ? input.unitCost : undefined,
          note: input.note,
          userId: actor.userId,
          orderId: input.orderId,
        },
      });

      await client.ingredient.update({
        where: { id: input.ingredientId },
        data: {
          quantity: balanceAfter,
          // Compra com custo informado atualiza o custo do insumo: é o preço mais recente
          // que de fato foi pago, e é dele que sai o custo da receita.
          ...(input.type === StockMovementType.PURCHASE && input.unitCost !== undefined
            ? { cost: input.unitCost }
            : {}),
        },
      });

      return movement;
    };

    return tx ? run(tx) : prisma.$transaction(run);
  },

  /**
   * Baixa de estoque de um pedido pago, a partir da ficha técnica dos itens. Três decisões
   * de propósito:
   *
   * - **Best-effort, fora da transação do pagamento.** Um erro aqui NUNCA pode derrubar
   *   uma venda já cobrada: o restaurante está no meio do movimento e dinheiro já trocou
   *   de mão. Falha é registrada no log, não propagada — mesmo critério do audit trail.
   * - **Só roda com `stockAutoConsume` ligado** no restaurante, que nasce desligado:
   *   antes da ficha técnica cadastrada isso só produziria saldo errado.
   * - **Idempotente.** Se já existe movimentação deste pedido, não lança de novo (reimpressão,
   *   retry de rede, reprocessamento).
   */
  async consumeForOrder(tenantId: string, orderId: string): Promise<void> {
    try {
      const restaurant = await prisma.restaurant.findUnique({
        where: { id: tenantId },
        select: { stockAutoConsume: true },
      });
      if (!restaurant?.stockAutoConsume) return;

      const already = await prisma.stockMovement.count({ where: { orderId } });
      if (already > 0) return;

      const items = await prisma.orderItem.findMany({
        where: { orderId, status: { not: 'CANCELLED' } },
        select: {
          quantity: true,
          product: { select: { recipeLines: { select: { ingredientId: true, quantity: true } } } },
        },
      });

      // Um insumo pode aparecer em vários itens do mesmo pedido: soma antes de lançar, pra
      // o extrato ter uma linha por insumo por pedido e não uma por item.
      const needed = new Map<string, number>();
      for (const item of items) {
        for (const line of item.product.recipeLines) {
          needed.set(
            line.ingredientId,
            (needed.get(line.ingredientId) ?? 0) + dec(line.quantity) * item.quantity,
          );
        }
      }
      if (needed.size === 0) return;

      for (const [ingredientId, quantity] of needed) {
        await stockService.record(
          tenantId,
          {
            ingredientId,
            type: StockMovementType.CONSUMPTION,
            quantity: round3(quantity),
            orderId,
          },
          {},
        );
      }
    } catch (err) {
      logger.error('stock_auto_consume_failed', { error: err, tenantId, orderId });
    }
  },

  /** Unidade e mínimo do insumo — cadastro, não movimentação: não mexe no saldo. */
  async updateSettings(
    tenantId: string,
    ingredientId: string,
    data: { unit?: string; minQuantity?: number | null; cost?: number | null },
  ) {
    const ingredient = await prisma.ingredient.findFirst({
      where: { id: ingredientId, restaurantId: tenantId },
      select: { id: true },
    });
    if (!ingredient) throw new NotFoundError('Insumo');

    return prisma.ingredient.update({
      where: { id: ingredientId },
      data: {
        ...(data.unit !== undefined ? { unit: data.unit } : {}),
        ...(data.minQuantity !== undefined ? { minQuantity: data.minQuantity } : {}),
        ...(data.cost !== undefined ? { cost: data.cost } : {}),
      },
      select: { id: true, name: true, unit: true, quantity: true, minQuantity: true, cost: true },
    });
  },
};
