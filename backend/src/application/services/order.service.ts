import {
  AuditAction,
  DeliveryPricingMode,
  OrderStatus,
  OrderType,
  PaymentMethod,
  Prisma,
  ProductionStatus,
  Role,
  Station,
} from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AppError, ConflictError, NotFoundError } from '../../utils/errors';
import { emitTenant, ROOMS } from '../../socket';
import { auditService } from './audit.service';
import { ALL_INGREDIENTS_IN_STOCK, SOLD_OUT_INGREDIENTS } from './catalog.service';
import { deliveryPricingService } from './deliveryPricing.service';
import { etaService } from './eta.service';
import { printJobService } from './printJob.service';
import {
  assertCustomProductBase,
  assertDiscountWithinSubtotal,
  computeTotals,
  normalizeCpf,
  normalizeForMatch,
  normalizePhone,
  orderInclude,
  serializeOrder,
  syncTableStatus,
} from './order.helpers';

interface Ctx {
  userId: string;
  ip?: string;
  tenantId: string;
  role: Role;
}

// Garçom só pode cancelar o que ele mesmo lançou por engano, e só enquanto a cozinha
// ainda não colocou a mão: item ainda não finalizado, pedido ainda sem nenhum item em
// preparo. Caixa/gerente/admin mantêm o poder de cancelar em qualquer estágio (ex.:
// correção de conta, cliente foi embora sem pagar).
const UNRESTRICTED_CANCEL_ROLES: Role[] = [Role.CASHIER, Role.MANAGER, Role.ADMIN];

interface NewItemInput {
  productId: string;
  quantity: number;
  notes?: string;
  additionalIds?: string[];
  // "Monte o Seu" de sucos com mais de 1 fruta (ver createOrderItems) — quando presente,
  // productId acima é ignorado para fins de preço/estação, é só o que o cliente mandou
  // como referência.
  comboProductIds?: string[];
}

/** Janela (min) em que um segundo pedido de entrega do mesmo cliente pro mesmo endereço sai
 * sem taxa de entrega — ver openPublic ("pedido dividido"). Fixa por enquanto (pedido do
 * cliente/dono: 10 minutos). */
export const DELIVERY_FEE_SPLIT_WINDOW_MINUTES = 10;

// Regra do dono do restaurante: ao combinar mais de 1 fruta num suco/frapê, o preço é
// sempre o da combinação fruta+base mais cara entre as escolhidas, mais esse valor fixo
// por fruta adicional (a partir da 2ª). Nunca confiado do cliente — sempre recalculado
// aqui a partir dos productId reais.
const EXTRA_FRUIT_PRICE = 1;
// Mesmo critério (nome da categoria) já usado no frontend pra decidir quando mostrar o
// JuiceBuilder em vez da grade normal — mantém os dois lados consistentes sem precisar
// de um campo novo no schema só pra isso.
const JUICE_CATEGORY_NAME = 'sucos';
// Espelha JuiceBuilder.tsx FRUIT_BASE_RE — extrai só o nome da fruta de "Fruta (Base)".
const FRUIT_NAME_RE = /^(.+) \([^)]+\)$/;
function fruitName(productName: string): string {
  const m = productName.match(FRUIT_NAME_RE);
  return m ? m[1] : productName;
}

export interface PublicOrderInput {
  orderType: 'DELIVERY' | 'PICKUP';
  customerName: string;
  customerPhone: string;
  customerCpf?: string;
  deliveryZoneId?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  deliveryStreet?: string;
  deliveryNumber?: string;
  deliveryCep?: string;
  deliveryComplement?: string;
  declaredPaymentMethod: PaymentMethod;
  changeFor?: number;
  notes?: string;
  items: NewItemInput[];
}

const stationRoom: Record<Station, string | null> = {
  [Station.KITCHEN]: ROOMS.KITCHEN,
  [Station.JUICE_BAR]: ROOMS.JUICE_BAR,
  [Station.NONE]: null,
};

/**
 * Acorda a(s) tela(s) de produção pra itens que acabaram de ficar visíveis/acionáveis —
 * reaproveitado por accept() (aceite manual de pedido online) e por openPublic() quando o
 * aceite automático está ligado (mesmo momento lógico, só disparado em pontos diferentes).
 */
function broadcastProductionUpdate(tenantId: string, orderId: string, stations: Iterable<Station>) {
  const rooms = [...stations].map((s) => stationRoom[s]).filter((r): r is string => Boolean(r));
  if (rooms.length) emitTenant(tenantId, rooms, 'production:updated', { orderId });
}

/** Recomputes order status from item statuses and syncs the table (across ALL of its comandas). */
async function syncOrderStatus(orderId: string, tx: Prisma.TransactionClient = prisma) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  });
  // PENDING (pedido online aguardando aceite) só sai desse estado via accept() — nunca
  // por recálculo automático a partir do status dos itens.
  if (
    !order ||
    order.status === OrderStatus.PAID ||
    order.status === OrderStatus.CANCELLED ||
    order.status === OrderStatus.PENDING
  ) {
    return;
  }

  const active = order.items.filter((i) => i.status !== ProductionStatus.CANCELLED);

  let status: OrderStatus = OrderStatus.OPEN;
  if (active.length > 0) {
    const allDone = active.every((i) => i.status === ProductionStatus.DONE);
    status = allDone ? OrderStatus.READY_FOR_PAYMENT : OrderStatus.IN_PRODUCTION;
  }

  // readyAt marca quando o pedido ENTROU em READY_FOR_PAYMENT (pra entrega automática de
  // retirada contar o tempo parado "Pronto" — ver autoDeliverPickup.service.ts). Só carimba
  // na transição (não re-stampa se já estava pronto) e zera se sair desse estado (ex.: item
  // novo adicionado depois de tudo pronto empurra de volta pra IN_PRODUCTION).
  const data: Prisma.OrderUpdateInput = { status };
  if (status === OrderStatus.READY_FOR_PAYMENT) {
    if (order.status !== OrderStatus.READY_FOR_PAYMENT) data.readyAt = new Date();
  } else if (order.readyAt) {
    data.readyAt = null;
  }

  await tx.order.update({ where: { id: orderId }, data });
  // Pedido online (delivery/retirada) não tem mesa — nada a sincronizar nesse caso.
  if (order.tableId) await syncTableStatus(order.tableId, tx);
}

interface CreatedOrderItems {
  touchedStations: Set<Station>;
  // Itens recém-criados, com produto/adicionais carregados — usado por
  // printJobService.enqueueForItems() pra montar o texto do ticket sem precisar buscar
  // tudo de novo. Vazio de conteúdo relevante pra quem só usa touchedStations.
  items: Prisma.OrderItemGetPayload<{ include: { product: { include: { category: true } }; additionals: true } }>[];
}

/**
 * Validates and creates order items inside an existing transaction — shared by addItems()
 * (staff, an already-open order) and openPublic() (online ordering, a brand new order) so
 * both paths enforce identical rules: product must belong to the tenant, must be available,
 * price/additionals are snapshotted at order time. Returns the set of stations touched (pra
 * quem precisa acordar a tela de produção certa) e os itens criados (pra quem precisa montar
 * o ticket de impressão — ver printJob.service.ts).
 */
/** Produto barrado porque um insumo dele acabou (ex.: "Morango (Laranja)" sem laranja). */
function soldOutByIngredientMessage(p: { name: string; ingredients: { name: string }[] }) {
  return `Esgotado no momento: ${p.name} (sem ${p.ingredients.map((i) => i.name).join(', ')})`;
}

async function createOrderItems(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  items: NewItemInput[],
): Promise<CreatedOrderItems> {
  return insertOrderItems(tx, orderId, await resolveOrderItems(tx, tenantId, items));
}

type ResolvedOrderItems = Prisma.OrderItemUncheckedCreateWithoutOrderInput[];

/**
 * Todas as checagens do item (produto do restaurante, disponível, insumo em falta, sabor
 * esgotado, preço) sem gravar nada. openPublic() chama isto ANTES de criar o pedido: o
 * número do pedido vem de uma sequence do Postgres, que não volta atrás num rollback, então
 * um item recusado depois do order.create gastava o número e a cozinha via o #14 pular pro
 * #17 (caso real de 17/12/2026, "Produto indisponível: Salada Mista").
 */
async function resolveOrderItems(
  tx: Prisma.TransactionClient,
  tenantId: string,
  items: NewItemInput[],
): Promise<ResolvedOrderItems> {
  const resolved: ResolvedOrderItems = [];
  for (const item of items) {
    let product;
    let unitPrice: number | Prisma.Decimal;
    let comboLabel: string | undefined;
    // Insumos "dá pra tirar" em falta agora (ex.: Milho): o item sai sem eles.
    let removedIngredients: string[] = [];

    if (item.comboProductIds && item.comboProductIds.length >= 2) {
      const comboProducts = await tx.product.findMany({
        where: { id: { in: item.comboProductIds }, restaurantId: tenantId },
        include: { category: true, ingredients: SOLD_OUT_INGREDIENTS, optionalIngredients: SOLD_OUT_INGREDIENTS },
      });
      if (comboProducts.length !== item.comboProductIds.length) throw new NotFoundError('Produto');
      const unavailable = comboProducts.find((p) => !p.available);
      if (unavailable) throw new AppError(`Produto indisponível: ${unavailable.name}`);
      const missing = comboProducts.find((p) => p.ingredients.length > 0);
      if (missing) throw new AppError(soldOutByIngredientMessage(missing));
      removedIngredients = [...new Set(comboProducts.flatMap((p) => p.optionalIngredients.map((i) => i.name)))];
      if (new Set(comboProducts.map((p) => p.categoryId)).size > 1) {
        throw new AppError('As frutas do combo precisam ser da mesma categoria');
      }
      if (comboProducts[0].category.name.trim().toLowerCase() !== JUICE_CATEGORY_NAME) {
        throw new AppError('Combinar frutas só é permitido em sucos');
      }
      product = comboProducts.reduce((max, p) => (Number(p.price) > Number(max.price) ? p : max));
      unitPrice = Number(product.price) + EXTRA_FRUIT_PRICE * (comboProducts.length - 1);
      // Ordena por nome (não pela ordem que o banco devolveu, que não segue a ordem de
      // seleção do cliente) pra o rótulo do combo sair sempre estável e previsível.
      comboLabel = comboProducts
        .map((p) => fruitName(p.name))
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .join(' + ');
    } else {
      product = await tx.product.findFirst({
        where: { id: item.productId, restaurantId: tenantId },
        include: { category: true, ingredients: SOLD_OUT_INGREDIENTS, optionalIngredients: SOLD_OUT_INGREDIENTS },
      });
      if (!product) throw new NotFoundError('Produto');
      if (!product.available) throw new AppError(`Produto indisponível: ${product.name}`);
      if (product.ingredients.length > 0) throw new AppError(soldOutByIngredientMessage(product));
      removedIngredients = product.optionalIngredients.map((i) => i.name);
      unitPrice = product.price;
    }

    const station = product.category.station;

    // categoryId + active: sem isso, uma chamada direta de API (sem passar pela tela, que
    // só oferece os adicionais certos) podia mandar o id de uma BASE de OUTRA categoria —
    // inclusive mais barata — ou de uma BASE já desativada/descontinuada, e pagar o preço
    // errado por um "Monte o Seu" (achado de auditoria de segurança). categoryId null
    // continua aceito (adicional "global", sem categoria própria — não é exclusivo de
    // nenhum prato), só categoria DIFERENTE da do produto é que fica de fora.
    const additionals = item.additionalIds?.length
      ? await tx.additional.findMany({
          where: {
            id: { in: item.additionalIds },
            restaurantId: tenantId,
            active: true,
            ingredients: ALL_INGREDIENTS_IN_STOCK,
            OR: [{ categoryId: product.categoryId }, { categoryId: null }],
          },
        })
      : [];

    // Sabor/adicional marcado como esgotado (active=false) depois que o cliente montou o
    // carrinho: sem isso ele sumia calado do item (ou, se fosse a base, dava o confuso
    // "Escolha o sabor-base"). Avisa pelo nome pra quem estiver pedindo trocar.
    if (item.additionalIds?.length && additionals.length < new Set(item.additionalIds).size) {
      const soldOut = await tx.additional.findFirst({
        where: {
          id: { in: item.additionalIds },
          restaurantId: tenantId,
          OR: [{ categoryId: product.categoryId }, { categoryId: null }],
          AND: [{ OR: [{ active: false }, { ingredients: { some: { inStock: false } } }] }],
        },
      });
      if (soldOut) throw new AppError(`Esgotado no momento: ${soldOut.name}`);
    }

    assertCustomProductBase(product, additionals);

    resolved.push({
      productId: product.id,
      quantity: Math.max(1, item.quantity),
      unitPrice,
      notes: item.notes,
      comboLabel,
      removedIngredients,
      station,
      status: station === Station.NONE ? ProductionStatus.DONE : ProductionStatus.WAITING,
      additionals: {
        create: additionals.map((a) => ({
          additionalId: a.id,
          name: a.name,
          price: a.price,
        })),
      },
    });
  }
  return resolved;
}

async function insertOrderItems(
  tx: Prisma.TransactionClient,
  orderId: string,
  resolved: ResolvedOrderItems,
): Promise<CreatedOrderItems> {
  const touchedStations = new Set<Station>();
  const createdItems: CreatedOrderItems['items'] = [];
  for (const data of resolved) {
    touchedStations.add(data.station as Station);
    const created = await tx.orderItem.create({
      data: { ...data, orderId },
      include: { product: { include: { category: true } }, additionals: true },
    });
    createdItems.push(created);
  }
  return { touchedStations, items: createdItems };
}

async function loadAndBroadcast(tenantId: string, orderId: string, event: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!order) return null;
  const payload = serializeOrder(order);
  emitTenant(tenantId, [ROOMS.FLOOR, ROOMS.CASHIER, ROOMS.DASHBOARD], event, payload);
  return payload;
}

/**
 * Início e fim (exclusivo) de um dia AAAA-MM-DD no fuso de São Paulo. O Brasil não tem
 * horário de verão desde 2019, então o dia vai de 00:00 a 24:00 em UTC-3.
 */
export function spDayRange(day: string): { from: Date; to: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new AppError('Data inválida');
  const from = new Date(`${day}T00:00:00-03:00`);
  if (Number.isNaN(from.getTime())) throw new AppError('Data inválida');
  return { from, to: new Date(from.getTime() + 24 * 60 * 60 * 1000) };
}

/** Loads an order scoped to the tenant, or throws. */
async function requireOrder(tenantId: string, id: string) {
  const order = await prisma.order.findFirst({ where: { id, restaurantId: tenantId } });
  if (!order) throw new NotFoundError('Pedido');
  return order;
}

export const orderService = {
  async list(
    tenantId: string,
    params: {
      status?: OrderStatus;
      tableId?: string;
      orderType?: OrderType;
      skip?: number;
      take?: number;
      /** true = só os arquivados pela rotina noturna (aba "Histórico"); por padrão (omitido)
       * ficam de fora de qualquer listagem — é assim que eles somem das telas do dia a dia
       * sem precisar apagar nada (ver archive-stale-online-orders.ts). */
      archived?: boolean;
      /** Dia AAAA-MM-DD no fuso de São Paulo (aba "Histórico" do painel de pedidos online):
       * traz todos os pedidos abertos naquele dia, arquivados ou não, pagos ou não. Sem isso
       * não havia como achar o pedido de um dia passado: "Concluídos" só alcança os últimos
       * pedidos e o arquivamento só pega pedido esquecido sem pagamento. */
      day?: string;
    } = {},
  ) {
    const where: Prisma.OrderWhereInput = { restaurantId: tenantId };
    if (params.status) where.status = params.status;
    if (params.tableId) where.tableId = params.tableId;
    if (params.orderType) where.orderType = params.orderType;
    if (params.day) {
      const { from, to } = spDayRange(params.day);
      where.openedAt = { gte: from, lt: to };
    } else {
      where.archivedAt = params.archived ? { not: null } : null;
    }
    // Sem cota, essa lista crescia sem limite conforme meses de operação se acumulam —
    // qualquer papel autenticado podia pedir o histórico inteiro do tenant de uma vez
    // (payload pesado: itens + produtos + adicionais + pagamentos por pedido). Telas que
    // usam filtro (ex. status=READY_FOR_PAYMENT) já ficam bem abaixo do teto na prática.
    const take = Math.min(Math.max(params.take ?? 100, 1), 200);
    const orders = await prisma.order.findMany({
      where,
      include: orderInclude,
      orderBy: { openedAt: 'desc' },
      skip: params.skip,
      take,
    });
    return orders.map(serializeOrder);
  },

  async get(tenantId: string, id: string) {
    const order = await prisma.order.findFirst({
      where: { id, restaurantId: tenantId },
      include: orderInclude,
    });
    if (!order) throw new NotFoundError('Pedido');
    return serializeOrder(order);
  },

  async open(
    input: { tableId: string; customerName?: string; peopleCount?: number; notes?: string },
    ctx: Ctx,
  ) {
    const table = await prisma.restaurantTable.findFirst({
      where: { id: input.tableId, restaurantId: ctx.tenantId },
    });
    if (!table) throw new NotFoundError('Mesa');
    // Intentionally no "table must be FREE" check — a table can hold several concurrent
    // comandas (e.g. a big group splitting into separate tabs), so opening a new one is
    // always allowed regardless of what else is already active there.

    const order = await prisma.$transaction(async (tx) => {
      let customerId: string | undefined;
      if (input.customerName?.trim()) {
        const customer = await tx.customer.create({
          data: { name: input.customerName.trim(), restaurantId: ctx.tenantId },
        });
        customerId = customer.id;
      }
      const created = await tx.order.create({
        data: {
          restaurantId: ctx.tenantId,
          tableId: input.tableId,
          customerId,
          waiterId: ctx.userId,
          peopleCount: input.peopleCount ?? 1,
          notes: input.notes,
        },
      });
      await syncTableStatus(input.tableId, tx);
      return created;
    });

    await auditService.record({
      action: AuditAction.TABLE_OPENED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'Order',
      entityId: order.id,
      ip: ctx.ip,
      metadata: { tableId: input.tableId },
    });

    emitTenant(ctx.tenantId, [ROOMS.FLOOR, ROOMS.DASHBOARD], 'table:updated', { id: input.tableId });
    return loadAndBroadcast(ctx.tenantId, order.id, 'order:created');
  },

  /**
   * Creates an order from the public (unauthenticated) online ordering site — no table, no
   * waiter, no ctx.userId. Lands in PENDING, invisible to Kitchen/JuiceBar (production.service's
   * queue() excludes it) until the staff explicitly accepts it via accept(). Payment is COD —
   * declaredPaymentMethod/changeFor are just what the customer said they'll pay with, recorded
   * for the staff to see; the actual Payment row is only created later, at handover.
   */
  async openPublic(tenantId: string, input: PublicOrderInput, ip?: string) {
    if (input.items.length === 0) throw new AppError('Nenhum item informado');

    // Buscado incondicionalmente (não só pra DELIVERY) porque autoAcceptOnlineOrders vale
    // pra qualquer tipo de pedido online.
    const restaurant = await prisma.restaurant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { deliveryPricingMode: true, autoAcceptOnlineOrders: true },
    });

    let deliveryFee = 0;
    let deliveryDistanceKm: number | undefined;
    if (input.orderType === 'DELIVERY') {
      if (restaurant.deliveryPricingMode === DeliveryPricingMode.DISTANCE_BANDS) {
        // Nunca confia num frete/distância que o cliente tenha visto na tela antes — só
        // manda lat/lng (o endereço escolhido) e o back recalcula tudo de novo aqui, do
        // mesmo jeito que o modo por bairro já resolve a taxa de verdade a partir do id.
        if (input.deliveryLat === undefined || input.deliveryLng === undefined) {
          throw new AppError('Localização do endereço é obrigatória para entrega');
        }
        const quote = await deliveryPricingService.quote(tenantId, { lat: input.deliveryLat, lng: input.deliveryLng });
        deliveryFee = quote.fee;
        deliveryDistanceKm = quote.distanceKm;
      } else {
        if (!input.deliveryZoneId) throw new AppError('Bairro obrigatório para entrega');
        const zone = await prisma.deliveryZone.findFirst({
          where: { id: input.deliveryZoneId, restaurantId: tenantId, active: true },
        });
        if (!zone) throw new NotFoundError('Bairro');
        deliveryFee = Number(zone.fee);
      }
    }

    // Trava a previsão no momento da confirmação, a partir da fila agora — o cliente já viu
    // esse mesmo número (ou próximo) nas telas anteriores via GET /public/:slug/eta.
    const { minutes: etaMinutes } = await etaService.estimate(tenantId, input.orderType);
    const estimatedReadyAt = new Date(Date.now() + etaMinutes * 60_000);

    const { orderId, touchedStations } = await prisma.$transaction(async (tx) => {
      // Reaproveita o mesmo Customer entre pedidos (pelo CPF + nome) em vez de criar um novo
      // a cada vez — é o que permite o cliente "logar" de novo (nome+CPF) e encontrar os
      // pedidos anteriores depois de fechar o site. CPF, e não telefone, é a chave: o
      // telefone do cliente pode mudar de um pedido pro outro, o CPF não (pedido do
      // cliente/dono). Só reaproveita quando o nome digitado bate com o já cadastrado —
      // NUNCA sobrescreve o nome de um Customer existente com o que veio nesse request: CPF
      // sozinho não é prova de posse, e sobrescrever silenciosamente permitiria alguém que
      // só sabe o CPF de outra pessoa renomear o cadastro dela e depois "logar" (nome+CPF)
      // pra ver o histórico de pedidos alheio. Nome diferente para o mesmo CPF vira um
      // Customer novo (não há unicidade de CPF no schema, de propósito). phone/phoneNormalized
      // continuam salvos e atualizados a cada pedido — são só contato/exibição agora, não
      // identidade.
      // CPF é opcional (tem cliente que não quer informar). Sem CPF, o cadastro é
      // reaproveitado por nome + telefone, só entre cadastros que também não têm CPF — assim
      // quem nunca deu CPF continua sendo reconhecido (e o pedido dividido abaixo continua
      // valendo), sem misturar com o cadastro de quem informou CPF.
      const cpfNormalized = input.customerCpf ? normalizeCpf(input.customerCpf) || null : null;
      const phoneNormalized = normalizePhone(input.customerPhone);
      const nameNormalized = input.customerName.trim().toLowerCase();
      const candidates = await tx.customer.findMany({
        where: cpfNormalized
          ? { restaurantId: tenantId, cpfNormalized }
          : { restaurantId: tenantId, cpfNormalized: null, phoneNormalized },
      });
      const existing = candidates.find((c) => c.name.trim().toLowerCase() === nameNormalized);
      const customer = existing
        ? await tx.customer.update({
            where: { id: existing.id },
            data: { phone: input.customerPhone.trim(), phoneNormalized },
          })
        : await tx.customer.create({
            data: {
              name: input.customerName.trim(),
              phone: input.customerPhone.trim(),
              phoneNormalized,
              cpf: cpfNormalized ? input.customerCpf!.trim() : null,
              cpfNormalized,
              restaurantId: tenantId,
            },
          });
      // Pedido dividido paga uma taxa só — caso real do cliente/dono: o cliente fez dois
      // pedidos seguidos (parte no cartão, parte em dinheiro) pro mesmo endereço e pagou o
      // frete duas vezes. Só isenta quando é claramente a mesma entrega: mesmo cadastro
      // (CPF+nome, ou nome+telefone quando não há CPF, como acima) com o mesmo telefone de antes, mesmo endereço (rua
      // normalizada + número — endereço diferente é outra viagem do motoboy) e um pedido
      // anterior com taxa cobrada, não cancelado, feito há no máximo
      // DELIVERY_FEE_SPLIT_WINDOW_MINUTES. Compara com o pedido que PAGOU a taxa (deliveryFee
      // > 0), então um terceiro pedido dentro da janela também sai isento, sem a janela ir
      // "andando" indefinidamente a cada pedido novo.
      let deliveryFeeWaivedByOrderNumber: number | null = null;
      if (
        input.orderType === 'DELIVERY' &&
        deliveryFee > 0 &&
        existing &&
        existing.phoneNormalized === phoneNormalized
      ) {
        const recent = await tx.order.findMany({
          where: {
            restaurantId: tenantId,
            customerId: existing.id,
            orderType: OrderType.DELIVERY,
            status: { not: OrderStatus.CANCELLED },
            deliveryFee: { gt: 0 },
            deliveryNumber: input.deliveryNumber?.trim(),
            createdAt: { gte: new Date(Date.now() - DELIVERY_FEE_SPLIT_WINDOW_MINUTES * 60_000) },
          },
          orderBy: { createdAt: 'desc' },
          select: { number: true, deliveryStreet: true },
        });
        const streetNormalized = normalizeForMatch(input.deliveryStreet ?? '');
        const source = recent.find((o) => normalizeForMatch(o.deliveryStreet ?? '') === streetNormalized);
        if (source) {
          deliveryFee = 0;
          deliveryFeeWaivedByOrderNumber = source.number;
        }
      }
      // Antes do order.create, que é quem tira o número do pedido (ver resolveOrderItems).
      const resolvedItems = await resolveOrderItems(tx, tenantId, input.items);
      const order = await tx.order.create({
        data: {
          restaurantId: tenantId,
          orderType: input.orderType as OrderType,
          // Com o aceite automático ligado, o pedido já nasce aberto e visível na fila de
          // produção — sem passar pelo "aguardando aceite" que hoje exige um clique manual.
          status: restaurant.autoAcceptOnlineOrders ? OrderStatus.OPEN : OrderStatus.PENDING,
          acceptedAt: restaurant.autoAcceptOnlineOrders ? new Date() : undefined,
          customerId: customer.id,
          // Taxa de serviço (10% padrão) é um conceito de atendimento em mesa — não se
          // aplica a delivery/retirada, e o carrinho do site nunca mostrou esse valor.
          serviceRate: 0,
          deliveryZoneId: input.orderType === 'DELIVERY' ? input.deliveryZoneId : undefined,
          deliveryFee,
          deliveryFeeWaivedByOrderNumber,
          deliveryDistanceKm,
          deliveryStreet: input.deliveryStreet,
          deliveryNumber: input.deliveryNumber,
          deliveryCep: input.deliveryCep,
          deliveryComplement: input.deliveryComplement,
          declaredPaymentMethod: input.declaredPaymentMethod,
          changeFor: input.changeFor,
          notes: input.notes,
          estimatedReadyAt,
        },
      });
      // Guarda/atualiza esse endereço na lista de endereços salvos desse cliente — pedido
      // explícito do cliente/dono: quem já pediu entrega vê os endereços de antes (ex.:
      // casa, trabalho) pra escolher no pedido seguinte em vez de redigitar (ver
      // CustomerAddress e publicOrder.service.ts#customerLogin, que devolve a lista pro
      // site público mostrar). Chave de "mesmo endereço" é customerId + número + rua
      // normalizada (sem acento, minúsculo, espaços colapsados — ver normalizeForMatch):
      // sem essa normalização, "Rua Ana Esperança, 138" digitada diferente em duas visitas
      // (acento, maiúscula, autocomplete vs. digitação manual) virava dois endereços
      // "diferentes" salvos em vez de reconhecidos como o mesmo (achado do cliente/dono:
      // "melhore o reconhecimento de endereço"). Bate com um já salvo apenas atualiza
      // complemento/CEP/zona/lastUsedAt, sem duplicar; endereço novo vira uma entrada nova
      // (nunca substitui as outras). Só acontece em DELIVERY, retirada não tem endereço pra
      // guardar.
      if (input.orderType === 'DELIVERY') {
        const street = input.deliveryStreet!.trim();
        const number = input.deliveryNumber!.trim();
        const streetNormalized = normalizeForMatch(street);
        const addressData = {
          zoneId: input.deliveryZoneId ?? null,
          complement: input.deliveryComplement ?? null,
          cep: input.deliveryCep ?? null,
          lat: input.deliveryLat ?? null,
          lng: input.deliveryLng ?? null,
        };
        const sameNumberAddresses = await tx.customerAddress.findMany({
          where: { restaurantId: tenantId, customerId: customer.id, number },
        });
        const existingAddress = sameNumberAddresses.find((a) => normalizeForMatch(a.street) === streetNormalized);
        if (existingAddress) {
          await tx.customerAddress.update({
            where: { id: existingAddress.id },
            data: { ...addressData, lastUsedAt: new Date() },
          });
        } else {
          await tx.customerAddress.create({
            data: { restaurantId: tenantId, customerId: customer.id, street, number, ...addressData },
          });
        }
      }
      const { touchedStations, items: createdItems } = await insertOrderItems(tx, order.id, resolvedItems);
      // Só gera trabalho de impressão aqui se o pedido já nasceu aceito — sem aceite
      // automático os itens ficam invisíveis na fila até accept() (que gera o próprio
      // ticket nesse momento), não faz sentido imprimir antes disso.
      if (restaurant.autoAcceptOnlineOrders) {
        await printJobService.enqueueForItems(tx, tenantId, order.id, createdItems);
      }
      // De propósito: nem syncOrderStatus nem syncTableStatus aqui — sem aceite automático
      // o pedido fica parado em PENDING (sem mesa) até a equipe aceitar via accept().
      return { orderId: order.id, touchedStations };
    });

    await auditService.record({
      action: AuditAction.PUBLIC_ORDER_CREATED,
      restaurantId: tenantId,
      entity: 'Order',
      entityId: orderId,
      ip,
      metadata: { orderType: input.orderType, itemCount: input.items.length, autoAccepted: restaurant.autoAcceptOnlineOrders },
    });

    if (restaurant.autoAcceptOnlineOrders) broadcastProductionUpdate(tenantId, orderId, touchedStations);
    return loadAndBroadcast(tenantId, orderId, 'order:created');
  },

  /** Staff accepts a pending online order, moving it into the normal production flow. */
  async accept(id: string, ctx: Ctx) {
    await requireOrder(ctx.tenantId, id);

    const touchedStations = await prisma.$transaction(async (tx) => {
      const items = await tx.orderItem.findMany({
        where: { orderId: id },
        include: { product: { include: { category: true } }, additionals: true },
      });
      const stations = new Set(items.map((i) => i.station));

      // updateMany com WHERE status=PENDING (não update simples): duas equipes aceitando o
      // mesmo pedido online quase ao mesmo tempo antes só duplicavam registro de auditoria e
      // broadcast de socket (estado final já saía correto de qualquer forma) — agora a
      // segunda tentativa é rejeitada de forma limpa em vez de re-processar em silêncio.
      const claimed = await tx.order.updateMany({
        where: { id, restaurantId: ctx.tenantId, status: OrderStatus.PENDING },
        data: { status: OrderStatus.OPEN, acceptedAt: new Date() },
      });
      if (claimed.count === 0) throw new ConflictError('Pedido não está aguardando aceite');

      await printJobService.enqueueForItems(tx, ctx.tenantId, id, items);
      return stations;
    });

    await auditService.record({
      action: AuditAction.ORDER_ACCEPTED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'Order',
      entityId: id,
      ip: ctx.ip,
    });

    broadcastProductionUpdate(ctx.tenantId, id, touchedStations);
    return loadAndBroadcast(ctx.tenantId, id, 'order:updated');
  },

  /**
   * Reimprime o pedido inteiro (todos os itens não cancelados), do jeito que saiu na
   * primeira vez — mesmas vias por estação, com "*** REIMPRESSAO ***" no topo. Vale pra
   * pedido em qualquer status, inclusive já entregue/pago ou arquivado: é só papel, não
   * mexe em status, produção nem caixa.
   */
  async reprint(id: string, ctx: Ctx) {
    const order = await requireOrder(ctx.tenantId, id);
    if (order.status === OrderStatus.PENDING) {
      throw new ConflictError('Pedido ainda não foi aceito — aceite primeiro pra imprimir');
    }

    const jobCount = await prisma.$transaction(async (tx) => {
      const items = await tx.orderItem.findMany({
        where: { orderId: id, status: { not: ProductionStatus.CANCELLED } },
        include: { product: { include: { category: true } }, additionals: true },
      });
      if (items.length === 0) throw new ConflictError('Pedido sem itens pra imprimir');
      const before = await tx.printJob.count({ where: { orderId: id } });
      await printJobService.enqueueForItems(tx, ctx.tenantId, id, items, { reprint: true });
      return (await tx.printJob.count({ where: { orderId: id } })) - before;
    });
    if (jobCount === 0) throw new ConflictError('Nenhum item deste pedido sai na impressora');

    await auditService.record({
      action: AuditAction.ORDER_UPDATED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'Order',
      entityId: id,
      ip: ctx.ip,
      metadata: { reprint: true, printJobs: jobCount },
    });

    return { printJobs: jobCount };
  },

  async addItems(orderId: string, items: NewItemInput[], ctx: Ctx) {
    if (items.length === 0) throw new AppError('Nenhum item informado');
    const order = await requireOrder(ctx.tenantId, orderId);
    if (order.status === OrderStatus.PAID || order.status === OrderStatus.CANCELLED) {
      throw new ConflictError('Pedido já finalizado');
    }

    const { touchedStations } = await prisma.$transaction(async (tx) => {
      const created = await createOrderItems(tx, ctx.tenantId, orderId, items);
      await printJobService.enqueueForItems(tx, ctx.tenantId, orderId, created.items);
      await syncOrderStatus(orderId, tx);
      return created;
    });

    await auditService.record({
      action: AuditAction.ITEM_ADDED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'Order',
      entityId: orderId,
      ip: ctx.ip,
      metadata: { count: items.length },
    });

    broadcastProductionUpdate(ctx.tenantId, orderId, touchedStations);
    return loadAndBroadcast(ctx.tenantId, orderId, 'order:updated');
  },

  async setItemStatus(itemId: string, status: ProductionStatus, ctx: Ctx) {
    const item = await prisma.orderItem.findFirst({
      where: { id: itemId, order: { restaurantId: ctx.tenantId } },
    });
    if (!item) throw new NotFoundError('Item');

    const data: Prisma.OrderItemUpdateInput = { status };
    if (status === ProductionStatus.PREPARING && !item.startedAt) data.startedAt = new Date();
    if (status === ProductionStatus.DONE) data.finishedAt = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.orderItem.update({ where: { id: itemId }, data });
      await syncOrderStatus(item.orderId, tx);
    });

    await auditService.record({
      action: AuditAction.STATUS_CHANGED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'OrderItem',
      entityId: itemId,
      ip: ctx.ip,
      metadata: { status },
    });

    const room = stationRoom[item.station];
    if (room) emitTenant(ctx.tenantId, [room], 'production:updated', { orderId: item.orderId });
    return loadAndBroadcast(ctx.tenantId, item.orderId, 'order:updated');
  },

  async updateItem(itemId: string, data: { quantity?: number; notes?: string }, ctx: Ctx) {
    const item = await prisma.orderItem.findFirst({
      where: { id: itemId, order: { restaurantId: ctx.tenantId } },
    });
    if (!item) throw new NotFoundError('Item');
    await prisma.orderItem.update({
      where: { id: itemId },
      data: {
        quantity: data.quantity !== undefined ? Math.max(1, data.quantity) : undefined,
        notes: data.notes,
      },
    });
    await auditService.record({
      action: AuditAction.ITEM_UPDATED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'OrderItem',
      entityId: itemId,
      ip: ctx.ip,
    });
    return loadAndBroadcast(ctx.tenantId, item.orderId, 'order:updated');
  },

  async cancelItem(itemId: string, ctx: Ctx) {
    const item = await prisma.orderItem.findFirst({
      where: { id: itemId, order: { restaurantId: ctx.tenantId } },
    });
    if (!item) throw new NotFoundError('Item');
    if (item.status === ProductionStatus.CANCELLED) throw new ConflictError('Item já cancelado');
    if (!UNRESTRICTED_CANCEL_ROLES.includes(ctx.role) && item.status === ProductionStatus.DONE) {
      throw new ConflictError('Item já finalizado pela cozinha — peça ao caixa para cancelar');
    }
    await prisma.$transaction(async (tx) => {
      await tx.orderItem.update({
        where: { id: itemId },
        data: { status: ProductionStatus.CANCELLED },
      });
      await syncOrderStatus(item.orderId, tx);
    });
    await auditService.record({
      action: AuditAction.ITEM_REMOVED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'OrderItem',
      entityId: itemId,
      ip: ctx.ip,
    });
    const room = stationRoom[item.station];
    if (room) emitTenant(ctx.tenantId, [room], 'production:updated', { orderId: item.orderId });
    return loadAndBroadcast(ctx.tenantId, item.orderId, 'order:updated');
  },

  async updateOrder(
    id: string,
    data: { discount?: number; serviceRate?: number; notes?: string; version?: number },
    ctx: Ctx,
  ) {
    const before = await prisma.order.findFirst({
      where: { id, restaurantId: ctx.tenantId },
      include: orderInclude,
    });
    if (!before) throw new NotFoundError('Pedido');

    if (data.discount !== undefined) {
      assertDiscountWithinSubtotal(data.discount, computeTotals(before).subtotal);
    }

    // updateMany com WHERE version=... (não um update simples por id) faz a checagem valer
    // de verdade: um "check-then-act" com leitura e escrita separadas deixava duas edições
    // concorrentes lerem a mesma version, passarem as duas pela checagem, e a segunda
    // sobrescrever a primeira em silêncio — exatamente o que esse campo deveria evitar.
    const result = await prisma.order.updateMany({
      where: { id, restaurantId: ctx.tenantId, ...(data.version !== undefined ? { version: data.version } : {}) },
      data: {
        discount: data.discount,
        serviceRate: data.serviceRate,
        notes: data.notes,
        version: { increment: 1 },
      },
    });
    if (result.count === 0) {
      throw new ConflictError('O pedido foi alterado por outro usuário. Recarregue e tente novamente.');
    }
    // Metadata do que mudou, campo por campo (valor antes -> valor depois): sem isso o log
    // registrava "pedido alterado" sem dizer o que, e um desconto de qualquer tamanho não
    // aparecia em lugar nenhum do sistema. `changes` fica vazio quando nada mudou de fato.
    const changes: Record<string, { from: string | number | null; to: string | number | null }> = {};
    if (data.discount !== undefined && Number(before.discount) !== data.discount) {
      changes.discount = { from: Number(before.discount), to: data.discount };
    }
    if (data.serviceRate !== undefined && Number(before.serviceRate) !== data.serviceRate) {
      changes.serviceRate = { from: Number(before.serviceRate), to: data.serviceRate };
    }
    if (data.notes !== undefined && (before.notes ?? null) !== (data.notes ?? null)) {
      changes.notes = { from: before.notes ?? null, to: data.notes ?? null };
    }

    await auditService.record({
      action: AuditAction.ORDER_UPDATED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'Order',
      entityId: id,
      ip: ctx.ip,
      metadata: { orderNumber: before.number, changes },
    });
    return loadAndBroadcast(ctx.tenantId, id, 'order:updated');
  },

  async cancel(id: string, ctx: Ctx) {
    const order = await requireOrder(ctx.tenantId, id);
    if (order.status === OrderStatus.PAID) throw new ConflictError('Pedido já pago');
    if (order.status === OrderStatus.CANCELLED) throw new ConflictError('Pedido já cancelado');
    if (!UNRESTRICTED_CANCEL_ROLES.includes(ctx.role)) {
      // order.status só distingue "sem itens ativos" de "tem itens ativos" (IN_PRODUCTION
      // cobre tanto WAITING quanto PREPARING/DONE) — pra saber se a cozinha JÁ COMEÇOU a
      // preparar de fato, precisa olhar o status de cada item.
      const items = await prisma.orderItem.findMany({ where: { orderId: id } });
      const started = items.some(
        (i) => i.status === ProductionStatus.PREPARING || i.status === ProductionStatus.DONE,
      );
      if (started) {
        throw new ConflictError('A cozinha já começou a preparar este pedido — peça ao caixa para cancelar');
      }
    }

    await prisma.$transaction(async (tx) => {
      // updateMany com WHERE status NOT IN (PAID, CANCELLED) — não um update simples:
      // duas ações de cancelamento quase simultâneas (dois cliques, garçom e caixa ao
      // mesmo tempo) antes só duplicavam auditoria/broadcast (o estado final já saía
      // certo de qualquer forma). Agora a segunda tentativa é rejeitada de forma limpa.
      const claimed = await tx.order.updateMany({
        where: { id, restaurantId: ctx.tenantId, status: { notIn: [OrderStatus.PAID, OrderStatus.CANCELLED] } },
        data: { status: OrderStatus.CANCELLED, closedAt: new Date() },
      });
      if (claimed.count === 0) throw new ConflictError('Pedido já foi pago ou cancelado por outra ação');

      await tx.orderItem.updateMany({
        where: { orderId: id },
        data: { status: ProductionStatus.CANCELLED },
      });
      if (order.tableId) await syncTableStatus(order.tableId, tx);
    });

    await auditService.record({
      action: AuditAction.ORDER_CANCELLED,
      userId: ctx.userId,
      restaurantId: ctx.tenantId,
      entity: 'Order',
      entityId: id,
      ip: ctx.ip,
    });
    emitTenant(ctx.tenantId, [ROOMS.KITCHEN, ROOMS.JUICE_BAR], 'production:updated', { orderId: id });
    return loadAndBroadcast(ctx.tenantId, id, 'order:updated');
  },
};

export { serializeOrder };
