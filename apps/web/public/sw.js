/* ViraChap — service worker : notifications push uniquement (aucun cache, pour ne jamais servir une vieille version). */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/**
 * Charge utile envoyée par l'API, au format « Declarative Web Push » :
 *   { web_push: 8030, notification: { title, body, navigate, tag, lang, dir, timestamp } }
 * Safari/iOS 18.4+ l'affiche sans passer par ici ; les autres navigateurs (Chrome, Firefox, iOS plus anciens)
 * déclenchent cet évènement et on affiche exactement la même chose.
 */
self.addEventListener('push', (event) => {
  let n = {};
  try {
    const data = event.data ? event.data.json() : {};
    n = data.notification || data;
  } catch {
    n = { title: 'ViraChap', body: event.data ? event.data.text() : '' };
  }
  const title = n.title || 'ViraChap';
  const options = {
    body: n.body || '',
    tag: n.tag,
    renotify: Boolean(n.tag),
    lang: n.lang || 'fr-FR',
    dir: n.dir || 'ltr',
    timestamp: n.timestamp || Date.now(),
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { url: n.navigate || '/' },
  };
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      // Prévient l'appli ouverte (pour rafraîchir l'historique, le solde du mois…).
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) c.postMessage({ type: 'vc:push', tag: n.tag || null });
    })(),
  );
});

/** Toucher la notification : ouvre (ou ramène au premier plan) l'appli sur le bon écran. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) {
        if (new URL(c.url).origin === target.origin) {
          await c.focus();
          if ('navigate' in c) return c.navigate(target.href);
          return;
        }
      }
      return self.clients.openWindow(target.href);
    })(),
  );
});
