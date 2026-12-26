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

export function formatDateDMY(isoOrDate) {
  if (!isoOrDate) return '';
  const raw = String(isoOrDate).trim();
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

export function tourIsConcert(tour) {
  if (!tour) return false;
  if (Boolean(tour.is_concert)) return true;
  if (Array.isArray(tour.packages) && tour.packages.some((p) => Boolean(p?.is_concert))) {
    return true;
  }
  return false;
}

export function tourOffers3MSI(tour) {
  if (!tour) return true;
  if (tour.offers_3msi !== undefined && tour.offers_3msi !== null) {
    return Boolean(tour.offers_3msi);
  }
  if (
    Array.isArray(tour.packages) &&
    tour.packages.length > 0 &&
    tour.packages[0]?.offers_3msi !== undefined &&
    tour.packages[0]?.offers_3msi !== null
  ) {
    return Boolean(tour.packages[0].offers_3msi);
  }
  return !tourIsConcert(tour);
}

export function getReservationPaymentMethod(reservation) {
  const raw =
    reservation?.payment_method ||
    (Array.isArray(reservation?.package_selections)
      ? reservation.package_selections[0]?.payment_method
      : '') ||
    '';
  const norm = String(raw).trim().toLowerCase();
  if (norm === 'card' || norm.includes('tarjet')) return 'card';
  return 'cash';
}

export function formatPaymentMethodLabel(paymentMethod = 'cash', offers3Msi = true) {
  const norm = String(paymentMethod || '').trim().toLowerCase();
  if (norm === 'card' || norm.includes('tarjet')) {
    return offers3Msi ? 'Tarjeta de crédito/débito (3 MSI)' : 'Tarjeta de crédito/débito';
  }
  return 'Efectivo / Transferencia / Depósito';
}

export function normalizeTourPackages(tour) {
  if (!tour) return [];
  const defaultIncludesLodging = tourHasLodging(tour);
  const isConcert = tourIsConcert(tour);
  const offers3Msi = tourOffers3MSI(tour);
  const rawPackages = Array.isArray(tour.packages) ? tour.packages : [];

  if (rawPackages.length > 0) {
    return rawPackages.map((pkg, idx) => {
      const legacyNormal = Math.max(0, Number(pkg?.normal_price ?? pkg?.price ?? 0) || 0);
      const cardPrice = Math.max(
        0,
        Number(
          pkg?.card_price !== undefined && pkg?.card_price !== null && pkg?.card_price !== ''
            ? pkg.card_price
            : legacyNormal
        ) || 0
      );
      const rawCash =
        pkg?.cash_price !== undefined && pkg?.cash_price !== null && pkg?.cash_price !== ''
          ? Math.max(0, Number(pkg.cash_price) || 0)
          : legacyNormal > 0
          ? legacyNormal
          : cardPrice;
      const cashPrice = isConcert ? cardPrice : rawCash;
      const rawClient =
        pkg?.client_price !== undefined && pkg?.client_price !== null && pkg?.client_price !== ''
          ? Math.max(0, Number(pkg.client_price) || 0)
          : cashPrice;
      const clientPrice = isConcert ? cardPrice : rawClient;
      const minDeposit = Math.max(0, Number(pkg?.min_deposit_per_seat ?? 0) || 0);
      const includesLodging =
        !isConcert &&
        defaultIncludesLodging &&
        (pkg?.includes_lodging === undefined || pkg?.includes_lodging === null
          ? true
          : Boolean(pkg.includes_lodging));
      const rawCardChild = pkg?.card_child_price;
      const cardChildPrice =
        includesLodging &&
        rawCardChild !== undefined &&
        rawCardChild !== null &&
        rawCardChild !== ''
          ? Math.max(0, Number(rawCardChild) || 0)
          : null;

      return {
        id: String(pkg?.id || `pkg_${idx + 1}`),
        name: String(
          pkg?.name || (rawPackages.length === 1 ? 'Tarifa general' : `Paquete ${idx + 1}`)
        ).trim(),
        card_price: cardPrice,
        cash_price: cashPrice,
        normal_price: cardPrice,
        client_price: clientPrice,
        card_child_price: cardChildPrice,
        min_deposit_per_seat: minDeposit,
        includes_lodging: includesLodging,
        is_concert: isConcert,
        offers_3msi: offers3Msi,
      };
    });
  }

  const legacyNormal = Math.max(0, Number(tour.normal_price ?? tour.price ?? 0) || 0);
  const cardPrice = Math.max(
    0,
    Number(
      tour.card_price !== undefined && tour.card_price !== null && tour.card_price !== ''
        ? tour.card_price
        : legacyNormal
    ) || 0
  );
  const cashPrice = isConcert
    ? cardPrice
    : Math.max(
        0,
        Number(
          tour.cash_price !== undefined && tour.cash_price !== null && tour.cash_price !== ''
            ? tour.cash_price
            : legacyNormal
        ) || 0
      );
  const clientPrice = isConcert
    ? cardPrice
    : Math.max(
        0,
        Number(
          tour.client_price !== undefined && tour.client_price !== null && tour.client_price !== ''
            ? tour.client_price
            : cashPrice
        ) || 0
      );
  const minDeposit = Math.max(0, Number(tour.min_deposit_per_seat ?? 0) || 0);

  return [
    {
      id: 'default',
      name: 'Tarifa general',
      card_price: cardPrice,
      cash_price: cashPrice,
      normal_price: cardPrice,
      client_price: clientPrice,
      card_child_price: null,
      min_deposit_per_seat: minDeposit,
      includes_lodging: !isConcert && defaultIncludesLodging,
      is_concert: isConcert,
      offers_3msi: offers3Msi,
    },
  ];
}

export function getTourDisplayPrices(tour) {
  const packages = normalizeTourPackages(tour);
  const isConcert = tourIsConcert(tour);
  const offers3Msi = tourOffers3MSI(tour);
  if (packages.length === 0) {
    return {
      primaryCardPrice: 0,
      primaryCashPrice: 0,
      primaryNormalPrice: 0,
      minCardPrice: 0,
      maxCardPrice: 0,
      minCashPrice: 0,
      maxCashPrice: 0,
      minNormalPrice: 0,
      maxNormalPrice: 0,
      minClientPrice: 0,
      isConcert,
      offers3Msi,
      hasCashDiscount: false,
      hasMultiplePackages: false,
      packages: [],
    };
  }
  const cards = packages.map((p) => p.card_price);
  const cashes = packages.map((p) => p.cash_price);
  const clients = packages.map((p) => p.client_price);
  const hasCashDiscount =
    !isConcert && packages.some((p) => p.card_price - p.cash_price > 0.005);

  return {
    primaryCardPrice: packages[0]?.card_price ?? Math.min(...cards),
    primaryCashPrice: packages[0]?.cash_price ?? Math.min(...cashes),
    primaryNormalPrice: packages[0]?.card_price ?? Math.min(...cards),
    minCardPrice: Math.min(...cards),
    maxCardPrice: Math.max(...cards),
    minCashPrice: Math.min(...cashes),
    maxCashPrice: Math.max(...cashes),
    minNormalPrice: Math.min(...cards),
    maxNormalPrice: Math.max(...cards),
    minClientPrice: Math.min(...clients),
    isConcert,
    offers3Msi,
    hasCashDiscount,
    hasMultiplePackages: packages.length > 1,
    packages,
  };
}

export function calculateChildUnitPrice({
  cardPrice = undefined,
  cashPrice = undefined,
  normalPrice = 0,
  clientPrice = 0,
  cardChildPrice = null,
  hasLodging = false,
  lodgingCostPerPerson = 0,
  paymentMethod = 'cash',
  appliesClientPrice = false,
  isConcert = false,
}) {
  const card = Math.max(
    0,
    Number(cardPrice !== undefined && cardPrice !== null ? cardPrice : normalPrice) || 0
  );
  const cash = Math.max(
    0,
    Number(cashPrice !== undefined && cashPrice !== null ? cashPrice : normalPrice) || 0
  );
  const cli = Math.max(0, Number(clientPrice || cash) || 0);
  const lodgingCost = Math.max(0, Number(lodgingCostPerPerson) || 0);
  const isCard = String(paymentMethod || 'cash').toLowerCase() === 'card';

  if (isConcert) {
    return card;
  }

  if (hasLodging) {
    const cashChild = Math.max(0, cash - lodgingCost);
    const hasExplicitCardChild =
      cardChildPrice !== null && cardChildPrice !== undefined && cardChildPrice !== '';
    const cardChild = hasExplicitCardChild
      ? Math.max(0, Number(cardChildPrice) || 0)
      : Math.max(0, card - lodgingCost);

    if (isCard) {
      return appliesClientPrice ? Math.min(cardChild, cashChild) : cardChild;
    }
    // En efectivo con hospedaje, el piso es el precio en efectivo menos hospedaje
    return cashChild;
  }

  // Sin hospedaje:
  // Tarjeta sin código -> precio efectivo
  // Tarjeta con código cliente -> baja 1 nivel a precio cliente (piso)
  // Efectivo (con o sin código cliente) -> precio cliente (piso)
  if (isCard) {
    return appliesClientPrice ? Math.min(cash, cli) : cash;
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

  // 1 adulto solo o 1 adulto con niños menores (hasta 4 personas en 1 habitación) -> elige compartida o privada
  if (adultCount === 1 && peopleCount >= 1 && peopleCount <= 4) {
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
      extraRoomsCount: 0,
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
      extraRoomsCount: wantsPrivate ? 1 : 0,
      extraLodgingAmount: extraAmount,
      label: wantsPrivate ? 'Habitación privada exclusiva' : '',
    };
  }

  const rooms = Math.max(0, Math.floor(Number(roomsCount) || 0));
  const requiredAdultShares = rooms * 2;
  const coveredFullRooms = Math.floor(adultCount / 2);
  const extraLodgingShares = Math.max(0, requiredAdultShares - adultCount);
  const extraFullRooms = extraLodgingShares / 2;
  const extraRoomsCount = extraLodgingShares > 0 ? Math.max(1, rooms - coveredFullRooms) : 0;
  const extraLodgingAmount = extraLodgingShares * unitCost;

  const label =
    extraRoomsCount > 0
      ? `${extraRoomsCount} habitación${extraRoomsCount === 1 ? '' : 'es'} extra`
      : '';

  return {
    singleAdultPolicy: null,
    roomsCount: rooms,
    requiredAdultShares,
    coveredFullRooms,
    extraLodgingShares,
    extraFullRooms,
    extraRoomsCount,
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
  paymentMethod = 'cash',
  totalPaid = 0,
  roomsCount = null,
  singleAdultRoomMode = 'shared',
}) {
  const packages = normalizeTourPackages(tour);
  const isConcert = tourIsConcert(tour);
  const offers3Msi = tourOffers3MSI(tour);
  const hasLodging = !isConcert && tourHasLodging(tour);
  const lodgingCostPerPerson = hasLodging
    ? Math.max(0, Number(tour?.lodging_cost_per_person) || 0)
    : 0;

  const effectivePaymentMethod =
    String(paymentMethod || 'cash').toLowerCase() === 'card' ? 'card' : 'cash';
  const isCardPayment = effectivePaymentMethod === 'card';

  const normalizedPromo = promoCodeObj ? normalizePromoCode(promoCodeObj) : null;
  // En tours de concierto NO aplica descuento de precio cliente; solo descuento fijo directo
  const appliesClientPrice = isConcert
    ? false
    : normalizedPromo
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
  let cardBaseAdultsSubtotal = 0;
  let cardBaseChildrenSubtotal = 0;
  let methodAdultsSubtotal = 0;
  let methodChildrenSubtotal = 0;
  let seatsSubtotal = 0;
  let minDepositTotal = 0;

  const lines = packages.map((pkg) => {
    const entry = packageCounts[pkg.id] || {};
    const pkgAdults = Math.max(0, Number(entry.adults) || 0);
    const pkgChildren = Math.max(0, Number(entry.children) || 0);
    const pkgSeats = pkgAdults + pkgChildren;
    const pkgIncludesLodging = hasLodging && pkg.includes_lodging !== false;

    // 1. Tarifa base original (Tarjeta sin código)
    const cardBaseAdultPrice = pkg.card_price;
    const cardBaseChildPrice = calculateChildUnitPrice({
      cardPrice: pkg.card_price,
      cashPrice: pkg.cash_price,
      clientPrice: pkg.client_price,
      cardChildPrice: pkg.card_child_price,
      hasLodging: pkgIncludesLodging,
      lodgingCostPerPerson,
      paymentMethod: 'card',
      appliesClientPrice: false,
      isConcert,
    });

    // 2. Tarifa según método de pago (antes de código de viajero)
    const methodAdultPrice = isConcert
      ? pkg.card_price
      : isCardPayment
      ? pkg.card_price
      : pkg.cash_price;
    const methodChildPrice = calculateChildUnitPrice({
      cardPrice: pkg.card_price,
      cashPrice: pkg.cash_price,
      clientPrice: pkg.client_price,
      cardChildPrice: pkg.card_child_price,
      hasLodging: pkgIncludesLodging,
      lodgingCostPerPerson,
      paymentMethod: effectivePaymentMethod,
      appliesClientPrice: false,
      isConcert,
    });

    // 3. Tarifa tras aplicar nivel de código cliente (Tarjeta+Código -> Efectivo; Efectivo+Código -> Cliente)
    const adultUnitPrice = isConcert
      ? pkg.card_price
      : isCardPayment
      ? appliesClientPrice
        ? Math.min(pkg.card_price, pkg.cash_price)
        : pkg.card_price
      : appliesClientPrice
      ? Math.min(pkg.cash_price, pkg.client_price)
      : pkg.cash_price;

    const childUnitPrice = calculateChildUnitPrice({
      cardPrice: pkg.card_price,
      cashPrice: pkg.cash_price,
      clientPrice: pkg.client_price,
      cardChildPrice: pkg.card_child_price,
      hasLodging: pkgIncludesLodging,
      lodgingCostPerPerson,
      paymentMethod: effectivePaymentMethod,
      appliesClientPrice,
      isConcert,
    });

    // 4. Tarifa final tras descuento fijo directo por asiento (aplica incluso en conciertos)
    const effectiveAdultUnitPrice = Math.max(0, adultUnitPrice - promoDiscountPerSeat);
    const effectiveChildUnitPrice = Math.max(0, childUnitPrice - promoDiscountPerSeat);

    const pkgCardBaseAdults = pkgAdults * cardBaseAdultPrice;
    const pkgCardBaseChildren = pkgChildren * cardBaseChildPrice;
    const pkgCardBaseSubtotal = pkgCardBaseAdults + pkgCardBaseChildren;

    const pkgMethodAdults = pkgAdults * methodAdultPrice;
    const pkgMethodChildren = pkgChildren * methodChildPrice;

    const pkgAdultsSubtotal = pkgAdults * adultUnitPrice;
    const pkgChildrenSubtotal = pkgChildren * childUnitPrice;
    const pkgSubtotal = pkgAdultsSubtotal + pkgChildrenSubtotal;
    const pkgEffectiveSubtotal =
      pkgAdults * effectiveAdultUnitPrice + pkgChildren * effectiveChildUnitPrice;
    const pkgDeposit = pkgSeats * pkg.min_deposit_per_seat;

    adults += pkgAdults;
    children += pkgChildren;
    if (pkgIncludesLodging) {
      lodgingAdults += pkgAdults;
      lodgingChildren += pkgChildren;
    }
    cardBaseAdultsSubtotal += pkgCardBaseAdults;
    cardBaseChildrenSubtotal += pkgCardBaseChildren;
    methodAdultsSubtotal += pkgMethodAdults;
    methodChildrenSubtotal += pkgMethodChildren;
    adultsSubtotal += pkgAdultsSubtotal;
    childrenSubtotal += pkgChildrenSubtotal;
    seatsSubtotal += pkgSubtotal;
    minDepositTotal += pkgDeposit;

    return {
      package_id: pkg.id,
      package_name: pkg.name,
      includes_lodging: pkgIncludesLodging,
      is_concert: isConcert,
      offers_3msi: offers3Msi,
      card_price: pkg.card_price,
      cash_price: pkg.cash_price,
      normal_price: pkg.card_price,
      client_price: pkg.client_price,
      card_child_price: pkg.card_child_price,
      min_deposit_per_seat: pkg.min_deposit_per_seat,
      adults: pkgAdults,
      children: pkgChildren,
      seats: pkgSeats,
      card_base_adult_price: cardBaseAdultPrice,
      card_base_child_price: cardBaseChildPrice,
      method_adult_price: methodAdultPrice,
      method_child_price: methodChildPrice,
      regular_adult_unit_price: cardBaseAdultPrice,
      regular_child_unit_price: cardBaseChildPrice,
      adult_unit_price: adultUnitPrice,
      child_unit_price: childUnitPrice,
      effective_adult_unit_price: effectiveAdultUnitPrice,
      effective_child_unit_price: effectiveChildUnitPrice,
      has_adult_discount: cardBaseAdultPrice - effectiveAdultUnitPrice > 0.005,
      has_child_discount: cardBaseChildPrice - effectiveChildUnitPrice > 0.005,
      regular_adults_subtotal: pkgCardBaseAdults,
      regular_children_subtotal: pkgCardBaseChildren,
      regular_subtotal: pkgCardBaseSubtotal,
      adults_subtotal: pkgAdultsSubtotal,
      children_subtotal: pkgChildrenSubtotal,
      subtotal: pkgSubtotal,
      effective_subtotal: pkgEffectiveSubtotal,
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
      : lodgingTotalPeople >= 1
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

  const cardBaseSeatsSubtotal = cardBaseAdultsSubtotal + cardBaseChildrenSubtotal;
  const methodSeatsSubtotal = methodAdultsSubtotal + methodChildrenSubtotal;
  const effectiveSeatsTotal = lines.reduce((sum, l) => sum + l.effective_subtotal, 0);

  const cashDiscountTotal = Math.max(0, cardBaseSeatsSubtotal - methodSeatsSubtotal);
  const clientPriceSavings = Math.max(0, methodSeatsSubtotal - seatsSubtotal);
  const promoDiscountTotal = Math.max(0, seatsSubtotal - effectiveSeatsTotal);
  const promoCodeSavings = clientPriceSavings + promoDiscountTotal;
  const totalAllSavings = cashDiscountTotal + promoCodeSavings;

  const totalBeforeDiscounts = cardBaseSeatsSubtotal + extraLodging.extraLodgingAmount;
  const grandTotal = effectiveSeatsTotal + extraLodging.extraLodgingAmount;
  const effectiveMinDeposit =
    grandTotal > 0 ? Math.min(minDepositTotal, grandTotal) : minDepositTotal;
  const paid = Math.max(0, Number(totalPaid) || 0);
  const remainingAmount = Math.max(0, grandTotal - paid);

  const primaryLine = activeLines[0] || lines[0] || null;
  const primaryPkg = packages[0] || null;
  const hasCashDiscountOption =
    !isConcert && packages.some((p) => p.card_price - p.cash_price > 0.005);

  return {
    packages,
    lines,
    activeLines,
    isConcert,
    offers3Msi,
    hasCashDiscountOption,
    paymentMethod: effectivePaymentMethod,
    paymentMethodLabel: formatPaymentMethodLabel(effectivePaymentMethod, offers3Msi),
    hasMultiplePackages: packages.length > 1,
    hasLodging,
    hasActiveLodging,
    lodgingCostPerPerson,
    appliesClientPrice,
    promoDiscountPerSeat,
    promoDiscountTotal,
    clientPriceSavings,
    cashDiscountTotal,
    promoCodeSavings,
    totalPromoSavings: promoCodeSavings,
    totalAllSavings,
    regularSeatsSubtotal: cardBaseSeatsSubtotal,
    totalBeforePromo: totalBeforeDiscounts,
    totalBeforeDiscounts,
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
    extraRoomsCount: extraLodging.extraRoomsCount || 0,
    extraLodgingAmount: extraLodging.extraLodgingAmount,
    extraLodgingLabel: extraLodging.label,
    cardPrice: primaryPkg?.card_price ?? 0,
    cashPrice: primaryPkg?.cash_price ?? 0,
    normalPrice: primaryPkg?.card_price ?? 0,
    clientPrice: primaryPkg?.client_price ?? 0,
    adultUnitPrice: primaryLine?.effective_adult_unit_price ?? 0,
    childUnitPrice: primaryLine?.effective_child_unit_price ?? 0,
    adultsSubtotal,
    childrenSubtotal,
    seatsSubtotal: effectiveSeatsTotal,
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
  paymentMethod = 'cash',
  totalPaid = 0,
  packageCounts = null,
}) {
  if (packageCounts) {
    return calculateMultiPackagePricing({
      tour,
      packageCounts,
      lapInfants,
      hasValidPromoCode,
      paymentMethod,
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
    paymentMethod,
    totalPaid,
  });
}

// Cupo ocupado y disponible por fecha
export function getOccupiedSeatsForDate(dateObj, reservations = []) {
  if (!dateObj || !Array.isArray(reservations)) return 0;
  return reservations.reduce((sum, res) => {
    const st = String(res?.status || '').trim().toLowerCase();
    if (
      st === 'cancelada' ||
      st === 'cancelled' ||
      st === 'rechazada' ||
      (st === 'pendiente_pago_tarjeta' && (Number(res?.total_paid) || 0) <= 0)
    ) {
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

// Determina si un tour tiene al menos una fecha activa con cupo disponible para mostrarse en el catálogo público
export function isTourAvailableForCatalog(tour, tourDates = [], reservations = []) {
  if (!tour || tour.is_active === false) return false;
  const activeDates = (Array.isArray(tourDates) ? tourDates : []).filter(
    (d) => String(d.tour_id) === String(tour.id) && d.is_active !== false
  );
  if (activeDates.length === 0) return true;
  return activeDates.some((d) => !getDateCapacityInfo(d, reservations).isSoldOut);
}

// Acomodo de habitaciones (1 a 4 personas por habitación, máximo 4 incluyendo niños)
export function getRoomTypeLabel(occupancy) {
  const n = Number(occupancy) || 0;
  if (n === 1) return 'Sencilla (1 persona)';
  if (n === 2) return 'Doble (2 personas)';
  if (n === 3) return 'Triple (3 personas)';
  if (n === 4) return 'Cuádruple (4 personas)';
  return `${n} persona(s)`;
}

export function rebalanceRoomsForCount(prevRooms = [], nextRoomCount = 1, totalPeople = 0) {
  const total = Math.max(0, Math.floor(Number(totalPeople) || 0));
  if (total < 1) return [];
  const minRooms = Math.ceil(total / 4);
  const maxRooms = total;
  const count = Math.min(maxRooms, Math.max(minRooms, Math.floor(Number(nextRoomCount) || minRooms)));

  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from({ length: count }, (_, i) => ({
    room_number: i + 1,
    occupancy: base + (i < remainder ? 1 : 0),
    notes: String(prevRooms[i]?.notes || ''),
  }));
}

export function buildDefaultRoomArrangement(totalPeople) {
  const total = Math.max(0, Math.floor(Number(totalPeople) || 0));
  if (total < 1) return [];
  return rebalanceRoomsForCount([], Math.ceil(total / 4), total);
}

export function canAdjustRoomOccupancy(rooms = [], targetIdx = 0, delta = 0) {
  if (!Array.isArray(rooms) || rooms.length < 2) return false;
  if (targetIdx < 0 || targetIdx >= rooms.length) return false;
  const current = Number(rooms[targetIdx]?.occupancy) || 1;
  if (delta > 0) {
    if (current >= 4) return false;
    return rooms.some((r, idx) => idx !== targetIdx && (Number(r?.occupancy) || 1) > 1);
  }
  if (delta < 0) {
    if (current <= 1) return false;
    return rooms.some((r, idx) => idx !== targetIdx && (Number(r?.occupancy) || 1) < 4);
  }
  return false;
}

export function adjustRoomOccupancyAuto(rooms = [], targetIdx = 0, delta = 0) {
  if (!canAdjustRoomOccupancy(rooms, targetIdx, delta)) return rooms;
  const next = rooms.map((r, idx) => ({
    ...r,
    room_number: idx + 1,
    occupancy: Number(r?.occupancy) || 1,
  }));

  if (delta > 0) {
    let donorIdx = -1;
    let bestOcc = 1;
    for (let i = 0; i < next.length; i += 1) {
      if (i === targetIdx) continue;
      if (next[i].occupancy > bestOcc || (next[i].occupancy === bestOcc && bestOcc > 1 && donorIdx === -1)) {
        bestOcc = next[i].occupancy;
        donorIdx = i;
      }
    }
    if (donorIdx === -1) return rooms;
    next[targetIdx].occupancy += 1;
    next[donorIdx].occupancy -= 1;
    return next;
  }

  let receiverIdx = -1;
  let lowestOcc = 4;
  for (let i = 0; i < next.length; i += 1) {
    if (i === targetIdx) continue;
    if (next[i].occupancy < lowestOcc || (next[i].occupancy === lowestOcc && lowestOcc < 4 && receiverIdx === -1)) {
      lowestOcc = next[i].occupancy;
      receiverIdx = i;
    }
  }
  if (receiverIdx === -1) return rooms;
  next[targetIdx].occupancy -= 1;
  next[receiverIdx].occupancy += 1;
  return next;
}

export function validateRoomArrangement(rooms = [], totalPeople = 0, adults = null) {
  const total = Math.max(0, Math.floor(Number(totalPeople) || 0));
  const adultCount = adults === null || adults === undefined ? null : Math.max(0, Math.floor(Number(adults) || 0));

  if (adultCount === 0 && total >= 1) {
    return {
      valid: false,
      assignedPeople: 0,
      minRooms: 1,
      maxRooms: 1,
      error: 'Un menor no puede reservar hospedaje sin al menos 1 adulto acompañante.',
    };
  }

  if (adultCount === 1 && total >= 1 && total <= 4) {
    return {
      valid: true,
      assignedPeople: total,
      minRooms: 1,
      maxRooms: 1,
      error: '',
    };
  }

  if (total < 1) {
    return {
      valid: false,
      assignedPeople: 0,
      minRooms: 1,
      maxRooms: 1,
      error: 'Selecciona al menos 1 asiento de adulto para continuar.',
    };
  }

  const minRooms = Math.ceil(total / 4);
  const maxRooms = total;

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
    if (occ < 1 || occ > 4) {
      return {
        valid: false,
        assignedPeople,
        minRooms,
        maxRooms,
        error: `La Habitación ${i + 1} debe tener entre 1 y 4 personas (incluyendo niños).`,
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
      error: `Hay ${assignedPeople} persona(s) acomodada(s), pero en total viajan ${total} persona(s).`,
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
    const shortType =
      occ === 1 ? 'Sencilla' : occ === 2 ? 'Doble' : occ === 3 ? 'Triple' : occ === 4 ? 'Cuádruple' : `${occ} pers.`;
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
  { id: 'fixed_discount', label: 'Descuento fijo por asiento ($ directo)' },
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
    if (
      st === 'cancelada' ||
      st === 'cancelled' ||
      st === 'rechazada' ||
      (st === 'pendiente_pago_tarjeta' && (Number(res?.total_paid) || 0) <= 0)
    ) {
      return;
    }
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
      reason: `El código ${matched.code} venció el ${formatDateDMY(matched.expires_at)}.`,
    };
  }

  if (tour && tourIsConcert(tour)) {
    if (matched.benefit_type === 'client_price' || matched.discount_amount <= 0) {
      return {
        valid: false,
        promo: matched,
        reason: `En tours de concierto no aplica descuento de precio de cliente (${matched.code}). Solo aplican códigos de descuento directo.`,
      };
    }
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


// ============================================================================
// Utilidades de búsqueda sin acentos y formato de nombre de contacto (Gmail)
// ============================================================================
export function normalizeSearchText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const CONTACT_MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const SURNAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'san', 'santa', 'mc', 'mac', 'van', 'von', 'y']);

export function buildTripContactName({
  holderName = '',
  tourKeyword = '',
  tourTitle = '',
  departureDate = '',
} = {}) {
  const tokens = String(holderName || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (tokens.length === 0) return '';

  const popSurnameUnit = (arr) => {
    if (!arr.length) return '';
    const unit = [arr.pop()];
    while (arr.length && SURNAME_PARTICLES.has(arr[arr.length - 1].toLowerCase())) {
      unit.unshift(arr.pop());
    }
    return unit.join(' ');
  };

  let firstName = '';
  let firstSurname = '';
  if (tokens.length === 1) {
    firstName = tokens[0];
  } else if (tokens.length === 2) {
    firstName = tokens[0];
    firstSurname = tokens[1];
  } else {
    const work = [...tokens];
    const lastUnit = popSurnameUnit(work);
    if (work.length === 1) {
      firstName = work[0];
      firstSurname = lastUnit;
    } else if (work.length === 0) {
      firstName = tokens[0];
    } else {
      const prevUnit = popSurnameUnit(work);
      if (work.length === 0) {
        firstName = tokens[0];
        firstSurname = lastUnit;
      } else {
        firstName = work[0];
        firstSurname = prevUnit;
      }
    }
  }

  let kw = String(tourKeyword || '').trim().replace(/[^a-zA-Z0-9]/g, '');
  if (!kw) {
    const cleanTitle = String(tourTitle || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const words = cleanTitle.split(/[^a-zA-Z0-9]+/).filter((w) => w.length >= 2);
    kw = (words[0] || 'Tour').slice(0, 8);
  }
  if (kw) {
    kw = kw.charAt(0).toUpperCase() + kw.slice(1);
  }

  let dateCode = '';
  const m = String(departureDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const yy = m[1].slice(2);
    const mm = Number(m[2]);
    if (mm >= 1 && mm <= 12) {
      dateCode = `${CONTACT_MONTHS_ES[mm - 1]}${yy}`;
    }
  }

  const tripCode = `${kw}${dateCode}`.trim();
  return [firstName, firstSurname, tripCode].filter(Boolean).join(' ');
}
