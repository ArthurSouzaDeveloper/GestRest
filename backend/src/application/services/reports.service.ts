import { OrderStatus, OrderType, PaymentMethod, ProductionStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';

/**
 * Relatórios do painel. A tela antiga consumia o mesmo GET /dashboard e mostrava três
 * números de faturamento sem período, sem canal e sem ticket médio (ver achado 3 da
 * auditoria de arquitetura) — aqui cada número tem um período explícito e uma origem só.
 *
 * Regra de origem dos números, pra não misturar duas contas diferentes:
 * - FATURAMENTO vem sempre de Payment (dinheiro registrado como recebido), nunca da soma
 *   dos itens: desconto, taxa de entrega e pagamento misto já estão embutidos ali.
 * - CONTAGEM de pedidos, desconto concedido e cancelamento vêm de Order.
 * - RANKING de produto e categoria vem da quantidade de itens, não de dinheiro: o preço de
 *   um item com adicionais e combo não é atribuível a um produto só sem inventar rateio.
 */

export interface ReportPeriod {
  from: Date;
  to: Date;
}

/** Dia no fuso de São Paulo (AAAA-MM-DD), que é o dia que o restaurante enxerga. */
const SP_TIMEZONE = 'America/Sao_Paulo';

function spDayKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function spHour(date: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: SP_TIMEZONE, hour: '2-digit', hour12: false }).format(
      date,
    ),
  );
}

const money = (n: number): number => Math.round(n * 100) / 100;

function increment<K extends string | number>(map: Map<K, { revenue: number; orders: number }>, key: K, amount: number) {
  const current = map.get(key) ?? { revenue: 0, orders: 0 };
  current.revenue += amount;
  current.orders += 1;
  map.set(key, current);
}

export const reportsService = {
  async sales(tenantId: string, period: ReportPeriod) {
    const createdAt = { gte: period.from, lte: period.to };

    const [payments, paidOrders, cancelledCount, orderTotals, topProductRows] = await Promise.all([
      // Um pagamento por linha, com o canal do pedido: faturamento, ticket, canal, forma,
      // hora e dia saem todos daqui, numa consulta só.
      prisma.payment.findMany({
        where: { restaurantId: tenantId, createdAt },
        select: {
          amount: true,
          method: true,
          createdAt: true,
          automatic: true,
          orderId: true,
          order: { select: { orderType: true } },
        },
      }),
      prisma.order.count({
        where: { restaurantId: tenantId, status: OrderStatus.PAID, closedAt: createdAt },
      }),
      prisma.order.count({
        where: { restaurantId: tenantId, status: OrderStatus.CANCELLED, closedAt: createdAt },
      }),
      prisma.order.aggregate({
        _sum: { discount: true, deliveryFee: true },
        where: { restaurantId: tenantId, status: OrderStatus.PAID, closedAt: createdAt },
      }),
      prisma.orderItem.groupBy({
        by: ['productId'],
        _sum: { quantity: true },
        where: {
          status: { not: ProductionStatus.CANCELLED },
          order: {
            restaurantId: tenantId,
            status: { not: OrderStatus.CANCELLED },
            createdAt,
          },
        },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 20,
      }),
    ]);

    const byChannel = new Map<OrderType, { revenue: number; orders: number }>();
    const byMethod = new Map<PaymentMethod, { revenue: number; orders: number }>();
    const byHour = new Map<number, { revenue: number; orders: number }>();
    const byDay = new Map<string, { revenue: number; orders: number }>();
    const paidOrderIds = new Set<string>();

    let revenue = 0;
    let automaticRevenue = 0;

    for (const payment of payments) {
      const amount = Number(payment.amount);
      revenue += amount;
      if (payment.automatic) automaticRevenue += amount;
      paidOrderIds.add(payment.orderId);
      increment(byChannel, payment.order.orderType, amount);
      increment(byMethod, payment.method, amount);
      increment(byHour, spHour(payment.createdAt), amount);
      increment(byDay, spDayKey(payment.createdAt), amount);
    }

    // Ticket médio por PEDIDO pago, não por linha de pagamento: um pedido pago metade no
    // cartão e metade em dinheiro são dois Payment e um ticket só.
    const paidOrdersWithPayment = paidOrderIds.size;

    const products = await prisma.product.findMany({
      where: { id: { in: topProductRows.map((row) => row.productId) } },
      select: { id: true, name: true, category: { select: { id: true, name: true } } },
    });

    const byCategory = new Map<string, { name: string; quantity: number }>();
    const topProducts = topProductRows.map((row) => {
      const product = products.find((p) => p.id === row.productId);
      const quantity = row._sum.quantity ?? 0;
      if (product) {
        const current = byCategory.get(product.category.id) ?? { name: product.category.name, quantity: 0 };
        current.quantity += quantity;
        byCategory.set(product.category.id, current);
      }
      return { name: product?.name ?? '—', quantity };
    });

    const sortByRevenue = <K>(map: Map<K, { revenue: number; orders: number }>) =>
      [...map.entries()]
        .map(([key, value]) => ({ key, revenue: money(value.revenue), payments: value.orders }))
        .sort((a, b) => b.revenue - a.revenue);

    return {
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      totals: {
        revenue: money(revenue),
        // Faturamento fechado por rotina automática (ver Payment.automatic): fica à parte
        // porque ninguém conferiu esse dinheiro na gaveta.
        automaticRevenue: money(automaticRevenue),
        paidOrders,
        cancelledOrders: cancelledCount,
        averageTicket: paidOrdersWithPayment > 0 ? money(revenue / paidOrdersWithPayment) : 0,
        discountGiven: money(Number(orderTotals._sum.discount ?? 0)),
        deliveryFees: money(Number(orderTotals._sum.deliveryFee ?? 0)),
      },
      byChannel: sortByRevenue(byChannel).map((row) => ({
        channel: row.key,
        revenue: row.revenue,
        payments: row.payments,
      })),
      byPaymentMethod: sortByRevenue(byMethod).map((row) => ({
        method: row.key,
        revenue: row.revenue,
        payments: row.payments,
      })),
      byHour: [...byHour.entries()]
        .map(([hour, value]) => ({ hour, revenue: money(value.revenue), payments: value.orders }))
        .sort((a, b) => a.hour - b.hour),
      byDay: [...byDay.entries()]
        .map(([day, value]) => ({ day, revenue: money(value.revenue), payments: value.orders }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      topProducts,
      topCategories: [...byCategory.values()].sort((a, b) => b.quantity - a.quantity),
    };
  },
};
