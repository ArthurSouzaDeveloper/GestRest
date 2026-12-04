import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import { brl } from '../lib/format';
import { Card, EmptyState, PageHeader, SectionTitle, Spinner } from '../components/ui';
import FinanceGate, { FinanceLockActions } from '../components/FinanceGate';
import { orderTypeLabels, paymentMethodLabels } from '../components/ui';
import type { OrderType, PaymentMethod } from '../types';

/**
 * Relatório de vendas do período. Antes esta tela mostrava os números do dashboard de hoje,
 * que não respondem "como foi a semana" nem "qual dia rende mais".
 *
 * Duas regras que o número obedece: faturamento vem de pagamento registrado (Payment), não
 * da soma dos pedidos, porque é o dinheiro que entrou; e o ranking de produto é por
 * **quantidade vendida**, não por receita — atribuir receita a um item dentro de pedido com
 * desconto e taxa de entrega daria um número inventado.
 */

interface Sales {
  period: { from: string; to: string };
  totals: {
    revenue: number;
    automaticRevenue: number;
    paidOrders: number;
    cancelledOrders: number;
    averageTicket: number;
    discountGiven: number;
    deliveryFees: number;
  };
  byChannel: { channel: OrderType; revenue: number; payments: number }[];
  byPaymentMethod: { method: PaymentMethod; revenue: number; payments: number }[];
  byHour: { hour: number; revenue: number; payments: number }[];
  byDay: { day: string; revenue: number; payments: number }[];
  topProducts: { name: string; quantity: number }[];
  topCategories: { name: string; quantity: number }[];
}

function isoDay(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

const dayLabel = (key: string) => key.split('-').reverse().slice(0, 2).join('/');

function Bars({
  rows,
  label,
}: {
  rows: { key: string; value: number; note?: string }[];
  label: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  if (rows.length === 0) return <EmptyState title={`Sem ${label} no período`} />;
  return (
    <div className="space-y-1.5">
      {rows.map((row) => (
        <div key={row.key} className="flex items-center gap-2 text-sm">
          <span className="w-16 shrink-0 text-gray-500">{row.key}</span>
          <div className="h-2 flex-1 rounded bg-gray-100">
            <div className="h-2 rounded bg-brand" style={{ width: `${(row.value / max) * 100}%` }} />
          </div>
          <span className="num w-24 shrink-0 text-right font-medium">{brl(row.value)}</span>
          {row.note && <span className="w-20 shrink-0 text-right text-xs text-gray-500">{row.note}</span>}
        </div>
      ))}
    </div>
  );
}

function Ranking({ rows, unit }: { rows: { name: string; quantity: number }[]; unit: string }) {
  if (rows.length === 0) return <EmptyState title="Nada vendido no período" />;
  return (
    <table className="table-pro">
      <tbody>
        {rows.map((row) => (
          <tr key={row.name}>
            <td>{row.name}</td>
            <td className="num text-right font-medium">
              {row.quantity} {unit}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Reports() {
  return (
    <FinanceGate title="Relatórios">
      <ReportsContent />
    </FinanceGate>
  );
}

function ReportsContent() {
  const [from, setFrom] = useState(isoDay(-30));
  const [to, setTo] = useState(isoDay(0));

  const { data, isLoading } = useQuery({
    queryKey: ['sales', from, to],
    queryFn: async () => (await api.get<Sales>('/reports/sales', { params: { from, to } })).data,
  });

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['Dia', 'Faturamento', 'Pagamentos'],
      ...data.byDay.map((row) => [row.day, row.revenue.toFixed(2).replace('.', ','), String(row.payments)]),
      [],
      ['Produto', 'Quantidade'],
      ...data.topProducts.map((row) => [row.name, String(row.quantity)]),
    ];
    const csv = rows.map((row) => row.join(';')).join('\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `vendas-${from}-a-${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <PageHeader
        title="Relatórios"
        action={
          <>
            <FinanceLockActions />
            <button className="btn-secondary" onClick={exportCsv} disabled={!data}>
              Exportar CSV
            </button>
          </>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="label">De</label>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label">Até</label>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex gap-1">
            <button className="btn-ghost btn-sm" onClick={() => { setFrom(isoDay(0)); setTo(isoDay(0)); }}>
              Hoje
            </button>
            <button className="btn-ghost btn-sm" onClick={() => { setFrom(isoDay(-6)); setTo(isoDay(0)); }}>
              7 dias
            </button>
            <button className="btn-ghost btn-sm" onClick={() => { setFrom(isoDay(-29)); setTo(isoDay(0)); }}>
              30 dias
            </button>
          </div>
        </div>
      </Card>

      {isLoading || !data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <div className="eyebrow">Faturamento</div>
              <div className="num mt-1 text-2xl font-semibold">{brl(data.totals.revenue)}</div>
              <div className="mt-0.5 text-xs text-gray-500">
                {data.totals.paidOrders} {data.totals.paidOrders === 1 ? 'pedido pago' : 'pedidos pagos'}
              </div>
            </Card>
            <Card>
              <div className="eyebrow">Ticket médio</div>
              <div className="num mt-1 text-2xl font-semibold">{brl(data.totals.averageTicket)}</div>
              <div className="mt-0.5 text-xs text-gray-500">por pedido pago</div>
            </Card>
            <Card>
              <div className="eyebrow">Taxas de entrega</div>
              <div className="num mt-1 text-2xl font-semibold">{brl(data.totals.deliveryFees)}</div>
              <div className="mt-0.5 text-xs text-gray-500">já dentro do faturamento</div>
            </Card>
            <Card>
              <div className="eyebrow">Desconto dado</div>
              <div className="num mt-1 text-2xl font-semibold">{brl(data.totals.discountGiven)}</div>
              <div className="mt-0.5 text-xs text-gray-500">
                {data.totals.cancelledOrders} {data.totals.cancelledOrders === 1 ? 'pedido cancelado' : 'pedidos cancelados'}
              </div>
            </Card>
          </div>

          {data.totals.automaticRevenue > 0 && (
            <Card>
              <p className="text-sm text-gray-500">
                Desse faturamento, <span className="font-medium text-gray-900">{brl(data.totals.automaticRevenue)}</span>{' '}
                foi fechado pela rotina automática do sistema, não por alguém no caixa. Vale conferir
                se o dinheiro desses pedidos entrou mesmo.
              </p>
            </Card>
          )}

          <Card>
            <SectionTitle>Dia a dia</SectionTitle>
            <Bars
              label="venda"
              rows={data.byDay.map((row) => ({
                key: dayLabel(row.day),
                value: row.revenue,
                note: `${row.payments} pgto`,
              }))}
            />
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <SectionTitle>Por horário</SectionTitle>
              <Bars
                label="venda"
                rows={data.byHour.map((row) => ({
                  key: `${String(row.hour).padStart(2, '0')}h`,
                  value: row.revenue,
                }))}
              />
            </Card>
            <Card>
              <SectionTitle>Por canal</SectionTitle>
              <Bars
                label="venda"
                rows={data.byChannel.map((row) => ({
                  key: orderTypeLabels[row.channel],
                  value: row.revenue,
                }))}
              />
              <div className="mt-4">
                <SectionTitle>Por forma de pagamento</SectionTitle>
                <Bars
                  label="pagamento"
                  rows={data.byPaymentMethod.map((row) => ({
                    key: paymentMethodLabels[row.method],
                    value: row.revenue,
                  }))}
                />
              </div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="!p-0">
              <div className="p-4 pb-0">
                <SectionTitle>Mais vendidos</SectionTitle>
              </div>
              <Ranking rows={data.topProducts} unit="un" />
            </Card>
            <Card className="!p-0">
              <div className="p-4 pb-0">
                <SectionTitle>Por aba do cardápio</SectionTitle>
              </div>
              <Ranking rows={data.topCategories} unit="un" />
            </Card>
          </div>

          <p className="text-xs text-gray-500">
            O faturamento vem dos pagamentos registrados, que é o dinheiro que entrou. O ranking é
            por quantidade vendida: dividir a receita de um pedido com desconto e taxa de entrega
            entre os itens dele daria um número que não existe.
          </p>
        </div>
      )}
    </div>
  );
}
