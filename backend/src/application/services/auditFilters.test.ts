import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditAction, Role } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { auditService } from './audit.service';

/**
 * Filtros do log (achado da auditoria de arquitetura): a listagem aceitava só skip/take,
 * então achar quem cancelou um pedido ontem significava paginar uma lista crua.
 */
describe('filtros da auditoria', () => {
  let restaurantId: string;
  let anaId: string;
  let brunoId: string;

  const ontem = new Date();
  ontem.setDate(ontem.getDate() - 1);
  const semanaPassada = new Date();
  semanaPassada.setDate(semanaPassada.getDate() - 7);

  beforeAll(async () => {
    const restaurant = await prisma.restaurant.create({
      data: { name: 'Teste Filtros', slug: `teste-filtros-${randomUUID()}` },
    });
    restaurantId = restaurant.id;

    const makeUser = async (name: string) =>
      (
        await prisma.user.create({
          data: {
            name,
            email: `${name.toLowerCase()}-${randomUUID()}@teste.local`,
            passwordHash: 'x',
            role: Role.CASHIER,
            restaurantId,
          },
        })
      ).id;
    anaId = await makeUser('Ana');
    brunoId = await makeUser('Bruno');

    await prisma.auditLog.createMany({
      data: [
        { action: AuditAction.ORDER_CANCELLED, userId: anaId, restaurantId, createdAt: ontem },
        { action: AuditAction.ORDER_UPDATED, userId: anaId, restaurantId, createdAt: ontem },
        { action: AuditAction.ORDER_CANCELLED, userId: brunoId, restaurantId, createdAt: ontem },
        {
          action: AuditAction.ORDER_CANCELLED,
          userId: anaId,
          restaurantId,
          createdAt: semanaPassada,
        },
      ],
    });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { restaurantId } });
    await prisma.restaurant.delete({ where: { id: restaurantId } });
  });

  const count = (p: Parameters<typeof auditService.list>[0]) =>
    auditService.list(p).then((r) => r.total);

  it('sem filtro, traz tudo do restaurante', async () => {
    expect(await count({ tenantId: restaurantId })).toBe(4);
  });

  it('filtra por ação', async () => {
    expect(await count({ tenantId: restaurantId, action: AuditAction.ORDER_CANCELLED })).toBe(3);
  });

  it('filtra por usuário', async () => {
    expect(await count({ tenantId: restaurantId, userId: brunoId })).toBe(1);
  });

  it('filtra por período', async () => {
    const tresDiasAtras = new Date();
    tresDiasAtras.setDate(tresDiasAtras.getDate() - 3);
    expect(await count({ tenantId: restaurantId, from: tresDiasAtras })).toBe(3);
  });

  it('combina os filtros: quem cancelou o quê, e quando', async () => {
    const tresDiasAtras = new Date();
    tresDiasAtras.setDate(tresDiasAtras.getDate() - 3);
    const result = await auditService.list({
      tenantId: restaurantId,
      action: AuditAction.ORDER_CANCELLED,
      userId: anaId,
      from: tresDiasAtras,
    });
    expect(result.total).toBe(1);
    expect(result.rows[0].user?.name).toBe('Ana');
  });

  it('o total conta o filtro inteiro, não só a página devolvida', async () => {
    const result = await auditService.list({ tenantId: restaurantId, take: 2 });
    expect(result.rows).toHaveLength(2);
    expect(result.total).toBe(4);
  });
});
