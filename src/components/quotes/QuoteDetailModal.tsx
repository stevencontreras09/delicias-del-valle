import React, { useState, useMemo } from 'react';
import { Cotizacion, TipoEntrega, TipoDespacho, MetodoPago } from '../../types';
import { useApp } from '../../context/AppContext';
import { Modal } from '../ui/Modal';
import { formatCurrency, formatDate, formatDisplayTamano } from '../../utils/formatters';
import {
  FileText,
  MessageCircle,
  CheckCircle2,
  Calendar,
  Phone,
  User,
  ShoppingBag,
  Sparkles,
  Truck,
  Store,
  MapPin,
  Edit3,
  Check,
  Save,
  X,
  CreditCard,
  DollarSign,
  Map,
  ExternalLink,
  Clock,
  TrendingUp,
  Copy,
  Boxes,
} from 'lucide-react';
import { Badge } from '../ui/Badge';
import { generarPdfCotizacion } from '../../utils/pdfGenerator';
import { generarMensajeCotizacionWhatsApp } from '../../utils/whatsappShare';
import { LocationGoogleMapsModal } from './LocationGoogleMapsModal';
import { DistanceDeliveryEstimatorCard } from '../delivery/DistanceDeliveryEstimatorCard';
import { QuotePaymentTerms } from './QuotePaymentTerms';
import { QuoteMaterialsBreakdown } from '../inventory/QuoteMaterialsBreakdown';
import {
  calcularTarifaDeliveryEscalonada,
  calcularTarifaPorDistancia,
} from '../../utils/deliveryHelper';
import { extractCoordsFromPedido } from '../../utils/routeOptimizer';

interface QuoteDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  cotizacion: Cotizacion | null;
  onConvertToOrder: (
    cotizacionId: number,
    anticipo: number,
    fechaEntrega: string,
    horaEntrega: string,
    tipoEntrega: TipoEntrega,
    direccion?: string,
    despachoData?: {
      tipo_despacho?: TipoDespacho;
      zona_delivery_id?: number | null;
      costo_delivery?: number;
      punto_referencia?: string;
      repartidor_nombre?: string;
      repartidor_telefono?: string;
      cobro_delivery_al_recibir?: boolean;
      maps_url?: string;
    }
  ) => void;
  onEdit?: (cotizacion: Cotizacion) => void;
}

export const QuoteDetailModal: React.FC<QuoteDetailModalProps> = ({
  isOpen,
  onClose,
  cotizacion,
  onConvertToOrder,
  onEdit,
}) => {
  const { zonasDelivery, usuarios, updateCotizacion, showToast } = useApp();
  const deliveryUsers = (usuarios || []).filter((u) => u.rol === 'delivery' && u.activo);
  const [showConvertDialog, setShowConvertDialog] = useState(false);
  const [anticipoMonto, setAnticipoMonto] = useState<number | ''>('');
  const [fechaEntrega, setFechaEntrega] = useState('');
  const [horaEntrega, setHoraEntrega] = useState('14:00');
  const [tipoEntrega, setTipoEntrega] = useState<TipoEntrega>('recogida_local');
  const [tipoDespacho, setTipoDespacho] = useState<TipoDespacho>('retiro');
  const [zonaDeliveryId, setZonaDeliveryId] = useState<number | ''>('');
  const [convertCostoDelivery, setConvertCostoDelivery] = useState<number>(0);
  const [convertMapsUrl, setConvertMapsUrl] = useState('');
  const [direccion, setDireccion] = useState('');
  const [puntoReferencia, setPuntoReferencia] = useState('');
  const [repartidorNombre, setRepartidorNombre] = useState('');
  const [repartidorTelefono, setRepartidorTelefono] = useState('');
  const [cobroDeliveryAlRecibir, setCobroDeliveryAlRecibir] = useState(false);

  // Estados para Edición y Confirmación Directa de Dirección / Despacho / Pagos
  const [isEditingDespacho, setIsEditingDespacho] = useState(false);
  const [editTipoDespacho, setEditTipoDespacho] = useState<TipoDespacho>('retiro');
  const [editZonaId, setEditZonaId] = useState<number | ''>('');
  const [editCostoDelivery, setEditCostoDelivery] = useState<number>(0);
  const [editDireccion, setEditDireccion] = useState('');
  const [editPuntoRef, setEditPuntoRef] = useState('');
  const [editRepartidor, setEditRepartidor] = useState('');
  const [editRepartidorTel, setEditRepartidorTel] = useState('');
  const [editMetodoPago, setEditMetodoPago] = useState<MetodoPago>('transferencia');
  const [editPagoDelivery, setEditPagoDelivery] = useState<'completo' | 'efectivo_aparte'>('completo');
  const [editCobroContraEntrega, setEditCobroContraEntrega] = useState<boolean>(false);
  const [editMapsUrl, setEditMapsUrl] = useState('');
  const [isMapPreviewOpen, setIsMapPreviewOpen] = useState(false);
  const [mapModalSource, setMapModalSource] = useState<'view' | 'edit' | 'convert'>('view');
  const [isSavingDespacho, setIsSavingDespacho] = useState(false);

  if (!cotizacion) return null;

  // Análisis ejecutivo de costos y rentabilidad de la cotización
  const metricasRentabilidad = useMemo(() => {
    let costoMateriaPrimaTotal = 0;
    let costoProduccionTotal = 0;

    cotizacion.items.forEach((item) => {
      const cant = Math.max(1, item.cantidad || 1);
      const mp = item.costo_materia_prima ?? (item.es_extra ? item.precio_unitario * 0.4 : item.precio_unitario * 0.35);
      const ctp = item.costo_total_unitario ?? (mp * 1.5);

      costoMateriaPrimaTotal += mp * cant;
      costoProduccionTotal += ctp * cant;
    });

    const totalVenta = Math.max(0, cotizacion.subtotal - (cotizacion.descuento || 0));
    const gananciaNeta = Math.max(0, totalVenta - costoProduccionTotal);
    const margenRentabilidadPct = totalVenta > 0 ? Math.round((gananciaNeta / totalVenta) * 100) : 0;

    return {
      costoMateriaPrimaTotal,
      costoProduccionTotal,
      gananciaNeta,
      margenRentabilidadPct,
    };
  }, [cotizacion]);

  const handleStartEditDespacho = () => {
    setEditTipoDespacho(cotizacion.tipo_despacho || (Number(cotizacion.costo_delivery || cotizacion.costo_envio || 0) > 0 ? 'delivery' : 'retiro'));
    setEditZonaId(cotizacion.zona_delivery_id || '');
    setEditCostoDelivery(Number(cotizacion.costo_delivery ?? cotizacion.costo_envio ?? 0) || 0);
    setEditDireccion(cotizacion.direccion_entrega || '');
    setEditPuntoRef(cotizacion.punto_referencia || '');
    setEditRepartidor(cotizacion.repartidor_nombre || '');
    setEditRepartidorTel(cotizacion.repartidor_telefono || '');
    setEditMetodoPago(cotizacion.metodo_pago || 'transferencia');
    setEditPagoDelivery(cotizacion.pago_delivery || (cotizacion.cobro_delivery_al_recibir ? 'efectivo_aparte' : 'completo'));
    setEditCobroContraEntrega(Boolean(cotizacion.cobro_contra_entrega));
    setEditMapsUrl(cotizacion.maps_url || '');
    setIsEditingDespacho(true);
  };

  const handleSaveDespacho = async (marcarConfirmada: boolean) => {
    setIsSavingDespacho(true);
    let flete = editTipoDespacho === 'delivery' ? (Number(editCostoDelivery) || 0) : 0;
    if (editTipoDespacho === 'delivery' && flete === 0 && editZonaId) {
      const z = zonasDelivery.find(item => item.id === Number(editZonaId));
      if (z) {
        const calculo = calcularTarifaDeliveryEscalonada(z.tarifa, cotizacion.subtotal);
        flete = calculo.tarifaTotalSugerida;
      }
    }

    const nuevoTotal = Math.max(0, cotizacion.subtotal - cotizacion.descuento + (editTipoDespacho === 'delivery' ? flete : 0));

    const ok = await updateCotizacion(cotizacion.id, {
      tipo_despacho: editTipoDespacho,
      zona_delivery_id: editTipoDespacho === 'delivery' && editZonaId ? Number(editZonaId) : null,
      costo_delivery: editTipoDespacho === 'delivery' ? flete : 0,
      costo_envio: editTipoDespacho === 'delivery' ? flete : 0,
      total: nuevoTotal,
      direccion_entrega: editTipoDespacho === 'delivery' ? editDireccion.trim() : undefined,
      punto_referencia: editTipoDespacho === 'delivery' ? editPuntoRef.trim() : undefined,
      repartidor_nombre: editRepartidor.trim() || undefined,
      repartidor_telefono: editRepartidorTel.trim() || undefined,
      metodo_pago: editMetodoPago,
      pago_delivery: editTipoDespacho === 'delivery' ? editPagoDelivery : undefined,
      cobro_delivery_al_recibir: editTipoDespacho === 'delivery' && editPagoDelivery === 'efectivo_aparte',
      cobro_contra_entrega: editCobroContraEntrega,
      maps_url: editTipoDespacho === 'delivery' ? (editMapsUrl.trim() || undefined) : undefined,
      direccion_confirmada: marcarConfirmada ? true : cotizacion.direccion_confirmada,
    });

    setIsSavingDespacho(false);
    if (ok) {
      setIsEditingDespacho(false);
      showToast?.('success', 'Logística Actualizada', marcarConfirmada ? 'Dirección confirmada y guardada correctamente.' : 'Datos de entrega actualizados.');
    }
  };

  const handleApplyLocationFromMap = async (data: {
    direccion: string;
    punto_referencia: string;
    mapsUrl?: string;
    distanceKm?: number;
    estimatedDeliveryPrice?: number;
  }) => {
    if (mapModalSource === 'convert') {
      setDireccion(data.direccion);
      setPuntoReferencia(data.punto_referencia);
      if (data.mapsUrl) setConvertMapsUrl(data.mapsUrl);
      if (
        typeof data.estimatedDeliveryPrice === 'number' &&
        data.estimatedDeliveryPrice > 0 &&
        convertCostoDelivery === 0
      ) {
        setConvertCostoDelivery(data.estimatedDeliveryPrice);
      }
      showToast?.('info', 'Ubicación Aplicada al Pedido', 'La ubicación GPS y distancia quedaron listas para confirmar el pedido.');
    } else if (mapModalSource === 'edit' || isEditingDespacho) {
      setEditDireccion(data.direccion);
      setEditPuntoRef(data.punto_referencia);
      if (data.mapsUrl) setEditMapsUrl(data.mapsUrl);
      if (
        typeof data.estimatedDeliveryPrice === 'number' &&
        data.estimatedDeliveryPrice > 0 &&
        editCostoDelivery === 0
      ) {
        setEditCostoDelivery(data.estimatedDeliveryPrice);
      }
      showToast?.('info', 'Ubicación Ajustada', 'Los datos se sincronizaron en el formulario con Google Maps.');
    } else {
      const ok = await updateCotizacion(cotizacion.id, {
        direccion_entrega: data.direccion,
        punto_referencia: data.punto_referencia,
        maps_url: data.mapsUrl || cotizacion.maps_url,
        direccion_confirmada: true,
      });
      if (ok) {
        showToast?.('success', 'Ubicación Confirmada', 'La dirección se validó con Google Maps y quedó guardada en la cotización.');
      }
    }
  };

  const handleOpenConvert = () => {
    const isDelivery =
      cotizacion.tipo_despacho === 'delivery' ||
      Number(cotizacion.costo_delivery || cotizacion.costo_envio || 0) > 0 ||
      Boolean(cotizacion.maps_url && cotizacion.maps_url.trim()) ||
      Boolean(cotizacion.direccion_entrega && cotizacion.direccion_entrega.trim().length > 3);

    const existingMapsUrl = cotizacion.maps_url || '';
    const existingDir = cotizacion.direccion_entrega || '';
    let initialFlete = isDelivery ? (Number(cotizacion.costo_delivery ?? cotizacion.costo_envio ?? 0) || 0) : 0;

    // Si es delivery, tiene ubicación GPS y no tenía flete asignado aún, sugerir automáticamente por distancia
    if (isDelivery && initialFlete === 0) {
      const coords = extractCoordsFromPedido({
        maps_url: existingMapsUrl,
        direccion_entrega: existingDir,
      } as any);
      if (coords) {
        const distEst = calcularTarifaPorDistancia({
          clientCoords: coords,
          direccionEntrega: existingDir,
          subtotalPedido: Number(cotizacion.subtotal || 0),
        });
        initialFlete = distEst.precioRecomendado;
      }
    }

    const totalInicial = Math.max(
      0,
      Number(cotizacion.subtotal || 0) - Number(cotizacion.descuento || 0) + (isDelivery ? initialFlete : 0)
    );
    const defaultAnticipo = cotizacion.cobro_contra_entrega ? 0 : Math.round((totalInicial * 0.5) * 100) / 100;

    setAnticipoMonto(defaultAnticipo);
    setFechaEntrega(cotizacion.fecha_evento || new Date().toISOString().split('T')[0]);
    setHoraEntrega('14:00');
    setTipoEntrega(isDelivery ? 'domicilio' : 'recogida_local');
    setTipoDespacho(isDelivery ? 'delivery' : 'retiro');
    setZonaDeliveryId(cotizacion.zona_delivery_id || '');
    setConvertCostoDelivery(initialFlete);
    setConvertMapsUrl(existingMapsUrl);
    setDireccion(existingDir);
    setPuntoReferencia(cotizacion.punto_referencia || '');
    setRepartidorNombre(cotizacion.repartidor_nombre || '');
    setRepartidorTelefono(cotizacion.repartidor_telefono || '');
    setCobroDeliveryAlRecibir(cotizacion.pago_delivery === 'efectivo_aparte' || Boolean(cotizacion.cobro_delivery_al_recibir));
    setShowConvertDialog(true);
  };

  // Total dinámico de la conversión según el flete actual
  const totalConvertido = useMemo(() => {
    const flete = tipoDespacho === 'delivery' ? (Number(convertCostoDelivery) || 0) : 0;
    return Math.max(0, Number(cotizacion.subtotal || 0) - Number(cotizacion.descuento || 0) + flete);
  }, [cotizacion.subtotal, cotizacion.descuento, tipoDespacho, convertCostoDelivery]);

  const handleConfirmOrder = () => {
    const anticipo = typeof anticipoMonto === 'number' ? anticipoMonto : 0;
    if (tipoDespacho === 'delivery') {
      if (!direccion.trim() && !convertMapsUrl.trim()) {
        alert('Para entrega a domicilio, la Dirección de Entrega o Ubicación en Mapa es obligatoria.');
        return;
      }
      if (!puntoReferencia.trim() && !convertMapsUrl.trim()) {
        alert('Para entrega a domicilio, indica un Punto de Referencia o fija el pin en el mapa.');
        return;
      }
    }
    const finalDir =
      direccion.trim() || (convertMapsUrl.trim() ? 'Ubicación GPS fijada en mapa' : '');

    onConvertToOrder(
      cotizacion.id,
      anticipo,
      fechaEntrega,
      horaEntrega,
      tipoDespacho === 'delivery' ? 'domicilio' : 'recogida_local',
      finalDir,
      {
        tipo_despacho: tipoDespacho,
        zona_delivery_id: tipoDespacho === 'delivery' && zonaDeliveryId ? Number(zonaDeliveryId) : null,
        costo_delivery: tipoDespacho === 'delivery' ? (Number(convertCostoDelivery) || 0) : 0,
        punto_referencia: tipoDespacho === 'delivery' ? puntoReferencia.trim() : undefined,
        repartidor_nombre: repartidorNombre.trim() || undefined,
        repartidor_telefono: repartidorTelefono.trim() || undefined,
        cobro_delivery_al_recibir: tipoDespacho === 'delivery' ? cobroDeliveryAlRecibir : false,
        maps_url: tipoDespacho === 'delivery' ? (convertMapsUrl.trim() || undefined) : undefined,
      }
    );
    setShowConvertDialog(false);
    onClose();
  };

  const [incluirPoliticasWa, setIncluirPoliticasWa] = useState(true);
  const [copiedMessage, setCopiedMessage] = useState(false);
  const [isMaterialsOpen, setIsMaterialsOpen] = useState(false);

  const { mensaje: waMensaje, url: waUrl } = useMemo(
    () => generarMensajeCotizacionWhatsApp(cotizacion, { incluirPoliticas: incluirPoliticasWa }),
    [cotizacion, incluirPoliticasWa]
  );

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(waMensaje);
      setCopiedMessage(true);
      setTimeout(() => setCopiedMessage(false), 2000);
    } catch (err) {
      console.error('Error al copiar resumen:', err);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Cotización ${cotizacion.codigo}`}
      subtitle={`Emitida el ${formatDate(cotizacion.fecha_emision)} • Validez: ${cotizacion.validez_dias} días`}
      maxWidth="4xl"
    >
      <div className="space-y-6">
        {/* Banner de Estado */}
        <div className="flex flex-col sm:flex-row flex-wrap items-center justify-between gap-3 bg-crema p-4 rounded-2xl border border-trigo-200">
          <div className="flex items-center gap-3">
            <Badge
              variant={
                cotizacion.estado === 'convertida'
                  ? 'frambuesa'
                  : cotizacion.estado === 'aprobada'
                  ? 'success'
                  : cotizacion.estado === 'enviada'
                  ? 'info'
                  : 'warning'
              }
              size="md"
            >
              {cotizacion.estado.toUpperCase()}
            </Badge>

            <span className="text-xs text-chocolate-700 font-semibold">
              Total: <b className="text-sm font-extrabold text-frambuesa-600">{formatCurrency(cotizacion.total)}</b>
            </span>
          </div>

          {/* Acciones Principales */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => generarPdfCotizacion(cotizacion)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-trigo-300 hover:bg-gray-50 text-chocolate-700 text-xs font-bold transition-all shadow-sm"
              title="Descargar documento PDF formal con desglose y políticas legales"
            >
              <FileText className="w-4 h-4 text-chocolate-600" />
              <span>Exportar PDF</span>
            </button>

            <button
              type="button"
              onClick={handleCopyMessage}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-trigo-300 hover:bg-gray-50 text-chocolate-700 text-xs font-bold transition-all shadow-sm cursor-pointer"
              title="Copiar resumen para WhatsApp o email"
            >
              {copiedMessage ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span className="text-emerald-700 font-bold">¡Copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-chocolate-600" />
                  <span>Copiar Resumen</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsMaterialsOpen(true)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
              title="Verificar insumos y stock en almacén (BOM vs. Inventario)"
            >
              <Boxes className="w-4 h-4" />
              <span>Insumos & Stock (BOM)</span>
            </button>

            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-sm"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Enviar por WhatsApp</span>
            </a>

            {cotizacion.estado !== 'convertida' && (
              <button
                onClick={handleOpenConvert}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-frambuesa-500 hover:bg-frambuesa-600 text-white text-xs font-black shadow-frambuesa-glow transition-all transform hover:scale-105"
              >
                <Sparkles className="w-4 h-4" />
                <span>Convertir a Pedido (1 Clic)</span>
              </button>
            )}
          </div>

          {/* Toggle de Inclusión de Políticas en WhatsApp */}
          <div className="w-full flex justify-end pt-1 border-t border-trigo-200/60 mt-1">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-chocolate-700 cursor-pointer hover:text-chocolate-900 transition select-none">
              <input
                type="checkbox"
                checked={incluirPoliticasWa}
                onChange={(e) => setIncluirPoliticasWa(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-400 cursor-pointer"
              />
              <span>🛡️ Adjuntar condiciones y escala de reprogramación en el mensaje de WhatsApp</span>
            </label>
          </div>
        </div>

        {/* Modal Intermedio de Confirmación de Pedido con Anticipo 50/50 */}
        {showConvertDialog && (
          <div className="bg-white p-5 rounded-3xl border-2 border-frambuesa-400 shadow-warm-xl space-y-4 animate-scale-up">
            <div className="flex items-center justify-between border-b border-trigo-200 pb-3">
              <h3 className="text-sm font-bold text-chocolate-800 uppercase tracking-wider flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-frambuesa-500" />
                <span>Confirmar Pedido y Descontar Inventario</span>
              </h3>
              <Badge variant="frambuesa" size="sm">
                Anticipo 50% + Saldo 50%
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-chocolate-700 mb-1">
                  Anticipo Recibido ($) * (50% Sugerido)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={totalConvertido}
                  required
                  value={anticipoMonto}
                  onChange={(e) =>
                    setAnticipoMonto(e.target.value === '' ? '' : parseFloat(e.target.value))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs font-bold text-chocolate-900"
                />
                <span className="text-[10px] text-gray-500 mt-1 block">
                  Total orden: <b className="text-chocolate-800">{formatCurrency(totalConvertido)}</b> • Saldo contra entrega:{' '}
                  <b className="text-frambuesa-600">
                    {formatCurrency(
                      Math.max(0, totalConvertido - (typeof anticipoMonto === 'number' ? anticipoMonto : 0))
                    )}
                  </b>
                </span>
              </div>

              <div>
                <label className="block font-semibold text-chocolate-700 mb-1">
                  Fecha de Entrega *
                </label>
                <input
                  type="date"
                  required
                  value={fechaEntrega}
                  onChange={(e) => setFechaEntrega(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs"
                />
              </div>

              <div>
                <label className="block font-semibold text-chocolate-700 mb-1">
                  Hora de Entrega *
                </label>
                <input
                  type="time"
                  required
                  value={horaEntrega}
                  onChange={(e) => setHoraEntrega(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-chocolate-700 mb-1.5">
                  Modalidad de Despacho
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-crema/80 rounded-2xl border border-trigo-300">
                  <button
                    type="button"
                    onClick={() => {
                      setTipoDespacho('retiro');
                      setTipoEntrega('recogida_local');
                    }}
                    className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-bold transition-all min-h-[40px] ${
                      tipoDespacho === 'retiro'
                        ? 'bg-chocolate-700 text-white shadow-sm'
                        : 'text-chocolate-700 hover:bg-white'
                    }`}
                  >
                    <Store className="w-4 h-4" />
                    <span>🏬 Retiro en Taller</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTipoDespacho('delivery');
                      setTipoEntrega('domicilio');
                      if (!zonaDeliveryId && zonasDelivery.length > 0) {
                        const first = zonasDelivery.find(z => z.activo) || zonasDelivery[0];
                        if (first) setZonaDeliveryId(first.id);
                      }
                    }}
                    className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-bold transition-all min-h-[40px] ${
                      tipoDespacho === 'delivery'
                        ? 'bg-frambuesa-500 text-white shadow-sm'
                        : 'text-chocolate-700 hover:bg-white'
                    }`}
                  >
                    <Truck className="w-4 h-4" />
                    <span>🛵 Envío a Domicilio</span>
                  </button>
                </div>
              </div>

              {tipoDespacho === 'delivery' && (
                <>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-chocolate-700 mb-1">
                      Zona de Envío Asignada
                    </label>
                    <select
                      value={zonaDeliveryId}
                      onChange={(e) => {
                        const val = e.target.value === '' ? '' : Number(e.target.value);
                        setZonaDeliveryId(val);
                        if (val !== '') {
                          const found = zonasDelivery.find((z) => z.id === val);
                          if (found) {
                            const calc = calcularTarifaDeliveryEscalonada(found.tarifa, cotizacion.subtotal);
                            setConvertCostoDelivery(calc.tarifaTotalSugerida);
                          }
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs bg-white font-medium"
                    >
                      <option value="">-- Seleccionar zona --</option>
                      {zonasDelivery.filter(z => z.activo).map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.nombre} — {formatCurrency(z.tarifa)} ({z.tiempo_estimado_min || 45} min)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-chocolate-700 mb-1">
                      Tarifa Delivery / Flete (RD$)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="25"
                      value={convertCostoDelivery}
                      onChange={(e) =>
                        setConvertCostoDelivery(Math.max(0, parseFloat(e.target.value) || 0))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-amber-300 focus:ring-2 focus:ring-amber-400 text-xs bg-white font-black text-chocolate-900"
                    />
                  </div>

                  {/* Tarjeta automática de Ubicación GPS y Precio Sugerido por Distancia */}
                  <div className="sm:col-span-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <MapPin className="w-4 h-4 text-sky-600 shrink-0" />
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-sky-950 block truncate">
                            {direccion ? direccion : 'Sin dirección escrita aún'}
                          </span>
                          <span className="text-[11px] text-sky-700 block truncate">
                            {convertMapsUrl
                              ? '✅ Ubicación GPS transferida desde la cotización'
                              : 'Fija el pin en el mapa para calcular kilómetros y habilitar rastreo GPS'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMapModalSource('convert');
                          setIsMapPreviewOpen(true);
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-2xs transition cursor-pointer shrink-0"
                      >
                        <Map className="w-3.5 h-3.5" />
                        <span>{convertMapsUrl ? 'Ver / Ajustar Mapa' : 'Fijar en Mapa'}</span>
                      </button>
                    </div>

                    <DistanceDeliveryEstimatorCard
                      compact={true}
                      mapsUrl={convertMapsUrl}
                      direccionEntrega={direccion}
                      subtotalPedido={cotizacion.subtotal}
                      currentPrice={Number(convertCostoDelivery) || 0}
                      onApplyPrice={(newPrice) => setConvertCostoDelivery(newPrice)}
                      onOpenMap={() => {
                        setMapModalSource('convert');
                        setIsMapPreviewOpen(true);
                      }}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-chocolate-700 mb-1">
                      Dirección de Entrega *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Calle, Número, Apto, Sector..."
                      value={direccion}
                      onChange={(e) => setDireccion(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-chocolate-700 mb-1">
                      Punto de Referencia {convertMapsUrl ? '(Opcional)' : '*'}
                    </label>
                    <input
                      type="text"
                      required={!convertMapsUrl}
                      placeholder="Frente a..., portón..., color..."
                      value={puntoReferencia}
                      onChange={(e) => setPuntoReferencia(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs"
                    />
                  </div>

                  {deliveryUsers.length > 0 && (
                    <div className="sm:col-span-2 flex items-center gap-1.5 flex-wrap pb-1 border-b border-trigo-200/80">
                      <span className="text-[10px] font-bold text-chocolate-700">Repartidores en equipo:</span>
                      {deliveryUsers.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setRepartidorNombre(u.nombre_completo);
                            if (u.telefono) setRepartidorTelefono(u.telefono);
                          }}
                          className="px-2 py-0.5 rounded-lg bg-white hover:bg-amber-100 text-stone-700 border border-trigo-300 text-[10px] font-semibold transition flex items-center gap-1 shadow-2xs"
                        >
                          <span>🛵 {u.nombre_completo}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold text-chocolate-700 mb-1">
                      Chofer / Mensajero <span className="text-gray-400 font-normal">(Opcional)</span>
                    </label>
                    <input
                      type="text"
                      list="choferes-registrados-modal-list"
                      placeholder="Nombre del repartidor"
                      value={repartidorNombre}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRepartidorNombre(val);
                        const matched = deliveryUsers.find(
                          (u) =>
                            u.nombre_completo.toLowerCase() === val.toLowerCase() ||
                            u.username.toLowerCase() === val.toLowerCase()
                        );
                        if (matched && matched.telefono) {
                          setRepartidorTelefono(matched.telefono);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs"
                    />
                    <datalist id="choferes-registrados-modal-list">
                      {deliveryUsers.map((u) => (
                        <option key={u.id} value={u.nombre_completo}>
                          {u.telefono ? `Tel: ${u.telefono}` : `@${u.username}`}
                        </option>
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block font-semibold text-chocolate-700 mb-1">
                      Teléfono del Chofer
                    </label>
                    <input
                      type="tel"
                      placeholder="Ej: 809-555-0101"
                      value={repartidorTelefono}
                      onChange={(e) => setRepartidorTelefono(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-trigo-300 focus:ring-2 focus:ring-frambuesa-400 text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-chocolate-800 cursor-pointer bg-amber-50/70 p-2 rounded-xl border border-amber-200/70">
                      <input
                        type="checkbox"
                        checked={cobroDeliveryAlRecibir}
                        onChange={(e) => setCobroDeliveryAlRecibir(e.target.checked)}
                        className="w-4 h-4 rounded text-frambuesa-600 focus:ring-frambuesa-400"
                      />
                      <span>El chofer debe cobrar la tarifa de delivery en efectivo al cliente en el destino</span>
                    </label>
                  </div>
                </>
              )}
            </div>

            <div className="bg-[#F0FDF4] p-3 rounded-2xl border border-green-200 text-xs text-green-950 flex items-center justify-between">
              <span className="font-medium">
                ⚡ Al confirmar, el sistema descontará automáticamente las cantidades exactas de harina, mantequilla, chocolates y demás ingredientes del almacén.
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConvertDialog(false)}
                className="px-4 py-2 rounded-xl border border-trigo-300 text-xs font-semibold text-chocolate-600 hover:bg-gray-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmOrder}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-warm"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Confirmar Pedido & Facturar</span>
              </button>
            </div>
          </div>
        )}

        {/* Información del Cliente */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 bg-canvas p-4 rounded-2xl border border-trigo-200 text-xs">
          <div>
            <span className="text-gray-500 font-medium block">Cliente:</span>
            <span className="font-bold text-chocolate-900 text-sm flex items-center gap-1.5 mt-0.5">
              <User className="w-4 h-4 text-trigo-600" />
              {cotizacion.cliente_nombre}
            </span>
          </div>

          <div>
            <span className="text-gray-500 font-medium block">Contacto:</span>
            <span className="font-semibold text-chocolate-800 flex items-center gap-1.5 mt-0.5">
              <Phone className="w-4 h-4 text-emerald-600" />
              {cotizacion.cliente_telefono}
            </span>
          </div>

          {cotizacion.fecha_evento && (
            <div>
              <span className="text-gray-500 font-medium block">Fecha del Evento:</span>
              <span className="font-semibold text-chocolate-800 flex items-center gap-1.5 mt-0.5">
                <Calendar className="w-4 h-4 text-frambuesa-500" />
                {formatDate(cotizacion.fecha_evento)}
              </span>
            </div>
          )}
        </div>

        {/* Descripción / Concepto del Pedido o Evento */}
        {cotizacion.descripcion && (
          <div className="bg-gradient-to-r from-crema to-amber-50/60 p-3.5 rounded-2xl border border-trigo-200 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-frambuesa-600 shrink-0 mt-0.5" />
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-chocolate-600 block">
                Descripción / Concepto del Pedido:
              </span>
              <p className="text-xs font-bold text-chocolate-900 mt-0.5">
                {cotizacion.descripcion}
              </p>
            </div>
          </div>
        )}

        {/* Logística, Despacho y Dirección (con Confirmación / Edición) */}
        <div className="bg-white p-4 rounded-2xl border-2 border-trigo-200 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-trigo-100 pb-2.5">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-frambuesa-600" />
              <h4 className="text-xs font-bold text-chocolate-800 uppercase tracking-wider">
                Logística, Despacho y Dirección de Entrega
              </h4>
              {cotizacion.tipo_despacho === 'delivery' && (
                cotizacion.direccion_confirmada ? (
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
                    <Check className="w-3 h-3" />
                    <span>Dirección Confirmada</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200 flex items-center gap-1">
                    <span>⚠️ Pendiente de Confirmar</span>
                  </span>
                )
              )}
            </div>

            {cotizacion.estado !== 'convertida' && !isEditingDespacho && (
              <div className="flex items-center gap-2">
                {cotizacion.tipo_despacho === 'delivery' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMapModalSource('view');
                      setIsMapPreviewOpen(true);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-2xs transition cursor-pointer"
                  >
                    <Map className="w-3.5 h-3.5" />
                    <span>🗺️ Vista Previa Google Maps</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleStartEditDespacho}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-crema hover:bg-trigo-100 text-chocolate-700 text-xs font-bold border border-trigo-300 transition-all shadow-2xs cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5 text-chocolate-600" />
                  <span>Confirmar / Editar Dirección</span>
                </button>
              </div>
            )}
          </div>

          {/* Formulario de Edición Directa de Dirección / Despacho */}
          {isEditingDespacho ? (
            <div className="bg-crema/40 p-3.5 rounded-2xl border border-frambuesa-200 space-y-3 animate-scale-up text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-chocolate-800">
                  Modificar Datos de Despacho & Pago:
                </span>
                <button
                  type="button"
                  onClick={() => setIsEditingDespacho(false)}
                  className="p-1 rounded-lg hover:bg-gray-200 text-gray-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-chocolate-700 mb-1">Modalidad de Despacho</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditTipoDespacho('retiro')}
                      className={`py-1.5 px-3 rounded-xl font-bold text-xs border transition ${
                        editTipoDespacho === 'retiro'
                          ? 'bg-chocolate-700 text-white border-chocolate-700 shadow-sm'
                          : 'bg-white text-chocolate-700 border-trigo-300'
                      }`}
                    >
                      🏬 Retiro en Taller
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditTipoDespacho('delivery');
                        if (!editZonaId && zonasDelivery.length > 0) {
                          const f = zonasDelivery.find(z => z.activo) || zonasDelivery[0];
                          if (f) setEditZonaId(f.id);
                        }
                      }}
                      className={`py-1.5 px-3 rounded-xl font-bold text-xs border transition ${
                        editTipoDespacho === 'delivery'
                          ? 'bg-frambuesa-500 text-white border-frambuesa-500 shadow-sm'
                          : 'bg-white text-chocolate-700 border-trigo-300'
                      }`}
                    >
                      🛵 Envío a Domicilio
                    </button>
                  </div>
                </div>

                {editTipoDespacho === 'delivery' && (
                  <>
                    <div>
                      <label className="block font-semibold text-chocolate-700 mb-1">Zona de Envío</label>
                      <select
                        value={editZonaId}
                        onChange={(e) => {
                          const val = e.target.value === '' ? '' : Number(e.target.value);
                          setEditZonaId(val);
                          if (val !== '') {
                            const found = zonasDelivery.find((z) => z.id === val);
                            if (found) {
                              const calc = calcularTarifaDeliveryEscalonada(found.tarifa, cotizacion.subtotal);
                              setEditCostoDelivery(calc.tarifaTotalSugerida);
                            }
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-trigo-300 bg-white font-medium text-xs"
                      >
                        <option value="">-- Seleccionar zona --</option>
                        {zonasDelivery.filter(z => z.activo).map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.nombre} — {formatCurrency(z.tarifa)} ({z.tiempo_estimado_min || 45} min)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-chocolate-700 mb-1">Tarifa Delivery (RD$)</label>
                      <input
                        type="number"
                        min="0"
                        step="25"
                        value={editCostoDelivery}
                        onChange={(e) => setEditCostoDelivery(Math.max(0, parseFloat(e.target.value) || 0))}
                        className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white font-black text-chocolate-900 text-xs"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <DistanceDeliveryEstimatorCard
                        compact={true}
                        mapsUrl={editMapsUrl}
                        direccionEntrega={editDireccion}
                        subtotalPedido={cotizacion.subtotal}
                        currentPrice={Number(editCostoDelivery) || 0}
                        onApplyPrice={(newPrice) => setEditCostoDelivery(newPrice)}
                        onOpenMap={() => {
                          setMapModalSource('edit');
                          setIsMapPreviewOpen(true);
                        }}
                      />
                    </div>

                    <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                      <div className="flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-sky-600" />
                        <span className="text-xs text-sky-950 font-bold">
                          Verificar o ajustar en Google Maps:
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMapModalSource('edit');
                          setIsMapPreviewOpen(true);
                        }}
                        className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-2xs transition cursor-pointer"
                      >
                        <Map className="w-3.5 h-3.5" />
                        <span>🗺️ Previsualizar & Corregir en Mapa</span>
                      </button>
                    </div>

                    <div>
                      <label className="block font-semibold text-chocolate-700 mb-1">Dirección Exacta de Entrega *</label>
                      <input
                        type="text"
                        value={editDireccion}
                        onChange={(e) => setEditDireccion(e.target.value)}
                        placeholder="Calle, Número, Apto, Sector..."
                        className="w-full px-3 py-2 rounded-xl border border-trigo-300 bg-white text-xs"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-chocolate-700 mb-1">Punto de Referencia *</label>
                      <input
                        type="text"
                        value={editPuntoRef}
                        onChange={(e) => setEditPuntoRef(e.target.value)}
                        placeholder="Frente a..., portón color..."
                        className="w-full px-3 py-2 rounded-xl border border-trigo-300 bg-white text-xs"
                      />
                    </div>

                    {deliveryUsers.length > 0 && (
                      <div className="sm:col-span-2 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold text-chocolate-700">Choferes en equipo:</span>
                        {deliveryUsers.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              setEditRepartidor(u.nombre_completo);
                              if (u.telefono) setEditRepartidorTel(u.telefono);
                            }}
                            className="px-2 py-0.5 rounded-lg bg-white hover:bg-amber-100 text-stone-700 border border-trigo-300 text-[10px] font-semibold"
                          >
                            🛵 {u.nombre_completo}
                          </button>
                        ))}
                      </div>
                    )}

                    <div>
                      <label className="block font-semibold text-chocolate-700 mb-1">Chofer / Repartidor</label>
                      <input
                        type="text"
                        value={editRepartidor}
                        onChange={(e) => setEditRepartidor(e.target.value)}
                        placeholder="Nombre del repartidor"
                        className="w-full px-3 py-2 rounded-xl border border-trigo-300 bg-white text-xs"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-chocolate-700 mb-1">Teléfono del Chofer</label>
                      <input
                        type="tel"
                        value={editRepartidorTel}
                        onChange={(e) => setEditRepartidorTel(e.target.value)}
                        placeholder="Ej: 849-555-0101"
                        className="w-full px-3 py-2 rounded-xl border border-trigo-300 bg-white text-xs"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-chocolate-700 mb-1">¿Cómo se pagará el Delivery?</label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setEditPagoDelivery('efectivo_aparte')}
                          className={`p-2 rounded-xl border text-left text-xs font-semibold ${
                            editPagoDelivery === 'efectivo_aparte'
                              ? 'border-frambuesa-500 bg-frambuesa-50 text-frambuesa-900 font-bold'
                              : 'border-trigo-300 bg-white text-chocolate-700'
                          }`}
                        >
                          💵 En efectivo aparte al chofer
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditPagoDelivery('completo')}
                          className={`p-2 rounded-xl border text-left text-xs font-semibold ${
                            editPagoDelivery === 'completo'
                              ? 'border-frambuesa-500 bg-frambuesa-50 text-frambuesa-900 font-bold'
                              : 'border-trigo-300 bg-white text-chocolate-700'
                          }`}
                        >
                          📦 Completo con el pedido
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-chocolate-700 mb-1">Forma de Pago del Cliente</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditMetodoPago('transferencia')}
                      className={`py-1.5 px-3 rounded-xl font-bold text-xs border ${
                        editMetodoPago === 'transferencia'
                          ? 'bg-chocolate-700 text-white border-chocolate-700'
                          : 'bg-white text-chocolate-700 border-trigo-300'
                      }`}
                    >
                      🏦 Transferencia Bancaria
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditMetodoPago('efectivo')}
                      className={`py-1.5 px-3 rounded-xl font-bold text-xs border ${
                        editMetodoPago === 'efectivo'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-chocolate-700 border-trigo-300'
                      }`}
                    >
                      💵 Efectivo
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-chocolate-700 mb-1">
                    Modalidad de Cobro y Anticipo
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditCobroContraEntrega(false)}
                      className={`p-2 rounded-xl border text-left text-xs font-bold transition-all ${
                        !editCobroContraEntrega
                          ? 'border-chocolate-700 bg-chocolate-700 text-white shadow-sm'
                          : 'border-trigo-300 bg-white text-chocolate-700 hover:bg-crema'
                      }`}
                    >
                      ⚖️ 50% Anticipo / 50% Saldo
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditCobroContraEntrega(true)}
                      className={`p-2 rounded-xl border text-left text-xs font-bold transition-all ${
                        editCobroContraEntrega
                          ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                          : 'border-trigo-300 bg-white text-chocolate-700 hover:bg-crema'
                      }`}
                    >
                      🛵 100% Contra Entrega (Pedidos Pequeños)
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-trigo-200">
                <button
                  type="button"
                  onClick={() => setIsEditingDespacho(false)}
                  className="px-3 py-1.5 rounded-xl border border-trigo-300 text-chocolate-600 hover:bg-gray-100 text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isSavingDespacho}
                  onClick={() => handleSaveDespacho(false)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-chocolate-700 hover:bg-chocolate-800 text-white font-bold text-xs"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSavingDespacho ? 'Guardando...' : 'Guardar Cambios'}</span>
                </button>
                <button
                  type="button"
                  disabled={isSavingDespacho}
                  onClick={() => handleSaveDespacho(true)}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isSavingDespacho ? 'Guardando...' : 'Confirmar Dirección con Cliente'}</span>
                </button>
              </div>
            </div>
          ) : (
            /* Vista Normal Resumida de Despacho */
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-gray-500 font-medium block">Modalidad:</span>
                <span className="font-bold text-chocolate-900 flex items-center gap-1.5 mt-0.5">
                  {cotizacion.tipo_despacho === 'delivery' ? (
                    <>
                      <Truck className="w-4 h-4 text-frambuesa-600" />
                      <span>Envío a Domicilio</span>
                    </>
                  ) : (
                    <>
                      <Store className="w-4 h-4 text-chocolate-600" />
                      <span>Retiro en Taller</span>
                    </>
                  )}
                </span>
              </div>

              <div>
                <span className="text-gray-500 font-medium block">Dirección & Referencia:</span>
                {cotizacion.tipo_despacho === 'delivery' ? (
                  <div className="mt-0.5">
                    <span className="font-semibold text-chocolate-900 block truncate" title={cotizacion.direccion_entrega}>
                      {cotizacion.direccion_entrega || 'Sin dirección acordada'}
                    </span>
                    {cotizacion.punto_referencia && (
                      <span className="text-[11px] text-gray-500 block truncate" title={cotizacion.punto_referencia}>
                        Ref: {cotizacion.punto_referencia}
                      </span>
                    )}
                    <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setIsMapPreviewOpen(true)}
                        className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 border border-sky-300 text-[10px] font-bold transition shadow-2xs cursor-pointer"
                        title="Ver mapa y corregir ubicación"
                      >
                        <Map className="w-3 h-3 text-sky-700" />
                        <span>🗺️ Ver / Corregir en Maps</span>
                      </button>
                      {cotizacion.maps_url && (
                        <a
                          href={cotizacion.maps_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-0.5 text-[10px] font-bold text-sky-700 hover:underline"
                          title="Abrir enlace de Google Maps guardado"
                        >
                          <span>Link GPS</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <span className="font-medium text-chocolate-700 mt-0.5 block">
                    Taller Delicias del Valle
                  </span>
                )}
              </div>

              <div>
                <span className="text-gray-500 font-medium block">Chofer / Repartidor:</span>
                <span className="font-semibold text-chocolate-900 flex items-center gap-1 mt-0.5">
                  {cotizacion.repartidor_nombre ? (
                    <>
                      <span>🛵 {cotizacion.repartidor_nombre}</span>
                      {cotizacion.repartidor_telefono && (
                        <span className="text-gray-500 text-[11px]">({cotizacion.repartidor_telefono})</span>
                      )}
                    </>
                  ) : (
                    <span className="text-gray-400 font-normal">Por asignar en taller</span>
                  )}
                </span>
              </div>

              <div>
                <span className="text-gray-500 font-medium block">Condiciones de Pago:</span>
                <div className="mt-0.5 space-y-0.5">
                  <span className="font-bold text-chocolate-800 block">
                    {cotizacion.metodo_pago === 'efectivo' ? '💵 Efectivo' : cotizacion.metodo_pago === 'tarjeta' ? '💳 Tarjeta' : '🏦 Transferencia'}
                  </span>
                  {cotizacion.tipo_despacho === 'delivery' && (
                    <span className="text-[10px] text-frambuesa-600 font-semibold block">
                      {cotizacion.pago_delivery === 'efectivo_aparte' || cotizacion.cobro_delivery_al_recibir
                        ? '🛵 Delivery: en efectivo aparte al chofer'
                        : '📦 Delivery: incluido en total'}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Tabla de Items */}
        <div className="border border-trigo-200 rounded-2xl overflow-hidden shadow-sm">
          <table className="w-full text-left text-xs">
            <thead className="bg-chocolate-700 text-white font-bold uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Descripción del Producto</th>
                <th className="py-3 px-4 text-center">Cant.</th>
                <th className="py-3 px-4 text-right">Precio Unitario</th>
                <th className="py-3 px-4 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-trigo-100 bg-white">
              {cotizacion.items.map((item, idx) => {
                const isExtra = item.es_extra || (!item.receta_id && Boolean(item.tamano_porciones?.toLowerCase().includes('extra')));
                return (
                <tr key={idx} className="hover:bg-crema/20">
                  <td className="py-3 px-4">
                    {isExtra ? (
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-bold text-chocolate-900 text-sm">{item.receta_nombre}</p>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-frambuesa-100 text-frambuesa-800 border border-frambuesa-200">
                            🎁 Extra de la Orden
                          </span>
                        </div>
                        {item.dedicatoria && (
                          <p className="text-xs text-frambuesa-700 font-semibold italic mt-0.5">
                            Detalle / Dedicatoria: "{item.dedicatoria}"
                          </p>
                        )}
                      </div>
                    ) : (
                      <div>
                        <p className="font-bold text-chocolate-900 text-sm">{item.receta_nombre}</p>
                        <p className="text-xs text-chocolate-600 font-medium mt-0.5">
                          {formatDisplayTamano(item.tamano_porciones)}
                          {item.masa_base && !item.masa_base.toLowerCase().startsWith('ningun') && !item.masa_base.toLowerCase().startsWith('no aplica') && ` • Masa: ${item.masa_base}`}
                          {item.relleno && !item.relleno.toLowerCase().startsWith('ningun') && !item.relleno.toLowerCase().startsWith('no aplica') && ` • Relleno: ${item.relleno}`}
                        </p>
                        {item.decoracion && !item.decoracion.toLowerCase().startsWith('ningun') && !item.decoracion.toLowerCase().startsWith('no aplica') && (
                          <p className="text-xs text-gray-500">Decoración: {item.decoracion}</p>
                        )}
                        {item.empaque && !item.empaque.toLowerCase().startsWith('ningun') && !item.empaque.toLowerCase().startsWith('no aplica') && (
                          <p className="text-xs text-emerald-800 font-medium">📦 Empaque: {item.empaque}</p>
                        )}
                        {item.dedicatoria && (
                          <p className="text-xs text-frambuesa-700 font-semibold italic mt-0.5">
                            Dedicatoria: "{item.dedicatoria}"
                          </p>
                        )}
                        {item.extras && item.extras.length > 0 && (
                          <p className="text-[11px] text-trigo-700 font-semibold mt-1">
                            + Extras: {item.extras.map((e) => `${e.nombre}${e.cantidad && e.cantidad > 1 ? ` (x${e.cantidad})` : ''} (${formatCurrency(e.precio * (e.cantidad || 1))})`).join(', ')}
                          </p>
                        )}
                        {item.costo_materia_prima !== undefined && (
                          <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-stone-50 text-stone-700 border border-stone-200 font-mono">
                              🌾 Insumos: {formatCurrency(item.costo_materia_prima)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-center font-bold text-chocolate-800">
                    {item.cantidad}
                  </td>
                  <td className="py-3 px-4 text-right text-gray-600 font-medium">
                    {formatCurrency(item.precio_unitario)}
                  </td>
                  <td className="py-3 px-4 text-right font-extrabold text-chocolate-900">
                    {formatCurrency(item.subtotal)}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Panel Ejecutivo de Rentabilidad & Costos */}
        <div className="bg-gradient-to-r from-stone-900 via-chocolate-950 to-stone-900 text-white p-4 rounded-2xl shadow-warm border border-chocolate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-chocolate-800/80 pb-2.5">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-frambuesa-500 text-white rounded-lg shadow-xs">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-trigo-100 flex items-center gap-1.5">
                  <span>Análisis Ejecutivo de Costos & Rentabilidad (Uso Interno)</span>
                </h4>
                <p className="text-[11px] text-trigo-300">
                  Desglose de inversión estimada en insumos de cocina y margen de beneficio real.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white/10 backdrop-blur-xs p-3 rounded-xl border border-white/10">
              <span className="text-[10px] uppercase font-bold text-trigo-300 block">🌾 Insumos (MPD)</span>
              <p className="text-sm sm:text-base font-extrabold text-white font-mono mt-0.5">
                {formatCurrency(metricasRentabilidad.costoMateriaPrimaTotal)}
              </p>
              <span className="text-[10px] text-trigo-400">Insumos base con merma técnica</span>
            </div>

            <div className="bg-white/10 backdrop-blur-xs p-3 rounded-xl border border-white/10">
              <span className="text-[10px] uppercase font-bold text-trigo-300 block">📦 Costo Estimado (CTP)</span>
              <p className="text-sm sm:text-base font-extrabold text-white font-mono mt-0.5">
                {formatCurrency(metricasRentabilidad.costoProduccionTotal)}
              </p>
              <span className="text-[10px] text-trigo-400">Insumos + costos asociados</span>
            </div>

            <div className="bg-white/10 backdrop-blur-xs p-3 rounded-xl border border-emerald-400/40 bg-emerald-500/20">
              <span className="text-[10px] uppercase font-bold text-emerald-300 block">💰 Ganancia Neta</span>
              <p className="text-sm sm:text-base font-extrabold text-emerald-300 font-mono mt-0.5">
                {formatCurrency(metricasRentabilidad.gananciaNeta)}
              </p>
              <span className="text-[10px] text-emerald-200 font-bold">
                {metricasRentabilidad.margenRentabilidadPct}% Margen Real
              </span>
            </div>
          </div>
        </div>

        {/* Resumen de Pago 50/50 y Totales */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-crema/70 p-4 rounded-2xl border border-trigo-200 text-xs space-y-1.5">
            <span className="font-bold text-chocolate-800 uppercase block mb-1">
              Esquema de Pago ({cotizacion.metodo_pago === 'efectivo' ? 'Efectivo' : cotizacion.metodo_pago === 'tarjeta' ? 'Tarjeta' : 'Transferencia'}):
            </span>
            {cotizacion.cobro_contra_entrega ? (
              <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-2.5 text-xs text-emerald-900 space-y-1 my-1">
                <span className="font-bold flex items-center gap-1 text-emerald-800 text-xs">
                  <span>🛵 Modalidad: 100% Contra Entrega (Pedido Pequeño)</span>
                </span>
                <p className="text-[11px] text-emerald-800">
                  • <b>Anticipo previo requerido:</b> RD$ 0.00 (Sin depósito para agendar)
                </p>
                <p className="text-[11px] text-emerald-800">
                  • <b>Total a abonar al recibir:</b> <strong>{formatCurrency(cotizacion.total)}</strong> ({cotizacion.metodo_pago === 'efectivo' ? 'Efectivo' : cotizacion.metodo_pago === 'tarjeta' ? 'Tarjeta' : 'Transferencia'})
                </p>
                {cotizacion.tipo_despacho === 'delivery' && (cotizacion.pago_delivery === 'efectivo_aparte' || cotizacion.cobro_delivery_al_recibir) && (
                  <p className="text-[10px] text-emerald-700 italic">
                    * El delivery ({formatCurrency(cotizacion.costo_delivery || cotizacion.costo_envio || 0)}) se entrega en efectivo directo al chofer.
                  </p>
                )}
              </div>
            ) : cotizacion.tipo_despacho === 'delivery' && (cotizacion.pago_delivery === 'efectivo_aparte' || cotizacion.cobro_delivery_al_recibir) ? (
              <>
                <p className="text-chocolate-700">
                  • <b>50% de anticipo (Productos):</b> {formatCurrency(Math.max(0, cotizacion.subtotal - (cotizacion.descuento || 0)) * 0.5)}
                </p>
                <p className="text-chocolate-700">
                  • <b>50% saldo al entregar (Productos):</b> {formatCurrency(Math.max(0, cotizacion.subtotal - (cotizacion.descuento || 0)) * 0.5)}
                </p>
                <p className="text-frambuesa-700 font-bold">
                  • <b>Flete Delivery:</b> {formatCurrency(cotizacion.costo_delivery || cotizacion.costo_envio || 0)} (Se paga en EFECTIVO APARTE al chofer al recibir)
                </p>
              </>
            ) : (
              <>
                <p className="text-chocolate-700">
                  • <b>50% de anticipo al confirmar:</b> {formatCurrency(cotizacion.total * 0.5)}
                </p>
                <p className="text-chocolate-700">
                  • <b>50% saldo contra entrega:</b> {formatCurrency(cotizacion.total * 0.5)}
                </p>
              </>
            )}
            {cotizacion.notas && (
              <p className="text-gray-500 italic pt-2 border-t border-trigo-200">
                Nota: {cotizacion.notas}
              </p>
            )}
          </div>

          <div className="bg-white p-4 rounded-2xl border border-trigo-200 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-gray-600 font-medium">Subtotal:</span>
              <span className="font-bold text-chocolate-800">
                {formatCurrency(cotizacion.subtotal)}
              </span>
            </div>
            {cotizacion.descuento > 0 && (
              <div className="flex justify-between text-frambuesa-600">
                <span>Descuento:</span>
                <span>-{formatCurrency(cotizacion.descuento)}</span>
              </div>
            )}
            {cotizacion.costo_envio > 0 && (
              <div className="flex justify-between text-chocolate-700">
                <span>Domicilio / Envío:</span>
                <span>
                  {formatCurrency(cotizacion.costo_envio)}
                  {cotizacion.tipo_despacho === 'delivery' && (cotizacion.pago_delivery === 'efectivo_aparte' || cotizacion.cobro_delivery_al_recibir) && (
                    <span className="text-[10px] text-gray-400 block text-right font-normal">
                      (en efectivo aparte al chofer)
                    </span>
                  )}
                </span>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t-2 border-chocolate-700 font-extrabold text-sm text-chocolate-900">
              <span>TOTAL:</span>
              <span className="text-xl text-frambuesa-600">
                {formatCurrency(cotizacion.total)}
              </span>
            </div>
          </div>
        </div>

        {/* Condiciones de Pago y Políticas de Reprogramación */}
        <QuotePaymentTerms esContraEntrega={Boolean(cotizacion.cobro_contra_entrega)} />

        {/* Footer */}
        <div className="pt-4 border-t border-trigo-200 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-trigo-300 text-chocolate-700 hover:bg-gray-50 text-xs font-bold transition-colors"
          >
            Cerrar
          </button>

          {onEdit && cotizacion.estado !== 'convertida' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(cotizacion);
              }}
              className="px-4 py-2.5 rounded-xl bg-chocolate-700 hover:bg-chocolate-800 text-white text-xs font-bold transition-colors"
            >
              Editar Cotización
            </button>
          )}
        </div>
      </div>

      {/* Modal de Vista Previa y Corrección de Ubicación con Google Maps */}
      <LocationGoogleMapsModal
        isOpen={isMapPreviewOpen}
        onClose={() => setIsMapPreviewOpen(false)}
        direccion={
          mapModalSource === 'convert'
            ? direccion
            : mapModalSource === 'edit' || isEditingDespacho
            ? editDireccion
            : cotizacion.direccion_entrega || ''
        }
        puntoReferencia={
          mapModalSource === 'convert'
            ? puntoReferencia
            : mapModalSource === 'edit' || isEditingDespacho
            ? editPuntoRef
            : cotizacion.punto_referencia || ''
        }
        mapsUrl={
          mapModalSource === 'convert'
            ? convertMapsUrl
            : mapModalSource === 'edit' || isEditingDespacho
            ? editMapsUrl
            : cotizacion.maps_url || ''
        }
        clienteNombre={cotizacion.cliente_nombre}
        zonaNombre={
          zonasDelivery.find(
            (z) =>
              z.id ===
              Number(
                mapModalSource === 'convert'
                  ? zonaDeliveryId
                  : mapModalSource === 'edit' || isEditingDespacho
                  ? editZonaId
                  : cotizacion.zona_delivery_id
              )
          )?.nombre
        }
        subtotalPedido={cotizacion.subtotal}
        onSave={handleApplyLocationFromMap}
      />

      {/* Modal de Explosión de Materiales y Verificación de Stock (BOM) */}
      {isMaterialsOpen && (
        <QuoteMaterialsBreakdown
          isOpen={isMaterialsOpen}
          onClose={() => setIsMaterialsOpen(false)}
          items={cotizacion.items}
          codigoReferencia={cotizacion.codigo}
          clienteNombre={cotizacion.cliente_nombre}
          tipoDocumento="cotizacion"
        />
      )}
    </Modal>
  );
};
