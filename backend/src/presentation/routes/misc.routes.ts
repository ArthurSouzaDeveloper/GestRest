import { Router } from 'express';
import { AuditAction, Role } from '@prisma/client';
import { asyncHandler } from '../../utils/http';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import { logoUpload } from '../middlewares/upload.middleware';
import { dashboardService } from '../../application/services/dashboard.service';
import { userService } from '../../application/services/user.service';
import { customerService } from '../../application/services/customer.service';
import { reportsService } from '../../application/services/reports.service';
import { recipeService } from '../../application/services/recipe.service';
import { auditService } from '../../application/services/audit.service';
import { superadminService } from '../../application/services/superadmin.service';
import { brandingService } from '../../application/services/branding.service';
import { financeLockService } from '../../application/services/financeLock.service';
import { requireFinanceUnlock } from '../middlewares/financeLock.middleware';
import { AppError } from '../../utils/errors';
import {
  brandingColorSchema,
  createRestaurantSchema,
  createUserSchema,
  updateUserSchema,
} from '../validators/schemas';
import { ctx } from './context';

// ── Dashboard ──
export const dashboardRouter = Router();
dashboardRouter.use(authenticate);
dashboardRouter.get(
  '/',
  authorize(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => res.json(await dashboardService.summary(ctx(req).tenantId))),
);

// ── Users (dentro do restaurante) ──
export const userRouter = Router();
userRouter.use(authenticate, authorize(Role.ADMIN, Role.MANAGER));
userRouter.get('/', asyncHandler(async (req, res) => res.json(await userService.list(ctx(req).tenantId))));
userRouter.get(
  '/deleted',
  asyncHandler(async (req, res) => res.json(await userService.listDeleted(ctx(req).tenantId))),
);
userRouter.post(
  '/',
  validateBody(createUserSchema),
  asyncHandler(async (req, res) => {
    const c = ctx(req);
    res
      .status(201)
      .json(await userService.create(c.tenantId, req.body, { userId: c.userId, role: c.role, ip: c.ip }));
  }),
);
userRouter.patch(
  '/:id',
  validateBody(updateUserSchema),
  asyncHandler(async (req, res) => {
    const c = ctx(req);
    res.json(await userService.update(c.tenantId, req.params.id, req.body, { userId: c.userId, role: c.role, ip: c.ip }));
  }),
);
userRouter.post(
  '/:id/restore',
  asyncHandler(async (req, res) => {
    const c = ctx(req);
    res.json(await userService.restore(c.tenantId, req.params.id, { userId: c.userId, role: c.role, ip: c.ip }));
  }),
);
userRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const c = ctx(req);
    res.json(await userService.remove(c.tenantId, req.params.id, { userId: c.userId, role: c.role, ip: c.ip }));
  }),
);

// ── Relatórios ──
// Período obrigatório em todo relatório: um número sem período foi justamente o problema
// da tela antiga, que mostrava o acumulado de sempre ao lado do faturamento do dia.
export const reportsRouter = Router();
reportsRouter.use(authenticate, authorize(Role.ADMIN, Role.MANAGER));
reportsRouter.get(
  '/sales',
  // Faturamento: mesma senha do Financeiro (financeLock.service.ts).
  requireFinanceUnlock,
  asyncHandler(async (req, res) => {
    const from = parseDate(req.query.from) ?? defaultReportFrom();
    const to = parseDate(req.query.to, 'end') ?? new Date();
    if (from > to) throw new AppError('A data inicial é maior que a final');
    res.json(await reportsService.sales(ctx(req).tenantId, { from, to }));
  }),
);

reportsRouter.get(
  '/cmv',
  // Traz o valor vendido no período (faturamento) e o CMV, que deixa recalcular o
  // faturamento: atrás da senha do Financeiro também (pedido do dono, 11/12/2026).
  requireFinanceUnlock,
  asyncHandler(async (req, res) => {
    const from = parseDate(req.query.from) ?? defaultReportFrom();
    const to = parseDate(req.query.to, 'end') ?? new Date();
    if (from > to) throw new AppError('A data inicial é maior que a final');
    res.json(await recipeService.cmv(ctx(req).tenantId, { from, to }));
  }),
);

// ── Clientes (lista, histórico e LGPD — ver customer.service.ts) ──
// Só ADMIN: inclui dado pessoal de cliente e a anonimização, que é irreversível.
export const customerRouter = Router();
customerRouter.use(authenticate, authorize(Role.ADMIN));
customerRouter.get(
  '/',
  asyncHandler(async (req, res) =>
    res.json(
      await customerService.list(ctx(req).tenantId, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      }),
    ),
  ),
);
customerRouter.get(
  '/:id/history',
  asyncHandler(async (req, res) =>
    res.json(await customerService.history(ctx(req).tenantId, req.params.id)),
  ),
);
customerRouter.post(
  '/:id/anonymize',
  asyncHandler(async (req, res) =>
    res.json(await customerService.anonymize(ctx(req).tenantId, req.params.id, { userId: req.user!.sub, ip: req.ip })),
  ),
);

// ── Audit ──

/** Só aceita um valor que é mesmo uma AuditAction; qualquer outro vira "sem filtro". */
function parseAuditAction(value: unknown): AuditAction | undefined {
  return typeof value === 'string' && value in AuditAction ? (value as AuditAction) : undefined;
}

/** Padrão dos relatórios: últimos 30 dias, a janela que o dono olha pra decidir compra. */
function defaultReportFrom(): Date {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Dia (AAAA-MM-DD) ou data ISO do filtro; `edge: 'end'` leva pro fim do dia. */
function parseDate(value: unknown, edge: 'start' | 'end' = 'start'): Date | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  const date = new Date(edge === 'end' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999` : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export const auditRouter = Router();
auditRouter.use(authenticate, authorize(Role.ADMIN, Role.MANAGER));
auditRouter.get(
  '/',
  asyncHandler(async (req, res) =>
    res.json(
      await auditService.list({
        tenantId: ctx(req).tenantId,
        skip: Number(req.query.skip ?? 0),
        take: Math.min(Number(req.query.take ?? 50), 200),
        action: parseAuditAction(req.query.action),
        userId: typeof req.query.userId === 'string' && req.query.userId ? req.query.userId : undefined,
        from: parseDate(req.query.from),
        // `to` vem como dia (AAAA-MM-DD) do filtro da tela: vale o dia inteiro, então o
        // corte é no fim dele, senão um filtro de "hoje a hoje" não trazia nada.
        to: parseDate(req.query.to, 'end'),
      }),
    ),
  ),
);

// ── Superadmin (plataforma — cria/gerencia restaurantes) ──
export const superadminRouter = Router();
superadminRouter.use(authenticate, authorize(Role.SUPERADMIN));
superadminRouter.get(
  '/restaurants',
  asyncHandler(async (_req, res) => res.json(await superadminService.listRestaurants())),
);
superadminRouter.post(
  '/restaurants',
  validateBody(createRestaurantSchema),
  asyncHandler(async (req, res) =>
    res.status(201).json(
      await superadminService.createRestaurant(req.body, { userId: req.user!.sub, ip: req.ip }),
    ),
  ),
);
superadminRouter.patch(
  '/restaurants/:id',
  asyncHandler(async (req, res) =>
    res.json(
      await superadminService.setActive(req.params.id, Boolean(req.body.active), {
        userId: req.user!.sub,
        ip: req.ip,
      }),
    ),
  ),
);
superadminRouter.delete(
  '/restaurants/:id',
  asyncHandler(async (req, res) => {
    await superadminService.removeRestaurant(req.params.id, { userId: req.user!.sub, ip: req.ip });
    res.status(204).end();
  }),
);

// O dono esqueceu a senha do Financeiro: apaga, e ele cria outra no próximo acesso.
superadminRouter.post(
  '/restaurants/:id/finance-password/reset',
  asyncHandler(async (req, res) =>
    res.json(await financeLockService.reset(req.params.id, { userId: req.user!.sub, ip: req.ip })),
  ),
);

// ── Identidade visual (cor + logo) do site público — só o superadmin mexe aqui, pedido
// explícito do cliente: quem administra o restaurante não deve poder trocar isso sozinho. ──
superadminRouter.get(
  '/restaurants/:id/branding',
  asyncHandler(async (req, res) => res.json(await brandingService.get(req.params.id))),
);
superadminRouter.patch(
  '/restaurants/:id/branding',
  validateBody(brandingColorSchema),
  asyncHandler(async (req, res) => res.json(await brandingService.updateColor(req.params.id, req.body.brandColor))),
);
superadminRouter.post(
  '/restaurants/:id/branding/logo',
  logoUpload,
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError('Envie um arquivo de imagem');
    res.json(await brandingService.updateLogo(req.params.id, req.file));
  }),
);

// ── Público: resolve restaurante por slug (tela de login com marca) ──
export const publicRouter = Router();
publicRouter.get(
  '/restaurants/:slug',
  asyncHandler(async (req, res) => res.json(await superadminService.publicBySlug(req.params.slug))),
);
