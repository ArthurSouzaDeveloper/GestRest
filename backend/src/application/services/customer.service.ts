import { AuditAction, OrderStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { NotFoundError } from '../../utils/errors';
import { auditService } from './audit.service';

const publicSelect = { id: true, name: true, createdAt: true };

export const customerService = {
  /**
   * Lista de clientes do painel. Antes devolvia só nome/telefone de todo mundo, sem busca
   * e sem nada sobre o cliente — e nenhuma tela chamava isso (ver auditoria de
   * arquitetura). Agora cada linha vem com quantos pedidos pagou, quanto gastou e quando
   * foi a última vez, que é o que faz a lista valer alguma coisa pro dono.
   *
   * Faturamento por cliente vem de Payment (dinheiro recebido), mesma origem do relatório,
   * pra os dois números nunca discordarem.
   */
  async list(tenantId: string, params: { search?: string; take?: number } = {}) {
    const search = params.search?.trim();
    const digits = search?.replace(/\D/g, '') ?? '';

    const customers = await prisma.customer.findMany({
      where: {
        restaurantId: tenantId,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                ...(digits.length >= 3
                  ? [
                      { phoneNormalized: { contains: digits } },
                      { cpfNormalized: { contains: digits } },
                    ]
                  : []),
              ],
            }
          : {}),
      },
      select: { ...publicSelect, phone: true, cpf: true },
      orderBy: { createdAt: 'desc' },
      take: Math.min(params.take ?? 100, 500),
    });

    if (customers.length === 0) return [];

    const ids = customers.map((c) => c.id);
    const [orderStats, paymentRows] = await Promise.all([
      prisma.order.groupBy({
        by: ['customerId'],
        _count: true,
        _max: { closedAt: true },
        where: { restaurantId: tenantId, customerId: { in: ids }, status: OrderStatus.PAID },
      }),
      prisma.payment.findMany({
        where: { restaurantId: tenantId, order: { customerId: { in: ids } } },
        select: { amount: true, order: { select: { customerId: true } } },
      }),
    ]);

    const spent = new Map<string, number>();
    for (const row of paymentRows) {
      const customerId = row.order.customerId;
      if (!customerId) continue;
      spent.set(customerId, (spent.get(customerId) ?? 0) + Number(row.amount));
    }

    return customers.map((customer) => {
      const stats = orderStats.find((s) => s.customerId === customer.id);
      return {
        ...customer,
        orders: stats?._count ?? 0,
        lastOrderAt: stats?._max.closedAt ?? null,
        totalSpent: Math.round((spent.get(customer.id) ?? 0) * 100) / 100,
      };
    });
  },

  /** Histórico de um cliente: os pedidos dele, do mais recente pro mais antigo. */
  async history(tenantId: string, id: string, take = 30) {
    const customer = await prisma.customer.findFirst({
      where: { id, restaurantId: tenantId },
      select: { ...publicSelect, phone: true, cpf: true },
    });
    if (!customer) throw new NotFoundError('Cliente');

    const orders = await prisma.order.findMany({
      where: { restaurantId: tenantId, customerId: id },
      orderBy: { createdAt: 'desc' },
      take: Math.min(take, 100),
      select: {
        id: true,
        number: true,
        orderType: true,
        status: true,
        createdAt: true,
        closedAt: true,
        deliveryStreet: true,
        deliveryNumber: true,
        payments: { select: { amount: true, method: true } },
        items: { select: { quantity: true, product: { select: { name: true } } } },
      },
    });

    return {
      customer,
      orders: orders.map((order) => ({
        id: order.id,
        number: order.number,
        orderType: order.orderType,
        status: order.status,
        createdAt: order.createdAt,
        closedAt: order.closedAt,
        address:
          order.deliveryStreet ? `${order.deliveryStreet}, ${order.deliveryNumber ?? 's/n'}` : null,
        paid: Math.round(order.payments.reduce((acc, p) => acc + Number(p.amount), 0) * 100) / 100,
        methods: [...new Set(order.payments.map((p) => p.method))],
        items: order.items.map((item) => `${item.quantity}x ${item.product.name}`),
      })),
    };
  },

  /**
   * Direito do titular à eliminação de dados pessoais (LGPD, Art. 18, VI): apaga
   * nome/telefone identificáveis do cadastro do cliente. NÃO apaga o endereço de entrega
   * já salvo em cada Order (snapshot tirado no momento daquele pedido) nem os próprios
   * pedidos — isso fica de propósito, porque é histórico financeiro/fiscal do restaurante
   * e o prazo de guarda exigido por lei é uma decisão que depende de contador/advogado,
   * não algo que o código deveria decidir sozinho. Ação irreversível — não há "desfazer".
   */
  async anonymize(tenantId: string, id: string, actor: { userId: string; ip?: string }) {
    const customer = await prisma.customer.findFirst({ where: { id, restaurantId: tenantId } });
    if (!customer) throw new NotFoundError('Cliente');

    const anonymized = await prisma.customer.update({
      where: { id },
      data: { name: 'Cliente removido (LGPD)', phone: null, phoneNormalized: null, cpf: null, cpfNormalized: null },
      select: publicSelect,
    });

    await auditService.record({
      action: AuditAction.CUSTOMER_ANONYMIZED,
      userId: actor.userId,
      restaurantId: tenantId,
      entity: 'Customer',
      entityId: id,
      ip: actor.ip,
    });

    return anonymized;
  },
};
