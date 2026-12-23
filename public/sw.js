// Runs in the background to show notifications. It handles no page requests, so the app never serves an old copy.
self.addEventListener('push', (event) => {
  const { title, body } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, icon: '/icon.png' }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = pages.find((client) => new URL(client.url).origin === self.location.origin);
    if (!page) return self.clients.openWindow('/#/schedule');
    // Someone halfway through a new post keeps it: the open page comes forward where it was.
    return page.focus();
  })());
});
