/**
 * GET /api/push/config
 * Devuelve la clave PÚBLICA de avisos que necesita el celular para
 * suscribirse. La privada nunca sale del servidor.
 */
export default function handler(req, res) {
  const publicKey = process.env.VAPID_PUBLIC_KEY || null;
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ publicKey, listo: !!(publicKey && process.env.VAPID_PRIVATE_KEY && process.env.PUSH_SECRET) });
}
