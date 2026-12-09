import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, BRAND_INFO, getBankAccountById } from '../lib/supabase';
import {
  calculateReservationPricing,
  formatMXN,
  formatPackageSelectionsSummary,
  formatRoomArrangementSummary,
} from '../lib/pricing';
import {
  generateBoardingPassDataUrl,
  generateStoryShareDataUrl,
  buildReservationDirectLink,
  buildWhatsAppConfirmationUrl,
  copyTextReliable,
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

export default function CheckReservation({
  initialQuery = '',
  initialMode = 'consult', // 'consult' | 'abono'
  tours = [],
  tourDates = [],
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
  const effectiveInitialFolio = cleanInitialProp || String(savedDraft?.folio || '').trim().toUpperCase();
  const draftMatchesInitial = Boolean(
    savedDraft &&
      savedDraft.folio &&
      (!cleanInitialProp || String(savedDraft.folio).toUpperCase() === cleanInitialProp)
  );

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

  // Campos editables permitidos (sin CURP)
  const [editEmail, setEditEmail] = useState('');
  const [editEmergencyContact, setEditEmergencyContact] = useState('');
  const [editAttendeeNames, setEditAttendeeNames] = useState([]);
  const [editDirty, setEditDirty] = useState(false);
  const [savingChanges, setSavingChanges] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');

  // Envío de nuevo abono
  const [abonoAmount, setAbonoAmount] = useState(() =>
    draftMatchesInitial ? String(savedDraft.abonoAmount || '') : ''
  );
  const [abonoFile, setAbonoFile] = useState(null);
  const [uploadingAbono, setUploadingAbono] = useState(false);
  const [abonoSuccess, setAbonoSuccess] = useState(null);
  const [abonoError, setAbonoError] = useState('');
  const [copiedField, setCopiedField] = useState('');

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
      return;
    }
    const { data, error } = await supabase
      .from('reservation_payments')
      .select('*')
      .eq('reservation_id', reservationId)
      .order('created_at', { ascending: false });

    if (!error) {
      setPayments(data || []);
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

    if (sameDraft && existingDraft.editDirty) {
      setEditEmail(existingDraft.editEmail ?? res.email ?? '');
      setEditEmergencyContact(existingDraft.editEmergencyContact ?? res.emergency_contact ?? '');
      setEditAttendeeNames(
        Array.isArray(existingDraft.editAttendeeNames) &&
          existingDraft.editAttendeeNames.length === seatsCount
          ? existingDraft.editAttendeeNames
          : slicedNames
      );
      setEditDirty(true);
    } else {
      setEditEmail(res.email || '');
      setEditEmergencyContact(res.emergency_contact || '');
      setEditAttendeeNames(slicedNames);
      setEditDirty(false);
    }

    setSaveMessage('');
    setAbonoSuccess(null);
    setAbonoError('');
    setAbonoAmount(sameDraft ? String(existingDraft.abonoAmount || '') : '');
    setAbonoFile(null);
    setStoryShareUrl('');
    setStep(2);
    await loadPaymentsForReservation(res.id);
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

  // Abrir automáticamente si llega con ?folio=... O si tenía una consulta/abono en progreso antes de recargar
  useEffect(() => {
    const target = String(initialQuery || savedDraft?.folio || '').trim().toUpperCase();
    if (target && autoSearchedRef.current !== target) {
      autoSearchedRef.current = target;
      setFolioInput(target);
      const shouldPreserve = Boolean(
        savedDraft && String(savedDraft.folio || '').toUpperCase() === target
      );
      handleSearch(null, target, shouldPreserve);
    }
  }, [initialQuery]);

  // Guardar progreso de consulta / abono / edición automáticamente en localStorage
  useEffect(() => {
    if (step !== 2 || !selectedReservation?.folio) return;
    writeCheckDraft({
      folio: selectedReservation.folio,
      activeSubView,
      abonoAmount,
      editDirty,
      editEmail: editDirty ? editEmail : '',
      editEmergencyContact: editDirty ? editEmergencyContact : '',
      editAttendeeNames: editDirty ? editAttendeeNames : [],
      savedAt: Date.now(),
    });
  }, [
    step,
    selectedReservation?.folio,
    activeSubView,
    abonoAmount,
    editDirty,
    editEmail,
    editEmergencyContact,
    editAttendeeNames,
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

  const handleDownloadBoardingPass = () => {
    if (!boardingPassUrl || !selectedReservation) return;
    const link = document.createElement('a');
    link.href = boardingPassUrl;
    link.download = `Pase-Abordar-${selectedReservation.folio}.png`;
    link.click();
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

  const handleShareStoryNative = async () => {
    if (!storyShareUrl) return;
    try {
      if (navigator.share && navigator.canShare) {
        const res = await fetch(storyShareUrl);
        const blob = await res.blob();
        const file = new File([blob], `Mi-Viaje-Tours-Tehuacan.png`, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: '¡Nos vamos de viaje con Tours Tehuacán!',
            text: `¡Nos vamos a ${selectedReservation?.tour_title || 'un gran destino'} con Tours Tehuacán!`,
          });
          return;
        }
      }
    } catch {
      // Fallback a descarga directa
    }
    const link = document.createElement('a');
    link.href = storyShareUrl;
    link.download = `Historia-Viaje-Tours-Tehuacan.png`;
    link.click();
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
    setSavingChanges(true);
    setSaveMessage('');

    try {
      const cleanedNames = editAttendeeNames.map((n) => String(n || '').trim());
      if (cleanedNames.some((n) => !n)) {
        setSaveMessage('Completa todos los nombres de asistentes antes de guardar.');
        setSavingChanges(false);
        return;
      }

      const { data, error } = await supabase
        .from('reservations')
        .update({
          email: editEmail.trim(),
          emergency_contact: editEmergencyContact.trim(),
          attendee_names: cleanedNames,
        })
        .eq('id', selectedReservation.id)
        .select()
        .single();

      if (error) throw error;

      setSelectedReservation(data);
      setEditDirty(false);
      setSaveMessage('✓ Datos actualizados correctamente.');

      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      setSaveMessage(err?.message || 'No se pudieron guardar los cambios.');
    } finally {
      setSavingChanges(false);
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
      setAbonoAmount('');
      setAbonoFile(null);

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
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {isPaidInFull ? '✓ Liquidada' : 'Lugar apartado'}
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
                      { id: 'edit', label: 'Actualizar datos' },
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
              <a
                href={boardingPassUrl}
                download={`Pase-Abordar-${selectedReservation.folio}.png`}
                className="block w-full rounded-xl bg-blue-600 px-4 py-3 text-center text-xs font-extrabold text-white shadow-sm transition hover:bg-blue-700"
              >
                Descargar Pase de Abordar (PNG)
              </a>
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
                    Comparte que te vas de viaje
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Crea una imagen vertical lista para tus Estados o Historias <strong>sin mostrar tus datos privados ni tu folio</strong>.
                  </p>
                </div>
              </div>

              {!storyShareUrl ? (
                <button
                  type="button"
                  disabled={generatingStory}
                  onClick={handleGenerateStory}
                  className="w-full rounded-xl bg-indigo-600 py-3 text-xs font-extrabold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
                  style={{ cursor: 'pointer' }}
                >
                  {generatingStory
                    ? 'Creando imagen para tu Historia...'
                    : '✨ Crear imagen para mi Historia / Estado'}
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="flex justify-center">
                    <img
                      src={storyShareUrl}
                      alt="Historia compartible"
                      className="tt-ticket-reveal max-h-80 w-auto rounded-2xl border border-slate-200 shadow-md"
                    />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={handleShareStoryNative}
                      className="rounded-xl bg-indigo-600 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                    >
                      Compartir / Guardar Historia
                    </button>
                    <a
                      href={storyShareUrl}
                      download={`Historia-${selectedReservation.folio}.png`}
                      className="rounded-xl border border-indigo-200 bg-white py-2.5 text-center text-xs font-bold text-indigo-900 hover:bg-indigo-50"
                    >
                      Descargar imagen (PNG)
                    </a>
                  </div>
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
                  <strong>Punto de salida:</strong>{' '}
                  {selectedReservation.departure_place ||
                    linkedDate?.departure_place ||
                    'Parque Juárez (frente a Woolworth)'}
                </p>
              </div>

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

            {/* Cuenta bancaria activa con copiado a prueba de fallos */}
            {activeBankAccount && (
              <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
                <p className="font-extrabold text-slate-900">
                  Cuenta activa para pagos ({activeBankAccount.bank})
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

            {abonoSuccess && (
              <div className="tt-step-enter space-y-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950">
                <p className="text-sm font-extrabold text-emerald-900">
                  ✓ ¡Comprobante recibido por {formatMXN(abonoSuccess.amount)}!
                </p>
                <p>
                  Quedó en revisión con nuestro equipo. En cuanto lo verifiquemos en cuenta, se sumará a tu saldo y te notificaremos.
                </p>
                <a
                  href={buildWhatsAppConfirmationUrl({
                    phone: BRAND_INFO.phone || '2381280864',
                    message: `Hola ${BRAND_INFO.agencyName}, acabo de registrar un abono de ${formatMXN(abonoSuccess.amount)} para mi reservación ${abonoSuccess.folio} (${selectedReservation.tour_title}).\n\nEnlace de mi reservación:\n${directLink}`,
                  })}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                >
                  Avisar por WhatsApp que envié mi abono →
                </a>
              </div>
            )}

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
                {payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50 px-3.5 py-3 text-xs"
                  >
                    <div>
                      <p className="font-extrabold text-slate-900">
                        {formatMXN(
                          p.status === 'confirmed' ? p.confirmed_amount : p.reported_amount
                        )}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {p.payment_type === 'anticipo' ? 'Anticipo inicial' : 'Abono adicional'}
                      </p>
                    </div>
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
                        : 'En revisión'}
                    </span>
                  </div>
                ))}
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
      {/* SUB-VISTA C: EDITAR DATOS PERMITIDOS (SIN CURP)                      */}
      {/* ==================================================================== */}
      {activeSubView === 'edit' && !tripConcluded && (
        <form
          onSubmit={handleSaveAllowedEdits}
          className="tt-step-enter mx-auto max-w-2xl space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <div>
            <h3 className="text-lg font-black text-slate-900">
              Actualizar datos de contacto y asistentes
            </h3>
            <p className="text-xs text-slate-500">
              Puedes actualizar tu correo, contacto de emergencia y los nombres de las personas que viajan.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-bold text-slate-700">Correo electrónico</label>
              <input
                type="email"
                required
                value={editEmail}
                onChange={(e) => { setEditEmail(e.target.value); setEditDirty(true); }}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700">
                Contacto de emergencia
              </label>
              <input
                type="text"
                required
                value={editEmergencyContact}
                onChange={(e) => { setEditEmergencyContact(e.target.value); setEditDirty(true); }}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <label className="block text-xs font-bold text-slate-700">
              Nombres completos de asistentes
            </label>
            {editAttendeeNames.map((nameItem, idx) => (
              <input
                key={idx}
                type="text"
                required
                value={nameItem}
                onChange={(e) => {
                  const next = [...editAttendeeNames];
                  next[idx] = e.target.value;
                  setEditAttendeeNames(next);
                  setEditDirty(true);
                }}
                placeholder={`Asistente ${idx + 1}`}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            ))}
          </div>

          {saveMessage && (
            <p className="rounded-xl bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800">
              {saveMessage}
            </p>
          )}

          <button
            type="submit"
            disabled={savingChanges}
            className="w-full rounded-2xl bg-blue-600 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
            style={{ cursor: 'pointer' }}
          >
            {savingChanges ? 'Guardando cambios...' : 'Guardar cambios'}
          </button>
        </form>
      )}
    </div>
  );
}
