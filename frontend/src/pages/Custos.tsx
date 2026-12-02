import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { brl } from '../lib/format';
import { Card, Modal, PageHeader, Spinner } from '../components/ui';
import type { Product } from '../types';

/**
 * Custos: ficha técnica do produto e CMV do período.
 *
 * A regra que esta tela protege: produto sem custo conhecido NÃO conta como custo zero. Ele
 * fica de fora da conta e aparece na lista do que falta cadastrar, com a cobertura em
 * porcentagem ao lado do CMV. Um CMV de 28% sobre 40% das vendas não é um CMV de 28%, e a
 * tela diz isso.
 */

interface StockRow {
  id: string;
  name: string;
  unit: string | null;
  cost: number | null;
}

interface RecipeLine {
  id: string;
  quantity: number;
  ingredient: { id: string; name: string; unit: string | null; cost: number | null };
  lineCost: number | null;
}

interface Recipe {
  product: { id: string; name: string; price: number };
  lines: RecipeLine[];
  directCost: number | null;
  unitCost: number | null;
  costSource: 'recipe' | 'direct' | 'none';
  costIncomplete: boolean;
  margin: { value: number; percent: number } | null;
}

interface Cmv {
  period: { from: string; to: string };
  soldValue: number;
  cost: number;
  cmvPercent: number | null;
  coverage: {
    unitsWithCost: number;
    unitsTotal: number;
    percent: number;
    missing: { name: string; quantity: number }[];
  };
}

const qty = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

function erro(e: unknown): string {
  const message = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return message ?? 'Não deu pra salvar. Tente de novo.';
}

function isoDay(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

interface DraftLine {
  ingredientId: string;
  quantity: string;
}

function RecipeEditor({
  productId,
  stock,
  onClose,
}: {
  productId: string;
  stock: StockRow[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<DraftLine[] | null>(null);
  const [directCost, setDirectCost] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['recipe', productId],
    queryFn: async () => (await api.get<Recipe>(`/catalog/products/${productId}/recipe`)).data,
  });

  const lines =
    draft ??
    data?.lines.map((line) => ({ ingredientId: line.ingredient.id, quantity: String(line.quantity) })) ??
    [];

  // Custo da ficha em edição, com os custos atuais dos insumos.
  const preview = lines.reduce(
    (acc, line) => {
      const ingredient = stock.find((row) => row.id === line.ingredientId);
      if (!ingredient || ingredient.cost === null) return { cost: acc.cost, complete: false };
      return { cost: acc.cost + (Number(line.quantity) || 0) * ingredient.cost, complete: acc.complete };
    },
    { cost: 0, complete: true },
  );

  const invalidate = () => {
    client.invalidateQueries({ queryKey: ['recipe', productId] });
    client.invalidateQueries({ queryKey: ['cmv'] });
    client.invalidateQueries({ queryKey: ['products'] });
  };

  const save = useMutation({
    mutationFn: async () =>
      (
        await api.put(`/catalog/products/${productId}/recipe`, {
          lines: lines
            .filter((line) => line.ingredientId && Number(line.quantity) > 0)
            .map((line) => ({ ingredientId: line.ingredientId, quantity: Number(line.quantity) })),
        })
      ).data,
    onSuccess: () => {
      setDraft(null);
      setError(null);
      invalidate();
    },
    onError: (e) => setError(erro(e)),
  });

  const saveDirect = useMutation({
    mutationFn: async () =>
      (
        await api.patch(`/catalog/products/${productId}`, {
          cost: directCost === '' ? null : Number(directCost),
        })
      ).data,
    onSuccess: () => {
      setDirectCost(null);
      setError(null);
      invalidate();
    },
    onError: (e) => setError(erro(e)),
  });

  return (
    <Modal open onClose={onClose} title={data ? `Custo de ${data.product.name}` : 'Custo'} wide>
      {isLoading || !data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="rounded-md bg-gray-50 p-3 text-sm dark:bg-gray-800/50">
            <div className="flex flex-wrap justify-between gap-2">
              <span>Preço de venda: {brl(data.product.price)}</span>
              <span>
                Custo atual:{' '}
                {data.unitCost !== null ? (
                  <span className="font-medium">{brl(data.unitCost)}</span>
                ) : (
                  <span className="text-amber-600">não cadastrado</span>
                )}
                {data.costSource === 'recipe' && ' (pela ficha técnica)'}
                {data.costSource === 'direct' && ' (valor digitado)'}
              </span>
              {data.margin && (
                <span>
                  Margem: {brl(data.margin.value)} ({data.margin.percent}%)
                </span>
              )}
            </div>
            {data.costIncomplete && (
              <p className="mt-2 text-xs text-amber-600">
                Algum insumo da ficha está sem custo, então o custo acima está por baixo do real.
                Cadastre o custo dele no Estoque.
              </p>
            )}
          </div>

          <div>
            <h3 className="mb-2 font-medium">Ficha técnica</h3>
            <div className="space-y-2">
              {lines.map((line, index) => {
                const ingredient = stock.find((row) => row.id === line.ingredientId);
                return (
                  <div key={index} className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[180px] flex-1">
                      <select
                        className="input"
                        value={line.ingredientId}
                        onChange={(e) =>
                          setDraft(
                            lines.map((row, i) =>
                              i === index ? { ...row, ingredientId: e.target.value } : row,
                            ),
                          )
                        }
                      >
                        <option value="">Escolha o insumo…</option>
                        {stock.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.name}
                            {row.unit ? ` (${row.unit})` : ''}
                            {row.cost === null ? ' — sem custo' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="w-32">
                      <input
                        className="input"
                        type="number"
                        min={0}
                        step="0.001"
                        placeholder={ingredient?.unit ?? 'quantidade'}
                        value={line.quantity}
                        onChange={(e) =>
                          setDraft(
                            lines.map((row, i) => (i === index ? { ...row, quantity: e.target.value } : row)),
                          )
                        }
                      />
                    </div>
                    <span className="w-24 pb-2 text-right text-sm text-gray-900 dark:text-gray-100">
                      {ingredient?.cost != null
                        ? brl((Number(line.quantity) || 0) * ingredient.cost)
                        : '—'}
                    </span>
                    <button
                      className="pb-2 text-xs text-red-600 hover:underline"
                      onClick={() => setDraft(lines.filter((_, i) => i !== index))}
                    >
                      Tirar
                    </button>
                  </div>
                );
              })}
              <button
                className="text-sm text-blue-600 hover:underline"
                onClick={() => setDraft([...lines, { ingredientId: '', quantity: '' }])}
              >
                + Insumo na ficha
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
              <span className="text-sm">
                Custo pela ficha: <span className="font-medium">{brl(preview.cost)}</span>
                {!preview.complete && (
                  <span className="text-amber-600"> · falta custo de algum insumo</span>
                )}
              </span>
              <button
                className="btn-primary"
                disabled={draft === null || save.isPending}
                onClick={() => save.mutate()}
              >
                Salvar ficha
              </button>
            </div>
          </div>

          <div className="border-t border-gray-100 pt-3 dark:border-gray-800">
            <h3 className="mb-1 font-medium">Ou um custo direto</h3>
            <p className="mb-2 text-xs text-gray-900 dark:text-gray-100">
              Para o que você compra pronto e revende (refrigerante, água). A ficha técnica, quando
              existe, tem preferência sobre este valor.
            </p>
            <div className="flex items-end gap-2">
              <div className="w-40">
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="0,00"
                  value={directCost ?? (data.directCost !== null ? String(data.directCost) : '')}
                  onChange={(e) => setDirectCost(e.target.value)}
                />
              </div>
              <button
                className="btn-secondary"
                disabled={directCost === null || saveDirect.isPending}
                onClick={() => saveDirect.mutate()}
              >
                Salvar custo
              </button>
            </div>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

export default function Custos() {
  const [from, setFrom] = useState(isoDay(-30));
  const [to, setTo] = useState(isoDay(0));
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const { data: cmv, isLoading } = useQuery({
    queryKey: ['cmv', from, to],
    queryFn: async () => (await api.get<Cmv>('/reports/cmv', { params: { from, to } })).data,
  });
  const { data: products = [] } = useQuery({
    queryKey: ['products'],
    queryFn: async () => (await api.get<Product[]>('/catalog/products')).data,
  });
  const { data: stock = [] } = useQuery({
    queryKey: ['stock'],
    queryFn: async () => (await api.get<StockRow[]>('/catalog/stock')).data,
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return products.slice(0, 30);
    return products.filter((product) => product.name.toLowerCase().includes(term)).slice(0, 30);
  }, [products, search]);

  const byName = useMemo(
    () => new Map(products.map((product) => [product.name, product.id])),
    [products],
  );

  return (
    <div>
      <PageHeader title="Custos e CMV" />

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

      {isLoading || !cmv ? (
        <Spinner />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">Vendido</div>
              <div className="text-xl font-semibold">{brl(cmv.soldValue)}</div>
              <div className="text-xs text-gray-900 dark:text-gray-100">pedidos pagos no período</div>
            </Card>
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">Custo da mercadoria</div>
              <div className="text-xl font-semibold">{brl(cmv.cost)}</div>
              <div className="text-xs text-gray-900 dark:text-gray-100">só do que tem custo cadastrado</div>
            </Card>
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">CMV</div>
              <div className="text-xl font-semibold">
                {cmv.cmvPercent !== null ? `${cmv.cmvPercent}%` : '—'}
              </div>
              <div className="text-xs text-gray-900 dark:text-gray-100">
                sobre o que tem custo conhecido
              </div>
            </Card>
            <Card>
              <div className="text-xs uppercase text-gray-900 dark:text-gray-100">Cobertura</div>
              <div
                className={`text-xl font-semibold ${cmv.coverage.percent < 80 ? 'text-amber-600' : ''}`}
              >
                {cmv.coverage.percent}%
              </div>
              <div className="text-xs text-gray-900 dark:text-gray-100">
                {cmv.coverage.unitsWithCost} de {cmv.coverage.unitsTotal} itens vendidos
              </div>
            </Card>
          </div>

          {cmv.coverage.percent < 100 && cmv.coverage.missing.length > 0 && (
            <Card className="mb-4 border-l-4 border-l-amber-500">
              <h2 className="mb-1 font-medium">Falta cadastrar o custo destes</h2>
              <p className="mb-2 text-xs text-gray-900 dark:text-gray-100">
                Eles ficaram de fora da conta — não entraram como custo zero. Enquanto a cobertura
                não subir, o CMV acima vale só para a parte coberta.
              </p>
              <div className="flex flex-wrap gap-2">
                {cmv.coverage.missing.map((item) => {
                  const id = byName.get(item.name);
                  return (
                    <button
                      key={item.name}
                      className="rounded-full bg-gray-100 px-3 py-1 text-xs hover:bg-gray-200 disabled:opacity-60 dark:bg-gray-800 dark:hover:bg-gray-700"
                      disabled={!id}
                      onClick={() => id && setEditing(id)}
                    >
                      {item.name} · {qty(item.quantity)} vendidos
                    </button>
                  );
                })}
              </div>
            </Card>
          )}
        </>
      )}

      <Card>
        <h2 className="mb-2 font-medium">Ficha técnica por produto</h2>
        <input
          className="input mb-3"
          placeholder="Buscar produto"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
          {filtered.map((product) => (
            <li key={product.id} className="flex items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{product.name}</span>
                <span className="text-gray-900 dark:text-gray-100"> · {brl(product.price)}</span>
              </span>
              <button
                className="text-xs font-medium text-blue-600 hover:underline"
                onClick={() => setEditing(product.id)}
              >
                Custo e ficha
              </button>
            </li>
          ))}
          {filtered.length === 0 && <li className="py-2">Nenhum produto encontrado.</li>}
        </ul>
        {!search && products.length > 30 && (
          <p className="mt-2 text-xs text-gray-900 dark:text-gray-100">
            Mostrando os 30 primeiros. Use a busca para achar os outros.
          </p>
        )}
      </Card>

      {editing && (
        <RecipeEditor productId={editing} stock={stock} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
