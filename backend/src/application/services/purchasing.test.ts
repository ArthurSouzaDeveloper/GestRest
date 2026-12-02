import { randomUUID } from 'crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ExpenseCategory,
  OrderStatus,
  PaymentMethod,
  PurchaseStatus,
  Role,
  StockMovementType,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { purchaseService, supplierService } from './purchase.service';
import { expenseService } from './expense.service';

/**
 * Compras, fornecedores e despesas. O que estes testes fixam: compra só mexe no estoque
 * quando é recebida, o que chega pode ser diferente do que foi pedido, receber duas vezes
 * não dá entrada em dobro, fornecedor arquivado não apaga a compra, e o fluxo de caixa
 * soma venda recebida contra despesa paga.
 */
describe('compras, fornecedores e despesas', () => {
  let restaurantId: string;
  let userId: string;
  let laranjaId: string;
  let acucarId: string;
  let supplierId: string;

  beforeAll(async () => {
    const restaurant = await prisma.restaurant.create({
      data: { name: 'Teste Compras', slug: `teste-compras-${randomUUID()}` },
    });
    restaurantId = restaurant.id;
    userId = (
      await prisma.user.create({
        data: {
          name: 'Comprador',
          email: `compras-${randomUUID()}@teste.local`,
          passwordHash: 'x',
          role: Role.ADMIN,
          restaurantId,
        },
      })
    ).id;
    laranjaId = (
      await prisma.ingredient.create({
        data: { name: 'Laranja', restaurantId, unit: 'kg', minQuantity: 10 },
      })
    ).id;
    acucarId = (
      await prisma.ingredient.create({ data: { name: 'Açúcar', restaurantId, unit: 'kg' } })
    ).id;
    supplierId = (await supplierService.create(restaurantId, { name: 'Hortifruti do Zé' })).id;
  });

  afterAll(async () => {
    await prisma.expense.deleteMany({ where: { restaurantId } });
    await prisma.stockMovement.deleteMany({ where: { restaurantId } });
    await prisma.purchaseItem.deleteMany({ where: { purchaseOrder: { restaurantId } } });
    await prisma.purchaseOrder.deleteMany({ where: { restaurantId } });
    await prisma.supplier.deleteMany({ where: { restaurantId } });
    await prisma.payment.deleteMany({ where: { restaurantId } });
    await prisma.order.deleteMany({ where: { restaurantId } });
    await prisma.ingredient.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  const saldo = async (id: string) =>
    Number((await prisma.ingredient.findUniqueOrThrow({ where: { id } })).quantity);

  const novaCompra = () =>
    purchaseService.create(
      restaurantId,
      {
        supplierId,
        items: [
          { ingredientId: laranjaId, quantity: 20, unitCost: 4 },
          { ingredientId: acucarId, quantity: 5, unitCost: 3 },
        ],
      },
      { userId },
    );

  beforeEach(async () => {
    await prisma.expense.deleteMany({ where: { restaurantId } });
    await prisma.stockMovement.deleteMany({ where: { restaurantId } });
    await prisma.purchaseItem.deleteMany({ where: { purchaseOrder: { restaurantId } } });
    await prisma.purchaseOrder.deleteMany({ where: { restaurantId } });
    await prisma.ingredient.updateMany({
      where: { restaurantId },
      data: { quantity: 0, cost: null },
    });
  });

  it('a compra criada não mexe no estoque', async () => {
    const compra = await novaCompra();
    expect(compra.status).toBe(PurchaseStatus.DRAFT);
    expect(compra.total).toBe(95);
    expect(await saldo(laranjaId)).toBe(0);
  });

  it('receber dá entrada no estoque e grava o custo pago', async () => {
    const compra = await novaCompra();
    const recebida = await purchaseService.receive(restaurantId, compra.id, {}, { userId });

    expect(recebida.status).toBe(PurchaseStatus.RECEIVED);
    expect(await saldo(laranjaId)).toBe(20);
    expect(await saldo(acucarId)).toBe(5);

    const laranja = await prisma.ingredient.findUniqueOrThrow({ where: { id: laranjaId } });
    expect(Number(laranja.cost)).toBe(4);

    const movimentos = await prisma.stockMovement.findMany({ where: { restaurantId } });
    expect(movimentos).toHaveLength(2);
    expect(movimentos.every((m) => m.type === StockMovementType.PURCHASE)).toBe(true);
  });

  it('o que chega pode ser menos do que foi pedido', async () => {
    const compra = await novaCompra();
    const recebida = await purchaseService.receive(
      restaurantId,
      compra.id,
      { received: { [laranjaId]: 15, [acucarId]: 0 } },
      { userId },
    );

    expect(await saldo(laranjaId)).toBe(15);
    expect(await saldo(acucarId)).toBe(0);
    // Pedido R$95, chegou R$60 — e é o valor recebido que vira despesa.
    expect(recebida.total).toBe(95);
    expect(recebida.receivedTotal).toBe(60);
    // Item que não chegou fica registrado com 0, não como "não conferido".
    const acucar = recebida.items.find((item) => item.ingredient.id === acucarId);
    expect(acucar?.receivedQuantity).toBe(0);
  });

  it('receber duas vezes não dá entrada em dobro', async () => {
    const compra = await novaCompra();
    await purchaseService.receive(restaurantId, compra.id, {}, { userId });
    await expect(purchaseService.receive(restaurantId, compra.id, {}, { userId })).rejects.toThrow();
    expect(await saldo(laranjaId)).toBe(20);
  });

  it('receber pode lançar a despesa do valor que chegou', async () => {
    const compra = await novaCompra();
    await purchaseService.receive(
      restaurantId,
      compra.id,
      { received: { [laranjaId]: 10, [acucarId]: 5 }, createExpense: true },
      { userId },
    );

    const despesas = await expenseService.list(restaurantId, { pendingOnly: true });
    expect(despesas).toHaveLength(1);
    expect(despesas[0].amount).toBe(55);
    expect(despesas[0].category).toBe(ExpenseCategory.INGREDIENTS);
    expect(despesas[0].supplierName).toBe('Hortifruti do Zé');
  });

  it('compra cancelada não pode ser recebida', async () => {
    const compra = await novaCompra();
    await purchaseService.setStatus(restaurantId, compra.id, PurchaseStatus.CANCELLED);
    await expect(purchaseService.receive(restaurantId, compra.id, {}, { userId })).rejects.toThrow();
    expect(await saldo(laranjaId)).toBe(0);
  });

  it('arquivar o fornecedor não apaga a compra dele', async () => {
    const compra = await novaCompra();
    const temporario = await supplierService.create(restaurantId, { name: `Temp ${randomUUID()}` });
    const outra = await purchaseService.create(
      restaurantId,
      { supplierId: temporario.id, items: [{ ingredientId: laranjaId, quantity: 1, unitCost: 1 }] },
      { userId },
    );

    await supplierService.remove(restaurantId, temporario.id);

    const aindaExiste = await purchaseService.get(restaurantId, outra.id);
    expect(aindaExiste.id).toBe(outra.id);
    // Arquivar não apaga o fornecedor, então o vínculo continua e a compra ainda sabe de
    // quem foi — é isso que mantém o histórico legível depois de arquivar.
    expect(aindaExiste.supplierId).toBe(temporario.id);
    expect(aindaExiste.supplierName).toBe(temporario.name);
    // E o fornecedor arquivado sai da lista.
    const ativos = await supplierService.list(restaurantId);
    expect(ativos.map((s) => s.id)).not.toContain(temporario.id);
    expect(compra.id).toBeTruthy();
  });

  it('sugere compra do que está no mínimo, com quanto falta', async () => {
    const sugestoes = await purchaseService.suggestions(restaurantId);
    const laranja = sugestoes.find((s) => s.ingredientId === laranjaId);
    // Saldo 0 e mínimo 10: faltam 10 kg. O açúcar não tem mínimo, então não é sugerido.
    expect(laranja?.suggested).toBe(10);
    expect(sugestoes.map((s) => s.ingredientId)).not.toContain(acucarId);
  });

  describe('fluxo de caixa', () => {
    it('soma venda recebida contra despesa paga e separa o que está em aberto', async () => {
      const order = await prisma.order.create({
        data: { restaurantId, status: OrderStatus.PAID, closedAt: new Date(), serviceRate: 0 },
      });
      await prisma.payment.create({
        data: {
          orderId: order.id,
          restaurantId,
          method: PaymentMethod.PIX,
          amount: 200,
          cashierId: userId,
        },
      });
      await expenseService.create(
        restaurantId,
        {
          category: ExpenseCategory.UTILITIES,
          description: 'Luz',
          amount: 80,
          paidAt: new Date(),
        },
        { userId },
      );
      // Conta a pagar: não entra no caixa do período, aparece como pendência.
      await expenseService.create(
        restaurantId,
        { category: ExpenseCategory.RENT, description: 'Aluguel', amount: 1500 },
        { userId },
      );

      const from = new Date();
      from.setDate(from.getDate() - 1);
      const caixa = await expenseService.cashflow(restaurantId, { from, to: new Date() });

      expect(caixa.totals.in).toBe(200);
      expect(caixa.totals.out).toBe(80);
      expect(caixa.totals.net).toBe(120);
      expect(caixa.pending.total).toBe(1500);
      expect(caixa.pending.count).toBe(1);
      expect(caixa.byCategory).toEqual([{ category: ExpenseCategory.UTILITIES, amount: 80 }]);
    });

    it('marcar como paga move a despesa de pendente para o caixa', async () => {
      const despesa = await expenseService.create(
        restaurantId,
        { category: ExpenseCategory.FEES, description: 'Taxa de cartão', amount: 30 },
        { userId },
      );

      const from = new Date();
      from.setDate(from.getDate() - 1);
      expect((await expenseService.cashflow(restaurantId, { from, to: new Date() })).totals.out).toBe(0);

      await expenseService.setPaid(restaurantId, despesa.id, true);
      const depois = await expenseService.cashflow(restaurantId, { from, to: new Date() });
      expect(depois.totals.out).toBe(30);
      expect(depois.pending.total).toBe(0);
    });
  });
});
