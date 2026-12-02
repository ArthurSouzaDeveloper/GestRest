import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { brl } from '../lib/format';
import { Card, Modal, PageHeader, Spinner } from '../components/ui';

/**
 * Compras e fornecedores. Fecha o ciclo do custo: o que foi pedido, o que de fato chegou
 * (conferência), o estoque que entrou e a despesa que nasce do valor recebido.
 *
 * A tela insiste numa coisa só: pedir não é receber. Uma compra criada não mexe em nada;
 * é a conferência que dá entrada no estoque, e o que chegou pode ser diferente do pedido.
 */

type PurchaseStatus = 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';

const statusLabels: Record<PurchaseStatus, string> = {
  DRAFT: 'Rascunho',
  ORDERED: 'Pedida',
  RECEIVED: 'Recebida',
  CANCELLED: 'Cancelada',
};

interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  note: string | null;
  active: boolean;
}

interface PurchaseItem {
  id: string;
  ingredient: { id: string; name: string; unit: string | null };
  quantity: number;
  unitCost: number;
  receivedQuantity: number | null;
  total: number;
}

interface Purchase {
  id: string;
  status: PurchaseStatus;
  createdAt: string;
  receivedAt: string | null;
  note: string | null;
  supplierId: string | null;
  supplierName: string | null;
  createdBy: string | null;
  items: PurchaseItem[];
  total: number;
  receivedTotal: number;
}

interface StockRow {
  id: string;
  name: string;
  unit: string | null;
  quantity: number;
  cost: number | null;
}

interface Suggestion {
  ingredientId: string;
  name: string;
  unit: string | null;
  quantity: number;
  minQuantity: number | null;
  suggested: number | null;
  lastCost: number | null;
}

const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR');
const qty = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

function erro(e: unknown): string {
  const message = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return message ?? 'Não deu pra concluir. Tente de novo.';
}

// ── Fornecedores ──
function Suppliers({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [form, setForm] = useState({ name: '', phone: '' });
  const [error, setError] = useState<string | null>(null);

  const { data = [], isLoading } = useQuery({
    queryKey: ['suppliers'],
    queryFn: async () => (await api.get<Supplier[]>('/purchasing/suppliers')).data,
  });

  const invalidate = () => {
    client.invalidateQueries({ queryKey: ['suppliers'] });
    client.invalidateQueries({ queryKey: ['purchases'] });
  };

  const create = useMutation({
    mutationFn: async () => (await api.post('/purchasing/suppliers', form)).data,
    onSuccess: () => {
      setForm({ name: '', phone: '' });
      setError(null);
      invalidate();
    },
    onError: (e) => setError(erro(e)),
  });

  const archive = useMutation({
    mutationFn: async (id: string) => (await api.delete(`/purchasing/suppliers/${id}`)).data,
    onSuccess: invalidate,
    onError: (e) => setError(erro(e)),
  });

  return (
    <Modal open onClose={onClose} title="Fornecedores" wide>
      <form
        className="mb-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (form.name.trim()) create.mutate();
        }}
      >
        <div className="min-w-[200px] flex-1">
          <label className="label">Nome</label>
          <input
            className="input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Hortifruti do Zé"
          />
        </div>
        <div className="w-40">
          <label className="label">Telefone</label>
          <input
            className="input"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </div>
        <button className="btn-primary" disabled={create.isPending}>
          Adicionar
        </button>
      </form>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      {isLoading ? (
        <Spinner />
      ) : data.length === 0 ? (
        <p className="text-sm">Nenhum fornecedor cadastrado.</p>
      ) : (
        <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
          {data.map((supplier) => (
            <li key={supplier.id} className="flex items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{supplier.name}</span>
                {supplier.phone && (
                  <span className="text-gray-900 dark:text-gray-100"> · {supplier.phone}</span>
                )}
              </span>
              <button
                className="text-xs text-red-600 hover:underline"
                onClick={() => archive.mutate(supplier.id)}
              >
                Arquivar
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-gray-900 dark:text-gray-100">
        Arquivar tira o fornecedor da lista, mas as compras feitas com ele continuam no
        histórico.
      </p>
    </Modal>
  );
}

// ── Nova compra ──
interface DraftItem {
  ingredientId: string;
  quantity: string;
  unitCost: string;
}

function NewPurchase({
  stock,
  suppliers,
  initial,
  onClose,
}: {
  stock: StockRow[];
  suppliers: Supplier[];
  initial: DraftItem[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [supplierId, setSupplierId] = useState('');
  const [note, setNote] = useState('');
  const [items, setItems] = useState<DraftItem[]>(
    initial.length > 0 ? initial : [{ ingredientId: '', quantity: '', unitCost: '' }],
  );
  const [error, setError] = useState<string | null>(null);

  const total = items.reduce(
    (acc, item) => acc + (Number(item.quantity) || 0) * (Number(item.unitCost) || 0),
    0,
  );

  const create = useMutation({
    mutationFn: async () =>
      (
        await api.post('/purchasing/purchases', {
          supplierId: supplierId || undefined,
          note: note || undefined,
          status: 'ORDERED',
          items: items
            .filter((item) => item.ingredientId && Number(item.quantity) > 0)
            .map((item) => ({
              ingredientId: item.ingredientId,
              quantity: Number(item.quantity),
              unitCost: Number(item.unitCost) || 0,
            })),
        })
      ).data,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['purchases'] });
      client.invalidateQueries({ queryKey: ['purchase-suggestions'] });
      onClose();
    },
    onError: (e) => setError(erro(e)),
  });

  const valid = items.some((item) => item.ingredientId && Number(item.quantity) > 0);

  return (
    <Modal open onClose={onClose} title="Nova compra" wide>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <div className="min-w-[200px] flex-1">
            <label className="label">Fornecedor</label>
            <select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Sem fornecedor</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-[200px] flex-1">
            <label className="label">Observação</label>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>

        <div className="space-y-2">
          {items.map((item, index) => {
            const ingredient = stock.find((row) => row.id === item.ingredientId);
            return (
              <div key={index} className="flex flex-wrap items-end gap-2">
                <div className="min-w-[180px] flex-1">
                  <label className="label">Insumo</label>
                  <select
                    className="input"
                    value={item.ingredientId}
                    onChange={(e) =>
                      setItems(
                        items.map((row, i) =>
                          i === index
                            ? {
                                ...row,
                                ingredientId: e.target.value,
                                unitCost:
                                  row.unitCost ||
                                  String(stock.find((s) => s.id === e.target.value)?.cost ?? ''),
                              }
                            : row,
                        ),
                      )
                    }
                  >
                    <option value="">Escolha…</option>
                    {stock.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                        {row.unit ? ` (${row.unit})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="w-28">
                  <label className="label">Qtd{ingredient?.unit ? ` (${ingredient.unit})` : ''}</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step="0.001"
                    value={item.quantity}
                    onChange={(e) =>
                      setItems(items.map((row, i) => (i === index ? { ...row, quantity: e.target.value } : row)))
                    }
                  />
                </div>
                <div className="w-32">
                  <label className="label">Custo unitário</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step="0.01"
                    value={item.unitCost}
                    onChange={(e) =>
                      setItems(items.map((row, i) => (i === index ? { ...row, unitCost: e.target.value } : row)))
                    }
                  />
                </div>
                <button
                  className="pb-2 text-xs text-red-600 hover:underline"
                  onClick={() => setItems(items.filter((_, i) => i !== index))}
                  disabled={items.length === 1}
                >
                  Tirar
                </button>
              </div>
            );
          })}
          <button
            className="text-sm text-blue-600 hover:underline"
            onClick={() => setItems([...items, { ingredientId: '', quantity: '', unitCost: '' }])}
          >
            + Outro insumo
          </button>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex items-center justify-between border-t border-gray-100 pt-3 dark:border-gray-800">
          <span className="font-medium">Total pedido: {brl(total)}</span>
          <button className="btn-primary" disabled={!valid || create.isPending} onClick={() => create.mutate()}>
            Registrar compra
          </button>
        </div>
        <p className="text-xs text-gray-900 dark:text-gray-100">
          A compra registrada não mexe no estoque. O saldo só muda quando a mercadoria for
          conferida no recebimento.
        </p>
      </div>
    </Modal>
  );
}

// ── Conferência de recebimento ──
function Receive({ purchase, onClose }: { purchase: Purchase; onClose: () => void }) {
  const client = useQueryClient();
  const [received, setReceived] = useState<Record<string, string>>(
    Object.fromEntries(purchase.items.map((item) => [item.ingredient.id, String(item.quantity)])),
  );
  const [createExpense, setCreateExpense] = useState(true);
  const [paid, setPaid] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = purchase.items.reduce(
    (acc, item) => acc + (Number(received[item.ingredient.id]) || 0) * item.unitCost,
    0,
  );

  const confirm = useMutation({
    mutationFn: async () =>
      (
        await api.post(`/purchasing/purchases/${purchase.id}/receive`, {
          received: Object.fromEntries(
            Object.entries(received).map(([id, value]) => [id, Number(value) || 0]),
          ),
          createExpense,
          paid,
        })
      ).data,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['purchases'] });
      client.invalidateQueries({ queryKey: ['stock'] });
      client.invalidateQueries({ queryKey: ['purchase-suggestions'] });
      client.invalidateQueries({ queryKey: ['expenses'] });
      onClose();
    },
    onError: (e) => setError(erro(e)),
  });

  return (
    <Modal open onClose={onClose} title={`Conferir recebimento${purchase.supplierName ? ` — ${purchase.supplierName}` : ''}`} wide>
      <div className="space-y-3">
        <p className="text-sm text-gray-900 dark:text-gray-100">
          Confira quanto chegou de cada item. O que você informar aqui é o que entra no
          estoque, e o valor do que chegou é o que vira despesa.
        </p>

        <div className="space-y-2">
          {purchase.items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <div className="font-medium">{item.ingredient.name}</div>
                <div className="text-xs text-gray-900 dark:text-gray-100">
                  Pedido: {qty(item.quantity)}
                  {item.ingredient.unit ? ` ${item.ingredient.unit}` : ''} · {brl(item.unitCost)} por
                  {item.ingredient.unit ? ` ${item.ingredient.unit}` : ' unidade'}
                </div>
              </div>
              <div className="w-32">
                <label className="label">Chegou</label>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="0.001"
                  value={received[item.ingredient.id] ?? ''}
                  onChange={(e) =>
                    setReceived({ ...received, [item.ingredient.id]: e.target.value })
                  }
                />
              </div>
            </div>
          ))}
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={createExpense}
            onChange={(e) => setCreateExpense(e.target.checked)}
          />
          Lançar a despesa de {brl(total)} no financeiro
        </label>
        {createExpense && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            Já foi paga (senão fica como conta a pagar)
          </label>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex items-center justify-between border-t border-gray-100 pt-3 dark:border-gray-800">
          <span className="font-medium">
            Pedido {brl(purchase.total)} · chegou {brl(total)}
          </span>
          <button className="btn-primary" disabled={confirm.isPending} onClick={() => confirm.mutate()}>
            Confirmar recebimento
          </button>
        </div>
        <p className="text-xs text-gray-900 dark:text-gray-100">
          O recebimento não pode ser desfeito por aqui: se der entrada errado, corrija com um
          lançamento de inventário no Estoque, que fica registrado no extrato.
        </p>
      </div>
    </Modal>
  );
}

export default function Compras() {
  const client = useQueryClient();
  const [showSuppliers, setShowSuppliers] = useState(false);
  const [newPurchase, setNewPurchase] = useState<DraftItem[] | null>(null);
  const [receiving, setReceiving] = useState<Purchase | null>(null);

  const { data: purchases = [], isLoading } = useQuery({
    queryKey: ['purchases'],
    queryFn: async () => (await api.get<Purchase[]>('/purchasing/purchases')).data,
  });
  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers'],
    queryFn: async () => (await api.get<Supplier[]>('/purchasing/suppliers')).data,
  });
  const { data: stock = [] } = useQuery({
    queryKey: ['stock'],
    queryFn: async () => (await api.get<StockRow[]>('/catalog/stock')).data,
  });
  const { data: suggestions = [] } = useQuery({
    queryKey: ['purchase-suggestions'],
    queryFn: async () => (await api.get<Suggestion[]>('/purchasing/purchases/suggestions')).data,
  });

  const cancel = useMutation({
    mutationFn: async (id: string) =>
      (await api.patch(`/purchasing/purchases/${id}/status`, { status: 'CANCELLED' })).data,
    onSuccess: () => client.invalidateQueries({ queryKey: ['purchases'] }),
  });

  const fromSuggestions = useMemo<DraftItem[]>(
    () =>
      suggestions
        .filter((item) => item.suggested && item.suggested > 0)
        .map((item) => ({
          ingredientId: item.ingredientId,
          quantity: String(item.suggested),
          unitCost: item.lastCost !== null ? String(item.lastCost) : '',
        })),
    [suggestions],
  );

  return (
    <div>
      <PageHeader
        title="Compras"
        action={
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={() => setShowSuppliers(true)}>
              Fornecedores
            </button>
            <button className="btn-primary" onClick={() => setNewPurchase([])}>
              Nova compra
            </button>
          </div>
        }
      />

      {fromSuggestions.length > 0 && (
        <Card className="mb-4 border-l-4 border-l-amber-500">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              <span className="font-medium">
                {fromSuggestions.length}{' '}
                {fromSuggestions.length === 1 ? 'insumo está' : 'insumos estão'} no mínimo ou
                abaixo:
              </span>{' '}
              {suggestions
                .filter((item) => item.suggested && item.suggested > 0)
                .map((item) => `${item.name} (faltam ${qty(item.suggested!)}${item.unit ? ` ${item.unit}` : ''})`)
                .join(' · ')}
            </div>
            <button className="btn-secondary" onClick={() => setNewPurchase(fromSuggestions)}>
              Montar compra com isso
            </button>
          </div>
        </Card>
      )}

      {isLoading ? (
        <Spinner />
      ) : (
        <Card className="!p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-900 dark:border-gray-800 dark:text-gray-100">
                <tr>
                  <th className="p-3">Quando</th>
                  <th className="p-3">Fornecedor</th>
                  <th className="p-3">Itens</th>
                  <th className="p-3 text-right">Pedido</th>
                  <th className="p-3 text-right">Chegou</th>
                  <th className="p-3">Situação</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {purchases.length === 0 && (
                  <tr>
                    <td className="p-4" colSpan={7}>
                      Nenhuma compra registrada ainda.
                    </td>
                  </tr>
                )}
                {purchases.map((purchase) => (
                  <tr key={purchase.id} className="border-b border-gray-50 dark:border-gray-800">
                    <td className="p-3 text-gray-900 dark:text-gray-100">{dateTime(purchase.createdAt)}</td>
                    <td className="p-3 font-medium">{purchase.supplierName ?? '—'}</td>
                    <td className="p-3 text-gray-900 dark:text-gray-100">
                      {purchase.items.map((item) => item.ingredient.name).join(', ')}
                    </td>
                    <td className="p-3 text-right">{brl(purchase.total)}</td>
                    <td className="p-3 text-right">
                      {purchase.status === 'RECEIVED' ? brl(purchase.receivedTotal) : '—'}
                    </td>
                    <td className="p-3">{statusLabels[purchase.status]}</td>
                    <td className="p-3 text-right">
                      {(purchase.status === 'DRAFT' || purchase.status === 'ORDERED') && (
                        <div className="flex justify-end gap-3">
                          <button
                            className="text-xs font-medium text-blue-600 hover:underline"
                            onClick={() => setReceiving(purchase)}
                          >
                            Conferir
                          </button>
                          <button
                            className="text-xs text-red-600 hover:underline"
                            onClick={() => cancel.mutate(purchase.id)}
                          >
                            Cancelar
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {showSuppliers && <Suppliers onClose={() => setShowSuppliers(false)} />}
      {newPurchase && (
        <NewPurchase
          stock={stock}
          suppliers={suppliers}
          initial={newPurchase}
          onClose={() => setNewPurchase(null)}
        />
      )}
      {receiving && <Receive purchase={receiving} onClose={() => setReceiving(null)} />}
    </div>
  );
}
