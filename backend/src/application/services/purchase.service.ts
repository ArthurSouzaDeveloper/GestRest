import { ExpenseCategory, Prisma, PurchaseStatus, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AppError, ConflictError, NotFoundError } from '../../utils/errors';
import { stockService } from './stock.service';

/**
 * Compras e fornecedores. É o que fecha o ciclo do custo: a compra traz o preço pago, o
 * recebimento vira saldo de estoque, o saldo e o preço viram custo de receita, e o custo
 * vira margem e CMV.
 *
 * A regra central: **um pedido de compra só mexe no estoque quando é RECEBIDO**. O que foi
 * pedido e o que chegou são coisas diferentes — é na conferência que o saldo muda, e por
 * isso cada item guarda a quantidade recebida, que pode ser menor (faltou) ou maior (veio
 * sobrando) que a pedida.
 */

const dec = (value: unknown): number => Number(value);
const money = (n: number): number => Math.round(n * 100) / 100;

const purchaseInclude = {
  supplier: { select: { id: true, name: true } },
  user: { select: { name: true } },
  items: {
    select: {
      id: true,
      quantity: true,
      unitCost: true,
      receivedQuantity: true,
      ingredient: { select: { id: true, name: true, unit: true } },
    },
  },
} satisfies Prisma.PurchaseOrderInclude;

type PurchaseWithRelations = Prisma.PurchaseOrderGetPayload<{ include: typeof purchaseInclude }>;

function serialize(purchase: PurchaseWithRelations) {
  const items = purchase.items.map((item) => ({
    id: item.id,
    ingredient: item.ingredient,
    quantity: dec(item.quantity),
    unitCost: dec(item.unitCost),
    receivedQuantity: item.receivedQuantity !== null ? dec(item.receivedQuantity) : null,
    total: money(dec(item.quantity) * dec(item.unitCost)),
  }));
  return {
    ...purchase,
    supplierName: purchase.supplier?.name ?? null,
    createdBy: purchase.user?.name ?? null,
    items,
    // Valor pedido, e valor do que de fato chegou (o que vai pra despesa).
    total: money(items.reduce((acc, item) => acc + item.total, 0)),
    receivedTotal: money(
      items.reduce(
        (acc, item) => acc + (item.receivedQuantity ?? 0) * item.unitCost,
        0,
      ),
    ),
  };
}

export const supplierService = {
  list(tenantId: string, params: { includeInactive?: boolean } = {}) {
    return prisma.supplier.findMany({
      where: {
        restaurantId: tenantId,
        deletedAt: null,
        ...(params.includeInactive ? {} : { active: true }),
      },
      orderBy: { name: 'asc' },
    });
  },

  create(tenantId: string, data: { name: string; phone?: string; email?: string; note?: string }) {
    return prisma.supplier.create({ data: { ...data, restaurantId: tenantId } });
  },

  async update(
    tenantId: string,
    id: string,
    data: Partial<{ name: string; phone: string; email: string; note: string; active: boolean }>,
  ) {
    const supplier = await prisma.supplier.findFirst({
      where: { id, restaurantId: tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!supplier) throw new NotFoundError('Fornecedor');
    return prisma.supplier.update({ where: { id }, data });
  },

  /**
   * Exclusão é arquivamento, igual a produto/adicional/usuário: um fornecedor com compra
   * no histórico não pode desaparecer dele.
   */
  async remove(tenantId: string, id: string) {
    const supplier = await prisma.supplier.findFirst({
      where: { id, restaurantId: tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!supplier) throw new NotFoundError('Fornecedor');
    return prisma.supplier.update({
      where: { id },
      data: { deletedAt: new Date(), active: false },
    });
  },
};

export const purchaseService = {
  async list(tenantId: string, params: { status?: PurchaseStatus; take?: number } = {}) {
    const purchases = await prisma.purchaseOrder.findMany({
      where: { restaurantId: tenantId, ...(params.status ? { status: params.status } : {}) },
      orderBy: { createdAt: 'desc' },
      take: Math.min(params.take ?? 50, 200),
      include: purchaseInclude,
    });
    return purchases.map(serialize);
  },

  async get(tenantId: string, id: string) {
    const purchase = await prisma.purchaseOrder.findFirst({
      where: { id, restaurantId: tenantId },
      include: purchaseInclude,
    });
    if (!purchase) throw new NotFoundError('Compra');
    return serialize(purchase);
  },

  async create(
    tenantId: string,
    data: {
      supplierId?: string;
      expectedAt?: Date;
      note?: string;
      status?: PurchaseStatus;
      items: { ingredientId: string; quantity: number; unitCost: number }[];
    },
    actor: { userId: string },
  ) {
    if (data.items.length === 0) throw new AppError('Informe ao menos um insumo');
    const ids = data.items.map((item) => item.ingredientId);
    if (new Set(ids).size !== ids.length) throw new AppError('Insumo repetido na compra');

    const found = await prisma.ingredient.count({
      where: { id: { in: ids }, restaurantId: tenantId },
    });
    if (found !== ids.length) throw new AppError('Insumo não encontrado');

    if (data.supplierId) {
      const supplier = await prisma.supplier.findFirst({
        where: { id: data.supplierId, restaurantId: tenantId, deletedAt: null },
        select: { id: true },
      });
      if (!supplier) throw new AppError('Fornecedor não encontrado');
    }

    const purchase = await prisma.purchaseOrder.create({
      data: {
        restaurantId: tenantId,
        supplierId: data.supplierId,
        expectedAt: data.expectedAt,
        note: data.note,
        status: data.status ?? PurchaseStatus.DRAFT,
        userId: actor.userId,
        items: {
          create: data.items.map((item) => ({
            ingredientId: item.ingredientId,
            quantity: item.quantity,
            unitCost: item.unitCost,
          })),
        },
      },
      include: purchaseInclude,
    });
    return serialize(purchase);
  },

  async setStatus(tenantId: string, id: string, status: PurchaseStatus) {
    const purchase = await prisma.purchaseOrder.findFirst({
      where: { id, restaurantId: tenantId },
      select: { status: true },
    });
    if (!purchase) throw new NotFoundError('Compra');
    if (purchase.status === PurchaseStatus.RECEIVED) {
      throw new ConflictError('Compra já recebida — use um lançamento de estoque para corrigir');
    }
    if (status === PurchaseStatus.RECEIVED) {
      throw new AppError('Para receber, use a conferência de recebimento');
    }
    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: { status },
      include: purchaseInclude,
    });
    return serialize(updated);
  },

  /**
   * Conferência de recebimento: grava quanto chegou de cada item, dá entrada no estoque
   * (uma movimentação PURCHASE por item, que atualiza saldo e custo do insumo) e, se
   * pedido, lança a despesa correspondente.
   *
   * Não é reversível por aqui de propósito: estoque recebido errado se corrige com um
   * lançamento de inventário, que fica no extrato. Desfazer silenciosamente apagaria o
   * rastro de que a mercadoria foi conferida.
   */
  async receive(
    tenantId: string,
    id: string,
    data: {
      /** ingredientId -> quantidade conferida. Item ausente = chegou o que foi pedido. */
      received?: Record<string, number>;
      note?: string;
      /** Lança a despesa do valor recebido. `paid` marca como já paga. */
      createExpense?: boolean;
      paid?: boolean;
    },
    actor: { userId: string },
  ) {
    const purchase = await prisma.purchaseOrder.findFirst({
      where: { id, restaurantId: tenantId },
      include: purchaseInclude,
    });
    if (!purchase) throw new NotFoundError('Compra');
    if (purchase.status === PurchaseStatus.RECEIVED) throw new ConflictError('Compra já recebida');
    if (purchase.status === PurchaseStatus.CANCELLED) throw new ConflictError('Compra cancelada');

    const quantities = purchase.items.map((item) => {
      const informed = data.received?.[item.ingredient.id];
      const quantity = informed !== undefined ? informed : dec(item.quantity);
      if (quantity < 0) throw new AppError('Quantidade recebida não pode ser negativa');
      return { item, quantity };
    });

    // Marca a compra como recebida ANTES das entradas de estoque, com guarda de status:
    // duas conferências simultâneas (duplo clique) não podem dar entrada em dobro.
    const claimed = await prisma.purchaseOrder.updateMany({
      where: { id, status: { in: [PurchaseStatus.DRAFT, PurchaseStatus.ORDERED] } },
      data: { status: PurchaseStatus.RECEIVED, receivedAt: new Date(), note: data.note ?? purchase.note },
    });
    if (claimed.count === 0) throw new ConflictError('A compra foi recebida por outra ação');

    for (const { item, quantity } of quantities) {
      await prisma.purchaseItem.update({
        where: { id: item.id },
        data: { receivedQuantity: quantity },
      });
      if (quantity > 0) {
        await stockService.record(
          tenantId,
          {
            ingredientId: item.ingredient.id,
            type: StockMovementType.PURCHASE,
            quantity,
            unitCost: dec(item.unitCost),
            note: `Compra recebida${purchase.supplier ? ` — ${purchase.supplier.name}` : ''}`,
          },
          { userId: actor.userId },
        );
      }
    }

    const receivedTotal = money(
      quantities.reduce((acc, { item, quantity }) => acc + quantity * dec(item.unitCost), 0),
    );

    if (data.createExpense && receivedTotal > 0) {
      await prisma.expense.create({
        data: {
          restaurantId: tenantId,
          category: ExpenseCategory.INGREDIENTS,
          description: `Compra${purchase.supplier ? ` — ${purchase.supplier.name}` : ''}`,
          amount: receivedTotal,
          supplierId: purchase.supplierId,
          purchaseOrderId: id,
          paidAt: data.paid ? new Date() : null,
          userId: actor.userId,
        },
      });
    }

    return purchaseService.get(tenantId, id);
  },

  /**
   * Sugestão de compra: insumos no mínimo ou abaixo dele, com quanto falta pra voltar ao
   * mínimo. É só uma lista pra facilitar o pedido — não cria compra sozinha.
   */
  async suggestions(tenantId: string) {
    const low = await stockService.list(tenantId, { lowOnly: true });
    return low.map((ingredient) => ({
      ingredientId: ingredient.id,
      name: ingredient.name,
      unit: ingredient.unit,
      quantity: ingredient.quantity,
      minQuantity: ingredient.minQuantity,
      suggested:
        ingredient.minQuantity !== null
          ? Math.round((ingredient.minQuantity - ingredient.quantity) * 1000) / 1000
          : null,
      lastCost: ingredient.cost,
    }));
  },
};
