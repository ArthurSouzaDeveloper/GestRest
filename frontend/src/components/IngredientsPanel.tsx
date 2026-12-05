import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import api, { apiError } from '../lib/api';
import { EmptyState, Modal } from './ui';
import { matchIngredient, norm, suggestIngredients, type MatchSource } from '../lib/ingredientMatch';
import type { Additional, Category, Ingredient, Product } from '../types';

/**
 * Insumos (ex.: Laranja): um insumo liga vários produtos e sabores. "Em falta" tira do
 * cardápio (site, garçom e caixa) tudo que leva o insumo; "Em estoque" devolve, sem
 * reativar o que estava esgotado por conta própria.
 */
export function IngredientsPanel({
  products,
  additionals,
  categories,
}: {
  products: Product[];
  additionals: Additional[];
  categories: Category[];
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Ingredient | 'new' | null>(null);

  const { data: ingredients = [] } = useQuery({
    queryKey: ['ingredients'],
    queryFn: async () => (await api.get<Ingredient[]>('/catalog/ingredients')).data,
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['ingredients'] });
    qc.invalidateQueries({ queryKey: ['products'] });
    qc.invalidateQueries({ queryKey: ['additionals'] });
  };

  const toggle = useMutation({
    mutationFn: async (i: Ingredient) => api.patch(`/catalog/ingredients/${i.id}`, { inStock: !i.inStock }),
    onSuccess: refreshAll,
    onError: (e) => alert(apiError(e)),
  });

  const remove = useMutation({
    mutationFn: async (i: Ingredient) => api.delete(`/catalog/ingredients/${i.id}`),
    onSuccess: refreshAll,
    onError: (e) => alert(apiError(e)),
  });

  return (
    <div>
      <div className="mb-3 flex items-center justify-end gap-2">
        <button className="btn-secondary btn-sm" onClick={() => setEditing('new')}>
          <Plus size={14} /> Novo insumo
        </button>
      </div>
      {ingredients.length === 0 ? (
        <div className="rounded-lg border border-line bg-white">
          <EmptyState title="Nenhum insumo cadastrado">
            Cadastre o que acaba no dia a dia (laranja, leite, milho) e ligue aos produtos que levam.
          </EmptyState>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <table className="table-pro">
            <thead>
              <tr>
                <th>Insumo</th>
                <th className="text-right">Itens ligados</th>
                <th>Situação</th>
                <th className="w-20"></th>
              </tr>
            </thead>
            <tbody>
              {ingredients.map((i) => {
                const count = i.productIds.length + i.optionalProductIds.length + i.additionalIds.length;
                return (
                  <tr key={i.id}>
                    <td className="font-medium text-gray-900">{i.name}</td>
                    <td className="num text-right text-gray-600">{count}</td>
                    <td>
                      <button
                        className={i.inStock ? 'badge-success' : 'badge-danger'}
                        disabled={toggle.isPending}
                        title={i.inStock ? 'Marcar como em falta' : 'Marcar como em estoque'}
                        onClick={() => {
                          if (i.inStock && !confirm(`Marcar ${i.name} em falta? Os itens ligados saem do cardápio ou ficam "sem ${i.name.toLowerCase()}".`)) return;
                          toggle.mutate(i);
                        }}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${i.inStock ? 'bg-green-600' : 'bg-red-600'}`} />
                        {i.inStock ? 'Em estoque' : 'Em falta'}
                      </button>
                    </td>
                    <td className="text-right">
                      <button className="btn-ghost btn-sm !px-2" onClick={() => setEditing(i)} title="Editar">
                        <Pencil size={15} />
                      </button>
                      <button
                        className="btn-ghost btn-sm !px-2 text-gray-400 hover:text-red-700"
                        disabled={remove.isPending}
                        title="Excluir insumo"
                        onClick={() => {
                          if (confirm(`Excluir o insumo ${i.name}? Os produtos continuam no cardápio, só deixam de depender dele.`)) remove.mutate(i);
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <IngredientForm
          ingredient={editing === 'new' ? null : editing}
          existingNames={ingredients.map((i) => i.name)}
          products={products}
          additionals={additionals}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            refreshAll();
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function IngredientForm({
  ingredient,
  existingNames,
  products,
  additionals,
  categories,
  onClose,
  onSaved,
}: {
  ingredient: Ingredient | null;
  existingNames: string[];
  products: Product[];
  additionals: Additional[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(ingredient?.name ?? '');
  // Todos os produtos ligados (essenciais + "dá pra tirar"); `optionalIds` diz quais
  // continuam à venda sem o insumo quando ele acaba (ex.: Milho no Especial da Casa).
  const [productIds, setProductIds] = useState<Set<string>>(
    new Set([...(ingredient?.productIds ?? []), ...(ingredient?.optionalProductIds ?? [])]),
  );
  const [optionalIds, setOptionalIds] = useState<Set<string>>(new Set(ingredient?.optionalProductIds ?? []));
  const [additionalIds, setAdditionalIds] = useState<Set<string>>(new Set(ingredient?.additionalIds ?? []));
  // Onde o "Marcar pelo nome" achou cada produto, pra mostrar o porquê na lista.
  const [matchedBy, setMatchedBy] = useState<Map<string, MatchSource>>(new Map());
  const [filter, setFilter] = useState('');
  const [onlyLinked, setOnlyLinked] = useState(!!ingredient);
  const [error, setError] = useState('');
  const [nameMissing, setNameMissing] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const categoryName = (id?: string) => categories.find((c) => c.id === id)?.name ?? 'Todas as categorias';

  const suggestions = useMemo(
    () => (ingredient ? [] : suggestIngredients(products, additionals, existingNames)),
    [ingredient, products, additionals, existingNames],
  );

  // Marca tudo que leva o insumo. No nome (ex.: "Morango (Laranja)") → some do cardápio;
  // só na descrição/receita (ex.: Caipira leva milho) → dá pra tirar. Não desmarca nada
  // e não muda o tipo do que já estava marcado. O admin confere e ajusta.
  const autoMark = (rawName: string) => {
    const m = matchIngredient(rawName, products, additionals);
    const newOptional = new Set(optionalIds);
    for (const [id, source] of m.products) {
      if (productIds.has(id)) continue;
      if (source === 'description') newOptional.add(id);
    }
    setProductIds(new Set([...productIds, ...m.products.keys()]));
    setOptionalIds(newOptional);
    setAdditionalIds(new Set([...additionalIds, ...m.additionalIds]));
    setMatchedBy(new Map([...matchedBy, ...m.products]));
    setOnlyLinked(true);
    setFilter('');
  };

  const term = norm(filter);
  const visibleProducts = products
    .filter((p) => (!onlyLinked || productIds.has(p.id)) && (norm(p.name).includes(term) || norm(p.category?.name ?? '').includes(term)))
    .sort((a, b) => (a.category?.name ?? '').localeCompare(b.category?.name ?? '', 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR'));
  const visibleAdditionals = additionals
    .filter((a) => (!onlyLinked || additionalIds.has(a.id)) && (norm(a.name).includes(term) || norm(categoryName(a.categoryId)).includes(term)))
    .sort((a, b) => categoryName(a.categoryId).localeCompare(categoryName(b.categoryId), 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR'));

  // Produtos agrupados por categoria (já vêm ordenados), pra marcar/desmarcar o grupo todo.
  const groups: { name: string; items: Product[] }[] = [];
  for (const p of visibleProducts) {
    const g = p.category?.name ?? 'Sem categoria';
    if (groups[groups.length - 1]?.name !== g) groups.push({ name: g, items: [] });
    groups[groups.length - 1].items.push(p);
  }

  const flip = (set: Set<string>, setter: (s: Set<string>) => void, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setter(next);
  };

  const setGroup = (items: Product[], on: boolean) => {
    const next = new Set(productIds);
    for (const p of items) {
      if (on) next.add(p.id);
      else next.delete(p.id);
    }
    setProductIds(next);
  };

  const setGroupOptional = (items: Product[], optional: boolean) => {
    const next = new Set(optionalIds);
    for (const p of items) {
      if (!productIds.has(p.id)) continue;
      if (optional) next.add(p.id);
      else next.delete(p.id);
    }
    setOptionalIds(next);
  };

  const save = useMutation({
    mutationFn: async () => {
      const linked = [...productIds];
      const payload = {
        name: name.trim(),
        productIds: linked.filter((id) => !optionalIds.has(id)),
        optionalProductIds: linked.filter((id) => optionalIds.has(id)),
        additionalIds: [...additionalIds],
      };
      if (ingredient) return api.patch(`/catalog/ingredients/${ingredient.id}`, payload);
      return api.post('/catalog/ingredients', payload);
    },
    onSuccess: onSaved,
    onError: (e) => setError(apiError(e)),
  });

  const remove = useMutation({
    mutationFn: async () => api.delete(`/catalog/ingredients/${ingredient!.id}`),
    onSuccess: onSaved,
    onError: (e) => setError(apiError(e)),
  });

  const total = productIds.size + additionalIds.size;

  // O nome fica no alto do modal; com a lista rolada ele some da tela. Em vez de deixar o
  // Salvar apagado sem dizer por quê, o clique leva até o campo e aponta o que falta.
  const trySave = () => {
    if (name.trim().length < 2) {
      setNameMissing(true);
      setError('');
      nameRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      nameRef.current?.focus();
      return;
    }
    save.mutate();
  };

  return (
    <Modal open onClose={onClose} title={ingredient ? 'Editar insumo' : 'Novo insumo'} wide>
      <div className="space-y-3">
        <div>
          <label className="label">Nome do insumo</label>
          <div className="flex gap-2">
            <input
              ref={nameRef}
              className={`input ${nameMissing ? '!border-red-500 ring-2 ring-red-100' : ''}`}
              placeholder="Ex.: Laranja"
              value={name}
              aria-invalid={nameMissing}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim().length >= 2) setNameMissing(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim().length >= 2) autoMark(name);
              }}
            />
            <button
              className="btn-secondary shrink-0"
              disabled={name.trim().length < 2}
              onClick={() => autoMark(name)}
              title="Marca tudo que leva esse insumo no nome ou na receita"
            >
              Marcar pelo nome
            </button>
          </div>
          {nameMissing && <p className="mt-1 text-sm text-red-600">Falta o nome do insumo</p>}
          {suggestions.length > 0 && (
            <div className="mt-2">
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    className={`rounded-full border px-2.5 py-0.5 text-xs transition ${
                      norm(name.trim()) === norm(s.name)
                        ? 'border-brand-500 bg-brand-50 text-brand-700'
                        : 'border-gray-200 text-gray-700 hover:border-brand-100'
                    }`}
                    onClick={() => {
                      setName(s.name);
                      setNameMissing(false);
                      autoMark(s.name);
                    }}
                  >
                    {s.name} <span className="text-gray-900">· {s.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input className="input max-w-xs" placeholder="Filtrar lista..." value={filter} onChange={(e) => setFilter(e.target.value)} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyLinked} onChange={(e) => setOnlyLinked(e.target.checked)} />
            Só os marcados ({total})
          </label>
        </div>

        <div className="max-h-[50vh] space-y-4 overflow-y-auto rounded-lg border border-gray-100 p-3">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase text-gray-900">Produtos ({productIds.size})</p>
            {groups.length === 0 && (
              <p className="text-sm text-gray-600">
                {onlyLinked ? 'Nada marcado. Use "Marcar pelo nome" ou desmarque "Só os marcados".' : 'Nada aqui.'}
              </p>
            )}
            {groups.map((g) => {
              const marked = g.items.filter((p) => productIds.has(p.id)).length;
              return (
                <div key={g.name} className="mb-3">
                  <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-100 pb-1">
                    <span className="text-sm font-semibold">
                      {g.name} <span className="font-normal text-gray-900">({marked}/{g.items.length})</span>
                    </span>
                    <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setGroup(g.items, marked < g.items.length)}>
                      {marked < g.items.length ? 'Marcar todos' : 'Desmarcar todos'}
                    </button>
                    {marked > 0 && (
                      <>
                        <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => setGroupOptional(g.items, false)}>
                          Todos somem
                        </button>
                        <button type="button" className="text-xs text-amber-700 hover:underline" onClick={() => setGroupOptional(g.items, true)}>
                          Todos dá pra tirar
                        </button>
                      </>
                    )}
                  </div>
                  {g.items.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5 text-sm">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={productIds.has(p.id)} onChange={() => flip(productIds, setProductIds, p.id)} />
                        <span>{p.name}</span>
                        {productIds.has(p.id) && matchedBy.get(p.id) && (
                          <span className="rounded bg-gray-100 px-1 text-[10px] uppercase text-gray-900" title={p.description}>
                            {matchedBy.get(p.id) === 'name' ? 'no nome' : 'na receita'}
                          </span>
                        )}
                      </label>
                      {productIds.has(p.id) && (
                        <select
                          className="input !w-auto !py-0.5 !text-sm"
                          value={optionalIds.has(p.id) ? 'optional' : 'essential'}
                          onChange={(e) => {
                            const next = new Set(optionalIds);
                            if (e.target.value === 'optional') next.add(p.id);
                            else next.delete(p.id);
                            setOptionalIds(next);
                          }}
                        >
                          <option value="essential">Some do cardápio</option>
                          <option value="optional">Dá pra tirar</option>
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase text-gray-900">Sabores e adicionais ({additionalIds.size})</p>
            {visibleAdditionals.length === 0 && <p className="text-sm text-gray-600">Nada aqui.</p>}
            {visibleAdditionals.map((a) => (
              <label key={a.id} className="flex items-center gap-2 py-0.5 text-sm">
                <input type="checkbox" checked={additionalIds.has(a.id)} onChange={() => flip(additionalIds, setAdditionalIds, a.id)} />
                <span>{a.name}</span>
                <span className="text-xs text-gray-500">
                  {categoryName(a.categoryId)} · {a.kind === 'BASE' ? 'Sabor' : 'Adicional'}
                </span>
              </label>
            ))}
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="sticky bottom-0 -mx-5 -mb-5 flex items-center justify-between gap-2 border-t border-line bg-white px-5 py-3">
          {ingredient ? (
            <button
              className="btn-secondary text-red-600"
              disabled={remove.isPending}
              onClick={() => {
                if (confirm(`Apagar o insumo ${ingredient.name}? Os produtos continuam no cardápio.`)) remove.mutate();
              }}
            >
              <Trash2 size={14} /> Apagar
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={onClose}>Cancelar</button>
            <button className="btn-primary" disabled={save.isPending} onClick={trySave}>
              Salvar
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
