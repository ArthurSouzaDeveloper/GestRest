import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock } from 'lucide-react';
import api, { apiError, getFinanceToken, onFinanceToken, setFinanceToken } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Card, Modal, PageHeader, Spinner } from './ui';

/**
 * Senha própria do Financeiro (pedido do dono do Rei do Suco, 03/12/2026): a equipe usa o
 * perfil dele, então a tela pede uma senha só dele antes de mostrar qualquer número. O
 * backend é quem tranca de verdade (ver financeLock.service.ts); aqui só a tela.
 *
 * Tranca de novo: ao sair da tela, ao clicar em Bloquear, ao sair do sistema, ao recarregar
 * a página e depois de IDLE_MS sem mexer no computador.
 */

const IDLE_MS = 5 * 60 * 1000;
const MIN_LENGTH = 4;
/** Dados que só aparecem desbloqueados: sai do cache ao trancar pra não reaparecer. */
const LOCKED_QUERIES = [['cashflow'], ['expenses'], ['sales'], ['cmv']];

function useFinanceToken() {
  const [token, setToken] = useState(getFinanceToken());
  useEffect(() => onFinanceToken(setToken), []);
  return token;
}

function PasswordInput({
  label,
  value,
  onChange,
  autoFocus,
  autoComplete = 'off',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  autoComplete?: string;
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <input
        className="input"
        type="password"
        value={value}
        autoFocus={autoFocus}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function newPasswordError(next: string, repeat: string): string | null {
  if (next.length < MIN_LENGTH) return `A senha precisa ter pelo menos ${MIN_LENGTH} caracteres`;
  if (next !== repeat) return 'As senhas não conferem';
  return null;
}

function Unlock() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const unlock = useMutation({
    mutationFn: async () => (await api.post<{ token: string }>('/finance-lock/unlock', { password })).data,
    onSuccess: (data) => setFinanceToken(data.token),
    onError: (e) => {
      setPassword('');
      setError(apiError(e));
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password) unlock.mutate();
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <PasswordInput label="Senha do Financeiro" value={password} onChange={setPassword} autoFocus />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="btn-primary w-full" disabled={!password || unlock.isPending}>
        {unlock.isPending ? 'Conferindo…' : 'Entrar'}
      </button>
    </form>
  );
}

function CreatePassword() {
  const client = useQueryClient();
  const [form, setForm] = useState({ login: '', next: '', repeat: '' });
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: async () =>
      (
        await api.put<{ token: string }>('/finance-lock/password', {
          loginPassword: form.login,
          newPassword: form.next,
        })
      ).data,
    onSuccess: (data) => {
      client.setQueryData(['finance-lock'], { configured: true });
      setFinanceToken(data.token);
    },
    onError: (e) => setError(apiError(e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = newPasswordError(form.next, form.repeat);
    if (problem) return setError(problem);
    setError(null);
    create.mutate();
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <PasswordInput
        label="Sua senha de login"
        value={form.login}
        onChange={(login) => setForm({ ...form, login })}
        autoFocus
        autoComplete="current-password"
      />
      <PasswordInput
        label="Nova senha do Financeiro"
        value={form.next}
        onChange={(next) => setForm({ ...form, next })}
        autoComplete="new-password"
      />
      <PasswordInput
        label="Repita a nova senha"
        value={form.repeat}
        onChange={(repeat) => setForm({ ...form, repeat })}
        autoComplete="new-password"
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="btn-primary w-full" disabled={!form.login || !form.next || create.isPending}>
        {create.isPending ? 'Salvando…' : 'Criar senha'}
      </button>
    </form>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ current: '', next: '', repeat: '' });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const change = useMutation({
    mutationFn: async () =>
      (
        await api.put<{ token: string }>('/finance-lock/password', {
          currentPassword: form.current,
          newPassword: form.next,
        })
      ).data,
    onSuccess: (data) => {
      setFinanceToken(data.token);
      setDone(true);
    },
    onError: (e) => setError(apiError(e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = newPasswordError(form.next, form.repeat);
    if (problem) return setError(problem);
    setError(null);
    change.mutate();
  };
  return (
    <Modal open onClose={onClose} title="Alterar senha do Financeiro">
      {done ? (
        <div className="space-y-4">
          <p className="text-sm text-gray-900">Senha alterada.</p>
          <button className="btn-primary w-full" onClick={onClose}>
            Fechar
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <PasswordInput
            label="Senha atual"
            value={form.current}
            onChange={(current) => setForm({ ...form, current })}
            autoFocus
          />
          <PasswordInput
            label="Nova senha"
            value={form.next}
            onChange={(next) => setForm({ ...form, next })}
            autoComplete="new-password"
          />
          <PasswordInput
            label="Repita a nova senha"
            value={form.repeat}
            onChange={(repeat) => setForm({ ...form, repeat })}
            autoComplete="new-password"
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button className="btn-primary w-full" disabled={!form.current || !form.next || change.isPending}>
            {change.isPending ? 'Salvando…' : 'Salvar nova senha'}
          </button>
        </form>
      )}
    </Modal>
  );
}

/** Botões do cabeçalho da tela desbloqueada: trancar agora e trocar a senha (só admin). */
export function FinanceLockActions() {
  const { hasRole } = useAuth();
  const [changing, setChanging] = useState(false);
  return (
    <>
      {hasRole('ADMIN') && (
        <button className="btn-secondary" onClick={() => setChanging(true)}>
          <KeyRound size={16} /> Alterar senha
        </button>
      )}
      <button className="btn-secondary" onClick={() => setFinanceToken(null)}>
        <Lock size={16} /> Bloquear
      </button>
      {changing && <ChangePassword onClose={() => setChanging(false)} />}
    </>
  );
}

export default function FinanceGate({ title, children }: { title: string; children: ReactNode }) {
  const token = useFinanceToken();
  const client = useQueryClient();
  const { hasRole } = useAuth();

  const { data: status, isLoading } = useQuery({
    queryKey: ['finance-lock'],
    queryFn: async () => (await api.get<{ configured: boolean }>('/finance-lock/status')).data,
  });

  // Trancou (por qualquer motivo): tira do cache tudo que só aparece desbloqueado.
  useEffect(() => {
    if (token) return;
    LOCKED_QUERIES.forEach((queryKey) => client.removeQueries({ queryKey }));
    client.invalidateQueries({ queryKey: ['finance-lock'] });
  }, [token, client]);

  // Sair da tela tranca.
  useEffect(() => () => setFinanceToken(null), []);

  // Parado por IDLE_MS, tranca.
  useEffect(() => {
    if (!token) return;
    let timer = window.setTimeout(() => setFinanceToken(null), IDLE_MS);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setFinanceToken(null), IDLE_MS);
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((name) => window.addEventListener(name, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, reset));
    };
  }, [token]);

  if (token) return <>{children}</>;

  if (isLoading || !status) {
    return (
      <div>
        <PageHeader title={title} />
        <Spinner />
      </div>
    );
  }

  const canCreate = hasRole('ADMIN');

  return (
    <div>
      <PageHeader title={title} />
      <div className="flex justify-center pt-6 sm:pt-12">
        <Card className="w-full max-w-sm !p-6">
          <div className="mb-5 flex flex-col items-center gap-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-brand/10 text-brand">
              <Lock size={22} />
            </div>
            <h2 className="text-base font-semibold text-gray-900">
              {status.configured ? 'Financeiro bloqueado' : canCreate ? 'Criar senha do Financeiro' : 'Financeiro bloqueado'}
            </h2>
          </div>
          {status.configured ? <Unlock /> : canCreate ? <CreatePassword /> : null}
        </Card>
      </div>
    </div>
  );
}
