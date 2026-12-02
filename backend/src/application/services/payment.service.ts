import { AuditAction, OrderStatus, OrderType, PaymentMethod } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AppError, ConflictError, NotFoundError } from '../../utils/errors';
import { emitTenant, ROOMS } from '../../socket';
import { auditService } from './audit.service';
import { computeTotals, orderInclude, serializeOrder, syncTableStatus } from './order.helpers';
import { stockService } from './stock.service';

interface PaymentLine {
  method: PaymentMethod;
  amount: number;
  cashReceived?: number;
}

interface Ctx {
  userId: string;
  ip?: string;
  tenantId: string;
}

/**
 * `automatic` marca que o pagamento nasceu de uma rotina (conclusão pelo tempo estimado,
 * entrega automática de retirada) e não de alguém no caixa. Sem essa marca, esses
 * pagamentos ficavam assinados pelo usuário que a rotina usa como ator e eram
 * indistinguíveis de um recebimento manual numa conferência de caixa.
 */
interface PayOptions {
  automatic?: boolean;
}

export const paymentService = {
  /** Registers one or more payment lines (mixed payment) and closes the order. */
  async pay(orderId: string, lines: PaymentLine[], ctx: Ctx, opts: PayOptions = {}) {
    if (lines.length === 0) throw new AppError('Nenhum pagamento informado');

    const order = await prisma.order.findFirst({
      where: { id: orderId, restaurantId: ctx.tenantId },
      include: orderInclude,
    });
    if (!order) throw new NotFoundError('Pedido');
    if (order.status === OrderStatus.PAID) throw new ConflictError('Pedido já pago');
    if (order.status !== OrderStatus.READY_FOR_PAYMENT) {
      throw new ConflictError('Pedido ainda não está pronto para pagamento');
    }

    const totals = computeTotals(order);
    const totalPaid = lines.reduce((acc, l) => acc + l.amount, 0);
    if (totalPaid + 0.001 < totals.remaining) {
      throw new AppError(
        `Valor insuficiente. Faltam R$ ${(totals.remaining - totalPaid).toFixed(2)}`,
      );
    }

    await prisma.$transaction(async (tx) => {
      // Trava a transição de status ATOMICAMENTE (updateMany com WHERE status=... em vez
      // de update simples por id): se duas requisições quase simultâneas chegarem aqui pro
      // mesmo pedido (duplo clique no botão "Pagar", retry de rede), o Postgres serializa as
      // duas escritas na mesma linha — a segunda só resolve seu UPDATE depois da primeira
      // commitar, e nesse ponto o status já não é mais READY_FOR_PAYMENT, então count vem 0
      // e ela é rejeitada aqui, ANTES de criar qualquer Payment. Sem isso, ambas passavam a
      // checagem de status feita antes da transação e cada uma criava seus próprios
      // pagamentos — dinheiro contado em dobro no fechamento de caixa.
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: OrderStatus.READY_FOR_PAYMENT },
        data: { status: OrderStatus.PAID, closedAt: new Date() },
      });
      if (claimed.count === 0) {
        throw new ConflictError('Pedido já foi pago ou teve o status alterado por outra ação');
      }

      for (const line of lines) {
        let change = 0;
        if (line.method === PaymentMethod.CASH && line.cashReceived) {
          change = Math.max(0, line.cashReceived - line.amount);
        }
        await tx.payment.create({
          data: {
            orderId,
            restaurantId: ctx.tenantId,
            method: line.method,
            amount: line.amount,
            change,
            cashierId: ctx.userId,
            automatic: opts.automatic ?? false,
          },
        });
      }
      // Other comandas may still be active at this table — recompute from all of them
      // rather than assuming the table is free just because this one comanda paid out.
      // Pedido online (delivery/retirada) não tem mesa — nada a sincronizar nesse caso.
      if (order.tableId) await syncTableStatus(order.tableId, tx);
    });

    await auditService.record({
      action: AuditAction.PAYMENT_RECEIVED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'Order',
      entityId: orderId,
      ip: ctx.ip,
      metadata: {
        total: totals.total,
        methods: lines.map((l) => l.method),
        automatic: opts.automatic ?? false,
      },
    });

    // Baixa de estoque pela ficha técnica, se o restaurante tiver isso ligado. Fica FORA
    // da transação e não propaga erro de propósito: uma falha de estoque não pode derrubar
    // uma venda já cobrada (ver stock.service.ts#consumeForOrder).
    await stockService.consumeForOrder(ctx.tenantId, orderId);

    const updated = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
    const payload = updated ? serializeOrder(updated) : null;
    emitTenant(ctx.tenantId, [ROOMS.FLOOR, ROOMS.CASHIER, ROOMS.DASHBOARD], 'order:paid', payload);
    return payload;
  },

  /**
   * "Marcar Entregue" for an online order (delivery/pickup) — since payment is COD, handing
   * the order over IS the payment moment. Reuses pay() with a single line synthesized from
   * what the customer already declared at checkout (declaredPaymentMethod/changeFor), so the
   * whole payment/audit/status machinery stays identical to the dine-in cashier flow.
   */
  async deliverOnline(orderId: string, ctx: Ctx, opts: PayOptions = {}) {
    const order = await prisma.order.findFirst({
      where: { id: orderId, restaurantId: ctx.tenantId },
      include: orderInclude,
    });
    if (!order) throw new NotFoundError('Pedido');
    if (order.orderType === OrderType.DINE_IN) throw new AppError('Este pedido não é online');
    if (order.status !== OrderStatus.READY_FOR_PAYMENT) {
      throw new ConflictError('Pedido ainda não está pronto para entrega');
    }

    const totals = computeTotals(order);
    return paymentService.pay(
      orderId,
      [
        {
          method: order.declaredPaymentMethod ?? PaymentMethod.CASH,
          amount: totals.total,
          cashReceived: order.changeFor !== null ? Number(order.changeFor) : undefined,
        },
      ],
      ctx,
      opts,
    );
  },
};
