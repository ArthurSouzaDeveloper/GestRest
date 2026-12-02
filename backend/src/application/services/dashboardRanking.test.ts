import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrderStatus, ProductionStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { dashboardService } from './dashboard.service';

/**
 * Ranking de produtos do Dashboard (achado 2 da auditoria de arquitetura): o filtro antigo
 * olhava só o status do ITEM, então um pedido inteiro cancelado continuava somando seus
 * itens no "mais vendidos", e não havia janela de tempo — o ranking era o acumulado desde
 * o primeiro dia do sistema, mostrado ao lado do faturamento de hoje.
 */
describe('ranking de produtos do dashboard', () => {
  let restaurantId: string;
  let categoryId: string;
  const productIds: Record<string, string> = {};

  const createOrder = async (
    productName: string,
    quantity: number,
    status: OrderStatus,
    createdAt: Date,
  ) =>
    prisma.order.create({
      data: {
        restaurantId,
        status,
        createdAt,
        openedAt: createdAt,
        items: {
          create: [
            {
              productId: productIds[productName],
              quantity,
              unitPrice: 10,
              status: ProductionStatus.DONE,
            },
          ],
        },
      },
    });

  beforeAll(async () => {
    const restaurant = await prisma.restaurant.create({
      data: { name: 'Teste Ranking', slug: `teste-ranking-${randomUUID()}` },
    });
    restaurantId = restaurant.id;
    const category = await prisma.category.create({
      data: { name: `Categoria ${randomUUID()}`, restaurantId },
    });
    categoryId = category.id;
    for (const name of ['Vendido', 'Cancelado', 'Antigo']) {
      const p = await prisma.product.create({
        data: { name, price: 10, categoryId, restaurantId },
      });
      productIds[name] = p.id;
    }

    const hoje = new Date();
    const velho = new Date();
    velho.setDate(velho.getDate() - 60);

    await createOrder('Vendido', 2, OrderStatus.PAID, hoje);
    // Pedido cancelado: os itens dele ficam DONE, era isso que escapava do filtro antigo.
    await createOrder('Cancelado', 50, OrderStatus.CANCELLED, hoje);
    // Fora da janela de 30 dias.
    await createOrder('Antigo', 99, OrderStatus.PAID, velho);
  });

  afterAll(async () => {
    await prisma.orderItem.deleteMany({ where: { order: { restaurantId } } });
    await prisma.order.deleteMany({ where: { restaurantId } });
    await prisma.product.deleteMany({ where: { restaurantId } });
    await prisma.category.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  it('conta só os pedidos não cancelados dos últimos 30 dias', async () => {
    const summary = await dashboardService.summary(restaurantId);

    expect(summary.rankingDays).toBe(30);
    expect(summary.topProducts).toEqual([{ name: 'Vendido', quantity: 2 }]);
  });
});
