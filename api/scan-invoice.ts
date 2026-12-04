import { GoogleGenAI } from '@google/genai';

const ALLOWED_TIPOS_COMPROBANTE = [
  'Crédito Fiscal',
  'Factura de Consumo',
  'Gasto Informal',
  'Gastos Menores',
  'Regímenes Especiales',
  'Gubernamental',
  'Nota de Crédito',
  'Sin Comprobante',
] as const;

const ALLOWED_CATEGORIAS_606 = [
  '09_costo_venta',
  '02_suministros_servicios',
  '03_arrendamientos',
  '04_activos_fijos',
  '05_representacion',
  '01_personal',
  '06_otras_deducciones',
  '11_otros_gastos',
] as const;

const ALLOWED_FORMAS_PAGO = [
  'Efectivo',
  'Transferencia',
  'Tarjeta',
  'Cheque',
  'Crédito',
] as const;

const INVOICE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    es_factura_valida: {
      type: 'boolean',
      description: 'true si la imagen o PDF corresponde a una factura, ticket de compra o recibo de gasto.',
    },
    tipo_documento_detectado: {
      type: 'string',
      description: 'Descripción corta del documento (ej. Factura con Crédito Fiscal, Ticket de Supermercado Consumo Final, Recibo Informal, Comprobante Bancario).',
    },
    proveedor_nombre: {
      type: 'string',
      description: 'Nombre comercial o razón social del proveedor EMISOR de la factura (nunca Delicias del Valle).',
    },
    proveedor_rnc_cedula: {
      type: 'string',
      description: 'RNC (9 dígitos) o Cédula (11 dígitos) del proveedor EMISOR. Cadena vacía si no aparece.',
    },
    ncf: {
      type: 'string',
      description: 'Número de Comprobante Fiscal (NCF serie B de 11 caracteres como B0100001234, o e-NCF serie E de 13 caracteres como E310000001234) sin espacios ni guiones. Vacío si no tiene.',
    },
    tipo_comprobante: {
      type: 'string',
      enum: [...ALLOWED_TIPOS_COMPROBANTE],
      description: 'Tipo de comprobante DGII de República Dominicana según el NCF o el encabezado del documento.',
    },
    es_reportable_fiscal: {
      type: 'boolean',
      description: 'true si es B01/E31, B11/E41, B13/E43, B14/E44, B15/E45 o B04/E34; false si es B02/E32 (Consumo) o Sin Comprobante.',
    },
    fecha_emision: {
      type: 'string',
      description: 'Fecha de emisión en formato YYYY-MM-DD. Cadena vacía si no es legible.',
    },
    monto_subtotal: {
      type: 'number',
      description: 'Subtotal antes de ITBIS (monto_total - monto_itbis).',
    },
    monto_itbis: {
      type: 'number',
      description: 'Monto exacto del ITBIS facturado (0 si es exento o no desglosa ITBIS).',
    },
    monto_total: {
      type: 'number',
      description: 'Monto total final pagado en la factura.',
    },
    categoria_gasto: {
      type: 'string',
      enum: [...ALLOWED_CATEGORIAS_606],
      description: 'Categoría contable DGII 606 para una pastelería/repostería artesanal.',
    },
    forma_pago: {
      type: 'string',
      enum: [...ALLOWED_FORMAS_PAGO],
      description: 'Método de pago detectado en la factura (Efectivo, Tarjeta Crédito/Débito, Transferencia / Depósito, etc.).',
    },
    resumen_items: {
      type: 'string',
      description: 'Resumen breve en una línea de los principales productos o servicios comprados para notas internas.',
    },
    confianza: {
      type: 'string',
      enum: ['alta', 'media', 'baja'],
      description: 'Nivel de confianza de la lectura.',
    },
    observaciones: {
      type: 'string',
      description: 'Nota corta de alerta si la imagen está borrosa, si se pidió B02 en lugar de B01, o si algún monto requiere verificación manual.',
    },
  },
  required: [
    'es_factura_valida',
    'tipo_documento_detectado',
    'proveedor_nombre',
    'proveedor_rnc_cedula',
    'ncf',
    'tipo_comprobante',
    'es_reportable_fiscal',
    'fecha_emision',
    'monto_subtotal',
    'monto_itbis',
    'monto_total',
    'categoria_gasto',
    'forma_pago',
    'resumen_items',
    'confianza',
    'observaciones',
  ],
};

function buildPrompt(knownSuppliers: any[] = [], qrHint?: any): string {
  const suppliersText =
    Array.isArray(knownSuppliers) && knownSuppliers.length > 0
      ? `\nProveedores habituales registrados en el sistema (úsalos para reconocer nombres/RNC con precisión si coinciden):\n${knownSuppliers
          .slice(0, 40)
          .map((s) => `- ${s.nombre}${s.rnc_cedula ? ` (RNC: ${s.rnc_cedula})` : ''}${s.categoria_gasto_habitual ? ` [Cat: ${s.categoria_gasto_habitual}]` : ''}`)
          .join('\n')}`
      : '';

  const qrText = qrHint
    ? `\nDatos leídos previamente del código QR oficial DGII de esta misma factura (úsalos como referencia exacta de alta prioridad si coinciden): ${JSON.stringify(qrHint)}`
    : '';

  return `Eres un asistente contable experto en facturación fiscal de República Dominicana (DGII Formato 606) para la pastelería artesanal "Delicias del Valle".
Analiza la imagen o PDF adjunto y extrae los datos exactos para registrar el gasto.

Reglas fiscales estrictas de República Dominicana:
1. Identifica el NCF (11 caracteres: B01, B02, B04, B11, B13, B14, B15) o e-NCF electrónico (13 caracteres: E31, E32, E34, E41, E43, E44, E45). Quita espacios o guiones.
2. Mapeo exacto de tipo_comprobante:
   - B01 / E31 => "Crédito Fiscal" (es_reportable_fiscal: true)
   - B02 / E32 => "Factura de Consumo" (es_reportable_fiscal: false)
   - B11 / E41 => "Gasto Informal" (es_reportable_fiscal: true)
   - B13 / E43 => "Gastos Menores" (es_reportable_fiscal: true)
   - B14 / E44 => "Regímenes Especiales" (es_reportable_fiscal: true)
   - B15 / E45 => "Gubernamental" (es_reportable_fiscal: true)
   - B04 / E34 => "Nota de Crédito" (es_reportable_fiscal: true)
   - Si no tiene NCF (recibo simple, ticket sin comprobante, nota a mano) => "Sin Comprobante" (es_reportable_fiscal: false)
3. El RNC/Cédula y nombre deben ser del PROVEEDOR EMISOR (supermercado, ferretería, distribuidora, etc.), NUNCA del cliente/comprador ("Delicias del Valle" o su RNC).
4. En facturas mixtas de supermercado (productos exentos como huevos/harina/azúcar + productos gravados con 18% ITBIS), lee el monto exacto de ITBIS impreso y el TOTAL final, y calcula monto_subtotal = round(monto_total - monto_itbis, 2).
5. Clasifica categoria_gasto para una pastelería:
   - "09_costo_venta": ingredientes, harina, azúcar, mantequilla, huevos, leche, chocolate, frutas, cajas, bases, cintas, capacillos, bolsas, empaques.
   - "02_suministros_servicios": gas propano, electricidad, agua, internet, teléfono, delivery/mensajería, limpieza, mantenimiento.
   - "03_arrendamientos": alquiler de local, taller o stand.
   - "04_activos_fijos": batidoras, hornos, neveras, moldes duraderos, mesas, equipos.
   - "05_representacion": publicidad, Meta/Instagram Ads, fotografía, diseño, tarjetas/etiquetas promocionales.
   - "01_personal": uniformes, dietas, apoyo temporal.
   - "06_otras_deducciones": seguros, comisiones bancarias, asesorías, software.
   - "11_otros_gastos": cualquier otro gasto general.
6. Si es un ticket de insumos con B02/E32 (Factura de Consumo), indícalo brevemente en observaciones ("Factura de Consumo B02/E32: no genera crédito de ITBIS").
7. Si la imagen NO es una factura (ej. foto borrosa ilegible o transferencia bancaria), marca es_factura_valida=false y explícalo en observaciones.${suppliersText}${qrText}`;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido. Usa POST.' });
  }

  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(500).json({
      error:
        'GEMINI_API_KEY no está configurada en Vercel. Agrégala en Settings → Environment Variables y vuelve a desplegar.',
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const { base64Data, mimeType, knownSuppliers, qrHint } = body;

    if (!base64Data || typeof base64Data !== 'string') {
      return res.status(400).json({ error: 'Falta el archivo codificado en base64.' });
    }

    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const normalizedMime = (mimeType || 'image/jpeg').toLowerCase();
    const isPdf = normalizedMime === 'application/pdf';

    const ai = new GoogleGenAI({ apiKey });
    const prompt = buildPrompt(knownSuppliers, qrHint);

    const mediaPart = isPdf
      ? {
          type: 'document' as const,
          data: cleanBase64,
          mime_type: 'application/pdf' as const,
        }
      : {
          type: 'image' as const,
          data: cleanBase64,
          mime_type: normalizedMime as any,
        };

    const modelsToTry = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];
    let lastError: any = null;
    let outputText: string | null = null;
    let modelUsed = modelsToTry[0];

    for (const model of modelsToTry) {
      try {
        modelUsed = model;
        const interaction = await ai.interactions.create({
          model,
          store: false,
          input: [
            { type: 'text', text: prompt },
            mediaPart,
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: INVOICE_JSON_SCHEMA,
          },
        });
        outputText = interaction.output_text;
        if (outputText) break;
      } catch (err: any) {
        lastError = err;
        const msg = String(err?.message || err || '');
        const isRetryable =
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('overloaded') ||
          msg.includes('503') ||
          msg.includes('not found');
        if (!isRetryable) {
          throw err;
        }
      }
    }

    if (!outputText) {
      throw lastError || new Error('Gemini no devolvió contenido legible.');
    }

    const jsonClean = outputText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const parsed = JSON.parse(jsonClean);

    return res.status(200).json({
      success: true,
      modelUsed,
      data: parsed,
    });
  } catch (error: any) {
    console.error('Error en /api/scan-invoice:', error);
    const msg = error?.message || 'Error inesperado al analizar la factura con IA.';
    const isQuota = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
    return res.status(isQuota ? 429 : 500).json({
      success: false,
      error: isQuota
        ? 'Se alcanzó temporalmente el límite gratuito por minuto de Gemini. Espera unos segundos o usa el botón "Importar desde Gemini Pro".'
        : msg,
    });
  }
}
