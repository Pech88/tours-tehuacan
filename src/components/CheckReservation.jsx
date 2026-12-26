import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase, BRAND_INFO, getBankAccountById } from '../lib/supabase';
import {
  calculateReservationPricing,
  calculateMultiPackagePricing,
  calculateExtraLodging,
  formatMXN,
  normalizeTourPackages,
  tourHasLodging,
  tourOffers3MSI,
  getReservationPaymentMethod,
  formatPaymentMethodLabel,
  getDateCapacityInfo,
  getSingleAdultLodgingPolicy,
  buildDefaultRoomArrangement,
  rebalanceRoomsForCount,
  canAdjustRoomOccupancy,
  adjustRoomOccupancyAuto,
  validateRoomArrangement,
  getRoomTypeLabel,
  formatPackageSelectionsSummary,
  formatRoomArrangementSummary,
  normalizePromoCode,
} from '../lib/pricing';
import {
  generateBoardingPassDataUrl,
  generateStoryShareDataUrl,
  buildReservationDirectLink,
  buildWhatsAppConfirmationUrl,
  copyTextReliable,
  downloadImageReliable,
  shareImageReliable,
} from '../lib/ticketGenerator';
import {
  downloadContractPdf,
  formatDateES,
  formatHotelStars,
} from '../lib/contractGenerator';

const CHECK_DRAFT_KEY = 'tt_check_draft_v1';
const CHECK_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

function readCheckDraft() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CHECK_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > CHECK_DRAFT_TTL_MS) {
      localStorage.removeItem(CHECK_DRAFT_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCheckDraft(payload) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CHECK_DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

function clearCheckDraftStorage() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(CHECK_DRAFT_KEY);
  } catch {
    // ignore
  }
}

function isPastDate(dateStr) {
  if (!dateStr) return false;
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const todayStr = `${y}-${m}-${day}`;
  return String(dateStr).slice(0, 10) < todayStr;
}

function cleanSpaces(str) {
  return String(str || '').replace(/\s+/g, ' ').trim();
}

function joinFullName(firstName, lastName) {
  return cleanSpaces(`${cleanSpaces(firstName)} ${cleanSpaces(lastName)}`);
}

function splitFullName(rawName) {
  const cleaned = cleanSpaces(rawName);
  if (!cleaned) return { firstName: '', lastName: '' };
  const parts = cleaned.split(' ');
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  if (parts.length === 2) return { firstName: parts[0], lastName: parts[1] };
  return {
    firstName: parts.slice(0, parts.length - 2).join(' '),
    lastName: parts.slice(parts.length - 2).join(' '),
  };
}

function splitAttendeeTag(rawStr) {
  const cleaned = cleanSpaces(rawStr);
  const match = cleaned.match(/^(.*?)\s*(\([^()]+\))$/);
  if (match && match[1].trim()) {
    return { baseName: match[1].trim(), tag: match[2].trim() };
  }
  return { baseName: cleaned, tag: '' };
}

function parseAttendeeForEdit(rawStr) {
  const { baseName, tag } = splitAttendeeTag(rawStr);
  const { firstName, lastName } = splitFullName(baseName);
  return { firstName, lastName, tag };
}

function composeAttendeeFromEdit(item) {
  const full = joinFullName(item?.firstName, item?.lastName);
  const tag = cleanSpaces(item?.tag);
  if (!full) return '';
  return tag ? `${full} ${tag}` : full;
}

function normalizePhone10(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('521')) {
    digits = digits.slice(3);
  } else if (digits.length === 12 && digits.startsWith('52')) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 10);
}

function splitEmergencyContact(raw) {
  const cleaned = cleanSpaces(raw);
  if (!cleaned) return { name: '', phone: '' };
  const digits = cleaned.replace(/\D/g, '');
  const phone10 = digits.length >= 10 ? normalizePhone10(digits.slice(-12)) : '';
  const nameOnly = cleaned
    .replace(/[+()\d\s-]{10,}/g, ' ')
    .replace(/[\s·-]+$/g, '')
    .replace(/^[\s·-]+/g, '')
    .trim();
  return { name: nameOnly, phone: phone10 };
}

function formatEmergencyContact(name, phone) {
  const cleanName = cleanSpaces(name);
  const cleanPhone = normalizePhone10(phone);
  if (cleanName && cleanPhone) return `${cleanName} - ${cleanPhone}`;
  return cleanName || cleanPhone || '';
}

const EMAIL_TYPO_DOMAINS = {
  'gmial.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gimail.com': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.om': 'gmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'hotmai.com': 'hotmail.com',
  'hotamil.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'hotmail.cm': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outloo.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'yaho.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'icloud.con': 'icloud.com',
  'live.con': 'live.com',
};

function detectEmailTypo(emailStr) {
  const clean = String(emailStr || '').trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) return null;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (EMAIL_TYPO_DOMAINS[domain]) {
    return `${local}@${EMAIL_TYPO_DOMAINS[domain]}`;
  }
  return null;
}

function isValidEmailBasic(emailStr) {
  const clean = String(emailStr || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

function parseClipReceipt(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str.startsWith('clip:')) return null;
  const [paymentRequestId, receiptNo = ''] = str.slice(5).split('|');
  if (!paymentRequestId) return null;
  return {
    paymentRequestId: paymentRequestId.trim(),
    receiptNo: receiptNo.trim(),
  };
}

function readClipReturnParam() {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    return String(params.get('clip_return') || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

function stripClipReturnParamFromUrl() {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('clip_return')) {
      url.searchParams.delete('clip_return');
      window.history.replaceState(window.history.state || null, '', url.pathname + url.search);
    }
  } catch {
    // ignore
  }
}

export default function CheckReservation({
  initialQuery = '',
  initialMode = 'consult', // 'consult' | 'abono'
  tours = [],
  tourDates = [],
  reservations = [],
  promoCodes = [],
  mediaList = [],
  activeTicketTemplateId = '',
  activeBankAccountId = 'maria',
  onBackHome,
  navHistory,
  onDataUpdated,
}) {
  const autoSearchedRef = useRef('');
  const [savedDraft] = useState(() => readCheckDraft());
  const cleanInitialProp = String(initialQuery || '').trim().toUpperCase();
  const draftMatchesMode = Boolean(
    savedDraft &&
      (savedDraft.entryMode
        ? savedDraft.entryMode === initialMode
        : initialMode !== 'abono' || savedDraft.activeSubView === 'abono')
  );
  const draftMatchesInitial = Boolean(
    savedDraft &&
      savedDraft.folio &&
      draftMatchesMode &&
      (!cleanInitialProp || String(savedDraft.folio).toUpperCase() === cleanInitialProp)
  );
  const effectiveInitialFolio =
    cleanInitialProp ||
    (draftMatchesInitial ? String(savedDraft?.folio || '').trim().toUpperCase() : '');

  const [step, setStep] = useState(1); // 1: Ingresar folio · 2: Panel de la reservación
  const [activeSubView, setActiveSubView] = useState(() => {
    if (draftMatchesInitial && ['overview', 'abono', 'edit'].includes(savedDraft.activeSubView)) {
      return savedDraft.activeSubView;
    }
    return initialMode === 'abono' ? 'abono' : 'overview';
  }); // 'overview' | 'abono' | 'edit'
  const [abonoCompactMode, setAbonoCompactMode] = useState(() => {
    if (initialMode !== 'abono') return false;
    if (draftMatchesInitial && savedDraft.activeSubView && savedDraft.activeSubView !== 'abono') {
      return false;
    }
    return true;
  });

  const [folioInput, setFolioInput] = useState(effectiveInitialFolio);
  const [selectedReservation, setSelectedReservation] = useState(null);
  const [payments, setPayments] = useState([]);

  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Campos editables permitidos (sin CURP, con etiquetas protegidas y campos separados)
  const [editEmail, setEditEmail] = useState('');
  const [editEmergencyName, setEditEmergencyName] = useState('');
  const [editEmergencyPhone, setEditEmergencyPhone] = useState('');
  const [editAttendeeItems, setEditAttendeeItems] = useState([]);
  const [editDirty, setEditDirty] = useState(false);
  const [savingChanges, setSavingChanges] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [lastAddedSeatsSaved, setLastAddedSeatsSaved] = useState(0);

  // Estados para agregar más personas y reacomodar habitaciones respetando tarifas originales
  const [addedPackageCounts, setAddedPackageCounts] = useState({});
  const [addedLapInfants, setAddedLapInfants] = useState(0);
  const [addedAttendeeEntries, setAddedAttendeeEntries] = useState([]);
  const [addedLapEntries, setAddedLapEntries] = useState([]);
  const [editRoomArrangement, setEditRoomArrangement] = useState([]);
  const [editSingleAdultRoomMode, setEditSingleAdultRoomMode] = useState('shared');

  // Envío de nuevo abono
  const [abonoAmount, setAbonoAmount] = useState(() =>
    draftMatchesInitial ? String(savedDraft.abonoAmount || '') : ''
  );
  const [abonoFile, setAbonoFile] = useState(null);
  const [abonoFileInputKey, setAbonoFileInputKey] = useState(0);
  const [uploadingAbono, setUploadingAbono] = useState(false);
  const [abonoSuccess, setAbonoSuccess] = useState(null);
  const [abonoConfirmModalOpen, setAbonoConfirmModalOpen] = useState(false);
  const [abonoError, setAbonoError] = useState('');
  const [copiedField, setCopiedField] = useState('');
  const clipReturnHintRef = useRef(readClipReturnParam());
  const [verifyingClip, setVerifyingClip] = useState(false);
  const [clipBanner, setClipBanner] = useState(null);
  const [creatingClipAbono, setCreatingClipAbono] = useState(false);
  const [abonoManualFallback, setAbonoManualFallback] = useState(false);

  // Documentos generados en vivo (Pase de abordar, Historia 9:16 y Contrato PDF)
  const [boardingPassUrl, setBoardingPassUrl] = useState('');
  const [loadingPass, setLoadingPass] = useState(false);
  const [storyShareUrl, setStoryShareUrl] = useState('');
  const [generatingStory, setGeneratingStory] = useState(false);
  const [downloadingContract, setDownloadingContract] = useState(false);

  const activeBankAccount = useMemo(
    () => getBankAccountById(activeBankAccountId),
    [activeBankAccountId]
  );

  const handleCopyText = async (value, fieldKey) => {
    const ok = await copyTextReliable(String(value || ''));
    if (ok) {
      setCopiedField(fieldKey);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === fieldKey ? '' : prev));
      }, 1800);
    }
  };

  // Helpers de navegación sincronizados con History API real
  const resetToSearchStepDirect = () => {
    clearCheckDraftStorage();
    setStep(1);
    setSelectedReservation(null);
    setFolioInput('');
    setAbonoAmount('');
    setEditDirty(false);
    setSearchError('');
    setAbonoCompactMode(initialMode === 'abono');
    setActiveSubView(initialMode === 'abono' ? 'abono' : 'overview');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackToOtherFolio = () => {
    if (navHistory) {
      navHistory.popTo('check:step:2', resetToSearchStepDirect);
    } else {
      resetToSearchStepDirect();
    }
  };

  const switchCheckSubView = (nextView) => {
    if (nextView === activeSubView) return;
    const prevView = activeSubView;
    navHistory?.push('check:subview', () => {
      setActiveSubView(prevView);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    setActiveSubView(nextView);
  };

  const handleGoToFullReservation = () => {
    navHistory?.push('check:fullReservation', () => {
      setAbonoCompactMode(true);
      setActiveSubView('abono');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    setAbonoCompactMode(false);
    setActiveSubView('overview');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Sincronizar sub-vista solo cuando initialMode cambia explícitamente después del montaje
  const prevInitialModeRef = useRef(initialMode);
  useEffect(() => {
    if (prevInitialModeRef.current !== initialMode) {
      prevInitialModeRef.current = initialMode;
      setActiveSubView(initialMode === 'abono' ? 'abono' : 'overview');
      setAbonoCompactMode(initialMode === 'abono');
    }
  }, [initialMode]);

  const linkedTour = useMemo(() => {
    if (!selectedReservation) return null;
    return tours.find((t) => String(t.id) === String(selectedReservation.tour_id)) || null;
  }, [selectedReservation, tours]);

  const linkedDate = useMemo(() => {
    if (!selectedReservation) return null;
    if (selectedReservation.tour_date_id) {
      const byId = tourDates.find(
        (d) => String(d.id) === String(selectedReservation.tour_date_id)
      );
      if (byId) return byId;
    }
    const targetDate = String(
      selectedReservation.selected_departure_date || selectedReservation.departure_date || ''
    ).slice(0, 10);
    return (
      tourDates.find(
        (d) =>
          String(d.tour_id) === String(selectedReservation.tour_id) &&
          String(d.departure_date || '').slice(0, 10) === targetDate
      ) || null
    );
  }, [selectedReservation, tourDates]);

  const ticketTemplateUrl = useMemo(() => {
    if (activeTicketTemplateId === 'none') return '';
    if (activeTicketTemplateId) {
      const chosen = mediaList.find(
        (m) =>
          String(m.id) === String(activeTicketTemplateId) &&
          m.media_type === 'ticket_template' &&
          m.is_active !== false
      );
      if (chosen?.file_url) return chosen.file_url;
    }
    const found = mediaList.find(
      (m) => m.media_type === 'ticket_template' && m.is_active !== false
    );
    return found?.file_url || '';
  }, [mediaList, activeTicketTemplateId]);

  const linkedTourImageUrl = useMemo(() => {
    if (!linkedTour) return '';
    if (linkedTour.card_media_id) {
      const found = mediaList.find((m) => String(m.id) === String(linkedTour.card_media_id));
      if (found?.file_url) return found.file_url;
    }
    return linkedTour.image_url || '';
  }, [linkedTour, mediaList]);

  const loadPaymentsForReservation = async (reservationId) => {
    if (!reservationId) {
      setPayments([]);
      return [];
    }
    const { data, error } = await supabase
      .from('reservation_payments')
      .select('*')
      .eq('reservation_id', reservationId)
      .order('created_at', { ascending: false });

    if (!error) {
      const list = data || [];
      setPayments(list);
      return list;
    }
    return [];
  };

  const handleVerifyClipPayments = async (resObj, returnHint = '') => {
    const target = resObj || selectedReservation;
    if (!target?.id) return;
    setVerifyingClip(true);
    try {
      const resp = await fetch('/api/clip-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reservationId: target.id,
          folio: target.folio,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok) {
        const confirmedItems = (Array.isArray(json.results) ? json.results : []).filter(
          (r) => r?.confirmed
        );
        if (confirmedItems.length > 0) {
          const { data: freshRes } = await supabase
            .from('reservations')
            .select('*')
            .eq('id', target.id)
            .single();
          if (freshRes) {
            setSelectedReservation(freshRes);
          }
          try {
            localStorage.removeItem('tt_booking_draft_v1');
          } catch {
            // ignore
          }
          await loadPaymentsForReservation(target.id);
          if (onDataUpdated) await onDataUpdated();

          const totalNewAmt = confirmedItems.reduce((s, r) => s + (Number(r.amount) || 0), 0);
          const recNo = confirmedItems[0]?.receiptNo || '';
          setClipBanner({
            type: 'success',
            title: `✓ ¡Pago con tarjeta confirmado (${formatMXN(totalNewAmt)})!`,
            text: recNo
              ? `Tu pago en Clip (Recibo #${recNo}) quedó aplicado automáticamente a tu saldo y tu Pase de Abordar ya está actualizado.`
              : 'Tu pago en Clip quedó aplicado automáticamente a tu saldo y tu Pase de Abordar ya está actualizado.',
          });
          return;
        }

        if (returnHint === 'error') {
          setClipBanner({
            type: 'error',
            title: 'Pago con tarjeta no completado',
            text: 'El cargo no se completó o fue cancelado en Clip. No se realizó ningún cobro y puedes intentarlo de nuevo cuando gustes.',
          });
        } else if (returnHint === 'success' || returnHint === 'pending') {
          setClipBanner({
            type: 'pending',
            title: 'Pago en validación con Clip',
            text: 'Estamos esperando la confirmación final de Clip. Si ya terminaste tu pago, toca "Verificar pago ahora" en unos segundos.',
          });
        } else if (!returnHint && (json.checkedCount || 0) > 0) {
          await loadPaymentsForReservation(target.id);
          setClipBanner({
            type: 'pending',
            title: 'Pago con tarjeta aún pendiente',
            text: 'Clip todavía no reporta este cobro como completado. Si aún no pagas, puedes generar un nuevo pago en "Registrar un abono".',
          });
        }
      }
    } catch {
      if (returnHint) {
        setClipBanner({
          type: 'pending',
          title: 'Verificación en proceso',
          text: 'Si ya completaste tu pago en Clip, toca "Verificar pago ahora" en unos segundos para actualizar tu saldo.',
        });
      }
    } finally {
      setVerifyingClip(false);
    }
  };

  const openFoundReservation = async (res, preserveDraftIfSame = false) => {
    const existingDraft = preserveDraftIfSame ? readCheckDraft() : null;
    const sameDraft = Boolean(
      existingDraft &&
        String(existingDraft.folio || '').toUpperCase() === String(res.folio || '').toUpperCase()
    );

    setSelectedReservation(res);
    const seatsCount =
      Number(res.seats) ||
      (Number(res.adult_seats || 0) + Number(res.child_seats || 0)) ||
      1;
    const lapCount = Math.max(0, Number(res.lap_infants) || 0);
    const baseNames = Array.isArray(res.attendee_names) ? [...res.attendee_names] : [];
    const targetLen = Math.max(seatsCount, baseNames.length, seatsCount + lapCount);
    while (baseNames.length < seatsCount) baseNames.push('');
    const slicedNames = baseNames.slice(0, targetLen);

    const parsedDefaultItems = slicedNames.map((n) => parseAttendeeForEdit(n));
    const parsedDefaultEmergency = splitEmergencyContact(res.emergency_contact || '');

    if (sameDraft && existingDraft.editDirty) {
      setEditEmail(String(existingDraft.editEmail ?? res.email ?? '').replace(/\s+/g, ''));
      if (
        existingDraft.editEmergencyName !== undefined ||
        existingDraft.editEmergencyPhone !== undefined
      ) {
        setEditEmergencyName(existingDraft.editEmergencyName || '');
        setEditEmergencyPhone(normalizePhone10(existingDraft.editEmergencyPhone || ''));
      } else {
        const legacyEm = splitEmergencyContact(existingDraft.editEmergencyContact ?? res.emergency_contact ?? '');
        setEditEmergencyName(legacyEm.name);
        setEditEmergencyPhone(legacyEm.phone);
      }

      if (
        Array.isArray(existingDraft.editAttendeeItems) &&
        existingDraft.editAttendeeItems.length === parsedDefaultItems.length
      ) {
        setEditAttendeeItems(
          existingDraft.editAttendeeItems.map((it, idx) => ({
            firstName: String(it?.firstName || ''),
            lastName: String(it?.lastName || ''),
            tag: parsedDefaultItems[idx]?.tag || String(it?.tag || ''),
          }))
        );
      } else if (
        Array.isArray(existingDraft.editAttendeeNames) &&
        existingDraft.editAttendeeNames.length === parsedDefaultItems.length
      ) {
        setEditAttendeeItems(
          existingDraft.editAttendeeNames.map((n, idx) => {
            const p = parseAttendeeForEdit(n);
            return { ...p, tag: parsedDefaultItems[idx]?.tag || p.tag };
          })
        );
      } else {
        setEditAttendeeItems(parsedDefaultItems);
      }
      setEditDirty(true);
    } else {
      setEditEmail(String(res.email || '').replace(/\s+/g, ''));
      setEditEmergencyName(parsedDefaultEmergency.name);
      setEditEmergencyPhone(parsedDefaultEmergency.phone);
      setEditAttendeeItems(parsedDefaultItems);
      setEditDirty(false);
    }

    setAddedPackageCounts({});
    setAddedLapInfants(0);
    setAddedAttendeeEntries([]);
    setAddedLapEntries([]);
    setLastAddedSeatsSaved(0);
    if (Array.isArray(res.room_arrangement) && res.room_arrangement.length > 0) {
      setEditRoomArrangement(
        res.room_arrangement.map((r, idx) => ({
          room_number: idx + 1,
          occupancy: Number(r?.occupancy) || 1,
          mode: r?.mode || 'private',
          notes: String(r?.notes || ''),
        }))
      );
      setEditSingleAdultRoomMode(res.room_arrangement[0]?.mode === 'private' ? 'private' : 'shared');
    } else {
      setEditRoomArrangement([]);
      setEditSingleAdultRoomMode(
        String(res.room_summary || '').toLowerCase().includes('exclusiva') ? 'private' : 'shared'
      );
    }

    setSaveMessage('');
    setSaveError('');
    setAbonoSuccess(null);
    setAbonoError('');
    setAbonoAmount(sameDraft ? String(existingDraft.abonoAmount || '') : '');
    setAbonoFile(null);
    setStoryShareUrl('');
    setClipBanner(null);
    setAbonoManualFallback(false);
    setStep(2);
    const loadedPays = await loadPaymentsForReservation(res.id);
    const pendingHint = clipReturnHintRef.current;
    if (pendingHint) {
      clipReturnHintRef.current = '';
      stripClipReturnParamFromUrl();
    }
    const hasPendingClip = (loadedPays || []).some(
      (p) => p?.status === 'pending' && String(p?.receipt_url || '').startsWith('clip:')
    );
    if (pendingHint || hasPendingClip) {
      handleVerifyClipPayments(res, pendingHint);
    }
    if (!preserveDraftIfSame) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSearch = async (e, overrideFolio, preserveDraft = false) => {
    if (e) e.preventDefault();
    const raw = String(overrideFolio !== undefined ? overrideFolio : folioInput || '')
      .trim()
      .toUpperCase();
    setSearchError('');

    if (!raw || raw.length < 4) {
      setSearchError('Ingresa tu número de folio (por ejemplo TT-2026-7K4M9P).');
      return;
    }

    setLoadingSearch(true);
    try {
      const { data, error } = await supabase
        .from('reservations')
        .select('*')
        .ilike('folio', raw)
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) throw error;

      const found = Array.isArray(data) && data.length > 0 ? data[0] : null;
      if (!found) {
        if (preserveDraft) {
          clearCheckDraftStorage();
        }
        setSearchError(
          'No encontramos ninguna reservación con ese folio. Verifica que esté bien escrito o solicítalo por WhatsApp.'
        );
        return;
      }

      if (e && step !== 2) {
        navHistory?.push('check:step:2', resetToSearchStepDirect);
      }
      await openFoundReservation(found, preserveDraft);
    } catch (err) {
      setSearchError(err?.message || 'Ocurrió un problema al consultar el folio.');
    } finally {
      setLoadingSearch(false);
    }
  };

  // Abrir automáticamente si llega con ?folio=... O si tenía una consulta/abono en progreso del mismo modo antes de recargar
  useEffect(() => {
    const target = String(
      initialQuery || (draftMatchesInitial ? savedDraft?.folio : '') || ''
    )
      .trim()
      .toUpperCase();
    if (target && autoSearchedRef.current !== target) {
      autoSearchedRef.current = target;
      setFolioInput(target);
      const shouldPreserve = Boolean(
        draftMatchesInitial &&
          savedDraft &&
          String(savedDraft.folio || '').toUpperCase() === target
      );
      handleSearch(null, target, shouldPreserve);
    }
  }, [initialQuery]);

  // Guardar progreso de consulta / abono / edición automáticamente en localStorage
  useEffect(() => {
    if (step !== 2 || !selectedReservation?.folio) return;
    writeCheckDraft({
      folio: selectedReservation.folio,
      entryMode: initialMode,
      activeSubView,
      abonoAmount,
      editDirty,
      editEmail: editDirty ? editEmail : '',
      editEmergencyName: editDirty ? editEmergencyName : '',
      editEmergencyPhone: editDirty ? editEmergencyPhone : '',
      editAttendeeItems: editDirty ? editAttendeeItems : [],
      savedAt: Date.now(),
    });
  }, [
    step,
    selectedReservation?.folio,
    initialMode,
    activeSubView,
    abonoAmount,
    editDirty,
    editEmail,
    editEmergencyName,
    editEmergencyPhone,
    editAttendeeItems,
  ]);

  const pricingSummary = useMemo(() => {
    if (!selectedReservation) return null;
    return calculateReservationPricing({
      tour: {
        normal_price: selectedReservation.adult_unit_price || selectedReservation.total_amount || 0,
        client_price:
          selectedReservation.child_unit_price || selectedReservation.adult_unit_price || 0,
      },
      adultSeats: selectedReservation.adult_seats ?? selectedReservation.seats ?? 1,
      childSeats: selectedReservation.child_seats ?? 0,
      lapInfants: selectedReservation.lap_infants ?? 0,
      hasValidPromoCode: Boolean(selectedReservation.promo_code_used),
      totalPaid: selectedReservation.total_paid ?? 0,
    });
  }, [selectedReservation]);

  const effectiveTotal = useMemo(() => {
    if (!selectedReservation) return 0;
    const savedTotal = Number(selectedReservation.total_amount);
    if (!Number.isNaN(savedTotal) && savedTotal > 0) return savedTotal;
    return pricingSummary?.totalAmount || 0;
  }, [selectedReservation, pricingSummary]);

  const effectivePaid = Number(selectedReservation?.total_paid || 0);
  const remainingAmount = Math.max(0, effectiveTotal - effectivePaid);
  const creditAmount = Math.max(0, effectivePaid - effectiveTotal);
  const isPaidInFull = effectiveTotal > 0 && remainingAmount === 0;
  const paidPercent =
    effectiveTotal > 0 ? Math.min(100, Math.round((effectivePaid / effectiveTotal) * 100)) : 0;

  const departureDateVal =
    selectedReservation?.selected_departure_date || selectedReservation?.departure_date || '';
  const tripConcluded = isPastDate(departureDateVal);

  // ============================================================================
  // LÓGICA PARA AGREGAR PERSONAS Y REACOMODAR HABITACIONES (RESPETANDO TARIFAS)
  // ============================================================================
  const dateCapacityInfo = useMemo(() => {
    if (!linkedDate) {
      return { totalSeats: 0, occupiedSeats: 0, availableSeats: null, hasLimit: false, isSoldOut: false };
    }
    return getDateCapacityInfo(linkedDate, reservations);
  }, [linkedDate, reservations]);

  const effectiveEditTour = useMemo(() => {
    if (linkedTour) return linkedTour;
    if (!selectedReservation) return null;
    const savedPkgs = Array.isArray(selectedReservation.package_selections)
      ? selectedReservation.package_selections
      : [];
    const fallbackAdult = Number(selectedReservation.adult_unit_price) || 0;
    const fallbackChild = Number(selectedReservation.child_unit_price) || fallbackAdult;
    const hasLodge = Boolean(
      selectedReservation.hotel_name ||
        selectedReservation.room_summary ||
        (Array.isArray(selectedReservation.room_arrangement) &&
          selectedReservation.room_arrangement.length > 0)
    );
    return {
      id: selectedReservation.tour_id || 'virtual',
      title: selectedReservation.tour_title || 'Viaje',
      has_lodging: hasLodge,
      lodging_cost_per_person: 0,
      normal_price: fallbackAdult,
      client_price: fallbackChild,
      packages:
        savedPkgs.length > 0
          ? savedPkgs.map((p, idx) => ({
              id: String(p.package_id || `pkg_${idx + 1}`),
              name: p.package_name || 'Tarifa general',
              card_price: Number(p.adult_unit_price) || fallbackAdult,
              cash_price: Number(p.adult_unit_price) || fallbackAdult,
              client_price: Number(p.child_unit_price || p.adult_unit_price) || fallbackChild,
              min_deposit_per_seat: Number(p.min_deposit_per_seat) || 0,
              includes_lodging: p.includes_lodging !== false && hasLodge,
            }))
          : [
              {
                id: 'default',
                name: 'Tarifa general',
                card_price: fallbackAdult,
                cash_price: fallbackAdult,
                client_price: fallbackChild,
                min_deposit_per_seat: 0,
                includes_lodging: hasLodge,
              },
            ],
    };
  }, [linkedTour, selectedReservation]);

  const editTourPackages = useMemo(
    () => normalizeTourPackages(effectiveEditTour),
    [effectiveEditTour]
  );
  const editTourHasMultiplePackages = editTourPackages.length > 1;
  const editTourHasLodging = useMemo(
    () => tourHasLodging(effectiveEditTour),
    [effectiveEditTour]
  );

  const originalPaymentMethod = useMemo(
    () => getReservationPaymentMethod(selectedReservation),
    [selectedReservation]
  );

  const originalPromoCode = useMemo(
    () => String(selectedReservation?.promo_code_used || '').trim().toUpperCase(),
    [selectedReservation]
  );

  // Respetar el código de descuento original aunque haya vencido o esté pausado hoy
  const originalPromoObj = useMemo(() => {
    if (!originalPromoCode) return null;
    const found = (Array.isArray(promoCodes) ? promoCodes : []).find(
      (c) => String(c?.code || '').trim().toUpperCase() === originalPromoCode
    );
    if (found) {
      return normalizePromoCode({ ...found, is_active: true });
    }
    return normalizePromoCode({
      code: originalPromoCode,
      benefit_type: 'client_price',
      discount_amount: 0,
      is_active: true,
    });
  }, [originalPromoCode, promoCodes]);

  const origPackageMap = useMemo(() => {
    const counts = {};
    const savedUnitMap = {};
    editTourPackages.forEach((pkg) => {
      counts[pkg.id] = { adults: 0, children: 0 };
    });
    if (!selectedReservation || editTourPackages.length === 0) {
      return { counts, savedUnitMap };
    }

    const savedPkgs = Array.isArray(selectedReservation.package_selections)
      ? selectedReservation.package_selections
      : [];

    if (savedPkgs.length > 0) {
      savedPkgs.forEach((sp) => {
        let matchPkg =
          editTourPackages.find((p) => String(p.id) === String(sp.package_id)) ||
          editTourPackages.find(
            (p) =>
              String(p.name || '').trim().toLowerCase() ===
              String(sp.package_name || '').trim().toLowerCase()
          );
        if (!matchPkg && editTourPackages.length === 1) {
          matchPkg = editTourPackages[0];
        }
        if (matchPkg) {
          const a = Math.max(0, Number(sp.adults) || 0);
          const c = Math.max(0, Number(sp.children) || 0);
          counts[matchPkg.id] = {
            adults: (counts[matchPkg.id]?.adults || 0) + a,
            children: (counts[matchPkg.id]?.children || 0) + c,
          };
          savedUnitMap[matchPkg.id] = {
            adult_unit_price: a > 0 && Number(sp.adult_unit_price) > 0 ? Number(sp.adult_unit_price) : null,
            child_unit_price: c > 0 && Number(sp.child_unit_price) > 0 ? Number(sp.child_unit_price) : null,
          };
        }
      });
    } else {
      const firstId = editTourPackages[0].id;
      const origA = Math.max(
        0,
        Number(selectedReservation.adult_seats ?? selectedReservation.seats ?? 1) || 0
      );
      const origC = Math.max(0, Number(selectedReservation.child_seats) || 0);
      counts[firstId] = { adults: origA, children: origC };
      savedUnitMap[firstId] = {
        adult_unit_price:
          origA > 0 && Number(selectedReservation.adult_unit_price) > 0
            ? Number(selectedReservation.adult_unit_price)
            : null,
        child_unit_price:
          origC > 0 && Number(selectedReservation.child_unit_price) > 0
            ? Number(selectedReservation.child_unit_price)
            : null,
      };
    }

    return { counts, savedUnitMap };
  }, [selectedReservation, editTourPackages]);

  const origLapInfants = Math.max(0, Number(selectedReservation?.lap_infants) || 0);

  const combinedPackageCounts = useMemo(() => {
    const out = {};
    editTourPackages.forEach((pkg) => {
      const orig = origPackageMap.counts[pkg.id] || { adults: 0, children: 0 };
      const add = addedPackageCounts[pkg.id] || { adults: 0, children: 0 };
      out[pkg.id] = {
        adults: orig.adults + Math.max(0, Number(add.adults) || 0),
        children: orig.children + Math.max(0, Number(add.children) || 0),
      };
    });
    return out;
  }, [editTourPackages, origPackageMap.counts, addedPackageCounts]);

  const editPeopleTotals = useMemo(() => {
    let origAdults = 0;
    let origChildren = 0;
    let origLodgingAdults = 0;
    let origLodgingChildren = 0;
    let addAdults = 0;
    let addChildren = 0;
    let newLodgingAdults = 0;
    let newLodgingChildren = 0;

    editTourPackages.forEach((pkg) => {
      const orig = origPackageMap.counts[pkg.id] || { adults: 0, children: 0 };
      const add = addedPackageCounts[pkg.id] || { adults: 0, children: 0 };
      const aAdd = Math.max(0, Number(add.adults) || 0);
      const cAdd = Math.max(0, Number(add.children) || 0);
      origAdults += orig.adults;
      origChildren += orig.children;
      addAdults += aAdd;
      addChildren += cAdd;
      if (editTourHasLodging && pkg.includes_lodging !== false) {
        origLodgingAdults += orig.adults;
        origLodgingChildren += orig.children;
        newLodgingAdults += orig.adults + aAdd;
        newLodgingChildren += orig.children + cAdd;
      }
    });

    const totalAdults = origAdults + addAdults;
    const totalChildren = origChildren + addChildren;
    const totalPaidSeats = totalAdults + totalChildren;
    const addedPaidSeats = addAdults + addChildren;
    const totalLapInfants = origLapInfants + Math.max(0, Number(addedLapInfants) || 0);

    const origLodgingSeats = origLodgingAdults + origLodgingChildren;
    const origHasLodging = editTourHasLodging && origLodgingSeats > 0;
    const origLodgingPeople = origHasLodging ? origLodgingSeats + origLapInfants : 0;

    const newLodgingSeats = newLodgingAdults + newLodgingChildren;
    const newHasLodging = editTourHasLodging && newLodgingSeats > 0;
    const newLodgingPeople = newHasLodging ? newLodgingSeats + totalLapInfants : 0;

    return {
      origAdults,
      origChildren,
      addAdults,
      addChildren,
      addedPaidSeats,
      totalAdults,
      totalChildren,
      totalPaidSeats,
      totalLapInfants,
      origLodgingAdults,
      origLodgingChildren,
      origHasLodging,
      origLodgingPeople,
      newLodgingAdults,
      newLodgingChildren,
      newHasLodging,
      newLodgingPeople,
    };
  }, [
    editTourPackages,
    origPackageMap.counts,
    addedPackageCounts,
    editTourHasLodging,
    origLapInfants,
    addedLapInfants,
  ]);

  const editSingleAdultPolicy = useMemo(
    () =>
      getSingleAdultLodgingPolicy({
        hasLodging: editPeopleTotals.newHasLodging,
        adults: editPeopleTotals.newLodgingAdults,
        totalPeople: editPeopleTotals.newLodgingPeople,
      }),
    [
      editPeopleTotals.newHasLodging,
      editPeopleTotals.newLodgingAdults,
      editPeopleTotals.newLodgingPeople,
    ]
  );

  // Sincronizar automáticamente las habitaciones cuando cambia el total de personas con hospedaje
  useEffect(() => {
    if (!selectedReservation) return;
    if (!editPeopleTotals.newHasLodging) {
      setEditRoomArrangement([]);
      return;
    }
    if (editSingleAdultPolicy) {
      return;
    }
    setEditRoomArrangement((prev) => {
      const check = validateRoomArrangement(
        prev,
        editPeopleTotals.newLodgingPeople,
        editPeopleTotals.newLodgingAdults
      );
      if (check.valid) return prev;
      return buildDefaultRoomArrangement(editPeopleTotals.newLodgingPeople);
    });
  }, [
    selectedReservation?.id,
    editPeopleTotals.newHasLodging,
    editSingleAdultPolicy,
    editPeopleTotals.newLodgingPeople,
    editPeopleTotals.newLodgingAdults,
  ]);

  const editRoomValidation = useMemo(() => {
    if (!editPeopleTotals.newHasLodging) {
      return { valid: true, assignedPeople: 0, minRooms: 0, maxRooms: 0, error: '' };
    }
    return validateRoomArrangement(
      editRoomArrangement,
      editPeopleTotals.newLodgingPeople,
      editPeopleTotals.newLodgingAdults
    );
  }, [
    editPeopleTotals.newHasLodging,
    editRoomArrangement,
    editPeopleTotals.newLodgingPeople,
    editPeopleTotals.newLodgingAdults,
  ]);

  const editEffectiveRoomsCount = useMemo(() => {
    if (!editPeopleTotals.newHasLodging) return 0;
    if (editSingleAdultPolicy) return 1;
    if (editPeopleTotals.newLodgingPeople < 1) return 0;
    if (editRoomArrangement.length > 0) return editRoomArrangement.length;
    return Math.ceil(editPeopleTotals.newLodgingPeople / 4);
  }, [
    editPeopleTotals.newHasLodging,
    editSingleAdultPolicy,
    editPeopleTotals.newLodgingPeople,
    editRoomArrangement.length,
  ]);

  // Cálculo de tarifas para nuevos asistentes respetando precios, método de pago y descuentos originales
  const editPricingSummary = useMemo(() => {
    if (!selectedReservation || !effectiveEditTour) {
      return {
        lines: [],
        addedSeatsCost: 0,
        origExtraLodgingAmount: 0,
        newExtraLodgingAmount: 0,
        newExtraLodgingLabel: '',
        extraLodgingDiff: 0,
        projectedTotal: effectiveTotal,
        addedMinDeposit: 0,
        lodgingCostPerPerson: 0,
      };
    }

    const baseCalc = calculateMultiPackagePricing({
      tour: effectiveEditTour,
      packageCounts: combinedPackageCounts,
      lapInfants: editPeopleTotals.totalLapInfants,
      hasValidPromoCode: Boolean(originalPromoCode),
      promoCodeObj: originalPromoObj,
      paymentMethod: originalPaymentMethod,
      totalPaid: effectivePaid,
      roomsCount: editEffectiveRoomsCount,
      singleAdultRoomMode: editSingleAdultRoomMode,
    });

    let addedSeatsCost = 0;
    let addedMinDeposit = 0;

    const lockedLines = baseCalc.lines.map((line) => {
      const savedUnits = origPackageMap.savedUnitMap[line.package_id] || {};
      const lockedAdultUnit =
        savedUnits.adult_unit_price !== null && savedUnits.adult_unit_price !== undefined
          ? savedUnits.adult_unit_price
          : line.effective_adult_unit_price;
      const lockedChildUnit =
        savedUnits.child_unit_price !== null && savedUnits.child_unit_price !== undefined
          ? savedUnits.child_unit_price
          : line.effective_child_unit_price;

      const add = addedPackageCounts[line.package_id] || { adults: 0, children: 0 };
      const aAdd = Math.max(0, Number(add.adults) || 0);
      const cAdd = Math.max(0, Number(add.children) || 0);

      addedSeatsCost += aAdd * lockedAdultUnit + cAdd * lockedChildUnit;
      addedMinDeposit += (aAdd + cAdd) * (Number(line.min_deposit_per_seat) || 0);

      return {
        ...line,
        locked_adult_unit_price: lockedAdultUnit,
        locked_child_unit_price: lockedChildUnit,
        added_adults: aAdd,
        added_children: cAdd,
      };
    });

    const lodgingCost = baseCalc.lodgingCostPerPerson || 0;
    const origRoomsArr = Array.isArray(selectedReservation.room_arrangement)
      ? selectedReservation.room_arrangement
      : [];
    const origSingleMode =
      origRoomsArr[0]?.mode === 'private' ||
      String(selectedReservation.room_summary || '').toLowerCase().includes('exclusiva')
        ? 'private'
        : 'shared';
    const origRoomsCount = editPeopleTotals.origHasLodging
      ? origRoomsArr.length > 0
        ? origRoomsArr.length
        : Math.ceil(Math.max(1, editPeopleTotals.origLodgingPeople) / 4)
      : 0;

    const origExtra = calculateExtraLodging({
      hasLodging: editPeopleTotals.origHasLodging,
      lodgingCostPerPerson: lodgingCost,
      adults: editPeopleTotals.origLodgingAdults,
      totalPeople: editPeopleTotals.origLodgingPeople,
      roomsCount: origRoomsCount,
      singleAdultRoomMode: origSingleMode,
    });

    const newExtra = calculateExtraLodging({
      hasLodging: editPeopleTotals.newHasLodging,
      lodgingCostPerPerson: lodgingCost,
      adults: editPeopleTotals.newLodgingAdults,
      totalPeople: editPeopleTotals.newLodgingPeople,
      roomsCount: editEffectiveRoomsCount,
      singleAdultRoomMode: editSingleAdultRoomMode,
    });

    const extraLodgingDiff = newExtra.extraLodgingAmount - origExtra.extraLodgingAmount;
    const projectedTotal = Math.max(0, effectiveTotal + addedSeatsCost + extraLodgingDiff);

    return {
      lines: lockedLines,
      addedSeatsCost,
      origExtraLodgingAmount: origExtra.extraLodgingAmount,
      newExtraLodgingAmount: newExtra.extraLodgingAmount,
      newExtraLodgingLabel: newExtra.label,
      extraLodgingDiff,
      projectedTotal,
      addedMinDeposit,
      lodgingCostPerPerson: lodgingCost,
      paymentMethodLabel: baseCalc.paymentMethodLabel,
    };
  }, [
    selectedReservation,
    effectiveEditTour,
    combinedPackageCounts,
    editPeopleTotals,
    originalPromoCode,
    originalPromoObj,
    originalPaymentMethod,
    effectivePaid,
    effectiveTotal,
    editEffectiveRoomsCount,
    editSingleAdultRoomMode,
    origPackageMap.savedUnitMap,
    addedPackageCounts,
  ]);

  // Slots de nombres para los nuevos lugares agregados
  const addedAttendeeSlots = useMemo(() => {
    const slots = [];
    let aNum = editPeopleTotals.origAdults;
    let cNum = editPeopleTotals.origChildren;
    editTourPackages.forEach((pkg) => {
      const add = addedPackageCounts[pkg.id] || { adults: 0, children: 0 };
      const aAdd = Math.max(0, Number(add.adults) || 0);
      const cAdd = Math.max(0, Number(add.children) || 0);
      for (let i = 0; i < aAdd; i += 1) {
        aNum += 1;
        slots.push({
          label: editTourHasMultiplePackages
            ? `Nuevo Adulto ${aNum} · ${pkg.name}`
            : `Nuevo Adulto ${aNum}`,
          packageName: pkg.name,
          isChild: false,
        });
      }
      for (let i = 0; i < cAdd; i += 1) {
        cNum += 1;
        slots.push({
          label: editTourHasMultiplePackages
            ? `Nuevo Niño ${cNum} · ${pkg.name}`
            : `Nuevo Niño ${cNum}`,
          packageName: pkg.name,
          isChild: true,
        });
      }
    });
    return slots;
  }, [
    editTourPackages,
    addedPackageCounts,
    editTourHasMultiplePackages,
    editPeopleTotals.origAdults,
    editPeopleTotals.origChildren,
  ]);

  useEffect(() => {
    setAddedAttendeeEntries((prev) => {
      const next = [...prev];
      if (next.length < addedAttendeeSlots.length) {
        while (next.length < addedAttendeeSlots.length) {
          next.push({ firstName: '', lastName: '', age: '' });
        }
      } else if (next.length > addedAttendeeSlots.length) {
        next.length = addedAttendeeSlots.length;
      }
      return next;
    });
  }, [addedAttendeeSlots.length]);

  useEffect(() => {
    const target = Math.max(0, Number(addedLapInfants) || 0);
    setAddedLapEntries((prev) => {
      const next = [...prev];
      if (next.length < target) {
        while (next.length < target) {
          next.push({ firstName: '', lastName: '' });
        }
      } else if (next.length > target) {
        next.length = target;
      }
      return next;
    });
  }, [addedLapInfants]);

  const handleAdjustAddedPackage = (pkgId, field, delta) => {
    setSaveMessage('');
    setSaveError('');
    setAddedPackageCounts((prev) => {
      const current = prev[pkgId] || { adults: 0, children: 0 };
      const nextVal = Math.max(0, (Number(current[field]) || 0) + delta);
      if (delta > 0 && dateCapacityInfo.hasLimit) {
        const nextTotalAdded = editPeopleTotals.addedPaidSeats + delta;
        if (nextTotalAdded > (dateCapacityInfo.availableSeats || 0)) {
          return prev;
        }
      }
      return {
        ...prev,
        [pkgId]: {
          ...current,
          [field]: nextVal,
        },
      };
    });
    setEditDirty(true);
  };

  const handleEditRoomAdd = () => {
    if (editPeopleTotals.newLodgingPeople < 1) return;
    setEditRoomArrangement((prev) =>
      rebalanceRoomsForCount(prev, prev.length + 1, editPeopleTotals.newLodgingPeople)
    );
    setEditDirty(true);
  };

  const handleEditRoomRemove = (roomIdx) => {
    const minRooms = Math.ceil(editPeopleTotals.newLodgingPeople / 4);
    setEditRoomArrangement((prev) => {
      if (prev.length <= minRooms) return prev;
      const withoutRemoved = prev.filter((_, idx) => idx !== roomIdx);
      return rebalanceRoomsForCount(
        withoutRemoved,
        prev.length - 1,
        editPeopleTotals.newLodgingPeople
      );
    });
    setEditDirty(true);
  };

  const handleEditRoomAdjust = (roomIdx, delta) => {
    setEditRoomArrangement((prev) => adjustRoomOccupancyAuto(prev, roomIdx, delta));
    setEditDirty(true);
  };

  const handleEditRoomNote = (roomIdx, text) => {
    setEditRoomArrangement((prev) =>
      prev.map((r, idx) => (idx === roomIdx ? { ...r, notes: text } : r))
    );
    setEditDirty(true);
  };

  // Generar Pase de Abordar actualizado (cambia de diseño si ya está Liquidada)
  useEffect(() => {
    if (!selectedReservation || step !== 2) return undefined;
    let cancelled = false;

    const buildPass = async () => {
      setLoadingPass(true);
      try {
        const passUrl = await generateBoardingPassDataUrl({
          templateUrl: ticketTemplateUrl,
          tourImageUrl: linkedTourImageUrl,
          folio: selectedReservation.folio,
          holderName: selectedReservation.holder_name || 'Titular',
          tourTitle: selectedReservation.tour_title || linkedTour?.title || 'Viaje Tours Tehuacán',
          departureDate: departureDateVal,
          departureTime:
            selectedReservation.departure_time ||
            linkedDate?.departure_time ||
            linkedTour?.departure_time ||
            'Por confirmar',
          departurePlace:
            selectedReservation.departure_place ||
            linkedDate?.departure_place ||
            linkedTour?.departure_place ||
            'Parque Juárez (frente a Woolworth)',
          returnDate: selectedReservation.return_date || linkedDate?.return_date || '',
          returnTime: selectedReservation.return_time || linkedDate?.return_time || '',
          transportType:
            selectedReservation.transport_type || linkedTour?.transport_type || 'Autobús',
          hotelName: selectedReservation.hotel_name || linkedTour?.hotel_name || '',
          hotelStars: selectedReservation.hotel_stars ?? linkedTour?.hotel_stars ?? 0,
          adultSeats: selectedReservation.adult_seats ?? selectedReservation.seats ?? 1,
          childSeats: selectedReservation.child_seats ?? 0,
          lapInfants: selectedReservation.lap_infants ?? 0,
          totalAmount: effectiveTotal,
          totalPaid: effectivePaid,
          paymentStatus: isPaidInFull ? 'liquidado' : 'apartado',
        });
        if (!cancelled) setBoardingPassUrl(passUrl);
      } catch {
        if (!cancelled) setBoardingPassUrl('');
      } finally {
        if (!cancelled) setLoadingPass(false);
      }
    };

    buildPass();
    return () => {
      cancelled = true;
    };
  }, [
    selectedReservation,
    step,
    ticketTemplateUrl,
    linkedTourImageUrl,
    linkedTour,
    linkedDate,
    departureDateVal,
    effectiveTotal,
    effectivePaid,
    isPaidInFull,
  ]);

  const handleDownloadBoardingPass = async () => {
    if (!boardingPassUrl || !selectedReservation) return;
    await downloadImageReliable(
      boardingPassUrl,
      `Pase-Abordar-${selectedReservation.folio}.png`,
      { shareTitle: `Pase de Abordar ${selectedReservation.folio}` }
    );
  };

  const handleDownloadStoryImage = async () => {
    if (!storyShareUrl || !selectedReservation) return;
    await downloadImageReliable(
      storyShareUrl,
      `Historia-${selectedReservation.folio}.png`,
      { shareTitle: 'Historia de viaje · Tours Tehuacán' }
    );
  };

  const handleGenerateStory = async () => {
    if (!selectedReservation) return;
    setGeneratingStory(true);
    try {
      const url = await generateStoryShareDataUrl({
        tourImageUrl: linkedTourImageUrl,
        templateUrl: ticketTemplateUrl,
        tourTitle: selectedReservation.tour_title || linkedTour?.title || 'Nuestro viaje',
        departureDate: departureDateVal,
        transportType:
          selectedReservation.transport_type || linkedTour?.transport_type || 'Autobús',
      });
      setStoryShareUrl(url);
    } finally {
      setGeneratingStory(false);
    }
  };

  // Generar miniatura de Historia 9:16 automáticamente en segundo plano justo después del Pase de Abordar
  useEffect(() => {
    if (!selectedReservation || step !== 2 || loadingPass) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setGeneratingStory(true);
      try {
        const url = await generateStoryShareDataUrl({
          tourImageUrl: linkedTourImageUrl,
          templateUrl: ticketTemplateUrl,
          tourTitle: selectedReservation.tour_title || linkedTour?.title || 'Nuestro viaje',
          departureDate: departureDateVal,
          transportType:
            selectedReservation.transport_type || linkedTour?.transport_type || 'Autobús',
        });
        if (!cancelled) setStoryShareUrl(url);
      } catch {
        if (!cancelled) setStoryShareUrl('');
      } finally {
        if (!cancelled) setGeneratingStory(false);
      }
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    selectedReservation?.id,
    step,
    loadingPass,
    linkedTourImageUrl,
    ticketTemplateUrl,
    linkedTour?.title,
    linkedTour?.transport_type,
    departureDateVal,
  ]);

  const handleShareStoryNative = async () => {
    if (!storyShareUrl) return;
    await shareImageReliable(storyShareUrl, {
      filename: `Historia-${selectedReservation?.folio || 'Viaje'}.png`,
      title: '¡Nos vamos de viaje con Tours Tehuacán!',
      text: `¡Nos vamos a ${selectedReservation?.tour_title || 'un gran destino'} con Tours Tehuacán!`,
    });
  };

  const handleDownloadContract = async () => {
    if (!selectedReservation) return;
    setDownloadingContract(true);
    try {
      await downloadContractPdf({
        reservation: selectedReservation,
        tour: linkedTour,
        tourDate: linkedDate,
        brandInfo: BRAND_INFO,
      });
    } finally {
      setDownloadingContract(false);
    }
  };

  const handleSaveAllowedEdits = async (e) => {
    e.preventDefault();
    if (!selectedReservation) return;
    setSaveMessage('');
    setSaveError('');

    const cleanEmail = String(editEmail || '').replace(/\s+/g, '').trim();
    if (!isValidEmailBasic(cleanEmail)) {
      setSaveError('Ingresa un correo electrónico válido (ejemplo@correo.com).');
      return;
    }
    const emailTypo = detectEmailTypo(cleanEmail);
    if (emailTypo) {
      setSaveError(`Revisa tu correo: parece que quisiste escribir "${emailTypo}".`);
      return;
    }

    if (!cleanSpaces(editEmergencyName)) {
      setSaveError('Escribe el nombre y parentesco de tu contacto de emergencia.');
      return;
    }
    const cleanEmPhone = normalizePhone10(editEmergencyPhone);
    if (cleanEmPhone.length !== 10) {
      setSaveError('Ingresa el teléfono de emergencia a 10 dígitos exactos.');
      return;
    }
    const holderPhone10 = normalizePhone10(selectedReservation.phone || '');
    if (holderPhone10.length === 10 && cleanEmPhone === holderPhone10) {
      setSaveError('El teléfono de emergencia debe ser distinto al WhatsApp del titular.');
      return;
    }

    const missingAttendee = editAttendeeItems.some(
      (item) => !cleanSpaces(item?.firstName) || !cleanSpaces(item?.lastName)
    );
    if (missingAttendee) {
      setSaveError('Completa nombre(s) y apellidos de cada asistente antes de guardar.');
      return;
    }

    const missingNewAttendee = addedAttendeeEntries.some(
      (item) => !cleanSpaces(item?.firstName) || !cleanSpaces(item?.lastName)
    );
    if (missingNewAttendee) {
      setSaveError('Escribe nombre(s) y apellidos completos de cada nueva persona que estás agregando.');
      return;
    }

    const missingNewChildAge = addedAttendeeSlots.some((slot, idx) => {
      if (!slot?.isChild) return false;
      const ageNum = Number(addedAttendeeEntries[idx]?.age);
      return !ageNum || ageNum < 1 || ageNum > 10;
    });
    if (missingNewChildAge) {
      setSaveError('Selecciona la edad (1 a 10 años) de cada nuevo niño que estás agregando.');
      return;
    }

    const missingNewLap = addedLapEntries.some(
      (item) => !cleanSpaces(item?.firstName) || !cleanSpaces(item?.lastName)
    );
    if (missingNewLap) {
      setSaveError('Escribe nombre(s) y apellidos completos de cada niño en piernas que estás agregando.');
      return;
    }

    if (editPeopleTotals.newHasLodging && !editRoomValidation.valid) {
      setSaveError(editRoomValidation.error || 'Ajusta el acomodo de habitaciones antes de guardar.');
      return;
    }

    const addedPaidCount = editPeopleTotals.addedPaidSeats;
    const addedLapCount = Math.max(0, Number(addedLapInfants) || 0);

    setSavingChanges(true);
    try {
      // 1. Verificación en vivo de cupo en Supabase si está agregando lugares con asiento
      if (addedPaidCount > 0 && linkedDate && Number(linkedDate.total_seats) > 0) {
        const { data: liveRows } = await supabase
          .from('reservations')
          .select('id, tour_id, tour_date_id, selected_departure_date, seats, adult_seats, child_seats, status')
          .eq('tour_id', selectedReservation.tour_id);
        const liveCap = getDateCapacityInfo(linkedDate, liveRows || []);
        if (liveCap.hasLimit && addedPaidCount > liveCap.availableSeats) {
          setSaveError(
            `El cupo se actualizó hace unos instantes: solo quedan ${liveCap.availableSeats} lugar(es) disponible(s) en esta salida.`
          );
          setSavingChanges(false);
          return;
        }
      }

      const composedExistingNames = editAttendeeItems.map((item) => composeAttendeeFromEdit(item));
      const formattedNewPaidNames = addedAttendeeEntries.map((entry, idx) => {
        const full = joinFullName(entry.firstName, entry.lastName);
        const slot = addedAttendeeSlots[idx];
        const tags = [];
        if (slot?.isChild) {
          const ageNum = Number(entry.age);
          if (ageNum >= 1 && ageNum <= 10) {
            tags.push(`Niño · ${ageNum} ${ageNum === 1 ? 'año' : 'años'}`);
          } else {
            tags.push('Niño');
          }
        }
        if (editTourHasMultiplePackages && slot?.packageName) {
          tags.push(slot.packageName);
        }
        return tags.length > 0 ? `${full} (${tags.join(' · ')})` : full;
      });
      const formattedNewLapNames = addedLapEntries.map(
        (entry) => `${joinFullName(entry.firstName, entry.lastName)} (En piernas · sin asiento ni entradas)`
      );
      const composedNames = [
        ...composedExistingNames,
        ...formattedNewPaidNames,
        ...formattedNewLapNames,
      ];
      const formattedEmergency = formatEmergencyContact(editEmergencyName, cleanEmPhone);

      const updatePayload = {
        email: cleanEmail,
        emergency_contact: formattedEmergency,
        attendee_names: composedNames,
      };

      // Construir nuevo acomodo de habitaciones si el viaje tiene hospedaje
      let roomArrangementPayload = selectedReservation.room_arrangement || [];
      let roomSummaryText = selectedReservation.room_summary || '';
      if (editPeopleTotals.newHasLodging) {
        if (editSingleAdultPolicy === 'shared_or_private') {
          const minorsDesc = [
            editPeopleTotals.newLodgingChildren > 0
              ? `${editPeopleTotals.newLodgingChildren} niño(s) (10 años o menos)`
              : '',
            editPeopleTotals.totalLapInfants > 0
              ? `${editPeopleTotals.totalLapInfants} niño(s) en piernas`
              : '',
          ]
            .filter(Boolean)
            .join(' y ');
          const groupDesc = minorsDesc ? `1 adulto + ${minorsDesc}` : '1 adulto solo';

          if (editSingleAdultRoomMode === 'private') {
            roomArrangementPayload = [
              {
                room_number: 1,
                occupancy: editPeopleTotals.newLodgingPeople,
                mode: 'private',
                notes: `Habitación exclusiva (${groupDesc})`,
              },
            ];
            roomSummaryText = `1 habitación privada exclusiva (${getRoomTypeLabel(
              editPeopleTotals.newLodgingPeople
            )}) · ${groupDesc} · +${formatMXN(editPricingSummary.newExtraLodgingAmount)}`;
          } else {
            roomArrangementPayload = [
              {
                room_number: 1,
                occupancy: editPeopleTotals.newLodgingPeople,
                mode: 'shared',
                notes: `Habitación compartida (mismo género, camas separadas) · ${groupDesc}`,
              },
            ];
            roomSummaryText = `Habitación compartida (mismo género, camas separadas) · ${groupDesc}`;
          }
        } else {
          roomArrangementPayload = editRoomArrangement.map((r, idx) => ({
            room_number: idx + 1,
            occupancy: Number(r.occupancy) || 1,
            mode: 'private',
            notes: String(r.notes || '').trim(),
          }));
          roomSummaryText = formatRoomArrangementSummary(
            roomArrangementPayload,
            editPricingSummary.newExtraLodgingAmount,
            editPricingSummary.newExtraLodgingLabel
          );
        }
      }

      const roomChanged =
        editPeopleTotals.newHasLodging &&
        (JSON.stringify(roomArrangementPayload) !==
          JSON.stringify(selectedReservation.room_arrangement || []) ||
          roomSummaryText !== String(selectedReservation.room_summary || ''));

      if (addedPaidCount > 0 || addedLapCount > 0 || roomChanged) {
        const nextTotal = editPricingSummary.projectedTotal;
        const nextFinStatus =
          nextTotal > 0 && effectivePaid === nextTotal
            ? 'Liquidada'
            : nextTotal > 0 && effectivePaid > nextTotal
            ? 'Saldo a favor'
            : 'Reservada';
        const nextStatus =
          nextFinStatus === 'Liquidada'
            ? 'liquidada'
            : effectivePaid > 0
            ? 'confirmada'
            : selectedReservation.status || 'pendiente_confirmacion';

        const updatedPkgSelections = editPricingSummary.lines
          .filter((line) => line.adults + line.children > 0)
          .map((line) => ({
            package_id: line.package_id,
            package_name: line.package_name,
            includes_lodging: Boolean(line.includes_lodging),
            adults: line.adults,
            children: line.children,
            seats: line.adults + line.children,
            adult_unit_price: line.locked_adult_unit_price,
            child_unit_price: line.locked_child_unit_price,
            min_deposit_per_seat: line.min_deposit_per_seat,
            subtotal:
              line.adults * line.locked_adult_unit_price +
              line.children * line.locked_child_unit_price,
            payment_method: originalPaymentMethod,
            payment_method_label: editPricingSummary.paymentMethodLabel,
          }));

        updatePayload.seats = editPeopleTotals.totalPaidSeats;
        updatePayload.adult_seats = editPeopleTotals.totalAdults;
        updatePayload.child_seats = editPeopleTotals.totalChildren;
        updatePayload.lap_infants = editPeopleTotals.totalLapInfants;
        updatePayload.total_amount = nextTotal;
        updatePayload.financial_status = nextFinStatus;
        updatePayload.status = nextStatus;
        updatePayload.package_selections = updatedPkgSelections;
        updatePayload.room_arrangement = roomArrangementPayload;
        updatePayload.room_summary = roomSummaryText;
        updatePayload.reviewed_by_agency = false;
      }

      const { data, error } = await supabase
        .from('reservations')
        .update(updatePayload)
        .eq('id', selectedReservation.id)
        .select()
        .single();

      if (error) throw error;

      setSelectedReservation(data);
      setEditAttendeeItems(composedNames.map((n) => parseAttendeeForEdit(n)));
      setAddedPackageCounts({});
      setAddedLapInfants(0);
      setAddedAttendeeEntries([]);
      setAddedLapEntries([]);
      setEditDirty(false);
      setLastAddedSeatsSaved(addedPaidCount);
      setSaveMessage(
        addedPaidCount > 0
          ? `✓ ¡Reservación actualizada! Se agregaron ${addedPaidCount} lugar(es) nuevo(s) respetando tus precios y descuentos originales.`
          : '✓ Datos actualizados correctamente.'
      );

      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      setSaveError(err?.message || 'No se pudieron guardar los cambios.');
    } finally {
      setSavingChanges(false);
    }
  };

  const handlePayAbonoWithClip = async () => {
    if (!selectedReservation) return;
    setAbonoError('');
    setAbonoSuccess(null);

    const amountNum = Math.round((Number(abonoAmount) || 0) * 100) / 100;
    if (!amountNum || amountNum < 1) {
      setAbonoError('Ingresa el monto a pagar con tarjeta (mínimo $1.00 MXN).');
      return;
    }
    if (remainingAmount > 0 && amountNum > remainingAmount + 0.01) {
      setAbonoError(
        `El monto no puede superar tu saldo pendiente (${formatMXN(remainingAmount)}).`
      );
      return;
    }

    setCreatingClipAbono(true);
    try {
      const resp = await fetch('/api/clip-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reservationId: selectedReservation.id,
          folio: selectedReservation.folio,
          amount: amountNum,
          paymentType: effectivePaid > 0 ? 'abono' : 'anticipo',
          offers3Msi: linkedTour ? tourOffers3MSI(linkedTour) : true,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.payment_request_url) {
        throw new Error(
          json?.error || 'No se pudo generar el pago en línea con Clip. Intenta nuevamente.'
        );
      }
      window.location.href = json.payment_request_url;
    } catch (err) {
      setAbonoError(err?.message || 'Error al iniciar el pago con tarjeta en Clip.');
    } finally {
      setCreatingClipAbono(false);
    }
  };

  const handleUploadAbono = async (e) => {
    e.preventDefault();
    if (!selectedReservation) return;
    setAbonoError('');
    setAbonoSuccess(null);

    const amountNum = Number(abonoAmount);
    if (!amountNum || amountNum <= 0) {
      setAbonoError('Ingresa el monto exacto de tu abono.');
      return;
    }

    if (!abonoFile) {
      setAbonoError('Adjunta la foto o PDF de tu comprobante de pago.');
      return;
    }

    setUploadingAbono(true);
    try {
      const safeName = `${selectedReservation.folio}_abono_${Date.now()}_${abonoFile.name.replace(
        /[^a-zA-Z0-9._-]/g,
        '_'
      )}`;
      const storagePath = `abonos/${safeName}`;

      const { error: uploadErr } = await supabase.storage
        .from(BRAND_INFO.bucketName)
        .upload(storagePath, abonoFile, { upsert: false });

      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from(BRAND_INFO.bucketName)
        .getPublicUrl(storagePath);

      const receiptUrl = urlData?.publicUrl || '';

      const { error: insertPayErr } = await supabase
        .from('reservation_payments')
        .insert([
          {
            reservation_id: selectedReservation.id,
            reported_amount: amountNum,
            confirmed_amount: 0,
            receipt_url: receiptUrl,
            payment_type: 'abono',
            status: 'pending',
          },
        ]);

      if (insertPayErr) throw insertPayErr;

      setAbonoSuccess({
        amount: amountNum,
        folio: selectedReservation.folio,
      });
      setAbonoConfirmModalOpen(true);
      setAbonoAmount('');
      setAbonoFile(null);
      setAbonoFileInputKey((k) => k + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });

      await loadPaymentsForReservation(selectedReservation.id);
      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      setAbonoError(err?.message || 'Error al enviar el comprobante de abono.');
    } finally {
      setUploadingAbono(false);
    }
  };

  const isAbonoEntry = initialMode === 'abono';
  const directLink = selectedReservation
    ? buildReservationDirectLink(selectedReservation.folio)
    : '';

  // ============================================================================
  // PASO 1: BUSCAR RESERVACIÓN SOLO CON FOLIO (PANTALLA ÚNICA Y LIMPIA)
  // ============================================================================
  if (step === 1 || !selectedReservation) {
    return (
      <div className="tt-step-enter mx-auto max-w-xl">
        <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div
            className="absolute inset-x-0 top-0 h-1.5"
            style={{ backgroundColor: isAbonoEntry ? '#bcc41c' : '#5271ff' }}
          />
          <img
            src={isAbonoEntry ? '/marca-maiz.png' : '/marca-burbujas.png'}
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-10 -right-10 h-60 w-60 object-contain opacity-[0.09] select-none sm:h-64 sm:w-64"
          />

          <div className="relative z-10 space-y-6">
            <div className="flex items-center justify-between gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-extrabold"
                style={{
                  backgroundColor: isAbonoEntry ? '#eef2a1' : '#e0e7ff',
                  color: isAbonoEntry ? '#4b5306' : '#1e3a8a',
                }}
              >
                Paso 1 de 2 · Acceso privado por folio
              </span>
              {onBackHome && (
                <button
                  type="button"
                  onClick={onBackHome}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                  Cambiar opción
                </button>
              )}
            </div>

            <div className="flex items-start gap-4">
              <div
                className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl shadow-sm"
                style={{ backgroundColor: isAbonoEntry ? '#bcc41c' : '#5271ff' }}
              >
                <img
                  src={isAbonoEntry ? '/icon-maiz-color.png' : '/icon-burbujas-color.png'}
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  alt=""
                  className="h-full w-full object-cover"
                  style={{ transform: 'scale(1.27)', transformOrigin: 'center center' }}
                />
              </div>
              <div>
                <h2 className="text-2xl font-black tracking-tight text-slate-900">
                  {isAbonoEntry ? 'Registrar un abono' : 'Consultar mi reservación'}
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {isAbonoEntry
                    ? 'Escribe tu folio de reservación para ver tu saldo actual y subir tu comprobante de pago.'
                    : 'Escribe tu folio privado para consultar tu viaje, descargar tu Pase de Abordar o tu Contrato PDF.'}
                </p>
              </div>
            </div>

            <form onSubmit={(e) => handleSearch(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Folio de reservación
                </label>
                <input
                  type="text"
                  autoFocus
                  value={folioInput}
                  onChange={(e) => setFolioInput(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                  placeholder="Ej. TT-2026-7K4M9P"
                  className="mt-1.5 w-full rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 py-3.5 text-center font-mono text-xl font-black uppercase tracking-wider text-slate-900 transition focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <p className="mt-2 text-center text-xs text-slate-500">
                  Lo encuentras en tu Pase de Abordar o en el mensaje de confirmación que recibiste por WhatsApp o correo.
                </p>
              </div>

              {searchError && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900">
                  {searchError}
                </div>
              )}

              <button
                type="submit"
                disabled={loadingSearch}
                className="w-full rounded-2xl py-3.5 text-base font-extrabold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60"
                style={{
                  backgroundColor: isAbonoEntry ? '#6b750a' : '#2563eb',
                  cursor: 'pointer',
                }}
              >
                {loadingSearch
                  ? 'Buscando reservación...'
                  : isAbonoEntry
                  ? 'Continuar a registrar abono →'
                  : 'Ver mi reservación →'}
              </button>
            </form>

            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-center text-xs text-slate-600">
              ¿Perdiste tu folio?{' '}
              <a
                href={`https://wa.me/522381280864?text=${encodeURIComponent(
                  'Hola Tours Tehuacán, ¿me podrían reenviar el folio de mi reservación?'
                )}`}
                target="_blank"
                rel="noreferrer"
                className="font-extrabold text-emerald-700 underline hover:text-emerald-800"
              >
                Solicítalo por WhatsApp aquí
              </a>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // PASO 2: PANEL PERSONAL DE LA RESERVACIÓN (CONSULTA / ABONOS / EDICIÓN)
  // ============================================================================
  const hotelNameDisplay = selectedReservation.hotel_name || linkedTour?.hotel_name || '';
  const hotelStarsDisplay = selectedReservation.hotel_stars ?? linkedTour?.hotel_stars ?? 0;
  const transportDisplay =
    selectedReservation.transport_type || linkedTour?.transport_type || 'Autobús';
  const returnDateDisplay = selectedReservation.return_date || linkedDate?.return_date || '';
  const returnTimeDisplay = selectedReservation.return_time || linkedDate?.return_time || '';
  const isQuickAbonoView = abonoCompactMode && activeSubView === 'abono';

  return (
    <div className="tt-step-enter mx-auto max-w-4xl space-y-6">
      {/* Banner de resultado / verificación automática de pago en línea con Clip */}
      {(verifyingClip || clipBanner) && (
        <div
          className={`tt-step-enter flex flex-wrap items-center justify-between gap-3 rounded-3xl border-2 p-4 shadow-sm text-xs ${
            verifyingClip
              ? 'border-blue-200 bg-blue-50 text-blue-950'
              : clipBanner?.type === 'success'
              ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
              : clipBanner?.type === 'error'
              ? 'border-rose-300 bg-rose-50 text-rose-950'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="space-y-0.5">
            <p className="text-sm font-black">
              {verifyingClip ? 'Verificando tu pago con tarjeta en Clip...' : clipBanner?.title}
            </p>
            {!verifyingClip && clipBanner?.text && <p>{clipBanner.text}</p>}
          </div>
          {!verifyingClip && (
            <div className="flex flex-wrap items-center gap-2">
              {clipBanner?.type !== 'success' && (
                <>
                  <button
                    type="button"
                    onClick={() => handleVerifyClipPayments(selectedReservation)}
                    className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-slate-800"
                    style={{ cursor: 'pointer' }}
                  >
                    🔄 Verificar pago ahora
                  </button>
                  {remainingAmount > 0 && (
                    <button
                      type="button"
                      onClick={() => switchCheckSubView('abono')}
                      className="rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-blue-700"
                      style={{ cursor: 'pointer' }}
                    >
                      💳 Reintentar pago con tarjeta
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => setClipBanner(null)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                style={{ cursor: 'pointer' }}
              >
                Cerrar
              </button>
            </div>
          )}
        </div>
      )}

      {/* Encabezado de la reservación encontrada (compacto al registrar abono, completo al consultar) */}
      <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div
          className="h-1.5 w-full"
          style={{
            background: isQuickAbonoView
              ? 'linear-gradient(90deg, #aeb814 0%, #6b750a 100%)'
              : isPaidInFull
              ? 'linear-gradient(90deg, #059669 0%, #d97706 100%)'
              : 'linear-gradient(90deg, #5271ff 0%, #ff1616 100%)',
          }}
        />
        <div className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleBackToOtherFolio}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              ← Consultar otro folio
            </button>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-extrabold text-white">
                {selectedReservation.folio}
              </span>
              <span
                className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                  isPaidInFull
                    ? 'bg-emerald-100 text-emerald-800'
                    : String(selectedReservation.status || '').toLowerCase() === 'pendiente_pago_tarjeta' && effectivePaid <= 0
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {isPaidInFull
                  ? '✓ Liquidada'
                  : String(selectedReservation.status || '').toLowerCase() === 'pendiente_pago_tarjeta' && effectivePaid <= 0
                  ? 'Pago con tarjeta pendiente'
                  : 'Lugar apartado'}
              </span>
              {tripConcluded && (
                <span className="rounded-full bg-slate-200 px-3 py-1 text-xs font-bold text-slate-700">
                  Viaje concluido
                </span>
              )}
            </div>
          </div>

          {isQuickAbonoView ? (
            /* Resumen mínimo para agilizar el registro del abono */
            <div>
              <h2 className="text-xl font-black tracking-tight text-slate-900 sm:text-2xl">
                {selectedReservation.tour_title}
              </h2>
              <p className="mt-1 text-xs font-semibold text-slate-600">
                Titular: <strong className="text-slate-900">{selectedReservation.holder_name}</strong>
                {departureDateVal ? ` · Salida: ${formatDateES(departureDateVal)}` : ''}
                {` · ${selectedReservation.seats || 1} asiento${(selectedReservation.seats || 1) === 1 ? '' : 's'}`}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                {isPaidInFull
                  ? '✓ Reservación confirmada y liquidada'
                  : '✓ Reservación registrada'}
              </span>
              <h2 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">
                {tripConcluded
                  ? `${selectedReservation.holder_name} · ${selectedReservation.tour_title}`
                  : `¡Listo, ${selectedReservation.holder_name}! Nos vamos de viaje`}
              </h2>
              <p className="text-sm text-slate-600">
                {isPaidInFull
                  ? '¡Tu viaje está completamente liquidado! Descarga tu Pase de Abordar y tu Contrato PDF abajo.'
                  : 'Si realizaste tu anticipo o un abono reciente, recibirás una notificación por WhatsApp y/o correo electrónico en cuanto confirmemos tu pago.'}
              </p>

              {/* Acciones rápidas principales: Folio + Descargar Contrato PDF siempre arriba */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={downloadingContract}
                  onClick={handleDownloadContract}
                  className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
                  style={{ cursor: 'pointer' }}
                >
                  {downloadingContract ? 'Generando PDF...' : '📄 Descargar Contrato (PDF)'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyText(selectedReservation.folio, 'folioTop')}
                  className="rounded-xl border px-3.5 py-2.5 text-xs font-bold transition"
                  style={{
                    cursor: 'pointer',
                    backgroundColor: copiedField === 'folioTop' ? '#059669' : '#f8fafc',
                    borderColor: copiedField === 'folioTop' ? '#059669' : '#cbd5e1',
                    color: copiedField === 'folioTop' ? '#ffffff' : '#334155',
                  }}
                >
                  {copiedField === 'folioTop'
                    ? '✓ Folio copiado'
                    : `Copiar folio: ${selectedReservation.folio}`}
                </button>
              </div>

              <div className="pt-1">
                <p className="text-sm font-black text-slate-900">
                  {selectedReservation.tour_title}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-slate-600">
                  <span className="rounded-lg bg-blue-50 px-2.5 py-1 font-bold text-blue-900">
                    Salida: {formatDateES(departureDateVal)}
                    {linkedDate?.departure_time ? ` · ${linkedDate.departure_time}` : ''}
                  </span>
                  {returnDateDisplay && (
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                      Regreso aprox.: {formatDateES(returnDateDisplay)}
                      {returnTimeDisplay ? ` · ${returnTimeDisplay}` : ''}
                    </span>
                  )}
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                    {transportDisplay}
                  </span>
                  {hotelNameDisplay && (
                    <span className="rounded-lg bg-indigo-50 px-2.5 py-1 font-bold text-indigo-900">
                      {hotelNameDisplay}{' '}
                      {Number(hotelStarsDisplay) > 0 && (
                        <span className="text-amber-500">{formatHotelStars(hotelStarsDisplay)}</span>
                      )}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Barra visual de avance de pagos */}
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-bold text-slate-600">
                Avance de pago ({paidPercent}%)
              </span>
              <span className="font-extrabold text-slate-900">
                Abonado:{' '}
                <span className="text-emerald-700">{formatMXN(effectivePaid)}</span> /{' '}
                {formatMXN(effectiveTotal)}
              </span>
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${paidPercent}%`,
                  backgroundColor: isPaidInFull ? '#059669' : '#2563eb',
                }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                {isPaidInFull
                  ? '¡Tu viaje está completamente liquidado! Nos vemos a bordo.'
                  : `Saldo pendiente por liquidar: `}
                {!isPaidInFull && (
                  <strong className="text-sm font-black text-amber-700">
                    {formatMXN(remainingAmount)}
                  </strong>
                )}
              </span>
              {creditAmount > 0 && (
                <span className="font-bold text-emerald-700">
                  Saldo a favor: {formatMXN(creditAmount)}
                </span>
              )}
            </div>
          </div>

          {/* Navegación interna de 3 pestañas (oculta en el modo ágil de abono) */}
          {!isQuickAbonoView && (
            <div className="flex flex-wrap gap-2 pt-1">
              {[
                { id: 'overview', label: 'Pase, Contrato y Resumen' },
                ...(!tripConcluded
                  ? [
                      {
                        id: 'abono',
                        label: remainingAmount > 0 ? 'Registrar un abono' : 'Historial de abonos',
                      },
                      { id: 'edit', label: 'Editar / Agregar personas' },
                    ]
                  : []),
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchCheckSubView(tab.id)}
                  className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
                    activeSubView === tab.id
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                  style={{ cursor: 'pointer' }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SUB-VISTA A: PASE DE ABORDAR, HISTORIA 9:16, CONTRATO PDF Y RESUMEN  */}
      {/* ==================================================================== */}
      {activeSubView === 'overview' && (
        <div className="tt-step-enter grid gap-6 lg:grid-cols-12">
          {/* Columna izquierda: Pase de abordar visual */}
          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Tu Pase de Abordar Oficial
                </h3>
                <p className="text-xs text-slate-500">
                  {isPaidInFull
                    ? 'Edición Liquidada · Listo para mostrar al abordar'
                    : 'Se actualiza automáticamente a dorado/esmeralda al liquidar'}
                </p>
              </div>
            </div>

            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl bg-slate-50 p-2">
              {loadingPass ? (
                <p className="text-xs font-semibold text-slate-500">
                  Generando tu pase actualizado...
                </p>
              ) : boardingPassUrl ? (
                <button
                  type="button"
                  onClick={handleDownloadBoardingPass}
                  title="Toca la imagen para descargar tu Pase de Abordar"
                  className="group relative flex flex-col items-center focus:outline-none"
                  style={{ cursor: 'pointer' }}
                >
                  <img
                    src={boardingPassUrl}
                    alt={`Pase de abordar ${selectedReservation.folio}`}
                    className="tt-ticket-reveal max-h-[520px] w-auto max-w-full rounded-2xl shadow-md transition group-hover:scale-[1.01]"
                  />
                  <span className="mt-2 text-[11px] font-bold text-blue-700">
                    Toca la imagen para descargar tu Pase de Abordar
                  </span>
                </button>
              ) : (
                <p className="text-xs text-slate-500">No se pudo generar la vista previa.</p>
              )}
            </div>

            {boardingPassUrl && (
              <button
                type="button"
                onClick={handleDownloadBoardingPass}
                className="block w-full rounded-xl bg-blue-600 px-4 py-3 text-center text-xs font-extrabold text-white shadow-sm transition hover:bg-blue-700"
                style={{ cursor: 'pointer' }}
              >
                Descargar Pase de Abordar (PNG)
              </button>
            )}
          </div>

          {/* Columna derecha: Historia compartible + Resumen + Acciones rápidas */}
          <div className="space-y-5 lg:col-span-6">
            {/* Tarjeta de Historia 9:16 para Estados / Instagram */}
            <div className="space-y-3 rounded-3xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-blue-50 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-block rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                    Para WhatsApp / Instagram
                  </span>
                  <h3 className="mt-1 text-base font-extrabold text-slate-900">
                    Tu imagen lista para Estados e Historias
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Presume tu próximo viaje en tus Estados o Instagram con esta imagen vertical <strong>sin mostrar tu folio ni ningún dato privado</strong>.
                  </p>
                </div>
              </div>

              <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl bg-white/80 p-3">
                {generatingStory && !storyShareUrl ? (
                  <p className="text-xs font-semibold text-indigo-700">
                    Generando miniatura de tu Historia...
                  </p>
                ) : storyShareUrl ? (
                  <button
                    type="button"
                    onClick={handleDownloadStoryImage}
                    title="Toca la imagen para descargar tu Historia"
                    className="group flex flex-col items-center focus:outline-none"
                    style={{ cursor: 'pointer' }}
                  >
                    <img
                      src={storyShareUrl}
                      alt="Historia compartible"
                      className="tt-ticket-reveal max-h-80 w-auto max-w-full rounded-2xl border border-slate-200 shadow-md transition group-hover:scale-[1.01]"
                    />
                    <span className="mt-2 text-[11px] font-bold text-indigo-700">
                      Toca la imagen para descargar tu Historia
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleGenerateStory}
                    className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
                    style={{ cursor: 'pointer' }}
                  >
                    ✨ Generar imagen para mi Historia / Estado
                  </button>
                )}
              </div>

              {storyShareUrl && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleShareStoryNative}
                    className="rounded-xl bg-indigo-600 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                    style={{ cursor: 'pointer' }}
                  >
                    Compartir / Guardar Historia
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadStoryImage}
                    className="rounded-xl border border-indigo-200 bg-white py-2.5 text-center text-xs font-bold text-indigo-900 hover:bg-indigo-50"
                    style={{ cursor: 'pointer' }}
                  >
                    Descargar imagen (PNG)
                  </button>
                </div>
              )}
            </div>

            {/* Resumen de viajeros y enlace privado */}
            <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm text-xs text-slate-700">
              <h3 className="text-sm font-extrabold text-slate-900">Detalle de tu reservación</h3>
              <div className="space-y-1.5">
                <p>
                  <strong>Lugares:</strong> {selectedReservation.seats || 1} asiento(s) (
                  {selectedReservation.adult_seats ?? selectedReservation.seats ?? 1} adulto(s),{' '}
                  {selectedReservation.child_seats ?? 0} niño(s)
                  {Number(selectedReservation.lap_infants) > 0
                    ? `, +${selectedReservation.lap_infants} en piernas`
                    : ''}
                  )
                </p>
                {Array.isArray(selectedReservation.package_selections) &&
                  selectedReservation.package_selections.length > 0 && (
                    <p>
                      <strong>Paquetes:</strong>{' '}
                      {formatPackageSelectionsSummary(selectedReservation.package_selections)}
                    </p>
                  )}
                {(selectedReservation.room_summary ||
                  (Array.isArray(selectedReservation.room_arrangement) &&
                    selectedReservation.room_arrangement.length > 0)) && (
                  <p>
                    <strong>Hospedaje:</strong>{' '}
                    {selectedReservation.room_summary ||
                      formatRoomArrangementSummary(selectedReservation.room_arrangement)}
                  </p>
                )}
                <p>
                  <strong>Asistentes:</strong>{' '}
                  {Array.isArray(selectedReservation.attendee_names)
                    ? selectedReservation.attendee_names.join(', ')
                    : selectedReservation.attendee_names || selectedReservation.holder_name}
                </p>
                <p>
                  <strong>Método de pago:</strong>{' '}
                  {formatPaymentMethodLabel(
                    getReservationPaymentMethod(selectedReservation),
                    linkedTour ? tourOffers3MSI(linkedTour) : true
                  )}
                </p>
                <p>
                  <strong>Punto de salida:</strong>{' '}
                  {selectedReservation.departure_place ||
                    linkedDate?.departure_place ||
                    'Parque Juárez (frente a Woolworth)'}
                </p>
                {String(selectedReservation.client_notes || '').trim() && (
                  <div className="mt-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
                    <strong className="text-amber-900">Tu nota para la agencia:</strong>{' '}
                    <span>{selectedReservation.client_notes}</span>
                  </div>
                )}
              </div>

              {(() => {
                const groupUrl = String(linkedDate?.whatsapp_group_url || '').trim();
                const stLower = String(selectedReservation.status || '').trim().toLowerCase();
                const isEligibleForGroup =
                  Boolean(groupUrl) &&
                  !tripConcluded &&
                  stLower !== 'cancelada' &&
                  stLower !== 'cancelled' &&
                  stLower !== 'rechazada' &&
                  !(stLower === 'pendiente_pago_tarjeta' && effectivePaid <= 0);
                if (!isEligibleForGroup) return null;
                return (
                  <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/80 p-4 space-y-2">
                    <p className="text-xs font-black text-emerald-950">
                      💬 Grupo de WhatsApp del viaje ya disponible
                    </p>
                    <p className="text-[11px] text-emerald-900">
                      Únete al grupo oficial de tu salida para recibir avisos de abordaje, ubicación en vivo y recomendaciones del viaje.
                    </p>
                    <a
                      href={groupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-emerald-700"
                    >
                      Unirme al grupo de WhatsApp →
                    </a>
                  </div>
                );
              })()}

              {!tripConcluded && remainingAmount > 0 && (
                <div className="border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => switchCheckSubView('abono')}
                    className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 sm:w-auto"
                    style={{ cursor: 'pointer' }}
                  >
                    Registrar un abono →
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-VISTA B: REGISTRAR UN ABONO + HISTORIAL DE PAGOS                 */}
      {/* ==================================================================== */}
      {activeSubView === 'abono' && !tripConcluded && (
        <div className="tt-step-enter grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 lg:col-span-7">
            <div>
              <span className="inline-block rounded-full bg-lime-100 px-3 py-0.5 text-[11px] font-extrabold text-lime-900">
                Paso 2 de 2 · Sube tu comprobante
              </span>
              <h3 className="mt-1.5 text-lg font-black text-slate-900">
                Enviar comprobante de abono
              </h3>
              <p className="text-xs text-slate-500">
                Realiza tu transferencia o depósito a la cuenta activa y sube la captura o PDF aquí abajo.
              </p>
            </div>

            {abonoSuccess && (
              <div className="tt-step-enter space-y-3 rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-4 text-xs text-emerald-950 shadow-sm">
                <p className="text-sm font-black text-emerald-900">
                  ✓ ¡Comprobante de abono recibido por {formatMXN(abonoSuccess.amount)}!
                </p>
                <p className="leading-relaxed">
                  Tu comprobante quedó registrado para el folio <strong className="font-mono">{abonoSuccess.folio}</strong>. Nuestro equipo lo va a revisar y, en cuanto quede validado en cuenta, recibirás una <strong>notificación de confirmación por correo electrónico y/o WhatsApp</strong>.
                </p>
                <a
                  href={buildWhatsAppConfirmationUrl({
                    phone: BRAND_INFO.phone || '2381280864',
                    message: `Hola ${BRAND_INFO.agencyName}, acabo de registrar un abono de ${formatMXN(abonoSuccess.amount)} para mi reservación ${abonoSuccess.folio} (${selectedReservation.tour_title}${departureDateVal ? ` · ${formatDateES(departureDateVal)}` : ''}).\n\nEnlace de mi reservación:\n${directLink}`,
                  })}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                >
                  Avisar por WhatsApp que envié mi abono →
                </a>
              </div>
            )}

            {/* Si la reservación es con tarjeta y tiene saldo: pago en línea directo con Clip (máx. 3 MSI) */}
            {getReservationPaymentMethod(selectedReservation) === 'card' && remainingAmount > 0 && (() => {
              const abonoOffers3Msi = linkedTour ? tourOffers3MSI(linkedTour) : true;
              const numAbono = Number(abonoAmount) || 0;
              return (
                <div className="space-y-3 rounded-2xl border-2 border-blue-200 bg-gradient-to-br from-blue-50 via-white to-indigo-50 p-4 text-xs text-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-blue-600 px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                      💳 Pago en línea con Clip
                    </span>
                    {abonoOffers3Msi && (
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                        Hasta 3 MSI (desde $300 MXN)
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-black text-slate-900">
                    Paga tu abono con tarjeta de débito o crédito
                  </p>
                  <p className="text-slate-600">
                    Ingresa el monto que deseas abonar; te llevaremos a la página segura de Clip y al completar el pago tu saldo se actualizará automáticamente sin subir capturas.
                  </p>

                  <div className="space-y-2 rounded-xl border border-blue-200 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-700">
                        Monto a pagar con tarjeta ($) *
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setAbonoAmount(String(remainingAmount));
                          setAbonoError('');
                        }}
                        className="rounded-lg bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                        style={{ cursor: 'pointer' }}
                      >
                        Liquidar restante ({formatMXN(remainingAmount)})
                      </button>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      max={remainingAmount}
                      value={abonoAmount}
                      onChange={(e) => {
                        setAbonoAmount(e.target.value);
                        setAbonoError('');
                      }}
                      placeholder={`Ej. ${Math.min(500, remainingAmount)}`}
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-black text-slate-900"
                    />
                    {abonoOffers3Msi && numAbono > 0 && (
                      <p className="text-[11px] font-semibold text-indigo-800">
                        {numAbono >= 300
                          ? '✓ Elegible para 1 exhibición o hasta 3 Meses Sin Intereses (según banco).'
                          : 'Para diferir a 3 MSI en Clip el monto mínimo es de $300.00 MXN.'}
                      </p>
                    )}
                  </div>

                  {abonoError && !abonoManualFallback && (
                    <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                      {abonoError}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={creatingClipAbono}
                    onClick={handlePayAbonoWithClip}
                    className="w-full rounded-2xl bg-blue-600 py-3.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
                    style={{ cursor: 'pointer' }}
                  >
                    {creatingClipAbono
                      ? 'Conectando con Clip...'
                      : numAbono > 0
                      ? `💳 Pagar ${formatMXN(numAbono)} con tarjeta (Clip) →`
                      : '💳 Pagar abono con tarjeta (Clip) →'}
                  </button>

                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => setAbonoManualFallback((prev) => !prev)}
                      className="text-[11px] font-bold text-slate-500 underline hover:text-slate-800"
                      style={{ cursor: 'pointer' }}
                    >
                      {abonoManualFallback
                        ? 'Ocultar opción de transferencia / comprobante manual'
                        : '¿Prefieres pagar por transferencia Banorte o subir un comprobante manual?'}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Cuenta bancaria activa y carga manual (siempre visible en efectivo; desplegable en tarjeta) */}
            {(getReservationPaymentMethod(selectedReservation) !== 'card' ||
              remainingAmount <= 0 ||
              abonoManualFallback) && activeBankAccount && (
              <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
                <p className="font-extrabold text-slate-900">
                  Cuenta activa para transferencia o depósito ({activeBankAccount.bank})
                </p>

                <div className="space-y-2">
                  {[
                    { key: 'holder', label: 'Titular', val: activeBankAccount.holder, btn: 'Copiar nombre', done: '✓ Nombre copiado', mono: false },
                    { key: 'card', label: 'TARJETA', val: activeBankAccount.cardNumber, btn: 'Copiar tarjeta', done: '✓ Tarjeta copiada', mono: true },
                    { key: 'clabe', label: 'CLABE', val: activeBankAccount.clabe, btn: 'Copiar CLABE', done: '✓ CLABE copiada', mono: true },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2"
                    >
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold uppercase text-slate-400">
                          {item.label}
                        </span>
                        <p className={`${item.mono ? 'font-mono text-sm' : 'text-xs'} font-bold text-slate-900`}>
                          {item.val}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText(item.val, item.key)}
                        className="rounded-lg border px-3 py-1.5 text-[11px] font-bold transition"
                        style={{
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          backgroundColor: copiedField === item.key ? '#059669' : '#f8fafc',
                          borderColor: copiedField === item.key ? '#059669' : '#cbd5e1',
                          color: copiedField === item.key ? '#ffffff' : '#334155',
                        }}
                      >
                        {copiedField === item.key ? item.done : item.btn}
                      </button>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                  <span className="font-bold text-slate-900">Depósito en cajero BANORTE:</span>{' '}
                  <span className="font-mono font-bold">
                    Cuenta {activeBankAccount.accountNumber}
                  </span>
                </div>
              </div>
            )}

            {(getReservationPaymentMethod(selectedReservation) !== 'card' ||
              remainingAmount <= 0 ||
              abonoManualFallback) && (
            <form onSubmit={handleUploadAbono} className="space-y-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-slate-700">
                    Monto del abono ($) *
                  </label>
                  {remainingAmount > 0 && (
                    <button
                      type="button"
                      onClick={() => setAbonoAmount(String(remainingAmount))}
                      className="rounded-lg bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                    >
                      Liquidar restante ({formatMXN(remainingAmount)})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={abonoAmount}
                  onChange={(e) => setAbonoAmount(e.target.value)}
                  placeholder="Ej. 500"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-base font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Foto, captura o PDF del comprobante *
                </label>
                <input
                  key={abonoFileInputKey}
                  type="file"
                  required
                  accept="image/*,application/pdf"
                  onChange={(e) => setAbonoFile(e.target.files?.[0] || null)}
                  className="mt-1.5 w-full rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs"
                />
              </div>

              {abonoError && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                  {abonoError}
                </p>
              )}

              <button
                type="submit"
                disabled={uploadingAbono}
                className="w-full rounded-2xl py-3.5 text-sm font-extrabold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60"
                style={{ backgroundColor: BRAND_INFO.colors.orange, cursor: 'pointer' }}
              >
                {uploadingAbono ? 'Subiendo comprobante...' : 'Enviar comprobante de abono'}
              </button>
            </form>
            )}
          </div>

          {/* Historial de comprobantes */}
          <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
            <h3 className="text-sm font-extrabold text-slate-900">
              Historial de pagos ({payments.length})
            </h3>
            {payments.length === 0 ? (
              <p className="rounded-2xl bg-slate-50 p-4 text-xs text-slate-500">
                Aún no hay abonos adicionales registrados en esta reservación.
              </p>
            ) : (
              <div className="space-y-2.5">
                {payments.map((p) => {
                  const clipInfo = parseClipReceipt(p.receipt_url);
                  return (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50 px-3.5 py-3 text-xs"
                    >
                      <div>
                        <p className="font-extrabold text-slate-900">
                          {formatMXN(
                            p.status === 'confirmed' ? p.confirmed_amount : p.reported_amount
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {p.payment_type === 'anticipo' ? 'Anticipo inicial' : 'Abono adicional'}
                          {clipInfo && (
                            <span className="ml-1.5 font-bold text-blue-700">
                              · 💳 Clip{clipInfo.receiptNo ? ` #${clipInfo.receiptNo}` : ''}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {clipInfo && p.status === 'pending' && (
                          <button
                            type="button"
                            disabled={verifyingClip}
                            onClick={() => handleVerifyClipPayments(selectedReservation)}
                            className="rounded-lg border border-blue-200 bg-white px-2 py-1 text-[10px] font-extrabold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                            style={{ cursor: 'pointer' }}
                          >
                            {verifyingClip ? '...' : 'Verificar'}
                          </button>
                        )}
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                            p.status === 'confirmed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : p.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {p.status === 'confirmed'
                            ? 'Confirmado'
                            : p.status === 'rejected'
                            ? 'Rechazado'
                            : clipInfo
                            ? 'Pendiente Clip'
                            : 'En revisión'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {isQuickAbonoView && tripConcluded && (
        <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600 shadow-sm">
          Este viaje ya concluyó y no admite nuevos abonos.
        </div>
      )}

      {isQuickAbonoView && (
        <div className="pt-1">
          <button
            type="button"
            onClick={handleGoToFullReservation}
            className="w-full rounded-2xl border-2 border-blue-200 bg-white py-3.5 text-sm font-extrabold text-blue-700 shadow-sm transition hover:border-blue-400 hover:bg-blue-50"
            style={{ cursor: 'pointer' }}
          >
            Ir a mi Reservación →
          </button>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-VISTA C: EDITAR DATOS Y AGREGAR MÁS PERSONAS                     */}
      {/* ==================================================================== */}
      {activeSubView === 'edit' && !tripConcluded && (() => {
        const editEmailTypo = detectEmailTypo(editEmail);
        const editEmLen = normalizePhone10(editEmergencyPhone).length;
        const holderPhone10 = normalizePhone10(selectedReservation.phone || '');
        const editSamePhone =
          holderPhone10.length === 10 &&
          editEmLen === 10 &&
          normalizePhone10(editEmergencyPhone) === holderPhone10;
        const maxExtraSeats = dateCapacityInfo.hasLimit
          ? Math.max(0, dateCapacityInfo.availableSeats || 0)
          : null;
        const remainingExtraSeats =
          maxExtraSeats !== null ? Math.max(0, maxExtraSeats - editPeopleTotals.addedPaidSeats) : null;
        const hasSeatOrRoomChanges =
          editPeopleTotals.addedPaidSeats > 0 ||
          addedLapInfants > 0 ||
          editPricingSummary.extraLodgingDiff !== 0;
        const singleEditPkg = editTourPackages[0] || null;
        const singleEditLine = editPricingSummary.lines[0] || null;
        const singleAdded = singleEditPkg
          ? addedPackageCounts[singleEditPkg.id] || { adults: 0, children: 0 }
          : { adults: 0, children: 0 };

        return (
          <form
            onSubmit={handleSaveAllowedEdits}
            className="tt-step-enter mx-auto max-w-3xl space-y-5"
          >
            {/* BLOQUE 1: AGREGAR MÁS PERSONAS */}
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="inline-block rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-extrabold text-blue-800">
                    Lugares y acompañantes
                  </span>
                  <h3 className="mt-1 text-lg font-black text-slate-900">
                    ¿Deseas agregar más personas a tu reservación?
                  </h3>
                  <p className="text-xs text-slate-500">
                    Se respetan los precios, forma de pago ({editPricingSummary.paymentMethodLabel || formatPaymentMethodLabel(originalPaymentMethod)})
                    {originalPromoCode ? ` y tu código ${originalPromoCode}` : ''} de tu reservación original.
                  </p>
                </div>
                {dateCapacityInfo.hasLimit && (
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      dateCapacityInfo.isSoldOut
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {dateCapacityInfo.isSoldOut
                      ? 'Cupo lleno'
                      : `${remainingExtraSeats} lugar${remainingExtraSeats === 1 ? '' : 'es'} disponible${remainingExtraSeats === 1 ? '' : 's'}`}
                  </span>
                )}
              </div>

              {dateCapacityInfo.isSoldOut ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
                  Esta fecha ya alcanzó su cupo máximo; aún puedes cambiar nombres y datos de contacto abajo, pero ya no hay lugares adicionales disponibles.
                </div>
              ) : (
                <div className="space-y-3">
                  {editTourHasMultiplePackages ? (
                    editPricingSummary.lines.map((line) => {
                      const orig = origPackageMap.counts[line.package_id] || { adults: 0, children: 0 };
                      const add = addedPackageCounts[line.package_id] || { adults: 0, children: 0 };
                      const canAddMore = !dateCapacityInfo.hasLimit || remainingExtraSeats > 0;
                      return (
                        <div
                          key={line.package_id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-black text-slate-900">{line.package_name}</p>
                              <p className="text-[11px] text-slate-600">
                                Adulto: <strong>{formatMXN(line.locked_adult_unit_price)}</strong> · Niño (≤10 años):{' '}
                                <strong>{formatMXN(line.locked_child_unit_price)}</strong>
                              </p>
                            </div>
                            {(add.adults > 0 || add.children > 0) && (
                              <span className="rounded-full bg-blue-600 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                                +{add.adults + add.children} nuevo(s)
                              </span>
                            )}
                          </div>
                          <div className="grid gap-2.5 sm:grid-cols-2">
                            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                              <div>
                                <p className="text-xs font-extrabold text-slate-800">Adultos</p>
                                <p className="text-[10px] text-slate-500">
                                  Actuales: {orig.adults}{add.adults > 0 ? ` (+${add.adults})` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={add.adults <= 0}
                                  onClick={() => handleAdjustAddedPackage(line.package_id, 'adults', -1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-base font-black text-slate-800 disabled:opacity-35"
                                >
                                  −
                                </button>
                                <span className="w-6 text-center text-sm font-black text-slate-900">
                                  {orig.adults + add.adults}
                                </span>
                                <button
                                  type="button"
                                  disabled={!canAddMore}
                                  onClick={() => handleAdjustAddedPackage(line.package_id, 'adults', 1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-base font-black text-white disabled:opacity-35"
                                >
                                  +
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                              <div>
                                <p className="text-xs font-extrabold text-slate-800">Niños (≤10 años)</p>
                                <p className="text-[10px] text-slate-500">
                                  Actuales: {orig.children}{add.children > 0 ? ` (+${add.children})` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={add.children <= 0}
                                  onClick={() => handleAdjustAddedPackage(line.package_id, 'children', -1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-base font-black text-slate-800 disabled:opacity-35"
                                >
                                  −
                                </button>
                                <span className="w-6 text-center text-sm font-black text-slate-900">
                                  {orig.children + add.children}
                                </span>
                                <button
                                  type="button"
                                  disabled={!canAddMore}
                                  onClick={() => handleAdjustAddedPackage(line.package_id, 'children', 1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-base font-black text-white disabled:opacity-35"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ) : singleEditPkg && singleEditLine ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                        <div>
                          <p className="text-sm font-black text-slate-900">Adultos</p>
                          <p className="text-[11px] text-slate-600">
                            {formatMXN(singleEditLine.locked_adult_unit_price)} c/u · Actuales: {editPeopleTotals.origAdults}
                            {singleAdded.adults > 0 ? ` (+${singleAdded.adults})` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={singleAdded.adults <= 0}
                            onClick={() => handleAdjustAddedPackage(singleEditPkg.id, 'adults', -1)}
                            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-300 bg-white text-lg font-black text-slate-800 disabled:opacity-35"
                          >
                            −
                          </button>
                          <span className="w-7 text-center text-base font-black text-slate-900">
                            {editPeopleTotals.totalAdults}
                          </span>
                          <button
                            type="button"
                            disabled={dateCapacityInfo.hasLimit && remainingExtraSeats <= 0}
                            onClick={() => handleAdjustAddedPackage(singleEditPkg.id, 'adults', 1)}
                            className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-lg font-black text-white disabled:opacity-35"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                        <div>
                          <p className="text-sm font-black text-slate-900">Niños (≤10 años)</p>
                          <p className="text-[11px] text-slate-600">
                            {formatMXN(singleEditLine.locked_child_unit_price)} c/u · Actuales: {editPeopleTotals.origChildren}
                            {singleAdded.children > 0 ? ` (+${singleAdded.children})` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={singleAdded.children <= 0}
                            onClick={() => handleAdjustAddedPackage(singleEditPkg.id, 'children', -1)}
                            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-300 bg-white text-lg font-black text-slate-800 disabled:opacity-35"
                          >
                            −
                          </button>
                          <span className="w-7 text-center text-base font-black text-slate-900">
                            {editPeopleTotals.totalChildren}
                          </span>
                          <button
                            type="button"
                            disabled={dateCapacityInfo.hasLimit && remainingExtraSeats <= 0}
                            onClick={() => handleAdjustAddedPackage(singleEditPkg.id, 'children', 1)}
                            className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-lg font-black text-white disabled:opacity-35"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* Niños en piernas (hasta 3 años) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <div>
                      <p className="text-xs font-black text-slate-900">
                        Niños de hasta 3 años en piernas ($0.00 · sin asiento ni entradas)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Actuales: {origLapInfants}{addedLapInfants > 0 ? ` (+${addedLapInfants} nuevo)` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={addedLapInfants <= 0}
                        onClick={() => {
                          setAddedLapInfants((n) => Math.max(0, n - 1));
                          setEditDirty(true);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-base font-black text-slate-800 disabled:opacity-35"
                      >
                        −
                      </button>
                      <span className="w-6 text-center text-sm font-black text-slate-900">
                        {editPeopleTotals.totalLapInfants}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAddedLapInfants((n) => n + 1);
                          setEditDirty(true);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-base font-black text-white"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                Puedes agregar lugares nuevos mientras haya disponibilidad. Para reducir o cancelar lugares ya reservados contáctanos por WhatsApp.
              </p>
            </div>

            {/* BLOQUE 2: REACOMODO DE HABITACIONES (SI ES VIAJE CON HOSPEDAJE) */}
            {editPeopleTotals.newHasLodging && (
              <div className="space-y-4 rounded-3xl border-2 border-indigo-200 bg-indigo-50/40 p-5 shadow-sm sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-black text-slate-900">
                      Acomodo de habitaciones
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {editPeopleTotals.addedPaidSeats > 0 || addedLapInfants > 0
                        ? 'Agregaste nuevos asistentes: confirma cómo se acomodarán ahora todas las personas (máximo 4 por habitación).'
                        : 'Máximo 4 personas por habitación, incluyendo niños.'}
                    </p>
                  </div>
                  <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-extrabold text-indigo-900">
                    {editPeopleTotals.newLodgingPeople} viajero{editPeopleTotals.newLodgingPeople === 1 ? '' : 's'}
                  </span>
                </div>

                {editSingleAdultPolicy === 'shared_or_private' ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditSingleAdultRoomMode('shared');
                        setEditDirty(true);
                      }}
                      className={`rounded-2xl border-2 p-4 text-left text-xs transition ${
                        editSingleAdultRoomMode === 'shared'
                          ? 'border-blue-600 bg-white shadow-sm'
                          : 'border-slate-200 bg-white/80'
                      }`}
                      style={{ cursor: 'pointer' }}
                    >
                      <p className="font-black text-slate-900">
                        Habitación compartida ($0.00 extra)
                      </p>
                      <p className="mt-1 text-slate-600">
                        Posibilidad de compartir habitación con otra persona del mismo género, en camas separadas.
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditSingleAdultRoomMode('private');
                        setEditDirty(true);
                      }}
                      className={`rounded-2xl border-2 p-4 text-left text-xs transition ${
                        editSingleAdultRoomMode === 'private'
                          ? 'border-indigo-600 bg-white shadow-sm'
                          : 'border-slate-200 bg-white/80'
                      }`}
                      style={{ cursor: 'pointer' }}
                    >
                      <p className="font-black text-slate-900">
                        Habitación privada (+{formatMXN(editPricingSummary.lodgingCostPerPerson)})
                      </p>
                      <p className="mt-1 text-slate-600">
                        Habitación exclusiva. No se comparte con nadie más.
                      </p>
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2.5">
                      {editRoomArrangement.map((room, idx) => {
                        const canMinus = canAdjustRoomOccupancy(editRoomArrangement, idx, -1);
                        const canPlus = canAdjustRoomOccupancy(editRoomArrangement, idx, 1);
                        return (
                          <div
                            key={idx}
                            className="rounded-2xl border border-slate-200 bg-white p-3.5 text-xs shadow-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="text-sm font-black text-slate-900">
                                  Habitación {idx + 1} · {getRoomTypeLabel(room.occupancy)}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Máximo 4 personas por habitación, incluyendo niños
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={!canMinus}
                                  onClick={() => handleEditRoomAdjust(idx, -1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-base font-black text-slate-800 disabled:opacity-35"
                                >
                                  −
                                </button>
                                <span className="w-6 text-center text-base font-black text-slate-900">
                                  {room.occupancy}
                                </span>
                                <button
                                  type="button"
                                  disabled={!canPlus}
                                  onClick={() => handleEditRoomAdjust(idx, 1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-base font-black text-white disabled:opacity-35"
                                >
                                  +
                                </button>
                                {editRoomArrangement.length > editRoomValidation.minRooms && (
                                  <button
                                    type="button"
                                    onClick={() => handleEditRoomRemove(idx)}
                                    className="rounded-xl bg-rose-100 px-2.5 py-1.5 text-[11px] font-bold text-rose-800"
                                  >
                                    Quitar
                                  </button>
                                )}
                              </div>
                            </div>
                            <input
                              type="text"
                              value={room.notes || ''}
                              onChange={(e) => handleEditRoomNote(idx, e.target.value)}
                              placeholder="Opcional: ¿quiénes se quedan en esta habitación?"
                              className="mt-2.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                            />
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {editRoomArrangement.length < editRoomValidation.maxRooms ? (
                        <button
                          type="button"
                          onClick={handleEditRoomAdd}
                          className="rounded-xl border border-indigo-300 bg-white px-3.5 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-50"
                          style={{ cursor: 'pointer' }}
                        >
                          + Agregar otra habitación
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          Máximo {editRoomValidation.maxRooms} habitación(es).
                        </span>
                      )}
                      <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                        ✓ Acomodadas: {editRoomValidation.assignedPeople}/{editPeopleTotals.newLodgingPeople}
                      </span>
                    </div>

                    {editPricingSummary.newExtraLodgingAmount > 0 && (
                      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                        <strong>Cargo por hospedaje adicional:</strong> {editPricingSummary.newExtraLodgingLabel} (+
                        {formatMXN(editPricingSummary.newExtraLodgingAmount)}).
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* BLOQUE 3: DATOS DE CONTACTO Y NOMBRES DE ASISTENTES (ACTUALES + NUEVOS) */}
            <div className="space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div>
                <h3 className="text-lg font-black text-slate-900">
                  Datos de contacto y asistentes
                </h3>
                <p className="text-xs text-slate-500">
                  Puedes corregir tu correo, contacto de emergencia y cambiar los nombres de las personas registradas (las etiquetas de tarifa/edad se conservan protegidas).
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700">Correo electrónico *</label>
                  <input
                    type="email"
                    required
                    value={editEmail}
                    onChange={(e) => {
                      setEditEmail(e.target.value.replace(/\s+/g, ''));
                      setEditDirty(true);
                      setSaveError('');
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                  />
                  {editEmailTypo && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                      <span>
                        ¿Quisiste decir <strong>{editEmailTypo}</strong>?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditEmail(editEmailTypo);
                          setEditDirty(true);
                          setSaveError('');
                        }}
                        className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-amber-700"
                        style={{ cursor: 'pointer' }}
                      >
                        Corregir
                      </button>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <p className="text-xs font-extrabold text-slate-800">
                    Contacto de emergencia (persona que no viaja contigo) *
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600">
                        Nombre y parentesco *
                      </label>
                      <input
                        type="text"
                        required
                        value={editEmergencyName}
                        onChange={(e) => {
                          setEditEmergencyName(e.target.value);
                          setEditDirty(true);
                          setSaveError('');
                        }}
                        placeholder="Ej. Rosa Hernández (Mamá)"
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-[11px] font-bold text-slate-600">
                          Teléfono (10 dígitos) *
                        </label>
                        <span
                          className={`text-[11px] font-bold ${
                            editSamePhone
                              ? 'text-rose-600'
                              : editEmLen === 10
                              ? 'text-emerald-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {editEmLen}/10
                        </span>
                      </div>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={14}
                        required
                        value={editEmergencyPhone}
                        onChange={(e) => {
                          setEditEmergencyPhone(normalizePhone10(e.target.value));
                          setEditDirty(true);
                          setSaveError('');
                        }}
                        placeholder="Ej. 2389876543"
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold tracking-wide"
                      />
                    </div>
                  </div>
                  {editSamePhone && (
                    <p className="text-[11px] font-bold text-rose-600">
                      El teléfono de emergencia debe ser distinto al WhatsApp del titular.
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-extrabold text-slate-700">
                  Asistentes registrados actualmente *
                </label>
                {editAttendeeItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-700">
                        Asistente {idx + 1}
                      </span>
                      {item.tag && (
                        <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-bold text-indigo-800">
                          {item.tag.replace(/^\(|\)$/g, '')}
                        </span>
                      )}
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        value={item.firstName}
                        onChange={(e) => {
                          const next = [...editAttendeeItems];
                          next[idx] = { ...next[idx], firstName: e.target.value };
                          setEditAttendeeItems(next);
                          setEditDirty(true);
                          setSaveError('');
                        }}
                        placeholder="Nombre(s) *"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                      />
                      <input
                        type="text"
                        required
                        value={item.lastName}
                        onChange={(e) => {
                          const next = [...editAttendeeItems];
                          next[idx] = { ...next[idx], lastName: e.target.value };
                          setEditAttendeeItems(next);
                          setEditDirty(true);
                          setSaveError('');
                        }}
                        placeholder="Apellidos *"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                      />
                    </div>
                  </div>
                ))}

                {/* Campos para las NUEVAS personas agregadas */}
                {addedAttendeeSlots.length > 0 && (
                  <div className="space-y-3 border-t border-blue-100 pt-3">
                    <label className="block text-xs font-extrabold text-blue-800">
                      Datos de los nuevos lugares que estás agregando ({addedAttendeeSlots.length}) *
                    </label>
                    {addedAttendeeSlots.map((slot, idx) => {
                      const entry = addedAttendeeEntries[idx] || { firstName: '', lastName: '', age: '' };
                      return (
                        <div
                          key={`new-att-${idx}`}
                          className="rounded-2xl border-2 border-blue-200 bg-blue-50/40 p-3.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-blue-950">
                              {slot.label} *
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                Nuevo lugar
                              </span>
                              {slot.isChild && (
                                <select
                                  value={entry.age || ''}
                                  onChange={(e) => {
                                    const next = [...addedAttendeeEntries];
                                    next[idx] = { ...entry, age: e.target.value };
                                    setAddedAttendeeEntries(next);
                                    setSaveError('');
                                  }}
                                  className="rounded-xl border border-blue-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-800"
                                >
                                  <option value="">Edad *</option>
                                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((age) => (
                                    <option key={age} value={String(age)}>
                                      {age} {age === 1 ? 'año' : 'años'}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </div>
                          <div className="grid gap-2.5 sm:grid-cols-2">
                            <input
                              type="text"
                              required
                              value={entry.firstName}
                              onChange={(e) => {
                                const next = [...addedAttendeeEntries];
                                next[idx] = { ...entry, firstName: e.target.value };
                                setAddedAttendeeEntries(next);
                                setSaveError('');
                              }}
                              placeholder="Nombre(s) *"
                              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                            />
                            <input
                              type="text"
                              required
                              value={entry.lastName}
                              onChange={(e) => {
                                const next = [...addedAttendeeEntries];
                                next[idx] = { ...entry, lastName: e.target.value };
                                setAddedAttendeeEntries(next);
                                setSaveError('');
                              }}
                              placeholder="Apellidos *"
                              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {addedLapEntries.length > 0 && (
                  <div className="space-y-3 border-t border-amber-100 pt-3">
                    <label className="block text-xs font-extrabold text-amber-800">
                      Nuevos menores en piernas ({addedLapEntries.length}) *
                    </label>
                    {addedLapEntries.map((entry, idx) => (
                      <div
                        key={`new-lap-${idx}`}
                        className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-amber-950">
                            Nuevo menor en piernas {idx + 1} *
                          </span>
                          <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            Sin asiento ni entradas
                          </span>
                        </div>
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <input
                            type="text"
                            required
                            value={entry.firstName}
                            onChange={(e) => {
                              const next = [...addedLapEntries];
                              next[idx] = { ...entry, firstName: e.target.value };
                              setAddedLapEntries(next);
                              setSaveError('');
                            }}
                            placeholder="Nombre(s) *"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                          />
                          <input
                            type="text"
                            required
                            value={entry.lastName}
                            onChange={(e) => {
                              const next = [...addedLapEntries];
                              next[idx] = { ...entry, lastName: e.target.value };
                              setAddedLapEntries(next);
                              setSaveError('');
                            }}
                            placeholder="Apellidos *"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Resumen económico en vivo si agregó personas o cambió hospedaje */}
              {hasSeatOrRoomChanges && (
                <div className="space-y-2 rounded-2xl border-2 border-blue-200 bg-blue-50/50 p-4 text-xs text-slate-800">
                  <p className="text-sm font-black text-blue-950">
                    Nuevo resumen de tu reservación
                  </p>
                  <div className="flex justify-between">
                    <span>Total anterior ({selectedReservation.seats || 1} asiento(s))</span>
                    <span className="font-bold">{formatMXN(effectiveTotal)}</span>
                  </div>
                  {editPricingSummary.addedSeatsCost > 0 && (
                    <div className="flex justify-between text-blue-900 font-bold">
                      <span>Lugares adicionales (+{editPeopleTotals.addedPaidSeats})</span>
                      <span>+{formatMXN(editPricingSummary.addedSeatsCost)}</span>
                    </div>
                  )}
                  {editPricingSummary.extraLodgingDiff !== 0 && (
                    <div className="flex justify-between font-bold text-indigo-900">
                      <span>Ajuste de hospedaje por nuevo acomodo</span>
                      <span>
                        {editPricingSummary.extraLodgingDiff > 0 ? '+' : '−'}
                        {formatMXN(Math.abs(editPricingSummary.extraLodgingDiff))}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-blue-200 pt-2 text-sm font-black text-slate-900">
                    <span>Nuevo total ({editPeopleTotals.totalPaidSeats} asiento(s))</span>
                    <span>{formatMXN(editPricingSummary.projectedTotal)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-800 font-bold">
                    <span>Ya abonado</span>
                    <span>{formatMXN(effectivePaid)}</span>
                  </div>
                  <div className="flex justify-between text-amber-800 font-black">
                    <span>Nuevo saldo pendiente por liquidar</span>
                    <span>{formatMXN(Math.max(0, editPricingSummary.projectedTotal - effectivePaid))}</span>
                  </div>
                  {editPricingSummary.addedMinDeposit > 0 && (
                    <p className="rounded-xl bg-amber-100 px-3 py-2 text-[11px] font-bold text-amber-950">
                      Anticipo sugerido para apartar los nuevos lugares: {formatMXN(editPricingSummary.addedMinDeposit)}. Después de guardar podrás subir tu comprobante en "Registrar un abono".
                    </p>
                  )}
                </div>
              )}

              {saveError && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700">
                  {saveError}
                </p>
              )}

              {saveMessage && (
                <div className="space-y-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-3.5 text-xs font-bold text-emerald-900">
                  <p>{saveMessage}</p>
                  {lastAddedSeatsSaved > 0 && remainingAmount > 0 && (
                    <button
                      type="button"
                      onClick={() => switchCheckSubView('abono')}
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                      style={{ cursor: 'pointer' }}
                    >
                      Subir comprobante de anticipo / abono ahora →
                    </button>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={savingChanges}
                className="w-full rounded-2xl bg-blue-600 py-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
                style={{ cursor: 'pointer' }}
              >
                {savingChanges
                  ? 'Guardando cambios...'
                  : editPeopleTotals.addedPaidSeats > 0
                  ? `Guardar cambios y agregar ${editPeopleTotals.addedPaidSeats} lugar${editPeopleTotals.addedPaidSeats === 1 ? '' : 'es'}`
                  : 'Guardar cambios'}
              </button>
            </div>
          </form>
        );
      })()}

      {/* Modal de confirmación inmediata al subir comprobante de abono */}
      {typeof document !== 'undefined' &&
        abonoConfirmModalOpen &&
        abonoSuccess &&
        createPortal(
          <div
            onClick={() => setAbonoConfirmModalOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 90,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="tt-step-enter w-full max-w-md space-y-4 rounded-3xl border-2 border-emerald-300 bg-white p-6 shadow-2xl"
            >
              <div className="flex flex-col items-center text-center space-y-2.5">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-3xl text-emerald-700">
                  ✓
                </div>
                <span className="rounded-full bg-emerald-100 px-3 py-0.5 text-[11px] font-extrabold text-emerald-800">
                  Comprobante enviado correctamente
                </span>
                <h3 className="text-xl font-black text-slate-900">
                  ¡Recibimos tu abono por {formatMXN(abonoSuccess.amount)}!
                </h3>
                <p className="text-xs leading-relaxed text-slate-600">
                  Tu comprobante para el folio{' '}
                  <strong className="font-mono text-slate-900">{abonoSuccess.folio}</strong> ya se encuentra{' '}
                  <strong>en revisión</strong> con nuestro equipo. En cuanto lo validemos en cuenta, recibirás una{' '}
                  <strong>notificación de confirmación por correo electrónico y/o WhatsApp</strong>.
                </p>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAbonoConfirmModalOpen(false)}
                  className="w-full rounded-2xl bg-emerald-600 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-emerald-700"
                  style={{ cursor: 'pointer' }}
                >
                  Entendido
                </button>
                <a
                  href={buildWhatsAppConfirmationUrl({
                    phone: BRAND_INFO.phone || '2381280864',
                    message: `Hola ${BRAND_INFO.agencyName}, acabo de registrar un abono de ${formatMXN(abonoSuccess.amount)} para mi reservación ${abonoSuccess.folio} (${selectedReservation.tour_title}${departureDateVal ? ` · ${formatDateES(departureDateVal)}` : ''}).\n\nEnlace de mi reservación:\n${directLink}`,
                  })}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full rounded-2xl border border-emerald-200 bg-emerald-50 py-2.5 text-center text-xs font-extrabold text-emerald-900 hover:bg-emerald-100"
                >
                  Avisar también por WhatsApp →
                </a>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
