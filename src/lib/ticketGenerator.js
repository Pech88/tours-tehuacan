import { BRAND_INFO } from './supabase';

// ============================================================================
// 1. Folio aleatorio seguro + Enlace directo de reservación
// ============================================================================
const FOLIO_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // Sin 0/O/1/I para evitar confusión

export function generateSecureFolio(prefix = 'TT') {
  const year = new Date().getFullYear();
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(Math.random() * FOLIO_ALPHABET.length);
    code += FOLIO_ALPHABET[idx];
  }
  return `${prefix}-${year}-${code}`;
}

export const PRODUCTION_BASE_URL = 'https://tours-tehuacan.vercel.app/';

export function buildReservationDirectLink(folio, explicitBaseUrl = '') {
  const cleanFolio = String(folio || '').trim();
  let base = String(explicitBaseUrl || '').trim();
  if (!base) {
    if (typeof window !== 'undefined' && window.location?.origin) {
      const host = String(window.location.hostname || '').toLowerCase();
      // Si se genera desde localhost en PC, usar la URL pública para que cualquier celular pueda abrir el QR/enlace
      if (host === 'localhost' || host === '127.0.0.1') {
        base = PRODUCTION_BASE_URL;
      } else {
        base = `${window.location.origin}${window.location.pathname || '/'}`;
      }
    } else {
      base = PRODUCTION_BASE_URL;
    }
  }
  if (!cleanFolio) return base;
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}folio=${encodeURIComponent(cleanFolio)}`;
}

/**
 * Copia texto al portapapeles de forma confiable en HTTPS, HTTP local (192.168.x.x)
 * y navegadores internos de Facebook, Instagram o WhatsApp en Android/iOS.
 */
export async function copyTextReliable(rawValue) {
  const text = String(rawValue ?? '');
  if (!text) return false;

  // 1. Intento moderno (HTTPS / contextos seguros)
  if (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Continuar al respaldo clásico
    }
  }

  // 2. Respaldo compatible con HTTP local y navegadores internos móviles (Android/iOS)
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    textarea.style.fontSize = '16px'; // Evita zoom automático en iOS Safari
    document.body.appendChild(textarea);

    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return Boolean(ok);
  } catch {
    return false;
  }
}

function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '');
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1)
  );
}

function dataUrlToBlobSync(dataUrl) {
  const raw = String(dataUrl || '').trim();
  const parts = raw.split(',');
  if (parts.length < 2) return null;
  const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function triggerBlobDownload(blob, filename) {
  if (!blob || typeof document === 'undefined') return false;
  const blobUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename || 'imagen.png';
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
    }, 60000);
    return true;
  } catch {
    try {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
    } catch {
      // ignore
    }
    return false;
  }
}

/**
 * Descarga imágenes generadas en Canvas (data:image/...) de forma confiable en iOS Safari,
 * Android y PC. En iOS evita el error del diálogo "data:" abriendo la hoja nativa para
 * "Guardar imagen" en Fotos (o usando Blob URL como respaldo).
 */
export async function downloadImageReliable(
  imageUrl,
  filename = 'Tours-Tehuacan.png',
  { preferShareOnIos = true, shareTitle = '' } = {}
) {
  const raw = String(imageUrl || '').trim();
  if (!raw || typeof window === 'undefined') return false;

  let blob = null;
  try {
    if (raw.startsWith('data:')) {
      blob = dataUrlToBlobSync(raw);
    } else {
      const res = await fetch(raw);
      blob = await res.blob();
    }
  } catch {
    blob = null;
  }

  if (
    blob &&
    preferShareOnIos &&
    isIosDevice() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    typeof File !== 'undefined'
  ) {
    try {
      const file = new File([blob], filename, { type: blob.type || 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: shareTitle || filename,
        });
        return true;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return false;
      }
      // Si falla compartir en iOS, continuar al respaldo con Blob URL
    }
  }

  if (blob) {
    return triggerBlobDownload(blob, filename);
  }

  // Respaldo final si no se pudo construir Blob
  const link = document.createElement('a');
  link.href = raw;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}

/**
 * Comparte una imagen generada en Canvas usando la hoja nativa del celular (iOS/Android)
 * sin perder la activación de gesto del usuario, con respaldo a descarga por Blob URL.
 */
export async function shareImageReliable(
  imageUrl,
  { filename = 'Historia-Tours-Tehuacan.png', title = '', text = '' } = {}
) {
  const raw = String(imageUrl || '').trim();
  if (!raw || typeof window === 'undefined') return false;

  let blob = null;
  try {
    if (raw.startsWith('data:')) {
      blob = dataUrlToBlobSync(raw);
    } else {
      const res = await fetch(raw);
      blob = await res.blob();
    }
  } catch {
    blob = null;
  }

  if (
    blob &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    typeof File !== 'undefined'
  ) {
    try {
      const file = new File([blob], filename, { type: blob.type || 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        const shareData = { files: [file] };
        if (title) shareData.title = title;
        if (text) shareData.text = text;
        await navigator.share(shareData);
        return true;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return false;
      }
    }
  }

  return downloadImageReliable(raw, filename, {
    preferShareOnIos: false,
    shareTitle: title || filename,
  });
}

// ============================================================================
// 2. Mensajes de confirmación (WhatsApp y Correo) con Folio + Enlace directo
// ============================================================================
function formatWhatsAppPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length === 10 ? `52${digits}` : digits;
}

function formatMoney(value) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
  }).format(num);
}

function formatDateDMYLocal(isoStr) {
  if (!isoStr) return '';
  const raw = String(isoStr).trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  const dmyMatch = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[1]}/${dmyMatch[2]}/${dmyMatch[3]}`;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function buildConfirmationMessageText({
  folio = '',
  holderName = '',
  tourTitle = '',
  departureDate = '',
  seats = 1,
  totalAmount = 0,
  reportedDeposit = 0,
  totalPaid = null,
  reservationUrl = '',
  brandInfo = BRAND_INFO,
}) {
  const link = reservationUrl || buildReservationDirectLink(folio);
  const agencyName = brandInfo?.agencyName || 'Tours Tehuacán';
  const lines = [
    `¡Hola ${holderName || 'viajero'}! Gracias por reservar con ${agencyName}.`,
    `• Folio de reservación: ${folio || 'Por asignar'}`,
    `• Viaje: ${tourTitle || 'Tour'}${departureDate ? ` (${formatDateDMYLocal(departureDate)})` : ''}`,
    `• Asientos: ${seats || 1}`,
  ];

  if (Number(totalAmount) > 0) {
    lines.push(`• Total del viaje: ${formatMoney(totalAmount)}`);
  }
  if (totalPaid !== null && totalPaid !== undefined) {
    lines.push(`• Total abonado confirmado: ${formatMoney(totalPaid)}`);
    const rem = Math.max(0, (Number(totalAmount) || 0) - (Number(totalPaid) || 0));
    lines.push(
      rem === 0 && Number(totalAmount) > 0
        ? '• Estado: Liquidada ($0.00 pendiente)'
        : `• Saldo pendiente: ${formatMoney(rem)}`
    );
  } else if (Number(reportedDeposit) > 0) {
    lines.push(`• Anticipo enviado a revisión: ${formatMoney(reportedDeposit)}`);
  }

  if (folio) {
    lines.push('');
    lines.push('Consulta, actualiza o registra abonos a tu reservación en cualquier momento desde tu enlace privado:');
    lines.push(link);
  }

  return lines.join('\n');
}

export function buildWhatsAppConfirmationUrl(params = {}) {
  const targetPhone = formatWhatsAppPhone(params.phone || BRAND_INFO.phone || '2381280864');
  const text = params.message || buildConfirmationMessageText(params);
  return `https://wa.me/${targetPhone}?text=${encodeURIComponent(text)}`;
}

export function buildEmailConfirmationUrl(params = {}) {
  const to = String(params.email || '').trim();
  const folio = String(params.folio || '').trim();
  const agencyName = params.brandInfo?.agencyName || BRAND_INFO.agencyName || 'Tours Tehuacán';
  const subject =
    params.subject ||
    `Confirmación de reservación ${folio ? `(${folio})` : ''} - ${agencyName}`;
  const body = params.message || buildConfirmationMessageText(params);
  const query = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to,
    su: subject,
    body,
  });
  return `https://mail.google.com/mail/?${query.toString()}`;
}

// ============================================================================
// 3. Generador nativo de Código QR ISO/IEC 18004 (Modo Byte, Nivel M, v1..v10)
//    100% puro JS, cero dependencias externas, verificado para escaneo móvil
// ============================================================================
const QR_M_SPECS = {
  1:  { ecPerBlock: 10, blocks: [[1, 16]], align: [] },
  2:  { ecPerBlock: 16, blocks: [[1, 28]], align: [6, 18] },
  3:  { ecPerBlock: 26, blocks: [[1, 44]], align: [6, 22] },
  4:  { ecPerBlock: 18, blocks: [[2, 32]], align: [6, 26] },
  5:  { ecPerBlock: 24, blocks: [[2, 43]], align: [6, 30] },
  6:  { ecPerBlock: 16, blocks: [[4, 27]], align: [6, 34] },
  7:  { ecPerBlock: 18, blocks: [[4, 31]], align: [6, 22, 38] },
  8:  { ecPerBlock: 22, blocks: [[2, 38], [2, 39]], align: [6, 24, 42] },
  9:  { ecPerBlock: 22, blocks: [[3, 36], [2, 37]], align: [6, 26, 46] },
  10: { ecPerBlock: 26, blocks: [[4, 43], [1, 44]], align: [6, 28, 50] },
};

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let g = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const ng = new Array(g.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < g.length; j += 1) {
      ng[j] ^= g[j];
      ng[j + 1] ^= gfMul(g[j], factor);
    }
    g = ng;
  }
  return g;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = data.concat(new Array(ecLen).fill(0));
  for (let i = 0; i < data.length; i += 1) {
    const coef = rem[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j += 1) {
        rem[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return rem.slice(data.length);
}

function getQrFormatBitsM(maskId) {
  const data = (0b00 << 3) | (maskId & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function getQrVersionBits(ver) {
  let rem = ver << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (ver << 12) | rem;
}

function utf8BytesFromString(str) {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(String(str || '')));
  }
  const encoded = unescape(encodeURIComponent(String(str || '')));
  const out = [];
  for (let i = 0; i < encoded.length; i += 1) {
    out.push(encoded.charCodeAt(i) & 0xff);
  }
  return out;
}

export function encodeQrMatrix(text) {
  const dataBytes = utf8BytesFromString(text);
  let ver = null;
  for (let v = 1; v <= 10; v += 1) {
    const spec = QR_M_SPECS[v];
    const totalDataCw = spec.blocks.reduce((sum, [cnt, dcw]) => sum + cnt * dcw, 0);
    const ccBits = v <= 9 ? 8 : 16;
    if (4 + ccBits + dataBytes.length * 8 <= totalDataCw * 8) {
      ver = v;
      break;
    }
  }
  if (!ver) return null;

  const { ecPerBlock, blocks, align } = QR_M_SPECS[ver];
  const totalDataCw = blocks.reduce((sum, [cnt, dcw]) => sum + cnt * dcw, 0);
  const ccBits = ver <= 9 ? 8 : 16;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4);
  pushBits(dataBytes.length, ccBits);
  dataBytes.forEach((b) => pushBits(b, 8));

  const maxBits = totalDataCw * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | bits[i + j];
    }
    codewords.push(byte);
  }

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < totalDataCw) {
    codewords.push(padBytes[padIdx % 2]);
    padIdx += 1;
  }

  const dataBlocks = [];
  const ecBlocks = [];
  let pos = 0;
  blocks.forEach(([cnt, dcw]) => {
    for (let k = 0; k < cnt; k += 1) {
      const blk = codewords.slice(pos, pos + dcw);
      pos += dcw;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeEc(blk, ecPerBlock));
    }
  });

  const finalCw = [];
  const maxDcw = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDcw; i += 1) {
    dataBlocks.forEach((blk) => {
      if (i < blk.length) finalCw.push(blk[i]);
    });
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    ecBlocks.forEach((eblk) => {
      finalCw.push(eblk[i]);
    });
  }

  const size = 17 + 4 * ver;
  const matrix = Array.from({ length: size }, () => new Array(size).fill(0));
  const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFunc = (r, c, val) => {
    matrix[r][c] = val ? 1 : 0;
    isFunc[r][c] = true;
  };

  const placeFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const inOuter =
            (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
            (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6));
          const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inOuter || inInner);
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  align.forEach((r0) => {
    align.forEach((c0) => {
      if (
        (r0 === 6 && c0 === 6) ||
        (r0 === 6 && c0 === size - 7) ||
        (r0 === size - 7 && c0 === 6)
      ) {
        return;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          setFunc(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    });
  });

  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  setFunc(size - 8, 8, 1);

  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      isFunc[8][i] = true;
      isFunc[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    isFunc[8][size - 1 - i] = true;
  }
  for (let i = 0; i < 7; i += 1) {
    isFunc[size - 1 - i][8] = true;
  }

  if (ver >= 7) {
    const vbits = getQrVersionBits(ver);
    for (let i = 0; i < 18; i += 1) {
      const bit = (vbits >> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFunc(r, c, bit);
      setFunc(c, r, bit);
    }
  }

  const dataBits = [];
  finalCw.forEach((cw) => {
    for (let i = 7; i >= 0; i -= 1) {
      dataBits.push((cw >> i) & 1);
    }
  });

  let bitIdx = 0;
  let col = size - 1;
  let up = true;
  while (col > 0) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = up ? size - 1 - step : step;
      for (let k = 0; k < 2; k += 1) {
        const c = col - k;
        if (!isFunc[row][c]) {
          matrix[row][c] = bitIdx < dataBits.length ? dataBits[bitIdx] : 0;
          bitIdx += 1;
        }
      }
    }
    col -= 2;
    up = !up;
  }

  const maskCond = (m, r, c) => {
    if (m === 0) return (r + c) % 2 === 0;
    if (m === 1) return r % 2 === 0;
    if (m === 2) return c % 3 === 0;
    if (m === 3) return (r + c) % 3 === 0;
    if (m === 4) return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    if (m === 5) return ((r * c) % 2) + ((r * c) % 3) === 0;
    if (m === 6) return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  };

  const placeFormat = (mat, maskId) => {
    const fb = getQrFormatBitsM(maskId);
    for (let i = 0; i < 6; i += 1) mat[8][i] = (fb >> (14 - i)) & 1;
    mat[8][7] = (fb >> 8) & 1;
    mat[8][8] = (fb >> 7) & 1;
    mat[7][8] = (fb >> 6) & 1;
    for (let i = 0; i < 6; i += 1) mat[5 - i][8] = (fb >> (5 - i)) & 1;
    for (let i = 0; i < 7; i += 1) mat[size - 1 - i][8] = (fb >> (14 - i)) & 1;
    for (let i = 0; i < 8; i += 1) mat[8][size - 8 + i] = (fb >> (7 - i)) & 1;
  };

  const penalty = (mat) => {
    let score = 0;
    for (let r = 0; r < size; r += 1) {
      let runVal = mat[r][0];
      let runLen = 1;
      for (let c = 1; c < size; c += 1) {
        if (mat[r][c] === runVal) runLen += 1;
        else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runVal = mat[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c += 1) {
      let runVal = mat[0][c];
      let runLen = 1;
      for (let r = 1; r < size; r += 1) {
        if (mat[r][c] === runVal) runLen += 1;
        else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runVal = mat[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    for (let r = 0; r < size - 1; r += 1) {
      for (let c = 0; c < size - 1; c += 1) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    let dark = 0;
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) dark += mat[r][c];
    }
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  };

  let bestMat = null;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m += 1) {
    const cand = matrix.map((row) => row.slice());
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (!isFunc[r][c] && maskCond(m, r, c)) {
          cand[r][c] ^= 1;
        }
      }
    }
    placeFormat(cand, m);
    const sc = penalty(cand);
    if (sc < bestScore) {
      bestScore = sc;
      bestMat = cand;
    }
  }
  return bestMat;
}

function drawQrCode(ctx, text, x, y, boxSize, fgColor = '#0f172a', bgColor = '#ffffff') {
  const mat = encodeQrMatrix(text);
  if (!mat) return false;
  const n = mat.length;
  const quiet = 3;
  const totalModules = n + quiet * 2;
  const cell = boxSize / totalModules;

  ctx.fillStyle = bgColor;
  ctx.fillRect(x, y, boxSize, boxSize);

  ctx.fillStyle = fgColor;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (mat[r][c]) {
        const rx = Math.floor(x + (c + quiet) * cell);
        const ry = Math.floor(y + (r + quiet) * cell);
        const rw = Math.ceil(x + (c + quiet + 1) * cell) - rx;
        const rh = Math.ceil(y + (r + quiet + 1) * cell) - ry;
        ctx.fillRect(rx, ry, rw, rh);
      }
    }
  }
  return true;
}

// ============================================================================
// 4. Utilidades de dibujo y formato de destino / fechas
// ============================================================================
const FONT_SANS = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
const FONT_MONO = 'Consolas, "Courier New", monospace';

function loadImageSafe(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (!String(src).startsWith('data:') && !String(src).startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r = 16) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCoverImage(ctx, img, x, y, w, h, focalX = 0.5, focalY = 0.5) {
  if (!img || !img.width || !img.height) return;
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let drawW = w;
  let drawH = h;
  let offsetX = x;
  let offsetY = y;

  if (imgRatio > boxRatio) {
    drawH = h;
    drawW = h * imgRatio;
    offsetX = x - (drawW - w) * focalX;
  } else {
    drawW = w;
    drawH = w / imgRatio;
    offsetY = y - (drawH - h) * focalY;
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  ctx.restore();
}

function wrapLines(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines = [];
  let current = words[0];

  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].join(' ');
        let trimmed = rest;
        while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(trimmed === rest ? rest : `${trimmed}…`);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines.slice(0, maxLines);
}

function fitSingleLine(ctx, text, maxWidth) {
  const raw = String(text || '');
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  let out = raw;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function formatPrettyDate(isoStr) {
  if (!isoStr) return 'Por confirmar';
  return formatDateDMYLocal(isoStr) || 'Por confirmar';
}

function extractDestinationTag(tourTitle) {
  const clean = String(tourTitle || 'DESTINO')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .trim();

  const knownMap = [
    ['VERACRUZ', 'VER'],
    ['SIX FLAGS', 'SIX'],
    ['HUATULCO', 'HUX'],
    ['GUANAJUATO', 'GTO'],
    ['OAXACA', 'OAX'],
    ['CDMX', 'CDMX'],
    ['MEXICO', 'CDMX'],
    ['PUEBLA', 'PUE'],
    ['ORIZABA', 'ORI'],
    ['TOLANTONGO', 'TOL'],
    ['TEQUILA', 'TEQ'],
    ['GUADALAJARA', 'GDL'],
    ['QUERETARO', 'QRO'],
    ['ACAPULCO', 'ACA'],
    ['CANCUN', 'CUN'],
    ['XALAPA', 'XAL'],
    ['VALLE DE BRAVO', 'VDB'],
    ['TAXCO', 'TAX'],
    ['CHACHALACAS', 'VER'],
    ['MITLA', 'OAX'],
    ['AFRICAM', 'PUE'],
  ];

  for (let i = 0; i < knownMap.length; i += 1) {
    if (clean.includes(knownMap[i][0])) return knownMap[i][1];
  }

  const firstWord = (clean.split(/\s+/)[0] || 'VIAJE').slice(0, 4);
  return firstWord || 'TOUR';
}

function extractDestinationShortName(tourTitle) {
  const raw = String(tourTitle || 'Tu próximo destino').trim();
  const colonIdx = raw.indexOf(':');
  const main = colonIdx > 3 ? raw.slice(0, colonIdx).trim() : raw;
  return main.length > 26 ? `${main.slice(0, 24)}…` : main;
}

// ============================================================================
// 5. PASE DE ABORDAR PREMIUM CON CÓDIGO QR REAL (1080 x 1620 px)
// ============================================================================
export async function generateBoardingPassDataUrl({
  templateUrl = '',
  tourImageUrl = '',
  folio = 'TT-2026-000000',
  holderName = 'Pasajero',
  tourTitle = 'Viaje Tours Tehuacán',
  departureDate = '',
  departureTime = 'Por confirmar',
  departurePlace = 'Parque Juárez, Frente a Woolworth',
  returnDate = '',
  returnTime = '',
  transportType = 'Autobús',
  hotelName = '',
  hotelStars = 0,
  adultSeats = 1,
  childSeats = 0,
  lapInfants = 0,
  totalAmount = 0,
  totalPaid = 0,
  paymentStatus = '', // 'liquidado' | 'apartado' | '' (auto-detecta si hay montos)
  reservationUrl = '',
  brandInfo = BRAND_INFO,
} = {}) {
  const W = 1080;
  const H = 1620;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Determinar estado visual (Liquidado = Esmeralda/Dorado · Apartado = Azul/Ámbar)
  const normStatus = String(paymentStatus || '').toLowerCase();
  const isPaidInFull =
    normStatus.includes('liquid') ||
    (Number(totalAmount) > 0 && Number(totalPaid) >= Number(totalAmount));

  const accentPrimary = isPaidInFull ? '#059669' : '#1d4ed8';
  const accentSecondary = isPaidInFull ? '#d97706' : '#f97316';

  const [logoImg, bgImg] = await Promise.all([
    loadImageSafe('/logo-tours-tehuacan.png'),
    loadImageSafe(templateUrl || tourImageUrl || ''),
  ]);

  // Fondo exterior elegante
  const outerGrad = ctx.createLinearGradient(0, 0, W, H);
  if (isPaidInFull) {
    outerGrad.addColorStop(0, '#022c22');
    outerGrad.addColorStop(0.5, '#0f172a');
    outerGrad.addColorStop(1, '#1e293b');
  } else {
    outerGrad.addColorStop(0, '#0f172a');
    outerGrad.addColorStop(0.5, '#1e3a8a');
    outerGrad.addColorStop(1, '#0f172a');
  }
  ctx.fillStyle = outerGrad;
  ctx.fillRect(0, 0, W, H);

  // Sutil textura de fondo si hay plantilla activa
  if (bgImg) {
    ctx.save();
    ctx.globalAlpha = 0.22;
    drawCoverImage(ctx, bgImg, 0, 0, W, H);
    ctx.restore();
  }

  // Geometría del boleto principal con muescas laterales (perforación)
  const cardX = 56;
  const cardY = 56;
  const cardW = W - 112; // 968
  const cardH = H - 112; // 1508
  const tearY = 1138; // Línea punteada donde inicia el talón con QR
  const notchR = 28;

  // Sombra suave del boleto
  ctx.save();
  ctx.shadowColor = 'rgba(2, 6, 23, 0.45)';
  ctx.shadowBlur = 42;
  ctx.shadowOffsetY = 18;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 38);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Clip interno del boleto
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 38);
  ctx.clip();

  // ---- CABECERA HERO DEL BOLETO (con plantilla / foto del tour) ----
  const heroH = 470;
  if (bgImg) {
    drawCoverImage(ctx, bgImg, cardX, cardY, cardW, heroH);
    const scrim = ctx.createLinearGradient(0, cardY, 0, cardY + heroH);
    scrim.addColorStop(0, 'rgba(15, 23, 42, 0.72)');
    scrim.addColorStop(0.45, 'rgba(15, 23, 42, 0.62)');
    scrim.addColorStop(1, 'rgba(15, 23, 42, 0.94)');
    ctx.fillStyle = scrim;
    ctx.fillRect(cardX, cardY, cardW, heroH);
  } else {
    const heroGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + heroH);
    if (isPaidInFull) {
      heroGrad.addColorStop(0, '#064e3b');
      heroGrad.addColorStop(0.55, '#0f172a');
      heroGrad.addColorStop(1, '#1e3a8a');
    } else {
      heroGrad.addColorStop(0, '#1e3a8a');
      heroGrad.addColorStop(0.6, '#0f172a');
      heroGrad.addColorStop(1, '#1d4ed8');
    }
    ctx.fillStyle = heroGrad;
    ctx.fillRect(cardX, cardY, cardW, heroH);

    // Círculos decorativos sutiles
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.beginPath();
    ctx.arc(cardX + cardW - 60, cardY + 70, 190, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cardX + 90, cardY + heroH - 20, 140, 0, Math.PI * 2);
    ctx.fill();
  }

  // Franja superior de color (Dorado si liquidado, Naranja/Azul si apartado)
  const topStrip = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  topStrip.addColorStop(0, accentPrimary);
  topStrip.addColorStop(1, accentSecondary);
  ctx.fillStyle = topStrip;
  ctx.fillRect(cardX, cardY, cardW, 14);

  // Logo + Identidad arriba izquierda
  const innerX = cardX + 46;
  const innerW = cardW - 92; // 876
  let hy = cardY + 42;

  if (logoImg) {
    drawRoundedRect(ctx, innerX, hy, 118, 72, 16);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fill();
    const ratio = logoImg.width / Math.max(1, logoImg.height);
    const lh = 56;
    const lw = Math.min(102, lh * ratio);
    ctx.drawImage(logoImg, innerX + (118 - lw) / 2, hy + (72 - lh) / 2, lw, lh);
  }

  const brandX = logoImg ? innerX + 136 : innerX;
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 30px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText((brandInfo?.agencyName || 'Tours Tehuacán').toUpperCase(), brandX, hy + 32);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
  ctx.font = `600 18px ${FONT_SANS}`;
  ctx.fillText(
    `PASE DE ABORDAR OFICIAL  ·  RNT ${brandInfo?.rnt || '35211561c7dc1'}`,
    brandX,
    hy + 58
  );

  // Pill de estado (Liquidado vs Apartado)
  const pillY = hy + 96;
  const pillText = isPaidInFull
    ? '✓  CONFIRMADO Y LIQUIDADO  ·  LISTO PARA ABORDAR'
    : '★  LUGAR APARTADO  ·  PENDIENTE DE LIQUIDAR';
  ctx.font = `800 19px ${FONT_SANS}`;
  const pillW = Math.min(innerW, ctx.measureText(pillText).width + 44);
  drawRoundedRect(ctx, innerX, pillY, pillW, 44, 22);
  ctx.fillStyle = isPaidInFull ? '#10b981' : '#f59e0b';
  ctx.fill();
  ctx.fillStyle = isPaidInFull ? '#022c22' : '#1e293b';
  ctx.fillText(pillText, innerX + 22, pillY + 29);

  // ---- RUTA VISUAL TIPO AEROLÍNEA: TEH ────► DESTINO ----
  const routeY = pillY + 114;
  const destCode = extractDestinationTag(tourTitle);
  const destShort = extractDestinationShortName(tourTitle);

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 72px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText('TEH', innerX, routeY);

  ctx.fillStyle = 'rgba(203, 213, 225, 0.9)';
  ctx.font = `600 20px ${FONT_SANS}`;
  ctx.fillText('TEHUACÁN, PUE.', innerX, routeY + 30);

  // Destino derecha
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 72px ${FONT_SANS}`;
  ctx.textAlign = 'right';
  ctx.fillText(destCode, innerX + innerW, routeY);

  ctx.fillStyle = 'rgba(203, 213, 225, 0.9)';
  ctx.font = `600 20px ${FONT_SANS}`;
  ctx.fillText(destShort.toUpperCase(), innerX + innerW, routeY + 30);

  // Línea punteada central con icono circular
  const lineStartX = innerX + 185;
  const lineEndX = innerX + innerW - 215;
  const midX = (lineStartX + lineEndX) / 2;
  const lineY = routeY - 24;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 4;
  ctx.setLineDash([10, 10]);
  ctx.beginPath();
  ctx.moveTo(lineStartX, lineY);
  ctx.lineTo(lineEndX, lineY);
  ctx.stroke();
  ctx.restore();

  // Punto origen y destino
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(lineStartX, lineY, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isPaidInFull ? '#34d399' : '#fb923c';
  ctx.beginPath();
  ctx.arc(lineEndX, lineY, 9, 0, Math.PI * 2);
  ctx.fill();

  // Insignia central de transporte
  drawRoundedRect(ctx, midX - 88, lineY - 22, 176, 44, 22);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 18px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText(fitSingleLine(ctx, String(transportType || 'Autobús').toUpperCase(), 156), midX, lineY + 7);
  ctx.textAlign = 'left';

  // Nombre completo del tour abajo en el hero
  const titleY = routeY + 78;
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 30px ${FONT_SANS}`;
  const tourTitleLines = wrapLines(ctx, tourTitle, innerW, 2);
  tourTitleLines.forEach((line, idx) => {
    ctx.fillText(line, innerX, titleY + idx * 38);
  });

  // ---- CUERPO BLANCO DEL BOLETO (DATOS CLAROS Y GRANDES) ----
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cardX, cardY + heroH, cardW, tearY - (cardY + heroH));

  let by = cardY + heroH + 24;

  // Bloque Titular en tarjeta limpia con acento lateral (100% legible siempre)
  const holderCardH = 96;
  ctx.save();
  drawRoundedRect(ctx, innerX, by, innerW, holderCardH, 20);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.save();
  drawRoundedRect(ctx, innerX, by, innerW, holderCardH, 20);
  ctx.clip();
  const accentBar = ctx.createLinearGradient(innerX, by, innerX, by + holderCardH);
  accentBar.addColorStop(0, accentPrimary);
  accentBar.addColorStop(1, accentSecondary);
  ctx.fillStyle = accentBar;
  ctx.fillRect(innerX, by, 10, holderCardH);
  ctx.restore();

  ctx.fillStyle = '#475569';
  ctx.font = `800 16px ${FONT_SANS}`;
  ctx.fillText('TITULAR DE LA RESERVACIÓN', innerX + 26, by + 32);

  ctx.fillStyle = '#0f172a';
  ctx.font = `900 36px ${FONT_SANS}`;
  ctx.fillText(fitSingleLine(ctx, holderName || 'Pasajero', innerW - 48), innerX + 26, by + 76);
  ctx.restore();

  by += holderCardH + 20;

  // Cuadrícula 2x2 de información clave
  const boxGap = 24;
  const boxW = (innerW - boxGap) / 2;
  const boxH = 114;

  const drawInfoCard = (cx, cy, w, h, label, primaryText, secondaryText, tintBg = '#f8fafc', borderCol = '#e2e8f0') => {
    drawRoundedRect(ctx, cx, cy, w, h, 20);
    ctx.fillStyle = tintBg;
    ctx.fill();
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = `700 16px ${FONT_SANS}`;
    ctx.fillText(label, cx + 22, cy + 32);

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 28px ${FONT_SANS}`;
    ctx.fillText(fitSingleLine(ctx, primaryText, w - 44), cx + 22, cy + 68);

    if (secondaryText) {
      ctx.fillStyle = '#475569';
      ctx.font = `600 19px ${FONT_SANS}`;
      ctx.fillText(fitSingleLine(ctx, secondaryText, w - 44), cx + 22, cy + 98);
    }
  };

  const totalSeats = Math.max(1, (Number(adultSeats) || 0) + (Number(childSeats) || 0));
  const seatsSub = [
    Number(adultSeats) > 0 ? `${adultSeats} adulto${Number(adultSeats) === 1 ? '' : 's'}` : '',
    Number(childSeats) > 0 ? `${childSeats} niño${Number(childSeats) === 1 ? '' : 's'}` : '',
    Number(lapInfants) > 0 ? `+${lapInfants} en piernas` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  drawInfoCard(
    innerX,
    by,
    boxW,
    boxH,
    'FECHA Y HORA DE SALIDA',
    formatPrettyDate(departureDate),
    departureTime ? `Cita: ${departureTime}` : 'Hora por confirmar',
    '#eff6ff',
    '#bfdbfe'
  );

  drawInfoCard(
    innerX + boxW + boxGap,
    by,
    boxW,
    boxH,
    'REGRESO APROXIMADO',
    returnDate ? formatPrettyDate(returnDate) : 'Según itinerario',
    returnTime ? `Llegada aprox.: ${returnTime}` : 'Confirmado con coordinadores',
    '#f8fafc',
    '#e2e8f0'
  );

  by += boxH + 20;

  drawInfoCard(
    innerX,
    by,
    boxW,
    boxH,
    'LUGARES RESERVADOS',
    `${totalSeats} ${totalSeats === 1 ? 'ASIENTO' : 'ASIENTOS'}`,
    seatsSub || 'Asiento confirmado',
    '#f8fafc',
    '#e2e8f0'
  );

  const starsStr = Number(hotelStars) > 0 ? ` ${'★'.repeat(Math.min(5, Math.floor(Number(hotelStars))))}` : '';
  drawInfoCard(
    innerX + boxW + boxGap,
    by,
    boxW,
    boxH,
    hotelName ? 'HOTEL SEDE' : 'TRANSPORTE ASIGNADO',
    hotelName ? `${hotelName}${starsStr}` : String(transportType || 'Autobús'),
    hotelName ? `Transporte: ${transportType || 'Autobús'}` : 'Unidad sujeta a cupo del grupo',
    hotelName ? '#eef2ff' : '#f8fafc',
    hotelName ? '#c7d2fe' : '#e2e8f0'
  );

  by += boxH + 20;

  // Caja ancha de Punto de Abordaje
  const placeH = 104;
  drawRoundedRect(ctx, innerX, by, innerW, placeH, 20);
  ctx.fillStyle = '#fffbeb';
  ctx.fill();
  ctx.strokeStyle = '#fde68a';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#92400e';
  ctx.font = `800 16px ${FONT_SANS}`;
  ctx.fillText('PUNTO DE ABORDAJE Y REGRESO (TOLERANCIA MÁX. 10 MIN)', innerX + 24, by + 32);

  ctx.fillStyle = '#0f172a';
  ctx.font = `800 26px ${FONT_SANS}`;
  ctx.fillText(
    fitSingleLine(ctx, departurePlace || 'Parque Juárez, Frente a Woolworth', innerW - 48),
    innerX + 24,
    by + 74
  );

  // ---- LÍNEA PUNTEADA DE PERFORACIÓN (TALÓN INFERIOR CON QR) ----
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(cardX, tearY, cardW, cardY + cardH - tearY);

  ctx.save();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  ctx.setLineDash([14, 12]);
  ctx.beginPath();
  ctx.moveTo(cardX + notchR + 10, tearY);
  ctx.lineTo(cardX + cardW - notchR - 10, tearY);
  ctx.stroke();
  ctx.restore();

  // ---- CONTENIDO DEL TALÓN: FOLIO + INSTRUCCIONES + QR REAL ----
  const stubTop = tearY + 34;
  const qrBoxSize = 276;
  const qrX = innerX + innerW - qrBoxSize;
  const qrY = stubTop + 6;
  const leftStubW = innerW - qrBoxSize - 36;

  ctx.fillStyle = '#64748b';
  ctx.font = `700 18px ${FONT_SANS}`;
  ctx.fillText('FOLIO PRIVADO DE RESERVACIÓN', innerX, stubTop + 26);

  // Pill oscuro con el folio en grande
  drawRoundedRect(ctx, innerX, stubTop + 42, Math.min(leftStubW, 470), 76, 18);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 38px ${FONT_MONO}`;
  ctx.fillText(fitSingleLine(ctx, folio || 'TT-2026-000000', 430), innerX + 24, stubTop + 92);

  ctx.fillStyle = '#334155';
  ctx.font = `600 20px ${FONT_SANS}`;
  const helperLines = wrapLines(
    ctx,
    'Escanea el código QR o ingresa tu folio en la web para consultar tu saldo, registrar abonos o descargar tu contrato PDF.',
    leftStubW,
    3
  );
  helperLines.forEach((line, idx) => {
    ctx.fillText(line, innerX, stubTop + 156 + idx * 28);
  });

  // Pie de contacto dentro del talón
  ctx.fillStyle = accentPrimary;
  ctx.font = `800 19px ${FONT_SANS}`;
  ctx.fillText(
    `WhatsApp: ${brandInfo?.phone || '238 128 0864'}  ·  FB: ${brandInfo?.facebook || 'Tours Tehuacán'}`,
    innerX,
    stubTop + 278
  );

  // Marco del Código QR real
  drawRoundedRect(ctx, qrX - 12, qrY - 12, qrBoxSize + 24, qrBoxSize + 44, 22);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  const qrTargetUrl = reservationUrl || buildReservationDirectLink(folio);
  drawQrCode(ctx, qrTargetUrl, qrX, qrY, qrBoxSize, '#0f172a', '#ffffff');

  ctx.fillStyle = '#475569';
  ctx.font = `800 15px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText('ESCANEA PARA CONSULTAR', qrX + qrBoxSize / 2, qrY + qrBoxSize + 20);
  ctx.textAlign = 'left';

  // Franja inferior degradada igual a la superior
  const bottomStrip = ctx.createLinearGradient(cardX, cardY + cardH - 14, cardX + cardW, cardY + cardH - 14);
  bottomStrip.addColorStop(0, accentPrimary);
  bottomStrip.addColorStop(1, accentSecondary);
  ctx.fillStyle = bottomStrip;
  ctx.fillRect(cardX, cardY + cardH - 14, cardW, 14);

  ctx.restore(); // Fin clip del boleto

  // Muescas semicirculares laterales (efecto boleto troquelado real)
  ctx.save();
  ctx.fillStyle = isPaidInFull ? '#0b1d22' : '#13244c';
  ctx.beginPath();
  ctx.arc(cardX, tearY, notchR, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cardX + cardW, tearY, notchR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  return canvas.toDataURL('image/png');
}

// ============================================================================
// 6. IMAGEN COMPARTIBLE PARA HISTORIAS / ESTADOS DE WHATSAPP (9:16 · 1080x1920)
//    CERO DATOS PRIVADOS: sin folio, sin QR, sin teléfono, sin saldo, sin nombres
// ============================================================================
export async function generateStoryShareDataUrl({
  tourImageUrl = '',
  templateUrl = '',
  tourTitle = 'Nuestro próximo viaje',
  departureDate = '',
  transportType = 'Autobús',
  brandInfo = BRAND_INFO,
} = {}) {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const [logoImg, bgImg] = await Promise.all([
    loadImageSafe('/logo-tours-tehuacan.png'),
    loadImageSafe(tourImageUrl || templateUrl || ''),
  ]);

  // Fondo vertical completo
  if (bgImg) {
    drawCoverImage(ctx, bgImg, 0, 0, W, H, 0.5, 0.45);
    const vignette = ctx.createLinearGradient(0, 0, 0, H);
    vignette.addColorStop(0, 'rgba(15, 23, 42, 0.80)');
    vignette.addColorStop(0.35, 'rgba(15, 23, 42, 0.42)');
    vignette.addColorStop(0.68, 'rgba(15, 23, 42, 0.72)');
    vignette.addColorStop(1, 'rgba(15, 23, 42, 0.96)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  } else {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#1e3a8a');
    grad.addColorStop(0.5, '#0f172a');
    grad.addColorStop(1, '#ea580c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  // Logo superior centrado
  if (logoImg) {
    drawRoundedRect(ctx, W / 2 - 110, 120, 220, 130, 28);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fill();
    const ratio = logoImg.width / Math.max(1, logoImg.height);
    const lh = 96;
    const lw = Math.min(184, lh * ratio);
    ctx.drawImage(logoImg, W / 2 - lw / 2, 120 + (130 - lh) / 2, lw, lh);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#fde68a';
  ctx.font = `800 28px ${FONT_SANS}`;
  ctx.fillText('¡LUGAR CONFIRMADO!', W / 2, 326);

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 72px ${FONT_SANS}`;
  ctx.fillText('¡NOS VAMOS', W / 2, 412);
  ctx.fillText('DE VIAJE!', W / 2, 492);

  // Tarjeta flotante estilo boarding pass (sin datos sensibles)
  const cardX = 88;
  const cardY = 610;
  const cardW = W - 176; // 904
  const cardH = 790;
  const cutY = cardY + 540;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 20;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 42);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 42);
  ctx.clip();

  // Banda superior de la tarjeta
  const barGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  barGrad.addColorStop(0, '#1d4ed8');
  barGrad.addColorStop(1, '#f97316');
  ctx.fillStyle = barGrad;
  ctx.fillRect(cardX, cardY, cardW, 20);

  // Ruta TEH -> DESTINO
  const destCode = extractDestinationTag(tourTitle);
  const padX = cardX + 58;
  const padW = cardW - 116;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `900 84px ${FONT_SANS}`;
  ctx.fillText('TEH', padX, cardY + 150);

  ctx.fillStyle = '#64748b';
  ctx.font = `700 22px ${FONT_SANS}`;
  ctx.fillText('TEHUACÁN', padX, cardY + 186);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#1d4ed8';
  ctx.font = `900 84px ${FONT_SANS}`;
  ctx.fillText(destCode, padX + padW, cardY + 150);

  ctx.fillStyle = '#64748b';
  ctx.font = `700 22px ${FONT_SANS}`;
  ctx.fillText('DESTINO', padX + padW, cardY + 186);

  // Conector central
  const cx1 = padX + 205;
  const cx2 = padX + padW - 225;
  const cyLine = cardY + 122;
  ctx.save();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 5;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(cx1, cyLine);
  ctx.lineTo(cx2, cyLine);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.arc((cx1 + cx2) / 2, cyLine, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 26px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText('→', (cx1 + cx2) / 2, cyLine + 9);

  // Nombre del viaje grande
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 44px ${FONT_SANS}`;
  const titleLines = wrapLines(ctx, tourTitle, padW, 3);
  const titleStartY = cardY + 290;
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, W / 2, titleStartY + idx * 54);
  });

  // Fecha destacada
  const datePillY = cardY + 455;
  const dateText = departureDate
    ? `📅  ${formatPrettyDate(departureDate)}  ·  ${String(transportType || 'Autobús').toUpperCase()}`
    : `✨  PRÓXIMA AVENTURA  ·  ${String(transportType || 'Autobús').toUpperCase()}`;
  ctx.font = `800 24px ${FONT_SANS}`;
  const dpW = Math.min(padW, ctx.measureText(dateText).width + 56);
  drawRoundedRect(ctx, W / 2 - dpW / 2, datePillY, dpW, 56, 28);
  ctx.fillStyle = '#eff6ff';
  ctx.fill();
  ctx.fillStyle = '#1e3a8a';
  ctx.fillText(dateText, W / 2, datePillY + 36);

  // Perforación inferior
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(cardX, cutY, cardW, cardY + cardH - cutY);
  ctx.save();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  ctx.setLineDash([14, 12]);
  ctx.beginPath();
  ctx.moveTo(cardX + 34, cutY);
  ctx.lineTo(cardX + cardW - 34, cutY);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#059669';
  ctx.font = `900 30px ${FONT_SANS}`;
  ctx.fillText('✓  NOS VEMOS A BORDO', W / 2, cutY + 86);

  ctx.fillStyle = '#475569';
  ctx.font = `700 24px ${FONT_SANS}`;
  ctx.fillText(
    `Viajando con ${(brandInfo?.agencyName || 'Tours Tehuacán').toUpperCase()}`,
    W / 2,
    cutY + 136
  );

  ctx.fillStyle = '#64748b';
  ctx.font = `600 21px ${FONT_SANS}`;
  ctx.fillText(`"${brandInfo?.slogan || 'El viaje que te mereces'}"`, W / 2, cutY + 180);

  ctx.restore();

  // Muescas laterales de la tarjeta historia
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.beginPath();
  ctx.arc(cardX, cutY, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cardX + cardW, cutY, 26, 0, Math.PI * 2);
  ctx.fill();

  // Llamado a la acción inferior (publicidad orgánica)
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 34px ${FONT_SANS}`;
  ctx.fillText('¿Te animas? ¡Reserva tu lugar!', W / 2, 1550);

  drawRoundedRect(ctx, 130, 1595, W - 260, 128, 30);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#fde68a';
  ctx.font = `800 32px ${FONT_SANS}`;
  ctx.fillText(`WhatsApp: ${brandInfo?.phone || '238 128 0864'}`, W / 2, 1650);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 26px ${FONT_SANS}`;
  ctx.fillText(`Facebook: ${brandInfo?.facebook || 'Tours Tehuacán'}`, W / 2, 1696);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
  ctx.font = `600 20px ${FONT_SANS}`;
  ctx.fillText(`RNT ${brandInfo?.rnt || '35211561c7dc1'}  ·  Tehuacán, Puebla`, W / 2, 1796);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}
