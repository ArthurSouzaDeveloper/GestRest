import { AuditAction, Role } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { comparePassword, hashPassword } from '../../utils/auth';
import { AppError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { auditService } from './audit.service';

/**
 * Senha própria do Financeiro (pedido do dono do Rei do Suco, 03/12/2026).
 *
 * No restaurante todo mundo trabalha logado no perfil do dono, então a senha de login não
 * separa nada. O Financeiro ganha uma senha só dele, guardada com bcrypt no restaurante.
 * Acertar a senha devolve um token curto (FINANCE_TOKEN_TTL) que o front manda no
 * cabeçalho X-Finance-Token; sem ele o backend não devolve nenhum dado do Financeiro.
 *
 * - O token é renovado a cada chamada (ver requireFinanceUnlock): enquanto o dono está
 *   mexendo, não tranca; parado por mais que o TTL, tranca sozinho.
 * - O token carrega o instante em que a senha foi definida: trocar ou apagar a senha
 *   derruba na hora todo desbloqueio em aberto.
 * - Segredo de assinatura separado do token de login (mesma base + sufixo) e claim
 *   `purpose`, pra um token de login nunca passar por token do Financeiro e vice-versa.
 * - Criar a senha pela primeira vez pede a senha de login do administrador. Trocar pede a
 *   senha atual do Financeiro (a de login a equipe pode saber). Esqueceu: o superadmin
 *   apaga em /super e o dono cria outra no próximo acesso.
 */

export const FINANCE_TOKEN_HEADER = 'x-finance-token';
export const FINANCE_TOKEN_TTL_SECONDS = 10 * 60;
export const FINANCE_PASSWORD_MIN = 4;

const SECRET = `${env.jwt.accessSecret}:finance-lock`;
const ALGORITHM = 'HS256';

interface FinanceTokenPayload {
  purpose: 'finance';
  sub: string;
  rid: string;
  v: number;
}

type Actor = { userId: string; restaurantId: string; role: Role; ip?: string };

function sign(userId: string, restaurantId: string, setAt: Date): string {
  const payload: FinanceTokenPayload = { purpose: 'finance', sub: userId, rid: restaurantId, v: setAt.getTime() };
  return jwt.sign(payload, SECRET, { expiresIn: FINANCE_TOKEN_TTL_SECONDS, algorithm: ALGORITHM });
}

export class FinanceLockedError extends AppError {
  constructor(code: 'FINANCE_LOCKED' | 'FINANCE_NOT_SET' = 'FINANCE_LOCKED') {
    super(code === 'FINANCE_NOT_SET' ? 'Crie a senha do Financeiro' : 'Financeiro bloqueado', 403, code);
  }
}

async function restaurantLock(restaurantId: string) {
  const r = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { financePasswordHash: true, financePasswordSetAt: true },
  });
  if (!r) throw new NotFoundError('Restaurante');
  return r;
}

export const financeLockService = {
  async status(restaurantId: string) {
    const r = await restaurantLock(restaurantId);
    return { configured: Boolean(r.financePasswordHash) };
  },

  async unlock(actor: Actor, password: string) {
    const r = await restaurantLock(actor.restaurantId);
    if (!r.financePasswordHash || !r.financePasswordSetAt) throw new FinanceLockedError('FINANCE_NOT_SET');
    const ok = await comparePassword(password, r.financePasswordHash);
    if (!ok) {
      await auditService.record({
        action: AuditAction.FINANCE_UNLOCK_FAILED,
        userId: actor.userId,
        restaurantId: actor.restaurantId,
        entity: 'Restaurant',
        entityId: actor.restaurantId,
        ip: actor.ip,
      });
      throw new AppError('Senha incorreta', 400, 'FINANCE_WRONG_PASSWORD');
    }
    return { token: sign(actor.userId, actor.restaurantId, r.financePasswordSetAt) };
  },

  /**
   * Cria (sem senha ainda: confere a senha de login) ou troca (confere a senha atual do
   * Financeiro). Só administrador. Devolve o token já desbloqueado.
   */
  async setPassword(
    actor: Actor,
    input: { newPassword: string; currentPassword?: string; loginPassword?: string },
  ) {
    if (actor.role !== Role.ADMIN) throw new ForbiddenError('Só o administrador muda a senha do Financeiro');
    if (input.newPassword.length < FINANCE_PASSWORD_MIN) {
      throw new AppError(`A senha precisa ter pelo menos ${FINANCE_PASSWORD_MIN} caracteres`);
    }
    const r = await restaurantLock(actor.restaurantId);

    if (r.financePasswordHash) {
      if (!input.currentPassword || !(await comparePassword(input.currentPassword, r.financePasswordHash))) {
        await auditService.record({
          action: AuditAction.FINANCE_UNLOCK_FAILED,
          userId: actor.userId,
          restaurantId: actor.restaurantId,
          entity: 'Restaurant',
          entityId: actor.restaurantId,
          ip: actor.ip,
        });
        throw new AppError('Senha atual incorreta', 400, 'FINANCE_WRONG_PASSWORD');
      }
    } else {
      const user = await prisma.user.findUnique({ where: { id: actor.userId }, select: { passwordHash: true } });
      if (!user || !input.loginPassword || !(await comparePassword(input.loginPassword, user.passwordHash))) {
        throw new AppError('Senha de acesso incorreta', 400, 'FINANCE_WRONG_PASSWORD');
      }
    }

    const setAt = new Date();
    await prisma.restaurant.update({
      where: { id: actor.restaurantId },
      data: { financePasswordHash: await hashPassword(input.newPassword), financePasswordSetAt: setAt },
    });
    await auditService.record({
      action: AuditAction.FINANCE_PASSWORD_CHANGED,
      userId: actor.userId,
      restaurantId: actor.restaurantId,
      entity: 'Restaurant',
      entityId: actor.restaurantId,
      ip: actor.ip,
      metadata: { created: !r.financePasswordHash },
    });
    return { token: sign(actor.userId, actor.restaurantId, setAt) };
  },

  /** Superadmin: o dono esqueceu a senha. Apaga; ele cria outra no próximo acesso. */
  async reset(restaurantId: string, actor: { userId: string; ip?: string }) {
    await restaurantLock(restaurantId);
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { financePasswordHash: null, financePasswordSetAt: null },
    });
    await auditService.record({
      action: AuditAction.FINANCE_PASSWORD_RESET,
      userId: actor.userId,
      restaurantId,
      entity: 'Restaurant',
      entityId: restaurantId,
      ip: actor.ip,
    });
    return { configured: false };
  },

  /**
   * Confere o token do cabeçalho. Devolve um token novo (mesma validade, contada de agora)
   * pra quem está usando a tela não ser trancado no meio.
   */
  async verify(token: string | undefined, userId: string, restaurantId: string): Promise<string> {
    const r = await restaurantLock(restaurantId);
    if (!r.financePasswordHash || !r.financePasswordSetAt) throw new FinanceLockedError('FINANCE_NOT_SET');
    if (!token) throw new FinanceLockedError();
    let payload: FinanceTokenPayload;
    try {
      payload = jwt.verify(token, SECRET, { algorithms: [ALGORITHM] }) as FinanceTokenPayload;
    } catch {
      throw new FinanceLockedError();
    }
    if (
      payload.purpose !== 'finance' ||
      payload.sub !== userId ||
      payload.rid !== restaurantId ||
      payload.v !== r.financePasswordSetAt.getTime()
    ) {
      throw new FinanceLockedError();
    }
    return sign(userId, restaurantId, r.financePasswordSetAt);
  },
};
