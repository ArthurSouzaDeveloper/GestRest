import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { brl } from '../lib/format';
import { Card, Modal, PageHeader, Spinner } from '../components/ui';

/**
 * Financeiro: despesas (pagas e a pagar) e fluxo de caixa do período.
 *
 * É regime de caixa — entrou (venda recebida) menos saiu (despesa paga). Não é DRE, e a
 * tela diz isso em letras, pra ninguém usar o número como resultado contábil.
 */

type ExpenseCategory =
  | 'INGREDIENTS'
  | 'PAYROLL'
  | 'RENT'
  | 'UTILITIES'
  | 'TAXES'
  | 'FEES'
  | 'MAINTENANCE'
  | 'MARKETING'
  | 'OTHER';

const categoryLabels: Record<ExpenseCategory, string> = {
  INGREDIENTS: 'Insumos e mercadoria',
  PAYROLL: 'Folha, diárias e encargos',
  RENT: 'Aluguel e condomínio',
  UTILITIES: 'Luz, água, gás, internet',
  TAXES: 'Impostos',
  FEES: 'Taxas de cartão, app e banco',
  MAINTENANCE: 'Manutenção e equipamento',
  MARKETING: 'Marketing',
  OTHER: 'Outros',
};

interface Expense {
  id: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  dueDate: string | null;
  paidAt: string | null;
  supplierName: string | null;
  createdBy: string | null;
  overdue: boolean;
}

interface Cashflow {
  period: { from: string; to: string };
  totals: { in: number; out: number; net: number; paidOrders: number };
  byCategory: { category: ExpenseCategory; amount: number }[];
  byDay: { day: string; in: number; out: number; net: number }[];
  pending: { total: number; count: number };
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
const dayLabel = (key: string) => key.split('-').reverse().slice(0, 2).join('/');

function erro(e: unknown): string {
  const message = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return message ?? 'Não deu pra concluir. Tente de novo.';
}

function isoDay(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function NewExpense({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [form, setForm] = useState({
    category: 'OTHER' as ExpenseCategory,
    description: '',
    amount: '',
    dueDate: '',
    alreadyPaid: true,
  });
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async () =>
      (
        await api.post('/purchasing/expenses', {
          category: form.category,
          description: form.description,
          amount: Number(form.amount),
          dueDate: form.dueDate || undefined,
          paidAt: form.alreadyPaid ? new Date().toISOString() : undefined,
        })
      ).data,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['expenses'] });
      client.invalidateQueries({ queryKey: ['cashflow'] });
      onClose();
    },
    onError: (e) => setError(erro(e)),
  });

  const valid = form.description.trim().length > 0 && Number(form.amount) > 0;

  return (
    <Modal open onClose={onClose} title="Lançar despesa">
      <div className="space-y-3">
        <div>
          <label className="label">Tipo</label>
          <select
            className="input"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value as ExpenseCategory })}
          >
            {Object.entries(categoryLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Descrição</label>
          <input
            className="input"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Conta de luz de novembro"
          />
        </div>
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="label">Valor</label>
            <input
              className="input"
              type="number"
              min={0}
              step="0.01"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          </div>
          <div className="flex-1">
            <label className="label">Vencimento</label>
            <input
              className="input"
              type="date"
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.alreadyPaid}
            onChange={(e) => setForm({ ...form, alreadyPaid: e.target.checked })}
          />
          Já está paga
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="btn-primary w-full" disabled={!valid || create.isPending} onClick={() => create.mutate()}>
          Lançar
        </button>
        <p className="text-xs text-gray-900 dark:text-gray-100">
          Despesa paga entra no fluxo de caixa na data do pagamento. Sem marcar como paga, ela
          fica como conta a pagar.
        </p>
      </div>
    </Modal>
  );
}

function ExpenseList({ pendingOnly, from, to }: { pendingOnly: boolean; from: string; to: string }) {
  const client = useQueryClient();
  const { data = [], isLoading } = useQuery({
    queryKey: ['expenses', pendingOnly, from, to],
    queryFn: async () =>
      (
        await api.get<Expense[]>('/purchasing/expenses', {
          params: pendingOnly ? { pending: 'true' } : { from, to },
        })
      ).data,
  });

  const invalidate = () => {
    client.invalidateQueries({ queryKey: ['expenses'] });
    client.invalidateQueries({ queryKey: ['cashflow'] });
  };

  const setPaid = useMutation({
    mutationFn: async ({ id, paid }: { id: string; paid: boolean }) =>
      (await api.patch(`/purchasing/expenses/${id}/paid`, { paid })).data,
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => (await api.delete(`/purchasing/expenses/${id}`)).data,
    onSuccess: invalidate,
  });

  if (isLoading) return <Spinner />;
  if (data.length === 0)
    return (
      <p className="p-4 text-sm">
        {pendingOnly ? 'Nenhuma conta em aberto.' : 'Nenhuma despesa paga no período.'}
      </p>
    );

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-900 dark:border-gray-800 dark:text-gray-100">
          <tr>
            <th className="p-3">Descrição</th>
            <th className="p-3">Tipo</th>
            <th className="p-3">{pendingOnly ? 'Vencimento' : 'Pago em'}</th>
            <th className="p-3 text-right">Valor</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {data.map((expense) => (
            <tr key={expense.id} className="border-b border-gray-50 dark:border-gray-800">
              <td className="p-3 font-medium">
                {expense.description}
                {expense.supplierName && (
                  <span className="font-normal text-gray-900 dark:text-gray-100"> · {expense.supplierName}</span>
                )}
                {expense.overdue && <span className="ml-2 text-xs font-medium text-red-600">vencida</span>}
              </td>
              <td className="p-3 text-gray-900 dark:text-gray-100">
                {categoryLabels[expense.category] ?? expense.category}
              </td>
              <td className="p-3 text-gray-900 dark:text-gray-100">
                {day(pendingOnly ? expense.dueDate : expense.paidAt)}
              </td>
              <td className="p-3 text-right font-medium">{brl(expense.amount)}</td>
              <td className="p-3 text-right">
                <div className="flex justify-end gap-3">
                  <button
                    className="text-xs font-medium text-blue-600 hover:underline"
                    onClick={() => setPaid.mutate({ id: expense.id, paid: expense.paidAt === null })}
                  >
                    {expense.paidAt === null ? 'Marcar paga' : 'Desfazer pagamento'}
                  </button>
                  <button
                    className="text-xs text-red-600 hover:underline"
                    onClick={() => remove.mutate(expense.id)}
                  >
                    Excluir
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Financeiro() {
  const [from, setFrom] = useState(isoDay(-30));
  const [to, setTo] = useState(isoDay(0));
  const [tab, setTab] = useState<'pending' | 'paid'>('pending');
  const [creating, setCreating] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['cashflow', from, to],
    queryFn: async () =>
      (await api.get<Cashflow>('/purchasing/expenses/cashflow', { params: { from, to } })).data,
  });

  const maxDay = Math.max(1, ...(data?.byDay ?? []).map((row) => Math.max(row.in, row.out)));

  return (
    <div>
      <PageHeader
        title="Financeiro"
        action={
          <button className="btn-primary" onClick={() => setCreating(true)}>
            Lançar despesa
          </button>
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
        </div>
      </Card>

      {isLoading || !data ? (
        <Spinner />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">Entrou</div>
              <div className="text-xl font-semibold text-emerald-600">{brl(data.totals.in)}</div>
              <div className="text-xs text-gray-900 dark:text-gray-100">
                {data.totals.paidOrders} pedidos pagos
              </div>
            </Card>
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">Saiu</div>
              <div className="text-xl font-semibold text-red-600">{brl(data.totals.out)}</div>
              <div className="text-xs text-gray-900 dark:text-gray-100">despesas pagas no período</div>
            </Card>
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">Sobrou no caixa</div>
              <div
                className={`text-xl font-semibold ${data.totals.net < 0 ? 'text-red-600' : ''}`}
              >
                {brl(data.totals.net)}
              </div>
              <div className="text-xs text-gray-900 dark:text-gray-100">entrou menos saiu</div>
            </Card>
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">A pagar</div>
              <div className="text-xl font-semibold text-amber-600">{brl(data.pending.total)}</div>
              <div className="text-xs text-gray-900 dark:text-gray-100">
                {data.pending.count} {data.pending.count === 1 ? 'conta em aberto' : 'contas em aberto'}
              </div>
            </Card>
          </div>

          {data.byCategory.length > 0 && (
            <Card className="mb-4">
              <h2 className="mb-2 font-medium">Para onde foi o dinheiro</h2>
              <ul className="space-y-1 text-sm">
                {data.byCategory.map((row) => (
                  <li key={row.category} className="flex justify-between">
                    <span>{categoryLabels[row.category] ?? row.category}</span>
                    <span className="font-medium">{brl(row.amount)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {data.byDay.length > 0 && (
            <Card className="mb-4">
              <h2 className="mb-3 font-medium">Dia a dia</h2>
              <div className="space-y-1">
                {data.byDay.map((row) => (
                  <div key={row.day} className="flex items-center gap-2 text-xs">
                    <span className="w-12 shrink-0 text-gray-900 dark:text-gray-100">{dayLabel(row.day)}</span>
                    <div className="flex-1">
                      <div
                        className="h-2 rounded bg-emerald-500"
                        style={{ width: `${(row.in / maxDay) * 100}%` }}
                      />
                      <div
                        className="mt-0.5 h-2 rounded bg-red-500"
                        style={{ width: `${(row.out / maxDay) * 100}%` }}
                      />
                    </div>
                    <span className="w-24 shrink-0 text-right font-medium">{brl(row.net)}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-gray-900 dark:text-gray-100">
                Barra verde é o que entrou, vermelha o que saiu, e o valor à direita é a diferença
                do dia.
              </p>
            </Card>
          )}

          <Card className="!p-0">
            <div className="flex gap-1 border-b border-gray-100 p-2 dark:border-gray-800">
              <button
                className={tab === 'pending' ? 'btn-primary' : 'btn-secondary'}
                onClick={() => setTab('pending')}
              >
                Contas a pagar
              </button>
              <button
                className={tab === 'paid' ? 'btn-primary' : 'btn-secondary'}
                onClick={() => setTab('paid')}
              >
                Pagas no período
              </button>
            </div>
            <ExpenseList pendingOnly={tab === 'pending'} from={from} to={to} />
          </Card>

          <p className="mt-3 text-xs text-gray-900 dark:text-gray-100">
            Esta conta é fluxo de caixa: o que entrou e o que saiu de verdade, nas datas de
            pagamento. Não é resultado contábil (DRE) — não tem rateio, competência nem
            depreciação.
          </p>
        </>
      )}

      {creating && <NewExpense onClose={() => setCreating(false)} />}
    </div>
  );
}
