import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, BRAND_INFO, getBankAccountById } from '../lib/supabase';
import {
  calculateMultiPackagePricing,
  formatMXN,
  normalizeTourPackages,
  getTourDisplayPrices,
  tourHasLodging,
  tourIsConcert,
  tourOffers3MSI,
  formatPaymentMethodLabel,
  getDateCapacityInfo,
  isTourAvailableForCatalog,
  getSingleAdultLodgingPolicy,
  buildDefaultRoomArrangement,
  rebalanceRoomsForCount,
  canAdjustRoomOccupancy,
  adjustRoomOccupancyAuto,
  validateRoomArrangement,
  getRoomTypeLabel,
  formatRoomArrangementSummary,
  formatPackageSelectionsSummary,
  validatePromoCode,
  formatPromoBenefitLabel,
} from '../lib/pricing';
import {
  generateSecureFolio,
  generateBoardingPassDataUrl,
  generateStoryShareDataUrl,
  buildWhatsAppConfirmationUrl,
  copyTextReliable,
  downloadImageReliable,
  shareImageReliable,
} from '../lib/ticketGenerator';
import {
  buildContractData,
  downloadContractPdf,
  formatDateES,
  formatHotelStars,
} from '../lib/contractGenerator';

const STEP_LABELS = [
  { id: 1, short: 'Viaje', title: 'Elige tu viaje' },
  { id: 2, short: 'Fecha', title: 'Fecha de salida' },
  { id: 3, short: 'Lugares', title: 'Lugares y forma de pago' },
  { id: 4, short: 'Viajeros', title: 'Datos de los viajeros' },
  { id: 5, short: 'Contrato', title: 'Contrato y firma' },
  { id: 6, short: 'Pago', title: 'Pago y comprobante' },
];

function formatShortTourDate(isoStr) {
  if (!isoStr) return 'Próximamente';
  return formatDateES(isoStr);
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

const BOOKING_DRAFT_KEY = 'tt_booking_draft_v1';
const BOOKING_DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas

function readBookingDraft() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(BOOKING_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > BOOKING_DRAFT_TTL_MS) {
      localStorage.removeItem(BOOKING_DRAFT_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeBookingDraft(payload) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(BOOKING_DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // Si el almacenamiento estuviera casi lleno por la imagen de firma, guardar al menos todo el formulario sin la firma
    try {
      const lite = { ...payload, signatureDataUrl: '', hasSignature: false };
      localStorage.setItem(BOOKING_DRAFT_KEY, JSON.stringify(lite));
    } catch {
      // ignore storage quota errors
    }
  }
}

function clearBookingDraftStorage() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(BOOKING_DRAFT_KEY);
  } catch {
    // ignore
  }
}

export default function ClientPortal({
  tours = [],
  tourDates = [],
  reservations = [],
  mediaList = [],
  promoCodes = [],
  activeBankAccountId = 'maria',
  activeTicketTemplateId = '',
  mediaFocalPoints = {},
  onReservationCreated,
  onBackHome,
  navHistory,
  onOpenCheckPortal,
}) {
  const signatureCanvasRef = useRef(null);
  const [initialDraft] = useState(() => readBookingDraft());

  // Detectar enlace mágico (?codigo=... y opcional ?tour=...)
  const [urlPromoInfo] = useState(() => {
    if (typeof window === 'undefined') return { code: '', tourId: '' };
    try {
      const params = new URLSearchParams(window.location.search);
      const code = String(params.get('codigo') || params.get('code') || '')
        .trim()
        .toUpperCase();
      const tourId = String(params.get('tour') || '').trim();
      return { code, tourId };
    } catch {
      return { code: '', tourId: '' };
    }
  });

  // Si ya hay un borrador válido para el mismo tour (o sin tour forzado en URL), no reiniciar al Paso 2
  const hasUsableDraft = Boolean(
    initialDraft &&
      initialDraft.selectedTourId &&
      Number(initialDraft.step) >= 2 &&
      (!urlPromoInfo.tourId ||
        String(urlPromoInfo.tourId) === String(initialDraft.selectedTourId))
  );

  const magicLinkHandledRef = useRef(hasUsableDraft);
  const restoredDepositRef = useRef(
    Boolean(hasUsableDraft && String(initialDraft?.reportedDeposit || '').trim())
  );
  const prevPricingSyncRef = useRef({ min: null, total: null, tourId: '' });

  const [restoredNotice, setRestoredNotice] = useState(hasUsableDraft);
  const [step, setStep] = useState(() =>
    hasUsableDraft ? Math.min(6, Math.max(1, Number(initialDraft.step) || 1)) : 1
  );
  const [selectedTourId, setSelectedTourId] = useState(() =>
    hasUsableDraft ? initialDraft.selectedTourId || '' : ''
  );
  const [selectedDateId, setSelectedDateId] = useState(() =>
    hasUsableDraft ? initialDraft.selectedDateId || '' : ''
  );
  const [promoInput, setPromoInput] = useState(() =>
    hasUsableDraft ? initialDraft.promoInput || '' : ''
  );
  const [appliedPromoCode, setAppliedPromoCode] = useState(() =>
    hasUsableDraft ? initialDraft.appliedPromoCode || '' : ''
  );
  const [appliedPromoObj, setAppliedPromoObj] = useState(null);
  const [promoFeedback, setPromoFeedback] = useState(null);

  // Conteo de lugares por paquete: { [pkgId]: { adults, children } }
  const [packageCounts, setPackageCounts] = useState(() =>
    hasUsableDraft && initialDraft.packageCounts && typeof initialDraft.packageCounts === 'object'
      ? initialDraft.packageCounts
      : {}
  );
  const [hasChildSeats, setHasChildSeats] = useState(() =>
    hasUsableDraft && initialDraft.hasChildSeats === 'yes' ? 'yes' : 'no'
  );
  const [hasLapInfants, setHasLapInfants] = useState(() =>
    hasUsableDraft && initialDraft.hasLapInfants === 'yes' ? 'yes' : 'no'
  );
  const [lapInfants, setLapInfants] = useState(() =>
    hasUsableDraft ? Math.max(0, Number(initialDraft.lapInfants) || 0) : 0
  );

  // Acomodo de habitaciones
  const [roomArrangement, setRoomArrangement] = useState(() =>
    hasUsableDraft && Array.isArray(initialDraft.roomArrangement)
      ? initialDraft.roomArrangement
      : []
  );
  const [singleAdultRoomMode, setSingleAdultRoomMode] = useState(() =>
    hasUsableDraft && initialDraft.singleAdultRoomMode === 'private' ? 'private' : 'shared'
  );
  const [paymentMethod, setPaymentMethod] = useState(() =>
    hasUsableDraft && initialDraft.paymentMethod === 'card' ? 'card' : 'cash'
  );

  // Datos del titular y asistentes (nombre y apellidos separados, SIN CURP)
  const [holderFirstName, setHolderFirstName] = useState(() => {
    if (!hasUsableDraft) return '';
    if (initialDraft.holderFirstName !== undefined) return initialDraft.holderFirstName || '';
    return splitFullName(initialDraft.holderName).firstName;
  });
  const [holderLastName, setHolderLastName] = useState(() => {
    if (!hasUsableDraft) return '';
    if (initialDraft.holderLastName !== undefined) return initialDraft.holderLastName || '';
    return splitFullName(initialDraft.holderName).lastName;
  });
  const holderName = joinFullName(holderFirstName, holderLastName);

  const [phone, setPhone] = useState(() =>
    hasUsableDraft ? normalizePhone10(initialDraft.phone || '') : ''
  );
  const [email, setEmail] = useState(() =>
    hasUsableDraft ? String(initialDraft.email || '').replace(/\s+/g, '') : ''
  );
  const [emergencyName, setEmergencyName] = useState(() => {
    if (!hasUsableDraft) return '';
    if (initialDraft.emergencyName !== undefined) return initialDraft.emergencyName || '';
    return splitEmergencyContact(initialDraft.emergencyContact).name;
  });
  const [emergencyPhone, setEmergencyPhone] = useState(() => {
    if (!hasUsableDraft) return '';
    if (initialDraft.emergencyPhone !== undefined) {
      return normalizePhone10(initialDraft.emergencyPhone || '');
    }
    return splitEmergencyContact(initialDraft.emergencyContact).phone;
  });
  const emergencyContact = formatEmergencyContact(emergencyName, emergencyPhone);

  const [emailConsent, setEmailConsent] = useState(() =>
    hasUsableDraft && initialDraft.emailConsent !== undefined
      ? Boolean(initialDraft.emailConsent)
      : true
  );
  const [attendeeEntries, setAttendeeEntries] = useState(() => {
    if (
      hasUsableDraft &&
      Array.isArray(initialDraft.attendeeEntries) &&
      initialDraft.attendeeEntries.length > 0
    ) {
      return initialDraft.attendeeEntries.map((item) => ({
        firstName: String(item?.firstName || ''),
        lastName: String(item?.lastName || ''),
      }));
    }
    if (
      hasUsableDraft &&
      Array.isArray(initialDraft.attendeeNames) &&
      initialDraft.attendeeNames.length > 0
    ) {
      return initialDraft.attendeeNames.map((n) => splitFullName(n));
    }
    return [{ firstName: '', lastName: '' }];
  });
  const attendeeNames = useMemo(
    () => attendeeEntries.map((item) => joinFullName(item.firstName, item.lastName)),
    [attendeeEntries]
  );

  const [attendeeAges, setAttendeeAges] = useState(() =>
    hasUsableDraft && Array.isArray(initialDraft.attendeeAges)
      ? initialDraft.attendeeAges
      : ['']
  );
  const [lapInfantEntries, setLapInfantEntries] = useState(() => {
    if (hasUsableDraft && Array.isArray(initialDraft.lapInfantEntries)) {
      return initialDraft.lapInfantEntries.map((item) => ({
        firstName: String(item?.firstName || ''),
        lastName: String(item?.lastName || ''),
      }));
    }
    if (hasUsableDraft && Array.isArray(initialDraft.lapInfantNames)) {
      return initialDraft.lapInfantNames.map((n) => splitFullName(n));
    }
    return [];
  });
  const lapInfantNames = useMemo(
    () => lapInfantEntries.map((item) => joinFullName(item.firstName, item.lastName)),
    [lapInfantEntries]
  );
  const [promoAppliedAtPaymentStep, setPromoAppliedAtPaymentStep] = useState(false);
  const [clientNotes, setClientNotes] = useState(() =>
    hasUsableDraft ? String(initialDraft.clientNotes || '') : ''
  );

  // Contrato, firma y pago
  const [contractAccepted, setContractAccepted] = useState(() =>
    Boolean(hasUsableDraft && initialDraft.contractAccepted)
  );
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(() =>
    Boolean(hasUsableDraft && initialDraft.hasSignature && initialDraft.signatureDataUrl)
  );
  const [signatureDataUrl, setSignatureDataUrl] = useState(() =>
    hasUsableDraft ? initialDraft.signatureDataUrl || '' : ''
  );
  const [receiptFile, setReceiptFile] = useState(null);
  const [cardManualMode, setCardManualMode] = useState(false);
  const [pendingClipRes, setPendingClipRes] = useState(() =>
    hasUsableDraft && initialDraft.pendingClipRes?.id && initialDraft.pendingClipRes?.folio
      ? initialDraft.pendingClipRes
      : null
  );
  const [reportedDeposit, setReportedDeposit] = useState(() =>
    hasUsableDraft ? String(initialDraft.reportedDeposit || '') : ''
  );

  // Estados de envío y pantalla de confirmación
  const [submitting, setSubmitting] = useState(false);
  const [stepError, setStepError] = useState('');
  const [confirmedBooking, setConfirmedBooking] = useState(null);
  const confirmedBookingRef = useRef(null);
  confirmedBookingRef.current = confirmedBooking;
  const [boardingPassUrl, setBoardingPassUrl] = useState('');
  const [storyShareUrl, setStoryShareUrl] = useState('');
  const [generatingStory, setGeneratingStory] = useState(false);
  const [downloadingContract, setDownloadingContract] = useState(false);
  const [copiedField, setCopiedField] = useState('');

  const activeBankAccount = useMemo(
    () => getBankAccountById(activeBankAccountId),
    [activeBankAccountId]
  );

  const handleCopyValue = async (value, fieldKey) => {
    const ok = await copyTextReliable(String(value || ''));
    if (ok) {
      setCopiedField(fieldKey);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === fieldKey ? '' : prev));
      }, 1800);
    }
  };

  const activeTours = useMemo(
    () => tours.filter((t) => isTourAvailableForCatalog(t, tourDates, reservations)),
    [tours, tourDates, reservations]
  );

  const selectedTour = useMemo(
    () => activeTours.find((t) => String(t.id) === String(selectedTourId)) || null,
    [activeTours, selectedTourId]
  );

  const selectedTourPackages = useMemo(
    () => normalizeTourPackages(selectedTour),
    [selectedTour]
  );

  const selectedTourHasMultiplePackages = selectedTourPackages.length > 1;
  const selectedTourHasLodging = useMemo(
    () => tourHasLodging(selectedTour),
    [selectedTour]
  );

  const selectedTourInclusions = useMemo(() => {
    if (!selectedTour || !Array.isArray(selectedTour.inclusions)) return [];
    return selectedTour.inclusions.filter((item) => String(item || '').trim());
  }, [selectedTour]);

  const availableDatesForTour = useMemo(() => {
    if (!selectedTour) return [];
    return tourDates
      .filter((d) => String(d.tour_id) === String(selectedTour.id) && d.is_active !== false)
      .map((d) => ({
        ...d,
        capacity: getDateCapacityInfo(d, reservations),
      }))
      .filter((d) => !d.capacity.isSoldOut);
  }, [tourDates, selectedTour, reservations]);

  const activeDateObj = useMemo(() => {
    if (!selectedDateId) return null;
    return availableDatesForTour.find((d) => String(d.id) === String(selectedDateId)) || null;
  }, [availableDatesForTour, selectedDateId]);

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

  const cardImagesById = useMemo(() => {
    const map = {};
    mediaList
      .filter((m) => m.media_type === 'tour_card' && m.is_active !== false)
      .forEach((m) => {
        map[String(m.id)] = m.file_url;
      });
    return map;
  }, [mediaList]);

  const getTourImage = (tour) => {
    if (tour?.card_media_id && cardImagesById[String(tour.card_media_id)]) {
      return cardImagesById[String(tour.card_media_id)];
    }
    return tour?.image_url || '/logo-tours-tehuacan.png';
  };

  const getTourImagePosition = (tour) => {
    const mediaId = tour?.card_media_id ? String(tour.card_media_id) : '';
    const focal = mediaId && mediaFocalPoints ? mediaFocalPoints[mediaId] : null;
    if (!focal || focal === 'center') return '50% 50%';
    if (focal === 'top') return '50% 0%';
    if (focal === 'bottom') return '50% 100%';
    if (typeof focal === 'object' && focal !== null) {
      const x = Math.min(100, Math.max(0, Number(focal.x ?? 50) || 0));
      const y = Math.min(100, Math.max(0, Number(focal.y ?? 50) || 0));
      return `${x}% ${y}%`;
    }
    if (typeof focal === 'string' && focal.includes('%')) {
      return focal;
    }
    return '50% 50%';
  };

  const effectivePackageCounts = useMemo(() => {
    if (!selectedTourPackages.length) return {};
    const out = {};
    selectedTourPackages.forEach((pkg) => {
      const raw = packageCounts[pkg.id] || { adults: 0, children: 0 };
      out[pkg.id] = {
        adults: Math.max(0, Number(raw.adults) || 0),
        children:
          !selectedTourHasMultiplePackages && hasChildSeats !== 'yes'
            ? 0
            : Math.max(0, Number(raw.children) || 0),
      };
    });
    return out;
  }, [selectedTourPackages, packageCounts, selectedTourHasMultiplePackages, hasChildSeats]);

  const peopleTotals = useMemo(() => {
    let adultsCount = 0;
    let childrenCount = 0;
    let lodgingAdults = 0;
    let lodgingChildren = 0;

    selectedTourPackages.forEach((pkg) => {
      const entry = effectivePackageCounts[pkg.id] || { adults: 0, children: 0 };
      const a = Number(entry.adults) || 0;
      const c = Number(entry.children) || 0;
      adultsCount += a;
      childrenCount += c;
      if (selectedTourHasLodging && pkg.includes_lodging !== false) {
        lodgingAdults += a;
        lodgingChildren += c;
      }
    });

    const paidSeats = adultsCount + childrenCount;
    const infantsCount = hasLapInfants === 'yes' ? Math.max(0, Number(lapInfants) || 0) : 0;
    const lodgingSeats = lodgingAdults + lodgingChildren;
    const hasActiveLodging = selectedTourHasLodging && lodgingSeats > 0;
    const lodgingInfants = hasActiveLodging ? infantsCount : 0;
    const lodgingTotalPeople = lodgingSeats + lodgingInfants;

    return {
      adultsCount,
      childrenCount,
      paidSeats,
      infantsCount,
      totalPeople: paidSeats + infantsCount,
      lodgingAdults,
      lodgingChildren,
      lodgingSeats,
      lodgingInfants,
      lodgingTotalPeople,
      hasActiveLodging,
    };
  }, [selectedTourPackages, effectivePackageCounts, selectedTourHasLodging, hasLapInfants, lapInfants]);

  const totalPaidSeats = peopleTotals.paidSeats;
  const hasActiveLodging = peopleTotals.hasActiveLodging;
  const totalPeopleForRooms = peopleTotals.lodgingTotalPeople;

  const singleAdultPolicy = useMemo(
    () =>
      getSingleAdultLodgingPolicy({
        hasLodging: hasActiveLodging,
        adults: peopleTotals.lodgingAdults,
        totalPeople: totalPeopleForRooms,
      }),
    [hasActiveLodging, peopleTotals.lodgingAdults, totalPeopleForRooms]
  );

  // Si el tour guardado en el borrador ya no existe o fue archivado después de cargar tours, volver limpio al Paso 1
  useEffect(() => {
    if (!selectedTourId || tours.length === 0) return;
    const stillActive = activeTours.some((t) => String(t.id) === String(selectedTourId));
    if (!stillActive) {
      clearBookingDraftStorage();
      setSelectedTourId('');
      setSelectedDateId('');
      setStep(1);
      setRestoredNotice(false);
    }
  }, [tours.length, activeTours, selectedTourId]);

  useEffect(() => {
    if (!selectedTour) return;
    setAttendeeEntries((prev) => {
      const next = [...prev];
      if (next.length < totalPaidSeats) {
        while (next.length < totalPaidSeats) next.push({ firstName: '', lastName: '' });
      } else if (next.length > totalPaidSeats) {
        next.length = totalPaidSeats;
      }
      return next;
    });
    setAttendeeAges((prev) => {
      const next = [...prev];
      if (next.length < totalPaidSeats) {
        while (next.length < totalPaidSeats) next.push('');
      } else if (next.length > totalPaidSeats) {
        next.length = totalPaidSeats;
      }
      return next;
    });
  }, [selectedTour, totalPaidSeats]);

  useEffect(() => {
    if (!selectedTour) return;
    const targetInfants = peopleTotals.infantsCount;
    setLapInfantEntries((prev) => {
      const next = [...prev];
      if (next.length < targetInfants) {
        while (next.length < targetInfants) next.push({ firstName: '', lastName: '' });
      } else if (next.length > targetInfants) {
        next.length = targetInfants;
      }
      return next;
    });
  }, [selectedTour, peopleTotals.infantsCount]);

  useEffect(() => {
    if (!selectedTour) return;
    if (!hasActiveLodging) {
      setSingleAdultRoomMode('shared');
      setRoomArrangement([]);
      return;
    }
    if (singleAdultPolicy) {
      setRoomArrangement([]);
      return;
    }
    setRoomArrangement((prev) => {
      const currentCheck = validateRoomArrangement(
        prev,
        totalPeopleForRooms,
        peopleTotals.lodgingAdults
      );
      if (currentCheck.valid) return prev;
      return buildDefaultRoomArrangement(totalPeopleForRooms);
    });
  }, [selectedTour, hasActiveLodging, singleAdultPolicy, totalPeopleForRooms, peopleTotals.lodgingAdults]);

  useEffect(() => {
    if (!selectedTour) return;
    if (singleAdultPolicy !== 'shared_or_private') {
      setSingleAdultRoomMode('shared');
    }
  }, [selectedTour, singleAdultPolicy]);

  const roomValidation = useMemo(() => {
    if (!hasActiveLodging) {
      return { valid: true, assignedPeople: 0, minRooms: 0, maxRooms: 0, error: '' };
    }
    return validateRoomArrangement(roomArrangement, totalPeopleForRooms, peopleTotals.lodgingAdults);
  }, [hasActiveLodging, roomArrangement, totalPeopleForRooms, peopleTotals.lodgingAdults]);

  const effectiveRoomsCount = useMemo(() => {
    if (!hasActiveLodging) return 0;
    if (singleAdultPolicy) return 1;
    if (totalPeopleForRooms < 1) return 0;
    if (roomArrangement.length > 0) return roomArrangement.length;
    return Math.ceil(totalPeopleForRooms / 4);
  }, [hasActiveLodging, singleAdultPolicy, totalPeopleForRooms, roomArrangement.length]);

  const magicLinkValidation = useMemo(() => {
    if (!urlPromoInfo.code) return null;
    return validatePromoCode({
      codeInput: urlPromoInfo.code,
      promoCodes,
      tours: activeTours,
      reservations,
      requestedSeats: 1,
    });
  }, [urlPromoInfo.code, promoCodes, activeTours, reservations]);

  const pricing = useMemo(
    () =>
      calculateMultiPackagePricing({
        tour: selectedTour,
        packageCounts: effectivePackageCounts,
        lapInfants: hasLapInfants === 'yes' ? Number(lapInfants) || 0 : 0,
        hasValidPromoCode: Boolean(appliedPromoCode),
        promoCodeObj: appliedPromoObj,
        paymentMethod,
        totalPaid: 0,
        roomsCount: effectiveRoomsCount,
        singleAdultRoomMode,
      }),
    [
      selectedTour,
      effectivePackageCounts,
      hasLapInfants,
      lapInfants,
      appliedPromoCode,
      appliedPromoObj,
      paymentMethod,
      effectiveRoomsCount,
      singleAdultRoomMode,
    ]
  );

  const attendeeSlots = useMemo(() => {
    const slots = [];
    const mixedPackages = pricing.activeLines.length > 1;
    let adultCounter = 0;
    let childCounter = 0;
    pricing.activeLines.forEach((line) => {
      for (let i = 0; i < line.adults; i += 1) {
        adultCounter += 1;
        slots.push({
          label: mixedPackages
            ? `Adulto ${adultCounter} · ${line.package_name}`
            : `Adulto ${adultCounter}`,
          packageName: line.package_name,
          isChild: false,
        });
      }
      for (let i = 0; i < line.children; i += 1) {
        childCounter += 1;
        slots.push({
          label: mixedPackages
            ? `Niño ${childCounter} · ${line.package_name}`
            : `Niño ${childCounter}`,
          packageName: line.package_name,
          isChild: true,
        });
      }
    });
    return slots;
  }, [pricing.activeLines]);

  useEffect(() => {
    if (!selectedTour) return;
    const prev = prevPricingSyncRef.current;
    const changed =
      prev.min !== pricing.minDepositTotal ||
      prev.total !== pricing.totalAmount ||
      String(prev.tourId) !== String(selectedTourId);

    prevPricingSyncRef.current = {
      min: pricing.minDepositTotal,
      total: pricing.totalAmount,
      tourId: selectedTourId,
    };

    // Preservar el monto restaurado del borrador al regresar de la app bancaria
    if (restoredDepositRef.current) {
      restoredDepositRef.current = false;
      return;
    }
    if (!changed) return;

    if (pricing.minDepositTotal > 0) {
      setReportedDeposit(String(pricing.minDepositTotal));
    } else if (pricing.totalAmount > 0) {
      setReportedDeposit(String(pricing.totalAmount));
    } else {
      setReportedDeposit('');
    }
  }, [selectedTour, pricing.minDepositTotal, pricing.totalAmount, selectedTourId]);

  // Guardado automático continuo en localStorage para sobrevivir cambios de app y recargas en celular
  useEffect(() => {
    if (confirmedBooking) {
      clearBookingDraftStorage();
      return;
    }
    if (!selectedTourId && step <= 1) {
      return;
    }
    writeBookingDraft({
      step,
      selectedTourId,
      selectedDateId,
      promoInput,
      appliedPromoCode,
      packageCounts,
      hasChildSeats,
      hasLapInfants,
      lapInfants,
      roomArrangement,
      singleAdultRoomMode,
      paymentMethod,
      holderFirstName,
      holderLastName,
      holderName,
      phone,
      email,
      emergencyName,
      emergencyPhone,
      emergencyContact,
      emailConsent,
      attendeeEntries,
      attendeeNames,
      attendeeAges,
      lapInfantEntries,
      lapInfantNames,
      clientNotes,
      contractAccepted,
      hasSignature,
      signatureDataUrl,
      reportedDeposit,
      pendingClipRes,
      savedAt: Date.now(),
    });
  }, [
    confirmedBooking,
    step,
    selectedTourId,
    selectedDateId,
    promoInput,
    appliedPromoCode,
    packageCounts,
    hasChildSeats,
    hasLapInfants,
    lapInfants,
    roomArrangement,
    singleAdultRoomMode,
    paymentMethod,
    holderFirstName,
    holderLastName,
    holderName,
    phone,
    email,
    emergencyName,
    emergencyPhone,
    emergencyContact,
    emailConsent,
    attendeeEntries,
    attendeeNames,
    attendeeAges,
    lapInfantEntries,
    lapInfantNames,
    clientNotes,
    contractAccepted,
    hasSignature,
    signatureDataUrl,
    reportedDeposit,
    pendingClipRes,
  ]);

  // Restaurar dibujo de firma en el canvas si el cliente vuelve al Paso 5
  useEffect(() => {
    if (step !== 5 || !signatureDataUrl || !signatureCanvasRef.current) return;
    const canvas = signatureCanvasRef.current;
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = signatureDataUrl;
  }, [step, signatureDataUrl]);

  const applyPromoCodeValue = (rawCode, targetTour, seatsToCheck) => {
    const cleaned = String(rawCode || '').trim().toUpperCase();
    if (!cleaned) {
      setAppliedPromoCode('');
      setAppliedPromoObj(null);
      setPromoFeedback({ type: 'error', text: 'Escribe un código de viajero para aplicarlo.' });
      return false;
    }

    const result = validatePromoCode({
      codeInput: cleaned,
      promoCodes,
      tour: targetTour,
      tours: activeTours,
      reservations,
      requestedSeats: seatsToCheck,
    });

    if (result.valid && result.promo) {
      setAppliedPromoCode(result.promo.code);
      setAppliedPromoObj(result.promo);
      const benefitDesc = formatPromoBenefitLabel(result.promo);
      const limitNote =
        result.remainingSeats !== null && result.remainingSeats !== undefined
          ? ` (quedan ${result.remainingSeats} lugar(es) con esta promoción)`
          : '';
      setPromoFeedback({
        type: 'success',
        text: `Código ${result.promo.code} aplicado: ${benefitDesc}${limitNote}.`,
      });
      return true;
    }

    setAppliedPromoCode('');
    setAppliedPromoObj(null);
    setPromoFeedback({
      type: 'error',
      text: result.reason || 'El código ingresado no es válido o no está activo.',
    });
    return false;
  };

  const handleSelectTour = (tour, autoCodeOverride = null, pushHistory = true) => {
    const pkgs = normalizeTourPackages(tour);
    const firstPkgHasLodging = tourHasLodging(tour) && pkgs[0]?.includes_lodging !== false;
    const initialAdults = firstPkgHasLodging ? 2 : 1;
    const initialCounts = {};
    pkgs.forEach((p, idx) => {
      initialCounts[p.id] = { adults: idx === 0 ? initialAdults : 0, children: 0 };
    });

    // Auto-seleccionar si solo hay una fecha disponible y no agotada
    const datesForThis = tourDates
      .filter((d) => String(d.tour_id) === String(tour.id) && d.is_active !== false)
      .map((d) => ({ ...d, capacity: getDateCapacityInfo(d, reservations) }));
    const openDates = datesForThis.filter((d) => !d.capacity.isSoldOut);
    const autoDateId = openDates.length === 1 ? openDates[0].id : '';

    setConfirmedBooking(null);
    setBoardingPassUrl('');
    setStoryShareUrl('');
    setStepError('');
    setSelectedTourId(tour.id);
    setSelectedDateId(autoDateId);
    setPackageCounts(initialCounts);
    setHasChildSeats('no');
    setHasLapInfants('no');
    setLapInfants(0);
    setSingleAdultRoomMode('shared');
    setPaymentMethod('cash');
    setPendingClipRes(null);
    setRoomArrangement(
      firstPkgHasLodging ? buildDefaultRoomArrangement(initialAdults) : []
    );

    const codeToTry = autoCodeOverride !== null ? autoCodeOverride : urlPromoInfo.code;
    if (codeToTry) {
      setPromoInput(codeToTry);
      applyPromoCodeValue(codeToTry, tour, initialAdults);
    } else {
      setAppliedPromoCode('');
      setAppliedPromoObj(null);
      setPromoInput('');
      setPromoFeedback(null);
    }

    if (pushHistory && step !== 2) {
      navHistory?.push('client:step:2', () => {
        if (confirmedBookingRef.current) {
          onBackHome?.();
          return;
        }
        setStepError('');
        setStep(1);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
    setStep(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Enlace mágico (?codigo=... y opcional ?tour=...)
  useEffect(() => {
    if (magicLinkHandledRef.current) return;
    if (!urlPromoInfo.code && !urlPromoInfo.tourId) return;
    if (activeTours.length === 0) return;

    const targetTourId =
      urlPromoInfo.tourId || magicLinkValidation?.promo?.tour_id || '';

    if (targetTourId) {
      const targetTour = activeTours.find((t) => String(t.id) === String(targetTourId));
      if (targetTour) {
        magicLinkHandledRef.current = true;
        handleSelectTour(targetTour, urlPromoInfo.code, false);
        return;
      }
    }

    if (urlPromoInfo.code) {
      magicLinkHandledRef.current = true;
      setPromoInput(urlPromoInfo.code);
    }
  }, [urlPromoInfo, activeTours, magicLinkValidation]);

  // Revalidar código si cambia la cantidad de asientos
  useEffect(() => {
    if (!appliedPromoCode || !selectedTour) return;
    const check = validatePromoCode({
      codeInput: appliedPromoCode,
      promoCodes,
      tour: selectedTour,
      tours: activeTours,
      reservations,
      requestedSeats: totalPaidSeats,
    });
    if (!check.valid) {
      setAppliedPromoCode('');
      setAppliedPromoObj(null);
      setPromoFeedback({
        type: 'error',
        text: check.reason || 'El código ya no aplica para esta selección.',
      });
    } else if (check.promo) {
      setAppliedPromoObj(check.promo);
      setPromoFeedback((prev) =>
        prev
          ? prev
          : {
              type: 'success',
              text: `Código ${check.promo.code} aplicado: ${formatPromoBenefitLabel(check.promo)}.`,
            }
      );
    }
  }, [appliedPromoCode, totalPaidSeats, selectedTour, promoCodes, reservations]);

  const updatePackageCount = (pkgId, field, nextVal) => {
    const safeVal = Math.max(0, Math.floor(Number(nextVal) || 0));
    setPackageCounts((prev) => {
      const current = prev[pkgId] || { adults: 0, children: 0 };
      return {
        ...prev,
        [pkgId]: {
          ...current,
          [field]: safeVal,
        },
      };
    });
  };

  const handleAdjustRoomAuto = (roomIdx, delta) => {
    setRoomArrangement((prev) => adjustRoomOccupancyAuto(prev, roomIdx, delta));
  };

  const handleRoomNoteChange = (roomIdx, noteText) => {
    setRoomArrangement((prev) =>
      prev.map((room, idx) =>
        idx === roomIdx ? { ...room, notes: noteText } : room
      )
    );
  };

  const handleAddRoom = () => {
    if (totalPeopleForRooms < 1) return;
    setRoomArrangement((prev) =>
      rebalanceRoomsForCount(prev, prev.length + 1, totalPeopleForRooms)
    );
  };

  const handleRemoveRoom = (roomIdx) => {
    const minRooms = Math.ceil(totalPeopleForRooms / 4);
    setRoomArrangement((prev) => {
      if (prev.length <= minRooms) return prev;
      const withoutRemoved = prev.filter((_, idx) => idx !== roomIdx);
      return rebalanceRoomsForCount(withoutRemoved, prev.length - 1, totalPeopleForRooms);
    });
  };

  const handleApplyPromoCode = (fromPaymentStep = false) => {
    const ok = applyPromoCodeValue(promoInput, selectedTour, totalPaidSeats);
    if (ok && fromPaymentStep) {
      setPromoAppliedAtPaymentStep(true);
    }
  };

  const handleRemovePromoCode = () => {
    setAppliedPromoCode('');
    setAppliedPromoObj(null);
    setPromoInput('');
    setPromoFeedback(null);
    setPromoAppliedAtPaymentStep(false);
  };

  // Firma en canvas
  const getCanvasCoords = (e) => {
    const canvas = signatureCanvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const startDrawing = (e) => {
    const canvas = signatureCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasCoords(e);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
    setHasSignature(true);
  };

  const drawSignature = (e) => {
    if (!isDrawing) return;
    const canvas = signatureCanvasRef.current;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    const canvas = signatureCanvasRef.current;
    if (canvas) {
      setSignatureDataUrl(canvas.toDataURL('image/png'));
    }
  };

  const clearSignature = () => {
    const canvas = signatureCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasSignature(false);
    setSignatureDataUrl('');
  };

  const handleAttendeeFieldChange = (index, field, value) => {
    setAttendeeEntries((prev) => {
      const copy = [...prev];
      const current = copy[index] || { firstName: '', lastName: '' };
      copy[index] = { ...current, [field]: value };
      return copy;
    });
  };

  const handleCopyHolderToFirstAttendee = (onlyIfEmpty = false) => {
    const cleanFirst = cleanSpaces(holderFirstName);
    const cleanLast = cleanSpaces(holderLastName);
    if (!cleanFirst && !cleanLast) return;
    setAttendeeEntries((prev) => {
      if (!prev.length) return prev;
      const firstSlot = prev[0] || { firstName: '', lastName: '' };
      if (onlyIfEmpty && (firstSlot.firstName.trim() || firstSlot.lastName.trim())) {
        return prev;
      }
      const copy = [...prev];
      copy[0] = { firstName: cleanFirst, lastName: cleanLast };
      return copy;
    });
  };

  const handleAttendeeAgeChange = (index, value) => {
    setAttendeeAges((prev) => {
      const copy = [...prev];
      copy[index] = value;
      return copy;
    });
  };

  const handleLapInfantFieldChange = (index, field, value) => {
    setLapInfantEntries((prev) => {
      const copy = [...prev];
      const current = copy[index] || { firstName: '', lastName: '' };
      copy[index] = { ...current, [field]: value };
      return copy;
    });
  };

  // Construir payload de habitaciones y paquetes (reutilizado en vista previa del contrato y al guardar)
  const roomSummaryInfo = useMemo(() => {
    let roomArrangementPayload = [];
    let roomSummaryText = '';

    if (hasActiveLodging) {
      if (singleAdultPolicy === 'shared_or_private') {
        const minorsDesc = [
          pricing.lodgingChildren > 0 ? `${pricing.lodgingChildren} niño(s) (10 años o menos)` : '',
          pricing.lodgingInfants > 0 ? `${pricing.lodgingInfants} niño(s) en piernas` : '',
        ]
          .filter(Boolean)
          .join(' y ');
        const groupDesc = minorsDesc ? `1 adulto + ${minorsDesc}` : '1 adulto solo';

        if (singleAdultRoomMode === 'private') {
          roomArrangementPayload = [
            {
              room_number: 1,
              occupancy: totalPeopleForRooms,
              mode: 'private',
              notes: `Habitación exclusiva (${groupDesc})`,
            },
          ];
          roomSummaryText = `1 habitación privada exclusiva (${getRoomTypeLabel(totalPeopleForRooms)}) · ${groupDesc} · +${formatMXN(pricing.extraLodgingAmount)}`;
        } else {
          roomArrangementPayload = [
            {
              room_number: 1,
              occupancy: totalPeopleForRooms,
              mode: 'shared',
              notes: `Habitación compartida (mismo género, camas separadas) · ${groupDesc}`,
            },
          ];
          roomSummaryText = `Habitación compartida (mismo género, camas separadas) · ${groupDesc}`;
        }
      } else {
        roomArrangementPayload = roomArrangement.map((r, idx) => ({
          room_number: idx + 1,
          occupancy: Number(r.occupancy) || 1,
          mode: 'private',
          notes: String(r.notes || '').trim(),
        }));
        roomSummaryText = formatRoomArrangementSummary(
          roomArrangementPayload,
          pricing.extraLodgingAmount,
          pricing.extraLodgingLabel
        );
      }
    }

    return { roomArrangementPayload, roomSummaryText };
  }, [
    hasActiveLodging,
    singleAdultPolicy,
    singleAdultRoomMode,
    totalPeopleForRooms,
    pricing.lodgingChildren,
    pricing.lodgingInfants,
    pricing.extraLodgingAmount,
    pricing.extraLodgingLabel,
    roomArrangement,
  ]);

  // Datos auto-llenados del contrato para mostrar al cliente en el Paso 5 antes de firmar
  const contractPreviewData = useMemo(() => {
    if (!selectedTour || step < 5) return null;
    const effectiveDate = activeDateObj?.departure_date || selectedTour.departure_date || '';
    const formattedPaidNames = attendeeNames.map((n, idx) => {
      const cleanName = String(n || '').trim();
      const slot = attendeeSlots[idx];
      const tags = [];
      if (slot?.isChild) {
        const ageNum = Number(attendeeAges[idx]);
        if (ageNum >= 1 && ageNum <= 10) {
          tags.push(`Niño · ${ageNum} ${ageNum === 1 ? 'año' : 'años'}`);
        } else {
          tags.push('Niño');
        }
      }
      if (selectedTourHasMultiplePackages && slot?.packageName) {
        tags.push(slot.packageName);
      }
      return tags.length > 0 ? `${cleanName} (${tags.join(' · ')})` : cleanName;
    });
    const formattedLapNames = lapInfantNames
      .map((n) => String(n || '').trim())
      .filter(Boolean)
      .map((n) => `${n} (En piernas · sin asiento ni entradas)`);
    const formattedNames = [...formattedPaidNames, ...formattedLapNames];

    return buildContractData({
      reservation: {
        folio: 'POR ASIGNAR AL CONFIRMAR',
        created_at: new Date().toISOString(),
        tour_title: selectedTour.title,
        selected_departure_date: effectiveDate,
        departure_time: activeDateObj?.departure_time || selectedTour.departure_time || 'Por confirmar',
        departure_place:
          activeDateObj?.departure_place ||
          selectedTour.departure_place ||
          'Parque Juárez (frente a Woolworth)',
        return_date: activeDateObj?.return_date || '',
        return_time: activeDateObj?.return_time || '',
        transport_type: selectedTour.transport_type || 'Autobús',
        hotel_name: selectedTourHasLodging ? selectedTour.hotel_name || '' : '',
        hotel_stars: selectedTourHasLodging ? selectedTour.hotel_stars || 0 : 0,
        hotel_address: selectedTourHasLodging ? selectedTour.hotel_address || '' : '',
        holder_name: holderName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        emergency_contact: emergencyContact.trim(),
        seats: totalPaidSeats,
        adult_seats: pricing.adults,
        child_seats: pricing.children,
        lap_infants: pricing.infants,
        attendee_names: formattedNames,
        promo_code_used: appliedPromoCode || null,
        payment_method: paymentMethod,
        payment_method_label: pricing.paymentMethodLabel,
        adult_unit_price: pricing.adultUnitPrice,
        child_unit_price: pricing.childUnitPrice,
        total_amount: pricing.totalAmount,
        total_paid: 0,
        package_selections: pricing.activeLines.map((line) => ({
          ...line,
          adult_unit_price: line.effective_adult_unit_price,
          child_unit_price: line.effective_child_unit_price,
          payment_method: paymentMethod,
          payment_method_label: pricing.paymentMethodLabel,
        })),
        room_arrangement: roomSummaryInfo.roomArrangementPayload,
        room_summary: roomSummaryInfo.roomSummaryText,
      },
      tour: selectedTour,
      tourDate: activeDateObj,
      brandInfo: BRAND_INFO,
    });
  }, [
    selectedTour,
    step,
    activeDateObj,
    attendeeNames,
    attendeeAges,
    lapInfantNames,
    attendeeSlots,
    selectedTourHasMultiplePackages,
    selectedTourHasLodging,
    holderName,
    phone,
    email,
    emergencyContact,
    totalPaidSeats,
    pricing,
    appliedPromoCode,
    paymentMethod,
    roomSummaryInfo,
  ]);

  // Navegación validada paso a paso con History API real (cada paso adelante crea una entrada genuina)
  const goToStepDirect = (nextStep) => {
    setStepError('');
    setStep(nextStep);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goForwardToStep = (nextStep) => {
    const prevStep = step;
    if (nextStep > prevStep) {
      navHistory?.push(`client:step:${nextStep}`, () => {
        if (confirmedBookingRef.current) {
          onBackHome?.();
          return;
        }
        goToStepDirect(prevStep);
      });
    }
    goToStepDirect(nextStep);
  };

  const handleStepBackClick = () => {
    if (step <= 1) return;
    if (navHistory) {
      navHistory.pop(`client:step:${step}`, () => goToStepDirect(step - 1));
    } else {
      goToStepDirect(step - 1);
    }
  };

  const handleNextStep = () => {
    setStepError('');

    if (step === 2) {
      if (availableDatesForTour.length > 0 && !activeDateObj) {
        setStepError('Selecciona una fecha disponible para continuar.');
        return;
      }
      if (activeDateObj?.capacity?.isSoldOut) {
        setStepError('Esta fecha está agotada. Elige otra fecha disponible.');
        return;
      }
      goForwardToStep(3);
      return;
    }

    if (step === 3) {
      if (totalPaidSeats < 1) {
        setStepError('Agrega al menos 1 asiento (adulto o niño con asiento) para continuar.');
        return;
      }
      if (activeDateObj?.capacity?.hasLimit && totalPaidSeats > activeDateObj.capacity.availableSeats) {
        setStepError(
          `Solo quedan ${activeDateObj.capacity.availableSeats} lugar(es) disponible(s) en esta fecha.`
        );
        return;
      }
      if (hasActiveLodging && !roomValidation.valid) {
        setStepError(roomValidation.error || 'Ajusta el acomodo de habitaciones antes de continuar.');
        return;
      }
      goForwardToStep(4);
      return;
    }

    if (step === 4) {
      if (!cleanSpaces(holderFirstName)) {
        setStepError('Escribe el nombre (o nombres) del titular de la reservación.');
        return;
      }
      if (!cleanSpaces(holderLastName)) {
        setStepError('Escribe los apellidos del titular de la reservación.');
        return;
      }
      const cleanPhone10 = normalizePhone10(phone);
      if (cleanPhone10.length !== 10) {
        setStepError('Ingresa un número de WhatsApp válido de exactamente 10 dígitos.');
        return;
      }
      const cleanEmail = String(email || '').replace(/\s+/g, '').trim();
      if (!isValidEmailBasic(cleanEmail)) {
        setStepError('Ingresa un correo electrónico válido (ejemplo@correo.com).');
        return;
      }
      const emailSuggestion = detectEmailTypo(cleanEmail);
      if (emailSuggestion) {
        setStepError(
          `Revisa tu correo electrónico: parece que quisiste escribir "${emailSuggestion}". Corrígelo antes de continuar.`
        );
        return;
      }
      if (!cleanSpaces(emergencyName)) {
        setStepError('Escribe el nombre y parentesco de tu contacto de emergencia.');
        return;
      }
      const cleanEmergency10 = normalizePhone10(emergencyPhone);
      if (cleanEmergency10.length !== 10) {
        setStepError('Ingresa el teléfono de tu contacto de emergencia (10 dígitos exactos).');
        return;
      }
      if (cleanEmergency10 === cleanPhone10) {
        setStepError(
          'El teléfono de emergencia no puede ser el mismo que tu WhatsApp. Ingresa el número de alguien que no viaje contigo.'
        );
        return;
      }
      const missingAttendee = attendeeEntries.some(
        (entry) => !cleanSpaces(entry?.firstName) || !cleanSpaces(entry?.lastName)
      );
      if (missingAttendee) {
        setStepError(
          'Escribe nombre(s) y apellidos completos de cada persona que ocupará asiento.'
        );
        return;
      }
      const missingChildAge = attendeeSlots.some((slot, idx) => {
        if (!slot?.isChild) return false;
        const ageNum = Number(attendeeAges[idx]);
        return !ageNum || ageNum < 1 || ageNum > 10;
      });
      if (missingChildAge) {
        setStepError(
          'Selecciona la edad de cada niño con asiento (1 a 10 años). Si tiene 11 años o más, regístralo como adulto en el paso anterior.'
        );
        return;
      }
      const missingLapInfant =
        peopleTotals.infantsCount > 0 &&
        lapInfantEntries.some(
          (entry) => !cleanSpaces(entry?.firstName) || !cleanSpaces(entry?.lastName)
        );
      if (missingLapInfant) {
        setStepError(
          'Escribe nombre(s) y apellidos completos de cada niño que viaja en piernas.'
        );
        return;
      }
      goForwardToStep(5);
      return;
    }

    if (step === 5) {
      if (!contractAccepted) {
        setStepError('Marca la casilla de aceptación del contrato y carta responsiva.');
        return;
      }
      if (!hasSignature) {
        setStepError('Realiza tu firma electrónica en el recuadro antes de continuar.');
        return;
      }
      goForwardToStep(6);
    }
  };

  const handleSubmitReservation = async (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (submitting) return;
    setStepError('');

    if (!selectedTour) return;
    const effectiveDepartureDate =
      activeDateObj?.departure_date || selectedTour.departure_date || null;

    if (!effectiveDepartureDate) {
      setStepError('No hay fecha de salida disponible para este viaje.');
      return;
    }

    const isClipOnlineFlow = paymentMethod === 'card' && !cardManualMode;
    const payAmountNum = Math.round((Number(reportedDeposit) || 0) * 100) / 100;

    if (isClipOnlineFlow) {
      const minRequired =
        pricing.minDepositTotal > 0
          ? Math.min(pricing.minDepositTotal, pricing.totalAmount)
          : 1;
      if (!payAmountNum || payAmountNum < minRequired) {
        setStepError(
          `Ingresa un monto a pagar con tarjeta de al menos ${formatMXN(minRequired)}.`
        );
        return;
      }
      if (pricing.totalAmount > 0 && payAmountNum > pricing.totalAmount + 0.01) {
        setStepError(
          `El monto a pagar no puede superar el total del viaje (${formatMXN(pricing.totalAmount)}).`
        );
        return;
      }
    } else if (!receiptFile) {
      setStepError('Adjunta la foto o PDF de tu comprobante de pago o anticipo.');
      return;
    }

    setSubmitting(true);

    try {
      // 1. Verificación en vivo de cupo
      if (activeDateObj && Number(activeDateObj.total_seats) > 0) {
        const { data: liveRows } = await supabase
          .from('reservations')
          .select('id, tour_id, tour_date_id, selected_departure_date, seats, adult_seats, child_seats, status')
          .eq('tour_id', selectedTour.id);

        const liveCapacity = getDateCapacityInfo(activeDateObj, liveRows || []);
        if (liveCapacity.hasLimit && totalPaidSeats > liveCapacity.availableSeats) {
          setStepError(
            `El cupo se actualizó hace unos instantes: solo quedan ${liveCapacity.availableSeats} lugar(es) disponible(s).`
          );
          setSubmitting(false);
          return;
        }
      }

      // 2. Verificación en vivo del código de viajero
      if (appliedPromoCode) {
        const [{ data: livePromoRows }, { data: liveResForPromo }] = await Promise.all([
          supabase.from('promo_codes').select('*'),
          supabase.from('reservations').select('id, promo_code_used, seats, adult_seats, child_seats, status'),
        ]);
        const livePromoCheck = validatePromoCode({
          codeInput: appliedPromoCode,
          promoCodes:
            Array.isArray(livePromoRows) && livePromoRows.length > 0 ? livePromoRows : promoCodes,
          tour: selectedTour,
          tours: activeTours,
          reservations: Array.isArray(liveResForPromo) ? liveResForPromo : reservations,
          requestedSeats: totalPaidSeats,
        });
        if (!livePromoCheck.valid) {
          setAppliedPromoCode('');
          setAppliedPromoObj(null);
          setPromoFeedback({ type: 'error', text: livePromoCheck.reason });
          setStepError(livePromoCheck.reason || 'El código de viajero ya no está disponible.');
          setSubmitting(false);
          return;
        }
      }

      // 3. Reutilizar folio si ya existe un borrador Clip sin pagar de este mismo intento, o generar folio nuevo
      const reuseExistingDraft = Boolean(pendingClipRes?.id && pendingClipRes?.folio);
      const folio = reuseExistingDraft ? pendingClipRes.folio : generateSecureFolio('TT');
      let receiptUrl = '';
      if (!isClipOnlineFlow && receiptFile) {
        const safeFileName = `${folio}_${Date.now()}_${receiptFile.name.replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        )}`;
        const storagePath = `reservas/${safeFileName}`;

        const { error: uploadError } = await supabase.storage
          .from(BRAND_INFO.bucketName)
          .upload(storagePath, receiptFile, { upsert: false });
        if (uploadError) throw uploadError;

        const { data: publicUrlData } = supabase.storage
          .from(BRAND_INFO.bucketName)
          .getPublicUrl(storagePath);

        receiptUrl = publicUrlData?.publicUrl || '';
      }
      const reportedAmountNum = isClipOnlineFlow
        ? payAmountNum
        : Math.max(0, Number(reportedDeposit) || 0);

      const formattedPaidAttendeeNames = attendeeNames.map((n, idx) => {
        const cleanName = String(n || '').trim();
        const slot = attendeeSlots[idx];
        const tags = [];
        if (slot?.isChild) {
          const ageNum = Number(attendeeAges[idx]);
          if (ageNum >= 1 && ageNum <= 10) {
            tags.push(`Niño · ${ageNum} ${ageNum === 1 ? 'año' : 'años'}`);
          } else {
            tags.push('Niño');
          }
        }
        if (selectedTourHasMultiplePackages && slot?.packageName) {
          tags.push(slot.packageName);
        }
        return tags.length > 0 ? `${cleanName} (${tags.join(' · ')})` : cleanName;
      });
      const formattedLapAttendeeNames = lapInfantNames
        .map((n) => String(n || '').trim())
        .filter(Boolean)
        .map((n) => `${n} (En piernas · sin asiento ni entradas)`);
      const formattedAttendeeNames = [...formattedPaidAttendeeNames, ...formattedLapAttendeeNames];

      const packageSelectionsPayload = pricing.activeLines.map((line) => ({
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
        payment_method: paymentMethod,
        payment_method_label: pricing.paymentMethodLabel,
      }));

      const depTime = activeDateObj?.departure_time || selectedTour.departure_time || 'Por confirmar';
      const depPlace =
        activeDateObj?.departure_place ||
        selectedTour.departure_place ||
        'Parque Juárez (frente a Woolworth)';
      const retDate = activeDateObj?.return_date || null;
      const retTime = activeDateObj?.return_time || '';
      const acceptedIso = new Date().toISOString();

      const insertPayload = {
        folio,
        tour_id: selectedTour.id,
        tour_title: selectedTour.title,
        tour_date_id: activeDateObj?.id || null,
        selected_departure_date: effectiveDepartureDate,
        return_date: retDate,
        return_time: retTime,
        transport_type: selectedTour.transport_type || 'Autobús',
        hotel_name: selectedTourHasLodging ? selectedTour.hotel_name || '' : '',
        hotel_stars: selectedTourHasLodging ? selectedTour.hotel_stars || null : null,
        hotel_address: selectedTourHasLodging ? selectedTour.hotel_address || '' : '',
        contract_accepted_at: acceptedIso,
        holder_name: holderName.trim(),
        curp: null,
        phone: phone.trim(),
        email: email.trim(),
        emergency_contact: emergencyContact.trim(),
        seats: totalPaidSeats,
        adult_seats: pricing.adults,
        child_seats: pricing.children,
        lap_infants: pricing.infants,
        attendee_names: formattedAttendeeNames,
        promo_code_used: appliedPromoCode || null,
        adult_unit_price: pricing.adultUnitPrice,
        child_unit_price: pricing.childUnitPrice,
        total_amount: pricing.totalAmount,
        total_paid: 0,
        receipt_url: receiptUrl || null,
        signature_url: signatureDataUrl || null,
        status: isClipOnlineFlow ? 'pendiente_pago_tarjeta' : 'pendiente_confirmacion',
        reviewed_by_agency: isClipOnlineFlow ? true : false,
        package_selections: packageSelectionsPayload,
        room_arrangement: roomSummaryInfo.roomArrangementPayload,
        room_summary: roomSummaryInfo.roomSummaryText,
        client_notes: String(clientNotes || '').trim(),
      };

      let createdRes = null;
      let createdBrandNewRow = false;

      if (reuseExistingDraft) {
        const { data: updatedDraft, error: updErr } = await supabase
          .from('reservations')
          .update(insertPayload)
          .eq('id', pendingClipRes.id)
          .eq('status', 'pendiente_pago_tarjeta')
          .select()
          .maybeSingle();

        if (!updErr && updatedDraft?.id) {
          createdRes = updatedDraft;
        }
      }

      if (!createdRes) {
        const finalInsertPayload = reuseExistingDraft
          ? { ...insertPayload, folio: generateSecureFolio('TT') }
          : insertPayload;
        const { data: insertedRow, error: insertError } = await supabase
          .from('reservations')
          .insert([finalInsertPayload])
          .select()
          .single();

        if (insertError) {
          if (String(insertError.code) === '23502' && String(insertError.message || '').includes('curp')) {
            setStepError(
              'Falta ejecutar el SQL en Supabase para hacer opcional la columna CURP en la tabla reservations.'
            );
            setSubmitting(false);
            return;
          }
          throw insertError;
        }
        createdRes = insertedRow;
        createdBrandNewRow = true;
      }

      const activeFolio = createdRes.folio || folio;

      if (isClipOnlineFlow) {
        const nextPendingRef = { id: createdRes.id, folio: activeFolio };
        setPendingClipRes(nextPendingRef);

        const clipResp = await fetch('/api/clip-create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reservationId: createdRes.id,
            folio: activeFolio,
            amount: reportedAmountNum,
            paymentType: 'anticipo',
            offers3Msi: pricing.offers3Msi,
          }),
        });
        const clipJson = await clipResp.json().catch(() => ({}));
        if (!clipResp.ok || !clipJson?.payment_request_url) {
          if (createdBrandNewRow) {
            try {
              await supabase.from('reservations').delete().eq('id', createdRes.id);
              setPendingClipRes(null);
            } catch {
              // ignore cleanup error
            }
          }
          throw new Error(
            clipJson?.error ||
              'No se pudo conectar con Clip para generar tu pago con tarjeta. Intenta de nuevo en unos momentos.'
          );
        }

        // Conservar pendingClipRes en localStorage por si el cliente pulsa "Atrás" desde Clip sin pagar
        writeBookingDraft({
          step: 6,
          selectedTourId,
          selectedDateId,
          promoInput,
          appliedPromoCode,
          packageCounts,
          hasChildSeats,
          hasLapInfants,
          lapInfants,
          roomArrangement,
          singleAdultRoomMode,
          paymentMethod,
          holderFirstName,
          holderLastName,
          holderName,
          phone,
          email,
          emergencyName,
          emergencyPhone,
          emergencyContact,
          emailConsent,
          attendeeEntries,
          attendeeNames,
          attendeeAges,
          lapInfantEntries,
          lapInfantNames,
          clientNotes,
          contractAccepted,
          hasSignature,
          signatureDataUrl,
          reportedDeposit: String(reportedAmountNum),
          pendingClipRes: nextPendingRef,
          savedAt: Date.now(),
        });

        window.location.href = clipJson.payment_request_url;
        return;
      }

      await supabase.from('reservation_payments').insert([
        {
          reservation_id: createdRes.id,
          reported_amount: reportedAmountNum,
          confirmed_amount: 0,
          receipt_url: receiptUrl,
          payment_type: 'anticipo',
          status: 'pending',
        },
      ]);

      const tourImgUrl = getTourImage(selectedTour);
      const passImgUrl = await generateBoardingPassDataUrl({
        templateUrl: ticketTemplateUrl,
        tourImageUrl: tourImgUrl,
        folio: activeFolio,
        holderName: holderName.trim(),
        tourTitle: selectedTour.title,
        departureDate: effectiveDepartureDate,
        departureTime: depTime,
        departurePlace: depPlace,
        returnDate: retDate || '',
        returnTime: retTime,
        transportType: selectedTour.transport_type || 'Autobús',
        hotelName: selectedTourHasLodging ? selectedTour.hotel_name || '' : '',
        hotelStars: selectedTourHasLodging ? selectedTour.hotel_stars || 0 : 0,
        adultSeats: pricing.adults,
        childSeats: pricing.children,
        lapInfants: pricing.infants,
        totalAmount: pricing.totalAmount,
        totalPaid: 0,
        paymentStatus: 'apartado',
      });

      clearBookingDraftStorage();
      setRestoredNotice(false);
      // Guardar ?folio=... en la barra de dirección para que si regresa desde WhatsApp y recarga, no pierda su boleto
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        try {
          window.history.replaceState(
            window.history.state || null,
            '',
            `${window.location.pathname || '/'}?folio=${encodeURIComponent(activeFolio)}`
          );
        } catch {
          // ignore
        }
      }

      setBoardingPassUrl(passImgUrl);
      setConfirmedBooking({
        ...createdRes,
        departure_time: depTime,
        departure_place: depPlace,
        reported_deposit: reportedAmountNum,
        linkedTour: selectedTour,
        linkedDate: activeDateObj,
        tourImgUrl,
        pricing,
      });

      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (onReservationCreated) {
        await onReservationCreated();
      }
    } catch (err) {
      setStepError(err?.message || 'Ocurrió un error al registrar tu reservación.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadConfirmedPass = async () => {
    if (!boardingPassUrl || !confirmedBooking) return;
    await downloadImageReliable(
      boardingPassUrl,
      `Pase-Abordar-${confirmedBooking.folio}.png`,
      { shareTitle: `Pase de Abordar ${confirmedBooking.folio}` }
    );
  };

  const handleDownloadStoryAfterBooking = async () => {
    if (!storyShareUrl || !confirmedBooking) return;
    await downloadImageReliable(
      storyShareUrl,
      `Historia-${confirmedBooking.folio}.png`,
      { shareTitle: 'Historia de viaje · Tours Tehuacán' }
    );
  };

  const handleGenerateStoryAfterBooking = async () => {
    if (!confirmedBooking) return;
    setGeneratingStory(true);
    try {
      const url = await generateStoryShareDataUrl({
        tourImageUrl: confirmedBooking.tourImgUrl || '',
        templateUrl: ticketTemplateUrl,
        tourTitle: confirmedBooking.tour_title,
        departureDate: confirmedBooking.selected_departure_date,
        transportType: confirmedBooking.transport_type || 'Autobús',
      });
      setStoryShareUrl(url);
    } finally {
      setGeneratingStory(false);
    }
  };

  // Generar miniatura de Historia 9:16 automáticamente en segundo plano al confirmar reservación
  useEffect(() => {
    if (!confirmedBooking) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setGeneratingStory(true);
      try {
        const url = await generateStoryShareDataUrl({
          tourImageUrl: confirmedBooking.tourImgUrl || '',
          templateUrl: ticketTemplateUrl,
          tourTitle: confirmedBooking.tour_title,
          departureDate: confirmedBooking.selected_departure_date,
          transportType: confirmedBooking.transport_type || 'Autobús',
        });
        if (!cancelled) setStoryShareUrl(url);
      } catch {
        if (!cancelled) setStoryShareUrl('');
      } finally {
        if (!cancelled) setGeneratingStory(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [confirmedBooking, ticketTemplateUrl]);

  const handleShareStoryNative = async () => {
    if (!storyShareUrl) return;
    await shareImageReliable(storyShareUrl, {
      filename: `Historia-${confirmedBooking?.folio || 'Viaje'}.png`,
      title: '¡Nos vamos de viaje con Tours Tehuacán!',
      text: `¡Nos vamos a ${confirmedBooking?.tour_title || 'un gran destino'} con Tours Tehuacán!`,
    });
  };

  const handleDownloadConfirmedContract = async () => {
    if (!confirmedBooking) return;
    setDownloadingContract(true);
    try {
      await downloadContractPdf({
        reservation: confirmedBooking,
        tour: confirmedBooking.linkedTour || null,
        tourDate: confirmedBooking.linkedDate || null,
        brandInfo: BRAND_INFO,
      });
    } finally {
      setDownloadingContract(false);
    }
  };

  const handleResetForNewBooking = () => {
    clearBookingDraftStorage();
    setRestoredNotice(false);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      try {
        if (window.location.search) {
          window.history.replaceState(window.history.state || null, '', window.location.pathname || '/');
        }
      } catch {
        // ignore
      }
    }
    setConfirmedBooking(null);
    setBoardingPassUrl('');
    setStoryShareUrl('');
    setSelectedTourId('');
    setSelectedDateId('');
    setPromoInput('');
    setAppliedPromoCode('');
    setAppliedPromoObj(null);
    setPromoFeedback(null);
    setPackageCounts({});
    setHasChildSeats('no');
    setHasLapInfants('no');
    setLapInfants(0);
    setSingleAdultRoomMode('shared');
    setPaymentMethod('cash');
    setRoomArrangement([]);
    setHolderFirstName('');
    setHolderLastName('');
    setPhone('');
    setEmail('');
    setEmergencyName('');
    setEmergencyPhone('');
    setAttendeeEntries([{ firstName: '', lastName: '' }]);
    setAttendeeAges(['']);
    setLapInfantEntries([]);
    setEmailConsent(true);
    setPromoAppliedAtPaymentStep(false);
    setClientNotes('');
    setContractAccepted(false);
    setReceiptFile(null);
    setCardManualMode(false);
    setPendingClipRes(null);
    clearSignature();
    setStepError('');
    if (navHistory) {
      navHistory.popTo('client:step:2', () => setStep(1));
    } else {
      setStep(1);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const singlePkg = selectedTourPackages[0] || null;
  const singlePkgCount = singlePkg
    ? packageCounts[singlePkg.id] || { adults: 0, children: 0 }
    : { adults: 0, children: 0 };

  // ============================================================================
  // PANTALLA FINAL DE CONFIRMACIÓN (PASE QR CLICKEABLE + CONTRATO ARRIBA + HISTORIA)
  // ============================================================================
  if (confirmedBooking) {
    return (
      <div className="tt-step-enter mx-auto max-w-5xl space-y-6">
        <div className="overflow-hidden rounded-3xl border-2 border-emerald-300 bg-white shadow-lg">
          <div
            className="h-2 w-full"
            style={{ background: 'linear-gradient(90deg, #ff1616 0%, #5271ff 50%, #bcc41c 100%)' }}
          />
          <div className="space-y-6 p-6 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                  ✓ ¡Reservación registrada con éxito!
                </span>
                <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">
                  ¡Listo, {confirmedBooking.holder_name}! Nos vamos de viaje
                </h2>
                <p className="mt-1.5 text-sm text-slate-600">
                  Tu comprobante quedó en revisión con nuestro equipo. Recibirás una notificación por{' '}
                  <strong>WhatsApp y/o correo electrónico</strong> en cuanto confirmemos tu pago.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {onOpenCheckPortal && (
                  <button
                    type="button"
                    onClick={() => onOpenCheckPortal(confirmedBooking.folio, 'consult')}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-800 hover:bg-slate-50"
                    style={{ cursor: 'pointer' }}
                  >
                    Ver mi reservación
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetForNewBooking}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  style={{ cursor: 'pointer' }}
                >
                  Reservar otro viaje
                </button>
              </div>
            </div>

            {/* Tarjeta principal de Folio + Botón Descargar Contrato PDF en primer plano */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Tu folio privado de reservación
                </p>
                <p className="font-mono text-2xl font-black tracking-wider text-slate-900">
                  {confirmedBooking.folio}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={downloadingContract}
                  onClick={handleDownloadConfirmedContract}
                  className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
                  style={{ cursor: 'pointer' }}
                >
                  {downloadingContract ? 'Generando PDF...' : '📄 Descargar Contrato (PDF)'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyValue(confirmedBooking.folio, 'confFolio')}
                  className="rounded-xl border px-3.5 py-2.5 text-xs font-bold transition"
                  style={{
                    cursor: 'pointer',
                    backgroundColor: copiedField === 'confFolio' ? '#059669' : '#ffffff',
                    borderColor: copiedField === 'confFolio' ? '#059669' : '#cbd5e1',
                    color: copiedField === 'confFolio' ? '#ffffff' : '#334155',
                  }}
                >
                  {copiedField === 'confFolio' ? '✓ Folio copiado' : 'Copiar folio'}
                </button>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              {/* Pase de Abordar Oficial: click directo sobre la imagen descarga + botón abajo */}
              <div className="space-y-3 lg:col-span-6">
                <p className="text-sm font-extrabold text-slate-900">
                  Tu Pase de Abordar Oficial (con código QR)
                </p>
                {boardingPassUrl && (
                  <div className="flex flex-col items-center rounded-2xl bg-slate-900/5 p-3">
                    <button
                      type="button"
                      onClick={handleDownloadConfirmedPass}
                      title="Toca la imagen para descargar tu Pase de Abordar"
                      className="group flex flex-col items-center focus:outline-none"
                      style={{ cursor: 'pointer' }}
                    >
                      <img
                        src={boardingPassUrl}
                        alt={`Pase de abordar ${confirmedBooking.folio}`}
                        className="tt-ticket-reveal max-h-[540px] w-auto max-w-full rounded-2xl shadow-lg transition group-hover:scale-[1.01]"
                      />
                      <span className="mt-2.5 text-xs font-bold text-blue-700">
                        Toca la imagen para descargar tu Pase de Abordar
                      </span>
                    </button>
                  </div>
                )}
                {boardingPassUrl && (
                  <button
                    type="button"
                    onClick={handleDownloadConfirmedPass}
                    className="block w-full rounded-xl bg-blue-600 px-4 py-3 text-center text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
                    style={{ cursor: 'pointer' }}
                  >
                    Descargar Pase de Abordar (PNG)
                  </button>
                )}
              </div>

              {/* Derecha: Historia compartible 9:16 + Resumen del viaje */}
              <div className="space-y-5 lg:col-span-6">
                <div className="space-y-3 rounded-3xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-blue-50 p-5">
                  <span className="inline-block rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                    ✨ Plus para tus redes
                  </span>
                  <h3 className="text-base font-black text-slate-900">
                    ¡Presume tu viaje en tus Estados o Instagram!
                  </h3>
                  <p className="text-xs text-slate-600">
                    Generamos una imagen especial estilo pase de abordar <strong>sin mostrar tu folio ni ningún dato privado</strong> para que la compartas con tus amigos.
                  </p>

                  <div className="flex min-h-[220px] flex-col items-center justify-center rounded-2xl bg-white/80 p-3">
                    {generatingStory && !storyShareUrl ? (
                      <p className="text-xs font-semibold text-indigo-700">
                        Creando vista previa de tu Historia...
                      </p>
                    ) : storyShareUrl ? (
                      <button
                        type="button"
                        onClick={handleDownloadStoryAfterBooking}
                        title="Toca la imagen para guardar tu Historia"
                        className="group flex flex-col items-center focus:outline-none"
                        style={{ cursor: 'pointer' }}
                      >
                        <img
                          src={storyShareUrl}
                          alt="Historia para compartir"
                          className="tt-ticket-reveal max-h-80 w-auto max-w-full rounded-2xl border border-slate-200 shadow-md transition group-hover:scale-[1.01]"
                        />
                        <span className="mt-2 text-[11px] font-bold text-indigo-700">
                          Toca la imagen para guardar tu Historia
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleGenerateStoryAfterBooking}
                        className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                        style={{ cursor: 'pointer' }}
                      >
                        ✨ Generar vista previa de Historia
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
                        onClick={handleDownloadStoryAfterBooking}
                        className="rounded-xl border border-indigo-200 bg-white py-2.5 text-center text-xs font-bold text-indigo-900 hover:bg-indigo-50"
                        style={{ cursor: 'pointer' }}
                      >
                        Descargar Historia (PNG)
                      </button>
                    </div>
                  )}
                </div>

                {/* Resumen limpio del viaje */}
                <div className="space-y-2 rounded-3xl border border-slate-200 bg-slate-50 p-5 text-xs text-slate-700">
                  <p className="text-sm font-black text-slate-900">Resumen de tu viaje</p>
                  <p>
                    <strong>Viaje:</strong> {confirmedBooking.tour_title}
                  </p>
                  <p>
                    <strong>Salida:</strong> {formatDateES(confirmedBooking.selected_departure_date)} ·{' '}
                    {confirmedBooking.departure_time}
                  </p>
                  <p>
                    <strong>Punto de abordaje:</strong> {confirmedBooking.departure_place}
                  </p>
                  <p>
                    <strong>Lugares:</strong> {confirmedBooking.seats} asiento(s)
                    {Number(confirmedBooking.lap_infants) > 0
                      ? ` + ${confirmedBooking.lap_infants} niño(s) en piernas`
                      : ''}
                  </p>
                  <p>
                    <strong>Total del viaje:</strong>{' '}
                    <span className="font-black text-slate-900">
                      {formatMXN(confirmedBooking.total_amount)}
                    </span>
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // BARRA DE PROGRESO SUPERIOR (PASO 1 AL 6)
  // ============================================================================
  const currentStepInfo = STEP_LABELS.find((s) => s.id === step) || STEP_LABELS[0];
  const progressPercent = Math.round((step / STEP_LABELS.length) * 100);

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-28 sm:pb-12">
      {/* Aviso sutil cuando se recuperó el progreso automáticamente tras cambiar de app */}
      {restoredNotice && step >= 2 && selectedTour && (
        <div className="tt-step-enter flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
          <span className="font-bold">
            ✓ Recuperamos tu avance automáticamente. Puedes continuar justo donde te quedaste.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetForNewBooking}
              className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
              style={{ cursor: 'pointer' }}
            >
              Empezar de cero
            </button>
            <button
              type="button"
              onClick={() => setRestoredNotice(false)}
              className="rounded-lg px-2 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
              style={{ cursor: 'pointer' }}
            >
              Ocultar
            </button>
          </div>
        </div>
      )}

      {/* Encabezado de progreso minimalista */}
      <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {step > 1 ? (
              <button
                type="button"
                onClick={handleStepBackClick}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                style={{ cursor: 'pointer' }}
              >
                ← Atrás
              </button>
            ) : (
              onBackHome && (
                <button
                  type="button"
                  onClick={onBackHome}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  style={{ cursor: 'pointer' }}
                >
                  ← Menú principal
                </button>
              )
            )}
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-blue-600">
                Paso {step} de {STEP_LABELS.length}
              </p>
              <h2 className="text-base font-black text-slate-900 sm:text-lg">
                {currentStepInfo.title}
              </h2>
            </div>
          </div>

          {selectedTour && step > 1 && (
            <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-1.5">
              <img
                src={getTourImage(selectedTour)}
                alt=""
                className="h-7 w-7 rounded-lg object-cover"
              />
              <span className="max-w-[170px] truncate text-xs font-bold text-slate-800 sm:max-w-[240px]">
                {selectedTour.title}
              </span>
            </div>
          )}
        </div>

        {/* Barra de progreso suave */}
        <div className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${progressPercent}%`,
              background: 'linear-gradient(90deg, #ff1616 0%, #5271ff 60%, #bcc41c 100%)',
            }}
          />
        </div>

        {/* Indicadores compactos de pasos */}
        <div className="mt-2.5 hidden grid-cols-6 gap-1 text-center text-[11px] sm:grid">
          {STEP_LABELS.map((item) => {
            const done = item.id < step;
            const current = item.id === step;
            return (
              <div
                key={item.id}
                className={`font-bold ${
                  current
                    ? 'text-blue-700'
                    : done
                    ? 'text-emerald-700'
                    : 'text-slate-400'
                }`}
              >
                {done ? '✓ ' : `${item.id}. `}
                {item.short}
              </div>
            );
          })}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* PASO 1: CATÁLOGO DE VIAJES                                           */}
      {/* ==================================================================== */}
      {step === 1 && (
        <div key="step-1" className="tt-step-enter space-y-5">
          {urlPromoInfo.code && (
            <div
              className={`rounded-2xl border px-5 py-3.5 text-sm shadow-sm ${
                magicLinkValidation?.valid
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                  : 'border-amber-300 bg-amber-50 text-amber-950'
              }`}
            >
              {magicLinkValidation?.valid ? (
                <>
                  <p className="font-extrabold">
                    🎉 Código de viajero <span className="font-mono">{urlPromoInfo.code}</span> listo para aplicarse automáticamente
                  </p>
                  <p className="text-xs text-emerald-800">
                    Beneficio: <strong>{magicLinkValidation.benefitLabel}</strong>. Solo elige tu destino abajo.
                  </p>
                </>
              ) : (
                <p className="text-xs font-bold">
                  Código {urlPromoInfo.code}: {magicLinkValidation?.reason || 'No disponible.'}
                </p>
              )}
            </div>
          )}

          {activeTours.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-600 shadow-sm">
              Por el momento no hay viajes activos en el catálogo. ¡Contáctanos por WhatsApp para conocer las próximas salidas!
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              {activeTours.map((tour, tourIdx) => {
                const openDatesList = tourDates
                  .filter((d) => String(d.tour_id) === String(tour.id) && d.is_active !== false)
                  .map((d) => ({ ...d, capacity: getDateCapacityInfo(d, reservations) }))
                  .filter((d) => !d.capacity.isSoldOut);
                const priceInfo = getTourDisplayPrices(tour);
                const hasLodging = tourHasLodging(tour);
                const starsStr = Number(tour.hotel_stars) > 0 ? formatHotelStars(tour.hotel_stars) : '';
                const dateBadgeLabel =
                  openDatesList.length === 1
                    ? formatShortTourDate(openDatesList[0].departure_date)
                    : openDatesList.length > 1
                    ? `${openDatesList.length} fechas disponibles`
                    : 'Próximamente';
                const allOpenHaveLimit =
                  openDatesList.length > 0 && openDatesList.every((d) => d.capacity.hasLimit);
                const totalRemainingSeats = allOpenHaveLimit
                  ? openDatesList.reduce((sum, d) => sum + (d.capacity.availableSeats || 0), 0)
                  : null;
                const showUrgentSeatsOnCard =
                  totalRemainingSeats !== null && totalRemainingSeats > 0 && totalRemainingSeats <= 8;

                return (
                  <div
                    key={tour.id}
                    className="tt-home-card tt-step-enter flex flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm"
                    style={{ animationDelay: `${tourIdx * 70}ms` }}
                  >
                    <div className="relative h-56 w-full overflow-hidden bg-slate-100">
                      <img
                        src={getTourImage(tour)}
                        alt={tour.title}
                        className="tt-tour-photo h-full w-full object-cover"
                        style={{ objectPosition: getTourImagePosition(tour) }}
                      />
                      {/* Degradado visual suave para realzar foto y legibilidad de etiquetas */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(15, 23, 42, 0.42) 0%, rgba(15, 23, 42, 0.04) 45%, rgba(15, 23, 42, 0.24) 100%)',
                        }}
                      />
                      <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                        {tour.transport_type && (
                          <span className="rounded-full bg-slate-900/80 px-2.5 py-1 text-[10px] font-bold text-white backdrop-blur-sm">
                            {tour.transport_type}
                          </span>
                        )}
                        {hasLodging && (
                          <span className="rounded-full bg-indigo-600/90 px-2.5 py-1 text-[10px] font-bold text-white backdrop-blur-sm">
                            Con hospedaje
                          </span>
                        )}
                        {priceInfo.isConcert && (
                          <span className="rounded-full bg-purple-600/90 px-2.5 py-1 text-[10px] font-bold text-white backdrop-blur-sm">
                            Concierto / Evento
                          </span>
                        )}
                        {priceInfo.offers3Msi && (
                          <span className="rounded-full bg-blue-600/90 px-2.5 py-1 text-[10px] font-bold text-white backdrop-blur-sm">
                            Hasta 3 MSI
                          </span>
                        )}
                        {priceInfo.hasMultiplePackages && (
                          <span className="rounded-full bg-amber-500/95 px-2.5 py-1 text-[10px] font-extrabold text-slate-950">
                            {priceInfo.packages.length} paquetes
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-1 flex-col p-5">
                      <h3 className="text-xl font-black tracking-tight text-slate-900">
                        {tour.title}
                      </h3>
                      {tour.description && (
                        <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">
                          {tour.description}
                        </p>
                      )}

                      {hasLodging && tour.hotel_name && (
                        <p className="mt-2.5 text-xs font-bold text-indigo-900">
                          Hotel: {tour.hotel_name}{' '}
                          {starsStr && <span className="text-amber-500">{starsStr}</span>}
                        </p>
                      )}

                      <div className="mt-auto pt-4">
                        <div className="flex items-end justify-between gap-2 border-t border-slate-100 pt-3">
                          <div>
                            <span className="text-[11px] font-bold uppercase text-slate-400">
                              {priceInfo.isConcert
                                ? 'Costo único'
                                : priceInfo.offers3Msi
                                ? 'Costo (hasta 3 MSI)'
                                : 'Costo'}
                            </span>
                            <p className="text-2xl font-black text-blue-700">
                              {formatMXN(priceInfo.primaryCardPrice)}
                            </p>
                            {priceInfo.hasCashDiscount && (
                              <p className="mt-0.5 text-[11px] font-extrabold text-emerald-700">
                                Descuento pagando en Efectivo/Transferencia
                              </p>
                            )}
                          </div>
                          <div className="flex flex-col items-end gap-1">
                            {showUrgentSeatsOnCard && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-0.5 text-[11px] font-extrabold text-orange-800">
                                <span>🔥</span>
                                <span>
                                  {totalRemainingSeats === 1
                                    ? '¡Último lugar!'
                                    : `¡Últimos ${totalRemainingSeats} lugares!`}
                                </span>
                              </span>
                            )}
                            <span className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
                              {dateBadgeLabel}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSelectTour(tour)}
                          className="mt-4 w-full rounded-2xl bg-blue-600 py-3.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-blue-700"
                          style={{ cursor: 'pointer' }}
                        >
                          Elegir este viaje →
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* PASO 2: FECHA Y CÓDIGO DE VIAJERO                                    */}
      {/* ==================================================================== */}
      {step === 2 && selectedTour && (
        <div key="step-2" className="tt-step-enter space-y-5">
          {/* Tarjeta resumen del viaje elegido */}
          <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="grid sm:grid-cols-12">
              <div className="h-44 sm:col-span-4 sm:h-auto">
                <img
                  src={getTourImage(selectedTour)}
                  alt={selectedTour.title}
                  className="h-full w-full object-cover"
                  style={{ objectPosition: getTourImagePosition(selectedTour) }}
                />
              </div>
              <div className="space-y-3 p-5 sm:col-span-8">
                <div className="flex flex-wrap gap-1.5">
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                    Transporte: {selectedTour.transport_type || 'Autobús'}
                  </span>
                  {selectedTourHasLodging && selectedTour.hotel_name && (
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-900">
                      {selectedTour.hotel_name}{' '}
                      {Number(selectedTour.hotel_stars) > 0 && (
                        <span className="text-amber-500">
                          {formatHotelStars(selectedTour.hotel_stars)}
                        </span>
                      )}
                    </span>
                  )}
                </div>
                <h3 className="text-xl font-black text-slate-900">{selectedTour.title}</h3>
                {selectedTour.description && (
                  <p className="text-sm text-slate-600">{selectedTour.description}</p>
                )}
                {selectedTourHasLodging && selectedTour.hotel_address && (
                  <p className="text-xs text-slate-500">
                    <strong>Ubicación hotel:</strong> {selectedTour.hotel_address}
                  </p>
                )}
                {selectedTourInclusions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {selectedTourInclusions.map((inc, idx) => (
                      <span
                        key={idx}
                        className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                      >
                        ✓ {inc}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Selección de fecha */}
          <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div>
              <h3 className="text-base font-black text-slate-900">
                ¿En qué fecha deseas viajar? *
              </h3>
            </div>

            {availableDatesForTour.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {availableDatesForTour.map((dt) => {
                  const chosen = String(dt.id) === String(selectedDateId);
                  const cap = dt.capacity;
                  const showUrgentBadge =
                    cap.hasLimit && cap.availableSeats > 0 && cap.availableSeats <= 8;
                  return (
                    <button
                      key={dt.id}
                      type="button"
                      onClick={() => {
                        setSelectedDateId(dt.id);
                        setStepError('');
                      }}
                      className={`rounded-2xl border-2 p-4 text-left transition ${
                        chosen
                          ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-base font-black text-slate-900">
                          {formatDateES(dt.departure_date)}
                        </p>
                        {showUrgentBadge && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-0.5 text-[11px] font-extrabold text-orange-800">
                            <span>🔥</span>
                            <span>
                              {cap.availableSeats === 1
                                ? '¡Último lugar!'
                                : `¡Últimos ${cap.availableSeats} lugares!`}
                            </span>
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-semibold text-slate-700">
                        Salida: {dt.departure_time || 'Hora por confirmar'}
                      </p>
                      {dt.return_date && (
                        <p className="text-xs text-slate-500">
                          Regreso aprox.: {formatDateES(dt.return_date)}
                          {dt.return_time ? ` · ${dt.return_time}` : ''}
                        </p>
                      )}
                      <p className="mt-1 text-[11px] text-slate-500">
                        📍 {dt.departure_place || 'Parque Juárez (frente a Woolworth)'}
                      </p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                Fecha programada: <strong>{selectedTour.departure_date ? formatDateES(selectedTour.departure_date) : 'Por confirmar'}</strong>
              </p>
            )}
          </div>

        </div>
      )}

      {/* ==================================================================== */}
      {/* PASO 3: LUGARES, HOSPEDAJE, CÓDIGO DE VIAJERO Y DESGLOSE EN VIVO     */}
      {/* ==================================================================== */}
      {step === 3 && selectedTour && (
        <div key="step-3" className="tt-step-enter space-y-5">
          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div>
              <h3 className="text-lg font-black text-slate-900">
                ¿Cuántos lugares deseas reservar?
              </h3>
              <p className="text-xs text-slate-500">
                {selectedTourHasMultiplePackages
                  ? 'Puedes elegir más de un paquete para este mismo tour'
                  : 'Usa los botones − y + para elegir los lugares de adultos y niños.'}
              </p>
            </div>

            {/* Pregunta de niños en piernas primero */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-black text-slate-900">
                    ¿Viajan niños de hasta 3 años en piernas?
                  </p>
                  <p className="text-xs text-slate-600">
                    No pagan asiento (no se incluyen costos de entradas).
                  </p>
                </div>
                <div className="flex gap-2">
                  {['no', 'yes'].map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setHasLapInfants(opt);
                        setLapInfants(opt === 'no' ? 0 : Math.max(1, lapInfants));
                      }}
                      className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
                        hasLapInfants === opt
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      {opt === 'no' ? 'No' : 'Sí'}
                    </button>
                  ))}
                </div>
              </div>

              {hasLapInfants === 'yes' && (
                <div className="mt-3 flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3">
                  <span className="text-sm font-bold text-slate-800">Niños en piernas</span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setLapInfants(Math.max(1, lapInfants - 1))}
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-lg font-black text-slate-800"
                    >
                      −
                    </button>
                    <span className="w-7 text-center text-lg font-black text-slate-900">
                      {lapInfants || 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => setLapInfants((lapInfants || 1) + 1)}
                      className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-lg font-black text-white"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}
            </div>

            {selectedTourHasMultiplePackages ? (
              <div className="space-y-3">
                {pricing.lines.map((line) => (
                  <div
                    key={line.package_id}
                    className={`rounded-2xl border-2 p-4 transition ${
                      line.seats > 0
                        ? 'border-blue-500 bg-blue-50/30'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-base font-black text-slate-900">
                            {line.package_name}
                          </p>
                          {selectedTourHasLodging && (
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                                line.includes_lodging
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {line.includes_lodging ? 'Con hospedaje' : 'Sin hospedaje'}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>
                            Adulto:{' '}
                            {line.has_adult_discount ? (
                              <>
                                <span className="mr-1 text-slate-400 line-through">
                                  {formatMXN(line.regular_adult_unit_price)}
                                </span>
                                <strong className="text-emerald-700">
                                  {formatMXN(line.effective_adult_unit_price)}
                                </strong>
                              </>
                            ) : (
                              <strong className="text-slate-900">
                                {formatMXN(line.adult_unit_price)}
                              </strong>
                            )}
                          </span>
                          <span>
                            Niños (10 años o menos):{' '}
                            {line.has_child_discount ? (
                              <>
                                <span className="mr-1 text-slate-400 line-through">
                                  {formatMXN(line.regular_child_unit_price)}
                                </span>
                                <strong className="text-emerald-700">
                                  {formatMXN(line.effective_child_unit_price)}
                                </strong>
                              </>
                            ) : (
                              <strong className="text-slate-900">
                                {formatMXN(line.child_unit_price)}
                              </strong>
                            )}
                          </span>
                          <span>
                            Anticipo: <strong>{formatMXN(line.min_deposit_per_seat)}</strong>
                          </span>
                        </div>
                      </div>
                      {line.seats > 0 && (
                        <div className="flex items-center gap-1.5">
                          {line.regular_subtotal - line.effective_subtotal > 0.005 && (
                            <span className="text-xs font-bold text-slate-400 line-through">
                              {formatMXN(line.regular_subtotal)}
                            </span>
                          )}
                          <span
                            className={`rounded-xl px-3 py-1 text-xs font-extrabold text-white ${
                              line.regular_subtotal - line.effective_subtotal > 0.005
                                ? 'bg-emerald-600'
                                : 'bg-blue-600'
                            }`}
                          >
                            {formatMXN(line.effective_subtotal)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
                      <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
                        <span className="text-sm font-bold text-slate-800">Adultos</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'adults', line.adults - 1)
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-lg font-black text-slate-800 hover:bg-slate-100"
                          >
                            −
                          </button>
                          <span className="w-7 text-center text-lg font-black text-slate-900">
                            {line.adults}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'adults', line.adults + 1)
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-lg font-black text-white hover:bg-blue-700"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
                        <div>
                          <span className="block text-sm font-bold text-slate-800">
                            Niños (10 años o menos)
                          </span>
                          <span className="text-[11px] text-slate-500">Ocupando asiento</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'children', line.children - 1)
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-lg font-black text-slate-800 hover:bg-slate-100"
                          >
                            −
                          </button>
                          <span className="w-7 text-center text-lg font-black text-slate-900">
                            {line.children}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'children', line.children + 1)
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-lg font-black text-white hover:bg-blue-700"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Adultos con botones táctiles grandes */}
                <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-5 py-4">
                  <div>
                    <p className="text-base font-black text-slate-900">Adultos</p>
                    <p className="text-xs text-slate-600">
                      {pricing.lines[0]?.has_adult_discount ? (
                        <>
                          <span className="mr-1.5 text-slate-400 line-through">
                            {formatMXN(pricing.lines[0].regular_adult_unit_price)}
                          </span>
                          <strong className="text-emerald-700">
                            {formatMXN(pricing.lines[0].effective_adult_unit_price)}
                          </strong>{' '}
                          por persona
                        </>
                      ) : (
                        `${formatMXN(pricing.adultUnitPrice)} por persona`
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        singlePkg &&
                        updatePackageCount(singlePkg.id, 'adults', singlePkgCount.adults - 1)
                      }
                      className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-xl font-black text-slate-800 hover:bg-slate-100"
                    >
                      −
                    </button>
                    <span className="w-8 text-center text-xl font-black text-slate-900">
                      {singlePkgCount.adults}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        singlePkg &&
                        updatePackageCount(singlePkg.id, 'adults', singlePkgCount.adults + 1)
                      }
                      className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-xl font-black text-white hover:bg-blue-700"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Niños ocupando asiento */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-black text-slate-900">
                        ¿Viajan niños (10 años o menos) ocupando asiento?
                      </p>
                      <p className="text-xs text-slate-600">
                        {selectedTourHasLodging && singlePkg?.includes_lodging !== false
                          ? `Niños (10 años o menos) no pagan hospedaje: ${formatMXN(pricing.childUnitPrice)}`
                          : `Tarifa niños (10 años o menos): ${formatMXN(pricing.childUnitPrice)}`}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      {['no', 'yes'].map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setHasChildSeats(opt);
                            if (singlePkg) {
                              updatePackageCount(
                                singlePkg.id,
                                'children',
                                opt === 'no'
                                  ? 0
                                  : singlePkgCount.children > 0
                                  ? singlePkgCount.children
                                  : 1
                              );
                            }
                          }}
                          className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
                            hasChildSeats === opt
                              ? 'bg-slate-900 text-white'
                              : 'border border-slate-300 bg-white text-slate-700'
                          }`}
                        >
                          {opt === 'no' ? 'No' : 'Sí'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {hasChildSeats === 'yes' && singlePkg && (
                    <div className="mt-3 flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3">
                      <span className="text-sm font-bold text-slate-800">
                        Niños (10 años o menos) con asiento
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            updatePackageCount(
                              singlePkg.id,
                              'children',
                              Math.max(1, singlePkgCount.children - 1)
                            )
                          }
                          className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-lg font-black text-slate-800"
                        >
                          −
                        </button>
                        <span className="w-7 text-center text-lg font-black text-slate-900">
                          {singlePkgCount.children || 1}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updatePackageCount(
                              singlePkg.id,
                              'children',
                              (singlePkgCount.children || 1) + 1
                            )
                          }
                          className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-lg font-black text-white"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Acomodo de habitaciones (auto-ajustable de 1 a 4 personas; 1 adulto puede elegir privada) */}
          {hasActiveLodging && (
            <div className="space-y-4 rounded-3xl border-2 border-indigo-200 bg-indigo-50/40 p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    Hospedaje y acomodo de habitaciones
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Máximo de 4 personas por habitación, incluyendo niños.
                  </p>
                </div>
                <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-extrabold text-indigo-900">
                  {totalPeopleForRooms} viajero{totalPeopleForRooms === 1 ? '' : 's'}
                </span>
              </div>

              {singleAdultPolicy === 'shared_or_private' ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setSingleAdultRoomMode('shared')}
                    className={`rounded-2xl border-2 p-4 text-left text-xs transition ${
                      singleAdultRoomMode === 'shared'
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
                    onClick={() => setSingleAdultRoomMode('private')}
                    className={`rounded-2xl border-2 p-4 text-left text-xs transition ${
                      singleAdultRoomMode === 'private'
                        ? 'border-indigo-600 bg-white shadow-sm'
                        : 'border-slate-200 bg-white/80'
                    }`}
                    style={{ cursor: 'pointer' }}
                  >
                    <p className="font-black text-slate-900">
                      Habitación privada (+{formatMXN(pricing.lodgingCostPerPerson)})
                    </p>
                    <p className="mt-1 text-slate-600">
                      Habitación exclusiva. No se comparte con nadie más.
                    </p>
                  </button>
                </div>
              ) : peopleTotals.lodgingAdults === 0 ? (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs font-bold text-amber-900">
                  {roomValidation.error || 'Selecciona al menos 1 asiento de adulto.'}
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {roomArrangement.map((room, idx) => {
                      const canMinus = canAdjustRoomOccupancy(roomArrangement, idx, -1);
                      const canPlus = canAdjustRoomOccupancy(roomArrangement, idx, 1);
                      return (
                        <div
                          key={idx}
                          className="rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm"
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
                                onClick={() => handleAdjustRoomAuto(idx, -1)}
                                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-base font-black text-slate-800 disabled:opacity-35"
                              >
                                −
                              </button>
                              <span className="w-6 text-center text-base font-black text-slate-900">
                                {room.occupancy}
                              </span>
                              <button
                                type="button"
                                disabled={!canPlus}
                                onClick={() => handleAdjustRoomAuto(idx, 1)}
                                className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-base font-black text-white disabled:opacity-35"
                              >
                                +
                              </button>
                              {roomArrangement.length > roomValidation.minRooms && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveRoom(idx)}
                                  className="rounded-xl bg-rose-100 px-2.5 py-2 text-[11px] font-bold text-rose-800"
                                >
                                  Quitar
                                </button>
                              )}
                            </div>
                          </div>
                          <input
                            type="text"
                            value={room.notes || ''}
                            onChange={(e) => handleRoomNoteChange(idx, e.target.value)}
                            placeholder="Opcional: ¿quiénes se quedan en esta habitación?"
                            className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                          />
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {roomArrangement.length < roomValidation.maxRooms ? (
                      <button
                        type="button"
                        onClick={handleAddRoom}
                        className="rounded-xl border border-indigo-300 bg-white px-3.5 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-50"
                        style={{ cursor: 'pointer' }}
                      >
                        + Agregar otra habitación
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        Máximo {roomValidation.maxRooms} habitación(es).
                      </span>
                    )}
                    <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                      ✓ Acomodadas: {roomValidation.assignedPeople}/{totalPeopleForRooms}
                    </span>
                  </div>

                  {roomValidation.valid && pricing.extraLodgingAmount > 0 && (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                      <strong>Cargo adicional por hospedaje:</strong> {pricing.extraLodgingLabel} (+
                      {formatMXN(pricing.extraLodgingAmount)}).
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Selector de método de pago */}
          <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div>
              <h3 className="text-base font-black text-slate-900">
                ¿Cómo prefieres realizar tu pago? *
              </h3>
              <p className="text-xs text-slate-500">
                {pricing.hasCashDiscountOption
                  ? 'Elige tu forma de pago: pagando en efectivo, transferencia o depósito aplica descuento especial.'
                  : 'Elige tu forma de pago para mostrarte las instrucciones correctas al final.'}
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setPaymentMethod('cash');
                  setStepError('');
                }}
                className={`rounded-2xl border-2 p-4 text-left transition ${
                  paymentMethod === 'cash'
                    ? 'border-emerald-600 bg-emerald-50/50 shadow-sm'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
                style={{ cursor: 'pointer' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <p className="text-sm font-black text-slate-900">
                    Efectivo / Transferencia / Depósito
                  </p>
                  {pricing.hasCashDiscountOption && (
                    <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                      Aplica descuento
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {pricing.hasCashDiscountOption
                    ? 'Obtén descuento automático sobre el precio con tarjeta.'
                    : 'Transferencia SPEI, depósito en Banorte o pago en efectivo.'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPaymentMethod('card');
                  setStepError('');
                }}
                className={`rounded-2xl border-2 p-4 text-left transition ${
                  paymentMethod === 'card'
                    ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
                style={{ cursor: 'pointer' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <p className="text-sm font-black text-slate-900">
                    Tarjeta de crédito o débito
                  </p>
                  {pricing.offers3Msi && (
                    <span className="rounded-full bg-blue-600 px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                      Hasta 3 MSI
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  También puedes apartar con anticipo; el total se mantiene en tarifa con tarjeta.
                </p>
              </button>
            </div>
          </div>

          {/* Código de viajero justo antes del desglose para ver el descuento al instante */}
          <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                ¿Tienes un código de viajero? (opcional)
              </h3>
              <p className="text-xs text-slate-500">
                {pricing.isConcert
                  ? 'En tours de concierto solo aplican códigos de descuento directo fijo.'
                  : 'Ingrésalo aquí para aplicar tu precio especial y ver tu descuento al instante abajo.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={promoInput}
                onChange={(e) => setPromoInput(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleApplyPromoCode(false);
                  }
                }}
                placeholder="Ej. CLIENTE"
                className="min-w-[180px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 font-mono text-sm font-bold uppercase focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleApplyPromoCode(false)}
                className="rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800"
                style={{ cursor: 'pointer' }}
              >
                Aplicar código
              </button>
              {appliedPromoCode && (
                <button
                  type="button"
                  onClick={handleRemovePromoCode}
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Quitar
                </button>
              )}
            </div>
            {promoFeedback && (
              <p
                className={`rounded-xl px-3 py-2 text-xs font-bold ${
                  promoFeedback.type === 'success'
                    ? 'bg-emerald-50 text-emerald-800'
                    : 'bg-rose-50 text-rose-700'
                }`}
              >
                {promoFeedback.text}
              </p>
            )}
          </div>

          {/* Desglose completo en tiempo real en el Paso 3 */}
          {totalPaidSeats > 0 && (
            <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-black text-slate-900">Desglose de tu reservación</h3>
                  <p className="text-[11px] font-semibold text-slate-500">
                    Forma de pago: {pricing.paymentMethodLabel}
                  </p>
                </div>
                {pricing.totalAllSavings > 0 && (
                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                    🎉 ¡Ahorras {formatMXN(pricing.totalAllSavings)}!
                  </span>
                )}
              </div>
              <div className="space-y-2 text-sm text-slate-700">
                {selectedTourHasMultiplePackages ? (
                  pricing.activeLines.map((line) => (
                    <div key={line.package_id} className="space-y-1 border-b border-slate-100 pb-2">
                      <p className="text-xs font-extrabold uppercase text-slate-500">
                        {line.package_name}
                      </p>
                      {line.adults > 0 && (
                        <div className="flex items-baseline justify-between gap-2">
                          <span>
                            Adultos ({line.adults} ×{' '}
                            {line.has_adult_discount ? (
                              <>
                                <span className="mr-1 text-slate-400 line-through">
                                  {formatMXN(line.regular_adult_unit_price)}
                                </span>
                                <strong className="text-emerald-700">
                                  {formatMXN(line.effective_adult_unit_price)}
                                </strong>
                              </>
                            ) : (
                              formatMXN(line.adult_unit_price)
                            )}
                            )
                          </span>
                          <span className="shrink-0 font-bold">
                            {formatMXN(line.adults * line.effective_adult_unit_price)}
                          </span>
                        </div>
                      )}
                      {line.children > 0 && (
                        <div className="flex items-baseline justify-between gap-2">
                          <span>
                            Niños (10 años o menos) ({line.children} ×{' '}
                            {line.has_child_discount ? (
                              <>
                                <span className="mr-1 text-slate-400 line-through">
                                  {formatMXN(line.regular_child_unit_price)}
                                </span>
                                <strong className="text-emerald-700">
                                  {formatMXN(line.effective_child_unit_price)}
                                </strong>
                              </>
                            ) : (
                              formatMXN(line.child_unit_price)
                            )}
                            )
                          </span>
                          <span className="shrink-0 font-bold">
                            {formatMXN(line.children * line.effective_child_unit_price)}
                          </span>
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <>
                    <div className="flex items-baseline justify-between gap-2">
                      <span>
                        Adultos ({pricing.adults} ×{' '}
                        {pricing.lines[0]?.has_adult_discount ? (
                          <>
                            <span className="mr-1 text-slate-400 line-through">
                              {formatMXN(pricing.lines[0].regular_adult_unit_price)}
                            </span>
                            <strong className="text-emerald-700">
                              {formatMXN(pricing.lines[0].effective_adult_unit_price)}
                            </strong>
                          </>
                        ) : (
                          formatMXN(pricing.adultUnitPrice)
                        )}
                        )
                      </span>
                      <span className="shrink-0 font-bold">
                        {formatMXN(
                          pricing.adults *
                            (pricing.lines[0]?.effective_adult_unit_price ?? pricing.adultUnitPrice)
                        )}
                      </span>
                    </div>
                    {pricing.children > 0 && (
                      <div className="flex items-baseline justify-between gap-2">
                        <span>
                          Niños (10 años o menos) ({pricing.children} ×{' '}
                          {pricing.lines[0]?.has_child_discount ? (
                            <>
                              <span className="mr-1 text-slate-400 line-through">
                                {formatMXN(pricing.lines[0].regular_child_unit_price)}
                              </span>
                              <strong className="text-emerald-700">
                                {formatMXN(pricing.lines[0].effective_child_unit_price)}
                              </strong>
                            </>
                          ) : (
                            formatMXN(pricing.childUnitPrice)
                          )}
                          )
                        </span>
                        <span className="shrink-0 font-bold">
                          {formatMXN(
                            pricing.children *
                              (pricing.lines[0]?.effective_child_unit_price ?? pricing.childUnitPrice)
                          )}
                        </span>
                      </div>
                    )}
                  </>
                )}

                {pricing.infants > 0 && (
                  <div className="flex justify-between text-slate-500">
                    <span>Menor en piernas ({pricing.infants})</span>
                    <span>{formatMXN(0)}</span>
                  </div>
                )}

                {hasActiveLodging && pricing.extraLodgingAmount > 0 && (
                  <div className="flex justify-between font-bold text-amber-800">
                    <span>Hospedaje adicional ({pricing.extraLodgingLabel})</span>
                    <span>+{formatMXN(pricing.extraLodgingAmount)}</span>
                  </div>
                )}

                {pricing.cashDiscountTotal > 0 && (
                  <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-extrabold text-emerald-800">
                    <span>Descuento pago en Efectivo / Transferencia</span>
                    <span className="text-base">−{formatMXN(pricing.cashDiscountTotal)}</span>
                  </div>
                )}

                {pricing.promoCodeSavings > 0 && (
                  <div className="flex items-center justify-between rounded-2xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-sm font-extrabold text-blue-900">
                    <span>Descuento por código ({appliedPromoCode})</span>
                    <span className="text-base">−{formatMXN(pricing.promoCodeSavings)}</span>
                  </div>
                )}

                <div className="flex items-end justify-between border-t border-slate-200 pt-3">
                  <div>
                    <span className="block text-base font-black text-slate-900">
                      {pricing.totalAllSavings > 0 ? 'Total con descuento' : 'Total'} ({pricing.totalSeats}{' '}
                      asiento{pricing.totalSeats === 1 ? '' : 's'})
                    </span>
                  </div>
                  <div className="text-right">
                    {pricing.totalAllSavings > 0 && (
                      <span className="block text-xs font-bold text-slate-400 line-through">
                        {formatMXN(pricing.totalBeforeDiscounts)}
                      </span>
                    )}
                    <span
                      className={`text-xl font-black ${
                        pricing.totalAllSavings > 0 ? 'text-emerald-700' : 'text-slate-900'
                      }`}
                    >
                      {formatMXN(pricing.totalAmount)}
                    </span>
                  </div>
                </div>

                {pricing.minDepositTotal > 0 && (
                  <div className="flex items-center justify-between rounded-2xl bg-amber-500 px-4 py-2.5 text-xs font-black text-slate-950 sm:text-sm">
                    <span>Anticipo mínimo para apartar:</span>
                    <span>{formatMXN(pricing.minDepositTotal)}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* PASO 4: DATOS DE LOS VIAJEROS (SIN CURP)                             */}
      {/* ==================================================================== */}
      {step === 4 && selectedTour && (() => {
        const emailTypoSuggestion = detectEmailTypo(email);
        const cleanPhoneLen = normalizePhone10(phone).length;
        const cleanEmergencyLen = normalizePhone10(emergencyPhone).length;
        const samePhoneWarning =
          cleanPhoneLen === 10 &&
          cleanEmergencyLen === 10 &&
          normalizePhone10(emergencyPhone) === normalizePhone10(phone);

        return (
          <div key="step-4" className="tt-step-enter space-y-5">
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div>
                <h3 className="text-lg font-black text-slate-900">Datos del titular</h3>
                <p className="text-xs text-slate-500">
                  Usaremos estos datos para tu contrato, seguro de viajero y avisos de confirmación.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-extrabold text-slate-700">
                    Nombre(s) del titular *
                  </label>
                  <input
                    type="text"
                    autoComplete="given-name"
                    value={holderFirstName}
                    onChange={(e) => {
                      setHolderFirstName(e.target.value);
                      setStepError('');
                    }}
                    onBlur={() => {
                      if (cleanSpaces(holderFirstName) && cleanSpaces(holderLastName)) {
                        handleCopyHolderToFirstAttendee(true);
                      }
                    }}
                    placeholder="Ej. María Fernanda"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-slate-700">
                    Apellidos del titular *
                  </label>
                  <input
                    type="text"
                    autoComplete="family-name"
                    value={holderLastName}
                    onChange={(e) => {
                      setHolderLastName(e.target.value);
                      setStepError('');
                    }}
                    onBlur={() => {
                      if (cleanSpaces(holderFirstName) && cleanSpaces(holderLastName)) {
                        handleCopyHolderToFirstAttendee(true);
                      }
                    }}
                    placeholder="Ej. López Hernández"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-extrabold text-slate-700">
                      Número de WhatsApp (10 dígitos) *
                    </label>
                    <span
                      className={`text-[11px] font-bold ${
                        cleanPhoneLen === 10 ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {cleanPhoneLen}/10
                    </span>
                  </div>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={14}
                    autoComplete="tel-national"
                    value={phone}
                    onChange={(e) => {
                      setPhone(normalizePhone10(e.target.value));
                      setStepError('');
                    }}
                    placeholder="Ej. 2381234567"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold tracking-wide"
                  />
                  <p className="mt-1 text-[11px] font-medium text-emerald-700">
                    Usaremos este número para agregarte al grupo de WhatsApp del viaje.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-slate-700">
                    Correo electrónico *
                  </label>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value.replace(/\s+/g, ''));
                      setStepError('');
                    }}
                    placeholder="correo@ejemplo.com"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm"
                  />
                  {emailTypoSuggestion && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                      <span>
                        ¿Quisiste decir <strong>{emailTypoSuggestion}</strong>?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEmail(emailTypoSuggestion);
                          setStepError('');
                        }}
                        className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-amber-700"
                        style={{ cursor: 'pointer' }}
                      >
                        Corregir
                      </button>
                    </div>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={emailConsent}
                      onChange={(e) => setEmailConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600"
                    />
                    <span>
                      Acepto recibir mi confirmación de reservación, contrato y promociones de{' '}
                      <strong>{BRAND_INFO.agencyName}</strong> por correo electrónico.
                    </span>
                  </label>
                </div>

                <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                  <div>
                    <p className="text-xs font-extrabold text-slate-800">
                      Contacto de emergencia (persona que NO asiste al viaje) *
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Ingresa el nombre/parentesco y un teléfono distinto al tuyo.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600">
                        Nombre y parentesco *
                      </label>
                      <input
                        type="text"
                        value={emergencyName}
                        onChange={(e) => {
                          setEmergencyName(e.target.value);
                          setStepError('');
                        }}
                        placeholder="Ej. Rosa Hernández (Mamá)"
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-[11px] font-bold text-slate-600">
                          Teléfono de emergencia (10 dígitos) *
                        </label>
                        <span
                          className={`text-[11px] font-bold ${
                            samePhoneWarning
                              ? 'text-rose-600'
                              : cleanEmergencyLen === 10
                              ? 'text-emerald-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {cleanEmergencyLen}/10
                        </span>
                      </div>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={14}
                        value={emergencyPhone}
                        onChange={(e) => {
                          setEmergencyPhone(normalizePhone10(e.target.value));
                          setStepError('');
                        }}
                        placeholder="Ej. 2389876543"
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold tracking-wide"
                      />
                    </div>
                  </div>
                  {samePhoneWarning && (
                    <p className="text-[11px] font-bold text-rose-600">
                      Este número es igual al WhatsApp del titular. Coloca el teléfono de un familiar o contacto externo.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    Nombres completos de las personas que viajan ({totalPaidSeats} lugar
                    {totalPaidSeats === 1 ? '' : 'es'}) *
                  </h3>
                  <p className="text-xs text-slate-500">
                    Escribe nombre(s) y apellidos completos tal como aparecerán en tu lista de abordaje y contrato.
                  </p>
                </div>
                {holderName && attendeeEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleCopyHolderToFirstAttendee(false)}
                    className="rounded-xl bg-blue-50 px-3 py-1.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                    style={{ cursor: 'pointer' }}
                  >
                    Usar titular en {attendeeSlots[0]?.label || 'Adulto 1'}
                  </button>
                )}
              </div>

              {attendeeSlots.some((s) => s?.isChild) && (
                <p className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-900">
                  La tarifa infantil aplica únicamente a menores de <strong>10 años o menos</strong>; indica la edad de cada niño para registrarla en tu contrato.
                </p>
              )}

              <div className="space-y-3">
                {attendeeEntries.map((entry, idx) => {
                  const slot = attendeeSlots[idx];
                  const slotLabel = slot?.label || `Adulto ${idx + 1}`;
                  const isChildSlot = Boolean(slot?.isChild);
                  return (
                    <div
                      key={idx}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-extrabold text-slate-700">
                          {slotLabel} *
                        </label>
                        {isChildSlot && (
                          <select
                            value={attendeeAges[idx] || ''}
                            onChange={(e) => {
                              handleAttendeeAgeChange(idx, e.target.value);
                              setStepError('');
                            }}
                            aria-label={`Edad de ${slotLabel}`}
                            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:border-blue-500 focus:outline-none"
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
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <input
                          type="text"
                          value={entry?.firstName || ''}
                          onChange={(e) => {
                            handleAttendeeFieldChange(idx, 'firstName', e.target.value);
                            setStepError('');
                          }}
                          placeholder="Nombre(s) *"
                          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                        />
                        <input
                          type="text"
                          value={entry?.lastName || ''}
                          onChange={(e) => {
                            handleAttendeeFieldChange(idx, 'lastName', e.target.value);
                            setStepError('');
                          }}
                          placeholder="Apellidos *"
                          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {peopleTotals.infantsCount > 0 && (
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <div>
                    <h4 className="text-sm font-black text-slate-900">
                      Menor en piernas ({peopleTotals.infantsCount}) *
                    </h4>
                    <p className="text-xs font-semibold text-amber-700">
                      Recuerda que esta modalidad no incluye asiento ni costos de entradas.
                    </p>
                  </div>
                  <div className="space-y-3">
                    {lapInfantEntries.map((infEntry, idx) => (
                      <div
                        key={`inf-${idx}`}
                        className="rounded-2xl border border-amber-200/80 bg-amber-50/40 p-3.5 space-y-2"
                      >
                        <label className="block text-xs font-extrabold text-slate-700">
                          {lapInfantEntries.length === 1
                            ? 'Menor en piernas *'
                            : `Menor en piernas ${idx + 1} *`}
                        </label>
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <input
                            type="text"
                            value={infEntry?.firstName || ''}
                            onChange={(e) => {
                              handleLapInfantFieldChange(idx, 'firstName', e.target.value);
                              setStepError('');
                            }}
                            placeholder="Nombre(s) *"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                          />
                          <input
                            type="text"
                            value={infEntry?.lastName || ''}
                            onChange={(e) => {
                              handleLapInfantFieldChange(idx, 'lastName', e.target.value);
                              setStepError('');
                            }}
                            placeholder="Apellidos *"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Nota o solicitud opcional para la agencia */}
            <div className="space-y-2.5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  Nota o solicitud para la agencia (opcional)
                </h3>
                <p className="text-xs text-slate-500">
                  Si deseas dejar algún comentario como <em>"lugares de enmedio"</em>, <em>"viajamos junto con la reserva de..."</em> o alguna indicación especial, escríbelo aquí.
                </p>
              </div>
              <textarea
                rows={3}
                maxLength={500}
                value={clientNotes}
                onChange={(e) => setClientNotes(e.target.value)}
                placeholder="Ej. Preferimos asientos en la parte media del autobús o viajar cerca de la familia López..."
                className="w-full rounded-2xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              <p className="text-[11px] text-slate-400">
                Las solicitudes de lugares en la unidad quedan sujetas a disponibilidad y orden de reservación.
              </p>
            </div>
          </div>
        );
      })()}

      {/* ==================================================================== */}
      {/* PASO 5: LECTURA DEL CONTRATO AUTO-LLENADO + FIRMA ELECTRÓNICA        */}
      {/* ==================================================================== */}
      {step === 5 && selectedTour && contractPreviewData && (
        <div key="step-5" className="tt-step-enter space-y-5">
          {/* Resumen clave de 10 segundos */}
          <div className="space-y-2.5 rounded-3xl border border-amber-200 bg-amber-50/70 p-5">
            <p className="text-xs font-extrabold uppercase tracking-wider text-amber-900">
              Lo más importante antes de firmar
            </p>
            <ul className="space-y-1.5 text-xs leading-relaxed text-amber-950">
              {contractPreviewData.highlights.map((hl, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="font-black text-amber-700">•</span>
                  <span>{hl}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Contrato completo auto-llenado y legible */}
          <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-900 px-5 py-3.5 text-white">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-blue-300">
                  Contrato oficial auto-llenado
                </p>
                <p className="text-sm font-black">
                  {contractPreviewData.agency.name} · RNT {contractPreviewData.agency.rnt}
                </p>
              </div>
              <span className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold">
                Desliza para leer completo ↓
              </span>
            </div>

            <div className="max-h-[420px] space-y-5 overflow-y-auto p-5 text-xs leading-relaxed text-slate-700 sm:p-6">
              {/* Carátula resumida */}
              <div className="grid gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <p><strong>Titular:</strong> {contractPreviewData.holder.name}</p>
                <p><strong>WhatsApp:</strong> {contractPreviewData.holder.phone}</p>
                <p><strong>Viaje:</strong> {contractPreviewData.trip.title}</p>
                <p><strong>Transporte inicial:</strong> {contractPreviewData.trip.transportType}</p>
                <p>
                  <strong>Salida:</strong> {contractPreviewData.trip.departureDateFormatted} ·{' '}
                  {contractPreviewData.trip.departureTime}
                </p>
                <p>
                  <strong>Regreso aprox.:</strong> {contractPreviewData.trip.returnDateFormatted}
                  {contractPreviewData.trip.returnTime
                    ? ` · ${contractPreviewData.trip.returnTime}`
                    : ''}
                </p>
                <p className="sm:col-span-2">
                  <strong>Punto de salida:</strong> {contractPreviewData.trip.departurePlace}
                </p>
                {contractPreviewData.lodging.hasLodging && (
                  <p className="sm:col-span-2">
                    <strong>Hospedaje:</strong>{' '}
                    {contractPreviewData.lodging.hotelName || 'Hotel categoría turística'}{' '}
                    {contractPreviewData.lodging.hotelStarsText} ·{' '}
                    {contractPreviewData.lodging.roomSummary || 'Habitación privada'}
                  </p>
                )}
                <p>
                  <strong>Método de pago:</strong>{' '}
                  <span className="font-bold text-slate-900">
                    {contractPreviewData.totals.paymentMethod}
                  </span>
                </p>
                <p>
                  <strong>Total del viaje:</strong>{' '}
                  <span className="font-black text-slate-900">
                    {formatMXN(contractPreviewData.totals.totalAmount)}
                  </span>
                </p>
                <p>
                  <strong>Pasajeros ({contractPreviewData.totals.totalSeats}):</strong>{' '}
                  {contractPreviewData.passengers.join(', ')}
                </p>
              </div>

              {/* Cláusulas */}
              <div className="space-y-4">
                <h4 className="border-b border-slate-200 pb-1 text-sm font-black text-slate-900">
                  POLÍTICAS Y CONDICIONES
                </h4>
                {contractPreviewData.clauses.map((cl) => (
                  <div key={cl.roman} className="space-y-1.5">
                    <p className="font-extrabold text-slate-900">
                      {cl.roman}. {cl.title}
                    </p>
                    {cl.paragraphs.map((pText, pIdx) => (
                      <p key={pIdx}>{pText}</p>
                    ))}
                  </div>
                ))}
              </div>

              {/* Carta Responsiva */}
              <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <h4 className="text-sm font-black text-slate-900">
                  CARTA RESPONSIVA Y NORMAS DE CONDUCTA DEL VIAJERO
                </h4>
                {contractPreviewData.responsivaParagraphs.map((rp, idx) => (
                  <p key={idx}>
                    <strong>{idx + 1}.</strong> {rp}
                  </p>
                ))}
              </div>
            </div>
          </div>

          {/* Aceptación y Firma electrónica */}
          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs font-bold text-slate-800">
              <input
                type="checkbox"
                checked={contractAccepted}
                onChange={(e) => {
                  setContractAccepted(e.target.checked);
                  setStepError('');
                }}
                className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600"
              />
              <span>
                He leído y acepto los términos, políticas y carta responsiva de{' '}
                <strong>{BRAND_INFO.agencyName}</strong> en mi nombre y en representación de todos los acompañantes registrados.
              </span>
            </label>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-sm font-black text-slate-900">
                  Firma electrónica del titular *
                </label>
                <button
                  type="button"
                  onClick={clearSignature}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  Limpiar firma
                </button>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Firma con tu dedo (en celular) o mouse dentro del recuadro. Aparecerá en tu Contrato PDF oficial.
              </p>
              <canvas
                ref={signatureCanvasRef}
                width={640}
                height={180}
                onMouseDown={startDrawing}
                onMouseMove={drawSignature}
                onMouseUp={stopDrawing}
                onMouseLeave={stopDrawing}
                onTouchStart={startDrawing}
                onTouchMove={drawSignature}
                onTouchEnd={stopDrawing}
                className="mt-2 h-44 w-full touch-none rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50"
              />
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* PASO 6: PAGO, DATOS BANORTE Y COMPROBANTE                            */}
      {/* ==================================================================== */}
      {step === 6 && selectedTour && (
        <form
          id="tt-final-booking-form"
          key="step-6"
          onSubmit={(e) => e.preventDefault()}
          className="tt-step-enter space-y-5"
        >
          {/* Desglose final */}
          <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-slate-900">Resumen final de pago</h3>
                <p className="text-[11px] font-semibold text-slate-500">
                  Método seleccionado: {pricing.paymentMethodLabel}
                </p>
              </div>
              {pricing.totalAllSavings > 0 && (
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                  🎉 ¡Ahorras {formatMXN(pricing.totalAllSavings)}!
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-2 text-xs">
              <span className="px-2 font-bold text-slate-600">Cambiar método:</span>
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`rounded-xl px-3 py-1.5 font-extrabold transition ${
                  paymentMethod === 'cash'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-white text-slate-700 border border-slate-200'
                }`}
                style={{ cursor: 'pointer' }}
              >
                Efectivo / Transf.{pricing.hasCashDiscountOption ? ' (Descuento)' : ''}
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('card')}
                className={`rounded-xl px-3 py-1.5 font-extrabold transition ${
                  paymentMethod === 'card'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-white text-slate-700 border border-slate-200'
                }`}
                style={{ cursor: 'pointer' }}
              >
                Tarjeta{pricing.offers3Msi ? ' (3 MSI)' : ''}
              </button>
            </div>

            <div className="space-y-2 text-sm text-slate-700">
              {selectedTourHasMultiplePackages ? (
                pricing.activeLines.map((line) => (
                  <div key={line.package_id} className="space-y-1 border-b border-slate-100 pb-2">
                    <p className="text-xs font-extrabold uppercase text-slate-500">
                      {line.package_name}
                    </p>
                    {line.adults > 0 && (
                      <div className="flex items-baseline justify-between gap-2">
                        <span>
                          Adultos ({line.adults} ×{' '}
                          {line.has_adult_discount ? (
                            <>
                              <span className="mr-1 text-slate-400 line-through">
                                {formatMXN(line.regular_adult_unit_price)}
                              </span>
                              <strong className="text-emerald-700">
                                {formatMXN(line.effective_adult_unit_price)}
                              </strong>
                            </>
                          ) : (
                            formatMXN(line.adult_unit_price)
                          )}
                          )
                        </span>
                        <span className="shrink-0 font-bold">
                          {formatMXN(line.adults * line.effective_adult_unit_price)}
                        </span>
                      </div>
                    )}
                    {line.children > 0 && (
                      <div className="flex items-baseline justify-between gap-2">
                        <span>
                          Niños (10 años o menos) ({line.children} ×{' '}
                          {line.has_child_discount ? (
                            <>
                              <span className="mr-1 text-slate-400 line-through">
                                {formatMXN(line.regular_child_unit_price)}
                              </span>
                              <strong className="text-emerald-700">
                                {formatMXN(line.effective_child_unit_price)}
                              </strong>
                            </>
                          ) : (
                            formatMXN(line.child_unit_price)
                          )}
                          )
                        </span>
                        <span className="shrink-0 font-bold">
                          {formatMXN(line.children * line.effective_child_unit_price)}
                        </span>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <>
                  <div className="flex items-baseline justify-between gap-2">
                    <span>
                      Adultos ({pricing.adults} ×{' '}
                      {pricing.lines[0]?.has_adult_discount ? (
                        <>
                          <span className="mr-1 text-slate-400 line-through">
                            {formatMXN(pricing.lines[0].regular_adult_unit_price)}
                          </span>
                          <strong className="text-emerald-700">
                            {formatMXN(pricing.lines[0].effective_adult_unit_price)}
                          </strong>
                        </>
                      ) : (
                        formatMXN(pricing.adultUnitPrice)
                      )}
                      )
                    </span>
                    <span className="shrink-0 font-bold">
                      {formatMXN(
                        pricing.adults *
                          (pricing.lines[0]?.effective_adult_unit_price ?? pricing.adultUnitPrice)
                      )}
                    </span>
                  </div>
                  {pricing.children > 0 && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span>
                        Niños (10 años o menos) ({pricing.children} ×{' '}
                        {pricing.lines[0]?.has_child_discount ? (
                          <>
                            <span className="mr-1 text-slate-400 line-through">
                              {formatMXN(pricing.lines[0].regular_child_unit_price)}
                            </span>
                            <strong className="text-emerald-700">
                              {formatMXN(pricing.lines[0].effective_child_unit_price)}
                            </strong>
                          </>
                        ) : (
                          formatMXN(pricing.childUnitPrice)
                        )}
                        )
                      </span>
                      <span className="shrink-0 font-bold">
                        {formatMXN(
                          pricing.children *
                            (pricing.lines[0]?.effective_child_unit_price ?? pricing.childUnitPrice)
                        )}
                      </span>
                    </div>
                  )}
                </>
              )}

              {hasActiveLodging && pricing.extraLodgingAmount > 0 && (
                <div className="flex justify-between font-bold text-amber-800">
                  <span>Hospedaje adicional ({pricing.extraLodgingLabel})</span>
                  <span>+{formatMXN(pricing.extraLodgingAmount)}</span>
                </div>
              )}

              {pricing.cashDiscountTotal > 0 && (
                <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-extrabold text-emerald-800">
                  <span>Descuento pago en Efectivo / Transferencia</span>
                  <span className="text-base">−{formatMXN(pricing.cashDiscountTotal)}</span>
                </div>
              )}

              {pricing.promoCodeSavings > 0 && (
                <div className="flex items-center justify-between rounded-2xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-sm font-extrabold text-blue-900">
                  <span>Descuento por código ({appliedPromoCode})</span>
                  <span className="text-base">−{formatMXN(pricing.promoCodeSavings)}</span>
                </div>
              )}

              <div className="flex items-end justify-between border-t border-slate-200 pt-3">
                <span className="text-base font-black text-slate-900">
                  {pricing.totalAllSavings > 0 ? 'Total con descuento' : 'Total del viaje'} ({pricing.totalSeats}{' '}
                  asiento{pricing.totalSeats === 1 ? '' : 's'})
                </span>
                <div className="text-right">
                  {pricing.totalAllSavings > 0 && (
                    <span className="block text-xs font-bold text-slate-400 line-through">
                      {formatMXN(pricing.totalBeforeDiscounts)}
                    </span>
                  )}
                  <span
                    className={`text-xl font-black ${
                      pricing.totalAllSavings > 0 ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {formatMXN(pricing.totalAmount)}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-amber-500 px-4 py-3 text-sm font-black text-slate-950">
                <span>Anticipo mínimo para apartar:</span>
                <span className="text-base">{formatMXN(pricing.minDepositTotal)}</span>
              </div>
            </div>
          </div>

          {/* Código de viajero en paso de pago (solo si no se ingresó antes o se acaba de aplicar aquí) */}
          {(!appliedPromoCode || promoAppliedAtPaymentStep) && (
            <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  ¿Olvidaste ingresar tu código de viajero? (opcional)
                </h3>
                <p className="text-xs text-slate-500">
                  Aún puedes aplicarlo aquí antes de realizar tu pago; tu total y tu contrato se actualizarán automáticamente.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyPromoCode(true);
                    }
                  }}
                  placeholder="Ej. CLIENTE"
                  className="min-w-[180px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 font-mono text-sm font-bold uppercase focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleApplyPromoCode(true)}
                  className="rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800"
                  style={{ cursor: 'pointer' }}
                >
                  Aplicar código
                </button>
                {appliedPromoCode && (
                  <button
                    type="button"
                    onClick={handleRemovePromoCode}
                    className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Quitar
                  </button>
                )}
              </div>
              {promoFeedback && (
                <p
                  className={`rounded-xl px-3 py-2 text-xs font-bold ${
                    promoFeedback.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {promoFeedback.text}
                </p>
              )}
              {appliedPromoCode && promoAppliedAtPaymentStep && (
                <div className="rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-extrabold text-emerald-900">
                  ✓ El nuevo total ({formatMXN(pricing.totalAmount)}) ya ha sido actualizado automáticamente en tu contrato final.
                </div>
              )}
            </div>
          )}

          {/* Si eligió Tarjeta: Pago directo en línea con Clip (solo tarjeta, máx. 3 MSI) */}
          {paymentMethod === 'card' && !cardManualMode ? (
            <div className="space-y-4 rounded-3xl border-2 border-blue-200 bg-gradient-to-br from-blue-50 via-white to-indigo-50 p-5 shadow-sm sm:p-6">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-block rounded-full bg-blue-600 px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                    💳 Pago seguro en línea · Clip
                  </span>
                  {pricing.offers3Msi ? (
                    <span className="inline-block rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                      Hasta 3 MSI (desde $300 MXN)
                    </span>
                  ) : (
                    <span className="inline-block rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-extrabold text-slate-700">
                      1 exhibición (sin MSI)
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-base font-black text-slate-900">
                  Elige cuánto deseas pagar ahora con tu tarjeta
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Aceptamos tarjetas de <strong>débito y crédito (Visa, Mastercard y Amex)</strong>. Puedes apartar con el anticipo mínimo (
                  <strong>{formatMXN(pricing.minDepositTotal)}</strong>) o liquidar el total (
                  <strong>{formatMXN(pricing.totalAmount)}</strong>); el total de tu reservación se mantiene en tarifa con tarjeta.
                </p>
              </div>

              <div className="rounded-2xl border border-blue-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-extrabold text-slate-700">
                    Monto a pagar ahora con tarjeta ($) *
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {pricing.minDepositTotal > 0 && pricing.minDepositTotal < pricing.totalAmount && (
                      <button
                        type="button"
                        onClick={() => {
                          setReportedDeposit(String(pricing.minDepositTotal));
                          setStepError('');
                        }}
                        className="rounded-lg bg-amber-100 px-2.5 py-1 text-[11px] font-extrabold text-amber-900 hover:bg-amber-200"
                        style={{ cursor: 'pointer' }}
                      >
                        Anticipo ({formatMXN(pricing.minDepositTotal)})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setReportedDeposit(String(pricing.totalAmount));
                        setStepError('');
                      }}
                      className="rounded-lg bg-emerald-100 px-2.5 py-1 text-[11px] font-extrabold text-emerald-900 hover:bg-emerald-200"
                      style={{ cursor: 'pointer' }}
                    >
                      Total 100% ({formatMXN(pricing.totalAmount)})
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min={pricing.minDepositTotal > 0 ? Math.min(pricing.minDepositTotal, pricing.totalAmount) : 1}
                  max={pricing.totalAmount > 0 ? pricing.totalAmount : undefined}
                  required
                  value={reportedDeposit}
                  onChange={(e) => {
                    setReportedDeposit(e.target.value);
                    setStepError('');
                  }}
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-lg font-black text-slate-900"
                />
                {pricing.offers3Msi && (
                  <p className="text-[11px] font-semibold text-indigo-800">
                    {(Number(reportedDeposit) || 0) >= 300
                      ? '✓ Este monto es elegible para pagar de contado o diferir hasta a 3 Meses Sin Intereses (según banco participante).'
                      : 'Para diferir a 3 Meses Sin Intereses en Clip el monto mínimo del cargo es de $300.00 MXN.'}
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-blue-200 bg-white/90 px-4 py-3 text-xs text-slate-700 space-y-1">
                <p>
                  <strong>✓ Confirmación automática:</strong> Al tocar el botón de abajo te llevaremos a la pantalla segura de <strong>Clip</strong>. Cuando completes tu pago regresarás automáticamente a tu reservación con tu saldo acreditado y tu Pase de Abordar listo.
                </p>
              </div>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setCardManualMode(true);
                    setStepError('');
                  }}
                  className="text-[11px] font-bold text-slate-500 underline hover:text-slate-800"
                  style={{ cursor: 'pointer' }}
                >
                  ¿Ya pagaste con tarjeta en terminal o por link de WhatsApp? Subir comprobante manualmente
                </button>
              </div>
            </div>
          ) : paymentMethod === 'card' && cardManualMode ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950">
              <span>
                <strong>Comprobante manual con tarjeta:</strong> adjunta abajo la foto o captura de tu pago ya realizado.
              </span>
              <button
                type="button"
                onClick={() => {
                  setCardManualMode(false);
                  setStepError('');
                }}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-blue-700"
                style={{ cursor: 'pointer' }}
              >
                ← Volver a pagar en línea con Clip
              </button>
            </div>
          ) : activeBankAccount && (
            <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div>
                <span className="inline-block rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-extrabold text-red-800">
                  {activeBankAccount.bank}
                </span>
                <h3 className="mt-1 text-base font-black text-slate-900">
                  Datos para transferencia o depósito
                </h3>
                <p className="text-xs text-slate-500">
                  Toca cualquier botón para copiar el dato directo a tu app bancaria.
                </p>
              </div>

              <div className="space-y-2.5">
                {[
                  { key: 'holder', label: 'Titular', val: activeBankAccount.holder, btn: 'Copiar nombre', done: '✓ Copiado', mono: false },
                  { key: 'card', label: 'Tarjeta', val: activeBankAccount.cardNumber, btn: 'Copiar tarjeta', done: '✓ Copiada', mono: true },
                  { key: 'clabe', label: 'CLABE Interbancaria', val: activeBankAccount.clabe, btn: 'Copiar CLABE', done: '✓ Copiada', mono: true },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <span className="text-[10px] font-extrabold uppercase text-slate-400">
                        {item.label}
                      </span>
                      <p className={`${item.mono ? 'font-mono text-base' : 'text-sm'} font-black text-slate-900`}>
                        {item.val}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyValue(item.val, item.key)}
                      className="rounded-xl border px-3.5 py-2 text-xs font-extrabold transition"
                      style={{
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        backgroundColor: copiedField === item.key ? '#059669' : '#ffffff',
                        borderColor: copiedField === item.key ? '#059669' : '#cbd5e1',
                        color: copiedField === item.key ? '#ffffff' : '#0f172a',
                      }}
                    >
                      {copiedField === item.key ? item.done : item.btn}
                    </button>
                  </div>
                ))}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                <span className="font-extrabold text-slate-900">Depósito en cajero BANORTE:</span>{' '}
                <span className="font-mono font-bold">
                  Cuenta No. {activeBankAccount.accountNumber}
                </span>
              </div>
            </div>
          )}

          {/* Carga de comprobante y monto (visible en Efectivo/Transferencia o si eligió modo manual de tarjeta) */}
          {(paymentMethod !== 'card' || cardManualMode) && (
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h3 className="text-base font-black text-slate-900">
                Adjunta tu comprobante de pago *
              </h3>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-extrabold text-slate-700">
                    Foto, captura o PDF del comprobante *
                  </label>
                  <input
                    type="file"
                    required
                    accept="image/*,application/pdf"
                    onChange={(e) => {
                      setReceiptFile(e.target.files?.[0] || null);
                      setStepError('');
                    }}
                    className="mt-1.5 w-full rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs"
                  />
                </div>
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="block text-xs font-extrabold text-slate-700">
                      Monto del comprobante ($)
                    </label>
                    <div className="flex gap-1">
                      {pricing.minDepositTotal > 0 && pricing.minDepositTotal < pricing.totalAmount && (
                        <button
                          type="button"
                          onClick={() => setReportedDeposit(String(pricing.minDepositTotal))}
                          className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900"
                        >
                          Anticipo
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setReportedDeposit(String(pricing.totalAmount))}
                        className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900"
                      >
                        Total 100%
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={reportedDeposit}
                    onChange={(e) => setReportedDeposit(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-3 text-base font-black text-slate-900"
                  />
                </div>
              </div>
            </div>
          )}
        </form>
      )}

      {/* Mensaje de error de validación del paso actual */}
      {stepError && (
        <div className="tt-step-enter rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">
          {stepError}
        </div>
      )}

      {/* Barra inferior fija de navegación (Total visible solo en Paso 3; nombre del siguiente paso en cada botón) */}
      {step >= 2 && selectedTour && (() => {
        const nextBtnLabels = {
          2: 'Continuar con lugares →',
          3: 'Continuar con datos de viajeros →',
          4: 'Continuar a contrato y firma →',
          5: 'Aceptar firma y pasar a pago →',
        };
        const showLiveTotal = step === 3;
        return (
          <div className="sticky bottom-3 z-20 rounded-3xl border border-slate-200 bg-white/95 p-4 shadow-xl backdrop-blur-md">
            <div
              className={`flex flex-wrap items-center gap-3 ${
                showLiveTotal ? 'justify-between' : 'justify-end'
              }`}
            >
              {showLiveTotal && (
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      {totalPaidSeats > 0
                        ? `${pricing.totalAllSavings > 0 ? 'Total con descuento' : 'Total'} · ${totalPaidSeats} lugar${totalPaidSeats === 1 ? '' : 'es'}`
                        : 'Total'}
                    </p>
                    {pricing.totalAllSavings > 0 && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                        −{formatMXN(pricing.totalAllSavings)}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2">
                    {pricing.totalAllSavings > 0 && (
                      <span className="text-sm font-bold text-slate-400 line-through">
                        {formatMXN(pricing.totalBeforeDiscounts)}
                      </span>
                    )}
                    <span
                      className={`text-xl font-black ${
                        pricing.totalAllSavings > 0 ? 'text-emerald-700' : 'text-slate-900'
                      }`}
                    >
                      {formatMXN(pricing.totalAmount)}
                    </span>
                    {pricing.minDepositTotal > 0 && (
                      <span className="text-xs font-bold text-amber-700">
                        (Aparta con {formatMXN(pricing.minDepositTotal)})
                      </span>
                    )}
                  </div>
                </div>
              )}

              {step < 6 ? (
                <button
                  key="tt-btn-next-step"
                  type="button"
                  onClick={handleNextStep}
                  className={`rounded-2xl bg-blue-600 px-7 py-3.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-blue-700 ${
                    showLiveTotal ? 'w-full sm:w-auto' : 'w-full'
                  }`}
                  style={{ cursor: 'pointer' }}
                >
                  {nextBtnLabels[step] || 'Continuar →'}
                </button>
              ) : (
                <button
                  key="tt-btn-final-action"
                  type="button"
                  onClick={handleSubmitReservation}
                  disabled={submitting}
                  className={`w-full rounded-2xl px-7 py-3.5 text-sm font-extrabold text-white shadow-sm transition disabled:opacity-60 ${
                    paymentMethod === 'card' && !cardManualMode
                      ? 'bg-blue-600 hover:bg-blue-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                  style={{ cursor: 'pointer' }}
                >
                  {submitting
                    ? paymentMethod === 'card' && !cardManualMode
                      ? 'Conectando con pago seguro Clip...'
                      : 'Registrando y generando boleto...'
                    : paymentMethod === 'card' && !cardManualMode
                    ? `💳 Pagar ${formatMXN(Number(reportedDeposit) || pricing.minDepositTotal || pricing.totalAmount)} con tarjeta (Clip) →`
                    : 'Confirmar reservación y generar boleto ✓'}
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
