import { Router } from 'express';
import { OrderStatus, OrderType, ProductionStatus, Role } from '@prisma/client';
import { asyncHandler } from '../../utils/http';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import { orderService } from '../../application/services/order.service';
import { paymentService } from '../../application/services/payment.service';
import { ctx } from './context';
import {
  addItemsSchema,
  openOrderSchema,
  paymentSchema,
  updateItemSchema,
  updateOrderSchema,
} from '../validators/schemas';

const router = Router();
router.use(authenticate);

const waiter = authorize(Role.WAITER, Role.MANAGER, Role.ADMIN);
const cashier = authorize(Role.CASHIER, Role.MANAGER, Role.ADMIN);
const production = authorize(Role.JUICER, Role.COOK, Role.MANAGER, Role.ADMIN);
// Cancelamento: tanto o garçom (corrige o próprio lançamento, com o serviço aplicando o
// limite de "antes da cozinha começar") quanto o caixa (sem limite) podem acionar.
const canCancel = authorize(Role.WAITER, Role.CASHIER, Role.MANAGER, Role.ADMIN);
// Aceitar pedido online: mesmos papéis que veem a tela de Cozinha, onde o painel de
// pedidos online mora. MOTOBOY fica de fora de propósito — só entra pedido já aceito e
// pronto, não decide o que a cozinha vai preparar.
const onlineOps = authorize(Role.COOK, Role.MANAGER, Role.ADMIN);
// Marcar entrega como concluída: mesmos papéis de onlineOps + MOTOBOY, que só tem essa
// ação (fila compartilhada — qualquer motoboy logado vê e marca qualquer entrega).
const canDeliver = authorize(Role.COOK, Role.MANAGER, Role.ADMIN, Role.MOTOBOY);
// Leitura de pedido completo (nome/telefone/endereço do cliente, pagamentos): só quem
// de fato precisa desse detalhe. JUICER fica de fora — a tela de Suqueiros já tem sua
// própria fila enxuta (production.routes.ts, só nome do cliente) e nunca chama estas
// rotas; COOK entra porque o painel de pedidos online mora na tela de Cozinha; MOTOBOY
// entra porque a fila de entregas (Motoboy.tsx) é a mesma lista de pedidos filtrada.
// Reimprimir pedido já feito (inclusive entregue/arquivado) — pedido explícito do dono:
// opção de administrador do restaurante.
const canReprint = authorize(Role.MANAGER, Role.ADMIN);
const orderRead = authorize(Role.WAITER, Role.CASHIER, Role.COOK, Role.MANAGER, Role.ADMIN, Role.MOTOBOY);

router.get(
  '/',
  orderRead,
  asyncHandler(async (req, res) =>
    res.json(
      await orderService.list(ctx(req).tenantId, {
        status: req.query.status as OrderStatus | undefined,
        tableId: req.query.tableId as string | undefined,
        orderType: req.query.orderType as OrderType | undefined,
        skip: req.query.skip !== undefined ? Number(req.query.skip) : undefined,
        take: req.query.take !== undefined ? Number(req.query.take) : undefined,
        archived: req.query.archived === 'true',
        day: typeof req.query.day === 'string' && req.query.day ? req.query.day : undefined,
      }),
    ),
  ),
);

router.get(
  '/:id',
  orderRead,
  asyncHandler(async (req, res) => res.json(await orderService.get(ctx(req).tenantId, req.params.id))),
);

router.post(
  '/',
  waiter,
  validateBody(openOrderSchema),
  asyncHandler(async (req, res) => res.status(201).json(await orderService.open(req.body, ctx(req)))),
);

router.post(
  '/:id/items',
  waiter,
  validateBody(addItemsSchema),
  asyncHandler(async (req, res) =>
    res.status(201).json(await orderService.addItems(req.params.id, req.body.items, ctx(req))),
  ),
);

router.patch(
  '/:id',
  cashier,
  validateBody(updateOrderSchema),
  asyncHandler(async (req, res) =>
    res.json(await orderService.updateOrder(req.params.id, req.body, ctx(req))),
  ),
);

router.patch(
  '/items/:itemId',
  cashier,
  validateBody(updateItemSchema),
  asyncHandler(async (req, res) =>
    res.json(await orderService.updateItem(req.params.itemId, req.body, ctx(req))),
  ),
);

router.post(
  '/items/:itemId/status',
  production,
  asyncHandler(async (req, res) => {
    const status = req.body.status as ProductionStatus;
    res.json(await orderService.setItemStatus(req.params.itemId, status, ctx(req)));
  }),
);

router.delete(
  '/items/:itemId',
  canCancel,
  asyncHandler(async (req, res) =>
    res.json(await orderService.cancelItem(req.params.itemId, ctx(req))),
  ),
);

router.post(
  '/:id/cancel',
  canCancel,
  asyncHandler(async (req, res) => res.json(await orderService.cancel(req.params.id, ctx(req)))),
);

router.post(
  '/:id/pay',
  cashier,
  validateBody(paymentSchema),
  asyncHandler(async (req, res) =>
    res.json(await paymentService.pay(req.params.id, req.body.payments, ctx(req))),
  ),
);

router.post(
  '/:id/accept',
  onlineOps,
  asyncHandler(async (req, res) => res.json(await orderService.accept(req.params.id, ctx(req)))),
);

router.post(
  '/:id/reprint',
  canReprint,
  asyncHandler(async (req, res) => res.json(await orderService.reprint(req.params.id, ctx(req)))),
);

router.post(
  '/:id/deliver',
  canDeliver,
  asyncHandler(async (req, res) => res.json(await paymentService.deliverOnline(req.params.id, ctx(req)))),
);

export default router;
