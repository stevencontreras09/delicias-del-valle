import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CategoriaGasto606,
  EstadoContable,
  FacturaGasto,
  FormaPagoFiscal,
  MotivoNoReportable,
  TipoComprobanteFiscal,
} from '../types';
import { formatCurrency, formatDate } from './formatters';
import { buildWhatsAppUrl } from './whatsappHelper';

export interface TipoComprobanteOption {
  value: TipoComprobanteFiscal;
  label: string;
  codigoDgii: string;
  ncfPrefixes: string[];
  defaultReportable: boolean;
  helper: string;
}

export const TIPOS_COMPROBANTE_FISCAL: TipoComprobanteOption[] = [
  {
    value: 'Crédito Fiscal',
    label: 'Crédito Fiscal (B01 / E31)',
    codigoDgii: '01',
    ncfPrefixes: ['B01', 'E31'],
    defaultReportable: true,
    helper: 'Deducible con crédito de ITBIS — se sugiere reportar al contable.',
  },
  {
    value: 'Gasto Informal',
    label: 'Comprobante de Compras / Informal (B11 / E41)',
    codigoDgii: '11',
    ncfPrefixes: ['B11', 'E41'],
    defaultReportable: true,
    helper: 'Compras a proveedores informales — reportable en Formato 606.',
  },
  {
    value: 'Gastos Menores',
    label: 'Gastos Menores (B13 / E43)',
    codigoDgii: '13',
    ncfPrefixes: ['B13', 'E43'],
    defaultReportable: true,
    helper: 'Peajes, parqueos, consumibles menores — reportable al contable.',
  },
  {
    value: 'Regímenes Especiales',
    label: 'Regímenes Especiales (B14 / E44)',
    codigoDgii: '14',
    ncfPrefixes: ['B14', 'E44'],
    defaultReportable: true,
    helper: 'Proveedores en zona franca o régimen especial.',
  },
  {
    value: 'Gubernamental',
    label: 'Gubernamental (B15 / E45)',
    codigoDgii: '15',
    ncfPrefixes: ['B15', 'E45'],
    defaultReportable: true,
    helper: 'Pagos o servicios con comprobante gubernamental.',
  },
  {
    value: 'Nota de Crédito',
    label: 'Nota de Crédito (B04 / E34)',
    codigoDgii: '04',
    ncfPrefixes: ['B04', 'E34'],
    defaultReportable: true,
    helper: 'Ajustes o devoluciones que modifican una factura previa.',
  },
  {
    value: 'Factura de Consumo',
    label: 'Factura de Consumo (B02 / E32)',
    codigoDgii: '02',
    ncfPrefixes: ['B02', 'E32'],
    defaultReportable: false,
    helper: 'Consumo final sin crédito fiscal — se sugiere No Reportable.',
  },
  {
    value: 'Sin Comprobante',
    label: 'Sin Comprobante Fiscal',
    codigoDgii: '00',
    ncfPrefixes: [],
    defaultReportable: false,
    helper: 'Solo para control interno de egresos (no va al contable).',
  },
];

export const CATEGORIAS_GASTO_606: {
  value: CategoriaGasto606;
  codigo606: string;
  label: string;
  ejemplos: string;
}[] = [
  {
    value: '09_costo_venta',
    codigo606: '09',
    label: '09 - Compras / Insumos y Empaques (Costo de Venta)',
    ejemplos: 'Harina, huevos, mantequilla, cajas, cintas, chocolate',
  },
  {
    value: '02_suministros_servicios',
    codigo606: '02',
    label: '02 - Trabajos, Suministros y Servicios',
    ejemplos: 'Gas, luz, agua, internet, mensajería, mantenimiento',
  },
  {
    value: '03_arrendamientos',
    codigo606: '03',
    label: '03 - Arrendamientos / Alquiler',
    ejemplos: 'Alquiler de local, taller o stand de bazar',
  },
  {
    value: '04_activos_fijos',
    codigo606: '04',
    label: '04 - Equipos, Moldes y Activos Fijos',
    ejemplos: 'Batidoras, hornos, neveras, mesas, utensilios',
  },
  {
    value: '05_representacion',
    codigo606: '05',
    label: '05 - Publicidad, Marketing y Representación',
    ejemplos: 'Meta Ads, fotografía, diseño, etiquetas promocionales',
  },
  {
    value: '01_personal',
    codigo606: '01',
    label: '01 - Gastos de Personal',
    ejemplos: 'Uniformes, dietas, capacitación, apoyo temporal',
  },
  {
    value: '06_otras_deducciones',
    codigo606: '06',
    label: '06 - Seguros, Bancarios y Otros Servicios',
    ejemplos: 'Comisiones, seguros, asesorías, software',
  },
  {
    value: '11_otros_gastos',
    codigo606: '11',
    label: '11 - Otros Gastos Operativos',
    ejemplos: 'Transporte, gasolina, hielo, varios',
  },
];

export const MOTIVOS_NO_REPORTABLE: MotivoNoReportable[] = [
  'Sin Comprobante',
  'Gasto Personal',
  'No Deducible',
  'Otro',
];

export const FORMAS_PAGO_FISCAL: {
  value: FormaPagoFiscal;
  codigo606: string;
  label: string;
}[] = [
  { value: 'Efectivo', codigo606: '01', label: '01 - Efectivo / Caja Chica' },
  { value: 'Transferencia', codigo606: '02', label: '02 - Transferencia / Depósito' },
  { value: 'Tarjeta', codigo606: '03', label: '03 - Tarjeta Crédito / Débito' },
  { value: 'Cheque', codigo606: '02', label: '02 - Cheque' },
  { value: 'Crédito', codigo606: '04', label: '04 - Compra a Crédito' },
];

export const ESTADOS_CONTABLE: EstadoContable[] = [
  'Borrador',
  'Listo para Contable',
  'Enviado a Contable',
];

/**
 * Normaliza NCF en mayúsculas sin espacios ni guiones
 */
export function normalizeNcf(raw?: string | null): string {
  if (!raw) return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

/**
 * Limpia RNC o Cédula dejando solo dígitos
 */
export function cleanRncDigits(raw?: string | null): string {
  if (!raw) return '';
  return raw.replace(/\D/g, '');
}

/**
 * Da formato visual amigable a RNC (9 dígitos) o Cédula (11 dígitos)
 */
export function formatRncCedula(raw?: string | null): string {
  const digits = cleanRncDigits(raw);
  if (digits.length === 9) {
    return `${digits.slice(0, 1)}-${digits.slice(1, 3)}-${digits.slice(3, 8)}-${digits.slice(8)}`;
  }
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 10)}-${digits.slice(10)}`;
  }
  return (raw || '').trim();
}

/**
 * Valida RNC (9 dígitos) o Cédula (11 dígitos) en República Dominicana
 */
export function validateRncOrCedula(raw?: string | null): {
  isEmpty: boolean;
  isValid: boolean;
  tipoId606: '1' | '2' | '';
  tipoLabel: string;
  digits: string;
  message?: string;
} {
  const digits = cleanRncDigits(raw);
  if (!digits) {
    return { isEmpty: true, isValid: false, tipoId606: '', tipoLabel: '', digits: '' };
  }
  if (digits.length === 9) {
    return { isEmpty: false, isValid: true, tipoId606: '1', tipoLabel: 'RNC', digits };
  }
  if (digits.length === 11) {
    return { isEmpty: false, isValid: true, tipoId606: '2', tipoLabel: 'Cédula', digits };
  }
  return {
    isEmpty: false,
    isValid: false,
    tipoId606: '',
    tipoLabel: 'Formato inusual',
    digits,
    message: `El RNC debe tener 9 dígitos y la Cédula 11 dígitos (actual: ${digits.length}).`,
  };
}

/**
 * Valida formato estándar DGII para NCF (Serie B: 11 caracteres, e-CF Serie E: 13 caracteres)
 */
export function validateNcfFormat(raw?: string | null): {
  isEmpty: boolean;
  isValid: boolean;
  normalized: string;
  serie: 'B' | 'E' | '';
  prefix: string;
  message?: string;
} {
  const normalized = normalizeNcf(raw);
  if (!normalized) {
    return { isEmpty: true, isValid: false, normalized: '', serie: '', prefix: '' };
  }
  const matchB = /^B(01|02|03|04|11|12|13|14|15|16|17)\d{8}$/.test(normalized);
  if (matchB) {
    return {
      isEmpty: false,
      isValid: true,
      normalized,
      serie: 'B',
      prefix: normalized.slice(0, 3),
    };
  }
  const matchE = /^E(31|32|33|34|41|43|44|45|46|47)\d{10}$/.test(normalized);
  if (matchE) {
    return {
      isEmpty: false,
      isValid: true,
      normalized,
      serie: 'E',
      prefix: normalized.slice(0, 3),
    };
  }
  return {
    isEmpty: false,
    isValid: false,
    normalized,
    serie: normalized.startsWith('E') ? 'E' : normalized.startsWith('B') ? 'B' : '',
    prefix: normalized.slice(0, 3),
    message:
      'Formato NCF esperado: B01 + 8 dígitos (11 car.) o e-CF E31 + 10 dígitos (13 car.).',
  };
}

/**
 * Infiere el Tipo de Comprobante automáticamente desde el prefijo de un NCF
 */
export function inferTipoComprobanteFromNcf(raw?: string | null): TipoComprobanteFiscal | null {
  const norm = normalizeNcf(raw);
  if (norm.length < 3) return null;
  const prefix = norm.slice(0, 3);
  const found = TIPOS_COMPROBANTE_FISCAL.find((opt) => opt.ncfPrefixes.includes(prefix));
  return found ? found.value : null;
}

/**
 * Regla de negocio: sugerencia automática de es_reportable_fiscal
 */
export function shouldDefaultReportableFiscal(
  tipo: TipoComprobanteFiscal,
  ncf?: string | null
): boolean {
  const norm = normalizeNcf(ncf);
  if (tipo === 'Sin Comprobante' || tipo === 'Factura de Consumo') {
    return false;
  }
  const option = TIPOS_COMPROBANTE_FISCAL.find((o) => o.value === tipo);
  if (option) {
    return option.defaultReportable;
  }
  return norm.length >= 11 && !norm.startsWith('B02') && !norm.startsWith('E32');
}

/**
 * Validaciones y advertencias fiscales para una factura (no bloqueantes salvo requeridos básicos)
 */
export function getFiscalWarnings(
  factura: {
    id?: string;
    es_reportable_fiscal: boolean;
    tipo_comprobante: TipoComprobanteFiscal;
    ncf?: string;
    proveedor_rnc_cedula?: string;
  },
  existingFacturas: FacturaGasto[] = []
): string[] {
  const warnings: string[] = [];
  const ncfCheck = validateNcfFormat(factura.ncf);
  const rncCheck = validateRncOrCedula(factura.proveedor_rnc_cedula);

  if (factura.es_reportable_fiscal) {
    if (ncfCheck.isEmpty) {
      warnings.push('Falta el NCF para una factura marcada como Reportable Fiscal.');
    } else if (!ncfCheck.isValid) {
      warnings.push(ncfCheck.message || 'Verifica el formato del NCF ingresado.');
    }

    if (rncCheck.isEmpty) {
      warnings.push('Falta el RNC o Cédula del proveedor para el reporte fiscal.');
    } else if (!rncCheck.isValid) {
      warnings.push(rncCheck.message || 'Verifica el RNC/Cédula del proveedor.');
    }

    if (factura.tipo_comprobante === 'Factura de Consumo' || factura.tipo_comprobante === 'Sin Comprobante') {
      warnings.push(
        `El tipo "${factura.tipo_comprobante}" normalmente no genera crédito fiscal; verifica si realmente debe enviarse al contable.`
      );
    }
  } else {
    if (!ncfCheck.isEmpty && !ncfCheck.isValid) {
      warnings.push(ncfCheck.message || 'El NCF ingresado no cumple el formato estándar.');
    }
  }

  // Control de duplicados por NCF (+ RNC si está presente)
  if (!ncfCheck.isEmpty) {
    const duplicate = existingFacturas.find((f) => {
      if (factura.id && f.id === factura.id) return false;
      const otherNcf = normalizeNcf(f.ncf);
      if (!otherNcf || otherNcf !== ncfCheck.normalized) return false;
      const otherRnc = cleanRncDigits(f.proveedor_rnc_cedula);
      if (rncCheck.digits && otherRnc) {
        return otherRnc === rncCheck.digits;
      }
      return true;
    });
    if (duplicate) {
      warnings.push(
        `Posible NCF duplicado: ya existe una factura de "${duplicate.proveedor_nombre}" del ${formatDate(
          duplicate.fecha_emision
        )} con el NCF ${ncfCheck.normalized}.`
      );
    }
  }

  return warnings;
}

/**
 * Redondeo seguro a 2 decimales financieros
 */
export function round2(value: number): number {
  if (!isFinite(value) || isNaN(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Calcula subtotal, ITBIS y total según el modo rápido elegido
 */
export function calculateAmountsFromMode(
  mode: 'exento' | 'mas_18' | 'incluido_18' | 'manual',
  inputAmount: number,
  manualItbis = 0
): { subtotal: number; itbis: number; total: number } {
  const val = Math.max(0, Number(inputAmount) || 0);
  if (mode === 'exento') {
    return { subtotal: round2(val), itbis: 0, total: round2(val) };
  }
  if (mode === 'mas_18') {
    const itbis = round2(val * 0.18);
    return { subtotal: round2(val), itbis, total: round2(val + itbis) };
  }
  if (mode === 'incluido_18') {
    const subtotal = round2(val / 1.18);
    const itbis = round2(val - subtotal);
    return { subtotal, itbis, total: round2(val) };
  }
  const itbis = Math.max(0, round2(Number(manualItbis) || 0));
  const subtotal = Math.max(0, round2(val - itbis));
  return { subtotal, itbis, total: round2(val) };
}

/**
 * Comprime una foto de factura (cámara móvil o galería) preservando nitidez del texto/NCF
 */
export async function compressReceiptImage(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1400;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else resolve(file);
          },
          'image/jpeg',
          0.82
        );
      };
      img.onerror = reject;
      img.src = String(ev.target?.result || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Escapa un campo para CSV compatible con Excel
 */
function csvEscape(val: unknown): string {
  const str = String(val ?? '').replace(/\r?\n/g, ' ').trim();
  if (str.includes(',') || str.includes('"') || str.includes(';')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Genera y descarga el archivo CSV (UTF-8 con BOM para Excel) listo para el contable / Formato 606
 */
export function exportFacturasToCSV(
  facturas: FacturaGasto[],
  periodoLabel: string,
  loteId?: string
): string {
  const headers = [
    'Fecha Emision',
    'Fecha Pago',
    'RNC / Cedula',
    'Tipo ID (606)',
    'Proveedor',
    'Tipo Comprobante',
    'NCF',
    'Categoria 606',
    'Forma de Pago',
    'Subtotal (RD$)',
    'ITBIS (RD$)',
    'Total (RD$)',
    'Reportable Fiscal',
    'Estado Contable',
    'Lote Envio',
    'Notas Internas',
    'Enlace Soporte',
  ];

  const rows = facturas.map((f) => {
    const rncInfo = validateRncOrCedula(f.proveedor_rnc_cedula);
    const catInfo = CATEGORIAS_GASTO_606.find((c) => c.value === f.categoria_gasto);
    const pagoInfo = FORMAS_PAGO_FISCAL.find((p) => p.value === f.forma_pago);
    const isNotaCredito = f.tipo_comprobante === 'Nota de Crédito';
    const sign = isNotaCredito ? -1 : 1;

    return [
      f.fecha_emision,
      f.fecha_pago || f.fecha_emision,
      rncInfo.digits || (f.proveedor_rnc_cedula || ''),
      rncInfo.tipoId606 ? `${rncInfo.tipoId606} - ${rncInfo.tipoLabel}` : '',
      f.proveedor_nombre,
      f.tipo_comprobante,
      normalizeNcf(f.ncf),
      catInfo ? catInfo.label : f.categoria_gasto,
      pagoInfo ? pagoInfo.label : f.forma_pago,
      (sign * Number(f.monto_subtotal || 0)).toFixed(2),
      (sign * Number(f.monto_itbis || 0)).toFixed(2),
      (sign * Number(f.monto_total || 0)).toFixed(2),
      f.es_reportable_fiscal ? 'SI' : 'NO',
      loteId ? 'Enviado a Contable' : f.estado_contable,
      loteId || f.lote_envio_id || '',
      f.notas_internas || '',
      f.comprobante_url && !f.comprobante_url.startsWith('data:')
        ? f.comprobante_url
        : f.comprobante_url
        ? 'Adjunto guardado en app'
        : '',
    ];
  });

  // Totales al final
  const totals = facturas.reduce(
    (acc, f) => {
      const sign = f.tipo_comprobante === 'Nota de Crédito' ? -1 : 1;
      acc.subtotal += sign * Number(f.monto_subtotal || 0);
      acc.itbis += sign * Number(f.monto_itbis || 0);
      acc.total += sign * Number(f.monto_total || 0);
      return acc;
    },
    { subtotal: 0, itbis: 0, total: 0 }
  );

  rows.push([
    '',
    '',
    '',
    '',
    `TOTAL (${facturas.length} facturas)`,
    '',
    '',
    '',
    '',
    totals.subtotal.toFixed(2),
    totals.itbis.toFixed(2),
    totals.total.toFixed(2),
    '',
    '',
    loteId || '',
    '',
    '',
  ]);

  const csvContent =
    '\uFEFF' + [headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');

  const safePeriod = periodoLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `DeliciasDelValle_ReporteFiscal_606_${safePeriod}${loteId ? `_${loteId}` : ''}.csv`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return fileName;
}

/**
 * Genera un PDF Resumen Contable elegante para enviar junto al CSV al contable
 */
export function exportFacturasToPDF(
  facturas: FacturaGasto[],
  periodoLabel: string,
  summary: {
    totalGeneral: number;
    totalReportableSubtotal: number;
    totalReportableItbis: number;
    totalReportable: number;
    totalNoReportable: number;
  },
  loteId?: string
): string {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Encabezado corporativo Chocolate
  doc.setFillColor(93, 64, 55); // chocolate-700
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(216, 27, 96); // frambuesa-600
  doc.rect(0, 26, pageWidth, 1.5, 'F');

  doc.setTextColor(253, 244, 224); // crema
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('DELICIAS DEL VALLE', 14, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Relación de Facturas de Compra y Gastos Fiscales (Formato 606 - RD)', 14, 18);

  doc.setFontSize(9);
  doc.text(`Período: ${periodoLabel}`, pageWidth - 14, 10, { align: 'right' });
  doc.text(
    `Emitido: ${new Date().toLocaleDateString('es-DO')}${loteId ? `  |  Lote: ${loteId}` : ''}`,
    pageWidth - 14,
    17,
    { align: 'right' }
  );

  // Tarjetas resumen
  const cardsY = 32;
  const cardW = (pageWidth - 28 - 9) / 4;
  const cards = [
    { label: 'TOTAL REPORTABLE FISCAL', value: formatCurrency(summary.totalReportable), accent: [16, 185, 129] as [number, number, number] },
    { label: 'SUBTOTAL GRAVADO / BASE', value: formatCurrency(summary.totalReportableSubtotal), accent: [93, 64, 55] as [number, number, number] },
    { label: 'ITBIS ACUMULADO (CRÉDITO)', value: formatCurrency(summary.totalReportableItbis), accent: [216, 27, 96] as [number, number, number] },
    { label: 'GASTO TOTAL PERÍODO (INCL. NO REP.)', value: formatCurrency(summary.totalGeneral), accent: [180, 83, 9] as [number, number, number] },
  ];

  cards.forEach((c, idx) => {
    const x = 14 + idx * (cardW + 3);
    doc.setFillColor(253, 251, 247);
    doc.setDrawColor(234, 216, 195);
    doc.roundedRect(x, cardsY, cardW, 17, 2.5, 2.5, 'FD');
    doc.setFillColor(...c.accent);
    doc.rect(x, cardsY, 2.2, 17, 'F');
    doc.setTextColor(121, 85, 72);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text(c.label, x + 5, cardsY + 6);
    doc.setTextColor(62, 39, 35);
    doc.setFontSize(11);
    doc.text(c.value, x + 5, cardsY + 13);
  });

  // Tabla principal
  autoTable(doc, {
    startY: 54,
    head: [
      [
        'Fecha',
        'RNC / Cédula',
        'Proveedor',
        'Tipo Comp.',
        'NCF',
        'Pago',
        'Fiscal',
        'Subtotal',
        'ITBIS',
        'Total',
      ],
    ],
    body: facturas.map((f) => {
      const sign = f.tipo_comprobante === 'Nota de Crédito' ? -1 : 1;
      return [
        formatDate(f.fecha_emision),
        formatRncCedula(f.proveedor_rnc_cedula) || '—',
        f.proveedor_nombre,
        f.tipo_comprobante,
        normalizeNcf(f.ncf) || '—',
        f.forma_pago,
        f.es_reportable_fiscal ? 'Reportable' : 'No Rep.',
        formatCurrency(sign * Number(f.monto_subtotal || 0)),
        formatCurrency(sign * Number(f.monto_itbis || 0)),
        formatCurrency(sign * Number(f.monto_total || 0)),
      ];
    }),
    styles: {
      fontSize: 7.5,
      cellPadding: 2.2,
      textColor: [51, 51, 51],
    },
    headStyles: {
      fillColor: [93, 64, 55],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [250, 246, 240],
    },
    columnStyles: {
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  // Pie de página
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(140, 110, 99);
    doc.text(
      `Delicias del Valle • Reporte de Compras y Gastos Fiscales • Página ${i} de ${totalPages}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 8,
      { align: 'center' }
    );
  }

  const safePeriod = periodoLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `DeliciasDelValle_ResumenFiscal_${safePeriod}${loteId ? `_${loteId}` : ''}.pdf`;
  doc.save(fileName);
  return fileName;
}

/**
 * Construye enlace de WhatsApp con resumen del lote fiscal para el contable
 */
export function buildAccountantWhatsAppUrl(params: {
  phone?: string;
  periodoLabel: string;
  loteId: string;
  cantidad: number;
  subtotal: number;
  itbis: number;
  total: number;
}): string {
  const lines = [
    '*DELICIAS DEL VALLE — Lote de Facturas Fiscales (606)*',
    `Período: ${params.periodoLabel}`,
    `Lote: ${params.loteId}`,
    '',
    `• Facturas reportables incluidas: ${params.cantidad}`,
    `• Subtotal acumulado: ${formatCurrency(params.subtotal)}`,
    `• ITBIS acumulado: ${formatCurrency(params.itbis)}`,
    `• *Total fiscal del lote: ${formatCurrency(params.total)}*`,
    '',
    'Te adjunto el archivo CSV/Excel (606) y el resumen PDF de este lote para su registro contable. ¡Gracias!',
  ];
  const message = lines.join('\n');
  if (params.phone && params.phone.replace(/\D/g, '').length >= 7) {
    return buildWhatsAppUrl(params.phone, message);
  }
  return `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
}
