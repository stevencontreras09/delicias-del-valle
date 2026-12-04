import jsQR from 'jsqr';
import {
  CategoriaGasto606,
  FormaPagoFiscal,
  Proveedor,
  TipoComprobanteFiscal,
} from '../types';
import {
  CATEGORIAS_GASTO_606,
  FORMAS_PAGO_FISCAL,
  TIPOS_COMPROBANTE_FISCAL,
  formatRncCedula,
  inferTipoComprobanteFromNcf,
  normalizeNcf,
  round2,
  shouldDefaultReportableFiscal,
} from './fiscalHelper';

export interface DgiiQrData {
  rawUrl: string;
  rncEmisor?: string;
  ncf?: string;
  fechaEmision?: string;
  montoTotal?: number;
}

export interface ScannedInvoiceResult {
  source: 'qr_y_gemini' | 'gemini_ia' | 'qr_dgii' | 'gemini_pro_gem';
  modelUsed?: string;
  es_factura_valida: boolean;
  tipo_documento_detectado: string;
  proveedor_id: number | null;
  proveedor_nombre: string;
  proveedor_rnc_cedula: string;
  ncf: string;
  tipo_comprobante: TipoComprobanteFiscal;
  es_reportable_fiscal: boolean;
  fecha_emision: string;
  monto_subtotal: number;
  monto_itbis: number;
  monto_total: number;
  categoria_gasto: CategoriaGasto606;
  forma_pago: FormaPagoFiscal;
  resumen_items: string;
  confianza: 'alta' | 'media' | 'baja';
  observaciones: string;
}

const VALID_TIPOS = new Set<string>(TIPOS_COMPROBANTE_FISCAL.map((t) => t.value));
const VALID_CATS = new Set<string>(CATEGORIAS_GASTO_606.map((c) => c.value));
const VALID_PAGOS = new Set<string>(FORMAS_PAGO_FISCAL.map((f) => f.value));

function normalizeDateToISO(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;

  // DD-MM-YYYY o DD/MM/YYYY (formato común en QR de la DGII y facturas de RD)
  const dmy = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = dmy[3];
    return `${yyyy}-${mm}-${dd}`;
  }

  const ymd = cleaned.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  return '';
}

function onlyDigits(val?: string | null): string {
  return String(val || '').replace(/\D/g, '');
}

/**
 * Parsea la URL oficial del código QR de Facturación Electrónica (e-CF) de la DGII (República Dominicana)
 */
export function parseDgiiQrUrl(rawQr: string): DgiiQrData | null {
  if (!rawQr) return null;
  const trimmed = rawQr.trim();
  const lower = trimmed.toLowerCase();
  if (!lower.includes('dgii.gov.do') && !lower.includes('encf=') && !lower.includes('rncemisor=')) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    const params = new Map<string, string>();
    url.searchParams.forEach((v, k) => {
      params.set(k.toLowerCase(), v);
    });

    const rncEmisor = onlyDigits(params.get('rncemisor'));
    const ncfRaw = params.get('encf') || params.get('ncf') || '';
    const ncf = normalizeNcf(ncfRaw);
    const fechaEmision = normalizeDateToISO(params.get('fechaemision'));
    const montoStr = (params.get('montototal') || '').replace(/,/g, '');
    const montoTotal = montoStr ? round2(parseFloat(montoStr)) : undefined;

    if (!ncf && !rncEmisor) return null;

    return {
      rawUrl: trimmed,
      rncEmisor: rncEmisor || undefined,
      ncf: ncf || undefined,
      fechaEmision: fechaEmision || undefined,
      montoTotal: montoTotal && !isNaN(montoTotal) ? montoTotal : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Intenta leer un código QR de e-CF DGII directamente desde una imagen en el navegador (0 costo)
 */
export async function detectDgiiQrFromImageFile(file: File): Promise<DgiiQrData | null> {
  if (!file.type.startsWith('image/')) return null;

  return new Promise((resolve) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);

    img.onload = () => {
      try {
        const scales = [1400, 900];
        for (const maxDim of scales) {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) continue;
          ctx.drawImage(img, 0, 0, width, height);
          const imageData = ctx.getImageData(0, 0, width, height);
          const decoded = jsQR(imageData.data, width, height, {
            inversionAttempts: 'attemptBoth',
          });
          if (decoded?.data) {
            const parsed = parseDgiiQrUrl(decoded.data);
            if (parsed) {
              URL.revokeObjectURL(objUrl);
              resolve(parsed);
              return;
            }
          }
        }
      } catch {
        // Ignorar errores de decodificación QR y continuar con IA
      }
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };

    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };

    img.src = objUrl;
  });
}

/**
 * Comprime imágenes grandes a JPEG nítido (<400KB) o lee PDFs en base64 para /api/scan-invoice
 */
export async function prepareFileForAiScan(
  file: File
): Promise<{ base64Data: string; mimeType: string }> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    if (file.size > 3.8 * 1024 * 1024) {
      throw new Error('El PDF supera los 3.8 MB. Comprímelo o sube una foto nítida de la factura.');
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer el archivo PDF.'));
      reader.readAsDataURL(file);
    });
    return { base64Data: dataUrl, mimeType: 'application/pdf' };
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);

    img.onload = () => {
      try {
        const MAX_DIM = 1600;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No se pudo inicializar el lienzo para procesar la imagen.');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        URL.revokeObjectURL(objUrl);
        resolve({ base64Data: dataUrl, mimeType: 'image/jpeg' });
      } catch (err) {
        URL.revokeObjectURL(objUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('No se pudo leer la imagen seleccionada.'));
    };

    img.src = objUrl;
  });
}

function matchSupplier(
  rnc: string,
  nombre: string,
  proveedores: Proveedor[]
): Proveedor | undefined {
  const cleanRnc = onlyDigits(rnc);
  if (cleanRnc.length >= 9) {
    const byRnc = proveedores.find((p) => onlyDigits(p.rnc_cedula) === cleanRnc);
    if (byRnc) return byRnc;
  }
  const cleanName = (nombre || '').trim().toLowerCase();
  if (cleanName.length >= 3) {
    return proveedores.find(
      (p) =>
        p.nombre.toLowerCase() === cleanName ||
        p.nombre.toLowerCase().includes(cleanName) ||
        cleanName.includes(p.nombre.toLowerCase())
    );
  }
  return undefined;
}

function normalizeScannedPayload(
  raw: any,
  proveedores: Proveedor[],
  source: ScannedInvoiceResult['source'],
  qrData?: DgiiQrData | null,
  modelUsed?: string
): ScannedInvoiceResult {
  const ncf = normalizeNcf(raw?.ncf || qrData?.ncf || '');
  const inferredTipo = inferTipoComprobanteFromNcf(ncf);

  const tipoComprobante: TipoComprobanteFiscal =
    inferredTipo ||
    (VALID_TIPOS.has(raw?.tipo_comprobante) ? (raw.tipo_comprobante as TipoComprobanteFiscal) : ncf ? 'Crédito Fiscal' : 'Sin Comprobante');

  const esReportable =
    typeof raw?.es_reportable_fiscal === 'boolean' && !inferredTipo
      ? raw.es_reportable_fiscal
      : shouldDefaultReportableFiscal(tipoComprobante, ncf);

  const rawRnc = onlyDigits(raw?.proveedor_rnc_cedula || qrData?.rncEmisor || '');
  const formattedRnc = rawRnc ? formatRncCedula(rawRnc) : '';
  const rawName = String(raw?.proveedor_nombre || '').trim();
  const matchedProv = matchSupplier(rawRnc, rawName, proveedores);

  const montoTotal = round2(
    Number(raw?.monto_total ?? qrData?.montoTotal ?? 0) || 0
  );
  const montoItbis = round2(Math.max(0, Number(raw?.monto_itbis ?? 0) || 0));
  const montoSubtotal =
    raw?.monto_subtotal !== undefined && Number(raw.monto_subtotal) > 0
      ? round2(Number(raw.monto_subtotal))
      : Math.max(0, round2(montoTotal - montoItbis));

  const categoriaGasto: CategoriaGasto606 = VALID_CATS.has(raw?.categoria_gasto)
    ? (raw.categoria_gasto as CategoriaGasto606)
    : matchedProv?.categoria_gasto_habitual || '09_costo_venta';

  const formaPago: FormaPagoFiscal = VALID_PAGOS.has(raw?.forma_pago)
    ? (raw.forma_pago as FormaPagoFiscal)
    : 'Efectivo';

  const fechaEmision =
    normalizeDateToISO(raw?.fecha_emision) ||
    qrData?.fechaEmision ||
    new Date().toISOString().split('T')[0];

  const confianza: 'alta' | 'media' | 'baja' =
    raw?.confianza === 'alta' || raw?.confianza === 'media' || raw?.confianza === 'baja'
      ? raw.confianza
      : qrData
      ? 'alta'
      : 'media';

  return {
    source,
    modelUsed,
    es_factura_valida: raw?.es_factura_valida !== false,
    tipo_documento_detectado: String(
      raw?.tipo_documento_detectado || (ncf ? `${tipoComprobante} (${ncf.slice(0, 3)})` : tipoComprobante)
    ),
    proveedor_id: matchedProv?.id ?? null,
    proveedor_nombre: matchedProv?.nombre || rawName || (rawRnc ? `Proveedor RNC ${formattedRnc}` : ''),
    proveedor_rnc_cedula: matchedProv?.rnc_cedula || formattedRnc,
    ncf,
    tipo_comprobante: tipoComprobante,
    es_reportable_fiscal: esReportable,
    fecha_emision: fechaEmision,
    monto_subtotal: montoSubtotal,
    monto_itbis: montoItbis,
    monto_total: montoTotal,
    categoria_gasto: categoriaGasto,
    forma_pago: formaPago,
    resumen_items: String(raw?.resumen_items || '').trim(),
    confianza,
    observaciones: String(raw?.observaciones || '').trim(),
  };
}

/**
 * Escaneo Híbrido (Opción 4):
 * 1) Decodifica QR oficial DGII en el navegador si la imagen es una factura electrónica.
 * 2) Envía la imagen/PDF a /api/scan-invoice (Gemini 3.8 Flash) para extraer y clasificar el resto.
 * 3) Si el servidor no está disponible pero el QR DGII sí se leyó, devuelve los datos exactos del QR.
 */
export async function scanInvoiceDocument(
  file: File,
  proveedores: Proveedor[]
): Promise<{ success: boolean; result?: ScannedInvoiceResult; error?: string }> {
  const qrData = await detectDgiiQrFromImageFile(file);

  try {
    const { base64Data, mimeType } = await prepareFileForAiScan(file);

    const response = await fetch('/api/scan-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Data,
        mimeType,
        knownSuppliers: proveedores.slice(0, 40).map((p) => ({
          nombre: p.nombre,
          rnc_cedula: p.rnc_cedula,
          categoria_gasto_habitual: p.categoria_gasto_habitual,
        })),
        qrHint: qrData
          ? {
              rnc: qrData.rncEmisor,
              ncf: qrData.ncf,
              fecha: qrData.fechaEmision,
              total: qrData.montoTotal,
            }
          : undefined,
      }),
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(
        'El endpoint /api/scan-invoice solo está activo en Vercel (o usando vercel dev). En local puedes usar el botón "Importar desde Gemini Pro".'
      );
    }

    const payload = await response.json();
    if (!response.ok || !payload?.success || !payload?.data) {
      throw new Error(payload?.error || 'No se pudo analizar la factura con Gemini.');
    }

    const normalized = normalizeScannedPayload(
      payload.data,
      proveedores,
      qrData ? 'qr_y_gemini' : 'gemini_ia',
      qrData,
      payload.modelUsed
    );

    return { success: true, result: normalized };
  } catch (err: any) {
    // Respaldo instantáneo si al menos se leyó el QR oficial de la DGII
    if (qrData && (qrData.ncf || qrData.rncEmisor)) {
      const fallbackResult = normalizeScannedPayload(
        {
          es_factura_valida: true,
          tipo_documento_detectado: 'Factura Electrónica e-CF (QR DGII)',
          proveedor_rnc_cedula: qrData.rncEmisor || '',
          ncf: qrData.ncf || '',
          fecha_emision: qrData.fechaEmision || '',
          monto_total: qrData.montoTotal || 0,
          monto_itbis: 0,
          confianza: 'alta',
          observaciones:
            'Datos base leídos del QR oficial de la DGII. Completa el ITBIS desglosado y el nombre del proveedor si falta.',
        },
        proveedores,
        'qr_dgii',
        qrData
      );
      return { success: true, result: fallbackResult };
    }

    return {
      success: false,
      error: err?.message || 'Error al analizar la factura.',
    };
  }
}

/**
 * Prompt listo para copiar y crear un "Gem" en Google AI Pro (respaldo y carga por lotes)
 */
export const GEMINI_PRO_GEM_PROMPT = `Eres el Asistente Contable DGII (Formato 606) de la pastelería "Delicias del Valle" en República Dominicana.
Cada vez que te envíe una o varias fotos/PDFs de facturas o tickets de gastos, analiza cada documento y responde ÚNICAMENTE con un bloque JSON válido (un arreglo [...] si envío varias facturas, o un objeto {...} si envío una), con exactamente estas claves:

[
  {
    "proveedor_nombre": "Nombre del proveedor EMISOR (nunca Delicias del Valle)",
    "proveedor_rnc_cedula": "RNC 9 dígitos o Cédula 11 dígitos (solo números o vacío)",
    "ncf": "NCF serie B (11 chars) o e-NCF serie E (13 chars) sin espacios ni guiones, o vacío",
    "tipo_comprobante": "Crédito Fiscal | Factura de Consumo | Gasto Informal | Gastos Menores | Regímenes Especiales | Gubernamental | Nota de Crédito | Sin Comprobante",
    "es_reportable_fiscal": true,
    "fecha_emision": "YYYY-MM-DD",
    "monto_subtotal": 0.00,
    "monto_itbis": 0.00,
    "monto_total": 0.00,
    "categoria_gasto": "09_costo_venta | 02_suministros_servicios | 03_arrendamientos | 04_activos_fijos | 05_representacion | 01_personal | 06_otras_deducciones | 11_otros_gastos",
    "forma_pago": "Efectivo | Transferencia | Tarjeta | Cheque | Crédito",
    "resumen_items": "Resumen breve de lo comprado",
    "observaciones": "Alerta breve si es B02 consumo final o algo está borroso"
  }
]

Reglas:
- B01/E31 => "Crédito Fiscal" (es_reportable_fiscal: true)
- B02/E32 => "Factura de Consumo" (es_reportable_fiscal: false)
- B11/E41 => "Gasto Informal" (true), B13/E43 => "Gastos Menores" (true), B04/E34 => "Nota de Crédito" (true), sin NCF => "Sin Comprobante" (false).
- En tickets mixtos de supermercado, usa el ITBIS exacto impreso y calcula monto_subtotal = monto_total - monto_itbis.
- Ingredientes y empaques de pastelería van en "09_costo_venta". Gas, luz, internet o delivery en "02_suministros_servicios".`;

/**
 * Parsea texto JSON copiado desde tu Gem de Google AI Pro (1 o múltiples facturas)
 */
export function parseGeminiGemImportText(
  rawText: string,
  proveedores: Proveedor[]
): { success: boolean; items: ScannedInvoiceResult[]; error?: string } {
  const cleaned = rawText.trim();
  if (!cleaned) {
    return { success: false, items: [], error: 'Pega primero la respuesta JSON de Gemini Pro.' };
  }

  let candidate = cleaned;
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    candidate = fenced[1].trim();
  } else {
    const firstArr = cleaned.indexOf('[');
    const lastArr = cleaned.lastIndexOf(']');
    const firstObj = cleaned.indexOf('{');
    const lastObj = cleaned.lastIndexOf('}');
    if (firstArr !== -1 && lastArr > firstArr && (firstObj === -1 || firstArr < firstObj)) {
      candidate = cleaned.slice(firstArr, lastArr + 1);
    } else if (firstObj !== -1 && lastObj > firstObj) {
      candidate = cleaned.slice(firstObj, lastObj + 1);
    }
  }

  try {
    const parsed = JSON.parse(candidate);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const items = list
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry) => normalizeScannedPayload(entry, proveedores, 'gemini_pro_gem'));

    if (items.length === 0) {
      return { success: false, items: [], error: 'No se encontraron facturas válidas en el JSON.' };
    }

    return { success: true, items };
  } catch {
    return {
      success: false,
      items: [],
      error: 'El texto pegado no contiene un JSON válido. Copia el bloque completo generado por tu Gem de Gemini Pro.',
    };
  }
}
