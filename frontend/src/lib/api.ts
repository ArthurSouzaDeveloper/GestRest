import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

const api = axios.create({ baseURL: '/api', withCredentials: true });

let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}
export function getAccessToken() {
  return accessToken;
}

// Desbloqueio do Financeiro (ver components/FinanceGate.tsx). Só em memória: recarregar a
// página, sair da tela ou sair do sistema tranca de novo.
let financeToken: string | null = null;
const financeListeners = new Set<(token: string | null) => void>();

export function setFinanceToken(token: string | null) {
  if (token === financeToken) return;
  financeToken = token;
  financeListeners.forEach((fn) => fn(token));
}
export function getFinanceToken() {
  return financeToken;
}
export function onFinanceToken(fn: (token: string | null) => void) {
  financeListeners.add(fn);
  return () => {
    financeListeners.delete(fn);
  };
}

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  if (financeToken) config.headers['X-Finance-Token'] = financeToken;
  return config;
});

// Silent refresh on 401, then retry the original request once.
let refreshing: Promise<string | null> | null = null;

async function refreshToken(): Promise<string | null> {
  try {
    const { data } = await axios.post('/api/auth/refresh', {}, { withCredentials: true });
    accessToken = data.accessToken;
    return accessToken;
  } catch {
    accessToken = null;
    return null;
  }
}

api.interceptors.response.use(
  (res) => {
    // O backend renova o desbloqueio a cada chamada do Financeiro.
    const renewed = res.headers['x-finance-token'];
    if (typeof renewed === 'string' && financeToken) financeToken = renewed;
    return res;
  },
  async (error: AxiosError) => {
    const code = (error.response?.data as { error?: { code?: string } } | undefined)?.error?.code;
    if (code === 'FINANCE_LOCKED' || code === 'FINANCE_NOT_SET') setFinanceToken(null);
    const original = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
    if (error.response?.status === 401 && original && !original._retry) {
      original._retry = true;
      refreshing = refreshing ?? refreshToken();
      const token = await refreshing;
      refreshing = null;
      if (token) {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  },
);

export function apiError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    return (error.response?.data as { error?: { message?: string } })?.error?.message ?? error.message;
  }
  return 'Erro inesperado';
}

export default api;
