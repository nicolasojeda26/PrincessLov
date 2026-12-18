/* ============================================
   Service worker del panel (app instalada en el celular)
   --------------------------------------------
   Solo recibe los avisos de ventas y los muestra. No guarda páginas ni
   intercepta pedidos de red: el panel siempre trae los datos frescos.
   Vive en la raíz (no detrás de la contraseña del admin) porque el
   celular lo pide solo, en segundo plano; no contiene nada privado.
   ============================================ */

const ICONO = '/assets/app/icon-192.png';
const BADGE = '/assets/app/badge-96.png';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch {
    d = { body: event.data ? event.data.text() : '' };
  }
  const titulo = d.title || 'PrincessLov';
  const opciones = {
    body: d.body || 'Hay novedades en la tienda',
    icon: ICONO,
    badge: BADGE,
    tag: d.tag || undefined,
    renotify: !!d.tag,
    timestamp: Date.now(),
    data: { url: d.url || '/admin#pedidos' },
  };
  // En iPhone, cada aviso que llega TIENE que mostrarse (si no, iOS corta los avisos).
  event.waitUntil(Promise.all([
    self.registration.showNotification(titulo, opciones),
    contarSinLeer(),
  ]));
});

async function contarSinLeer() {
  try {
    if (!self.navigator.setAppBadge) return;
    const abiertos = await self.registration.getNotifications();
    await self.navigator.setAppBadge(abiertos.length + 1);
  } catch {}
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = new URL((event.notification.data && event.notification.data.url) || '/admin#pedidos', self.location.origin).href;
  event.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const v of ventanas) {
      if (new URL(v.url).pathname.startsWith('/admin')) {
        try { await v.focus(); } catch {}
        try { v.postMessage({ tipo: 'abrir', url: destino }); } catch {}
        return;
      }
    }
    await self.clients.openWindow(destino);
  })());
});
