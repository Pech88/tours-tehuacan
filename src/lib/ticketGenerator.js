import { BRAND_INFO } from './supabase';
import { formatMXN } from './pricing';

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export async function generateBoardingPassDataUrl({
  templateUrl,
  folio,
  holderName,
  tourTitle,
  departureDate,
  departureTime,
  departurePlace,
  adultSeats = 1,
  childSeats = 0,
  lapInfants = 0,
}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 620;
  const ctx = canvas.getContext('2d');

  // Fondo: si hay plantilla subida en agencia se dibuja; si no, diseño oficial Tours Tehuacán
  let hasTemplate = false;
  if (templateUrl) {
    try {
      const bg = await loadImage(templateUrl);
      ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);
      hasTemplate = true;
    } catch {
      hasTemplate = false;
    }
  }

  if (!hasTemplate) {
    // Fondo base estilo pase de abordar
    ctx.fillStyle = '#F4F6F8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Tarjeta blanca principal
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, 28, 28, 1144, 564, 28);
    ctx.fill();

    // Franja superior azul rey
    ctx.fillStyle = BRAND_INFO.colors.royalBlue;
    drawRoundedRect(ctx, 28, 28, 1144, 128, 28);
    ctx.fill();
    ctx.fillRect(28, 110, 1144, 46);

    // Acento naranja lateral derecho
    ctx.fillStyle = BRAND_INFO.colors.orange;
    ctx.fillRect(835, 28, 10, 564);

    // Intentar dibujar logo oficial
    try {
      const logo = await loadImage('/logo-tours-tehuacan.png');
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRect(ctx, 52, 44, 185, 94, 14);
      ctx.fill();
      ctx.drawImage(logo, 62, 50, 165, 82);
    } catch {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText('TOURS TEHUACÁN', 56, 98);
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('PASE DE ABORDAR OFICIAL', 265, 86);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#DBEAFE';
    ctx.fillText(`${BRAND_INFO.slogan} · RNT ${BRAND_INFO.rnt}`, 265, 116);
  } else {
    // Panel semitransparente legible sobre la imagen de fondo personalizada
    ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
    drawRoundedRect(ctx, 40, 40, 1120, 540, 24);
    ctx.fill();

    ctx.fillStyle = BRAND_INFO.colors.royalBlue;
    drawRoundedRect(ctx, 40, 40, 1120, 96, 24);
    ctx.fill();
    ctx.fillRect(40, 104, 1120, 32);

    try {
      const logo = await loadImage('/logo-tours-tehuacan.png');
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRect(ctx, 58, 50, 155, 76, 12);
      ctx.fill();
      ctx.drawImage(logo, 66, 55, 140, 66);
    } catch {
      // Sin logo si no carga
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('PASE DE ABORDAR · TOURS TEHUACÁN', 235, 96);
  }

  // Datos principales (lado izquierdo)
  const totalSeats = Number(adultSeats || 0) + Number(childSeats || 0);
  const seatsLabel =
    `${totalSeats} asiento(s) (${adultSeats} adulto${adultSeats === 1 ? '' : 's'}` +
    (childSeats > 0 ? `, ${childSeats} niño${childSeats === 1 ? '' : 's'}` : '') +
    (lapInfants > 0 ? ` + ${lapInfants} en piernas` : '') +
    ')';

  // Folio destacado arriba a la derecha
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('FOLIO DE RESERVACIÓN', 875, 72);
  ctx.fillStyle = BRAND_INFO.colors.limeGreen;
  ctx.font = 'bold 28px monospace';
  ctx.fillText(folio || 'TT-PENDIENTE', 875, 110);

  // Etiquetas y valores del pasajero
  const drawField = (label, value, x, y, maxWidth = 740, valueSize = 24) => {
    ctx.fillStyle = '#64748B';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(label.toUpperCase(), x, y);

    ctx.fillStyle = '#111111';
    ctx.font = `bold ${valueSize}px sans-serif`;
    const text = String(value || 'Por confirmar');
    ctx.fillText(text.slice(0, Math.floor(maxWidth / (valueSize * 0.52))), x, y + 30);
  };

  drawField('Titular de la reservación', holderName, 64, 205, 740, 26);
  drawField('Destino / Tour', tourTitle, 64, 295, 740, 25);
  drawField('Fecha de salida', departureDate, 64, 385, 340, 22);
  drawField('Hora de salida', departureTime || 'Por confirmar', 430, 385, 360, 22);
  drawField('Lugar de abordaje / salida', departurePlace || 'Tehuacán, Puebla', 64, 475, 740, 21);

  // Talón derecho (resumen rápido para abordar)
  ctx.strokeStyle = '#CBD5E1';
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(840, 155);
  ctx.lineTo(840, 565);
  ctx.stroke();
  ctx.setLineDash([]);

  drawField('Pasajero titular', holderName, 870, 205, 275, 19);
  drawField('Fecha', departureDate, 870, 290, 275, 19);
  drawField('Lugares reservados', seatsLabel, 870, 375, 275, 16);

  ctx.fillStyle = BRAND_INFO.colors.royalBlue;
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText(`WhatsApp: ${BRAND_INFO.whatsapp}`, 870, 485);
  ctx.fillStyle = '#475569';
  ctx.font = '13px sans-serif';
  ctx.fillText('Presenta este boleto al abordar.', 870, 512);
  ctx.fillText('¡Buen viaje con Tours Tehuacán!', 870, 535);

  return canvas.toDataURL('image/png');
}

export function buildWhatsAppConfirmationUrl({
  phone,
  folio,
  holderName,
  tourTitle,
  departureDate,
  departureTime,
  departurePlace,
  totalSeats,
  totalAmount,
  totalPaid,
  isUpdate = false,
}) {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  const targetPhone = cleanPhone.length === 10 ? `52${cleanPhone}` : cleanPhone;

  const header = isUpdate
    ? `¡Hola *${holderName}*! Actualizamos tu reservación en *Tours Tehuacán* 🚌✨`
    : `¡Hola *${holderName}*! Tu reservación en *Tours Tehuacán* ha sido registrada 🚌✨`;

  const message = [
    header,
    '',
    `🎫 *Folio:* ${folio}`,
    `📍 *Viaje:* ${tourTitle}`,
    `📅 *Fecha:* ${departureDate}`,
    `⏰ *Hora de salida:* ${departureTime || 'Por confirmar'}`,
    `📌 *Punto de abordaje:* ${departurePlace || 'Por confirmar'}`,
    `💺 *Asientos:* ${totalSeats}`,
    `💰 *Total del viaje:* ${formatMXN(totalAmount)}`,
    `✅ *Total abonado:* ${formatMXN(totalPaid)}`,
    '',
    'Recuerda guardar tu *Pase de Abordar* y tu *Contrato* en PDF. Puedes consultar tu reservación o enviar abonos en nuestra página con tu Folio o CURP.',
    `¡Gracias por viajar con nosotros! — *${BRAND_INFO.slogan}*`,
  ].join('\n');

  const encoded = encodeURIComponent(message);
  return targetPhone
    ? `https://wa.me/${targetPhone}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

export function buildEmailConfirmationUrl({
  email,
  folio,
  holderName,
  tourTitle,
  departureDate,
  departureTime,
  departurePlace,
  totalSeats,
  totalAmount,
  totalPaid,
  isUpdate = false,
}) {
  const subject = isUpdate
    ? `Actualización / Abono confirmado - Folio ${folio} | Tours Tehuacán`
    : `Confirmación de Reservación y Pase de Abordar - Folio ${folio} | Tours Tehuacán`;

  const body = [
    `Hola ${holderName},`,
    '',
    isUpdate
      ? 'Te confirmamos que hemos registrado la actualización/abono de tu reservación en Tours Tehuacán:'
      : '¡Gracias por reservar con Tours Tehuacán! Aquí tienes los datos principales de tu viaje:',
    '',
    `Folio: ${folio}`,
    `Viaje: ${tourTitle}`,
    `Fecha: ${departureDate}`,
    `Hora de salida: ${departureTime || 'Por confirmar'}`,
    `Lugar de salida: ${departurePlace || 'Por confirmar'}`,
    `Asientos reservados: ${totalSeats}`,
    `Total del viaje: ${formatMXN(totalAmount)}`,
    `Total abonado: ${formatMXN(totalPaid)}`,
    '',
    'Nota: Adjunta o conserva tu imagen de Pase de Abordar y tu Contrato en PDF descargados desde la plataforma.',
    '',
    `Atentamente,`,
    `${BRAND_INFO.agencyName} (${BRAND_INFO.email})`,
    `Tel / WhatsApp: ${BRAND_INFO.whatsapp}`,
    `RNT: ${BRAND_INFO.rnt}`,
  ].join('\n');

  return `mailto:${encodeURIComponent(email || '')}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(body)}`;
}