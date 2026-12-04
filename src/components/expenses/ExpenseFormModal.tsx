import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  CategoriaGasto606,
  EstadoContable,
  FacturaGasto,
  FormaPagoFiscal,
  MotivoNoReportable,
  Proveedor,
  TipoComprobanteFiscal,
} from '../../types';
import { Modal } from '../ui/Modal';
import { formatCurrency } from '../../utils/formatters';
import {
  CATEGORIAS_GASTO_606,
  ESTADOS_CONTABLE,
  FORMAS_PAGO_FISCAL,
  MOTIVOS_NO_REPORTABLE,
  TIPOS_COMPROBANTE_FISCAL,
  calculateAmountsFromMode,
  formatRncCedula,
  getFiscalWarnings,
  inferTipoComprobanteFromNcf,
  normalizeNcf,
  round2,
  shouldDefaultReportableFiscal,
  validateNcfFormat,
  validateRncOrCedula,
} from '../../utils/fiscalHelper';
import { uploadComprobanteGastoToSupabase } from '../../services/supabaseService';
import { scanInvoiceDocument, ScannedInvoiceResult } from '../../utils/invoiceScanner';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Camera,
  CheckCircle2,
  FileCheck2,
  FileText,
  Loader2,
  Plus,
  QrCode,
  Receipt,
  Save,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';

interface ExpenseFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingFactura: FacturaGasto | null;
  proveedores: Proveedor[];
  existingFacturas: FacturaGasto[];
  onSave: (
    data: Omit<FacturaGasto, 'id' | 'created_at' | 'updated_at'>,
    editingId?: string
  ) => Promise<void>;
}

type CalcMode = 'exento' | 'mas_18' | 'incluido_18' | 'manual';

const todayISO = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  isOpen,
  onClose,
  editingFactura,
  proveedores,
  existingFacturas,
  onSave,
}) => {
  const [fechaEmision, setFechaEmision] = useState(todayISO());
  const [fechaPago, setFechaPago] = useState('');
  const [proveedorId, setProveedorId] = useState<number | null>(null);
  const [proveedorNombre, setProveedorNombre] = useState('');
  const [proveedorRnc, setProveedorRnc] = useState('');
  const [tipoComprobante, setTipoComprobante] = useState<TipoComprobanteFiscal>('Crédito Fiscal');
  const [ncf, setNcf] = useState('');
  const [categoriaGasto, setCategoriaGasto] = useState<CategoriaGasto606>('09_costo_venta');
  const [formaPago, setFormaPago] = useState<FormaPagoFiscal>('Efectivo');

  // Switch fiscal y control de sobrescritura manual
  const [esReportableFiscal, setEsReportableFiscal] = useState(true);
  const [userOverrodeFiscal, setUserOverrodeFiscal] = useState(false);
  const [motivoNoReportable, setMotivoNoReportable] = useState<MotivoNoReportable>('Sin Comprobante');
  const [estadoContable, setEstadoContable] = useState<EstadoContable>('Listo para Contable');

  // Calculadora de montos
  const [calcMode, setCalcMode] = useState<CalcMode>('manual');
  const [subtotalInput, setSubtotalInput] = useState<string>('');
  const [itbisInput, setItbisInput] = useState<string>('0');
  const [totalInput, setTotalInput] = useState<string>('');

  // Adjunto y notas
  const [comprobanteUrl, setComprobanteUrl] = useState<string>('');
  const [comprobanteNombre, setComprobanteNombre] = useState<string>('');
  const [comprobanteMime, setComprobanteMime] = useState<string>('');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string>('');
  const [notasInternas, setNotasInternas] = useState('');

  // Escaneo Inteligente con IA (QR DGII + Gemini)
  const [autoScanOnUpload, setAutoScanOnUpload] = useState(true);
  const [isScanningAi, setIsScanningAi] = useState(false);
  const [scanResult, setScanResult] = useState<ScannedInvoiceResult | null>(null);
  const [scanError, setScanError] = useState<string>('');
  const [lastSelectedFile, setLastSelectedFile] = useState<File | null>(null);

  // Autocompletado de proveedores
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const resetForm = (keepDate?: string) => {
    setFechaEmision(keepDate || todayISO());
    setFechaPago('');
    setProveedorId(null);
    setProveedorNombre('');
    setProveedorRnc('');
    setTipoComprobante('Crédito Fiscal');
    setNcf('');
    setCategoriaGasto('09_costo_venta');
    setFormaPago('Efectivo');
    setEsReportableFiscal(true);
    setUserOverrodeFiscal(false);
    setMotivoNoReportable('Sin Comprobante');
    setEstadoContable('Listo para Contable');
    setCalcMode('manual');
    setSubtotalInput('');
    setItbisInput('0');
    setTotalInput('');
    setComprobanteUrl('');
    setComprobanteNombre('');
    setComprobanteMime('');
    setUploadNotice('');
    setNotasInternas('');
    setScanResult(null);
    setScanError('');
    setLastSelectedFile(null);
    setShowSupplierDropdown(false);
  };

  useEffect(() => {
    if (!isOpen) return;
    if (editingFactura) {
      setFechaEmision(editingFactura.fecha_emision || todayISO());
      setFechaPago(editingFactura.fecha_pago || '');
      setProveedorId(editingFactura.proveedor_id ?? null);
      setProveedorNombre(editingFactura.proveedor_nombre || '');
      setProveedorRnc(editingFactura.proveedor_rnc_cedula || '');
      setTipoComprobante(editingFactura.tipo_comprobante || 'Crédito Fiscal');
      setNcf(editingFactura.ncf || '');
      setCategoriaGasto(editingFactura.categoria_gasto || '09_costo_venta');
      setFormaPago(editingFactura.forma_pago || 'Efectivo');
      setEsReportableFiscal(Boolean(editingFactura.es_reportable_fiscal));
      setUserOverrodeFiscal(true);
      setMotivoNoReportable(editingFactura.motivo_no_reportable || 'Sin Comprobante');
      setEstadoContable(editingFactura.estado_contable || 'Borrador');
      setCalcMode('manual');
      setSubtotalInput(String(editingFactura.monto_subtotal ?? ''));
      setItbisInput(String(editingFactura.monto_itbis ?? 0));
      setTotalInput(String(editingFactura.monto_total ?? ''));
      setComprobanteUrl(editingFactura.comprobante_url || '');
      setComprobanteNombre(editingFactura.comprobante_nombre || '');
      setComprobanteMime(editingFactura.comprobante_mime || '');
      setUploadNotice('');
      setNotasInternas(editingFactura.notas_internas || '');
      setScanResult(null);
      setScanError('');
      setLastSelectedFile(null);
    } else {
      resetForm();
    }
  }, [isOpen, editingFactura]);

  // Sugerencias de proveedores según lo que escribe el usuario
  const supplierSuggestions = useMemo(() => {
    const q = proveedorNombre.trim().toLowerCase();
    if (!q) return proveedores.slice(0, 6);
    return proveedores
      .filter(
        (p) =>
          p.nombre.toLowerCase().includes(q) ||
          (p.rnc_cedula || '').replace(/\D/g, '').includes(q.replace(/\D/g, ''))
      )
      .slice(0, 6);
  }, [proveedorNombre, proveedores]);

  // Validaciones fiscales en vivo
  const ncfCheck = useMemo(() => validateNcfFormat(ncf), [ncf]);
  const rncCheck = useMemo(() => validateRncOrCedula(proveedorRnc), [proveedorRnc]);

  const fiscalWarnings = useMemo(
    () =>
      getFiscalWarnings(
        {
          id: editingFactura?.id,
          es_reportable_fiscal: esReportableFiscal,
          tipo_comprobante: tipoComprobante,
          ncf,
          proveedor_rnc_cedula: proveedorRnc,
        },
        existingFacturas
      ),
    [editingFactura?.id, esReportableFiscal, tipoComprobante, ncf, proveedorRnc, existingFacturas]
  );

  // Handlers de lógica fiscal inteligente
  const handleTipoComprobanteChange = (nextTipo: TipoComprobanteFiscal) => {
    setTipoComprobante(nextTipo);
    if (!userOverrodeFiscal) {
      const suggested = shouldDefaultReportableFiscal(nextTipo, ncf);
      setEsReportableFiscal(suggested);
      if (!suggested) {
        setMotivoNoReportable(nextTipo === 'Sin Comprobante' ? 'Sin Comprobante' : 'No Deducible');
      }
    }
  };

  const handleNcfChange = (rawVal: string) => {
    const normalized = normalizeNcf(rawVal);
    setNcf(normalized);

    const inferred = inferTipoComprobanteFromNcf(normalized);
    if (inferred) {
      setTipoComprobante(inferred);
      if (!userOverrodeFiscal) {
        const suggested = shouldDefaultReportableFiscal(inferred, normalized);
        setEsReportableFiscal(suggested);
        if (!suggested) {
          setMotivoNoReportable('No Deducible');
        }
      }
    } else if (!userOverrodeFiscal && normalized.length >= 11) {
      setEsReportableFiscal(true);
    }
  };

  const handleToggleFiscal = (nextVal: boolean) => {
    setEsReportableFiscal(nextVal);
    setUserOverrodeFiscal(true);
    if (!nextVal && !motivoNoReportable) {
      setMotivoNoReportable(tipoComprobante === 'Sin Comprobante' ? 'Sin Comprobante' : 'No Deducible');
    }
  };

  const handleSelectSupplier = (prov: Proveedor) => {
    setProveedorId(prov.id);
    setProveedorNombre(prov.nombre);
    if (prov.rnc_cedula) setProveedorRnc(prov.rnc_cedula);
    if (prov.categoria_gasto_habitual) setCategoriaGasto(prov.categoria_gasto_habitual);
    if (prov.tipo_comprobante_habitual && !ncf) {
      handleTipoComprobanteChange(prov.tipo_comprobante_habitual);
    }
    setShowSupplierDropdown(false);
  };

  // Handlers de calculadora de montos e ITBIS
  const applyQuickCalcMode = (mode: CalcMode) => {
    setCalcMode(mode);
    const sub = parseFloat(subtotalInput) || 0;
    const tot = parseFloat(totalInput) || 0;
    const itb = parseFloat(itbisInput) || 0;

    if (mode === 'exento') {
      const base = tot > 0 ? tot : sub;
      if (base > 0) {
        const res = calculateAmountsFromMode('exento', base);
        setSubtotalInput(res.subtotal.toFixed(2));
        setItbisInput('0.00');
        setTotalInput(res.total.toFixed(2));
      } else {
        setItbisInput('0.00');
      }
    } else if (mode === 'mas_18') {
      const base = sub > 0 ? sub : tot;
      if (base > 0) {
        const res = calculateAmountsFromMode('mas_18', base);
        setSubtotalInput(res.subtotal.toFixed(2));
        setItbisInput(res.itbis.toFixed(2));
        setTotalInput(res.total.toFixed(2));
      }
    } else if (mode === 'incluido_18') {
      const baseTotal = tot > 0 ? tot : sub;
      if (baseTotal > 0) {
        const res = calculateAmountsFromMode('incluido_18', baseTotal);
        setSubtotalInput(res.subtotal.toFixed(2));
        setItbisInput(res.itbis.toFixed(2));
        setTotalInput(res.total.toFixed(2));
      }
    } else {
      if (tot > 0 && sub === 0) {
        setSubtotalInput(Math.max(0, round2(tot - itb)).toFixed(2));
      }
    }
  };

  const handleSubtotalChange = (val: string) => {
    setSubtotalInput(val);
    const sub = parseFloat(val);
    if (isNaN(sub) || sub < 0) {
      if (val === '') {
        setTotalInput('');
      }
      return;
    }
    if (calcMode === 'exento') {
      setItbisInput('0.00');
      setTotalInput(round2(sub).toFixed(2));
    } else if (calcMode === 'mas_18') {
      const itb = round2(sub * 0.18);
      setItbisInput(itb.toFixed(2));
      setTotalInput(round2(sub + itb).toFixed(2));
    } else {
      const itb = parseFloat(itbisInput) || 0;
      setTotalInput(round2(sub + itb).toFixed(2));
    }
  };

  const handleItbisChange = (val: string) => {
    setItbisInput(val);
    setCalcMode('manual');
    const itb = parseFloat(val) || 0;
    const sub = parseFloat(subtotalInput);
    const tot = parseFloat(totalInput);

    if (!isNaN(sub) && subtotalInput !== '') {
      setTotalInput(round2(sub + itb).toFixed(2));
    } else if (!isNaN(tot) && totalInput !== '') {
      setSubtotalInput(Math.max(0, round2(tot - itb)).toFixed(2));
    }
  };

  const handleTotalChange = (val: string) => {
    setTotalInput(val);
    const tot = parseFloat(val);
    if (isNaN(tot) || tot < 0) {
      if (val === '') {
        setSubtotalInput('');
      }
      return;
    }
    if (calcMode === 'exento') {
      setItbisInput('0.00');
      setSubtotalInput(round2(tot).toFixed(2));
    } else if (calcMode === 'incluido_18') {
      const res = calculateAmountsFromMode('incluido_18', tot);
      setSubtotalInput(res.subtotal.toFixed(2));
      setItbisInput(res.itbis.toFixed(2));
    } else {
      const itb = parseFloat(itbisInput) || 0;
      setSubtotalInput(Math.max(0, round2(tot - itb)).toFixed(2));
    }
  };

  const applyScannedResultToForm = (res: ScannedInvoiceResult) => {
    setScanResult(res);
    setScanError('');

    if (!res.es_factura_valida) {
      setScanError(
        res.observaciones ||
          'El archivo no parece ser una factura o recibo de gasto legible. Verifica la imagen.'
      );
      return;
    }

    if (res.fecha_emision) setFechaEmision(res.fecha_emision);
    if (res.proveedor_nombre) {
      setProveedorId(res.proveedor_id);
      setProveedorNombre(res.proveedor_nombre);
    }
    if (res.proveedor_rnc_cedula) setProveedorRnc(res.proveedor_rnc_cedula);

    setNcf(res.ncf || '');
    setTipoComprobante(res.tipo_comprobante);
    setEsReportableFiscal(res.es_reportable_fiscal);
    setUserOverrodeFiscal(false);
    if (!res.es_reportable_fiscal) {
      setMotivoNoReportable(
        res.tipo_comprobante === 'Sin Comprobante' ? 'Sin Comprobante' : 'No Deducible'
      );
    }

    if (res.categoria_gasto) setCategoriaGasto(res.categoria_gasto);
    if (res.forma_pago) setFormaPago(res.forma_pago);

    setCalcMode('manual');
    if (res.monto_total > 0) {
      setTotalInput(res.monto_total.toFixed(2));
      setItbisInput(res.monto_itbis.toFixed(2));
      setSubtotalInput(res.monto_subtotal.toFixed(2));
    }

    if (res.resumen_items && !notasInternas.trim()) {
      setNotasInternas(res.resumen_items);
    }
  };

  const runAiScanOnFile = async (file: File) => {
    setIsScanningAi(true);
    setScanError('');
    setScanResult(null);
    try {
      const scanRes = await scanInvoiceDocument(file, proveedores);
      if (scanRes.success && scanRes.result) {
        applyScannedResultToForm(scanRes.result);
      } else {
        setScanError(scanRes.error || 'No se pudo analizar la factura automáticamente.');
      }
    } finally {
      setIsScanningAi(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLastSelectedFile(file);
    setIsUploading(true);
    setUploadNotice('');
    setScanError('');

    try {
      const uploadPromise = uploadComprobanteGastoToSupabase(file);
      const scanPromise = autoScanOnUpload ? runAiScanOnFile(file) : Promise.resolve();

      const [res] = await Promise.all([uploadPromise, scanPromise]);
      if (res.success && res.url) {
        setComprobanteUrl(res.url);
        setComprobanteNombre(res.fileName);
        setComprobanteMime(res.mimeType);
        setUploadNotice(
          res.storageMode === 'supabase_storage'
            ? 'Archivo subido a Supabase Storage (comprobantes-gastos).'
            : 'Archivo comprimido y adjuntado localmente (ejecuta patch_facturas_gastos.sql para activar Storage en la nube).'
        );
      } else {
        setUploadNotice(res.error || 'No se pudo adjuntar el archivo.');
      }
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const submitForm = async (keepOpenForNext: boolean) => {
    const cleanProv = proveedorNombre.trim();
    const totalNum = round2(parseFloat(totalInput) || 0);
    const itbisNum = round2(parseFloat(itbisInput) || 0);
    const subtotalNum =
      subtotalInput !== '' ? round2(parseFloat(subtotalInput) || 0) : Math.max(0, round2(totalNum - itbisNum));

    if (!cleanProv || totalNum <= 0) return;

    setIsSaving(true);
    try {
      await onSave(
        {
          fecha_emision: fechaEmision || todayISO(),
          fecha_pago: fechaPago || undefined,
          proveedor_id: proveedorId,
          proveedor_nombre: cleanProv,
          proveedor_rnc_cedula: proveedorRnc.trim(),
          monto_subtotal: subtotalNum,
          monto_itbis: itbisNum,
          monto_total: totalNum,
          tipo_comprobante: tipoComprobante,
          ncf: normalizeNcf(ncf),
          categoria_gasto: categoriaGasto,
          forma_pago: formaPago,
          es_reportable_fiscal: esReportableFiscal,
          motivo_no_reportable: esReportableFiscal ? null : motivoNoReportable,
          estado_contable: estadoContable,
          comprobante_url: comprobanteUrl || undefined,
          comprobante_nombre: comprobanteNombre || undefined,
          comprobante_mime: comprobanteMime || undefined,
          notas_internas: notasInternas.trim(),
          lote_envio_id: editingFactura?.lote_envio_id ?? null,
          fecha_envio_contable: editingFactura?.fecha_envio_contable ?? null,
          origen_bazaar_id: editingFactura?.origen_bazaar_id ?? null,
          origen_bazaar_gasto_id: editingFactura?.origen_bazaar_gasto_id ?? null,
        },
        editingFactura?.id
      );

      if (keepOpenForNext && !editingFactura) {
        resetForm(fechaEmision);
      } else {
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitForm(false);
  };

  const isPdfAttachment =
    comprobanteMime === 'application/pdf' ||
    comprobanteNombre.toLowerCase().endsWith('.pdf') ||
    comprobanteUrl.startsWith('data:application/pdf');

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingFactura ? 'Editar Factura de Compra / Gasto' : 'Registrar Factura de Compra o Gasto'}
      subtitle="Captura rápida con clasificación fiscal (Reportable DGII 606 vs Control Interno)"
      maxWidth="3xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* ESCÁNER INTELIGENTE HÍBRIDO: QR DGII + GEMINI IA */}
        <div className="rounded-2xl p-4 bg-gradient-to-br from-crema via-white to-frambuesa-50/50 border border-trigo-300 shadow-xs space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="p-2 rounded-xl bg-frambuesa-600 text-white shadow-xs shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-extrabold text-chocolate-900">
                    Escáner Inteligente de Facturas (IA + QR DGII)
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-chocolate-900 text-white flex items-center gap-1">
                    <QrCode className="w-3 h-3" />
                    e-CF + Tickets
                  </span>
                </div>
                <p className="text-xs text-chocolate-600 mt-0.5">
                  Toma foto o sube el PDF: la IA identifica el tipo de comprobante (B01/B02/E31...), extrae RNC, NCF, ITBIS y clasifica el gasto 606 automáticamente.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isUploading || isScanningAi}
                onClick={() => cameraInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-frambuesa-600 hover:bg-frambuesa-700 text-white text-xs font-bold shadow-xs transition-all disabled:opacity-60"
              >
                {isScanningAi ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
                <span>Foto + IA</span>
              </button>

              <button
                type="button"
                disabled={isUploading || isScanningAi}
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-chocolate-800 hover:bg-chocolate-900 text-white text-xs font-bold shadow-xs transition-all disabled:opacity-60"
              >
                {isScanningAi ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Subir + IA</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-trigo-200/70">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-chocolate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoScanOnUpload}
                onChange={(e) => setAutoScanOnUpload(e.target.checked)}
                className="rounded border-trigo-300 text-frambuesa-600 focus:ring-frambuesa-400"
              />
              Autocompletar campos con IA al adjuntar foto o PDF
            </label>

            {lastSelectedFile && !isScanningAi && (
              <button
                type="button"
                onClick={() => runAiScanOnFile(lastSelectedFile)}
                className="text-[11px] font-bold text-frambuesa-700 hover:underline flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3" />
                Volver a analizar archivo
              </button>
            )}
          </div>

          {isScanningAi && (
            <div className="flex items-center gap-2 text-xs font-semibold text-frambuesa-700 bg-frambuesa-50 border border-frambuesa-200 rounded-xl px-3 py-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Leyendo código QR DGII y analizando la factura con Gemini IA...</span>
            </div>
          )}

          {scanError && !isScanningAi && (
            <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{scanError}</span>
            </div>
          )}

          {scanResult && scanResult.es_factura_valida && !isScanningAi && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-emerald-50/90 border border-emerald-300 rounded-xl px-3 py-2 text-emerald-950">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    Detectado: {scanResult.tipo_documento_detectado}
                  </span>
                  <span className="ml-2 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-200/80 text-emerald-900">
                    {scanResult.source === 'qr_y_gemini'
                      ? 'QR DGII + Gemini'
                      : scanResult.source === 'qr_dgii'
                      ? 'QR Oficial DGII'
                      : 'Gemini IA'}
                  </span>
                  <span className="ml-1.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800">
                    Confianza {scanResult.confianza}
                  </span>
                  {scanResult.observaciones && (
                    <p className="text-[11px] text-emerald-800 mt-0.5">{scanResult.observaciones}</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* SWITCH PRINCIPAL DESTACADO: REPORTAR AL CONTABLE (FISCAL) */}
        <div
          className={`rounded-2xl p-4 border-2 transition-all ${
            esReportableFiscal
              ? 'bg-emerald-50/80 border-emerald-400/80 shadow-sm'
              : 'bg-amber-50/70 border-amber-300/80'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`p-2.5 rounded-xl shrink-0 ${
                  esReportableFiscal
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-amber-500 text-white shadow-sm'
                }`}
              >
                {esReportableFiscal ? (
                  <ShieldCheck className="w-5 h-5" />
                ) : (
                  <ShieldOff className="w-5 h-5" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-extrabold text-chocolate-900">
                    Reportar al Contable (Fiscal)
                  </span>
                  <span
                    className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                      esReportableFiscal
                        ? 'bg-emerald-600 text-white'
                        : 'bg-amber-200 text-amber-900'
                    }`}
                  >
                    {esReportableFiscal ? 'Reportable 606' : 'No Reportable (Interno)'}
                  </span>
                </div>
                <p className="text-xs text-chocolate-600 mt-0.5">
                  {esReportableFiscal
                    ? 'Se incluirá en el reporte CSV/Excel para tu contable y sumará al ITBIS deducible del período.'
                    : 'Solo se contabiliza como gasto interno de Delicias del Valle; se excluirá del lote fiscal.'}
                </p>
              </div>
            </div>

            {/* Toggle Switch Accesible */}
            <button
              type="button"
              role="switch"
              aria-checked={esReportableFiscal}
              onClick={() => handleToggleFiscal(!esReportableFiscal)}
              className={`relative inline-flex h-8 w-16 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-frambuesa-400 focus:ring-offset-2 ${
                esReportableFiscal ? 'bg-emerald-600' : 'bg-chocolate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-7 w-7 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ${
                  esReportableFiscal ? 'translate-x-8' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Motivo de No Reportable cuando el switch está apagado */}
          {!esReportableFiscal && (
            <div className="mt-3 pt-3 border-t border-amber-200/80 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-[11px] font-bold text-amber-900 uppercase tracking-wider mb-1">
                  Motivo de No Reportable (Opcional)
                </label>
                <select
                  value={motivoNoReportable}
                  onChange={(e) => setMotivoNoReportable(e.target.value as MotivoNoReportable)}
                  className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-sm text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
                >
                  {MOTIVOS_NO_REPORTABLE.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Puedes activar el switch en cualquier momento si luego recibes un comprobante con NCF válido.
              </p>
            </div>
          )}
        </div>

        {/* ADVERTENCIAS FISCALES EN VIVO (NCF / RNC / DUPLICADOS) */}
        {fiscalWarnings.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-amber-900">
              <p className="font-bold">Revisión fiscal sugerida:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {fiscalWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* SECCIÓN 1: FECHA, PROVEEDOR Y RNC */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
          <div className="sm:col-span-4">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              Fecha Emisión *
            </label>
            <input
              type="date"
              required
              value={fechaEmision}
              onChange={(e) => setFechaEmision(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm font-medium text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            />
          </div>

          <div className="sm:col-span-5 relative">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-chocolate-500" />
              <span>Proveedor / Comercio *</span>
            </label>
            <input
              type="text"
              required
              placeholder="Ej. Supermercados Bravo, PriceSmart, Distribuidora..."
              value={proveedorNombre}
              onFocus={() => setShowSupplierDropdown(true)}
              onBlur={() => setTimeout(() => setShowSupplierDropdown(false), 180)}
              onChange={(e) => {
                setProveedorNombre(e.target.value);
                setProveedorId(null);
                setShowSupplierDropdown(true);
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm font-medium text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            />
            {showSupplierDropdown && supplierSuggestions.length > 0 && (
              <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-trigo-300 rounded-xl shadow-warm-lg max-h-48 overflow-y-auto">
                <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-chocolate-500 bg-crema border-b border-trigo-200">
                  Proveedores guardados (clic para autocompletar)
                </div>
                {supplierSuggestions.map((prov) => (
                  <button
                    key={prov.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectSupplier(prov);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-crema/70 transition-colors flex items-center justify-between text-xs border-b border-trigo-100 last:border-none"
                  >
                    <span className="font-bold text-chocolate-900 truncate pr-2">{prov.nombre}</span>
                    {prov.rnc_cedula && (
                      <span className="text-[11px] font-mono text-chocolate-500 shrink-0">
                        {formatRncCedula(prov.rnc_cedula)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              RNC / Cédula {esReportableFiscal ? '*' : ''}
            </label>
            <input
              type="text"
              placeholder="130-12345-6"
              value={proveedorRnc}
              onChange={(e) => setProveedorRnc(e.target.value)}
              onBlur={() => {
                if (proveedorRnc.trim()) setProveedorRnc(formatRncCedula(proveedorRnc));
              }}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm font-mono focus:outline-none focus:ring-2 focus:ring-frambuesa-400 ${
                esReportableFiscal && !rncCheck.isValid
                  ? 'border-amber-400 bg-amber-50/40'
                  : 'border-trigo-300 bg-white'
              }`}
            />
            {!rncCheck.isEmpty && (
              <span
                className={`text-[10px] font-semibold block mt-0.5 ${
                  rncCheck.isValid ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {rncCheck.isValid ? `${rncCheck.tipoLabel} válido (${rncCheck.digits.length} díg.)` : rncCheck.message}
              </span>
            )}
          </div>
        </div>

        {/* SECCIÓN 2: TIPO DE COMPROBANTE, NCF, CATEGORÍA 606 Y FORMA DE PAGO */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
          <div className="sm:col-span-5">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              Tipo de Comprobante
            </label>
            <select
              value={tipoComprobante}
              onChange={(e) => handleTipoComprobanteChange(e.target.value as TipoComprobanteFiscal)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            >
              {TIPOS_COMPROBANTE_FISCAL.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-4">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              NCF / e-CF {esReportableFiscal ? '*' : '(Opcional)'}
            </label>
            <input
              type="text"
              placeholder="Ej. B0100001234 o E31..."
              maxLength={15}
              value={ncf}
              onChange={(e) => handleNcfChange(e.target.value)}
              className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-frambuesa-400 ${
                esReportableFiscal && !ncfCheck.isValid
                  ? 'border-amber-400 bg-amber-50/40'
                  : 'border-trigo-300 bg-white'
              }`}
            />
            {!ncfCheck.isEmpty && (
              <span
                className={`text-[10px] font-semibold block mt-0.5 ${
                  ncfCheck.isValid ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {ncfCheck.isValid
                  ? `NCF Serie ${ncfCheck.serie} (${ncfCheck.prefix}) válido`
                  : 'Revisa longitud: 11 (B) o 13 (E)'}
              </span>
            )}
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              Estado Contable
            </label>
            <select
              value={estadoContable}
              onChange={(e) => setEstadoContable(e.target.value as EstadoContable)}
              className="w-full px-3 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm font-medium text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            >
              {ESTADOS_CONTABLE.map((est) => (
                <option key={est} value={est}>
                  {est}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-6">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              Categoría de Gasto (Formato 606)
            </label>
            <select
              value={categoriaGasto}
              onChange={(e) => setCategoriaGasto(e.target.value as CategoriaGasto606)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            >
              {CATEGORIAS_GASTO_606.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              Forma de Pago
            </label>
            <select
              value={formaPago}
              onChange={(e) => setFormaPago(e.target.value as FormaPagoFiscal)}
              className="w-full px-3 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            >
              {FORMAS_PAGO_FISCAL.map((fp) => (
                <option key={fp.value} value={fp.value}>
                  {fp.value}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              Fecha Pago (Opc.)
            </label>
            <input
              type="date"
              value={fechaPago}
              onChange={(e) => setFechaPago(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            />
          </div>
        </div>

        {/* SECCIÓN 3: CALCULADORA RÁPIDA DE ITBIS Y MONTOS */}
        <div className="bg-crema/70 border border-trigo-200 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-chocolate-800 uppercase tracking-wider">
              <Calculator className="w-4 h-4 text-frambuesa-600" />
              <span>Montos e ITBIS (RD$)</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'exento', label: 'Exento (0%)' },
                  { id: 'mas_18', label: 'Subtotal + 18%' },
                  { id: 'incluido_18', label: 'Desglosar 18% del Total' },
                  { id: 'manual', label: 'Mixto / Manual' },
                ] as { id: CalcMode; label: string }[]
              ).map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => applyQuickCalcMode(btn.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    calcMode === btn.id
                      ? 'bg-chocolate-800 text-white shadow-xs'
                      : 'bg-white text-chocolate-700 border border-trigo-300 hover:bg-trigo-100'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-chocolate-700 uppercase mb-1">
                Subtotal / Base (RD$) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="0.00"
                value={subtotalInput}
                onChange={(e) => handleSubtotalChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm font-bold text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-chocolate-700 uppercase mb-1">
                ITBIS Facturado (RD$)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={itbisInput}
                onChange={(e) => handleItbisChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm font-bold text-frambuesa-700 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-chocolate-700 uppercase mb-1">
                Total Factura (RD$) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={totalInput}
                onChange={(e) => handleTotalChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border-2 border-chocolate-300 bg-white text-base font-extrabold text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-chocolate-600 pt-1">
            <span>
              Tip: Para facturas mixtas (productos exentos + gravados), selecciona <strong>Mixto / Manual</strong>, escribe el Total y el ITBIS exacto del ticket.
            </span>
            <span className="font-bold text-chocolate-900 shrink-0 ml-2">
              {formatCurrency(parseFloat(totalInput) || 0)}
            </span>
          </div>
        </div>

        {/* SECCIÓN 4: COMPROBANTE ADJUNTO (FOTO / CÁMARA / PDF) Y NOTAS */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
          <div className="sm:col-span-6 space-y-2">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider">
              Foto o PDF de la Factura (Soporte)
            </label>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              onChange={handleFileSelected}
              className="hidden"
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileSelected}
              className="hidden"
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => cameraInputRef.current?.click()}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-chocolate-800 hover:bg-chocolate-900 text-white text-xs font-bold shadow-xs transition-all disabled:opacity-60"
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                <span>Tomar Foto</span>
              </button>

              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-white hover:bg-crema text-chocolate-800 border border-trigo-300 text-xs font-bold transition-all disabled:opacity-60"
              >
                <Upload className="w-4 h-4" />
                <span>Subir Foto / PDF</span>
              </button>
            </div>

            {uploadNotice && (
              <p className="text-[11px] text-chocolate-600 bg-crema px-2.5 py-1.5 rounded-lg border border-trigo-200">
                {uploadNotice}
              </p>
            )}

            {comprobanteUrl && (
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-white border border-trigo-300">
                {isPdfAttachment ? (
                  <div className="w-12 h-12 rounded-lg bg-frambuesa-50 text-frambuesa-700 flex items-center justify-center shrink-0">
                    <FileText className="w-6 h-6" />
                  </div>
                ) : (
                  <img
                    src={comprobanteUrl}
                    alt="Soporte"
                    className="w-12 h-12 rounded-lg object-cover border border-trigo-200 shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-chocolate-900 truncate flex items-center gap-1">
                    <FileCheck2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{comprobanteNombre || 'Comprobante adjunto'}</span>
                  </p>
                  <a
                    href={comprobanteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-frambuesa-600 hover:underline font-semibold"
                  >
                    Abrir vista previa
                  </a>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setComprobanteUrl('');
                    setComprobanteNombre('');
                    setComprobanteMime('');
                    setUploadNotice('');
                  }}
                  className="p-1.5 rounded-lg text-red-500 hover:bg-red-50"
                  title="Quitar adjunto"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="sm:col-span-6">
            <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider mb-1">
              Notas Internas / Detalle de Compra
            </label>
            <textarea
              rows={4}
              placeholder="Ej. Compra de harina, mantequilla y cajas para pedidos de fin de semana..."
              value={notasInternas}
              onChange={(e) => setNotasInternas(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400 resize-none"
            />
          </div>
        </div>

        {/* ACCIONES DEL FORMULARIO */}
        <div className="pt-4 border-t border-trigo-200 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-trigo-300 text-chocolate-700 hover:bg-crema text-sm font-semibold transition-colors"
          >
            Cancelar
          </button>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            {!editingFactura && (
              <button
                type="button"
                disabled={isSaving || !proveedorNombre.trim() || !(parseFloat(totalInput) > 0)}
                onClick={() => submitForm(true)}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-crema hover:bg-trigo-200 text-chocolate-900 border border-trigo-300 font-bold text-sm transition-all disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>Guardar y Registrar Otra</span>
              </button>
            )}

            <button
              type="submit"
              disabled={isSaving || !proveedorNombre.trim() || !(parseFloat(totalInput) > 0)}
              className="flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-frambuesa-600 hover:bg-frambuesa-700 text-white font-bold text-sm shadow-warm transition-all disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : editingFactura ? (
                <Save className="w-4 h-4" />
              ) : (
                <Receipt className="w-4 h-4" />
              )}
              <span>{editingFactura ? 'Guardar Cambios' : 'Guardar Factura'}</span>
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
