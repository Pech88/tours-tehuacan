const CLIP_API_BASE = 'https://api.payclip.com';
const DEFAULT_SITE_URL = 'https://tours-tehuacan.vercel.app';

export function getClipAuthHeader() {
  const apiKey = String(process.env.CLIP_API_KEY || '').trim();
  const apiSecret = String(process.env.CLIP_API_SECRET || '').trim();
  if (!apiKey || !apiSecret) {
    throw new Error(
      'Faltan las variables CLIP_API_KEY y CLIP_API_SECRET en Vercel (Settings -> Environment Variables).'
    );
  }
  const token = Buffer.from(`${apiKey}:${apiSecret}`, 'utf8').toString('base64');
  return `Basic ${token}`;
}

export function getSupabaseServerConfig() {
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || ''
  ).trim();
  if (!url || !serviceKey) {
    throw new Error(
      'Faltan las variables SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (o SUPABASE_SECRET_KEY) en Vercel (Settings -> Environment Variables).'
    );
  }
  return { url, serviceKey };
}

export async function supabaseRest(path, { method = 'GET', body = undefined, prefer = '' } = {}) {
  const { url, serviceKey } = getSupabaseServerConfig();
  const isOpaqueSecretKey = serviceKey.startsWith('sb_secret_');
  const headers = {
    apikey: serviceKey,
    Accept: 'application/json',
  };
  // Las nuevas llaves sb_secret_ no son JWT y solo deben enviarse en el header apikey;
  // las llaves legacy service_role (eyJ...) requieren Authorization: Bearer.
  if (!isOpaqueSecretKey) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (prefer) {
    headers.Prefer = prefer;
  }

  const resp = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }

  if (!resp.ok) {
    const msg = json?.message || json?.error || json?.details || `Supabase HTTP ${resp.status}`;
    throw new Error(msg);
  }
  return json;
}

export function getRequestBaseUrl(req) {
  const explicit = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (explicit) return explicit;
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').trim();
  const proto = String(req?.headers?.['x-forwarded-proto'] || 'https').trim();
  if (host && !host.includes('localhost') && !host.includes('127.0.0.1')) {
    return `${proto}://${host}`;
  }
  return DEFAULT_SITE_URL;
}

export function parseClipReceiptUrl(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str.startsWith('clip:')) return null;
  const rest = str.slice(5);
  const [paymentRequestId, receiptNo = ''] = rest.split('|');
  if (!paymentRequestId) return null;
  return {
    paymentRequestId: paymentRequestId.trim(),
    receiptNo: receiptNo.trim(),
  };
}

export function buildClipReceiptUrl(paymentRequestId, receiptNo = '') {
  const cleanId = String(paymentRequestId || '').trim();
  const cleanRec = String(receiptNo || '').trim();
  return cleanRec ? `clip:${cleanId}|${cleanRec}` : `clip:${cleanId}`;
}

export function computeFinancialStatus(totalAmount, totalPaid) {
  const total = Number(totalAmount) || 0;
  const paid = Number(totalPaid) || 0;
  if (total > 0 && paid === total) return 'Liquidada';
  if (total > 0 && paid > total) return 'Saldo a favor';
  return 'Reservada';
}

export async function createClipCheckoutLink(payload) {
  const auth = getClipAuthHeader();
  const resp = await fetch(`${CLIP_API_BASE}/v2/checkout`, {
    method: 'POST',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await resp.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  return { ok: resp.ok, status: resp.status, data };
}

export async function getClipCheckoutLink(paymentRequestId) {
  const auth = getClipAuthHeader();
  const resp = await fetch(
    `${CLIP_API_BASE}/v2/checkout/${encodeURIComponent(String(paymentRequestId || '').trim())}`,
    {
      method: 'GET',
      headers: {
        Authorization: auth,
        Accept: 'application/json',
      },
    }
  );

  const text = await resp.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!resp.ok) {
    const msg = data?.message || data?.error || `Error al consultar Clip (HTTP ${resp.status})`;
    throw new Error(msg);
  }
  return data;
}

/**
 * Verifica el estado real de un payment_request_id directamente en la API de Clip
 * y actualiza de forma atómica e idempotente reservation_payments + reservations.
 */
export async function syncClipPaymentByRequestId(paymentRequestId, knownPayRow = null) {
  const cleanId = String(paymentRequestId || '').trim();
  if (!cleanId) {
    return { ok: false, error: 'payment_request_id vacío' };
  }

  // 1. Consultar estado real en Clip (nunca confiar solo en redirección o body del webhook)
  const clipData = await getClipCheckoutLink(cleanId);
  const clipStatus = String(clipData?.status || '').toUpperCase();
  const receiptNo = String(clipData?.receipt_no || '').trim();

  // 2. Localizar el registro en reservation_payments
  let payRow = knownPayRow;
  if (!payRow) {
    const rows = await supabaseRest(
      `reservation_payments?receipt_url=like.${encodeURIComponent(`clip:${cleanId}*`)}&order=created_at.desc&limit=1`
    );
    payRow = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }

  if (!payRow) {
    return {
      ok: true,
      found: false,
      paymentRequestId: cleanId,
      clipStatus,
      receiptNo,
      amount: Number(clipData?.amount) || 0,
    };
  }

  const paidAmount =
    Math.round((Number(clipData?.amount) || Number(payRow.reported_amount) || 0) * 100) / 100;

  if (clipStatus === 'CHECKOUT_COMPLETED') {
    const nextReceiptUrl = buildClipReceiptUrl(cleanId, receiptNo);

    // Transición atómica pending -> confirmed (previene doble suma si webhook y cliente llegan al mismo tiempo)
    const updatedRows = await supabaseRest(
      `reservation_payments?id=eq.${encodeURIComponent(payRow.id)}&status=eq.pending`,
      {
        method: 'PATCH',
        prefer: 'return=representation',
        body: {
          status: 'confirmed',
          confirmed_amount: paidAmount,
          receipt_url: nextReceiptUrl,
        },
      }
    );

    const transitioned = Array.isArray(updatedRows) && updatedRows.length > 0;

    if (transitioned) {
      const resRows = await supabaseRest(
        `reservations?id=eq.${encodeURIComponent(payRow.reservation_id)}&select=id,folio,total_amount,total_paid,status&limit=1`
      );
      const resObj = Array.isArray(resRows) && resRows.length > 0 ? resRows[0] : null;
      if (resObj) {
        const wasUnpaidCardDraft =
          String(resObj.status || '').trim().toLowerCase() === 'pendiente_pago_tarjeta';
        const nextPaid = Math.round(((Number(resObj.total_paid) || 0) + paidAmount) * 100) / 100;
        const totalAmt = Number(resObj.total_amount) || 0;
        const nextFinStatus = computeFinancialStatus(totalAmt, nextPaid);
        const nextStatus = nextFinStatus === 'Liquidada' ? 'liquidada' : 'confirmada';

        await supabaseRest(`reservations?id=eq.${encodeURIComponent(resObj.id)}`, {
          method: 'PATCH',
          body: {
            total_paid: nextPaid,
            financial_status: nextFinStatus,
            status: nextStatus,
            // Si era borrador nuevo recien pagado en Clip, aparece como reserva nueva en el panel;
            // si es un abono posterior ya confirmado, queda marcado como revisado.
            reviewed_by_agency: !wasUnpaidCardDraft,
          },
        });
      }
    }

    return {
      ok: true,
      found: true,
      paymentRequestId: cleanId,
      clipStatus,
      confirmed: true,
      newlyConfirmed: transitioned,
      amount: paidAmount,
      receiptNo,
      reservationId: payRow.reservation_id,
    };
  }

  if (clipStatus === 'CHECKOUT_CANCELLED' || clipStatus === 'CHECKOUT_EXPIRED') {
    await supabaseRest(
      `reservation_payments?id=eq.${encodeURIComponent(payRow.id)}&status=eq.pending`,
      {
        method: 'PATCH',
        body: {
          status: 'rejected',
          confirmed_amount: 0,
        },
      }
    );

    return {
      ok: true,
      found: true,
      paymentRequestId: cleanId,
      clipStatus,
      confirmed: false,
      rejected: true,
      amount: paidAmount,
      receiptNo,
      reservationId: payRow.reservation_id,
    };
  }

  return {
    ok: true,
    found: true,
    paymentRequestId: cleanId,
    clipStatus,
    confirmed: false,
    amount: paidAmount,
    receiptNo,
    reservationId: payRow.reservation_id,
  };
}
