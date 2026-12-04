import { Router } from 'express';
import { ExpenseCategory, PurchaseStatus, Role } from '@prisma/client';
import { asyncHandler } from '../../utils/http';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import { requireFinanceUnlock } from '../middlewares/financeLock.middleware';
import { purchaseService, supplierService } from '../../application/services/purchase.service';
import { expenseService } from '../../application/services/expense.service';
import {
  expensePaidSchema,
  expenseSchema,
  expenseUpdateSchema,
  purchaseReceiveSchema,
  purchaseSchema,
  purchaseStatusSchema,
  supplierSchema,
  supplierUpdateSchema,
} from '../validators/schemas';
import { ctx } from './context';

/**
 * Compras, fornecedores e despesas. ADMIN e MANAGER: é a mesma régua do resto do cadastro
 * e dos relatórios, e quem toca compra num restaurante pequeno é quem administra.
 * Despesa é dinheiro saindo, então quem pode lançar é quem já vê o faturamento.
 */
const router = Router();
router.use(authenticate, authorize(Role.ADMIN, Role.MANAGER));

const tid = (req: Parameters<typeof ctx>[0]) => ctx(req).tenantId;

function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function parseEndDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999` : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

// ── Fornecedores ──
router.get(
  '/suppliers',
  asyncHandler(async (req, res) =>
    res.json(await supplierService.list(tid(req), { includeInactive: req.query.all === 'true' })),
  ),
);
router.post(
  '/suppliers',
  validateBody(supplierSchema),
  asyncHandler(async (req, res) => res.status(201).json(await supplierService.create(tid(req), req.body))),
);
router.patch(
  '/suppliers/:id',
  validateBody(supplierUpdateSchema),
  asyncHandler(async (req, res) =>
    res.json(await supplierService.update(tid(req), req.params.id, req.body)),
  ),
);
router.delete(
  '/suppliers/:id',
  asyncHandler(async (req, res) => res.json(await supplierService.remove(tid(req), req.params.id))),
);

// ── Compras ──
// Sugestão de compra vem antes de /:id de propósito, senão "suggestions" cairia na rota
// de detalhe e seria tratado como id.
router.get(
  '/purchases/suggestions',
  asyncHandler(async (req, res) => res.json(await purchaseService.suggestions(tid(req)))),
);
router.get(
  '/purchases',
  asyncHandler(async (req, res) =>
    res.json(
      await purchaseService.list(tid(req), {
        status:
          typeof req.query.status === 'string' && req.query.status in PurchaseStatus
            ? (req.query.status as PurchaseStatus)
            : undefined,
      }),
    ),
  ),
);
router.get(
  '/purchases/:id',
  asyncHandler(async (req, res) => res.json(await purchaseService.get(tid(req), req.params.id))),
);
router.post(
  '/purchases',
  validateBody(purchaseSchema),
  asyncHandler(async (req, res) => {
    const c = ctx(req);
    res.status(201).json(await purchaseService.create(c.tenantId, req.body, { userId: c.userId }));
  }),
);
router.patch(
  '/purchases/:id/status',
  validateBody(purchaseStatusSchema),
  asyncHandler(async (req, res) =>
    res.json(await purchaseService.setStatus(tid(req), req.params.id, req.body.status)),
  ),
);
router.post(
  '/purchases/:id/receive',
  validateBody(purchaseReceiveSchema),
  asyncHandler(async (req, res) => {
    const c = ctx(req);
    res.json(await purchaseService.receive(c.tenantId, req.params.id, req.body, { userId: c.userId }));
  }),
);

// ── Despesas e fluxo de caixa ── atrás da senha do Financeiro (financeLock.service.ts)
router.use('/expenses', requireFinanceUnlock);
router.get(
  '/expenses/cashflow',
  asyncHandler(async (req, res) => {
    const from = parseDate(req.query.from) ?? new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const to = parseEndDate(req.query.to) ?? new Date();
    res.json(await expenseService.cashflow(tid(req), { from, to }));
  }),
);
router.get(
  '/expenses',
  asyncHandler(async (req, res) =>
    res.json(
      await expenseService.list(tid(req), {
        from: parseDate(req.query.from),
        to: parseEndDate(req.query.to),
        category:
          typeof req.query.category === 'string' && req.query.category in ExpenseCategory
            ? (req.query.category as ExpenseCategory)
            : undefined,
        pendingOnly: req.query.pending === 'true',
      }),
    ),
  ),
);
router.post(
  '/expenses',
  validateBody(expenseSchema),
  asyncHandler(async (req, res) => {
    const c = ctx(req);
    res.status(201).json(await expenseService.create(c.tenantId, req.body, { userId: c.userId }));
  }),
);
router.patch(
  '/expenses/:id',
  validateBody(expenseUpdateSchema),
  asyncHandler(async (req, res) =>
    res.json(await expenseService.update(tid(req), req.params.id, req.body)),
  ),
);
router.patch(
  '/expenses/:id/paid',
  validateBody(expensePaidSchema),
  asyncHandler(async (req, res) =>
    res.json(await expenseService.setPaid(tid(req), req.params.id, req.body.paid)),
  ),
);
router.delete(
  '/expenses/:id',
  asyncHandler(async (req, res) => res.json(await expenseService.remove(tid(req), req.params.id))),
);

export default router;
