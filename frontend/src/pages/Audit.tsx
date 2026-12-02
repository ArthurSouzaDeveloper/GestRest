import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import { Card, PageHeader, Spinner } from '../components/ui';

interface AuditRow {
  id: string;
  action: string;
  entity?: string;
  entityId?: string;
  ip?: string;
  createdAt: string;
  user?: { name: string; role: string };
  metadata?: Record<string, unknown> | null;
}

/** Campos de pedido cujo "antes → depois" o log de edição guarda (ver order.service.ts#updateOrder). */
const FIELD_LABELS: Record<string, string> = {
  discount: 'desconto',
  serviceRate: 'taxa de serviço',
  notes: 'observação',
};

const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;

function fieldValue(field: string, value: unknown): string {
  if (value === null || value === '') return '—';
  if (field === 'discount') return brl(Number(value));
  if (field === 'serviceRate') return `${Number(value)}%`;
  return String(value);
}

/**
 * Resumo legível do que a ação mudou. Uma edição de pedido sem isso aparecia só como
 * "Pedido editado", sem dizer que um desconto foi aplicado nem de quanto ele foi.
 */
function details(row: AuditRow): string {
  const meta = row.metadata;
  if (!meta) return '—';
  const parts: string[] = [];
  if (typeof meta.orderNumber === 'number') parts.push(`Pedido #${meta.orderNumber}`);
  const changes = meta.changes as Record<string, { from: unknown; to: unknown }> | undefined;
  if (changes) {
    for (const [field, change] of Object.entries(changes)) {
      parts.push(
        `${FIELD_LABELS[field] ?? field}: ${fieldValue(field, change.from)} → ${fieldValue(field, change.to)}`,
      );
    }
  }
  if (meta.automatic === true) parts.push('automático');
  if (typeof meta.total === 'number') parts.push(`total ${brl(meta.total)}`);
  if (Array.isArray(meta.methods) && meta.methods.length > 0) parts.push(meta.methods.join(', '));
  return parts.length > 0 ? parts.join(' · ') : '—';
}

/** Toda AuditAction do schema, em português. Sem a entrada, a tela mostrava o enum cru. */
const ACTION_LABELS: Record<string, string> = {
  ORDER_CREATED: 'Pedido criado',
  ORDER_UPDATED: 'Pedido editado',
  ORDER_CANCELLED: 'Pedido cancelado',
  ITEM_ADDED: 'Item adicionado',
  ITEM_UPDATED: 'Item editado',
  ITEM_REMOVED: 'Item removido',
  STATUS_CHANGED: 'Status alterado',
  PAYMENT_RECEIVED: 'Pagamento recebido',
  TABLE_OPENED: 'Mesa aberta',
  TABLE_CLOSED: 'Mesa fechada',
  LOGIN: 'Login',
  USER_CREATED: 'Usuário criado',
  USER_UPDATED: 'Usuário editado',
  USER_REMOVED: 'Usuário excluído',
  USER_RESTORED: 'Usuário reativado',
  RESTAURANT_CREATED: 'Restaurante criado',
  RESTAURANT_STATUS_CHANGED: 'Restaurante ativado/desativado',
  RESTAURANT_REMOVED: 'Restaurante removido',
  CUSTOMER_ANONYMIZED: 'Cliente anonimizado',
  PUBLIC_ORDER_CREATED: 'Pedido pelo site',
  ORDER_ACCEPTED: 'Pedido aceito',
  REFRESH_TOKEN_REUSE_DETECTED: 'Sessão suspeita derrubada',
  PRINTER_AGENT_KEY_GENERATED: 'Chave de impressão gerada',
  ONLINE_ORDERS_PAUSE_CHANGED: 'Pedidos online pausados/retomados',
};

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
};

interface TeamMember {
  id: string;
  name: string;
}

export default function Audit() {
  const [action, setAction] = useState('');
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState(daysAgo(7));
  const [to, setTo] = useState(today());

  // Equipe pra popular o filtro de usuário. `/users` já é ADMIN/MANAGER, os mesmos perfis
  // que acessam esta tela.
  const { data: team = [] } = useQuery({
    queryKey: ['users'],
    queryFn: async () => (await api.get<TeamMember[]>('/users')).data,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['audit', action, userId, from, to],
    queryFn: async () =>
      (
        await api.get<{ rows: AuditRow[]; total: number }>('/audit', {
          params: { take: 100, action: action || undefined, userId: userId || undefined, from, to },
        })
      ).data,
    refetchInterval: 15000,
  });

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;

  return (
    <div>
      <PageHeader title="Auditoria" />

      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">
            <span className="mb-1 block text-gray-900 dark:text-gray-100">De</span>
            <input type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-gray-900 dark:text-gray-100">Até</span>
            <input type="date" className="input" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-gray-900 dark:text-gray-100">Ação</span>
            <select className="input" value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="">Todas</option>
              {Object.entries(ACTION_LABELS)
                .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
                .map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-gray-900 dark:text-gray-100">Usuário</span>
            <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Todos</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Card>

      {isLoading ? (
        <Spinner />
      ) : (
        <AuditTable rows={rows} total={total} />
      )}
    </div>
  );
}

function AuditTable({ rows, total }: { rows: AuditRow[]; total: number }) {
  return (
    <div>
      <Card className="!p-0">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-900 dark:text-gray-100 dark:border-gray-800">
            <tr>
              <th className="p-3">Data/Hora</th>
              <th className="p-3">Usuário</th>
              <th className="p-3">Ação</th>
              <th className="p-3">Detalhes</th>
              <th className="p-3">IP</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td className="p-4 text-gray-900 dark:text-gray-100" colSpan={5}>
                  Nenhum registro nesse filtro.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-gray-50 dark:border-gray-800">
                <td className="p-3 text-gray-900 dark:text-gray-100">{new Date(row.createdAt).toLocaleString('pt-BR')}</td>
                <td className="p-3">{row.user?.name ?? '—'}</td>
                <td className="p-3 font-medium">{ACTION_LABELS[row.action] ?? row.action}</td>
                <td className="p-3 text-gray-900 dark:text-gray-100">{details(row)}</td>
                <td className="p-3 text-gray-900 dark:text-gray-100">{row.ip ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Card>
      <p className="mt-2 text-sm text-gray-900 dark:text-gray-100">
        {total === 0
          ? 'Nenhum registro'
          : total > rows.length
            ? `Mostrando os ${rows.length} mais recentes de ${total} registros. Refine o filtro para ver o resto.`
            : `${total} ${total === 1 ? 'registro' : 'registros'}`}
      </p>
    </div>
  );
}
