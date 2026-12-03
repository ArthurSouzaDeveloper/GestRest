import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import clsx from 'clsx';
import api from '../lib/api';
import { brl, time } from '../lib/format';
import { EmptyState, PageHeader, Skeleton, orderTypeLabels } from '../components/ui';
import { useRealtime } from '../hooks/useRealtime';
import { OnlineOrdersCard } from '../components/OnlineOrdersPauseControl';
import type { DashboardSummary, Order } from '../types';

/**
 * Visão geral do restaurante. Tudo aqui sai de dados reais que o sistema já tem:
 *  - /dashboard  → faturamento, mesas, itens em produção, mais vendidos
 *  - /orders     → contagem do que está em andamento e atividade recente
 * A lista de pedidos em andamento e o painel de alertas saíram a pedido do dono: a
 * situação de cada pedido só muda quando alguém mexe no painel, então os dois davam
 * a impressão de estar defasados.
 * Nenhum indicador é estimado. O que o sistema ainda não registra (custo, CMV, despesas,
 * estoque com quantidade) não aparece — entra quando o módulo existir.
 */

const ACTIVE_STATUSES = new Set(['PENDING', 'OPEN', 'IN_PRODUCTION', 'READY_FOR_PAYMENT']);

function orderWho(o: Order): string {
  if (o.orderType === 'DINE_IN') return o.table ? `Mesa ${o.table.number}` : 'Salão';
  return o.customer?.name ?? '—';
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 px-4 py-3.5 sm:px-5">
      <div className="text-[13px] text-gray-500">{label}</div>
      <div className="num mt-1 text-[22px] font-semibold leading-7 tracking-[-0.02em] text-gray-900">{value}</div>
      {hint && <div className="mt-0.5 truncate text-xs text-gray-500">{hint}</div>}
    </div>
  );
}

function Panel({
  title,
  action,
  children,
  className,
  flush,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={clsx('rounded-lg border border-line bg-white', className)}>
      <header className="flex h-11 items-center justify-between gap-3 border-b border-line px-4">
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {action}
      </header>
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  );
}

function PanelLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-brand hover:text-brand-600">
      {children}
      <ArrowUpRight size={14} />
    </Link>
  );
}


export default function Dashboard() {
  useRealtime(['dashboard'], [['dashboard'], ['dashboard-orders']]);
  const summary = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.get<DashboardSummary>('/dashboard')).data,
    refetchInterval: 15000,
  });
  const orders = useQuery({
    queryKey: ['dashboard-orders'],
    queryFn: async () => (await api.get<Order[]>('/orders', { params: { take: 40 } })).data,
    refetchInterval: 15000,
  });
  const data = summary.data;
  const list = orders.data ?? [];
  const active = list.filter((o) => ACTIVE_STATUSES.has(o.status));
  const pending = active.filter((o) => o.status === 'PENDING');
  // Atividade: chegada e pagamento/cancelamento dos pedidos mais recentes.
  type Ev = { at: string; text: string; sub: string; tone: 'neutral' | 'success' | 'danger' };
  const events: Ev[] = [];
  for (const o of list.slice(0, 25)) {
    const channel = orderTypeLabels[o.orderType];
    events.push({
      at: o.openedAt,
      text: o.orderType === 'DINE_IN' ? `Comanda #${o.number} aberta` : `Pedido #${o.number} recebido`,
      sub: `${channel} · ${orderWho(o)}`,
      tone: 'neutral',
    });
    const closedAt = (o as Order & { closedAt?: string | null }).closedAt;
    if (closedAt && o.status === 'PAID')
      events.push({ at: closedAt, text: `Pedido #${o.number} pago`, sub: `${brl(o.totals.total)} · ${channel}`, tone: 'success' });
    if (closedAt && o.status === 'CANCELLED')
      events.push({ at: closedAt, text: `Pedido #${o.number} cancelado`, sub: channel, tone: 'danger' });
  }
  events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  const tablesTotal = data
    ? data.tables.free + data.tables.occupied + data.tables.inProduction + data.tables.readyForPayment
    : 0;
  const tablesBusy = data ? tablesTotal - data.tables.free : 0;
  const ticket = data && data.orders.finishedToday > 0 ? data.revenue.daily / data.orders.finishedToday : null;
  const maxProduct = Math.max(1, ...(data?.topProducts ?? []).map((p) => p.quantity));
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="mx-auto max-w-[1360px]">
      <PageHeader
        title="Visão geral"
        subtitle={today.charAt(0).toUpperCase() + today.slice(1)}
      />

      <OnlineOrdersCard />

      {/* Indicadores do dia, numa faixa só */}
      <div className="mt-4 grid grid-cols-2 divide-line overflow-hidden rounded-lg border border-line bg-white md:grid-cols-5 md:divide-x [&>*]:border-line max-md:[&>*:nth-child(n+3)]:border-t max-md:[&>*:nth-child(even)]:border-l">
        {data ? (
          <>
            <Kpi
              label="Faturamento hoje"
              value={brl(data.revenue.daily)}
              hint={`${data.orders.finishedToday} ${data.orders.finishedToday === 1 ? 'pedido pago' : 'pedidos pagos'}`}
            />
            <Kpi label="Ticket médio hoje" value={ticket !== null ? brl(ticket) : '—'} hint="Faturamento ÷ pedidos pagos" />
            <Kpi label="Últimos 7 dias" value={brl(data.revenue.weekly)} />
            <Kpi label="Últimos 30 dias" value={brl(data.revenue.monthly)} />
            <Kpi
              label="Cancelados hoje"
              value={String(data.orders.cancelledToday)}
              hint={data.orders.cancelledToday === 0 ? 'Nenhum cancelamento' : undefined}
            />
          </>
        ) : (
          Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="px-5 py-4">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-2.5 h-6 w-28" />
            </div>
          ))
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Coluna principal */}
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-8">
          <Panel title="Agora na operação" action={<PanelLink to="/cozinha">Abrir cozinha</PanelLink>} flush>
            <div className="grid grid-cols-2 sm:grid-cols-4 sm:divide-x sm:divide-line">
              <OpStat label="Aguardando aceite" value={pending.length} tone={pending.length > 0 ? 'warning' : undefined} />
              <OpStat
                label="Itens em produção"
                value={data ? data.orders.waitingItems + data.orders.producingItems : null}
                hint={data ? `${data.orders.waitingItems} na fila · ${data.orders.producingItems} preparando` : undefined}
              />
              <OpStat
                label="Mesas ocupadas"
                value={data ? `${tablesBusy}/${tablesTotal}` : null}
                extra={data && tablesTotal > 0 ? <TablesBar t={data.tables} total={tablesTotal} /> : null}
              />
              <OpStat label="Preparo médio" value={data ? `${data.avgPrepMin} min` : null} hint={data ? `Itens concluídos · ${data.rankingDays} dias` : undefined} />
            </div>
          </Panel>

          <Panel title="Atividade recente" flush>
            {events.length === 0 && orders.isSuccess ? (
              <EmptyState title="Sem atividade hoje" />
            ) : (
              <ol className="divide-y divide-line">
                {events.slice(0, 8).map((e, i) => (
                  <li key={i} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <span
                      className={clsx(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        e.tone === 'success' ? 'bg-green-500' : e.tone === 'danger' ? 'bg-red-500' : 'bg-gray-300',
                      )}
                    />
                    <span className="num w-12 shrink-0 text-xs text-gray-500">{time(e.at)}</span>
                    <span className="font-medium text-gray-900">{e.text}</span>
                    <span className="truncate text-gray-500">{e.sub}</span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        {/* Coluna lateral */}
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-4">
          <Panel title={`Mais vendidos · ${data?.rankingDays ?? 30} dias`} action={<PanelLink to="/relatorios">Relatórios</PanelLink>}>
            {data && data.topProducts.length === 0 && <p className="text-sm text-gray-500">Sem vendas registradas ainda.</p>}
            <ol className="space-y-3">
              {(data?.topProducts ?? []).map((p, i) => (
                <li key={p.name} className="text-sm">
                  <div className="flex items-baseline gap-2">
                    <span className="num w-4 shrink-0 text-xs text-gray-400">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-gray-800">{p.name}</span>
                    <span className="num font-medium text-gray-900">{p.quantity}</span>
                  </div>
                  <div className="ml-6 mt-1.5 h-1 overflow-hidden rounded-full bg-gray-100">
                    <div className="h-full rounded-full bg-brand/70" style={{ width: `${(p.quantity / maxProduct) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ol>
          </Panel>

          {data && data.topWaiters.length > 0 && (
            <Panel title={`Pedidos pagos por garçom · ${data.rankingDays} dias`} flush>
              <ul className="divide-y divide-line">
                {data.topWaiters.map((w) => (
                  <li key={w.name} className="flex items-center justify-between px-4 py-2.5 text-sm">
                    <span className="text-gray-800">{w.name}</span>
                    <span className="num font-medium text-gray-900">{w.orders}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function OpStat({
  label,
  value,
  hint,
  tone,
  extra,
}: {
  label: string;
  value: string | number | null;
  hint?: string;
  tone?: 'warning';
  extra?: React.ReactNode;
}) {
  return (
    <div className="px-4 py-3.5 max-sm:[&:nth-child(even)]:border-l max-sm:[&:nth-child(even)]:border-line max-sm:[&:nth-child(n+3)]:border-t max-sm:[&:nth-child(n+3)]:border-line">
      <div className="text-[13px] text-gray-500">{label}</div>
      {value === null ? (
        <Skeleton className="mt-2 h-6 w-16" />
      ) : (
        <div className={clsx('num mt-1 text-xl font-semibold', tone === 'warning' ? 'text-yellow-700' : 'text-gray-900')}>
          {value}
        </div>
      )}
      {extra}
      {hint && <div className="mt-0.5 truncate text-xs text-gray-500">{hint}</div>}
    </div>
  );
}

function TablesBar({ t, total }: { t: DashboardSummary['tables']; total: number }) {
  const seg = [
    { n: t.occupied, c: 'bg-brand', l: 'Ocupadas' },
    { n: t.inProduction, c: 'bg-yellow-400', l: 'Em produção' },
    { n: t.readyForPayment, c: 'bg-green-500', l: 'P/ pagamento' },
  ];
  return (
    <div
      className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-gray-100"
      title={seg.map((s) => `${s.l}: ${s.n}`).join(' · ')}
    >
      {seg.map((s) => (s.n > 0 ? <div key={s.l} className={s.c} style={{ width: `${(s.n / total) * 100}%` }} /> : null))}
    </div>
  );
}
