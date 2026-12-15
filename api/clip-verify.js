import {
  parseClipReceiptUrl,
  supabaseRest,
  syncClipPaymentByRequestId,
} from './_clipHelper.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const paymentRequestId = String(body.paymentRequestId || '').trim();
    const reservationId = String(body.reservationId || '').trim();
    const folio = String(body.folio || '').trim().toUpperCase();

    if (paymentRequestId) {
      const result = await syncClipPaymentByRequestId(paymentRequestId);
      return res.status(200).json({
        ok: true,
        confirmedCount: result.confirmed ? 1 : 0,
        newlyConfirmedCount: result.newlyConfirmed ? 1 : 0,
        results: [result],
      });
    }

    let targetResId = reservationId;
    if (!targetResId && folio) {
      const resRows = await supabaseRest(
        `reservations?folio=ilike.${encodeURIComponent(folio)}&select=id,folio&limit=1`
      );
      if (Array.isArray(resRows) && resRows.length > 0) {
        targetResId = resRows[0].id;
      }
    }

    if (!targetResId) {
      return res.status(404).json({ error: 'No se encontró la reservación para verificar pagos Clip.' });
    }

    const pendingRows = await supabaseRest(
      `reservation_payments?reservation_id=eq.${encodeURIComponent(targetResId)}&status=eq.pending&receipt_url=like.${encodeURIComponent('clip:*')}&order=created_at.desc`
    );

    const results = [];
    for (const row of Array.isArray(pendingRows) ? pendingRows : []) {
      const parsed = parseClipReceiptUrl(row.receipt_url);
      if (!parsed?.paymentRequestId) continue;
      try {
        const synced = await syncClipPaymentByRequestId(parsed.paymentRequestId, row);
        results.push(synced);
      } catch (err) {
        results.push({
          ok: false,
          paymentRequestId: parsed.paymentRequestId,
          error: err?.message || 'Error al consultar Clip',
        });
      }
    }

    const confirmedCount = results.filter((r) => r.confirmed).length;
    const newlyConfirmedCount = results.filter((r) => r.newlyConfirmed).length;

    return res.status(200).json({
      ok: true,
      checkedCount: results.length,
      confirmedCount,
      newlyConfirmedCount,
      results,
    });
  } catch (err) {
    return res.status(500).json({
      error: err?.message || 'No se pudo verificar el estado del pago en Clip.',
    });
  }
}
