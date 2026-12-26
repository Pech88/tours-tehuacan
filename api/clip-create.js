import {
  buildClipReceiptUrl,
  createClipCheckoutLink,
  getRequestBaseUrl,
  supabaseRest,
} from './_clipHelper.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const reservationId = String(body.reservationId || '').trim();
    const folio = String(body.folio || '').trim().toUpperCase();
    const paymentType = body.paymentType === 'abono' ? 'abono' : 'anticipo';
    const rawAmount = Number(body.amount);

    if (!reservationId || !folio) {
      return res.status(400).json({ error: 'Faltan reservationId y folio para crear el cobro.' });
    }
    if (!Number.isFinite(rawAmount) || rawAmount < 1) {
      return res.status(400).json({ error: 'El monto a cobrar con tarjeta debe ser mayor o igual a $1.00 MXN.' });
    }

    const amount = Math.round(rawAmount * 100) / 100;

    // 1. Verificar que la reservación exista y coincida con el folio
    const resRows = await supabaseRest(
      `reservations?id=eq.${encodeURIComponent(reservationId)}&select=id,folio,tour_id,tour_title,holder_name,total_amount,total_paid&limit=1`
    );
    const reservation = Array.isArray(resRows) && resRows.length > 0 ? resRows[0] : null;
    if (!reservation || String(reservation.folio || '').trim().toUpperCase() !== folio) {
      return res.status(404).json({ error: 'No se encontró la reservación indicada.' });
    }

    const totalAmt = Number(reservation.total_amount) || 0;
    const paidAmt = Number(reservation.total_paid) || 0;
    const remainingAmt = Math.max(0, Math.round((totalAmt - paidAmt) * 100) / 100);

    if (remainingAmt > 0 && amount > remainingAmt + 1) {
      return res.status(400).json({
        error: `El monto ($${amount.toFixed(2)}) excede el saldo pendiente de tu reservación ($${remainingAmt.toFixed(2)}).`,
      });
    }

    const baseUrl = getRequestBaseUrl(req);
    const kindLabel = paymentType === 'abono' ? 'Abono' : 'Anticipo';
    const cleanTitle = String(reservation.tour_title || 'Tours Tehuacan')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9\s\-.:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const purchaseDesc = `${kindLabel} ${reservation.folio} - ${cleanTitle}`.slice(0, 200);

    // Payload mínimo oficial de Clip Checkout v2:
    // Usa directamente las preferencias de tu cuenta Clip (tarjetas crédito/débito, sin efectivo en tiendas y máx. 3 MSI)
    // evitando campos opcionales que provocan internalError/handle_payment_error en pago.clip.mx/v3.
    const payload = {
      amount,
      currency: 'MXN',
      purchase_description: purchaseDesc,
      redirection_url: {
        success: `${baseUrl}/?folio=${encodeURIComponent(reservation.folio)}&clip_return=success`,
        error: `${baseUrl}/?folio=${encodeURIComponent(reservation.folio)}&clip_return=error`,
        default: `${baseUrl}/?folio=${encodeURIComponent(reservation.folio)}&clip_return=pending`,
      },
      webhook_url: `${baseUrl}/api/clip-webhook`,
    };

    // 2. Crear link de pago en Clip
    const clipResp = await createClipCheckoutLink(payload);

    if (!clipResp.ok || !clipResp.data?.payment_request_url || !clipResp.data?.payment_request_id) {
      const errDetail =
        clipResp.data?.message ||
        clipResp.data?.error ||
        clipResp.data?.detail ||
        `Clip devolvió HTTP ${clipResp.status}`;
      return res.status(502).json({
        error: `No se pudo crear el enlace de pago en Clip: ${errDetail}`,
      });
    }

    const paymentRequestId = String(clipResp.data.payment_request_id).trim();
    const paymentRequestUrl = String(clipResp.data.payment_request_url).trim();

    // 3. Registrar el intento pendiente en reservation_payments para rastreo y confirmación automática
    await supabaseRest('reservation_payments', {
      method: 'POST',
      body: [
        {
          reservation_id: reservation.id,
          reported_amount: amount,
          confirmed_amount: 0,
          receipt_url: buildClipReceiptUrl(paymentRequestId),
          payment_type: paymentType,
          status: 'pending',
        },
      ],
    });

    return res.status(200).json({
      ok: true,
      payment_request_id: paymentRequestId,
      payment_request_url: paymentRequestUrl,
      status: clipResp.data.status || 'CHECKOUT_CREATED',
    });
  } catch (err) {
    return res.status(500).json({
      error: err?.message || 'Error interno al generar el pago con Clip.',
    });
  }
}
