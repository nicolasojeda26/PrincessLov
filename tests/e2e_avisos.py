# App instalable + avisos de ventas (dic/2026), con el Apps Script real (tests/gas-sim.cjs).
#   python tests/e2e_avisos.py
# Cubre: manifest e íconos, service worker, pantalla de iPhone sin instalar / instalada,
# activar avisos -> hoja Avisos + aviso de prueba, pedido de la web -> aviso a Vercel,
# un push que llega al service worker se muestra como notificación, desactivar, compu.
import os, sys, json, re, time, subprocess, urllib.request, atexit, struct
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
webport, gasport, label = '8776', '8777', 'avisos'
SECRET = 'secreto-de-prueba-avisos-123'
env = dict(os.environ, SIM_PUSH_SECRET=SECRET)
_procs = [subprocess.Popen([sys.executable, '-m', 'http.server', webport], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
          subprocess.Popen(['node', os.path.join(root, 'tests', 'gas-sim.cjs'), os.path.join(root, 'google-apps-script.gs'), gasport], stdout=subprocess.DEVNULL, env=env)]
atexit.register(lambda: [p.terminate() for p in _procs])
time.sleep(1.5)
SIM = f"http://127.0.0.1:{gasport}"
BASE = f"http://127.0.0.1:{webport}"
TOKEN = 'token-de-prueba-1234567890'
VAPID = json.loads(subprocess.check_output(['node', '-e', "console.log(JSON.stringify(require('web-push').generateVAPIDKeys()))"], cwd=root))
results = []; errors = []
def check(n, c, extra=''):
    results.append((n, bool(c))); print(('OK  ' if c else 'FAIL') + f" [{label}] {n} {extra}")
def ctl(**kw):
    r = urllib.request.urlopen(urllib.request.Request(SIM + '/__ctl', data=json.dumps(kw).encode(), method='POST'))
    return json.loads(r.read())
def gas(route, request):
    url = request.url
    q = url.split('?', 1)[1] if '?' in url else ''
    req = urllib.request.Request(SIM + '/exec' + ('?' + q if q else ''), data=(request.post_data or '').encode() if request.method == 'POST' else None, method=request.method)
    try:
        r = urllib.request.urlopen(req, timeout=30); body = r.read(); st = r.status
    except urllib.error.HTTPError as e:
        body = e.read(); st = e.code
    route.fulfill(status=st, content_type='application/json', body=body)

IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
# En Chromium, pushManager.subscribe necesita el servicio de Google (sin red acá):
# se reemplaza por una suscripción con claves reales y endpoint de Apple.
FAKE_SUB = """
(() => {
  if (!window.PushManager) return;
  const sub = { endpoint: 'https://web.push.apple.com/QOprueba123', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
  let actual = null;
  const mk = () => ({ endpoint: sub.endpoint, toJSON: () => sub, unsubscribe: async () => { actual = null; return true; } });
  PushManager.prototype.getSubscription = async function () { return actual; };
  PushManager.prototype.subscribe = async function (o) { window.__clave = o.applicationServerKey && o.applicationServerKey.length; actual = mk(); return actual; };
})();
"""
def contexto(b, movil=True, instalada=False, token=True):
    kw = dict(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, is_mobile=True, has_touch=True, device_scale_factor=2) if movil else dict(viewport={"width": 1280, "height": 900})
    ctx = b.new_context(**kw)
    ctx.grant_permissions(['notifications'], origin=BASE)
    ctx.route(re.compile(r"https://script\.google\.com/.*"), gas)
    ctx.route(re.compile(r".*(criptoya|dolarapi|bluelytics).*"), lambda r, q: r.fulfill(status=200, content_type='application/json', body='{"venta":1200,"blue":{"value_sell":1200}}'))
    ctx.route(re.compile(r".*/api/push/config$"), lambda r, q: r.fulfill(status=200, content_type='application/json', body=json.dumps({"publicKey": VAPID['publicKey'], "listo": True})))
    init = "window.confirm=()=>true;window.open=()=>({});"
    if token: init += f"try{{localStorage.setItem('pl_admin_token','{TOKEN}')}}catch(e){{}}"
    if instalada: init += "Object.defineProperty(navigator,'standalone',{get:()=>true});"
    ctx.add_init_script(init + FAKE_SUB)
    return ctx
def abrir(ctx, tag, hash=''):
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(f"[{tag}] {e}"))
    pg.goto(BASE + "/admin.html" + hash)
    pg.wait_for_function("typeof AdminPWA!=='undefined' && document.getElementById('app-instalar-estado').innerHTML.length>0", timeout=20000)
    pg.wait_for_timeout(600)
    return pg

def png_size(path):
    with open(path, 'rb') as f: d = f.read(24)
    return struct.unpack('>II', d[16:24])

with sync_playwright() as p:
    b = p.chromium.launch(channel='chromium')

    # --- Manifest e íconos ---
    m = json.loads(urllib.request.urlopen(BASE + '/admin.webmanifest').read())
    check('manifest: standalone, scope /admin, arranca en el panel', m['display'] == 'standalone' and m['scope'] == '/admin' and m['start_url'].startswith('/admin'))
    tam = {i['src']: png_size(os.path.join(root, i['src'].lstrip('/'))) for i in m['icons']}
    check('manifest: íconos 192 y 512 (+ maskable) existen con su tamaño', tam['/assets/app/icon-192.png'] == (192, 192) and tam['/assets/app/icon-512.png'] == (512, 512) and any(i.get('purpose') == 'maskable' for i in m['icons']), str(tam))
    check('ícono de iPhone 180x180', png_size(os.path.join(root, 'assets/app/apple-touch-icon.png')) == (180, 180))
    html = open(os.path.join(root, 'admin.html'), encoding='utf8').read()
    check('admin.html enlaza manifest y apple-touch-icon', 'rel="manifest" href="/admin.webmanifest"' in html and 'apple-touch-icon' in html)

    # --- 1) iPhone en Safari, sin instalar ---
    ctx = contexto(b, movil=True, instalada=False)
    pg = abrir(ctx, 'iphone-safari')
    check('iPhone sin instalar: banner en Inicio', pg.is_visible('#app-banner'))
    pg.click('#app-banner .btn')
    pg.wait_for_timeout(400)
    check('el banner lleva a Configuración', pg.evaluate("document.body.dataset.section") == 'settings')
    txt = pg.inner_text('#app-instalar-estado')
    check('iPhone sin instalar: explica Compartir → Agregar a inicio', 'Compartir' in txt and 'Agregar a inicio' in txt, txt[:80])
    check('iPhone sin instalar: avisos solo desde la app instalada', 'solo desde la app instalada' in pg.inner_text('#app-avisos-estado') and not pg.is_visible('#btn-avisos-activar'))
    sw = pg.evaluate("navigator.serviceWorker.getRegistration('/admin').then(r=>r&&r.scope)")
    check('service worker registrado con alcance /admin', bool(sw) and sw.endswith('/admin'), str(sw))
    pg.screenshot(path='/tmp/avisos-iphone-safari.png', full_page=False)
    ctx.close()

    # --- 2) App instalada en el iPhone, sin token todavía ---
    ctx = contexto(b, movil=True, instalada=True, token=False)
    pg = abrir(ctx, 'iphone-app-sin-token', '#configuracion')
    check('app instalada: paso 1 en verde', 'app instalada' in pg.inner_text('#app-instalar-estado') and 'app-step--ok' in pg.get_attribute('#app-step-instalar', 'class'))
    check('app instalada sin token: pide cargar el token primero', 'token de administración' in pg.inner_text('#app-avisos-estado'))
    pg.fill('#set-admin-token', TOKEN); pg.click("button:has-text('Conectar')"); pg.wait_for_timeout(1500)
    check('al cargar el token aparece el botón Activar', pg.is_visible('#btn-avisos-activar'))
    ctx.close()

    # --- 3) App instalada con token: activar avisos ---
    ctx = contexto(b, movil=True, instalada=True)
    pg = abrir(ctx, 'iphone-app', '#configuracion')
    pg.screenshot(path='/tmp/avisos-iphone-app-antes.png')
    pg.click('#btn-avisos-activar')
    pg.wait_for_function("!document.getElementById('btn-avisos-probar').hidden", timeout=15000)
    pg.wait_for_timeout(800)
    s = ctl()
    check('activar: el celular queda en la hoja Avisos como iPhone', len(s['avisos']) == 1 and s['avisos'][0]['dispositivo'] == 'iPhone', str(s['avisos']))
    check('activar: usa la clave pública de Vercel (65 bytes)', pg.evaluate("window.__clave") == 65)
    check('activar: manda un aviso de prueba por Vercel con el secreto', len(s['push']) == 1 and s['push'][0]['body']['payload']['tag'] == 'prueba' and s['push'][0]['body']['secret'] == SECRET)
    check('activar: queda en verde con Probar y Desactivar', 'recibe un aviso' in pg.inner_text('#app-avisos-estado') and pg.is_visible('#btn-avisos-desactivar') and not pg.is_visible('#btn-avisos-activar'))
    pg.wait_for_timeout(500)
    check('lista de dispositivos que reciben avisos', 'iPhone' in pg.inner_text('#app-dispositivos'), pg.inner_text('#app-dispositivos'))
    pg.screenshot(path='/tmp/avisos-iphone-app-activo.png')
    pg.click('#btn-avisos-probar'); pg.wait_for_timeout(1200)
    check('botón Probar manda otro aviso', len(ctl()['push']) == 2)

    # --- 4) Entra un pedido de la web -> aviso ---
    pedido = {"action": "create_order", "order": {"id": "PL-261218-4321", "cliente": "Sofía Benítez", "telefono": "3757445566", "total": 32500,
              "items": [{"productoId": "p2", "nombre": "Top Luna", "variante": "Rosa / S", "cantidad": 2, "precioUnitario": 16250}]}}
    r = json.loads(urllib.request.urlopen(urllib.request.Request(SIM + '/exec', data=json.dumps(pedido).encode(), method='POST')).read())
    s = ctl()
    ult = s['push'][-1]['body']['payload']
    check('pedido de la web: se guarda y dispara el aviso', r.get('success') and ult['title'] == '🛍️ ¡Nueva venta! $32.500', ult['title'])
    check('el aviso dice quién y qué compró', ult['body'] == 'Sofía Benítez · 2 prendas: Top Luna (Rosa / S)', ult['body'])
    check('el aviso abre Pedidos', ult['url'] == '/admin#pedidos')

    # --- 5) El push llega al service worker -> notificación visible ---
    cdp = ctx.new_cdp_session(pg)
    cdp.send('ServiceWorker.enable')
    pg.wait_for_timeout(500)
    reg_id = pg.evaluate("navigator.serviceWorker.ready.then(()=>1)")
    regs = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', lambda e: regs.extend(e['registrations']))
    cdp.send('ServiceWorker.disable'); cdp.send('ServiceWorker.enable'); pg.wait_for_timeout(800)
    rid = next((x['registrationId'] for x in regs if x['scopeURL'].endswith('/admin')), None)
    cdp.send('ServiceWorker.deliverPushMessage', {'origin': BASE + '/', 'registrationId': rid, 'data': json.dumps(ult)})
    pg.wait_for_timeout(1500)
    notis = pg.evaluate("navigator.serviceWorker.ready.then(r=>r.getNotifications()).then(n=>n.map(x=>({t:x.title,b:x.body,tag:x.tag,url:x.data&&x.data.url})))")
    check('el service worker muestra la notificación de la venta', any(n['t'] == ult['title'] and n['tag'] == 'PL-261218-4321' and n['url'] == '/admin#pedidos' for n in notis), str(notis))

    # --- 6) Desactivar ---
    pg.click('#btn-avisos-desactivar'); pg.wait_for_timeout(1500)
    check('desactivar: sale de la hoja Avisos y vuelve el botón Activar', ctl()['avisos'] == [] and pg.is_visible('#btn-avisos-activar'))
    ctx.close()

    # --- 7) Compu ---
    ctx = contexto(b, movil=False)
    pg = abrir(ctx, 'compu', '#configuracion')
    check('compu: sin banner y con texto de instalación opcional', not pg.is_visible('#app-banner') and 'opcional' in pg.inner_text('#app-instalar-estado'))
    check('compu: se pueden activar avisos', pg.is_visible('#btn-avisos-activar'))
    pg.screenshot(path='/tmp/avisos-compu.png')
    ctx.close()

    # --- 8) Servidor sin claves ---
    ctx = contexto(b, movil=True, instalada=True)
    ctx.route(re.compile(r".*/api/push/config$"), lambda r, q: r.fulfill(status=200, content_type='application/json', body='{"publicKey":null,"listo":false}'))
    pg = abrir(ctx, 'sin-claves', '#configuracion')
    pg.wait_for_timeout(800)
    check('sin claves en Vercel: lo avisa y no ofrece activar', 'Vercel' in pg.inner_text('#app-avisos-estado') and not pg.is_visible('#btn-avisos-activar'))
    ctx.close()

    b.close()

check('sin errores de JavaScript', not errors, str(errors[:3]))
ok = sum(1 for _, c in results if c)
print(f"\n{ok}/{len(results)} OK")
sys.exit(0 if ok == len(results) else 1)
