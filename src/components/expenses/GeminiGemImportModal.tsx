import React, { useState } from 'react';
import { FacturaGasto, Proveedor } from '../../types';
import { Modal } from '../ui/Modal';
import { formatCurrency } from '../../utils/formatters';
import { getFiscalWarnings, normalizeNcf } from '../../utils/fiscalHelper';
import {
  GEMINI_PRO_GEM_PROMPT,
  parseGeminiGemImportText,
  ScannedInvoiceResult,
} from '../../utils/invoiceScanner';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Loader2,
  ShieldCheck,
  ShieldOff,
  Sparkles,
} from 'lucide-react';

interface GeminiGemImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  proveedores: Proveedor[];
  existingFacturas: FacturaGasto[];
  onImportFacturas: (
    facturas: Omit<FacturaGasto, 'id' | 'created_at' | 'updated_at'>[]
  ) => Promise<void>;
}

export const GeminiGemImportModal: React.FC<GeminiGemImportModalProps> = ({
  isOpen,
  onClose,
  proveedores,
  existingFacturas,
  onImportFacturas,
}) => {
  const [rawJson, setRawJson] = useState('');
  const [parsedItems, setParsedItems] = useState<ScannedInvoiceResult[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<Set<number>>(new Set());
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(GEMINI_PRO_GEM_PROMPT);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setErrorMsg('No se pudo copiar automáticamente al portapapeles.');
    }
  };

  const handleParse = () => {
    setErrorMsg('');
    const res = parseGeminiGemImportText(rawJson, proveedores);
    if (!res.success) {
      setParsedItems([]);
      setSelectedIdx(new Set());
      setErrorMsg(res.error || 'No se pudo leer el JSON.');
      return;
    }
    setParsedItems(res.items);
    setSelectedIdx(new Set(res.items.map((_, idx) => idx)));
  };

  const toggleIndex = (idx: number) => {
    setSelectedIdx((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleConfirmImport = async () => {
    const toSave = parsedItems
      .filter((_, idx) => selectedIdx.has(idx))
      .filter((item) => item.proveedor_nombre.trim() && item.monto_total > 0);

    if (toSave.length === 0) {
      setErrorMsg('Selecciona al menos una factura con proveedor y monto mayor a 0.');
      return;
    }

    setIsSaving(true);
    try {
      const payload: Omit<FacturaGasto, 'id' | 'created_at' | 'updated_at'>[] = toSave.map(
        (item) => ({
          fecha_emision: item.fecha_emision || new Date().toISOString().split('T')[0],
          proveedor_id: item.proveedor_id,
          proveedor_nombre: item.proveedor_nombre.trim(),
          proveedor_rnc_cedula: item.proveedor_rnc_cedula.trim(),
          monto_subtotal: item.monto_subtotal,
          monto_itbis: item.monto_itbis,
          monto_total: item.monto_total,
          tipo_comprobante: item.tipo_comprobante,
          ncf: normalizeNcf(item.ncf),
          categoria_gasto: item.categoria_gasto,
          forma_pago: item.forma_pago,
          es_reportable_fiscal: item.es_reportable_fiscal,
          motivo_no_reportable: item.es_reportable_fiscal
            ? null
            : item.tipo_comprobante === 'Sin Comprobante'
            ? 'Sin Comprobante'
            : 'No Deducible',
          estado_contable: 'Listo para Contable',
          notas_internas: [item.resumen_items, item.observaciones].filter(Boolean).join(' • '),
          lote_envio_id: null,
          fecha_envio_contable: null,
          origen_bazaar_id: null,
          origen_bazaar_gasto_id: null,
        })
      );

      await onImportFacturas(payload);
      setRawJson('');
      setParsedItems([]);
      setSelectedIdx(new Set());
      setErrorMsg('');
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Importar Lote desde tu Gem de Google AI Pro"
      subtitle="Respaldo y carga masiva: sube 1 o 20 fotos en tu Gemini Pro y pega aquí el bloque JSON generado"
      maxWidth="3xl"
    >
      <div className="space-y-4">
        {/* Paso 1: Copiar Prompt para el Gem */}
        <div className="rounded-2xl p-4 bg-crema/70 border border-trigo-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-extrabold text-chocolate-900 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-frambuesa-600" />
              <span>Paso 1: Crea tu Gem en Gemini Pro (solo se hace una vez)</span>
            </p>
            <p className="text-[11px] text-chocolate-600">
              Copia estas instrucciones oficiales de DGII 606 y pégalas en un nuevo Gem de tu plan Google AI Pro.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyPrompt}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-chocolate-800 hover:bg-chocolate-900 text-white text-xs font-bold shrink-0 transition-all"
          >
            {copiedPrompt ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-300" />
                <span>¡Prompt Copiado!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar Prompt del Gem</span>
              </>
            )}
          </button>
        </div>

        {/* Paso 2: Pegar respuesta JSON */}
        <div className="space-y-2">
          <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider">
            Paso 2: Pega el JSON devuelto por Gemini Pro
          </label>
          <textarea
            rows={5}
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            placeholder='Pega aquí la respuesta de Gemini (ej. [{"proveedor_nombre": "Supermercado Bravo", "ncf": "B0100001234", ...}])'
            className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white font-mono text-xs text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-chocolate-500">
              Acepta 1 sola factura o un lote de múltiples facturas a la vez.
            </span>
            <button
              type="button"
              onClick={handleParse}
              disabled={!rawJson.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-frambuesa-600 hover:bg-frambuesa-700 text-white text-xs font-bold disabled:opacity-50 transition-all"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Analizar y Previsualizar</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Paso 3: Previsualización y validación */}
        {parsedItems.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-chocolate-800">
                Facturas detectadas ({selectedIdx.size} de {parsedItems.length} seleccionadas)
              </h4>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {parsedItems.map((item, idx) => {
                const checked = selectedIdx.has(idx);
                const warnings = getFiscalWarnings(
                  {
                    es_reportable_fiscal: item.es_reportable_fiscal,
                    tipo_comprobante: item.tipo_comprobante,
                    ncf: item.ncf,
                    proveedor_rnc_cedula: item.proveedor_rnc_cedula,
                  },
                  existingFacturas
                );

                return (
                  <div
                    key={idx}
                    onClick={() => toggleIndex(idx)}
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      checked
                        ? 'bg-white border-frambuesa-400 shadow-xs'
                        : 'bg-stone-50 border-stone-200 opacity-60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {}}
                          className="mt-1 rounded border-trigo-300 text-frambuesa-600"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-chocolate-900 truncate">
                              {item.proveedor_nombre || 'Sin proveedor'}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                item.es_reportable_fiscal
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {item.es_reportable_fiscal ? (
                                <ShieldCheck className="w-3 h-3" />
                              ) : (
                                <ShieldOff className="w-3 h-3" />
                              )}
                              {item.tipo_comprobante}
                            </span>
                            {item.ncf && (
                              <span className="text-[11px] font-mono font-bold text-chocolate-700 bg-crema px-1.5 py-0.5 rounded">
                                {item.ncf}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-chocolate-600 mt-0.5">
                            Fecha: {item.fecha_emision} • RNC: {item.proveedor_rnc_cedula || 'N/D'} • {item.forma_pago}
                          </p>
                          {item.resumen_items && (
                            <p className="text-[11px] text-chocolate-500 truncate mt-0.5">
                              {item.resumen_items}
                            </p>
                          )}
                          {warnings.length > 0 && (
                            <p className="text-[11px] text-amber-700 font-semibold mt-1 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{warnings[0]}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-extrabold text-chocolate-900">
                          {formatCurrency(item.monto_total)}
                        </div>
                        <div className="text-[10px] text-frambuesa-700 font-semibold">
                          ITBIS: {formatCurrency(item.monto_itbis)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Footer de acciones */}
        <div className="pt-3 border-t border-trigo-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-trigo-300 text-chocolate-700 hover:bg-crema text-xs font-bold"
          >
            Cerrar
          </button>

          <button
            type="button"
            disabled={isSaving || selectedIdx.size === 0}
            onClick={handleConfirmImport}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm disabled:opacity-50 transition-all"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>Guardar {selectedIdx.size} Factura{selectedIdx.size === 1 ? '' : 's'}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
