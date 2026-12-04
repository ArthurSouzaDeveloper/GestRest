import { NextFunction, Request, Response } from 'express';
import { FINANCE_TOKEN_HEADER, financeLockService } from '../../application/services/financeLock.service';
import { ctx } from '../routes/context';

/**
 * Tranca a rota atrás da senha do Financeiro (ver financeLock.service.ts). Vem depois de
 * authenticate/authorize. Responde 403 FINANCE_LOCKED/FINANCE_NOT_SET (não 401, pra o
 * front não confundir com login vencido) e devolve o token renovado no mesmo cabeçalho.
 */
export function requireFinanceUnlock(req: Request, res: Response, next: NextFunction): void {
  const c = ctx(req);
  const header = req.headers[FINANCE_TOKEN_HEADER];
  const token = Array.isArray(header) ? header[0] : header;
  financeLockService
    .verify(token, c.userId, c.tenantId)
    .then((renewed) => {
      res.setHeader(FINANCE_TOKEN_HEADER, renewed);
      next();
    })
    .catch(next);
}
