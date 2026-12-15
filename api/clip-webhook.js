import { syncClipPaymentByRequestId } from './_clipHelper.js';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, service: 'Tours Tehuacán Clip Webhook' });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const paymentRequestId = String(
      body.id || body.payment_request_id || body.resource_id || body.data?.id || ''
    ).trim();

    if (!paymentRequestId) {
      return res.status(200).json({ received: true, ignored: 'sin id' });
    }

    const result = await syncClipPaymentByRequestId(paymentRequestId);
    return res.status(200).json({ received: true, result });
  } catch (err) {
    // Responder 200 o 500 según el error: si faltan credenciales devolvemos 500 para que Clip reintente cuando queden listas
    return res.status(500).json({
      received: false,
      error: err?.message || 'Error procesando webhook de Clip',
    });
  }
}
