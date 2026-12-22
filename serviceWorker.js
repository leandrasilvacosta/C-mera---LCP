
const CACHE = 'lcp-v2';
const ARQUIVOS = [
  './',
    './index.html',
  './instalar.html',
  './styles/instalar.css',
  './app/instalar.js',
  './manifest.json',
  './styles/style.css',
  './app/app.js',
  './app/config.js',
  './app/camera.js',
  './app/detector.js',
  './app/plantnet.js',
  './app/wikipedia.js',
  './app/storage.js',
  './app/interface.js',
  './assets/lcp-redondo.png',
  './assets/lcp-redondo-192.png',
  './assets/lcp-redondo-512.png',
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)));
  self.skipWaiting();
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys().then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  // Só cuida dos arquivos do próprio app; APIs e bibliotecas passam direto
  if (pedido.method !== 'GET' || new URL(pedido.url).origin !== self.location.origin) return;

  evento.respondWith(
    fetch(pedido)
      .then((resposta) => {
        const copia = resposta.clone();
        caches.open(CACHE).then((c) => c.put(pedido, copia));
        return resposta;
      })
      .catch(() => caches.match(pedido))
  );
});