/**
 * Avisos de ventas al celular (dic/2026)
 * - Apps Script con planilla simulada: anotar celulares, avisar al entrar
 *   un pedido de la web, no avisar los del admin, borrar los vencidos y
 *   que un error del aviso nunca haga fallar el pedido.
 * - /api/push/send: secreto, filtro de servicios y respuesta de vencidos.
 *
 * Correr con:  node tests/avisos.test.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import webpush from 'web-push';

const TOKEN = 'tok-avisos-1234567890abcdef';
const SECRET = 'secreto-avisos-1234567890';

function crearPlanilla() {
  const hojas = new Map();
  const hoja = (name) => {
    const data = [];
    return {
      name, data,
      getLastRow: () => data.length,
      getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (data[r - 1 + i] || [])[c - 1 + j] ?? '')),
        setValues: (vals) => vals.forEach((row, i) => { data[r - 1 + i] = data[r - 1 + i] || []; row.forEach((v, j) => { data[r - 1 + i][c - 1 + j] = v; }); }),
        setValue: (v) => { data[r - 1] = data[r - 1] || []; data[r - 1][c - 1] = v; },
      }),
      deleteRow: (r) => data.splice(r - 1, 1),
    };
  };
  return { hojas, getSheetByName: (n) => hojas.get(n) || null, insertSheet: (n) => { const h = hoja(n); hojas.set(n, h); return h; } };
}

function cargarScript({ props = {}, fetchImpl } = {}) {
  const ss = crearPlanilla();
  const cache = new Map();
  const llamadas = [];
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => ({ ADMIN_TOKEN: TOKEN, ...props })[k] ?? null }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType: () => ({ body: t }) }) },
    Utilities: { formatDate: () => '261218' },
    Logger: { log() {} },
    DriveApp: {},
    UrlFetchApp: {
      fetch: (url, opts) => {
        const body = JSON.parse(opts.payload);
        llamadas.push({ url, body });
        const r = fetchImpl ? fetchImpl(url, body) : { code: 200, json: { enviados: body.subscriptions.length, fallidos: 0, vencidas: [] } };
        return { getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.json) };
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../google-apps-script.gs', import.meta.url), 'utf8'), ctx);
  const post = (action, data = {}, token = TOKEN) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action, token, ...data }) } }).body);
  const filas = (nombre) => {
    const h = ss.getSheetByName(nombre);
    if (!h || h.data.length < 2) return [];
    const [hd, ...rows] = h.data;
    return rows.map(r => Object.fromEntries(hd.map((k, i) => [k, r[i]])));
  };
  return { ctx, post, filas, llamadas };
}

const SUB_IPHONE = { endpoint: 'https://web.push.apple.com/QGxkZmFzZGZhc2RmYXNkZmFzZGZhc2Rm', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
const SUB_ANDROID = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123:APA91bHPRgkF', keys: { p256dh: 'BOtBVgsHVWXzwhDAoFE8P2IgQvabz_tuJjIlNacmS3XZ3fRDuVWiBp8bPR3vHCA78edquclcXXYb-olcj3QtIZ4', auth: 'IOScBh9LW5mJ_K2JwXyNqQ' } };

const pedidoWeb = (id, extra = {}) => ({
  order: { id, cliente: 'María Gómez Pérez', telefono: '3757123456', total: 25000, items: [
    { productoId: 'p1', nombre: 'Calza Vic', variante: 'Negro / M', cantidad: 1, precioUnitario: 15000 },
    { productoId: 'p2', nombre: 'Top Luna', cantidad: 1, precioUnitario: 10000 },
  ], ...extra },
});

let pasaron = 0, fallaron = 0;
async function test(nombre, fn) {
  try { await fn(); console.log('  ok   ' + nombre); pasaron++; }
  catch (e) { console.log('  FALLA ' + nombre + '\n        ' + (e && e.message)); fallaron++; }
}

console.log('\nAvisos — Apps Script (planilla simulada)\n');
{
  const { post, filas, llamadas } = cargarScript({ props: { PUSH_SECRET: SECRET } });

  await test('push_subscribe sin token: no autorizado', () => {
    assert.match(post('push_subscribe', { subscription: SUB_IPHONE }, 'malo').error, /autorizado/);
  });
  await test('push_subscribe con token anota el iPhone en la hoja Avisos', () => {
    const r = post('push_subscribe', { subscription: SUB_IPHONE, dispositivo: 'iPhone' });
    assert.equal(r.success, true);
    assert.equal(r.dispositivos, 1);
    const f = filas('Avisos');
    assert.equal(f.length, 1);
    assert.equal(f[0].Dispositivo, 'iPhone');
    assert.equal(JSON.parse(f[0].Suscripcion).keys.auth, SUB_IPHONE.keys.auth);
  });
  await test('anotar el mismo celular dos veces no duplica', () => {
    post('push_subscribe', { subscription: SUB_IPHONE, dispositivo: 'iPhone' });
    assert.equal(filas('Avisos').length, 1);
  });
  await test('rechaza endpoints que no son servicios de avisos (otra URL)', () => {
    assert.match(post('push_subscribe', { subscription: { ...SUB_IPHONE, endpoint: 'https://evil.example.com/x' } }).error, /inválida/);
    assert.match(post('push_subscribe', { subscription: { ...SUB_IPHONE, endpoint: 'https://web.push.apple.com.evil.com/x' } }).error, /inválida/);
    assert.match(post('push_subscribe', { subscription: { endpoint: SUB_IPHONE.endpoint, keys: { p256dh: '=HYPERLINK("x")', auth: 'a' } } }).error, /inválida/);
  });
  await test('push_list devuelve los dispositivos sin las claves', () => {
    post('push_subscribe', { subscription: SUB_ANDROID, dispositivo: 'Android' });
    const l = post('push_list');
    assert.deepEqual(l.map(x => x.dispositivo).sort(), ['Android', 'iPhone']);
    assert.equal(JSON.stringify(l).includes('p256dh'), false);
  });
  await test('pedido de la web: avisa con total, cliente y prendas', () => {
    llamadas.length = 0;
    const r = post('create_order', pedidoWeb('PL-261218-0001'), '');
    assert.equal(r.success, true);
    assert.equal(llamadas.length, 1);
    const { url, body } = llamadas[0];
    assert.equal(url, 'https://princess-lov.vercel.app/api/push/send');
    assert.equal(body.secret, SECRET);
    assert.equal(body.subscriptions.length, 2);
    assert.equal(body.payload.title, '🛍️ ¡Nueva venta! $25.000');
    assert.match(body.payload.body, /^María Gómez · 2 prendas: Calza Vic \(Negro \/ M\), Top Luna$/);
    assert.equal(body.payload.url, '/admin#pedidos');
    assert.equal(body.payload.tag, 'PL-261218-0001');
  });
  await test('venta cargada desde el admin: no avisa', () => {
    llamadas.length = 0;
    post('create_order', { order: { id: 'ord_1', cliente: 'Venta por WhatsApp', total: 5000, estado: 'confirmado', items: [] } });
    assert.equal(llamadas.length, 0);
  });
  await test('pago de Mercado Pago aprobado: avisa una sola vez', () => {
    llamadas.length = 0;
    post('webhook_mp', { externalReference: 'PL-261218-0001', mpPaymentId: '99', status: 'approved', amount: 25000 });
    post('webhook_mp', { externalReference: 'PL-261218-0001', mpPaymentId: '99', status: 'approved', amount: 25000 });
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].body.payload.title, '💳 Pago acreditado $25.000');
  });
  await test('push_test manda la prueba', () => {
    llamadas.length = 0;
    const r = post('push_test');
    assert.equal(r.enviados, 2);
    assert.equal(llamadas[0].body.payload.tag, 'prueba');
  });
  await test('push_unsubscribe saca el celular', () => {
    post('push_unsubscribe', { endpoint: SUB_ANDROID.endpoint });
    assert.deepEqual(filas('Avisos').map(f => f.Dispositivo), ['iPhone']);
  });
}

{
  // Vercel dice que el iPhone ya no existe (desinstaló la app) → se borra
  const { post, filas } = cargarScript({ props: { PUSH_SECRET: SECRET }, fetchImpl: (url, body) => ({ code: 200, json: { enviados: 0, fallidos: 1, vencidas: [body.subscriptions[0].endpoint] } }) });
  post('push_subscribe', { subscription: SUB_IPHONE, dispositivo: 'iPhone' });
  await test('celular vencido (410) se borra de la hoja', () => {
    const r = post('push_test');
    assert.equal(r.borrados, 1);
    assert.equal(filas('Avisos').length, 0);
  });
}

{
  // Vercel caído o mal configurado: el pedido se guarda igual y descuenta stock
  const { post, filas } = cargarScript({ props: { PUSH_SECRET: SECRET }, fetchImpl: () => { throw new Error('Timeout'); } });
  post('upsert_product', { product: { id: 'p1', nombre: 'Calza Vic', categoria: 'calzas', precioUSD: 10, stock: 3, activo: true, variantes: [] } });
  post('push_subscribe', { subscription: SUB_IPHONE, dispositivo: 'iPhone' });
  await test('si el aviso falla, el pedido igual se guarda y baja el stock', () => {
    const r = post('create_order', pedidoWeb('PL-261218-0002', { items: [{ productoId: 'p1', nombre: 'Calza Vic', cantidad: 1, precioUnitario: 15000 }] }), '');
    assert.equal(r.success, true);
    assert.equal(filas('Pedidos')[0].ID, 'PL-261218-0002');
    assert.equal(Number(filas('Productos')[0].Stock), 2);
  });
  await test('push_test informa el error en vez de romper', () => {
    assert.match(post('push_test').error, /Timeout/);
  });
}

{
  const { post, llamadas } = cargarScript({});
  post('push_subscribe', { subscription: SUB_IPHONE, dispositivo: 'iPhone' });
  await test('sin PUSH_SECRET: no llama a Vercel y lo explica', () => {
    const r = post('push_test');
    assert.match(r.omitido, /PUSH_SECRET/);
    assert.equal(llamadas.length, 0);
    assert.equal(post('create_order', pedidoWeb('PL-261218-0003'), '').success, true);
  });
}

{
  const { post, llamadas } = cargarScript({ props: { PUSH_SECRET: SECRET, PUSH_URL: 'https://otro-dominio.vercel.app/api/push/send' } });
  await test('sin celulares anotados: no llama a Vercel; PUSH_URL se puede cambiar', () => {
    assert.equal(post('push_test').enviados, 0);
    assert.equal(llamadas.length, 0);
    post('push_subscribe', { subscription: SUB_IPHONE });
    post('push_test');
    assert.equal(llamadas[0].url, 'https://otro-dominio.vercel.app/api/push/send');
  });
}

console.log('\nAvisos — /api/push/send\n');
{
  const vapid = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
  process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
  process.env.PUSH_SECRET = SECRET;
  const { default: handler, endpointPermitido } = await import('../api/push/send.js');
  const { default: config } = await import('../api/push/config.js');

  const enviados = [];
  webpush.sendNotification = async (sub, payload, opts) => {
    enviados.push({ sub, payload: JSON.parse(payload), opts });
    if (sub.endpoint.includes('vencido')) { const e = new Error('Gone'); e.statusCode = 410; throw e; }
    return { statusCode: 201 };
  };
  const llamar = async (method, body) => {
    const res = { code: 0, json: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; } };
    res.json = (j) => { res.body = j; return res; };
    await handler({ method, body }, res);
    return res;
  };

  await test('GET no permitido', async () => assert.equal((await llamar('GET')).code, 405));
  await test('secreto incorrecto: 401 y no manda nada', async () => {
    const r = await llamar('POST', { secret: 'otro', subscriptions: [SUB_IPHONE], payload: { title: 'x' } });
    assert.equal(r.code, 401);
    assert.equal(enviados.length, 0);
  });
  await test('manda a iPhone y Android con urgencia alta', async () => {
    const r = await llamar('POST', JSON.stringify({ secret: SECRET, subscriptions: [SUB_IPHONE, SUB_ANDROID], payload: { title: '🛍️ ¡Nueva venta! $25.000', body: 'María', url: '/admin#pedidos', tag: 'PL-261218-0001' } }));
    assert.equal(r.code, 200);
    assert.equal(r.body.enviados, 2);
    assert.equal(enviados[0].payload.title, '🛍️ ¡Nueva venta! $25.000');
    assert.equal(enviados[0].opts.urgency, 'high');
    assert.equal(enviados[0].opts.topic, 'PL-261218-0001');
  });
  await test('ignora endpoints que no son servicios de avisos', async () => {
    enviados.length = 0;
    const r = await llamar('POST', { secret: SECRET, subscriptions: [{ ...SUB_IPHONE, endpoint: 'http://169.254.169.254/latest' }, { ...SUB_IPHONE, endpoint: 'https://web.push.apple.com.evil.io/x' }], payload: {} });
    assert.equal(r.body.enviados, 0);
    assert.equal(enviados.length, 0);
    assert.equal(endpointPermitido('https://wns2-bl2p.notify.windows.com/w/?token=1'), true);
  });
  await test('url del aviso solo puede apuntar al panel', async () => {
    enviados.length = 0;
    await llamar('POST', { secret: SECRET, subscriptions: [SUB_IPHONE], payload: { title: 't', url: 'https://phishing.com' } });
    assert.equal(enviados[0].payload.url, '/admin#pedidos');
  });
  await test('celular vencido vuelve en "vencidas"', async () => {
    const r = await llamar('POST', { secret: SECRET, subscriptions: [{ ...SUB_IPHONE, endpoint: 'https://web.push.apple.com/vencido' }, SUB_ANDROID], payload: { title: 't' } });
    assert.deepEqual(r.body, { enviados: 1, fallidos: 1, vencidas: ['https://web.push.apple.com/vencido'] });
  });
  await test('cifrado real de web-push con una suscripción válida (sin red)', async () => {
    const real = (await import('web-push')).default;
    const det = real.generateRequestDetails(SUB_ANDROID, JSON.stringify({ title: 'x' }), { vapidDetails: { subject: 'https://princess-lov.vercel.app', publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 60 });
    assert.equal(det.headers['Content-Encoding'], 'aes128gcm');
    assert.match(det.headers.Authorization, /^vapid t=/);
  });
  await test('/api/push/config devuelve solo la clave pública', async () => {
    const res = { setHeader() {}, status() { return this; }, json(j) { this.body = j; return this; } };
    config({}, res);
    assert.equal(res.body.publicKey, vapid.publicKey);
    assert.equal(res.body.listo, true);
    assert.equal(JSON.stringify(res.body).includes(vapid.privateKey), false);
  });
  await test('sin claves en Vercel: 503 con explicación', async () => {
    const priv = process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    const r = await llamar('POST', { secret: SECRET, subscriptions: [], payload: {} });
    process.env.VAPID_PRIVATE_KEY = priv;
    assert.equal(r.code, 503);
  });
}

console.log(`\n${pasaron} ok, ${fallaron} fallas\n`);
process.exit(fallaron ? 1 : 0);
