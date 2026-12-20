/* eslint-disable no-undef */
/**
 * EntregaJá — Firebase Cloud Messaging Background Service Worker
 * Handles background push notifications, deep links, courier offer actions,
 * and deduplication when an app window is already visible in the foreground.
 */

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'EntregaJá', body: event.data.text() } };
  }

  const data = payload.data || {};
  const notif = payload.notification || {};
  const title = notif.title || data.title || 'EntregaJá';
  const body = notif.body || data.body || 'Você tem uma atualização.';
  const deepLink = data.deepLink || data.url || '/';
  const eventType = data.eventType || 'generic';
  const eventId = data.eventId || `${eventType}-${Date.now()}`;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        // Avoid duplicate Push + Sound on the same device if app tab is active & visible
        const hasVisibleFocusedClient = clientList.some(
          (client) => client.visibilityState === 'visible' && client.focused
        );
        if (hasVisibleFocusedClient) {
          clientList.forEach((client) => {
            if (client.visibilityState === 'visible') {
              client.postMessage({
                type: 'ENTREGAJA_FOREGROUND_PUSH',
                payload: { title, body, deepLink, eventType, eventId, data },
              });
            }
          });
          return;
        }

        const isCourierOffer = eventType === 'new_offer';
        const actions = isCourierOffer
          ? [
              { action: 'accept_offer', title: 'Aceitar oferta' },
              { action: 'reject_offer', title: 'Recusar' },
            ]
          : [];

        return self.registration.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: eventId,
          renotify: true,
          requireInteraction: isCourierOffer || eventType === 'new_order' || eventType === 'pix_proof',
          vibrate: isCourierOffer ? [250, 100, 250, 100, 350] : [180, 80, 180],
          data: {
            deepLink,
            eventType,
            eventId,
            offerId: data.offerId || '',
            orderId: data.orderId || '',
          },
          actions,
        });
      })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let targetUrl = data.deepLink || '/';

  if (event.action === 'accept_offer' && data.offerId) {
    targetUrl = `/entregador?offerAction=accept&offerId=${encodeURIComponent(data.offerId)}`;
  } else if (event.action === 'reject_offer' && data.offerId) {
    targetUrl = `/entregador?offerAction=reject&offerId=${encodeURIComponent(data.offerId)}`;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
