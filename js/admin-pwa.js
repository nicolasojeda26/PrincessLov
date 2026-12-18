/* ============================================
   ADMIN PWA — Panel instalable + avisos de ventas
   --------------------------------------------
   - Registra el service worker (/admin-sw.js) para poder instalar el
     panel como app y recibir notificaciones.
   - iPhone/iPad: los avisos solo funcionan desde la app instalada
     (Safari → Compartir → Agregar a inicio), con iOS 16.4 o más nuevo.
   - Cada celular que activa los avisos se anota en la hoja "Avisos" de
     la planilla. Cuando entra un pedido de la web, el Apps Script le pide
     a Vercel (/api/push/send) que mande el aviso.
   ============================================ */

const AdminPWA = {
  BANNER_KEY: 'pl_app_banner_oculto',
  RESYNC_KEY: 'pl_push_resync',
  reg: null,
  sub: null,
  publicKey: null,
  servidorListo: null, // null = no se sabe todavía
  instalarEvt: null,
  dispositivos: null,

  /* ---------- Detección ---------- */
  ua() { return navigator.userAgent || ''; },
  esIOS() { return /iphone|ipad|ipod/i.test(this.ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); },
  esAndroid() { return /android/i.test(this.ua()); },
  esCelular() { return this.esIOS() || this.esAndroid(); },
  enSafariIOS() { return this.esIOS() && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|Instagram|FBAN|FBAV/i.test(this.ua()); },
  instalada() {
    try { if (window.matchMedia('(display-mode: standalone)').matches) return true; } catch {}
    return navigator.standalone === true;
  },
  soportaPush() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; },
  permiso() { try { return Notification.permission; } catch { return 'default'; } },
  nombreDispositivo() {
    const ua = this.ua();
    let n = /ipad/i.test(ua) ? 'iPad' : this.esIOS() ? 'iPhone' : this.esAndroid() ? 'Android' : /Mac/i.test(ua) ? 'Mac' : /Windows/i.test(ua) ? 'Compu Windows' : 'Compu';
    if (!this.esCelular()) n += /Edg\//.test(ua) ? ' (Edge)' : /Firefox/.test(ua) ? ' (Firefox)' : /Chrome/.test(ua) ? ' (Chrome)' : /Safari/.test(ua) ? ' (Safari)' : '';
    return n;
  },

  /* ---------- Inicio ---------- */
  async init() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.instalarEvt = e;
      this.render();
    });
    window.addEventListener('appinstalled', () => {
      this.instalarEvt = null;
      AdminApp.toast('¡App instalada! Abrila desde el ícono de PrincessLov');
      this.render();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.limpiarGlobito();
    });
    this.limpiarGlobito();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        if (ev.data && ev.data.tipo === 'abrir') this.abrirDesdeAviso(ev.data.url);
      });
      try {
        this.reg = await navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' });
        if ('PushManager' in window) this.sub = await this.reg.pushManager.getSubscription();
      } catch (err) {
        console.warn('[PWA] No se pudo registrar el service worker:', err);
      }
    }
    this.render();
    this.refrescarSuscripcion();
  },

  /** Tocaron un aviso con el panel abierto: ir a Pedidos y traer lo nuevo */
  abrirDesdeAviso(url) {
    try {
      const hash = new URL(url, location.origin).hash;
      if (hash && location.hash !== hash) location.hash = hash;
    } catch {}
    if (typeof AdminSync !== 'undefined' && AdminSync.habilitado()) AdminSync.sincronizar();
  },

  limpiarGlobito() {
    try { navigator.clearAppBadge && navigator.clearAppBadge(); } catch {}
  },

  async cargarClave() {
    if (this.publicKey) return this.publicKey;
    try {
      const r = await fetch('/api/push/config', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      this.publicKey = d.publicKey || null;
      this.servidorListo = !!d.listo;
    } catch {
      this.servidorListo = null; // sin conexión o sin /api: no lo damos por roto
    }
    return this.publicKey;
  },

  /** Si este celular ya tenía avisos, re-anotarlo una vez por día (por si la planilla lo perdió) */
  async refrescarSuscripcion() {
    if (!this.sub || typeof AdminSync === 'undefined' || !AdminSync.habilitado()) return;
    const hoy = new Date().toISOString().slice(0, 10);
    try { if (localStorage.getItem(this.RESYNC_KEY) === hoy) return; } catch {}
    try {
      await SheetsService.postToAppsScript('push_subscribe', { subscription: this.sub.toJSON(), dispositivo: this.nombreDispositivo() });
      try { localStorage.setItem(this.RESYNC_KEY, hoy); } catch {}
    } catch {}
  },

  /* ---------- Acciones ---------- */
  async instalar() {
    if (!this.instalarEvt) return;
    this.instalarEvt.prompt();
    try { await this.instalarEvt.userChoice; } catch {}
    this.instalarEvt = null;
    this.render();
  },

  async activar() {
    if (!this.soportaPush()) {
      AdminApp.toast(this.esIOS() ? 'En iPhone, abrí el panel desde la app instalada' : 'Este navegador no permite avisos', 'error');
      return;
    }
    if (typeof AdminSync === 'undefined' || !AdminSync.habilitado()) {
      AdminApp.toast('Primero cargá el token de administración (abajo, en Conexión con Google Sheets)', 'error');
      return;
    }
    // El permiso se pide YA, directo del toque: el iPhone no lo muestra si antes se espera otra cosa.
    let permiso = this.permiso();
    if (permiso !== 'granted') {
      try { permiso = await Notification.requestPermission(); } catch { permiso = this.permiso(); }
    }
    if (permiso !== 'granted') {
      AdminApp.toast('Sin permiso no se pueden mandar avisos', 'error');
      this.render();
      return;
    }
    const btn = document.getElementById('btn-avisos-activar');
    if (btn) { btn.disabled = true; btn.textContent = 'Activando…'; }
    try {
      const reg = this.reg || await navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' });
      this.reg = reg;
      await navigator.serviceWorker.ready;
      const clave = await this.cargarClave();
      if (!clave) throw new Error('falta terminar la configuración de avisos en Vercel');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: this.claveABytes(clave) });
      this.sub = sub;
      const r = await SheetsService.postToAppsScript('push_subscribe', { subscription: sub.toJSON(), dispositivo: this.nombreDispositivo() });
      try { localStorage.setItem(this.RESYNC_KEY, new Date().toISOString().slice(0, 10)); } catch {}
      this.dispositivos = null;
      AdminApp.toast('¡Listo! Te mandamos un aviso de prueba');
      await this.probar(true);
      if (r && r.dispositivos) this.cargarDispositivos();
    } catch (err) {
      AdminApp.toast('No se pudieron activar los avisos: ' + (err && err.message || err), 'error');
    } finally {
      if (btn) btn.disabled = false;
      this.render();
    }
  },

  async probar(silencioso = false) {
    try {
      const r = await SheetsService.postToAppsScript('push_test', {});
      if (r.enviados > 0) {
        if (!silencioso) AdminApp.toast(`Aviso enviado a ${r.enviados} ${r.enviados === 1 ? 'dispositivo' : 'dispositivos'}. Llega en unos segundos.`);
      } else if (r.omitido) {
        AdminApp.toast('No se mandó: ' + r.omitido, 'error');
      } else {
        AdminApp.toast('El aviso no llegó a ningún dispositivo. Probá desactivar y activar de nuevo.', 'error');
      }
      return r;
    } catch (err) {
      AdminApp.toast('No se pudo mandar el aviso: ' + (err && err.message || err), 'error');
      return null;
    }
  },

  async desactivar() {
    if (!confirm('¿Dejar de recibir avisos de ventas en este dispositivo?')) return;
    const endpoint = this.sub && this.sub.endpoint;
    try { if (this.sub) await this.sub.unsubscribe(); } catch {}
    this.sub = null;
    try { localStorage.removeItem(this.RESYNC_KEY); } catch {}
    if (endpoint) {
      try { await SheetsService.postToAppsScript('push_unsubscribe', { endpoint }); } catch {}
    }
    this.dispositivos = null;
    AdminApp.toast('Avisos desactivados en este dispositivo');
    this.render();
  },

  async cargarDispositivos() {
    if (typeof AdminSync === 'undefined' || !AdminSync.habilitado()) return;
    try {
      const lista = await SheetsService.postToAppsScript('push_list', {});
      this.dispositivos = Array.isArray(lista) ? lista : [];
    } catch {
      this.dispositivos = null;
    }
    this.pintarDispositivos();
  },

  irAConfig() {
    AdminApp.navigate('settings');
    setTimeout(() => document.getElementById('app-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    return false;
  },

  ocultarBanner() {
    try { localStorage.setItem(this.BANNER_KEY, '1'); } catch {}
    const b = document.getElementById('app-banner');
    if (b) b.hidden = true;
  },

  claveABytes(base64) {
    const pad = '='.repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  },

  /* ---------- Pantalla ---------- */
  render() {
    // La clave pública se pide recién al abrir Configuración (no en cada carga del panel)
    if (!this.publicKey && !this._claveIntentada && document.body.dataset.section === 'settings') {
      this._claveIntentada = true;
      this.cargarClave().then(() => { if (this.publicKey || this.servidorListo !== null) this.render(); });
    }
    this.pintarInstalar();
    this.pintarAvisos();
    this.pintarBanner();
    this.pintarDispositivos();
  },

  iconoCompartir() {
    return '<svg class="ios-share" viewBox="0 0 16 20" aria-label="Compartir" fill="none" stroke="#007AFF" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12.5V1.5M4.5 5 8 1.5 11.5 5"/><path d="M5.5 8H3a1 1 0 0 0-1 1v8.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-2.5"/></svg>';
  },

  pintarInstalar() {
    const el = document.getElementById('app-instalar-estado');
    const paso = document.getElementById('app-step-instalar');
    if (!el) return;
    const ok = this.instalada();
    paso?.classList.toggle('app-step--ok', ok);
    if (ok) {
      el.innerHTML = '<span class="app-ok">✅ Estás usando la app instalada.</span>';
      return;
    }
    if (this.esIOS()) {
      el.innerHTML = (this.enSafariIOS() ? '' : '<p class="app-warn">Abrí esta página en <strong>Safari</strong> para instalarla.</p>') + `
        <ol>
          <li>Tocá el botón <strong>Compartir</strong> ${this.iconoCompartir()} (abajo, o arriba en el iPad).</li>
          <li>Elegí <strong>“Agregar a inicio”</strong> (si no está, deslizá la lista o tocá “Ver más”).</li>
          <li>Tocá <strong>Agregar</strong>. Aparece el ícono de PrincessLov en tu pantalla.</li>
          <li>Abrí la app desde ese ícono y volvé a <strong>Configuración</strong> para el paso 2.</li>
        </ol>
        <p class="form-hint">La app tiene su propia memoria: la primera vez te pide el usuario y la contraseña del panel, y hay que volver a pegar el token de administración.</p>`;
      return;
    }
    if (this.instalarEvt) {
      el.innerHTML = '<button type="button" class="btn btn-primary" onclick="AdminPWA.instalar()">📲 Instalar la app</button>';
      return;
    }
    if (this.esAndroid()) {
      el.innerHTML = '<p>En Chrome: tocá el menú <strong>⋮</strong> → <strong>“Instalar app”</strong> o <strong>“Agregar a la pantalla principal”</strong>.</p>';
      return;
    }
    el.innerHTML = '<p>En la compu es opcional: en Chrome o Edge, tocá el ícono de instalar en la barra de direcciones. Los avisos funcionan igual sin instalarla.</p>';
  },

  pintarAvisos() {
    const el = document.getElementById('app-avisos-estado');
    if (!el) return;
    const btnOn = document.getElementById('btn-avisos-activar');
    const btnTest = document.getElementById('btn-avisos-probar');
    const btnOff = document.getElementById('btn-avisos-desactivar');
    const paso = document.getElementById('app-step-avisos');
    const mostrar = (on, test, off) => {
      if (btnOn) btnOn.hidden = !on;
      if (btnTest) btnTest.hidden = !test;
      if (btnOff) btnOff.hidden = !off;
    };
    const activo = !!this.sub && this.permiso() === 'granted';
    paso?.classList.toggle('app-step--ok', activo);

    if (activo) {
      el.innerHTML = '<span class="app-ok">✅ Este dispositivo recibe un aviso por cada venta de la web.</span>';
      mostrar(false, true, true);
      return;
    }
    if (this.esIOS() && !this.instalada()) {
      el.innerHTML = '<p>En iPhone los avisos funcionan <strong>solo desde la app instalada</strong>. Hacé primero el paso 1.</p>';
      mostrar(false, false, false);
      return;
    }
    if (!this.soportaPush()) {
      el.innerHTML = this.esIOS()
        ? '<p class="app-warn">Tu iPhone necesita <strong>iOS 16.4 o más nuevo</strong> para recibir avisos. Actualizalo en Ajustes → General → Actualización de software.</p>'
        : '<p class="app-warn">Este navegador no permite avisos. Probá con Chrome.</p>';
      mostrar(false, false, false);
      return;
    }
    if (this.permiso() === 'denied') {
      el.innerHTML = this.esIOS()
        ? '<p class="app-warn">Los avisos están bloqueados. Activalos en <strong>Ajustes → Notificaciones → PrincessLov → Permitir notificaciones</strong> y volvé a tocar el botón.</p>'
        : '<p class="app-warn">Los avisos están bloqueados para este sitio. Habilitalos desde el candado 🔒 de la barra de direcciones (o en los ajustes de la app) y volvé a tocar el botón.</p>';
      mostrar(true, false, false);
      return;
    }
    if (typeof AdminSync !== 'undefined' && !AdminSync.habilitado()) {
      el.innerHTML = '<p class="app-warn">Primero cargá el <strong>token de administración</strong> en este dispositivo (abajo, en “Conexión con Google Sheets”).</p>';
      mostrar(false, false, false);
      return;
    }
    if (this.servidorListo === false) {
      el.innerHTML = '<p class="app-warn">⚠️ Falta terminar la configuración de avisos en el servidor (claves en Vercel). Avisale a quien administra la web.</p>';
      mostrar(false, false, false);
      return;
    }
    el.innerHTML = '<p>Tocá el botón y aceptá el permiso. Te llega un aviso de prueba para confirmar.</p>';
    mostrar(true, false, false);
  },

  pintarBanner() {
    const b = document.getElementById('app-banner');
    if (!b) return;
    let oculto = false;
    try { oculto = localStorage.getItem(this.BANNER_KEY) === '1'; } catch {}
    const activo = !!this.sub && this.permiso() === 'granted';
    b.hidden = oculto || activo || !this.esCelular();
    if (b.hidden) return;
    const sub = document.getElementById('app-banner-sub');
    if (sub) sub.textContent = this.instalada() ? 'Activá los avisos en Configuración.' : 'Instalá el panel como app y activá los avisos.';
  },

  pintarDispositivos() {
    const el = document.getElementById('app-dispositivos');
    if (!el) return;
    if (!this.dispositivos) {
      el.textContent = '';
      // Se piden una sola vez, cuando se abre Configuración
      if (this.dispositivos === null && document.body.dataset.section === 'settings' && typeof AdminSync !== 'undefined' && AdminSync.habilitado()) {
        this.dispositivos = undefined;
        this.cargarDispositivos();
      }
      return;
    }
    if (!this.dispositivos.length) { el.textContent = 'Todavía ningún dispositivo recibe avisos.'; return; }
    const nombres = this.dispositivos.map(d => d.dispositivo || 'Dispositivo');
    el.textContent = `Reciben avisos (${nombres.length}): ${nombres.join(', ')}.`;
  },
};

window.addEventListener('admin:ready', () => {
  // Al entrar a Configuración o cargar el token, refrescar el estado (permiso, token, dispositivos)
  const nav = AdminApp.navigate.bind(AdminApp);
  AdminApp.navigate = (section) => {
    const r = nav(section);
    if (AdminApp.currentSection === 'settings') { AdminPWA.dispositivos = null; AdminPWA._claveIntentada = false; AdminPWA.render(); }
    return r;
  };
  if (typeof AdminSync !== 'undefined' && AdminSync.guardarToken) {
    const guardar = AdminSync.guardarToken.bind(AdminSync);
    AdminSync.guardarToken = (...args) => {
      const r = guardar(...args);
      AdminPWA.dispositivos = null;
      AdminPWA.render();
      AdminPWA.refrescarSuscripcion();
      return r;
    };
  }
  AdminPWA.init();
});
