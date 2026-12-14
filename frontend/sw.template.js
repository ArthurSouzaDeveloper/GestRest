/* GestRest service worker — instalação como app + shell offline.
   Nunca faz cache de /api ou /socket.io (sempre rede).

   O build troca a marca abaixo pela identidade dos arquivos gerados (ver
   scripts/stamp-sw.mjs): cada deploy muda este arquivo, o navegador instala o SW novo, o
   activate apaga o cache antigo e a página se recarrega sozinha (ver main.tsx). Sem isso
   o app instalado ficava preso num build antigo — foi o que segurou o painel do dono numa
   versão sem a senha do Financeiro (dez/2026). */
const BUILD = '__BUILD_ID__';
const CACHE = `gestrest-${BUILD}`;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Só GET, mesma origem; nunca API/websocket.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;

  // Assets com hash: cache-first (imutáveis).
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone());
        return res;
      }),
    );
    return;
  }

  // Navegações: rede primeiro, cai para o index.html em cache se offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          // `no-store`: o index.html vem do servidor, nunca do cache HTTP do navegador.
          // É ele que diz quais arquivos de /assets/ o app usa; um index velho mantém o
          // app velho no ar mesmo com o deploy feito.
          const res = await fetch(request, { cache: 'no-store' });
          const cache = await caches.open(CACHE);
          cache.put('/index.html', res.clone());
          return res;
        } catch {
          const cache = await caches.open(CACHE);
          return (await cache.match('/index.html')) || Response.error();
        }
      })(),
    );
  }
});
