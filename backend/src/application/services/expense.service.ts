import { ExpenseCategory, OrderStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { NotFoundError } from '../../utils/errors';

/**
 * Despesas e fluxo de caixa. Vive separado de Payment de propósito: Payment é dinheiro que
 * ENTROU de venda, Expense é o que SAIU — misturar os dois na mesma tabela é como se perde
 * a conta de qual é qual.
 *
 * `paidAt` nulo é conta a pagar; preenchido é despesa paga. O fluxo de caixa olha o que foi
 * pago de fato (regime de caixa), não o que foi lançado, porque é o dinheiro que o dono
 * precisa acompanhar.
 */

const dec = (value: unknown): number => Number(value);
const money = (n: number): number => Math.round(n * 100) / 100;

export const expenseService = {
  async list(
    tenantId: string,
    params: { from?: Date; to?: Date; category?: ExpenseCategory; pendingOnly?: boolean; take?: number } = {},
  ) {
    const where: Prisma.ExpenseWhereInput = {
      restaurantId: tenantId,
      ...(params.category ? { category: params.category } : {}),
      ...(params.pendingOnly ? { paidAt: null } : {}),
      // Pendente é filtrado por vencimento; pago, por data de pagamento — cada um na data
      // que importa pra ele.
      ...(params.from || params.to
        ? params.pendingOnly
          ? { dueDate: { ...(params.from ? { gte: params.from } : {}), ...(params.to ? { lte: params.to } : {}) } }
          : { paidAt: { ...(params.from ? { gte: params.from } : {}), ...(params.to ? { lte: params.to } : {}) } }
        : {}),
    };

    const expenses = await prisma.expense.findMany({
      where,
      orderBy: params.pendingOnly ? { dueDate: 'asc' } : { paidAt: 'desc' },
      take: Math.min(params.take ?? 100, 500),
      include: {
        supplier: { select: { id: true, name: true } },
        user: { select: { name: true } },
      },
    });

    return expenses.map((expense) => ({
      ...expense,
      amount: dec(expense.amount),
      supplierName: expense.supplier?.name ?? null,
      createdBy: expense.user?.name ?? null,
      // Vencida: tem vencimento no passado e não foi paga. É o que o painel precisa gritar.
      overdue: expense.paidAt === null && expense.dueDate !== null && expense.dueDate < new Date(),
    }));
  },

  create(
    tenantId: string,
    data: {
      category: ExpenseCategory;
      description: string;
      amount: number;
      dueDate?: Date;
      paidAt?: Date | null;
      supplierId?: string;
    },
    actor: { userId: string },
  ) {
    return prisma.expense.create({
      data: { ...data, restaurantId: tenantId, userId: actor.userId },
    });
  },

  async update(
    tenantId: string,
    id: string,
    data: Partial<{
      category: ExpenseCategory;
      description: string;
      amount: number;
      dueDate: Date | null;
      paidAt: Date | null;
      supplierId: string | null;
    }>,
  ) {
    const expense = await prisma.expense.findFirst({
      where: { id, restaurantId: tenantId },
      select: { id: true },
    });
    if (!expense) throw new NotFoundError('Despesa');
    return prisma.expense.update({ where: { id }, data });
  },

  /** Marca como paga agora (ou desfaz, voltando pra conta a pagar). */
  async setPaid(tenantId: string, id: string, paid: boolean) {
    const expense = await prisma.expense.findFirst({
      where: { id, restaurantId: tenantId },
      select: { id: true },
    });
    if (!expense) throw new NotFoundError('Despesa');
    return prisma.expense.update({
      where: { id },
      data: { paidAt: paid ? new Date() : null },
    });
  },

  async remove(tenantId: string, id: string) {
    const expense = await prisma.expense.findFirst({
      where: { id, restaurantId: tenantId },
      select: { id: true, purchaseOrderId: true },
    });
    if (!expense) throw new NotFoundError('Despesa');
    // Despesa é lançamento próprio do restaurante, não histórico de venda: pode ser
    // apagada de verdade. A que nasceu de um recebimento de compra guarda o vínculo, então
    // apagá-la não apaga a compra nem o estoque que entrou.
    await prisma.expense.delete({ where: { id } });
    return { id };
  },

  /**
   * Fluxo de caixa do período: entrou (venda recebida) menos saiu (despesa paga), por dia.
   * Regime de caixa — o que foi efetivamente pago e recebido, não o que foi lançado.
   *
   * Não é DRE: não há rateio, nem competência, nem depreciação. O nome aqui é o que a conta
   * de fato é, pra ninguém usar isso como resultado contábil.
   */
  async cashflow(tenantId: string, period: { from: Date; to: Date }) {
    const [payments, expenses, pendingAgg] = await Promise.all([
      prisma.payment.findMany({
        where: { restaurantId: tenantId, createdAt: { gte: period.from, lte: period.to } },
        select: { amount: true, createdAt: true },
      }),
      prisma.expense.findMany({
        where: { restaurantId: tenantId, paidAt: { gte: period.from, lte: period.to } },
        select: { amount: true, paidAt: true, category: true },
      }),
      prisma.expense.aggregate({
        _sum: { amount: true },
        _count: true,
        where: { restaurantId: tenantId, paidAt: null },
      }),
    ]);

    const byDay = new Map<string, { in: number; out: number }>();
    const dayKey = (date: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);

    let totalIn = 0;
    for (const payment of payments) {
      const amount = dec(payment.amount);
      totalIn += amount;
      const key = dayKey(payment.createdAt);
      const current = byDay.get(key) ?? { in: 0, out: 0 };
      current.in += amount;
      byDay.set(key, current);
    }

    let totalOut = 0;
    const byCategory = new Map<ExpenseCategory, number>();
    for (const expense of expenses) {
      const amount = dec(expense.amount);
      totalOut += amount;
      byCategory.set(expense.category, (byCategory.get(expense.category) ?? 0) + amount);
      const key = dayKey(expense.paidAt!);
      const current = byDay.get(key) ?? { in: 0, out: 0 };
      current.out += amount;
      byDay.set(key, current);
    }

    const paidOrders = await prisma.order.count({
      where: {
        restaurantId: tenantId,
        status: OrderStatus.PAID,
        closedAt: { gte: period.from, lte: period.to },
      },
    });

    return {
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      totals: {
        in: money(totalIn),
        out: money(totalOut),
        net: money(totalIn - totalOut),
        paidOrders,
      },
      byCategory: [...byCategory.entries()]
        .map(([category, amount]) => ({ category, amount: money(amount) }))
        .sort((a, b) => b.amount - a.amount),
      byDay: [...byDay.entries()]
        .map(([day, value]) => ({ day, in: money(value.in), out: money(value.out), net: money(value.in - value.out) }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      // Conta a pagar em aberto, independente do período: é o compromisso que existe hoje.
      pending: { total: money(dec(pendingAgg._sum.amount ?? 0)), count: pendingAgg._count },
    };
  },
};
