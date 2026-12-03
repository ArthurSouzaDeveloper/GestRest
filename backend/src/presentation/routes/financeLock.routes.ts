import { Router } from 'express';
import { Role } from '@prisma/client';
import { asyncHandler } from '../../utils/http';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import { financeUnlockLimiter } from '../middlewares/rateLimit.middleware';
import { financeLockService } from '../../application/services/financeLock.service';
import { financePasswordSchema, financeUnlockSchema } from '../validators/schemas';
import { ctx } from './context';

/** Senha do Financeiro: situação, desbloqueio e criar/trocar. Ver financeLock.service.ts. */
const router = Router();
router.use(authenticate, authorize(Role.ADMIN, Role.MANAGER));

const actor = (req: Parameters<typeof ctx>[0]) => {
  const c = ctx(req);
  return { userId: c.userId, restaurantId: c.tenantId, role: c.role, ip: c.ip };
};

router.get(
  '/status',
  asyncHandler(async (req, res) => res.json(await financeLockService.status(ctx(req).tenantId))),
);
router.post(
  '/unlock',
  financeUnlockLimiter,
  validateBody(financeUnlockSchema),
  asyncHandler(async (req, res) => res.json(await financeLockService.unlock(actor(req), req.body.password))),
);
router.put(
  '/password',
  financeUnlockLimiter,
  validateBody(financePasswordSchema),
  asyncHandler(async (req, res) => res.json(await financeLockService.setPassword(actor(req), req.body))),
);

export default router;
