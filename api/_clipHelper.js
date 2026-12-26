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

        // Sincronizar contacto del titular en Google Contacts (sin bloquear la confirmación del pago)
        try {
          await syncReservationContactToGoogle(resObj.id);
        } catch {
          // ignore contact sync failure
        }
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


const CONTACT_MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const SURNAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'san', 'santa', 'mc', 'mac', 'van', 'von', 'y']);

export function normalizePhone10Server(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length > 10) return digits.slice(-10);
  return digits;
}

export function buildTripContactName({ holderName = '', tourKeyword = '', tourTitle = '', departureDate = '' } = {}) {
  const tokens = String(holderName || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (tokens.length === 0) return '';

  const popSurnameUnit = (arr) => {
    if (!arr.length) return '';
    const unit = [arr.pop()];
    while (arr.length && SURNAME_PARTICLES.has(arr[arr.length - 1].toLowerCase())) {
      unit.unshift(arr.pop());
    }
    return unit.join(' ');
  };

  let firstName = '';
  let firstSurname = '';
  if (tokens.length === 1) {
    firstName = tokens[0];
  } else if (tokens.length === 2) {
    firstName = tokens[0];
    firstSurname = tokens[1];
  } else {
    const work = [...tokens];
    const lastUnit = popSurnameUnit(work);
    if (work.length === 1) {
      firstName = work[0];
      firstSurname = lastUnit;
    } else if (work.length === 0) {
      firstName = tokens[0];
    } else {
      const prevUnit = popSurnameUnit(work);
      if (work.length === 0) {
        firstName = tokens[0];
        firstSurname = lastUnit;
      } else {
        firstName = work[0];
        firstSurname = prevUnit;
      }
    }
  }

  let kw = String(tourKeyword || '').trim().replace(/[^a-zA-Z0-9]/g, '');
  if (!kw) {
    const cleanTitle = String(tourTitle || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const words = cleanTitle.split(/[^a-zA-Z0-9]+/).filter((w) => w.length >= 2);
    kw = (words[0] || 'Tour').slice(0, 8);
  }
  if (kw) {
    kw = kw.charAt(0).toUpperCase() + kw.slice(1);
  }

  let dateCode = '';
  const m = String(departureDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const yy = m[1].slice(2);
    const mm = Number(m[2]);
    if (mm >= 1 && mm <= 12) {
      dateCode = `${CONTACT_MONTHS_ES[mm - 1]}${yy}`;
    }
  }

  const tripCode = `${kw}${dateCode}`.trim();
  return [firstName, firstSurname, tripCode].filter(Boolean).join(' ');
}

export async function syncReservationContactToGoogle(reservationId) {
  const cleanResId = String(reservationId || '').trim();
  if (!cleanResId) return { ok: false, skipped: true, reason: 'reservationId vacío' };

  const resRows = await supabaseRest(
    `reservations?id=eq.${encodeURIComponent(cleanResId)}&select=id,folio,tour_id,tour_title,selected_departure_date,holder_name,phone,email,contact_name&limit=1`
  );
  const resObj = Array.isArray(resRows) && resRows.length > 0 ? resRows[0] : null;
  if (!resObj) {
    return { ok: false, skipped: true, reason: 'Reservación no encontrada' };
  }

  let tourKeyword = '';
  if (resObj.tour_id) {
    try {
      const tourRows = await supabaseRest(
        `tours?id=eq.${encodeURIComponent(resObj.tour_id)}&select=id,title,contact_keyword&limit=1`
      );
      if (Array.isArray(tourRows) && tourRows.length > 0) {
        tourKeyword = String(tourRows[0].contact_keyword || '').trim();
      }
    } catch {
      // ignore if column does not exist yet
    }
  }

  const computedName = buildTripContactName({
    holderName: resObj.holder_name,
    tourKeyword,
    tourTitle: resObj.tour_title,
    departureDate: resObj.selected_departure_date,
  });

  const phone10 = normalizePhone10Server(resObj.phone);
  const webhookUrl = String(process.env.GOOGLE_CONTACTS_WEBHOOK_URL || '').trim();
  const webhookSecret = String(process.env.GOOGLE_CONTACTS_WEBHOOK_SECRET || '').trim();

  let finalContactName = String(resObj.contact_name || '').trim() || computedName;
  let syncedToGoogle = false;
  let existed = false;
  let googleError = '';

  if (webhookUrl && phone10.length === 10 && computedName) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        redirect: 'follow',
        body: JSON.stringify({
          secret: webhookSecret,
          phone: phone10,
          contactName: computedName,
          fullName: String(resObj.holder_name || '').trim(),
          email: String(resObj.email || '').trim(),
          folio: String(resObj.folio || '').trim(),
          tourTitle: String(resObj.tour_title || '').trim(),
          departureDate: String(resObj.selected_departure_date || '').slice(0, 10),
        }),
      });
      const text = await resp.text();
      let gJson = null;
      try {
        gJson = text ? JSON.parse(text) : null;
      } catch {
        gJson = null;
      }
      if (resp.ok && gJson?.ok) {
        syncedToGoogle = true;
        existed = Boolean(gJson.existed);
        if (gJson.contactName) {
          finalContactName = String(gJson.contactName).trim();
        }
      } else if (gJson?.error === 'Unauthorized') {
        googleError =
          'Clave secreta incorrecta: GOOGLE_CONTACTS_WEBHOOK_SECRET en Vercel no coincide con CONTACT_SECRET en Google Apps Script.';
      } else if (!gJson && /<html|<!doctype/i.test(text || '')) {
        googleError =
          'Google Apps Script devolvió una página HTML en lugar de JSON. Verifica que la implementación sea "Aplicación web" con acceso "Cualquier persona" y usa la URL terminada en /exec.';
      } else {
        googleError = gJson?.error || gJson?.reason || `Google Contacts HTTP ${resp.status}`;
      }
    } catch (err) {
      googleError = err?.message || 'Error de conexión con Google Contacts';
    }
  }

  // Guardar contact_name en Supabase para que sea buscable en Todas las reservaciones
  if (finalContactName && finalContactName !== String(resObj.contact_name || '').trim()) {
    try {
      await supabaseRest(`reservations?id=eq.${encodeURIComponent(resObj.id)}`, {
        method: 'PATCH',
        body: { contact_name: finalContactName },
      });
    } catch {
      // ignore if column does not exist yet
    }
  }

  return {
    ok: true,
    syncedToGoogle,
    existed,
    contactName: finalContactName,
    phone10,
    configured: Boolean(webhookUrl),
    googleError,
  };
}
