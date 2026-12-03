import { randomUUID } from 'crypto';
import { Role } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/prisma';
import { hashPassword } from '../../utils/auth';
import { financeLockService as svc } from './financeLock.service';

describe('senha do Financeiro', () => {
  let restaurantId: string;
  let adminId: string;
  let managerId: string;
  const admin = () => ({ userId: adminId, restaurantId, role: Role.ADMIN });
  const manager = () => ({ userId: managerId, restaurantId, role: Role.MANAGER });

  beforeAll(async () => {
    restaurantId = (await prisma.restaurant.create({ data: { name: 'Teste Fin', slug: `teste-fin-${randomUUID()}` } })).id;
    const passwordHash = await hashPassword('login123');
    adminId = (
      await prisma.user.create({
        data: { name: 'Dono', email: `dono-${randomUUID()}@t.com`, passwordHash, role: Role.ADMIN, restaurantId },
      })
    ).id;
    managerId = (
      await prisma.user.create({
        data: { name: 'Gerente', email: `ger-${randomUUID()}@t.com`, passwordHash, role: Role.MANAGER, restaurantId },
      })
    ).id;
  });
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  it('sem senha criada, nada passa e a situação diz que falta criar', async () => {
    expect(await svc.status(restaurantId)).toEqual({ configured: false });
    await expect(svc.verify(undefined, adminId, restaurantId)).rejects.toMatchObject({ code: 'FINANCE_NOT_SET' });
    await expect(svc.unlock(admin(), 'qualquer')).rejects.toMatchObject({ code: 'FINANCE_NOT_SET' });
  });

  it('criar pede a senha de login e só administrador cria', async () => {
    await expect(svc.setPassword(admin(), { newPassword: '1234', loginPassword: 'errada' })).rejects.toMatchObject({
      code: 'FINANCE_WRONG_PASSWORD',
    });
    await expect(svc.setPassword(manager(), { newPassword: '1234', loginPassword: 'login123' })).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(svc.setPassword(admin(), { newPassword: '12', loginPassword: 'login123' })).rejects.toThrow(/pelo menos/);
    const { token } = await svc.setPassword(admin(), { newPassword: '1234', loginPassword: 'login123' });
    expect(await svc.verify(token, adminId, restaurantId)).toEqual(expect.any(String));
    const row = await prisma.restaurant.findUniqueOrThrow({ where: { id: restaurantId } });
    expect(row.financePasswordHash).not.toContain('1234');
  });

  it('desbloqueia só com a senha certa, e o token é pessoal e só serve pro Financeiro', async () => {
    await expect(svc.unlock(admin(), '0000')).rejects.toMatchObject({ code: 'FINANCE_WRONG_PASSWORD' });
    expect(await prisma.auditLog.count({ where: { restaurantId, action: 'FINANCE_UNLOCK_FAILED' } })).toBe(1);
    const { token } = await svc.unlock(admin(), '1234');
    await expect(svc.verify(undefined, adminId, restaurantId)).rejects.toMatchObject({ code: 'FINANCE_LOCKED' });
    await expect(svc.verify('lixo', adminId, restaurantId)).rejects.toMatchObject({ code: 'FINANCE_LOCKED' });
    await expect(svc.verify(token, managerId, restaurantId)).rejects.toMatchObject({ code: 'FINANCE_LOCKED' });
    const { signAccessToken } = await import('../../utils/auth');
    const loginToken = signAccessToken({ sub: adminId, role: Role.ADMIN, name: 'Dono', restaurantId });
    await expect(svc.verify(loginToken, adminId, restaurantId)).rejects.toMatchObject({ code: 'FINANCE_LOCKED' });
  });

  it('trocar pede a senha atual do Financeiro (não a de login) e derruba desbloqueios antigos', async () => {
    const { token: old } = await svc.unlock(admin(), '1234');
    await expect(svc.setPassword(admin(), { newPassword: '5678', currentPassword: 'login123' })).rejects.toMatchObject({
      code: 'FINANCE_WRONG_PASSWORD',
    });
    await new Promise((r) => setTimeout(r, 5));
    const { token } = await svc.setPassword(admin(), { newPassword: '5678', currentPassword: '1234' });
    await expect(svc.verify(old, adminId, restaurantId)).rejects.toMatchObject({ code: 'FINANCE_LOCKED' });
    expect(await svc.verify(token, adminId, restaurantId)).toEqual(expect.any(String));
    await expect(svc.unlock(admin(), '1234')).rejects.toMatchObject({ code: 'FINANCE_WRONG_PASSWORD' });
  });

  it('superadmin apaga a senha: tudo tranca e o dono cria outra', async () => {
    const { token } = await svc.unlock(admin(), '5678');
    await svc.reset(restaurantId, { userId: adminId });
    await expect(svc.verify(token, adminId, restaurantId)).rejects.toMatchObject({ code: 'FINANCE_NOT_SET' });
    expect(await svc.status(restaurantId)).toEqual({ configured: false });
    await svc.setPassword(admin(), { newPassword: 'nova', loginPassword: 'login123' });
    expect(await svc.status(restaurantId)).toEqual({ configured: true });
  });
});
