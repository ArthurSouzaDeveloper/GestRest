import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrderStatus, OrderType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { orderService, spDayRange } from './order.service';

/**
 * Caso real de 20/12/2026: a aba "Histórico" só mostrava os pedidos arquivados pela rotina
 * noturna (pedido esquecido sem pagamento), todos de 28/11, e o dono não achava o pedido
 * entregue do dia anterior pra reimprimir. Com `day`, a lista traz todos os pedidos abertos
 * naquele dia no fuso de São Paulo, arquivados ou não, pagos ou não.
 */
describe('histórico de pedidos por dia', () => {
  let restaurantId: string;

  const create = (number: number, openedAt: string, status: OrderStatus, archived = false) =>
    prisma.order.create({
      data: {
        restaurantId,
        number,
        orderType: OrderType.DELIVERY,
        status,
        openedAt: new Date(openedAt),
        archivedAt: archived ? new Date(openedAt) : null,
      },
    });

  beforeAll(async () => {
    restaurantId = (
      await prisma.restaurant.create({ data: { name: 'Teste Histórico', slug: `teste-historico-${randomUUID()}` } })
    ).id;
    // 19/12 em São Paulo: das 03:00 UTC de 19/12 às 03:00 UTC de 20/12.
    await create(1, '2026-12-19T21:05:00Z', OrderStatus.PAID);
    await create(2, '2026-12-20T02:40:00Z', OrderStatus.PAID); // 23:40 de 19/12 em SP
    await create(3, '2026-12-19T22:00:00Z', OrderStatus.CANCELLED);
    await create(4, '2026-12-19T22:10:00Z', OrderStatus.READY_FOR_PAYMENT, true);
    await create(5, '2026-12-19T02:59:00Z', OrderStatus.PAID); // 23:59 de 18/12 em SP
    await create(6, '2026-12-20T03:00:00Z', OrderStatus.PAID); // 00:00 de 20/12 em SP
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  it('traz todos os pedidos do dia em SP, arquivados ou não', async () => {
    const orders = await orderService.list(restaurantId, { orderType: OrderType.DELIVERY, day: '2026-12-19' });
    expect(orders.map((o) => o.number).sort()).toEqual([1, 2, 3, 4]);
  });

  it('sem dia, continua escondendo os arquivados', async () => {
    const orders = await orderService.list(restaurantId, { orderType: OrderType.DELIVERY });
    expect(orders.map((o) => o.number)).not.toContain(4);
  });

  it('recusa data inválida', () => {
    expect(() => spDayRange('19/12/2026')).toThrow('Data inválida');
  });
});
