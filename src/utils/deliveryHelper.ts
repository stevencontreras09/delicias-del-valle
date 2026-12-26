import { Pedido, ZonaDelivery } from '../types';
import { buildWhatsAppUrl } from './whatsappHelper';
import {
  extractCoordsFromPedido,
  calculateHaversineDistanceKm,
  estimateDrivingMinutes,
  getSavedWorkshopCoords,
  WorkshopLocation,
} from './routeOptimizer';

const PRODUCTION_APP_ORIGIN = 'https://delicias-del-valle.vercel.app';
export const DELICIAS_WORKSHOP_WHATSAPP_PHONE = '18495229264';
export const DELIVERY_PRICING_STORAGE_KEY = 'delicias_delivery_pricing_config';

export interface DeliveryPricingConfig {
  tarifaBase: number;                // Tarifa mínima de salida (ej. RD$ 150)
  kmIncluidos: number;               // Kilómetros cubiertos por la tarifa base (ej. 2 km)
  precioPorKm: number;               // Costo por cada km adicional (ej. RD$ 35/km)
  redondeoMultiplo: number;          // Redondeo amigable (ej. RD$ 25)
  tarifaMinima: number;              // Piso mínimo garantizado (ej. RD$ 150)
  tarifaMaximaSantoDomingo: number;  // Tope máximo únicamente para Santo Domingo (ej. RD$ 500)
  updatedAt?: string;
}

export const DEFAULT_DELIVERY_PRICING_CONFIG: DeliveryPricingConfig = {
  tarifaBase: 150,
  kmIncluidos: 2,
  precioPorKm: 35,
  redondeoMultiplo: 25,
  tarifaMinima: 150,
  tarifaMaximaSantoDomingo: 500,
};

export function getSavedDeliveryPricingConfig(): DeliveryPricingConfig {
  if (typeof window === 'undefined') return DEFAULT_DELIVERY_PRICING_CONFIG;
  try {
    const raw = localStorage.getItem(DELIVERY_PRICING_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        tarifaBase: Math.max(0, Number(p.tarifaBase ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaBase)),
        kmIncluidos: Math.max(0, Number(p.kmIncluidos ?? DEFAULT_DELIVERY_PRICING_CONFIG.kmIncluidos)),
        precioPorKm: Math.max(0, Number(p.precioPorKm ?? DEFAULT_DELIVERY_PRICING_CONFIG.precioPorKm)),
        redondeoMultiplo: Math.max(1, Number(p.redondeoMultiplo ?? DEFAULT_DELIVERY_PRICING_CONFIG.redondeoMultiplo)),
        tarifaMinima: Math.max(0, Number(p.tarifaMinima ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaMinima)),
        tarifaMaximaSantoDomingo: Math.max(
          0,
          Number(p.tarifaMaximaSantoDomingo ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaMaximaSantoDomingo)
        ),
        updatedAt: p.updatedAt,
      };
    }
  } catch {}
  return DEFAULT_DELIVERY_PRICING_CONFIG;
}

export function cacheDeliveryPricingConfig(config: DeliveryPricingConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DELIVERY_PRICING_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}

/**
 * Determina si una ubicación pertenece al Gran Santo Domingo (Distrito Nacional,
 * Santo Domingo Este, Norte, Oeste y Los Alcarrizos) usando límites geográficos precisos.
 */
export function isWithinSantoDomingoArea(
  coords?: { lat: number; lng: number } | null,
  direccion?: string
): boolean {
  if (coords && typeof coords.lat === 'number' && typeof coords.lng === 'number') {
    const inMetroBox =
      coords.lat >= 18.40 &&
      coords.lat <= 18.60 &&
      coords.lng >= -70.06 &&
      coords.lng <= -69.72;
    return inMetroBox;
  }

  if (direccion && direccion.trim()) {
    const normalized = direccion
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    return (
      normalized.includes('santo domingo') ||
      normalized.includes('distrito nacional') ||
      /\bd\.?\s*n\.?\b/.test(normalized)
    );
  }

  return false;
}

export interface DistanceDeliveryEstimate {
  distanceKm: number;
  estimatedMinutes: number;
  isRoadDistance: boolean;
  kmExtra: number;
  tarifaBaseDistancia: number;
  recargoVolumen: number;
  precioRecomendado: number;
  precioSoloDistancia: number;
  precioSinTope: number;
  esSantoDomingo: boolean;
  topeAplicado: boolean;
  topeMaximoMonto: number | null;
  escalaVolumen: RecargoDeliveryEscalonado;
  configUsada: DeliveryPricingConfig;
}

/**
 * Calcula el precio estimado de delivery según la distancia en kilómetros entre el Taller y el Cliente,
 * combinando la tarifa base + km adicionales y el recargo de cuidado/volumen del pedido.
 * En Santo Domingo aplica automáticamente el límite máximo configurado (RD$ 500 por defecto).
 */
export function calcularTarifaPorDistancia(params: {
  clientCoords: { lat: number; lng: number };
  workshopCoords?: Pick<WorkshopLocation, 'lat' | 'lng'>;
  direccionEntrega?: string;
  subtotalPedido?: number;
  roadDistanceKm?: number | null;
  roadMinutes?: number | null;
  config?: DeliveryPricingConfig;
}): DistanceDeliveryEstimate {
  const cfg = params.config || getSavedDeliveryPricingConfig();
  const origin = params.workshopCoords || getSavedWorkshopCoords();

  const hasRoad =
    typeof params.roadDistanceKm === 'number' &&
    !isNaN(params.roadDistanceKm) &&
    params.roadDistanceKm >= 0;

  const haversineKm = calculateHaversineDistanceKm(
    origin.lat,
    origin.lng,
    params.clientCoords.lat,
    params.clientCoords.lng
  );
  const distanceKm = hasRoad
    ? Math.round(params.roadDistanceKm! * 10) / 10
    : Math.round(haversineKm * 1.3 * 10) / 10;

  const estimatedMinutes =
    typeof params.roadMinutes === 'number' && !isNaN(params.roadMinutes) && params.roadMinutes > 0
      ? Math.max(3, Math.round(params.roadMinutes))
      : estimateDrivingMinutes(distanceKm);

  const kmExtra = Math.max(0, Math.round((distanceKm - cfg.kmIncluidos) * 10) / 10);
  const rawDistanceCost = Math.max(cfg.tarifaMinima, cfg.tarifaBase + kmExtra * cfg.precioPorKm);
  const step = Math.max(1, cfg.redondeoMultiplo || 25);
  const rawPrecioSoloDistancia = Math.max(cfg.tarifaMinima, Math.round(rawDistanceCost / step) * step);

  const escalaVolumen = calcularTarifaDeliveryEscalonada(
    rawPrecioSoloDistancia,
    Number(params.subtotalPedido || 0)
  );

  const esSantoDomingo = isWithinSantoDomingoArea(params.clientCoords, params.direccionEntrega);
  const maxSD = Number(cfg.tarifaMaximaSantoDomingo ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaMaximaSantoDomingo);
  const precioSinTope = escalaVolumen.tarifaTotalSugerida;

  const shouldCap = esSantoDomingo && maxSD > 0;
  const precioSoloDistancia = shouldCap ? Math.min(rawPrecioSoloDistancia, maxSD) : rawPrecioSoloDistancia;
  const precioRecomendado = shouldCap ? Math.min(precioSinTope, maxSD) : precioSinTope;
  const topeAplicado = shouldCap && precioSinTope > maxSD;

  return {
    distanceKm,
    estimatedMinutes,
    isRoadDistance: hasRoad,
    kmExtra,
    tarifaBaseDistancia: precioSoloDistancia,
    recargoVolumen: escalaVolumen.recargoMonto,
    precioSoloDistancia,
    precioRecomendado,
    precioSinTope,
    esSantoDomingo,
    topeAplicado,
    topeMaximoMonto: shouldCap ? maxSD : null,
    escalaVolumen,
    configUsada: cfg,
  };
}

/**
 * Genera un código PIN seguro y determinista de 4 dígitos (1000-9999) para un pedido.
 * Permite que tanto el cliente como el repartidor validen la entrega con el mismo código
 * incluso antes de escribir registros adicionales en la base de datos.
 */
export const generateOrderDeliveryPin = (pedidoId: number, numeroFactura?: string): string => {
  const seed = `${pedidoId}|${(numeroFactura || '').trim().toUpperCase()}|DV_PIN_2026`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const code = 1000 + (Math.abs(hash) % 9000);
  return String(code);
};

/**
 * Genera el enlace de WhatsApp de 1 toque para avisar al cliente que el repartidor está llegando (~5 min)
 */
export const generateArrivingSoonWhatsAppUrl = (pedido: Pedido, etaMinutes = 5): string => {
  const clienteNombre = pedido.cliente_nombre || 'Estimado/a cliente';
  const factura = pedido.numero_factura || `Orden #${pedido.id}`;
  const trackingUrl = buildPublicTrackingUrl(pedido);

  const saldoPendienteNum = Number(pedido.saldo_pendiente ?? 0);
  const fleteNum = Number(pedido.costo_delivery ?? pedido.costo_envio ?? 0);
  const totalCobrarNum = saldoPendienteNum + (pedido.cobro_delivery_al_recibir ? fleteNum : 0);

  const lines = [
    `✨ *¡HOLA ${clienteNombre.toUpperCase()}!*`,
    `Tu repartidor de *Delicias del Valle* está a aproximadamente *${Math.max(1, etaMinutes)} minutos* de tu dirección con tu pedido (*${factura}*).`,
    ``,
    totalCobrarNum > 0
      ? `• *Monto pendiente al recibir:* RD$ ${totalCobrarNum.toLocaleString('es-DO', { minimumFractionDigits: 2 })}`
      : `✅ *Tu pedido está pagado al 100%.*`,
    `• Ten a mano tu *PIN de entrega* visible en el enlace de seguimiento:`,
    `${trackingUrl}`,
    ``,
    `¡Nos vemos en unos minutos! ✨`,
  ];

  return buildWhatsAppUrl(pedido.cliente_telefono || '', lines.join('\n'));
};

/**
 * Enlace de WhatsApp para que el cliente escriba directamente a su repartidor desde el rastreo público
 */
export const generateClientToDriverWhatsAppUrl = (
  repartidorTelefono: string,
  pedido: Pick<Pedido, 'numero_factura' | 'cliente_nombre'>
): string => {
  const msg = `Hola, soy *${pedido.cliente_nombre || 'cliente'}* de Delicias del Valle. Te escribo sobre mi entrega *${pedido.numero_factura}* que estoy siguiendo en el mapa.`;
  return buildWhatsAppUrl(repartidorTelefono, msg);
};

/**
 * Enlace de WhatsApp para que el cliente escriba al taller de Delicias del Valle desde el rastreo público
 */
export const generateClientToWorkshopWhatsAppUrl = (
  pedido: Pick<Pedido, 'numero_factura' | 'cliente_nombre'>,
  workshopPhone = DELICIAS_WORKSHOP_WHATSAPP_PHONE
): string => {
  const msg = `Hola Delicias del Valle ✨ Soy *${pedido.cliente_nombre || 'cliente'}* y tengo una consulta sobre el seguimiento de mi pedido *${pedido.numero_factura}*.`;
  return buildWhatsAppUrl(workshopPhone, msg);
};

/**
 * Genera el enlace público de seguimiento en vivo para un pedido.
 * Incluye tanto el código de factura como el ID numérico (`pid`) para garantizar
 * la búsqueda en Supabase incluso si la factura tiene numeración antigua o normalizada.
 */
export const buildPublicTrackingUrl = (pedido: Pick<Pedido, 'id' | 'numero_factura'>): string => {
  let trackingBase = PRODUCTION_APP_ORIGIN;
  if (typeof window !== 'undefined' && window.location.origin) {
    const origin = window.location.origin;
    const isLocal =
      origin.includes('localhost') ||
      origin.includes('127.0.0.1') ||
      origin.startsWith('http://192.168.') ||
      origin.startsWith('http://10.');
    trackingBase = isLocal ? PRODUCTION_APP_ORIGIN : origin;
  }
  const ref = pedido.numero_factura?.trim() || String(pedido.id);
  const pidParam = pedido.id ? `&pid=${encodeURIComponent(String(pedido.id))}` : '';
  return `${trackingBase}/?rastreo=${encodeURIComponent(ref)}${pidParam}`;
};

/**
 * Genera el enlace directo a Google Maps para navegación
 */
export const getGoogleMapsUrl = (direccion: string, referencia?: string, explicitMapsUrl?: string): string => {
  if (explicitMapsUrl && (explicitMapsUrl.startsWith('http://') || explicitMapsUrl.startsWith('https://'))) {
    return explicitMapsUrl;
  }
  if (!direccion) return 'https://www.google.com/maps';
  const query = `${direccion}${referencia ? ` (${referencia})` : ''}, República Dominicana`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
};

/**
 * Genera el enlace directo a Waze para navegación GPS en tiempo real
 */
export const getWazeUrl = (direccion: string, explicitMapsUrl?: string): string => {
  if (explicitMapsUrl) {
    const coords = extractCoordsFromPedido({ maps_url: explicitMapsUrl } as Pedido);
    if (coords) {
      return `https://waze.com/ul?ll=${coords.lat},${coords.lng}&navigate=yes`;
    }
  }
  if (!direccion) return 'https://waze.com';
  const query = `${direccion}, República Dominicana`;
  return `https://waze.com/ul?q=${encodeURIComponent(query)}&navigate=yes`;
};

/**
 * Información del escalado de tarifa de delivery según el volumen y monto del pedido.
 * Reconoce el mayor riesgo, cuidado y espacio que requieren los pedidos grandes de repostería.
 */
export interface RecargoDeliveryEscalonado {
  tarifaBase: number;
  recargoMonto: number;
  tarifaTotalSugerida: number;
  rangoAplicado: 'estandar' | 'medio' | 'grande' | 'banquete';
  descripcion: string;
  badgeLabel: string;
  badgeStyle: string;
}

/**
 * Calcula la tarifa justa de delivery combinando la zona geográfica con el tramo de monto del pedido:
 * - Hasta RD$ 1,500: Tarifa base de zona (+RD$ 0)
 * - RD$ 1,501 - RD$ 3,500: Tarifa base + RD$ 100
 * - RD$ 3,501 - RD$ 6,000: Tarifa base + RD$ 200
 * - Más de RD$ 6,000: Tarifa base + RD$ 350
 * El 100% del recargo compensa al repartidor por el mayor cuidado, menor velocidad y volumen transportado.
 */
export function calcularTarifaDeliveryEscalonada(
  tarifaBaseZona: number,
  subtotalPedido: number
): RecargoDeliveryEscalonado {
  const base = Math.max(0, Number(tarifaBaseZona) || 0);
  const subtotal = Math.max(0, Number(subtotalPedido) || 0);

  let recargo = 0;
  let rango: 'estandar' | 'medio' | 'grande' | 'banquete' = 'estandar';
  let desc = 'Pedido Estándar (hasta RD$ 1,500)';
  let badgeLabel = '📦 Carga Estándar';
  let badgeStyle = 'bg-stone-100 text-stone-800 border-stone-200';

  if (subtotal > 6000) {
    recargo = 350;
    rango = 'banquete';
    desc = 'Banquete / Volumen Alto (> RD$ 6,000)';
    badgeLabel = '👑 Carga Banquete (+RD$ 350)';
    badgeStyle = 'bg-purple-100 text-purple-900 border-purple-300';
  } else if (subtotal > 3500) {
    recargo = 200;
    rango = 'grande';
    desc = 'Pedido Grande / Evento (RD$ 3,501 - RD$ 6,000)';
    badgeLabel = '🎂 Carga Grande (+RD$ 200)';
    badgeStyle = 'bg-amber-100 text-amber-900 border-amber-300';
  } else if (subtotal > 1500) {
    recargo = 100;
    rango = 'medio';
    desc = 'Pedido Mediano (RD$ 1,501 - RD$ 3,500)';
    badgeLabel = '🧁 Carga Mediana (+RD$ 100)';
    badgeStyle = 'bg-blue-100 text-blue-900 border-blue-300';
  }

  return {
    tarifaBase: base,
    recargoMonto: recargo,
    tarifaTotalSugerida: base + recargo,
    rangoAplicado: rango,
    descripcion: desc,
    badgeLabel,
    badgeStyle,
  };
}

/**
 * Genera el enlace wa.me para despachar los datos completos de entrega al chofer / repartidor
 */
export const generateDriverWhatsAppMessage = (
  repartidorTelefono: string,
  pedido: Pedido | any,
  cliente?: { nombre: string; telefono?: string }
): string => {
  const phoneClean = (repartidorTelefono || pedido.repartidor_telefono || '').replace(/\D/g, '');
  const clienteNombre = cliente?.nombre || pedido.cliente_nombre || 'Cliente';
  const clienteTelefono = cliente?.telefono || pedido.cliente_telefono || 'No especificado';

  const saldoPendienteNum = Number(pedido.saldo_pendiente ?? pedido.total_saldo_pendiente ?? 0);
  const fleteNum = Number(pedido.costo_delivery ?? pedido.costo_envio ?? 0);
  const totalCobrarNum = saldoPendienteNum + (pedido.cobro_delivery_al_recibir ? fleteNum : 0);

  const saldoPendiente = saldoPendienteNum.toLocaleString('es-DO', { minimumFractionDigits: 2 });
  const flete = fleteNum.toLocaleString('es-DO', { minimumFractionDigits: 2 });
  const totalCobrar = totalCobrarNum.toLocaleString('es-DO', { minimumFractionDigits: 2 });
  
  const mapsUrl = getGoogleMapsUrl(pedido.direccion_entrega || '', pedido.punto_referencia, pedido.maps_url);
  const wazeUrl = getWazeUrl(pedido.direccion_entrega || '', pedido.maps_url);

  const subtotalPedido = Number(pedido.subtotal ?? 0);
  const infoEscala = calcularTarifaDeliveryEscalonada(0, subtotalPedido);

  const lines = [
    `🛵 *NUEVO DESPACHO — DELICIAS DEL VALLE* 🎂`,
    ``,
    `📦 *Pedido #:* ${pedido.numero_factura || pedido.id}`,
    `👤 *Cliente:* ${clienteNombre}`,
    `📞 *Teléfono Cliente:* ${clienteTelefono}`,
    `⏰ *Hora programada:* ${pedido.fecha_entrega || 'Hoy'} a las ${pedido.hora_entrega || 'Inmediata'}`,
    infoEscala.recargoMonto > 0 ? `⚖️ *Clasificación de Carga:* ${infoEscala.descripcion} (Compensación extra incluida)` : '',
    ``,
    `📍 *DIRECCIÓN DE ENTREGA:*`,
    `${pedido.direccion_entrega || 'No especificada'}`,
    pedido.punto_referencia ? `📌 *Punto de Referencia:* ${pedido.punto_referencia}` : '',
    ``,
    `💵 *COBRO EN DESTINO:*`,
    `• Saldo pastel: RD$ ${saldoPendiente}`,
    `• Tarifa flete repartidor: RD$ ${flete}${pedido.cobro_delivery_al_recibir ? ' (Cobrar en efectivo)' : ' (Prepagado)'}`,
    `• *TOTAL A COBRAR AL CLIENTE: RD$ ${totalCobrar}*`,
    `⭐ *Pago para el Repartidor:* El 100% de la tarifa de flete (RD$ ${flete}) corresponde al chofer por el traslado y cuidado seguro del pedido.`,
    ``,
    `🗺️ *ENLACES DE NAVEGACIÓN GPS:*`,
    `📍 Google Maps: ${mapsUrl}`,
    `🚙 Waze: ${wazeUrl}`,
    ``,
    `⚠️ *MANEJO DEL PRODUCTO:* Llevar en suelo plano del vehículo con A/C encendido. No inclinar la caja ni colocar sobre asientos inclinados.`
  ].filter(Boolean);

  const fullText = lines.join('\n');
  return buildWhatsAppUrl(phoneClean, fullText);
};

/**
 * Genera el enlace de WhatsApp para que el chofer notifique al cliente que va en camino con su pedido
 */
export const generateClientDeliveryNotificationUrl = (pedido: Pedido): string => {
  const clienteNombre = pedido.cliente_nombre || 'Estimado/a cliente';
  const factura = pedido.numero_factura || `Orden #${pedido.id}`;

  const saldoPendienteNum = Number(pedido.saldo_pendiente ?? 0);
  const fleteNum = Number(pedido.costo_delivery ?? pedido.costo_envio ?? 0);
  const totalCobrarNum = saldoPendienteNum + (pedido.cobro_delivery_al_recibir ? fleteNum : 0);

  let mensajeCobro = '';
  if (totalCobrarNum > 0) {
    mensajeCobro = `• *Monto a pagar al recibir:* RD$ ${totalCobrarNum.toLocaleString('es-DO', { minimumFractionDigits: 2 })} en efectivo.`;
  } else {
    mensajeCobro = `✅ *Tu pedido se encuentra pagado al 100%.*`;
  }

  const trackingUrl = buildPublicTrackingUrl(pedido);

  const lines = [
    `✨ *¡HOLA ${clienteNombre.toUpperCase()}!*`,
    `Te saluda tu repartidor de *Delicias del Valle*.`,
    ``,
    `Estoy *en camino* con tu pedido (*${factura}*).`,
    `• *Dirección:* ${pedido.direccion_entrega || 'Dirección acordada'}`,
    mensajeCobro,
    ``,
    `➡️ *Sigue la ruta de entrega en vivo en el mapa:*`,
    `${trackingUrl}`,
    ``,
    `Estaré llegando en breve. Por favor estar atento/a para recibir tu pastel artesanal bien frío y seguro. ¡Gracias! ✨`,
  ];

  const fullText = lines.join('\n');
  return buildWhatsAppUrl(pedido.cliente_telefono || '', fullText);
};

export interface ParsedWhatsAppAddress {
  direccion: string;
  punto_referencia: string;
  mapsUrl?: string;
  detectedZoneId?: number;
  confidenceNotes: string[];
}

/**
 * Analiza de forma inteligente un texto o mensaje copiado de WhatsApp que contiene una dirección
 * y extrae la calle/número/sector, el punto de referencia y el enlace GPS si viene incluido.
 */
export function parseWhatsAppAddress(
  rawText: string,
  zonas: ZonaDelivery[] = []
): ParsedWhatsAppAddress {
  const notes: string[] = [];
  if (!rawText || !rawText.trim()) {
    return { direccion: '', punto_referencia: '', confidenceNotes: [] };
  }

  let text = rawText.trim();

  // 1. Detectar enlaces a Google Maps o Waze
  let detectedMapsUrl: string | undefined;
  const urlRegex = /(https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|www\.google\.com\/maps|maps\.google\.com|waze\.com)\S+)/i;
  const urlMatch = text.match(urlRegex);
  if (urlMatch) {
    detectedMapsUrl = urlMatch[1];
    notes.push('Enlace GPS detectado y extraído');
    // Remover el link del texto para limpiar la dirección
    text = text.replace(urlMatch[0], '').trim();
  }

  // 2. Extraer punto de referencia si viene explícito
  let referencia = '';
  const refPatterns = [
    /(?:punto de referencia|referencia|ref|cerca de|frente a|frente al|al lado de|al lado del|diagonal a|detrás de|detras de)[\s:]+([^,\n.;]+)/i,
    /(?:casa de color|portón|puerta|pared)[\s:]+([^,\n.;]+)/i,
  ];

  for (const pat of refPatterns) {
    const match = text.match(pat);
    if (match && match[1]) {
      referencia = match[1].trim();
      notes.push('Punto de referencia detectado');
      break;
    }
  }

  // 3. Limpiar encabezados comunes de WhatsApp ("Hola", "Mi dirección es:", "Ubicación:")
  let direccion = text
    .replace(/^(?:hola|buenas tardes|buenos dias|saludos|por favor|aqui esta mi direccion|esta es la direccion|mi direccion es|direccion|ubicacion)[\s:,.-]+/i, '')
    .replace(/(?:gracias|muchas gracias|quedo atenta|quedo atento)[\s!.]*$/i, '')
    .trim();

  // Si se detectó referencia dentro de la dirección, mantenerla legible o separarla limpiamente
  if (referencia && direccion.toLowerCase().includes(referencia.toLowerCase())) {
    direccion = direccion
      .replace(new RegExp(`(?:punto de referencia|referencia|ref|cerca de|frente a|al lado de)[\\s:]+${referencia.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), '')
      .replace(/,\s*,/g, ',')
      .trim();
  }

  // Si quedó vacía la dirección pero había enlace GPS
  if (!direccion && detectedMapsUrl) {
    direccion = 'Ubicación compartida por GPS';
  }

  // 4. Detección automática de Zona según palabras clave
  let detectedZoneId: number | undefined;
  const textLower = rawText.toLowerCase();

  for (const z of zonas) {
    const zName = z.nombre.toLowerCase();
    // Comparación directa de zona o número de zona
    if (textLower.includes(zName)) {
      detectedZoneId = z.id;
      notes.push(`Zona coincidente: ${z.nombre}`);
      break;
    }
    // Patrones por número de zona (ej: "zona 1", "zona 2", etc.)
    const zMatch = zName.match(/zona\s*(\d+)/i);
    if (zMatch && textLower.includes(`zona ${zMatch[1]}`)) {
      detectedZoneId = z.id;
      notes.push(`Zona coincidente: ${z.nombre}`);
      break;
    }
  }

  return {
    direccion,
    punto_referencia: referencia,
    mapsUrl: detectedMapsUrl,
    detectedZoneId,
    confidenceNotes: notes,
  };
}
