import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { CategoriaGasto606, EstadoContable, FacturaGasto } from '../../types';
import { formatCurrency, formatDate } from '../../utils/formatters';
import {
  CATEGORIAS_GASTO_606,
  exportFacturasToPDF,
  formatRncCedula,
  getFiscalWarnings,
  normalizeNcf,
} from '../../utils/fiscalHelper';
import { ExpenseFormModal } from './ExpenseFormModal';
import { AccountantExportModal } from './AccountantExportModal';
import { GeminiGemImportModal } from './GeminiGemImportModal';
import { Modal } from '../ui/Modal';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  Paperclip,
  Pencil,
  Plus,
  Receipt,
  Search,
  Send,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Trash2,
  Wallet,
} from 'lucide-react';

type FilterTab = 'todas' | 'reportables' | 'no_reportables' | 'pendientes_envio' | 'enviadas';
type DatePreset = 'mes_actual' | 'quincena_1' | 'quincena_2' | 'mes_anterior' | 'ultimos_30' | 'todo' | 'custom';

function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPresetRange(preset: DatePreset): { start: string; end: string; label: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const lastDayOfMonth = new Date(y, m + 1, 0).getDate();
  const monthName = now.toLocaleDateString('es-DO', { month: 'long', year: 'numeric' });

  switch (preset) {
    case 'mes_actual':
      return {
        start: toISO(new Date(y, m, 1)),
        end: toISO(new Date(y, m, lastDayOfMonth)),
        label: monthName,
      };
    case 'quincena_1':
      return {
        start: toISO(new Date(y, m, 1)),
        end: toISO(new Date(y, m, 15)),
        label: `1ra Quincena ${monthName}`,
      };
    case 'quincena_2':
      return {
        start: toISO(new Date(y, m, 16)),
        end: toISO(new Date(y, m, lastDayOfMonth)),
        label: `2da Quincena ${monthName}`,
      };
    case 'mes_anterior': {
      const prevStart = new Date(y, m - 1, 1);
      const prevEnd = new Date(y, m, 0);
      return {
        start: toISO(prevStart),
        end: toISO(prevEnd),
        label: prevStart.toLocaleDateString('es-DO', { month: 'long', year: 'numeric' }),
      };
    }
    case 'ultimos_30': {
      const past = new Date(now);
      past.setDate(past.getDate() - 30);
      return {
        start: toISO(past),
        end: toISO(now),
        label: 'Últimos 30 días',
      };
    }
    case 'todo':
      return {
        start: '',
        end: '',
        label: 'Histórico Completo',
      };
    default:
      return {
        start: toISO(new Date(y, m, 1)),
        end: toISO(new Date(y, m, lastDayOfMonth)),
        label: 'Rango Personalizado',
      };
  }
}

export const ExpenseInvoiceManager: React.FC = () => {
  const {
    facturasGastos,
    proveedores,
    addFacturaGasto,
    updateFacturaGasto,
    deleteFacturaGasto,
    marcarFacturasEnviadasContable,
    cambiarEstadoFacturasLote,
    currentUser,
    showToast,
  } = useApp();

  const isAdmin = currentUser?.rol === 'admin';

  // Rango de fechas
  const initialRange = getPresetRange('mes_actual');
  const [datePreset, setDatePreset] = useState<DatePreset>('mes_actual');
  const [startDate, setStartDate] = useState(initialRange.start);
  const [endDate, setEndDate] = useState(initialRange.end);

  // Filtros y búsqueda
  const [filterTab, setFilterTab] = useState<FilterTab>('todas');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoriaGasto606 | 'todas'>('todas');

  // Selección masiva
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modales
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingFactura, setEditingFactura] = useState<FacturaGasto | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isGemImportOpen, setIsGemImportOpen] = useState(false);
  const [previewFactura, setPreviewFactura] = useState<FacturaGasto | null>(null);

  const handleSelectPreset = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset !== 'custom') {
      const range = getPresetRange(preset);
      setStartDate(range.start);
      setEndDate(range.end);
    }
    setSelectedIds(new Set());
  };

  const periodoLabel = useMemo(() => {
    if (datePreset !== 'custom') {
      return getPresetRange(datePreset).label;
    }
    if (startDate && endDate) return `${formatDate(startDate)} — ${formatDate(endDate)}`;
    if (startDate) return `Desde ${formatDate(startDate)}`;
    if (endDate) return `Hasta ${formatDate(endDate)}`;
    return 'Período Personalizado';
  }, [datePreset, startDate, endDate]);

  // 1. Facturas filtradas por rango de fechas (base para la calculadora interna del período)
  const periodFacturas = useMemo(() => {
    return facturasGastos
      .filter((f) => {
        if (startDate && f.fecha_emision < startDate) return false;
        if (endDate && f.fecha_emision > endDate) return false;
        return true;
      })
      .sort((a, b) => (b.fecha_emision || '').localeCompare(a.fecha_emision || ''));
  }, [facturasGastos, startDate, endDate]);

  // 2. Calculadora Interna del Período (Reportables + No Reportables por separado)
  const periodStats = useMemo(() => {
    let totalGeneral = 0;
    let totalReportableSubtotal = 0;
    let totalReportableItbis = 0;
    let totalReportable = 0;
    let totalNoReportable = 0;
    let countReportables = 0;
    let countNoReportables = 0;
    let countPendientesEnvio = 0;
    let totalPendientesEnvio = 0;
    let countEnviadas = 0;

    for (const f of periodFacturas) {
      const sign = f.tipo_comprobante === 'Nota de Crédito' ? -1 : 1;
      const sub = sign * Number(f.monto_subtotal || 0);
      const itb = sign * Number(f.monto_itbis || 0);
      const tot = sign * Number(f.monto_total || 0);

      totalGeneral += tot;

      if (f.es_reportable_fiscal) {
        countReportables += 1;
        totalReportableSubtotal += sub;
        totalReportableItbis += itb;
        totalReportable += tot;

        if (f.estado_contable === 'Enviado a Contable') {
          countEnviadas += 1;
        } else {
          countPendientesEnvio += 1;
          totalPendientesEnvio += tot;
        }
      } else {
        countNoReportables += 1;
        totalNoReportable += tot;
      }
    }

    return {
      totalGeneral,
      totalReportableSubtotal,
      totalReportableItbis,
      totalReportable,
      totalNoReportable,
      countTotal: periodFacturas.length,
      countReportables,
      countNoReportables,
      countPendientesEnvio,
      totalPendientesEnvio,
      countEnviadas,
    };
  }, [periodFacturas]);

  // 3. Facturas visibles según pestaña, búsqueda y categoría
  const filteredFacturas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodFacturas.filter((f) => {
      if (filterTab === 'reportables' && !f.es_reportable_fiscal) return false;
      if (filterTab === 'no_reportables' && f.es_reportable_fiscal) return false;
      if (
        filterTab === 'pendientes_envio' &&
        (!f.es_reportable_fiscal || f.estado_contable === 'Enviado a Contable')
      ) {
        return false;
      }
      if (filterTab === 'enviadas' && f.estado_contable !== 'Enviado a Contable') return false;

      if (categoryFilter !== 'todas' && f.categoria_gasto !== categoryFilter) return false;

      if (q) {
        const haystack = [
          f.proveedor_nombre,
          f.proveedor_rnc_cedula,
          f.ncf,
          f.tipo_comprobante,
          f.notas_internas,
          f.lote_envio_id,
          f.motivo_no_reportable,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [periodFacturas, filterTab, categoryFilter, searchQuery]);

  // Facturas fiscales de meses anteriores que siguen pendientes de enviar al contable
  const pendingOlderMonths = useMemo(() => {
    if (!startDate) return [];
    return facturasGastos.filter(
      (f) =>
        f.es_reportable_fiscal &&
        f.estado_contable !== 'Enviado a Contable' &&
        Boolean(f.fecha_emision) &&
        f.fecha_emision < startDate
    );
  }, [facturasGastos, startDate]);

  // Handlers de CRUD
  const formatMonthLabel = (isoDate?: string) => {
    if (!isoDate) return '';
    const [y, m] = isoDate.split('-').map(Number);
    if (!y || !m) return isoDate;
    return new Date(y, m - 1, 1).toLocaleDateString('es-DO', {
      month: 'long',
      year: 'numeric',
    });
  };

  const handleSaveFactura = async (
    data: Omit<FacturaGasto, 'id' | 'created_at' | 'updated_at'>,
    editingId?: string
  ) => {
    if (editingId) {
      await updateFacturaGasto(editingId, data);
    } else {
      await addFacturaGasto(data);
    }

    const fueraDeRango =
      (Boolean(startDate) && data.fecha_emision < startDate) ||
      (Boolean(endDate) && data.fecha_emision > endDate);

    if (fueraDeRango) {
      const mesLabel = formatMonthLabel(data.fecha_emision);
      showToast(
        'info',
        `Guardada en ${mesLabel}`,
        `La factura quedó archivada en su mes real (${mesLabel}). Cambia el filtro de período para verla o enviar un lote complementario.`
      );
    }
  };

  const handleOpenNew = () => {
    setEditingFactura(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (f: FacturaGasto) => {
    setEditingFactura(f);
    setIsFormOpen(true);
  };

  const handleDelete = async (f: FacturaGasto) => {
    if (
      window.confirm(
        `¿Seguro que deseas eliminar la factura de "${f.proveedor_nombre}" por ${formatCurrency(
          f.monto_total
        )}?`
      )
    ) {
      await deleteFacturaGasto(f.id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(f.id);
        return next;
      });
    }
  };

  const handleQuickToggleReady = async (f: FacturaGasto) => {
    if (f.estado_contable === 'Enviado a Contable') {
      if (
        !window.confirm(
          'Esta factura ya figura como "Enviado a Contable". ¿Deseas devolverla a "Listo para Contable"?'
        )
      ) {
        return;
      }
      await updateFacturaGasto(f.id, {
        estado_contable: 'Listo para Contable',
        lote_envio_id: null,
        fecha_envio_contable: null,
      });
      return;
    }

    const nextEstado: EstadoContable =
      f.estado_contable === 'Listo para Contable' ? 'Borrador' : 'Listo para Contable';
    await updateFacturaGasto(f.id, { estado_contable: nextEstado });
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (selectedIds.size === filteredFacturas.length && filteredFacturas.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredFacturas.map((f) => f.id)));
    }
  };

  const handleBulkStatus = async (estado: EstadoContable) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    await cambiarEstadoFacturasLote(ids, estado);
    setSelectedIds(new Set());
  };

  const handleDownloadPeriodPdf = () => {
    if (filteredFacturas.length === 0) {
      showToast('info', 'Sin Registros', 'No hay facturas visibles en este filtro para exportar a PDF.');
      return;
    }
    exportFacturasToPDF(filteredFacturas, periodoLabel, periodStats);
    showToast('success', 'PDF Descargado', 'Se generó el resumen contable del período.');
  };

  const getEstadoBadge = (f: FacturaGasto) => {
    if (f.estado_contable === 'Enviado a Contable') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
          <Send className="w-3 h-3" />
          <span>Enviado</span>
        </span>
      );
    }
    if (f.estado_contable === 'Listo para Contable') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3 h-3" />
          <span>Listo p/ Contable</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-trigo-100 text-chocolate-700 border border-trigo-300">
        <Clock className="w-3 h-3" />
        <span>Borrador</span>
      </span>
    );
  };

  const reportablePct =
    periodStats.totalGeneral > 0
      ? Math.min(100, Math.max(0, (periodStats.totalReportable / periodStats.totalGeneral) * 100))
      : 0;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* ENCABEZADO DEL MÓDULO */}
      <div className="relative overflow-hidden bg-gradient-to-r from-chocolate-800 via-chocolate-700 to-chocolate-900 rounded-3xl p-6 sm:p-7 text-white shadow-warm-lg">
        <div className="absolute top-0 right-0 -mr-16 -mt-16 w-64 h-64 bg-frambuesa-500/20 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-200 text-xs font-bold border border-emerald-400/30">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Control Fiscal DGII (Formato 606) & Egresos</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold font-serif tracking-tight text-crema">
              Facturas de Compra y Gastos
            </h1>
            <p className="text-xs sm:text-sm text-trigo-200 max-w-2xl">
              Registra tus compras en segundos, separa gastos <strong>Reportables Fiscales</strong> de egresos internos y genera el lote CSV/Excel listo para tu contable.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenNew}
              className="flex items-center gap-2 px-5 py-3 rounded-2xl bg-frambuesa-500 hover:bg-frambuesa-600 text-white font-bold text-sm shadow-frambuesa-glow transition-all transform hover:scale-[1.02] active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar / Escanear IA</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsGemImportOpen(true)}
                title="Solo Admin: importar 1 o varias facturas desde tu Gem de Gemini"
                className="flex items-center gap-2 px-4 py-3 rounded-2xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 border border-amber-300/40 font-bold text-xs backdrop-blur-sm transition-all"
              >
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>Importar con Gemini</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsExportModalOpen(true)}
              className="flex items-center gap-2 px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md transition-all"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Exportar Lote para Contable</span>
              {periodStats.countPendientesEnvio > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-white text-emerald-800 text-xs font-extrabold">
                  {periodStats.countPendientesEnvio}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadPeriodPdf}
              title="Descargar resumen PDF de la vista actual"
              className="flex items-center gap-1.5 px-4 py-3 rounded-2xl bg-white/10 hover:bg-white/20 text-crema border border-trigo-400/40 font-bold text-xs backdrop-blur-sm transition-all"
            >
              <FileText className="w-4 h-4 text-trigo-300" />
              <span>PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* ALERTA DE FACTURAS FISCALES ATRASADAS PENDIENTES DE ENVÍO (LOTES COMPLEMENTARIOS) */}
      {pendingOlderMonths.length > 0 && (
        <div className="rounded-2xl p-4 bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                Tienes {pendingOlderMonths.length} factura{pendingOlderMonths.length === 1 ? '' : 's'} fiscal{pendingOlderMonths.length === 1 ? '' : 'es'} de meses anteriores sin enviar al contable
              </p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Si ya enviaste ese mes, al exportar nuevamente el sistema excluirá las ya enviadas y generará un lote complementario solo con estas pendientes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              handleSelectPreset('todo');
              setFilterTab('pendientes_envio');
            }}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 shadow-xs transition-all"
          >
            Ver {pendingOlderMonths.length} pendiente{pendingOlderMonths.length === 1 ? '' : 's'}
          </button>
        </div>
      )}

      {/* CALCULADORA INTERNA DEL PERÍODO (KPIs DUALES) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Total de Gastos del Período (Reportables + No Reportables) */}
        <div className="bg-white rounded-3xl p-5 border border-trigo-200 shadow-warm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-chocolate-500 uppercase tracking-wider">
              Total Gastos del Período
            </span>
            <div className="p-2.5 bg-crema rounded-2xl text-chocolate-700">
              <Wallet className="w-5 h-5" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-chocolate-900 mt-2.5">
            {formatCurrency(periodStats.totalGeneral)}
          </p>
          <div className="mt-2.5 space-y-1.5">
            <div className="w-full h-2 bg-amber-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all"
                style={{ width: `${reportablePct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-chocolate-600">
              <span>{periodStats.countTotal} facturas en período</span>
              <span className="font-bold text-emerald-700">{reportablePct.toFixed(0)}% fiscal</span>
            </div>
          </div>
        </div>

        {/* KPI 2: Total Reportable Fiscal (Subtotal + ITBIS acumulado) */}
        <div className="bg-gradient-to-br from-emerald-50/90 to-white rounded-3xl p-5 border-2 border-emerald-200 shadow-warm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">
              Total Reportable Fiscal
            </span>
            <div className="p-2.5 bg-emerald-100 rounded-2xl text-emerald-700">
              <ShieldCheck className="w-5 h-5" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-emerald-900 mt-2.5">
            {formatCurrency(periodStats.totalReportable)}
          </p>
          <div className="mt-2 pt-2 border-t border-emerald-200/70 grid grid-cols-2 gap-2 text-[11px]">
            <div>
              <span className="text-chocolate-500 block">Subtotal Base</span>
              <span className="font-bold text-chocolate-900">
                {formatCurrency(periodStats.totalReportableSubtotal)}
              </span>
            </div>
            <div className="text-right">
              <span className="text-frambuesa-600 font-semibold block">ITBIS Acumulado</span>
              <span className="font-extrabold text-frambuesa-700">
                {formatCurrency(periodStats.totalReportableItbis)}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 3: No Reportables (Control Interno) */}
        <div className="bg-white rounded-3xl p-5 border border-trigo-200 shadow-warm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-chocolate-500 uppercase tracking-wider">
              No Reportables (Internos)
            </span>
            <div className="p-2.5 bg-amber-50 rounded-2xl text-amber-600">
              <ShieldOff className="w-5 h-5" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-chocolate-800 mt-2.5">
            {formatCurrency(periodStats.totalNoReportable)}
          </p>
          <p className="mt-2 text-xs text-chocolate-500">
            <strong>{periodStats.countNoReportables}</strong> egreso(s) excluidos del reporte al contable.
          </p>
        </div>

        {/* KPI 4: Pendientes de Envío al Contable */}
        <div
          onClick={() => setFilterTab('pendientes_envio')}
          className="bg-white rounded-3xl p-5 border border-trigo-200 shadow-warm hover:border-frambuesa-300 transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-chocolate-500 uppercase tracking-wider">
              Pendientes de Envío
            </span>
            <div
              className={`p-2.5 rounded-2xl ${
                periodStats.countPendientesEnvio > 0
                  ? 'bg-frambuesa-50 text-frambuesa-600'
                  : 'bg-emerald-50 text-emerald-600'
              }`}
            >
              <Send className="w-5 h-5" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-chocolate-900 mt-2.5">
            {periodStats.countPendientesEnvio}{' '}
            <span className="text-sm font-bold text-chocolate-500">facturas</span>
          </p>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className="font-bold text-frambuesa-600">
              {formatCurrency(periodStats.totalPendientesEnvio)}
            </span>
            <span className="text-indigo-600 font-semibold">
              {periodStats.countEnviadas} ya enviadas
            </span>
          </div>
        </div>
      </div>

      {/* BARRA DE PERÍODO, PESTAÑAS Y FILTROS */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-trigo-200 shadow-warm space-y-4">
        {/* Fila 1: Selector de Período / Fechas */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3.5 border-b border-trigo-100">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-extrabold text-chocolate-700 uppercase tracking-wider flex items-center gap-1.5 mr-1">
              <Calendar className="w-4 h-4 text-frambuesa-600" />
              <span>Período:</span>
            </span>
            {(
              [
                { id: 'mes_actual', label: 'Mes Actual' },
                { id: 'quincena_1', label: '1ra Quincena' },
                { id: 'quincena_2', label: '2da Quincena' },
                { id: 'mes_anterior', label: 'Mes Anterior' },
                { id: 'ultimos_30', label: 'Últ. 30 días' },
                { id: 'todo', label: 'Todo' },
              ] as { id: DatePreset; label: string }[]
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPreset(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  datePreset === p.id
                    ? 'bg-chocolate-800 text-white shadow-xs'
                    : 'bg-crema text-chocolate-700 hover:bg-trigo-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setDatePreset('custom');
                setStartDate(e.target.value);
              }}
              className="px-3 py-1.5 rounded-xl border border-trigo-300 text-xs font-semibold text-chocolate-800 bg-canvas"
              aria-label="Fecha desde"
            />
            <span className="text-xs text-chocolate-400 font-bold">a</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setDatePreset('custom');
                setEndDate(e.target.value);
              }}
              className="px-3 py-1.5 rounded-xl border border-trigo-300 text-xs font-semibold text-chocolate-800 bg-canvas"
              aria-label="Fecha hasta"
            />
          </div>
        </div>

        {/* Fila 2: Pestañas Rápidas de Clasificación Fiscal */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              {
                id: 'todas',
                label: 'Todas',
                count: periodStats.countTotal,
                activeClass: 'bg-chocolate-800 text-white',
              },
              {
                id: 'reportables',
                label: 'Solo Reportables Fiscales',
                count: periodStats.countReportables,
                activeClass: 'bg-emerald-600 text-white',
              },
              {
                id: 'no_reportables',
                label: 'No Reportables',
                count: periodStats.countNoReportables,
                activeClass: 'bg-amber-600 text-white',
              },
              {
                id: 'pendientes_envio',
                label: 'Pendientes de Envío',
                count: periodStats.countPendientesEnvio,
                activeClass: 'bg-frambuesa-600 text-white',
              },
              {
                id: 'enviadas',
                label: 'Enviadas al Contable',
                count: periodStats.countEnviadas,
                activeClass: 'bg-indigo-600 text-white',
              },
            ] as { id: FilterTab; label: string; count: number; activeClass: string }[]
          ).map((tab) => {
            const active = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilterTab(tab.id);
                  setSelectedIds(new Set());
                }}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-bold transition-all ${
                  active
                    ? `${tab.activeClass} shadow-sm`
                    : 'bg-canvas border border-trigo-200 text-chocolate-700 hover:bg-crema'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                    active ? 'bg-white/25 text-white' : 'bg-trigo-100 text-chocolate-700'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Fila 3: Buscador y Filtro por Categoría 606 */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-chocolate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por proveedor, RNC, NCF, notas o lote..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-trigo-300 bg-canvas text-sm text-chocolate-900 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            />
          </div>

          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-chocolate-500 shrink-0" />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as CategoriaGasto606 | 'todas')}
              className="px-3.5 py-2.5 rounded-xl border border-trigo-300 bg-canvas text-xs font-semibold text-chocolate-800 focus:outline-none focus:ring-2 focus:ring-frambuesa-400"
            >
              <option value="todas">Todas las categorías (606)</option>
              {CATEGORIAS_GASTO_606.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Barra de acciones masivas cuando hay filas seleccionadas */}
        {selectedIds.size > 0 && (
          <div className="bg-chocolate-900 text-crema rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-bold">
              {selectedIds.size} factura(s) seleccionada(s)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleBulkStatus('Listo para Contable')}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                Marcar "Listo para Contable"
              </button>
              <button
                type="button"
                onClick={() => handleBulkStatus('Borrador')}
                className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold"
              >
                Pasar a "Borrador"
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="px-3 py-1.5 rounded-xl text-trigo-300 hover:text-white text-xs font-semibold"
              >
                Limpiar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* LISTA / TABLA DE FACTURAS */}
      {filteredFacturas.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-trigo-200 shadow-warm text-center space-y-3">
          <div className="w-16 h-16 rounded-3xl bg-crema text-chocolate-600 mx-auto flex items-center justify-center">
            <Receipt className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-chocolate-900">
            No hay facturas en esta vista ({periodoLabel})
          </h3>
          <p className="text-xs text-chocolate-600 max-w-md mx-auto">
            Registra tu primera factura de compra o gasto para comenzar a controlar tus egresos y generar reportes fiscales para el contable.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={handleOpenNew}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-frambuesa-600 hover:bg-frambuesa-700 text-white text-sm font-bold shadow-warm"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar Primera Factura</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-trigo-200 shadow-warm overflow-hidden">
          {/* Tabla Desktop */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-crema/90 border-b border-trigo-200 text-[11px] font-extrabold text-chocolate-700 uppercase tracking-wider">
                  <th className="py-3.5 px-4 w-10">
                    <button
                      type="button"
                      onClick={toggleSelectAllVisible}
                      className="text-chocolate-600 hover:text-chocolate-900"
                      title="Seleccionar todo"
                    >
                      {selectedIds.size === filteredFacturas.length && filteredFacturas.length > 0 ? (
                        <CheckSquare className="w-4 h-4 text-frambuesa-600" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  </th>
                  <th className="py-3.5 px-3">Fecha</th>
                  <th className="py-3.5 px-3">Proveedor & RNC</th>
                  <th className="py-3.5 px-3">Comprobante / NCF</th>
                  <th className="py-3.5 px-3">Clasificación Fiscal</th>
                  <th className="py-3.5 px-3 text-right">Subtotal</th>
                  <th className="py-3.5 px-3 text-right">ITBIS</th>
                  <th className="py-3.5 px-3 text-right">Total</th>
                  <th className="py-3.5 px-3">Estado</th>
                  <th className="py-3.5 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-trigo-100 text-xs">
                {filteredFacturas.map((f) => {
                  const warnings = getFiscalWarnings(f, facturasGastos);
                  const isSelected = selectedIds.has(f.id);
                  const isNotaCredito = f.tipo_comprobante === 'Nota de Crédito';

                  return (
                    <tr
                      key={f.id}
                      className={`hover:bg-crema/40 transition-colors ${
                        isSelected ? 'bg-frambuesa-50/40' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <button
                          type="button"
                          onClick={() => toggleSelectRow(f.id)}
                          className="text-chocolate-500 hover:text-frambuesa-600"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-frambuesa-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span className="font-bold text-chocolate-900 block">
                          {formatDate(f.fecha_emision)}
                        </span>
                        <span className="text-[10px] text-chocolate-500">{f.forma_pago}</span>
                      </td>

                      <td className="py-3.5 px-3 max-w-[220px]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-chocolate-900 truncate">
                            {f.proveedor_nombre}
                          </span>
                          {warnings.length > 0 && (
                            <span title={warnings.join(' • ')}>
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-chocolate-500 block">
                          {f.proveedor_rnc_cedula
                            ? formatRncCedula(f.proveedor_rnc_cedula)
                            : 'Sin RNC / Cédula'}
                        </span>
                        {f.notas_internas && (
                          <span className="text-[10px] text-chocolate-400 truncate block max-w-[200px]">
                            {f.notas_internas}
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span className="font-semibold text-chocolate-800 block">
                          {f.tipo_comprobante}
                        </span>
                        <span className="text-[11px] font-mono text-chocolate-600">
                          {normalizeNcf(f.ncf) || '—'}
                        </span>
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {f.es_reportable_fiscal ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Reportable Fiscal</span>
                          </span>
                        ) : (
                          <div>
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100/80 text-amber-900 border border-amber-200">
                              <ShieldOff className="w-3.5 h-3.5" />
                              <span>No Reportable</span>
                            </span>
                            {f.motivo_no_reportable && (
                              <span className="block text-[10px] text-chocolate-500 mt-0.5 pl-1">
                                {f.motivo_no_reportable}
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-3 text-right font-medium text-chocolate-700 whitespace-nowrap">
                        {isNotaCredito ? '-' : ''}
                        {formatCurrency(f.monto_subtotal)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-semibold text-frambuesa-700 whitespace-nowrap">
                        {isNotaCredito ? '-' : ''}
                        {formatCurrency(f.monto_itbis)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-extrabold text-chocolate-900 whitespace-nowrap">
                        {isNotaCredito ? '-' : ''}
                        {formatCurrency(f.monto_total)}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleQuickToggleReady(f)}
                          title="Clic para cambiar estado contable"
                          className="text-left"
                        >
                          {getEstadoBadge(f)}
                          {f.lote_envio_id && (
                            <span className="block text-[10px] font-mono text-indigo-600 mt-0.5">
                              {f.lote_envio_id}
                            </span>
                          )}
                        </button>
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {f.comprobante_url && (
                            <button
                              type="button"
                              onClick={() => setPreviewFactura(f)}
                              title="Ver foto / PDF de soporte"
                              className="p-2 rounded-xl text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-colors"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(f)}
                            title="Editar factura"
                            className="p-2 rounded-xl text-chocolate-600 hover:bg-crema transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(f)}
                            title="Eliminar factura"
                            className="p-2 rounded-xl text-red-500 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Tarjetas Responsive (Móvil y Tablet) */}
          <div className="lg:hidden divide-y divide-trigo-100">
            {filteredFacturas.map((f) => {
              const warnings = getFiscalWarnings(f, facturasGastos);
              return (
                <div key={f.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h4 className="text-sm font-extrabold text-chocolate-900 truncate">
                          {f.proveedor_nombre}
                        </h4>
                        {warnings.length > 0 && (
                          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-chocolate-500">
                        {formatDate(f.fecha_emision)} • {f.tipo_comprobante}
                        {f.ncf ? ` • ${normalizeNcf(f.ncf)}` : ''}
                      </p>
                      {f.proveedor_rnc_cedula && (
                        <p className="text-[11px] font-mono text-chocolate-500">
                          RNC/Céd: {formatRncCedula(f.proveedor_rnc_cedula)}
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-base font-extrabold text-chocolate-900">
                        {formatCurrency(f.monto_total)}
                      </p>
                      <p className="text-[10px] text-frambuesa-600 font-bold">
                        ITBIS: {formatCurrency(f.monto_itbis)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {f.es_reportable_fiscal ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">
                          <ShieldCheck className="w-3 h-3" />
                          Reportable Fiscal
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">
                          <ShieldOff className="w-3 h-3" />
                          No Reportable{f.motivo_no_reportable ? ` (${f.motivo_no_reportable})` : ''}
                        </span>
                      )}
                      {getEstadoBadge(f)}
                    </div>

                    <div className="flex items-center gap-1">
                      {f.comprobante_url && (
                        <button
                          type="button"
                          onClick={() => setPreviewFactura(f)}
                          className="p-2 rounded-xl bg-emerald-50 text-emerald-700"
                          title="Ver comprobante"
                        >
                          <Paperclip className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(f)}
                        className="p-2 rounded-xl bg-crema text-chocolate-700"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(f)}
                        className="p-2 rounded-xl bg-red-50 text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {warnings.length > 0 && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">
                      {warnings[0]}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MODAL FORMULARIO DE REGISTRO / EDICIÓN */}
      <ExpenseFormModal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingFactura(null);
        }}
        editingFactura={editingFactura}
        proveedores={proveedores}
        existingFacturas={facturasGastos}
        onSave={handleSaveFactura}
      />

      {/* MODAL EXPORTACIÓN DE LOTE PARA CONTABLE */}
      <AccountantExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        periodFacturas={periodFacturas}
        periodoLabel={periodoLabel}
        onConfirmMarkSent={marcarFacturasEnviadasContable}
      />

      {/* MODAL DE IMPORTACIÓN POR LOTE DESDE GEMINI (SOLO ADMIN) */}
      {isAdmin && (
        <GeminiGemImportModal
          isOpen={isGemImportOpen}
          onClose={() => setIsGemImportOpen(false)}
          proveedores={proveedores}
          existingFacturas={facturasGastos}
          onImportFacturas={async (lote) => {
            for (const factura of lote) {
              await addFacturaGasto(factura);
            }
            showToast(
              'success',
              'Importación Completada',
              `Se registraron ${lote.length} factura${lote.length === 1 ? '' : 's'} desde Gemini.`
            );
          }}
        />
      )}

      {/* MODAL VISOR DE COMPROBANTE ADJUNTO (FOTO / PDF) */}
      <Modal
        isOpen={Boolean(previewFactura)}
        onClose={() => setPreviewFactura(null)}
        title={previewFactura ? `Soporte: ${previewFactura.proveedor_nombre}` : 'Comprobante'}
        subtitle={
          previewFactura
            ? `${formatDate(previewFactura.fecha_emision)} • ${formatCurrency(previewFactura.monto_total)}${
                previewFactura.ncf ? ` • NCF: ${normalizeNcf(previewFactura.ncf)}` : ''
              }`
            : undefined
        }
        maxWidth="3xl"
      >
        {previewFactura?.comprobante_url && (
          <div className="space-y-4">
            {previewFactura.comprobante_mime === 'application/pdf' ||
            previewFactura.comprobante_nombre?.toLowerCase().endsWith('.pdf') ||
            previewFactura.comprobante_url.startsWith('data:application/pdf') ? (
              <iframe
                src={previewFactura.comprobante_url}
                title="Vista previa PDF"
                className="w-full h-[65vh] rounded-2xl border border-trigo-200 bg-white"
              />
            ) : (
              <div className="bg-canvas rounded-2xl border border-trigo-200 p-2 flex items-center justify-center max-h-[68vh] overflow-auto">
                <img
                  src={previewFactura.comprobante_url}
                  alt="Foto de factura"
                  className="max-w-full max-h-[64vh] object-contain rounded-xl shadow-sm"
                />
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-trigo-200">
              <span className="text-xs text-chocolate-500 truncate">
                {previewFactura.comprobante_nombre || 'Comprobante adjunto'}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={previewFactura.comprobante_url}
                  download={previewFactura.comprobante_nombre || 'comprobante'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-crema hover:bg-trigo-200 text-chocolate-800 text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Descargar</span>
                </a>
                <a
                  href={previewFactura.comprobante_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-chocolate-800 hover:bg-chocolate-900 text-white text-xs font-bold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir en pestaña</span>
                </a>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
