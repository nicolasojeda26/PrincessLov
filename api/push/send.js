/**
 * POST /api/push/send
 * ------------------------------------------------------------------
 * Manda los avisos de ventas a los celulares que los activaron.
 *
 * Lo llama SOLO el Apps Script (con PUSH_SECRET) cuando entra un pedido
 * de la web o se acredita un pago. El Apps Script guarda la lista de
 * celulares en la hoja "Avisos" y la manda en cada llamada: así Vercel
 * no necesita base de datos.
 *
 * Variables de entorno (Vercel > Settings > Environment Variables):
 *   VAPID_PUBLIC_KEY    clave pública de avisos (la usa también /api/push/config)
 *   VAPID_PRIVATE_KEY   clave privada de avisos (nunca va al navegador)
 *   PUSH_SECRET         la misma clave que la propiedad PUSH_SECRET del Apps Script
 *   VAPID_SUBJECT       (opcional) contacto para Apple/Google. Default: la URL de la tienda
 *
 * Responde: { enviados, fallidos, vencidas: [endpoint] }
 * "vencidas" son celulares que desinstalaron la app o quitaron el permiso:
 * el Apps Script los borra de la hoja.
 * ------------------------------------------------------------------
 */

import crypto from 'node:crypto';
import webpush from 'web-push';

// Solo servicios de avisos reales (evita que se use para pegarle a otras URLs)
const HOSTS_PERMITIDOS = [
  /^web\.push\.apple\.com$/,          // iPhone / iPad / Mac
  /^fcm\.googleapis\.com$/,           // Chrome, Android, Edge (nuevo)
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /\.notify\.windows\.com$/,          // Edge en Windows
  /^push\.services\.mozilla\.com$/,
];

export function endpointPermitido(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && HOSTS_PERMITIDOS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

function secretoValido(recibido) {
  const esperado = process.env.PUSH_SECRET || '';
  if (esperado.length < 16 || typeof recibido !== 'string') return false;
  const a = Buffer.from(recibido), b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function limpiar(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, max);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv || !process.env.PUSH_SECRET) {
    return res.status(503).json({ error: 'Avisos no configurados en Vercel (faltan VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY o PUSH_SECRET)' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  if (!secretoValido(body.secret)) return res.status(401).json({ error: 'No autorizado' });

  const p = body.payload || {};
  const payload = JSON.stringify({
    title: limpiar(p.title, 80) || 'PrincessLov',
    body: limpiar(p.body, 240),
    url: /^\/admin[\w#/?=&.-]*$/.test(String(p.url || '')) ? p.url : '/admin#pedidos',
    tag: limpiar(p.tag, 60),
  });

  const subs = (Array.isArray(body.subscriptions) ? body.subscriptions : [])
    .slice(0, 50)
    .filter((s) => s && endpointPermitido(s.endpoint) && s.keys && s.keys.p256dh && s.keys.auth);

  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://princess-lov.vercel.app', pub, priv);

  const resultados = await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } },
        payload,
        { TTL: 60 * 60 * 24, urgency: 'high', topic: p.tag ? limpiar(p.tag, 32).replace(/[^A-Za-z0-9_-]/g, '') || undefined : undefined },
      );
      return { ok: true };
    } catch (err) {
      const code = err && err.statusCode;
      // 404/410: el celular ya no existe para el servicio de avisos
      return { ok: false, vencida: code === 404 || code === 410, endpoint: s.endpoint, code };
    }
  }));

  const enviados = resultados.filter((r) => r.ok).length;
  const vencidas = resultados.filter((r) => r.vencida).map((r) => r.endpoint);
  const fallidos = resultados.length - enviados;
  if (fallidos) console.warn('[push] fallidos:', resultados.filter((r) => !r.ok).map((r) => r.code));

  return res.status(200).json({ enviados, fallidos, vencidas });
}
