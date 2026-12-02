import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, Receipt } from 'lucide-react';
import api, { apiError } from '../lib/api';
import { brl, time } from '../lib/format';
import { EmptyState, PageHeader, Spinner, orderTypeLabels, paymentMethodLabels } from '../components/ui';
import { useRealtime } from '../hooks/useRealtime';
import type { Order, PaymentMethod } from '../types';

/**
 * Agrupa as comandas prontas pra pagamento por mesa — várias pessoas/grupos podem estar
 * com comandas separadas na mesma mesa (ver table.service.ts), e sem agrupar visualmente
 * fica difícil o caixa achar todas as comandas de uma mesma mesa numa lista corrida.
 * Cada comanda continua sendo paga separadamente (isso não muda); o grupo só ajuda a achar
 * e mostra o total somado da mesa como referência. Pedidos sem mesa (delivery/retirada)
 * ficam numa lista à parte, sem agrupamento (cada um já é uma unidade própria).
 */
function groupByTable(orders: Order[]) {
  const byTable = new Map<number, Order[]>();
  const standalone: Order[] = [];
  for (const o of orders) {
    if (o.table) {
      const list = byTable.get(o.table.number) ?? [];
      list.push(o);
      byTable.set(o.table.number, list);
    } else {
      standalone.push(o);
    }
  }
  const tables = [...byTable.entries()]
    .map(([number, tableOrders]) => ({
      number,
      orders: tableOrders,
      total: tableOrders.reduce((sum, o) => sum + o.totals.total, 0),
    }))
    .sort((a, b) => a.number - b.number);
  return { tables, standalone };
}

const METHOD_KEYS: PaymentMethod[] = ['PIX', 'CASH', 'CREDIT', 'DEBIT', 'MEAL_VOUCHER'];

export default function Cashier() {
  useRealtime(['cashier'], [['ready-orders']]);
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ['ready-orders'],
    queryFn: async () =>
      (await api.get<Order[]>('/orders', { params: { status: 'READY_FOR_PAYMENT' } })).data,
    refetchInterval: 8000,
  });

  useEffect(() => {
    if (!selectedId && orders.length) setSelectedId(orders[0].id);
    if (selectedId && !orders.find((o) => o.id === selectedId)) setSelectedId(orders[0]?.id ?? null);
  }, [orders, selectedId]);

  const { tables, standalone } = useMemo(() => groupByTable(orders), [orders]);

  if (isLoading) return <Spinner />;

  const selected = orders.find((o) => o.id === selectedId) ?? null;

  return (
    <div>
      <PageHeader title="Caixa" subtitle={`${orders.length} ${orders.length === 1 ? 'conta pronta' : 'contas prontas'} pra fechar`} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_1fr]">
        {/* Left: ready orders, grouped by table */}
        <div className="space-y-4">
          {orders.length === 0 && (
            <div className="rounded-lg border border-line bg-white">
              <EmptyState title="Nenhuma conta pronta">As comandas aparecem aqui quando a cozinha conclui os itens.</EmptyState>
            </div>
          )}

          {tables.map((t) => (
            <div key={t.number}>
              <div className="mb-1.5 flex items-center justify-between px-0.5 eyebrow">
                <span>
                  Mesa {t.number} {t.orders.length > 1 && `· ${t.orders.length} comandas`}
                </span>
                <span>{brl(t.total)}</span>
              </div>
              <div className="space-y-2">
                {t.orders.map((o) => (
                  <OrderButton key={o.id} order={o} selected={o.id === selectedId} onSelect={() => setSelectedId(o.id)} />
                ))}
              </div>
            </div>
          ))}

          {standalone.length > 0 && (
            <div>
              {tables.length > 0 && (
                <div className="mb-1.5 px-0.5 eyebrow">Entrega / Retirada</div>
              )}
              <div className="space-y-2">
                {standalone.map((o) => (
                  <OrderButton key={o.id} order={o} selected={o.id === selectedId} onSelect={() => setSelectedId(o.id)} />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: detail + payment */}
        {selected ? <PaymentPanel order={selected} onPaid={() => qc.invalidateQueries({ queryKey: ['ready-orders'] })} /> : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-gray-300 p-12 text-center">
            <Receipt size={20} className="mb-2 text-gray-400" />
            <p className="text-sm font-medium text-gray-700">Selecione uma conta à esquerda</p>
            <p className="mt-0.5 text-sm text-gray-500">Os itens, o desconto e as formas de pagamento aparecem aqui.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function OrderButton({ order: o, selected, onSelect }: { order: Order; selected: boolean; onSelect: () => void }) {
  return (
    <button
      onClick={onSelect}
      className={`w-full rounded-lg border p-3 text-left transition-colors ${
        selected ? 'border-brand bg-brand-50' : 'border-line bg-white hover:border-gray-300'
      }`}
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-gray-900">
          {o.table ? `Mesa ${o.table.number}` : orderTypeLabels[o.orderType]}{' '}
          <span className="num font-normal text-gray-500">#{o.number}</span>
        </span>
        <span className="num text-sm font-semibold text-gray-900">{brl(o.totals.total)}</span>
      </div>
      <div className="mt-0.5 truncate text-xs text-gray-500">
        {o.customer?.name ?? 'Sem nome'} · {o.items.length} itens · {time(o.openedAt)}
      </div>
    </button>
  );
}

function PaymentPanel({ order, onPaid }: { order: Order; onPaid: () => void }) {
  const qc = useQueryClient();
  const [discount, setDiscount] = useState(order.discount);
  const [lines, setLines] = useState<{ method: PaymentMethod; amount: number; cashReceived?: number }[]>([]);
  const [error, setError] = useState('');
  const [splitCount, setSplitCount] = useState(2);
  const [splitMethod, setSplitMethod] = useState<PaymentMethod>('PIX');

  useEffect(() => setDiscount(order.discount), [order.id, order.discount]);

  const updateOrder = useMutation({
    mutationFn: async (d: number) =>
      api.patch(`/orders/${order.id}`, { discount: d, version: order.version }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ready-orders'] }),
    onError: (e) => {
      setError(apiError(e));
      // Desconto recusado pelo backend (acima do subtotal): volta pro valor que está
      // gravado, pra tela não continuar mostrando um total que o pedido não tem.
      setDiscount(order.discount);
    },
  });

  const cancelItem = useMutation({
    mutationFn: async (itemId: string) => api.delete(`/orders/items/${itemId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ready-orders'] }),
  });

  const pay = useMutation({
    mutationFn: async () => api.post(`/orders/${order.id}/pay`, { payments: lines }),
    onSuccess: () => {
      setLines([]);
      onPaid();
    },
    onError: (e) => setError(apiError(e)),
  });

  const paying = lines.reduce((a, l) => a + l.amount, 0);
  const remaining = Math.max(0, order.totals.remaining - paying);
  const change = lines
    .filter((l) => l.method === 'CASH' && l.cashReceived)
    .reduce((a, l) => a + Math.max(0, (l.cashReceived ?? 0) - l.amount), 0);

  const addLine = (method: PaymentMethod) => {
    setLines([...lines, { method, amount: Math.round(remaining * 100) / 100 }]);
  };

  // Divide o valor restante em N parcelas iguais (distribuindo os centavos de
  // arredondamento entre as primeiras parcelas), gerando uma linha de pagamento por pessoa.
  const perPerson = splitCount > 0 ? order.totals.remaining / splitCount : 0;
  const applySplit = () => {
    const n = Math.max(1, Math.floor(splitCount));
    const totalCents = Math.round(order.totals.remaining * 100);
    const baseCents = Math.floor(totalCents / n);
    const extraCents = totalCents - baseCents * n;
    setLines(
      Array.from({ length: n }, (_, i) => ({
        method: splitMethod,
        amount: (baseCents + (i < extraCents ? 1 : 0)) / 100,
      })),
    );
  };

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-white">
      <div className="border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-gray-900">
            {order.table ? `Mesa ${order.table.number}` : orderTypeLabels[order.orderType]}{' '}
            <span className="num font-normal text-gray-500">#{order.number}</span>
          </h3>
          <span className="text-xs text-gray-500">
            {order.waiter ? `Garçom: ${order.waiter.name}` : order.customer?.name ? `Cliente: ${order.customer.name}` : '—'}
          </span>
        </div>
      </div>

      {/* Items */}
      <div className="max-h-[38vh] overflow-y-auto">
        <table className="table-pro">
          <thead>
            <tr>
              <th>Item</th>
              <th className="w-14 text-right">Qtd</th>
              <th className="w-24 text-right">Unit.</th>
              <th className="w-28 text-right">Total</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {order.items.filter((i) => i.status !== 'CANCELLED').map((it) => {
              const addl = it.additionals.reduce((a, x) => a + x.price, 0);
              return (
                <tr key={it.id}>
                  <td>
                    {it.comboLabel ?? it.product.name}
                    {it.additionals.length > 0 && (
                      <div className="text-xs text-gray-500">+ {it.additionals.map((a) => a.name).join(', ')}</div>
                    )}
                    {!!it.removedIngredients?.length && (
                      <div className="text-xs font-semibold text-red-600">sem {it.removedIngredients.join(', ').toLowerCase()}</div>
                    )}
                  </td>
                  <td className="num text-right">{it.quantity}</td>
                  <td className="num text-right text-gray-600">{brl(it.unitPrice + addl)}</td>
                  <td className="num text-right font-medium text-gray-900">{brl((it.unitPrice + addl) * it.quantity)}</td>
                  <td className="w-10 text-right">
                    <button className="rounded p-1 text-gray-300 hover:bg-red-50 hover:text-red-700" title="Remover item" onClick={() => cancelItem.mutate(it.id)}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Totals + discount */}
      <div className="space-y-1.5 border-t border-line bg-gray-50 p-4 text-sm">
        <Row label="Subtotal" value={brl(order.totals.subtotal)} />
        <div className="flex items-center justify-between">
          <span className="text-gray-600">Desconto</span>
          <div className="flex items-center gap-2">
            <input
              type="number"
              className="input !w-24 !py-1 text-right"
              value={discount}
              min={0}
              max={order.totals.subtotal}
              onChange={(e) => setDiscount(Number(e.target.value))}
              onBlur={() => discount !== order.discount && updateOrder.mutate(discount)}
            />
          </div>
        </div>
        <Row label={`Taxa de serviço (${order.serviceRate}%)`} value={brl(order.totals.serviceFee)} />
        {order.totals.deliveryFee > 0 && <Row label="Taxa de entrega" value={brl(order.totals.deliveryFee)} />}
        {order.deliveryFeeWaivedByOrderNumber != null && (
          <Row label="Taxa de entrega" value={`Isenta (junto do #${order.deliveryFeeWaivedByOrderNumber})`} />
        )}
        <div className="flex justify-between border-t border-line pt-2.5 text-base font-semibold text-gray-900">
          <span>Total</span>
          <span className="num">{brl(order.totals.total)}</span>
        </div>
      </div>

      {/* Payment */}
      <div className="border-t border-line p-4">
        <div className="mb-2.5 text-sm font-semibold text-gray-900">Pagamento</div>

        <div className="mb-4 rounded-md border border-line bg-gray-50 p-3">
          <div className="mb-2 eyebrow">Dividir a conta</div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label">Pessoas</label>
              <input
                type="number"
                min={1}
                className="input !w-20 !py-1"
                value={splitCount}
                onChange={(e) => setSplitCount(Math.max(1, Number(e.target.value)))}
              />
            </div>
            <div>
              <label className="label">Forma</label>
              <select className="input !py-1" value={splitMethod} onChange={(e) => setSplitMethod(e.target.value as PaymentMethod)}>
                {METHOD_KEYS.map((m) => <option key={m} value={m}>{paymentMethodLabels[m]}</option>)}
              </select>
            </div>
            <button className="btn-secondary btn-sm" onClick={applySplit}>
              Gerar {Math.max(1, Math.floor(splitCount))}x de {brl(perPerson)}
            </button>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          {METHOD_KEYS.map((m) => (
            <button key={m} className="btn-secondary btn-sm" onClick={() => addLine(m)}>
              + {paymentMethodLabels[m]}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <span className="w-24">{paymentMethodLabels[l.method]}</span>
              <input
                type="number"
                className="input !w-28 !py-1 text-right"
                value={l.amount}
                onChange={(e) => {
                  const next = [...lines];
                  next[i] = { ...next[i], amount: Number(e.target.value) };
                  setLines(next);
                }}
              />
              {l.method === 'CASH' && (
                <input
                  type="number"
                  placeholder="Recebido"
                  className="input !w-28 !py-1 text-right"
                  value={l.cashReceived ?? ''}
                  onChange={(e) => {
                    const next = [...lines];
                    next[i] = { ...next[i], cashReceived: Number(e.target.value) };
                    setLines(next);
                  }}
                />
              )}
              <button className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-700" title="Remover" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
          <Row label="Total a pagar" value={brl(order.totals.total)} />
          <Row label="Recebido" value={brl(paying)} />
          {remaining > 0 && <Row label="Falta" value={brl(remaining)} accent="text-red-600" />}
          {change > 0 && <Row label="Troco" value={brl(change)} accent="text-green-600" />}
        </div>

        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

        <button
          className="btn-success btn-lg mt-3 w-full"
          disabled={lines.length === 0 || remaining > 0.001 || pay.isPending}
          onClick={() => { setError(''); pay.mutate(); }}
        >
          {pay.isPending ? 'Processando...' : 'Finalizar pagamento'}
        </button>
      </div>
    </div>
  );
}

function Row({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-gray-600">{label}</span>
      <span className={`num font-medium text-gray-900 ${accent ?? ''}`}>{value}</span>
    </div>
  );
}
