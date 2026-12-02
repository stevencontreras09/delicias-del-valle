/**
 * Formateador de moneda oficial para República Dominicana (DOP / RD$)
 */
export function formatCurrency(value: number | undefined | null): string {
  if (value === undefined || value === null || isNaN(value)) return 'RD$ 0.00';
  
  const formatted = new Intl.NumberFormat('es-DO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

  return `RD$ ${formatted}`;
}

/**
 * Formateador de cantidades con unidades
 */
export function formatUnit(amount: number, unit: string): string {
  if (isNaN(amount)) return `0 ${unit}`;

  if (unit === 'g') {
    if (amount >= 1000) {
      const kg = amount / 1000;
      return `${kg % 1 === 0 ? kg : kg.toFixed(2)} kg (${amount.toLocaleString('es-DO')} g)`;
    }
    return `${amount % 1 === 0 ? amount : amount.toFixed(1)} g`;
  }

  if (unit === 'ml') {
    if (amount >= 1000) {
      const l = amount / 1000;
      return `${l % 1 === 0 ? l : l.toFixed(2)} L (${amount.toLocaleString('es-DO')} ml)`;
    }
    return `${amount % 1 === 0 ? amount : amount.toFixed(1)} ml`;
  }

  if (unit === 'ud') {
    return `${amount % 1 === 0 ? amount : amount.toFixed(1)} ud${amount > 1 ? 's' : ''}`;
  }

  return `${amount} ${unit}`;
}

/**
 * Formateador de fechas elegante en español (República Dominicana / Caribe)
 */
export function formatDate(dateString: string | undefined): string {
  if (!dateString) return 'Sin fecha';
  try {
    const parts = dateString.split('T')[0].split('-');
    if (parts.length === 3) {
      const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
      return date.toLocaleDateString('es-DO', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    }
    return dateString;
  } catch {
    return dateString;
  }
}

/**
 * Formateador de porcentajes
 */
export function formatPercentage(value: number | undefined | null): string {
  if (value === undefined || value === null || isNaN(value)) return '0%';
  return `${value % 1 === 0 ? value : value.toFixed(1)}%`;
}

/**
 * Limpia y formatea la descripción de tamaño para clientes,
 * eliminando multiplicadores internos técnicos como [0.0556x], (0.0556x), [1x], etc.
 */
export function formatDisplayTamano(tamano?: string): string {
  if (!tamano) return '';
  return tamano
    .replace(/\s*\[[\d\.]+x\]/gi, '')
    .replace(/\s*\([\d\.]+x\)/gi, '')
    .replace(/\s*\[Estándar(?:\s*[\d\.]*x?)?\]/gi, '')
    .trim();
}

/**
 * Genera el código corporativo para cotizaciones: DV-001
 */
export function formatCodigoCotizacion(secuencia: number): string {
  return `DV-${String(secuencia).padStart(3, '0')}`;
}

/**
 * Genera el número de factura corporativo para pedidos: DVF-001
 */
export function formatNumeroFactura(secuencia: number): string {
  return `DVF-${String(secuencia).padStart(3, '0')}`;
}

/**
 * Normaliza códigos antiguos de cotización (ej. COT-2026-006 -> DV-006)
 */
export function normalizeCodigoCotizacion(codigo?: string | null, fallbackId?: number): string {
  if (!codigo) {
    return fallbackId ? formatCodigoCotizacion(fallbackId) : 'DV-001';
  }
  const trimmed = codigo.trim();
  if (/^DV-\d+$/i.test(trimmed)) {
    const num = parseInt(trimmed.split('-')[1], 10);
    return formatCodigoCotizacion(isNaN(num) ? (fallbackId || 1) : num);
  }
  const legacyMatch = trimmed.match(/^COT-(?:\d{4}-)?(\d+)$/i);
  if (legacyMatch) {
    return formatCodigoCotizacion(parseInt(legacyMatch[1], 10));
  }
  return trimmed;
}

/**
 * Normaliza números de factura antiguos (ej. FAC-2026-014 -> DVF-014, BAZAR-20261202-015 -> DVB-015)
 */
export function normalizeNumeroFactura(numeroFactura?: string | null, fallbackId?: number): string {
  if (!numeroFactura) {
    return fallbackId ? formatNumeroFactura(fallbackId) : 'DVF-001';
  }
  const trimmed = numeroFactura.trim();
  if (/^DVF-\d+$/i.test(trimmed)) {
    const num = parseInt(trimmed.split('-')[1], 10);
    return formatNumeroFactura(isNaN(num) ? (fallbackId || 1) : num);
  }
  const legacyFac = trimmed.match(/^(?:FAC|PED)-(?:\d{4}-)?(\d+)$/i);
  if (legacyFac) {
    return formatNumeroFactura(parseInt(legacyFac[1], 10));
  }
  const legacyBazar = trimmed.match(/^BAZAR-\d+-(\d+)$/i);
  if (legacyBazar) {
    return `DVB-${String(parseInt(legacyBazar[1], 10)).padStart(3, '0')}`;
  }
  return trimmed;
}

/**
 * Reemplaza referencias antiguas COT-YYYY-NNN o FAC-YYYY-NNN dentro de textos de notas o pagos
 */
export function normalizeDocumentRefsInText(text?: string | null): string {
  if (!text) return '';
  return text
    .replace(/\bCOT-(?:\d{4}-)?(\d+)\b/gi, (_, num) => formatCodigoCotizacion(parseInt(num, 10)))
    .replace(/\bFAC-(?:\d{4}-)?(\d+)\b/gi, (_, num) => formatNumeroFactura(parseInt(num, 10)));
}

/**
 * Limpia el nombre del cliente para usarlo de forma segura en nombres de archivo PDF
 */
export function formatSafePdfClientName(clienteNombre?: string | null): string {
  const base = (clienteNombre || 'Cliente')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || 'Cliente';
}

/**
 * Extrae el empaque y los extras reales orientados al cliente desde extras_texto de un pedido,
 * ocultando variables internas de receta (gramajes/unidades de insumos) y metadatos de costos.
 */
export function parseCleanPedidoExtras(
  extrasTexto?: string | null,
  empaqueDirecto?: string | null
): { empaque?: string; extrasLimpias?: string } {
  const raw = (extrasTexto || '').replace(/<!--costo_meta:.*?-->/g, '').trim();
  let empaque =
    empaqueDirecto &&
    !empaqueDirecto.toLowerCase().startsWith('ningun') &&
    !empaqueDirecto.toLowerCase().startsWith('no aplica')
      ? empaqueDirecto.trim()
      : undefined;

  if (!raw) {
    return { empaque, extrasLimpias: undefined };
  }

  const parts = raw
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  const clientExtras: string[] = [];
  for (const part of parts) {
    if (/^empaque\s*:/i.test(part)) {
      const empVal = part.replace(/^empaque\s*:\s*/i, '').trim();
      if (
        !empaque &&
        empVal &&
        !empVal.toLowerCase().startsWith('ningun') &&
        !empVal.toLowerCase().startsWith('no aplica')
      ) {
        empaque = empVal;
      }
      continue;
    }
    if (/^variables\s*:/i.test(part)) {
      continue;
    }
    if (part.toLowerCase() === 'extra de la orden') {
      continue;
    }
    clientExtras.push(part);
  }

  return {
    empaque,
    extrasLimpias: clientExtras.length > 0 ? clientExtras.join(', ') : undefined,
  };
}
