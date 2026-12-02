import { ReactNode } from 'react';
import clsx from 'clsx';
import type { OrderStatus, OrderType, PaymentMethod, ProductionStatus, TableStatus } from '../types';

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('card p-4', className)}>{children}</div>;
}

/** Cabeçalho de página: título curto + linha de contexto opcional + ações à direita. */
export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold leading-7 tracking-[-0.01em] text-gray-900">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-gray-500">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  );
}

/** Título de seção dentro de um card ou da página. */
export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-sm font-semibold text-gray-900">{children}</h2>
      {action}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex items-center justify-center p-10 text-gray-500" role="status" aria-label="Carregando">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-gray-200 border-t-brand" />
    </div>
  );
}

/** Linhas cinza no lugar do conteúdo enquanto carrega (melhor que um spinner solto). */
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-pulse rounded bg-gray-200/70', className)} />;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
      <p className="text-sm font-medium text-gray-800">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-gray-500">{children}</p>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-gray-950/40 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx(
          'max-h-[92vh] w-full overflow-y-auto rounded-t-xl border border-line bg-white shadow-pop sm:rounded-xl',
          wide ? 'sm:max-w-3xl' : 'sm:max-w-md',
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-white px-5 py-3.5">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1.5 rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            aria-label="Fechar"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

const productionStyles: Record<ProductionStatus, string> = {
  WAITING: 'badge-neutral',
  PREPARING: 'badge-warning',
  DONE: 'badge-success',
  CANCELLED: 'badge-danger',
};
const productionLabels: Record<ProductionStatus, string> = {
  WAITING: 'Aguardando',
  PREPARING: 'Preparando',
  DONE: 'Concluído',
  CANCELLED: 'Cancelado',
};

export function ProductionBadge({ status }: { status: ProductionStatus }) {
  return (
    <span className={productionStyles[status]}>
      {productionLabels[status]}
    </span>
  );
}

const tableStyles: Record<TableStatus, string> = {
  FREE: 'bg-white text-gray-700 border-line',
  OCCUPIED: 'bg-brand-50 text-brand-700 border-brand-100',
  IN_PRODUCTION: 'bg-yellow-50 text-yellow-800 border-yellow-200',
  READY_FOR_PAYMENT: 'bg-green-50 text-green-800 border-green-200',
  CLOSED: 'bg-gray-100 text-gray-600 border-gray-200',
};
export const tableLabels: Record<TableStatus, string> = {
  FREE: 'Livre',
  OCCUPIED: 'Ocupada',
  IN_PRODUCTION: 'Em Produção',
  READY_FOR_PAYMENT: 'Pronta p/ Pagamento',
  CLOSED: 'Fechada',
};
export function tableClass(status: TableStatus) {
  return tableStyles[status];
}

export const orderStatusLabels: Record<OrderStatus, string> = {
  PENDING: 'Aguardando aceite',
  OPEN: 'Aberto',
  IN_PRODUCTION: 'Em Produção',
  READY_FOR_PAYMENT: 'Pronto p/ Pagamento',
  PAID: 'Pago',
  CANCELLED: 'Cancelado',
};

export const orderTypeLabels: Record<OrderType, string> = {
  DINE_IN: 'Salão',
  DELIVERY: 'Entrega',
  PICKUP: 'Retirada',
};
const orderTypeStyles: Record<OrderType, string> = {
  DINE_IN: 'badge-neutral',
  DELIVERY: 'badge-info',
  PICKUP: 'badge-brand',
};
export function OrderTypeBadge({ type }: { type: OrderType }) {
  return (
    <span className={orderTypeStyles[type]}>
      {orderTypeLabels[type]}
    </span>
  );
}

export const paymentMethodLabels: Record<PaymentMethod, string> = {
  PIX: 'PIX',
  CASH: 'Dinheiro',
  CREDIT: 'Crédito',
  DEBIT: 'Débito',
  MEAL_VOUCHER: 'Vale Alim.',
};
