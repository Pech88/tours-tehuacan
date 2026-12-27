import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase, BRAND_INFO, BANK_ACCOUNTS } from '../lib/supabase';
import {
  generateSecureFolio,
  generateBoardingPassDataUrl,
  generateStoryShareDataUrl,
  buildReservationDirectLink,
  copyTextReliable,
  downloadImageReliable,
} from '../lib/ticketGenerator';
import {
  downloadContractPdf,
  TRANSPORT_TYPE_OPTIONS,
  formatHotelStars,
} from '../lib/contractGenerator';
import {
  formatMXN,
  formatDateDMY,
  DEFAULT_INCLUSIONS,
  isLodgingInclusion,
  tourHasLodging,
  tourIsConcert,
  tourOffers3MSI,
  getReservationPaymentMethod,
  formatPaymentMethodLabel,
  normalizeTourPackages,
  getTourDisplayPrices,
  calculateChildUnitPrice,
  getDateCapacityInfo,
  formatPackageSelectionsSummary,
  formatRoomArrangementSummary,
  PROMO_BENEFIT_OPTIONS,
  getLocalTodayISO,
  normalizePromoCode,
  formatPromoBenefitLabel,
  getPromoCodeStatus,
  calculateMultiPackagePricing,
  buildTripContactName,
  normalizeSearchText,
} from '../lib/pricing';

function normalizeStatus(status) {
  return String(status || '').trim().toLowerCase();
}

function isPaymentPending(payment) {
  const st = normalizeStatus(payment?.status);
  return !st || st === 'pending' || st.includes('pend') || st.includes('revis');
}

function isPaymentConfirmed(payment) {
  const st = normalizeStatus(payment?.status);
  return st === 'confirmed' || st.includes('confirm') || st.includes('aprob');
}

function computeFinancialStatus(totalAmount, totalPaid) {
  const total = Number(totalAmount) || 0;
  const paid = Number(totalPaid) || 0;
  if (total > 0 && paid === total) return 'Liquidada';
  if (total > 0 && paid > total) return 'Saldo a favor';
  return 'Reservada';
}

function isPdfUrl(url) {
  return String(url || '').toLowerCase().split('?')[0].endsWith('.pdf');
}

function parseClipReceipt(url) {
  const str = String(url || '').trim();
  if (!str.startsWith('clip:')) return null;
  const [paymentRequestId, receiptNo = ''] = str.slice(5).split('|');
  if (!paymentRequestId) return null;
  return {
    paymentRequestId: paymentRequestId.trim(),
    receiptNo: receiptNo.trim(),
  };
}

function formatExcelNumber(value) {
  const num = Number(value) || 0;
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

function formatDateTimeMX(isoOrDate) {
  if (!isoOrDate) return '';
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return formatDateDMY(isoOrDate);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hours = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${dd}/${mm}/${yyyy} · ${hours}:${mins} ${ampm}`;
}

function formatDateOnlyLocal(isoOrDate) {
  if (!isoOrDate) return '';
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return formatDateDMY(isoOrDate);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatWhatsAppPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length === 10 ? `52${digits}` : digits;
}

function buildGmailComposeUrl({ email, subject, body }) {
  const params = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to: email || '',
    su: subject || '',
    body: body || '',
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

function formatFileSize(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${Math.round(num / 1024)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeFocalPoint(focal) {
  if (!focal || focal === 'center') return { x: 50, y: 50 };
  if (focal === 'top') return { x: 50, y: 0 };
  if (focal === 'bottom') return { x: 50, y: 100 };
  if (typeof focal === 'object' && focal !== null) {
    const rawX = Number(focal.x);
    const rawY = Number(focal.y);
    return {
      x: Math.min(100, Math.max(0, Number.isFinite(rawX) ? Math.round(rawX) : 50)),
      y: Math.min(100, Math.max(0, Number.isFinite(rawY) ? Math.round(rawY) : 50)),
    };
  }
  if (typeof focal === 'string') {
    const match = focal.match(/(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%/);
    if (match) {
      return {
        x: Math.min(100, Math.max(0, Math.round(Number(match[1])))),
        y: Math.min(100, Math.max(0, Math.round(Number(match[2])))),
      };
    }
  }
  return { x: 50, y: 50 };
}

function focalToObjectPosition(focal) {
  const { x, y } = normalizeFocalPoint(focal);
  return `${x}% ${y}%`;
}

function DraggableCropPreview({
  src,
  alt,
  focal,
  onChange,
  onCommit,
  heightClass = 'h-44',
  children = null,
}) {
  const containerRef = useRef(null);
  const imgRef = useRef(null);
  const dragRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const normalized = normalizeFocalPoint(focal);

  const handlePointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!containerRef.current) return;
    e.preventDefault();

    const rect = containerRef.current.getBoundingClientRect();
    const cw = Math.max(1, rect.width);
    const ch = Math.max(1, rect.height);
    const nw = imgRef.current?.naturalWidth || cw;
    const nh = imgRef.current?.naturalHeight || ch;
    const scale = Math.max(cw / nw, ch / nh);
    const overflowX = Math.max(0, nw * scale - cw);
    const overflowY = Math.max(0, nh * scale - ch);

    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: normalized.x,
      startY: normalized.y,
      overflowX,
      overflowY,
      moved: false,
      lastFocal: normalized,
    };

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore pointer capture errors
    }
    setDragging(true);
  };

  const handlePointerMove = (e) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;

    const dx = e.clientX - d.startClientX;
    const dy = e.clientY - d.startClientY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      d.moved = true;
    }

    const nextX =
      d.overflowX > 1
        ? Math.min(100, Math.max(0, Math.round(d.startX - (dx / d.overflowX) * 100)))
        : d.startX;
    const nextY =
      d.overflowY > 1
        ? Math.min(100, Math.max(0, Math.round(d.startY - (dy / d.overflowY) * 100)))
        : d.startY;

    const nextFocal = { x: nextX, y: nextY };
    if (nextFocal.x !== d.lastFocal.x || nextFocal.y !== d.lastFocal.y) {
      d.lastFocal = nextFocal;
      onChange?.(nextFocal);
    }
  };

  const finishDrag = (e) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore pointer capture errors
    }
    if (d.moved) {
      onCommit?.(d.lastFocal);
    }
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      className={`relative overflow-hidden ${heightClass} w-full select-none bg-slate-100`}
      style={{
        touchAction: 'none',
        cursor: dragging ? 'grabbing' : 'grab',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={false}
        className="h-full w-full object-cover pointer-events-none"
        style={{
          objectPosition: `${normalized.x}% ${normalized.y}%`,
          userSelect: 'none',
          WebkitUserDrag: 'none',
        }}
      />

      {/* Guías sutiles de encuadre solo mientras arrastras */}
      {dragging && (
        <div
          className="pointer-events-none"
          style={{
            position: 'absolute',
            inset: 0,
            border: '2px solid rgba(37, 99, 235, 0.85)',
            boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.6)',
          }}
        />
      )}

      {/* Indicador flotante de interacción */}
      <span
        className="pointer-events-none rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white shadow-sm"
        style={{
          position: 'absolute',
          left: '8px',
          top: '8px',
          backgroundColor: dragging ? 'rgba(37, 99, 235, 0.9)' : 'rgba(15, 23, 42, 0.68)',
        }}
      >
        {dragging
          ? `Acomodando (${normalized.x}% · ${normalized.y}%)`
          : '✋ Arrastra para acomodar'}
      </span>

      {children}
    </div>
  );
}

function compressImageForUpload(file, mediaType) {
  return new Promise((resolve) => {
    if (!file || !String(file.type || '').startsWith('image/')) {
      resolve({ file, originalSize: file?.size || 0, finalSize: file?.size || 0, compressed: false });
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const isTicket = mediaType === 'ticket_template';
        const maxWidth = isTicket ? 1800 : 1400;
        const maxHeight = isTicket ? 1400 : 1400;

        let targetW = img.naturalWidth || img.width;
        let targetH = img.naturalHeight || img.height;

        if (targetW > maxWidth || targetH > maxHeight) {
          const ratio = Math.min(maxWidth / targetW, maxHeight / targetH);
          targetW = Math.max(1, Math.round(targetW * ratio));
          targetH = Math.max(1, Math.round(targetH * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve({ file, originalSize: file.size, finalSize: file.size, compressed: false });
          return;
        }

        const keepPng = isTicket && file.type === 'image/png';
        if (!keepPng) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const outMime = keepPng ? 'image/png' : 'image/jpeg';
        const outQuality = isTicket ? 0.88 : 0.82;

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob || blob.size >= file.size) {
              resolve({
                file,
                originalSize: file.size,
                finalSize: file.size,
                compressed: false,
                width: targetW,
                height: targetH,
              });
              return;
            }
            const baseName = file.name.replace(/\.[^/.]+$/, '');
            const ext = keepPng ? 'png' : 'jpg';
            const optimizedFile = new File([blob], `${baseName}.${ext}`, {
              type: outMime,
              lastModified: Date.now(),
            });
            resolve({
              file: optimizedFile,
              originalSize: file.size,
              finalSize: optimizedFile.size,
              compressed: true,
              width: targetW,
              height: targetH,
            });
          },
          outMime,
          outQuality
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve({ file, originalSize: file.size, finalSize: file.size, compressed: false });
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ file, originalSize: file.size, finalSize: file.size, compressed: false });
    };

    img.src = objectUrl;
  });
}

function buildWhatsAppUrl({ phone, message, mode }) {
  const fullPhone = formatWhatsAppPhone(phone);
  if (!fullPhone) return '';
  const encodedText = encodeURIComponent(message || '');
  if (mode === 'desktop') {
    return `whatsapp://send?phone=${fullPhone}&text=${encodedText}`;
  }
  return `https://web.whatsapp.com/send?phone=${fullPhone}&text=${encodedText}`;
}



const SEAT_LOCAL_KEY = 'tt_assigned_seats_local_v1';

function readLocalSeatsMap() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SEAT_LOCAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalSeatsMap(map) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SEAT_LOCAL_KEY, JSON.stringify(map || {}));
  } catch {
    // ignore storage errors
  }
}

/**
 * Convierte texto libre de asientos en arreglo canónico de etiquetas.
 * Ejemplos:
 *  - "A1: 23-25"            -> ["A1:23", "A1:24", "A1:25"]
 *  - "A2: 10, 15 y 11"      -> ["A2:10", "A2:15", "A2:11"]
 *  - "A1: 23-25; A2: 10,11" -> ["A1:23", "A1:24", "A1:25", "A2:10", "A2:11"]
 *  - "23-25"                -> ["23", "24", "25"]
 *  - "10, 15 y 11"          -> ["10", "15", "11"]
 */
function parseAssignedSeats(raw) {
  if (Array.isArray(raw)) {
    const out = [];
    const seen = new Set();
    raw.forEach((item) => {
      const s = String(item || '').trim().toUpperCase();
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    });
    return out;
  }

  const text = String(raw || '').trim();
  if (!text) return [];

  let norm = text
    .replace(/[;\n/|]+/g, ',')
    .replace(/(?:^|[\s,])(?:y|e)(?=[\s,]|$)/gi, ',')
    .replace(/\s*&\s*/g, ',')
    .replace(/(\d+)\s*(?:-|–|—|\ba\b|\bal\b)\s*(\d+)/gi, '$1-$2')
    .replace(/([\d\s])\s+([A-Za-z][A-Za-z0-9]*\s*:)/g, '$1,$2');

  const out = [];
  const seen = new Set();
  let activePrefix = '';

  const addSeat = (label) => {
    const clean = String(label || '').trim().toUpperCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  };

  norm.split(',').forEach((chunk) => {
    let part = chunk.trim();
    if (!part) return;

    const mPref = part.match(/^([A-Za-z][A-Za-z0-9\s]{0,11}?)\s*:\s*(.*)$/);
    if (mPref) {
      activePrefix = mPref[1].replace(/\s+/g, '').toUpperCase();
      part = mPref[2].trim();
      if (!part) return;
    }

    part.split(/\s+/).forEach((rawTok) => {
      const tok = rawTok.trim();
      if (!tok) return;

      // Caso 1: prefijo inline + rango (ej. A1-23-25 o PB-1-3)
      const mPr = tok.match(/^([A-Za-z][A-Za-z0-9]*)[-](\d+)-(\d+)$/);
      if (mPr) {
        const pref = mPr[1].toUpperCase();
        const a = Number(mPr[2]);
        const b = Number(mPr[3]);
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        if (hi - lo <= 80) {
          for (let n = lo; n <= hi; n += 1) addSeat(`${pref}:${n}`);
        } else {
          addSeat(`${pref}:${a}`);
          addSeat(`${pref}:${b}`);
        }
        return;
      }

      // Caso 2: prefijo inline + asiento único (ej. A1-23 o PB-5)
      const mPs = tok.match(/^([A-Za-z][A-Za-z0-9]*)[-](\d+[A-Za-z]?)$/);
      if (mPs) {
        addSeat(`${mPs[1].toUpperCase()}:${mPs[2].toUpperCase()}`);
        return;
      }

      // Caso 3: rango numérico puro (ej. 23-25)
      const mRng = tok.match(/^(\d+)-(\d+)$/);
      if (mRng) {
        const a = Number(mRng[1]);
        const b = Number(mRng[2]);
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        if (hi - lo <= 80) {
          for (let n = lo; n <= hi; n += 1) {
            addSeat(activePrefix ? `${activePrefix}:${n}` : String(n));
          }
        } else {
          addSeat(activePrefix ? `${activePrefix}:${a}` : String(a));
          addSeat(activePrefix ? `${activePrefix}:${b}` : String(b));
        }
        return;
      }

      // Caso 4: asiento individual
      if (activePrefix && /^\d+[A-Za-z]?$/.test(tok)) {
        addSeat(`${activePrefix}:${tok.toUpperCase()}`);
      } else {
        addSeat(tok.toUpperCase());
      }
    });
  });

  return out;
}

function formatAssignedSeatsDisplay(seats, { forInput = false } = {}) {
  const arr = parseAssignedSeats(seats);
  if (arr.length === 0) return '';
  const groups = [];
  const groupMap = {};
  arr.forEach((s) => {
    const colonIdx = s.indexOf(':');
    const pref = colonIdx > 0 ? s.slice(0, colonIdx) : '';
    const val = colonIdx > 0 ? s.slice(colonIdx + 1) : s;
    if (!groupMap[pref]) {
      groupMap[pref] = [];
      groups.push(pref);
    }
    groupMap[pref].push(val);
  });
  return groups
    .map((pref) => {
      const joined = groupMap[pref].join(', ');
      return pref ? `${pref}: ${joined}` : joined;
    })
    .join(forInput ? '; ' : ' · ');
}

function sortSeatValuesNatural(a, b) {
  const ma = String(a).match(/^(\d+)(.*)$/);
  const mb = String(b).match(/^(\d+)(.*)$/);
  if (ma && mb) {
    const diff = Number(ma[1]) - Number(mb[1]);
    if (diff !== 0) return diff;
    return String(ma[2]).localeCompare(String(mb[2]), 'es');
  }
  return String(a).localeCompare(String(b), 'es');
}

const BOARDING_LOCAL_KEY = 'tt_boarding_local_v1';

function readLocalBoardedMap() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(BOARDING_LOCAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalBoardedMap(map) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(BOARDING_LOCAL_KEY, JSON.stringify(map || {}));
  } catch {
    // ignore storage errors
  }
}

function extractFolioFromQrText(rawText) {
  const str = String(rawText || '').trim();
  if (!str) return '';
  try {
    if (/^https?:\/\//i.test(str)) {
      const u = new URL(str);
      const qFolio = u.searchParams.get('folio') || u.searchParams.get('Folio') || '';
      if (qFolio) return String(qFolio).trim().toUpperCase();
    }
  } catch {
    // ignore URL parse error
  }
  const paramMatch = str.match(/[?&]folio=([^&\s#]+)/i);
  if (paramMatch && paramMatch[1]) {
    try {
      return decodeURIComponent(paramMatch[1]).trim().toUpperCase();
    } catch {
      return paramMatch[1].trim().toUpperCase();
    }
  }
  const folioMatch = str.match(/\bTT-[A-Z0-9]{2,}(?:-[A-Z0-9]+)*/i);
  if (folioMatch) return folioMatch[0].toUpperCase();
  return str.toUpperCase();
}

function playBoardingBeep(isWarning = false) {
  if (typeof window === 'undefined') return;
  try {
    if (navigator?.vibrate) {
      navigator.vibrate(isWarning ? [120, 60, 120] : 100);
    }
  } catch {
    // ignore
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isWarning ? 'sawtooth' : 'sine';
    osc.frequency.setValueAtTime(isWarning ? 420 : 880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
  } catch {
    // ignore audio restrictions
  }
}

let jsQrLoadPromise = null;
function ensureJsQrLoaded() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (typeof window.jsQR === 'function') return Promise.resolve(window.jsQR);
  if (jsQrLoadPromise) return jsQrLoadPromise;

  jsQrLoadPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[data-tt-jsqr="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.jsQR || null), { once: true });
      existing.addEventListener('error', () => resolve(null), { once: true });
      window.setTimeout(() => resolve(window.jsQR || null), 6000);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
    script.async = true;
    script.setAttribute('data-tt-jsqr', '1');
    script.onload = () => resolve(window.jsQR || null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
    window.setTimeout(() => resolve(window.jsQR || null), 6000);
  });
  return jsQrLoadPromise;
}

function BoardingQrScanner({ active, paused, onDetect, onClose }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const lastScanRef = useRef({ text: '', at: 0 });
  const pausedRef = useRef(paused);
  const onDetectRef = useRef(onDetect);
  pausedRef.current = paused;
  onDetectRef.current = onDetect;

  const [camStatus, setCamStatus] = useState('starting'); // 'starting' | 'ready' | 'error'
  const [camError, setCamError] = useState('');
  const [engineLabel, setEngineLabel] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const stopCamera = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setTorchOn(false);
    setTorchSupported(false);
  };

  useEffect(() => {
    if (!active) {
      stopCamera();
      return undefined;
    }

    let cancelled = false;

    const startCamera = async () => {
      setCamStatus('starting');
      setCamError('');

      if (!navigator?.mediaDevices?.getUserMedia) {
        setCamStatus('error');
        setCamError(
          'Este navegador no permite abrir la cámara. Usa Chrome o Safari en HTTPS, o busca al viajero por nombre/folio abajo.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.setAttribute('playsinline', 'true');
          video.muted = true;
          await video.play().catch(() => {});
        }

        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities ? track.getCapabilities() : null;
        if (caps && caps.torch) {
          setTorchSupported(true);
        }

        // 1. Intentar BarcodeDetector nativo (Android Chrome) y caer en jsQR (iPhone Safari / otros)
        let nativeDetector = null;
        if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          try {
            nativeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
          } catch {
            nativeDetector = null;
          }
        }

        let jsQrFn = null;
        if (!nativeDetector) {
          jsQrFn = await ensureJsQrLoaded();
        }

        if (cancelled) return;

        if (!nativeDetector && !jsQrFn) {
          setCamStatus('error');
          setCamError(
            'La cámara abrió, pero no se pudo cargar el lector de QR sin conexión. Verifica tu internet o busca por folio/nombre abajo.'
          );
          return;
        }

        setEngineLabel(nativeDetector ? 'Lector nativo rápido' : 'Lector QR compatible');
        setCamStatus('ready');

        let scanningFrame = false;
        timerRef.current = window.setInterval(async () => {
          if (cancelled || pausedRef.current || scanningFrame) return;
          const vid = videoRef.current;
          if (!vid || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) return;
          scanningFrame = true;
          try {
            let detectedText = '';
            if (nativeDetector) {
              try {
                const codes = await nativeDetector.detect(vid);
                if (Array.isArray(codes) && codes.length > 0 && codes[0]?.rawValue) {
                  detectedText = String(codes[0].rawValue);
                }
              } catch {
                // Si falla el nativo, intentar jsQR
                if (!jsQrFn) jsQrFn = await ensureJsQrLoaded();
              }
            }

            if (!detectedText && jsQrFn) {
              const canvas = canvasRef.current;
              if (canvas) {
                const maxW = 640;
                const scale = Math.min(1, maxW / vid.videoWidth);
                const w = Math.max(1, Math.round(vid.videoWidth * scale));
                const h = Math.max(1, Math.round(vid.videoHeight * scale));
                if (canvas.width !== w) canvas.width = w;
                if (canvas.height !== h) canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(vid, 0, 0, w, h);
                  const imgData = ctx.getImageData(0, 0, w, h);
                  const code = jsQrFn(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
                  if (code?.data) {
                    detectedText = String(code.data);
                  }
                }
              }
            }

            if (detectedText) {
              const now = Date.now();
              if (
                lastScanRef.current.text === detectedText &&
                now - lastScanRef.current.at < 2000
              ) {
                return;
              }
              lastScanRef.current = { text: detectedText, at: now };
              onDetectRef.current?.(detectedText);
            }
          } finally {
            scanningFrame = false;
          }
        }, 180);
      } catch (err) {
        if (cancelled) return;
        setCamStatus('error');
        const msg = String(err?.name || err?.message || '');
        if (msg.toLowerCase().includes('notallowed') || msg.toLowerCase().includes('permission')) {
          setCamError(
            'Permiso de cámara denegado. Permite el acceso a la cámara en tu navegador (ícono del candado junto a la dirección) y vuelve a intentarlo.'
          );
        } else {
          setCamError(`No se pudo iniciar la cámara: ${err?.message || 'verifica permisos.'}`);
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [active]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {
      // ignore unsupported torch error
    }
  };

  if (!active) return null;

  return (
    <div className="space-y-2 rounded-2xl border-2 border-slate-900 bg-slate-950 p-3 text-white shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span
            className="inline-block h-2.5 w-2.5 rounded-full"
            style={{
              backgroundColor:
                camStatus === 'error'
                  ? '#f43f5e'
                  : paused
                  ? '#f59e0b'
                  : camStatus === 'ready'
                  ? '#10b981'
                  : '#60a5fa',
            }}
          />
          <span className="font-bold">
            {camStatus === 'error'
              ? 'Error de cámara'
              : paused
              ? 'Escáner en pausa (revisando pase)'
              : camStatus === 'ready'
              ? 'Apunta al código QR del pase'
              : 'Iniciando cámara...'}
          </span>
          {engineLabel && camStatus === 'ready' && !paused && (
            <span className="hidden rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-slate-300 sm:inline">
              {engineLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {torchSupported && (
            <button
              type="button"
              onClick={handleToggleTorch}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                torchOn
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {torchOn ? '🔦 Linterna ON' : '🔦 Linterna'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-white/25"
          >
            Apagar cámara
          </button>
        </div>
      </div>

      {camStatus === 'error' ? (
        <div className="rounded-xl bg-rose-950/70 p-3 text-xs text-rose-100">{camError}</div>
      ) : (
        <div
          className="relative overflow-hidden rounded-xl bg-black"
          style={{ maxHeight: paused ? '110px' : '290px', transition: 'max-height 0.2s ease' }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="h-full w-full object-cover"
            style={{ maxHeight: paused ? '110px' : '290px', opacity: paused ? 0.35 : 1 }}
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} />
          {!paused && camStatus === 'ready' && (
            <div
              className="pointer-events-none"
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  width: '185px',
                  height: '185px',
                  border: '3px solid #34d399',
                  borderRadius: '18px',
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.38)',
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const AGENCY_DRAFT_KEY = 'tt_agency_draft_v1';
const AGENCY_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

function readAgencyDraft() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AGENCY_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > AGENCY_DRAFT_TTL_MS) {
      localStorage.removeItem(AGENCY_DRAFT_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export default function AgencyPanel({
  tours = [],
  tourDates = [],
  reservations = [],
  payments = [],
  mediaList = [],
  promoCodes = [],
  activeBankAccountId = 'maria',
  onChangeBankAccount,
  inclusionCatalog = DEFAULT_INCLUSIONS,
  onSaveInclusionCatalog,
  activeTicketTemplateId = '',
  onChangeActiveTicketTemplate,
  mediaFocalPoints = {},
  onSaveMediaFocalPoints,
  onSaveTourOrder,
  navHistory,
  onRefreshAll,
}) {
  const tourFormRef = useRef(null);
  const [savedAgencyDraft] = useState(() => readAgencyDraft());
  const [activeTab, setActiveTab] = useState(() => {
    const validTabs = ['pending', 'boarding', 'all', 'excel', 'tours', 'media', 'promos'];
    return savedAgencyDraft && validTabs.includes(savedAgencyDraft.activeTab)
      ? savedAgencyDraft.activeTab
      : 'pending';
  }); // 'pending' | 'all' | 'excel' | 'tours' | 'media' | 'promos'
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloadingContractId, setDownloadingContractId] = useState(null);
  const [verifyingClipPayId, setVerifyingClipPayId] = useState(null);

  // Preferencia de envío por WhatsApp: 'web' (una sola pestaña fija) | 'desktop' (App de Windows)
  const [waMode, setWaMode] = useState(() => {
    try {
      return localStorage.getItem('tt_wa_mode') || 'web';
    } catch {
      return 'web';
    }
  });
  const [savingBankAccount, setSavingBankAccount] = useState(false);

  // Aviso inmediato tras aprobar un abono para notificar sin cambiar de pestaña
  const [lastApprovedNotice, setLastApprovedNotice] = useState(null);

  // Buscador y filtros para "Todas las reservaciones"
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [tourFilter, setTourFilter] = useState('ALL');
  const [hideArchivedInRes, setHideArchivedInRes] = useState(false);
  const [showUnpaidCardDrafts, setShowUnpaidCardDrafts] = useState(false);
  const [selectedReservationId, setSelectedReservationId] = useState(
    () => savedAgencyDraft?.selectedReservationId || null
  );

  // Detección de pantalla móvil para abrir detalle como vista completa sin bajar al final
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth < 1024;
  });
  const [mobileDetailOpen, setMobileDetailOpen] = useState(() =>
    Boolean(savedAgencyDraft?.mobileDetailOpen && savedAgencyDraft?.selectedReservationId)
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mq = window.matchMedia('(max-width: 1023px)');
    const handleChange = (e) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    if (isMobile && mobileDetailOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
    return undefined;
  }, [isMobile, mobileDetailOpen]);

  // Visor de comprobante / firma
  const [previewModal, setPreviewModal] = useState({ url: '', title: '' });
  const [previewZoom, setPreviewZoom] = useState(1);

  // Borradores locales de edición manual y montos a confirmar
  const [manualEdits, setManualEdits] = useState({});
  const [confirmAmounts, setConfirmAmounts] = useState({});

  // Formulario unificado de Tours (paquetes, inclusiones, hospedaje y fechas con cupo)
  const createEmptyTourForm = () => ({
    id: null,
    title: '',
    contact_keyword: '',
    description: '',
    transport_type: 'Autobús',
    card_media_id: '',
    image_url: '',
    is_active: true,
    is_concert: false,
    offers_3msi: true,
    inclusions: DEFAULT_INCLUSIONS.slice(0, 5),
    lodging_cost_per_person: '',
    hotel_name: '',
    hotel_stars: '',
    hotel_address: '',
    packages: [
      {
        id: `pkg_${Date.now()}`,
        name: 'Tarifa general',
        card_price: '',
        cash_price: '',
        normal_price: '',
        client_price: '',
        card_child_price: '',
        min_deposit_per_seat: '',
        includes_lodging: true,
      },
    ],
    dates: [
      {
        id: null,
        departure_date: '',
        departure_time: '',
        departure_place: '',
        return_date: '',
        return_time: '',
        total_seats: '47',
        whatsapp_group_url: '',
        is_active: true,
      },
    ],
  });

  const [tourForm, setTourForm] = useState(() => {
    if (savedAgencyDraft?.tourForm && typeof savedAgencyDraft.tourForm === 'object') {
      return { ...createEmptyTourForm(), ...savedAgencyDraft.tourForm };
    }
    return createEmptyTourForm();
  });
  const [deletedDateIds, setDeletedDateIds] = useState(() =>
    Array.isArray(savedAgencyDraft?.deletedDateIds) ? savedAgencyDraft.deletedDateIds : []
  );
  const [newInclusionInput, setNewInclusionInput] = useState('');
  const [viewingTourId, setViewingTourId] = useState(null);
  const [tourListFilter, setTourListFilter] = useState(() =>
    ['active', 'archived', 'all'].includes(savedAgencyDraft?.tourListFilter)
      ? savedAgencyDraft.tourListFilter
      : 'active'
  ); // 'active' | 'archived' | 'all'

  // Persistir pestaña, reserva abierta y borrador de tour al cambiar de app en celular
  useEffect(() => {
    try {
      const hasTourDraft = Boolean(
        tourForm.id ||
          String(tourForm.title || '').trim() ||
          String(tourForm.description || '').trim()
      );
      localStorage.setItem(
        AGENCY_DRAFT_KEY,
        JSON.stringify({
          activeTab,
          tourListFilter,
          selectedReservationId,
          mobileDetailOpen,
          tourForm: hasTourDraft ? tourForm : null,
          deletedDateIds: hasTourDraft ? deletedDateIds : [],
          savedAt: Date.now(),
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [activeTab, tourListFilter, selectedReservationId, mobileDetailOpen, tourForm, deletedDateIds]);

  // Galería / Imágenes y Boleto (secciones separadas + vista previa en vivo)
  const [ticketUploadForm, setTicketUploadForm] = useState({
    title: '',
    file: null,
    activateOnUpload: true,
  });
  const [ticketUploadLocalUrl, setTicketUploadLocalUrl] = useState('');
  const [cardUploadForm, setCardUploadForm] = useState({
    title: '',
    file: null,
    focalPoint: { x: 50, y: 50 },
  });
  const [cardUploadLocalUrl, setCardUploadLocalUrl] = useState('');
  const [draftFocalMap, setDraftFocalMap] = useState({});
  const [renameMap, setRenameMap] = useState({});

  // Vista previa en vivo del pase de abordar
  const [previewTemplateTarget, setPreviewTemplateTarget] = useState('active'); // 'active' | 'none' | 'draft' | mediaId
  const [previewSampleTourId, setPreviewSampleTourId] = useState('');
  const [previewTicketMode, setPreviewTicketMode] = useState('apartado'); // 'apartado' | 'liquidado' | 'story'
  const [liveTicketPreviewUrl, setLiveTicketPreviewUrl] = useState('');
  const [generatingTicketPreview, setGeneratingTicketPreview] = useState(false);

  // Códigos de viajero (crear / editar con vigencia, cupo, tour y tipo de beneficio)
  const createEmptyPromoForm = () => ({
    id: null,
    code: '',
    description: '',
    benefit_type: 'client_price',
    discount_amount: '',
    tour_id: '',
    expires_at: '',
    max_uses: '',
    is_active: true,
  });
  const [promoForm, setPromoForm] = useState(() => createEmptyPromoForm());

  // Filtros, copiado rápido y detalle de Tabla para Excel
  const [excelTourFilter, setExcelTourFilter] = useState('ALL');
  const [excelDateFilter, setExcelDateFilter] = useState('ALL');
  const [hideArchivedInExcel, setHideArchivedInExcel] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [excelDetailId, setExcelDetailId] = useState(null);

  // Editor manual completo de cualquier dato de una reservación
  const [resEditModal, setResEditModal] = useState(null);
  // Nuevas funciones: sincronización Google Contacts, alta manual, cambio de viaje y grupo WA
  const [syncingContactId, setSyncingContactId] = useState(null);
  const [manualBookingModal, setManualBookingModal] = useState(null);
  const [transferModal, setTransferModal] = useState(null);
  const [waGroupModal, setWaGroupModal] = useState(null);

  // Modo Abordaje (escáner QR en puerta, notas de asientos y cobro rápido sin sincronizar Gmail)
  const [boardingTourId, setBoardingTourId] = useState('');
  const [boardingDateId, setBoardingDateId] = useState('');
  const [boardingScannerOpen, setBoardingScannerOpen] = useState(false);
  const [boardingManualInput, setBoardingManualInput] = useState('');
  const [boardingFilter, setBoardingFilter] = useState('ALL'); // 'ALL' | 'PENDING' | 'BALANCE' | 'BOARDED'
  const [boardingListQuery, setBoardingListQuery] = useState('');
  const [boardingActiveResId, setBoardingActiveResId] = useState(null);
  const [boardingScanAlert, setBoardingScanAlert] = useState(null); // { type, message }
  const [boardingNoteDraft, setBoardingNoteDraft] = useState('');
  const [boardingPayDraft, setBoardingPayDraft] = useState('');
  const [boardingBusyAction, setBoardingBusyAction] = useState('');
  const [boardingLocalFeedback, setBoardingLocalFeedback] = useState('');
  const [localBoardedMap, setLocalBoardedMap] = useState(() => readLocalBoardedMap());
  const [boardingSubView, setBoardingSubView] = useState('checkin'); // 'checkin' | 'seats'
  const [boardingSeatsDraft, setBoardingSeatsDraft] = useState('');
  const [seatAssignDrafts, setSeatAssignDrafts] = useState({});
  const [seatAssignFilter, setSeatAssignFilter] = useState('ALL'); // 'ALL' | 'UNASSIGNED' | 'ISSUES' | 'NOTES' | 'DONE'
  const [seatAssignQuery, setSeatAssignQuery] = useState('');
  const [savingSeatResId, setSavingSeatResId] = useState(null);
  const [savingAllSeats, setSavingAllSeats] = useState(false);
  const [seatAssignFeedback, setSeatAssignFeedback] = useState('');
  const [showSeatMapOverview, setShowSeatMapOverview] = useState(true);
  const [localSeatsMap, setLocalSeatsMap] = useState(() => readLocalSeatsMap());
  const seatInputRefs = useRef({});

  // Wrappers de navegación con History API real (cada apertura crea una entrada genuina)
  const openPreviewModal = (nextModal) => {
    if (!nextModal?.url) {
      setPreviewModal({ url: '', title: '' });
      setPreviewZoom(1);
      return;
    }
    if (!previewModal.url) {
      navHistory?.push('agency:preview', () => {
        setPreviewModal({ url: '', title: '' });
        setPreviewZoom(1);
      });
    }
    setPreviewModal(nextModal);
    setPreviewZoom(1);
  };

  const closePreviewModal = () => {
    if (navHistory) {
      navHistory.pop('agency:preview', () => {
        setPreviewModal({ url: '', title: '' });
        setPreviewZoom(1);
      });
    } else {
      setPreviewModal({ url: '', title: '' });
      setPreviewZoom(1);
    }
  };

  useEffect(() => {
    if (!previewModal.url || typeof window === 'undefined') return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closePreviewModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewModal.url]);

  const openViewingTour = (tourId) => {
    if (!viewingTourId) {
      navHistory?.push('agency:viewingTour', () => setViewingTourId(null));
    }
    setViewingTourId(tourId);
  };

  const closeViewingTour = () => {
    if (navHistory) {
      navHistory.pop('agency:viewingTour', () => setViewingTourId(null));
    } else {
      setViewingTourId(null);
    }
  };

  const openExcelDetail = (resId) => {
    if (!excelDetailId) {
      navHistory?.push('agency:excelDetail', () => setExcelDetailId(null));
    }
    setExcelDetailId(resId);
  };

  const closeExcelDetail = () => {
    if (navHistory) {
      navHistory.pop('agency:excelDetail', () => setExcelDetailId(null));
    } else {
      setExcelDetailId(null);
    }
  };

  const openFullResEditor = (res) => {
    if (!res) return;
    clearMessages();
    const rawAttendees = Array.isArray(res.attendee_names)
      ? res.attendee_names.map((x) => String(x || ''))
      : String(res.attendee_names || '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
    const rawRooms = Array.isArray(res.room_arrangement)
      ? res.room_arrangement.map((r, idx) => ({
          room_number: idx + 1,
          occupancy: Number(r?.occupancy) || 1,
          mode: r?.mode || 'private',
          notes: String(r?.notes || ''),
        }))
      : [];
    const currentMethod = getReservationPaymentMethod(res);
    const currentAdults = Number(res.adult_seats ?? res.totalSeats ?? 1) || 0;
    const currentChildren = Number(res.child_seats ?? 0) || 0;
    const currentLap = Number(res.lap_infants ?? 0) || 0;

    if (!resEditModal) {
      navHistory?.push('agency:resEdit', () => setResEditModal(null));
    }
    setResEditModal({
      id: res.id,
      originalRes: res,
      folio: String(res.folio || ''),
      holder_name: String(res.holder_name || ''),
      phone: String(res.phone || ''),
      email: String(res.email || ''),
      emergency_contact: String(res.emergency_contact || ''),
      tour_id: res.tour_id ? String(res.tour_id) : '',
      tour_title: String(res.tourTitle || res.tour_title || ''),
      tour_date_id: res.tour_date_id ? String(res.tour_date_id) : '',
      selected_departure_date: String(res.departureDate || '').slice(0, 10),
      return_date: String(res.return_date || '').slice(0, 10),
      return_time: String(res.return_time || ''),
      transport_type: String(res.transport_type || res.tour?.transport_type || 'Autobús'),
      adult_seats: String(currentAdults),
      child_seats: String(currentChildren),
      lap_infants: String(currentLap),
      payment_method: currentMethod,
      promo_code_used: String(res.promo_code_used || ''),
      adult_unit_price: String(res.adult_unit_price ?? ''),
      child_unit_price: String(res.child_unit_price ?? ''),
      total_amount: String(res.finalTotal ?? 0),
      total_paid: String(res.effectivePaid ?? 0),
      status: String(res.status || 'confirmada'),
      hotel_name: String(res.hotel_name || ''),
      hotel_stars: res.hotel_stars ? String(res.hotel_stars) : '',
      hotel_address: String(res.hotel_address || ''),
      room_summary: String(res.room_summary || ''),
      room_arrangement: rawRooms,
      attendee_names: rawAttendees.length > 0 ? rawAttendees : [String(res.holder_name || '')],
      contact_name: String(res.contact_name || ''),
      assigned_seats_text: formatAssignedSeatsDisplay(res.assignedSeatsList, { forInput: true }),
      client_notes: String(res.client_notes || ''),
      agency_notes: String(res.agency_notes || ''),
    });
  };

  const closeFullResEditor = () => {
    if (navHistory) {
      navHistory.pop('agency:resEdit', () => setResEditModal(null));
    } else {
      setResEditModal(null);
    }
  };

  const handleSaveFullResEdit = async (e) => {
    e.preventDefault();
    if (!resEditModal) return;
    clearMessages();

    const cleanHolder = resEditModal.holder_name.trim();
    if (!cleanHolder) {
      setErrorMsg('El nombre del titular no puede quedar vacío.');
      return;
    }

    const adultsNum = Math.max(0, Math.floor(Number(resEditModal.adult_seats) || 0));
    const childrenNum = Math.max(0, Math.floor(Number(resEditModal.child_seats) || 0));
    const lapNum = Math.max(0, Math.floor(Number(resEditModal.lap_infants) || 0));
    const totalSeatsNum = Math.max(1, adultsNum + childrenNum);
    const totalAmtNum = Math.max(0, Number(resEditModal.total_amount) || 0);
    const totalPaidNum = Math.max(0, Number(resEditModal.total_paid) || 0);
    const adultUnitNum = Math.max(0, Number(resEditModal.adult_unit_price) || 0);
    const childUnitNum = Math.max(0, Number(resEditModal.child_unit_price) || 0);

    const cleanedAttendees = (resEditModal.attendee_names || [])
      .map((n) => String(n || '').trim())
      .filter(Boolean);
    const cleanedRooms = (resEditModal.room_arrangement || []).map((r, idx) => ({
      room_number: idx + 1,
      occupancy: Math.max(1, Math.min(4, Math.floor(Number(r.occupancy) || 1))),
      mode: r.mode === 'shared' ? 'shared' : 'private',
      notes: String(r.notes || '').trim(),
    }));

    const selectedTourObj = resEditModal.tour_id
      ? toursById[String(resEditModal.tour_id)] || null
      : null;
    const offers3Msi = selectedTourObj ? tourOffers3MSI(selectedTourObj) : true;
    const pm = resEditModal.payment_method === 'card' ? 'card' : 'cash';
    const pmLabel = formatPaymentMethodLabel(pm, offers3Msi);

    // Actualizar package_selections conservando paquetes si existen y sincronizando método de pago / conteo
    const origPkgs = Array.isArray(resEditModal.originalRes?.package_selections)
      ? resEditModal.originalRes.package_selections
      : [];
    let nextPackageSelections = [];
    if (origPkgs.length === 1) {
      nextPackageSelections = [
        {
          ...origPkgs[0],
          adults: adultsNum,
          children: childrenNum,
          seats: totalSeatsNum,
          adult_unit_price: adultUnitNum || origPkgs[0].adult_unit_price || 0,
          child_unit_price: childUnitNum || origPkgs[0].child_unit_price || 0,
          subtotal: totalAmtNum,
          payment_method: pm,
          payment_method_label: pmLabel,
        },
      ];
    } else if (origPkgs.length > 1) {
      nextPackageSelections = origPkgs.map((p) => ({
        ...p,
        payment_method: pm,
        payment_method_label: pmLabel,
      }));
    } else {
      nextPackageSelections = [
        {
          package_id: 'default',
          package_name: 'Tarifa general',
          includes_lodging: Boolean(resEditModal.hotel_name || resEditModal.room_summary),
          adults: adultsNum,
          children: childrenNum,
          seats: totalSeatsNum,
          adult_unit_price: adultUnitNum,
          child_unit_price: childUnitNum,
          min_deposit_per_seat: 0,
          subtotal: totalAmtNum,
          payment_method: pm,
          payment_method_label: pmLabel,
        },
      ];
    }

    const nextFinancialStatus = computeFinancialStatus(totalAmtNum, totalPaidNum);
    const chosenStatus = String(resEditModal.status || '').trim() || (
      nextFinancialStatus === 'Liquidada' ? 'liquidada' : 'confirmada'
    );
    const starsNum =
      resEditModal.hotel_stars !== '' && Number(resEditModal.hotel_stars) > 0
        ? Math.min(5, Math.max(1, Math.floor(Number(resEditModal.hotel_stars))))
        : null;

    setBusy(true);
    try {
      const updateObj = {
        folio: resEditModal.folio.trim() || resEditModal.originalRes?.folio,
        holder_name: cleanHolder,
        phone: resEditModal.phone.trim(),
        email: resEditModal.email.trim(),
        emergency_contact: resEditModal.emergency_contact.trim(),
        tour_id: resEditModal.tour_id || null,
        tour_title: resEditModal.tour_title.trim() || selectedTourObj?.title || 'Viaje',
        tour_date_id: resEditModal.tour_date_id || null,
        selected_departure_date: resEditModal.selected_departure_date || null,
        return_date: resEditModal.return_date || null,
        return_time: resEditModal.return_time.trim(),
        transport_type: resEditModal.transport_type.trim() || 'Autobús',
        seats: totalSeatsNum,
        adult_seats: adultsNum,
        child_seats: childrenNum,
        lap_infants: lapNum,
        attendee_names: cleanedAttendees,
        promo_code_used: resEditModal.promo_code_used.trim().toUpperCase() || null,
        adult_unit_price: adultUnitNum,
        child_unit_price: childUnitNum,
        total_amount: totalAmtNum,
        total_paid: totalPaidNum,
        financial_status: nextFinancialStatus,
        status: chosenStatus,
        hotel_name: resEditModal.hotel_name.trim(),
        hotel_stars: starsNum,
        hotel_address: resEditModal.hotel_address.trim(),
        room_arrangement: cleanedRooms,
        room_summary: resEditModal.room_summary.trim(),
        package_selections: nextPackageSelections,
        contact_name: String(resEditModal.contact_name || '').trim(),
        assigned_seats: parseAssignedSeats(resEditModal.assigned_seats_text || ''),
        client_notes: String(resEditModal.client_notes || '').trim(),
        agency_notes: resEditModal.agency_notes || '',
        reviewed_by_agency: true,
      };

      const { error } = await supabase
        .from('reservations')
        .update(updateObj)
        .eq('id', resEditModal.id);

      if (error) throw error;

      let contactSyncMsg = '';
      const normNextSt = normalizeStatus(chosenStatus);
      const isConfirmedSt =
        normNextSt === 'confirmada' || normNextSt === 'liquidada' || normNextSt === 'reservada';
      const origSt = normalizeStatus(resEditModal.originalRes?.status);
      const wasUnconfirmed =
        !resEditModal.originalRes?.reviewed_by_agency ||
        !origSt ||
        origSt === 'pendiente_confirmacion' ||
        origSt === 'pendiente_pago_tarjeta' ||
        origSt === 'pendiente' ||
        origSt === 'nueva';
      const phoneChanged =
        String(resEditModal.phone || '').replace(/\D/g, '') !==
        String(resEditModal.originalRes?.phone || '').replace(/\D/g, '');
      const hasValidPhone = String(resEditModal.phone || '').replace(/\D/g, '').length >= 10;

      if (isConfirmedSt && hasValidPhone && (wasUnconfirmed || phoneChanged || !String(resEditModal.contact_name || '').trim())) {
        const cRes = await syncContactForReservation(resEditModal.id, { silent: true });
        if (cRes?.syncedToGoogle) {
          contactSyncMsg = cRes.existed
            ? ` Contacto Gmail existente: "${cRes.contactName}".`
            : ` Contacto guardado en Gmail: "${cRes.contactName}".`;
        }
      }

      setManualEdits((prev) => {
        const copy = { ...prev };
        delete copy[resEditModal.id];
        return copy;
      });
      closeFullResEditor();
      setFeedback(`Reservación ${updateObj.folio} actualizada completamente.${contactSyncMsg}`);
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudieron guardar los cambios de la reservación.');
    } finally {
      setBusy(false);
    }
  };

  // Sincronización con Google Contacts (Gmail de Tours Tehuacán)
  const syncContactForReservation = async (reservationId, { silent = true } = {}) => {
    if (!reservationId) return null;
    if (!silent) {
      clearMessages();
      setSyncingContactId(reservationId);
    }
    try {
      const resp = await fetch('/api/sync-contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservationId }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!silent) {
        if (json?.syncedToGoogle) {
          setFeedback(
            json.existed
              ? `Contacto ya existía en Gmail como "${json.contactName}" (se conservó intacto y quedó vinculado a la reserva).`
              : `Contacto guardado en Google Contacts como "${json.contactName}".`
          );
        } else if (json?.ok && !json?.configured) {
          setFeedback(
            `Nombre de contacto calculado: "${json.contactName || '—'}". Falta configurar GOOGLE_CONTACTS_WEBHOOK_URL en Vercel para guardarlo automáticamente en Gmail.`
          );
        } else if (json?.googleError) {
          setErrorMsg(`No se pudo guardar en Google Contacts: ${json.googleError}`);
        } else if (json?.reason) {
          setFeedback(`Contacto omitido: ${json.reason}`);
        }
        await onRefreshAll?.();
      }
      return json;
    } catch (err) {
      if (!silent) {
        setErrorMsg(err?.message || 'Error al conectar con la sincronización de Google Contacts.');
      }
      return null;
    } finally {
      if (!silent) {
        setSyncingContactId(null);
      }
    }
  };

  // ============================================================================
  // ALTA MANUAL DE RESERVACIÓN DESDE AGENCIA (permite $0 y campos opcionales)
  // ============================================================================
  const computeSuggestedTotalForModal = ({ tourId, packageCounts, paymentMethod }) => {
    const tourObj = toursById[String(tourId)] || null;
    if (!tourObj) return { total: 0, adultUnit: 0, childUnit: 0, lines: [] };
    const calc = calculateMultiPackagePricing({
      tour: tourObj,
      packageCounts,
      paymentMethod: paymentMethod === 'card' ? 'card' : 'cash',
      hasValidPromoCode: false,
    });
    return {
      total: calc.totalAmount || 0,
      adultUnit: calc.adultUnitPrice || 0,
      childUnit: calc.childUnitPrice || 0,
      lines: calc.activeLines || [],
      paymentMethodLabel: calc.paymentMethodLabel,
    };
  };

  const openManualBookingModal = () => {
    clearMessages();
    const defaultTour = activeToursList[0] || orderedTours[0] || null;
    const datesForDefault = defaultTour
      ? tourDates.filter((d) => String(d.tour_id) === String(defaultTour.id) && d.is_active !== false)
      : [];
    const defaultDate = datesForDefault[0] || null;
    const pkgs = defaultTour ? normalizeTourPackages(defaultTour) : [];
    const initCounts = {};
    pkgs.forEach((p, idx) => {
      initCounts[p.id] = { adults: idx === 0 ? 1 : 0, children: 0 };
    });
    const sug = defaultTour
      ? computeSuggestedTotalForModal({
          tourId: defaultTour.id,
          packageCounts: initCounts,
          paymentMethod: 'cash',
        })
      : { total: 0 };

    if (!manualBookingModal) {
      navHistory?.push('agency:manualBooking', () => setManualBookingModal(null));
    }
    setManualBookingModal({
      tour_id: defaultTour ? String(defaultTour.id) : '',
      tour_date_id: defaultDate ? String(defaultDate.id) : '',
      packageCounts: initCounts,
      lap_infants: '0',
      payment_method: 'cash',
      holder_name: '',
      phone: '',
      email: '',
      emergency_contact: '',
      attendees_text: '',
      total_amount: String(sug.total || 0),
      total_paid: '0',
      client_notes: '',
      agency_notes: '',
    });
  };

  const closeManualBookingModal = () => {
    if (navHistory) {
      navHistory.pop('agency:manualBooking', () => setManualBookingModal(null));
    } else {
      setManualBookingModal(null);
    }
  };

  const handleSaveManualBooking = async (e) => {
    e.preventDefault();
    if (!manualBookingModal) return;
    clearMessages();

    const cleanHolder = String(manualBookingModal.holder_name || '').trim();
    if (!cleanHolder) {
      setErrorMsg('Escribe al menos el nombre del titular.');
      return;
    }

    const tourObj = toursById[String(manualBookingModal.tour_id)] || null;
    if (!tourObj) {
      setErrorMsg('Selecciona un tour para registrar la reservación.');
      return;
    }

    const dateObj =
      tourDates.find((d) => String(d.id) === String(manualBookingModal.tour_date_id)) || null;
    const departureDate = dateObj?.departure_date || tourObj.departure_date || null;
    if (!departureDate) {
      setErrorMsg('Selecciona una fecha de salida para este tour.');
      return;
    }

    const pkgs = normalizeTourPackages(tourObj);
    let adultsNum = 0;
    let childrenNum = 0;
    pkgs.forEach((p) => {
      const c = manualBookingModal.packageCounts?.[p.id] || { adults: 0, children: 0 };
      adultsNum += Math.max(0, Math.floor(Number(c.adults) || 0));
      childrenNum += Math.max(0, Math.floor(Number(c.children) || 0));
    });
    const totalSeatsNum = adultsNum + childrenNum;
    if (totalSeatsNum < 1) {
      setErrorMsg('Agrega al menos 1 lugar (adulto o niño con asiento).');
      return;
    }

    const lapNum = Math.max(0, Math.floor(Number(manualBookingModal.lap_infants) || 0));
    const totalAmtNum = Math.max(0, Number(manualBookingModal.total_amount) || 0);
    const totalPaidNum = Math.max(0, Number(manualBookingModal.total_paid) || 0);
    const pm = manualBookingModal.payment_method === 'card' ? 'card' : 'cash';
    const sug = computeSuggestedTotalForModal({
      tourId: tourObj.id,
      packageCounts: manualBookingModal.packageCounts,
      paymentMethod: pm,
    });

    const parsedAttendees = String(manualBookingModal.attendees_text || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const finalAttendees = parsedAttendees.length > 0 ? parsedAttendees : [cleanHolder];

    const folio = generateSecureFolio('TT');
    const finStatus = computeFinancialStatus(totalAmtNum, totalPaidNum);
    const resStatus = finStatus === 'Liquidada' ? 'liquidada' : 'confirmada';
    const computedContact = buildTripContactName({
      holderName: cleanHolder,
      tourKeyword: tourObj.contact_keyword,
      tourTitle: tourObj.title,
      departureDate,
    });

    const packageSelectionsPayload = (sug.lines || []).map((line) => ({
      package_id: line.package_id,
      package_name: line.package_name,
      includes_lodging: Boolean(line.includes_lodging),
      adults: line.adults,
      children: line.children,
      seats: line.seats,
      adult_unit_price: line.effective_adult_unit_price,
      child_unit_price: line.effective_child_unit_price,
      min_deposit_per_seat: line.min_deposit_per_seat,
      subtotal: line.effective_subtotal,
      payment_method: pm,
      payment_method_label: sug.paymentMethodLabel,
    }));

    setBusy(true);
    try {
      const insertRow = {
        folio,
        tour_id: tourObj.id,
        tour_title: tourObj.title,
        tour_date_id: dateObj?.id || null,
        selected_departure_date: departureDate,
        return_date: dateObj?.return_date || null,
        return_time: dateObj?.return_time || '',
        transport_type: tourObj.transport_type || 'Autobús',
        hotel_name: tourHasLodging(tourObj) ? tourObj.hotel_name || '' : '',
        hotel_stars: tourHasLodging(tourObj) ? tourObj.hotel_stars || null : null,
        hotel_address: tourHasLodging(tourObj) ? tourObj.hotel_address || '' : '',
        holder_name: cleanHolder,
        curp: null,
        phone: String(manualBookingModal.phone || '').trim(),
        email: String(manualBookingModal.email || '').trim(),
        emergency_contact: String(manualBookingModal.emergency_contact || '').trim(),
        seats: totalSeatsNum,
        adult_seats: adultsNum,
        child_seats: childrenNum,
        lap_infants: lapNum,
        attendee_names: finalAttendees,
        promo_code_used: null,
        adult_unit_price: sug.adultUnit || 0,
        child_unit_price: sug.childUnit || 0,
        total_amount: totalAmtNum,
        total_paid: totalPaidNum,
        financial_status: finStatus,
        status: resStatus,
        reviewed_by_agency: true,
        package_selections: packageSelectionsPayload,
        client_notes: String(manualBookingModal.client_notes || '').trim(),
        agency_notes: String(manualBookingModal.agency_notes || '').trim(),
        contact_name: computedContact,
      };

      const { data: created, error } = await supabase
        .from('reservations')
        .insert([insertRow])
        .select()
        .single();
      if (error) throw error;

      if (totalPaidNum > 0 && created?.id) {
        await supabase.from('reservation_payments').insert([
          {
            reservation_id: created.id,
            reported_amount: totalPaidNum,
            confirmed_amount: totalPaidNum,
            receipt_url: '',
            payment_type: 'anticipo',
            status: 'confirmed',
          },
        ]);
      }

      // Guardar/verificar contacto en Google Contacts incluso cuando se crea con $0
      let contactNote = '';
      if (created?.id && String(manualBookingModal.phone || '').replace(/\D/g, '').length >= 10) {
        const syncRes = await syncContactForReservation(created.id, { silent: true });
        if (syncRes?.syncedToGoogle) {
          contactNote = syncRes.existed
            ? ` · Contacto existente en Gmail: "${syncRes.contactName}"`
            : ` · Contacto guardado en Gmail: "${syncRes.contactName}"`;
        }
      }

      closeManualBookingModal();
      setActiveTab('all');
      setSelectedReservationId(created?.id || null);
      setFeedback(
        `Reservación manual ${folio} creada para ${cleanHolder} (${totalSeatsNum} lugar(es) · Abonado: ${formatMXN(totalPaidNum)})${contactNote}.`
      );
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(
        err?.message ||
          'No se pudo crear la reservación manual. Verifica haber ejecutado el SQL de actualización en Supabase.'
      );
    } finally {
      setBusy(false);
    }
  };

  // ============================================================================
  // CAMBIAR RESERVACIÓN DE UN VIAJE A OTRO (SOLO AGENCIA, CONSERVA LO ABONADO)
  // ============================================================================
  const openTransferModal = (res) => {
    if (!res) return;
    clearMessages();
    const candidateTours = activeToursList.length > 0 ? activeToursList : orderedTours;
    const otherTour =
      candidateTours.find((t) => String(t.id) !== String(res.tour_id)) ||
      candidateTours[0] ||
      null;
    const datesForTarget = otherTour
      ? tourDates.filter((d) => String(d.tour_id) === String(otherTour.id) && d.is_active !== false)
      : [];
    const targetDate = datesForTarget[0] || null;
    const pkgs = otherTour ? normalizeTourPackages(otherTour) : [];
    const origAdults = Math.max(0, Number(res.adult_seats ?? res.totalSeats ?? 1) || 0);
    const origChildren = Math.max(0, Number(res.child_seats) || 0);
    const initCounts = {};
    pkgs.forEach((p, idx) => {
      initCounts[p.id] = {
        adults: idx === 0 ? origAdults : 0,
        children: idx === 0 ? origChildren : 0,
      };
    });
    const currentPm = getReservationPaymentMethod(res);
    const sug = otherTour
      ? computeSuggestedTotalForModal({
          tourId: otherTour.id,
          packageCounts: initCounts,
          paymentMethod: currentPm,
        })
      : { total: res.finalTotal };

    if (!transferModal) {
      navHistory?.push('agency:transfer', () => setTransferModal(null));
    }
    setTransferModal({
      res,
      tour_id: otherTour ? String(otherTour.id) : '',
      tour_date_id: targetDate ? String(targetDate.id) : '',
      packageCounts: initCounts,
      lap_infants: String(Number(res.lap_infants) || 0),
      payment_method: currentPm,
      total_amount: String(sug.total || 0),
      reset_wa_group_sent: true,
      note_reason: '',
    });
  };

  const closeTransferModal = () => {
    if (navHistory) {
      navHistory.pop('agency:transfer', () => setTransferModal(null));
    } else {
      setTransferModal(null);
    }
  };

  const handleConfirmTransfer = async (e) => {
    e.preventDefault();
    if (!transferModal?.res) return;
    clearMessages();

    const origRes = transferModal.res;
    const newTour = toursById[String(transferModal.tour_id)] || null;
    if (!newTour) {
      setErrorMsg('Selecciona el nuevo viaje destino.');
      return;
    }

    const newDateObj =
      tourDates.find((d) => String(d.id) === String(transferModal.tour_date_id)) || null;
    const newDepDate = newDateObj?.departure_date || newTour.departure_date || null;
    if (!newDepDate) {
      setErrorMsg('Selecciona la nueva fecha de salida.');
      return;
    }

    const pkgs = normalizeTourPackages(newTour);
    let adultsNum = 0;
    let childrenNum = 0;
    pkgs.forEach((p) => {
      const c = transferModal.packageCounts?.[p.id] || { adults: 0, children: 0 };
      adultsNum += Math.max(0, Math.floor(Number(c.adults) || 0));
      childrenNum += Math.max(0, Math.floor(Number(c.children) || 0));
    });
    const totalSeatsNum = adultsNum + childrenNum;
    if (totalSeatsNum < 1) {
      setErrorMsg('Debe haber al menos 1 lugar en el viaje destino.');
      return;
    }

    const newTotal = Math.max(0, Number(transferModal.total_amount) || 0);
    const preservedPaid = Math.max(0, Number(origRes.effectivePaid) || 0);
    const pm = transferModal.payment_method === 'card' ? 'card' : 'cash';
    const sug = computeSuggestedTotalForModal({
      tourId: newTour.id,
      packageCounts: transferModal.packageCounts,
      paymentMethod: pm,
    });

    const nextFinStatus = computeFinancialStatus(newTotal, preservedPaid);
    const nextStatus = nextFinStatus === 'Liquidada' ? 'liquidada' : 'confirmada';

    const todayStr = formatDateDMY(getLocalTodayISO());
    const reasonSuffix = String(transferModal.note_reason || '').trim()
      ? ` Motivo: ${String(transferModal.note_reason).trim()}.`
      : '';
    const auditLine = `[${todayStr}] Cambio de viaje: de ${origRes.tourTitle} (${formatDateDMY(origRes.departureDate) || 'sin fecha'}) a ${newTour.title} (${formatDateDMY(newDepDate)}). Abonado conservado: ${formatMXN(preservedPaid)}.${reasonSuffix}`;
    const nextAgencyNotes = [String(origRes.agency_notes || '').trim(), auditLine]
      .filter(Boolean)
      .join('\n');

    const packageSelectionsPayload = (sug.lines || []).map((line) => ({
      package_id: line.package_id,
      package_name: line.package_name,
      includes_lodging: Boolean(line.includes_lodging),
      adults: line.adults,
      children: line.children,
      seats: line.seats,
      adult_unit_price: line.effective_adult_unit_price,
      child_unit_price: line.effective_child_unit_price,
      min_deposit_per_seat: line.min_deposit_per_seat,
      subtotal: line.effective_subtotal,
      payment_method: pm,
      payment_method_label: sug.paymentMethodLabel,
    }));

    setBusy(true);
    try {
      const updatePayload = {
        tour_id: newTour.id,
        tour_title: newTour.title,
        tour_date_id: newDateObj?.id || null,
        selected_departure_date: newDepDate,
        return_date: newDateObj?.return_date || null,
        return_time: newDateObj?.return_time || '',
        transport_type: newTour.transport_type || 'Autobús',
        hotel_name: tourHasLodging(newTour) ? newTour.hotel_name || '' : '',
        hotel_stars: tourHasLodging(newTour) ? newTour.hotel_stars || null : null,
        hotel_address: tourHasLodging(newTour) ? newTour.hotel_address || '' : '',
        seats: totalSeatsNum,
        adult_seats: adultsNum,
        child_seats: childrenNum,
        lap_infants: Math.max(0, Math.floor(Number(transferModal.lap_infants) || 0)),
        adult_unit_price: sug.adultUnit || 0,
        child_unit_price: sug.childUnit || 0,
        total_amount: newTotal,
        financial_status: nextFinStatus,
        status: nextStatus,
        package_selections: packageSelectionsPayload,
        room_arrangement: tourHasLodging(newTour) ? origRes.room_arrangement || [] : [],
        room_summary: tourHasLodging(newTour) ? origRes.room_summary || '' : '',
        agency_notes: nextAgencyNotes,
        reviewed_by_agency: true,
      };
      if (transferModal.reset_wa_group_sent) {
        updatePayload.wa_group_sent_at = null;
      }
      // Al cambiar de viaje/fecha, limpiar asientos del autobús anterior si existían
      if (Array.isArray(origRes.assigned_seats) && origRes.assigned_seats.length > 0) {
        updatePayload.assigned_seats = [];
      }

      const { error } = await supabase
        .from('reservations')
        .update(updatePayload)
        .eq('id', origRes.id);
      if (error) throw error;

      setManualEdits((prev) => {
        const copy = { ...prev };
        delete copy[origRes.id];
        return copy;
      });
      closeTransferModal();
      setFeedback(
        `Reservación ${origRes.folio} cambiada a "${newTour.title}" (${formatDateDMY(newDepDate)}) conservando ${formatMXN(preservedPaid)} abonados.`
      );
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo cambiar la reservación de viaje.');
    } finally {
      setBusy(false);
    }
  };

  // ============================================================================
  // INVITACIÓN AL GRUPO DE WHATSAPP (INDIVIDUAL + COLA RÁPIDA PARA TODOS)
  // ============================================================================
  const buildDefaultWaGroupMessage = ({ tourTitle, departureDate, departureTime, groupUrl }) => {
    const dateTxt = departureDate ? formatDateDMY(departureDate) : '';
    return [
      `¡Hola! Te saludamos de ${BRAND_INFO.agencyName}.`,
      `Ya está listo el grupo oficial de WhatsApp para nuestro viaje a *${tourTitle || 'tu destino'}*${dateTxt ? ` (${dateTxt})` : ''}${departureTime ? ` · Salida ${departureTime}` : ''}.`,
      'Ahí compartiremos los detalles finales de abordaje, ubicación y avisos del viaje.',
      '',
      'Únete dando clic en este enlace:',
      groupUrl || '[Pega aquí el enlace del grupo de WhatsApp]',
    ].join('\n');
  };

  const openWaGroupModal = (presetTourId = '', presetDateId = '') => {
    clearMessages();
    const chosenTour =
      (presetTourId && toursById[String(presetTourId)]) ||
      activeToursList[0] ||
      orderedTours[0] ||
      null;
    const datesForTour = chosenTour
      ? tourDates.filter((d) => String(d.tour_id) === String(chosenTour.id))
      : [];
    const chosenDate =
      (presetDateId && datesForTour.find((d) => String(d.id) === String(presetDateId))) ||
      datesForTour.find((d) => d.is_active !== false) ||
      datesForTour[0] ||
      null;
    const initUrl = String(chosenDate?.whatsapp_group_url || '').trim();

    if (!waGroupModal) {
      navHistory?.push('agency:waGroup', () => setWaGroupModal(null));
    }
    setWaGroupModal({
      tourId: chosenTour ? String(chosenTour.id) : '',
      dateId: chosenDate ? String(chosenDate.id) : '',
      groupUrl: initUrl,
      customMessage: buildDefaultWaGroupMessage({
        tourTitle: chosenTour?.title || '',
        departureDate: chosenDate?.departure_date || '',
        departureTime: chosenDate?.departure_time || '',
        groupUrl: initUrl,
      }),
      queueActive: false,
      queueIds: [],
      queueIdx: 0,
      savingUrl: false,
    });
  };

  const closeWaGroupModal = () => {
    if (navHistory) {
      navHistory.pop('agency:waGroup', () => setWaGroupModal(null));
    } else {
      setWaGroupModal(null);
    }
  };

  const handleSaveWaGroupUrl = async () => {
    if (!waGroupModal?.dateId) return;
    clearMessages();
    const cleanUrl = String(waGroupModal.groupUrl || '').trim();
    setWaGroupModal((prev) => (prev ? { ...prev, savingUrl: true } : prev));
    try {
      const { error } = await supabase
        .from('tour_dates')
        .update({ whatsapp_group_url: cleanUrl })
        .eq('id', waGroupModal.dateId);
      if (error) throw error;

      const tourObj = toursById[String(waGroupModal.tourId)] || null;
      const dateObj = tourDates.find((d) => String(d.id) === String(waGroupModal.dateId)) || null;
      setWaGroupModal((prev) =>
        prev
          ? {
              ...prev,
              savingUrl: false,
              customMessage: buildDefaultWaGroupMessage({
                tourTitle: tourObj?.title || '',
                departureDate: dateObj?.departure_date || '',
                departureTime: dateObj?.departure_time || '',
                groupUrl: cleanUrl,
              }),
            }
          : prev
      );
      setFeedback(
        cleanUrl
          ? 'Enlace del grupo de WhatsApp guardado. Ya aparece también en "Consultar mi reservación" para los viajeros de esta salida.'
          : 'Enlace del grupo eliminado de esta fecha.'
      );
      await onRefreshAll?.();
    } catch (err) {
      setWaGroupModal((prev) => (prev ? { ...prev, savingUrl: false } : prev));
      setErrorMsg(
        err?.message ||
          'No se pudo guardar el enlace del grupo. Verifica haber ejecutado el SQL de actualización en Supabase.'
      );
    }
  };

  const sendWaGroupInviteToReservation = async (resObj, messageOverride = '') => {
    if (!resObj) return false;
    const phoneNum = formatWhatsAppPhone(resObj.phone);
    if (!phoneNum) {
      setErrorMsg(`${resObj.holder_name || 'Esta reservación'} no tiene número de WhatsApp registrado.`);
      return false;
    }

    const linkedDateObj =
      tourDates.find((d) => resObj.tour_date_id && String(d.id) === String(resObj.tour_date_id)) ||
      tourDates.find(
        (d) =>
          String(d.tour_id) === String(resObj.tour_id) &&
          String(d.departure_date || '').slice(0, 10) ===
            String(resObj.departureDate || '').slice(0, 10)
      ) ||
      null;

    const groupUrl = String(waGroupModal?.groupUrl || linkedDateObj?.whatsapp_group_url || '').trim();
    if (!groupUrl) {
      setErrorMsg('Primero pega y guarda el enlace del grupo de WhatsApp para esta fecha.');
      return false;
    }

    const baseMsg =
      messageOverride ||
      buildDefaultWaGroupMessage({
        tourTitle: resObj.tourTitle,
        departureDate: resObj.departureDate,
        departureTime: linkedDateObj?.departure_time || '',
        groupUrl,
      });
    const personalizedMsg = resObj.holder_name
      ? baseMsg.replace(/^¡Hola!/, `¡Hola ${resObj.holder_name}!`)
      : baseMsg;

    triggerClientNotification({
      phone: resObj.phone,
      email: '',
      subject: '',
      message: personalizedMsg,
      channel: 'whatsapp',
    });

    try {
      await supabase
        .from('reservations')
        .update({ wa_group_sent_at: new Date().toISOString() })
        .eq('id', resObj.id);
      await onRefreshAll?.();
    } catch {
      // ignore tracking error if column missing
    }
    return true;
  };

  const closeMobileDetail = () => {
    if (navHistory) {
      navHistory.popTo('agency:mobileDetail', () => setMobileDetailOpen(false));
    } else {
      setMobileDetailOpen(false);
    }
  };

  const switchAgencyTab = (nextTab) => {
    if (nextTab === activeTab) return;
    const prevTab = activeTab;
    navHistory?.push('agency:tab', () => {
      setActiveTab(prevTab);
      setSelectedReservationId(null);
      setMobileDetailOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    setActiveTab(nextTab);
    if (nextTab === 'pending' || nextTab === 'all') {
      setSelectedReservationId(null);
      setMobileDetailOpen(false);
    }
  };

  const clearMessages = () => {
    setFeedback('');
    setErrorMsg('');
  };

  const handleChangeWaMode = (nextMode) => {
    setWaMode(nextMode);
    try {
      localStorage.setItem('tt_wa_mode', nextMode);
    } catch {
      // ignore storage errors
    }
  };

  const handleSelectBankAccount = async (nextAccountId) => {
    clearMessages();
    if (!onChangeBankAccount) return;
    setSavingBankAccount(true);
    try {
      const result = await onChangeBankAccount(nextAccountId);
      const chosen = BANK_ACCOUNTS.find((acc) => acc.id === nextAccountId);
      if (result?.synced) {
        setFeedback(
          `Cuenta bancaria activa cambiada a ${chosen?.shortLabel || nextAccountId} (${chosen?.holder || ''}).`
        );
      } else {
        setErrorMsg(
          'La cuenta cambió solo en este navegador. Ejecuta el SQL de la tabla app_settings en Supabase para sincronizarla con todos los clientes.'
        );
      }
    } finally {
      setSavingBankAccount(false);
    }
  };

  // Ordenamiento arrastrable y con flechas para "Tours existentes"
  const [optimisticTourOrder, setOptimisticTourOrder] = useState(null);
  const [draggingTourId, setDraggingTourId] = useState(null);
  const [dragOverTourId, setDragOverTourId] = useState(null);
  const [savingTourOrder, setSavingTourOrder] = useState(false);
  const tourCardRefs = useRef({});
  const dragTourStateRef = useRef(null);

  useEffect(() => {
    setOptimisticTourOrder(null);
  }, [tours]);

  const orderedTours = useMemo(() => {
    if (!Array.isArray(optimisticTourOrder) || optimisticTourOrder.length === 0) {
      return tours;
    }
    const orderIdx = new Map(optimisticTourOrder.map((id, i) => [String(id), i]));
    return [...tours].sort((a, b) => {
      const ia = orderIdx.has(String(a.id)) ? orderIdx.get(String(a.id)) : Number.MAX_SAFE_INTEGER;
      const ib = orderIdx.has(String(b.id)) ? orderIdx.get(String(b.id)) : Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
  }, [tours, optimisticTourOrder]);

  const toursById = useMemo(() => {
    const map = {};
    orderedTours.forEach((t) => {
      map[String(t.id)] = t;
    });
    return map;
  }, [orderedTours]);

  const activeToursList = useMemo(
    () => orderedTours.filter((t) => t.is_active !== false),
    [orderedTours]
  );

  const archivedToursList = useMemo(
    () => orderedTours.filter((t) => t.is_active === false),
    [orderedTours]
  );

  const filteredToursForList = useMemo(() => {
    if (tourListFilter === 'active') return activeToursList;
    if (tourListFilter === 'archived') return archivedToursList;
    return orderedTours;
  }, [tourListFilter, activeToursList, archivedToursList, orderedTours]);

  const commitTourReorder = async (fromVisibleIdx, toVisibleIdx) => {
    if (
      fromVisibleIdx < 0 ||
      toVisibleIdx < 0 ||
      fromVisibleIdx === toVisibleIdx ||
      fromVisibleIdx >= filteredToursForList.length ||
      toVisibleIdx >= filteredToursForList.length
    ) {
      return;
    }
    clearMessages();

    const allIds = orderedTours.map((t) => String(t.id));
    const visibleIds = filteredToursForList.map((t) => String(t.id));
    const visibleSlotIndices = visibleIds.map((id) => allIds.indexOf(id));

    const nextVisibleIds = [...visibleIds];
    const [movedId] = nextVisibleIds.splice(fromVisibleIdx, 1);
    nextVisibleIds.splice(toVisibleIdx, 0, movedId);

    const nextAllIds = [...allIds];
    visibleSlotIndices.forEach((slotIdx, i) => {
      if (slotIdx >= 0) {
        nextAllIds[slotIdx] = nextVisibleIds[i];
      }
    });

    setOptimisticTourOrder(nextAllIds);
    if (!onSaveTourOrder) {
      setFeedback('Orden actualizado en vista previa. Actualiza ToursTehuacanApp.jsx para sincronizarlo en el catálogo público.');
      return;
    }

    setSavingTourOrder(true);
    try {
      const res = await onSaveTourOrder(nextAllIds);
      if (res?.synced) {
        setFeedback('Orden de tours guardado y actualizado para el catálogo público.');
      } else {
        setFeedback('Orden guardado localmente en este navegador. Verifica la tabla app_settings en Supabase.');
      }
    } finally {
      setSavingTourOrder(false);
    }
  };

  const handleTourDragPointerDown = (e, tourId, visibleIdx) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (filteredToursForList.length < 2 || savingTourOrder) return;
    e.preventDefault();
    const idStr = String(tourId);
    dragTourStateRef.current = {
      pointerId: e.pointerId,
      sourceId: idStr,
      sourceIdx: visibleIdx,
      targetId: idStr,
      targetIdx: visibleIdx,
    };
    setDraggingTourId(idStr);
    setDragOverTourId(idStr);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore pointer capture errors
    }
  };

  const handleTourDragPointerMove = (e) => {
    const drag = dragTourStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const pointerY = e.clientY;
    let bestIdx = drag.sourceIdx;
    let bestId = drag.sourceId;
    let bestDist = Infinity;

    filteredToursForList.forEach((item, idx) => {
      const el = tourCardRefs.current[String(item.id)];
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const dist = Math.abs(pointerY - midY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
        bestId = String(item.id);
      }
    });

    if (drag.targetId !== bestId) {
      drag.targetId = bestId;
      drag.targetIdx = bestIdx;
      setDragOverTourId(bestId);
    }
  };

  const handleTourDragPointerEnd = (e) => {
    const drag = dragTourStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragTourStateRef.current = null;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    const { sourceIdx, targetIdx } = drag;
    setDraggingTourId(null);
    setDragOverTourId(null);
    if (targetIdx !== sourceIdx) {
      commitTourReorder(sourceIdx, targetIdx);
    }
  };

  const paymentsByReservation = useMemo(() => {
    const map = {};
    payments.forEach((p) => {
      if (!p?.reservation_id) return;
      const key = String(p.reservation_id);
      if (!map[key]) map[key] = [];
      map[key].push(p);
    });
    return map;
  }, [payments]);

  const enrichedReservations = useMemo(() => {
    return reservations.map((res) => {
      const tour = toursById[String(res.tour_id)] || null;
      const resPayments = paymentsByReservation[String(res.id)] || [];
      const pendingPayments = resPayments.filter(isPaymentPending);
      const latestConfirmedPayment = resPayments.find(isPaymentConfirmed) || null;

      const finalTotal = Number(res.total_amount) || 0;
      const effectivePaid = Number(res.total_paid) || 0;
      const remaining = Math.max(0, finalTotal - effectivePaid);
      const credit = Math.max(0, effectivePaid - finalTotal);
      const computedStatus = computeFinancialStatus(finalTotal, effectivePaid);

      const rawStatus = normalizeStatus(res.status);
      const isAbandonedClipDraft =
        rawStatus === 'pendiente_pago_tarjeta' &&
        effectivePaid <= 0 &&
        !resPayments.some(isPaymentConfirmed);

      const isUnreviewedNew =
        !isAbandonedClipDraft &&
        !Boolean(res.reviewed_by_agency) &&
        (!rawStatus ||
          rawStatus === 'pendiente_confirmacion' ||
          rawStatus === 'reservada' ||
          rawStatus === 'nueva' ||
          rawStatus === 'pendiente');

      const needsReview = !isAbandonedClipDraft && (pendingPayments.length > 0 || isUnreviewedNew);

      const attendeesText = Array.isArray(res.attendee_names)
        ? res.attendee_names.join(', ')
        : String(res.attendee_names || '');

      const totalSeats =
        Number(res.seats) ||
        (Number(res.adult_seats || 0) + Number(res.child_seats || 0)) ||
        1;

      const hasClientPrice = Boolean(
        String(res.promo_code_used || '').trim() ||
          (tour &&
            Number(tour.client_price) > 0 &&
            Number(tour.normal_price) > Number(tour.client_price) &&
            Number(res.adult_unit_price) > 0 &&
            Number(res.adult_unit_price) <= Number(tour.client_price))
      );

      const isDeletedTour = !tour;
      const isInactiveOrDeletedTour = isDeletedTour || tour?.is_active === false;
      const computedContactName = buildTripContactName({
        holderName: res.holder_name,
        tourKeyword: tour?.contact_keyword,
        tourTitle: res.tour_title || tour?.title,
        departureDate: res.selected_departure_date || res.departure_date,
      });
      const displayContactName = String(res.contact_name || '').trim() || computedContactName;

      return {
        ...res,
        tour,
        computedContactName,
        displayContactName,
        isDeletedTour,
        isInactiveOrDeletedTour,
        tourTitle: res.tour_title || tour?.title || 'Tour sin título',
        departureDate: res.selected_departure_date || res.departure_date || '',
        resPayments,
        pendingPayments,
        latestConfirmedPayment,
        isAbandonedClipDraft,
        isUnreviewedNew,
        needsReview,
        finalTotal,
        effectivePaid,
        remaining,
        credit,
        computedStatus,
        attendeesText,
        totalSeats,
        assignedSeatsList: Object.prototype.hasOwnProperty.call(localSeatsMap, String(res.id))
          ? parseAssignedSeats(localSeatsMap[String(res.id)])
          : parseAssignedSeats(res.assigned_seats),
        assignedSeatsDisplay: formatAssignedSeatsDisplay(
          Object.prototype.hasOwnProperty.call(localSeatsMap, String(res.id))
            ? localSeatsMap[String(res.id)]
            : res.assigned_seats
        ),
        hasClientPrice,
        clientPriceLabel: hasClientPrice ? 'SI' : 'NO',
      };
    });
  }, [reservations, toursById, paymentsByReservation, localSeatsMap]);

  const deletedTourTitles = useMemo(() => {
    const set = new Set();
    enrichedReservations.forEach((r) => {
      if (r.isDeletedTour && r.tourTitle) {
        set.add(r.tourTitle);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [enrichedReservations]);

  const abandonedClipDrafts = useMemo(
    () => enrichedReservations.filter((r) => r.isAbandonedClipDraft),
    [enrichedReservations]
  );

  const realReservationsCount = useMemo(
    () => enrichedReservations.filter((r) => !r.isAbandonedClipDraft).length,
    [enrichedReservations]
  );

  const pendingReservations = useMemo(
    () => enrichedReservations.filter((r) => r.needsReview),
    [enrichedReservations]
  );

  const filteredAllReservations = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    return enrichedReservations.filter((r) => {
      if (r.isAbandonedClipDraft && !showUnpaidCardDrafts) return false;
      if (hideArchivedInRes && r.isInactiveOrDeletedTour) return false;
      if (tourFilter !== 'ALL') {
        if (String(tourFilter).startsWith('DELETED::')) {
          const targetTitle = String(tourFilter).slice('DELETED::'.length);
          if (!r.isDeletedTour || r.tourTitle !== targetTitle) return false;
        } else if (String(r.tour_id) !== String(tourFilter)) {
          return false;
        }
      }
      if (statusFilter === 'PENDING_REVIEW' && !r.needsReview) return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'PENDING_REVIEW') {
        if (normalizeStatus(r.computedStatus) !== normalizeStatus(statusFilter)) return false;
      }
      if (!q) return true;

      const haystack = normalizeSearchText(
        [
          r.folio,
          r.holder_name,
          r.contact_name,
          r.computedContactName,
          r.curp,
          r.phone,
          r.email,
          r.emergency_contact,
          r.tourTitle,
          r.departureDate,
          formatDateDMY(r.departureDate),
          r.attendeesText,
          r.promo_code_used,
          r.client_notes,
          r.assignedSeatsDisplay,
          ...(r.assignedSeatsList || []),
        ]
          .filter(Boolean)
          .join(' ')
      );

      return haystack.includes(q);
    });
  }, [enrichedReservations, searchQuery, statusFilter, tourFilter, hideArchivedInRes, showUnpaidCardDrafts]);

  const visibleList =
    activeTab === 'pending' ? pendingReservations : filteredAllReservations;

  const selectedReservation = useMemo(() => {
    if (!visibleList.length) return null;
    return (
      visibleList.find((r) => String(r.id) === String(selectedReservationId)) ||
      visibleList[0]
    );
  }, [visibleList, selectedReservationId]);

  const mobileSelectedReservation = useMemo(() => {
    if (!selectedReservationId) return null;
    return (
      enrichedReservations.find((r) => String(r.id) === String(selectedReservationId)) ||
      null
    );
  }, [enrichedReservations, selectedReservationId]);

  const handleOpenReservationCard = (resId) => {
    setSelectedReservationId(resId);
    if (isMobile) {
      if (!mobileDetailOpen) {
        navHistory?.push('agency:mobileDetail', () => setMobileDetailOpen(false));
      }
      setMobileDetailOpen(true);
    }
  };

  const getManualDraft = (res) => {
    if (manualEdits[res.id]) return manualEdits[res.id];
    return {
      total_amount: String(res.finalTotal ?? 0),
      total_paid: String(res.effectivePaid ?? 0),
      agency_notes: res.agency_notes || '',
    };
  };

  const handleManualFieldChange = (resId, baseRes, field, value) => {
    const current = getManualDraft(baseRes);
    setManualEdits((prev) => ({
      ...prev,
      [resId]: {
        ...current,
        [field]: value,
      },
    }));
  };

  // Construcción de mensajes completos (resumen y confirmación de abono)
  const buildReservationSummaryPayload = (res) => {
    const isPaidInFull = res.finalTotal > 0 && res.remaining === 0;
    const directUrl = buildReservationDirectLink(res.folio);
    const lines = [
      `Hola ${res.holder_name || ''}, te saludamos de ${BRAND_INFO.agencyName}.`,
      'Te compartimos el resumen actualizado de tu reservación:',
      `• Folio: ${res.folio || ''}`,
      `• Viaje: ${res.tourTitle}${res.departureDate ? ` (${formatDateDMY(res.departureDate)})` : ''}`,
      `• Asientos: ${res.totalSeats}`,
      `• Total del viaje: ${formatMXN(res.finalTotal)}`,
      `• Total abonado: ${formatMXN(res.effectivePaid)}`,
      isPaidInFull
        ? '• Estado: Liquidada ($0.00 pendiente)'
        : `• Saldo pendiente: ${formatMXN(res.remaining)}`,
    ];
    if (res.credit > 0) {
      lines.push(`• Saldo a favor: ${formatMXN(res.credit)}`);
    }
    if (res.folio) {
      lines.push('');
      lines.push('Consulta, descarga tu pase/contrato o registra abonos a tu reservación en este enlace:');
      lines.push(directUrl);
    }
    lines.push('');
    lines.push('Cualquier duda estamos a tus órdenes.');

    return {
      subject: `Resumen de reservación ${res.folio || ''} - ${BRAND_INFO.agencyName}`,
      message: lines.join('\n'),
    };
  };

  const buildPaymentConfirmationPayload = (res, pay, overrideTotals = null) => {
    const confirmedAmt = Number(pay?.confirmed_amount ?? pay?.reported_amount ?? 0);
    const totalAmount = overrideTotals?.finalTotal ?? res.finalTotal;
    const totalPaid = overrideTotals?.effectivePaid ?? res.effectivePaid;
    const remaining = Math.max(0, totalAmount - totalPaid);
    const credit = Math.max(0, totalPaid - totalAmount);
    const isPaidInFull = totalAmount > 0 && remaining === 0;
    const paymentKind = pay?.payment_type === 'anticipo' ? 'anticipo' : 'abono';
    const directUrl = buildReservationDirectLink(res.folio);

    const lines = [
      `Hola ${res.holder_name || ''}, te saludamos de ${BRAND_INFO.agencyName}.`,
      isPaidInFull
        ? `¡Confirmamos que tu ${paymentKind} ha sido verificado y tu reservación quedó LIQUIDADA!`
        : `Confirmamos que tu ${paymentKind} ha sido verificado y aplicado a tu reservación:`,
      `• Folio: ${res.folio || ''}`,
      `• Viaje: ${res.tourTitle}${res.departureDate ? ` (${formatDateDMY(res.departureDate)})` : ''}`,
      `• Monto verificado: ${formatMXN(confirmedAmt)}`,
      `• Total abonado: ${formatMXN(totalPaid)} de ${formatMXN(totalAmount)}`,
      isPaidInFull
        ? '• Estado: Liquidada ($0.00 pendiente)'
        : `• Saldo restante: ${formatMXN(remaining)}`,
    ];

    if (credit > 0) {
      lines.push(`• Saldo a favor: ${formatMXN(credit)}`);
    }

    if (res.folio) {
      lines.push('');
      lines.push(
        isPaidInFull
          ? 'Descarga tu Pase de Abordar liquidado y tu contrato actualizado desde este enlace:'
          : 'Consulta tu saldo, descarga tu contrato o registra nuevos abonos desde este enlace:'
      );
      lines.push(directUrl);
    }

    lines.push('');
    lines.push(
      isPaidInFull
        ? '¡Muchas gracias por tu preferencia! Nos vemos pronto en el viaje.'
        : '¡Muchas gracias por tu pago! Cualquier duda estamos a tus órdenes.'
    );

    const subject = isPaidInFull
      ? `Reservación liquidada (${res.folio || ''}) - ${BRAND_INFO.agencyName}`
      : `Abono verificado (${res.folio || ''}) - ${BRAND_INFO.agencyName}`;

    return {
      subject,
      message: lines.join('\n'),
    };
  };

  // Lanzador unificado: abre Gmail en nueva pestaña con mensaje cargado y WhatsApp (1 pestaña fija o App de Windows)
  const triggerClientNotification = ({ phone, email, subject, message, channel = 'both' }) => {
    const hasPhone = Boolean(formatWhatsAppPhone(phone));
    const hasEmail = Boolean(String(email || '').trim());

    const wantWa = (channel === 'both' || channel === 'whatsapp') && hasPhone;
    const wantEmail = (channel === 'both' || channel === 'email') && hasEmail;

    if (!wantWa && !wantEmail) {
      setErrorMsg('Esta reservación no tiene teléfono ni correo registrados para notificar.');
      return;
    }

    let blockedPopup = false;

    if (wantEmail) {
      const gmailUrl = buildGmailComposeUrl({ email, subject, body: message });
      const emailWin = window.open(gmailUrl, '_blank');
      if (!emailWin) blockedPopup = true;
    }

    if (wantWa) {
      const waUrl = buildWhatsAppUrl({ phone, message, mode: waMode });
      if (waMode === 'desktop') {
        const tempLink = document.createElement('a');
        tempLink.href = waUrl;
        tempLink.style.display = 'none';
        document.body.appendChild(tempLink);
        tempLink.click();
        document.body.removeChild(tempLink);
      } else {
        // Reutiliza siempre la misma pestaña nombrada para WhatsApp Web
        const waWin = window.open(waUrl, 'tt_whatsapp_web');
        if (!waWin) blockedPopup = true;
      }
    }

    if (blockedPopup) {
      setFeedback(
        'Tu navegador bloqueó una segunda pestaña emergente. Haz clic en el ícono de ventanas bloqueadas en la barra de direcciones y elige "Permitir siempre" para abrir Correo y WhatsApp con un solo clic.'
      );
    }
  };

  // Guardar ajuste manual y marcar revisado en Supabase
  const handleSaveManualReservation = async (res) => {
    clearMessages();
    setBusy(true);
    try {
      const draft = getManualDraft(res);
      const newTotal = Math.max(0, Number(draft.total_amount) || 0);
      const newPaid = Math.max(0, Number(draft.total_paid) || 0);
      const nextFinancialStatus = computeFinancialStatus(newTotal, newPaid);
      const nextStatus =
        nextFinancialStatus === 'Liquidada' ? 'liquidada' : 'confirmada';

      const { error } = await supabase
        .from('reservations')
        .update({
          total_amount: newTotal,
          total_paid: newPaid,
          financial_status: nextFinancialStatus,
          status: nextStatus,
          agency_notes: draft.agency_notes || '',
          reviewed_by_agency: true,
        })
        .eq('id', res.id);

      if (error) throw error;

      let contactSyncMsg = '';
      if (String(res.phone || '').replace(/\D/g, '').length >= 10) {
        const cRes = await syncContactForReservation(res.id, { silent: true });
        if (cRes?.syncedToGoogle) {
          contactSyncMsg = cRes.existed
            ? ` Contacto Gmail existente: "${cRes.contactName}".`
            : ` Contacto guardado en Gmail: "${cRes.contactName}".`;
        }
      }

      setManualEdits((prev) => {
        const next = { ...prev };
        delete next[res.id];
        return next;
      });

      await onRefreshAll?.();

      if (res.pendingPayments.length > 0) {
        setFeedback(
          `Reservación ${res.folio} guardada.${contactSyncMsg} Sigue en pendientes porque tiene ${res.pendingPayments.length} comprobante(s) por aprobar o rechazar.`
        );
      } else {
        setFeedback(`Reservación ${res.folio} actualizada y marcada como revisada.${contactSyncMsg}`);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo actualizar la reservación.');
    } finally {
      setBusy(false);
    }
  };

  // Verificar un pago en línea de Clip directamente contra la API de Clip
  const handleVerifyClipPayment = async (pay, res) => {
    const clipInfo = parseClipReceipt(pay?.receipt_url);
    if (!clipInfo?.paymentRequestId) return;
    clearMessages();
    setVerifyingClipPayId(pay.id);
    try {
      const resp = await fetch('/api/clip-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentRequestId: clipInfo.paymentRequestId }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(json?.error || 'No se pudo consultar Clip.');
      }
      const r0 = Array.isArray(json.results) ? json.results[0] : null;
      await onRefreshAll?.();
      if (r0?.confirmed) {
        setFeedback(
          `Pago Clip confirmado por ${formatMXN(r0.amount || pay.reported_amount || 0)}${
            r0.receiptNo ? ` (Recibo #${r0.receiptNo})` : ''
          } para ${res?.folio || ''}.`
        );
      } else if (r0?.rejected) {
        setFeedback(`El enlace Clip de ${res?.folio || ''} expiró o fue cancelado (marcado como rechazado).`);
      } else {
        setFeedback(`Estado actual en Clip: ${r0?.clipStatus || 'pendiente de pago'}.`);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Error al verificar el pago en Clip.');
    } finally {
      setVerifyingClipPayId(null);
    }
  };

  // Aprobar o rechazar un comprobante de reservation_payments
  const handlePaymentAction = async (type, pay, res) => {
    clearMessages();
    setBusy(true);
    try {
      if (type === 'approve') {
        const rawAmt = confirmAmounts[pay.id] ?? pay.reported_amount ?? 0;
        const confirmedAmt = Number(rawAmt);
        if (Number.isNaN(confirmedAmt) || confirmedAmt <= 0) {
          setErrorMsg('Ingresa un monto confirmado mayor a 0 antes de aprobar.');
          setBusy(false);
          return;
        }

        const { error: payErr } = await supabase
          .from('reservation_payments')
          .update({
            status: 'confirmed',
            confirmed_amount: confirmedAmt,
          })
          .eq('id', pay.id);

        if (payErr) throw payErr;

        const nextPaid = (Number(res.total_paid) || 0) + confirmedAmt;
        const nextFinancialStatus = computeFinancialStatus(res.finalTotal, nextPaid);
        const nextStatus =
          nextFinancialStatus === 'Liquidada' ? 'liquidada' : 'confirmada';

        const { error: resErr } = await supabase
          .from('reservations')
          .update({
            total_paid: nextPaid,
            financial_status: nextFinancialStatus,
            status: nextStatus,
            reviewed_by_agency: true,
          })
          .eq('id', res.id);

        if (resErr) throw resErr;

        setManualEdits((prev) => {
          const next = { ...prev };
          delete next[res.id];
          return next;
        });

        const approvedPay = { ...pay, confirmed_amount: confirmedAmt, status: 'confirmed' };
        const totalsOverride = { finalTotal: res.finalTotal, effectivePaid: nextPaid };
        const notifPayload = buildPaymentConfirmationPayload(res, approvedPay, totalsOverride);

        setLastApprovedNotice({
          folio: res.folio,
          holderName: res.holder_name || 'Cliente',
          tourTitle: res.tourTitle,
          phone: res.phone || '',
          email: res.email || '',
          confirmedAmount: confirmedAmt,
          totalPaid: nextPaid,
          finalTotal: res.finalTotal,
          remaining: Math.max(0, res.finalTotal - nextPaid),
          statusLabel: nextFinancialStatus,
          subject: notifPayload.subject,
          message: notifPayload.message,
        });

        let contactSyncMsg = '';
        if (String(res.phone || '').replace(/\D/g, '').length >= 10) {
          const cRes = await syncContactForReservation(res.id, { silent: true });
          if (cRes?.syncedToGoogle) {
            contactSyncMsg = cRes.existed
              ? ` Contacto Gmail existente: "${cRes.contactName}".`
              : ` Contacto guardado en Gmail: "${cRes.contactName}".`;
          }
        }

        setFeedback(
          `Comprobante aprobado por ${formatMXN(confirmedAmt)}. Nuevo total abonado: ${formatMXN(nextPaid)}.${contactSyncMsg}`
        );
      } else {
        const { error: payErr } = await supabase
          .from('reservation_payments')
          .update({
            status: 'rejected',
            confirmed_amount: 0,
          })
          .eq('id', pay.id);

        if (payErr) throw payErr;

        const { error: resErr } = await supabase
          .from('reservations')
          .update({
            reviewed_by_agency: true,
          })
          .eq('id', res.id);

        if (resErr) throw resErr;

        setLastApprovedNotice(null);
        setFeedback('Comprobante marcado como rechazado.');
      }

      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo procesar el comprobante.');
    } finally {
      setBusy(false);
    }
  };

  // Eliminar reservación (borrando primero sus pagos relacionados)
  const handleDeleteRes = async (res) => {
    clearMessages();
    const ok = window.confirm(
      `¿Eliminar la reservación ${res.folio || ''} de ${res.holder_name || 'este cliente'}? Esta acción no se puede deshacer.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      const { error: payDelErr } = await supabase
        .from('reservation_payments')
        .delete()
        .eq('reservation_id', res.id);
      if (payDelErr) throw payDelErr;

      const { error: resDelErr } = await supabase
        .from('reservations')
        .delete()
        .eq('id', res.id);
      if (resDelErr) throw resDelErr;

      setSelectedReservationId(null);
      setMobileDetailOpen(false);
      setLastApprovedNotice(null);
      setFeedback(`Reservación ${res.folio || ''} eliminada.`);
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo eliminar la reservación.');
    } finally {
      setBusy(false);
    }
  };

  const handleCleanupAbandonedClipDrafts = async () => {
    if (abandonedClipDrafts.length === 0) return;
    clearMessages();
    const ok = window.confirm(
      `¿Eliminar ${abandonedClipDrafts.length} intento(s) de pago con tarjeta sin completar? No afecta ninguna reservación pagada ni confirmada.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      const ids = abandonedClipDrafts.map((r) => r.id);
      await supabase.from('reservation_payments').delete().in('reservation_id', ids);
      const { error } = await supabase.from('reservations').delete().in('id', ids);
      if (error) throw error;
      setShowUnpaidCardDrafts(false);
      setSelectedReservationId(null);
      setFeedback(`Se limpiaron ${ids.length} intento(s) de tarjeta sin pago.`);
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudieron limpiar los intentos sin pago.');
    } finally {
      setBusy(false);
    }
  };

  // Catálogo combinado de elementos "Qué incluye"
  const availableInclusions = useMemo(() => {
    const combined = [
      ...DEFAULT_INCLUSIONS,
      ...(Array.isArray(inclusionCatalog) ? inclusionCatalog : []),
      ...(Array.isArray(tourForm.inclusions) ? tourForm.inclusions : []),
    ];
    return Array.from(new Set(combined.map((x) => String(x || '').trim()).filter(Boolean)));
  }, [inclusionCatalog, tourForm.inclusions]);

  const tourFormHasLodging = useMemo(
    () => Array.isArray(tourForm.inclusions) && tourForm.inclusions.some(isLodgingInclusion),
    [tourForm.inclusions]
  );

  const viewingTour = useMemo(() => {
    if (!viewingTourId) return null;
    return tours.find((t) => String(t.id) === String(viewingTourId)) || null;
  }, [tours, viewingTourId]);

  const handleToggleInclusion = (itemText) => {
    setTourForm((prev) => {
      const exists = prev.inclusions.includes(itemText);
      const nextInclusions = exists
        ? prev.inclusions.filter((x) => x !== itemText)
        : [...prev.inclusions, itemText];
      return { ...prev, inclusions: nextInclusions };
    });
  };

  const handleAddCustomInclusion = async () => {
    clearMessages();
    const cleaned = newInclusionInput.trim();
    if (!cleaned) return;

    const nextCatalog = Array.from(new Set([...availableInclusions, cleaned]));
    setTourForm((prev) => ({
      ...prev,
      inclusions: prev.inclusions.includes(cleaned)
        ? prev.inclusions
        : [...prev.inclusions, cleaned],
    }));
    setNewInclusionInput('');

    if (onSaveInclusionCatalog) {
      const res = await onSaveInclusionCatalog(nextCatalog);
      if (res?.synced) {
        setFeedback(`"${cleaned}" se guardó en la lista predeterminada para futuros viajes.`);
      } else {
        setFeedback(`"${cleaned}" se agregó localmente para este viaje.`);
      }
    }
  };

  const handleRemoveCustomInclusion = async (itemText) => {
    if (DEFAULT_INCLUSIONS.includes(itemText)) return;
    const nextCatalog = availableInclusions.filter((x) => x !== itemText);
    setTourForm((prev) => ({
      ...prev,
      inclusions: prev.inclusions.filter((x) => x !== itemText),
    }));
    if (onSaveInclusionCatalog) {
      await onSaveInclusionCatalog(nextCatalog);
    }
  };

  // Paquetes dentro del formulario de tour
  const handlePackageFieldChange = (pkgIdx, field, value) => {
    setTourForm((prev) => ({
      ...prev,
      packages: prev.packages.map((pkg, idx) =>
        idx === pkgIdx ? { ...pkg, [field]: value } : pkg
      ),
    }));
  };

  const handleAddPackageRow = () => {
    setTourForm((prev) => ({
      ...prev,
      packages: [
        ...prev.packages,
        {
          id: `pkg_${Date.now()}_${prev.packages.length + 1}`,
          name: '',
          card_price: '',
          cash_price: '',
          normal_price: '',
          client_price: '',
          card_child_price: '',
          min_deposit_per_seat: '',
          includes_lodging: true,
        },
      ],
    }));
  };

  const handleRemovePackageRow = (pkgIdx) => {
    setTourForm((prev) => {
      if (prev.packages.length <= 1) return prev;
      return {
        ...prev,
        packages: prev.packages.filter((_, idx) => idx !== pkgIdx),
      };
    });
  };

  // Fechas y asientos totales dentro del formulario de tour
  const handleDateRowChange = (dateIdx, field, value) => {
    setTourForm((prev) => ({
      ...prev,
      dates: prev.dates.map((dt, idx) =>
        idx === dateIdx ? { ...dt, [field]: value } : dt
      ),
    }));
  };

  const handleAddDateRow = () => {
    setTourForm((prev) => ({
      ...prev,
      dates: [
        ...prev.dates,
        {
          id: null,
          departure_date: '',
          departure_time: prev.dates[0]?.departure_time || '',
          departure_place: prev.dates[0]?.departure_place || '',
          return_date: '',
          return_time: prev.dates[0]?.return_time || '',
          total_seats: prev.dates[0]?.total_seats || '47',
          whatsapp_group_url: '',
          is_active: true,
        },
      ],
    }));
  };

  const handleRemoveDateRow = (dateIdx) => {
    const target = tourForm.dates[dateIdx];
    if (target?.id) {
      const cap = getDateCapacityInfo(target, reservations);
      if (cap.occupiedSeats > 0) {
        setErrorMsg(
          `No puedes borrar la fecha ${formatDateDMY(target.departure_date)} porque ya tiene ${cap.occupiedSeats} asiento(s) reservado(s). Puedes desactivarla en su lugar.`
        );
        return;
      }
      setDeletedDateIds((prev) => [...prev, target.id]);
    }
    setTourForm((prev) => ({
      ...prev,
      dates: prev.dates.filter((_, idx) => idx !== dateIdx),
    }));
  };

  const handleResetTourForm = () => {
    setTourForm(createEmptyTourForm());
    setDeletedDateIds([]);
    clearMessages();
  };

  // Tours CRUD (Ver / Editar / Eliminar)
  const handleEditTourClick = (tour) => {
    clearMessages();
    const isConcert = tourIsConcert(tour);
    const offers3Msi = tourOffers3MSI(tour);
    const pkgs = normalizeTourPackages(tour).map((p, idx) => ({
      id: p.id || `pkg_${idx + 1}`,
      name: p.name || (idx === 0 ? 'Tarifa general' : `Paquete ${idx + 1}`),
      card_price: String(p.card_price ?? p.normal_price ?? ''),
      cash_price: String(p.cash_price ?? p.normal_price ?? ''),
      normal_price: String(p.card_price ?? p.normal_price ?? ''),
      client_price: String(p.client_price ?? ''),
      card_child_price:
        p.card_child_price !== null && p.card_child_price !== undefined
          ? String(p.card_child_price)
          : '',
      min_deposit_per_seat: String(p.min_deposit_per_seat ?? ''),
      includes_lodging: p.includes_lodging !== false,
    }));

    const existingDates = tourDates
      .filter((d) => String(d.tour_id) === String(tour.id))
      .map((d) => ({
        id: d.id,
        tour_id: d.tour_id,
        departure_date: d.departure_date || '',
        departure_time: d.departure_time || '',
        departure_place: d.departure_place || '',
        return_date: d.return_date || '',
        return_time: d.return_time || '',
        total_seats: String(d.total_seats ?? 47),
        whatsapp_group_url: d.whatsapp_group_url || '',
        is_active: d.is_active !== false,
      }));

    setDeletedDateIds([]);
    setTourForm({
      id: tour.id,
      title: tour.title || '',
      contact_keyword: tour.contact_keyword || '',
      description: tour.description || '',
      transport_type: tour.transport_type || 'Autobús',
      card_media_id: tour.card_media_id || '',
      image_url: tour.image_url || '',
      is_active: tour.is_active !== false,
      is_concert: isConcert,
      offers_3msi: offers3Msi,
      inclusions: Array.isArray(tour.inclusions) ? [...tour.inclusions] : [],
      lodging_cost_per_person:
        tour.lodging_cost_per_person !== undefined && tour.lodging_cost_per_person !== null
          ? String(tour.lodging_cost_per_person)
          : '',
      hotel_name: tour.hotel_name || '',
      hotel_stars:
        tour.hotel_stars !== undefined && tour.hotel_stars !== null && Number(tour.hotel_stars) > 0
          ? String(tour.hotel_stars)
          : '',
      hotel_address: tour.hotel_address || '',
      packages:
        pkgs.length > 0
          ? pkgs
          : [
              {
                id: 'pkg_1',
                name: 'Tarifa general',
                card_price: '',
                cash_price: '',
                normal_price: '',
                client_price: '',
                card_child_price: '',
                min_deposit_per_seat: '',
                includes_lodging: true,
              },
            ],
      dates:
        existingDates.length > 0
          ? existingDates
          : [
              {
                id: null,
                departure_date: '',
                departure_time: '',
                departure_place: '',
                return_date: '',
                return_time: '',
                total_seats: '47',
                is_active: true,
              },
            ],
    });

    if (viewingTourId) {
      closeViewingTour();
    } else {
      setViewingTourId(null);
    }
    window.setTimeout(() => {
      tourFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleTourSubmit = async (e) => {
    e.preventDefault();
    clearMessages();

    const cleanTitle = tourForm.title.trim();
    if (!cleanTitle) {
      setErrorMsg('Escribe el nombre del tour.');
      return;
    }

    const isConcert = Boolean(tourForm.is_concert);
    const offers3Msi = Boolean(tourForm.offers_3msi);
    const hasLodging = !isConcert && tourFormHasLodging;
    const lodgingCost = hasLodging ? Math.max(0, Number(tourForm.lodging_cost_per_person) || 0) : 0;

    const cleanedPackages = tourForm.packages.map((p, idx) => {
      const cardPrice = Math.max(0, Number(p.card_price || p.normal_price) || 0);
      const cashPrice = isConcert
        ? cardPrice
        : p.cash_price !== '' && p.cash_price !== null && p.cash_price !== undefined
        ? Math.max(0, Number(p.cash_price) || 0)
        : cardPrice;
      const clientPrice = isConcert
        ? cardPrice
        : p.client_price !== '' && p.client_price !== null && p.client_price !== undefined
        ? Math.max(0, Number(p.client_price) || 0)
        : cashPrice;
      const pkgIncludesLodging = hasLodging ? p.includes_lodging !== false : false;
      const rawCardChild = p.card_child_price;
      const cardChildPrice = pkgIncludesLodging
        ? rawCardChild !== '' && rawCardChild !== null && rawCardChild !== undefined
          ? Math.max(0, Number(rawCardChild) || 0)
          : Math.max(0, cardPrice - lodgingCost)
        : null;
      const minDeposit = Math.max(0, Number(p.min_deposit_per_seat) || 0);
      return {
        id: p.id || `pkg_${idx + 1}`,
        name:
          String(p.name || '').trim() ||
          (tourForm.packages.length === 1 ? 'Tarifa general' : `Paquete ${idx + 1}`),
        card_price: cardPrice,
        cash_price: cashPrice,
        normal_price: cardPrice,
        client_price: clientPrice,
        card_child_price: cardChildPrice,
        min_deposit_per_seat: minDeposit,
        includes_lodging: pkgIncludesLodging,
        is_concert: isConcert,
        offers_3msi: offers3Msi,
      };
    });

    if (cleanedPackages.some((p) => p.card_price <= 0)) {
      setErrorMsg(
        isConcert
          ? 'Ingresa un Precio único mayor a $0 en cada paquete del tour.'
          : 'Ingresa un Precio normal (Tarjeta) mayor a $0 en cada paquete del tour.'
      );
      return;
    }

    if (!isConcert && cleanedPackages.some((p) => p.cash_price <= 0)) {
      setErrorMsg('Ingresa un Precio en efectivo mayor a $0 en cada paquete del tour.');
      return;
    }

    const anyPkgIncludesLodging = hasLodging && cleanedPackages.some((p) => p.includes_lodging);
    if (anyPkgIncludesLodging && lodgingCost <= 0) {
      setErrorMsg(
        'Marcaste Hospedaje en el viaje. Ingresa el costo de hospedaje por persona ($) para calcular el descuento a menores de 10 años y habitaciones extra.'
      );
      return;
    }

    const validDates = tourForm.dates.filter((d) => String(d.departure_date || '').trim());
    for (let i = 0; i < validDates.length; i += 1) {
      const dt = validDates[i];
      if (!String(dt.return_date || '').trim() || !String(dt.return_time || '').trim()) {
        setErrorMsg(
          `Completa la fecha y hora aproximada de regreso en la Fecha ${i + 1} (${formatDateDMY(dt.departure_date)}).`
        );
        return;
      }
      if (dt.return_date < dt.departure_date) {
        setErrorMsg(
          `En la Fecha ${i + 1}, la fecha de regreso (${formatDateDMY(dt.return_date)}) no puede ser anterior a la salida (${formatDateDMY(dt.departure_date)}).`
        );
        return;
      }
    }

    const hotelStarsNum =
      hasLodging && tourForm.hotel_stars !== '' && Number(tourForm.hotel_stars) > 0
        ? Math.min(5, Math.max(1, Math.floor(Number(tourForm.hotel_stars))))
        : null;

    setBusy(true);
    try {
      const selectedMedia = mediaList.find(
        (m) => String(m.id) === String(tourForm.card_media_id)
      );

      // Para compatibilidad con columnas base, guardamos la tarifa más accesible arriba
      const minNormalPkg = [...cleanedPackages].sort(
        (a, b) => a.normal_price - b.normal_price
      )[0];

      const payload = {
        title: cleanTitle,
        contact_keyword: String(tourForm.contact_keyword || '').trim().replace(/[^a-zA-Z0-9]/g, ''),
        description: tourForm.description.trim(),
        transport_type: String(tourForm.transport_type || 'Autobús').trim() || 'Autobús',
        normal_price: minNormalPkg.normal_price,
        client_price: minNormalPkg.client_price,
        min_deposit_per_seat: minNormalPkg.min_deposit_per_seat,
        card_media_id: tourForm.card_media_id || null,
        image_url: selectedMedia?.file_url || tourForm.image_url || '',
        is_active: tourForm.is_active,
        inclusions: tourForm.inclusions,
        has_lodging: hasLodging,
        lodging_cost_per_person: lodgingCost,
        hotel_name: hasLodging ? String(tourForm.hotel_name || '').trim() : '',
        hotel_stars: hotelStarsNum,
        hotel_address: hasLodging ? String(tourForm.hotel_address || '').trim() : '',
        packages: cleanedPackages,
      };

      let savedTourId = tourForm.id;

      if (tourForm.id) {
        const { error } = await supabase
          .from('tours')
          .update(payload)
          .eq('id', tourForm.id);
        if (error) throw error;
      } else {
        const { data: insertedTour, error } = await supabase
          .from('tours')
          .insert([payload])
          .select()
          .single();
        if (error) throw error;
        savedTourId = insertedTour?.id;
      }

      // Sincronizar fechas del tour (eliminadas, actualizadas y nuevas)
      if (savedTourId) {
        if (deletedDateIds.length > 0) {
          const { error: delDateErr } = await supabase
            .from('tour_dates')
            .delete()
            .in('id', deletedDateIds);
          if (delDateErr) throw delDateErr;
        }

        const existingDatesToUpdate = validDates.filter((d) => Boolean(d.id));
        const newDatesToInsert = validDates.filter((d) => !d.id);

        for (const dt of existingDatesToUpdate) {
          const { error: updErr } = await supabase
            .from('tour_dates')
            .update({
              departure_date: dt.departure_date,
              departure_time: String(dt.departure_time || '').trim(),
              departure_place: String(dt.departure_place || '').trim(),
              return_date: dt.return_date || null,
              return_time: String(dt.return_time || '').trim(),
              total_seats: Math.max(0, Math.floor(Number(dt.total_seats) || 0)),
              whatsapp_group_url: String(dt.whatsapp_group_url || '').trim(),
              is_active: dt.is_active !== false,
            })
            .eq('id', dt.id);
          if (updErr) throw updErr;
        }

        if (newDatesToInsert.length > 0) {
          const { error: insErr } = await supabase.from('tour_dates').insert(
            newDatesToInsert.map((dt) => ({
              tour_id: savedTourId,
              departure_date: dt.departure_date,
              departure_time: String(dt.departure_time || '').trim(),
              departure_place: String(dt.departure_place || '').trim(),
              return_date: dt.return_date || null,
              return_time: String(dt.return_time || '').trim(),
              total_seats: Math.max(0, Math.floor(Number(dt.total_seats) || 0)),
              whatsapp_group_url: String(dt.whatsapp_group_url || '').trim(),
              is_active: dt.is_active !== false,
            }))
          );
          if (insErr) throw insErr;
        }
      }

      setFeedback(
        tourForm.id
          ? `Tour "${cleanTitle}" actualizado correctamente (${validDates.length} fecha(s)).`
          : `Tour "${cleanTitle}" creado correctamente (${validDates.length} fecha(s)).`
      );
      setTourForm(createEmptyTourForm());
      setDeletedDateIds([]);
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(
        err?.message ||
          'Error al guardar el tour. Verifica que hayas ejecutado el SQL de actualización en Supabase.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTourActive = async (tour) => {
    clearMessages();
    const nextActive = tour.is_active === false;
    setBusy(true);
    try {
      const { error } = await supabase
        .from('tours')
        .update({ is_active: nextActive })
        .eq('id', tour.id);
      if (error) throw error;

      if (String(tourForm.id) === String(tour.id)) {
        setTourForm((prev) => ({ ...prev, is_active: nextActive }));
      }

      setFeedback(
        nextActive
          ? `Tour "${tour.title}" reactivado en el catálogo y en la lista de activos.`
          : `Tour "${tour.title}" archivado (oculto para clientes y movido a "Archivados" sin perder sus reservaciones).`
      );
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo cambiar el estado del tour.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTour = async (tour) => {
    clearMessages();
    const dateIdsOfTour = tourDates
      .filter((d) => String(d.tour_id) === String(tour.id))
      .map((d) => d.id);
    const dateIdSet = new Set(dateIdsOfTour.map((id) => String(id)));

    const relatedReservations = reservations.filter(
      (r) =>
        String(r.tour_id) === String(tour.id) ||
        (r.tour_date_id && dateIdSet.has(String(r.tour_date_id)))
    );

    const confirmMessage =
      relatedReservations.length > 0
        ? `¿Eliminar el tour "${tour.title}" y todas sus fechas?\n\nSus ${relatedReservations.length} reservación(es) y comprobantes SE CONSERVARÁN intactos en "Todas las reservaciones" y "Tabla para Excel" (solo se quitará el tour del catálogo). Esta acción no se puede deshacer.`
        : `¿Eliminar el tour "${tour.title}" y todas sus fechas configuradas? Esta acción no se puede deshacer.`;

    const ok = window.confirm(confirmMessage);
    if (!ok) return;

    setBusy(true);
    try {
      // 1. Desvincular reservaciones antes de borrar fechas y tour para conservar el historial intacto
      if (relatedReservations.length > 0) {
        for (const r of relatedReservations) {
          const patch = {
            tour_id: null,
            tour_date_id: null,
          };
          if (!String(r.tour_title || '').trim()) {
            patch.tour_title = tour.title || 'Tour eliminado';
          }
          const { error: unlinkResErr } = await supabase
            .from('reservations')
            .update(patch)
            .eq('id', r.id);
          if (unlinkResErr) throw unlinkResErr;
        }
      }

      // 2. Eliminar fechas del tour y luego el tour
      const { error: delDatesErr } = await supabase
        .from('tour_dates')
        .delete()
        .eq('tour_id', tour.id);
      if (delDatesErr) throw delDatesErr;

      const { error: delTourErr } = await supabase
        .from('tours')
        .delete()
        .eq('id', tour.id);
      if (delTourErr) throw delTourErr;

      if (String(tourForm.id) === String(tour.id)) {
        setTourForm(createEmptyTourForm());
        setDeletedDateIds([]);
      }
      if (String(viewingTourId) === String(tour.id)) {
        setViewingTourId(null);
      }
      if (String(tourFilter) === String(tour.id)) {
        setTourFilter('ALL');
      }
      if (String(excelTourFilter) === String(tour.id)) {
        setExcelTourFilter('ALL');
        setExcelDateFilter('ALL');
      }

      setFeedback(
        relatedReservations.length > 0
          ? `Tour "${tour.title}" eliminado. Sus ${relatedReservations.length} reservación(es) se conservaron intactas en el historial.`
          : `Tour "${tour.title}" eliminado correctamente.`
      );
      await onRefreshAll?.();
    } catch (err) {
      const code = String(err?.code || '');
      if (code === '23502' || code === '23503') {
        setErrorMsg(
          'No se pudo desvincular las reservaciones en Supabase. Ejecuta primero el SQL para permitir tour_id/tour_date_id nulos (ON DELETE SET NULL) en la tabla reservations.'
        );
      } else {
        setErrorMsg(err?.message || 'No se pudo eliminar el tour.');
      }
    } finally {
      setBusy(false);
    }
  };

  // Separación de galería: Plantillas de boleto vs Fotos de tarjetas de viaje
  const ticketTemplates = useMemo(
    () => mediaList.filter((m) => m.media_type === 'ticket_template'),
    [mediaList]
  );

  const tourCardImages = useMemo(
    () => mediaList.filter((m) => m.media_type === 'tour_card'),
    [mediaList]
  );

  // Plantilla de boleto actualmente efectiva
  const effectiveActiveTicketTemplate = useMemo(() => {
    if (activeTicketTemplateId === 'none') return null;
    if (activeTicketTemplateId) {
      const found = ticketTemplates.find(
        (m) => String(m.id) === String(activeTicketTemplateId) && m.is_active !== false
      );
      if (found) return found;
    }
    return ticketTemplates.find((m) => m.is_active !== false) || null;
  }, [ticketTemplates, activeTicketTemplateId]);

  // Mapa de qué tours usan cada foto de la galería
  const toursUsingMediaById = useMemo(() => {
    const map = {};
    tourCardImages.forEach((m) => {
      const usedBy = tours.filter(
        (t) =>
          (t.card_media_id && String(t.card_media_id) === String(m.id)) ||
          (t.image_url && m.file_url && String(t.image_url) === String(m.file_url))
      );
      map[String(m.id)] = usedBy;
    });
    return map;
  }, [tourCardImages, tours]);

  // Previsualización local para los archivos seleccionados antes de subir
  useEffect(() => {
    if (!ticketUploadForm.file) {
      setTicketUploadLocalUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(ticketUploadForm.file);
    setTicketUploadLocalUrl(url);
    setPreviewTemplateTarget('draft');
    return () => URL.revokeObjectURL(url);
  }, [ticketUploadForm.file]);

  useEffect(() => {
    if (!cardUploadForm.file) {
      setCardUploadLocalUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(cardUploadForm.file);
    setCardUploadLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [cardUploadForm.file]);

  // Determinar URL de plantilla a previsualizar en vivo
  const previewTemplateInfo = useMemo(() => {
    if (previewTemplateTarget === 'draft' && ticketUploadLocalUrl) {
      return {
        url: ticketUploadLocalUrl,
        label: `Archivo nuevo por subir: ${ticketUploadForm.title.trim() || ticketUploadForm.file?.name || 'Borrador'}`,
      };
    }
    if (previewTemplateTarget === 'none') {
      return {
        url: '',
        label: 'Diseño base limpio (sin imagen de fondo)',
      };
    }
    if (previewTemplateTarget !== 'active') {
      const target = ticketTemplates.find(
        (m) => String(m.id) === String(previewTemplateTarget)
      );
      if (target) {
        return {
          url: target.file_url || '',
          label: `Vista previa: ${target.title || 'Plantilla'}`,
        };
      }
    }
    if (effectiveActiveTicketTemplate) {
      return {
        url: effectiveActiveTicketTemplate.file_url || '',
        label: `Plantilla activa: ${effectiveActiveTicketTemplate.title || 'Sin título'}`,
      };
    }
    return {
      url: '',
      label: 'Diseño base limpio (aún sin plantilla personalizada activa)',
    };
  }, [
    previewTemplateTarget,
    ticketUploadLocalUrl,
    ticketUploadForm.title,
    ticketUploadForm.file,
    ticketTemplates,
    effectiveActiveTicketTemplate,
  ]);

  // Generar vista previa en vivo del pase de abordar cuando estamos en la pestaña "media"
  useEffect(() => {
    if (activeTab !== 'media') return undefined;
    let cancelled = false;

    const runPreview = async () => {
      setGeneratingTicketPreview(true);
      try {
        const sampleTour =
          tours.find((t) => String(t.id) === String(previewSampleTourId)) || tours[0] || null;
        const sampleDate = sampleTour
          ? tourDates.find(
              (d) => String(d.tour_id) === String(sampleTour.id) && d.is_active !== false
            )
          : null;

        const sampleCardMedia = sampleTour?.card_media_id
          ? mediaList.find((m) => String(m.id) === String(sampleTour.card_media_id))
          : null;
        const sampleTourImg = sampleCardMedia?.file_url || sampleTour?.image_url || '';

        const dataUrl =
          previewTicketMode === 'story'
            ? await generateStoryShareDataUrl({
                tourImageUrl: sampleTourImg,
                templateUrl: previewTemplateInfo.url,
                tourTitle: sampleTour?.title || 'Veracruz 2 días: Chachalacas y Puerto',
                departureDate: sampleDate?.departure_date || '2026-12-19',
                transportType: sampleTour?.transport_type || 'Autobús',
              })
            : await generateBoardingPassDataUrl({
                templateUrl: previewTemplateInfo.url,
                tourImageUrl: sampleTourImg,
                folio: 'TT-2026-7K4M9P',
                holderName: 'María Fernanda López Hernández',
                tourTitle: sampleTour?.title || 'Veracruz 2 días: Chachalacas y Puerto',
                departureDate: sampleDate?.departure_date || '2026-12-19',
                departureTime: sampleDate?.departure_time || '05:00 AM',
                departurePlace:
                  sampleDate?.departure_place || 'Parque Juárez (frente a Woolworth)',
                returnDate: sampleDate?.return_date || '2026-12-20',
                returnTime: sampleDate?.return_time || '11:30 PM',
                transportType: sampleTour?.transport_type || 'Autobús',
                hotelName: sampleTour?.hotel_name || '',
                hotelStars: sampleTour?.hotel_stars || 0,
                adultSeats: 2,
                childSeats: 1,
                lapInfants: 0,
                paymentStatus: previewTicketMode === 'liquidado' ? 'liquidado' : 'apartado',
              });

        if (!cancelled) {
          setLiveTicketPreviewUrl(dataUrl);
        }
      } catch {
        if (!cancelled) {
          setLiveTicketPreviewUrl('');
        }
      } finally {
        if (!cancelled) {
          setGeneratingTicketPreview(false);
        }
      }
    };

    runPreview();
    return () => {
      cancelled = true;
    };
  }, [activeTab, previewTemplateInfo.url, previewSampleTourId, previewTicketMode, tours, tourDates, mediaList]);

  const handleSetActiveTicketTemplate = async (templateId, labelText = '') => {
    clearMessages();
    if (!onChangeActiveTicketTemplate) return;
    setBusy(true);
    try {
      const res = await onChangeActiveTicketTemplate(templateId);
      setPreviewTemplateTarget(templateId === 'none' ? 'none' : 'active');
      if (res?.synced) {
        setFeedback(
          templateId === 'none'
            ? 'Boleto configurado en diseño base limpio (sin imagen de fondo).'
            : `Plantilla activa actualizada: "${labelText || 'Plantilla seleccionada'}".`
        );
      } else {
        setFeedback(
          'Plantilla activa guardada en este navegador. Verifica la tabla app_settings en Supabase para sincronizarla.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSetMediaFocalPoint = async (mediaId, nextFocal) => {
    clearMessages();
    const normalized = normalizeFocalPoint(nextFocal);
    const idKey = String(mediaId);
    const nextMap = {
      ...(mediaFocalPoints || {}),
      [idKey]: normalized,
    };
    if (onSaveMediaFocalPoints) {
      const res = await onSaveMediaFocalPoints(nextMap);
      setDraftFocalMap((prev) => {
        const copy = { ...prev };
        delete copy[idKey];
        return copy;
      });
      if (res?.synced) {
        setFeedback(`Encuadre guardado (${normalized.x}% · ${normalized.y}%).`);
      } else {
        setFeedback(`Encuadre actualizado localmente (${normalized.x}% · ${normalized.y}%).`);
      }
    }
  };

  const handleUploadTicketTemplate = async (e) => {
    e.preventDefault();
    clearMessages();
    if (!ticketUploadForm.file) {
      setErrorMsg('Selecciona una imagen para la plantilla de boleto.');
      return;
    }
    setBusy(true);
    try {
      const opt = await compressImageForUpload(ticketUploadForm.file, 'ticket_template');
      const uploadFile = opt.file;
      const safeName = `${Date.now()}_${uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const storagePath = `galeria/${safeName}`;

      const { error: uploadErr } = await supabase.storage
        .from(BRAND_INFO.bucketName)
        .upload(storagePath, uploadFile, { upsert: false });
      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from(BRAND_INFO.bucketName)
        .getPublicUrl(storagePath);

      const cleanTitle =
        ticketUploadForm.title.trim() || ticketUploadForm.file.name.replace(/\.[^/.]+$/, '');

      const { data: insertedMedia, error: insertErr } = await supabase
        .from('tour_media')
        .insert([
          {
            title: cleanTitle,
            media_type: 'ticket_template',
            file_url: urlData?.publicUrl || '',
            is_active: true,
          },
        ])
        .select()
        .single();
      if (insertErr) throw insertErr;

      if (ticketUploadForm.activateOnUpload && insertedMedia?.id && onChangeActiveTicketTemplate) {
        await onChangeActiveTicketTemplate(insertedMedia.id);
        setPreviewTemplateTarget('active');
      } else if (insertedMedia?.id) {
        setPreviewTemplateTarget(insertedMedia.id);
      }

      const sizeNote = opt.compressed
        ? ` (optimizada: ${formatFileSize(opt.originalSize)} → ${formatFileSize(opt.finalSize)})`
        : ` (${formatFileSize(opt.finalSize)})`;

      setTicketUploadForm({ title: '', file: null, activateOnUpload: true });
      setFeedback(
        `Plantilla "${cleanTitle}" subida${sizeNote}${
          ticketUploadForm.activateOnUpload ? ' y activada para nuevos boletos.' : '.'
        }`
      );
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Error al subir la plantilla de boleto.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadTourCardImage = async (e) => {
    e.preventDefault();
    clearMessages();
    if (!cardUploadForm.file) {
      setErrorMsg('Selecciona una foto para la tarjeta de viaje.');
      return;
    }
    setBusy(true);
    try {
      const opt = await compressImageForUpload(cardUploadForm.file, 'tour_card');
      const uploadFile = opt.file;
      const safeName = `${Date.now()}_${uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const storagePath = `galeria/${safeName}`;

      const { error: uploadErr } = await supabase.storage
        .from(BRAND_INFO.bucketName)
        .upload(storagePath, uploadFile, { upsert: false });
      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from(BRAND_INFO.bucketName)
        .getPublicUrl(storagePath);

      const cleanTitle =
        cardUploadForm.title.trim() || cardUploadForm.file.name.replace(/\.[^/.]+$/, '');

      const { data: insertedMedia, error: insertErr } = await supabase
        .from('tour_media')
        .insert([
          {
            title: cleanTitle,
            media_type: 'tour_card',
            file_url: urlData?.publicUrl || '',
            is_active: true,
          },
        ])
        .select()
        .single();
      if (insertErr) throw insertErr;

      if (insertedMedia?.id && cardUploadForm.focalPoint && onSaveMediaFocalPoints) {
        await onSaveMediaFocalPoints({
          ...(mediaFocalPoints || {}),
          [String(insertedMedia.id)]: normalizeFocalPoint(cardUploadForm.focalPoint),
        });
      }

      const sizeNote = opt.compressed
        ? ` (comprimida: ${formatFileSize(opt.originalSize)} → ${formatFileSize(opt.finalSize)})`
        : ` (${formatFileSize(opt.finalSize)})`;

      setCardUploadForm({ title: '', file: null, focalPoint: { x: 50, y: 50 } });
      setFeedback(`Foto "${cleanTitle}" agregada a la galería${sizeNote}.`);
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Error al subir la foto.');
    } finally {
      setBusy(false);
    }
  };

  const handleRenameMedia = async (mediaId) => {
    const nextTitle = (renameMap[mediaId] || '').trim();
    if (!nextTitle) return;
    clearMessages();
    setBusy(true);
    try {
      const { error } = await supabase
        .from('tour_media')
        .update({ title: nextTitle })
        .eq('id', mediaId);
      if (error) throw error;
      setRenameMap((prev) => ({ ...prev, [mediaId]: '' }));
      setFeedback('Nombre de imagen actualizado.');
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo renombrar la imagen.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMedia = async (mediaItem) => {
    clearMessages();
    const mediaId = mediaItem?.id;
    if (!mediaId) return;

    const usedByTours =
      mediaItem.media_type === 'tour_card'
        ? toursUsingMediaById[String(mediaId)] || []
        : [];

    if (usedByTours.length > 0) {
      const tourNames = usedByTours.map((t) => `• ${t.title}`).join('\n');
      const okUsed = window.confirm(
        `¡Atención! La imagen "${mediaItem.title || 'Sin título'}" está en uso en ${usedByTours.length} viaje(s):\n${tourNames}\n\nSi la eliminas, esos viajes mostrarán el logo por defecto hasta que les asignes otra foto. ¿Eliminar de todas formas?`
      );
      if (!okUsed) return;
    } else {
      const isCurrentlyActiveTpl =
        mediaItem.media_type === 'ticket_template' &&
        effectiveActiveTicketTemplate &&
        String(effectiveActiveTicketTemplate.id) === String(mediaId);

      const confirmText = isCurrentlyActiveTpl
        ? `La plantilla "${mediaItem.title || 'Sin título'}" es la que está ACTIVA actualmente para generar boletos. ¿Seguro que deseas eliminarla?`
        : `¿Eliminar "${mediaItem.title || 'esta imagen'}" de la galería?`;

      if (!window.confirm(confirmText)) return;
    }

    setBusy(true);
    try {
      // Desvincular primero de tours que la referencien para evitar error de llave foránea
      if (usedByTours.length > 0) {
        for (const t of usedByTours) {
          const updateFields = {};
          if (String(t.card_media_id) === String(mediaId)) {
            updateFields.card_media_id = null;
          }
          if (t.image_url && mediaItem.file_url && String(t.image_url) === String(mediaItem.file_url)) {
            updateFields.image_url = '';
          }
          if (Object.keys(updateFields).length > 0) {
            const { error: unlinkErr } = await supabase
              .from('tours')
              .update(updateFields)
              .eq('id', t.id);
            if (unlinkErr) throw unlinkErr;
          }
        }
      }

      const { error } = await supabase.from('tour_media').delete().eq('id', mediaId);
      if (error) throw error;

      // Si era la plantilla activa, limpiar el ajuste para que tome el siguiente disponible o base
      if (
        mediaItem.media_type === 'ticket_template' &&
        String(activeTicketTemplateId) === String(mediaId) &&
        onChangeActiveTicketTemplate
      ) {
        await onChangeActiveTicketTemplate('');
        setPreviewTemplateTarget('active');
      }

      if (String(previewTemplateTarget) === String(mediaId)) {
        setPreviewTemplateTarget('active');
      }

      setFeedback(`"${mediaItem.title || 'Imagen'}" eliminada correctamente.`);
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo eliminar la imagen.');
    } finally {
      setBusy(false);
    }
  };

  // Códigos de viajero (crear, editar, activar/pausar, eliminar y enlaces mágicos)
  const handleEditPromoClick = (pc) => {
    clearMessages();
    const norm = normalizePromoCode(pc);
    if (!norm) return;
    setPromoForm({
      id: norm.id,
      code: norm.code,
      description: norm.description,
      benefit_type: norm.benefit_type,
      discount_amount: norm.discount_amount > 0 ? String(norm.discount_amount) : '',
      tour_id: norm.tour_id || '',
      expires_at: norm.expires_at || '',
      max_uses: norm.max_uses !== null ? String(norm.max_uses) : '',
      is_active: norm.is_active !== false,
    });
  };

  const handlePromoSubmit = async (e) => {
    e.preventDefault();
    clearMessages();
    const cleanCode = promoForm.code.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleanCode) {
      setErrorMsg('Escribe el nombre del código (sin espacios).');
      return;
    }

    const needsDiscount =
      promoForm.benefit_type === 'fixed_discount' ||
      promoForm.benefit_type === 'client_plus_discount';
    const discountAmount = needsDiscount
      ? Math.max(0, Number(promoForm.discount_amount) || 0)
      : 0;
    if (needsDiscount && discountAmount <= 0) {
      setErrorMsg('Ingresa un monto de descuento por asiento mayor a $0.');
      return;
    }

    const maxUsesNum =
      promoForm.max_uses !== '' && promoForm.max_uses !== null && Number(promoForm.max_uses) > 0
        ? Math.floor(Number(promoForm.max_uses))
        : null;

    setBusy(true);
    try {
      const payload = {
        code: cleanCode,
        description: promoForm.description.trim(),
        benefit_type: promoForm.benefit_type || 'client_price',
        discount_amount: discountAmount,
        tour_id: promoForm.tour_id ? String(promoForm.tour_id) : null,
        expires_at: promoForm.expires_at ? String(promoForm.expires_at).slice(0, 10) : null,
        max_uses: maxUsesNum,
        is_active: promoForm.is_active !== false,
      };

      if (promoForm.id) {
        const { error } = await supabase
          .from('promo_codes')
          .update(payload)
          .eq('id', promoForm.id);
        if (error) throw error;
        setFeedback(`Código ${cleanCode} actualizado correctamente.`);
      } else {
        const { error } = await supabase.from('promo_codes').insert([payload]);
        if (error) throw error;
        setFeedback(`Código ${cleanCode} creado correctamente.`);
      }

      setPromoForm(createEmptyPromoForm());
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(
        err?.message ||
          'No se pudo guardar el código. Verifica que hayas ejecutado el SQL de actualización en Supabase.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePromoActive = async (pc) => {
    clearMessages();
    setBusy(true);
    try {
      const nextActive = pc.is_active === false;
      const { error } = await supabase
        .from('promo_codes')
        .update({ is_active: nextActive })
        .eq('id', pc.id);
      if (error) throw error;
      setFeedback(
        nextActive
          ? `Código ${pc.code} activado nuevamente.`
          : `Código ${pc.code} pausado (conservando su historial de usos).`
      );
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo cambiar el estado del código.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePromo = async (pc) => {
    clearMessages();
    const ok = window.confirm(
      `¿Eliminar el código ${pc.code}? Si solo quieres desactivarlo temporalmente sin perder su registro, usa el botón "Pausar".`
    );
    if (!ok) return;
    setBusy(true);
    try {
      const { error } = await supabase.from('promo_codes').delete().eq('id', pc.id);
      if (error) throw error;
      if (String(promoForm.id) === String(pc.id)) {
        setPromoForm(createEmptyPromoForm());
      }
      setFeedback(`Código ${pc.code} eliminado.`);
      await onRefreshAll?.();
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo eliminar el código.');
    } finally {
      setBusy(false);
    }
  };

  const buildPromoMagicLink = (pc) => {
    if (typeof window === 'undefined') return '';
    const norm = normalizePromoCode(pc);
    if (!norm?.code) return '';
    const base = `${window.location.origin}${window.location.pathname}`;
    const params = new URLSearchParams();
    params.set('codigo', norm.code);
    if (norm.tour_id) {
      params.set('tour', norm.tour_id);
    }
    return `${base}?${params.toString()}`;
  };

  // Tabla Excel
  const excelAvailableDates = useMemo(() => {
    const dateSet = new Set();
    enrichedReservations.forEach((r) => {
      if (r.isAbandonedClipDraft) return;
      if (hideArchivedInExcel && r.isInactiveOrDeletedTour) return;
      if (excelTourFilter !== 'ALL') {
        if (String(excelTourFilter).startsWith('DELETED::')) {
          const targetTitle = String(excelTourFilter).slice('DELETED::'.length);
          if (!r.isDeletedTour || r.tourTitle !== targetTitle) return;
        } else if (String(r.tour_id) !== String(excelTourFilter)) {
          return;
        }
      }
      if (r.departureDate) dateSet.add(r.departureDate);
    });
    return Array.from(dateSet).sort();
  }, [enrichedReservations, excelTourFilter, hideArchivedInExcel]);

  const excelRows = useMemo(() => {
    return enrichedReservations.filter((r) => {
      if (r.isAbandonedClipDraft) return false;
      if (hideArchivedInExcel && r.isInactiveOrDeletedTour) {
        return false;
      }
      if (excelTourFilter !== 'ALL') {
        if (String(excelTourFilter).startsWith('DELETED::')) {
          const targetTitle = String(excelTourFilter).slice('DELETED::'.length);
          if (!r.isDeletedTour || r.tourTitle !== targetTitle) return false;
        } else if (String(r.tour_id) !== String(excelTourFilter)) {
          return false;
        }
      }
      if (excelDateFilter !== 'ALL' && r.departureDate !== excelDateFilter) {
        return false;
      }
      return true;
    });
  }, [enrichedReservations, excelTourFilter, excelDateFilter, hideArchivedInExcel]);

  const excelTotals = useMemo(() => {
    return excelRows.reduce(
      (acc, r) => ({
        seats: acc.seats + (Number(r.totalSeats) || 0),
        total: acc.total + (Number(r.finalTotal) || 0),
        paid: acc.paid + (Number(r.effectivePaid) || 0),
        remaining: acc.remaining + (Number(r.remaining) || 0),
      }),
      { seats: 0, total: 0, paid: 0, remaining: 0 }
    );
  }, [excelRows]);

  const excelDetailRes = useMemo(() => {
    if (!excelDetailId) return null;
    return enrichedReservations.find((r) => String(r.id) === String(excelDetailId)) || null;
  }, [enrichedReservations, excelDetailId]);

  // ============================================================================
  // LÓGICA DE MODO ABORDAJE (QR + NOTAS DE ASIENTOS + COBRO RÁPIDO SIN GMAIL)
  // ============================================================================
  const getEffectiveBoardedAt = (resObj) => {
    if (!resObj) return null;
    const key = String(resObj.id);
    if (Object.prototype.hasOwnProperty.call(localBoardedMap, key)) {
      return localBoardedMap[key] || null;
    }
    return resObj.boarded_at || null;
  };

  // Auto-seleccionar el viaje/fecha más próximo a hoy al abrir Abordaje por primera vez
  useEffect(() => {
    if (activeTab !== 'boarding') {
      setBoardingScannerOpen(false);
      return;
    }
    if (boardingTourId) return;

    const todayISO = getLocalTodayISO();
    const activeDatesSorted = [...tourDates]
      .filter((d) => d.is_active !== false && d.departure_date)
      .sort((a, b) => String(a.departure_date).localeCompare(String(b.departure_date)));

    const upcoming =
      activeDatesSorted.find((d) => String(d.departure_date).slice(0, 10) >= todayISO) ||
      activeDatesSorted[activeDatesSorted.length - 1] ||
      null;

    if (upcoming) {
      setBoardingTourId(String(upcoming.tour_id));
      setBoardingDateId(String(upcoming.id));
    } else if (activeToursList.length > 0) {
      setBoardingTourId(String(activeToursList[0].id));
      setBoardingDateId('ALL');
    } else if (orderedTours.length > 0) {
      setBoardingTourId(String(orderedTours[0].id));
      setBoardingDateId('ALL');
    }
  }, [activeTab, boardingTourId, tourDates, activeToursList, orderedTours]);

  const boardingDatesForTour = useMemo(() => {
    if (!boardingTourId) return [];
    return tourDates
      .filter((d) => String(d.tour_id) === String(boardingTourId))
      .sort((a, b) => String(a.departure_date || '').localeCompare(String(b.departure_date || '')));
  }, [tourDates, boardingTourId]);

  const boardingSelectedDateObj = useMemo(() => {
    if (!boardingDateId || boardingDateId === 'ALL') return null;
    return boardingDatesForTour.find((d) => String(d.id) === String(boardingDateId)) || null;
  }, [boardingDatesForTour, boardingDateId]);

  const boardingTripReservations = useMemo(() => {
    if (!boardingTourId) return [];
    const targetDateISO = String(boardingSelectedDateObj?.departure_date || '').slice(0, 10);
    const list = enrichedReservations.filter((r) => {
      if (r.isAbandonedClipDraft) return false;
      const st = normalizeStatus(r.status);
      if (st === 'cancelada' || st === 'cancelled' || st === 'rechazada') return false;
      if (boardingSelectedDateObj) {
        if (r.tour_date_id && String(r.tour_date_id) === String(boardingSelectedDateObj.id)) {
          return true;
        }
        return (
          String(r.tour_id) === String(boardingTourId) &&
          targetDateISO &&
          String(r.departureDate || '').slice(0, 10) === targetDateISO
        );
      }
      return String(r.tour_id) === String(boardingTourId);
    });
    // Orden cronológico: de la reservación más antigua a la más reciente
    return [...list].sort((a, b) => {
      const ta = new Date(a.created_at || a.contract_accepted_at || 0).getTime() || 0;
      const tb = new Date(b.created_at || b.contract_accepted_at || 0).getTime() || 0;
      if (ta !== tb) return ta - tb;
      return String(a.id).localeCompare(String(b.id));
    });
  }, [enrichedReservations, boardingTourId, boardingSelectedDateObj]);

  const boardingStats = useMemo(() => {
    let totalSeats = 0;
    let boardedSeats = 0;
    let boardedResCount = 0;
    let pendingBalanceTotal = 0;
    let balanceResCount = 0;

    boardingTripReservations.forEach((r) => {
      const seats = Number(r.totalSeats) || 0;
      totalSeats += seats;
      if (getEffectiveBoardedAt(r)) {
        boardedSeats += seats;
        boardedResCount += 1;
      }
      if (r.remaining > 0) {
        pendingBalanceTotal += r.remaining;
        balanceResCount += 1;
      }
    });

    return {
      totalRes: boardingTripReservations.length,
      boardedResCount,
      totalSeats,
      boardedSeats,
      missingSeats: Math.max(0, totalSeats - boardedSeats),
      pendingBalanceTotal,
      balanceResCount,
    };
  }, [boardingTripReservations, localBoardedMap]);

  const filteredBoardingList = useMemo(() => {
    const q = normalizeSearchText(boardingListQuery);
    return boardingTripReservations.filter((r) => {
      const isBoarded = Boolean(getEffectiveBoardedAt(r));
      if (boardingFilter === 'PENDING' && isBoarded) return false;
      if (boardingFilter === 'BOARDED' && !isBoarded) return false;
      if (boardingFilter === 'BALANCE' && r.remaining <= 0) return false;
      if (!q) return true;
      const hay = normalizeSearchText(
        [
          r.folio,
          r.holder_name,
          r.contact_name,
          r.computedContactName,
          r.phone,
          r.attendeesText,
          r.agency_notes,
          r.client_notes,
          r.assignedSeatsDisplay,
          ...(r.assignedSeatsList || []),
        ]
          .filter(Boolean)
          .join(' ')
      );
      return hay.includes(q);
    });
  }, [boardingTripReservations, boardingFilter, boardingListQuery, localBoardedMap]);

  // Análisis en vivo de asientos asignados del viaje/fecha (conflictos, conteos y resumen por autobús)
  const seatAssignmentMeta = useMemo(() => {
    const effectiveSeatsByResId = {};
    const seatOwners = {}; // seatKey -> [{ id, folio, holder }]
    const dirtyResIds = [];

    boardingTripReservations.forEach((r) => {
      const idKey = String(r.id);
      const hasDraft = Object.prototype.hasOwnProperty.call(seatAssignDrafts, idKey);
      const savedSeats = r.assignedSeatsList || [];
      const currentSeats = hasDraft ? parseAssignedSeats(seatAssignDrafts[idKey]) : savedSeats;

      effectiveSeatsByResId[idKey] = currentSeats;
      if (hasDraft && JSON.stringify(currentSeats) !== JSON.stringify(savedSeats)) {
        dirtyResIds.push(r.id);
      }

      currentSeats.forEach((seatKey) => {
        if (!seatOwners[seatKey]) seatOwners[seatKey] = [];
        seatOwners[seatKey].push({
          id: idKey,
          folio: r.folio || '',
          holder: r.holder_name || 'Sin nombre',
        });
      });
    });

    const conflictsByResId = {};
    let totalSeatsNeeded = 0;
    let totalSeatsAssigned = 0;
    let completeResCount = 0;
    let unassignedResCount = 0;
    let issueResCount = 0;
    let withClientNoteCount = 0;

    boardingTripReservations.forEach((r) => {
      const idKey = String(r.id);
      const cur = effectiveSeatsByResId[idKey] || [];
      const conflicts = [];
      cur.forEach((seatKey) => {
        const others = (seatOwners[seatKey] || []).filter((o) => o.id !== idKey);
        if (others.length > 0) {
          conflicts.push({
            seat: seatKey,
            others,
          });
        }
      });
      conflictsByResId[idKey] = conflicts;

      const needed = Number(r.totalSeats) || 0;
      totalSeatsNeeded += needed;
      totalSeatsAssigned += cur.length;

      if (String(r.client_notes || '').trim()) {
        withClientNoteCount += 1;
      }
      if (cur.length === 0) {
        unassignedResCount += 1;
      } else if (conflicts.length > 0 || cur.length !== needed) {
        issueResCount += 1;
      } else {
        completeResCount += 1;
      }
    });

    // Agrupar asientos ocupados por autobús/prefijo (ej. A1, A2, Sin prefijo)
    const busGroupMap = {};
    Object.keys(seatOwners).forEach((seatKey) => {
      const colonIdx = seatKey.indexOf(':');
      const pref = colonIdx > 0 ? seatKey.slice(0, colonIdx) : '';
      const val = colonIdx > 0 ? seatKey.slice(colonIdx + 1) : seatKey;
      const busLabel = pref || 'General';
      if (!busGroupMap[busLabel]) busGroupMap[busLabel] = [];
      busGroupMap[busLabel].push({
        seatKey,
        val,
        duplicate: seatOwners[seatKey].length > 1,
        owners: seatOwners[seatKey],
      });
    });

    const busGroups = Object.keys(busGroupMap)
      .sort((a, b) => a.localeCompare(b, 'es'))
      .map((busLabel) => ({
        busLabel,
        items: busGroupMap[busLabel].sort((x, y) => sortSeatValuesNatural(x.val, y.val)),
      }));

    return {
      effectiveSeatsByResId,
      seatOwners,
      conflictsByResId,
      dirtyResIds,
      totalSeatsNeeded,
      totalSeatsAssigned,
      completeResCount,
      unassignedResCount,
      issueResCount,
      withClientNoteCount,
      busGroups,
    };
  }, [boardingTripReservations, seatAssignDrafts]);

  const filteredSeatAssignList = useMemo(() => {
    const q = normalizeSearchText(seatAssignQuery);
    return boardingTripReservations.filter((r) => {
      const idKey = String(r.id);
      const cur = seatAssignmentMeta.effectiveSeatsByResId[idKey] || [];
      const conflicts = seatAssignmentMeta.conflictsByResId[idKey] || [];
      const needed = Number(r.totalSeats) || 0;
      const isComplete = cur.length > 0 && cur.length === needed && conflicts.length === 0;
      const hasIssue = cur.length > 0 && (cur.length !== needed || conflicts.length > 0);

      if (seatAssignFilter === 'UNASSIGNED' && cur.length > 0) return false;
      if (seatAssignFilter === 'ISSUES' && !hasIssue) return false;
      if (seatAssignFilter === 'NOTES' && !String(r.client_notes || '').trim()) return false;
      if (seatAssignFilter === 'DONE' && !isComplete) return false;

      if (!q) return true;
      const hay = normalizeSearchText(
        [
          r.folio,
          r.holder_name,
          r.contact_name,
          r.attendeesText,
          r.client_notes,
          r.agency_notes,
          formatAssignedSeatsDisplay(cur),
          ...cur,
        ]
          .filter(Boolean)
          .join(' ')
      );
      return hay.includes(q);
    });
  }, [boardingTripReservations, seatAssignFilter, seatAssignQuery, seatAssignmentMeta]);

  // Guardar asientos asignados de una reservación (instantáneo, sin tocar Gmail)
  const saveAssignedSeatsForReservation = async (
    resObj,
    rawInputText,
    { skipRefresh = false, fromBoardingCard = false } = {}
  ) => {
    if (!resObj) return false;
    const parsedSeats = parseAssignedSeats(rawInputText);
    const idKey = String(resObj.id);

    if (fromBoardingCard) {
      setBoardingBusyAction('seats');
      setBoardingLocalFeedback('');
    } else {
      setSavingSeatResId(resObj.id);
      setSeatAssignFeedback('');
    }

    try {
      const { error } = await supabase
        .from('reservations')
        .update({ assigned_seats: parsedSeats })
        .eq('id', resObj.id);

      if (error) {
        // Respaldo en localStorage si aún no se corre el SQL de assigned_seats
        setLocalSeatsMap((prev) => {
          const next = { ...prev, [idKey]: parsedSeats };
          writeLocalSeatsMap(next);
          return next;
        });
        const warnMsg =
          'Guardado solo en este dispositivo (ejecuta supabase-asientos.sql en Supabase para sincronizarlo en la nube).';
        if (fromBoardingCard) setBoardingLocalFeedback(warnMsg);
        else setSeatAssignFeedback(warnMsg);
      } else {
        setLocalSeatsMap((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, idKey)) return prev;
          const next = { ...prev };
          delete next[idKey];
          writeLocalSeatsMap(next);
          return next;
        });
        setSeatAssignDrafts((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, idKey)) return prev;
          const next = { ...prev };
          delete next[idKey];
          return next;
        });

        const formatted = formatAssignedSeatsDisplay(parsedSeats);
        const okMsg = formatted
          ? `✓ Asientos guardados para ${resObj.holder_name || resObj.folio}: ${formatted}`
          : `✓ Asientos limpiados para ${resObj.holder_name || resObj.folio}.`;
        if (fromBoardingCard) {
          setBoardingSeatsDraft(formatAssignedSeatsDisplay(parsedSeats, { forInput: true }));
          setBoardingLocalFeedback(okMsg);
        } else {
          setSeatAssignFeedback(okMsg);
        }

        if (!skipRefresh) {
          await onRefreshAll?.();
        }
      }
      return true;
    } catch (err) {
      const errTxt = `Error al guardar asientos: ${err?.message || 'intenta de nuevo.'}`;
      if (fromBoardingCard) setBoardingLocalFeedback(errTxt);
      else setSeatAssignFeedback(errTxt);
      return false;
    } finally {
      if (fromBoardingCard) setBoardingBusyAction('');
      else setSavingSeatResId(null);
    }
  };

  const handleSaveAllPendingSeatDrafts = async () => {
    const dirtyIds = seatAssignmentMeta.dirtyResIds;
    if (dirtyIds.length === 0) return;
    setSavingAllSeats(true);
    setSeatAssignFeedback('');
    try {
      let savedCount = 0;
      for (const rId of dirtyIds) {
        const resObj = boardingTripReservations.find((x) => String(x.id) === String(rId));
        if (!resObj) continue;
        const ok = await saveAssignedSeatsForReservation(
          resObj,
          seatAssignDrafts[String(rId)] ?? '',
          { skipRefresh: true }
        );
        if (ok) savedCount += 1;
      }
      await onRefreshAll?.();
      setSeatAssignFeedback(`✓ Se guardaron los asientos de ${savedCount} reservación(es).`);
    } finally {
      setSavingAllSeats(false);
    }
  };

  const boardingActiveRes = useMemo(() => {
    if (!boardingActiveResId) return null;
    return (
      enrichedReservations.find((r) => String(r.id) === String(boardingActiveResId)) || null
    );
  }, [enrichedReservations, boardingActiveResId]);

  const openBoardingPassenger = (resObj, fromScan = false) => {
    if (!resObj) return;
    setBoardingActiveResId(resObj.id);
    setBoardingSeatsDraft(formatAssignedSeatsDisplay(resObj.assignedSeatsList, { forInput: true }));
    setBoardingNoteDraft(String(resObj.agency_notes || ''));
    setBoardingPayDraft(resObj.remaining > 0 ? String(resObj.remaining) : '');
    setBoardingLocalFeedback('');

    if (fromScan) {
      const isInSelectedTrip = boardingTripReservations.some(
        (item) => String(item.id) === String(resObj.id)
      );
      const st = normalizeStatus(resObj.status);
      const isCancelled = st === 'cancelada' || st === 'cancelled' || st === 'rechazada';
      const alreadyBoarded = Boolean(getEffectiveBoardedAt(resObj));
      const warn = !isInSelectedTrip || isCancelled || alreadyBoarded || resObj.remaining > 0;
      playBoardingBeep(warn);

      if (isCancelled) {
        setBoardingScanAlert({
          type: 'error',
          message: `⚠️ Reservación ${resObj.folio} está marcada como CANCELADA.`,
        });
      } else if (!isInSelectedTrip && boardingTourId) {
        setBoardingScanAlert({
          type: 'error',
          message: `⚠️ ATENCIÓN: ${resObj.folio} corresponde a OTRO viaje o fecha (${resObj.tourTitle}${resObj.departureDate ? ` · ${formatDateDMY(resObj.departureDate)}` : ''}).`,
        });
      } else if (alreadyBoarded) {
        setBoardingScanAlert({
          type: 'warning',
          message: `ℹ️ Este pase (${resObj.folio}) YA FUE ABORDADO el ${formatDateTimeMX(getEffectiveBoardedAt(resObj))}.`,
        });
      } else {
        setBoardingScanAlert(null);
      }
    } else {
      setBoardingScanAlert(null);
    }
  };

  const handleBoardingQrDetected = (rawText) => {
    const folio = extractFolioFromQrText(rawText);
    if (!folio) {
      playBoardingBeep(true);
      setBoardingScanAlert({
        type: 'error',
        message: 'No se reconoció un folio válido en el código QR escaneado.',
      });
      return;
    }

    const matched = enrichedReservations.find(
      (r) => String(r.folio || '').trim().toUpperCase() === folio
    );
    if (!matched) {
      playBoardingBeep(true);
      setBoardingActiveResId(null);
      setBoardingScanAlert({
        type: 'error',
        message: `❌ No se encontró ninguna reservación con el folio "${folio}".`,
      });
      return;
    }

    openBoardingPassenger(matched, true);
  };

  const handleBoardingManualLookup = (e) => {
    e.preventDefault();
    const q = normalizeSearchText(boardingManualInput);
    if (!q) return;
    const exactFolio = extractFolioFromQrText(boardingManualInput);
    const byFolio = enrichedReservations.find(
      (r) => String(r.folio || '').trim().toUpperCase() === exactFolio
    );
    if (byFolio) {
      setBoardingManualInput('');
      openBoardingPassenger(byFolio, true);
      return;
    }
    const byText =
      boardingTripReservations.find((r) =>
        normalizeSearchText(`${r.folio} ${r.holder_name} ${r.contact_name} ${r.attendeesText}`).includes(q)
      ) ||
      enrichedReservations.find((r) =>
        normalizeSearchText(`${r.folio} ${r.holder_name} ${r.contact_name}`).includes(q)
      );

    if (byText) {
      setBoardingManualInput('');
      openBoardingPassenger(byText, true);
    } else {
      playBoardingBeep(true);
      setBoardingScanAlert({
        type: 'error',
        message: `No se encontró ninguna reservación que coincida con "${boardingManualInput.trim()}".`,
      });
    }
  };

  // Guardar nota de agencia en Modo Abordaje (sin tocar Gmail para máxima velocidad)
  const handleBoardingSaveNote = async (resObj) => {
    if (!resObj) return;
    setBoardingBusyAction('note');
    setBoardingLocalFeedback('');
    try {
      const cleanNote = String(boardingNoteDraft || '');
      const { error } = await supabase
        .from('reservations')
        .update({ agency_notes: cleanNote })
        .eq('id', resObj.id);
      if (error) throw error;

      setManualEdits((prev) => {
        const copy = { ...prev };
        delete copy[resObj.id];
        return copy;
      });
      setBoardingLocalFeedback('✓ Nota de agencia (asientos) guardada.');
      await onRefreshAll?.();
    } catch (err) {
      setBoardingLocalFeedback(`Error al guardar nota: ${err?.message || 'intenta de nuevo.'}`);
    } finally {
      setBoardingBusyAction('');
    }
  };

  // Registrar abono / liquidación al momento en Modo Abordaje (OMITE Google Contacts por velocidad)
  const handleBoardingQuickPayment = async (resObj, { alsoBoard = false } = {}) => {
    if (!resObj) return;
    const rawNum = Math.round((Number(boardingPayDraft) || 0) * 100) / 100;
    if (!Number.isFinite(rawNum) || rawNum <= 0) {
      setBoardingLocalFeedback('Ingresa un monto mayor a $0 para registrar el abono.');
      return;
    }

    setBoardingBusyAction('pay');
    setBoardingLocalFeedback('');
    try {
      const { error: payErr } = await supabase.from('reservation_payments').insert([
        {
          reservation_id: resObj.id,
          reported_amount: rawNum,
          confirmed_amount: rawNum,
          receipt_url: '',
          payment_type: 'abono',
          status: 'confirmed',
        },
      ]);
      if (payErr) throw payErr;

      const nextPaid = Math.round(((Number(resObj.effectivePaid) || 0) + rawNum) * 100) / 100;
      const nextFinStatus = computeFinancialStatus(resObj.finalTotal, nextPaid);
      const nextStatus = nextFinStatus === 'Liquidada' ? 'liquidada' : 'confirmada';

      const updateFields = {
        total_paid: nextPaid,
        financial_status: nextFinStatus,
        status: nextStatus,
        reviewed_by_agency: true,
      };
      if (String(boardingNoteDraft || '') !== String(resObj.agency_notes || '')) {
        updateFields.agency_notes = String(boardingNoteDraft || '');
      }

      const { error: resErr } = await supabase
        .from('reservations')
        .update(updateFields)
        .eq('id', resObj.id);
      if (resErr) throw resErr;

      setManualEdits((prev) => {
        const copy = { ...prev };
        delete copy[resObj.id];
        return copy;
      });

      const nextRem = Math.max(0, Math.round((resObj.finalTotal - nextPaid) * 100) / 100);
      setBoardingPayDraft(nextRem > 0 ? String(nextRem) : '');

      if (alsoBoard) {
        await handleBoardingToggleBoarded(resObj, true, { skipRefresh: true });
      }

      setBoardingLocalFeedback(
        nextRem === 0
          ? `✓ ¡Pago de ${formatMXN(rawNum)} aplicado! Reservación LIQUIDADA${alsoBoard ? ' y marcada como ABORDADA' : ''}.`
          : `✓ Abono de ${formatMXN(rawNum)} aplicado. Nuevo saldo restante: ${formatMXN(nextRem)}.`
      );
      await onRefreshAll?.();
    } catch (err) {
      setBoardingLocalFeedback(`Error al registrar el abono: ${err?.message || 'intenta de nuevo.'}`);
    } finally {
      setBoardingBusyAction('');
    }
  };

  // Marcar / desmarcar abordado (guarda en Supabase boarded_at y cae en localStorage si aún no se corre el SQL)
  const handleBoardingToggleBoarded = async (resObj, forceValue = null, { skipRefresh = false } = {}) => {
    if (!resObj) return;
    const currentlyBoarded = Boolean(getEffectiveBoardedAt(resObj));
    const nextBoarded = forceValue !== null ? Boolean(forceValue) : !currentlyBoarded;
    const nextIso = nextBoarded ? new Date().toISOString() : null;

    setBoardingBusyAction('board');
    try {
      const { error } = await supabase
        .from('reservations')
        .update({ boarded_at: nextIso })
        .eq('id', resObj.id);

      if (error) {
        // Respaldo automático en localStorage si aún no se agrega la columna boarded_at en Supabase
        setLocalBoardedMap((prev) => {
          const next = { ...prev, [String(resObj.id)]: nextIso };
          writeLocalBoardedMap(next);
          return next;
        });
        setBoardingLocalFeedback(
          nextBoarded
            ? '✓ Marcado como ABORDADO en este dispositivo.'
            : 'Abordaje desmarcado en este dispositivo.'
        );
      } else {
        setLocalBoardedMap((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, String(resObj.id))) return prev;
          const next = { ...prev };
          delete next[String(resObj.id)];
          writeLocalBoardedMap(next);
          return next;
        });
        setBoardingLocalFeedback(
          nextBoarded ? '✓ Viajero marcado como ABORDADO.' : 'Abordaje desmarcado.'
        );
        if (!skipRefresh) {
          await onRefreshAll?.();
        }
      }
    } catch {
      setLocalBoardedMap((prev) => {
        const next = { ...prev, [String(resObj.id)]: nextIso };
        writeLocalBoardedMap(next);
        return next;
      });
    } finally {
      setBoardingBusyAction('');
    }
  };

  const copyQuickText = async (value, key, label = '') => {
    clearMessages();
    const text = String(value ?? '');
    const copied = await copyTextReliable(text);
    if (copied) {
      setCopiedKey(key);
      if (label) {
        setFeedback(`Copiado (${label}): ${text}`);
      }
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? '' : prev));
      }, 1500);
    } else {
      setErrorMsg('No se pudo copiar al portapapeles en este navegador.');
    }
  };

  const renderCopyButton = (value, key, label) => {
    const isCopied = copiedKey === key;
    return (
      <button
        type="button"
        onClick={() => copyQuickText(value, key, label)}
        title={`Copiar ${label}`}
        aria-label={`Copiar ${label}`}
        className="rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          flexShrink: 0,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          backgroundColor: isCopied ? '#059669' : '#f1f5f9',
          borderColor: isCopied ? '#059669' : '#cbd5e1',
          color: isCopied ? '#ffffff' : '#334155',
        }}
      >
        {isCopied ? '✓ Copiado' : 'Copiar'}
      </button>
    );
  };



  const handleDownloadContractPdf = async (res) => {
    if (!res) return;
    clearMessages();
    setDownloadingContractId(res.id);
    try {
      const linkedTour = res.tour || toursById[String(res.tour_id)] || null;
      const linkedDate =
        tourDates.find((d) => res.tour_date_id && String(d.id) === String(res.tour_date_id)) ||
        tourDates.find(
          (d) =>
            String(d.tour_id) === String(res.tour_id) &&
            String(d.departure_date || '').slice(0, 10) ===
              String(res.departureDate || '').slice(0, 10)
        ) ||
        null;

      const { filename } = await downloadContractPdf({
        reservation: res,
        tour: linkedTour,
        tourDate: linkedDate,
        brandInfo: BRAND_INFO,
      });
      setFeedback(`Contrato descargado: ${filename}`);
    } catch (err) {
      setErrorMsg(err?.message || 'No se pudo generar el contrato en PDF.');
    } finally {
      setDownloadingContractId(null);
    }
  };

  const renderReservationDetail = (res) => {
    if (!res) {
      return (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          {activeTab === 'pending'
            ? 'Todo al día: no hay reservaciones ni comprobantes pendientes por revisar.'
            : 'Selecciona una reservación de la lista para ver su detalle.'}
        </div>
      );
    }

    const draft = getManualDraft(res);
    const adults = res.adult_seats ?? res.totalSeats;
    const children = res.child_seats ?? 0;
    const infants = res.lap_infants ?? 0;
    const latestConfirmedId = res.latestConfirmedPayment?.id ?? null;
    const hasContact = Boolean(formatWhatsAppPhone(res.phone) || res.email);

    const handleNotifySummary = (channel) => {
      const payload = buildReservationSummaryPayload(res);
      triggerClientNotification({
        phone: res.phone,
        email: res.email,
        subject: payload.subject,
        message: payload.message,
        channel,
      });
    };

    const handleNotifyPayment = (pay, channel) => {
      const payload = buildPaymentConfirmationPayload(res, pay);
      triggerClientNotification({
        phone: res.phone,
        email: res.email,
        subject: payload.subject,
        message: payload.message,
        channel,
      });
    };

    return (
      <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500">
              <span className="font-mono font-bold text-slate-800">{res.folio || res.id}</span>
              <span>·</span>
              <span
                className={`rounded-full px-2.5 py-0.5 ${
                  res.computedStatus === 'Liquidada'
                    ? 'bg-emerald-100 text-emerald-800'
                    : res.computedStatus === 'Saldo a favor'
                    ? 'bg-sky-100 text-sky-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {res.computedStatus}
              </span>
              {res.isUnreviewedNew && (
                <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-violet-800">
                  Reserva nueva
                </span>
              )}
              {res.pendingPayments.length > 0 && (
                <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-blue-800">
                  {res.pendingPayments.length} comprobante(s) por validar
                </span>
              )}
              {res.isDeletedTour && (
                <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-slate-700">
                  Tour eliminado (historial)
                </span>
              )}
            </div>
            <h3 className="mt-1 text-xl font-bold text-slate-900">
              {res.holder_name || 'Sin nombre'}
            </h3>
            <p className="text-sm text-slate-600">
              {res.tourTitle} {res.departureDate ? `(${formatDateDMY(res.departureDate)})` : ''}
            </p>
            {(res.created_at || res.contract_accepted_at) && (
              <p className="mt-0.5 text-xs font-medium text-slate-500">
                🗓️ Reservada el:{' '}
                <span className="font-semibold text-slate-700">
                  {formatDateTimeMX(res.created_at || res.contract_accepted_at)}
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasContact && (
              <button
                type="button"
                onClick={() => handleNotifySummary('both')}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                title="Abre Correo (nueva pestaña) y WhatsApp con el resumen de reservación"
              >
                Notificar resumen (WA + Correo)
              </button>
            )}
            {res.latestConfirmedPayment && hasContact && (
              <button
                type="button"
                onClick={() => handleNotifyPayment(res.latestConfirmedPayment, 'both')}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                title="Abre Correo (nueva pestaña) y WhatsApp con la confirmación del último abono verificado"
              >
                Notificar último abono (WA + Correo)
              </button>
            )}
            {res.folio && (
              <button
                type="button"
                onClick={() =>
                  copyQuickText(
                    buildReservationDirectLink(res.folio),
                    `res-link-${res.id}`,
                    'Enlace privado del cliente'
                  )
                }
                className="rounded-lg border px-3 py-1.5 text-xs font-semibold transition"
                style={{
                  backgroundColor: copiedKey === `res-link-${res.id}` ? '#059669' : '#f8fafc',
                  borderColor: copiedKey === `res-link-${res.id}` ? '#059669' : '#cbd5e1',
                  color: copiedKey === `res-link-${res.id}` ? '#ffffff' : '#334155',
                }}
                title="Copia el enlace privado para que el cliente consulte o abone a su reservación"
              >
                {copiedKey === `res-link-${res.id}` ? '✓ Enlace copiado' : 'Copiar enlace cliente'}
              </button>
            )}
            <button
              type="button"
              onClick={() => openFullResEditor(res)}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
              title="Modificar cualquier dato de esta reservación manualmente"
            >
              ✏️ Editar datos
            </button>
            <button
              type="button"
              onClick={() => openTransferModal(res)}
              className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-900 hover:bg-sky-100"
              title="Transferir esta reservación y todo lo abonado a otro viaje o fecha"
            >
              ⇄ Cambiar de viaje
            </button>
            {res.phone && (() => {
              const dtMatch =
                tourDates.find((d) => res.tour_date_id && String(d.id) === String(res.tour_date_id)) ||
                tourDates.find(
                  (d) =>
                    String(d.tour_id) === String(res.tour_id) &&
                    String(d.departure_date || '').slice(0, 10) ===
                      String(res.departureDate || '').slice(0, 10)
                );
              if (!String(dtMatch?.whatsapp_group_url || '').trim()) return null;
              return (
                <button
                  type="button"
                  onClick={() => sendWaGroupInviteToReservation(res)}
                  className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                  title="Enviar enlace del grupo de WhatsApp de este viaje solo a este titular"
                >
                  {res.wa_group_sent_at ? '✓ Reenviar grupo WA' : '💬 Invitar grupo WA'}
                </button>
              );
            })()}
            {res.phone && (
              <button
                type="button"
                disabled={syncingContactId === res.id}
                onClick={() => syncContactForReservation(res.id, { silent: false })}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                title="Guardar o verificar este titular en Google Contacts (Gmail de Tours Tehuacán)"
              >
                {syncingContactId === res.id ? 'Guardando contacto...' : '📇 Contacto Gmail'}
              </button>
            )}
            <button
              type="button"
              disabled={downloadingContractId === res.id}
              onClick={() => handleDownloadContractPdf(res)}
              className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
              title="Genera y descarga el contrato formal en PDF con datos y firma"
            >
              {downloadingContractId === res.id ? 'Generando PDF...' : 'Contrato PDF'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDeleteRes(res)}
              className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              Eliminar
            </button>
          </div>
        </div>

        <div className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
          <div>
            <span className="font-semibold text-slate-700">Teléfono:</span>{' '}
            <span className="text-slate-800">{res.phone || '—'}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-700">Correo:</span>{' '}
            <span className="text-slate-800">{res.email || '—'}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-700">Emergencia:</span>{' '}
            <span className="text-slate-800">{res.emergency_contact || '—'}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-700">Asientos:</span>{' '}
            <span className="text-slate-800">
              {adults} adulto(s), {children} niño(s)
            </span>
          </div>
          <div>
            <span className="font-semibold text-slate-700">Niños en piernas:</span>{' '}
            <span className="text-slate-800">{infants}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-700">Método de pago:</span>{' '}
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                getReservationPaymentMethod(res) === 'card'
                  ? 'bg-indigo-100 text-indigo-800'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {formatPaymentMethodLabel(
                getReservationPaymentMethod(res),
                res.tour ? tourOffers3MSI(res.tour) : true
              )}
            </span>
          </div>
          {res.promo_code_used && (
            <div className="sm:col-span-2">
              <span className="font-semibold text-slate-700">Código aplicado:</span>{' '}
              <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-900">
                {res.promo_code_used}
              </span>
            </div>
          )}
          {Array.isArray(res.package_selections) && res.package_selections.length > 0 && (
            <div className="sm:col-span-2">
              <span className="font-semibold text-slate-700">Paquetes:</span>{' '}
              <span className="text-slate-800">
                {formatPackageSelectionsSummary(res.package_selections)}
              </span>
            </div>
          )}
          {(res.room_summary ||
            (Array.isArray(res.room_arrangement) && res.room_arrangement.length > 0)) && (
            <div className="sm:col-span-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs text-indigo-950">
              <span className="font-bold">Acomodo de habitaciones:</span>{' '}
              <span>
                {res.room_summary || formatRoomArrangementSummary(res.room_arrangement)}
              </span>
            </div>
          )}
          {res.assignedSeatsDisplay && (
            <div className="sm:col-span-2 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs text-indigo-950">
              <span className="font-extrabold">🪑 Asientos asignados:</span>
              <span className="font-mono text-sm font-black text-indigo-900">
                {res.assignedSeatsDisplay}
              </span>
              <span className="text-[11px] text-indigo-700">
                ({res.assignedSeatsList.length}/{res.totalSeats})
              </span>
            </div>
          )}
          {res.displayContactName && (
            <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700">Nombre de contacto:</span>{' '}
              <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                {res.displayContactName}
              </span>
              {res.wa_group_sent_at && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  ✓ Invitación grupo WA enviada
                </span>
              )}
            </div>
          )}
          {String(res.client_notes || '').trim() && (
            <div className="sm:col-span-2 rounded-xl border-2 border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
              <p className="font-extrabold text-amber-900">💬 Nota / solicitud del cliente:</p>
              <p className="mt-0.5 whitespace-pre-wrap">{res.client_notes}</p>
            </div>
          )}
          <div className="sm:col-span-2">
            <span className="font-semibold text-slate-700">Asistentes:</span>{' '}
            <span className="text-slate-800">{res.attendeesText || '—'}</span>
          </div>
          <div className="sm:col-span-2 flex flex-wrap gap-4 border-t border-slate-200 pt-2">
            <span>
              <strong>Total:</strong> {formatMXN(res.finalTotal)}
            </span>
            <span>
              <strong>Abonado:</strong> {formatMXN(res.effectivePaid)}
            </span>
            <span>
              <strong>Saldo restante:</strong> {formatMXN(res.remaining)}
            </span>
            {res.credit > 0 && (
              <span className="font-semibold text-emerald-700">
                Saldo a favor: {formatMXN(res.credit)}
              </span>
            )}
          </div>
        </div>

        {/* Comprobantes y abonos desde reservation_payments */}
        <div className="space-y-3">
          <h4 className="text-sm font-bold text-slate-800">Comprobantes y abonos</h4>

          {res.resPayments.length > 0 ? (
            <div className="space-y-2.5">
              {res.resPayments.map((pay) => {
                const pending = isPaymentPending(pay);
                const confirmed = isPaymentConfirmed(pay);
                const isLatestConfirmed = confirmed && String(pay.id) === String(latestConfirmedId);
                const statusLabel = confirmed
                  ? 'Confirmado'
                  : pay.status === 'rejected'
                  ? 'Rechazado'
                  : 'Pendiente';
                const statusClass = confirmed
                  ? 'bg-emerald-100 text-emerald-800'
                  : pay.status === 'rejected'
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-amber-100 text-amber-800';

                return (
                  <div
                    key={pay.id}
                    className={`space-y-2 rounded-xl border p-3 text-sm ${
                      pending ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {pay.payment_type === 'anticipo' ? 'Anticipo inicial' : 'Abono adicional'} ·{' '}
                          <span>
                            Reportado: {formatMXN(pay.reported_amount || 0)}
                          </span>
                          {confirmed && (
                            <span className="ml-2 text-emerald-700">
                              (Confirmado: {formatMXN(pay.confirmed_amount || 0)})
                            </span>
                          )}
                        </p>
                        {pay.created_at && (
                          <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                            Registrado el: {formatDateTimeMX(pay.created_at)}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isLatestConfirmed && (
                          <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-800">
                            Último verificado
                          </span>
                        )}
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${statusClass}`}>
                          {statusLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {pay.receipt_url && (() => {
                          const clipInfo = parseClipReceipt(pay.receipt_url);
                          if (clipInfo) {
                            return (
                              <>
                                <span className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-900">
                                  💳 Clip en línea{clipInfo.receiptNo ? ` · #${clipInfo.receiptNo}` : ''}
                                </span>
                                {pending && (
                                  <button
                                    type="button"
                                    disabled={busy || verifyingClipPayId === pay.id}
                                    onClick={() => handleVerifyClipPayment(pay, res)}
                                    className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                                  >
                                    {verifyingClipPayId === pay.id ? 'Verificando...' : '🔄 Verificar en Clip'}
                                  </button>
                                )}
                              </>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                openPreviewModal({
                                  url: pay.receipt_url,
                                  title: `Comprobante (${pay.payment_type || 'abono'}) · ${res.folio}`,
                                });
                              }}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Ver comprobante
                            </button>
                          );
                        })()}
                        {confirmed && hasContact && (
                          <button
                            type="button"
                            onClick={() => handleNotifyPayment(pay, 'both')}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Notificar (WA + Correo)
                          </button>
                        )}
                        {confirmed && res.phone && (
                          <button
                            type="button"
                            onClick={() => handleNotifyPayment(pay, 'whatsapp')}
                            className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            Solo WA
                          </button>
                        )}
                        {confirmed && res.email && (
                          <button
                            type="button"
                            onClick={() => handleNotifyPayment(pay, 'email')}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Solo Correo
                          </button>
                        )}
                      </div>

                      {pending && (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-xs font-semibold text-slate-600">
                            Confirmar ($):
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={confirmAmounts[pay.id] ?? String(pay.reported_amount ?? '')}
                            onChange={(e) =>
                              setConfirmAmounts((prev) => ({
                                ...prev,
                                [pay.id]: e.target.value,
                              }))
                            }
                            className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handlePaymentAction('approve', pay, res)}
                            className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            Aprobar
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handlePaymentAction('reject', pay, res)}
                            className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            Rechazar
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : res.receipt_url ? (
            <div className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-sm">
              <div>
                <p className="font-semibold text-slate-800">Comprobante inicial de reservación</p>
                <p className="text-xs text-slate-500">
                  Sin registro en tabla de pagos (reserva previa)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  openPreviewModal({
                    url: res.receipt_url,
                    title: `Comprobante inicial · ${res.folio}`,
                  });
                }}
                className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Ver comprobante
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Sin comprobantes registrados.</p>
          )}
        </div>

        {/* Ajuste manual y marcado de revisado */}
        <div className="space-y-3 rounded-xl border border-slate-200 p-4">
          <h4 className="text-sm font-bold text-slate-800">
            Ajuste manual de totales y comentario privado de agencia
          </h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Total de reservación ($)
              </label>
              <input
                type="number"
                step="0.01"
                value={draft.total_amount}
                onChange={(e) =>
                  handleManualFieldChange(res.id, res, 'total_amount', e.target.value)
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Cantidad abonada confirmada ($)
              </label>
              <input
                type="number"
                step="0.01"
                value={draft.total_paid}
                onChange={(e) =>
                  handleManualFieldChange(res.id, res, 'total_paid', e.target.value)
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600">
              Comentario privado (solo visible para ti)
            </label>
            <textarea
              rows={2}
              value={draft.agency_notes}
              onChange={(e) =>
                handleManualFieldChange(res.id, res, 'agency_notes', e.target.value)
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveManualReservation(res)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? 'Guardando...' : 'Guardar cambios y marcar como revisado'}
          </button>
        </div>
      </div>
    );
  };

  const renderApprovedNoticeCard = () => {
    if (!lastApprovedNotice) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-4 text-sm text-emerald-950 shadow-sm">
        <div>
          <p className="font-bold">
            Abono verificado ({formatMXN(lastApprovedNotice.confirmedAmount)}) ·{' '}
            <span className="font-mono">{lastApprovedNotice.folio}</span> ({lastApprovedNotice.holderName})
          </p>
          <p className="text-xs text-emerald-800">
            Total abonado: <strong>{formatMXN(lastApprovedNotice.totalPaid)}</strong> /{' '}
            {formatMXN(lastApprovedNotice.finalTotal)} · Saldo restante:{' '}
            <strong>{formatMXN(lastApprovedNotice.remaining)}</strong> ({lastApprovedNotice.statusLabel})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(lastApprovedNotice.phone || lastApprovedNotice.email) && (
            <button
              type="button"
              onClick={() =>
                triggerClientNotification({
                  phone: lastApprovedNotice.phone,
                  email: lastApprovedNotice.email,
                  subject: lastApprovedNotice.subject,
                  message: lastApprovedNotice.message,
                  channel: 'both',
                })
              }
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Notificar (WA + Correo)
            </button>
          )}
          {lastApprovedNotice.phone && (
            <button
              type="button"
              onClick={() =>
                triggerClientNotification({
                  phone: lastApprovedNotice.phone,
                  email: lastApprovedNotice.email,
                  subject: lastApprovedNotice.subject,
                  message: lastApprovedNotice.message,
                  channel: 'whatsapp',
                })
              }
              className="rounded-lg border border-emerald-400 bg-white px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              Solo WA
            </button>
          )}
          {lastApprovedNotice.email && (
            <button
              type="button"
              onClick={() =>
                triggerClientNotification({
                  phone: lastApprovedNotice.phone,
                  email: lastApprovedNotice.email,
                  subject: lastApprovedNotice.subject,
                  message: lastApprovedNotice.message,
                  channel: 'email',
                })
              }
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Solo Correo
            </button>
          )}
          <button
            type="button"
            onClick={() => setLastApprovedNotice(null)}
            className="rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
          >
            Cerrar
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Panel de Agencia · {BRAND_INFO.agencyName}
            </h2>
            <p className="text-sm text-slate-500">
              Revisión de pendientes, historial completo, Excel, tours, fechas, galería y códigos.
            </p>
          </div>

          {/* Selectores rápidos juntos: Cuenta bancaria activa + Modo WhatsApp */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-xs">
              <span className="px-2 font-semibold text-slate-600">Cuenta:</span>
              {BANK_ACCOUNTS.map((acc) => {
                const isSelected = activeBankAccountId === acc.id;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={savingBankAccount}
                    onClick={() => handleSelectBankAccount(acc.id)}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition disabled:opacity-60 ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                    title={`${acc.bank} · ${acc.holder} · Cuenta: ${acc.accountNumber} · CLABE: ${acc.clabe}`}
                  >
                    {acc.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-xs">
              <span className="px-2 font-semibold text-slate-600">WhatsApp:</span>
              <button
                type="button"
                onClick={() => handleChangeWaMode('web')}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  waMode === 'web'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white'
                }`}
                title="Reutiliza siempre una sola pestaña de WhatsApp Web"
              >
                Web (1 pestaña)
              </button>
              <button
                type="button"
                onClick={() => handleChangeWaMode('desktop')}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  waMode === 'desktop'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white'
                }`}
                title="Abre directamente la aplicación de WhatsApp en Windows sin abrir pestañas extra"
              >
                App de Windows
              </button>
            </div>
          </div>
        </div>

        {/* Pestañas divididas */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => switchAgencyTab('pending')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'pending'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>Pendientes por revisar</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                activeTab === 'pending'
                  ? 'bg-white/20 text-white'
                  : pendingReservations.length > 0
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {pendingReservations.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchAgencyTab('boarding')}
            className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
              activeTab === 'boarding'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
            }`}
          >
            📷 Modo Abordaje
          </button>

          <button
            type="button"
            onClick={() => switchAgencyTab('all')}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'all'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Todas las reservaciones ({realReservationsCount})
          </button>

          <button
            type="button"
            onClick={() => switchAgencyTab('excel')}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'excel'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Tabla para Excel
          </button>

          <button
            type="button"
            onClick={() => switchAgencyTab('tours')}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'tours'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Tours y Fechas
          </button>

          <button
            type="button"
            onClick={() => switchAgencyTab('media')}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'media'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Imágenes y Boleto
          </button>

          <button
            type="button"
            onClick={() => switchAgencyTab('promos')}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'promos'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Códigos de Viajero
          </button>
        </div>
      </div>

      {/* Aviso directo tras aprobar abono con botón unificado de notificación */}
      {renderApprovedNoticeCard()}

      {feedback && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* Vista 1 y 2: Pendientes o Todas las reservaciones */}
      {(activeTab === 'pending' || activeTab === 'all') && (
        <div className="space-y-5">
          {activeTab === 'all' && (
            <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4">
              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">
                    Buscador inteligente
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={openManualBookingModal}
                      className="rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-extrabold text-white shadow-sm hover:bg-blue-700"
                    >
                      + Nueva reservación
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openWaGroupModal(
                          tourFilter !== 'ALL' && !String(tourFilter).startsWith('DELETED::')
                            ? tourFilter
                            : ''
                        )
                      }
                      className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-extrabold text-white shadow-sm hover:bg-emerald-700"
                    >
                      💬 Invitar a grupo WA
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Folio, titular, nombre de contacto (ej. SixDic26), teléfono, correo o asistentes..."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">
                  Filtrar por tour
                </label>
                <select
                  value={tourFilter}
                  onChange={(e) => setTourFilter(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="ALL">
                    {hideArchivedInRes ? 'Todos los tours activos' : 'Todos los tours'}
                  </option>
                  {activeToursList.length > 0 && (
                    <optgroup label="Tours activos">
                      {activeToursList.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {!hideArchivedInRes && archivedToursList.length > 0 && (
                    <optgroup label="Tours archivados / ocultos">
                      {archivedToursList.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} (Archivado)
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {!hideArchivedInRes && deletedTourTitles.length > 0 && (
                    <optgroup label="Tours eliminados (solo historial)">
                      {deletedTourTitles.map((title) => (
                        <option key={`del-${title}`} value={`DELETED::${title}`}>
                          {title} (Eliminado)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">
                  Filtrar por estado
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="ALL">Todos los estados</option>
                  <option value="PENDING_REVIEW">Con pendientes por revisar</option>
                  <option value="Reservada">Reservada</option>
                  <option value="Liquidada">Liquidada</option>
                  <option value="Saldo a favor">Saldo a favor</option>
                </select>
              </div>
              {(archivedToursList.length > 0 || deletedTourTitles.length > 0) && (
                <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
                  <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={hideArchivedInRes}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setHideArchivedInRes(checked);
                        if (
                          checked &&
                          tourFilter !== 'ALL' &&
                          (String(tourFilter).startsWith('DELETED::') ||
                            toursById[String(tourFilter)]?.is_active === false)
                        ) {
                          setTourFilter('ALL');
                        }
                      }}
                    />
                    <span>
                      Ocultar reservaciones de tours archivados o eliminados ({archivedToursList.length + deletedTourTitles.length})
                    </span>
                  </label>
                  <span className="text-[11px] text-slate-500">
                    Las reservaciones se conservan intactas; puedes filtrarlas u ocultarlas cuando quieras.
                  </span>
                </div>
              )}
              {abandonedClipDrafts.length > 0 && (
                <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <span className="text-slate-700">
                    <strong>{abandonedClipDrafts.length}</strong> intento(s) de pago con tarjeta sin completar (ocultos y sin ocupar lugares).
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowUnpaidCardDrafts((v) => !v)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                    >
                      {showUnpaidCardDrafts ? 'Ocultar intentos' : 'Ver / verificar en Clip'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCleanupAbandonedClipDrafts}
                      className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      Limpiar intentos sin pago
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div
            style={
              isMobile
                ? { display: 'block' }
                : {
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 7fr)',
                    gap: '20px',
                    alignItems: 'start',
                  }
            }
          >
            <div
              className="space-y-3"
              style={
                isMobile
                  ? undefined
                  : {
                      maxHeight: '78vh',
                      overflowY: 'auto',
                      paddingRight: '4px',
                    }
              }
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {activeTab === 'pending'
                    ? `Pendientes por revisar (${visibleList.length})`
                    : `Coincidencias encontradas (${visibleList.length})`}
                </h3>
                {isMobile && visibleList.length > 0 && (
                  <span className="text-[11px] font-medium text-slate-400">
                    Toca una para ver detalle
                  </span>
                )}
              </div>

              {visibleList.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">
                  {activeTab === 'pending'
                    ? 'Todo al día: no hay reservaciones ni comprobantes pendientes.'
                    : 'No se encontraron reservaciones con ese criterio.'}
                </div>
              ) : (
                visibleList.map((res) => {
                  const isSelected = !isMobile && String(selectedReservation?.id) === String(res.id);
                  const badgeClass =
                    res.computedStatus === 'Liquidada'
                      ? 'bg-emerald-100 text-emerald-800'
                      : res.computedStatus === 'Saldo a favor'
                      ? 'bg-sky-100 text-sky-800'
                      : 'bg-amber-100 text-amber-800';
                  return (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => handleOpenReservationCard(res.id)}
                      className={`w-full rounded-2xl border p-4 text-left transition ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/40 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                          {res.folio || 'SIN FOLIO'}
                        </span>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
                          {res.computedStatus}
                        </span>
                      </div>
                      <p className="mt-2 font-bold text-slate-900">
                        {res.holder_name || 'Sin nombre'}
                      </p>
                      <p className="text-xs text-slate-600">
                        {res.tourTitle} {res.departureDate ? `· ${formatDateDMY(res.departureDate)}` : ''}
                      </p>
                      {(res.created_at || res.contract_accepted_at) && (
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          Reservada: {formatDateTimeMX(res.created_at || res.contract_accepted_at)}
                        </p>
                      )}
                      <div className="mt-2 flex items-center justify-between text-xs text-slate-700">
                        <span>
                          Asientos: <strong>{res.totalSeats}</strong>
                        </span>
                        <span>
                          Abonado: <strong>{formatMXN(res.effectivePaid)}</strong> /{' '}
                          {formatMXN(res.finalTotal)}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1.5">
                          {res.isUnreviewedNew && (
                            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800">
                              Reserva nueva
                            </span>
                          )}
                          {String(res.client_notes || '').trim() && (
                            <span
                              className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900"
                              title={`Nota del cliente: ${res.client_notes}`}
                            >
                              💬 Nota
                            </span>
                          )}
                          {res.pendingPayments.length > 0 && (
                            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                              {res.pendingPayments.length} comprobante(s) por validar
                            </span>
                          )}
                          {res.isAbandonedClipDraft && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                              Tarjeta sin pagar (oculto)
                            </span>
                          )}
                          {res.isDeletedTour && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              Tour eliminado
                            </span>
                          )}
                        </div>
                        {isMobile && (
                          <span className="text-[11px] font-bold text-blue-600">
                            Ver detalle →
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {!isMobile && (
              <div style={{ position: 'sticky', top: '16px' }}>
                {renderReservationDetail(selectedReservation)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Vista 3: Tabla para Excel */}
      {activeTab === 'excel' && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">Tabla para Excel</h3>
              <p className="text-xs text-slate-500">
                Usa el botón Copiar junto a Titular, Asientos o Abonado (en número limpio) para pasarlo a tu Excel, o abre la información completa. El símbolo <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">💬</span> indica que el cliente dejó una nota.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(archivedToursList.length > 0 || deletedTourTitles.length > 0) && (
                <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={hideArchivedInExcel}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setHideArchivedInExcel(checked);
                      if (
                        checked &&
                        excelTourFilter !== 'ALL' &&
                        (String(excelTourFilter).startsWith('DELETED::') ||
                          toursById[String(excelTourFilter)]?.is_active === false)
                      ) {
                        setExcelTourFilter('ALL');
                        setExcelDateFilter('ALL');
                      }
                    }}
                  />
                  <span>Ocultar archivados / eliminados</span>
                </label>
              )}
              <select
                value={excelTourFilter}
                onChange={(e) => {
                  setExcelTourFilter(e.target.value);
                  setExcelDateFilter('ALL');
                }}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="ALL">
                  {hideArchivedInExcel ? 'Todos los tours activos' : 'Todos los tours'}
                </option>
                {activeToursList.length > 0 && (
                  <optgroup label="Tours activos">
                    {activeToursList.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </optgroup>
                )}
                {!hideArchivedInExcel && archivedToursList.length > 0 && (
                  <optgroup label="Tours archivados / ocultos">
                    {archivedToursList.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} (Archivado)
                      </option>
                    ))}
                  </optgroup>
                )}
                {!hideArchivedInExcel && deletedTourTitles.length > 0 && (
                  <optgroup label="Tours eliminados (solo historial)">
                    {deletedTourTitles.map((title) => (
                      <option key={`excel-del-${title}`} value={`DELETED::${title}`}>
                        {title} (Eliminado)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {excelAvailableDates.length > 0 && (
                <select
                  value={excelDateFilter}
                  onChange={(e) => setExcelDateFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="ALL">Todas las fechas</option>
                  {excelAvailableDates.map((dt) => (
                    <option key={dt} value={dt}>
                      {formatDateDMY(dt)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-bold text-slate-700">
                <tr>
                  <th className="px-3 py-2.5">Tour</th>
                  <th className="px-3 py-2.5">Titular</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Asientos</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">Precio cliente</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Total</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Abonado</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Pendiente por liquidar</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {excelRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                      No hay reservaciones para el filtro seleccionado.
                    </td>
                  </tr>
                ) : (
                  excelRows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 align-middle">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900">{r.tourTitle}</p>
                          {r.departureDate && (
                            <p className="text-[11px] text-slate-500">{formatDateDMY(r.departureDate)}</p>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 align-middle">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <span className="font-semibold text-slate-900">
                            {r.holder_name || '—'}
                          </span>
                          {String(r.client_notes || '').trim() && (
                            <button
                              type="button"
                              onClick={() => openExcelDetail(r.id)}
                              title={`Nota del cliente: ${r.client_notes}`}
                              aria-label="Ver nota del cliente"
                              className="rounded-full border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[11px] font-extrabold text-amber-900 hover:bg-amber-200"
                              style={{ cursor: 'pointer', lineHeight: 1 }}
                            >
                              💬
                            </button>
                          )}
                          {renderCopyButton(r.holder_name || '', `holder-${r.id}`, 'Titular')}
                        </div>
                        {(r.created_at || r.contract_accepted_at) && (
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            Reservada: {formatDateTimeMX(r.created_at || r.contract_accepted_at)}
                          </p>
                        )}
                      </td>

                      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                          <div>
                            <span className="font-bold text-slate-900">{r.totalSeats}</span>
                            {Number(r.lap_infants) > 0 && (
                              <span className="ml-1 text-[10px] text-slate-500">
                                (+{r.lap_infants} p.)
                              </span>
                            )}
                          </div>
                          {renderCopyButton(r.totalSeats, `seats-${r.id}`, 'Asientos')}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 align-middle text-center whitespace-nowrap">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            r.hasClientPrice
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {r.clientPriceLabel}
                        </span>
                      </td>

                      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                        <span className="font-semibold text-slate-900">
                          {formatMXN(r.finalTotal)}
                        </span>
                      </td>

                      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                          <span className="font-semibold text-emerald-700">
                            {formatMXN(r.effectivePaid)}
                          </span>
                          {renderCopyButton(
                            formatExcelNumber(r.effectivePaid),
                            `paid-${r.id}`,
                            'Abonado'
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                        <span
                          className="font-bold"
                          style={{ color: r.remaining > 0 ? '#b45309' : '#047857' }}
                        >
                          {formatMXN(r.remaining)}
                        </span>
                      </td>

                      <td className="px-3 py-2.5 align-middle text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openExcelDetail(r.id)}
                          className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                          title="Ver información completa de esta reservación"
                        >
                          Ver completo
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {excelRows.length > 0 && (
                <tfoot className="bg-slate-50 font-bold text-slate-900">
                  <tr>
                    <td className="px-3 py-2.5" colSpan={2}>
                      Totales ({excelRows.length} reservación{excelRows.length === 1 ? '' : 'es'})
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{excelTotals.seats}</td>
                    <td className="px-3 py-2.5" />
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {formatMXN(excelTotals.total)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-emerald-700">
                      {formatMXN(excelTotals.paid)}
                    </td>
                    <td
                      className="px-3 py-2.5 whitespace-nowrap"
                      style={{ color: excelTotals.remaining > 0 ? '#b45309' : '#047857' }}
                    >
                      {formatMXN(excelTotals.remaining)}
                    </td>
                    <td className="px-3 py-2.5" />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Vista 4: Tours y Fechas */}
      {activeTab === 'tours' && (
        <div
          style={
            isMobile
              ? { display: 'flex', flexDirection: 'column', gap: '20px' }
              : {
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 7fr) minmax(0, 5fr)',
                  gap: '20px',
                  alignItems: 'start',
                }
          }
        >
          {/* Ficha unificada de creación / edición de tour */}
          <form
            ref={tourFormRef}
            onSubmit={handleTourSubmit}
            className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {tourForm.id ? 'Editar ficha de tour' : 'Crear nuevo tour'}
                </h3>
                <p className="text-xs text-slate-500">
                  Configura datos generales, inclusiones, hospedaje, paquetes de precios y fechas con cupo.
                </p>
              </div>
              {tourForm.id && (
                <button
                  type="button"
                  onClick={handleResetTourForm}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  + Nuevo tour
                </button>
              )}
            </div>

            {/* 1. Datos básicos */}
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700">
                    Nombre del tour *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. Six Flags Christmas in the Park / Huatulco Todo Incluido"
                    value={tourForm.title}
                    onChange={(e) => setTourForm((p) => ({ ...p, title: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Palabra clave contacto
                  </label>
                  <input
                    type="text"
                    maxLength={14}
                    placeholder="Ej. Six, Ver, Hua, Yuri"
                    value={tourForm.contact_keyword || ''}
                    onChange={(e) =>
                      setTourForm((p) => ({
                        ...p,
                        contact_keyword: e.target.value.replace(/[^a-zA-Z0-9]/g, ''),
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm font-bold"
                  />
                  <p className="mt-0.5 text-[10px] text-slate-500">
                    Ej:{' '}
                    <strong>
                      {buildTripContactName({
                        holderName: 'María de Jesús Herrera Rendón',
                        tourKeyword: tourForm.contact_keyword,
                        tourTitle: tourForm.title || 'Six Flags',
                        departureDate: tourForm.dates[0]?.departure_date || '2026-12-19',
                      })}
                    </strong>
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Descripción breve
                </label>
                <textarea
                  rows={2}
                  placeholder="Resumen atractivo del viaje que verá el cliente..."
                  value={tourForm.description}
                  onChange={(e) => setTourForm((p) => ({ ...p, description: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Tipo de transporte inicial *
                  </label>
                  <select
                    value={tourForm.transport_type}
                    onChange={(e) =>
                      setTourForm((p) => ({ ...p, transport_type: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {TRANSPORT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Imagen para la ficha (desde galería)
                  </label>
                  <select
                    value={tourForm.card_media_id}
                    onChange={(e) =>
                      setTourForm((p) => ({ ...p, card_media_id: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Sin imagen seleccionada</option>
                    {mediaList
                      .filter((m) => m.media_type === 'tour_card' && m.is_active !== false)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title || m.id}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={tourForm.is_active}
                    onChange={(e) =>
                      setTourForm((p) => ({ ...p, is_active: e.target.checked }))
                    }
                  />
                  Tour activo en catálogo público
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-purple-900">
                  <input
                    type="checkbox"
                    checked={Boolean(tourForm.is_concert)}
                    onChange={(e) => {
                      const nextConcert = e.target.checked;
                      setTourForm((p) => ({
                        ...p,
                        is_concert: nextConcert,
                        offers_3msi: nextConcert ? false : true,
                      }));
                    }}
                  />
                  Tour de concierto / evento (precio único)
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-blue-900">
                  <input
                    type="checkbox"
                    checked={Boolean(tourForm.offers_3msi)}
                    onChange={(e) =>
                      setTourForm((p) => ({ ...p, offers_3msi: e.target.checked }))
                    }
                  />
                  Ofrece 3 MSI con tarjeta
                </label>
              </div>
              {tourForm.is_concert && (
                <p className="rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-[11px] font-semibold text-purple-900">
                  Modo Concierto activo: aplica un solo precio para tarjeta y efectivo. No aplican códigos de precio de cliente (solo códigos de descuento directo fijo).
                </p>
              )}
            </div>

            {/* 2. Lista predeterminada de Qué incluye + guardar elementos nuevos */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                  Qué incluye este viaje
                </p>
                <p className="text-[11px] text-slate-500">
                  Marca o desmarca los elementos que apliquen. Puedes agregar nuevos y quedarán guardados para futuros viajes.
                </p>
              </div>

              <div className="space-y-1.5">
                {availableInclusions.map((item) => {
                  const checked = tourForm.inclusions.includes(item);
                  const isCustom = !DEFAULT_INCLUSIONS.includes(item);
                  return (
                    <div
                      key={item}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <label className="flex flex-1 cursor-pointer items-start gap-2 font-medium text-slate-800">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleInclusion(item)}
                          className="mt-0.5"
                        />
                        <span>{item}</span>
                      </label>
                      {isCustom && (
                        <button
                          type="button"
                          onClick={() => handleRemoveCustomInclusion(item)}
                          className="rounded px-1.5 py-0.5 text-[11px] font-bold text-rose-600 hover:bg-rose-50"
                          title="Quitar de la lista predeterminada"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <input
                  type="text"
                  value={newInclusionInput}
                  onChange={(e) => setNewInclusionInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomInclusion();
                    }
                  }}
                  placeholder="Agregar nuevo elemento (Ej. Desayuno buffet, Paseo en lancha...)"
                  className="min-w-[200px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddCustomInclusion}
                  className="rounded-xl bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
                >
                  + Agregar y guardar
                </button>
              </div>

              {/* Configuración automática de hospedaje cuando se marca Hospedaje */}
              {tourFormHasLodging && (
                <div className="mt-2 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs">
                  <div>
                    <p className="font-extrabold text-indigo-950">
                      Configuración de hospedaje y hotel sede
                    </p>
                    <p className="mt-0.5 text-[11px] text-indigo-900">
                      Habitaciones privadas (2 camas matrimoniales): mínimo 2 y máximo 4 personas totales (incluyendo niños en piernas). Menores de 10 años no pagan hospedaje.
                    </p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-bold text-indigo-950">
                        Costo de hospedaje por persona ($) *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required={tourFormHasLodging}
                        placeholder="Ej. 800"
                        value={tourForm.lodging_cost_per_person}
                        onChange={(e) =>
                          setTourForm((p) => ({
                            ...p,
                            lodging_cost_per_person: e.target.value,
                          }))
                        }
                        className="mt-1 w-full rounded-xl border border-indigo-300 bg-white px-3 py-2 text-sm font-semibold"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-indigo-950">
                        Categoría del hotel (estrellas)
                      </label>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-2.5 py-1.5">
                        {[1, 2, 3, 4, 5].map((starVal) => {
                          const currentStars = Number(tourForm.hotel_stars) || 0;
                          const activeStar = starVal <= currentStars;
                          return (
                            <button
                              key={starVal}
                              type="button"
                              onClick={() =>
                                setTourForm((p) => ({
                                  ...p,
                                  hotel_stars:
                                    Number(p.hotel_stars) === starVal ? '' : String(starVal),
                                }))
                              }
                              className="rounded-md px-1.5 py-0.5 text-lg leading-none transition hover:scale-110"
                              style={{
                                color: activeStar ? '#f59e0b' : '#cbd5e1',
                                cursor: 'pointer',
                              }}
                              title={`${starVal} estrella${starVal === 1 ? '' : 's'}`}
                            >
                              ★
                            </button>
                          );
                        })}
                        <span className="ml-1 text-[11px] font-bold text-slate-600">
                          {Number(tourForm.hotel_stars) > 0
                            ? `${tourForm.hotel_stars} estrella${Number(tourForm.hotel_stars) === 1 ? '' : 's'}`
                            : 'Sin definir'}
                        </span>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-indigo-950">
                        Nombre del hotel
                      </label>
                      <input
                        type="text"
                        placeholder="Ej. Hotel Real Guanajuato / Gran Hotel Diligencias"
                        value={tourForm.hotel_name}
                        onChange={(e) =>
                          setTourForm((p) => ({ ...p, hotel_name: e.target.value }))
                        }
                        className="mt-1 w-full rounded-xl border border-indigo-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-indigo-950">
                        Dirección del hotel
                      </label>
                      <input
                        type="text"
                        placeholder="Ej. Positos 39, Zona Centro, Guanajuato, Gto."
                        value={tourForm.hotel_address}
                        onChange={(e) =>
                          setTourForm((p) => ({ ...p, hotel_address: e.target.value }))
                        }
                        className="mt-1 w-full rounded-xl border border-indigo-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-indigo-800">
                    Las estrellas se mostrarán en la presentación del viaje y el nombre/dirección del hotel se llenarán automáticamente en el contrato PDF.
                  </p>
                </div>
              )}
            </div>

            {/* 3. Paquetes y precios (1 tarifa o múltiples paquetes como Six Flags) */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                    Tarifas / Paquetes del viaje
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Para viajes con un solo precio llena el primer bloque. Si tiene opciones (ej. Solo transporte / Entrada y transporte / Con alimentos), agrega más paquetes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddPackageRow}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  + Agregar otro paquete
                </button>
              </div>

              <div className="space-y-3">
                {tourForm.packages.map((pkg, pkgIdx) => {
                  const isConcert = Boolean(tourForm.is_concert);
                  const pkgHasLodging = !isConcert && tourFormHasLodging && pkg.includes_lodging !== false;
                  const cardPriceVal = pkg.card_price !== '' && pkg.card_price !== undefined ? pkg.card_price : pkg.normal_price;
                  const cashPriceVal = pkg.cash_price !== '' && pkg.cash_price !== undefined ? pkg.cash_price : pkg.normal_price;
                  const previewChildCash = calculateChildUnitPrice({
                    cardPrice: cardPriceVal,
                    cashPrice: cashPriceVal,
                    clientPrice: pkg.client_price,
                    cardChildPrice: pkg.card_child_price,
                    hasLodging: pkgHasLodging,
                    lodgingCostPerPerson: tourForm.lodging_cost_per_person,
                    paymentMethod: 'cash',
                    isConcert,
                  });
                  const previewChildCard = calculateChildUnitPrice({
                    cardPrice: cardPriceVal,
                    cashPrice: cashPriceVal,
                    clientPrice: pkg.client_price,
                    cardChildPrice: pkg.card_child_price,
                    hasLodging: pkgHasLodging,
                    lodgingCostPerPerson: tourForm.lodging_cost_per_person,
                    paymentMethod: 'card',
                    isConcert,
                  });
                  const defaultCardChildPlaceholder = Math.max(
                    0,
                    (Number(cardPriceVal) || 0) - (Number(tourForm.lodging_cost_per_person) || 0)
                  );

                  return (
                    <div
                      key={pkg.id || pkgIdx}
                      className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-slate-700">
                            {tourForm.packages.length > 1
                              ? `Paquete ${pkgIdx + 1}`
                              : isConcert
                              ? 'Tarifa única de concierto'
                              : 'Tarifa principal'}
                          </span>
                          {!isConcert && tourFormHasLodging && (
                            <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-900">
                              <input
                                type="checkbox"
                                checked={pkg.includes_lodging !== false}
                                onChange={(e) =>
                                  handlePackageFieldChange(
                                    pkgIdx,
                                    'includes_lodging',
                                    e.target.checked
                                  )
                                }
                              />
                              <span>Incluye hospedaje</span>
                            </label>
                          )}
                        </div>
                        {tourForm.packages.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemovePackageRow(pkgIdx)}
                            className="rounded-lg bg-rose-100 px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-200"
                          >
                            Quitar paquete
                          </button>
                        )}
                      </div>

                      {tourForm.packages.length > 1 && (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Nombre del paquete *
                          </label>
                          <input
                            type="text"
                            required
                            placeholder="Ej. Entrada y transporte / Solo transporte / Con alimentos"
                            value={pkg.name}
                            onChange={(e) =>
                              handlePackageFieldChange(pkgIdx, 'name', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                          />
                        </div>
                      )}

                      {isConcert ? (
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Precio único ($) *
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              required
                              value={cardPriceVal}
                              onChange={(e) => {
                                handlePackageFieldChange(pkgIdx, 'card_price', e.target.value);
                                handlePackageFieldChange(pkgIdx, 'normal_price', e.target.value);
                                handlePackageFieldChange(pkgIdx, 'cash_price', e.target.value);
                                handlePackageFieldChange(pkgIdx, 'client_price', e.target.value);
                              }}
                              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-bold"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Anticipo/asiento ($)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={pkg.min_deposit_per_seat}
                              onChange={(e) =>
                                handlePackageFieldChange(
                                  pkgIdx,
                                  'min_deposit_per_seat',
                                  e.target.value
                                )
                              }
                              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Precio normal · Tarjeta{tourForm.offers_3msi ? ' (3 MSI)' : ''} ($) *
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={cardPriceVal}
                                onChange={(e) => {
                                  handlePackageFieldChange(pkgIdx, 'card_price', e.target.value);
                                  handlePackageFieldChange(pkgIdx, 'normal_price', e.target.value);
                                }}
                                className="mt-1 w-full rounded-xl border border-blue-300 bg-blue-50/30 px-3 py-1.5 text-sm font-semibold"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-emerald-800">
                                Precio efectivo / transf. ($) *
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={cashPriceVal}
                                onChange={(e) =>
                                  handlePackageFieldChange(pkgIdx, 'cash_price', e.target.value)
                                }
                                className="mt-1 w-full rounded-xl border border-emerald-300 bg-emerald-50/30 px-3 py-1.5 text-sm font-semibold"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600">
                                Precio clientes ($)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={pkg.client_price}
                                onChange={(e) =>
                                  handlePackageFieldChange(pkgIdx, 'client_price', e.target.value)
                                }
                                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600">
                                Anticipo/asiento ($)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={pkg.min_deposit_per_seat}
                                onChange={(e) =>
                                  handlePackageFieldChange(
                                    pkgIdx,
                                    'min_deposit_per_seat',
                                    e.target.value
                                  )
                                }
                                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                              />
                            </div>
                          </div>

                          {pkgHasLodging && (
                            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3">
                              <label className="block text-[11px] font-bold text-indigo-950">
                                Precio niño (≤10 años) pagando con tarjeta ($)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                placeholder={
                                  defaultCardChildPlaceholder > 0
                                    ? `Ej. ${defaultCardChildPlaceholder}`
                                    : 'Ej. 1700'
                                }
                                value={pkg.card_child_price ?? ''}
                                onChange={(e) =>
                                  handlePackageFieldChange(
                                    pkgIdx,
                                    'card_child_price',
                                    e.target.value
                                  )
                                }
                                className="mt-1 w-full max-w-xs rounded-xl border border-indigo-300 bg-white px-3 py-1.5 text-sm font-semibold"
                              />
                              <p className="mt-1 text-[10px] text-indigo-800">
                                Si lo dejas vacío, se calcula automáticamente como Precio Tarjeta − Hospedaje ({formatMXN(defaultCardChildPlaceholder)}).
                              </p>
                            </div>
                          )}

                          {Number(cardPriceVal) > 0 && (
                            <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600 space-y-0.5">
                              <p>
                                <strong>Con Tarjeta:</strong> Adulto {formatMXN(cardPriceVal)} · Niño (≤10) {formatMXN(previewChildCard)}
                                {Number(cashPriceVal) > 0 && Number(cashPriceVal) < Number(cardPriceVal)
                                  ? ` · Con código cliente baja a ${formatMXN(cashPriceVal)} (adulto)`
                                  : ''}
                              </p>
                              <p>
                                <strong>Efectivo / Transf.:</strong> Adulto {formatMXN(cashPriceVal || cardPriceVal)} · Niño (≤10) {formatMXN(previewChildCash)}
                                {Number(pkg.client_price) > 0
                                  ? ` · Con código cliente baja a ${formatMXN(pkg.client_price)} (adulto)`
                                  : ''}
                              </p>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 4. Fechas disponibles y cantidad de asientos totales por fecha */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                    Fechas disponibles y asientos totales por fecha
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Todos los paquetes del viaje descuentan del mismo cupo del autobús para cada fecha.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddDateRow}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  + Agregar fecha
                </button>
              </div>

              <div className="space-y-2.5">
                {tourForm.dates.map((dt, dateIdx) => {
                  const cap = dt.id ? getDateCapacityInfo(dt, reservations) : null;
                  return (
                    <div
                      key={dt.id || `new-date-${dateIdx}`}
                      className="space-y-2 rounded-xl border border-slate-200 bg-white p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-700">
                          Fecha {dateIdx + 1}
                          {cap && (
                            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              Ocupados: {cap.occupiedSeats} / {dt.total_seats || 0}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-2">
                          <label className="flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={dt.is_active !== false}
                              onChange={(e) =>
                                handleDateRowChange(dateIdx, 'is_active', e.target.checked)
                              }
                            />
                            Activa
                          </label>
                          <button
                            type="button"
                            onClick={() => handleRemoveDateRow(dateIdx)}
                            className="rounded-lg bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-200"
                          >
                            Quitar
                          </button>
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500">
                            Fecha de salida *
                          </label>
                          <input
                            type="date"
                            value={dt.departure_date}
                            onChange={(e) =>
                              handleDateRowChange(dateIdx, 'departure_date', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500">
                            Hora salida *
                          </label>
                          <input
                            type="text"
                            placeholder="Ej. 05:00 AM"
                            value={dt.departure_time}
                            onChange={(e) =>
                              handleDateRowChange(dateIdx, 'departure_time', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500">
                            Fecha de regreso *
                          </label>
                          <input
                            type="date"
                            min={dt.departure_date || undefined}
                            value={dt.return_date || ''}
                            onChange={(e) =>
                              handleDateRowChange(dateIdx, 'return_date', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500">
                            Hora aprox. regreso *
                          </label>
                          <input
                            type="text"
                            placeholder="Ej. 11:30 PM"
                            value={dt.return_time || ''}
                            onChange={(e) =>
                              handleDateRowChange(dateIdx, 'return_time', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-3">
                          <label className="block text-[10px] font-bold uppercase text-slate-500">
                            Lugar de salida y regreso
                          </label>
                          <input
                            type="text"
                            placeholder="Ej. Parque Juárez (frente a Woolworth)"
                            value={dt.departure_place}
                            onChange={(e) =>
                              handleDateRowChange(dateIdx, 'departure_place', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500">
                            Asientos totales
                          </label>
                          <input
                            type="number"
                            min="1"
                            placeholder="47"
                            value={dt.total_seats}
                            onChange={(e) =>
                              handleDateRowChange(dateIdx, 'total_seats', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-4">
                          <label className="block text-[10px] font-bold uppercase text-emerald-700">
                            Enlace del grupo de WhatsApp de esta salida (opcional)
                          </label>
                          <input
                            type="url"
                            placeholder="https://chat.whatsapp.com/... (al pegarlo se activa el botón en la reserva del cliente)"
                            value={dt.whatsapp_group_url || ''}
                            onChange={(e) =>
                              handleDateRowChange(dateIdx, 'whatsapp_group_url', e.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-emerald-200 bg-emerald-50/30 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {busy
                  ? 'Guardando...'
                  : tourForm.id
                  ? 'Actualizar ficha de tour'
                  : 'Guardar nuevo tour'}
              </button>
              {tourForm.id && (
                <button
                  type="button"
                  onClick={handleResetTourForm}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar edición
                </button>
              )}
            </div>
          </form>

          {/* Lista de Tours existentes con filtro Activos / Archivados / Todos y botón rápido Archivar */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Tours existentes ({filteredToursForList.length} de {tours.length})
                </h4>
                {filteredToursForList.length > 1 && (
                  <span className="text-[11px] font-medium text-slate-400">
                    {savingTourOrder ? 'Guardando orden...' : 'Arrastra ⠿ o usa ↑ ↓ para ordenar'}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'active', label: `Activos (${activeToursList.length})` },
                  { id: 'archived', label: `Archivados (${archivedToursList.length})` },
                  { id: 'all', label: `Todos (${tours.length})` },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTourListFilter(opt.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      tourListFilter === opt.id
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredToursForList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                {tourListFilter === 'active'
                  ? 'No hay tours activos en este momento.'
                  : tourListFilter === 'archived'
                  ? 'No tienes tours archivados. Cuando un viaje termine, usa el botón "Archivar" para ocultarlo sin borrar sus reservaciones.'
                  : 'Aún no hay tours registrados.'}
              </div>
            ) : (
              filteredToursForList.map((t, visibleIdx) => {
                const priceInfo = getTourDisplayPrices(t);
                const datesOfTour = tourDates.filter(
                  (d) => String(d.tour_id) === String(t.id)
                );
                const activeDatesCount = datesOfTour.filter(
                  (d) => d.is_active !== false
                ).length;
                const todayISO = getLocalTodayISO();
                const allDatesPassed =
                  datesOfTour.length > 0 &&
                  datesOfTour.every(
                    (d) =>
                      d.departure_date &&
                      String(d.departure_date).slice(0, 10) < todayISO
                  );
                const tourResCount = reservations.filter(
                  (r) => String(r.tour_id) === String(t.id)
                ).length;
                const hasLodging = tourHasLodging(t);
                const cardMedia = mediaList.find(
                  (m) => String(m.id) === String(t.card_media_id)
                );
                const thumbUrl = cardMedia?.file_url || t.image_url || '';
                const isArchived = t.is_active === false;
                const isDraggingThis = draggingTourId === String(t.id);
                const isDropTarget =
                  Boolean(draggingTourId) &&
                  dragOverTourId === String(t.id) &&
                  draggingTourId !== String(t.id);

                return (
                  <div
                    key={t.id}
                    ref={(el) => {
                      if (el) {
                        tourCardRefs.current[String(t.id)] = el;
                      } else {
                        delete tourCardRefs.current[String(t.id)];
                      }
                    }}
                    className={`space-y-2.5 rounded-xl border p-3.5 text-xs transition ${
                      isDropTarget
                        ? 'border-2 border-blue-500 bg-blue-50/70 shadow-md'
                        : isDraggingThis
                        ? 'border-2 border-indigo-400 bg-indigo-50/40 opacity-75 shadow-sm'
                        : String(tourForm.id) === String(t.id)
                        ? 'border-blue-500 bg-blue-50/30'
                        : isArchived
                        ? 'border-slate-200 bg-slate-50/80'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    {isDropTarget && (
                      <div className="rounded-lg bg-blue-600 px-2.5 py-1 text-center text-[10px] font-bold text-white">
                        Soltar aquí (posición #{visibleIdx + 1})
                      </div>
                    )}
                    <div className="flex items-start gap-2.5">
                      {filteredToursForList.length > 1 && (
                        <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                          <button
                            type="button"
                            onPointerDown={(e) => handleTourDragPointerDown(e, t.id, visibleIdx)}
                            onPointerMove={handleTourDragPointerMove}
                            onPointerUp={handleTourDragPointerEnd}
                            onPointerCancel={handleTourDragPointerEnd}
                            disabled={savingTourOrder}
                            title="Arrastra para cambiar el orden en el catálogo"
                            aria-label={`Arrastrar ${t.title} para reordenar`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-sm font-black text-slate-500 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-40"
                            style={{
                              touchAction: 'none',
                              cursor: isDraggingThis ? 'grabbing' : 'grab',
                              userSelect: 'none',
                              WebkitUserSelect: 'none',
                            }}
                          >
                            ⠿
                          </button>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={savingTourOrder || visibleIdx === 0}
                              onClick={() => commitTourReorder(visibleIdx, visibleIdx - 1)}
                              title="Subir una posición"
                              aria-label={`Subir ${t.title}`}
                              className="flex h-5 w-5 items-center justify-center rounded border border-slate-200 bg-white text-[10px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={
                                savingTourOrder ||
                                visibleIdx === filteredToursForList.length - 1
                              }
                              onClick={() => commitTourReorder(visibleIdx, visibleIdx + 1)}
                              title="Bajar una posición"
                              aria-label={`Bajar ${t.title}`}
                              className="flex h-5 w-5 items-center justify-center rounded border border-slate-200 bg-white text-[10px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            >
                              ↓
                            </button>
                          </div>
                        </div>
                      )}
                      {thumbUrl && (
                        <img
                          src={thumbUrl}
                          alt={t.title}
                          className={`h-14 w-16 shrink-0 rounded-lg border border-slate-200 object-cover ${
                            isArchived ? 'opacity-75 grayscale' : ''
                          }`}
                          style={{
                            objectPosition: focalToObjectPosition(
                              t.card_media_id ? mediaFocalPoints?.[String(t.card_media_id)] : 'center'
                            ),
                          }}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              isArchived
                                ? 'bg-slate-200 text-slate-700'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isArchived ? 'Archivado' : 'Activo'}
                          </span>
                          {!isArchived && allDatesPassed && (
                            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                              Fechas pasadas
                            </span>
                          )}
                          {t.transport_type && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                              {t.transport_type}
                            </span>
                          )}
                          {hasLodging && (
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                              Hospedaje{Number(t.hotel_stars) > 0 ? ` · ${formatHotelStars(t.hotel_stars)}` : ''}
                            </span>
                          )}
                          {priceInfo.isConcert && (
                            <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-800">
                              Concierto · Precio único
                            </span>
                          )}
                          {priceInfo.offers3Msi && (
                            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800">
                              3 MSI
                            </span>
                          )}
                          {priceInfo.hasMultiplePackages && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              {priceInfo.packages.length} paquetes
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm font-bold text-slate-900">{t.title}</p>
                        <p className="text-slate-600">
                          {priceInfo.isConcert
                            ? `Precio único: ${formatMXN(priceInfo.minCardPrice)}`
                            : priceInfo.hasMultiplePackages
                            ? `Tarjeta: ${formatMXN(priceInfo.minCardPrice)} – ${formatMXN(priceInfo.maxCardPrice)} · Efectivo desde ${formatMXN(priceInfo.minCashPrice)}`
                            : `Tarjeta: ${formatMXN(priceInfo.minCardPrice)} · Efectivo: ${formatMXN(priceInfo.minCashPrice)} · Cliente: ${formatMXN(priceInfo.minClientPrice)}`}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {activeDatesCount} fecha(s) activa(s) de {datesOfTour.length} ·{' '}
                          <strong>
                            {tourResCount} reserva{tourResCount === 1 ? '' : 's'}
                          </strong>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2">
                      <button
                        type="button"
                        onClick={() => openWaGroupModal(t.id)}
                        className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
                        title="Configurar enlace e invitar viajeros al grupo de WhatsApp"
                      >
                        💬 Grupo WA
                      </button>
                      <button
                        type="button"
                        onClick={() => openViewingTour(t.id)}
                        className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        Ver
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditTourClick(t)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggleTourActive(t)}
                        className={`rounded-lg px-2.5 py-1 font-semibold text-white transition disabled:opacity-50 ${
                          isArchived
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-amber-600 hover:bg-amber-700'
                        }`}
                        title={
                          isArchived
                            ? 'Volver a mostrar este tour en el catálogo y lista activa'
                            : 'Ocultar este tour del catálogo y de la lista activa sin borrar sus reservaciones'
                        }
                      >
                        {isArchived ? 'Reactivar' : 'Archivar'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteTour(t)}
                        className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        Eliminar
                      </button>
                    </div>
                  </div>
                );
              })
            )}

            {tourListFilter === 'active' && archivedToursList.length > 0 && (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                <span>
                  Hay <strong>{archivedToursList.length}</strong> tour(s) archivado(s) oculto(s).
                </span>
                <button
                  type="button"
                  onClick={() => setTourListFilter('archived')}
                  className="font-bold text-blue-700 underline hover:text-blue-900"
                >
                  Ver archivados
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Vista 5: Imágenes y Boleto */}
      {activeTab === 'media' && (
        <div className="space-y-6">
          {/* SECCIÓN 1: PLANTILLAS DE BOLETO / PASE DE ABORDAR */}
          <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <span className="inline-block rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800">
                  Sección 1 · Pase de abordar
                </span>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  Plantillas de Boleto y Vista Previa en Vivo
                </h3>
                <p className="text-xs text-slate-500">
                  Guarda varias plantillas (General, Conciertos, Playa, Navidad) y activa la que quieras usar hoy. Prueba cómo se ven los datos reales encima antes de activarla.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSetActiveTicketTemplate('none', 'Diseño base limpio')}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  activeTicketTemplateId === 'none'
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {activeTicketTemplateId === 'none'
                  ? '✓ Usando diseño base (sin fondo)'
                  : 'Usar diseño base sin fondo'}
              </button>
            </div>

            <div className="grid gap-5 lg:grid-cols-12">
              {/* Formulario para subir nueva plantilla de boleto */}
              <form
                onSubmit={handleUploadTicketTemplate}
                className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 lg:col-span-5"
              >
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                    Subir nueva plantilla de boleto
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Recomendado: diseño horizontal limpio (ej. 1200×600 px) con buena zona de contraste para que tanto jóvenes como adultos mayores lean fácil el folio y la hora.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Nombre de la plantilla
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. Boleto Conciertos / Boleto Playa 2026"
                    value={ticketUploadForm.title}
                    onChange={(e) =>
                      setTicketUploadForm((p) => ({ ...p, title: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Archivo de diseño (PNG o JPG)
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) =>
                      setTicketUploadForm((p) => ({
                        ...p,
                        file: e.target.files?.[0] || null,
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                  {ticketUploadForm.file && (
                    <p className="mt-1 text-[11px] font-medium text-blue-700">
                      Vista previa cargada a la derecha ({formatFileSize(ticketUploadForm.file.size)} · se optimizará automáticamente al subir).
                    </p>
                  )}
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={ticketUploadForm.activateOnUpload}
                    onChange={(e) =>
                      setTicketUploadForm((p) => ({
                        ...p,
                        activateOnUpload: e.target.checked,
                      }))
                    }
                  />
                  Activar inmediatamente como plantilla oficial al subir
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={busy || !ticketUploadForm.file}
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busy ? 'Subiendo...' : 'Subir plantilla de boleto'}
                  </button>
                  {ticketUploadForm.file && (
                    <button
                      type="button"
                      onClick={() => {
                        setTicketUploadForm({ title: '', file: null, activateOnUpload: true });
                        setPreviewTemplateTarget('active');
                      }}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
              </form>

              {/* Vista previa en vivo del boleto real */}
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                      Vista previa en vivo del boleto real
                    </p>
                    <p className="text-[11px] font-semibold text-indigo-800">
                      {previewTemplateInfo.label}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {tours.length > 0 && (
                      <select
                        value={previewSampleTourId || tours[0]?.id || ''}
                        onChange={(e) => setPreviewSampleTourId(e.target.value)}
                        className="max-w-[200px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                        title="Elige un tour para simular los textos del boleto"
                      >
                        {tours.map((t) => (
                          <option key={t.id} value={t.id}>
                            Simular: {t.title}
                          </option>
                        ))}
                      </select>
                    )}
                    {liveTicketPreviewUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadImageReliable(
                            liveTicketPreviewUrl,
                            'Boleto-Prueba-Tours-Tehuacan.png',
                            { shareTitle: 'Boleto de prueba · Tours Tehuacán' }
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        style={{ cursor: 'pointer' }}
                      >
                        Descargar prueba (PNG)
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'apartado', label: 'Pase: Apartado (QR)' },
                    { id: 'liquidado', label: 'Pase: Liquidado (QR)' },
                    { id: 'story', label: 'Historia / Estado (9:16)' },
                  ].map((modeOpt) => (
                    <button
                      key={modeOpt.id}
                      type="button"
                      onClick={() => setPreviewTicketMode(modeOpt.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                        previewTicketMode === modeOpt.id
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {modeOpt.label}
                    </button>
                  ))}
                </div>

                <div className="flex min-h-[220px] items-center justify-center rounded-xl border border-slate-200 bg-white p-3">
                  {generatingTicketPreview ? (
                    <p className="text-xs font-semibold text-slate-500">
                      Generando vista previa...
                    </p>
                  ) : liveTicketPreviewUrl ? (
                    <img
                      src={liveTicketPreviewUrl}
                      alt="Vista previa de boleto"
                      className="max-h-[420px] w-auto max-w-full rounded-xl border border-slate-200 shadow-md"
                    />
                  ) : (
                    <p className="text-xs text-slate-500">
                      No se pudo generar la vista previa con esta imagen.
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Lista de plantillas de boleto guardadas */}
            <div className="space-y-2.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Plantillas guardadas ({ticketTemplates.length})
              </h4>

              {ticketTemplates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-500">
                  Aún no has subido plantillas personalizadas. Mientras tanto, tus clientes reciben el diseño base limpio que ves arriba.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {ticketTemplates.map((m) => {
                    const isActiveTpl =
                      effectiveActiveTicketTemplate &&
                      String(effectiveActiveTicketTemplate.id) === String(m.id);
                    const isPreviewing = String(previewTemplateTarget) === String(m.id);
                    return (
                      <div
                        key={m.id}
                        className={`space-y-2.5 rounded-xl border-2 p-3 text-xs transition ${
                          isActiveTpl
                            ? 'border-emerald-500 bg-emerald-50/30 shadow-sm'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        {m.file_url && (
                          <img
                            src={m.file_url}
                            alt={m.title || 'Plantilla de boleto'}
                            className="h-32 w-full rounded-lg border border-slate-200 bg-slate-50 object-contain"
                          />
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <p className="font-bold text-slate-900">{m.title || 'Sin título'}</p>
                          {isActiveTpl ? (
                            <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold text-white">
                              ✓ Activa ahora
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              Guardada
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {!isActiveTpl && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSetActiveTicketTemplate(m.id, m.title)}
                              className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              Usar como activa
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewTemplateTarget(m.id)}
                            className={`rounded-lg border px-2.5 py-1 font-semibold transition ${
                              isPreviewing
                                ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            Probar en boleto
                          </button>
                          {m.file_url && (
                            <button
                              type="button"
                              onClick={() => {
                                openPreviewModal({
                                  url: m.file_url,
                                  title: `Plantilla de boleto · ${m.title || 'Sin título'}`,
                                });
                              }}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Ver
                            </button>
                          )}
                        </div>

                        <div className="flex gap-1.5 border-t border-slate-100 pt-2">
                          <input
                            type="text"
                            placeholder="Nuevo nombre"
                            value={renameMap[m.id] ?? ''}
                            onChange={(e) =>
                              setRenameMap((prev) => ({ ...prev, [m.id]: e.target.value }))
                            }
                            className="w-full rounded-lg border border-slate-300 px-2 py-1"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRenameMedia(m.id)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1 font-semibold hover:bg-slate-50"
                          >
                            Renombrar
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteMedia(m)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* SECCIÓN 2: GALERÍA DE FOTOS PARA TARJETAS DE VIAJE */}
          <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="border-b border-slate-100 pb-4">
              <span className="inline-block rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
                Sección 2 · Catálogo de viajes
              </span>
              <h3 className="mt-1 text-lg font-bold text-slate-900">
                Galería de Fotos para Tours
              </h3>
              <p className="text-xs text-slate-500">
                Las fotos se comprimen automáticamente al subir para cargar rápido en celulares. Te recomendamos subir fotografías limpias del destino sin letra pequeña y <strong>arrastrar directamente sobre la imagen</strong> para acomodar el encuadre con exactitud.
              </p>
            </div>

            {/* Formulario para subir foto de tour + vista previa arrastrable */}
            <form
              onSubmit={handleUploadTourCardImage}
              className="grid gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 lg:grid-cols-12"
            >
              <div className="flex flex-col justify-between space-y-3 lg:col-span-7">
                <div className="space-y-3">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                    Subir nueva foto de viaje
                  </p>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Título de la foto
                      </label>
                      <input
                        type="text"
                        placeholder="Ej. Veracruz Playa Chachalacas"
                        value={cardUploadForm.title}
                        onChange={(e) =>
                          setCardUploadForm((p) => ({ ...p, title: e.target.value }))
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Archivo de imagen (compresión automática)
                      </label>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) =>
                          setCardUploadForm((p) => ({
                            ...p,
                            file: e.target.files?.[0] || null,
                            focalPoint: { x: 50, y: 50 },
                          }))
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-slate-500">
                    {cardUploadLocalUrl
                      ? 'Arrastra la foto en la vista previa de la derecha hasta dejarla exactamente donde la quieres.'
                      : 'Al elegir una foto podrás arrastrarla en la previsualización para ajustar su encuadre.'}
                  </p>

                  <button
                    type="submit"
                    disabled={busy || !cardUploadForm.file}
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busy ? 'Optimizando y subiendo...' : 'Subir foto a galería'}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 lg:col-span-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Vista previa del recorte en tarjeta
                  </p>
                  {cardUploadLocalUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setCardUploadForm((p) => ({ ...p, focalPoint: { x: 50, y: 50 } }))
                      }
                      className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Centrar
                    </button>
                  )}
                </div>
                {cardUploadLocalUrl ? (
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                    <DraggableCropPreview
                      src={cardUploadLocalUrl}
                      alt="Vista previa de tarjeta"
                      focal={cardUploadForm.focalPoint}
                      heightClass="h-44"
                      onChange={(nextFocal) =>
                        setCardUploadForm((p) => ({ ...p, focalPoint: nextFocal }))
                      }
                    />
                    <div className="flex items-center justify-between px-3 py-1.5 text-[11px] text-slate-600">
                      <span className="truncate font-semibold">
                        {cardUploadForm.title.trim() || cardUploadForm.file?.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px]">
                        {formatFileSize(cardUploadForm.file?.size)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex h-44 items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-400">
                    Selecciona una foto para arrastrarla y acomodar exactamente cómo se verá en la tarjeta del viaje.
                  </div>
                )}
              </div>
            </form>

            {/* Cuadrícula de fotos guardadas */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Fotos en galería ({tourCardImages.length})
                </h4>
                {tourCardImages.length > 0 && (
                  <span className="text-[11px] text-slate-500">
                    Arrastra directamente cualquier foto para ajustar su encuadre (se guarda al soltar).
                  </span>
                )}
              </div>

              {tourCardImages.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-500">
                  Aún no hay fotos cargadas para tarjetas de viaje.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {tourCardImages.map((m) => {
                    const idKey = String(m.id);
                    const savedFocal = normalizeFocalPoint(mediaFocalPoints?.[idKey]);
                    const currentFocal = draftFocalMap[idKey] || savedFocal;
                    const usedBy = toursUsingMediaById[idKey] || [];
                    const isCentered = currentFocal.x === 50 && currentFocal.y === 50;
                    return (
                      <div
                        key={m.id}
                        className="flex flex-col space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-sm"
                      >
                        {m.file_url && (
                          <div className="overflow-hidden rounded-lg border border-slate-200">
                            <DraggableCropPreview
                              src={m.file_url}
                              alt={m.title || 'Foto de viaje'}
                              focal={currentFocal}
                              heightClass="h-44"
                              onChange={(nextFocal) =>
                                setDraftFocalMap((prev) => ({ ...prev, [idKey]: nextFocal }))
                              }
                              onCommit={(finalFocal) =>
                                handleSetMediaFocalPoint(m.id, finalFocal)
                              }
                            >
                              <button
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openPreviewModal({
                                    url: m.file_url,
                                    title: `Foto · ${m.title || 'Sin título'}`,
                                  });
                                }}
                                className="rounded-lg bg-slate-900/75 px-2 py-1 text-[10px] font-semibold text-white hover:bg-slate-900"
                                style={{ position: 'absolute', right: '8px', bottom: '8px', cursor: 'pointer' }}
                              >
                                Ver completa
                              </button>
                            </DraggableCropPreview>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <p className="font-bold text-slate-900">{m.title || 'Sin título'}</p>
                          {usedBy.length > 0 ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              En uso ({usedBy.length})
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                              Sin asignar
                            </span>
                          )}
                        </div>

                        {usedBy.length > 0 && (
                          <p className="rounded-lg bg-emerald-50/70 px-2.5 py-1 text-[11px] text-emerald-900">
                            <strong>Usada en:</strong> {usedBy.map((t) => t.title).join(', ')}
                          </p>
                        )}

                        {/* Estado actual del encuadre arrastrable + botón rápido para centrar */}
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                          <span className="text-[11px] text-slate-600">
                            Posición:{' '}
                            <strong className="font-mono text-slate-800">
                              {currentFocal.x}% · {currentFocal.y}%
                            </strong>
                          </span>
                          <button
                            type="button"
                            disabled={isCentered}
                            onClick={() => handleSetMediaFocalPoint(m.id, { x: 50, y: 50 })}
                            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                          >
                            Centrar
                          </button>
                        </div>

                        <div className="mt-auto flex gap-1.5 border-t border-slate-100 pt-2">
                          <input
                            type="text"
                            placeholder="Nuevo nombre"
                            value={renameMap[m.id] ?? ''}
                            onChange={(e) =>
                              setRenameMap((prev) => ({ ...prev, [m.id]: e.target.value }))
                            }
                            className="w-full rounded-lg border border-slate-300 px-2 py-1"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRenameMedia(m.id)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1 font-semibold hover:bg-slate-50"
                          >
                            Renombrar
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteMedia(m)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Vista 6: Códigos de Viajero */}
      {activeTab === 'promos' && (
        <div
          style={
            isMobile
              ? { display: 'flex', flexDirection: 'column', gap: '20px' }
              : {
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 7fr)',
                  gap: '20px',
                  alignItems: 'start',
                }
          }
        >
          {/* Formulario crear / editar código */}
          <form
            onSubmit={handlePromoSubmit}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {promoForm.id ? 'Editar código de viajero' : 'Crear código de viajero'}
                </h3>
                <p className="text-xs text-slate-500">
                  Configura beneficio, vigencia, límite de lugares o restricción por viaje.
                </p>
              </div>
              {promoForm.id && (
                <button
                  type="button"
                  onClick={() => setPromoForm(createEmptyPromoForm())}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  + Nuevo
                </button>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Código (sin espacios) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. CLIENTE26, NAVIDAD, PROMO100"
                  value={promoForm.code}
                  onChange={(e) =>
                    setPromoForm((p) => ({
                      ...p,
                      code: e.target.value.toUpperCase().replace(/\s+/g, ''),
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm font-bold uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Descripción o nota interna (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Viajeros frecuentes / Promo Facebook diciembre"
                  value={promoForm.description}
                  onChange={(e) =>
                    setPromoForm((p) => ({ ...p, description: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Tipo de beneficio
                </label>
                <select
                  value={promoForm.benefit_type}
                  onChange={(e) =>
                    setPromoForm((p) => ({ ...p, benefit_type: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {PROMO_BENEFIT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {(promoForm.benefit_type === 'fixed_discount' ||
                promoForm.benefit_type === 'client_plus_discount') && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                  <label className="block text-xs font-bold text-emerald-950">
                    Descuento fijo por asiento ($) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    placeholder="Ej. 100"
                    value={promoForm.discount_amount}
                    onChange={(e) =>
                      setPromoForm((p) => ({ ...p, discount_amount: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-emerald-300 bg-white px-3 py-2 text-sm font-bold"
                  />
                  <p className="mt-1 text-[11px] text-emerald-800">
                    Se descontará automáticamente por cada asiento pagado (adulto o niño con asiento).
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Válido para viaje
                </label>
                <select
                  value={promoForm.tour_id}
                  onChange={(e) =>
                    setPromoForm((p) => ({ ...p, tour_id: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Todos los viajes disponibles</option>
                  {activeToursList.length > 0 && (
                    <optgroup label="Tours activos">
                      {activeToursList.map((t) => (
                        <option key={t.id} value={t.id}>
                          Solo: {t.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {archivedToursList.length > 0 && (
                    <optgroup label="Tours archivados / ocultos">
                      {archivedToursList.map((t) => (
                        <option key={t.id} value={t.id}>
                          Solo: {t.title} (Archivado)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Fecha límite (opcional)
                  </label>
                  <input
                    type="date"
                    value={promoForm.expires_at}
                    onChange={(e) =>
                      setPromoForm((p) => ({ ...p, expires_at: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                  <p className="mt-0.5 text-[10px] text-slate-500">
                    Déjalo vacío si no vence.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Límite de lugares (opcional)
                  </label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Sin límite"
                    value={promoForm.max_uses}
                    onChange={(e) =>
                      setPromoForm((p) => ({ ...p, max_uses: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                  <p className="mt-0.5 text-[10px] text-slate-500">
                    Ej. 10 para los primeros 10 asientos.
                  </p>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={promoForm.is_active !== false}
                  onChange={(e) =>
                    setPromoForm((p) => ({ ...p, is_active: e.target.checked }))
                  }
                />
                Código activo inmediatamente
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {busy
                  ? 'Guardando...'
                  : promoForm.id
                  ? 'Actualizar código'
                  : 'Guardar código'}
              </button>
              {promoForm.id && (
                <button
                  type="button"
                  onClick={() => setPromoForm(createEmptyPromoForm())}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
              )}
            </div>
          </form>

          {/* Listado de códigos con estadísticas, pausa y enlace mágico */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Códigos registrados ({promoCodes.length})
                </h4>
                <p className="text-[11px] text-slate-500">
                  Usa <strong>Copiar enlace mágico</strong> para enviarlo por WhatsApp: al abrirlo, el código se aplica solo sin que el cliente tenga que escribirlo.
                </p>
              </div>
            </div>

            {promoCodes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-xs text-slate-500">
                Aún no tienes códigos registrados en la base de datos. Crea tu primer código a la izquierda.
              </div>
            ) : (
              <div className="space-y-3">
                {promoCodes.map((rawPc) => {
                  const pc = normalizePromoCode(rawPc);
                  if (!pc) return null;
                  const info = getPromoCodeStatus(pc, reservations);
                  const restrictedTour = pc.tour_id
                    ? tours.find((t) => String(t.id) === String(pc.tour_id))
                    : null;
                  const magicUrl = buildPromoMagicLink(pc);

                  const statusStyles = {
                    active: 'bg-emerald-100 text-emerald-800',
                    paused: 'bg-slate-200 text-slate-700',
                    expired: 'bg-amber-100 text-amber-800',
                    exhausted: 'bg-rose-100 text-rose-800',
                  };

                  return (
                    <div
                      key={pc.id || pc.code}
                      className={`space-y-2.5 rounded-xl border p-4 text-xs transition ${
                        String(promoForm.id) === String(pc.id)
                          ? 'border-blue-500 bg-blue-50/30'
                          : info.status === 'active'
                          ? 'border-slate-200 bg-white'
                          : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-slate-900 px-2.5 py-0.5 font-mono text-sm font-extrabold text-white">
                              {pc.code}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                statusStyles[info.status] || statusStyles.paused
                              }`}
                            >
                              {info.label}
                            </span>
                            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-bold text-blue-900">
                              {formatPromoBenefitLabel(pc)}
                            </span>
                          </div>
                          {pc.description && (
                            <p className="mt-1 text-slate-600">{pc.description}</p>
                          )}
                        </div>

                        <div className="text-right">
                          <p className="font-bold text-slate-900">
                            {info.stats.reservationCount} reserva{info.stats.reservationCount === 1 ? '' : 's'} ·{' '}
                            {info.stats.seatCount} lugar{info.stats.seatCount === 1 ? '' : 'es'}
                          </p>
                          {pc.max_uses !== null && (
                            <p className="text-[11px] font-semibold text-indigo-800">
                              Cupo promo: {info.stats.seatCount} / {pc.max_uses} (quedan {info.remainingSeats})
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                        <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-medium">
                          Viaje:{' '}
                          <strong>
                            {restrictedTour
                              ? restrictedTour.title
                              : pc.tour_id
                              ? 'Tour eliminado'
                              : 'Todos los viajes'}
                          </strong>
                        </span>
                        <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-medium">
                          Vigencia:{' '}
                          <strong>{pc.expires_at ? `Hasta ${formatDateDMY(pc.expires_at)}` : 'Sin vencimiento'}</strong>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              copyQuickText(pc.code, `promo-code-${pc.id}`, 'Código')
                            }
                            className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                            style={{
                              cursor: 'pointer',
                              backgroundColor:
                                copiedKey === `promo-code-${pc.id}` ? '#059669' : '#f8fafc',
                              borderColor:
                                copiedKey === `promo-code-${pc.id}` ? '#059669' : '#cbd5e1',
                              color:
                                copiedKey === `promo-code-${pc.id}` ? '#ffffff' : '#334155',
                            }}
                          >
                            {copiedKey === `promo-code-${pc.id}` ? '✓ Código copiado' : 'Copiar código'}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              copyQuickText(magicUrl, `promo-link-${pc.id}`, 'Enlace mágico')
                            }
                            className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                            style={{
                              cursor: 'pointer',
                              backgroundColor:
                                copiedKey === `promo-link-${pc.id}` ? '#059669' : '#eff6ff',
                              borderColor:
                                copiedKey === `promo-link-${pc.id}` ? '#059669' : '#93c5fd',
                              color:
                                copiedKey === `promo-link-${pc.id}` ? '#ffffff' : '#1d4ed8',
                            }}
                            title={magicUrl}
                          >
                            {copiedKey === `promo-link-${pc.id}`
                              ? '✓ Enlace copiado'
                              : 'Copiar enlace mágico'}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleTogglePromoActive(pc)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white transition disabled:opacity-50 ${
                              pc.is_active === false
                                ? 'bg-emerald-600 hover:bg-emerald-700'
                                : 'bg-amber-600 hover:bg-amber-700'
                            }`}
                          >
                            {pc.is_active === false ? 'Activar' : 'Pausar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditPromoClick(pc)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeletePromo(pc)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Vista: Modo Abordaje (Escáner QR, notas de asientos y cobro rápido al abordar) */}
      {activeTab === 'boarding' && (
        <div className="space-y-4">
          {/* Selector de viaje/fecha + botón de cámara + búsqueda rápida por folio */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  📷 Modo Abordaje en Puerta
                </h3>
                <p className="text-xs text-slate-500">
                  Escanea los códigos QR de los pases para ver asientos anotados, registrar abonos al instante (sin esperar a Gmail) y pasar lista.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setBoardingSubView('checkin')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                      boardingSubView === 'checkin'
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    📷 Abordaje QR
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBoardingScannerOpen(false);
                      setBoardingSubView('seats');
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                      boardingSubView === 'seats'
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-indigo-900 hover:bg-white'
                    }`}
                  >
                    🪑 Asignar asientos ({seatAssignmentMeta.totalSeatsAssigned}/{seatAssignmentMeta.totalSeatsNeeded})
                  </button>
                </div>

                {boardingSubView === 'checkin' && (
                  <button
                    type="button"
                    onClick={() => {
                      setBoardingScanAlert(null);
                      setBoardingLocalFeedback('');
                      if (boardingScannerOpen) {
                        setBoardingScannerOpen(false);
                      } else {
                        setBoardingActiveResId(null);
                        setBoardingScannerOpen(true);
                      }
                    }}
                    className={`rounded-xl px-4 py-2.5 text-xs font-extrabold shadow-sm transition ${
                      boardingScannerOpen
                        ? 'bg-slate-900 text-white hover:bg-slate-800'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}
                  >
                    {boardingScannerOpen ? '✕ Cerrar escáner' : '📷 Abrir cámara QR'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Viaje a abordar
                </label>
                <select
                  value={boardingTourId}
                  onChange={(e) => {
                    const nextTid = e.target.value;
                    setBoardingTourId(nextTid);
                    const nextDates = tourDates
                      .filter((d) => String(d.tour_id) === String(nextTid))
                      .sort((a, b) =>
                        String(a.departure_date || '').localeCompare(String(b.departure_date || ''))
                      );
                    const todayISO = getLocalTodayISO();
                    const pick =
                      nextDates.find(
                        (d) =>
                          d.is_active !== false &&
                          String(d.departure_date || '').slice(0, 10) >= todayISO
                      ) ||
                      nextDates[0] ||
                      null;
                    setBoardingDateId(pick ? String(pick.id) : 'ALL');
                    setBoardingActiveResId(null);
                    setBoardingScanAlert(null);
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                >
                  <option value="">Selecciona un viaje...</option>
                  {activeToursList.length > 0 && (
                    <optgroup label="Tours activos">
                      {activeToursList.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {archivedToursList.length > 0 && (
                    <optgroup label="Tours archivados">
                      {archivedToursList.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} (Archivado)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Fecha de salida
                </label>
                <select
                  value={boardingDateId}
                  onChange={(e) => {
                    setBoardingDateId(e.target.value);
                    setBoardingActiveResId(null);
                    setBoardingScanAlert(null);
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                >
                  <option value="ALL">Todas las fechas del tour</option>
                  {boardingDatesForTour.map((d) => (
                    <option key={d.id} value={d.id}>
                      {formatDateDMY(d.departure_date)}
                      {d.departure_time ? ` · ${d.departure_time}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {boardingSubView === 'checkin' && (
              <>
                {/* Escáner de cámara QR integrado */}
                <BoardingQrScanner
                  active={boardingScannerOpen}
                  paused={Boolean(boardingActiveRes)}
                  onDetect={handleBoardingQrDetected}
                  onClose={() => setBoardingScannerOpen(false)}
                />

                {/* Buscador manual rápido de folio (respaldo si alguien no trae QR) */}
                <form onSubmit={handleBoardingManualLookup} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={boardingManualInput}
                    onChange={(e) => setBoardingManualInput(e.target.value)}
                    placeholder="Escribir folio (ej. TT-2026-...) o nombre y presionar Buscar..."
                    className="min-w-[200px] flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold"
                  />
                  <button
                    type="submit"
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-blue-700"
                  >
                    Buscar pase
                  </button>
                </form>

                {boardingScanAlert && (
                  <div
                    className={`rounded-xl border-2 px-4 py-3 text-xs font-extrabold ${
                      boardingScanAlert.type === 'error'
                        ? 'border-rose-400 bg-rose-50 text-rose-900'
                        : 'border-amber-400 bg-amber-50 text-amber-950'
                    }`}
                  >
                    {boardingScanAlert.message}
                  </div>
                )}
              </>
            )}
          </div>

          {/* ================================================================ */}
          {/* SUB-VISTA B: ASIGNACIÓN RÁPIDA DE ASIENTOS (MÁS ANTIGUA -> RECIENTE) */}
          {/* ================================================================ */}
          {boardingSubView === 'seats' && (
            <div className="space-y-4">
              {/* Barra de progreso y guardado masivo */}
              <div className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-black text-indigo-950">
                      🪑 Asignación rápida de asientos (orden de reservación: más antigua primero)
                    </h4>
                    <p className="mt-0.5 text-xs text-indigo-900">
                      Soporta varios autobuses, rangos y letras: escribe por ejemplo{' '}
                      <strong className="font-mono">A1: 23-25</strong>,{' '}
                      <strong className="font-mono">A2: 10, 15 y 11</strong> o{' '}
                      <strong className="font-mono">12-14</strong> y presiona <strong>Enter</strong> para guardar y pasar al siguiente.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {seatAssignmentMeta.dirtyResIds.length > 0 && (
                      <button
                        type="button"
                        disabled={savingAllSeats}
                        onClick={handleSaveAllPendingSeatDrafts}
                        className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {savingAllSeats
                          ? 'Guardando...'
                          : `💾 Guardar todos los cambios (${seatAssignmentMeta.dirtyResIds.length})`}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowSeatMapOverview((v) => !v)}
                      className="rounded-xl border border-indigo-300 bg-white px-3 py-2 text-xs font-bold text-indigo-900 hover:bg-indigo-50"
                    >
                      {showSeatMapOverview ? 'Ocultar mapa ocupado' : 'Ver asientos ocupados'}
                    </button>
                  </div>
                </div>

                {/* Contadores rápidos */}
                <div className="grid gap-2.5 sm:grid-cols-3 text-xs">
                  <div className="rounded-xl border border-indigo-200 bg-white px-3.5 py-2.5">
                    <span className="text-[10px] font-bold uppercase text-slate-500">Asientos asignados</span>
                    <p className="text-lg font-black text-indigo-900">
                      {seatAssignmentMeta.totalSeatsAssigned}{' '}
                      <span className="text-xs font-bold text-slate-500">
                        / {seatAssignmentMeta.totalSeatsNeeded} lugares
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5">
                    <span className="text-[10px] font-bold uppercase text-emerald-700">Reservaciones completas</span>
                    <p className="text-lg font-black text-emerald-800">
                      {seatAssignmentMeta.completeResCount}{' '}
                      <span className="text-xs font-bold text-slate-500">
                        de {boardingTripReservations.length}
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-white px-3.5 py-2.5">
                    <span className="text-[10px] font-bold uppercase text-amber-800">Pendientes / con alerta</span>
                    <p className="text-lg font-black text-amber-900">
                      {seatAssignmentMeta.unassignedResCount} sin asignar
                      {seatAssignmentMeta.issueResCount > 0 ? (
                        <span className="ml-1.5 text-rose-700">
                          · {seatAssignmentMeta.issueResCount} alerta(s)
                        </span>
                      ) : null}
                    </p>
                  </div>
                </div>

                {/* Mapa compacto de asientos ya ocupados por autobús */}
                {showSeatMapOverview && seatAssignmentMeta.busGroups.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-indigo-200 bg-white p-3.5 text-xs">
                    <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-600">
                      Asientos ya ocupados en esta salida (por autobús)
                    </p>
                    {seatAssignmentMeta.busGroups.map((grp) => (
                      <div key={grp.busLabel} className="space-y-1">
                        <p className="text-[11px] font-black text-indigo-900">
                          🚌 {grp.busLabel} ({grp.items.length} asignado{grp.items.length === 1 ? '' : 's'}):
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {grp.items.map((it) => (
                            <span
                              key={it.seatKey}
                              title={it.owners.map((o) => `${o.holder} (${o.folio})`).join(' · ')}
                              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                                it.duplicate
                                  ? 'border border-rose-400 bg-rose-100 text-rose-900'
                                  : 'border border-indigo-200 bg-indigo-50 text-indigo-900'
                              }`}
                            >
                              {it.duplicate ? '⚠️ ' : ''}
                              {it.val}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {seatAssignFeedback && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-900">
                    {seatAssignFeedback}
                  </div>
                )}
              </div>

              {/* Filtros y lista de filas editables */}
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: 'ALL', label: `Todos (${boardingTripReservations.length})` },
                      { id: 'UNASSIGNED', label: `Sin asignar (${seatAssignmentMeta.unassignedResCount})` },
                      { id: 'ISSUES', label: `Alertas (${seatAssignmentMeta.issueResCount})` },
                      { id: 'NOTES', label: `💬 Con nota (${seatAssignmentMeta.withClientNoteCount})` },
                      { id: 'DONE', label: `✓ Listos (${seatAssignmentMeta.completeResCount})` },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSeatAssignFilter(opt.id)}
                        className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                          seatAssignFilter === opt.id
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={seatAssignQuery}
                    onChange={(e) => setSeatAssignQuery(e.target.value)}
                    placeholder="Buscar por titular, folio, nota o asiento..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs sm:w-64"
                  />
                </div>

                {filteredSeatAssignList.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
                    No hay reservaciones para este filtro.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {filteredSeatAssignList.map((r, rowIdx) => {
                      const idKey = String(r.id);
                      const orderNum =
                        boardingTripReservations.findIndex((x) => String(x.id) === idKey) + 1;
                      const savedSeats = r.assignedSeatsList || [];
                      const hasDraft = Object.prototype.hasOwnProperty.call(seatAssignDrafts, idKey);
                      const inputValue = hasDraft
                        ? seatAssignDrafts[idKey]
                        : formatAssignedSeatsDisplay(savedSeats, { forInput: true });
                      const parsedNow = seatAssignmentMeta.effectiveSeatsByResId[idKey] || [];
                      const conflicts = seatAssignmentMeta.conflictsByResId[idKey] || [];
                      const isDirty =
                        hasDraft && JSON.stringify(parsedNow) !== JSON.stringify(savedSeats);
                      const needed = Number(r.totalSeats) || 0;
                      const countMatches = parsedNow.length === needed;
                      const isSavingThis = String(savingSeatResId) === idKey;

                      return (
                        <div
                          key={r.id}
                          className={`space-y-2.5 rounded-xl border p-3.5 text-xs transition ${
                            conflicts.length > 0
                              ? 'border-rose-400 bg-rose-50/50'
                              : isDirty
                              ? 'border-blue-400 bg-blue-50/30'
                              : parsedNow.length > 0 && countMatches
                              ? 'border-emerald-200 bg-emerald-50/30'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-md bg-indigo-100 px-2 py-0.5 font-mono text-[11px] font-black text-indigo-900">
                                  #{orderNum}
                                </span>
                                <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                                  {r.folio || 'SIN FOLIO'}
                                </span>
                                <span className="text-sm font-black text-slate-900">
                                  {r.holder_name || 'Sin nombre'}
                                </span>
                                <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                                  {needed} asiento{needed === 1 ? '' : 's'}
                                  {Number(r.lap_infants) > 0 ? ` (+${r.lap_infants} p.)` : ''}
                                </span>
                                {r.remaining > 0 ? (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                    Debe {formatMXN(r.remaining)}
                                  </span>
                                ) : (
                                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                    ✓ Liquidada
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500">
                                🗓️ Reservada: {formatDateTimeMX(r.created_at || r.contract_accepted_at) || '—'}
                                {r.attendeesText ? ` · Viajeros: ${r.attendeesText}` : ''}
                              </p>
                              {String(r.client_notes || '').trim() && (
                                <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-950">
                                  💬 Solicitud cliente: {r.client_notes}
                                </p>
                              )}
                              {String(r.agency_notes || '').trim() && (
                                <p className="text-[11px] font-semibold text-slate-600">
                                  📝 Nota agencia: {r.agency_notes}
                                </p>
                              )}
                            </div>

                            {/* Campo de captura rápida + Guardar */}
                            <div className="w-full space-y-1.5 sm:w-80">
                              <div className="flex items-center gap-1.5">
                                <input
                                  ref={(el) => {
                                    if (el) seatInputRefs.current[idKey] = el;
                                    else delete seatInputRefs.current[idKey];
                                  }}
                                  type="text"
                                  value={inputValue}
                                  onChange={(e) =>
                                    setSeatAssignDrafts((prev) => ({
                                      ...prev,
                                      [idKey]: e.target.value,
                                    }))
                                  }
                                  onKeyDown={async (e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      await saveAssignedSeatsForReservation(r, inputValue);
                                      const nextRow = filteredSeatAssignList[rowIdx + 1];
                                      if (nextRow) {
                                        const nextEl = seatInputRefs.current[String(nextRow.id)];
                                        if (nextEl) {
                                          nextEl.focus();
                                          nextEl.select?.();
                                        }
                                      }
                                    }
                                  }}
                                  placeholder="Ej. A1: 23-25 ó A2: 10, 15 y 11"
                                  className="min-w-0 flex-1 rounded-xl border border-indigo-300 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-900 focus:border-indigo-600 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={isSavingThis || (!isDirty && parsedNow.length === savedSeats.length)}
                                  onClick={() => saveAssignedSeatsForReservation(r, inputValue)}
                                  className={`shrink-0 rounded-xl px-3 py-2 text-xs font-extrabold transition disabled:opacity-45 ${
                                    isDirty
                                      ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                                      : 'border border-slate-300 bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {isSavingThis ? '...' : isDirty ? 'Guardar' : '✓'}
                                </button>
                              </div>

                              {/* Retroalimentación instantánea de conteo y duplicados */}
                              <div className="flex flex-wrap items-center gap-1">
                                {parsedNow.length > 0 && (
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                      conflicts.length > 0
                                        ? 'bg-rose-100 text-rose-800'
                                        : countMatches
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-900'
                                    }`}
                                  >
                                    {countMatches
                                      ? `✓ ${parsedNow.length}/${needed}`
                                      : `⚠️ ${parsedNow.length} de ${needed} asientos`}
                                  </span>
                                )}
                                {parsedNow.map((sk) => {
                                  const isDup = conflicts.some((c) => c.seat === sk);
                                  return (
                                    <span
                                      key={sk}
                                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                        isDup
                                          ? 'bg-rose-600 text-white'
                                          : 'bg-indigo-100 text-indigo-900'
                                      }`}
                                    >
                                      {sk}
                                    </span>
                                  );
                                })}
                              </div>

                              {conflicts.length > 0 && (
                                <div className="rounded-lg border border-rose-300 bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-900">
                                  ⚠️ Repetido:{' '}
                                  {conflicts
                                    .map(
                                      (c) =>
                                        `${c.seat} (ya en ${c.others
                                          .map((o) => `${o.holder} ${o.folio}`)
                                          .join(', ')})`
                                    )
                                    .join(' · ')}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {seatAssignmentMeta.dirtyResIds.length > 0 && (
                  <div className="flex justify-end border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={savingAllSeats}
                      onClick={handleSaveAllPendingSeatDrafts}
                      className="rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {savingAllSeats
                        ? 'Guardando todos...'
                        : `💾 Guardar todos los cambios (${seatAssignmentMeta.dirtyResIds.length})`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-VISTA A: ESCÁNER QR Y PASE DE LISTA EN PUERTA                */}
          {/* ================================================================ */}
          {boardingSubView === 'checkin' && (
            <>
          {/* Ficha instantánea del pasajero escaneado o seleccionado */}
          {boardingActiveRes && (() => {
            const bRes = boardingActiveRes;
            const bBoardedAt = getEffectiveBoardedAt(bRes);
            const bInTrip = boardingTripReservations.some((x) => String(x.id) === String(bRes.id));
            const bStatusNorm = normalizeStatus(bRes.status);
            const bCancelled =
              bStatusNorm === 'cancelada' || bStatusNorm === 'cancelled' || bStatusNorm === 'rechazada';
            const bRemaining = bRes.remaining;
            const bAdults = bRes.adult_seats ?? bRes.totalSeats;
            const bChildren = bRes.child_seats ?? 0;
            const bInfants = bRes.lap_infants ?? 0;
            const bAttendees = Array.isArray(bRes.attendee_names)
              ? bRes.attendee_names.filter(Boolean)
              : String(bRes.attendee_names || '')
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
            const bBannerStyle = bCancelled || (!bInTrip && boardingTourId)
              ? 'border-rose-500 bg-rose-600 text-white'
              : bRemaining > 0
              ? 'border-amber-500 bg-amber-500 text-slate-950'
              : 'border-emerald-600 bg-emerald-600 text-white';

            return (
              <div className="overflow-hidden rounded-2xl border-2 border-slate-900 bg-white shadow-xl">
                {/* Semáforo superior */}
                <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${bBannerStyle}`}>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-black">
                    <span className="rounded bg-black/20 px-2 py-0.5 font-mono">
                      {bRes.folio || 'SIN FOLIO'}
                    </span>
                    <span>
                      {bCancelled
                        ? '❌ CANCELADA'
                        : !bInTrip && boardingTourId
                        ? '⚠️ OTRO VIAJE / FECHA'
                        : bRemaining > 0
                        ? `⚠️ SALDO PENDIENTE: ${formatMXN(bRemaining)}`
                        : '✓ LIQUIDADA · LISTO PARA ABORDAR'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {bBoardedAt && (
                      <span className="rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-black text-emerald-800">
                        ✓ ABORDADO
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setBoardingActiveResId(null);
                        setBoardingScanAlert(null);
                        setBoardingLocalFeedback('');
                      }}
                      className="rounded-lg bg-black/25 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-black/40"
                    >
                      Cerrar
                    </button>
                  </div>
                </div>

                <div className="space-y-4 p-4 sm:p-5">
                  {/* Titular, lugares y contacto */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <h4 className="text-xl font-black text-slate-900">
                        {bRes.holder_name || 'Sin nombre'}
                      </h4>
                      <p className="text-xs font-semibold text-slate-600">
                        {bRes.tourTitle}
                        {bRes.departureDate ? ` · ${formatDateDMY(bRes.departureDate)}` : ''}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-extrabold text-white">
                          {bRes.totalSeats} asiento{bRes.totalSeats === 1 ? '' : 's'} ({bAdults} ad.
                          {bChildren > 0 ? `, ${bChildren} niño` : ''})
                        </span>
                        {bInfants > 0 && (
                          <span className="rounded-lg bg-amber-100 px-2.5 py-1 font-bold text-amber-900">
                            +{bInfants} en piernas
                          </span>
                        )}
                        <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-bold text-slate-700">
                          Abonado: {formatMXN(bRes.effectivePaid)} / {formatMXN(bRes.finalTotal)}
                        </span>
                      </div>
                    </div>

                    {bRes.phone && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <a
                          href={`tel:${String(bRes.phone).replace(/\D/g, '')}`}
                          className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                        >
                          📞 Llamar
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            triggerClientNotification({
                              phone: bRes.phone,
                              email: '',
                              subject: '',
                              message: `Hola ${bRes.holder_name || ''}, te saludamos de ${BRAND_INFO.agencyName}. Ya estamos en el punto de abordaje para tu viaje ${bRes.tourTitle}.`,
                              channel: 'whatsapp',
                            })
                          }
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          WhatsApp
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 1. ASIENTOS ASIGNADOS (SEPARADOS DE LAS NOTAS DE AGENCIA) */}
                  {(() => {
                    const liveParsedCardSeats = parseAssignedSeats(boardingSeatsDraft);
                    const liveConflictsCard = liveParsedCardSeats
                      .map((sk) => ({
                        seat: sk,
                        others: (seatAssignmentMeta.seatOwners[sk] || []).filter(
                          (o) => o.id !== String(bRes.id)
                        ),
                      }))
                      .filter((c) => c.others.length > 0);
                    return (
                      <div className="space-y-2.5 rounded-2xl border-2 border-indigo-400 bg-indigo-50 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-black uppercase tracking-wide text-indigo-950">
                            🪑 Asientos asignados
                          </span>
                          {bRes.assignedSeatsDisplay ? (
                            <span className="rounded-xl bg-indigo-600 px-3 py-1 font-mono text-base font-black text-white shadow-sm">
                              {bRes.assignedSeatsDisplay}
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                              Sin asignar todavía
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={boardingSeatsDraft}
                            onChange={(e) => setBoardingSeatsDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                saveAssignedSeatsForReservation(bRes, boardingSeatsDraft, {
                                  fromBoardingCard: true,
                                });
                              }
                            }}
                            placeholder="Ej. A1: 23-25 ó A2: 10, 15 y 11"
                            className="min-w-[180px] flex-1 rounded-xl border border-indigo-300 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-900"
                          />
                          <button
                            type="button"
                            disabled={boardingBusyAction === 'seats'}
                            onClick={() =>
                              saveAssignedSeatsForReservation(bRes, boardingSeatsDraft, {
                                fromBoardingCard: true,
                              })
                            }
                            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {boardingBusyAction === 'seats' ? 'Guardando...' : '💾 Guardar asientos'}
                          </button>
                        </div>
                        {liveConflictsCard.length > 0 && (
                          <p className="rounded-lg border border-rose-300 bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-900">
                            ⚠️ Asiento repetido:{' '}
                            {liveConflictsCard
                              .map(
                                (c) =>
                                  `${c.seat} (en ${c.others
                                    .map((o) => `${o.holder} ${o.folio}`)
                                    .join(', ')})`
                              )
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    );
                  })()}

                  {/* 2. NOTAS PRIVADAS DE LA AGENCIA (EDITABLES AL INSTANTE) */}
                  <div className="space-y-2 rounded-2xl border border-slate-300 bg-slate-50 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-black uppercase tracking-wide text-slate-700">
                        📝 Notas de agencia
                      </label>
                    </div>
                    <textarea
                      rows={2}
                      value={boardingNoteDraft}
                      onChange={(e) => setBoardingNoteDraft(e.target.value)}
                      placeholder="Avisos internos de agencia (ej. entrega recibo, cambio de viaje, paga en efectivo)..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        Se guarda directo en la reservación sin esperar a Gmail.
                      </span>
                      <button
                        type="button"
                        disabled={boardingBusyAction === 'note'}
                        onClick={() => handleBoardingSaveNote(bRes)}
                        className="rounded-xl bg-slate-800 px-4 py-1.5 text-xs font-extrabold text-white hover:bg-slate-900 disabled:opacity-50"
                      >
                        {boardingBusyAction === 'note' ? 'Guardando...' : '💾 Guardar nota'}
                      </button>
                    </div>
                  </div>

                  {/* NOTA DEL CLIENTE (si existe) */}
                  {String(bRes.client_notes || '').trim() && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                      <p className="font-extrabold text-amber-900">💬 Nota del cliente:</p>
                      <p className="mt-0.5 whitespace-pre-wrap">{bRes.client_notes}</p>
                    </div>
                  )}

                  {/* COBRO RÁPIDO EN PUERTA (SI HAY SALDO PENDIENTE — SIN SINCRONIZAR GMAIL) */}
                  {bRemaining > 0 && !bCancelled && (
                    <div className="space-y-2.5 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-black uppercase tracking-wide text-amber-950">
                            💰 Saldo pendiente por cobrar al abordar
                          </p>
                          <p className="text-lg font-black text-amber-800">
                            {formatMXN(bRemaining)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setBoardingPayDraft(String(bRemaining))}
                          className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-extrabold text-amber-900 hover:bg-amber-100"
                        >
                          Poner total ({formatMXN(bRemaining)})
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={boardingPayDraft}
                          onChange={(e) => setBoardingPayDraft(e.target.value)}
                          placeholder="Monto recibido ($)"
                          className="w-36 rounded-xl border border-amber-400 bg-white px-3 py-2 text-sm font-black text-slate-900"
                        />
                        <button
                          type="button"
                          disabled={boardingBusyAction === 'pay'}
                          onClick={() => handleBoardingQuickPayment(bRes, { alsoBoard: false })}
                          className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {boardingBusyAction === 'pay' ? 'Aplicando...' : '💵 Registrar abono'}
                        </button>
                        {!bBoardedAt && (
                          <button
                            type="button"
                            disabled={boardingBusyAction === 'pay'}
                            onClick={() => handleBoardingQuickPayment(bRes, { alsoBoard: true })}
                            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-slate-800 disabled:opacity-50"
                          >
                            {boardingBusyAction === 'pay'
                              ? 'Aplicando...'
                              : '💵 Cobrar y abordar ✓'}
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-amber-900">
                        Registro exprés: suma al saldo al instante y omite la sincronización de Gmail para agilizar la fila.
                      </p>
                    </div>
                  )}

                  {/* LISTA DE ASISTENTES / PASAJEROS Y DETALLES */}
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                    <p className="font-extrabold uppercase tracking-wide text-slate-600">
                      Pasajeros registrados ({bAttendees.length || bRes.totalSeats})
                    </p>
                    {bAttendees.length > 0 ? (
                      <ul className="space-y-1 text-sm font-semibold text-slate-900">
                        {bAttendees.map((name, idx) => (
                          <li key={idx} className="flex items-center gap-2">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[11px] font-bold text-slate-700">
                              {idx + 1}
                            </span>
                            <span>{name}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-slate-600">{bRes.holder_name || 'Sin asistentes listados'}</p>
                    )}

                    {Array.isArray(bRes.package_selections) && bRes.package_selections.length > 0 && (
                      <p className="border-t border-slate-200 pt-2 text-slate-700">
                        <strong>Paquetes:</strong>{' '}
                        {formatPackageSelectionsSummary(bRes.package_selections)}
                      </p>
                    )}
                    {(bRes.room_summary ||
                      (Array.isArray(bRes.room_arrangement) && bRes.room_arrangement.length > 0)) && (
                      <p className="text-indigo-900">
                        <strong>Hospedaje:</strong>{' '}
                        {bRes.room_summary || formatRoomArrangementSummary(bRes.room_arrangement)}
                      </p>
                    )}
                  </div>

                  {boardingLocalFeedback && (
                    <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-900">
                      {boardingLocalFeedback}
                    </div>
                  )}

                  {/* Botones grandes de acción */}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={boardingBusyAction === 'board'}
                      onClick={() => handleBoardingToggleBoarded(bRes)}
                      className={`rounded-xl py-3 text-sm font-black shadow-sm transition disabled:opacity-50 ${
                        bBoardedAt
                          ? 'border-2 border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      {boardingBusyAction === 'board'
                        ? 'Actualizando...'
                        : bBoardedAt
                        ? 'Desmarcar abordaje'
                        : '✓ Marcar como abordado'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setBoardingActiveResId(null);
                        setBoardingScanAlert(null);
                        setBoardingLocalFeedback('');
                        setBoardingScannerOpen(true);
                      }}
                      className="rounded-xl bg-blue-600 py-3 text-sm font-black text-white shadow-sm hover:bg-blue-700"
                    >
                      📷 Escanear siguiente QR
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Marcadores en vivo del viaje seleccionado */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-800">
                Abordados
              </p>
              <p className="mt-1 text-2xl font-black text-emerald-950">
                {boardingStats.boardedSeats}{' '}
                <span className="text-sm font-bold text-emerald-700">
                  / {boardingStats.totalSeats} asientos
                </span>
              </p>
              <p className="text-[11px] text-emerald-800">
                {boardingStats.boardedResCount} de {boardingStats.totalRes} reservaciones
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Faltantes por abordar
              </p>
              <p className="mt-1 text-2xl font-black text-slate-900">
                {boardingStats.missingSeats}{' '}
                <span className="text-sm font-bold text-slate-500">asientos</span>
              </p>
              <p className="text-[11px] text-slate-500">
                {Math.max(0, boardingStats.totalRes - boardingStats.boardedResCount)} reservación(es) pendiente(s)
              </p>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                Por cobrar en puerta
              </p>
              <p className="mt-1 text-2xl font-black text-amber-900">
                {formatMXN(boardingStats.pendingBalanceTotal)}
              </p>
              <p className="text-[11px] text-amber-800">
                {boardingStats.balanceResCount} reservación(es) con saldo
              </p>
            </div>
          </div>

          {/* Lista de control de abordaje (toca cualquiera para ver/editar asientos o cobrar) */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'ALL', label: `Todos (${boardingTripReservations.length})` },
                  {
                    id: 'PENDING',
                    label: `Faltantes (${Math.max(0, boardingStats.totalRes - boardingStats.boardedResCount)})`,
                  },
                  { id: 'BALANCE', label: `Con saldo (${boardingStats.balanceResCount})` },
                  { id: 'BOARDED', label: `Abordados (${boardingStats.boardedResCount})` },
                ].map((fOpt) => (
                  <button
                    key={fOpt.id}
                    type="button"
                    onClick={() => setBoardingFilter(fOpt.id)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                      boardingFilter === fOpt.id
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {fOpt.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={boardingListQuery}
                onChange={(e) => setBoardingListQuery(e.target.value)}
                placeholder="Filtrar por nombre, folio o número de asiento..."
                className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs sm:w-64"
              />
            </div>

            {filteredBoardingList.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
                No hay reservaciones en esta lista para el filtro actual.
              </p>
            ) : (
              <div className="space-y-2">
                {filteredBoardingList.map((r) => {
                  const boardedAt = getEffectiveBoardedAt(r);
                  const isOpen = String(boardingActiveResId) === String(r.id);
                  return (
                    <div
                      key={r.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs transition ${
                        isOpen
                          ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                          : boardedAt
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openBoardingPassenger(r, false)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                            {r.folio || 'SIN FOLIO'}
                          </span>
                          <span className="text-sm font-black text-slate-900">
                            {r.holder_name || 'Sin nombre'}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                            {r.totalSeats} lugar{r.totalSeats === 1 ? '' : 'es'}
                            {Number(r.lap_infants) > 0 ? ` (+${r.lap_infants} p.)` : ''}
                          </span>
                          {r.remaining > 0 ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                              Debe {formatMXN(r.remaining)}
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                              ✓ Liquidada
                            </span>
                          )}
                        </div>
                        {r.assignedSeatsDisplay && (
                          <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-indigo-100 px-2 py-0.5 font-mono text-[11px] font-black text-indigo-900">
                            🪑 {r.assignedSeatsDisplay}
                          </p>
                        )}
                        {String(r.agency_notes || '').trim() && (
                          <p className="mt-1 text-[11px] font-semibold text-slate-700">
                            📝 {r.agency_notes}
                          </p>
                        )}
                        {String(r.client_notes || '').trim() && (
                          <p className="mt-0.5 text-[11px] text-amber-800">
                            💬 {r.client_notes}
                          </p>
                        )}
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openBoardingPassenger(r, false)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                        >
                          Abrir
                        </button>
                        <button
                          type="button"
                          disabled={boardingBusyAction === 'board'}
                          onClick={() => handleBoardingToggleBoarded(r)}
                          className={`rounded-lg px-3 py-1.5 text-[11px] font-extrabold transition ${
                            boardedAt
                              ? 'border border-emerald-400 bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                              : 'bg-emerald-600 text-white hover:bg-emerald-700'
                          }`}
                        >
                          {boardedAt ? '✓ Abordó' : 'Abordar'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
            </>
          )}
        </div>
      )}

      {typeof document !== 'undefined' && createPortal(
        <>
      {/* Vista completa en pantalla móvil para la reservación seleccionada */}
      {isMobile && mobileDetailOpen && mobileSelectedReservation && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 70,
            backgroundColor: '#f1f5f9',
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              backgroundColor: '#ffffff',
              borderBottom: '1px solid #e2e8f0',
              padding: '12px 16px',
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.06)',
            }}
          >
            <button
              type="button"
              onClick={closeMobileDetail}
              className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white"
            >
              ← Volver a la lista
            </button>
            <div className="min-w-0 text-right">
              <p className="font-mono text-xs font-bold text-slate-900">
                {mobileSelectedReservation.folio || mobileSelectedReservation.id}
              </p>
              <p className="truncate text-[11px] text-slate-500">
                {mobileSelectedReservation.holder_name || 'Reservación'}
              </p>
            </div>
          </div>

          <div className="mx-auto max-w-2xl space-y-4 p-3 pb-10">
            {renderApprovedNoticeCard()}
            {feedback && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900">
                {feedback}
              </div>
            )}
            {errorMsg && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
                {errorMsg}
              </div>
            )}
            {renderReservationDetail(mobileSelectedReservation)}
          </div>
        </div>
      )}

      {/* Modal para Ver detalle completo de un Tour */}
      {viewingTour && (() => {
        const viewPackages = normalizeTourPackages(viewingTour);
        const viewDates = tourDates.filter(
          (d) => String(d.tour_id) === String(viewingTour.id)
        );
        const viewHasLodging = tourHasLodging(viewingTour);
        const viewIncs = Array.isArray(viewingTour.inclusions)
          ? viewingTour.inclusions
          : [];
        const viewMedia = mediaList.find(
          (m) => String(m.id) === String(viewingTour.card_media_id)
        );
        const viewImg = viewMedia?.file_url || viewingTour.image_url || '';

        return (
          <div
            onClick={closeViewingTour}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 80,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-6 shadow-xl"
              style={{ maxHeight: '90vh', overflowY: 'auto' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-bold ${
                        viewingTour.is_active === false
                          ? 'bg-slate-200 text-slate-700'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {viewingTour.is_active === false ? 'Oculto en catálogo' : 'Activo en catálogo'}
                    </span>
                    {viewHasLodging && (
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 font-bold text-indigo-800">
                        Incluye hospedaje
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 text-lg font-bold text-slate-900">
                    {viewingTour.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closeViewingTour}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Cerrar
                </button>
              </div>

              {viewImg && (
                <img
                  src={viewImg}
                  alt={viewingTour.title}
                  className="h-44 w-full rounded-xl object-cover"
                  style={{
                    objectPosition: focalToObjectPosition(
                      viewingTour.card_media_id
                        ? mediaFocalPoints?.[String(viewingTour.card_media_id)]
                        : null
                    ),
                  }}
                />
              )}

              {viewingTour.description && (
                <p className="text-sm text-slate-700">{viewingTour.description}</p>
              )}

              {viewIncs.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <p className="font-bold uppercase text-slate-600">Qué incluye</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {viewIncs.map((inc, idx) => (
                      <span
                        key={idx}
                        className="rounded-full border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-800"
                      >
                        ✓ {inc}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 font-semibold text-slate-700">
                    Transporte inicial: <strong>{viewingTour.transport_type || 'Autobús'}</strong>
                  </p>
                  {viewHasLodging && (
                    <div className="mt-2 space-y-1 rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5 text-indigo-950">
                      {viewingTour.hotel_name && (
                        <p className="font-bold">
                          Hotel: {viewingTour.hotel_name}{' '}
                          {Number(viewingTour.hotel_stars) > 0 && (
                            <span className="text-amber-500">
                              {formatHotelStars(viewingTour.hotel_stars)}
                            </span>
                          )}
                        </p>
                      )}
                      {viewingTour.hotel_address && (
                        <p className="text-[11px] text-indigo-900">
                          Dirección: {viewingTour.hotel_address}
                        </p>
                      )}
                      <p className="text-[11px] font-semibold text-indigo-900">
                        Costo de hospedaje por persona: {formatMXN(viewingTour.lodging_cost_per_person || 0)} (descontado del precio normal para menores de 10 años).
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-bold uppercase text-slate-600">
                  Paquetes y tarifas ({viewPackages.length})
                </p>
                <div className="space-y-2">
                  {viewPackages.map((p) => {
                    const viewIsConcert = tourIsConcert(viewingTour);
                    const pkgLodging = !viewIsConcert && viewHasLodging && p.includes_lodging !== false;
                    const childCash = calculateChildUnitPrice({
                      cardPrice: p.card_price,
                      cashPrice: p.cash_price,
                      clientPrice: p.client_price,
                      cardChildPrice: p.card_child_price,
                      hasLodging: pkgLodging,
                      lodgingCostPerPerson: viewingTour.lodging_cost_per_person,
                      paymentMethod: 'cash',
                      isConcert: viewIsConcert,
                    });
                    const childCard = calculateChildUnitPrice({
                      cardPrice: p.card_price,
                      cashPrice: p.cash_price,
                      clientPrice: p.client_price,
                      cardChildPrice: p.card_child_price,
                      hasLodging: pkgLodging,
                      lodgingCostPerPerson: viewingTour.lodging_cost_per_person,
                      paymentMethod: 'card',
                      isConcert: viewIsConcert,
                    });
                    return (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900">{p.name}</span>
                          {viewIsConcert && (
                            <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-800">
                              Concierto
                            </span>
                          )}
                          {!viewIsConcert && viewHasLodging && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                pkgLodging
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {pkgLodging ? 'Con hospedaje' : 'Sin hospedaje'}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-3 text-slate-700">
                          {viewIsConcert ? (
                            <>
                              <span>Precio único: <strong>{formatMXN(p.card_price)}</strong></span>
                              <span>Anticipo: <strong>{formatMXN(p.min_deposit_per_seat)}</strong></span>
                            </>
                          ) : (
                            <>
                              <span>Tarjeta: <strong>{formatMXN(p.card_price)}</strong></span>
                              <span>Efectivo: <strong>{formatMXN(p.cash_price)}</strong></span>
                              <span>Cliente: <strong>{formatMXN(p.client_price)}</strong></span>
                              <span>Niño (Ef./Tarj.): <strong>{formatMXN(childCash)} / {formatMXN(childCard)}</strong></span>
                              <span>Anticipo: <strong>{formatMXN(p.min_deposit_per_seat)}</strong></span>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold uppercase text-slate-600">
                  Fechas y cupo ({viewDates.length})
                </p>
                {viewDates.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin fechas configuradas.</p>
                ) : (
                  <div className="space-y-2">
                    {viewDates.map((d) => {
                      const cap = getDateCapacityInfo(d, reservations);
                      return (
                        <div
                          key={d.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2 text-xs"
                        >
                          <div>
                            <p className="font-bold text-slate-900">
                              Salida: {formatDateDMY(d.departure_date)} · {d.departure_time || 'Hora por definir'}
                            </p>
                            {d.return_date && (
                              <p className="text-[11px] font-semibold text-slate-700">
                                Regreso aprox.: {formatDateDMY(d.return_date)}
                                {d.return_time ? ` · ${d.return_time}` : ''}
                              </p>
                            )}
                            <p className="text-[11px] text-slate-500">
                              {d.departure_place || 'Lugar de salida por definir'}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-bold text-blue-900">
                              Ocupados: {cap.occupiedSeats} / {cap.totalSeats || '∞'}
                            </span>
                            {cap.hasLimit && (
                              <span
                                className={`rounded-full px-2.5 py-0.5 font-bold ${
                                  cap.isSoldOut
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {cap.isSoldOut ? 'Agotado' : `Disponibles: ${cap.availableSeats}`}
                              </span>
                            )}
                            <span
                              className={`rounded-full px-2 py-0.5 font-bold ${
                                d.is_active === false
                                  ? 'bg-slate-200 text-slate-600'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {d.is_active === false ? 'Inactiva' : 'Activa'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => handleEditTourClick(viewingTour)}
                  className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Editar este tour
                </button>
                <button
                  type="button"
                  onClick={closeViewingTour}
                  className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal de información completa desde Tabla para Excel */}
      {excelDetailRes && (
        <div
          onClick={closeExcelDetail}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 85,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-6 shadow-xl"
            style={{ maxHeight: '90vh', overflowY: 'auto' }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded bg-slate-900 px-2 py-0.5 font-mono font-bold text-white">
                    {excelDetailRes.folio || excelDetailRes.id}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-semibold ${
                      excelDetailRes.computedStatus === 'Liquidada'
                        ? 'bg-emerald-100 text-emerald-800'
                        : excelDetailRes.computedStatus === 'Saldo a favor'
                        ? 'bg-sky-100 text-sky-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {excelDetailRes.computedStatus}
                  </span>
                </div>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  {excelDetailRes.holder_name || 'Sin nombre'}
                </h3>
                <p className="text-xs text-slate-600">
                  {excelDetailRes.tourTitle}
                  {excelDetailRes.departureDate ? ` · ${formatDateDMY(excelDetailRes.departureDate)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closeExcelDetail}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Cerrar
              </button>
            </div>

            <div className="grid gap-2.5 text-xs sm:grid-cols-2">
              {[
                { key: 'folio', label: 'Folio', display: excelDetailRes.folio || '—', copy: excelDetailRes.folio || '' },
                {
                  key: 'created',
                  label: 'Fecha de reservación',
                  display: formatDateTimeMX(excelDetailRes.created_at || excelDetailRes.contract_accepted_at) || '—',
                  copy: formatDateOnlyLocal(excelDetailRes.created_at || excelDetailRes.contract_accepted_at) || '',
                },
                { key: 'tour', label: 'Tour', display: excelDetailRes.tourTitle, copy: excelDetailRes.tourTitle },
                { key: 'date', label: 'Fecha de salida', display: formatDateDMY(excelDetailRes.departureDate) || '—', copy: formatDateDMY(excelDetailRes.departureDate) || '' },
                { key: 'holder', label: 'Titular', display: excelDetailRes.holder_name || '—', copy: excelDetailRes.holder_name || '' },
                { key: 'phone', label: 'Teléfono / WhatsApp', display: excelDetailRes.phone || '—', copy: excelDetailRes.phone || '' },
                { key: 'email', label: 'Correo', display: excelDetailRes.email || '—', copy: excelDetailRes.email || '' },
                { key: 'emergency', label: 'Contacto de emergencia', display: excelDetailRes.emergency_contact || '—', copy: excelDetailRes.emergency_contact || '' },
                {
                  key: 'seats',
                  label: 'Asientos',
                  display: `${excelDetailRes.totalSeats} (${excelDetailRes.adult_seats ?? excelDetailRes.totalSeats} adulto(s), ${excelDetailRes.child_seats ?? 0} niño(s), ${excelDetailRes.lap_infants ?? 0} en piernas)`,
                  copy: String(excelDetailRes.totalSeats),
                },
                { key: 'promo', label: 'Código de viajero', display: excelDetailRes.promo_code_used || 'Ninguno', copy: excelDetailRes.promo_code_used || '' },
                ...(excelDetailRes.assignedSeatsDisplay
                  ? [
                      {
                        key: 'assigned_seats',
                        label: 'Asientos asignados',
                        display: excelDetailRes.assignedSeatsDisplay,
                        copy: excelDetailRes.assignedSeatsDisplay,
                      },
                    ]
                  : []),
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      {item.label}
                    </p>
                    <p className="break-words font-semibold text-slate-900">{item.display}</p>
                  </div>
                  {item.copy && renderCopyButton(item.copy, `modal-${excelDetailRes.id}-${item.key}`, item.label)}
                </div>
              ))}

              {Array.isArray(excelDetailRes.package_selections) &&
                excelDetailRes.package_selections.length > 0 && (
                  <div className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 sm:col-span-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Paquetes seleccionados
                      </p>
                      <p className="break-words font-semibold text-slate-900">
                        {formatPackageSelectionsSummary(excelDetailRes.package_selections)}
                      </p>
                    </div>
                    {renderCopyButton(
                      formatPackageSelectionsSummary(excelDetailRes.package_selections),
                      `modal-${excelDetailRes.id}-pkgs`,
                      'Paquetes'
                    )}
                  </div>
                )}

              {(excelDetailRes.room_summary ||
                (Array.isArray(excelDetailRes.room_arrangement) &&
                  excelDetailRes.room_arrangement.length > 0)) && (
                <div className="flex items-start justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 sm:col-span-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-700">
                      Acomodo de habitaciones
                    </p>
                    <p className="break-words font-semibold text-indigo-950">
                      {excelDetailRes.room_summary ||
                        formatRoomArrangementSummary(excelDetailRes.room_arrangement)}
                    </p>
                  </div>
                  {renderCopyButton(
                    excelDetailRes.room_summary ||
                      formatRoomArrangementSummary(excelDetailRes.room_arrangement),
                    `modal-${excelDetailRes.id}-rooms`,
                    'Habitaciones'
                  )}
                </div>
              )}

              <div className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 sm:col-span-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Nombres de asistentes
                  </p>
                  <p className="break-words font-semibold text-slate-900">
                    {excelDetailRes.attendeesText || '—'}
                  </p>
                </div>
                {excelDetailRes.attendeesText &&
                  renderCopyButton(
                    excelDetailRes.attendeesText,
                    `modal-${excelDetailRes.id}-attendees`,
                    'Asistentes'
                  )}
              </div>
            </div>

            <div className="grid gap-2.5 rounded-xl border border-slate-200 bg-blue-50/40 p-3 text-xs sm:grid-cols-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">Total</p>
                  <p className="text-sm font-extrabold text-slate-900">
                    {formatMXN(excelDetailRes.finalTotal)}
                  </p>
                </div>
                {renderCopyButton(
                  formatExcelNumber(excelDetailRes.finalTotal),
                  `modal-${excelDetailRes.id}-total`,
                  'Total'
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">Abonado</p>
                  <p className="text-sm font-extrabold text-emerald-700">
                    {formatMXN(excelDetailRes.effectivePaid)}
                  </p>
                </div>
                {renderCopyButton(
                  formatExcelNumber(excelDetailRes.effectivePaid),
                  `modal-${excelDetailRes.id}-paid`,
                  'Abonado'
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">
                    Pendiente por liquidar
                  </p>
                  <p className="text-sm font-extrabold text-amber-700">
                    {formatMXN(excelDetailRes.remaining)}
                  </p>
                </div>
                {renderCopyButton(
                  formatExcelNumber(excelDetailRes.remaining),
                  `modal-${excelDetailRes.id}-rem`,
                  'Pendiente por liquidar'
                )}
              </div>
              {excelDetailRes.credit > 0 && (
                <div className="sm:col-span-3 border-t border-slate-200 pt-2 font-semibold text-emerald-700">
                  Saldo a favor: {formatMXN(excelDetailRes.credit)}
                </div>
              )}
            </div>

            {String(excelDetailRes.client_notes || '').trim() && (
              <div className="flex items-start justify-between gap-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-xs">
                <div className="min-w-0">
                  <p className="font-extrabold text-amber-900">💬 Nota / solicitud del cliente</p>
                  <p className="mt-0.5 whitespace-pre-wrap text-amber-950">{excelDetailRes.client_notes}</p>
                </div>
                {renderCopyButton(
                  excelDetailRes.client_notes,
                  `modal-${excelDetailRes.id}-client-notes`,
                  'Nota del cliente'
                )}
              </div>
            )}

            {excelDetailRes.agency_notes && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <p className="font-bold text-slate-800">Comentario privado de agencia</p>
                <p className="mt-0.5 whitespace-pre-wrap text-slate-700">{excelDetailRes.agency_notes}</p>
              </div>
            )}

            {excelDetailRes.resPayments.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-700">
                  Comprobantes y abonos ({excelDetailRes.resPayments.length})
                </p>
                {excelDetailRes.resPayments.map((pay) => (
                  <div
                    key={pay.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div>
                      <span>
                        <strong>
                          {pay.payment_type === 'anticipo' ? 'Anticipo' : 'Abono'}
                        </strong>{' '}
                        · Reportado: {formatMXN(pay.reported_amount || 0)}
                        {isPaymentConfirmed(pay) && (
                          <span className="ml-1.5 font-semibold text-emerald-700">
                            (Confirmado: {formatMXN(pay.confirmed_amount || 0)})
                          </span>
                        )}
                      </span>
                      {pay.created_at && (
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          Registrado el: {formatDateTimeMX(pay.created_at)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {pay.receipt_url && (() => {
                        const clipInfo = parseClipReceipt(pay.receipt_url);
                        if (clipInfo) {
                          return (
                            <span className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-800">
                              💳 Clip{clipInfo.receiptNo ? ` #${clipInfo.receiptNo}` : ''}
                            </span>
                          );
                        }
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              openPreviewModal({
                                url: pay.receipt_url,
                                title: `Comprobante (${pay.payment_type || 'abono'}) · ${excelDetailRes.folio}`,
                              });
                            }}
                            className="rounded-lg border border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Ver comprobante
                          </button>
                        );
                      })()}
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {isPaymentConfirmed(pay)
                          ? 'Confirmado'
                          : pay.status === 'rejected'
                          ? 'Rechazado'
                          : 'Pendiente'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={downloadingContractId === excelDetailRes.id}
                  onClick={() => handleDownloadContractPdf(excelDetailRes)}
                  className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                >
                  {downloadingContractId === excelDetailRes.id ? 'Generando PDF...' : 'Contrato PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetId = excelDetailRes.id;
                    setSearchQuery('');
                    setTourFilter('ALL');
                    setStatusFilter('ALL');
                    setSelectedReservationId(targetId);
                    setActiveTab('all');
                    if (isMobile) {
                      setExcelDetailId(null);
                      const replaced = navHistory?.replaceTop(
                        'agency:excelDetail',
                        'agency:mobileDetail',
                        () => setMobileDetailOpen(false)
                      );
                      if (!replaced) {
                        navHistory?.push('agency:mobileDetail', () => setMobileDetailOpen(false));
                      }
                      setMobileDetailOpen(true);
                    } else {
                      closeExcelDetail();
                    }
                  }}
                  className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Gestionar en Reservaciones
                </button>
              </div>
              <button
                type="button"
                onClick={closeExcelDetail}
                className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Edición Manual Completa de Reservación */}
      {resEditModal && (() => {
        const datesForChosenTour = resEditModal.tour_id
          ? tourDates.filter((d) => String(d.tour_id) === String(resEditModal.tour_id))
          : [];
        const calcAdults = Math.max(0, Math.floor(Number(resEditModal.adult_seats) || 0));
        const calcChildren = Math.max(0, Math.floor(Number(resEditModal.child_seats) || 0));
        const calcSeats = Math.max(1, calcAdults + calcChildren);

        return (
          <div
            onClick={closeFullResEditor}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 88,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.7)',
              padding: '16px',
            }}
          >
            <form
              onSubmit={handleSaveFullResEdit}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl space-y-5 rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
              style={{ maxHeight: '92vh', overflowY: 'auto' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                    Edición manual completa
                  </span>
                  <h3 className="mt-1 text-lg font-black text-slate-900">
                    Modificar reservación · {resEditModal.folio}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Corrige cualquier dato del titular, viaje, fecha, lugares, tarifas, asistentes o habitaciones.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeFullResEditor}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Cerrar
                </button>
              </div>

              {/* 1. Datos del titular */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  1. Titular y contacto
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Nombre completo del titular *
                    </label>
                    <input
                      type="text"
                      required
                      value={resEditModal.holder_name}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, holder_name: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Folio
                    </label>
                    <input
                      type="text"
                      value={resEditModal.folio}
                      onChange={(e) =>
                        setResEditModal((p) => ({
                          ...p,
                          folio: e.target.value.toUpperCase().replace(/\s+/g, ''),
                        }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      WhatsApp / Teléfono
                    </label>
                    <input
                      type="text"
                      value={resEditModal.phone}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, phone: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Correo electrónico
                    </label>
                    <input
                      type="email"
                      value={resEditModal.email}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, email: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700">
                      Contacto de emergencia
                    </label>
                    <input
                      type="text"
                      value={resEditModal.emergency_contact}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, emergency_contact: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Viaje, fecha y transporte */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  2. Viaje, fecha y transporte
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Tour asignado
                    </label>
                    <select
                      value={resEditModal.tour_id}
                      onChange={(e) => {
                        const nextTourId = e.target.value;
                        const foundT = toursById[String(nextTourId)] || null;
                        setResEditModal((p) => ({
                          ...p,
                          tour_id: nextTourId,
                          tour_title: foundT ? foundT.title : p.tour_title,
                          transport_type: foundT?.transport_type || p.transport_type,
                          hotel_name: foundT?.hotel_name ?? p.hotel_name,
                          hotel_stars: foundT?.hotel_stars ? String(foundT.hotel_stars) : p.hotel_stars,
                          hotel_address: foundT?.hotel_address ?? p.hotel_address,
                          tour_date_id: '',
                        }));
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">Sin vincular / Tour eliminado</option>
                      {orderedTours.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}{t.is_active === false ? ' (Archivado)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Título del viaje (como aparece en boleto/contrato)
                    </label>
                    <input
                      type="text"
                      value={resEditModal.tour_title}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, tour_title: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  {datesForChosenTour.length > 0 && (
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-700">
                        Cambiar a una fecha configurada del tour (opcional)
                      </label>
                      <select
                        value={resEditModal.tour_date_id}
                        onChange={(e) => {
                          const nextDateId = e.target.value;
                          const foundD = datesForChosenTour.find(
                            (d) => String(d.id) === String(nextDateId)
                          );
                          setResEditModal((p) => ({
                            ...p,
                            tour_date_id: nextDateId,
                            selected_departure_date: foundD?.departure_date || p.selected_departure_date,
                            return_date: foundD?.return_date || p.return_date,
                            return_time: foundD?.return_time || p.return_time,
                          }));
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      >
                        <option value="">Personalizada / sin cambiar vínculo</option>
                        {datesForChosenTour.map((d) => (
                          <option key={d.id} value={d.id}>
                            {formatDateDMY(d.departure_date)} · {d.departure_time || 'Hora por definir'}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Fecha de salida ({formatDateDMY(resEditModal.selected_departure_date) || 'dd/mm/aaaa'})
                    </label>
                    <input
                      type="date"
                      value={resEditModal.selected_departure_date}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, selected_departure_date: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Fecha de regreso ({formatDateDMY(resEditModal.return_date) || 'opcional'})
                    </label>
                    <input
                      type="date"
                      value={resEditModal.return_date}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, return_date: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Hora aprox. regreso
                    </label>
                    <input
                      type="text"
                      value={resEditModal.return_time}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, return_time: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Tipo de transporte
                    </label>
                    <select
                      value={resEditModal.transport_type}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, transport_type: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {TRANSPORT_TYPE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* 3. Lugares, método de pago y montos */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                    3. Lugares, método de pago y montos ({calcSeats} asiento{calcSeats === 1 ? '' : 's'})
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const aPrice = Number(resEditModal.adult_unit_price) || 0;
                      const cPrice = Number(resEditModal.child_unit_price) || 0;
                      const computed = calcAdults * aPrice + calcChildren * cPrice;
                      if (computed > 0) {
                        setResEditModal((p) => ({ ...p, total_amount: String(computed) }));
                      }
                    }}
                    className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-800 hover:bg-blue-100"
                  >
                    Calcular total (adultos + niños)
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Adultos</label>
                    <input
                      type="number"
                      min="0"
                      value={resEditModal.adult_seats}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, adult_seats: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Niños (≤10 años)</label>
                    <input
                      type="number"
                      min="0"
                      value={resEditModal.child_seats}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, child_seats: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Niños en piernas</label>
                    <input
                      type="number"
                      min="0"
                      value={resEditModal.lap_infants}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, lap_infants: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Método de pago</label>
                    <select
                      value={resEditModal.payment_method}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, payment_method: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                    >
                      <option value="cash">Efectivo / Transferencia / Depósito</option>
                      <option value="card">Tarjeta de crédito/débito</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Código aplicado</label>
                    <input
                      type="text"
                      placeholder="Vacío si no aplica"
                      value={resEditModal.promo_code_used}
                      onChange={(e) =>
                        setResEditModal((p) => ({
                          ...p,
                          promo_code_used: e.target.value.toUpperCase().replace(/\s+/g, ''),
                        }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-bold uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Estado de reserva</label>
                    <select
                      value={resEditModal.status}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, status: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                    >
                      <option value="pendiente_confirmacion">Pendiente de confirmación</option>
                      <option value="confirmada">Confirmada / Apartada</option>
                      <option value="liquidada">Liquidada</option>
                      <option value="cancelada">Cancelada (libera lugares)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Precio unit. Adulto ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={resEditModal.adult_unit_price}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, adult_unit_price: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Precio unit. Niño ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={resEditModal.child_unit_price}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, child_unit_price: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="hidden sm:block" />

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Total de reservación ($) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={resEditModal.total_amount}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, total_amount: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-blue-300 bg-white px-3 py-2 text-xs font-black text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Abonado confirmado ($) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={resEditModal.total_paid}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, total_paid: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-black text-emerald-800"
                    />
                  </div>
                </div>
              </div>

              {/* 4. Lista de asistentes */}
              <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                    4. Nombres de asistentes ({resEditModal.attendee_names.length})
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setResEditModal((p) => ({
                        ...p,
                        attendee_names: [...p.attendee_names, ''],
                      }))
                    }
                    className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
                  >
                    + Agregar asistente
                  </button>
                </div>
                <div className="space-y-2">
                  {resEditModal.attendee_names.map((attName, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="w-6 text-right text-[11px] font-bold text-slate-400">
                        {idx + 1}.
                      </span>
                      <input
                        type="text"
                        value={attName}
                        onChange={(e) => {
                          const next = [...resEditModal.attendee_names];
                          next[idx] = e.target.value;
                          setResEditModal((p) => ({ ...p, attendee_names: next }));
                        }}
                        placeholder="Nombre completo (y etiqueta opcional ej. (Niño · 7 años))"
                        className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setResEditModal((p) => ({
                            ...p,
                            attendee_names: p.attendee_names.filter((_, i) => i !== idx),
                          }))
                        }
                        className="rounded-lg bg-rose-100 px-2 py-1 text-xs font-bold text-rose-700 hover:bg-rose-200"
                        title="Quitar asistente"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* 5. Hospedaje y habitaciones */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                    5. Hospedaje y acomodo de habitaciones (opcional)
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setResEditModal((p) => ({
                        ...p,
                        room_arrangement: [
                          ...p.room_arrangement,
                          {
                            room_number: p.room_arrangement.length + 1,
                            occupancy: 2,
                            mode: 'private',
                            notes: '',
                          },
                        ],
                      }))
                    }
                    className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-800 hover:bg-indigo-50"
                  >
                    + Agregar habitación
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Hotel</label>
                    <input
                      type="text"
                      value={resEditModal.hotel_name}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, hotel_name: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Estrellas (1-5)</label>
                    <input
                      type="number"
                      min="0"
                      max="5"
                      value={resEditModal.hotel_stars}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, hotel_stars: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Dirección hotel</label>
                    <input
                      type="text"
                      value={resEditModal.hotel_address}
                      onChange={(e) =>
                        setResEditModal((p) => ({ ...p, hotel_address: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>

                {resEditModal.room_arrangement.length > 0 && (
                  <div className="space-y-2">
                    {resEditModal.room_arrangement.map((rm, rIdx) => (
                      <div
                        key={rIdx}
                        className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-white p-2.5 text-xs"
                      >
                        <span className="font-bold text-indigo-900">Hab. {rIdx + 1}</span>
                        <select
                          value={rm.occupancy}
                          onChange={(e) => {
                            const next = resEditModal.room_arrangement.map((item, i) =>
                              i === rIdx ? { ...item, occupancy: Number(e.target.value) } : item
                            );
                            setResEditModal((p) => ({
                              ...p,
                              room_arrangement: next,
                              room_summary: formatRoomArrangementSummary(next),
                            }));
                          }}
                          className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold"
                        >
                          {[1, 2, 3, 4].map((n) => (
                            <option key={n} value={n}>
                              {n} pers.
                            </option>
                          ))}
                        </select>
                        <select
                          value={rm.mode || 'private'}
                          onChange={(e) => {
                            const next = resEditModal.room_arrangement.map((item, i) =>
                              i === rIdx ? { ...item, mode: e.target.value } : item
                            );
                            setResEditModal((p) => ({ ...p, room_arrangement: next }));
                          }}
                          className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                        >
                          <option value="private">Privada</option>
                          <option value="shared">Compartida</option>
                        </select>
                        <input
                          type="text"
                          placeholder="Notas de quiénes se quedan aquí"
                          value={rm.notes || ''}
                          onChange={(e) => {
                            const next = resEditModal.room_arrangement.map((item, i) =>
                              i === rIdx ? { ...item, notes: e.target.value } : item
                            );
                            setResEditModal((p) => ({
                              ...p,
                              room_arrangement: next,
                              room_summary: formatRoomArrangementSummary(next),
                            }));
                          }}
                          className="min-w-[160px] flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = resEditModal.room_arrangement.filter((_, i) => i !== rIdx);
                            setResEditModal((p) => ({
                              ...p,
                              room_arrangement: next,
                              room_summary: next.length > 0 ? formatRoomArrangementSummary(next) : '',
                            }));
                          }}
                          className="rounded-lg bg-rose-100 px-2 py-1 text-xs font-bold text-rose-700"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Resumen de hospedaje (texto que aparece en contrato)
                  </label>
                  <input
                    type="text"
                    value={resEditModal.room_summary}
                    onChange={(e) =>
                      setResEditModal((p) => ({ ...p, room_summary: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              {/* 6. Asientos asignados, nombre de contacto, nota del cliente y comentario privado */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
                <label className="block text-xs font-bold text-indigo-950">
                  🪑 Asientos asignados (solo agencia · ej. A1: 23-25 ó A2: 10, 15 y 11)
                </label>
                <input
                  type="text"
                  placeholder="Ej. A1: 23-25 o A2: 10, 15 y 11"
                  value={resEditModal.assigned_seats_text || ''}
                  onChange={(e) =>
                    setResEditModal((p) => ({ ...p, assigned_seats_text: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-indigo-300 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-900"
                />
                {parseAssignedSeats(resEditModal.assigned_seats_text || '').length > 0 && (
                  <p className="mt-1 text-[11px] font-semibold text-indigo-800">
                    Interpretado ({parseAssignedSeats(resEditModal.assigned_seats_text || '').length} asiento(s)):{' '}
                    <strong>{formatAssignedSeatsDisplay(resEditModal.assigned_seats_text || '')}</strong>
                  </p>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Nombre de contacto en Gmail (para búsqueda)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. María Herrera SixDic26"
                    value={resEditModal.contact_name || ''}
                    onChange={(e) =>
                      setResEditModal((p) => ({ ...p, contact_name: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-amber-900">
                    💬 Nota / solicitud del cliente
                  </label>
                  <textarea
                    rows={2}
                    value={resEditModal.client_notes || ''}
                    onChange={(e) =>
                      setResEditModal((p) => ({ ...p, client_notes: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Comentario privado de agencia
                </label>
                <textarea
                  rows={2}
                  value={resEditModal.agency_notes}
                  onChange={(e) =>
                    setResEditModal((p) => ({ ...p, agency_notes: e.target.value }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={closeFullResEditor}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? 'Guardando...' : 'Guardar todos los cambios'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Modal: + Nueva reservación manual desde Agencia */}
      {manualBookingModal && (() => {
        const selTour = toursById[String(manualBookingModal.tour_id)] || null;
        const datesOfSel = selTour
          ? tourDates.filter((d) => String(d.tour_id) === String(selTour.id))
          : [];
        const selDate =
          datesOfSel.find((d) => String(d.id) === String(manualBookingModal.tour_date_id)) || null;
        const selCap = selDate ? getDateCapacityInfo(selDate, reservations) : null;
        const selPkgs = selTour ? normalizeTourPackages(selTour) : [];
        const liveSug = selTour
          ? computeSuggestedTotalForModal({
              tourId: selTour.id,
              packageCounts: manualBookingModal.packageCounts,
              paymentMethod: manualBookingModal.payment_method,
            })
          : { total: 0 };

        const updateManualPkg = (pkgId, field, nextVal) => {
          const safe = Math.max(0, Math.floor(Number(nextVal) || 0));
          setManualBookingModal((prev) => {
            if (!prev) return prev;
            const nextCounts = {
              ...(prev.packageCounts || {}),
              [pkgId]: {
                ...(prev.packageCounts?.[pkgId] || { adults: 0, children: 0 }),
                [field]: safe,
              },
            };
            const nextSug = computeSuggestedTotalForModal({
              tourId: prev.tour_id,
              packageCounts: nextCounts,
              paymentMethod: prev.payment_method,
            });
            return {
              ...prev,
              packageCounts: nextCounts,
              total_amount: String(nextSug.total || 0),
            };
          });
        };

        return (
          <div
            onClick={closeManualBookingModal}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 89,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              padding: '16px',
            }}
          >
            <form
              onSubmit={handleSaveManualBooking}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
              style={{ maxHeight: '92vh', overflowY: 'auto' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="inline-block rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-extrabold text-blue-800">
                    Alta rápida de agencia
                  </span>
                  <h3 className="mt-1 text-lg font-black text-slate-900">
                    + Nueva reservación manual
                  </h3>
                  <p className="text-xs text-slate-500">
                    Ideal para clientes de confianza: puedes apartar incluso con $0 abonado y dejar teléfono/correo opcionales. Si ingresas WhatsApp, se sincroniza con Google Contacts al guardar.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeManualBookingModal}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Cerrar
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Tour *</label>
                  <select
                    required
                    value={manualBookingModal.tour_id}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const tObj = toursById[String(nextId)] || null;
                      const dList = tObj
                        ? tourDates.filter((d) => String(d.tour_id) === String(tObj.id))
                        : [];
                      const firstDate = dList.find((d) => d.is_active !== false) || dList[0] || null;
                      const pkgs = tObj ? normalizeTourPackages(tObj) : [];
                      const counts = {};
                      pkgs.forEach((p, idx) => {
                        counts[p.id] = { adults: idx === 0 ? 1 : 0, children: 0 };
                      });
                      const nextSug = tObj
                        ? computeSuggestedTotalForModal({
                            tourId: tObj.id,
                            packageCounts: counts,
                            paymentMethod: manualBookingModal.payment_method,
                          })
                        : { total: 0 };
                      setManualBookingModal((p) => ({
                        ...p,
                        tour_id: nextId,
                        tour_date_id: firstDate ? String(firstDate.id) : '',
                        packageCounts: counts,
                        total_amount: String(nextSug.total || 0),
                      }));
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    <option value="">Selecciona un tour...</option>
                    {orderedTours.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}{t.is_active === false ? ' (Archivado)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Fecha de salida *
                  </label>
                  <select
                    required
                    value={manualBookingModal.tour_date_id}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, tour_date_id: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    <option value="">Selecciona una fecha...</option>
                    {datesOfSel.map((d) => {
                      const cap = getDateCapacityInfo(d, reservations);
                      return (
                        <option key={d.id} value={d.id}>
                          {formatDateDMY(d.departure_date)}
                          {d.departure_time ? ` · ${d.departure_time}` : ''}
                          {cap.hasLimit ? ` (Disp: ${cap.availableSeats}/${cap.totalSeats})` : ''}
                        </option>
                      );
                    })}
                  </select>
                  {selCap?.hasLimit && (
                    <p className="mt-0.5 text-[10px] font-semibold text-slate-500">
                      Lugares disponibles: <strong>{selCap.availableSeats}</strong> de {selCap.totalSeats}
                    </p>
                  )}
                </div>
              </div>

              {/* Lugares por paquete */}
              {selPkgs.length > 0 && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-600">
                      Lugares y paquetes
                    </p>
                    <select
                      value={manualBookingModal.payment_method}
                      onChange={(e) => {
                        const nextPm = e.target.value;
                        const nextSug = computeSuggestedTotalForModal({
                          tourId: manualBookingModal.tour_id,
                          packageCounts: manualBookingModal.packageCounts,
                          paymentMethod: nextPm,
                        });
                        setManualBookingModal((p) => ({
                          ...p,
                          payment_method: nextPm,
                          total_amount: String(nextSug.total || 0),
                        }));
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold"
                    >
                      <option value="cash">Efectivo / Transferencia</option>
                      <option value="card">Tarjeta (3 MSI)</option>
                    </select>
                  </div>

                  {selPkgs.map((pkg) => {
                    const c = manualBookingModal.packageCounts?.[pkg.id] || { adults: 0, children: 0 };
                    return (
                      <div
                        key={pkg.id}
                        className="grid items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-xs sm:grid-cols-3"
                      >
                        <div className="font-bold text-slate-800">{pkg.name}</div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">Adultos:</span>
                          <input
                            type="number"
                            min="0"
                            value={c.adults}
                            onChange={(e) => updateManualPkg(pkg.id, 'adults', e.target.value)}
                            className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-center font-bold"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">Niños (≤10):</span>
                          <input
                            type="number"
                            min="0"
                            value={c.children}
                            onChange={(e) => updateManualPkg(pkg.id, 'children', e.target.value)}
                            className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-center font-bold"
                          />
                        </div>
                      </div>
                    );
                  })}

                  <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                    <span className="font-semibold text-slate-600">Niños en piernas (opcional):</span>
                    <input
                      type="number"
                      min="0"
                      value={manualBookingModal.lap_infants}
                      onChange={(e) =>
                        setManualBookingModal((p) => ({ ...p, lap_infants: e.target.value }))
                      }
                      className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-bold"
                    />
                  </div>
                </div>
              )}

              {/* Titular y contacto */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Nombre completo del titular *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. María de Jesús Herrera Rendón"
                    value={manualBookingModal.holder_name}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, holder_name: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    WhatsApp / Teléfono (opcional)
                  </label>
                  <input
                    type="tel"
                    placeholder="10 dígitos (ej. 2381234567)"
                    value={manualBookingModal.phone}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, phone: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Correo electrónico (opcional)
                  </label>
                  <input
                    type="email"
                    placeholder="correo@ejemplo.com"
                    value={manualBookingModal.email}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, email: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Nombres de asistentes (opcional · separados por coma o salto de línea)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Si lo dejas vacío se registrará el nombre del titular."
                    value={manualBookingModal.attendees_text}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, attendees_text: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {/* Montos */}
              <div className="grid gap-3 rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 sm:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <label className="block text-[11px] font-bold text-slate-700">
                      Total de reservación ($) *
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setManualBookingModal((p) => ({
                          ...p,
                          total_amount: String(liveSug.total || 0),
                        }))
                      }
                      className="text-[10px] font-bold text-blue-700 underline"
                    >
                      Sugerido: {formatMXN(liveSug.total)}
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={manualBookingModal.total_amount}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, total_amount: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-blue-300 bg-white px-3 py-2 text-sm font-black text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-emerald-800">
                    Abono inicial ya recibido ($) (puede ser $0)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={manualBookingModal.total_paid}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, total_paid: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-emerald-300 bg-white px-3 py-2 text-sm font-black text-emerald-800"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-amber-900">
                    💬 Nota del cliente (opcional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Ej. Lugares de enmedio, viaja junto con..."
                    value={manualBookingModal.client_notes}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, client_notes: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Comentario privado de agencia (opcional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Ej. Cliente de confianza, liquida el viernes..."
                    value={manualBookingModal.agency_notes}
                    onChange={(e) =>
                      setManualBookingModal((p) => ({ ...p, agency_notes: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={closeManualBookingModal}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? 'Registrando...' : 'Guardar reservación manual'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Modal: ⇄ Cambiar reservación de un viaje a otro (conserva saldo abonado) */}
      {transferModal?.res && (() => {
        const orig = transferModal.res;
        const targetTour = toursById[String(transferModal.tour_id)] || null;
        const datesOfTarget = targetTour
          ? tourDates.filter((d) => String(d.tour_id) === String(targetTour.id))
          : [];
        const targetPkgs = targetTour ? normalizeTourPackages(targetTour) : [];
        const liveSug = targetTour
          ? computeSuggestedTotalForModal({
              tourId: targetTour.id,
              packageCounts: transferModal.packageCounts,
              paymentMethod: transferModal.payment_method,
            })
          : { total: 0 };
        const nextTotalNum = Math.max(0, Number(transferModal.total_amount) || 0);
        const keptPaid = Math.max(0, Number(orig.effectivePaid) || 0);
        const nextRem = Math.max(0, nextTotalNum - keptPaid);
        const nextCred = Math.max(0, keptPaid - nextTotalNum);

        const updateTransferPkg = (pkgId, field, nextVal) => {
          const safe = Math.max(0, Math.floor(Number(nextVal) || 0));
          setTransferModal((prev) => {
            if (!prev) return prev;
            const nextCounts = {
              ...(prev.packageCounts || {}),
              [pkgId]: {
                ...(prev.packageCounts?.[pkgId] || { adults: 0, children: 0 }),
                [field]: safe,
              },
            };
            const nextSug = computeSuggestedTotalForModal({
              tourId: prev.tour_id,
              packageCounts: nextCounts,
              paymentMethod: prev.payment_method,
            });
            return {
              ...prev,
              packageCounts: nextCounts,
              total_amount: String(nextSug.total || 0),
            };
          });
        };

        return (
          <div
            onClick={closeTransferModal}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 89,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              padding: '16px',
            }}
          >
            <form
              onSubmit={handleConfirmTransfer}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
              style={{ maxHeight: '92vh', overflowY: 'auto' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="inline-block rounded-full bg-sky-100 px-2.5 py-0.5 text-[10px] font-extrabold text-sky-900">
                    Transferir saldo a otro viaje
                  </span>
                  <h3 className="mt-1 text-lg font-black text-slate-900">
                    ⇄ Cambiar de viaje · {orig.folio}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Libera los lugares del viaje anterior, asigna el nuevo viaje y conserva íntegro todo lo que el cliente ya abonó.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeTransferModal}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Cerrar
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
                <p className="font-bold text-slate-500 uppercase text-[10px]">Viaje actual</p>
                <p className="font-bold text-slate-900">
                  {orig.holder_name} · {orig.tourTitle} ({formatDateDMY(orig.departureDate) || 'Sin fecha'})
                </p>
                <p className="text-slate-700">
                  Asientos actuales: <strong>{orig.totalSeats}</strong> · Total anterior: {formatMXN(orig.finalTotal)} ·{' '}
                  <strong className="text-emerald-700">Abonado que se conserva: {formatMXN(keptPaid)}</strong>
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Nuevo viaje destino *
                  </label>
                  <select
                    required
                    value={transferModal.tour_id}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const tObj = toursById[String(nextId)] || null;
                      const dList = tObj
                        ? tourDates.filter((d) => String(d.tour_id) === String(tObj.id))
                        : [];
                      const firstDate = dList.find((d) => d.is_active !== false) || dList[0] || null;
                      const pkgs = tObj ? normalizeTourPackages(tObj) : [];
                      const counts = {};
                      pkgs.forEach((p, idx) => {
                        counts[p.id] = {
                          adults: idx === 0 ? Math.max(0, Number(orig.adult_seats ?? orig.totalSeats ?? 1)) : 0,
                          children: idx === 0 ? Math.max(0, Number(orig.child_seats) || 0) : 0,
                        };
                      });
                      const nextSug = tObj
                        ? computeSuggestedTotalForModal({
                            tourId: tObj.id,
                            packageCounts: counts,
                            paymentMethod: transferModal.payment_method,
                          })
                        : { total: 0 };
                      setTransferModal((p) => ({
                        ...p,
                        tour_id: nextId,
                        tour_date_id: firstDate ? String(firstDate.id) : '',
                        packageCounts: counts,
                        total_amount: String(nextSug.total || 0),
                      }));
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    <option value="">Selecciona el nuevo viaje...</option>
                    {orderedTours.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}{t.is_active === false ? ' (Archivado)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Nueva fecha de salida *
                  </label>
                  <select
                    required
                    value={transferModal.tour_date_id}
                    onChange={(e) =>
                      setTransferModal((p) => ({ ...p, tour_date_id: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    <option value="">Selecciona fecha...</option>
                    {datesOfTarget.map((d) => {
                      const cap = getDateCapacityInfo(d, reservations);
                      return (
                        <option key={d.id} value={d.id}>
                          {formatDateDMY(d.departure_date)}
                          {d.departure_time ? ` · ${d.departure_time}` : ''}
                          {cap.hasLimit ? ` (Disp: ${cap.availableSeats}/${cap.totalSeats})` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              {targetPkgs.length > 0 && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-600">
                      Lugares en el nuevo viaje
                    </p>
                    <select
                      value={transferModal.payment_method}
                      onChange={(e) => {
                        const nextPm = e.target.value;
                        const nextSug = computeSuggestedTotalForModal({
                          tourId: transferModal.tour_id,
                          packageCounts: transferModal.packageCounts,
                          paymentMethod: nextPm,
                        });
                        setTransferModal((p) => ({
                          ...p,
                          payment_method: nextPm,
                          total_amount: String(nextSug.total || 0),
                        }));
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold"
                    >
                      <option value="cash">Efectivo / Transferencia</option>
                      <option value="card">Tarjeta (3 MSI)</option>
                    </select>
                  </div>
                  {targetPkgs.map((pkg) => {
                    const c = transferModal.packageCounts?.[pkg.id] || { adults: 0, children: 0 };
                    return (
                      <div
                        key={pkg.id}
                        className="grid items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-xs sm:grid-cols-3"
                      >
                        <div className="font-bold text-slate-800">{pkg.name}</div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">Adultos:</span>
                          <input
                            type="number"
                            min="0"
                            value={c.adults}
                            onChange={(e) => updateTransferPkg(pkg.id, 'adults', e.target.value)}
                            className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-center font-bold"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">Niños (≤10):</span>
                          <input
                            type="number"
                            min="0"
                            value={c.children}
                            onChange={(e) => updateTransferPkg(pkg.id, 'children', e.target.value)}
                            className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-center font-bold"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 text-xs">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="font-bold text-slate-700">Nuevo total del viaje ($) *</label>
                      <button
                        type="button"
                        onClick={() =>
                          setTransferModal((p) => ({
                            ...p,
                            total_amount: String(liveSug.total || 0),
                          }))
                        }
                        className="text-[10px] font-bold text-blue-700 underline"
                      >
                        Tarifa sugerida: {formatMXN(liveSug.total)}
                      </button>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={transferModal.total_amount}
                      onChange={(e) =>
                        setTransferModal((p) => ({ ...p, total_amount: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-sky-300 bg-white px-3 py-2 text-sm font-black text-slate-900"
                    />
                  </div>
                  <div className="flex flex-col justify-center space-y-1 rounded-xl bg-white p-3 border border-slate-200">
                    <div className="flex justify-between">
                      <span>Abonado transferido:</span>
                      <strong className="text-emerald-700">{formatMXN(keptPaid)}</strong>
                    </div>
                    {nextCred > 0 ? (
                      <div className="flex justify-between font-bold text-sky-700">
                        <span>Saldo a favor:</span>
                        <span>{formatMXN(nextCred)}</span>
                      </div>
                    ) : (
                      <div className="flex justify-between font-bold text-amber-800">
                        <span>Nuevo saldo pendiente:</span>
                        <span>{formatMXN(nextRem)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <input
                  type="text"
                  placeholder="Motivo del cambio (opcional, se guarda en tus notas privadas)..."
                  value={transferModal.note_reason}
                  onChange={(e) =>
                    setTransferModal((p) => ({ ...p, note_reason: e.target.value }))
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(transferModal.reset_wa_group_sent)}
                    onChange={(e) =>
                      setTransferModal((p) => ({ ...p, reset_wa_group_sent: e.target.checked }))
                    }
                  />
                  <span>Reiniciar palomita de invitación al grupo WA (para invitarlo al nuevo grupo)</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={closeTransferModal}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-sky-700 disabled:opacity-50"
                >
                  {busy ? 'Cambiando viaje...' : 'Confirmar cambio de viaje'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Modal: 💬 Grupo de WhatsApp del viaje (1 por 1 o envío rápido consecutivo a todos) */}
      {waGroupModal && (() => {
        const gTour = toursById[String(waGroupModal.tourId)] || null;
        const gDates = gTour
          ? tourDates.filter((d) => String(d.tour_id) === String(gTour.id))
          : [];
        const gDate = gDates.find((d) => String(d.id) === String(waGroupModal.dateId)) || null;
        const targetDateISO = String(gDate?.departure_date || '').slice(0, 10);

        const groupReservations = enrichedReservations.filter((r) => {
          if (r.isAbandonedClipDraft) return false;
          const st = normalizeStatus(r.status);
          if (st === 'cancelada' || st === 'cancelled' || st === 'rechazada') return false;
          if (gDate?.id && r.tour_date_id) {
            return String(r.tour_date_id) === String(gDate.id);
          }
          if (gTour?.id && String(r.tour_id) === String(gTour.id)) {
            if (!targetDateISO) return true;
            return String(r.departureDate || '').slice(0, 10) === targetDateISO;
          }
          return false;
        });

        const withPhoneList = groupReservations.filter((r) => Boolean(formatWhatsAppPhone(r.phone)));
        const pendingInviteList = withPhoneList.filter((r) => !r.wa_group_sent_at);
        const sentInviteCount = withPhoneList.length - pendingInviteList.length;

        const currentQueueRes =
          waGroupModal.queueActive && waGroupModal.queueIds[waGroupModal.queueIdx]
            ? groupReservations.find(
                (r) => String(r.id) === String(waGroupModal.queueIds[waGroupModal.queueIdx])
              ) || null
            : null;

        const handleStartQueue = (onlyPending = true) => {
          const list = onlyPending ? pendingInviteList : withPhoneList;
          if (!String(waGroupModal.groupUrl || '').trim()) {
            setErrorMsg('Pega y guarda el enlace del grupo de WhatsApp antes de iniciar los envíos.');
            return;
          }
          if (list.length === 0) {
            setFeedback('Todos los titulares con teléfono ya recibieron su invitación.');
            return;
          }
          setWaGroupModal((p) => ({
            ...p,
            queueActive: true,
            queueIds: list.map((r) => r.id),
            queueIdx: 0,
          }));
        };

        const handleQueueSendCurrent = async () => {
          if (!currentQueueRes) return;
          await sendWaGroupInviteToReservation(currentQueueRes, waGroupModal.customMessage);
          setWaGroupModal((p) => {
            if (!p) return p;
            const nextIdx = p.queueIdx + 1;
            if (nextIdx >= p.queueIds.length) {
              return { ...p, queueActive: false, queueIds: [], queueIdx: 0 };
            }
            return { ...p, queueIdx: nextIdx };
          });
        };

        const handleQueueSkipCurrent = () => {
          setWaGroupModal((p) => {
            if (!p) return p;
            const nextIdx = p.queueIdx + 1;
            if (nextIdx >= p.queueIds.length) {
              return { ...p, queueActive: false, queueIds: [], queueIdx: 0 };
            }
            return { ...p, queueIdx: nextIdx };
          });
        };

        return (
          <div
            onClick={closeWaGroupModal}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 89,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
              style={{ maxHeight: '92vh', overflowY: 'auto' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-900">
                    Invitación al grupo de WhatsApp
                  </span>
                  <h3 className="mt-1 text-lg font-black text-slate-900">
                    💬 Grupo de WhatsApp por viaje y fecha
                  </h3>
                  <p className="text-xs text-slate-500">
                    Pega el enlace de invitación una vez: se activará automáticamente en "Consultar mi reservación" y podrás enviarlo aquí a todos en fila rápida o uno por uno.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeWaGroupModal}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Cerrar
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Tour</label>
                  <select
                    value={waGroupModal.tourId}
                    onChange={(e) => {
                      const nextTId = e.target.value;
                      const tObj = toursById[String(nextTId)] || null;
                      const dList = tObj
                        ? tourDates.filter((d) => String(d.tour_id) === String(tObj.id))
                        : [];
                      const firstD = dList.find((d) => d.is_active !== false) || dList[0] || null;
                      const nextUrl = String(firstD?.whatsapp_group_url || '').trim();
                      setWaGroupModal((p) => ({
                        ...p,
                        tourId: nextTId,
                        dateId: firstD ? String(firstD.id) : '',
                        groupUrl: nextUrl,
                        customMessage: buildDefaultWaGroupMessage({
                          tourTitle: tObj?.title || '',
                          departureDate: firstD?.departure_date || '',
                          departureTime: firstD?.departure_time || '',
                          groupUrl: nextUrl,
                        }),
                        queueActive: false,
                        queueIds: [],
                        queueIdx: 0,
                      }));
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    {orderedTours.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}{t.is_active === false ? ' (Archivado)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Fecha de salida</label>
                  <select
                    value={waGroupModal.dateId}
                    onChange={(e) => {
                      const nextDId = e.target.value;
                      const dObj = gDates.find((d) => String(d.id) === String(nextDId)) || null;
                      const nextUrl = String(dObj?.whatsapp_group_url || '').trim();
                      setWaGroupModal((p) => ({
                        ...p,
                        dateId: nextDId,
                        groupUrl: nextUrl,
                        customMessage: buildDefaultWaGroupMessage({
                          tourTitle: gTour?.title || '',
                          departureDate: dObj?.departure_date || '',
                          departureTime: dObj?.departure_time || '',
                          groupUrl: nextUrl,
                        }),
                        queueActive: false,
                        queueIds: [],
                        queueIdx: 0,
                      }));
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    {gDates.length === 0 && <option value="">Sin fechas configuradas</option>}
                    {gDates.map((d) => (
                      <option key={d.id} value={d.id}>
                        {formatDateDMY(d.departure_date)}
                        {d.departure_time ? ` · ${d.departure_time}` : ''}
                        {d.whatsapp_group_url ? ' · ✓ Link listo' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Enlace del grupo */}
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                <label className="block text-[11px] font-extrabold text-emerald-950">
                  Enlace de invitación del grupo de WhatsApp
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="url"
                    placeholder="https://chat.whatsapp.com/..."
                    value={waGroupModal.groupUrl}
                    onChange={(e) =>
                      setWaGroupModal((p) => ({ ...p, groupUrl: e.target.value }))
                    }
                    className="min-w-[220px] flex-1 rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    disabled={waGroupModal.savingUrl || !waGroupModal.dateId}
                    onClick={handleSaveWaGroupUrl}
                    className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {waGroupModal.savingUrl ? 'Guardando...' : 'Guardar enlace'}
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Mensaje de invitación (se personaliza con el nombre de cada titular)
                  </label>
                  <textarea
                    rows={4}
                    value={waGroupModal.customMessage}
                    onChange={(e) =>
                      setWaGroupModal((p) => ({ ...p, customMessage: e.target.value }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {/* Barra de cola rápida consecutiva */}
              {waGroupModal.queueActive && currentQueueRes ? (
                <div className="space-y-2.5 rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                      Envío rápido {waGroupModal.queueIdx + 1} de {waGroupModal.queueIds.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setWaGroupModal((p) => ({ ...p, queueActive: false, queueIds: [], queueIdx: 0 }))
                      }
                      className="text-[11px] font-bold text-slate-600 underline"
                    >
                      Detener cola
                    </button>
                  </div>
                  <p className="text-sm font-black text-slate-900">
                    Siguiente: {currentQueueRes.holder_name} · <span className="font-mono">{currentQueueRes.phone}</span> ({currentQueueRes.totalSeats} asiento(s))
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleQueueSendCurrent}
                      className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700"
                    >
                      Abrir WhatsApp y pasar al siguiente →
                    </button>
                    <button
                      type="button"
                      onClick={handleQueueSkipCurrent}
                      className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Saltar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <span className="text-slate-700">
                    Titulares con WhatsApp: <strong>{withPhoneList.length}</strong> · Enviados:{' '}
                    <strong className="text-emerald-700">{sentInviteCount}</strong> · Pendientes:{' '}
                    <strong className="text-amber-700">{pendingInviteList.length}</strong>
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {pendingInviteList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleStartQueue(true)}
                        className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700"
                      >
                        🚀 Enviar a todos los pendientes ({pendingInviteList.length})
                      </button>
                    )}
                    {withPhoneList.length > 0 && pendingInviteList.length === 0 && (
                      <button
                        type="button"
                        onClick={() => handleStartQueue(false)}
                        className="rounded-xl border border-emerald-300 bg-white px-3.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50"
                      >
                        Reenviar a todos ({withPhoneList.length})
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Lista individual */}
              <div className="space-y-2">
                {groupReservations.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                    No hay reservaciones activas registradas para esta fecha.
                  </p>
                ) : (
                  groupReservations.map((r) => {
                    const hasPh = Boolean(formatWhatsAppPhone(r.phone));
                    const isSent = Boolean(r.wa_group_sent_at);
                    return (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-bold text-slate-500">
                              {r.folio}
                            </span>
                            <span className="font-bold text-slate-900">{r.holder_name}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              {r.totalSeats} lugar(es)
                            </span>
                            {isSent && (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                ✓ Enviado
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {hasPh ? `WhatsApp: ${r.phone}` : 'Sin teléfono registrado'}
                            {r.displayContactName ? ` · Contacto: ${r.displayContactName}` : ''}
                          </p>
                        </div>
                        {hasPh && (
                          <button
                            type="button"
                            onClick={() =>
                              sendWaGroupInviteToReservation(r, waGroupModal.customMessage)
                            }
                            className={`rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                              isSent
                                ? 'border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                : 'bg-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            {isSent ? 'Reenviar' : 'Enviar invitación'}
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Visor de comprobante o imagen (imagen o PDF) */}
      {previewModal.url && (
        <div
          onClick={closePreviewModal}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 95,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl space-y-3 rounded-2xl bg-white p-5"
            style={{ maxHeight: '90vh', overflowY: 'auto' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-900">{previewModal.title}</span>
              <div className="flex items-center gap-2">
                {!isPdfUrl(previewModal.url) && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPreviewZoom((z) => Math.max(0.5, z - 0.25))}
                      className="rounded-lg border px-2.5 py-1 text-xs font-semibold"
                    >
                      -
                    </button>
                    <span className="text-xs font-semibold">
                      {Math.round(previewZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewZoom((z) => Math.min(3, z + 0.25))}
                      className="rounded-lg border px-2.5 py-1 text-xs font-semibold"
                    >
                      +
                    </button>
                  </>
                )}
                <a
                  href={previewModal.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Abrir aparte
                </a>
                <button
                  type="button"
                  onClick={closePreviewModal}
                  className="rounded-lg bg-slate-900 px-3 py-1 text-xs font-semibold text-white"
                >
                  Cerrar
                </button>
              </div>
            </div>
            <div className="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
              {isPdfUrl(previewModal.url) ? (
                <iframe
                  src={previewModal.url}
                  title={previewModal.title}
                  className="h-[70vh] w-full rounded-lg bg-white"
                />
              ) : (
                <img
                  src={previewModal.url}
                  alt={previewModal.title}
                  style={{ transform: `scale(${previewZoom})`, transformOrigin: 'top left' }}
                  className="max-w-full"
                />
              )}
            </div>
          </div>
        </div>
      )}
        </>,
        document.body
      )}
    </div>
  );
}
