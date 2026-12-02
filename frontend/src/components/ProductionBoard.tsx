import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, AlertTriangle, Check } from 'lucide-react';
import clsx from 'clsx';
import api from '../lib/api';
import { PageHeader, Spinner, orderTypeLabels } from './ui';
import { useRealtime } from '../hooks/useRealtime';
import type { ProductionTicket } from '../types';

interface Props {
  title: string;
  endpoint: string; // '/production/kitchen' | '/production/juice-bar'
  room: string; // 'kitchen' | 'juice_bar'
  queryKey: string;
}

interface OrderBlock {
  orderId: string;
  tableNumber: number | null;
  orderType: ProductionTicket['orderType'];
  orderNumber: number;
  customerName: string | null;
  waitingMin: number;
  critical: boolean;
  items: ProductionTicket[];
}

/** Agrupa os itens (um por linha vinda do backend) em um bloco por pedido — pedido de
 * mesa com 3 itens virava 3 cards espalhados na tela, agora vira 1 card só. Mantém a
 * ordem de chegada (o backend já devolve mais antigo primeiro). */
function groupByOrder(tickets: ProductionTicket[]): OrderBlock[] {
  const blocks = new Map<string, OrderBlock>();
  for (const t of tickets) {
    let block = blocks.get(t.orderId);
    if (!block) {
      block = {
        orderId: t.orderId,
        tableNumber: t.tableNumber,
        orderType: t.orderType,
        orderNumber: t.orderNumber,
        customerName: t.customerName,
        waitingMin: t.waitingMin,
        critical: t.critical,
        items: [],
      };
      blocks.set(t.orderId, block);
    }
    block.waitingMin = Math.max(block.waitingMin, t.waitingMin);
    block.critical = block.critical || t.critical;
    block.items.push(t);
  }
  return [...blocks.values()];
}

/** Full-station board for Kitchen / Juice Bar with large touch targets. */
export function ProductionBoard({ title, endpoint, room, queryKey }: Props) {
  useRealtime([room], [[queryKey]]);
  const qc = useQueryClient();

  const { data: tickets = [], isLoading } = useQuery({
    queryKey: [queryKey],
    queryFn: async () => (await api.get<ProductionTicket[]>(endpoint)).data,
    refetchInterval: 10000,
  });

  const blocks = useMemo(() => groupByOrder(tickets), [tickets]);

  // Sem etapa intermediária de "aceitar"/"preparando" — assim que os itens aparecem já
  // estão em produção; um clique só marca todo o bloco do pedido como concluído de uma
  // vez (pedido do dono do restaurante, pra não precisar ficar mexendo item por item).
  const completeOrder = useMutation({
    mutationFn: async (items: ProductionTicket[]) =>
      Promise.all(items.map((item) => api.post(`/orders/items/${item.id}/status`, { status: 'DONE' }))),
    onSuccess: () => qc.invalidateQueries({ queryKey: [queryKey] }),
  });

  if (isLoading) return <Spinner />;

  return (
    <div>
      <PageHeader
        title={title}
        action={
          <span className="num text-sm text-gray-500">
            {blocks.length} {blocks.length === 1 ? 'pedido' : 'pedidos'} · {tickets.length}{' '}
            {tickets.length === 1 ? 'item' : 'itens'} na fila
          </span>
        }
      />

      {blocks.length === 0 ? (
        <div className="card flex flex-col items-center p-12 text-center">
          <Check size={22} className="mb-2 text-green-600" />
          <p className="text-sm font-medium text-gray-800">Nenhum item na fila</p>
          <p className="mt-0.5 text-sm text-gray-500">Os pedidos novos aparecem aqui na hora.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {blocks.map((block) => (
            <article
              key={block.orderId}
              className={clsx(
                'flex flex-col overflow-hidden rounded-lg border bg-white',
                block.critical ? 'border-red-300' : 'border-line',
              )}
            >
              {/* Faixa do topo: quem é + há quanto tempo. Atraso pinta só a faixa e o
                  relógio, não o card inteiro. */}
              <header
                className={clsx(
                  'flex items-center justify-between gap-2 border-b px-4 py-2.5',
                  block.critical ? 'border-red-200 bg-red-50' : 'border-line bg-gray-50',
                )}
              >
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="text-lg font-semibold tracking-[-0.01em] text-gray-900">
                    {block.tableNumber !== null ? `Mesa ${block.tableNumber}` : orderTypeLabels[block.orderType]}
                  </span>
                  {/* Uma mesa pode ter várias comandas simultâneas — o nº da comanda desambigua. */}
                  <span className="num text-sm font-medium text-gray-500">#{block.orderNumber}</span>
                </span>
                <span
                  className={clsx(
                    'num inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold',
                    block.critical ? 'bg-red-600 text-white' : 'bg-white text-gray-800 ring-1 ring-line',
                  )}
                >
                  {block.critical ? <AlertTriangle size={15} /> : <Clock size={15} />}
                  {block.waitingMin} min
                </span>
              </header>
              {block.customerName && (
                <div className="border-b border-line px-4 py-1.5 text-sm text-gray-600">{block.customerName}</div>
              )}

              <ul className="flex flex-col divide-y divide-line">
                {block.items.map((item) => (
                  <li key={item.id} className="flex gap-3 px-4 py-3">
                    <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-gray-900 text-lg font-semibold text-white">
                      {item.quantity}
                    </span>
                    <div className="min-w-0 flex-1">
                      {/* Categoria em destaque logo acima do sabor — só na Cozinha, onde o
                          mesmo sabor pode existir em categorias diferentes (ex.: "Mussarela"
                          no Pastel e na Mini Pizza). Nos Suqueiros só mostraria "SUCOS" em
                          todo item, sem servir pra nada — mesma regra do ticket impresso
                          (ver escpos.helpers.ts). */}
                      {room === 'kitchen' && (
                        <div className="text-2xs font-semibold uppercase tracking-[0.08em] text-gray-500">
                          {item.category}
                        </div>
                      )}
                      <div className="text-xl font-semibold leading-snug text-gray-900">{item.productName}</div>
                      {item.additionals.length > 0 && (
                        <div className="mt-1 text-[15px] text-gray-700">
                          <span className="text-gray-500">+ </span>
                          {item.additionals.join(', ')}
                        </div>
                      )}
                      {item.removedIngredients && item.removedIngredients.length > 0 && (
                        <div className="mt-1 text-[15px] font-semibold uppercase text-red-700">
                          Sem {item.removedIngredients.join(', ')}
                        </div>
                      )}
                      {item.notes && (
                        <div className="mt-1.5 border-l-2 border-yellow-400 bg-yellow-50 px-2.5 py-1 text-[15px] text-yellow-900">
                          {item.notes}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>

              <div className="border-t border-line p-3">
                <button
                  className="btn-success btn-lg w-full"
                  disabled={completeOrder.isPending}
                  onClick={() => completeOrder.mutate(block.items)}
                >
                  <Check size={18} />
                  Concluir pedido
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
