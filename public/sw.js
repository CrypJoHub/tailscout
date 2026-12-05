// TailScout service worker — exists so alert notifications can be shown
// through ServiceWorkerRegistration.showNotification(), the only route
// Android Chrome allows (the Notification constructor throws there, so
// page-fired notifications silently never reached phones). It
// deliberately does NOT intercept fetches or cache anything: the page
// always loads fresh from the network and deploys can never go stale.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) { await w.focus(); return; }
    }
    await self.clients.openWindow('/');
  })());
});
