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
};

export default function Audit() {
  const { data = [], isLoading } = useQuery({
    queryKey: ['audit'],
    queryFn: async () => (await api.get<AuditRow[]>('/audit', { params: { take: 100 } })).data,
    refetchInterval: 15000,
  });

  if (isLoading) return <Spinner />;

  return (
    <div>
      <PageHeader title="Auditoria" />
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
            {data.map((row) => (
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
    </div>
  );
}
