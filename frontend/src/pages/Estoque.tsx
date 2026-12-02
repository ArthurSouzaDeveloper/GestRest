import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api, { apiError } from '../lib/api';
import { brl } from '../lib/format';
import { Card, Modal, PageHeader, Spinner } from '../components/ui';

/**
 * Estoque de insumos por quantidade. O saldo nunca é digitado direto: toda alteração é um
 * lançamento (entrada, saída, perda ou inventário) que fica no extrato — é isso que
 * permite conferir depois de onde veio o saldo.
 */

interface StockRow {
  id: string;
  name: string;
  inStock: boolean;
  unit: string;
  quantity: number;
  minQuantity: number | null;
  cost: number | null;
  belowMinimum: boolean;
}

interface Movement {
  id: string;
  type: keyof typeof MOVEMENT_LABELS;
  quantity: number;
  balanceAfter: number;
  unitCost: number | null;
  note: string | null;
  createdAt: string;
  user: string | null;
  orderNumber: number | null;
}

const MOVEMENT_LABELS = {
  PURCHASE: 'Entrada (compra)',
  CONSUMPTION: 'Saída (uso)',
  LOSS: 'Perda',
  RETURN: 'Devolução ao estoque',
  ADJUSTMENT: 'Inventário (contagem)',
} as const;

const qty = (n: number, unit: string) => `${n.toLocaleString('pt-BR')} ${unit}`;

function MovementForm({ ingredient, onClose }: { ingredient: StockRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [type, setType] = useState<keyof typeof MOVEMENT_LABELS>('PURCHASE');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const save = useMutation({
    mutationFn: async () =>
      api.post('/catalog/stock/movements', {
        ingredientId: ingredient.id,
        type,
        quantity: Number(quantity.replace(',', '.')),
        unitCost: type === 'PURCHASE' && unitCost ? Number(unitCost.replace(',', '.')) : undefined,
        note: note || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock'] });
      qc.invalidateQueries({ queryKey: ['stock-movements', ingredient.id] });
      onClose();
    },
    onError: (e) => setError(apiError(e)),
  });

  return (
    <Modal open onClose={onClose} title={`Lançar — ${ingredient.name}`}>
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block text-gray-900 dark:text-gray-100">Tipo</span>
          <select
            className="input"
            value={type}
            onChange={(e) => setType(e.target.value as keyof typeof MOVEMENT_LABELS)}
          >
            {Object.entries(MOVEMENT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          <span className="mb-1 block text-gray-900 dark:text-gray-100">
            {type === 'ADJUSTMENT' ? `Quantidade contada (${ingredient.unit})` : `Quantidade (${ingredient.unit})`}
          </span>
          <input
            className="input"
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </label>

        {type === 'ADJUSTMENT' && (
          <p className="text-xs text-gray-900 dark:text-gray-100">
            O inventário define o saldo pelo que você contou. Saldo atual:{' '}
            {qty(ingredient.quantity, ingredient.unit)}.
          </p>
        )}

        {type === 'PURCHASE' && (
          <label className="block text-sm">
            <span className="mb-1 block text-gray-900 dark:text-gray-100">
              Custo por {ingredient.unit} (opcional)
            </span>
            <input
              className="input"
              inputMode="decimal"
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
            />
            <span className="mt-1 block text-xs text-gray-900 dark:text-gray-100">
              Informando o custo, ele passa a valer para a ficha técnica e o CMV.
            </span>
          </label>
        )}

        <label className="block text-sm">
          <span className="mb-1 block text-gray-900 dark:text-gray-100">Observação (opcional)</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn-primary"
            disabled={quantity === '' || save.isPending}
            onClick={() => {
              setError('');
              save.mutate();
            }}
          >
            Lançar
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Statement({ ingredient, onClose }: { ingredient: StockRow; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['stock-movements', ingredient.id],
    queryFn: async () =>
      (await api.get<{ movements: Movement[] }>(`/catalog/stock/${ingredient.id}/movements`)).data,
  });

  return (
    <Modal open onClose={onClose} title={`Extrato — ${ingredient.name}`} wide>
      {isLoading || !data ? (
        <Spinner />
      ) : data.movements.length === 0 ? (
        <p className="text-sm">Nenhum lançamento ainda.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="border-b border-gray-100 text-left text-xs uppercase dark:border-gray-800">
            <tr>
              <th className="py-2">Quando</th>
              <th className="py-2">Tipo</th>
              <th className="py-2 text-right">Qtd.</th>
              <th className="py-2 text-right">Saldo</th>
              <th className="py-2">Quem</th>
            </tr>
          </thead>
          <tbody>
            {data.movements.map((movement) => (
              <tr key={movement.id} className="border-b border-gray-50 dark:border-gray-800">
                <td className="py-2">{new Date(movement.createdAt).toLocaleString('pt-BR')}</td>
                <td className="py-2">
                  {MOVEMENT_LABELS[movement.type]}
                  {movement.note && (
                    <span className="block text-xs text-gray-900 dark:text-gray-100">{movement.note}</span>
                  )}
                </td>
                <td className="py-2 text-right">{qty(movement.quantity, ingredient.unit)}</td>
                <td className="py-2 text-right font-medium">{qty(movement.balanceAfter, ingredient.unit)}</td>
                <td className="py-2 text-gray-900 dark:text-gray-100">
                  {movement.orderNumber ? `Venda #${movement.orderNumber}` : (movement.user ?? 'Automático')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

function Settings({ ingredient, onClose }: { ingredient: StockRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [unit, setUnit] = useState(ingredient.unit);
  const [minQuantity, setMinQuantity] = useState(ingredient.minQuantity?.toString() ?? '');
  const [cost, setCost] = useState(ingredient.cost?.toString() ?? '');
  const [error, setError] = useState('');

  const save = useMutation({
    mutationFn: async () =>
      api.patch(`/catalog/stock/${ingredient.id}`, {
        unit,
        minQuantity: minQuantity === '' ? null : Number(minQuantity.replace(',', '.')),
        cost: cost === '' ? null : Number(cost.replace(',', '.')),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock'] });
      onClose();
    },
    onError: (e) => setError(apiError(e)),
  });

  return (
    <Modal open onClose={onClose} title={`Cadastro — ${ingredient.name}`}>
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block text-gray-900 dark:text-gray-100">Unidade (kg, L, un, cx...)</span>
          <input className="input" value={unit} onChange={(e) => setUnit(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-gray-900 dark:text-gray-100">Estoque mínimo (opcional)</span>
          <input
            className="input"
            inputMode="decimal"
            value={minQuantity}
            onChange={(e) => setMinQuantity(e.target.value)}
          />
          <span className="mt-1 block text-xs text-gray-900 dark:text-gray-100">
            Chegando nesse valor, o insumo entra na lista de reposição.
          </span>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-gray-900 dark:text-gray-100">Custo por unidade (opcional)</span>
          <input className="input" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default function Estoque() {
  const [lowOnly, setLowOnly] = useState(false);
  const [movementFor, setMovementFor] = useState<StockRow | null>(null);
  const [statementFor, setStatementFor] = useState<StockRow | null>(null);
  const [settingsFor, setSettingsFor] = useState<StockRow | null>(null);

  const { data = [], isLoading } = useQuery({
    queryKey: ['stock', lowOnly],
    queryFn: async () =>
      (await api.get<StockRow[]>('/catalog/stock', { params: { low: lowOnly ? 'true' : undefined } })).data,
  });

  const low = data.filter((row) => row.belowMinimum).length;

  return (
    <div>
      <PageHeader
        title="Estoque"
        action={
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            Só o que precisa repor
          </label>
        }
      />

      {!lowOnly && low > 0 && (
        <Card className="mb-4 border-l-4 !border-l-yellow-500">
          <p className="text-sm">
            <strong>{low}</strong> {low === 1 ? 'insumo está' : 'insumos estão'} no mínimo ou abaixo.
          </p>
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
                  <th className="p-3">Insumo</th>
                  <th className="p-3 text-right">Saldo</th>
                  <th className="p-3 text-right">Mínimo</th>
                  <th className="p-3 text-right">Custo</th>
                  <th className="p-3">No cardápio</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {data.length === 0 && (
                  <tr>
                    <td className="p-4" colSpan={6}>
                      {lowOnly ? 'Nada para repor.' : 'Nenhum insumo cadastrado ainda.'}
                    </td>
                  </tr>
                )}
                {data.map((row) => (
                  <tr key={row.id} className="border-b border-gray-50 dark:border-gray-800">
                    <td className="p-3 font-medium">{row.name}</td>
                    <td className={`p-3 text-right ${row.belowMinimum ? 'font-semibold text-yellow-700' : ''}`}>
                      {qty(row.quantity, row.unit)}
                    </td>
                    <td className="p-3 text-right text-gray-900 dark:text-gray-100">
                      {row.minQuantity !== null ? qty(row.minQuantity, row.unit) : '—'}
                    </td>
                    <td className="p-3 text-right text-gray-900 dark:text-gray-100">
                      {row.cost !== null ? `${brl(row.cost)}/${row.unit}` : '—'}
                    </td>
                    <td className="p-3">{row.inStock ? 'Sim' : 'Em falta'}</td>
                    <td className="p-3">
                      <div className="flex justify-end gap-2">
                        <button className="btn-secondary !py-1" onClick={() => setMovementFor(row)}>
                          Lançar
                        </button>
                        <button className="btn-secondary !py-1" onClick={() => setStatementFor(row)}>
                          Extrato
                        </button>
                        <button className="btn-secondary !py-1" onClick={() => setSettingsFor(row)}>
                          Cadastro
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <p className="mt-3 text-sm text-gray-900 dark:text-gray-100">
        O saldo muda só por lançamento, e cada um fica no extrato. Um lançamento errado se corrige com um
        inventário, não apagando. Ficar sem saldo não tira o insumo do cardápio: isso continua sendo a chave
        "Em falta" no cardápio.
      </p>

      {movementFor && <MovementForm ingredient={movementFor} onClose={() => setMovementFor(null)} />}
      {statementFor && <Statement ingredient={statementFor} onClose={() => setStatementFor(null)} />}
      {settingsFor && <Settings ingredient={settingsFor} onClose={() => setSettingsFor(null)} />}
    </div>
  );
}
