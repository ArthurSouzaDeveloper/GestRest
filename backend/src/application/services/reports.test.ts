import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrderStatus, OrderType, PaymentMethod, Role } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { reportsService } from './reports.service';

/**
 * Relatório de vendas (achado 3 da auditoria de arquitetura). O que estes testes fixam:
 * faturamento vem de Payment, ticket médio é por PEDIDO pago (pagamento misto conta uma
 * vez só), pedido cancelado não vira faturamento, e o dinheiro fechado por rotina
 * automática aparece à parte.
 */
describe('relatório de vendas', () => {
  let restaurantId: string;
  let cashierId: string;
  const periodo = () => {
    const from = new Date();
    from.setDate(from.getDate() - 1);
    return { from, to: new Date() };
  };

  const criarPedidoPago = async (
    orderType: OrderType,
    linhas: { method: PaymentMethod; amount: number; automatic?: boolean }[],
    discount = 0,
  ) => {
    const order = await prisma.order.create({
      data: {
        restaurantId,
        orderType,
        status: OrderStatus.PAID,
        closedAt: new Date(),
        discount,
        serviceRate: 0,
      },
    });
    for (const linha of linhas) {
      await prisma.payment.create({
        data: {
          orderId: order.id,
          restaurantId,
          method: linha.method,
          amount: linha.amount,
          cashierId,
          automatic: linha.automatic ?? false,
        },
      });
    }
    return order;
  };

  beforeAll(async () => {
    const restaurant = await prisma.restaurant.create({
      data: { name: 'Teste Relatório', slug: `teste-relatorio-${randomUUID()}` },
    });
    restaurantId = restaurant.id;
    const user = await prisma.user.create({
      data: {
        name: 'Caixa Teste',
        email: `caixa-${randomUUID()}@teste.local`,
        passwordHash: 'x',
        role: Role.CASHIER,
        restaurantId,
      },
    });
    cashierId = user.id;

    // Entrega de R$ 100 paga em duas formas: um pedido, dois pagamentos.
    await criarPedidoPago(OrderType.DELIVERY, [
      { method: PaymentMethod.CASH, amount: 60 },
      { method: PaymentMethod.PIX, amount: 40 },
    ]);
    // Retirada de R$ 50 fechada pela rotina automática, com R$ 5 de desconto.
    await criarPedidoPago(OrderType.PICKUP, [{ method: PaymentMethod.PIX, amount: 50, automatic: true }], 5);
    // Cancelado: não gera pagamento nenhum, só entra na contagem de cancelados.
    await prisma.order.create({
      data: {
        restaurantId,
        orderType: OrderType.DELIVERY,
        status: OrderStatus.CANCELLED,
        closedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { restaurantId } });
    await prisma.order.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  it('soma o faturamento dos pagamentos e conta os pedidos', async () => {
    const r = await reportsService.sales(restaurantId, periodo());
    expect(r.totals.revenue).toBe(150);
    expect(r.totals.paidOrders).toBe(2);
    expect(r.totals.cancelledOrders).toBe(1);
    expect(r.totals.discountGiven).toBe(5);
  });

  it('ticket médio é por pedido pago, não por linha de pagamento', async () => {
    const r = await reportsService.sales(restaurantId, periodo());
    // 150 / 2 pedidos = 75. Por linha de pagamento daria 50, que estaria errado.
    expect(r.totals.averageTicket).toBe(75);
  });

  it('separa o faturamento por canal', async () => {
    const r = await reportsService.sales(restaurantId, periodo());
    const porCanal = Object.fromEntries(r.byChannel.map((c) => [c.channel, c.revenue]));
    expect(porCanal[OrderType.DELIVERY]).toBe(100);
    expect(porCanal[OrderType.PICKUP]).toBe(50);
    expect(porCanal[OrderType.DINE_IN]).toBeUndefined();
  });

  it('separa o faturamento por forma de pagamento', async () => {
    const r = await reportsService.sales(restaurantId, periodo());
    const porForma = Object.fromEntries(r.byPaymentMethod.map((m) => [m.method, m.revenue]));
    expect(porForma[PaymentMethod.PIX]).toBe(90);
    expect(porForma[PaymentMethod.CASH]).toBe(60);
  });

  it('mostra à parte o que foi fechado por rotina automática', async () => {
    const r = await reportsService.sales(restaurantId, periodo());
    expect(r.totals.automaticRevenue).toBe(50);
  });

  it('não conta nada fora do período', async () => {
    const anoPassado = new Date();
    anoPassado.setFullYear(anoPassado.getFullYear() - 1);
    const fimDoAnoPassado = new Date(anoPassado);
    fimDoAnoPassado.setMonth(fimDoAnoPassado.getMonth() + 1);
    const r = await reportsService.sales(restaurantId, { from: anoPassado, to: fimDoAnoPassado });
    expect(r.totals.revenue).toBe(0);
    expect(r.totals.paidOrders).toBe(0);
  });
});
