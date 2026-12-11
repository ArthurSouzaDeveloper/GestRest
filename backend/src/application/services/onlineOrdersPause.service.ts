import { AuditAction } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { auditService } from './audit.service';
import { lastClosingKey } from './deliveryHours';

/** Recado padrão do site quando o restaurante pausa os pedidos sem escrever motivo. */
export const ONLINE_ORDERS_PAUSED_MESSAGE = 'Este restaurante não está aceitando pedidos online no momento.';
export const DELIVERY_PAUSED_MESSAGE = 'Entregas pausadas no momento.';
export const PICKUP_PAUSED_MESSAGE = 'Retiradas pausadas no momento.';

export type PauseKind = 'delivery' | 'pickup';
export const PAUSE_KINDS: readonly PauseKind[] = ['delivery', 'pickup'];

function withReason(base: string, reason: string | null | undefined): string {
  const r = reason?.trim();
  return r ? `${base} ${r}` : base;
}

/** Texto que o cliente vê com tudo pausado (site e recusa do backend): o motivo escrito pelo restaurante, ou o padrão. */
export function pausedMessage(reason: string | null | undefined): string {
  return withReason(ONLINE_ORDERS_PAUSED_MESSAGE, reason);
}

/** Texto que o cliente vê quando só um tipo está pausado. */
export function kindPausedMessage(kind: PauseKind, reason: string | null | undefined): string {
  return withReason(kind === 'delivery' ? DELIVERY_PAUSED_MESSAGE : PICKUP_PAUSED_MESSAGE, reason);
}

export const pauseSelect = {
  deliveryPaused: true,
  deliveryPausedReason: true,
  deliveryPausedAt: true,
  deliveryPausedAuto: true,
  pickupPaused: true,
  pickupPausedReason: true,
  pickupPausedAt: true,
  pickupPausedAuto: true,
} as const;

const select = { ...pauseSelect, autoPauseAfterClose: true } as const;

export type PauseRow = {
  deliveryPaused: boolean;
  deliveryPausedReason: string | null;
  deliveryPausedAt: Date | null;
  deliveryPausedAuto: boolean;
  pickupPaused: boolean;
  pickupPausedReason: string | null;
  pickupPausedAt: Date | null;
  pickupPausedAuto: boolean;
};
type Row = PauseRow & { autoPauseAfterClose: boolean };

const kindView = (r: PauseRow, kind: PauseKind) => {
  const paused = r[`${kind}Paused`];
  return {
    paused,
    reason: r[`${kind}PausedReason`],
    pausedAt: r[`${kind}PausedAt`],
    /** A pausa atual desse tipo foi a automática das 23:20 (não um clique de alguém). */
    pausedAutomatically: paused && r[`${kind}PausedAuto`],
  };
};

const view = (r: Row) => {
  const delivery = kindView(r, 'delivery');
  const pickup = kindView(r, 'pickup');
  const all = delivery.paused && pickup.paused;
  return {
    delivery,
    pickup,
    /** Os dois tipos pausados. Os campos soltos abaixo existem pra tela antiga em cache do navegador. */
    paused: all,
    reason: all ? delivery.reason ?? pickup.reason : null,
    pausedAt: all ? delivery.pausedAt ?? pickup.pausedAt : null,
    pausedAutomatically: all && delivery.pausedAutomatically && pickup.pausedAutomatically,
    autoPauseAfterClose: r.autoPauseAfterClose,
  };
};

/** Visão do site público: o que está pausado e o recado de cada caso. */
export function publicPauseView(r: PauseRow) {
  const all = r.deliveryPaused && r.pickupPaused;
  return {
    deliveryPaused: r.deliveryPaused,
    deliveryPausedMessage: r.deliveryPaused ? kindPausedMessage('delivery', r.deliveryPausedReason) : null,
    pickupPaused: r.pickupPaused,
    pickupPausedMessage: r.pickupPaused ? kindPausedMessage('pickup', r.pickupPausedReason) : null,
    // Site antigo em cache só entende "tudo pausado".
    onlineOrdersPaused: all,
    onlineOrdersPausedReason: all ? r.deliveryPausedReason ?? r.pickupPausedReason : null,
  };
}

/** Recado de recusa pra um pedido novo desse tipo, ou null se o tipo está aberto. */
export function pauseRefusal(r: PauseRow, orderType: 'DELIVERY' | 'PICKUP'): string | null {
  if (r.deliveryPaused && r.pickupPaused) return pausedMessage(r.deliveryPausedReason ?? r.pickupPausedReason);
  if (orderType === 'DELIVERY' && r.deliveryPaused) return kindPausedMessage('delivery', r.deliveryPausedReason);
  if (orderType === 'PICKUP' && r.pickupPaused) return kindPausedMessage('pickup', r.pickupPausedReason);
  return null;
}

function kindPatch(kind: PauseKind, paused: boolean, reason: string | null | undefined, now: Date) {
  return {
    [`${kind}Paused`]: paused,
    [`${kind}PausedReason`]: paused ? reason?.trim() || null : null,
    [`${kind}PausedAt`]: paused ? now : null,
    [`${kind}PausedAuto`]: false,
  };
}

/**
 * Pausa dos pedidos online feita pelo próprio restaurante (ADMIN/MANAGER) — pra imprevisto
 * como falta de energia ou falta de motoboy, sem precisar do superadmin. Entrega e retirada
 * pausam separadas (pedido do dono, 10/12/2026). Só o site público para (ver
 * publicOrderService.createOrder); o restaurante continua `active`, a equipe continua logando
 * e mesa/caixa/cozinha seguem normais. Os horários fixos (deliveryHours.ts) continuam valendo
 * por cima: retomar fora do horário não abre a loja.
 *
 * Opcionalmente (autoPauseAfterClose), o sistema pausa os dois sozinho todo dia às 23:20 e só
 * volta quando alguém clica em Retomar — ver sweep().
 */
export const onlineOrdersPauseService = {
  async get(tenantId: string) {
    return view(await prisma.restaurant.findUniqueOrThrow({ where: { id: tenantId }, select }));
  },

  /**
   * `delivery`/`pickup` pausam ou retomam um tipo; `paused` mexe nos dois de uma vez (botão do
   * cabeçalho e tela antiga em cache). O recado vale para o(s) tipo(s) pausado(s) nesta chamada.
   */
  async update(
    tenantId: string,
    data: {
      paused?: boolean;
      delivery?: boolean;
      pickup?: boolean;
      reason?: string | null;
      autoPauseAfterClose?: boolean;
    },
    actor: { userId?: string; ip?: string },
    now: Date = new Date(),
  ) {
    const target: Partial<Record<PauseKind, boolean>> = {};
    if (data.paused !== undefined) target.delivery = target.pickup = data.paused;
    if (data.delivery !== undefined) target.delivery = data.delivery;
    if (data.pickup !== undefined) target.pickup = data.pickup;

    let patch: Record<string, unknown> = {};
    for (const kind of PAUSE_KINDS) {
      const v = target[kind];
      if (v !== undefined) patch = { ...patch, ...kindPatch(kind, v, data.reason, now) };
    }
    if (data.autoPauseAfterClose !== undefined) {
      patch.autoPauseAfterClose = data.autoPauseAfterClose;
      // Ligar não pausa na hora por causa de uma noite que já passou: conta a partir do
      // próximo fechamento das 23:20.
      if (data.autoPauseAfterClose) patch.onlineOrdersAutoPausedOn = lastClosingKey(now);
    }
    const r = await prisma.restaurant.update({ where: { id: tenantId }, data: patch, select });
    await auditService.record({
      action: AuditAction.ONLINE_ORDERS_PAUSE_CHANGED,
      userId: actor.userId,
      restaurantId: tenantId,
      entity: 'Restaurant',
      entityId: tenantId,
      ip: actor.ip,
      metadata: { ...data, reason: data.reason?.trim() || null },
    });
    return view(r);
  },

  /**
   * Pausa automática ao fechar: pra cada restaurante com a opção ligada, se o fechamento das
   * 23:20 mais recente ainda não foi aplicado, pausa entrega e retirada (sem recado, marcadas
   * como automáticas) e anota o dia. Quem retomar depois disso (na mesma noite ou no dia
   * seguinte) não é pausado de novo até o próximo 23:20. Tipo que já estava pausado à mão
   * mantém o recado e a hora; só o outro é pausado.
   * Chamado a cada minuto pelo setInterval de server.ts; `restaurantId` restringe (testes).
   */
  async sweep(opts: { restaurantId?: string; now?: Date } = {}): Promise<void> {
    const now = opts.now ?? new Date();
    const key = lastClosingKey(now);
    const due = await prisma.restaurant.findMany({
      where: {
        autoPauseAfterClose: true,
        active: true,
        OR: [{ onlineOrdersAutoPausedOn: null }, { onlineOrdersAutoPausedOn: { not: key } }],
        ...(opts.restaurantId ? { id: opts.restaurantId } : {}),
      },
      select: { id: true, deliveryPaused: true, pickupPaused: true },
    });
    for (const r of due) {
      const data: Record<string, unknown> = { onlineOrdersAutoPausedOn: key };
      const pausedNow: PauseKind[] = [];
      for (const kind of PAUSE_KINDS) {
        if (r[`${kind}Paused`]) continue;
        pausedNow.push(kind);
        Object.assign(data, {
          [`${kind}Paused`]: true,
          [`${kind}PausedReason`]: null,
          [`${kind}PausedAt`]: now,
          [`${kind}PausedAuto`]: true,
        });
      }
      // updateMany com a mesma condição: se duas instâncias rodarem juntas, só uma pausa.
      const { count } = await prisma.restaurant.updateMany({
        where: { id: r.id, OR: [{ onlineOrdersAutoPausedOn: null }, { onlineOrdersAutoPausedOn: { not: key } }] },
        data,
      });
      if (count && pausedNow.length) {
        logger.info('online_orders_auto_paused', { tenantId: r.id, closing: key, kinds: pausedNow });
        await auditService.record({
          action: AuditAction.ONLINE_ORDERS_PAUSE_CHANGED,
          restaurantId: r.id,
          entity: 'Restaurant',
          entityId: r.id,
          metadata: { paused: true, automatic: true, closing: key, kinds: pausedNow },
        });
      }
    }
  },
};
