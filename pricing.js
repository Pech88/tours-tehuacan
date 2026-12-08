export const LODGING_INCLUSION_LABEL =
  'Hospedaje (habitaciones privadas para un mínimo de 2 personas por habitación)';

export const DEFAULT_INCLUSIONS = [
  'Transporte redondo',
  'Traslados',
  'Operador certificado',
  'Seguro a bordo del transporte',
  'Anfitriones/coordinadores',
  'Entradas',
  LODGING_INCLUSION_LABEL,
];

export function formatMXN(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function isLodgingInclusion(text) {
  return String(text || '').toLowerCase().includes('hospedaje');
}

export function tourHasLodging(tour) {
  if (!tour) return false;
  if (Boolean(tour.has_lodging)) return true;
  if (Array.isArray(tour.inclusions)) {
    return tour.inclusions.some(isLodgingInclusion);
  }
  return false;
}

export function normalizeTourPackages(tour) {
  if (!tour) return [];
  const defaultIncludesLodging = tourHasLodging(tour);
  const rawPackages = Array.isArray(tour.packages) ? tour.packages : [];
  if (rawPackages.length > 0) {
    return rawPackages.map((pkg, idx) => {
      const normalPrice = Math.max(0, Number(pkg?.normal_price ?? pkg?.price ?? 0) || 0);
      const clientPrice = Math.max(
        0,
        Number(pkg?.client_price ?? pkg?.normal_price ?? pkg?.price ?? 0) || 0
      );
      const minDeposit = Math.max(0, Number(pkg?.min_deposit_per_seat ?? 0) || 0);
      const includesLodging =
        defaultIncludesLodging &&
        (pkg?.includes_lodging === undefined || pkg?.includes_lodging === null
          ? true
          : Boolean(pkg.includes_lodging));
      return {
        id: String(pkg?.id || `pkg_${idx + 1}`),
        name: String(pkg?.name || (rawPackages.length === 1 ? 'Tarifa general' : `Paquete ${idx + 1}`)).trim(),
        normal_price: normalPrice,
        client_price: clientPrice,
        min_deposit_per_seat: minDeposit,
        includes_lodging: includesLodging,
      };
    });
  }

  const normalPrice = Math.max(0, Number(tour.normal_price ?? tour.price ?? 0) || 0);
  const clientPrice = Math.max(
    0,
    Number(tour.client_price ?? tour.normal_price ?? tour.price ?? 0) || 0
  );
  const minDeposit = Math.max(0, Number(tour.min_deposit_per_seat ?? 0) || 0);

  return [
    {
      id: 'default',
      name: 'Tarifa general',
      normal_price: normalPrice,
      client_price: clientPrice,
      min_deposit_per_seat: minDeposit,
      includes_lodging: defaultIncludesLodging,
    },
  ];
}

export function getTourDisplayPrices(tour) {
  const packages = normalizeTourPackages(tour);
  if (packages.length === 0) {
    return {
      minNormalPrice: 0,
      maxNormalPrice: 0,
      minClientPrice: 0,
      hasMultiplePackages: false,
      packages: [],
    };
  }
  const normals = packages.map((p) => p.normal_price);
  const clients = packages.map((p) => p.client_price);
  return {
    minNormalPrice: Math.min(...normals),
    maxNormalPrice: Math.max(...normals),
    minClientPrice: Math.min(...clients),
    hasMultiplePackages: packages.length > 1,
    packages,
  };
}

export function calculateChildUnitPrice({
  normalPrice = 0,
  clientPrice = 0,
  hasLodging = false,
  lodgingCostPerPerson = 0,
}) {
  const norm = Math.max(0, Number(normalPrice) || 0);
  const cli = Math.max(0, Number(clientPrice || normalPrice) || 0);
  const lodgingCost = Math.max(0, Number(lodgingCostPerPerson) || 0);
  if (hasLodging) {
    return Math.max(0, norm - lodgingCost);
  }
  return cli;
}

export function getSingleAdultLodgingPolicy({
  hasLodging = false,
  adults = 0,
  totalPeople = 0,
}) {
  if (!hasLodging) return null;
  const adultCount = Math.max(0, Math.floor(Number(adults) || 0));
  const peopleCount = Math.max(0, Math.floor(Number(totalPeople) || 0));

  if (adultCount === 1 && peopleCount === 1) {
    return 'solo_shared_only';
  }
  if (adultCount === 1 && peopleCount === 2) {
    return 'shared_or_private';
  }
  return null;
}

export function calculateExtraLodging({
  hasLodging = false,
  lodgingCostPerPerson = 0,
  adults = 0,
  totalPeople = 0,
  roomsCount = 0,
  singleAdultRoomMode = 'shared',
}) {
  if (!hasLodging) {
    return {
      singleAdultPolicy: null,
      roomsCount: 0,
      requiredAdultShares: 0,
      coveredFullRooms: 0,
      extraLodgingShares: 0,
      extraFullRooms: 0,
      extraLodgingAmount: 0,
      label: '',
    };
  }

  const adultCount = Math.max(0, Math.floor(Number(adults) || 0));
  const peopleCount = Math.max(0, Math.floor(Number(totalPeople) || 0));
  const unitCost = Math.max(0, Number(lodgingCostPerPerson) || 0);
  const singleAdultPolicy = getSingleAdultLodgingPolicy({
    hasLodging,
    adults: adultCount,
    totalPeople: peopleCount,
  });

  // Caso 1: 1 adulto solo -> únicamente aviso de habitación compartida (sin cargo extra)
  if (singleAdultPolicy === 'solo_shared_only') {
    return {
      singleAdultPolicy,
      roomsCount: 1,
      requiredAdultShares: 1,
      coveredFullRooms: 0,
      extraLodgingShares: 0,
      extraFullRooms: 0,
      extraLodgingAmount: 0,
      label: '',
    };
  }

  // Caso 2: 1 adulto + 1 menor (en piernas o <10) -> elige compartida ($0) o privada (+1 × hospedaje)
  if (singleAdultPolicy === 'shared_or_private') {
    const wantsPrivate = singleAdultRoomMode === 'private';
    const extraShares = wantsPrivate ? 1 : 0;
    const extraAmount = extraShares * unitCost;
    return {
      singleAdultPolicy,
      roomsCount: 1,
      requiredAdultShares: wantsPrivate ? 2 : 1,
      coveredFullRooms: 0,
      extraLodgingShares: extraShares,
      extraFullRooms: extraShares / 2,
      extraLodgingAmount: extraAmount,
      label: wantsPrivate
        ? `Diferencia para habitación privada (1 × ${formatMXN(unitCost)})`
        : '',
    };
  }

  const rooms = Math.max(0, Math.floor(Number(roomsCount) || 0));
  const requiredAdultShares = rooms * 2;
  const coveredFullRooms = Math.floor(adultCount / 2);
  const extraLodgingShares = Math.max(0, requiredAdultShares - adultCount);
  const extraFullRooms = extraLodgingShares / 2;
  const extraLodgingAmount = extraLodgingShares * unitCost;

  let label = '';
  if (extraLodgingShares > 0) {
    if (extraLodgingShares % 2 === 0) {
      const fullCount = extraLodgingShares / 2;
      label = `${fullCount} habitación${fullCount === 1 ? '' : 'es'} extra (${extraLodgingShares} × ${formatMXN(unitCost)})`;
    } else if (extraLodgingShares === 1) {
      label = `Diferencia de hospedaje para habitación privada (1 × ${formatMXN(unitCost)})`;
    } else {
      label = `Hospedaje extra (${extraLodgingShares} personas × ${formatMXN(unitCost)})`;
    }
  }

  return {
    singleAdultPolicy: null,
    roomsCount: rooms,
    requiredAdultShares,
    coveredFullRooms,
    extraLodgingShares,
    extraFullRooms,
    extraLodgingAmount,
    label,
  };
}

export function calculateMultiPackagePricing({
  tour,
  packageCounts = {},
  lapInfants = 0,
  hasValidPromoCode = false,
  promoCodeObj = null,
  totalPaid = 0,
  roomsCount = null,
  singleAdultRoomMode = 'shared',
}) {
  const packages = normalizeTourPackages(tour);
  const hasLodging = tourHasLodging(tour);
  const lodgingCostPerPerson = hasLodging
    ? Math.max(0, Number(tour?.lodging_cost_per_person) || 0)
    : 0;

  const normalizedPromo = promoCodeObj ? normalizePromoCode(promoCodeObj) : null;
  const appliesClientPrice = normalizedPromo
    ? normalizedPromo.benefit_type === 'client_price' ||
      normalizedPromo.benefit_type === 'client_plus_discount'
    : Boolean(hasValidPromoCode);
  const promoDiscountPerSeat =
    normalizedPromo &&
    (normalizedPromo.benefit_type === 'fixed_discount' ||
      normalizedPromo.benefit_type === 'client_plus_discount')
      ? Math.max(0, Number(normalizedPromo.discount_amount) || 0)
      : 0;

  let adults = 0;
  let children = 0;
  let lodgingAdults = 0;
  let lodgingChildren = 0;
  let adultsSubtotal = 0;
  let childrenSubtotal = 0;
  let totalAmount = 0;
  let minDepositTotal = 0;

  const lines = packages.map((pkg) => {
    const entry = packageCounts[pkg.id] || {};
    const pkgAdults = Math.max(0, Number(entry.adults) || 0);
    const pkgChildren = Math.max(0, Number(entry.children) || 0);
    const pkgSeats = pkgAdults + pkgChildren;
    const pkgIncludesLodging = hasLodging && pkg.includes_lodging !== false;

    const adultUnitPrice = appliesClientPrice ? pkg.client_price : pkg.normal_price;
    const childUnitPrice = calculateChildUnitPrice({
      normalPrice: pkg.normal_price,
      clientPrice: pkg.client_price,
      hasLodging: pkgIncludesLodging,
      lodgingCostPerPerson,
    });

    const pkgAdultsSubtotal = pkgAdults * adultUnitPrice;
    const pkgChildrenSubtotal = pkgChildren * childUnitPrice;
    const pkgSubtotal = pkgAdultsSubtotal + pkgChildrenSubtotal;
    const pkgDeposit = pkgSeats * pkg.min_deposit_per_seat;

    adults += pkgAdults;
    children += pkgChildren;
    if (pkgIncludesLodging) {
      lodgingAdults += pkgAdults;
      lodgingChildren += pkgChildren;
    }
    adultsSubtotal += pkgAdultsSubtotal;
    childrenSubtotal += pkgChildrenSubtotal;
    totalAmount += pkgSubtotal;
    minDepositTotal += pkgDeposit;

    return {
      package_id: pkg.id,
      package_name: pkg.name,
      includes_lodging: pkgIncludesLodging,
      normal_price: pkg.normal_price,
      client_price: pkg.client_price,
      min_deposit_per_seat: pkg.min_deposit_per_seat,
      adults: pkgAdults,
      children: pkgChildren,
      seats: pkgSeats,
      adult_unit_price: adultUnitPrice,
      child_unit_price: childUnitPrice,
      adults_subtotal: pkgAdultsSubtotal,
      children_subtotal: pkgChildrenSubtotal,
      subtotal: pkgSubtotal,
      deposit_subtotal: pkgDeposit,
    };
  });

  const activeLines = lines.filter((l) => l.seats > 0);
  const infants = Math.max(0, Number(lapInfants) || 0);
  const totalSeats = adults + children;
  const totalPeople = totalSeats + infants;

  const lodgingSeats = lodgingAdults + lodgingChildren;
  const hasActiveLodging = hasLodging && lodgingSeats > 0;
  const lodgingInfants = hasActiveLodging ? infants : 0;
  const lodgingTotalPeople = lodgingSeats + lodgingInfants;

  const effectiveRoomsCount = hasActiveLodging
    ? roomsCount !== null && roomsCount !== undefined
      ? Math.max(0, Math.floor(Number(roomsCount) || 0))
      : lodgingTotalPeople >= 2
      ? Math.ceil(lodgingTotalPeople / 4)
      : 0
    : 0;

  const extraLodging = calculateExtraLodging({
    hasLodging: hasActiveLodging,
    lodgingCostPerPerson,
    adults: lodgingAdults,
    totalPeople: lodgingTotalPeople,
    roomsCount: effectiveRoomsCount,
    singleAdultRoomMode,
  });

  const seatsSubtotal = totalAmount;
  const promoDiscountTotal =
    promoDiscountPerSeat > 0 && totalSeats > 0
      ? Math.min(seatsSubtotal, totalSeats * promoDiscountPerSeat)
      : 0;
  const grandTotal =
    Math.max(0, seatsSubtotal - promoDiscountTotal) + extraLodging.extraLodgingAmount;
  const effectiveMinDeposit =
    grandTotal > 0 ? Math.min(minDepositTotal, grandTotal) : minDepositTotal;
  const paid = Math.max(0, Number(totalPaid) || 0);
  const remainingAmount = Math.max(0, grandTotal - paid);

  const primaryLine = activeLines[0] || lines[0] || null;
  const primaryPkg = packages[0] || null;

  return {
    packages,
    lines,
    activeLines,
    hasMultiplePackages: packages.length > 1,
    hasLodging,
    hasActiveLodging,
    lodgingCostPerPerson,
    appliesClientPrice,
    promoDiscountPerSeat,
    promoDiscountTotal,
    adults,
    children,
    infants,
    totalSeats,
    totalPeople,
    lodgingAdults,
    lodgingChildren,
    lodgingSeats,
    lodgingInfants,
    lodgingTotalPeople,
    singleAdultPolicy: extraLodging.singleAdultPolicy,
    roomsCount: extraLodging.roomsCount,
    coveredFullRooms: extraLodging.coveredFullRooms,
    requiredAdultShares: extraLodging.requiredAdultShares,
    extraLodgingShares: extraLodging.extraLodgingShares,
    extraFullRooms: extraLodging.extraFullRooms,
    extraLodgingAmount: extraLodging.extraLodgingAmount,
    extraLodgingLabel: extraLodging.label,
    normalPrice: primaryPkg?.normal_price ?? 0,
    clientPrice: primaryPkg?.client_price ?? 0,
    adultUnitPrice: primaryLine?.adult_unit_price ?? 0,
    childUnitPrice: primaryLine?.child_unit_price ?? 0,
    adultsSubtotal,
    childrenSubtotal,
    seatsSubtotal,
    totalAmount: grandTotal,
    minDepositTotal: effectiveMinDeposit,
    totalPaid: paid,
    remainingAmount,
  };
}

// Compatibilidad con CheckReservation y llamadas simples de 1 paquete
export function calculateReservationPricing({
  tour,
  adultSeats = 0,
  childSeats = 0,
  lapInfants = 0,
  hasValidPromoCode = false,
  totalPaid = 0,
  packageCounts = null,
}) {
  if (packageCounts) {
    return calculateMultiPackagePricing({
      tour,
      packageCounts,
      lapInfants,
      hasValidPromoCode,
      totalPaid,
    });
  }

  const packages = normalizeTourPackages(tour);
  const firstId = packages[0]?.id || 'default';
  return calculateMultiPackagePricing({
    tour,
    packageCounts: {
      [firstId]: {
        adults: Math.max(0, Number(adultSeats) || 0),
        children: Math.max(0, Number(childSeats) || 0),
      },
    },
    lapInfants,
    hasValidPromoCode,
    totalPaid,
  });
}

// Cupo ocupado y disponible por fecha
export function getOccupiedSeatsForDate(dateObj, reservations = []) {
  if (!dateObj || !Array.isArray(reservations)) return 0;
  return reservations.reduce((sum, res) => {
    const st = String(res?.status || '').trim().toLowerCase();
    if (st === 'cancelada' || st === 'cancelled' || st === 'rechazada') {
      return sum;
    }

    const matchesById =
      res?.tour_date_id && String(res.tour_date_id) === String(dateObj.id);
    const matchesByTourAndDate =
      !res?.tour_date_id &&
      String(res?.tour_id) === String(dateObj.tour_id) &&
      String(res?.selected_departure_date || res?.departure_date || '').slice(0, 10) ===
        String(dateObj.departure_date || '').slice(0, 10);

    if (!matchesById && !matchesByTourAndDate) return sum;

    const seats =
      Number(res.seats) ||
      (Number(res.adult_seats || 0) + Number(res.child_seats || 0)) ||
      0;
    return sum + Math.max(0, seats);
  }, 0);
}

export function getDateCapacityInfo(dateObj, reservations = []) {
  const totalSeats = Number(dateObj?.total_seats) || 0;
  const occupiedSeats = getOccupiedSeatsForDate(dateObj, reservations);
  const hasLimit = totalSeats > 0;
  const availableSeats = hasLimit ? Math.max(0, totalSeats - occupiedSeats) : null;
  const isSoldOut = hasLimit && availableSeats <= 0;
  return {
    totalSeats,
    occupiedSeats,
    availableSeats,
    hasLimit,
    isSoldOut,
  };
}

// Acomodo de habitaciones privadas (mínimo 2 personas, máximo 4 personas incluyendo niños en piernas)
export function getRoomTypeLabel(occupancy) {
  const n = Number(occupancy) || 0;
  if (n === 2) return 'Doble (2 personas)';
  if (n === 3) return 'Triple (3 personas)';
  if (n === 4) return 'Cuádruple (4 personas)';
  return `${n} persona(s)`;
}

export function buildDefaultRoomArrangement(totalPeople) {
  const total = Math.max(0, Math.floor(Number(totalPeople) || 0));
  if (total < 2) return [];

  const roomCount = Math.ceil(total / 4);
  const base = Math.floor(total / roomCount);
  const remainder = total % roomCount;

  const rooms = [];
  for (let i = 0; i < roomCount; i += 1) {
    const occupancy = base + (i < remainder ? 1 : 0);
    rooms.push({
      room_number: i + 1,
      occupancy,
      notes: '',
    });
  }
  return rooms;
}

export function validateRoomArrangement(rooms = [], totalPeople = 0, adults = null) {
  const total = Math.max(0, Math.floor(Number(totalPeople) || 0));
  const adultCount = adults === null || adults === undefined ? null : Math.max(0, Math.floor(Number(adults) || 0));

  if (adultCount === 1 && total === 1) {
    return {
      valid: true,
      assignedPeople: 1,
      minRooms: 1,
      maxRooms: 1,
      error: '',
    };
  }

  if (adultCount === 1 && total === 2) {
    return {
      valid: true,
      assignedPeople: total,
      minRooms: 1,
      maxRooms: 1,
      error: '',
    };
  }

  if (total < 2) {
    return {
      valid: false,
      assignedPeople: 0,
      minRooms: 1,
      maxRooms: 1,
      error:
        adultCount === 0 && total === 1
          ? 'Un menor no puede reservar hospedaje sin al menos 1 adulto acompañante.'
          : 'Selecciona al menos 1 asiento de adulto para continuar.',
    };
  }

  const minRooms = Math.ceil(total / 4);
  const maxRooms = Math.floor(total / 2);

  if (!Array.isArray(rooms) || rooms.length === 0) {
    return {
      valid: false,
      assignedPeople: 0,
      minRooms,
      maxRooms,
      error: 'Configura al menos 1 habitación para tus acompañantes.',
    };
  }

  let assignedPeople = 0;
  for (let i = 0; i < rooms.length; i += 1) {
    const occ = Number(rooms[i]?.occupancy) || 0;
    if (occ < 2 || occ > 4) {
      return {
        valid: false,
        assignedPeople,
        minRooms,
        maxRooms,
        error: `La Habitación ${i + 1} debe tener mínimo 2 y máximo 4 personas (incluyendo niños en piernas).`,
      };
    }
    assignedPeople += occ;
  }

  if (assignedPeople !== total) {
    return {
      valid: false,
      assignedPeople,
      minRooms,
      maxRooms,
      error: `Hay ${assignedPeople} persona(s) acomodada(s), pero en total viajan ${total} persona(s) (contando niños en piernas). Ajusta las habitaciones hasta completar ${total}.`,
    };
  }

  return {
    valid: true,
    assignedPeople,
    minRooms,
    maxRooms,
    error: '',
  };
}

export function formatRoomArrangementSummary(rooms = [], extraLodgingAmount = 0, extraLodgingLabel = '') {
  if (!Array.isArray(rooms) || rooms.length === 0) return '';
  const parts = rooms.map((r, idx) => {
    const occ = Number(r?.occupancy) || 0;
    const shortType = occ === 2 ? 'Doble' : occ === 3 ? 'Triple' : occ === 4 ? 'Cuádruple' : `${occ} pers.`;
    const note = String(r?.notes || '').trim();
    return `Hab. ${idx + 1}: ${shortType} (${occ} pers.)${note ? ` [${note}]` : ''}`;
  });
  const baseText = `${rooms.length} habitación${rooms.length === 1 ? '' : 'es'} · ${parts.join(' | ')}`;
  if (Number(extraLodgingAmount) > 0) {
    return `${baseText} · Cargo extra: +${formatMXN(extraLodgingAmount)}${extraLodgingLabel ? ` (${extraLodgingLabel})` : ''}`;
  }
  return baseText;
}

export function formatPackageSelectionsSummary(packageSelections = []) {
  if (!Array.isArray(packageSelections) || packageSelections.length === 0) return '';
  return packageSelections
    .filter((item) => (Number(item?.adults) || 0) + (Number(item?.children) || 0) > 0)
    .map((item) => {
      const counts = [];
      if (Number(item.adults) > 0) counts.push(`${item.adults} adulto(s)`);
      if (Number(item.children) > 0) counts.push(`${item.children} niño(s)`);
      return `${item.package_name}: ${counts.join(', ')}`;
    })
    .join(' | ');
}
// ============================================================================
// Códigos de viajero (vigencia, límite de lugares, tour específico y beneficios)
// ============================================================================
export const FALLBACK_PROMO_CODES = ['CLIENTE', 'TEHUACAN10', 'VIP15'];

export const PROMO_BENEFIT_OPTIONS = [
  { id: 'client_price', label: 'Precio de cliente (tarifa especial del viaje)' },
  { id: 'fixed_discount', label: 'Descuento fijo por asiento ($ sobre precio normal)' },
  { id: 'client_plus_discount', label: 'Precio de cliente + descuento fijo extra por asiento ($)' },
];

export function getLocalTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizePromoCode(pc) {
  if (!pc) return null;
  const benefitType =
    pc.benefit_type === 'fixed_discount' || pc.benefit_type === 'client_plus_discount'
      ? pc.benefit_type
      : 'client_price';
  const discountAmount = Math.max(0, Number(pc.discount_amount) || 0);
  const rawMaxUses = pc.max_uses;
  const maxUses =
    rawMaxUses !== null && rawMaxUses !== undefined && rawMaxUses !== '' && Number(rawMaxUses) > 0
      ? Math.floor(Number(rawMaxUses))
      : null;

  return {
    ...pc,
    code: String(pc.code || '').trim().toUpperCase(),
    description: String(pc.description || '').trim(),
    is_active: pc.is_active !== false,
    benefit_type: benefitType,
    discount_amount: discountAmount,
    tour_id: pc.tour_id ? String(pc.tour_id) : '',
    expires_at: pc.expires_at ? String(pc.expires_at).slice(0, 10) : '',
    max_uses: maxUses,
  };
}

export function isPromoExpired(expiresAt) {
  if (!expiresAt) return false;
  const expStr = String(expiresAt).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expStr)) return false;
  return getLocalTodayISO() > expStr;
}

export function getPromoCodeStats(codeStr, reservations = []) {
  const target = String(codeStr || '').trim().toUpperCase();
  if (!target || !Array.isArray(reservations)) {
    return { reservationCount: 0, seatCount: 0 };
  }
  let reservationCount = 0;
  let seatCount = 0;

  reservations.forEach((res) => {
    const st = String(res?.status || '').trim().toLowerCase();
    if (st === 'cancelada' || st === 'cancelled' || st === 'rechazada') return;
    const used = String(res?.promo_code_used || '').trim().toUpperCase();
    if (used !== target) return;
    reservationCount += 1;
    const seats =
      Number(res?.seats) ||
      (Number(res?.adult_seats || 0) + Number(res?.child_seats || 0)) ||
      0;
    seatCount += Math.max(0, seats);
  });

  return { reservationCount, seatCount };
}

export function formatPromoBenefitLabel(pc) {
  const norm = normalizePromoCode(pc);
  if (!norm) return '';
  if (norm.benefit_type === 'fixed_discount') {
    return `Descuento -${formatMXN(norm.discount_amount)} / asiento`;
  }
  if (norm.benefit_type === 'client_plus_discount') {
    return `Precio cliente + -${formatMXN(norm.discount_amount)} / asiento`;
  }
  return 'Precio de cliente';
}

export function getPromoCodeStatus(pc, reservations = []) {
  const norm = normalizePromoCode(pc);
  if (!norm) {
    return { status: 'paused', label: 'Inactivo', stats: { reservationCount: 0, seatCount: 0 }, remainingSeats: null };
  }
  const stats = getPromoCodeStats(norm.code, reservations);
  const remainingSeats =
    norm.max_uses !== null ? Math.max(0, norm.max_uses - stats.seatCount) : null;

  if (!norm.is_active) {
    return { status: 'paused', label: 'Pausado', stats, remainingSeats };
  }
  if (isPromoExpired(norm.expires_at)) {
    return { status: 'expired', label: 'Vencido', stats, remainingSeats };
  }
  if (norm.max_uses !== null && remainingSeats <= 0) {
    return { status: 'exhausted', label: 'Agotado', stats, remainingSeats: 0 };
  }
  return { status: 'active', label: 'Activo', stats, remainingSeats };
}

export function validatePromoCode({
  codeInput,
  promoCodes = [],
  tour = null,
  tours = [],
  reservations = [],
  requestedSeats = 0,
}) {
  const cleaned = String(codeInput || '').trim().toUpperCase();
  if (!cleaned) {
    return { valid: false, promo: null, reason: 'Escribe un código de viajero para aplicarlo.' };
  }

  let matched = null;
  if (Array.isArray(promoCodes) && promoCodes.length > 0) {
    const rawFound = promoCodes.find(
      (c) => String(c?.code || '').trim().toUpperCase() === cleaned
    );
    if (rawFound) {
      matched = normalizePromoCode(rawFound);
    }
  } else if (FALLBACK_PROMO_CODES.includes(cleaned)) {
    matched = normalizePromoCode({
      code: cleaned,
      benefit_type: 'client_price',
      discount_amount: 0,
      is_active: true,
    });
  }

  if (!matched) {
    return { valid: false, promo: null, reason: 'El código ingresado no existe o no está activo.' };
  }

  if (!matched.is_active) {
    return { valid: false, promo: matched, reason: `El código ${matched.code} está pausado actualmente.` };
  }

  if (isPromoExpired(matched.expires_at)) {
    return {
      valid: false,
      promo: matched,
      reason: `El código ${matched.code} venció el ${matched.expires_at}.`,
    };
  }

  if (matched.tour_id && tour && String(matched.tour_id) !== String(tour.id)) {
    const allowedTour = Array.isArray(tours)
      ? tours.find((t) => String(t.id) === String(matched.tour_id))
      : null;
    return {
      valid: false,
      promo: matched,
      reason: allowedTour?.title
        ? `El código ${matched.code} aplica únicamente para "${allowedTour.title}".`
        : `El código ${matched.code} no aplica para este viaje.`,
    };
  }

  const stats = getPromoCodeStats(matched.code, reservations);
  const remainingSeats =
    matched.max_uses !== null ? Math.max(0, matched.max_uses - stats.seatCount) : null;

  if (matched.max_uses !== null) {
    if (remainingSeats <= 0) {
      return {
        valid: false,
        promo: matched,
        reason: `El código ${matched.code} ya alcanzó su límite máximo de ${matched.max_uses} lugar(es).`,
      };
    }
    const seatsNeeded = Math.max(0, Number(requestedSeats) || 0);
    if (seatsNeeded > 0 && seatsNeeded > remainingSeats) {
      return {
        valid: false,
        promo: matched,
        reason: `Al código ${matched.code} solo le queda(n) ${remainingSeats} lugar(es) disponible(s) en la promoción.`,
      };
    }
  }

  return {
    valid: true,
    promo: matched,
    reason: '',
    benefitLabel: formatPromoBenefitLabel(matched),
    stats,
    remainingSeats,
  };
}
