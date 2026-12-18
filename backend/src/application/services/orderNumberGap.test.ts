import { randomUUID } from 'crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PaymentMethod, Prisma, Station } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { orderService } from './order.service';

/**
 * O número do pedido (orders.number) sai de uma sequence do Postgres, que não volta atrás
 * quando a transação é desfeita. Caso real de 17/12/2026: o cliente tentou pedir uma Salada
 * Mista que estava indisponível, o site recusou duas vezes e a cozinha viu o #14 pular pro
 * #17. Um pedido recusado por causa de item não pode chegar no order.create.
 *
 * A sequence é global e os arquivos de teste rodam em paralelo, então o teste conta as
 * chamadas de order.create dentro da transação em vez de comparar números.
 */
describe('pedido do site recusado não gasta número', () => {
  let restaurantId: string;
  let availableId: string;
  let unavailableId: string;
  let orderCreates = 0;

  beforeAll(async () => {
    const restaurant = await prisma.restaurant.create({
      data: { name: 'Teste Número Pulado', slug: `teste-numero-pulado-${randomUUID()}` },
    });
    restaurantId = restaurant.id;
    const category = await prisma.category.create({
      data: { name: 'Sucos', station: Station.JUICE_BAR, restaurantId },
    });
    availableId = (
      await prisma.product.create({ data: { name: 'Laranja', price: 10, categoryId: category.id, restaurantId } })
    ).id;
    unavailableId = (
      await prisma.product.create({
        data: { name: 'Salada Mista', price: 12, available: false, categoryId: category.id, restaurantId },
      })
    ).id;

    const realTransaction = prisma.$transaction.bind(prisma) as (
      fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options?: unknown,
    ) => Promise<unknown>;
    vi.spyOn(prisma, '$transaction').mockImplementation(((fn: unknown, options?: unknown) => {
      if (typeof fn !== 'function') return realTransaction(fn as never, options);
      return realTransaction(
        (tx) =>
          fn(
            new Proxy(tx, {
              get(target, key, receiver) {
                const value = Reflect.get(target, key, receiver);
                if (key !== 'order') return value;
                return new Proxy(value, {
                  get(orderTarget, method, orderReceiver) {
                    if (method === 'create') orderCreates++;
                    return Reflect.get(orderTarget, method, orderReceiver);
                  },
                });
              },
            }),
          ),
        options,
      );
    }) as never);
  });

  afterEach(() => {
    orderCreates = 0;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await prisma.orderItem.deleteMany({ where: { order: { restaurantId } } });
    await prisma.order.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  const order = (productIds: string[]) => ({
    orderType: 'PICKUP' as const,
    customerName: 'Juliana',
    customerPhone: '19990001111',
    declaredPaymentMethod: PaymentMethod.PIX,
    items: productIds.map((productId) => ({ productId, quantity: 1 })),
  });

  it('item indisponível recusa o pedido antes de criar (e numerar) o pedido', async () => {
    await expect(orderService.openPublic(restaurantId, order([availableId, unavailableId]))).rejects.toThrow(
      'Produto indisponível: Salada Mista',
    );
    expect(orderCreates).toBe(0);
    expect(await prisma.order.count({ where: { restaurantId } })).toBe(0);
  });

  it('pedido válido continua sendo criado com os itens', async () => {
    const created = await orderService.openPublic(restaurantId, order([availableId]));
    expect(orderCreates).toBe(1);
    expect(created?.items).toHaveLength(1);
  });
});
