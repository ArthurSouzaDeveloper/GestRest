import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PauseCircle, PlayCircle } from 'lucide-react';
import api, { apiError } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Modal } from './ui';

export interface PauseState {
  paused: boolean;
  reason: string | null;
  pausedAt: string | null;
  /** A pausa atual foi a automática das 23:20. */
  pausedAutomatically: boolean;
  /** Pausa automática todo dia às 23:20 ligada. */
  autoPauseAfterClose: boolean;
}

const QUERY_KEY = ['online-orders-pause'];

/**
 * Estado da pausa dos pedidos online + ações, compartilhado pelo card do Dashboard, pelo
 * botão do cabeçalho e pela faixa vermelha (todos usam a mesma query, então mudar num lugar
 * atualiza os outros na hora). Só ADMIN/MANAGER — o backend também só aceita esses perfis.
 */
function useOnlineOrdersPause() {
  const { hasRole } = useAuth();
  const canManage = hasRole('ADMIN', 'MANAGER');
  const qc = useQueryClient();
  const [error, setError] = useState('');

  const { data } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await api.get<PauseState>('/catalog/online-orders-pause')).data,
    enabled: canManage,
    refetchInterval: 30_000,
  });

  const mutation = useMutation({
    mutationFn: async (body: { paused?: boolean; reason?: string | null; autoPauseAfterClose?: boolean }) =>
      (await api.patch<PauseState>('/catalog/online-orders-pause', body)).data,
    onSuccess: (state) => {
      qc.setQueryData(QUERY_KEY, state);
      setError('');
    },
    onError: (e) => setError(apiError(e)),
  });

  return { canManage, data, mutation, error, setError };
}

function pausedSince(data: PauseState): string | null {
  return data.pausedAt
    ? new Date(data.pausedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : null;
}

/** Confirmação de pausa com recado opcional pro cliente. */
function PauseDialog({
  open,
  onClose,
  onConfirm,
  pending,
  error,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason: string | null) => void;
  pending: boolean;
  error: string;
}) {
  const [reason, setReason] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Pausar pedidos online?">
      <p className="text-sm text-gray-600">
        O site para de aceitar pedidos de entrega e retirada na hora. Mesas, caixa, cozinha e o login da equipe
        continuam funcionando normalmente. Pedidos que já chegaram não são afetados.
      </p>
      <label className="label mt-4" htmlFor="pause-reason">
        Recado pro cliente (opcional)
      </label>
      <input
        id="pause-reason"
        className="input"
        maxLength={200}
        placeholder="Ex.: Estamos sem energia, voltamos em breve."
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>
          Cancelar
        </button>
        <button
          className="btn-danger"
          disabled={pending}
          onClick={() => {
            onConfirm(reason.trim() || null);
            setReason('');
          }}
        >
          {pending ? 'Pausando...' : 'Pausar agora'}
        </button>
      </div>
    </Modal>
  );
}

/**
 * Atalhos fora do Dashboard: "button" no cabeçalho (só quando aberto) e "banner" logo abaixo
 * dele (só quando pausado), pra ninguém esquecer o site fechado em qualquer tela.
 */
export function OnlineOrdersPauseControl({ placement }: { placement: 'button' | 'banner' }) {
  const { canManage, data, mutation, error, setError } = useOnlineOrdersPause();
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!canManage || !data) return null;

  if (data.paused) {
    if (placement !== 'banner') return null;
    const since = pausedSince(data);
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-red-700 px-4 py-1.5 text-[13px] font-medium text-white lg:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <PauseCircle size={16} className="shrink-0" />
          <span className="truncate">
            Pedidos pausados{since ? ` desde ${since}` : ''}
            <span className="hidden sm:inline">
              {data.pausedAutomatically ? ' (automático)' : data.reason ? ` · "${data.reason}"` : ''}
            </span>
          </span>
        </div>
        <button
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-white px-2.5 text-[13px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate({ paused: false })}
        >
          <PlayCircle size={16} />
          {mutation.isPending ? 'Retomando...' : 'Retomar'}
        </button>
        {error && <p className="w-full text-xs text-red-100">{error}</p>}
      </div>
    );
  }

  if (placement !== 'button') return null;
  return (
    <>
      <button
        className="group inline-flex h-8 items-center gap-2 rounded-full border border-line bg-white pl-2.5 pr-1 text-[13px] font-medium text-gray-700 transition-colors hover:border-gray-300"
        onClick={() => {
          setError('');
          setConfirmOpen(true);
        }}
        title="Fecha só o site de pedidos. Mesas, caixa e cozinha continuam funcionando."
      >
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-40 motion-reduce:hidden" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-green-500" />
        </span>
        <span className="hidden sm:inline">Site recebendo pedidos</span>
        <span className="inline-flex h-6 items-center gap-1 rounded-full bg-gray-100 px-2 text-xs text-gray-700 group-hover:bg-red-50 group-hover:text-red-700">
          <PauseCircle size={13} />
          Pausar
        </span>
      </button>
      <PauseDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        pending={mutation.isPending}
        error={error}
        onConfirm={(reason) => mutation.mutate({ paused: true, reason }, { onSuccess: () => setConfirmOpen(false) })}
      />
    </>
  );
}

/**
 * Card do Dashboard (pedido do dono): tudo dos pedidos online num lugar só — situação do
 * site, Pausar/Retomar e a pausa automática das 23:20.
 */
export function OnlineOrdersCard() {
  const { canManage, data, mutation, error, setError } = useOnlineOrdersPause();
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!canManage || !data) return null;
  const since = pausedSince(data);

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-line bg-white px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${data.paused ? 'bg-red-500' : 'bg-green-500'}`}
          aria-hidden="true"
        />
        <h3 className="text-sm font-semibold text-gray-900">Pedidos online</h3>
        <span className={data.paused ? 'badge-danger' : 'badge-success'}>{data.paused ? 'Pausados' : 'Recebendo'}</span>
        {data.paused && (
          <span className="text-sm text-gray-600">
            {data.pausedAutomatically ? 'Pausa automática' : `Desde ${since ?? ''}`.trim()}
            {data.reason ? ` · "${data.reason}"` : ''}
          </span>
        )}
      </div>
      <div className="flex items-center gap-4">
        <label
          className="flex cursor-pointer items-center gap-2 text-[13px] text-gray-600"
          title="Se ninguém clicar em Retomar, o site fica fechado o dia todo."
        >
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-gray-300 accent-[rgb(var(--brand-rgb))]"
            checked={data.autoPauseAfterClose}
            disabled={mutation.isPending}
            onChange={(e) => mutation.mutate({ autoPauseAfterClose: e.target.checked })}
          />
          <span>Pausar sozinho às 23:20</span>
        </label>
        {data.paused ? (
          <button
            className="btn-primary btn-sm"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate({ paused: false })}
          >
            <PlayCircle size={15} />
            {mutation.isPending ? 'Retomando...' : 'Retomar'}
          </button>
        ) : (
          <button
            className="btn-secondary btn-sm hover:border-red-200 hover:bg-red-50 hover:text-red-700"
            onClick={() => {
              setError('');
              setConfirmOpen(true);
            }}
          >
            <PauseCircle size={15} />
            Pausar
          </button>
        )}
      </div>
      {error && !confirmOpen && <p className="w-full text-sm text-red-600">{error}</p>}

      <PauseDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        pending={mutation.isPending}
        error={error}
        onConfirm={(reason) => mutation.mutate({ paused: true, reason }, { onSuccess: () => setConfirmOpen(false) })}
      />
    </div>
  );
}
