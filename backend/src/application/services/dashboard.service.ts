import { OrderStatus, ProductionStatus, TableStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';

function startOfDay(d = new Date()): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function daysAgo(n: number): Date {
  const x = startOfDay();
  x.setDate(x.getDate() - n);
  return x;
}

/**
 * Janela dos rankings e do tempo médio de produção. Antes não havia janela nenhuma: o
 * "produtos mais vendidos" era o acumulado desde o primeiro dia do sistema, mostrado ao
 * lado do faturamento de hoje — e é esse número que o dono usa pra decidir compra.
 */
const RANKING_DAYS = 30;

async function revenueSince(tenantId: string, since: Date): Promise<number> {
  const rows = await prisma.payment.aggregate({
    _sum: { amount: true },
    where: { restaurantId: tenantId, createdAt: { gte: since } },
  });
  return Number(rows._sum.amount ?? 0);
}

export const dashboardService = {
  async summary(tenantId: string) {
    const rankingSince = daysAgo(RANKING_DAYS);
    // Pedido cancelado não conta em ranking nenhum: antes o filtro olhava só o status do
    // ITEM, então um pedido inteiro cancelado continuava somando seus itens (que ficam
    // WAITING/DONE) no "mais vendidos".
    const activeOrderScope = {
      restaurantId: tenantId,
      status: { not: OrderStatus.CANCELLED },
      createdAt: { gte: rankingSince },
    };

    const [
      tables,
      waitingItems,
      producingItems,
      paidToday,
      cancelledToday,
      dailyRevenue,
      weeklyRevenue,
      monthlyRevenue,
      topProducts,
      topWaiters,
      finishedTimes,
    ] = await Promise.all([
      prisma.restaurantTable.groupBy({
        by: ['status'],
        _count: true,
        where: { restaurantId: tenantId },
      }),
      prisma.orderItem.count({
        where: { status: ProductionStatus.WAITING, order: { restaurantId: tenantId } },
      }),
      prisma.orderItem.count({
        where: { status: ProductionStatus.PREPARING, order: { restaurantId: tenantId } },
      }),
      prisma.order.count({
        where: {
          restaurantId: tenantId,
          status: OrderStatus.PAID,
          closedAt: { gte: startOfDay() },
        },
      }),
      prisma.order.count({
        where: {
          restaurantId: tenantId,
          status: OrderStatus.CANCELLED,
          // closedAt (gravado no momento do cancelamento) e não updatedAt, que qualquer
          // alteração posterior na linha empurrava pra frente, inflando o número do dia.
          closedAt: { gte: startOfDay() },
        },
      }),
      revenueSince(tenantId, startOfDay()),
      revenueSince(tenantId, daysAgo(7)),
      revenueSince(tenantId, daysAgo(30)),
      prisma.orderItem.groupBy({
        by: ['productId'],
        _sum: { quantity: true },
        where: {
          status: { not: ProductionStatus.CANCELLED },
          order: activeOrderScope,
        },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 5,
      }),
      prisma.order.groupBy({
        by: ['waiterId'],
        _count: true,
        // Pedido online não tem garçom (waiterId null) — não entra no ranking.
        where: {
          restaurantId: tenantId,
          status: OrderStatus.PAID,
          waiterId: { not: null },
          createdAt: { gte: rankingSince },
        },
        orderBy: { _count: { waiterId: 'desc' } },
        take: 5,
      }),
      prisma.orderItem.findMany({
        where: {
          startedAt: { not: null },
          finishedAt: { not: null },
          status: { not: ProductionStatus.CANCELLED },
          order: activeOrderScope,
        },
        select: { startedAt: true, finishedAt: true },
        take: 200,
        orderBy: { finishedAt: 'desc' },
      }),
    ]);

    const tableCounts = Object.fromEntries(tables.map((t) => [t.status, t._count])) as Record<
      TableStatus,
      number
    >;

    const products = await prisma.product.findMany({
      where: { id: { in: topProducts.map((p) => p.productId) } },
      select: { id: true, name: true },
    });
    const waiters = await prisma.user.findMany({
      where: { id: { in: topWaiters.map((w) => w.waiterId).filter((id): id is string => id !== null) } },
      select: { id: true, name: true },
    });

    const avgPrepMin =
      finishedTimes.length > 0
        ? finishedTimes.reduce(
            (acc, i) => acc + (i.finishedAt!.getTime() - i.startedAt!.getTime()) / 60000,
            0,
          ) / finishedTimes.length
        : 0;

    return {
      tables: {
        free: tableCounts[TableStatus.FREE] ?? 0,
        occupied: tableCounts[TableStatus.OCCUPIED] ?? 0,
        inProduction: tableCounts[TableStatus.IN_PRODUCTION] ?? 0,
        readyForPayment: tableCounts[TableStatus.READY_FOR_PAYMENT] ?? 0,
      },
      orders: {
        waitingItems,
        producingItems,
        finishedToday: paidToday,
        cancelledToday,
      },
      revenue: { daily: dailyRevenue, weekly: weeklyRevenue, monthly: monthlyRevenue },
      // Janela dos rankings e do tempo médio, pra tela poder dizer de que período o número
      // é em vez de deixar o dono achar que é do dia.
      rankingDays: RANKING_DAYS,
      avgPrepMin: Math.round(avgPrepMin * 10) / 10,
      topProducts: topProducts.map((p) => ({
        name: products.find((x) => x.id === p.productId)?.name ?? '—',
        quantity: p._sum.quantity ?? 0,
      })),
      topWaiters: topWaiters.map((w) => ({
        name: waiters.find((x) => x.id === w.waiterId)?.name ?? '—',
        orders: w._count,
      })),
    };
  },
};
