// 通知の受け取り係。合図が来たら決まった文を出すだけで、予定の中身は受け取らない
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => e.waitUntil(self.registration.showNotification('予定シェア', {
  body: '共有するか、まだ決めていない予定があります。',
  icon: 'icon-192.png', badge: 'badge.png', tag: 'undecided', renotify: true, lang: 'ja'
})));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow('./'));
});
