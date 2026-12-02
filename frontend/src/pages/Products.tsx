import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Star, Trash2, Search } from 'lucide-react';
import clsx from 'clsx';
import api, { apiError } from '../lib/api';
import { brl } from '../lib/format';
import { Modal, PageHeader, Spinner } from '../components/ui';
import { IngredientsPanel } from '../components/IngredientsPanel';
import { ProductIngredientsField, type ProductIngredient } from '../components/ProductIngredientsField';
import type { Additional, Category, Ingredient, Product } from '../types';

export default function Products() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'products' | 'additionals' | 'ingredients'>('products');
  const [categoryFilter, setCategoryFilter] = useState('');
  // Sabor/adicional em edição: 'new' = cadastro novo.
  const [editingAdditional, setEditingAdditional] = useState<Additional | 'new' | null>(null);

  const { data: products = [], isLoading } = useQuery({
    queryKey: ['products', 'admin'],
    queryFn: async () => (await api.get<Product[]>('/catalog/products')).data,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get<Category[]>('/catalog/categories')).data,
  });

  // Sabores ("base" do Monte o Seu, ex.: Pernil) e adicionais ficam numa tabela separada
  // dos produtos — sem esta lista eles nunca apareciam aqui e não dava pra marcar esgotado.
  const { data: additionals = [] } = useQuery({
    queryKey: ['additionals', 'admin'],
    queryFn: async () => (await api.get<Additional[]>('/catalog/additionals')).data,
  });

  const toggleAdditional = useMutation({
    mutationFn: async (a: Additional) => api.patch(`/catalog/additionals/${a.id}`, { active: !a.active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['additionals'] }),
    onError: (e) => alert(apiError(e)),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['products'] });
    qc.invalidateQueries({ queryKey: ['products', 'admin'] });
    qc.invalidateQueries({ queryKey: ['ingredients'] });
  };

  // Atalho da lista: liga/desliga o destaque sem abrir o cadastro do produto.
  const toggleFeatured = useMutation({
    mutationFn: async (p: Product) => api.patch(`/catalog/products/${p.id}`, { featured: !p.featured }),
    onSuccess: refresh,
    onError: (e) => alert(apiError(e)),
  });

  const toggleAvailable = useMutation({
    mutationFn: async (p: Product) => api.patch(`/catalog/products/${p.id}`, { available: !p.available }),
    onSuccess: refresh,
    onError: (e) => alert(apiError(e)),
  });

  if (isLoading) return <Spinner />;

  const term = search.toLowerCase();
  const filtered = products.filter(
    (p) => p.name.toLowerCase().includes(term) && (!categoryFilter || p.categoryId === categoryFilter),
  );
  const categoryName = (id?: string) => categories.find((c) => c.id === id)?.name ?? 'Todas as categorias';
  const filteredAdditionals = additionals
    .filter((a) => a.name.toLowerCase().includes(term) || categoryName(a.categoryId).toLowerCase().includes(term))
    .filter((a) => !categoryFilter || a.categoryId === categoryFilter)
    .sort(
      (a, b) =>
        categoryName(a.categoryId).localeCompare(categoryName(b.categoryId), 'pt-BR') ||
        (a.kind === b.kind ? 0 : a.kind === 'BASE' ? -1 : 1) ||
        a.name.localeCompare(b.name, 'pt-BR'),
    );

  const availableCount = products.filter((p) => p.available).length;
  const tabs = [
    { key: 'products' as const, label: 'Produtos', count: products.length },
    { key: 'additionals' as const, label: 'Sabores e adicionais', count: additionals.length },
    { key: 'ingredients' as const, label: 'Insumos', count: null },
  ];

  return (
    <div className="mx-auto max-w-[1360px]">
      <PageHeader
        title="Cardápio"
        subtitle={`${products.length} produtos · ${availableCount} à venda agora`}
        action={
          tab === 'products' ? (
            <button className="btn-primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> Novo produto
            </button>
          ) : tab === 'additionals' ? (
            <button className="btn-primary" onClick={() => setEditingAdditional('new')}>
              <Plus size={16} /> Novo adicional
            </button>
          ) : null
        }
      />

      <div className="mb-4 flex gap-5 border-b border-line" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={clsx(
              '-mb-px flex h-10 items-center gap-2 border-b-2 text-sm font-medium transition-colors',
              tab === t.key ? 'border-brand text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-800',
            )}
          >
            {t.label}
            {t.count !== null && <span className="num rounded bg-gray-100 px-1.5 text-xs text-gray-600">{t.count}</span>}
          </button>
        ))}
      </div>

      {tab === 'ingredients' && (
        <IngredientsPanel products={products} additionals={additionals} categories={categories} />
      )}

      {tab !== 'ingredients' && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              className="input !pl-9"
              placeholder={tab === 'products' ? 'Buscar produto' : 'Buscar sabor ou adicional'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="input w-full sm:w-60"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filtrar por categoria"
          >
            <option value="">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="num ml-auto text-[13px] text-gray-500">
            {tab === 'products' ? filtered.length : filteredAdditionals.length} itens
          </span>
        </div>
      )}

      {tab === 'products' && (
      <div className="overflow-hidden rounded-lg border border-line bg-white">
        <div className="overflow-x-auto">
        <table className="table-pro min-w-[720px]">
          <thead>
            <tr>
              <th>Produto</th>
              <th>Categoria</th>
              <th className="text-right">Preço</th>
              <th className="text-right">Preparo</th>
              <th>Situação</th>
              <th>Novidade</th>
              <th className="w-12"></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.id}>
                <td className="font-medium text-gray-900">{p.name}</td>
                <td className="text-gray-600">{p.category?.name}</td>
                <td className="num text-right">{brl(p.price)}</td>
                <td className="num text-right text-gray-600">{p.avgPrepMin} min</td>
                <td>
                  <AvailabilitySwitch
                    on={p.available}
                    disabled={toggleAvailable.isPending}
                    onToggle={() => toggleAvailable.mutate(p)}
                  />
                  <SoldOutBadge names={p.soldOutIngredients} />
                  {!!p.missingIngredients?.length && (
                    <span className="mt-1 block text-xs font-medium text-amber-700" title="Continua à venda, a cozinha recebe SEM ...">
                      Vende sem {p.missingIngredients.join(', ').toLowerCase()}
                    </span>
                  )}
                </td>
                <td>
                  <button
                    className={clsx(
                      'inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium transition-colors',
                      p.featured ? 'bg-amber-50 text-amber-800' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-700',
                    )}
                    disabled={toggleFeatured.isPending}
                    title={
                      p.featured
                        ? 'Tirar a novidade (volta pra ordem normal da categoria)'
                        : 'Marcar como novidade: aparece em primeiro na categoria dele até você tirar'
                    }
                    onClick={() => toggleFeatured.mutate(p)}
                  >
                    <Star size={13} className={p.featured ? 'fill-amber-500 text-amber-500' : ''} />
                    {p.featured ? 'Novidade' : 'Marcar'}
                  </button>
                </td>
                <td className="text-right">
                  <button className="btn-ghost btn-sm !px-2" title="Editar" onClick={() => setEditing(p)}><Pencil size={15} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      )}

      {tab === 'additionals' && (
      <div className="overflow-hidden rounded-lg border border-line bg-white">
        <div className="overflow-x-auto">
        <table className="table-pro min-w-[640px]">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Categoria</th>
              <th>Tipo</th>
              <th className="text-right">Preço</th>
              <th>Situação</th>
              <th className="w-12"></th>
            </tr>
          </thead>
          <tbody>
            {filteredAdditionals.map((a) => (
              <tr key={a.id}>
                <td className="font-medium text-gray-900">{a.name}</td>
                <td className="text-gray-600">{categoryName(a.categoryId)}</td>
                <td className="text-gray-600">{a.kind === 'BASE' ? 'Sabor' : 'Adicional'}</td>
                <td className="num text-right">{brl(a.price)}</td>
                <td>
                  <AvailabilitySwitch
                    on={a.active}
                    disabled={toggleAdditional.isPending}
                    onToggle={() => toggleAdditional.mutate(a)}
                  />
                  <SoldOutBadge names={a.soldOutIngredients} />
                </td>
                <td className="text-right">
                  <button className="btn-ghost btn-sm !px-2" title="Editar" onClick={() => setEditingAdditional(a)}><Pencil size={15} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      )}

      {(creating || editing) && (
        <ProductForm
          product={editing}
          categories={categories}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSaved={() => { refresh(); setCreating(false); setEditing(null); }}
        />
      )}

      {editingAdditional && (
        <AdditionalForm
          additional={editingAdditional === 'new' ? null : editingAdditional}
          categories={categories}
          onClose={() => setEditingAdditional(null)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['additionals'] });
            qc.invalidateQueries({ queryKey: ['ingredients'] });
            setEditingAdditional(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Excluir: o que nunca foi vendido é apagado; o que já saiu em pedido é arquivado (some
 * do painel e do cardápio, mas fica no histórico). O backend decide e devolve `archived`.
 */
function DeleteButton({ label, url, onDone, onError }: { label: string; url: string; onDone: () => void; onError: (msg: string) => void }) {
  const remove = useMutation({
    mutationFn: async () => (await api.delete<{ archived?: boolean }>(url)).data,
    onSuccess: onDone,
    onError: (e) => onError(apiError(e)),
  });
  return (
    <button
      className="btn-secondary text-red-600"
      disabled={remove.isPending}
      onClick={() => {
        if (confirm(`Excluir ${label}? Sai do painel e do cardápio. Pedidos antigos continuam com ele no histórico.`)) remove.mutate();
      }}
    >
      <Trash2 size={14} /> Excluir
    </button>
  );
}

function AdditionalForm({
  additional,
  categories,
  onClose,
  onSaved,
}: {
  additional: Additional | null;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: additional?.name ?? '',
    price: additional?.price ?? 0,
    categoryId: additional?.categoryId ?? categories[0]?.id ?? '',
    kind: additional?.kind ?? 'ADDON',
    active: additional?.active ?? true,
  });
  const [error, setError] = useState('');

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        price: Number(form.price),
        kind: form.kind,
        active: form.active,
        ...(form.categoryId ? { categoryId: form.categoryId } : {}),
      };
      if (additional) return api.patch(`/catalog/additionals/${additional.id}`, payload);
      return api.post('/catalog/additionals', payload);
    },
    onSuccess: onSaved,
    onError: (e) => setError(apiError(e)),
  });

  return (
    <Modal open onClose={onClose} title={additional ? 'Editar adicional' : 'Novo adicional'}>
      <div className="space-y-3">
        <div>
          <label className="label">Nome</label>
          <input className="input" placeholder="Ex.: Bombom Ouro Branco" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Preço (R$)</label>
            <input className="input" type="number" step="0.01" min="0" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label">Tipo</label>
            <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as 'ADDON' | 'BASE' })}>
              <option value="ADDON">Adicional</option>
              <option value="BASE">Sabor</option>
            </select>
          </div>
        </div>
        <div>
          <label className="label">Aparece em</label>
          <select className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            {!additional?.categoryId && additional && <option value="">Todas as categorias</option>}
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
          Disponível
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center justify-between gap-2 pt-2">
          {additional ? (
            <DeleteButton label={additional.name} url={`/catalog/additionals/${additional.id}`} onDone={onSaved} onError={setError} />
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={onClose}>Cancelar</button>
            <button className="btn-primary" disabled={save.isPending || !form.name.trim()} onClick={() => save.mutate()}>Salvar</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Fora do cardápio porque um insumo acabou, mesmo marcado como disponível. */
function SoldOutBadge({ names }: { names?: string[] }) {
  if (!names?.length) return null;
  return (
    <span className="mt-1 block text-xs font-medium text-red-600" title="Volta sozinho quando o insumo for marcado em estoque">
      Sem {names.join(', ')}
    </span>
  );
}

function ProductForm({
  product,
  categories,
  onClose,
  onSaved,
}: {
  product: Product | null;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: product?.name ?? '',
    price: product?.price ?? 0,
    categoryId: product?.categoryId ?? categories[0]?.id ?? '',
    avgPrepMin: product?.avgPrepMin ?? 10,
    description: product?.description ?? '',
    available: product?.available ?? true,
    isCustom: product?.isCustom ?? false,
    featured: product?.featured ?? false,
  });
  const [error, setError] = useState('');

  // Ingredientes: vêm dos insumos já ligados a este produto. `null` = o admin não mexeu,
  // então não mandamos nada (não apaga vínculo por engano).
  const { data: allIngredients = [], isSuccess: ingredientsLoaded } = useQuery({
    queryKey: ['ingredients'],
    queryFn: async () => (await api.get<Ingredient[]>('/catalog/ingredients')).data,
  });
  const [edited, setEdited] = useState<ProductIngredient[] | null>(null);
  const ingredients: ProductIngredient[] =
    edited ??
    (product
      ? allIngredients
          .filter((i) => i.productIds.includes(product.id) || i.optionalProductIds.includes(product.id))
          .map((i) => ({ name: i.name, optional: i.optionalProductIds.includes(product.id) }))
      : []);

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        ...form,
        price: Number(form.price),
        avgPrepMin: Number(form.avgPrepMin),
        ...(edited && !form.isCustom ? { ingredients: edited } : {}),
      };
      if (product) return api.patch(`/catalog/products/${product.id}`, payload);
      return api.post('/catalog/products', payload);
    },
    onSuccess: onSaved,
    onError: (e) => setError(apiError(e)),
  });

  return (
    <Modal open onClose={onClose} title={product ? 'Editar Produto' : 'Novo Produto'}>
      <div className="space-y-3">
        <div>
          <label className="label">Nome</label>
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Preço (R$)</label>
            <input className="input" type="number" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label">Preparo (min)</label>
            <input className="input" type="number" value={form.avgPrepMin} onChange={(e) => setForm({ ...form, avgPrepMin: Number(e.target.value) })} />
          </div>
        </div>
        <div>
          <label className="label">Categoria</label>
          <select className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Descrição</label>
          <textarea className="input" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
        {!form.isCustom && (
          <div className={ingredientsLoaded ? '' : 'pointer-events-none opacity-60'}>
            <ProductIngredientsField
              value={ingredients}
              onChange={setEdited}
              description={form.description}
              knownNames={allIngredients.map((i) => i.name)}
            />
          </div>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.available} onChange={(e) => setForm({ ...form, available: e.target.checked })} />
          Disponível
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.featured}
            onChange={(e) => setForm({ ...form, featured: e.target.checked })}
          />
          <span>
            Novidade no cardápio
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.isCustom}
            onChange={(e) => setForm({ ...form, isCustom: e.target.checked })}
          />
          <span>
            Produto montável (cliente escolhe a base)
          </span>
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center justify-between gap-2 pt-2">
          {product ? (
            <DeleteButton label={product.name} url={`/catalog/products/${product.id}`} onDone={onSaved} onError={setError} />
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={onClose}>Cancelar</button>
            <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Salvar</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Liga/desliga a venda direto da lista (mesma ação do antigo selo "Disponível/Esgotado"). */
function AvailabilitySwitch({ on, disabled, onToggle }: { on: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      title={on ? 'Marcar como esgotado' : 'Marcar como disponível'}
      className="group inline-flex items-center gap-2 text-[13px]"
    >
      <span
        className={clsx(
          'relative inline-flex h-[18px] w-8 shrink-0 rounded-full transition-colors',
          on ? 'bg-green-600' : 'bg-gray-300',
        )}
      >
        <span
          className={clsx(
            'absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-transform',
            on ? 'translate-x-[16px]' : 'translate-x-[2px]',
          )}
        />
      </span>
      <span className={on ? 'text-gray-800' : 'text-gray-500'}>{on ? 'À venda' : 'Esgotado'}</span>
    </button>
  );
}
