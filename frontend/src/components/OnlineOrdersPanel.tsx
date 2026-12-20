import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bike, ShoppingBag, Phone, Archive, Printer, ChevronLeft, ChevronRight } from 'lucide-react';
import api, { apiError } from '../lib/api';
import { brl, time, dateTime } from '../lib/format';
import { Card, ProductionBadge, orderTypeLabels, paymentMethodLabels } from './ui';
import { useRealtime } from '../hooks/useRealtime';
import { useAuth } from '../contexts/AuthContext';
import type { Order, OrderType } from '../types';

const QUERY_KEYS: ['online-orders-delivery', 'online-orders-pickup'] = ['online-orders-delivery', 'online-orders-pickup'];
// Histórico = todos os pedidos de um dia escolhido (pagos, cancelados, arquivados pela
// rotina noturna). Antes só mostrava os arquivados, que são pedido esquecido sem pagamento,
// e não havia como achar o pedido entregue de um dia passado. Chave própria: não é
// invalidada pelos eventos em tempo real da fila do dia.
const HISTORY_QUERY_KEY = 'online-orders-history';

/** Dia AAAA-MM-DD no fuso de São Paulo, o dia que o restaurante enxerga. */
function spDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Soma dias a um AAAA-MM-DD (meio-dia UTC pra não escorregar de dia). */
function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** "sexta-feira, 19/12" */
function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('pt-BR', {
    timeZone: 'UTC',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
  });
}

/**
 * Painel de pedidos online (delivery/retirada), separado da fila normal da Cozinha —
 * a equipe já usa aquela fila pra comandas de mesa, e nada lá muda. Fica aqui, no topo,
 * até o dia em que o resto do sistema de gestão for implementado e as duas visões
 * puderem ser unificadas.
 *
 * Reaproveitado pela tela do Motoboy (Motoboy.tsx): mesma lista/ação de "Marcar
 * Entregue", só filtrando pra DELIVERY e escondendo "Aceitar Pedido" (motoboy não decide
 * o que a cozinha prepara, só retira o que já está pronto).
 */
export function OnlineOrdersPanel({
  orderTypes = ['DELIVERY', 'PICKUP'],
  canAccept = true,
  title = 'Pedidos Online',
  emptyMessage,
  defaultTab = 'preparing',
}: {
  orderTypes?: OrderType[];
  canAccept?: boolean;
  title?: string;
  /** Quando a lista está vazia: por padrão o painel some (faz sentido dentro da tela da
   * Cozinha, que tem outras coisas pra mostrar); numa tela dedicada (Motoboy.tsx) fica
   * em branco sem isso — passe uma mensagem pra mostrar um estado vazio de verdade. */
  emptyMessage?: string;
  /** Motoboy.tsx abre direto em "Prontos" — é a fila que ele realmente usa; a Cozinha
   * abre em "Em preparo", o que está sendo cozinhado agora. */
  defaultTab?: 'preparing' | 'ready';
} = {}) {
  useRealtime(['cashier', 'floor'], [[QUERY_KEYS[0]], [QUERY_KEYS[1]]]);
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<'preparing' | 'ready' | 'done' | 'history'>(defaultTab);
  const today = spDay(new Date());
  const [historyDay, setHistoryDay] = useState(today);
  const dateInput = useRef<HTMLInputElement>(null);
  const openDatePicker = () => {
    const input = dateInput.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') input.showPicker();
    else input.click();
  };
  // Reimprimir pedido já feito: opção de administrador (ADMIN/MANAGER), pedido explícito do
  // dono — o backend também só aceita esses perfis (ver order.routes.ts).
  const { hasRole } = useAuth();
  const canReprint = hasRole('ADMIN', 'MANAGER');

  const { data: deliveryOrders = [] } = useQuery({
    queryKey: [QUERY_KEYS[0]],
    queryFn: async () => (await api.get<Order[]>('/orders', { params: { orderType: 'DELIVERY' } })).data,
    refetchInterval: 10000,
    enabled: orderTypes.includes('DELIVERY'),
  });
  const { data: pickupOrders = [] } = useQuery({
    queryKey: [QUERY_KEYS[1]],
    queryFn: async () => (await api.get<Order[]>('/orders', { params: { orderType: 'PICKUP' } })).data,
    refetchInterval: 10000,
    enabled: orderTypes.includes('PICKUP'),
  });
  // Só carrega com a aba aberta: um dia inteiro de pedidos por tipo, no máximo 200.
  const { data: historyOrders = [], isFetching: historyLoading } = useQuery({
    queryKey: [HISTORY_QUERY_KEY, orderTypes.join(','), historyDay],
    queryFn: async () => {
      const lists = await Promise.all(
        orderTypes.map(
          async (orderType) =>
            (await api.get<Order[]>('/orders', { params: { orderType, day: historyDay, take: 200 } })).data,
        ),
      );
      return lists.flat();
    },
    refetchInterval: 60000,
    enabled: tab === 'history',
  });

  // Entrega e retirada chegam em duas consultas separadas; juntar uma atrás da outra deixava
  // todas as entregas na frente das retiradas. A cozinha atende na ordem do número do
  // pedido, sem olhar o tipo: #1, #2, #3... (pedido do dono).
  const byNumber = (a: Order, b: Order) => a.number - b.number;
  const orders = [...deliveryOrders, ...pickupOrders]
    .filter((o) => o.status !== 'PAID' && o.status !== 'CANCELLED' && (canAccept || o.status !== 'PENDING'))
    .sort(byNumber);
  const pending = orders.filter((o) => o.status === 'PENDING');
  // "Em preparo" (pendente de aceite + em produção) fica separado de "Prontos" (todos os
  // itens concluídos, só falta entregar/retirar) — antes ficavam todos juntos na mesma
  // lista, e um pedido pronto há um tempo (só esperando alguém marcar como entregue)
  // atrapalhava a visão de quem só quer ver o que ainda está sendo preparado.
  const preparing = orders.filter((o) => o.status === 'OPEN' || o.status === 'IN_PRODUCTION');
  const ready = orders.filter((o) => o.status === 'READY_FOR_PAYMENT');
  // O número do pedido recomeça todo dia, então entre dias diferentes quem manda é o horário.
  const newestFirst = (a: Order, b: Order) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime();
  const history = historyOrders.filter((o) => o.status !== 'PENDING').sort(newestFirst);
  // Concluídos = já entregues/retirados (pagos). Só pra quem pode reimprimir: a aba existe
  // pra achar um pedido antigo e mandar pra impressora de novo.
  const done = canReprint
    ? [...deliveryOrders, ...pickupOrders]
        .filter((o) => o.status === 'PAID')
        .sort(newestFirst)
    : [];

  const refresh = () => {
    qc.invalidateQueries({ queryKey: [QUERY_KEYS[0]] });
    qc.invalidateQueries({ queryKey: [QUERY_KEYS[1]] });
    qc.invalidateQueries({ queryKey: [HISTORY_QUERY_KEY] });
  };

  const accept = useMutation({
    mutationFn: async (id: string) => api.post(`/orders/${id}/accept`),
    onSuccess: refresh,
    onError: (e) => setError(apiError(e)),
  });
  const deliver = useMutation({
    mutationFn: async (id: string) => api.post(`/orders/${id}/deliver`),
    onSuccess: refresh,
    onError: (e) => setError(apiError(e)),
  });
  const reprint = useMutation({
    mutationFn: async (o: Order) => {
      await api.post(`/orders/${o.id}/reprint`);
      return o;
    },
    onMutate: () => {
      setError('');
      setNotice('');
    },
    onSuccess: (o) => setNotice(`Pedido #${o.number} enviado pra impressora de novo.`),
    onError: (e) => setError(apiError(e)),
  });
  const reprintFor = (o: Order) =>
    canReprint && o.status !== 'PENDING' && o.status !== 'CANCELLED'
      ? {
          pending: reprint.isPending && reprint.variables?.id === o.id,
          onClick: () => {
            if (window.confirm(`Reimprimir o pedido #${o.number}? Todas as vias saem de novo, marcadas como REIMPRESSÃO.`)) {
              reprint.mutate(o);
            }
          },
        }
      : undefined;

  // "Histórico" é sempre alcançável pra quem reimprime, mesmo sem pedido ao vivo (ex.: painel
  // vazio antes de abrir, procurando o pedido de ontem).
  if (orders.length === 0 && done.length === 0 && !canReprint && tab !== 'history') {
    if (!emptyMessage) return null;
    return <p className="py-10 text-center text-sm text-gray-600">{emptyMessage}</p>;
  }

  const preparingCount = pending.length + preparing.length;

  return (
    <div className="mb-6">
      <h2 className="mb-2.5 text-[15px] font-semibold text-gray-900">{title}</h2>

      <div className="mb-3 inline-flex flex-wrap gap-0.5 rounded-md bg-gray-100 p-0.5">
        <button
          className={`h-7 rounded px-3 text-[13px] font-medium transition-colors ${tab === 'preparing' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
          onClick={() => setTab('preparing')}
        >
          Em preparo{preparingCount > 0 ? ` (${preparingCount})` : ''}
        </button>
        <button
          className={`h-7 rounded px-3 text-[13px] font-medium transition-colors ${tab === 'ready' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
          onClick={() => setTab('ready')}
        >
          Prontos{ready.length > 0 ? ` (${ready.length})` : ''}
        </button>
        {canReprint && (
          <button
            className={`h-7 rounded px-3 text-[13px] font-medium transition-colors ${tab === 'done' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
            onClick={() => setTab('done')}
          >
            Concluídos
          </button>
        )}
        <button
          className={`h-7 rounded px-3 text-[13px] font-medium transition-colors ${tab === 'history' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
          onClick={() => setTab('history')}
        >
          Histórico
        </button>
      </div>

      {tab === 'history' && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button
            className="btn-secondary btn-sm"
            aria-label="Dia anterior"
            onClick={() => setHistoryDay(shiftDay(historyDay, -1))}
          >
            <ChevronLeft size={14} />
          </button>
          {/* O campo de data nativo mostra a data no formato do navegador (12/19/2026 num
              navegador em inglês). O botão mostra sempre dd/mm/aaaa e abre o calendário. */}
          <span className="relative">
            <button className="input num h-8 w-auto" onClick={openDatePicker}>
              {historyDay.split('-').reverse().join('/')}
            </button>
            <input
              ref={dateInput}
              type="date"
              tabIndex={-1}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-0"
              value={historyDay}
              max={today}
              onChange={(e) => e.target.value && setHistoryDay(e.target.value)}
            />
          </span>
          <button
            className="btn-secondary btn-sm"
            aria-label="Dia seguinte"
            disabled={historyDay >= today}
            onClick={() => setHistoryDay(shiftDay(historyDay, 1))}
          >
            <ChevronRight size={14} />
          </button>
          <span className="text-[13px] text-gray-600">
            {dayLabel(historyDay)}
            {!historyLoading && ` · ${history.length} ${history.length === 1 ? 'pedido' : 'pedidos'}`}
          </span>
        </div>
      )}

      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {notice && <p className="mb-2 text-sm text-green-600">{notice}</p>}

      {tab === 'preparing' && preparingCount === 0 && (
        <p className="py-6 text-center text-sm text-gray-600">Nenhum pedido em preparo no momento.</p>
      )}
      {tab === 'ready' && ready.length === 0 && (
        <p className="py-6 text-center text-sm text-gray-600">Nenhum pedido pronto no momento.</p>
      )}
      {tab === 'done' && done.length === 0 && (
        <p className="py-6 text-center text-sm text-gray-600">Nenhum pedido concluído ainda.</p>
      )}
      {tab === 'history' && !historyLoading && history.length === 0 && (
        <p className="py-6 text-center text-sm text-gray-600">Nenhum pedido neste dia.</p>
      )}

      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {tab === 'preparing' && canAccept && pending.map((o) => (
          <OnlineOrderCard key={o.id} order={o} action={{ label: 'Aceitar Pedido', pending: accept.isPending, onClick: () => accept.mutate(o.id) }} />
        ))}
        {tab === 'preparing' && preparing.map((o) => <OnlineOrderCard key={o.id} order={o} reprint={reprintFor(o)} />)}
        {tab === 'ready' && ready.map((o) => (
          <OnlineOrderCard
            key={o.id}
            order={o}
            reprint={reprintFor(o)}
            action={{
              label: 'Marcar Entregue',
              pending: deliver.isPending,
              onClick: () => {
                if (window.confirm(`Confirmar entrega do pedido #${o.number}? Isso registra o pagamento (${o.declaredPaymentMethod ? paymentMethodLabels[o.declaredPaymentMethod] : '—'}).`)) {
                  deliver.mutate(o.id);
                }
              },
            }}
          />
        ))}
        {tab === 'done' && done.map((o) => <OnlineOrderCard key={o.id} order={o} reprint={reprintFor(o)} />)}
        {tab === 'history' && history.map((o) => (
          <OnlineOrderCard
            key={o.id}
            order={o}
            reprint={reprintFor(o)}
            action={o.status === 'READY_FOR_PAYMENT' ? {
              label: 'Marcar Entregue',
              pending: deliver.isPending,
              onClick: () => {
                if (window.confirm(`Confirmar entrega do pedido #${o.number}? Isso registra o pagamento (${o.declaredPaymentMethod ? paymentMethodLabels[o.declaredPaymentMethod] : '—'}).`)) {
                  deliver.mutate(o.id);
                }
              },
            } : undefined}
          />
        ))}
      </div>
    </div>
  );
}

function OnlineOrderCard({
  order,
  action,
  reprint,
}: {
  order: Order;
  action?: { label: string; pending: boolean; onClick: () => void };
  reprint?: { pending: boolean; onClick: () => void };
}) {
  const Icon = order.orderType === 'DELIVERY' ? Bike : ShoppingBag;
  // Pedido de outro dia (Histórico, Concluídos) mostra data + hora; só a hora ficaria ambígua.
  return (
    <Card className="overflow-hidden !p-0">
      <div className="flex items-center justify-between border-b border-line bg-gray-50 px-3.5 py-2.5">
        <span className="flex items-center gap-2">
          <span className="num text-[17px] font-semibold tracking-[-0.01em] text-gray-900">#{order.number}</span>
          <span className={order.orderType === 'DELIVERY' ? 'badge-info' : 'badge-brand'}>
            <Icon size={12} /> {orderTypeLabels[order.orderType]}
          </span>
          {order.status === 'PENDING' && <span className="badge-warning">Novo</span>}
          {order.status === 'CANCELLED' && <span className="badge-danger">Cancelado</span>}
        </span>
        <span className="num text-xs text-gray-500">
          {spDay(new Date(order.openedAt)) === spDay(new Date()) ? time(order.openedAt) : dateTime(order.openedAt)}
        </span>
      </div>
      <div className="px-3.5 pb-3.5">
      {order.archivedAt && (
        <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-600">
          <Archive size={11} /> Arquivado em {dateTime(order.archivedAt)}
        </div>
      )}

      <div className="mt-2.5 text-sm">
        <div className="font-medium text-gray-900">{order.customer?.name ?? '—'}</div>
        {order.customer?.phone && (
          <div className="flex items-center gap-1 text-xs text-gray-500">
            <Phone size={11} /> {order.customer.phone}
          </div>
        )}
        {order.orderType === 'DELIVERY' && (
          <div className="mt-0.5 text-xs text-gray-500">
            {order.deliveryStreet}, {order.deliveryNumber}
            {order.deliveryComplement ? ` — ${order.deliveryComplement}` : ''} · {order.deliveryZone?.name}
            {order.deliveryCep ? ` · CEP ${order.deliveryCep}` : ''}
          </div>
        )}
        {order.orderType === 'DELIVERY' && order.deliveryFeeWaivedByOrderNumber != null && (
          <div className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">
            Taxa de entrega isenta · entregar junto do pedido #{order.deliveryFeeWaivedByOrderNumber}
          </div>
        )}
      </div>

      <div className="mt-2 space-y-1 border-t border-line pt-2">
        {order.items.filter((i) => i.status !== 'CANCELLED').map((it) => (
          <div key={it.id} className="flex items-center justify-between text-xs">
            <span>
              {it.quantity}× {it.comboLabel ?? it.product.name}
              {!!it.removedIngredients?.length && (
                <span className="ml-1 font-semibold text-red-600">sem {it.removedIngredients.join(', ').toLowerCase()}</span>
              )}
            </span>
            <ProductionBadge status={it.status} />
          </div>
        ))}
      </div>

      <div className="mt-2 flex items-center justify-between border-t border-gray-100 pt-2 text-xs">
        <span className="text-gray-600">
          {order.declaredPaymentMethod ? paymentMethodLabels[order.declaredPaymentMethod] : '—'}
        </span>
        <span className="num text-sm font-semibold text-gray-900">{brl(order.totals.total)}</span>
      </div>

      {order.estimatedReadyAt && (
        <div className="mt-1 text-xs text-gray-500">
          Prometido ao cliente: até <span className="num font-medium text-gray-800">{time(order.estimatedReadyAt)}</span>
        </div>
      )}

      {action && (
        <button
          className="btn-primary mt-3 w-full"
          disabled={action.pending}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
      {reprint && (
        <button
          className="btn-secondary btn-sm mt-2 w-full"
          disabled={reprint.pending}
          onClick={reprint.onClick}
        >
          <Printer size={14} /> {reprint.pending ? 'Enviando…' : 'Reimprimir'}
        </button>
      )}
      </div>
    </Card>
  );
}
