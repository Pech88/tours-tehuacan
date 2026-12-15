import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, BRAND_INFO } from './lib/supabase';
import { DEFAULT_INCLUSIONS, isTourAvailableForCatalog } from './lib/pricing';
import { copyTextReliable } from './lib/ticketGenerator';
import ClientPortal from './components/ClientPortal';
import CheckReservation from './components/CheckReservation';
import AgencyPanel from './components/AgencyPanel';

const SOCIAL_LINKS = {
  facebook: 'https://www.facebook.com/ToursTehuacan',
  instagram: 'https://www.instagram.com/tourstehuacan/',
  tiktok: 'https://www.tiktok.com/@tourstehuacan',
  whatsapp:
    'https://wa.me/522381280864?text=Hola%20Tours%20Tehuac%C3%A1n%2C%20me%20gustar%C3%ADa%20recibir%20informaci%C3%B3n%20sobre%20sus%20viajes%20disponibles.',
  phoneHref: 'tel:2381280864',
  phoneDisplay: '238 128 0864',
  rnt: '35211561c7dc1',
  secturUrl: 'https://rnt-consulta.sectur.gob.mx/',
};

const NAV_STORAGE_KEY = 'tt_nav_state_v1';
const BOOKING_DRAFT_KEY = 'tt_booking_draft_v1';
const CHECK_DRAFT_KEY = 'tt_check_draft_v1';
const AGENCY_DRAFT_KEY = 'tt_agency_draft_v1';
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas

function readStoredJson(key) {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > DRAFT_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clearUrlParamsSafe() {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    if (window.location.search) {
      window.history.replaceState(
        window.history.state || null,
        '',
        window.location.pathname || '/'
      );
    }
  } catch {
    // ignore history errors
  }
}

function getInitialRouteFromUrl() {
  if (typeof window === 'undefined') {
    return { view: 'home', folio: '', checkSubMode: 'consult' };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const folioParam = String(params.get('folio') || '').trim().toUpperCase();
    const modoParam = String(params.get('modo') || '').trim().toLowerCase();
    const codigoParam = String(params.get('codigo') || params.get('code') || '').trim();
    const tourParam = String(params.get('tour') || '').trim();

    if (folioParam) {
      return {
        view: 'check',
        folio: folioParam,
        checkSubMode: modoParam === 'abono' ? 'abono' : 'consult',
      };
    }
    if (codigoParam || tourParam) {
      return { view: 'client', folio: '', checkSubMode: 'consult' };
    }
  } catch {
    // ignore URL parse errors
  }

  // Si el navegador recargó la pestaña al cambiar de app (ej. app bancaria), restaurar exactamente dónde estaba
  const savedNav = readStoredJson(NAV_STORAGE_KEY);
  if (savedNav && ['home', 'client', 'check', 'agency'].includes(savedNav.viewMode)) {
    return {
      view: savedNav.viewMode,
      folio: String(savedNav.checkInitialQuery || '').trim().toUpperCase(),
      checkSubMode: savedNav.checkInitialMode === 'abono' ? 'abono' : 'consult',
    };
  }

  return { view: 'home', folio: '', checkSubMode: 'consult' };
}

export default function ToursTehuacanApp() {
  const [initialRoute] = useState(() => getInitialRouteFromUrl());
  const [viewMode, setViewMode] = useState(initialRoute.view); // 'home' | 'client' | 'check' | 'agency'
  const [checkInitialQuery, setCheckInitialQuery] = useState(initialRoute.folio);
  const [checkInitialMode, setCheckInitialMode] = useState(initialRoute.checkSubMode); // 'consult' | 'abono'
  const [rntModalOpen, setRntModalOpen] = useState(false);
  const [rntCopied, setRntCopied] = useState(false);
  const [pendingBookingDraft, setPendingBookingDraft] = useState(() =>
    readStoredJson(BOOKING_DRAFT_KEY)
  );

  // Pila real de historial sincronizada con cada clic/toque del usuario
  // (Cada entrada se crea con gesto real del usuario -> Chrome Android nunca la omite al pulsar Atrás varias veces)
  const backStackRef = useRef([]);
  const nextNavIdRef = useRef(1);
  const currentNavIdRef = useRef(0);
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;

  const pushHistoryLayer = useCallback((key, onPop) => {
    if (typeof window === 'undefined' || !window.history?.pushState) return null;
    const id = nextNavIdRef.current;
    nextNavIdRef.current += 1;
    backStackRef.current.push({ id, key, onPop });
    currentNavIdRef.current = id;
    try {
      window.history.pushState({ ttNavId: id, ttKey: key }, '', window.location.href);
    } catch {
      // ignore history errors
    }
    return id;
  }, []);

  const popHistoryLayer = useCallback((key, fallbackFn) => {
    const stack = backStackRef.current;
    const top = stack[stack.length - 1];
    if (top && top.key === key) {
      stack.pop();
      top.onPop?.();
      if (typeof window !== 'undefined' && window.history?.back) {
        window.history.back();
      }
      return true;
    }
    fallbackFn?.();
    return false;
  }, []);

  const popToHistoryLayer = useCallback((key, fallbackFn) => {
    const stack = backStackRef.current;
    let idx = stack.length - 1;
    while (idx >= 0 && stack[idx].key !== key) {
      idx -= 1;
    }
    if (idx >= 0) {
      const stepsToPop = stack.length - idx;
      const targetEntry = stack[idx];
      stack.splice(idx);
      targetEntry.onPop?.();
      if (typeof window !== 'undefined' && window.history?.go) {
        window.history.go(-stepsToPop);
      }
      return true;
    }
    fallbackFn?.();
    return false;
  }, []);

  const replaceTopHistoryLayer = useCallback((expectedKey, nextKey, nextOnPop) => {
    const stack = backStackRef.current;
    const top = stack[stack.length - 1];
    if (top && (!expectedKey || top.key === expectedKey)) {
      top.key = nextKey;
      top.onPop = nextOnPop;
      return true;
    }
    return false;
  }, []);

  const navHistory = useMemo(
    () => ({
      push: pushHistoryLayer,
      pop: popHistoryLayer,
      popTo: popToHistoryLayer,
      replaceTop: replaceTopHistoryLayer,
    }),
    [pushHistoryLayer, popHistoryLayer, popToHistoryLayer, replaceTopHistoryLayer]
  );

  const [tours, setTours] = useState([]);
  const [tourDates, setTourDates] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [payments, setPayments] = useState([]);
  const [mediaList, setMediaList] = useState([]);
  const [promoCodes, setPromoCodes] = useState([]);
  const [activeBankAccountId, setActiveBankAccountId] = useState(() => {
    try {
      return localStorage.getItem('tt_active_bank_account') || 'maria';
    } catch {
      return 'maria';
    }
  });
  const [inclusionCatalog, setInclusionCatalog] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('tt_inclusion_catalog') || 'null');
      if (Array.isArray(saved) && saved.length > 0) {
        return Array.from(new Set([...DEFAULT_INCLUSIONS, ...saved]));
      }
    } catch {
      // ignore
    }
    return DEFAULT_INCLUSIONS;
  });
  const [activeTicketTemplateId, setActiveTicketTemplateId] = useState(() => {
    try {
      return localStorage.getItem('tt_active_ticket_template_id') || '';
    } catch {
      return '';
    }
  });
  const [mediaFocalPoints, setMediaFocalPoints] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('tt_media_focal_points') || '{}');
      return saved && typeof saved === 'object' ? saved : {};
    } catch {
      return {};
    }
  });
  const [tourOrder, setTourOrder] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('tt_tour_order') || '[]');
      return Array.isArray(saved) ? saved.map((id) => String(id)) : [];
    } catch {
      return [];
    }
  });
  const [loadingData, setLoadingData] = useState(true);

  // Sesión de agencia con Supabase Auth
  const [session, setSession] = useState(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const loadAllData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [
        toursRes,
        datesRes,
        resRes,
        payRes,
        mediaRes,
        codesRes,
        settingsRes,
      ] = await Promise.all([
        supabase.from('tours').select('*').order('created_at', { ascending: false }),
        supabase.from('tour_dates').select('*').order('departure_date', { ascending: true }),
        supabase.from('reservations').select('*').order('created_at', { ascending: false }),
        supabase.from('reservation_payments').select('*').order('created_at', { ascending: false }),
        supabase.from('tour_media').select('*').order('created_at', { ascending: false }),
        supabase.from('promo_codes').select('*').order('created_at', { ascending: false }),
        supabase.from('app_settings').select('*'),
      ]);

      if (!toursRes.error) setTours(toursRes.data || []);
      if (!datesRes.error) setTourDates(datesRes.data || []);
      if (!resRes.error) setReservations(resRes.data || []);
      if (!payRes.error) setPayments(payRes.data || []);
      if (!mediaRes.error) setMediaList(mediaRes.data || []);
      if (!codesRes.error) setPromoCodes(codesRes.data || []);
      if (!settingsRes.error && Array.isArray(settingsRes.data)) {
        const bankRow = settingsRes.data.find((row) => row.key === 'active_bank_account');
        if (bankRow?.value) {
          setActiveBankAccountId(bankRow.value);
          try {
            localStorage.setItem('tt_active_bank_account', bankRow.value);
          } catch {
            // ignore storage errors
          }
        }

        const incRow = settingsRes.data.find((row) => row.key === 'inclusion_catalog');
        if (incRow?.value) {
          try {
            const parsed = JSON.parse(incRow.value);
            if (Array.isArray(parsed)) {
              const merged = Array.from(
                new Set([
                  ...DEFAULT_INCLUSIONS,
                  ...parsed.map((x) => String(x || '').trim()).filter(Boolean),
                ])
              );
              setInclusionCatalog(merged);
              localStorage.setItem('tt_inclusion_catalog', JSON.stringify(merged));
            }
          } catch {
            // ignore malformed JSON
          }
        }

        const tplRow = settingsRes.data.find((row) => row.key === 'active_ticket_template_id');
        if (tplRow && tplRow.value !== undefined && tplRow.value !== null) {
          setActiveTicketTemplateId(String(tplRow.value));
          try {
            localStorage.setItem('tt_active_ticket_template_id', String(tplRow.value));
          } catch {
            // ignore storage errors
          }
        }

        const focalRow = settingsRes.data.find((row) => row.key === 'media_focal_points');
        if (focalRow?.value) {
          try {
            const parsed = JSON.parse(focalRow.value);
            if (parsed && typeof parsed === 'object') {
              setMediaFocalPoints(parsed);
              localStorage.setItem('tt_media_focal_points', JSON.stringify(parsed));
            }
          } catch {
            // ignore malformed JSON
          }
        }

        const orderRow = settingsRes.data.find((row) => row.key === 'tour_order');
        if (orderRow?.value) {
          try {
            const parsed = JSON.parse(orderRow.value);
            if (Array.isArray(parsed)) {
              const cleaned = parsed.map((id) => String(id)).filter(Boolean);
              setTourOrder(cleaned);
              localStorage.setItem('tt_tour_order', JSON.stringify(cleaned));
            }
          } catch {
            // ignore malformed JSON
          }
        }
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    loadAllData();

    supabase.auth.getSession().then(({ data }) => {
      setSession(data?.session || null);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession || null);
    });

    return () => {
      authListener?.subscription?.unsubscribe();
    };
  }, [loadAllData]);

  // Persistir vista actual para sobrevivir recargas del navegador en celular al cambiar de app
  useEffect(() => {
    try {
      localStorage.setItem(
        NAV_STORAGE_KEY,
        JSON.stringify({
          viewMode,
          checkInitialQuery,
          checkInitialMode,
          savedAt: Date.now(),
        })
      );
    } catch {
      // ignore storage errors
    }
    if (viewMode === 'home') {
      setPendingBookingDraft(readStoredJson(BOOKING_DRAFT_KEY));
    }
  }, [viewMode, checkInitialQuery, checkInitialMode]);

  // Inicializar punto base (ttNavId: 0) y escuchar el botón Atrás sin volver a hacer pushState dentro de popstate
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    if (window.history?.replaceState) {
      try {
        const prevState =
          window.history.state && typeof window.history.state === 'object'
            ? window.history.state
            : {};
        window.history.replaceState({ ...prevState, ttNavId: 0 }, '', window.location.href);
        currentNavIdRef.current = 0;
        nextNavIdRef.current = 1;
      } catch {
        // ignore
      }
    }

    const handlePopState = (event) => {
      const targetId =
        event.state && typeof event.state.ttNavId === 'number'
          ? event.state.ttNavId
          : 0;
      const stack = backStackRef.current;

      while (stack.length > 0 && stack[stack.length - 1].id > targetId) {
        const entry = stack.pop();
        entry.onPop?.();
      }
      currentNavIdRef.current = targetId;

      if (targetId === 0 && viewModeRef.current === 'home') {
        clearUrlParamsSafe();
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const resetHomeUiState = useCallback(() => {
    clearUrlParamsSafe();
    setRntModalOpen(false);
    setViewMode('home');
    setCheckInitialQuery('');
    setCheckInitialMode('consult');
    setPendingBookingDraft(readStoredJson(BOOKING_DRAFT_KEY));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navigateHome = useCallback(() => {
    const depth = backStackRef.current.length;
    backStackRef.current = [];
    resetHomeUiState();
    if (depth > 0 && typeof window !== 'undefined' && window.history?.go) {
      window.history.go(-depth);
    }
  }, [resetHomeUiState]);

  const handleOpenClientView = () => {
    if (viewMode !== 'client') {
      pushHistoryLayer('view:client', resetHomeUiState);
      setViewMode('client');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenAgencyView = () => {
    if (viewMode !== 'agency') {
      pushHistoryLayer('view:agency', resetHomeUiState);
      setViewMode('agency');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenRntModal = () => {
    if (!rntModalOpen) {
      pushHistoryLayer('app:rntModal', () => setRntModalOpen(false));
      setRntModalOpen(true);
    }
  };

  const handleCloseRntModal = () => {
    popHistoryLayer('app:rntModal', () => setRntModalOpen(false));
  };

  const handleDiscardBookingDraft = () => {
    try {
      localStorage.removeItem(BOOKING_DRAFT_KEY);
    } catch {
      // ignore
    }
    setPendingBookingDraft(null);
  };

  const handleOpenCheckPortalWithQuery = (queryValue = '', mode = 'consult') => {
    const cleanFolio = String(queryValue || '').trim().toUpperCase();
    const nextMode = mode === 'abono' ? 'abono' : 'consult';
    // Limpiar borrador anterior de consulta/abono al iniciar una entrada nueva desde un botón
    try {
      localStorage.removeItem(CHECK_DRAFT_KEY);
    } catch {
      // ignore storage errors
    }
    // Si entra sin folio desde un botón nuevo, limpiar URL previa
    if (!cleanFolio) {
      clearUrlParamsSafe();
    }
    if (viewMode !== 'check') {
      pushHistoryLayer('view:check', resetHomeUiState);
    }
    setCheckInitialQuery(cleanFolio);
    setCheckInitialMode(nextMode);
    setViewMode('check');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCopyRntAndOpenSectur = async () => {
    await copyTextReliable(SOCIAL_LINKS.rnt);
    setRntCopied(true);
    window.open(SOCIAL_LINKS.secturUrl, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => setRntCopied(false), 3000);
  };

  const handleAgencyLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setLoggingIn(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      if (error) throw error;
      setLoginPassword('');
    } catch (err) {
      setAuthError(err?.message || 'No se pudo iniciar sesión en el panel de agencia.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleAgencyLogout = async () => {
    try {
      localStorage.removeItem(AGENCY_DRAFT_KEY);
    } catch {
      // ignore
    }
    await supabase.auth.signOut();
  };

  const handleChangeBankAccount = async (nextAccountId) => {
    setActiveBankAccountId(nextAccountId);
    try {
      localStorage.setItem('tt_active_bank_account', nextAccountId);
    } catch {
      // ignore storage errors
    }

    const { error } = await supabase
      .from('app_settings')
      .upsert(
        {
          key: 'active_bank_account',
          value: nextAccountId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );

    if (error) return { synced: false, error };
    return { synced: true };
  };

  const handleSaveInclusionCatalog = async (nextList) => {
    const cleaned = Array.from(
      new Set([
        ...DEFAULT_INCLUSIONS,
        ...(nextList || []).map((x) => String(x || '').trim()).filter(Boolean),
      ])
    );
    setInclusionCatalog(cleaned);
    try {
      localStorage.setItem('tt_inclusion_catalog', JSON.stringify(cleaned));
    } catch {
      // ignore storage errors
    }

    const { error } = await supabase
      .from('app_settings')
      .upsert(
        {
          key: 'inclusion_catalog',
          value: JSON.stringify(cleaned),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );

    if (error) return { synced: false, error };
    return { synced: true };
  };

  const handleChangeActiveTicketTemplate = async (nextTemplateId) => {
    const val = String(nextTemplateId ?? '');
    setActiveTicketTemplateId(val);
    try {
      localStorage.setItem('tt_active_ticket_template_id', val);
    } catch {
      // ignore storage errors
    }

    const { error } = await supabase
      .from('app_settings')
      .upsert(
        {
          key: 'active_ticket_template_id',
          value: val,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );

    if (error) return { synced: false, error };
    return { synced: true };
  };

  const handleSaveMediaFocalPoints = async (nextMap) => {
    const safeMap = nextMap && typeof nextMap === 'object' ? nextMap : {};
    setMediaFocalPoints(safeMap);
    try {
      localStorage.setItem('tt_media_focal_points', JSON.stringify(safeMap));
    } catch {
      // ignore storage errors
    }

    const { error } = await supabase
      .from('app_settings')
      .upsert(
        {
          key: 'media_focal_points',
          value: JSON.stringify(safeMap),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );

    if (error) return { synced: false, error };
    return { synced: true };
  };

  const handleSaveTourOrder = async (nextOrderIds) => {
    const cleaned = Array.from(
      new Set((Array.isArray(nextOrderIds) ? nextOrderIds : []).map((id) => String(id)).filter(Boolean))
    );
    setTourOrder(cleaned);
    try {
      localStorage.setItem('tt_tour_order', JSON.stringify(cleaned));
    } catch {
      // ignore storage errors
    }

    const { error } = await supabase
      .from('app_settings')
      .upsert(
        {
          key: 'tour_order',
          value: JSON.stringify(cleaned),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );

    if (error) return { synced: false, error };
    return { synced: true };
  };

  // Ordenar tours respetando tour_order (los tours nuevos no listados aún aparecen primero)
  const orderedTours = useMemo(() => {
    if (!Array.isArray(tourOrder) || tourOrder.length === 0) return tours;
    const rankMap = new Map(tourOrder.map((id, idx) => [String(id), idx]));
    const unranked = [];
    const ranked = [];
    tours.forEach((t) => {
      if (rankMap.has(String(t.id))) {
        ranked.push(t);
      } else {
        unranked.push(t);
      }
    });
    ranked.sort((a, b) => rankMap.get(String(a.id)) - rankMap.get(String(b.id)));
    return [...unranked, ...ranked];
  }, [tours, tourOrder]);

  const activeToursCount = orderedTours.filter((t) => isTourAvailableForCatalog(t, tourDates, reservations)).length;

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-slate-50 text-slate-900">
      {/* Estilos de animaciones suaves y micro-interacciones */}
      <style>{`
        @keyframes ttFadeSlideIn {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes ttTicketReveal {
          0% { opacity: 0; transform: scale(0.95) translateY(16px); }
          100% { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes ttFloatSoft {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-4px) rotate(1.2deg); }
        }
        .tt-step-enter {
          animation: ttFadeSlideIn 0.34s cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .tt-ticket-reveal {
          animation: ttTicketReveal 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .tt-float-soft {
          animation: ttFloatSoft 7s ease-in-out infinite;
        }
        .tt-home-card {
          transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease, border-color 0.25s ease;
        }
        .tt-home-card:hover {
          transform: translateY(-4px);
          box-shadow: 0 20px 40px -18px rgba(15, 23, 42, 0.18);
        }
        .tt-home-card:active {
          transform: translateY(-1px) scale(0.99);
        }
        @keyframes ttTourPhotoDrift {
          0%, 100% { transform: scale(1.0); }
          50% { transform: scale(1.06); }
        }
        .tt-tour-photo {
          animation: ttTourPhotoDrift 16s ease-in-out infinite;
          transition: transform 0.55s cubic-bezier(0.22, 1, 0.36, 1), filter 0.35s ease;
          filter: contrast(1.04) saturate(1.08);
        }
        .tt-home-card:hover .tt-tour-photo {
          transform: scale(1.08);
          filter: contrast(1.07) saturate(1.14);
        }
        .tt-home-card .tt-wm {
          transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.35s ease;
        }
        .tt-home-card:hover .tt-wm {
          transform: scale(1.09) rotate(-3deg);
          opacity: 0.25;
        }
        @media (prefers-reduced-motion: reduce) {
          .tt-step-enter, .tt-ticket-reveal, .tt-float-soft, .tt-tour-photo {
            animation: none !important;
          }
          .tt-home-card:hover { transform: none; }
        }
      `}</style>

      {/* Fondo sutil con atmósfera de viaje (líneas de ruta y figuras muy tenues) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
        style={{
          background:
            'radial-gradient(circle at 12% 8%, rgba(82,113,255,0.08), transparent 40%), radial-gradient(circle at 88% 18%, rgba(255,22,22,0.05), transparent 36%), radial-gradient(circle at 78% 85%, rgba(188,196,28,0.08), transparent 42%)',
        }}
      >
        <svg
          className="h-full w-full opacity-[0.35]"
          viewBox="0 0 1200 800"
          fill="none"
          preserveAspectRatio="none"
        >
          <path
            d="M-40 160 C 260 60, 440 310, 760 190 C 980 110, 1100 220, 1260 140"
            stroke="#cbd5e1"
            strokeWidth="1.5"
            strokeDasharray="6 9"
          />
          <path
            d="M-60 640 C 280 540, 520 740, 860 600 C 1020 535, 1120 620, 1260 560"
            stroke="#cbd5e1"
            strokeWidth="1.5"
            strokeDasharray="6 9"
          />
        </svg>
      </div>

      {/* Encabezado fijo con logo completo a la izquierda (sin animación) y botón WhatsApp a la derecha */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2 sm:gap-4 sm:px-4 sm:py-2.5">
          {/* Izquierda: logo completo con lema, estático */}
          <button
            type="button"
            onClick={navigateHome}
            className="flex shrink-0 items-center transition hover:opacity-95"
            style={{ cursor: 'pointer' }}
            aria-label={BRAND_INFO.agencyName}
          >
            <img
              src="/logo-tours-tehuacan.png"
              alt={BRAND_INFO.agencyName}
              className="h-16 w-auto object-contain sm:h-20"
            />
          </button>

          {/* Derecha: Inicio (si está dentro de un flujo) + botón fijo de WhatsApp */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {viewMode !== 'home' && (
              <button
                type="button"
                onClick={navigateHome}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:bg-slate-50 sm:px-3.5 sm:py-2.5"
                style={{ cursor: 'pointer' }}
              >
                <span>←</span>
                <span>Inicio</span>
              </button>
            )}
            <a
              href={SOCIAL_LINKS.whatsapp}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-center text-[11px] font-extrabold leading-tight text-white shadow-sm transition hover:bg-emerald-700 sm:whitespace-nowrap sm:px-4 sm:py-2.5 sm:text-xs"
              title="Envíanos un WhatsApp"
            >
              <svg
                className="h-4 w-4 shrink-0 fill-current"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .14 5.35.14 11.92c0 2.1.55 4.15 1.59 5.96L0 24l6.29-1.65a11.87 11.87 0 0 0 5.77 1.47h.01c6.57 0 11.92-5.35 11.92-11.92 0-3.18-1.24-6.17-3.47-8.42Zm-8.46 18.33h-.01a9.89 9.89 0 0 1-5.05-1.38l-.36-.22-3.73.98 1-3.64-.24-.37a9.87 9.87 0 0 1-1.52-5.26c0-5.46 4.45-9.91 9.92-9.91 2.65 0 5.14 1.03 7.01 2.91a9.86 9.86 0 0 1 2.9 7.01c0 5.47-4.45 9.88-9.92 9.88Zm5.44-7.43c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.21 5.09 4.5.71.31 1.27.49 1.7.63.72.23 1.37.2 1.88.12.57-.09 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z" />
              </svg>
              <span>Envíanos un WhatsApp</span>
            </a>
          </div>
        </div>
      </header>

      {/* Contenido principal */}
      <main
        className={`relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 ${
          viewMode === 'home' ? 'py-4 sm:py-8' : 'py-6 sm:py-10'
        }`}
      >
        {loadingData && tours.length === 0 && viewMode !== 'home' ? (
          <div className="mx-auto max-w-lg rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600" />
            <p className="mt-4 text-sm font-bold text-slate-700">
              Preparando tu experiencia en {BRAND_INFO.agencyName}...
            </p>
          </div>
        ) : (
          <>
            {/* ============================================================ */}
            {/* PANTALLA DE INICIO: 3 BOTONES GIGANTES + ELEMENTOS DEL LOGO  */}
            {/* ============================================================ */}
            {viewMode === 'home' && (
              <div className="tt-step-enter mx-auto max-w-5xl space-y-4 sm:space-y-8">
                {/* Inicio directo con insignia SECTUR y bienvenida para lucir los 3 botones desde la primera vista */}
                <section className="relative text-center">
                  <button
                    type="button"
                    onClick={handleOpenRntModal}
                    className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/90 px-3.5 py-1 text-[11px] font-bold text-slate-600 shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50/70"
                    style={{ cursor: 'pointer' }}
                    title="Verificar Registro Nacional de Turismo ante SECTUR"
                  >
                    <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                    <span>Agencia registrada ante SECTUR · RNT {SOCIAL_LINKS.rnt}</span>
                  </button>

                  <h1 className="mx-auto mt-2.5 max-w-2xl text-[28px] font-black leading-tight tracking-tight text-slate-900 sm:mt-4 sm:text-5xl">
                    <span className="block">Tu próxima aventura</span>
                    <span
                      className="inline-block"
                      style={{
                        background: 'linear-gradient(90deg, #ff1616 0%, #5271ff 55%, #8c960f 100%)',
                        WebkitBackgroundClip: 'text',
                        WebkitTextFillColor: 'transparent',
                      }}
                    >
                      comienza aquí
                    </span>
                  </h1>
                </section>

                {/* Aviso para retomar reservación en progreso si salió al menú principal */}
                {pendingBookingDraft &&
                  Number(pendingBookingDraft.step) >= 2 &&
                  pendingBookingDraft.selectedTourId &&
                  (() => {
                    const draftTour = tours.find(
                      (t) =>
                        String(t.id) === String(pendingBookingDraft.selectedTourId) &&
                        isTourAvailableForCatalog(t, tourDates, reservations)
                    );
                    if (tours.length > 0 && !draftTour) return null;
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-blue-200 bg-blue-50/80 px-5 py-3.5 text-sm shadow-sm">
                        <div>
                          <p className="font-extrabold text-blue-950">
                            Tienes una reservación en progreso (Paso {pendingBookingDraft.step} de 6)
                          </p>
                          <p className="text-xs text-blue-800">
                            {draftTour?.title || 'Viaje seleccionado'} · Tu avance está guardado automáticamente.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleOpenClientView}
                            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
                            style={{ cursor: 'pointer' }}
                          >
                            Continuar donde me quedé →
                          </button>
                          <button
                            type="button"
                            onClick={handleDiscardBookingDraft}
                            className="rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                            style={{ cursor: 'pointer' }}
                          >
                            Descartar
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                {/* Los 3 botones principales a color completo (rectangulares en celular, cuadrados en PC) */}
                <section className="grid gap-3 md:grid-cols-3 md:gap-6">
                  {/* BOTÓN 1: NUEVA RESERVACIÓN (Rojo Pirámide) */}
                  <button
                    type="button"
                    onClick={handleOpenClientView}
                    className="tt-home-card group relative flex min-h-[132px] flex-col justify-between overflow-hidden rounded-3xl p-4 text-left text-white shadow-md md:aspect-square md:min-h-[275px] md:p-7"
                    style={{
                      cursor: 'pointer',
                      background: 'linear-gradient(135deg, #ff1e1e 0%, #c81010 100%)',
                    }}
                  >
                    <img
                      src="/marca-piramide.png"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      alt=""
                      aria-hidden="true"
                      className="tt-wm pointer-events-none absolute -bottom-7 -right-7 h-48 w-48 object-contain opacity-[0.17] select-none md:h-56 md:w-56"
                      style={{ filter: 'brightness(0) invert(1)' }}
                    />

                    <div className="relative z-10 flex items-center justify-between gap-2">
                      <span
                        className="rounded-full px-3 py-1 text-[11px] font-extrabold text-white backdrop-blur-sm"
                        style={{ backgroundColor: 'rgba(255, 255, 255, 0.22)' }}
                      >
                        {activeToursCount > 0
                          ? `${activeToursCount} viaje${activeToursCount === 1 ? '' : 's'} activo${activeToursCount === 1 ? '' : 's'}`
                          : 'Próximas salidas'}
                      </span>
                    </div>

                    <div className="relative z-10 my-1.5 md:my-0">
                      <h2
                        className="text-2xl font-black tracking-tight text-white md:text-3xl"
                        style={{ textShadow: '0 2px 10px rgba(0, 0, 0, 0.16)' }}
                      >
                        Nueva reservación
                      </h2>
                    </div>

                    <div
                      className="relative z-10 flex items-center justify-between border-t pt-2.5 md:pt-3.5"
                      style={{ borderColor: 'rgba(255, 255, 255, 0.24)' }}
                    >
                      <span className="text-sm font-extrabold text-white">
                        Ver viajes disponibles
                      </span>
                      <span
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-base font-black transition group-hover:translate-x-1 md:h-10 md:w-10 md:text-lg"
                        style={{ color: '#dc2626' }}
                      >
                        →
                      </span>
                    </div>
                  </button>

                  {/* BOTÓN 2: CONSULTAR MI RESERVACIÓN (Azul Burbujas) */}
                  <button
                    type="button"
                    onClick={() => handleOpenCheckPortalWithQuery('', 'consult')}
                    className="tt-home-card group relative flex min-h-[132px] flex-col justify-between overflow-hidden rounded-3xl p-4 text-left text-white shadow-md md:aspect-square md:min-h-[275px] md:p-7"
                    style={{
                      cursor: 'pointer',
                      background: 'linear-gradient(135deg, #5271ff 0%, #2446d8 100%)',
                    }}
                  >
                    <img
                      src="/marca-burbujas.png"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      alt=""
                      aria-hidden="true"
                      className="tt-wm pointer-events-none absolute -bottom-7 -right-7 h-48 w-48 object-contain opacity-[0.18] select-none md:h-56 md:w-56"
                      style={{ filter: 'brightness(0) invert(1)' }}
                    />

                    <div className="relative z-10 flex items-center justify-between gap-2">
                      <span
                        className="rounded-full px-3 py-1 text-[11px] font-extrabold text-white backdrop-blur-sm"
                        style={{ backgroundColor: 'rgba(255, 255, 255, 0.22)' }}
                      >
                        Con número de folio
                      </span>
                    </div>

                    <div className="relative z-10 my-1.5 md:my-0">
                      <h2
                        className="text-2xl font-black tracking-tight text-white md:text-3xl"
                        style={{ textShadow: '0 2px 10px rgba(0, 0, 0, 0.16)' }}
                      >
                        Consultar mi reservación
                      </h2>
                    </div>

                    <div
                      className="relative z-10 flex items-center justify-between border-t pt-2.5 md:pt-3.5"
                      style={{ borderColor: 'rgba(255, 255, 255, 0.24)' }}
                    >
                      <span className="text-sm font-extrabold text-white">
                        Entrar con mi folio
                      </span>
                      <span
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-base font-black transition group-hover:translate-x-1 md:h-10 md:w-10 md:text-lg"
                        style={{ color: '#2563eb' }}
                      >
                        →
                      </span>
                    </div>
                  </button>

                  {/* BOTÓN 3: REGISTRAR UN ABONO (Verde Maíz) */}
                  <button
                    type="button"
                    onClick={() => handleOpenCheckPortalWithQuery('', 'abono')}
                    className="tt-home-card group relative flex min-h-[132px] flex-col justify-between overflow-hidden rounded-3xl p-4 text-left text-white shadow-md md:aspect-square md:min-h-[275px] md:p-7"
                    style={{
                      cursor: 'pointer',
                      background: 'linear-gradient(135deg, #aeb814 0%, #7c8609 100%)',
                    }}
                  >
                    <img
                      src="/marca-maiz.png"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      alt=""
                      aria-hidden="true"
                      className="tt-wm pointer-events-none absolute -bottom-7 -right-7 h-48 w-48 object-contain opacity-[0.19] select-none md:h-56 md:w-56"
                      style={{ filter: 'brightness(0) invert(1)' }}
                    />

                    <div className="relative z-10 hidden md:block md:h-6" />

                    <div className="relative z-10 my-1.5 md:my-0">
                      <h2
                        className="text-2xl font-black tracking-tight text-white md:text-3xl"
                        style={{ textShadow: '0 2px 10px rgba(0, 0, 0, 0.18)' }}
                      >
                        Registrar un abono
                      </h2>
                    </div>

                    <div
                      className="relative z-10 flex items-center justify-between border-t pt-2.5 md:pt-3.5"
                      style={{ borderColor: 'rgba(255, 255, 255, 0.26)' }}
                    >
                      <span className="text-sm font-extrabold text-white">
                        Subir comprobante ahora
                      </span>
                      <span
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-base font-black transition group-hover:translate-x-1 md:h-10 md:w-10 md:text-lg"
                        style={{ color: '#6b750a' }}
                      >
                        →
                      </span>
                    </div>
                  </button>
                </section>
              </div>
            )}

            {/* ============================================================ */}
            {/* FLUJO 1: NUEVA RESERVACIÓN PASO A PASO                       */}
            {/* ============================================================ */}
            {viewMode === 'client' && (
              <ClientPortal
                tours={orderedTours}
                tourDates={tourDates}
                reservations={reservations}
                mediaList={mediaList}
                promoCodes={promoCodes}
                activeBankAccountId={activeBankAccountId}
                activeTicketTemplateId={activeTicketTemplateId}
                mediaFocalPoints={mediaFocalPoints}
                onReservationCreated={loadAllData}
                onBackHome={navigateHome}
                navHistory={navHistory}
                onOpenCheckPortal={(folio, subMode = 'consult') =>
                  handleOpenCheckPortalWithQuery(folio, subMode)
                }
              />
            )}

            {/* ============================================================ */}
            {/* FLUJO 2 Y 3: CONSULTAR RESERVACIÓN / REGISTRAR ABONO         */}
            {/* ============================================================ */}
            {viewMode === 'check' && (
              <CheckReservation
                initialQuery={checkInitialQuery}
                initialMode={checkInitialMode}
                tours={orderedTours}
                tourDates={tourDates}
                reservations={reservations}
                promoCodes={promoCodes}
                mediaList={mediaList}
                activeTicketTemplateId={activeTicketTemplateId}
                activeBankAccountId={activeBankAccountId}
                onBackHome={navigateHome}
                navHistory={navHistory}
                onDataUpdated={loadAllData}
              />
            )}

            {/* ============================================================ */}
            {/* PANEL DE AGENCIA                                             */}
            {/* ============================================================ */}
            {viewMode === 'agency' && (
              <>
                {!session ? (
                  <div className="tt-step-enter mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
                    <h2 className="text-xl font-extrabold text-slate-900">
                      Acceso a Panel de Agencia
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      Inicia sesión con tu cuenta de administrador de {BRAND_INFO.agencyName}.
                    </p>

                    <form onSubmit={handleAgencyLogin} className="mt-5 space-y-3.5">
                      <div>
                        <label className="block text-xs font-bold text-slate-700">Correo</label>
                        <input
                          type="email"
                          required
                          value={loginEmail}
                          onChange={(e) => setLoginEmail(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700">Contraseña</label>
                        <input
                          type="password"
                          required
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                        />
                      </div>

                      {authError && (
                        <p className="text-xs font-semibold text-red-600">{authError}</p>
                      )}

                      <button
                        type="submit"
                        disabled={loggingIn}
                        className="w-full rounded-xl py-3 text-sm font-bold text-white disabled:opacity-60"
                        style={{ backgroundColor: BRAND_INFO.colors.royalBlue }}
                      >
                        {loggingIn ? 'Entrando...' : 'Iniciar sesión'}
                      </button>
                    </form>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleAgencyLogout}
                        className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        Cerrar sesión de agencia
                      </button>
                    </div>

                    <AgencyPanel
                      tours={orderedTours}
                      tourDates={tourDates}
                      reservations={reservations}
                      payments={payments}
                      mediaList={mediaList}
                      promoCodes={promoCodes}
                      activeBankAccountId={activeBankAccountId}
                      onChangeBankAccount={handleChangeBankAccount}
                      inclusionCatalog={inclusionCatalog}
                      onSaveInclusionCatalog={handleSaveInclusionCatalog}
                      activeTicketTemplateId={activeTicketTemplateId}
                      onChangeActiveTicketTemplate={handleChangeActiveTicketTemplate}
                      mediaFocalPoints={mediaFocalPoints}
                      onSaveMediaFocalPoints={handleSaveMediaFocalPoints}
                      onSaveTourOrder={handleSaveTourOrder}
                      navHistory={navHistory}
                      onRefreshAll={loadAllData}
                    />
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      {/* Pie de página moderno con redes sociales funcionales + verificación RNT SECTUR + acceso Agencia */}
      <footer className="relative z-10 mt-10 border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl space-y-5 px-4 py-7">
          <div className="flex flex-wrap items-center justify-between gap-5">
            {/* Identidad y RNT verificable */}
            <div className="space-y-2">
              <div className="h-12 w-[124px] overflow-hidden sm:h-14 sm:w-[146px]">
                <img
                  src="/logo-horizontal.png"
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = '/logo-tours-tehuacan.png';
                    e.currentTarget.style.transform = 'none';
                    e.currentTarget.style.objectFit = 'contain';
                  }}
                  alt={BRAND_INFO.agencyName}
                  className="h-full w-full object-cover"
                  style={{ transform: 'scale(1.21)', transformOrigin: 'center center' }}
                />
              </div>
              <p className="text-xs text-slate-500">
                Tehuacán, Puebla, México · {BRAND_INFO.slogan}
              </p>
              <button
                type="button"
                onClick={handleOpenRntModal}
                className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-900 transition hover:bg-emerald-100"
                style={{ cursor: 'pointer' }}
                title="Verificar Registro Nacional de Turismo en SECTUR"
              >
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-600" />
                <span>RNT: {SOCIAL_LINKS.rnt}</span>
                <span className="underline">Verificar en SECTUR ↗</span>
              </button>
            </div>

            {/* Links funcionales a redes sociales y contacto directo */}
            <div className="space-y-2">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                Síguenos y contáctanos
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={SOCIAL_LINKS.facebook}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                >
                  <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                    <path d="M22 12a10 10 0 1 0-11.56 9.88v-6.99H7.9V12h2.54V9.8c0-2.5 1.49-3.89 3.77-3.89 1.09 0 2.23.2 2.23.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56V12h2.78l-.44 2.89h-2.34v6.99A10 10 0 0 0 22 12z" />
                  </svg>
                  <span>Facebook</span>
                </a>

                <a
                  href={SOCIAL_LINKS.instagram}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-pink-300 hover:bg-pink-50 hover:text-pink-700"
                >
                  <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                    <path d="M7.75 2h8.5A5.75 5.75 0 0 1 22 7.75v8.5A5.75 5.75 0 0 1 16.25 22h-8.5A5.75 5.75 0 0 1 2 16.25v-8.5A5.75 5.75 0 0 1 7.75 2zm0 2A3.75 3.75 0 0 0 4 7.75v8.5A3.75 3.75 0 0 0 7.75 20h8.5A3.75 3.75 0 0 0 20 16.25v-8.5A3.75 3.75 0 0 0 16.25 4h-8.5zm9.5 1.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" />
                  </svg>
                  <span>Instagram</span>
                </a>

                <a
                  href={SOCIAL_LINKS.tiktok}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-slate-400 hover:bg-slate-900 hover:text-white"
                >
                  <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                    <path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6 0-1.72 1.66-3.01 3.37-2.48V9.66c-3.45-.46-6.47 2.22-6.47 5.64 0 3.33 2.76 5.7 5.69 5.7 3.14 0 5.69-2.55 5.69-5.7V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3s-1.88.09-3.24-1.48z" />
                  </svg>
                  <span>TikTok</span>
                </a>

                <a
                  href={SOCIAL_LINKS.whatsapp}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-600 hover:text-white"
                >
                  <span>WhatsApp</span>
                </a>

                <a
                  href={SOCIAL_LINKS.phoneHref}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
                >
                  <span>Llamar: {SOCIAL_LINKS.phoneDisplay}</span>
                </a>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-[11px] text-slate-500">
            <span>
              © {new Date().getFullYear()} {BRAND_INFO.agencyName}. Todos los derechos reservados.
            </span>
            <button
              type="button"
              onClick={handleOpenAgencyView}
              className="font-bold text-slate-500 underline hover:text-slate-900"
              style={{ cursor: 'pointer' }}
            >
              Acceso Agencia
            </button>
          </div>
        </div>
      </footer>

      {/* Modal amigable de verificación oficial RNT en SECTUR */}
      {rntModalOpen && (
        <div
          onClick={handleCloseRntModal}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="tt-step-enter w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-block rounded-full bg-emerald-100 px-3 py-0.5 text-[11px] font-extrabold text-emerald-800">
                  Agencia verificada ante SECTUR
                </span>
                <h3 className="mt-1.5 text-lg font-black text-slate-900">
                  Registro Nacional de Turismo (RNT)
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseRntModal}
                className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200"
              >
                Cerrar
              </button>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Folio oficial de {BRAND_INFO.agencyName}
              </p>
              <p className="mt-1 font-mono text-xl font-black tracking-wide text-slate-900">
                {SOCIAL_LINKS.rnt}
              </p>
            </div>

            <p className="text-xs leading-relaxed text-slate-600">
              Al presionar el botón de abajo, copiaremos nuestro folio automáticamente y abriremos el portal oficial de <strong>SECTUR</strong>. Solo elige <strong>Búsqueda por Folio</strong>, pega el número y presiona buscar.
            </p>

            {rntCopied && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                ✓ Folio {SOCIAL_LINKS.rnt} copiado al portapapeles y portal de SECTUR abierto.
              </div>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={handleCopyRntAndOpenSectur}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-emerald-700"
                style={{ cursor: 'pointer' }}
              >
                Copiar folio y abrir portal SECTUR ↗
              </button>
              <a
                href={SOCIAL_LINKS.secturUrl}
                target="_blank"
                rel="noreferrer"
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 text-center text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Solo abrir rnt-consulta.sectur.gob.mx
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
