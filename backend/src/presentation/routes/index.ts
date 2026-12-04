import { Router } from 'express';
import authRoutes from './auth.routes';
import catalogRoutes from './catalog.routes';
import tableRoutes from './table.routes';
import orderRoutes from './order.routes';
import productionRoutes from './production.routes';
import publicOrderRoutes from './public.routes';
import purchasingRoutes from './purchasing.routes';
import financeLockRoutes from './financeLock.routes';
import {
  auditRouter,
  customerRouter,
  dashboardRouter,
  publicRouter,
  reportsRouter,
  superadminRouter,
  userRouter,
} from './misc.routes';

const api = Router();

api.get('/health', (_req, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

api.use('/auth', authRoutes);
api.use('/public', publicRouter); // resolve restaurante por slug (sem auth)
api.use('/public', publicOrderRoutes); // cardápio + bairros do site de pedidos online (sem auth)
api.use('/superadmin', superadminRouter);
api.use('/catalog', catalogRoutes);
api.use('/tables', tableRoutes);
api.use('/orders', orderRoutes);
api.use('/production', productionRoutes);
api.use('/dashboard', dashboardRouter);
api.use('/users', userRouter);
api.use('/customers', customerRouter);
api.use('/purchasing', purchasingRoutes);
api.use('/finance-lock', financeLockRoutes);
api.use('/reports', reportsRouter);
api.use('/audit', auditRouter);

export default api;
