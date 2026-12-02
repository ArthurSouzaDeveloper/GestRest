import { AdditionalKind, OrderStatus, Prisma, TableStatus } from '@prisma/client';
import { AppError } from '../../utils/errors';

/** Só os dígitos de um telefone — usado só pra exibição/contato, não mais pra identidade do cliente (ver normalizeCpf). */
export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

/** Só os dígitos de um CPF — é a chave de identidade do cliente no site público agora
 * (telefone pode mudar, CPF não). */
export function normalizeCpf(cpf: string): string {
  return cpf.replace(/\D/g, '');
}

/**
 * Valida um CPF pelo algoritmo oficial (dígitos verificadores) — recebe já só os dígitos
 * (ver normalizeCpf). Rejeita também os "CPFs" de 11 dígitos repetidos (111.111.111-11 etc.),
 * que passariam no cálculo do dígito verificador mas nunca são CPFs reais emitidos.
 */
export function isValidCpf(digits: string): boolean {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;

  const checkDigit = (base: string, factorStart: number): number => {
    let sum = 0;
    for (let i = 0; i < base.length; i++) sum += Number(base[i]) * (factorStart - i);
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };

  return checkDigit(digits.slice(0, 9), 10) === Number(digits[9]) && checkDigit(digits.slice(0, 10), 11) === Number(digits[10]);
}

/**
 * Normaliza texto pra COMPARAÇÃO de endereço (nunca pra exibição) — sem acento, minúsculo,
 * espaços duplicados colapsados. Sem isso, "Rua Ana Esperança, 138" e "rua ana esperanca 138"
 * (mesmo endereço, digitado diferente em duas visitas, ou vindo do autocomplete numa vez e
 * digitado à mão na outra) viravam dois endereços salvos "diferentes" em vez de reconhecidos
 * como o mesmo — achado do cliente/dono: "melhore o reconhecimento de endereço".
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Regra do produto montável ("Monte o Seu"): o preço vem inteiro do sabor-base, então o
 * item precisa de exatamente 1 adicional BASE — sem base seria um item de R$0, com 2+ o
 * cliente pagaria dois pratos num só. Não-montáveis não podem receber BASE nenhuma (base
 * de outro prato colada num pastel comum cobraria dois pratos também).
 */
export function assertCustomProductBase(
  product: { isCustom: boolean; name: string },
  additionals: { kind: AdditionalKind }[],
): void {
  const baseCount = additionals.filter((a) => a.kind === AdditionalKind.BASE).length;
  if (product.isCustom && baseCount !== 1) {
    throw new AppError(`Escolha o sabor-base de "${product.name}"`);
  }
  if (!product.isCustom && baseCount > 0) {
    throw new AppError(`"${product.name}" não aceita sabor-base`);
  }
}

/**
 * Teto do desconto: nunca pode passar do subtotal dos itens ativos. Sem esse limite, um
 * desconto maior que o subtotal gerava taxa de serviço negativa e total negativo, e o
 * pedido fechava como pago sem ninguém receber nada — o `remaining` de computeTotals é
 * travado em zero, então o caixa nem percebia. A folga de 0,001 é só arredondamento.
 */
export function assertDiscountWithinSubtotal(discount: number, subtotal: number): void {
  if (discount > subtotal + 0.001) {
    throw new AppError(
      `Desconto maior que o valor dos itens (R$ ${subtotal.toFixed(2).replace('.', ',')}). Ajuste o valor.`,
    );
  }
}

/** Standard include used whenever we return a full order to clients. */
export const orderInclude = {
  table: true,
  customer: true,
  waiter: { select: { id: true, name: true } },
  deliveryZone: true,
  items: {
    include: {
      product: { include: { category: true } },
      additionals: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  payments: true,
} satisfies Prisma.OrderInclude;

/** Matches product names built by the menu importer, e.g. "Morango (Frapê)" — mirrors JuiceBuilder.tsx's FRUIT_BASE_RE on the frontend. */
const FRUIT_BASE_RE = /^(.+) \(([^)]+)\)$/;

/**
 * Nome de exibição de um item de pedido: combo de mais de 1 fruta mostra todas + a base
 * (ex.: "Abacaxi + Morango (Água)") em vez de só o nome da fruta de maior preço, que
 * ficaria incompleto. Usado em qualquer lugar que mostre itens pro cliente ou pra equipe
 * (ticket de produção, acompanhamento público, caixa, mesas).
 */
export function itemDisplayName(productName: string, comboLabel: string | null | undefined): string {
  if (!comboLabel) return productName;
  const base = productName.match(FRUIT_BASE_RE)?.[2];
  return base ? `${comboLabel} (${base})` : comboLabel;
}

export type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export interface OrderTotals {
  subtotal: number;
  serviceFee: number;
  discount: number;
  deliveryFee: number;
  total: number;
  paid: number;
  remaining: number;
}

/** Money-safe rounding to 2 decimals. */
const money = (n: number): number => Math.round(n * 100) / 100;

export function computeTotals(order: OrderWithRelations): OrderTotals {
  const subtotal = order.items
    .filter((i) => i.status !== 'CANCELLED')
    .reduce((acc, item) => {
      const additionals = item.additionals.reduce((a, ad) => a + Number(ad.price), 0);
      return acc + (Number(item.unitPrice) + additionals) * item.quantity;
    }, 0);

  const discount = Number(order.discount);
  // Comanda de mesa sempre tem deliveryFee 0 (padrão da coluna) — só pedido online usa isto.
  const deliveryFee = Number(order.deliveryFee);
  const serviceFee = money(((subtotal - discount) * Number(order.serviceRate)) / 100);
  const total = money(subtotal - discount + serviceFee + deliveryFee);
  const paid = order.payments.reduce((acc, p) => acc + Number(p.amount), 0);

  return {
    subtotal: money(subtotal),
    serviceFee,
    discount: money(discount),
    deliveryFee: money(deliveryFee),
    total,
    paid: money(paid),
    remaining: money(Math.max(0, total - paid)),
  };
}

/**
 * Recomputes a table's status from ALL of its currently active (non-paid, non-cancelled)
 * comandas — a table can have several at once (common for big groups splitting into separate
 * tabs), so its status can no longer be derived from a single order in isolation. Priority
 * favors whichever state still needs attention: any comanda still in production outweighs one
 * that's merely open-with-no-items-yet, which in turn outweighs one that's ready for payment —
 * the table only shows READY_FOR_PAYMENT once every comanda on it is.
 */
export async function syncTableStatus(tableId: string, tx: Prisma.TransactionClient): Promise<void> {
  const activeOrders = await tx.order.findMany({
    where: { tableId, status: { notIn: [OrderStatus.PAID, OrderStatus.CANCELLED] } },
    select: { status: true },
  });

  let status: TableStatus;
  if (activeOrders.length === 0) {
    status = TableStatus.FREE;
  } else if (activeOrders.some((o) => o.status === OrderStatus.IN_PRODUCTION)) {
    status = TableStatus.IN_PRODUCTION;
  } else if (activeOrders.some((o) => o.status === OrderStatus.OPEN)) {
    status = TableStatus.OCCUPIED;
  } else {
    status = TableStatus.READY_FOR_PAYMENT;
  }

  await tx.restaurantTable.update({ where: { id: tableId }, data: { status } });
}

/** Serializes Prisma Decimals to numbers and appends computed totals. */
export function serializeOrder(order: OrderWithRelations) {
  return {
    ...order,
    discount: Number(order.discount),
    serviceRate: Number(order.serviceRate),
    deliveryFee: Number(order.deliveryFee),
    changeFor: order.changeFor !== null ? Number(order.changeFor) : null,
    deliveryZone: order.deliveryZone ? { ...order.deliveryZone, fee: Number(order.deliveryZone.fee) } : null,
    items: order.items.map((item) => ({
      ...item,
      unitPrice: Number(item.unitPrice),
      product: { ...item.product, price: Number(item.product.price) },
      additionals: item.additionals.map((a) => ({ ...a, price: Number(a.price) })),
    })),
    payments: order.payments.map((p) => ({ ...p, amount: Number(p.amount), change: Number(p.change) })),
    totals: computeTotals(order),
  };
}

/**
 * Versão pro link público de acompanhamento (e pro "Ver meus pedidos") — o id do pedido
 * (UUID, não-adivinhável) já funciona como a "senha" desse link. Mostra o pedido como o
 * cliente montou: itens com adicionais, observação e preço, taxa de entrega, forma de
 * pagamento escolhida e o endereço de entrega que ele mesmo digitou (pedido do dono, pro
 * cliente conseguir rever pedidos antigos). Continua sem expor telefone/CPF do cliente nem
 * o id interno do caixa que registrou o pagamento (presentes em serializeOrder(), pensado
 * pra tela autenticada da equipe).
 */
export function serializePublicStatus(order: OrderWithRelations) {
  const totals = computeTotals(order);
  const isDelivery = order.orderType === 'DELIVERY';
  return {
    number: order.number,
    status: order.status,
    orderType: order.orderType,
    createdAt: order.createdAt,
    estimatedReadyAt: order.estimatedReadyAt,
    acceptedAt: order.acceptedAt,
    notes: order.notes,
    items: order.items
      .filter((i) => i.status !== 'CANCELLED')
      .map((i) => ({
        name: itemDisplayName(i.product.name, i.comboLabel),
        quantity: i.quantity,
        status: i.status,
        unitPrice: Number(i.unitPrice),
        notes: i.notes,
        additionals: i.additionals.map((a) => ({ name: a.name, price: Number(a.price) })),
        lineTotal: money((Number(i.unitPrice) + i.additionals.reduce((acc, a) => acc + Number(a.price), 0)) * i.quantity),
      })),
    subtotal: totals.subtotal,
    discount: totals.discount,
    deliveryFee: totals.deliveryFee,
    // Pedido dividido isento da taxa (ver order.service.ts#openPublic) — o acompanhamento
    // mostra "Isenta (junto do pedido #N)" em vez de "Grátis".
    deliveryFeeWaivedByOrderNumber: order.deliveryFeeWaivedByOrderNumber,
    total: totals.total,
    paymentMethod: order.declaredPaymentMethod,
    changeFor: order.changeFor !== null ? Number(order.changeFor) : null,
    deliveryAddress: isDelivery
      ? {
          street: order.deliveryStreet,
          number: order.deliveryNumber,
          complement: order.deliveryComplement,
          zone: order.deliveryZone?.name ?? null,
        }
      : null,
  };
}
