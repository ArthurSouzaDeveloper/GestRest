import { z } from 'zod';
import { PaymentMethod, Role, Station } from '@prisma/client';
import { stripHtmlTags } from '../../utils/sanitize';
import { isValidCpf, normalizeCpf } from '../../application/services/order.helpers';

// Identidade do cliente no site público (ver order.service.ts#openPublic) — valida o
// dígito verificador de verdade, não só o formato: um CPF com um dígito trocado na hora
// de digitar não pode virar silenciosamente a identidade de outra pessoa (ou uma conta
// nova de ninguém) sem ninguém notar o erro de digitação.
const cpfField = z
  .string()
  .min(11)
  .max(14)
  .refine((v) => isValidCpf(normalizeCpf(v)), 'CPF inválido');

// No pedido do site o CPF é opcional (pedido do cliente/dono: tem cliente que não quer
// informar). Vazio/só espaços/pontuação vira "sem CPF"; se vier preenchido, tem que ser válido.
const optionalCpfField = z.preprocess(
  (v) => (typeof v === 'string' && normalizeCpf(v) === '' ? undefined : v),
  cpfField.optional(),
);

// Applies to every password being SET (create/update/reset) — not to the login payload,
// which just needs to accept whatever was set under this rule at the time. 72 is bcrypt's
// own input cap (longer input is silently truncated, so allowing more gives a false sense
// of extra strength). Letter + number is a floor, not full complexity — this is an internal
// staff POS, not a public consumer app, so we don't force symbols and frustrate cashiers.
const strongPassword = z
  .string()
  .min(8, 'A senha precisa ter pelo menos 8 caracteres')
  .max(72, 'A senha pode ter no máximo 72 caracteres')
  .regex(/[a-zA-Z]/, 'A senha precisa ter pelo menos uma letra')
  .regex(/[0-9]/, 'A senha precisa ter pelo menos um número');

/**
 * Texto livre (nome, descrição, observação) que fica salvo e pode reaparecer em outras
 * telas/exports — remove qualquer coisa com cara de tag HTML antes de gravar (defesa em
 * profundidade, achado da auditoria QA — ver stripHtmlTags em utils/sanitize.ts).
 */
function text(schema: z.ZodString) {
  return schema.transform(stripHtmlTags);
}

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(72),
});

export const createRestaurantSchema = z.object({
  name: text(z.string().min(2)),
  slug: z.string().min(2).optional(),
  adminName: text(z.string().min(2)),
  adminEmail: z.string().email(),
  adminPassword: strongPassword,
  tablesCount: z.number().int().positive().max(100).optional(),
});

export const createUserSchema = z.object({
  name: text(z.string().min(2)),
  email: z.string().email(),
  password: strongPassword,
  role: z.nativeEnum(Role),
});

export const updateUserSchema = z.object({
  name: text(z.string().min(2)).optional(),
  role: z.nativeEnum(Role).optional(),
  active: z.boolean().optional(),
  password: strongPassword.optional(),
});

export const categorySchema = z.object({
  name: text(z.string().min(2)),
  station: z.nativeEnum(Station),
  sortOrder: z.number().int().optional(),
});

// `.strict()` on update schemas rejects unknown keys (e.g. a caller trying to smuggle
// `restaurantId` to hijack a record into another tenant) instead of silently stripping
// them — a rejection shows up as a validation_error log line, a silent strip would not.
export const categoryUpdateSchema = z
  .object({
    name: text(z.string().min(2)).optional(),
    station: z.nativeEnum(Station).optional(),
    sortOrder: z.number().int().optional(),
  })
  .strict();

// Ingredientes do produto: por nome (o insumo é criado se ainda não existe). `optional`:
// "dá pra tirar" (em falta, o produto continua à venda, sem ele). Sem `optional`: some do cardápio.
const productIngredients = z
  .array(z.object({ name: text(z.string().min(2).max(60)), optional: z.boolean().optional() }))
  .max(60);

export const productSchema = z.object({
  name: text(z.string().min(2)),
  description: text(z.string()).optional(),
  price: z.number().nonnegative(),
  categoryId: z.string().uuid(),
  avgPrepMin: z.number().int().positive().optional(),
  imageUrl: z.string().optional(),
  available: z.boolean().optional(),
  isCustom: z.boolean().optional(),
  featured: z.boolean().optional(),
  // Custo direto por unidade vendida, usado pra margem quando o produto não tem ficha
  // técnica. null limpa o custo.
  cost: z.number().nonnegative().nullable().optional(),
  ingredients: productIngredients.optional(),
});

export const productUpdateSchema = z
  .object({
    name: text(z.string().min(2)).optional(),
    description: text(z.string()).optional(),
    price: z.number().nonnegative().optional(),
    categoryId: z.string().uuid().optional(),
    avgPrepMin: z.number().int().positive().optional(),
    imageUrl: z.string().optional(),
    available: z.boolean().optional(),
    isCustom: z.boolean().optional(),
    featured: z.boolean().optional(),
    ingredients: productIngredients.optional(),
  })
  .strict();

export const additionalSchema = z.object({
  name: text(z.string().min(1)),
  price: z.number().nonnegative(),
  categoryId: z.string().uuid().optional(),
  active: z.boolean().optional(),
  kind: z.enum(['ADDON', 'BASE']).optional(),
});

export const additionalUpdateSchema = z
  .object({
    name: text(z.string().min(1)).optional(),
    price: z.number().nonnegative().optional(),
    categoryId: z.string().uuid().optional(),
    active: z.boolean().optional(),
    kind: z.enum(['ADDON', 'BASE']).optional(),
  })
  .strict();

// Insumo (ex.: Laranja) ligado a produtos/adicionais — ver ingredientService.
const idList = z.array(z.string().uuid()).max(1000);
export const ingredientSchema = z
  .object({
    name: text(z.string().min(2).max(60)),
    inStock: z.boolean().optional(),
    productIds: idList.optional(),
    optionalProductIds: idList.optional(),
    additionalIds: idList.optional(),
  })
  .strict();
export const ingredientUpdateSchema = ingredientSchema.partial().strict();

// ── Estoque ──

/** Cadastro do insumo no estoque: unidade, mínimo pro alerta e custo. Não mexe no saldo. */
export const stockSettingsSchema = z
  .object({
    unit: text(z.string().min(1).max(12)).optional(),
    minQuantity: z.number().nonnegative().nullable().optional(),
    cost: z.number().nonnegative().nullable().optional(),
  })
  .strict();

/**
 * Movimentação de estoque. `quantity` é sempre positiva — o sinal vem do tipo (ver
 * StockMovementType); em ADJUSTMENT é a quantidade contada no inventário.
 */
export const stockMovementSchema = z
  .object({
    ingredientId: z.string().uuid(),
    type: z.enum(['PURCHASE', 'CONSUMPTION', 'LOSS', 'RETURN', 'ADJUSTMENT']),
    quantity: z.number().nonnegative(),
    unitCost: z.number().nonnegative().optional(),
    note: text(z.string().max(200)).optional(),
  })
  .strict();

// ── Compras, fornecedores e despesas ──

export const supplierSchema = z.object({
  name: text(z.string().min(2)),
  phone: text(z.string().max(30)).optional(),
  email: text(z.string().max(120)).optional(),
  note: text(z.string().max(300)).optional(),
});

export const supplierUpdateSchema = supplierSchema
  .partial()
  .extend({ active: z.boolean().optional() })
  .strict();

export const purchaseSchema = z.object({
  supplierId: z.string().uuid().optional(),
  expectedAt: z.coerce.date().optional(),
  note: text(z.string().max(300)).optional(),
  status: z.enum(['DRAFT', 'ORDERED']).optional(),
  items: z
    .array(
      z.object({
        ingredientId: z.string().uuid(),
        quantity: z.number().positive(),
        unitCost: z.number().nonnegative(),
      }),
    )
    .min(1)
    .max(100),
});

export const purchaseStatusSchema = z.object({ status: z.enum(['DRAFT', 'ORDERED', 'CANCELLED']) }).strict();

/**
 * Conferência de recebimento. `received` é o que de fato chegou, por insumo; insumo
 * ausente da lista significa "chegou o que foi pedido".
 */
export const purchaseReceiveSchema = z
  .object({
    received: z.record(z.string().uuid(), z.number().nonnegative()).optional(),
    note: text(z.string().max(300)).optional(),
    createExpense: z.boolean().optional(),
    paid: z.boolean().optional(),
  })
  .strict();

const expenseCategory = z.enum([
  'INGREDIENTS',
  'PAYROLL',
  'RENT',
  'UTILITIES',
  'TAXES',
  'FEES',
  'MAINTENANCE',
  'MARKETING',
  'OTHER',
]);

export const expenseSchema = z.object({
  category: expenseCategory,
  description: text(z.string().min(2).max(200)),
  amount: z.number().positive(),
  dueDate: z.coerce.date().optional(),
  paidAt: z.coerce.date().nullable().optional(),
  supplierId: z.string().uuid().optional(),
});

export const expenseUpdateSchema = expenseSchema
  .partial()
  .extend({
    dueDate: z.coerce.date().nullable().optional(),
    supplierId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const expensePaidSchema = z.object({ paid: z.boolean() }).strict();

/** Liga/desliga a baixa automática de estoque na venda. */
export const stockAutoConsumeSchema = z.object({ stockAutoConsume: z.boolean() }).strict();

/** Ficha técnica completa de um produto: substitui as linhas que existirem. */
export const recipeSchema = z.object({
  lines: z
    .array(
      z.object({
        ingredientId: z.string().uuid(),
        quantity: z.number().positive(),
      }),
    )
    .max(50),
});

export const deliveryZoneSchema = z.object({
  name: text(z.string().min(2)),
  fee: z.number().nonnegative(),
  active: z.boolean().optional(),
});

export const deliveryZoneUpdateSchema = z
  .object({
    name: text(z.string().min(2)).optional(),
    fee: z.number().nonnegative().optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const deliveryDistanceBandSchema = z.object({
  maxDistanceKm: z.number().positive().max(999),
  fee: z.number().nonnegative(),
  active: z.boolean().optional(),
});

export const deliveryDistanceBandUpdateSchema = z
  .object({
    maxDistanceKm: z.number().positive().max(999).optional(),
    fee: z.number().nonnegative().optional(),
    active: z.boolean().optional(),
  })
  .strict();

// A checagem "precisa ter origem pra ativar DISTANCE_BANDS" não dá pra fazer aqui: o PATCH
// que só liga o modo normalmente não reenvia lat/lng (já estão salvos), então só o service
// (que consulta o banco) sabe se a origem já existe — ver deliveryPricingSettingsService.update.
export const deliveryPricingSettingsSchema = z
  .object({
    mode: z.enum(['ZONE', 'DISTANCE_BANDS']),
    originAddress: text(z.string().min(2).max(200)).optional(),
    originLat: z.number().min(-90).max(90).optional(),
    originLng: z.number().min(-180).max(180).optional(),
  })
  .strict();

// Mesma lógica do frete por distância acima: ligar o modo MANUAL é separado de preencher os
// minutos, então o "precisa ter os dois tempos" só é checado no service (etaSettingsService.update),
// que sabe o que já está salvo.
export const autoAcceptSchema = z.object({ enabled: z.boolean() }).strict();

// Pausar/retomar pedidos online pelo painel — motivo opcional, aparece pro cliente no site.
export const onlineOrdersPauseSchema = z
  .object({
    // `paused` mexe em entrega e retirada juntas; `delivery`/`pickup` em um tipo só.
    paused: z.boolean().optional(),
    delivery: z.boolean().optional(),
    pickup: z.boolean().optional(),
    reason: z.string().max(200).nullable().optional(),
    // Pausa automática todo dia às 23:20 (só volta clicando em Retomar).
    autoPauseAfterClose: z.boolean().optional(),
  })
  .strict()
  .refine(
    (d) => d.paused !== undefined || d.delivery !== undefined || d.pickup !== undefined || d.autoPauseAfterClose !== undefined,
    'Nada para alterar',
  );

// null desliga; 1–120 minutos parado em "Pronto" antes de fechar sozinho uma retirada.
export const autoDeliverPickupSchema = z.object({ minutes: z.number().int().min(1).max(120).nullable() }).strict();

// null desliga; 0–120 minutos de margem depois do horário previsto antes de concluir sozinho.
export const autoCompleteSchema = z.object({ marginMinutes: z.number().int().min(0).max(120).nullable() }).strict();

export const printerSettingsSchema = z
  .object({
    printerHost: z.string().min(1).max(255),
    printerPort: z.number().int().min(1).max(65535).optional(),
  })
  .strict();

export const etaSettingsSchema = z
  .object({
    mode: z.enum(['AUTO', 'MANUAL']),
    pickupMinutes: z.number().int().min(1).max(240).optional(),
    deliveryMinutes: z.number().int().min(1).max(240).optional(),
  })
  .strict();

export const brandingColorSchema = z
  .object({
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use o formato #RRGGBB'),
  })
  .strict();

export const tableSchema = z.object({
  number: z.number().int().positive(),
  seats: z.number().int().positive().optional(),
});

export const openOrderSchema = z.object({
  tableId: z.string().uuid(),
  customerName: text(z.string()).optional(),
  peopleCount: z.number().int().positive().optional(),
  notes: text(z.string()).optional(),
});

export const addItemsSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().positive(),
        notes: text(z.string()).optional(),
        additionalIds: z.array(z.string().uuid()).optional(),
        // "Monte o Seu" de sucos com mais de 1 fruta — ids das combinações fruta+base
        // escolhidas (productId acima é só um fallback informativo; o preço/estação
        // reais são recalculados no backend a partir desta lista, nunca confiados do
        // cliente). Ausente = item comum de 1 produto só, comportamento inalterado.
        comboProductIds: z.array(z.string().uuid()).min(2).max(4).optional(),
      }),
    )
    .min(1),
});

export const updateOrderSchema = z.object({
  discount: z.number().nonnegative().optional(),
  serviceRate: z.number().min(0).max(100).optional(),
  notes: text(z.string()).optional(),
  version: z.number().int().optional(),
});

export const updateItemSchema = z.object({
  quantity: z.number().int().positive().optional(),
  notes: text(z.string()).optional(),
});

export const paymentSchema = z.object({
  payments: z
    .array(
      z.object({
        method: z.nativeEnum(PaymentMethod),
        amount: z.number().positive(),
        cashReceived: z.number().positive().optional(),
      }),
    )
    .min(1),
});

// Site público de pedidos (delivery/retirada) — pagamento é sempre cobrado na
// entrega/retirada (sem gateway), por isso não inclui MEAL_VOUCHER (só faz sentido
// presencial num sistema à parte) e nunca aceita 'PAID'/valor de pagamento.
export const publicOrderSchema = z
  .object({
    orderType: z.enum(['DELIVERY', 'PICKUP']),
    customerName: text(z.string().min(2).max(80)),
    customerPhone: z.string().min(8).max(20),
    customerCpf: optionalCpfField,
    deliveryZoneId: z.string().uuid().optional(),
    // Modo por distância: coordenadas do endereço escolhido no autocomplete (ver
    // AddressAutocomplete) — o back nunca confia num valor de frete vindo do cliente,
    // sempre recalcula a distância/faixa de novo a partir daqui em openPublic().
    deliveryLat: z.number().min(-90).max(90).optional(),
    deliveryLng: z.number().min(-180).max(180).optional(),
    deliveryStreet: text(z.string().min(2).max(200)).optional(),
    deliveryNumber: text(z.string().min(1).max(20)).optional(),
    deliveryCep: z.string().max(12).optional(),
    deliveryComplement: text(z.string().max(200)).optional(),
    // Sem PIX (tirado do site público a pedido do cliente/dono) — continua existindo pro
    // caixa interno (Cashier.tsx), que tem o próprio schema de pagamento presencial.
    declaredPaymentMethod: z.enum(['CASH', 'CREDIT', 'DEBIT']),
    changeFor: z.number().positive().optional(),
    notes: text(z.string().max(300)).optional(),
    // Honeypot: campo invisível pro cliente real; bot que preenche todo input do form cai
    // aqui. Nome propositalmente sem relação com nenhum campo comum (nome/email/telefone/
    // endereço/site) pra não colidir com autofill do navegador e barrar cliente de verdade.
    gr_hp: z.string().max(0).optional(),
    items: z
      .array(
        z.object({
          productId: z.string().uuid(),
          quantity: z.number().int().positive().max(20),
          notes: text(z.string().max(200)).optional(),
          additionalIds: z.array(z.string().uuid()).optional(),
          comboProductIds: z.array(z.string().uuid()).min(2).max(4).optional(),
        }),
      )
      .min(1)
      .max(40),
  })
  .strict()
  .refine(
    (d) =>
      d.orderType !== 'DELIVERY' ||
      (d.deliveryZoneId && d.deliveryStreet && d.deliveryNumber) ||
      (d.deliveryLat !== undefined && d.deliveryLng !== undefined && d.deliveryStreet && d.deliveryNumber),
    {
      message: 'Endereço, número e bairro (ou localização) são obrigatórios para entrega',
      path: ['deliveryZoneId'],
    },
  );

// Login do site público (nome+CPF) pra reencontrar pedidos depois de fechar o site —
// mesmas regras do publicOrderSchema, já que é o mesmo par de campos de identidade.
export const customerLoginSchema = z
  .object({
    name: text(z.string().min(2).max(80)),
    cpf: cpfField,
  })
  .strict();

// ── Senha do Financeiro (ver financeLock.service.ts) ──
export const financeUnlockSchema = z.object({ password: z.string().min(1).max(200) });
export const financePasswordSchema = z.object({
  newPassword: z.string().min(1).max(200),
  currentPassword: z.string().max(200).optional(),
  loginPassword: z.string().max(200).optional(),
});
