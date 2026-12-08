import React, { useCallback, useEffect, useState } from 'react';
import { supabase, BRAND_INFO } from './lib/supabase';
import { DEFAULT_INCLUSIONS } from './lib/pricing';
import ClientPortal from './components/ClientPortal';
import CheckReservation from './components/CheckReservation';
import AgencyPanel from './components/AgencyPanel';

export default function ToursTehuacanApp() {
  const [viewMode, setViewMode] = useState('client'); // 'client' | 'check' | 'agency'
  const [checkInitialQuery, setCheckInitialQuery] = useState('');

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
                new Set([...DEFAULT_INCLUSIONS, ...parsed.map((x) => String(x || '').trim()).filter(Boolean)])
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

  const handleOpenCheckPortalWithQuery = (queryValue = '') => {
    setCheckInitialQuery(queryValue);
    setViewMode('check');
    window.scrollTo({ top: 0, behavior: 'smooth' });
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

    if (error) {
      return { synced: false, error };
    }
    return { synced: true };
  };

  const handleSaveInclusionCatalog = async (nextList) => {
    const cleaned = Array.from(
      new Set([...DEFAULT_INCLUSIONS, ...(nextList || []).map((x) => String(x || '').trim()).filter(Boolean)])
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

    if (error) {
      return { synced: false, error };
    }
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

    if (error) {
      return { synced: false, error };
    }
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

    if (error) {
      return { synced: false, error };
    }
    return { synced: true };
  };

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: BRAND_INFO.colors.grayBg, color: BRAND_INFO.colors.black }}
    >
      {/* Encabezado oficial */}
      <header className="border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div
            onClick={() => {
              setViewMode('client');
              setCheckInitialQuery('');
            }}
            className="flex cursor-pointer items-center gap-3"
          >
            <img
              src="/logo-tours-tehuacan.png"
              alt={BRAND_INFO.agencyName}
              className="h-12 w-auto object-contain"
            />
            <div>
              <p className="text-base font-extrabold leading-tight text-slate-900">
                {BRAND_INFO.agencyName}
              </p>
              <p
                className="text-[11px] font-bold tracking-wide"
                style={{ color: BRAND_INFO.colors.royalBlue }}
              >
                {BRAND_INFO.slogan} · RNT {BRAND_INFO.rnt}
              </p>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setViewMode('client')}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                viewMode === 'client'
                  ? 'text-white'
                  : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
              }`}
              style={{
                backgroundColor: viewMode === 'client' ? BRAND_INFO.colors.royalBlue : undefined,
              }}
            >
              Viajes y Reservación
            </button>

            <button
              type="button"
              onClick={() => handleOpenCheckPortalWithQuery('')}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                viewMode === 'check'
                  ? 'text-white'
                  : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
              style={{
                backgroundColor: viewMode === 'check' ? BRAND_INFO.colors.orange : undefined,
              }}
            >
              Consultar reservación y abonos
            </button>
          </nav>
        </div>
      </header>

      {/* Contenido principal */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        {loadingData && tours.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-semibold text-slate-600">
            Cargando información de {BRAND_INFO.agencyName}...
          </div>
        ) : (
          <>
            {viewMode === 'client' && (
              <ClientPortal
                tours={tours}
                tourDates={tourDates}
                reservations={reservations}
                mediaList={mediaList}
                promoCodes={promoCodes}
                activeBankAccountId={activeBankAccountId}
                activeTicketTemplateId={activeTicketTemplateId}
                mediaFocalPoints={mediaFocalPoints}
                onReservationCreated={loadAllData}
                onOpenCheckPortal={(folio) => handleOpenCheckPortalWithQuery(folio)}
              />
            )}

            {viewMode === 'check' && (
              <CheckReservation
                initialQuery={checkInitialQuery}
                activeBankAccountId={activeBankAccountId}
                onDataUpdated={loadAllData}
              />
            )}

            {viewMode === 'agency' && (
              <>
                {!session ? (
                  <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <h2 className="text-lg font-extrabold text-slate-900">
                      Acceso a Panel de Agencia
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      Inicia sesión con tu cuenta de administrador de {BRAND_INFO.agencyName}.
                    </p>

                    <form onSubmit={handleAgencyLogin} className="mt-4 space-y-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700">Correo</label>
                        <input
                          type="email"
                          required
                          value={loginEmail}
                          onChange={(e) => setLoginEmail(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700">Contraseña</label>
                        <input
                          type="password"
                          required
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                        />
                      </div>

                      {authError && (
                        <p className="text-xs font-semibold text-red-600">{authError}</p>
                      )}

                      <button
                        type="submit"
                        disabled={loggingIn}
                        className="w-full rounded-xl py-2.5 text-sm font-bold text-white disabled:opacity-60"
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
                      tours={tours}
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
                      onRefreshAll={loadAllData}
                    />
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      {/* Pie de página con acceso discreto a Agencia */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 text-xs text-slate-600">
          <div>
            <span className="font-bold text-slate-800">{BRAND_INFO.agencyName}</span> · Tel/WhatsApp:{' '}
            <strong>{BRAND_INFO.whatsapp}</strong> · Facebook: <strong>{BRAND_INFO.facebook}</strong> · RNT:{' '}
            <strong>{BRAND_INFO.rnt}</strong>
          </div>
          <button
            type="button"
            onClick={() => {
              setViewMode('agency');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="font-bold text-slate-700 underline hover:text-slate-900"
          >
            Agencia
          </button>
        </div>
      </footer>
    </div>
  );
}