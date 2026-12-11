import { BRAND_INFO } from './supabase';
import {
  formatMXN,
  tourHasLodging,
  tourOffers3MSI,
  getReservationPaymentMethod,
  formatPaymentMethodLabel,
  formatPackageSelectionsSummary,
  formatRoomArrangementSummary,
} from './pricing';

export const TRANSPORT_TYPE_OPTIONS = [
  'Autobús',
  'Sprinter',
  'Camioneta turística',
  'Autobús / Sprinter según cupo',
];

export function formatHotelStars(stars) {
  const n = Math.min(5, Math.max(0, Math.floor(Number(stars) || 0)));
  if (!n) return '';
  return '★'.repeat(n);
}

export function formatDateES(isoOrDate) {
  if (!isoOrDate) return 'Por confirmar';
  const raw = String(isoOrDate).trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeES(isoDate) {
  const d = isoDate ? new Date(isoDate) : new Date();
  if (Number.isNaN(d.getTime())) return formatDateES(new Date().toISOString());
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min} hrs`;
}

function parseISODateLocal(isoStr) {
  if (!isoStr) return null;
  const match = String(isoStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function addDaysISO(isoStr, deltaDays) {
  const base = parseISODateLocal(isoStr);
  if (!base) return '';
  base.setDate(base.getDate() + deltaDays);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const d = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeTripDurationAndDeadlines(departureDate, returnDate) {
  const dep = parseISODateLocal(departureDate);
  const ret = parseISODateLocal(returnDate);
  let durationDays = 1;
  if (dep && ret && ret >= dep) {
    durationDays = Math.round((ret.getTime() - dep.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  }
  const isLongTrip = durationDays >= 3;
  const halfDaysBefore = isLongTrip ? 20 : 10;
  const fullDaysBefore = isLongTrip ? 10 : 5;

  const fiftyPercentDate = dep ? addDaysISO(departureDate, -halfDaysBefore) : '';
  const hundredPercentDate = dep ? addDaysISO(departureDate, -fullDaysBefore) : '';

  return {
    durationDays,
    isLongTrip,
    halfDaysBefore,
    fullDaysBefore,
    fiftyPercentDate,
    hundredPercentDate,
  };
}

/**
 * Construye toda la información estructurada del contrato (auto-llenada)
 * tanto para mostrar en pantalla antes de firmar como para generar el PDF formal.
 */
export function buildContractData({
  reservation = {},
  tour = null,
  tourDate = null,
  brandInfo = BRAND_INFO,
}) {
  const folio = reservation.folio || 'SIN-FOLIO';
  const issueDate = formatDateES(reservation.created_at || new Date().toISOString());
  const totalAmount = Math.max(0, Number(reservation.total_amount) || 0);
  const totalPaid = Math.max(0, Number(reservation.total_paid) || 0);
  const remaining = Math.max(0, totalAmount - totalPaid);
  const credit = Math.max(0, totalPaid - totalAmount);

  let statusLabel = 'RESERVADO';
  if (totalAmount > 0 && totalPaid === totalAmount) {
    statusLabel = 'LIQUIDADO';
  } else if (totalAmount > 0 && totalPaid > totalAmount) {
    statusLabel = 'SALDO A FAVOR';
  }

  const tourTitle = reservation.tour_title || tour?.title || 'Viaje Tours Tehuacán';
  const departureDate =
    reservation.selected_departure_date ||
    reservation.departure_date ||
    tourDate?.departure_date ||
    tour?.departure_date ||
    '';
  const departureTime =
    reservation.departure_time ||
    tourDate?.departure_time ||
    tour?.departure_time ||
    'Por confirmar';
  const departurePlace =
    reservation.departure_place ||
    tourDate?.departure_place ||
    tour?.departure_place ||
    'Parque Juárez (frente a Woolworth)';

  const returnDate =
    reservation.return_date || tourDate?.return_date || '';
  const returnTime =
    reservation.return_time || tourDate?.return_time || '';

  const transportType =
    reservation.transport_type || tour?.transport_type || 'Autobús';

  const hasLodging = Boolean(
    reservation.room_summary ||
      (Array.isArray(reservation.room_arrangement) && reservation.room_arrangement.length > 0) ||
      reservation.hotel_name ||
      tourHasLodging(tour)
  );

  const hotelName = String(reservation.hotel_name || tour?.hotel_name || '').trim();
  const hotelStars = Math.min(
    5,
    Math.max(0, Math.floor(Number(reservation.hotel_stars ?? tour?.hotel_stars) || 0))
  );
  const hotelAddress = String(reservation.hotel_address || tour?.hotel_address || '').trim();
  const roomSummary =
    reservation.room_summary ||
    (Array.isArray(reservation.room_arrangement) && reservation.room_arrangement.length > 0
      ? formatRoomArrangementSummary(reservation.room_arrangement)
      : '');

  const inclusions =
    Array.isArray(tour?.inclusions) && tour.inclusions.length > 0
      ? tour.inclusions.filter((x) => String(x || '').trim())
      : [
          'Transporte redondo',
          'Seguro de viajero a bordo',
          'Operador certificado',
          'Coordinadores de grupo',
        ];

  const adults = Number(reservation.adult_seats ?? 0) || 0;
  const children = Number(reservation.child_seats ?? 0) || 0;
  const infants = Number(reservation.lap_infants ?? 0) || 0;
  const totalSeats = Number(reservation.seats) || adults + children || 1;

  // Construir filas de descripción económica
  const lineItems = [];
  if (Array.isArray(reservation.package_selections) && reservation.package_selections.length > 0) {
    reservation.package_selections.forEach((pkg) => {
      const pAdults = Number(pkg.adults) || 0;
      const pChildren = Number(pkg.children) || 0;
      if (pAdults > 0) {
        const unit = Number(pkg.adult_unit_price) || 0;
        lineItems.push({
          description: `${pkg.package_name || tourTitle} · Adulto`,
          unitPrice: unit,
          seats: pAdults,
          total: pAdults * unit,
        });
      }
      if (pChildren > 0) {
        const unit = Number(pkg.child_unit_price) || 0;
        lineItems.push({
          description: `${pkg.package_name || tourTitle} · Niño (10 años o menos)`,
          unitPrice: unit,
          seats: pChildren,
          total: pChildren * unit,
        });
      }
    });
  } else {
    if (adults > 0) {
      const unit =
        Number(reservation.adult_unit_price) ||
        (totalSeats > 0 ? totalAmount / totalSeats : 0);
      lineItems.push({
        description: `${tourTitle} · Adulto`,
        unitPrice: unit,
        seats: adults,
        total: adults * unit,
      });
    }
    if (children > 0) {
      const unit = Number(reservation.child_unit_price) || 0;
      lineItems.push({
        description: `${tourTitle} · Niño con asiento (10 años o menos)`,
        unitPrice: unit,
        seats: children,
        total: children * unit,
      });
    }
  }

  if (lineItems.length === 0) {
    lineItems.push({
      description: tourTitle,
      unitPrice: totalSeats > 0 ? totalAmount / totalSeats : totalAmount,
      seats: totalSeats,
      total: totalAmount,
    });
  }

  // Si la suma de líneas difiere del total final (por descuento fijo de código o cargo extra de hospedaje), reflejar ajuste transparente
  const rawLinesSum = lineItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
  const diff = Math.round((totalAmount - rawLinesSum) * 100) / 100;
  if (diff < -0.5) {
    lineItems.push({
      description: reservation.promo_code_used
        ? `Descuento por código de viajero (${reservation.promo_code_used})`
        : 'Descuento / ajuste aplicado',
      unitPrice: diff,
      seats: totalSeats,
      total: diff,
    });
  } else if (diff > 0.5) {
    lineItems.push({
      description: hasLodging
        ? 'Cargo adicional por hospedaje / habitación privada'
        : 'Ajuste adicional de reservación',
      unitPrice: diff,
      seats: 1,
      total: diff,
    });
  }

  const passengers = Array.isArray(reservation.attendee_names)
    ? reservation.attendee_names.filter((n) => String(n || '').trim())
    : String(reservation.attendee_names || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  if (passengers.length === 0 && reservation.holder_name) {
    passengers.push(reservation.holder_name);
  }

  const schedule = computeTripDurationAndDeadlines(departureDate, returnDate);

  // Resumen ejecutivo para lectura rápida antes de firmar
  const highlights = [
    `Liquidación: ${
      schedule.isLongTrip
        ? `Viaje de ${schedule.durationDays} días — cubrir más del 50% a más tardar el ${formatDateES(schedule.fiftyPercentDate)} y el 100% el ${formatDateES(schedule.hundredPercentDate)}.`
        : `Viaje de ${schedule.durationDays} día(s) — cubrir más del 50% a más tardar el ${formatDateES(schedule.fiftyPercentDate)} y el 100% el ${formatDateES(schedule.hundredPercentDate)}.`
    }`,
    'Cancelaciones voluntarias: no hay reembolso en efectivo; según los días de anticipación, el remanente aplicable pasa a Monedero Electrónico (vigencia 12 meses). Entradas de terceros no son reembolsables.',
    'Puntualidad y abordaje: tolerancia máxima de 10 minutos. Sin bebidas alcohólicas ni sustancias prohibidas a bordo. Puedes ceder tu lugar avisando con 48 horas de anticipación.',
    hasLodging
      ? 'Hospedaje: máximo 4 personas por habitación (incluyendo niños). 1 adulto solo o con menores puede elegir habitación compartida o habitación privada exclusiva cubriendo la diferencia de hospedaje.'
      : 'Seguro de viajero: cubre únicamente percances dentro de la unidad de transporte dando aviso inmediato a los coordinadores.',
  ];

  // Cláusulas legales actualizadas y optimizadas (SIN límite de equipaje)
  const clauses = [
    {
      roman: 'I',
      title: 'CONSENTIMIENTO, REPRESENTACIÓN DEL GRUPO Y VALIDEZ DIGITAL',
      paragraphs: [
        'Las partes de común acuerdo manifiestan su voluntad para celebrar el presente contrato cuya naturaleza jurídica es la mediación para la prestación de servicios turísticos.',
        'La persona registrada como Titular declara bajo protesta de decir verdad que cuenta con la autorización de todos los pasajeros listados en este contrato para reservar en su nombre, comprometiéndose a informarles íntegramente las presentes políticas, horarios y carta responsiva, y asumiendo responsabilidad solidaria por su cumplimiento.',
        'Ambas partes reconocen plena validez jurídica al presente contrato digital, a la firma electrónica autógrafa estampada por el Titular, así como al folio único, fecha y hora de registro generados en la plataforma oficial de Tours Tehuacán.',
      ],
    },
    {
      roman: 'II',
      title: 'PRECIO DEL SERVICIO',
      paragraphs: [
        'El cliente manifiesta su conformidad en que el precio total a pagar por la contraprestación del servicio turístico es la cantidad exacta que se indica en la carátula de este contrato.',
      ],
    },
    {
      roman: 'III',
      title: 'FORMAS DE PAGO Y VALIDACIÓN DE RESERVACIÓN',
      paragraphs: [
        'Las formas de pago aceptadas son: efectivo (directamente en domicilio de Tours Tehuacán), depósito bancario, transferencia electrónica SPEI y tarjeta de crédito o débito (con opción a 3 meses sin intereses en viajes participantes).',
        'Cuando el cliente elige la modalidad de pago con tarjeta, se admiten anticipos o pago total manteniendo siempre el total contratado bajo tarifa de tarjeta. Ninguna reservación o abono se considerará confirmado hasta que Tours Tehuacán verifique el ingreso efectivo de los recursos en su cuenta bancaria. En caso de comprobantes ilegibles, duplicados o transferencias devueltas, la agencia podrá suspender o cancelar la reservación sin responsabilidad.',
      ],
    },
    {
      roman: 'IV',
      title: 'RESERVACIONES, PAGOS, LIQUIDACIÓN Y RESERVAS DE ÚLTIMO MINUTO',
      paragraphs: [
        'Toda reservación requiere un pago inicial (anticipo) indicado por la agencia en moneda nacional para garantizar los servicios turísticos contratados. Los pagos subsecuentes deberán realizarse en los siguientes plazos:',
        'A. VIAJES LARGOS (3 DÍAS O MÁS): Se deberá cubrir más del 50% del total 20 días antes de la realización del viaje y liquidar el 100% restante a más tardar 10 días antes de la fecha de salida.',
        'B. VIAJES CORTOS (1 O 2 DÍAS): Se deberá cubrir más del 50% del total 10 días antes de la realización del viaje y liquidar el 100% restante a más tardar 5 días antes de la fecha de salida.',
        'C. RESERVAS DE ÚLTIMO MINUTO: Toda reservación realizada dentro de los 5 días previos a un viaje corto o dentro de los 10 días previos a un viaje largo deberá liquidarse al 100% al momento de reservar.',
        'D. RESCISIÓN AUTOMÁTICA POR FALTA DE PAGO: En caso de que el cliente no liquide su saldo total en los tiempos estipulados, Tours Tehuacán enviará un aviso de cortesía. El cliente tendrá un plazo máximo e improrrogable de 24 horas posteriores al aviso para ponerse al corriente. De hacer caso omiso, el presente contrato se dará por rescindido automáticamente por incumplimiento del cliente; la agencia dispondrá de manera inmediata de los lugares correspondientes y el cliente perderá la totalidad de los anticipos y abonos dados hasta el momento, sin derecho a reembolso ni saldo a favor, por concepto de daños y perjuicios por bloqueo de inventario.',
      ],
    },
    {
      roman: 'V',
      title: 'CANCELACIONES, CESIÓN DE LUGAR, AJUSTES DE TRANSPORTE Y REPROGRAMACIÓN',
      paragraphs: [
        'A. CANCELACIÓN VOLUNTARIA POR EL CLIENTE: No existe cancelación de viaje con reembolso en efectivo a partir del momento en que exista una reservación y/o pago inicial. Si el cliente decide cancelar sus lugares voluntariamente, se aplicarán las siguientes penalizaciones según la anticipación del aviso por escrito: (1) 20 días o más antes del tour: se retiene únicamente el anticipo por boleto cancelado y, en caso de existir un abono excedente, dicho remanente se acreditará en Monedero Electrónico (Saldo a Favor) personal con vigencia de 12 meses para otro viaje; (2) 19 a 10 días antes del tour: penalización del 50% del valor total del viaje por boleto cancelado, acreditando cualquier remanente en Monedero Electrónico con vigencia de 12 meses; (3) 9 días antes hasta el mismo día del viaje: penalización del 100% por boleto cancelado, sin derecho a reembolsos ni saldos a favor.',
        'B. BOLETOS Y ENTRADAS DE TERCEROS NO REEMBOLSABLES: Cuando el paquete contratado incluya entradas a parques temáticos, conciertos, espectáculos, museos, ferris o servicios de terceros adquiridos a nombre del grupo, el costo de dichos accesos es 100% no reembolsable ni modificable desde el momento de su emisión o compra, independientemente de la fecha en que el cliente solicite la cancelación.',
        'C. CESIÓN O CAMBIO DE NOMBRE DE LUGAR: Si algún pasajero no puede asistir, el Titular podrá ceder ese lugar a otra persona avisando a Tours Tehuacán con al menos 48 horas de anticipación a la salida, sujeto a disponibilidad y políticas de hoteles, aerolíneas o boletos nominativos.',
        'D. CAMBIO DE UNIDAD POR QUÓRUM (FALTA DE DEMANDA): El cliente acepta y manifiesta su conformidad en que el tipo de transporte asignado inicialmente (Autobús o Sprinter) está sujeto estrictamente al número final de pasajeros confirmados. Si por baja demanda no se completa el cupo para operar un autobús, Tours Tehuacán se reserva el derecho de realizar el viaje en una unidad tipo Sprinter para garantizar la salida del tour y no cancelar la experiencia. Si el cliente no acepta viajar en la unidad asignada por este ajuste, no habrá reembolso en efectivo, pero se otorgará un Monedero Electrónico (Saldo a Favor) por el 100% de la cantidad pagada con vigencia de 1 año calendario para aplicarlo en cualquier otro viaje de la agencia.',
        'E. CANCELACIÓN POR BAJA DEMANDA (POR PARTE DE LA AGENCIA): Tours Tehuacán se reserva el derecho de cancelar o reprogramar un tour si no se cumple con el quórum mínimo requerido, notificando al cliente con un mínimo de 72 horas de anticipación a la fecha de salida. En este supuesto el cliente podrá elegir entre: (1) Monedero Electrónico por el 100% de lo pagado con vigencia de 12 meses para cualquier otro tour, o (2) Reembolso total en efectivo/transferencia en un plazo de 5 a 10 días hábiles posteriores a que el cliente proporcione formalmente sus datos bancarios. Nota: estas opciones no aplican en casos de desastres naturales, contingencias sanitarias, bloqueos carreteros o cualquier evento de fuerza mayor que ponga en riesgo la integridad de los viajeros.',
        'F. OFERTAS VERBALES: Ambas partes entienden y aceptan que cualquier oferta, promesa o acuerdo verbal que no esté expresamente contenido en este contrato digital o impreso carecerá de validez legal.',
        'G. RESPONSABILIDAD ANTE TERCEROS PROVEEDORES: El cliente reconoce y acepta que Tours Tehuacán actúa únicamente como intermediario entre los viajeros y los prestadores finales de servicios (aerolíneas, hoteles, parques temáticos, recintos de conciertos/eventos, navieras y operadores locales). La agencia queda exenta de responsabilidad civil, económica o penal por retrasos, cancelaciones, sobreventa, cierre de atracciones, pérdida o daño de equipaje facturado o políticas impuestas por dichos terceros. Tours Tehuacán brindará acompañamiento para gestionar soluciones ante el proveedor, sin absorber reembolsos en efectivo ni costos adicionales derivados de fallas de terceros.',
      ],
    },
    ...(hasLodging
      ? [
          {
            roman: 'VI',
            title: 'CONDICIONES DE HOSPEDAJE Y MENORES DE EDAD',
            paragraphs: [
              'A. HOSPEDAJE: Máximo 4 personas por habitación (incluyendo niños). El costo base de cada habitación privada se cubre con 2 adultos con hospedaje; en caso de requerir habitaciones adicionales o habitación privada exclusiva para 1 adulto (solo o con menores), aplica el cargo de hospedaje correspondiente indicado en la carátula. Cuando un adulto viaje solo o con menores y elija tarifa sin cargo extra, podrá compartir habitación con otra persona del mismo género en camas separadas.',
              'B. REGLAMENTO DEL HOTEL: Los horarios de check-in, check-out y normas internas son determinados exclusivamente por el hotel sede. Cualquier daño a las instalaciones, extravío de llaves o consumos extras en habitación correrán por cuenta exclusiva del pasajero responsable.',
              'C. MENORES DE EDAD: Todo menor de 18 años deberá viajar acompañado de padre, madre o tutor legal, o presentar carta permiso firmada anexando copia de identificación oficial vigente. Niños de hasta 3 años viajando en piernas no ocupan asiento y no incluyen entradas ni accesos de terceros.',
            ],
          },
        ]
      : [
          {
            roman: 'VI',
            title: 'MENORES DE EDAD',
            paragraphs: [
              'Todo menor de 18 años deberá viajar acompañado de padre, madre o tutor legal, o presentar carta permiso firmada anexando copia de identificación oficial vigente. Niños de hasta 3 años viajando en piernas no ocupan asiento y no incluyen entradas ni accesos de terceros.',
            ],
          },
        ]),
    {
      roman: 'VII',
      title: 'PRIVACIDAD DE DATOS Y MATERIAL FOTOGRÁFICO',
      paragraphs: [
        'Los datos personales proporcionados (nombre completo, teléfono, correo electrónico, contacto de emergencia y firma) serán utilizados exclusivamente para la gestión del viaje, trámites de seguro de viajero y atención de emergencias.',
        'Durante el recorrido podrán tomarse fotografías o videos grupales con fines informativos y promocionales en las redes oficiales de Tours Tehuacán; si algún pasajero prefiere no aparecer, bastará con indicarlo al coordinador del viaje.',
      ],
    },
  ];

  const responsivaParagraphs = [
    'Relevo de toda responsabilidad civil o penal a los organizadores, coordinadores y operadores de Tours Tehuacán respecto a cualquier accidente o lesión que pudiera sufrir mi persona o mis acompañantes con motivo de negligencia, descuido o imprudencia durante el viaje; de igual manera nos haremos cargo moral y económicamente de cualquier desperfecto o daño ocasionado en la unidad de transporte, hotel o sitios de visita.',
    'Me comprometo a mantener una conducta respetuosa hacia los coordinadores, operadores y compañeros de viaje, y estoy consciente de que está estrictamente prohibido ingerir bebidas alcohólicas y/o cualquier tipo de droga o sustancia embriagante durante el traslado o estancia. Tours Tehuacán y el operador se reservan el derecho de negar el abordaje o dar por terminado el servicio sin derecho a reembolso a cualquier pasajero en estado de ebriedad, bajo influjo de sustancias o con conducta agresiva que ponga en riesgo al grupo.',
    'Acataré estrictamente los horarios establecidos por la organización, consciente de que mi puntualidad afecta el itinerario general. Existirá una tolerancia máxima de 10 minutos; de no presentarme en tiempo y forma, seré único responsable en caso de partida del transporte y deberé incorporarme por mis propios medios económicos y de transporte.',
    'Deslindo a los organizadores y operadores de objetos perdidos u olvidados en la unidad de transporte o sitios visitados. Asimismo, deslindo a Tours Tehuacán de cualquier situación externa de carácter social, vial o natural que retrase o modifique el itinerario, el cual está previamente establecido.',
    'Es de mi conocimiento que el botiquín a bordo es únicamente para primeros auxilios básicos y curaciones superficiales; Tours Tehuacán no prescribe ni suministra medicamentos. Cada pasajero es responsable de portar sus medicamentos personales y de informar previamente a los coordinadores sobre cualquier padecimiento médico o alergia relevante.',
    'Tengo conocimiento de que el viaje incluye un seguro de viajero que cubre únicamente percances ocurridos dentro de la unidad de transporte a causa de un accidente ocasionado por la misma, y que dicho seguro no será válido si se sufre algún percance sin dar aviso inmediato a los coordinadores del grupo.',
  ];

  return {
    folio,
    issueDate,
    statusLabel,
    agency: {
      name: brandInfo?.agencyName || 'Tours Tehuacán',
      slogan: brandInfo?.slogan || 'El viaje que te mereces',
      phone: brandInfo?.phone || '238 128 0864',
      facebook: brandInfo?.facebook || 'Tours Tehuacán',
      rnt: brandInfo?.rnt || '35211561c7dc1',
      location: 'Tehuacán, Pue. México',
    },
    holder: {
      name: reservation.holder_name || 'Sin nombre',
      email: reservation.email || '—',
      phone: reservation.phone || '—',
      emergencyContact: reservation.emergency_contact || '—',
    },
    trip: {
      title: tourTitle,
      transportType,
      departureDate,
      departureDateFormatted: formatDateES(departureDate),
      departureTime,
      departurePlace,
      returnDate,
      returnDateFormatted: returnDate ? formatDateES(returnDate) : 'Según itinerario',
      returnTime: returnTime || '',
      ...schedule,
    },
    lodging: {
      hasLodging,
      hotelName,
      hotelStars,
      hotelStarsText: formatHotelStars(hotelStars),
      hotelAddress,
      roomSummary,
    },
    inclusions,
    lineItems,
    totals: {
      adults,
      children,
      infants,
      totalSeats,
      totalAmount,
      totalPaid,
      remaining,
      credit,
      paymentMethod:
        reservation.payment_method_label ||
        (Array.isArray(reservation.package_selections) &&
          reservation.package_selections[0]?.payment_method_label) ||
        formatPaymentMethodLabel(
          getReservationPaymentMethod(reservation),
          tour ? tourOffers3MSI(tour) : true
        ),
      packageSummary: formatPackageSelectionsSummary(reservation.package_selections || []),
      promoCode: reservation.promo_code_used || '',
    },
    passengers,
    highlights,
    clauses,
    responsivaParagraphs,
    signatureUrl: reservation.signature_url || '',
    signedAtText: formatDateTimeES(
      reservation.contract_accepted_at || reservation.created_at || new Date().toISOString()
    ),
    notes: String(reservation.client_notes || '').trim(),
  };
}

// ============================================================================
// Generador de PDF formal multi-página en alta nitidez (216 DPI reales)
// Coordenadas en puntos tipográficos reales (612 x 792 pt = Carta) con escala 3x
// ============================================================================
const PT_W = 612;
const PT_H = 792;
const DPI_SCALE = 3; // 3 * 72 = 216 DPI (texto ultra nítido sin pixelación)
const CANVAS_W = PT_W * DPI_SCALE; // 1836 px
const CANVAS_H = PT_H * DPI_SCALE; // 2376 px

const MARGIN_X = 34;
const MARGIN_BOTTOM = 42;
const CONTENT_W = PT_W - MARGIN_X * 2; // 544 pt

const FONT_SANS = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
const FONT_MONO = 'Consolas, "Courier New", monospace';

function loadImageSafe(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (!String(src).startsWith('data:') && !String(src).startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r = 6) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines = [];
  let current = words[0];

  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function fitSingleLine(ctx, text, maxWidth) {
  const raw = String(text || '');
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  let out = raw;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function createCanvasPage() {
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  ctx.scale(DPI_SCALE, DPI_SCALE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PT_W, PT_H);
  return { canvas, ctx };
}

function drawContinuationHeader(ctx, data, logoImg) {
  // Franja superior delgada
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, PT_W, 5);
  ctx.fillStyle = '#f97316';
  ctx.fillRect(PT_W * 0.7, 0, PT_W * 0.3, 5);

  let textX = MARGIN_X;
  if (logoImg) {
    const ratio = logoImg.width / Math.max(1, logoImg.height);
    const h = 24;
    const w = Math.min(54, h * ratio);
    ctx.drawImage(logoImg, MARGIN_X, 13, w, h);
    textX = MARGIN_X + w + 8;
  }

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 10.5px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(`CONTRATO ${data.agency.name.toUpperCase()}`, textX, 24);

  ctx.fillStyle = '#64748b';
  ctx.font = `8.5px ${FONT_SANS}`;
  const subText = fitSingleLine(
    ctx,
    `Folio: ${data.folio}  ·  Titular: ${data.holder.name}  ·  ${data.trip.title}`,
    PT_W - MARGIN_X - textX
  );
  ctx.fillText(subText, textX, 36);

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, 44);
  ctx.lineTo(PT_W - MARGIN_X, 44);
  ctx.stroke();

  return 60;
}

function drawPageFooters(pages, data) {
  const total = pages.length;
  pages.forEach(({ ctx }, idx) => {
    const y = PT_H - 20;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, y - 10);
    ctx.lineTo(PT_W - MARGIN_X, y - 10);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = `8px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `${data.agency.name} · RNT ${data.agency.rnt} · WhatsApp ${data.agency.phone} · FB: ${data.agency.facebook}`,
      MARGIN_X,
      y + 2
    );
    ctx.textAlign = 'right';
    ctx.font = `bold 8.5px ${FONT_SANS}`;
    ctx.fillText(`Página ${idx + 1} de ${total}`, PT_W - MARGIN_X, y + 2);
    ctx.textAlign = 'left';
  });
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(',')[1] || '';
  const binStr = atob(base64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

function asciiBytes(str) {
  const arr = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    arr[i] = str.charCodeAt(i) & 0xff;
  }
  return arr;
}

/**
 * Empaqueta un arreglo de páginas JPEG de alta resolución en un PDF 1.4 válido tamaño Carta (612 x 792 pt).
 */
function buildPdfBlobFromJpegPages(jpegByteArrays) {
  const n = jpegByteArrays.length;
  const totalObjects = 2 + n * 3;
  const parts = [];
  const offsets = new Array(totalObjects + 1).fill(0);
  let bytePos = 0;

  const pushBytes = (bytes) => {
    parts.push(bytes);
    bytePos += bytes.length;
  };
  const pushStr = (str) => pushBytes(asciiBytes(str));

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // Obj 1: Catalog
  offsets[1] = bytePos;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  const kidsRefs = [];
  for (let i = 0; i < n; i += 1) {
    kidsRefs.push(`${5 + i * 3} 0 R`);
  }
  offsets[2] = bytePos;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${n} >>\nendobj\n`);

  // Páginas
  for (let i = 0; i < n; i += 1) {
    const imgBytes = jpegByteArrays[i];
    const imgId = 3 + i * 3;
    const contentId = 4 + i * 3;
    const pageId = 5 + i * 3;
    const imgName = `/Im${i + 1}`;

    offsets[imgId] = bytePos;
    pushStr(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${CANVAS_W} /Height ${CANVAS_H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`
    );
    pushBytes(imgBytes);
    pushStr('\nendstream\nendobj\n');

    const streamStr = `q\n${PT_W} 0 0 ${PT_H} 0 0 cm\n${imgName} Do\nQ\n`;
    offsets[contentId] = bytePos;
    pushStr(
      `${contentId} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}endstream\nendobj\n`
    );

    offsets[pageId] = bytePos;
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PT_W} ${PT_H}] /Resources << /XObject << ${imgName} ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
  }

  // XRef table
  const xrefPos = bytePos;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id += 1) {
    const offStr = String(offsets[id]).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
  );

  return new Blob(parts, { type: 'application/pdf' });
}

/**
 * Renderiza el contrato formal completo (Carátula + Políticas desde la página 1 + Carta Responsiva + Firma)
 * y devuelve un Blob PDF listo para descargar.
 */
export async function generateContractPdfBlob({
  reservation = {},
  tour = null,
  tourDate = null,
  brandInfo = BRAND_INFO,
}) {
  const data = buildContractData({ reservation, tour, tourDate, brandInfo });
  const [logoImg, sigImg] = await Promise.all([
    loadImageSafe('/logo-tours-tehuacan.png'),
    loadImageSafe(data.signatureUrl),
  ]);

  const pages = [];
  let page = createCanvasPage();
  pages.push(page);
  let ctx = page.ctx;

  const ensureSpace = (neededH) => {
    if (y + neededH > PT_H - MARGIN_BOTTOM) {
      page = createCanvasPage();
      pages.push(page);
      ctx = page.ctx;
      y = drawContinuationHeader(ctx, data, logoImg);
    }
  };

  // ==========================================================================
  // CARÁTULA COMPACTA Y LEGIBLE (PÁGINA 1)
  // ==========================================================================
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, PT_W, 8);
  ctx.fillStyle = '#f97316';
  ctx.fillRect(PT_W * 0.68, 0, PT_W * 0.32, 8);

  let y = 18;

  // Logo + Encabezado agencia
  let titleX = MARGIN_X;
  if (logoImg) {
    const ratio = logoImg.width / Math.max(1, logoImg.height);
    const drawH = 56;
    const drawW = Math.min(110, drawH * ratio);
    ctx.drawImage(logoImg, MARGIN_X, y + 2, drawW, drawH);
    titleX = MARGIN_X + drawW + 10;
  }

  const metaW = 148;
  const metaX = PT_W - MARGIN_X - metaW;
  const headerMaxW = Math.max(160, metaX - titleX - 10);

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 15.5px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(fitSingleLine(ctx, 'CONTRATO DE SERVICIOS', headerMaxW), titleX, y + 16);

  ctx.fillStyle = '#1d4ed8';
  ctx.font = `bold 12px ${FONT_SANS}`;
  ctx.fillText(fitSingleLine(ctx, data.agency.name.toUpperCase(), headerMaxW), titleX, y + 32);

  ctx.fillStyle = '#475569';
  ctx.font = `8.5px ${FONT_SANS}`;
  ctx.fillText(
    fitSingleLine(
      ctx,
      `${data.agency.location} · FB: ${data.agency.facebook} · WA: ${data.agency.phone}`,
      headerMaxW
    ),
    titleX,
    y + 45
  );

  ctx.font = `bold 8.5px ${FONT_SANS}`;
  ctx.fillStyle = '#334155';
  ctx.fillText(
    fitSingleLine(ctx, `Registro Nacional de Turismo (RNT): ${data.agency.rnt}`, headerMaxW),
    titleX,
    y + 57
  );

  // Recuadro derecho: Folio, Fecha y Estado
  drawRoundedRect(ctx, metaX, y, metaW, 64, 7);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = `bold 7px ${FONT_SANS}`;
  ctx.fillText('FOLIO DE RESERVACIÓN', metaX + 9, y + 12);

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 11px ${FONT_MONO}`;
  ctx.fillText(fitSingleLine(ctx, data.folio, metaW - 18), metaX + 9, y + 25);

  ctx.fillStyle = '#475569';
  ctx.font = `bold 7.5px ${FONT_SANS}`;
  ctx.fillText(`FECHA: ${data.issueDate}`, metaX + 9, y + 37);

  const statusBg =
    data.statusLabel === 'LIQUIDADO'
      ? '#059669'
      : data.statusLabel === 'SALDO A FAVOR'
      ? '#0284c7'
      : '#d97706';
  drawRoundedRect(ctx, metaX + 9, y + 43, metaW - 18, 16, 4);
  ctx.fillStyle = statusBg;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 8px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText(`ESTADO: ${data.statusLabel}`, metaX + metaW / 2, y + 54);
  ctx.textAlign = 'left';

  y += 74;

  // Bloque 1: Datos del titular
  const holderBoxH = 90;
  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, holderBoxH, 7);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.fillStyle = '#1d4ed8';
  ctx.font = `bold 8.5px ${FONT_SANS}`;
  ctx.fillText('DATOS DEL TITULAR Y DEL VIAJE', MARGIN_X + 10, y + 14);

  const col1X = MARGIN_X + 10;
  const col2X = MARGIN_X + CONTENT_W / 2 + 8;
  const halfW = CONTENT_W / 2 - 18;

  const drawField = (label, val, fx, fy, maxW) => {
    ctx.fillStyle = '#64748b';
    ctx.font = `bold 8px ${FONT_SANS}`;
    ctx.fillText(label, fx, fy);
    const lw = ctx.measureText(label).width + 4;
    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 9px ${FONT_SANS}`;
    ctx.fillText(fitSingleLine(ctx, String(val || '—'), Math.max(40, maxW - lw)), fx + lw, fy);
  };

  drawField('TITULAR:', data.holder.name, col1X, y + 30, halfW);
  drawField(
    'ASIENTOS:',
    `${data.totals.totalSeats} (${data.totals.adults} ad., ${data.totals.children} niño${data.totals.children === 1 ? '' : 's'}${data.totals.infants > 0 ? `, +${data.totals.infants} p.` : ''})`,
    col2X,
    y + 30,
    halfW
  );
  drawField('CORREO:', data.holder.email, col1X, y + 47, halfW);
  drawField('CELULAR / WA:', data.holder.phone, col2X, y + 47, halfW);
  drawField('VIAJE:', data.trip.title, col1X, y + 64, halfW);
  drawField('EMERGENCIA:', data.holder.emergencyContact, col2X, y + 64, halfW);
  drawField('MÉTODO DE PAGO:', data.totals.paymentMethod, col1X, y + 81, CONTENT_W - 20);

  y += holderBoxH + 8;

  // Bloque 2: Tabla económica
  const tblHeaderH = 21;
  const rowH = 21;
  const tblBodyH = data.lineItems.length * rowH;
  const summaryBarH = 24;
  const tblTotalH = tblHeaderH + tblBodyH + summaryBarH;

  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, tblTotalH, 7);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.save();
  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, tblTotalH, 7);
  ctx.clip();
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(MARGIN_X, y, CONTENT_W, tblHeaderH);

  const cDescX = MARGIN_X + 10;
  const cPriceRight = MARGIN_X + CONTENT_W * 0.67;
  const cQtyCenter = MARGIN_X + CONTENT_W * 0.77;
  const cTotRight = MARGIN_X + CONTENT_W - 10;

  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 8px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText('DESCRIPCIÓN', cDescX, y + 14);
  ctx.textAlign = 'right';
  ctx.fillText('PRECIO UNIT.', cPriceRight, y + 14);
  ctx.textAlign = 'center';
  ctx.fillText('LUGARES', cQtyCenter, y + 14);
  ctx.textAlign = 'right';
  ctx.fillText('TOTAL', cTotRight, y + 14);

  let ry = y + tblHeaderH;
  data.lineItems.forEach((item, idx) => {
    if (idx % 2 === 1) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(MARGIN_X, ry, CONTENT_W, rowH);
    }
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, ry + rowH);
    ctx.lineTo(MARGIN_X + CONTENT_W, ry + rowH);
    ctx.stroke();

    ctx.fillStyle = item.total < 0 ? '#047857' : '#0f172a';
    ctx.font = `600 9px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(fitSingleLine(ctx, item.description, CONTENT_W * 0.51), cDescX, ry + 14);

    ctx.textAlign = 'right';
    ctx.fillText(formatMXN(item.unitPrice), cPriceRight, ry + 14);
    ctx.textAlign = 'center';
    ctx.fillText(String(item.seats), cQtyCenter, ry + 14);
    ctx.textAlign = 'right';
    ctx.font = `bold 9px ${FONT_SANS}`;
    ctx.fillText(formatMXN(item.total), cTotRight, ry + 14);

    ry += rowH;
  });

  // Barra inferior de tabla: Total | Abono | Restante (bien espaciados)
  ctx.fillStyle = '#eff6ff';
  ctx.fillRect(MARGIN_X, ry, CONTENT_W, summaryBarH);

  ctx.font = `bold 9px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1e3a8a';
  ctx.fillText(`TOTAL VIAJE: ${formatMXN(data.totals.totalAmount)}`, MARGIN_X + 10, ry + 15);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#047857';
  ctx.fillText(
    `ABONADO: ${formatMXN(data.totals.totalPaid)}`,
    MARGIN_X + CONTENT_W * 0.5,
    ry + 15
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = data.totals.remaining > 0 ? '#b45309' : '#047857';
  ctx.fillText(
    data.totals.credit > 0
      ? `SALDO A FAVOR: ${formatMXN(data.totals.credit)}`
      : `RESTANTE: ${formatMXN(data.totals.remaining)}`,
    MARGIN_X + CONTENT_W - 10,
    ry + 15
  );
  ctx.restore();
  ctx.textAlign = 'left';

  y += tblTotalH + 8;

  // Franja de fechas límite exactas de liquidación (con ajuste automático de líneas)
  if (data.trip.fiftyPercentDate && data.trip.hundredPercentDate) {
    const deadlineText = `FECHAS LÍMITE DE PAGO (${data.trip.isLongTrip ? 'Viaje largo' : 'Viaje corto'}): Más del 50% a más tardar el ${formatDateES(data.trip.fiftyPercentDate)}  ·  Liquidación 100% a más tardar el ${formatDateES(data.trip.hundredPercentDate)}.`;
    ctx.font = `bold 8.5px ${FONT_SANS}`;
    const dLines = wrapTextLines(ctx, deadlineText, CONTENT_W - 20);
    const dBoxH = 12 + dLines.length * 12;

    drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, dBoxH, 6);
    ctx.fillStyle = '#fffbeb';
    ctx.fill();
    ctx.strokeStyle = '#fcd34d';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    ctx.fillStyle = '#92400e';
    dLines.forEach((line, idx) => {
      ctx.fillText(line, MARGIN_X + 10, y + 14 + idx * 12);
    });
    y += dBoxH + 8;
  }

  // Bloque 3: TRANSPORTE / HOSPEDAJE (si aplica) / SERVICIOS
  const cardGap = 8;
  const hasLodgingCard = data.lodging.hasLodging;
  const cardCount = hasLodgingCard ? 3 : 2;
  const cardW = (CONTENT_W - cardGap * (cardCount - 1)) / cardCount;

  const buildCardLines = (items, maxW) => {
    const out = [];
    items.forEach((entry) => {
      if (entry.heading) {
        out.push({ type: 'heading', text: entry.heading });
      }
      if (entry.text) {
        ctx.font = entry.bold ? `bold 8.8px ${FONT_SANS}` : `8.8px ${FONT_SANS}`;
        const wrapped = wrapTextLines(ctx, entry.text, maxW);
        wrapped.forEach((line) =>
          out.push({ type: entry.bold ? 'bold' : 'text', text: line, color: entry.color })
        );
      }
    });
    return out;
  };

  const transportEntries = [
    { heading: 'TRANSPORTE INICIAL', text: data.trip.transportType, bold: true },
    {
      heading: 'SALIDA',
      text: `${data.trip.departureDateFormatted} · ${data.trip.departureTime}`,
      bold: true,
    },
    {
      heading: 'REGRESO APROXIMADO',
      text: `${data.trip.returnDateFormatted}${data.trip.returnTime ? ` · ${data.trip.returnTime}` : ''}`,
      bold: true,
    },
    { heading: 'PUNTO DE PARTIDA Y REGRESO', text: data.trip.departurePlace },
  ];

  const lodgingEntries = hasLodgingCard
    ? [
        {
          heading: 'HOTEL SEDE',
          text: data.lodging.hotelName
            ? `${data.lodging.hotelName}${data.lodging.hotelStarsText ? ` ${data.lodging.hotelStarsText}` : ''}`
            : 'Hotel categoría turística por confirmar',
          bold: true,
        },
        ...(data.lodging.hotelAddress
          ? [{ heading: 'DIRECCIÓN', text: data.lodging.hotelAddress }]
          : []),
        {
          heading: 'PLAN DE HOSPEDAJE',
          text: data.lodging.roomSummary || 'Habitación privada (mín. 2, máx. 4 personas)',
        },
      ]
    : [];

  const serviceEntries = data.inclusions.map((inc) => ({
    text: `✓ ${inc}`,
  }));

  const cardDataList = [
    { title: 'TRANSPORTE', color: '#1d4ed8', lines: buildCardLines(transportEntries, cardW - 16) },
    ...(hasLodgingCard
      ? [{ title: 'HOSPEDAJE', color: '#4338ca', lines: buildCardLines(lodgingEntries, cardW - 16) }]
      : []),
    { title: 'SERVICIOS INCLUIDOS', color: '#047857', lines: buildCardLines(serviceEntries, cardW - 16) },
  ];

  const calcCardH = (lines) => {
    let h = 28;
    lines.forEach((l) => {
      h += l.type === 'heading' ? 11.5 : 11.5;
    });
    return h + 8;
  };

  const maxCardH = Math.max(110, ...cardDataList.map((c) => calcCardH(c.lines)));
  ensureSpace(maxCardH + 8);

  cardDataList.forEach((card, idx) => {
    const cx = MARGIN_X + idx * (cardW + cardGap);
    drawRoundedRect(ctx, cx, y, cardW, maxCardH, 7);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    ctx.save();
    drawRoundedRect(ctx, cx, y, cardW, maxCardH, 7);
    ctx.clip();
    ctx.fillStyle = card.color;
    ctx.fillRect(cx, y, cardW, 19);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 8px ${FONT_SANS}`;
    ctx.fillText(card.title, cx + 8, y + 12.5);

    let cy = y + 31;
    card.lines.forEach((l) => {
      if (l.type === 'heading') {
        ctx.fillStyle = '#64748b';
        ctx.font = `bold 7px ${FONT_SANS}`;
        ctx.fillText(l.text, cx + 8, cy);
        cy += 11;
      } else {
        ctx.fillStyle = l.color || '#0f172a';
        ctx.font = l.type === 'bold' ? `bold 8.8px ${FONT_SANS}` : `8.8px ${FONT_SANS}`;
        ctx.fillText(l.text, cx + 8, cy);
        cy += 11.8;
      }
    });
    ctx.restore();
  });

  y += maxCardH + 9;

  // Bloque 4: Pasajeros registrados (2 columnas limpias)
  const paxRows = Math.max(1, Math.ceil(data.passengers.length / 2));
  const paxExtraH = data.totals.infants > 0 ? 15 : 0;
  const paxBoxH = 26 + paxRows * 15 + paxExtraH + 6;

  ensureSpace(paxBoxH + 8);

  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, paxBoxH, 7);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.fillStyle = '#1e3a8a';
  ctx.font = `bold 8.5px ${FONT_SANS}`;
  ctx.fillText(
    `PASAJERO(S) REGISTRADOS (${data.totals.totalSeats} asiento${data.totals.totalSeats === 1 ? '' : 's'}${data.totals.infants > 0 ? ` · ${data.totals.infants} en piernas` : ''})`,
    MARGIN_X + 10,
    y + 15
  );

  const py = y + 30;
  const paxColW = (CONTENT_W - 28) / 2;
  data.passengers.forEach((paxName, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const px = MARGIN_X + 10 + col * (paxColW + 8);
    const curY = py + row * 15;
    ctx.fillStyle = '#0f172a';
    ctx.font = `600 9px ${FONT_SANS}`;
    ctx.fillText(fitSingleLine(ctx, `${idx + 1}. ${paxName}`, paxColW), px, curY);
  });

  if (data.totals.infants > 0) {
    ctx.fillStyle = '#475569';
    ctx.font = `italic 8.5px ${FONT_SANS}`;
    ctx.fillText(
      `* Menores de hasta 3 años viajando en piernas (${data.totals.infants}) no ocupan asiento y no incluyen costos de entradas.`,
      MARGIN_X + 10,
      py + paxRows * 15 + 3
    );
  }

  y += paxBoxH + 14;

  // ==========================================================================
  // POLÍTICAS Y CONDICIONES (COMIENZA DIRECTO EN LA PÁGINA 1 SIN ESPACIO VACÍO)
  // ==========================================================================
  // Solo salta de página si ya no caben al menos el título + inicio de Cláusula I
  ensureSpace(88);

  // Banner de título de Políticas y Condiciones
  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, 24, 6);
  ctx.fillStyle = '#1e3a8a';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 11px ${FONT_SANS}`;
  ctx.fillText(
    `POLÍTICAS Y CONDICIONES · ${data.agency.name.toUpperCase()}`,
    MARGIN_X + 10,
    y + 16
  );
  y += 38;

  const BODY_FONT = `10.5px ${FONT_SANS}`;
  const BODY_LINE_H = 14.5;
  const CLAUSE_TITLE_FONT = `bold 10.8px ${FONT_SANS}`;
  const CLAUSE_TITLE_LINE_H = 14.5;

  data.clauses.forEach((clause) => {
    ctx.font = CLAUSE_TITLE_FONT;
    const titleLines = wrapTextLines(ctx, `${clause.roman}. ${clause.title}`, CONTENT_W);
    // Evitar título huérfano al final de una página
    ensureSpace(titleLines.length * CLAUSE_TITLE_LINE_H + BODY_LINE_H * 2 + 10);

    ctx.fillStyle = '#0f172a';
    ctx.font = CLAUSE_TITLE_FONT;
    titleLines.forEach((tLine) => {
      ctx.fillText(tLine, MARGIN_X, y);
      y += CLAUSE_TITLE_LINE_H;
    });
    y += 2;

    clause.paragraphs.forEach((para) => {
      ctx.font = BODY_FONT;
      const lines = wrapTextLines(ctx, para, CONTENT_W);
      lines.forEach((line) => {
        ensureSpace(BODY_LINE_H + 4);
        ctx.fillStyle = '#1e293b';
        ctx.font = BODY_FONT;
        ctx.fillText(line, MARGIN_X, y);
        y += BODY_LINE_H;
      });
      y += 5;
    });
    y += 5;
  });

  // Bloque Carta Responsiva
  ensureSpace(90);
  y += 4;
  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, 24, 6);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 10.5px ${FONT_SANS}`;
  ctx.fillText('CARTA RESPONSIVA Y NORMAS DE CONDUCTA DEL VIAJERO', MARGIN_X + 10, y + 16);
  y += 38;

  data.responsivaParagraphs.forEach((para, idx) => {
    ctx.font = BODY_FONT;
    const lines = wrapTextLines(ctx, `${idx + 1}. ${para}`, CONTENT_W - 4);
    lines.forEach((line) => {
      ensureSpace(BODY_LINE_H + 4);
      ctx.fillStyle = '#1e293b';
      ctx.font = BODY_FONT;
      ctx.fillText(line, MARGIN_X + 2, y);
      y += BODY_LINE_H;
    });
    y += 5.5;
  });

  // Bloque Final: Aceptación y Firma Electrónica (nunca dividido entre páginas)
  const sigBlockH = 148;
  ensureSpace(sigBlockH + 12);
  y += 10;

  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, sigBlockH, 8);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 9.8px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  const acceptText = fitSingleLine(
    ctx,
    `ACEPTO LOS TÉRMINOS, CONDICIONES Y CARTA RESPONSIVA DE ${data.agency.name.toUpperCase()}`,
    CONTENT_W - 24
  );
  ctx.fillText(acceptText, PT_W / 2, y + 19);

  // Recuadro blanco para firma autógrafa digital
  const sigBoxW = 240;
  const sigBoxH = 62;
  const sigBoxX = (PT_W - sigBoxW) / 2;
  const sigBoxY = y + 28;
  drawRoundedRect(ctx, sigBoxX, sigBoxY, sigBoxW, sigBoxH, 6);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (sigImg) {
    const pad = 6;
    const maxW = sigBoxW - pad * 2;
    const maxH = sigBoxH - pad * 2;
    const scale = Math.min(maxW / Math.max(1, sigImg.width), maxH / Math.max(1, sigImg.height));
    const drawW = sigImg.width * scale;
    const drawH = sigImg.height * scale;
    ctx.drawImage(
      sigImg,
      sigBoxX + (sigBoxW - drawW) / 2,
      sigBoxY + (sigBoxH - drawH) / 2,
      drawW,
      drawH
    );
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = `italic 9.5px ${FONT_SANS}`;
    ctx.fillText('Firma electrónica registrada en plataforma', PT_W / 2, sigBoxY + 34);
  }

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 10.5px ${FONT_SANS}`;
  ctx.fillText(data.holder.name.toUpperCase(), PT_W / 2, sigBoxY + sigBoxH + 17);

  ctx.fillStyle = '#475569';
  ctx.font = `8.8px ${FONT_SANS}`;
  ctx.fillText(
    `Folio: ${data.folio}   ·   WhatsApp: ${data.holder.phone}   ·   Registro digital: ${data.signedAtText}`,
    PT_W / 2,
    sigBoxY + sigBoxH + 31
  );

  ctx.fillStyle = '#64748b';
  ctx.font = `8px ${FONT_SANS}`;
  ctx.fillText(
    'Firma electrónica en representación del titular y acompañantes registrados en este contrato.',
    PT_W / 2,
    sigBoxY + sigBoxH + 44
  );
  ctx.textAlign = 'left';

  // Numeración y pies de página
  drawPageFooters(pages, data);

  // Convertir cada página a JPEG de alta calidad y empaquetar en PDF 1.4 válido
  const jpegPages = pages.map((p) => dataUrlToUint8Array(p.canvas.toDataURL('image/jpeg', 0.92)));
  const blob = buildPdfBlobFromJpegPages(jpegPages);
  const safeFolio = String(data.folio || 'CONTRATO').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Contrato-${safeFolio}.pdf`;

  return { blob, filename, data };
}

export async function downloadContractPdf(params) {
  const { blob, filename, data } = await generateContractPdfBlob(params);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename, data };
}
