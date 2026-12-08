import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, BRAND_INFO, getBankAccountById } from '../lib/supabase';
import {
  calculateMultiPackagePricing,
  formatMXN,
  normalizeTourPackages,
  getTourDisplayPrices,
  tourHasLodging,
  getDateCapacityInfo,
  getSingleAdultLodgingPolicy,
  buildDefaultRoomArrangement,
  validateRoomArrangement,
  getRoomTypeLabel,
  formatRoomArrangementSummary,
  formatPackageSelectionsSummary,
  validatePromoCode,
  formatPromoBenefitLabel,
} from '../lib/pricing';
import {
  generateBoardingPassDataUrl,
  buildWhatsAppConfirmationUrl,
  buildEmailConfirmationUrl,
} from '../lib/ticketGenerator';

function normalizeCurp(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 18);
}

function generateFolio() {
  const now = new Date();
  const y = now.getFullYear();
  const rnd = Math.floor(100000 + Math.random() * 900000);
  return `TT-${y}-${rnd}`;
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
  onOpenCheckPortal,
}) {
  const topConfirmationRef = useRef(null);
  const signatureCanvasRef = useRef(null);
  const bookingFormRef = useRef(null);
  const magicLinkHandledRef = useRef(false);

  const [selectedTourId, setSelectedTourId] = useState('');
  const [selectedDateId, setSelectedDateId] = useState('');
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState('');
  const [appliedPromoObj, setAppliedPromoObj] = useState(null);
  const [promoFeedback, setPromoFeedback] = useState(null);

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

  // Conteo de lugares por paquete: { [pkgId]: { adults, children } }
  const [packageCounts, setPackageCounts] = useState({});
  const [hasChildSeats, setHasChildSeats] = useState('no');
  const [hasLapInfants, setHasLapInfants] = useState('no');
  const [lapInfants, setLapInfants] = useState(0);

  // Acomodo de habitaciones (cuando el tour incluye hospedaje)
  const [roomArrangement, setRoomArrangement] = useState([]);
  const [singleAdultRoomMode, setSingleAdultRoomMode] = useState('shared'); // 'shared' | 'private'

  const [holderName, setHolderName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [curp, setCurp] = useState('');
  const [attendeeNames, setAttendeeNames] = useState(['']);

  const [receiptFile, setReceiptFile] = useState(null);
  const [reportedDeposit, setReportedDeposit] = useState('');
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirmedBooking, setConfirmedBooking] = useState(null);
  const [boardingPassUrl, setBoardingPassUrl] = useState('');
  const [copiedBankField, setCopiedBankField] = useState('');

  const activeBankAccount = useMemo(
    () => getBankAccountById(activeBankAccountId),
    [activeBankAccountId]
  );

  const handleCopyBankField = async (value, fieldKey) => {
    try {
      await navigator.clipboard.writeText(String(value || ''));
      setCopiedBankField(fieldKey);
      window.setTimeout(() => {
        setCopiedBankField((prev) => (prev === fieldKey ? '' : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const activeTours = useMemo(
    () => tours.filter((t) => t.is_active !== false),
    [tours]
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
      }));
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

  // Cálculo unificado de precios (1 o varios paquetes + descuento de hospedaje para niños)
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

  // Total de personas globales y solo las que eligieron paquetes con hospedaje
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
  const totalPeopleForRooms = peopleTotals.lodgingTotalPeople; // solo viajeros en paquetes con hospedaje (+ niños en piernas)
  const singleAdultPolicy = useMemo(
    () =>
      getSingleAdultLodgingPolicy({
        hasLodging: hasActiveLodging,
        adults: peopleTotals.lodgingAdults,
        totalPeople: totalPeopleForRooms,
      }),
    [hasActiveLodging, peopleTotals.lodgingAdults, totalPeopleForRooms]
  );

  useEffect(() => {
    setAttendeeNames((prev) => {
      const next = [...prev];
      if (next.length < totalPaidSeats) {
        while (next.length < totalPaidSeats) next.push('');
      } else if (next.length > totalPaidSeats) {
        next.length = totalPaidSeats;
      }
      return next;
    });
  }, [totalPaidSeats]);

  // Recalcular acomodo sugerido de habitaciones cuando cambia el total de viajeros con hospedaje
  useEffect(() => {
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
  }, [hasActiveLodging, singleAdultPolicy, totalPeopleForRooms, peopleTotals.lodgingAdults]);

  // Al salir del modo 1 adulto + 1 menor, reiniciar preferencia a compartida
  useEffect(() => {
    if (singleAdultPolicy !== 'shared_or_private') {
      setSingleAdultRoomMode('shared');
    }
  }, [singleAdultPolicy]);

  const roomValidation = useMemo(() => {
    if (!hasActiveLodging) {
      return { valid: true, assignedPeople: 0, minRooms: 0, maxRooms: 0, error: '' };
    }
    return validateRoomArrangement(roomArrangement, totalPeopleForRooms, peopleTotals.lodgingAdults);
  }, [hasActiveLodging, roomArrangement, totalPeopleForRooms, peopleTotals.lodgingAdults]);

  const effectiveRoomsCount = useMemo(() => {
    if (!hasActiveLodging) return 0;
    if (singleAdultPolicy) return 1;
    if (totalPeopleForRooms < 2) return 0;
    if (roomArrangement.length > 0) return roomArrangement.length;
    return Math.ceil(totalPeopleForRooms / 4);
  }, [hasActiveLodging, singleAdultPolicy, totalPeopleForRooms, roomArrangement.length]);

  // Validar estado del código detectado por enlace mágico para mostrar banner de bienvenida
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
      effectiveRoomsCount,
      singleAdultRoomMode,
    ]
  );

  // Etiquetas de cada asistente para que el cliente escriba el nombre exacto por paquete
  const attendeeSlots = useMemo(() => {
    const slots = [];
    pricing.activeLines.forEach((line) => {
      for (let i = 0; i < line.adults; i += 1) {
        slots.push({
          label: selectedTourHasMultiplePackages
            ? `${line.package_name} · Adulto ${i + 1}`
            : `Adulto ${i + 1}`,
          packageName: line.package_name,
        });
      }
      for (let i = 0; i < line.children; i += 1) {
        slots.push({
          label: selectedTourHasMultiplePackages
            ? `${line.package_name} · Niño ${i + 1}`
            : `Niño con asiento ${i + 1}`,
          packageName: line.package_name,
        });
      }
    });
    return slots;
  }, [pricing.activeLines, selectedTourHasMultiplePackages]);

  useEffect(() => {
    if (pricing.minDepositTotal > 0) {
      setReportedDeposit(String(pricing.minDepositTotal));
    } else if (pricing.totalAmount > 0) {
      setReportedDeposit(String(pricing.totalAmount));
    } else {
      setReportedDeposit('');
    }
  }, [pricing.minDepositTotal, pricing.totalAmount, selectedTourId]);

  useEffect(() => {
    if (confirmedBooking && topConfirmationRef.current) {
      topConfirmationRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [confirmedBooking]);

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

  const handleSelectTour = (tour, autoCodeOverride = null) => {
    const pkgs = normalizeTourPackages(tour);
    const firstPkgHasLodging = tourHasLodging(tour) && pkgs[0]?.includes_lodging !== false;
    const initialAdults = firstPkgHasLodging ? 2 : 1;
    const initialCounts = {};
    pkgs.forEach((p, idx) => {
      initialCounts[p.id] = { adults: idx === 0 ? initialAdults : 0, children: 0 };
    });

    setConfirmedBooking(null);
    setBoardingPassUrl('');
    setFormError('');
    setSelectedTourId(tour.id);
    setSelectedDateId('');
    setPackageCounts(initialCounts);
    setHasChildSeats('no');
    setHasLapInfants('no');
    setLapInfants(0);
    setSingleAdultRoomMode('shared');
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

    window.setTimeout(() => {
      bookingFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  // Si el enlace mágico incluye un viaje específico (o el código está amarrado a un solo tour), abrirlo automáticamente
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
        handleSelectTour(targetTour, urlPromoInfo.code);
        return;
      }
    }

    if (urlPromoInfo.code) {
      magicLinkHandledRef.current = true;
      setPromoInput(urlPromoInfo.code);
    }
  }, [urlPromoInfo, activeTours, magicLinkValidation]);

  // Revalidar automáticamente si el cliente sube la cantidad de asientos por encima del límite del código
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
    }
  }, [totalPaidSeats, selectedTour, promoCodes, reservations]);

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

  const handleRoomOccupancyChange = (roomIdx, nextOccupancy) => {
    const clamped = Math.min(4, Math.max(2, Number(nextOccupancy) || 2));
    setRoomArrangement((prev) =>
      prev.map((room, idx) =>
        idx === roomIdx ? { ...room, occupancy: clamped } : room
      )
    );
  };

  const handleRoomNoteChange = (roomIdx, noteText) => {
    setRoomArrangement((prev) =>
      prev.map((room, idx) =>
        idx === roomIdx ? { ...room, notes: noteText } : room
      )
    );
  };

  const handleAddRoom = () => {
    if (totalPeopleForRooms < 2) return;
    const maxRooms = Math.floor(totalPeopleForRooms / 2);
    setRoomArrangement((prev) => {
      if (prev.length >= maxRooms) return prev;
      const nextCount = prev.length + 1;
      const base = Math.floor(totalPeopleForRooms / nextCount);
      const rem = totalPeopleForRooms % nextCount;
      return Array.from({ length: nextCount }, (_, i) => ({
        room_number: i + 1,
        occupancy: base + (i < rem ? 1 : 0),
        notes: prev[i]?.notes || '',
      }));
    });
  };

  const handleRemoveRoom = (roomIdx) => {
    const minRooms = Math.ceil(totalPeopleForRooms / 4);
    setRoomArrangement((prev) => {
      if (prev.length <= minRooms) return prev;
      const nextCount = prev.length - 1;
      const base = Math.floor(totalPeopleForRooms / nextCount);
      const rem = totalPeopleForRooms % nextCount;
      const filteredNotes = prev.filter((_, idx) => idx !== roomIdx).map((r) => r.notes || '');
      return Array.from({ length: nextCount }, (_, i) => ({
        room_number: i + 1,
        occupancy: base + (i < rem ? 1 : 0),
        notes: filteredNotes[i] || '',
      }));
    });
  };

  const handleApplyPromoCode = () => {
    applyPromoCodeValue(promoInput, selectedTour, totalPaidSeats);
  };

  const handleRemovePromoCode = () => {
    setAppliedPromoCode('');
    setAppliedPromoObj(null);
    setPromoInput('');
    setPromoFeedback(null);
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
    ctx.strokeStyle = BRAND_INFO.colors.black;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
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
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
    setSignatureDataUrl('');
  };

  const handleAttendeeNameChange = (index, value) => {
    setAttendeeNames((prev) => {
      const copy = [...prev];
      copy[index] = value;
      return copy;
    });
  };

  const handleSubmitReservation = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!selectedTour) {
      setFormError('Selecciona un viaje primero.');
      return;
    }

    if (availableDatesForTour.length > 0 && !activeDateObj) {
      setFormError('Debes seleccionar la fecha del viaje que deseas reservar.');
      return;
    }

    const effectiveDepartureDate =
      activeDateObj?.departure_date || selectedTour.departure_date || null;

    if (!effectiveDepartureDate) {
      setFormError('No hay fecha de salida disponible para este viaje.');
      return;
    }

    if (totalPaidSeats < 1) {
      setFormError('Debes seleccionar al menos 1 asiento (adulto o niño con asiento).');
      return;
    }

    // Validar cupo disponible en la fecha seleccionada
    if (activeDateObj?.capacity?.hasLimit) {
      if (activeDateObj.capacity.isSoldOut) {
        setFormError('Esta fecha ya se encuentra agotada. Selecciona otra fecha disponible.');
        return;
      }
      if (totalPaidSeats > activeDateObj.capacity.availableSeats) {
        setFormError(
          `Solo quedan ${activeDateObj.capacity.availableSeats} asiento(s) disponible(s) para la fecha ${effectiveDepartureDate}.`
        );
        return;
      }
    }

    // Validar acomodo de habitaciones si la selección incluye paquetes con hospedaje
    if (hasActiveLodging && !roomValidation.valid) {
      setFormError(roomValidation.error || 'Revisa el acomodo de habitaciones antes de continuar.');
      return;
    }

    if (!holderName.trim()) {
      setFormError('Escribe el nombre completo del titular.');
      return;
    }

    const cleanCurp = normalizeCurp(curp);
    if (cleanCurp.length !== 18) {
      setFormError('La CURP debe tener exactamente 18 dígitos/caracteres.');
      return;
    }

    const missingAttendee = attendeeNames.some((n) => !String(n || '').trim());
    if (missingAttendee) {
      setFormError('Escribe el nombre completo de cada persona que ocupará asiento.');
      return;
    }

    if (!phone.trim() || !email.trim() || !emergencyContact.trim()) {
      setFormError('Completa teléfono, correo electrónico y contacto de emergencia.');
      return;
    }

    if (!receiptFile) {
      setFormError('Adjunta tu comprobante de pago o anticipo.');
      return;
    }

    if (!hasSignature) {
      setFormError('Realiza tu firma electrónica en el recuadro antes de confirmar.');
      return;
    }

    setSubmitting(true);

    try {
      // Verificación en vivo de cupo por si otro cliente reservó hace segundos
      if (activeDateObj && Number(activeDateObj.total_seats) > 0) {
        const { data: liveRows } = await supabase
          .from('reservations')
          .select('id, tour_id, tour_date_id, selected_departure_date, seats, adult_seats, child_seats, status')
          .eq('tour_id', selectedTour.id);

        const liveCapacity = getDateCapacityInfo(activeDateObj, liveRows || []);
        if (liveCapacity.hasLimit && totalPaidSeats > liveCapacity.availableSeats) {
          setFormError(
            `El cupo se actualizó: solo quedan ${liveCapacity.availableSeats} asiento(s) disponible(s) para esta fecha.`
          );
          setSubmitting(false);
          return;
        }
      }

      // Verificación en vivo de límite/vigencia del código de viajero si se aplicó uno
      if (appliedPromoCode) {
        const [{ data: livePromoRows }, { data: liveResForPromo }] = await Promise.all([
          supabase.from('promo_codes').select('*'),
          supabase.from('reservations').select('id, promo_code_used, seats, adult_seats, child_seats, status'),
        ]);
        const livePromoCheck = validatePromoCode({
          codeInput: appliedPromoCode,
          promoCodes: Array.isArray(livePromoRows) && livePromoRows.length > 0 ? livePromoRows : promoCodes,
          tour: selectedTour,
          tours: activeTours,
          reservations: Array.isArray(liveResForPromo) ? liveResForPromo : reservations,
          requestedSeats: totalPaidSeats,
        });
        if (!livePromoCheck.valid) {
          setAppliedPromoCode('');
          setAppliedPromoObj(null);
          setPromoFeedback({ type: 'error', text: livePromoCheck.reason });
          setFormError(livePromoCheck.reason || 'El código de viajero ya no está disponible.');
          setSubmitting(false);
          return;
        }
      }

      // Verificar CURP duplicada en el mismo tour y fecha
      const { data: existingCurpRows, error: curpCheckError } = await supabase
        .from('reservations')
        .select('id, folio')
        .eq('tour_id', selectedTour.id)
        .eq('selected_departure_date', effectiveDepartureDate)
        .ilike('curp', cleanCurp);

      if (curpCheckError) throw curpCheckError;
      if (existingCurpRows && existingCurpRows.length > 0) {
        setFormError(
          `Esta CURP ya cuenta con una reservación registrada para este viaje y fecha (Folio: ${existingCurpRows[0].folio}).`
        );
        setSubmitting(false);
        return;
      }

      const folio = generateFolio();
      const safeFileName = `${folio}_${Date.now()}_${receiptFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const storagePath = `reservas/${safeFileName}`;

      const { error: uploadError } = await supabase.storage
        .from(BRAND_INFO.bucketName)
        .upload(storagePath, receiptFile, { upsert: false });

      if (uploadError) throw uploadError;

      const { data: publicUrlData } = supabase.storage
        .from(BRAND_INFO.bucketName)
        .getPublicUrl(storagePath);

      const receiptUrl = publicUrlData?.publicUrl || '';
      const reportedAmountNum = Math.max(0, Number(reportedDeposit) || 0);

      // Si hay varios paquetes, anexar la etiqueta del paquete al nombre para claridad en lista
      const formattedAttendeeNames = attendeeNames.map((n, idx) => {
        const cleanName = String(n || '').trim();
        if (selectedTourHasMultiplePackages && attendeeSlots[idx]?.packageName) {
          return `${cleanName} (${attendeeSlots[idx].packageName})`;
        }
        return cleanName;
      });

      const packageSelectionsPayload = pricing.activeLines.map((line) => ({
        package_id: line.package_id,
        package_name: line.package_name,
        includes_lodging: Boolean(line.includes_lodging),
        adults: line.adults,
        children: line.children,
        seats: line.seats,
        adult_unit_price: line.adult_unit_price,
        child_unit_price: line.child_unit_price,
        min_deposit_per_seat: line.min_deposit_per_seat,
        subtotal: line.subtotal,
      }));

      let roomArrangementPayload = [];
      let roomSummaryText = '';

      if (hasActiveLodging) {
        if (singleAdultPolicy === 'solo_shared_only') {
          roomArrangementPayload = [
            {
              room_number: 1,
              occupancy: 1,
              mode: 'shared',
              notes: 'Habitación compartida (mismo género, camas separadas)',
            },
          ];
          roomSummaryText =
            '1 adulto solo · Habitación compartida (mismo género, camas separadas)';
        } else if (singleAdultPolicy === 'shared_or_private') {
          const minorsDesc = [
            pricing.lodgingChildren > 0 ? `${pricing.lodgingChildren} menor(es) ≤10 años` : '',
            pricing.lodgingInfants > 0 ? `${pricing.lodgingInfants} niño(s) en piernas` : '',
          ]
            .filter(Boolean)
            .join(' y ');

          if (singleAdultRoomMode === 'private') {
            roomArrangementPayload = [
              {
                room_number: 1,
                occupancy: totalPeopleForRooms,
                mode: 'private',
                notes: `Habitación privada (1 adulto + ${minorsDesc})`,
              },
            ];
            roomSummaryText = `1 habitación privada (${getRoomTypeLabel(totalPeopleForRooms)}) · 1 adulto + ${minorsDesc} · Diferencia de hospedaje: +${formatMXN(pricing.extraLodgingAmount)}`;
          } else {
            roomArrangementPayload = [
              {
                room_number: 1,
                occupancy: totalPeopleForRooms,
                mode: 'shared',
                notes: `Habitación compartida (mismo género, camas separadas) · 1 adulto + ${minorsDesc}`,
              },
            ];
            roomSummaryText = `Habitación compartida (mismo género, camas separadas) · 1 adulto + ${minorsDesc}`;
          }
        } else {
          roomArrangementPayload = roomArrangement.map((r, idx) => ({
            room_number: idx + 1,
            occupancy: Number(r.occupancy) || 2,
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

      const insertPayload = {
        folio,
        tour_id: selectedTour.id,
        tour_title: selectedTour.title,
        tour_date_id: activeDateObj?.id || null,
        selected_departure_date: effectiveDepartureDate,
        holder_name: holderName.trim(),
        curp: cleanCurp,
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
        receipt_url: receiptUrl,
        signature_url: signatureDataUrl || null,
        status: 'pendiente_confirmacion',
        package_selections: packageSelectionsPayload,
        room_arrangement: roomArrangementPayload,
        room_summary: roomSummaryText,
      };

      const { data: createdRes, error: insertError } = await supabase
        .from('reservations')
        .insert([insertPayload])
        .select()
        .single();

      if (insertError) {
        if (String(insertError.code) === '23505') {
          setFormError('Ya existe una reservación con esta CURP en este viaje y fecha.');
          setSubmitting(false);
          return;
        }
        throw insertError;
      }

      // Registrar comprobante inicial como pendiente de validación en agencia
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

      const depTime = activeDateObj?.departure_time || selectedTour.departure_time || 'Por confirmar';
      const depPlace =
        activeDateObj?.departure_place || selectedTour.departure_place || 'Tehuacán, Puebla';

      const passImgUrl = await generateBoardingPassDataUrl({
        templateUrl: ticketTemplateUrl,
        folio,
        holderName: holderName.trim(),
        tourTitle: selectedTour.title,
        departureDate: effectiveDepartureDate,
        departureTime: depTime,
        departurePlace: depPlace,
        adultSeats: pricing.adults,
        childSeats: pricing.children,
        lapInfants: pricing.infants,
      });

      setBoardingPassUrl(passImgUrl);
      setConfirmedBooking({
        ...createdRes,
        departure_time: depTime,
        departure_place: depPlace,
        pricing,
      });

      if (onReservationCreated) {
        await onReservationCreated();
      }
    } catch (err) {
      setFormError(err?.message || 'Ocurrió un error al registrar tu reservación.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForNewBooking = () => {
    setConfirmedBooking(null);
    setBoardingPassUrl('');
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
    setRoomArrangement([]);
    setHolderName('');
    setCurp('');
    setPhone('');
    setEmail('');
    setEmergencyContact('');
    setAttendeeNames(['']);
    setReceiptFile(null);
    clearSignature();
    setFormError('');
  };

  const handlePrintContract = () => {
    window.print();
  };

  // Paquete único (para tours sin paquetes múltiples)
  const singlePkg = selectedTourPackages[0] || null;
  const singlePkgCount = singlePkg
    ? packageCounts[singlePkg.id] || { adults: 0, children: 0 }
    : { adults: 0, children: 0 };

  return (
    <div className="space-y-8">
      {/* Confirmación superior al reservar */}
      {confirmedBooking && (
        <div
          ref={topConfirmationRef}
          className="rounded-2xl border-2 bg-white p-6 shadow-lg"
          style={{ borderColor: BRAND_INFO.colors.limeGreen }}
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
            <div>
              <span
                className="inline-block rounded-full px-3 py-1 text-xs font-bold text-white"
                style={{ backgroundColor: BRAND_INFO.colors.royalBlue }}
              >
                RESERVACIÓN REGISTRADA · FOLIO {confirmedBooking.folio}
              </span>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-900">
                ¡Listo, {confirmedBooking.holder_name}! Tu solicitud ya quedó registrada
              </h2>
              <p className="text-sm text-slate-600">
                Tu comprobante quedó en revisión por el equipo de {BRAND_INFO.agencyName}. Descarga tu pase de abordar y tu contrato.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleResetForNewBooking}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                Hacer otra reservación
              </button>
              {onOpenCheckPortal && (
                <button
                  type="button"
                  onClick={() => onOpenCheckPortal(confirmedBooking.folio)}
                  className="rounded-xl px-4 py-2 text-sm font-semibold text-white"
                  style={{ backgroundColor: BRAND_INFO.colors.orange }}
                >
                  Consultar reservación y abonos
                </button>
              )}
            </div>
          </div>

          <div className="mt-5 grid gap-6 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-bold text-slate-800">
                Pase de abordar para mostrar al abordar
              </p>
              {boardingPassUrl && (
                <img
                  src={boardingPassUrl}
                  alt={`Pase de abordar ${confirmedBooking.folio}`}
                  className="w-full rounded-xl border border-slate-200 shadow-sm"
                />
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {boardingPassUrl && (
                  <a
                    href={boardingPassUrl}
                    download={`Boleto-${confirmedBooking.folio}.png`}
                    className="rounded-xl px-4 py-2.5 text-sm font-bold text-white"
                    style={{ backgroundColor: BRAND_INFO.colors.royalBlue }}
                  >
                    Descargar boleto (PNG)
                  </a>
                )}
                <button
                  type="button"
                  onClick={handlePrintContract}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50"
                >
                  Descargar contrato (PDF)
                </button>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl bg-slate-50 p-4">
              <div className="space-y-2 text-sm text-slate-700">
                <p className="font-bold text-slate-900">Resumen del viaje</p>
                <p><strong>Folio:</strong> {confirmedBooking.folio}</p>
                <p><strong>Titular:</strong> {confirmedBooking.holder_name}</p>
                <p><strong>Tour:</strong> {confirmedBooking.tour_title}</p>
                <p><strong>Fecha:</strong> {confirmedBooking.selected_departure_date}</p>
                <p><strong>Hora y lugar de salida:</strong> {confirmedBooking.departure_time} · {confirmedBooking.departure_place}</p>
                <p>
                  <strong>Asientos:</strong> {confirmedBooking.seats} ({confirmedBooking.adult_seats} adulto(s), {confirmedBooking.child_seats} niño(s){confirmedBooking.lap_infants > 0 ? `, ${confirmedBooking.lap_infants} en piernas` : ''})
                </p>
                {Array.isArray(confirmedBooking.package_selections) &&
                  confirmedBooking.package_selections.length > 0 && (
                    <p>
                      <strong>Paquetes:</strong>{' '}
                      {formatPackageSelectionsSummary(confirmedBooking.package_selections)}
                    </p>
                  )}
                {confirmedBooking.room_summary && (
                  <p>
                    <strong>Habitaciones:</strong> {confirmedBooking.room_summary}
                  </p>
                )}
                <p><strong>Total del viaje:</strong> {formatMXN(confirmedBooking.total_amount)}</p>
              </div>

              <div className="mt-5 space-y-2 border-t pt-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Enviar confirmación en un clic
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={buildWhatsAppConfirmationUrl({
                      phone: confirmedBooking.phone,
                      folio: confirmedBooking.folio,
                      holderName: confirmedBooking.holder_name,
                      tourTitle: confirmedBooking.tour_title,
                      departureDate: confirmedBooking.selected_departure_date,
                      departureTime: confirmedBooking.departure_time,
                      departurePlace: confirmedBooking.departure_place,
                      totalSeats: confirmedBooking.seats,
                      totalAmount: confirmedBooking.total_amount,
                      totalPaid: confirmedBooking.total_paid || 0,
                    })}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                  >
                    Enviar por WhatsApp Web
                  </a>
                  <a
                    href={buildEmailConfirmationUrl({
                      email: confirmedBooking.email,
                      folio: confirmedBooking.folio,
                      holderName: confirmedBooking.holder_name,
                      tourTitle: confirmedBooking.tour_title,
                      departureDate: confirmedBooking.selected_departure_date,
                      departureTime: confirmedBooking.departure_time,
                      departurePlace: confirmedBooking.departure_place,
                      totalSeats: confirmedBooking.seats,
                      totalAmount: confirmedBooking.total_amount,
                      totalPaid: confirmedBooking.total_paid || 0,
                    })}
                    className="rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-900"
                  >
                    Enviar por Correo
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Aviso de enlace mágico con código de viajero detectado */}
      {urlPromoInfo.code && !confirmedBooking && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3.5 text-sm shadow-sm ${
            magicLinkValidation?.valid
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <div>
            {magicLinkValidation?.valid ? (
              <>
                <p className="font-extrabold">
                  Código de viajero <span className="font-mono">{urlPromoInfo.code}</span> listo para aplicarse automáticamente
                </p>
                <p className="text-xs text-emerald-800">
                  Beneficio: <strong>{magicLinkValidation.benefitLabel}</strong>. Solo elige tu viaje abajo y se aplicará en tu cotización sin escribir nada.
                </p>
              </>
            ) : (
              <>
                <p className="font-bold">
                  Enlace con código <span className="font-mono">{urlPromoInfo.code}</span>
                </p>
                <p className="text-xs text-amber-900">
                  {magicLinkValidation?.reason || 'Este código no se encuentra disponible actualmente.'}
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Catálogo de viajes */}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">Próximos viajes disponibles</h2>
            <p className="text-sm text-slate-600">Elige un tour y selecciona la fecha de salida.</p>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {activeTours.map((tour) => {
            const isSelected = String(tour.id) === String(selectedTourId);
            const tourDatesList = tourDates.filter(
              (d) => String(d.tour_id) === String(tour.id) && d.is_active !== false
            );
            const priceInfo = getTourDisplayPrices(tour);
            const hasLodging = tourHasLodging(tour);
            const tourIncs = Array.isArray(tour.inclusions) ? tour.inclusions : [];

            return (
              <div
                key={tour.id}
                className={`flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition ${
                  isSelected ? 'ring-2' : 'border-slate-200 hover:shadow-md'
                }`}
                style={{
                  borderColor: isSelected ? BRAND_INFO.colors.royalBlue : undefined,
                }}
              >
                <img
                  src={getTourImage(tour)}
                  alt={tour.title}
                  className="h-44 w-full object-cover"
                  style={{ objectPosition: getTourImagePosition(tour) }}
                />
                <div className="flex flex-1 flex-col p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {hasLodging && (
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                        Con hospedaje
                      </span>
                    )}
                    {priceInfo.hasMultiplePackages && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        {priceInfo.packages.length} paquetes
                      </span>
                    )}
                  </div>

                  <h3 className="mt-1.5 text-lg font-bold text-slate-900">{tour.title}</h3>
                  {tour.description && (
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">{tour.description}</p>
                  )}

                  {tourIncs.length > 0 && (
                    <p className="mt-2 line-clamp-2 text-[11px] text-slate-500">
                      <strong>Incluye:</strong> {tourIncs.slice(0, 4).join(' · ')}
                      {tourIncs.length > 4 ? ` (+${tourIncs.length - 4})` : ''}
                    </p>
                  )}

                  <div className="mt-auto pt-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <span className="text-xs text-slate-500">
                          {priceInfo.hasMultiplePackages &&
                          priceInfo.minNormalPrice !== priceInfo.maxNormalPrice
                            ? 'Desde'
                            : 'Precio normal'}
                        </span>
                        <p
                          className="text-lg font-extrabold"
                          style={{ color: BRAND_INFO.colors.royalBlue }}
                        >
                          {formatMXN(priceInfo.minNormalPrice)}
                        </p>
                      </div>
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                        {tourDatesList.length > 0
                          ? `${tourDatesList.length} fecha(s) activa(s)`
                          : tour.departure_date || 'Fecha por definir'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectTour(tour)}
                      className="mt-4 w-full rounded-xl py-2.5 text-sm font-bold text-white transition"
                      style={{
                        backgroundColor: isSelected
                          ? BRAND_INFO.colors.orange
                          : BRAND_INFO.colors.royalBlue,
                      }}
                    >
                      {isSelected ? 'Viaje seleccionado' : 'Reservar este viaje'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Formulario de reservación */}
      {selectedTour && (
        <form
          ref={bookingFormRef}
          onSubmit={handleSubmitReservation}
          className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <div className="border-b pb-4">
            <h2 className="text-xl font-extrabold text-slate-900">
              Reservación: {selectedTour.title}
            </h2>
            {selectedTour.description && (
              <p className="mt-1 text-sm text-slate-600">{selectedTour.description}</p>
            )}
            {selectedTourInclusions.length > 0 && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                  Qué incluye este viaje
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedTourInclusions.map((inc, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700"
                    >
                      ✓ {inc}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Selección de fecha activa con cupo en tiempo real */}
          <div>
            <label className="block text-sm font-bold text-slate-800">
              Selecciona la fecha del viaje *
            </label>
            {availableDatesForTour.length > 0 ? (
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {availableDatesForTour.map((dt) => {
                  const chosen = String(dt.id) === String(selectedDateId);
                  const cap = dt.capacity;
                  return (
                    <button
                      key={dt.id}
                      type="button"
                      disabled={cap.isSoldOut}
                      onClick={() => setSelectedDateId(dt.id)}
                      className={`rounded-xl border p-3 text-left text-sm transition ${
                        cap.isSoldOut
                          ? 'cursor-not-allowed border-slate-200 bg-slate-100 opacity-60'
                          : chosen
                          ? 'border-2 bg-blue-50/60'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                      style={{
                        borderColor: chosen && !cap.isSoldOut ? BRAND_INFO.colors.royalBlue : undefined,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-slate-900">{dt.departure_date}</p>
                        {cap.hasLimit && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              cap.isSoldOut
                                ? 'bg-rose-100 text-rose-800'
                                : cap.availableSeats <= 5
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {cap.isSoldOut
                              ? 'Agotado'
                              : `${cap.availableSeats} lugar${cap.availableSeats === 1 ? '' : 'es'}`}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {dt.departure_time || 'Hora por confirmar'} ·{' '}
                        {dt.departure_place || 'Salida por confirmar'}
                      </p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="mt-1 text-sm text-slate-600">
                Fecha programada: <strong>{selectedTour.departure_date || 'Por confirmar'}</strong>
              </p>
            )}
          </div>

          {/* Código de viajero */}
          <div className="rounded-xl bg-slate-50 p-4">
            <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-800">
              INGRESA TU CÓDIGO DE VIAJERO - Solicítalo si ya has viajado anteriormente con Tours Tehuacán
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                type="text"
                value={promoInput}
                onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleApplyPromoCode();
                  }
                }}
                placeholder="Ej. CLIENTE"
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm uppercase"
              />
              <button
                type="button"
                onClick={handleApplyPromoCode}
                className="rounded-xl px-4 py-2 text-sm font-bold text-white"
                style={{ backgroundColor: BRAND_INFO.colors.royalBlue }}
              >
                Aplicar código
              </button>
              {appliedPromoCode && (
                <button
                  type="button"
                  onClick={handleRemovePromoCode}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Quitar
                </button>
              )}
            </div>
            {promoFeedback && (
              <p
                className={`mt-2 text-xs font-semibold ${
                  promoFeedback.type === 'success' ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {promoFeedback.text}
              </p>
            )}
          </div>

          {/* Selección de paquetes / asientos */}
          {selectedTourHasMultiplePackages ? (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Elige los paquetes y lugares de tu reservación
                </h3>
                <p className="text-xs text-slate-600">
                  Puedes combinar más de un paquete en esta misma reservación (por ejemplo, unos con entrada y otros solo transporte).
                </p>
              </div>

              <div className="space-y-3">
                {pricing.lines.map((line) => (
                  <div
                    key={line.package_id}
                    className={`rounded-2xl border p-4 transition ${
                      line.seats > 0 ? 'border-blue-400 bg-blue-50/30' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-base font-extrabold text-slate-900">
                            {line.package_name}
                          </p>
                          {selectedTourHasLodging && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                line.includes_lodging
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {line.includes_lodging ? 'Incluye hospedaje' : 'Sin hospedaje'}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>
                            Adulto:{' '}
                            <strong className="text-slate-900">
                              {formatMXN(line.adult_unit_price)}
                            </strong>
                            {pricing.appliesClientPrice && line.client_price < line.normal_price && (
                              <span className="ml-1 text-emerald-700 font-semibold">
                                (Precio cliente)
                              </span>
                            )}
                          </span>
                          <span>
                            Niño (hasta 10 años):{' '}
                            <strong className="text-slate-900">
                              {formatMXN(line.child_unit_price)}
                            </strong>
                          </span>
                          <span>
                            Anticipo/asiento:{' '}
                            <strong>{formatMXN(line.min_deposit_per_seat)}</strong>
                          </span>
                        </div>
                      </div>
                      {line.seats > 0 && (
                        <span className="rounded-lg bg-blue-100 px-2.5 py-1 text-xs font-extrabold text-blue-900">
                          Subtotal: {formatMXN(line.subtotal)}
                        </span>
                      )}
                    </div>

                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2">
                        <span className="text-xs font-bold text-slate-700">Adultos</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'adults', line.adults - 1)
                            }
                            className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100"
                          >
                            -
                          </button>
                          <span className="w-6 text-center text-sm font-extrabold text-slate-900">
                            {line.adults}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'adults', line.adults + 1)
                            }
                            className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2">
                        <span className="text-xs font-bold text-slate-700">
                          Niños con asiento (≤10 años)
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'children', line.children - 1)
                            }
                            className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100"
                          >
                            -
                          </button>
                          <span className="w-6 text-center text-sm font-extrabold text-slate-900">
                            {line.children}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updatePackageCount(line.package_id, 'children', line.children + 1)
                            }
                            className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                {selectedTourHasLodging ? (
                  <p>
                    <strong>Política de menores con hospedaje:</strong> Menores de 10 años no pagan hospedaje (se descuenta{' '}
                    <strong>{formatMXN(pricing.lodgingCostPerPerson)}</strong> del precio normal de cada paquete). Niños de hasta 3 años en piernas no pagan asiento, pero sí cuentan dentro del máximo de 4 personas por habitación.
                  </p>
                ) : (
                  <p>
                    <strong>Política de menores:</strong> Niños de hasta 10 años ocupando asiento pagan precio de cliente. Niños de hasta 3 años viajando en piernas no pagan asiento (no se incluyen costos de entradas).
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-bold text-slate-800">
                    Asientos de adulto
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={singlePkgCount.adults}
                    onChange={(e) =>
                      singlePkg &&
                      updatePackageCount(singlePkg.id, 'adults', e.target.value)
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold text-slate-800">
                    ¿Viajan niños ocupando asiento?
                  </label>
                  <div className="mt-2 flex gap-4 text-sm">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="hasChildSeats"
                        value="no"
                        checked={hasChildSeats === 'no'}
                        onChange={() => {
                          setHasChildSeats('no');
                          if (singlePkg) updatePackageCount(singlePkg.id, 'children', 0);
                        }}
                      />
                      No
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="hasChildSeats"
                        value="yes"
                        checked={hasChildSeats === 'yes'}
                        onChange={() => {
                          setHasChildSeats('yes');
                          if (singlePkg) {
                            updatePackageCount(
                              singlePkg.id,
                              'children',
                              singlePkgCount.children > 0 ? singlePkgCount.children : 1
                            );
                          }
                        }}
                      />
                      Sí
                    </label>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                {selectedTourHasLodging && singlePkg?.includes_lodging !== false ? (
                  <p className="font-medium text-slate-900">
                    Menores de 10 años ocupando asiento NO pagan hospedaje: pagan{' '}
                    <strong>{formatMXN(pricing.childUnitPrice)}</strong> (precio normal{' '}
                    {formatMXN(pricing.normalPrice)} − hospedaje{' '}
                    {formatMXN(pricing.lodgingCostPerPerson)}). Niños de hasta 3 años viajando en piernas no pagan asiento (no incluye entradas), pero sí cuentan dentro del máximo de 4 personas por habitación.
                  </p>
                ) : (
                  <p className="font-medium text-slate-900">
                    Niños de hasta 10 años ocupando asiento pagan{' '}
                    <strong>{formatMXN(pricing.childUnitPrice)}</strong>. Niños de hasta 3 años viajando en piernas no pagan (no se incluyen costos de entradas).
                  </p>
                )}

                {hasChildSeats === 'yes' && singlePkg && (
                  <div className="mt-3 max-w-xs">
                    <label className="block text-xs font-bold uppercase text-slate-700">
                      ¿Cuántos niños ocupan asiento?
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={singlePkgCount.children || 1}
                      onChange={(e) =>
                        updatePackageCount(
                          singlePkg.id,
                          'children',
                          Math.max(1, Number(e.target.value) || 1)
                        )
                      }
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Niños en piernas (aplica para todos los viajes) */}
          <div className="rounded-xl border border-slate-200 p-4">
            <label className="block text-sm font-bold text-slate-800">
              ¿Viajan niños de hasta 3 años en piernas?
            </label>
            <div className="mt-2 flex items-center gap-6 text-sm">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="hasLapInfants"
                  value="no"
                  checked={hasLapInfants === 'no'}
                  onChange={() => {
                    setHasLapInfants('no');
                    setLapInfants(0);
                  }}
                />
                No
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="hasLapInfants"
                  value="yes"
                  checked={hasLapInfants === 'yes'}
                  onChange={() => {
                    setHasLapInfants('yes');
                    setLapInfants((prev) => (prev > 0 ? prev : 1));
                  }}
                />
                Sí
              </label>
            </div>
            {hasLapInfants === 'yes' && (
              <div className="mt-3 max-w-xs">
                <label className="block text-xs font-bold uppercase text-slate-700">
                  ¿Cuántos niños viajan en piernas?
                </label>
                <input
                  type="number"
                  min={1}
                  value={lapInfants}
                  onChange={(e) => setLapInfants(Math.max(1, Number(e.target.value) || 1))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
          </div>

          {/* Aviso breve si el tour tiene hospedaje pero el cliente eligió únicamente paquetes sin hospedaje */}
          {selectedTourHasLodging && totalPaidSeats > 0 && !hasActiveLodging && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              <strong>Hospedaje:</strong> Tu selección actual corresponde únicamente a paquetes{' '}
              <strong>sin hospedaje</strong>, por lo que no requiere asignar habitaciones.
            </div>
          )}

          {/* Acomodo de habitaciones (solo para quienes eligieron paquetes con hospedaje) */}
          {hasActiveLodging && (
            <div className="space-y-3 rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Hospedaje y acomodo de habitaciones
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Habitaciones con 2 camas matrimoniales: <strong>mínimo 2 personas</strong> y{' '}
                    <strong>máximo 4 personas por habitación</strong> (contando adultos, niños con asiento y niños de hasta 3 años en piernas en paquetes con hospedaje). El costo de cada habitación privada se cubre con <strong>2 adultos</strong>.
                  </p>
                </div>
                <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-bold text-indigo-900">
                  Viajeros con hospedaje: {totalPeopleForRooms}
                </span>
              </div>

              {singleAdultPolicy === 'solo_shared_only' ? (
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs text-blue-950">
                  <p className="text-sm font-extrabold text-blue-900">
                    Aviso sobre habitación compartida (1 adulto)
                  </p>
                  <p className="mt-1 leading-relaxed">
                    El cupo mínimo por habitación es de <strong>2 personas</strong>, por lo que al viajar solo(a) es probable que tengas que <strong>compartir habitación con otra persona del mismo género, en camas separadas</strong>.
                  </p>
                </div>
              ) : singleAdultPolicy === 'shared_or_private' ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-xs text-blue-950">
                    <p className="font-bold text-blue-900">
                      Aviso de hospedaje (1 adulto con menor)
                    </p>
                    <p className="mt-0.5 leading-relaxed">
                      El cupo mínimo por habitación es de <strong>2 adultos</strong>, por lo que es probable que tengas que <strong>compartir habitación con otra persona del mismo género, en camas separadas</strong>. Si lo prefieres, puedes cubrir la diferencia de hospedaje para asegurar una <strong>habitación privada</strong>.
                    </p>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border-2 p-3.5 text-xs transition ${
                        singleAdultRoomMode === 'shared'
                          ? 'border-blue-600 bg-white shadow-sm'
                          : 'border-slate-200 bg-white/70 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="singleAdultRoomMode"
                        value="shared"
                        checked={singleAdultRoomMode === 'shared'}
                        onChange={() => setSingleAdultRoomMode('shared')}
                        className="mt-0.5"
                      />
                      <div>
                        <p className="font-bold text-slate-900">
                          Habitación compartida ($0.00 extra)
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          Posibilidad de compartir habitación con otra persona del mismo género, en camas separadas.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border-2 p-3.5 text-xs transition ${
                        singleAdultRoomMode === 'private'
                          ? 'border-indigo-600 bg-white shadow-sm'
                          : 'border-slate-200 bg-white/70 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="singleAdultRoomMode"
                        value="private"
                        checked={singleAdultRoomMode === 'private'}
                        onChange={() => setSingleAdultRoomMode('private')}
                        className="mt-0.5"
                      />
                      <div>
                        <p className="font-bold text-slate-900">
                          Habitación privada (+{formatMXN(pricing.lodgingCostPerPerson)})
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          Paga la diferencia de hospedaje de 1 persona para tener habitación privada exclusiva para ustedes.
                        </p>
                      </div>
                    </label>
                  </div>
                </div>
              ) : totalPeopleForRooms < 2 ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                  <p className="font-bold">
                    {roomValidation.error || 'Selecciona al menos 1 asiento de adulto para continuar.'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-2.5">
                    {roomArrangement.map((room, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-slate-900">
                              Habitación {idx + 1} · {getRoomTypeLabel(room.occupancy)}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              2 camas matrimoniales · mínimo 2, máximo 4 personas
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-semibold text-slate-600">
                              Personas:
                            </span>
                            <button
                              type="button"
                              disabled={room.occupancy <= 2}
                              onClick={() => handleRoomOccupancyChange(idx, room.occupancy - 1)}
                              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 font-bold text-slate-800 disabled:opacity-40"
                            >
                              -
                            </button>
                            <span className="w-6 text-center text-sm font-extrabold text-slate-900">
                              {room.occupancy}
                            </span>
                            <button
                              type="button"
                              disabled={room.occupancy >= 4}
                              onClick={() => handleRoomOccupancyChange(idx, room.occupancy + 1)}
                              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 font-bold text-slate-800 disabled:opacity-40"
                            >
                              +
                            </button>
                            {roomArrangement.length > roomValidation.minRooms && (
                              <button
                                type="button"
                                onClick={() => handleRemoveRoom(idx)}
                                className="rounded-lg bg-rose-100 px-2 py-1 font-semibold text-rose-800 hover:bg-rose-200"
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
                          placeholder="Opcional: ¿quiénes se quedan en esta habitación? (Ej. Juan, María y bebé)"
                          className="mt-2.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {roomArrangement.length < roomValidation.maxRooms ? (
                      <button
                        type="button"
                        onClick={handleAddRoom}
                        className="rounded-xl border border-indigo-300 bg-white px-3.5 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-50"
                      >
                        + Agregar otra habitación (hasta {roomValidation.maxRooms})
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        Máximo {roomValidation.maxRooms} habitación(es) para {totalPeopleForRooms} personas.
                      </span>
                    )}

                    <span
                      className={`rounded-full px-3 py-1 text-xs font-bold ${
                        roomValidation.valid
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {roomValidation.valid
                        ? `✓ Acomodo listo: ${roomValidation.assignedPeople}/${totalPeopleForRooms} personas`
                        : `Acomodadas: ${roomValidation.assignedPeople}/${totalPeopleForRooms}`}
                    </span>
                  </div>

                  {!roomValidation.valid && roomValidation.error && (
                    <p className="text-xs font-semibold text-amber-800">{roomValidation.error}</p>
                  )}

                  {roomValidation.valid && pricing.extraLodgingAmount > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                      <p className="font-bold">
                        Cargo adicional por hospedaje: +{formatMXN(pricing.extraLodgingAmount)}
                      </p>
                      <p className="mt-0.5">
                        {pricing.extraLodgingShares % 2 === 0
                          ? `Cada habitación se cubre con 2 adultos con hospedaje (tus ${pricing.lodgingAdults} adulto(s) con hospedaje cubren ${pricing.coveredFullRooms} habitación${pricing.coveredFullRooms === 1 ? '' : 'es'}). Al requerir ${pricing.roomsCount} habitación${pricing.roomsCount === 1 ? '' : 'es'}, se agrega ${pricing.extraLodgingLabel}.`
                          : `Cada habitación se cubre con 2 adultos con hospedaje (se requieren ${pricing.requiredAdultShares} lugares de hospedaje para ${pricing.roomsCount} habitación${pricing.roomsCount === 1 ? '' : 'es'} y llevas ${pricing.lodgingAdults} adulto(s) con hospedaje). Se agrega ${pricing.extraLodgingLabel}.`}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Desglose, total, anticipo mínimo y cuenta bancaria */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
            <h3 className="text-base font-extrabold text-slate-900">Desglose de tu reservación</h3>
            <div className="mt-3 space-y-1.5 text-sm text-slate-700">
              {selectedTourHasMultiplePackages ? (
                pricing.activeLines.length > 0 ? (
                  pricing.activeLines.map((line) => (
                    <div key={line.package_id} className="space-y-1 border-b border-slate-200/70 pb-1.5">
                      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        {line.package_name}
                      </p>
                      {line.adults > 0 && (
                        <div className="flex justify-between">
                          <span>
                            Adultos ({line.adults} × {formatMXN(line.adult_unit_price)})
                          </span>
                          <span className="font-semibold">{formatMXN(line.adults_subtotal)}</span>
                        </div>
                      )}
                      {line.children > 0 && (
                        <div className="flex justify-between">
                          <span>
                            Niños con asiento ({line.children} × {formatMXN(line.child_unit_price)})
                          </span>
                          <span className="font-semibold">{formatMXN(line.children_subtotal)}</span>
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-500">
                    Selecciona al menos 1 lugar en alguno de los paquetes disponibles.
                  </p>
                )
              ) : (
                <>
                  <div className="flex justify-between">
                    <span>
                      Adultos ({pricing.adults} × {formatMXN(pricing.adultUnitPrice)})
                    </span>
                    <span className="font-semibold">{formatMXN(pricing.adultsSubtotal)}</span>
                  </div>
                  {pricing.children > 0 && (
                    <div className="flex justify-between">
                      <span>
                        Niños con asiento ({pricing.children} × {formatMXN(pricing.childUnitPrice)})
                      </span>
                      <span className="font-semibold">{formatMXN(pricing.childrenSubtotal)}</span>
                    </div>
                  )}
                </>
              )}

              {pricing.infants > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Niños en piernas ({pricing.infants})</span>
                  <span>{formatMXN(0)}</span>
                </div>
              )}

              {pricing.promoDiscountTotal > 0 && (
                <div className="flex justify-between font-semibold text-emerald-700">
                  <span>
                    Descuento por código {appliedPromoCode} ({pricing.totalSeats} asiento{pricing.totalSeats === 1 ? '' : 's'} × -{formatMXN(pricing.promoDiscountPerSeat)})
                  </span>
                  <span>-{formatMXN(pricing.promoDiscountTotal)}</span>
                </div>
              )}

              {hasActiveLodging && pricing.extraLodgingAmount > 0 && (
                <div className="flex justify-between font-semibold text-amber-800">
                  <span>Hospedaje extra · {pricing.extraLodgingLabel}</span>
                  <span>+{formatMXN(pricing.extraLodgingAmount)}</span>
                </div>
              )}

              {hasActiveLodging && singleAdultPolicy === 'solo_shared_only' && (
                <div className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900">
                  Hospedaje: Habitación compartida (mismo género, camas separadas)
                </div>
              )}

              {hasActiveLodging && singleAdultPolicy === 'shared_or_private' && (
                <div className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900">
                  {singleAdultRoomMode === 'private'
                    ? `Hospedaje: 1 habitación privada (${getRoomTypeLabel(totalPeopleForRooms)}) · Incluye diferencia de hospedaje (+${formatMXN(pricing.extraLodgingAmount)})`
                    : 'Hospedaje: Habitación compartida (mismo género, camas separadas · sin cargo extra)'}
                </div>
              )}

              {hasActiveLodging && !singleAdultPolicy && roomValidation.valid && roomArrangement.length > 0 && (
                <div className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900">
                  Habitaciones:{' '}
                  {formatRoomArrangementSummary(
                    roomArrangement,
                    pricing.extraLodgingAmount,
                    pricing.extraLodgingLabel
                  )}
                </div>
              )}

              <div className="flex justify-between border-t pt-2 text-base font-extrabold text-slate-900">
                <span>Total a pagar ({pricing.totalSeats} asiento{pricing.totalSeats === 1 ? '' : 's'})</span>
                <span>{formatMXN(pricing.totalAmount)}</span>
              </div>
              <div
                className="flex justify-between rounded-xl px-3 py-2 text-sm font-bold text-white"
                style={{ backgroundColor: BRAND_INFO.colors.orange }}
              >
                <span>Anticipo mínimo para reservar:</span>
                <span>{formatMXN(pricing.minDepositTotal)}</span>
              </div>
            </div>

            {activeBankAccount && (
              <div className="mt-4 space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
                <p className="text-sm font-extrabold text-slate-900">
                  Datos para transferencia o depósito ({activeBankAccount.bank})
                </p>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <div>
                      <span className="text-[11px] font-semibold text-slate-500">Titular</span>
                      <p className="font-bold text-slate-900">{activeBankAccount.holder}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyBankField(activeBankAccount.holder, 'holder')}
                      className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                      style={{
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        backgroundColor: copiedBankField === 'holder' ? '#059669' : '#ffffff',
                        borderColor: copiedBankField === 'holder' ? '#059669' : '#cbd5e1',
                        color: copiedBankField === 'holder' ? '#ffffff' : '#334155',
                      }}
                    >
                      {copiedBankField === 'holder' ? '✓ Nombre copiado' : 'Copiar nombre'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <div>
                      <span className="text-[11px] font-semibold text-slate-500">TARJETA</span>
                      <p className="font-mono text-sm font-bold text-slate-900">
                        {activeBankAccount.cardNumber}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyBankField(activeBankAccount.cardNumber, 'card')}
                      className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                      style={{
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        backgroundColor: copiedBankField === 'card' ? '#059669' : '#ffffff',
                        borderColor: copiedBankField === 'card' ? '#059669' : '#cbd5e1',
                        color: copiedBankField === 'card' ? '#ffffff' : '#334155',
                      }}
                    >
                      {copiedBankField === 'card' ? '✓ Tarjeta copiada' : 'Copiar tarjeta'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <div>
                      <span className="text-[11px] font-semibold text-slate-500">CLABE</span>
                      <p className="font-mono text-sm font-bold text-slate-900">
                        {activeBankAccount.clabe}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyBankField(activeBankAccount.clabe, 'clabe')}
                      className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                      style={{
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        backgroundColor: copiedBankField === 'clabe' ? '#059669' : '#ffffff',
                        borderColor: copiedBankField === 'clabe' ? '#059669' : '#cbd5e1',
                        color: copiedBankField === 'clabe' ? '#ffffff' : '#334155',
                      }}
                    >
                      {copiedBankField === 'clabe' ? '✓ CLABE copiada' : 'Copiar CLABE'}
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-700">
                  <p className="font-bold text-slate-900">Para depósitos en cajero BANORTE:</p>
                  <p className="mt-0.5 font-mono font-semibold text-slate-800">
                    Cuenta Banorte No. {activeBankAccount.accountNumber}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Datos del titular y asistentes */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-bold text-slate-800">
                Nombre completo del titular *
              </label>
              <input
                type="text"
                required
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                placeholder="Nombre y apellidos completos"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-800">
                CURP del titular (18 dígitos) *
              </label>
              <input
                type="text"
                required
                maxLength={18}
                value={curp}
                onChange={(e) => setCurp(normalizeCurp(e.target.value))}
                placeholder="18 caracteres"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm uppercase font-mono"
              />
              <p className="mt-1 text-xs text-slate-500">{curp.length}/18 caracteres</p>
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-800">
                Teléfono / WhatsApp *
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-800">
                Correo electrónico *
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-bold text-slate-800">
                Contacto de emergencia (nombre y teléfono) *
              </label>
              <input
                type="text"
                required
                value={emergencyContact}
                onChange={(e) => setEmergencyContact(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          {/* Nombre completo de cada persona con asiento */}
          {totalPaidSeats > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-800">
                Nombre completo de cada persona ({totalPaidSeats} lugar(es)) *
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {attendeeNames.map((nameVal, idx) => (
                  <div key={idx}>
                    <label className="block text-xs font-semibold text-slate-600">
                      Persona {idx + 1}
                      {attendeeSlots[idx]?.label ? ` · ${attendeeSlots[idx].label}` : ''}
                    </label>
                    <input
                      type="text"
                      required
                      value={nameVal}
                      onChange={(e) => handleAttendeeNameChange(idx, e.target.value)}
                      placeholder={`Nombre completo persona ${idx + 1}`}
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Comprobante y monto reportado */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-bold text-slate-800">
                Comprobante de pago / anticipo *
              </label>
              <input
                type="file"
                required
                accept="image/*,application/pdf"
                onChange={(e) => setReceiptFile(e.target.files?.[0] || null)}
                className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-bold text-slate-800">
                Monto del comprobante enviado ($)
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={reportedDeposit}
                onChange={(e) => setReportedDeposit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          {/* Firma electrónica */}
          <div>
            <div className="flex items-center justify-between">
              <label className="block text-sm font-bold text-slate-800">
                Firma electrónica del titular *
              </label>
              <button
                type="button"
                onClick={clearSignature}
                className="text-xs font-semibold text-slate-600 underline"
              >
                Limpiar firma
              </button>
            </div>
            <canvas
              ref={signatureCanvasRef}
              width={600}
              height={160}
              onMouseDown={startDrawing}
              onMouseMove={drawSignature}
              onMouseUp={stopDrawing}
              onMouseLeave={stopDrawing}
              onTouchStart={startDrawing}
              onTouchMove={drawSignature}
              onTouchEnd={stopDrawing}
              className="mt-2 h-40 w-full touch-none rounded-xl border-2 border-dashed border-slate-300 bg-slate-50"
            />
          </div>

          {formError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm font-semibold text-red-700">
              {formError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl py-3.5 text-base font-extrabold text-white shadow-sm disabled:opacity-60"
            style={{ backgroundColor: BRAND_INFO.colors.royalBlue }}
          >
            {submitting ? 'Registrando reservación...' : 'Firmar y confirmar reservación'}
          </button>
        </form>
      )}
    </div>
  );
}
