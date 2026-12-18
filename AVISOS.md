# App en el celular y avisos de ventas

El panel (`/admin`) se puede instalar como app en el celular y manda una
notificación por cada pedido que entra por la web (y por cada pago acreditado
de Mercado Pago, si se activa).

## Cómo funciona

```
Clienta → "Finalizar pedido" → Apps Script (create_order)
                                   │ guarda el pedido y baja el stock
                                   │ lee la hoja "Avisos" (celulares anotados)
                                   ▼
                         Vercel /api/push/send  (firma con las claves VAPID)
                                   ▼
                Apple / Google  →  notificación en el celular de Yanela
```

- **Archivos:** `admin.webmanifest`, `admin-sw.js` (service worker, solo muestra avisos),
  `js/admin-pwa.js` (pantalla de Configuración), `api/push/send.js`, `api/push/config.js`,
  íconos en `assets/app/`.
- La lista de celulares vive en la hoja **Avisos** (se crea sola). Vercel no guarda nada.
- Si el aviso falla, el pedido se guarda igual.
- Las ventas que se cargan desde el admin no avisan (las hizo ella).

## Puesta en marcha (una sola vez)

1. **Vercel → Settings → Environment Variables** (Production), y después *Redeploy*:
   - `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`: se generan con
     `npx web-push generate-vapid-keys`.
   - `PUSH_SECRET`: una clave larga al azar (32+ caracteres).
2. **Apps Script:** pegar `google-apps-script.gs`.
   - ⚙️ Configuración del proyecto → Propiedades del script → agregar `PUSH_SECRET`
     con **el mismo valor** que en Vercel.
     (Opcional `PUSH_URL` si la tienda cambia de dominio; por defecto
     `https://princess-lov.vercel.app/api/push/send`.)
   - Elegir la función **`autorizarAvisos`** → ▶ Ejecutar → aceptar el permiso
     "Conectarse a un servicio externo". **Hacerlo antes de publicar**: si no, los
     pedidos se guardan pero no avisan.
   - Implementar → Administrar implementaciones → lápiz → **Nueva versión**
     (no "Nueva implementación": la URL tiene que seguir igual).
3. Mergear la rama (Vercel instala `web-push` solo).

## En el iPhone de Yanela (iOS 16.4 o más nuevo)

1. Abrir `https://princess-lov.vercel.app/admin` en **Safari**.
2. Compartir → **Agregar a inicio** → Agregar.
3. Abrir la app **desde el ícono** (usuario y contraseña del panel).
4. Configuración → pegar el **token de administración** (la app instalada no
   comparte memoria con Safari) → Conectar.
5. **🔔 Activar avisos en este celular** → Permitir. Llega un aviso de prueba.

En Android: Chrome → ⋮ → Instalar app, y el mismo paso 5. En la compu también se
pueden activar (Chrome/Edge), sin instalar nada.

## Si no llegan

- Configuración → "Mandar aviso de prueba": el mensaje dice qué falta
  (`PUSH_SECRET`, claves de Vercel, ningún celular anotado).
- iPhone: Ajustes → Notificaciones → PrincessLov → Permitir. Modo Concentración
  también los silencia.
- Si se borra la app del inicio, el celular sale solo de la hoja Avisos en el
  siguiente envío; al reinstalar hay que volver a activar.

## Pruebas

- `node tests/avisos.test.mjs` (Apps Script + `/api/push/send`, 24)
- `python tests/e2e_avisos.py` (navegador con iPhone/compu, 27)
