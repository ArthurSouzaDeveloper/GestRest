import { randomUUID } from 'crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OrderStatus, PaymentMethod, Role, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { stockService } from './stock.service';
import { recipeService } from './recipe.service';
import { paymentService } from './payment.service';

/**
 * Estoque por quantidade e ficha técnica. O que estes testes fixam: o saldo só muda por
 * movimentação, ADJUSTMENT define o saldo em vez de somar, o custo vem da ficha técnica
 * quando ela existe, o CMV declara a cobertura em vez de fingir precisão, e a baixa
 * automática na venda só acontece com a chave ligada.
 */
describe('estoque e ficha técnica', () => {
  let restaurantId: string;
  let userId: string;
  let categoryId: string;
  let laranjaId: string;
  let acucarId: string;
  let sucoId: string;
  let pastelId: string;

  beforeAll(async () => {
    const restaurant = await prisma.restaurant.create({
      data: { name: 'Teste Estoque', slug: `teste-estoque-${randomUUID()}` },
    });
    restaurantId = restaurant.id;
    const user = await prisma.user.create({
      data: {
        name: 'Estoquista',
        email: `estoque-${randomUUID()}@teste.local`,
        passwordHash: 'x',
        role: Role.ADMIN,
        restaurantId,
      },
    });
    userId = user.id;
    const category = await prisma.category.create({
      data: { name: `Categoria ${randomUUID()}`, restaurantId },
    });
    categoryId = category.id;

    laranjaId = (
      await prisma.ingredient.create({
        data: { name: 'Laranja', restaurantId, unit: 'kg', minQuantity: 5 },
      })
    ).id;
    acucarId = (
      await prisma.ingredient.create({ data: { name: 'Açúcar', restaurantId, unit: 'kg' } })
    ).id;
    sucoId = (
      await prisma.product.create({
        data: { name: 'Suco de Laranja', price: 10, categoryId, restaurantId },
      })
    ).id;
    // Produto sem ficha e sem custo: é ele que a cobertura do CMV precisa denunciar.
    pastelId = (
      await prisma.product.create({ data: { name: 'Pastel', price: 8, categoryId, restaurantId } })
    ).id;
  });

  afterAll(async () => {
    await prisma.stockMovement.deleteMany({ where: { restaurantId } });
    await prisma.recipeLine.deleteMany({ where: { product: { restaurantId } } });
    await prisma.payment.deleteMany({ where: { restaurantId } });
    await prisma.orderItem.deleteMany({ where: { order: { restaurantId } } });
    await prisma.order.deleteMany({ where: { restaurantId } });
    await prisma.product.deleteMany({ where: { restaurantId } });
    await prisma.ingredient.deleteMany({ where: { restaurantId } });
    await prisma.category.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  const saldo = async (ingredientId: string) =>
    Number((await prisma.ingredient.findUniqueOrThrow({ where: { id: ingredientId } })).quantity);

  describe('movimentações', () => {
    beforeEach(async () => {
      await prisma.stockMovement.deleteMany({ where: { restaurantId } });
      await prisma.ingredient.update({ where: { id: laranjaId }, data: { quantity: 0, cost: null } });
    });

    it('compra entra no saldo e grava o custo pago', async () => {
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.PURCHASE, quantity: 10, unitCost: 4.5 },
        { userId },
      );
      expect(await saldo(laranjaId)).toBe(10);
      const ingredient = await prisma.ingredient.findUniqueOrThrow({ where: { id: laranjaId } });
      expect(Number(ingredient.cost)).toBe(4.5);
    });

    it('perda e consumo saem do saldo', async () => {
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.PURCHASE, quantity: 10 },
        { userId },
      );
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.LOSS, quantity: 1.5 },
        { userId },
      );
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.CONSUMPTION, quantity: 2 },
        { userId },
      );
      expect(await saldo(laranjaId)).toBe(6.5);
    });

    it('inventário define o saldo, não soma', async () => {
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.PURCHASE, quantity: 10 },
        { userId },
      );
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.ADJUSTMENT, quantity: 7 },
        { userId },
      );
      expect(await saldo(laranjaId)).toBe(7);
    });

    it('cada movimentação guarda o saldo resultante, pro extrato ser conferível', async () => {
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.PURCHASE, quantity: 10 },
        { userId },
      );
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.LOSS, quantity: 4 },
        { userId },
      );
      const extrato = await stockService.movements(restaurantId, laranjaId);
      expect(extrato.movements.map((m) => m.balanceAfter)).toEqual([6, 10]);
    });

    it('recusa quantidade negativa', async () => {
      await expect(
        stockService.record(
          restaurantId,
          { ingredientId: laranjaId, type: StockMovementType.PURCHASE, quantity: -1 },
          { userId },
        ),
      ).rejects.toThrow();
    });

    it('aponta quem está abaixo do mínimo', async () => {
      await stockService.record(
        restaurantId,
        { ingredientId: laranjaId, type: StockMovementType.ADJUSTMENT, quantity: 3 },
        { userId },
      );
      const baixos = await stockService.list(restaurantId, { lowOnly: true });
      expect(baixos.map((row) => row.name)).toEqual(['Laranja']);
    });
  });

  describe('custo e CMV', () => {
    beforeEach(async () => {
      await prisma.recipeLine.deleteMany({ where: { product: { restaurantId } } });
      await prisma.ingredient.update({ where: { id: laranjaId }, data: { cost: 4 } });
      await prisma.ingredient.update({ where: { id: acucarId }, data: { cost: 2 } });
      await prisma.product.update({ where: { id: sucoId }, data: { cost: null } });
    });

    it('custo e margem vêm da ficha técnica', async () => {
      const ficha = await recipeService.replace(restaurantId, sucoId, [
        { ingredientId: laranjaId, quantity: 0.5 },
        { ingredientId: acucarId, quantity: 0.05 },
      ]);
      // 0,5 kg x R$4 + 0,05 kg x R$2 = R$2,10 num produto de R$10 -> 79% de margem.
      expect(ficha.unitCost).toBe(2.1);
      expect(ficha.costSource).toBe('recipe');
      expect(ficha.margin?.percent).toBe(79);
    });

    it('sem ficha, usa o custo digitado no produto', async () => {
      await prisma.product.update({ where: { id: sucoId }, data: { cost: 3 } });
      const ficha = await recipeService.get(restaurantId, sucoId);
      expect(ficha.unitCost).toBe(3);
      expect(ficha.costSource).toBe('direct');
    });

    it('avisa quando a ficha existe mas falta custo de insumo', async () => {
      await prisma.ingredient.update({ where: { id: acucarId }, data: { cost: null } });
      const ficha = await recipeService.replace(restaurantId, sucoId, [
        { ingredientId: laranjaId, quantity: 0.5 },
        { ingredientId: acucarId, quantity: 0.05 },
      ]);
      expect(ficha.costIncomplete).toBe(true);
      expect(ficha.unitCost).toBe(2);
    });

    it('recusa insumo repetido na ficha', async () => {
      await expect(
        recipeService.replace(restaurantId, sucoId, [
          { ingredientId: laranjaId, quantity: 1 },
          { ingredientId: laranjaId, quantity: 2 },
        ]),
      ).rejects.toThrow();
    });

    it('CMV declara a cobertura e lista o que falta cadastrar', async () => {
      await recipeService.replace(restaurantId, sucoId, [{ ingredientId: laranjaId, quantity: 0.5 }]);

      const order = await prisma.order.create({
        data: {
          restaurantId,
          status: OrderStatus.PAID,
          closedAt: new Date(),
          serviceRate: 0,
          items: {
            create: [
              { productId: sucoId, quantity: 2, unitPrice: 10 },
              { productId: pastelId, quantity: 1, unitPrice: 8 },
            ],
          },
        },
      });

      const from = new Date();
      from.setDate(from.getDate() - 1);
      const cmv = await recipeService.cmv(restaurantId, { from, to: new Date() });

      // 2 sucos a R$2 de custo = R$4 de custo sobre R$20 vendidos = 20%. O pastel, sem
      // custo nenhum, fica FORA da conta e aparece como descoberto — não entra valendo 0.
      expect(cmv.cost).toBe(4);
      expect(cmv.cmvPercent).toBe(20);
      expect(cmv.soldValue).toBe(28);
      expect(cmv.coverage.unitsWithCost).toBe(2);
      expect(cmv.coverage.unitsTotal).toBe(3);
      expect(cmv.coverage.missing.map((p) => p.name)).toEqual(['Pastel']);

      await prisma.orderItem.deleteMany({ where: { orderId: order.id } });
      await prisma.order.delete({ where: { id: order.id } });
    });
  });

  describe('baixa automática na venda', () => {
    const pedidoPronto = async () =>
      prisma.order.create({
        data: {
          restaurantId,
          status: OrderStatus.READY_FOR_PAYMENT,
          serviceRate: 0,
          items: { create: [{ productId: sucoId, quantity: 2, unitPrice: 10 }] },
        },
      });

    beforeEach(async () => {
      await prisma.stockMovement.deleteMany({ where: { restaurantId } });
      await prisma.recipeLine.deleteMany({ where: { product: { restaurantId } } });
      await recipeService.replace(restaurantId, sucoId, [{ ingredientId: laranjaId, quantity: 0.5 }]);
      await prisma.ingredient.update({ where: { id: laranjaId }, data: { quantity: 10 } });
    });

    it('desligada (padrão), o pagamento não mexe no estoque', async () => {
      await prisma.restaurant.update({ where: { id: restaurantId }, data: { stockAutoConsume: false } });
      const order = await pedidoPronto();
      await paymentService.pay(order.id, [{ method: PaymentMethod.PIX, amount: 20 }], {
        userId,
        tenantId: restaurantId,
      });
      expect(await saldo(laranjaId)).toBe(10);
    });

    it('ligada, o pedido pago dá baixa pela ficha técnica', async () => {
      await prisma.restaurant.update({ where: { id: restaurantId }, data: { stockAutoConsume: true } });
      const order = await pedidoPronto();
      await paymentService.pay(order.id, [{ method: PaymentMethod.PIX, amount: 20 }], {
        userId,
        tenantId: restaurantId,
      });
      // 2 sucos x 0,5 kg = 1 kg.
      expect(await saldo(laranjaId)).toBe(9);
      const movements = await prisma.stockMovement.findMany({ where: { orderId: order.id } });
      expect(movements).toHaveLength(1);
      expect(movements[0].type).toBe(StockMovementType.CONSUMPTION);
      await prisma.restaurant.update({ where: { id: restaurantId }, data: { stockAutoConsume: false } });
    });
  });
});
