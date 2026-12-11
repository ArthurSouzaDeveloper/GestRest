import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PauseCircle, PlayCircle } from 'lucide-react';
import api, { apiError } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Modal } from './ui';

export interface KindPauseState {
  paused: boolean;
  reason: string | null;
  pausedAt: string | null;
  /** A pausa atual desse tipo foi a automática das 23:20. */
  pausedAutomatically: boolean;
}

export interface PauseState {
  delivery: KindPauseState;
  pickup: KindPauseState;
  /** Entrega e retirada pausadas. */
  paused: boolean;
  /** Pausa automática todo dia às 23:20 ligada. */
  autoPauseAfterClose: boolean;
}

type PauseKind = 'delivery' | 'pickup';
type PauseTarget = PauseKind | 'all';
type PauseBody = { paused?: boolean; delivery?: boolean; pickup?: boolean; reason?: string | null; autoPauseAfterClose?: boolean };

const KIND_LABEL: Record<PauseKind, string> = { delivery: 'Entrega', pickup: 'Retirada' };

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
    mutationFn: async (body: PauseBody) =>
      (await api.patch<PauseState>('/catalog/online-orders-pause', body)).data,
    onSuccess: (state) => {
      qc.setQueryData(QUERY_KEY, state);
      setError('');
    },
    onError: (e) => setError(apiError(e)),
  });

  return { canManage, data, mutation, error, setError };
}

function clock(iso: string | null): string | null {
  return iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null;
}

const DIALOG_TITLE: Record<PauseTarget, string> = {
  all: 'Pausar entrega e retirada?',
  delivery: 'Pausar entregas?',
  pickup: 'Pausar retiradas?',
};

/** Confirmação de pausa. Recado pro cliente só ao pausar tudo; pausando um tipo, o site mostra
 * só "Entregas/Retiradas indisponíveis no momento." (pedido do Arthur, 10/12/2026). */
function PauseDialog({
  target,
  onClose,
  onConfirm,
  pending,
  error,
}: {
  target: PauseTarget | null;
  onClose: () => void;
  onConfirm: (target: PauseTarget, reason: string | null) => void;
  pending: boolean;
  error: string;
}) {
  const [reason, setReason] = useState('');
  return (
    <Modal open={target !== null} onClose={onClose} title={target ? DIALOG_TITLE[target] : ''}>
      {target === 'all' && (
        <>
          <label className="label" htmlFor="pause-reason">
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
        </>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className={`${target === 'all' ? 'mt-5' : ''} flex justify-end gap-2`}>
        <button className="btn-secondary" onClick={onClose}>
          Cancelar
        </button>
        <button
          className="btn-danger"
          disabled={pending}
          onClick={() => {
            if (!target) return;
            onConfirm(target, reason.trim() || null);
            setReason('');
          }}
        >
          {pending ? 'Pausando...' : 'Pausar agora'}
        </button>
      </div>
    </Modal>
  );
}

const pauseBody = (target: PauseTarget, reason: string | null): PauseBody =>
  target === 'all' ? { paused: true, reason } : { [target]: true };

/**
 * Atalhos fora do Dashboard: "button" no cabeçalho (só quando aberto) e "banner" logo abaixo
 * dele (só quando pausado), pra ninguém esquecer o site fechado em qualquer tela.
 */
export function OnlineOrdersPauseControl({ placement }: { placement: 'button' | 'banner' }) {
  const { canManage, data, mutation, error, setError } = useOnlineOrdersPause();
  const [target, setTarget] = useState<PauseTarget | null>(null);

  if (!canManage || !data) return null;
  const { delivery, pickup } = data;

  if (delivery.paused || pickup.paused) {
    if (placement !== 'banner') return null;
    const only: KindPauseState | null = data.paused ? null : delivery.paused ? delivery : pickup;
    const shown = only ?? delivery;
    const since = clock(shown.pausedAt);
    const label = data.paused ? 'Pedidos pausados' : delivery.paused ? 'Entrega pausada' : 'Retirada pausada';
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-red-700 px-4 py-1.5 text-[13px] font-medium text-white lg:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <PauseCircle size={16} className="shrink-0" />
          <span className="truncate">
            {label}
            {since ? ` desde ${since}` : ''}
            <span className="hidden sm:inline">
              {shown.pausedAutomatically ? ' (automático)' : shown.reason ? ` · "${shown.reason}"` : ''}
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
          setTarget('all');
        }}
        title="Pausa entrega e retirada. Para pausar só uma, use o card do Dashboard."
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
        target={target}
        onClose={() => setTarget(null)}
        pending={mutation.isPending}
        error={error}
        onConfirm={(t, reason) => mutation.mutate(pauseBody(t, reason), { onSuccess: () => setTarget(null) })}
      />
    </>
  );
}

/** Uma linha do card: situação de um tipo (entrega ou retirada) e o botão dele. */
function KindRow({
  kind,
  state,
  busy,
  disabled,
  onPause,
  onResume,
}: {
  kind: PauseKind;
  state: KindPauseState;
  busy: boolean;
  disabled: boolean;
  onPause: () => void;
  onResume: () => void;
}) {
  const since = clock(state.pausedAt);
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`h-2 w-2 shrink-0 rounded-full ${state.paused ? 'bg-red-500' : 'bg-green-500'}`} aria-hidden="true" />
        <span className="w-16 text-sm font-medium text-gray-900">{KIND_LABEL[kind]}</span>
        <span className={state.paused ? 'badge-danger' : 'badge-success'}>{state.paused ? 'Pausada' : 'Recebendo'}</span>
        {state.paused && (
          <span className="basis-full pl-5 text-sm text-gray-600 sm:basis-auto sm:pl-0">
            {state.pausedAutomatically ? 'Pausa automática' : since ? `Desde ${since}` : ''}
            {state.reason ? ` · "${state.reason}"` : ''}
          </span>
        )}
      </div>
      {state.paused ? (
        <button className="btn-primary btn-sm shrink-0" disabled={disabled} onClick={onResume}>
          <PlayCircle size={15} />
          {busy ? 'Retomando...' : 'Retomar'}
        </button>
      ) : (
        <button
          className="btn-secondary btn-sm shrink-0 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
          disabled={disabled}
          onClick={onPause}
        >
          <PauseCircle size={15} />
          Pausar
        </button>
      )}
    </div>
  );
}

/**
 * Card do Dashboard (pedido do dono): tudo dos pedidos online num lugar só — entrega e
 * retirada com Pausar/Retomar separados (pedido do dono, 10/12/2026) e a pausa automática
 * das 23:20, que pausa as duas.
 */
export function OnlineOrdersCard() {
  const { canManage, data, mutation, error, setError } = useOnlineOrdersPause();
  const [target, setTarget] = useState<PauseTarget | null>(null);

  if (!canManage || !data) return null;
  const busyKind = (kind: PauseKind) => mutation.isPending && mutation.variables?.[kind] === false;

  return (
    <div className="rounded-lg border border-line bg-white px-4 pt-3 pb-1">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold text-gray-900">Pedidos online</h3>
        <label
          className="flex cursor-pointer items-center gap-2 text-[13px] text-gray-600"
          title="Pausa entrega e retirada. Se ninguém clicar em Retomar, o site fica fechado o dia todo."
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
      </div>
      <div className="mt-1 divide-y divide-line">
        {(['delivery', 'pickup'] as const).map((kind) => (
          <KindRow
            key={kind}
            kind={kind}
            state={data[kind]}
            busy={busyKind(kind)}
            disabled={mutation.isPending}
            onResume={() => mutation.mutate({ [kind]: false })}
            onPause={() => {
              setError('');
              setTarget(kind);
            }}
          />
        ))}
      </div>
      {error && target === null && <p className="pb-2 text-sm text-red-600">{error}</p>}

      <PauseDialog
        target={target}
        onClose={() => setTarget(null)}
        pending={mutation.isPending}
        error={error}
        onConfirm={(t, reason) => mutation.mutate(pauseBody(t, reason), { onSuccess: () => setTarget(null) })}
      />
    </div>
  );
}
