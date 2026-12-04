import React, { useState, useMemo } from 'react';
import { FacturaGasto } from '../../types';
import { Modal } from '../ui/Modal';
import { formatCurrency } from '../../utils/formatters';
import {
  buildAccountantWhatsAppUrl,
  exportFacturasToCSV,
  exportFacturasToPDF,
  getFiscalWarnings,
} from '../../utils/fiscalHelper';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  MessageCircle,
  Send,
  ShieldCheck,
} from 'lucide-react';

interface AccountantExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  periodFacturas: FacturaGasto[];
  periodoLabel: string;
  onConfirmMarkSent: (ids: string[], loteId: string) => Promise<boolean>;
}

const ACCOUNTANT_PHONE_KEY = 'delicias_contable_whatsapp';

export const AccountantExportModal: React.FC<AccountantExportModalProps> = ({
  isOpen,
  onClose,
  periodFacturas,
  periodoLabel,
  onConfirmMarkSent,
}) => {
  const [includeBorradores, setIncludeBorradores] = useState(true);
  const [includeYaEnviadas, setIncludeYaEnviadas] = useState(false);
  const [alsoDownloadPdf, setAlsoDownloadPdf] = useState(true);
  const [markAsSent, setMarkAsSent] = useState(true);
  const [accountantPhone, setAccountantPhone] = useState(() => {
    try {
      return localStorage.getItem(ACCOUNTANT_PHONE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [exportedInfo, setExportedInfo] = useState<{
    loteId: string;
    count: number;
    subtotal: number;
    itbis: number;
    total: number;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const reportablesInPeriod = useMemo(
    () => periodFacturas.filter((f) => f.es_reportable_fiscal),
    [periodFacturas]
  );

  const countListo = useMemo(
    () => reportablesInPeriod.filter((f) => f.estado_contable === 'Listo para Contable').length,
    [reportablesInPeriod]
  );
  const countBorrador = useMemo(
    () => reportablesInPeriod.filter((f) => f.estado_contable === 'Borrador').length,
    [reportablesInPeriod]
  );
  const countEnviadas = useMemo(
    () => reportablesInPeriod.filter((f) => f.estado_contable === 'Enviado a Contable').length,
    [reportablesInPeriod]
  );

  const facturasToExport = useMemo(() => {
    return reportablesInPeriod.filter((f) => {
      if (f.estado_contable === 'Listo para Contable') return true;
      if (f.estado_contable === 'Borrador') return includeBorradores;
      if (f.estado_contable === 'Enviado a Contable') return includeYaEnviadas;
      return false;
    });
  }, [reportablesInPeriod, includeBorradores, includeYaEnviadas]);

  const batchSummary = useMemo(() => {
    return facturasToExport.reduce(
      (acc, f) => {
        const sign = f.tipo_comprobante === 'Nota de Crédito' ? -1 : 1;
        acc.subtotal += sign * Number(f.monto_subtotal || 0);
        acc.itbis += sign * Number(f.monto_itbis || 0);
        acc.total += sign * Number(f.monto_total || 0);
        return acc;
      },
      { subtotal: 0, itbis: 0, total: 0 }
    );
  }, [facturasToExport]);

  const warningCount = useMemo(() => {
    return facturasToExport.filter((f) => getFiscalWarnings(f, periodFacturas).length > 0).length;
  }, [facturasToExport, periodFacturas]);

  const totalGeneralPeriod = useMemo(
    () =>
      periodFacturas.reduce((acc, f) => {
        const sign = f.tipo_comprobante === 'Nota de Crédito' ? -1 : 1;
        return acc + sign * Number(f.monto_total || 0);
      }, 0),
    [periodFacturas]
  );

  const totalNoReportablePeriod = useMemo(
    () =>
      periodFacturas
        .filter((f) => !f.es_reportable_fiscal)
        .reduce((acc, f) => acc + Number(f.monto_total || 0), 0),
    [periodFacturas]
  );

  const generateLoteId = () => {
    const now = new Date();
    const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const rand = String(now.getDate()).padStart(2, '0') + String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
    return `LOTE-${ym}-${rand}`;
  };

  const handleSavePhone = (val: string) => {
    setAccountantPhone(val);
    try {
      localStorage.setItem(ACCOUNTANT_PHONE_KEY, val);
    } catch {}
  };

  const handleExport = async () => {
    if (facturasToExport.length === 0) return;
    setIsExporting(true);
    try {
      const loteId = generateLoteId();
      exportFacturasToCSV(facturasToExport, periodoLabel, markAsSent ? loteId : undefined);

      if (alsoDownloadPdf) {
        exportFacturasToPDF(
          facturasToExport,
          periodoLabel,
          {
            totalGeneral: totalGeneralPeriod,
            totalReportableSubtotal: batchSummary.subtotal,
            totalReportableItbis: batchSummary.itbis,
            totalReportable: batchSummary.total,
            totalNoReportable: totalNoReportablePeriod,
          },
          markAsSent ? loteId : undefined
        );
      }

      if (markAsSent) {
        await onConfirmMarkSent(
          facturasToExport.map((f) => f.id),
          loteId
        );
      }

      setExportedInfo({
        loteId,
        count: facturasToExport.length,
        subtotal: batchSummary.subtotal,
        itbis: batchSummary.itbis,
        total: batchSummary.total,
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleClose = () => {
    setExportedInfo(null);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Exportar Lote Fiscal para Contable (DGII 606)"
      subtitle={`Período activo: ${periodoLabel}`}
      maxWidth="xl"
    >
      <div className="space-y-5">
        {exportedInfo ? (
          <div className="space-y-4">
            <div className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-5 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white mx-auto flex items-center justify-center shadow-sm">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h4 className="text-lg font-extrabold text-emerald-900">
                ¡Lote {exportedInfo.loteId} Descargado con Éxito!
              </h4>
              <p className="text-xs text-emerald-800">
                Se incluyeron <strong>{exportedInfo.count} facturas reportables</strong> por un total de{' '}
                <strong>{formatCurrency(exportedInfo.total)}</strong> (ITBIS:{' '}
                <strong>{formatCurrency(exportedInfo.itbis)}</strong>).
                {markAsSent && ' Su estado ya fue actualizado a "Enviado a Contable".'}
              </p>
            </div>

            <div className="bg-crema rounded-2xl p-4 border border-trigo-200 space-y-3">
              <label className="block text-xs font-bold text-chocolate-700 uppercase tracking-wider">
                Notificar al Contable por WhatsApp (Opcional)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="tel"
                  placeholder="Teléfono del contable (ej. 809-555-1234)"
                  value={accountantPhone}
                  onChange={(e) => handleSavePhone(e.target.value)}
                  className="flex-1 px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-white text-sm"
                />
                <a
                  href={buildAccountantWhatsAppUrl({
                    phone: accountantPhone,
                    periodoLabel,
                    loteId: exportedInfo.loteId,
                    cantidad: exportedInfo.count,
                    subtotal: exportedInfo.subtotal,
                    itbis: exportedInfo.itbis,
                    total: exportedInfo.total,
                  })}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-sm transition-all"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Abrir WhatsApp</span>
                </a>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="px-6 py-2.5 rounded-xl bg-chocolate-800 hover:bg-chocolate-900 text-white text-sm font-bold"
              >
                Finalizar
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Resumen de elegibilidad */}
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-center">
                <p className="text-[11px] font-bold text-emerald-700 uppercase">Listas</p>
                <p className="text-2xl font-extrabold text-emerald-900 mt-0.5">{countListo}</p>
              </div>
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-center">
                <p className="text-[11px] font-bold text-amber-700 uppercase">En Borrador</p>
                <p className="text-2xl font-extrabold text-amber-900 mt-0.5">{countBorrador}</p>
              </div>
              <div className="bg-crema border border-trigo-200 rounded-2xl p-3.5 text-center">
                <p className="text-[11px] font-bold text-chocolate-600 uppercase">Ya Enviadas</p>
                <p className="text-2xl font-extrabold text-chocolate-900 mt-0.5">{countEnviadas}</p>
              </div>
            </div>

            {/* Opciones de inclusión */}
            <div className="bg-white border border-trigo-200 rounded-2xl p-4 space-y-3">
              <p className="text-xs font-extrabold text-chocolate-800 uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>¿Qué facturas reportables incluir en este lote?</span>
              </p>

              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <span className="text-chocolate-800 font-medium">
                  Incluir facturas reportables en estado <strong>Borrador</strong> ({countBorrador})
                </span>
                <input
                  type="checkbox"
                  checked={includeBorradores}
                  onChange={(e) => setIncludeBorradores(e.target.checked)}
                  className="w-4 h-4 accent-frambuesa-600 rounded"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <span className="text-chocolate-800 font-medium">
                  Re-incluir facturas ya marcadas como <strong>Enviado a Contable</strong> ({countEnviadas})
                </span>
                <input
                  type="checkbox"
                  checked={includeYaEnviadas}
                  onChange={(e) => setIncludeYaEnviadas(e.target.checked)}
                  className="w-4 h-4 accent-frambuesa-600 rounded"
                />
              </label>

              <div className="pt-2 border-t border-trigo-100 space-y-2">
                <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                  <span className="text-chocolate-800 font-medium flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-frambuesa-600" />
                    <span>Descargar también <strong>Resumen Ejecutivo PDF</strong> junto al CSV/Excel</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={alsoDownloadPdf}
                    onChange={(e) => setAlsoDownloadPdf(e.target.checked)}
                    className="w-4 h-4 accent-frambuesa-600 rounded"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                  <span className="text-chocolate-800 font-medium flex items-center gap-1.5">
                    <Send className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Cambiar estado a <strong>"Enviado a Contable"</strong> al exportar</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={markAsSent}
                    onChange={(e) => setMarkAsSent(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600 rounded"
                  />
                </label>
              </div>
            </div>

            {/* Advertencia si hay facturas incompletas */}
            {warningCount > 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Hay <strong>{warningCount} factura(s)</strong> en este lote con advertencias fiscales (falta NCF, RNC o formato inusual). Puedes exportarlas igualmente o revisarlas primero en la tabla.
                </span>
              </div>
            )}

            {/* Totales del lote a exportar */}
            <div className="bg-gradient-to-r from-chocolate-800 to-chocolate-900 text-crema rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-trigo-200">
                <span>Facturas fiscales en este lote</span>
                <span className="font-extrabold text-white text-sm">{facturasToExport.length}</span>
              </div>
              <div className="flex items-center justify-between text-xs text-trigo-200">
                <span>Subtotal gravado / base</span>
                <span className="font-bold text-white">{formatCurrency(batchSummary.subtotal)}</span>
              </div>
              <div className="flex items-center justify-between text-xs text-trigo-200">
                <span>ITBIS acumulado (crédito fiscal)</span>
                <span className="font-bold text-frambuesa-300">{formatCurrency(batchSummary.itbis)}</span>
              </div>
              <div className="flex items-center justify-between text-sm font-extrabold pt-2 border-t border-white/15">
                <span>Total del Lote Reportable</span>
                <span className="text-lg text-emerald-300">{formatCurrency(batchSummary.total)}</span>
              </div>
            </div>

            {facturasToExport.length === 0 && (
              <p className="text-xs text-center text-amber-700 font-semibold">
                No hay facturas reportables disponibles con los filtros actuales para este período.
              </p>
            )}

            {/* Botones */}
            <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-3">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2.5 rounded-xl border border-trigo-300 text-chocolate-700 hover:bg-crema text-sm font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isExporting || facturasToExport.length === 0}
                onClick={handleExport}
                className="flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-warm transition-all disabled:opacity-50"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <Download className="w-4 h-4" />
                <span>
                  {markAsSent
                    ? `Exportar ${facturasToExport.length} y Marcar Enviadas`
                    : `Descargar Lote (${facturasToExport.length})`}
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
