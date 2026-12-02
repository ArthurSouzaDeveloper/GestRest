import { AdditionalKind, Prisma, Station } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { ConflictError, NotFoundError } from '../../utils/errors';

// Prisma's Decimal serializes to a string over JSON. Left unconverted, arithmetic like
// `product.price + additionalsTotal` on the client silently does string concatenation
// instead of addition (e.g. "16" + 0 => "160").
function serializeProduct<T extends { price: Prisma.Decimal | number; cost?: Prisma.Decimal | number | null }>(
  p: T,
) {
  // `cost` é Decimal no banco e viraria string no JSON (quebrando conta na tela), então
  // vira número aqui junto do preço. Produto sem custo cadastrado continua null.
  return withSoldOutIngredients({
    ...p,
    price: Number(p.price),
    ...(p.cost !== undefined ? { cost: p.cost !== null ? Number(p.cost) : null } : {}),
  });
}
function serializeAdditional<T extends { price: Prisma.Decimal | number }>(a: T) {
  return withSoldOutIngredients({ ...a, price: Number(a.price) });
}

// Insumos em falta (ex.: Laranja acabou) tornam o produto/adicional indisponível sem
// mexer no `available`/`active` próprio dele — assim, quando o insumo volta, só volta o
// que não estava esgotado por conta própria. A lista só traz os insumos EM FALTA (ver
// SOLD_OUT_INGREDIENTS) e vira `soldOutIngredients: string[]` pra tela mostrar o motivo.
export const SOLD_OUT_INGREDIENTS = {
  where: { inStock: false },
  select: { name: true },
  orderBy: { name: 'asc' },
} satisfies Prisma.Product$ingredientsArgs;
/** Filtro Prisma: nenhum insumo ligado está em falta. */
export const ALL_INGREDIENTS_IN_STOCK = { none: { inStock: false } } satisfies Prisma.IngredientListRelationFilter;

// Insumos "dá pra tirar" em falta (ex.: Milho no Especial da Casa) não tiram o produto do
// cardápio: viram `missingIngredients` pra tela avisar "Sem milho hoje".
function withSoldOutIngredients<T extends object>(item: T) {
  const { ingredients, optionalIngredients, ...rest } = item as T & {
    ingredients?: { name: string }[];
    optionalIngredients?: { name: string }[];
  };
  const out: typeof rest & { soldOutIngredients: string[]; missingIngredients?: string[] } = {
    ...rest,
    soldOutIngredients: (ingredients ?? []).map((i) => i.name),
  };
  if (optionalIngredients) out.missingIngredients = optionalIngredients.map((i) => i.name);
  return out;
}
function serializeDeliveryZone<T extends { fee: Prisma.Decimal | number }>(z: T) {
  return { ...z, fee: Number(z.fee) };
}

export const categoryService = {
  list(tenantId: string) {
    return prisma.category.findMany({
      where: { restaurantId: tenantId },
      orderBy: { sortOrder: 'asc' },
    });
  },
  create(tenantId: string, data: { name: string; station: Station; sortOrder?: number }) {
    return prisma.category.create({ data: { ...data, restaurantId: tenantId } });
  },
  async update(
    tenantId: string,
    id: string,
    data: Partial<{ name: string; station: Station; sortOrder: number }>,
  ) {
    await categoryService.ensure(tenantId, id);
    return prisma.category.update({ where: { id }, data });
  },
  async remove(tenantId: string, id: string) {
    await categoryService.ensure(tenantId, id);
    // Categoria com produtos/adicionais ainda vinculados não pode ser apagada — evita a
    // cascata que sumia com itens de pedidos já pagos (banco recusa com Restrict, mas
    // checar antes dá uma mensagem clara em vez do erro cru de constraint).
    const [productCount, additionalCount] = await Promise.all([
      prisma.product.count({ where: { categoryId: id } }),
      prisma.additional.count({ where: { categoryId: id } }),
    ]);
    if (productCount > 0 || additionalCount > 0) {
      throw new ConflictError(
        'Esta categoria ainda tem produtos ou adicionais cadastrados. Remova ou mova-os antes de apagar a categoria.',
      );
    }
    return prisma.category.delete({ where: { id } });
  },
  async ensure(tenantId: string, id: string) {
    const c = await prisma.category.findFirst({ where: { id, restaurantId: tenantId } });
    if (!c) throw new NotFoundError('Categoria');
    return c;
  },
};

export type ProductIngredientInput = { name: string; optional?: boolean };

/**
 * Liga o produto aos insumos pelo NOME: acha o insumo do restaurante (sem diferenciar
 * maiúsculas) ou cria um novo em estoque. Repetido na lista vale o mais seguro (essencial).
 * Só mexe nos vínculos do produto; nunca no estoque de insumo que já existe.
 */
async function ingredientLinksByName(tenantId: string, list: ProductIngredientInput[]) {
  const byKey = new Map<string, { name: string; optional: boolean }>();
  for (const item of list) {
    const name = item.name.trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase('pt-BR');
    const optional = !!item.optional;
    const prev = byKey.get(key);
    byKey.set(key, { name: prev?.name ?? name, optional: prev ? prev.optional && optional : optional });
  }
  const essential: { id: string }[] = [];
  const optional: { id: string }[] = [];
  for (const { name, optional: opt } of byKey.values()) {
    let row = await prisma.ingredient.findFirst({
      where: { restaurantId: tenantId, name: { equals: name, mode: 'insensitive' } },
    });
    if (!row) row = await prisma.ingredient.create({ data: { restaurantId: tenantId, name } });
    (opt ? optional : essential).push({ id: row.id });
  }
  return { essential, optional };
}

export const productService = {
  async list(
    tenantId: string,
    params: { search?: string; categoryId?: string; onlyAvailable?: boolean } = {},
  ) {
    const where: Prisma.ProductWhereInput = { restaurantId: tenantId, deletedAt: null };
    if (params.search) where.name = { contains: params.search, mode: 'insensitive' };
    if (params.categoryId) where.categoryId = params.categoryId;
    if (params.onlyAvailable) {
      where.available = true;
      where.ingredients = ALL_INGREDIENTS_IN_STOCK;
    }
    const products = await prisma.product.findMany({
      where,
      include: { category: true, ingredients: SOLD_OUT_INGREDIENTS, optionalIngredients: SOLD_OUT_INGREDIENTS },
      // Dentro de cada categoria: destaques do dono primeiro (na ordem em que foram
      // marcados), depois os montáveis ("Monte o Seu") e o resto alfabético.
      orderBy: [{ featured: 'desc' }, { featuredAt: 'asc' }, { isCustom: 'desc' }, { name: 'asc' }],
    });
    return products.map(serializeProduct);
  },
  async get(tenantId: string, id: string) {
    const p = await prisma.product.findFirst({
      where: { id, restaurantId: tenantId, deletedAt: null },
      include: { category: true, ingredients: SOLD_OUT_INGREDIENTS, optionalIngredients: SOLD_OUT_INGREDIENTS },
    });
    if (!p) throw new NotFoundError('Produto');
    return serializeProduct(p);
  },
  async create(
    tenantId: string,
    data: {
      name: string;
      description?: string;
      price: number;
      categoryId: string;
      avgPrepMin?: number;
      imageUrl?: string;
      available?: boolean;
      isCustom?: boolean;
      featured?: boolean;
      cost?: number | null;
      ingredients?: ProductIngredientInput[];
    },
  ) {
    // Garante que a categoria pertence ao mesmo restaurante.
    await categoryService.ensure(tenantId, data.categoryId);
    const { ingredients, ...fields } = data;
    const links = ingredients?.length ? await ingredientLinksByName(tenantId, ingredients) : null;
    const p = await prisma.product.create({
      data: {
        ...fields,
        ...(fields.featured ? { featuredAt: new Date() } : {}),
        restaurantId: tenantId,
        ...(links && {
          ingredients: { connect: links.essential },
          optionalIngredients: { connect: links.optional },
        }),
      },
    });
    return serializeProduct(p);
  },
  async update(
    tenantId: string,
    id: string,
    data: Partial<{
      name: string;
      description: string;
      price: number;
      categoryId: string;
      avgPrepMin: number;
      imageUrl: string;
      available: boolean;
      isCustom: boolean;
      featured: boolean;
      cost: number | null;
      ingredients: ProductIngredientInput[];
    }>,
  ) {
    const current = await productService.get(tenantId, id);
    // Reassigning to a category must stay inside the same tenant, same as on create.
    if (data.categoryId) await categoryService.ensure(tenantId, data.categoryId);
    const { ingredients, ...fields } = data;
    // `ingredients` ausente = não mexe nos vínculos; lista (mesmo vazia) substitui todos.
    const links = ingredients ? await ingredientLinksByName(tenantId, ingredients) : null;
    // Só carimba a data quando o destaque é LIGADO agora: regravar o produto por outro
    // motivo (preço, descrição) não pode jogá-lo pra frente dos outros destaques.
    const featuredAt =
      fields.featured === undefined || fields.featured === current.featured
        ? {}
        : { featuredAt: fields.featured ? new Date() : null };
    const p = await prisma.product.update({
      where: { id },
      data: {
        ...fields,
        ...featuredAt,
        ...(links && {
          ingredients: { set: links.essential },
          optionalIngredients: { set: links.optional },
        }),
      },
    });
    return serializeProduct(p);
  },
  async remove(tenantId: string, id: string) {
    await productService.get(tenantId, id);
    // Produto já usado em algum pedido não pode ser apagado de verdade — isso levaria o
    // item do pedido (mesmo de venda já paga) junto. Nesse caso ele é arquivado: some do
    // painel e do cardápio (deletedAt + indisponível), solta os insumos e o histórico fica.
    const orderItemCount = await prisma.orderItem.count({ where: { productId: id } });
    if (orderItemCount > 0) {
      await prisma.product.update({
        where: { id },
        data: { deletedAt: new Date(), available: false, ingredients: { set: [] }, optionalIngredients: { set: [] } },
      });
      return { archived: true };
    }
    await prisma.product.delete({ where: { id } });
    return { archived: false };
  },
};

export const additionalService = {
  async list(tenantId: string, params: { categoryId?: string; onlyActive?: boolean } = {}) {
    const where: Prisma.AdditionalWhereInput = { restaurantId: tenantId, deletedAt: null };
    if (params.categoryId) where.categoryId = params.categoryId;
    if (params.onlyActive) {
      where.active = true;
      where.ingredients = ALL_INGREDIENTS_IN_STOCK;
    }
    const additionals = await prisma.additional.findMany({
      where,
      include: { ingredients: SOLD_OUT_INGREDIENTS },
      orderBy: { name: 'asc' },
    });
    return additionals.map(serializeAdditional);
  },
  async create(
    tenantId: string,
    data: { name: string; price: number; categoryId?: string; active?: boolean; kind?: AdditionalKind },
  ) {
    // Same guard as productService.create — without it, a category from another
    // tenant could be linked here (data-integrity leak across restaurants).
    if (data.categoryId) await categoryService.ensure(tenantId, data.categoryId);
    const a = await prisma.additional.create({ data: { ...data, restaurantId: tenantId } });
    return serializeAdditional(a);
  },
  async update(
    tenantId: string,
    id: string,
    data: Partial<{ name: string; price: number; categoryId: string; active: boolean; kind: AdditionalKind }>,
  ) {
    const a = await prisma.additional.findFirst({ where: { id, restaurantId: tenantId, deletedAt: null } });
    if (!a) throw new NotFoundError('Adicional');
    if (data.categoryId) await categoryService.ensure(tenantId, data.categoryId);
    const updated = await prisma.additional.update({ where: { id }, data });
    return serializeAdditional(updated);
  },
  async remove(tenantId: string, id: string) {
    const a = await prisma.additional.findFirst({ where: { id, restaurantId: tenantId, deletedAt: null } });
    if (!a) throw new NotFoundError('Adicional');
    // Mesmo raciocínio do productService.remove() acima: adicional já usado em algum
    // pedido é arquivado (some do painel e do cardápio) em vez de apagado.
    const orderItemAdditionalCount = await prisma.orderItemAdditional.count({
      where: { additionalId: id },
    });
    if (orderItemAdditionalCount > 0) {
      await prisma.additional.update({
        where: { id },
        data: { deletedAt: new Date(), active: false, ingredients: { set: [] } },
      });
      return { archived: true };
    }
    await prisma.additional.delete({ where: { id } });
    return { archived: false };
  },
};

// Insumos (ex.: Laranja) ligados a vários produtos/adicionais. Um toque em "Em falta"
// tira do cardápio tudo que leva o insumo; outro toque devolve. Ver model Ingredient.
type IngredientInput = {
  name: string;
  inStock?: boolean;
  /** Essenciais: em falta, o produto sai do cardápio. */
  productIds?: string[];
  /** "Dá pra tirar": em falta, o produto continua, só que sem o insumo. */
  optionalProductIds?: string[];
  additionalIds?: string[];
};

/** Produto marcado nas duas listas fica só como essencial (o mais seguro). */
function splitProductLinks(data: Partial<IngredientInput>) {
  const essential = data.productIds ? [...new Set(data.productIds)] : undefined;
  const optional = data.optionalProductIds
    ? [...new Set(data.optionalProductIds)].filter((id) => !(essential ?? []).includes(id))
    : undefined;
  return { essential, optional };
}

async function assertOwnedLinks(tenantId: string, productIds?: string[], additionalIds?: string[]) {
  if (productIds?.length) {
    const ids = [...new Set(productIds)];
    const n = await prisma.product.count({ where: { id: { in: ids }, restaurantId: tenantId } });
    if (n !== ids.length) throw new NotFoundError('Produto');
  }
  if (additionalIds?.length) {
    const ids = [...new Set(additionalIds)];
    const n = await prisma.additional.count({ where: { id: { in: ids }, restaurantId: tenantId } });
    if (n !== ids.length) throw new NotFoundError('Adicional');
  }
}

function serializeIngredient(i: {
  id: string;
  name: string;
  inStock: boolean;
  products: { id: string }[];
  optionalProducts: { id: string }[];
  additionals: { id: string }[];
}) {
  return {
    id: i.id,
    name: i.name,
    inStock: i.inStock,
    productIds: i.products.map((p) => p.id),
    optionalProductIds: i.optionalProducts.map((p) => p.id),
    additionalIds: i.additionals.map((a) => a.id),
  };
}
const INGREDIENT_LINKS = {
  products: { select: { id: true } },
  optionalProducts: { select: { id: true } },
  additionals: { select: { id: true } },
} as const;

export const ingredientService = {
  async list(tenantId: string) {
    const rows = await prisma.ingredient.findMany({
      where: { restaurantId: tenantId },
      include: INGREDIENT_LINKS,
      orderBy: { name: 'asc' },
    });
    return rows.map(serializeIngredient);
  },
  async create(tenantId: string, data: IngredientInput) {
    const { essential, optional } = splitProductLinks(data);
    await assertOwnedLinks(tenantId, [...(essential ?? []), ...(optional ?? [])], data.additionalIds);
    const exists = await prisma.ingredient.findFirst({
      where: { restaurantId: tenantId, name: { equals: data.name, mode: 'insensitive' } },
    });
    if (exists) throw new ConflictError(`Já existe um insumo chamado "${exists.name}".`);
    const row = await prisma.ingredient.create({
      data: {
        name: data.name,
        inStock: data.inStock ?? true,
        restaurantId: tenantId,
        products: { connect: (essential ?? []).map((id) => ({ id })) },
        optionalProducts: { connect: (optional ?? []).map((id) => ({ id })) },
        additionals: { connect: (data.additionalIds ?? []).map((id) => ({ id })) },
      },
      include: INGREDIENT_LINKS,
    });
    return serializeIngredient(row);
  },
  async update(tenantId: string, id: string, data: Partial<IngredientInput>) {
    await ingredientService.ensure(tenantId, id);
    const { essential, optional } = splitProductLinks(data);
    await assertOwnedLinks(tenantId, [...(essential ?? []), ...(optional ?? [])], data.additionalIds);
    if (data.name) {
      const clash = await prisma.ingredient.findFirst({
        where: { restaurantId: tenantId, name: { equals: data.name, mode: 'insensitive' }, NOT: { id } },
      });
      if (clash) throw new ConflictError(`Já existe um insumo chamado "${clash.name}".`);
    }
    const row = await prisma.ingredient.update({
      where: { id },
      data: {
        name: data.name,
        inStock: data.inStock,
        products: essential ? { set: essential.map((pid) => ({ id: pid })) } : undefined,
        optionalProducts: optional ? { set: optional.map((pid) => ({ id: pid })) } : undefined,
        additionals: data.additionalIds ? { set: data.additionalIds.map((aid) => ({ id: aid })) } : undefined,
      },
      include: INGREDIENT_LINKS,
    });
    return serializeIngredient(row);
  },
  async remove(tenantId: string, id: string) {
    await ingredientService.ensure(tenantId, id);
    // Só desliga os vínculos (tabelas de junção em cascata); produtos/adicionais ficam.
    return prisma.ingredient.delete({ where: { id } });
  },
  async ensure(tenantId: string, id: string) {
    const i = await prisma.ingredient.findFirst({ where: { id, restaurantId: tenantId } });
    if (!i) throw new NotFoundError('Insumo');
    return i;
  },
};

// Bairros + taxa de entrega, usados pelo site público de pedidos (delivery) pra calcular
// o frete conforme o bairro escolhido pelo cliente.
export const deliveryZoneService = {
  async list(tenantId: string, params: { onlyActive?: boolean } = {}) {
    const where: Prisma.DeliveryZoneWhereInput = { restaurantId: tenantId };
    if (params.onlyActive) where.active = true;
    const zones = await prisma.deliveryZone.findMany({ where, orderBy: { name: 'asc' } });
    return zones.map(serializeDeliveryZone);
  },
  async create(tenantId: string, data: { name: string; fee: number; active?: boolean }) {
    const z = await prisma.deliveryZone.create({ data: { ...data, restaurantId: tenantId } });
    return serializeDeliveryZone(z);
  },
  async update(
    tenantId: string,
    id: string,
    data: Partial<{ name: string; fee: number; active: boolean }>,
  ) {
    await deliveryZoneService.ensure(tenantId, id);
    const z = await prisma.deliveryZone.update({ where: { id }, data });
    return serializeDeliveryZone(z);
  },
  async remove(tenantId: string, id: string) {
    await deliveryZoneService.ensure(tenantId, id);
    return prisma.deliveryZone.delete({ where: { id } });
  },
  async ensure(tenantId: string, id: string) {
    const z = await prisma.deliveryZone.findFirst({ where: { id, restaurantId: tenantId } });
    if (!z) throw new NotFoundError('Bairro');
    return z;
  },
};
