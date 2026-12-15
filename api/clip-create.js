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
      `reservations?id=eq.${encodeURIComponent(reservationId)}&select=id,folio,tour_id,tour_title,holder_name,total_amount,total_paid,package_selections&limit=1`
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

    // 2. Verificar si el tour ofrece 3 MSI (máximo 3 MSI, y Clip exige mínimo $300 MXN para MSI)
    let offers3Msi = body.offers3Msi !== undefined ? Boolean(body.offers3Msi) : true;
    if (reservation.tour_id) {
      try {
        const tourRows = await supabaseRest(
          `tours?id=eq.${encodeURIComponent(reservation.tour_id)}&select=id,packages&limit=1`
        );
        const tourObj = Array.isArray(tourRows) && tourRows.length > 0 ? tourRows[0] : null;
        if (tourObj && Array.isArray(tourObj.packages) && tourObj.packages.length > 0) {
          const pkg0 = tourObj.packages[0];
          if (pkg0?.offers_3msi !== undefined && pkg0?.offers_3msi !== null) {
            offers3Msi = Boolean(pkg0.offers_3msi);
          } else if (pkg0?.is_concert) {
            offers3Msi = false;
          }
        }
      } catch {
        // Usar valor enviado desde el cliente si no se pudo consultar tours
      }
    }

    const allow3Msi = Boolean(offers3Msi) && amount >= 300;
    const baseUrl = getRequestBaseUrl(req);
    const kindLabel = paymentType === 'abono' ? 'Abono' : 'Anticipo';
    const purchaseDesc = `${kindLabel} ${reservation.folio} · ${reservation.tour_title || 'Tours Tehuacán'}`.slice(
      0,
      250
    );
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const buildPayload = (includeEmptyInstallments = false) => ({
      amount,
      currency: 'MXN',
      purchase_description: purchaseDesc,
      expires_at: expiresAt,
      redirection_url: {
        success: `${baseUrl}/?folio=${encodeURIComponent(reservation.folio)}&clip_return=success`,
        error: `${baseUrl}/?folio=${encodeURIComponent(reservation.folio)}&clip_return=error`,
        default: `${baseUrl}/?folio=${encodeURIComponent(reservation.folio)}&clip_return=pending`,
      },
      webhook_url: `${baseUrl}/api/clip-webhook`,
      override_settings: {
        locale: 'es-MX',
      },
      custom_payment_options: {
        // Solo pagos con tarjeta (débito y crédito), sin OXXO/efectivo
        payment_method_types: ['debit', 'credit'],
        ...(allow3Msi
          ? { installments_msi: [3] }
          : includeEmptyInstallments
          ? { installments_msi: [] }
          : {}),
      },
      metadata: {
        external_reference: `${reservation.folio}:${paymentType}`,
      },
    });

    // 3. Crear link de pago en Clip (si no ofrece 3 MSI intentamos primero con [] y si Clip rechaza [], reintentamos omitiendo el campo)
    let clipResp = await createClipCheckoutLink(buildPayload(!allow3Msi));
    if (!clipResp.ok && !allow3Msi && clipResp.status === 400) {
      clipResp = await createClipCheckoutLink(buildPayload(false));
    }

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

    // 4. Registrar el intento pendiente en reservation_payments para rastreo y confirmación automática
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
      allow_3msi: allow3Msi,
    });
  } catch (err) {
    return res.status(500).json({
      error: err?.message || 'Error interno al generar el pago con Clip.',
    });
  }
}
