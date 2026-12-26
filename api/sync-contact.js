import { syncReservationContactToGoogle } from './_clipHelper.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const reservationId = String(body.reservationId || '').trim();
    if (!reservationId) {
      return res.status(400).json({ error: 'Falta reservationId.' });
    }

    const result = await syncReservationContactToGoogle(reservationId);
    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Error al sincronizar el contacto en Google.',
    });
  }
}
