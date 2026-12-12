/**
 * Service Worker — Tableau de Bord Enseignant (PWA)
 * Stratégie : Network-First pour l'App Shell afin de recevoir immédiatement
 * les mises à jour GitHub Pages tout en permettant un lancement hors-ligne.
 * Les requêtes Firebase / Google APIs ne sont jamais interceptées ici
 * (Firestore gère sa propre persistance IndexedDB).
 */

const CACHE_NAME = 'suivi-enseignant-v4';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './icons/icon.svg',
  './js/app.js',
  './js/github-sync.js',
  './js/pronote-csv.js',
  './js/store.js',
  './js/ui.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Ne pas intercepter les requêtes non-GET ni les appels distants (Firebase, CDN externes, etc.)
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
        }
        return networkResponse;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
  );
});
