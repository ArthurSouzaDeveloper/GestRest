import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './contexts/AuthContext';
import App from './App';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5000, retry: 1, refetchOnWindowFocus: false } },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);

// Registra o service worker para instalação como app (PWA).
// Só roda em contexto seguro (HTTPS ou localhost); em HTTP puro é ignorado.
if ('serviceWorker' in navigator && window.isSecureContext) {
  // Entrou uma versão nova: recarrega uma vez sozinho, pra ninguém ficar usando a tela
  // antiga depois do deploy (sem isso o dono precisava limpar os dados do site no
  // celular).
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        // Confere se saiu versão nova ao abrir e de hora em hora, pra quem deixa o painel
        // aberto o dia inteiro.
        registration.update().catch(() => undefined);
        window.setInterval(() => registration.update().catch(() => undefined), 60 * 60 * 1000);
      })
      .catch(() => {
        /* falha silenciosa — o app funciona normalmente sem o SW */
      });
  });
}
