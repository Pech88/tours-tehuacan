import React, { useEffect, useMemo, useState } from 'react';
import { supabase, BRAND_INFO, getBankAccountById } from '../lib/supabase';
import { calculateReservationPricing, formatMXN } from '../lib/pricing';

function normalizeCurp(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 18);
}

function isFutureOrTodayDate(dateStr) {
  if (!dateStr) return true;
  const todayStr = new Date().toISOString().slice(0, 10);
  return String(dateStr).slice(0, 10) >= todayStr;
}

export default function CheckReservation({
  initialQuery = '',
  activeBankAccountId = 'maria',
  onDataUpdated,
}) {
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [matches, setMatches] = useState([]);
  const [selectedReservation, setSelectedReservation] = useState(null);
  const [payments, setPayments] = useState([]);

  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Campos editables permitidos
  const [editEmail, setEditEmail] = useState('');
  const [editEmergencyContact, setEditEmergencyContact] = useState('');
  const [editAttendeeNames, setEditAttendeeNames] = useState([]);
  const [savingChanges, setSavingChanges] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');

  // Envío de nuevo abono
  const [abonoAmount, setAbonoAmount] = useState('');
  const [abonoFile, setAbonoFile] = useState(null);
  const [uploadingAbono, setUploadingAbono] = useState(false);
  const [abonoMessage, setAbonoMessage] = useState('');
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

  const selectReservationItem = async (res) => {
    setSelectedReservation(res);
    setEditEmail(res.email || '');
    setEditEmergencyContact(res.emergency_contact || '');

    const seatsCount = Number(res.seats) || (Number(res.adult_seats || 0) + Number(res.child_seats || 0)) || 1;
    const namesArr = Array.isArray(res.attendee_names) ? [...res.attendee_names] : [];
    while (namesArr.length < seatsCount) namesArr.push('');
    setEditAttendeeNames(namesArr.slice(0, seatsCount));

    setSaveMessage('');
    setAbonoMessage('');
    setAbonoAmount('');
    setAbonoFile(null);
    await loadPaymentsForReservation(res.id);
  };

  const handleSearch = async (e, overrideQuery) => {
    if (e) e.preventDefault();
    const raw = String(overrideQuery !== undefined ? overrideQuery : searchInput || '').trim();
    setSearchError('');
    setMatches([]);
    setSelectedReservation(null);
    setPayments([]);

    if (!raw) {
      setSearchError('Ingresa tu folio de reservación o tu CURP de 18 dígitos.');
      return;
    }

    setLoadingSearch(true);
    try {
      const upper = raw.toUpperCase();
      const looksLikeCurp = upper.length === 18 && !upper.startsWith('TT-');

      let query = supabase.from('reservations').select('*');

      if (looksLikeCurp) {
        query = query.ilike('curp', normalizeCurp(upper));
      } else {
        query = query.ilike('folio', upper);
      }

      const { data, error } = await query.order('created_at', { ascending: false });
      if (error) throw error;

      const activeUpcoming = (data || []).filter((r) =>
        isFutureOrTodayDate(r.selected_departure_date || r.departure_date)
      );

      if (activeUpcoming.length === 0) {
        setSearchError(
          'No se encontraron reservaciones vigentes para ese folio o CURP (solo se muestran viajes cuya fecha aún no ha pasado).'
        );
        return;
      }

      setMatches(activeUpcoming);
      if (activeUpcoming.length === 1) {
        await selectReservationItem(activeUpcoming[0]);
      }
    } catch (err) {
      setSearchError(err?.message || 'Error al buscar la reservación.');
    } finally {
      setLoadingSearch(false);
    }
  };

  useEffect(() => {
    if (initialQuery) {
      setSearchInput(initialQuery);
      handleSearch(null, initialQuery);
    }
  }, [initialQuery]);

  const pricingSummary = useMemo(() => {
    if (!selectedReservation) return null;
    return calculateReservationPricing({
      tour: {
        normal_price: selectedReservation.adult_unit_price || selectedReservation.total_amount || 0,
        client_price: selectedReservation.child_unit_price || selectedReservation.adult_unit_price || 0,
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
      setMatches((prev) => prev.map((item) => (item.id === data.id ? data : item)));
      setSaveMessage('Datos actualizados correctamente (asistentes, teléfono de emergencia y correo).');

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
    setAbonoMessage('');

    const amountNum = Number(abonoAmount);
    if (!amountNum || amountNum <= 0) {
      setAbonoMessage('Ingresa el monto del abono.');
      return;
    }

    if (!abonoFile) {
      setAbonoMessage('Selecciona el comprobante de tu abono.');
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

      setAbonoAmount('');
      setAbonoFile(null);
      setAbonoMessage(
        'Comprobante de abono enviado. Quedará en revisión y se sumará a tu saldo una vez que lo confirme la agencia.'
      );

      await loadPaymentsForReservation(selectedReservation.id);
      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      setAbonoMessage(err?.message || 'Error al enviar el comprobante de abono.');
    } finally {
      setUploadingAbono(false);
    }
  };

  return (
    <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div>
        <h2 className="text-xl font-extrabold text-slate-900">Consultar reservación y abonos</h2>
        <p className="text-sm text-slate-600">
          Busca con tu <strong>folio</strong> o con tu <strong>CURP</strong> para ver tus viajes vigentes, actualizar datos permitidos o enviar comprobantes de abono.
        </p>
      </div>

      <form onSubmit={(e) => handleSearch(e)} className="flex flex-wrap gap-2">
        <input
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value.toUpperCase())}
          placeholder="Ej. TT-2026-123456 o tu CURP de 18 caracteres"
          className="min-w-[240px] flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm uppercase"
        />
        <button
          type="submit"
          disabled={loadingSearch}
          className="rounded-xl px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60"
          style={{ backgroundColor: BRAND_INFO.colors.royalBlue }}
        >
          {loadingSearch ? 'Buscando...' : 'Buscar reservación'}
        </button>
      </form>

      {searchError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm font-medium text-amber-800">
          {searchError}
        </div>
      )}

      {/* Selector cuando hay más de una reservación vigente con la misma CURP */}
      {matches.length > 1 && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-sm font-bold text-slate-800">
            Encontramos {matches.length} reservaciones vigentes para esta CURP. Selecciona cuál deseas ver o modificar:
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {matches.map((m) => {
              const isCurrent = selectedReservation?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => selectReservationItem(m)}
                  className={`rounded-xl border p-3 text-left text-sm transition ${
                    isCurrent ? 'border-2 bg-white shadow-sm' : 'border-slate-200 bg-white hover:bg-slate-100/60'
                  }`}
                  style={{ borderColor: isCurrent ? BRAND_INFO.colors.royalBlue : undefined }}
                >
                  <p className="font-bold text-slate-900">{m.tour_title}</p>
                  <p className="text-xs text-slate-600">
                    Folio: <strong>{m.folio}</strong> · Fecha: <strong>{m.selected_departure_date || m.departure_date || 'Por confirmar'}</strong>
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Detalle, edición y envío de abonos */}
      {selectedReservation && (
        <div className="space-y-6 border-t pt-6">
          <div className="grid gap-4 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <span className="text-xs text-slate-500">Folio</span>
              <p className="font-mono text-base font-extrabold text-slate-900">{selectedReservation.folio}</p>
            </div>
            <div>
              <span className="text-xs text-slate-500">Viaje y fecha</span>
              <p className="text-sm font-bold text-slate-900">{selectedReservation.tour_title}</p>
              <p className="text-xs text-slate-600">{selectedReservation.selected_departure_date || selectedReservation.departure_date}</p>
            </div>
            <div>
              <span className="text-xs text-slate-500">Total / Abonado</span>
              <p className="text-sm font-bold text-slate-900">
                {formatMXN(effectiveTotal)} / <span className="text-emerald-700">{formatMXN(effectivePaid)}</span>
              </p>
            </div>
            <div>
              <span className="text-xs text-slate-500">Por liquidar</span>
              <p className="text-base font-extrabold" style={{ color: BRAND_INFO.colors.orange }}>
                {formatMXN(remainingAmount)}
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Formulario de edición permitida */}
            <form onSubmit={handleSaveAllowedEdits} className="space-y-4 rounded-2xl border border-slate-200 p-4">
              <h3 className="text-base font-extrabold text-slate-900">
                Modificar datos permitidos
              </h3>
              <p className="text-xs text-slate-500">
                Solo puedes actualizar nombres de asistentes, teléfono de emergencia y correo electrónico.
              </p>

              <div>
                <label className="block text-xs font-bold text-slate-700">Correo electrónico</label>
                <input
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700">Teléfono / contacto de emergencia</label>
                <input
                  type="text"
                  required
                  value={editEmergencyContact}
                  onChange={(e) => setEditEmergencyContact(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">Nombres de asistentes</label>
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
                    }}
                    placeholder={`Asistente ${idx + 1}`}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                ))}
              </div>

              {saveMessage && (
                <p className="text-xs font-semibold text-slate-800">{saveMessage}</p>
              )}

              <button
                type="submit"
                disabled={savingChanges}
                className="w-full rounded-xl py-2.5 text-sm font-bold text-white disabled:opacity-60"
                style={{ backgroundColor: BRAND_INFO.colors.royalBlue }}
              >
                {savingChanges ? 'Guardando cambios...' : 'Guardar cambios de reservación'}
              </button>
            </form>

            {/* Formulario de nuevo abono e historial */}
            <div className="space-y-4 rounded-2xl border border-slate-200 p-4">
              <h3 className="text-base font-extrabold text-slate-900">Enviar comprobante de abono</h3>

              {activeBankAccount && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                  <p className="font-bold text-slate-900">
                    Cuenta activa para abonos ({activeBankAccount.bank})
                  </p>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-500">Titular</span>
                        <p className="font-bold text-slate-900">{activeBankAccount.holder}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyBankField(activeBankAccount.holder, 'holder')}
                        className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                        style={{
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          backgroundColor: copiedBankField === 'holder' ? '#059669' : '#f8fafc',
                          borderColor: copiedBankField === 'holder' ? '#059669' : '#cbd5e1',
                          color: copiedBankField === 'holder' ? '#ffffff' : '#334155',
                        }}
                      >
                        {copiedBankField === 'holder' ? '✓ Nombre copiado' : 'Copiar nombre'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-500">TARJETA</span>
                        <p className="font-mono font-bold text-slate-900">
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
                          backgroundColor: copiedBankField === 'card' ? '#059669' : '#f8fafc',
                          borderColor: copiedBankField === 'card' ? '#059669' : '#cbd5e1',
                          color: copiedBankField === 'card' ? '#ffffff' : '#334155',
                        }}
                      >
                        {copiedBankField === 'card' ? '✓ Tarjeta copiada' : 'Copiar tarjeta'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-500">CLABE</span>
                        <p className="font-mono font-bold text-slate-900">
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
                          backgroundColor: copiedBankField === 'clabe' ? '#059669' : '#f8fafc',
                          borderColor: copiedBankField === 'clabe' ? '#059669' : '#cbd5e1',
                          color: copiedBankField === 'clabe' ? '#ffffff' : '#334155',
                        }}
                      >
                        {copiedBankField === 'clabe' ? '✓ CLABE copiada' : 'Copiar CLABE'}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700">
                    <p className="font-bold text-slate-900">Para depósitos en cajero BANORTE:</p>
                    <p className="font-mono font-semibold text-slate-800">
                      Cuenta Banorte No. {activeBankAccount.accountNumber}
                    </p>
                  </div>
                </div>
              )}

              <form onSubmit={handleUploadAbono} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700">Monto del abono ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={abonoAmount}
                    onChange={(e) => setAbonoAmount(e.target.value)}
                    placeholder="Ej. 500"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700">Comprobante (imagen o PDF)</label>
                  <input
                    type="file"
                    required
                    accept="image/*,application/pdf"
                    onChange={(e) => setAbonoFile(e.target.files?.[0] || null)}
                    className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm"
                  />
                </div>

                {abonoMessage && (
                  <p className="text-xs font-semibold text-slate-800">{abonoMessage}</p>
                )}

                <button
                  type="submit"
                  disabled={uploadingAbono}
                  className="w-full rounded-xl py-2.5 text-sm font-bold text-white disabled:opacity-60"
                  style={{ backgroundColor: BRAND_INFO.colors.orange }}
                >
                  {uploadingAbono ? 'Enviando abono...' : 'Enviar comprobante de abono'}
                </button>
              </form>

              <div className="border-t pt-3">
                <p className="mb-2 text-xs font-bold uppercase text-slate-600">
                  Comprobantes enviados en esta reservación
                </p>
                {payments.length === 0 ? (
                  <p className="text-xs text-slate-500">Aún no hay abonos adicionales registrados.</p>
                ) : (
                  <div className="space-y-2">
                    {payments.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-900">
                            {formatMXN(p.status === 'confirmed' ? p.confirmed_amount : p.reported_amount)}
                          </span>
                          <span className="ml-2 text-slate-500">({p.payment_type})</span>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 font-bold ${
                            p.status === 'confirmed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : p.status === 'rejected'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {p.status === 'confirmed'
                            ? 'Confirmado'
                            : p.status === 'rejected'
                            ? 'Rechazado'
                            : 'Pendiente'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}