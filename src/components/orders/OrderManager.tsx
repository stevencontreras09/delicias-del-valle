import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { Pedido, EstadoPedido } from '../../types';
import {
  Search,
  Plus,
  FileText,
  LayoutGrid,
  List,
  MessageCircle,
  Printer,
  XCircle,
  Trash2,
  MapPin,
  Truck,
  Send,
  ShieldCheck,
  Edit2,
  Calendar,
  Sparkles,
  Clock,
} from 'lucide-react';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { Badge } from '../ui/Badge';
import { OrderDetailModal } from './OrderDetailModal';
import { OrderEditModal } from './OrderEditModal';
import { PaymentRecordModal } from './PaymentRecordModal';
import { PrintTicketModal } from './PrintTicketModal';
import { OrderCancellationDialog } from './OrderCancellationDialog';
import { OrderDeleteDialog } from './OrderDeleteDialog';
import { generarPdfPedido } from '../../utils/pdfGenerator';
import { generateOrderWhatsAppUrl } from '../../utils/whatsappHelper';
import { getGoogleMapsUrl, generateDriverWhatsAppMessage } from '../../utils/deliveryHelper';
import { CakeCareCard } from '../delivery/CakeCareCard';
import {
  isPedidoSemanaActual,
  contarEntregadosHistoricos,
  DIAS_LIMPIEZA_SEMANAL,
} from '../../utils/orderHelper';

const COLUMNAS_KANBAN: { id: EstadoPedido; label: string; badgeVariant: 'warning' | 'info' | 'success' | 'frambuesa' }[] = [
  { id: 'confirmado', label: '1. Confirmados', badgeVariant: 'warning' },
  { id: 'en_produccion', label: '2. En Producción', badgeVariant: 'info' },
  { id: 'listo', label: '3. Listos en Mostrador', badgeVariant: 'success' },
  { id: 'entregado', label: '4. Entregados', badgeVariant: 'frambuesa' },
];

export const OrderManager: React.FC = () => {
  const { pedidos, recetas, insumosMap, setActiveTab } = useApp();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter] = useState<'all' | EstadoPedido>('all');
  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [mostrarHistoricoEntregados, setMostrarHistoricoEntregados] = useState(false);

  // Modales
  const [selectedPedido, setSelectedPedido] = useState<Pedido | null>(null);
  const [editingPedido, setEditingPedido] = useState<Pedido | null>(null);
  const [paymentPedido, setPaymentPedido] = useState<Pedido | null>(null);
  const [printTicketPedido, setPrintTicketPedido] = useState<Pedido | null>(null);
  const [cancelPedido, setCancelPedido] = useState<Pedido | null>(null);
  const [deletePedido, setDeletePedido] = useState<Pedido | null>(null);
  const [careCardPedido, setCareCardPedido] = useState<Pedido | null>(null);

  // Conteo de pedidos entregados de semanas anteriores (> 7 días)
  const historicosCount = useMemo(() => {
    return contarEntregadosHistoricos(pedidos.list);
  }, [pedidos.list]);

  const filteredPedidos = useMemo(() => {
    return pedidos.list.filter((p) => {
      const matchesSearch =
        p.numero_factura.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.cliente_nombre.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.cliente_telefono.includes(searchTerm) ||
        p.items.some((i) => i.receta_nombre.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchesStatus = statusFilter === 'all' || p.estado === statusFilter;

      // Limpieza semanal automática:
      // Ocultar entregados mayores a 7 días salvo si se busca activamente o se habilita el historial
      const isSearchActive = searchTerm.trim().length > 0;
      const matchesWeekly =
        mostrarHistoricoEntregados || isSearchActive || isPedidoSemanaActual(p);

      return matchesSearch && matchesStatus && matchesWeekly;
    });
  }, [pedidos.list, searchTerm, statusFilter, mostrarHistoricoEntregados]);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-bold text-chocolate-700 font-serif">
              Facturación & Control de Pedidos
            </h1>
            <span className="bg-crema text-chocolate-800 text-xs font-bold px-3 py-1 rounded-full border border-trigo-300">
              {filteredPedidos.length} Activos
            </span>
            {historicosCount > 0 && !mostrarHistoricoEntregados && (
              <span
                className="bg-stone-100 text-stone-600 text-xs font-semibold px-2.5 py-1 rounded-full border border-stone-200 hidden sm:inline-block"
                title={`${historicosCount} pedidos entregados archivados de semanas anteriores`}
              >
                📦 {historicosCount} archivados
              </span>
            )}
          </div>
          <p className="text-xs text-chocolate-500 mt-1">
            Gestión de estados de producción, deducción inmediata de stock, anticipo 50/50 y recibos WhatsApp.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="bg-white border border-trigo-300 rounded-2xl p-1 flex items-center shadow-sm">
            <button
              onClick={() => setViewMode('kanban')}
              className={`p-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewMode === 'kanban'
                  ? 'bg-chocolate-700 text-white shadow-sm'
                  : 'text-chocolate-600 hover:bg-crema'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="hidden sm:inline">Pipeline</span>
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`p-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                viewMode === 'table'
                  ? 'bg-chocolate-700 text-white shadow-sm'
                  : 'text-chocolate-600 hover:bg-crema'
              }`}
            >
              <List className="w-4 h-4" />
              <span className="hidden sm:inline">Tabla</span>
            </button>
          </div>

          <button
            onClick={() => setActiveTab('quotes')}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-frambuesa-500 hover:bg-frambuesa-600 text-white text-xs font-bold shadow-frambuesa-glow transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Crear desde Cotizador</span>
          </button>
        </div>
      </div>

      {/* Buscador & Conmutador de Limpieza Semanal */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-trigo-200 shadow-warm space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Buscar pedido por número de factura (DVF-...), cliente o producto..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-trigo-200 focus:outline-none focus:ring-2 focus:ring-frambuesa-400 text-xs text-panadero bg-canvas/40"
            />
          </div>

          {historicosCount > 0 && (
            <button
              type="button"
              onClick={() => setMostrarHistoricoEntregados(!mostrarHistoricoEntregados)}
              className={`flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all border shrink-0 ${
                mostrarHistoricoEntregados
                  ? 'bg-amber-100/90 text-amber-900 border-amber-300 shadow-xs'
                  : 'bg-crema text-chocolate-700 border-trigo-300 hover:bg-stone-100'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 text-chocolate-600" />
              <span>
                {mostrarHistoricoEntregados
                  ? 'Ocultar Anteriores'
                  : `Ver Anteriores (${historicosCount})`}
              </span>
            </button>
          )}
        </div>

        {historicosCount > 0 && !mostrarHistoricoEntregados && !searchTerm && (
          <div className="flex items-center justify-between bg-amber-50/80 border border-amber-200/80 rounded-xl px-3 py-1.5 text-[11px] text-amber-900">
            <span className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>
                <strong>Limpieza semanal activa:</strong> Pantalla limpia con entregas de los últimos 7 días. Se ocultan {historicosCount} pedidos anteriores para mantener el foco en la semana.
              </span>
            </span>
            <button
              type="button"
              onClick={() => setMostrarHistoricoEntregados(true)}
              className="text-amber-800 hover:text-amber-950 font-bold underline ml-2 shrink-0 cursor-pointer"
            >
              Ver anteriores
            </button>
          </div>
        )}
      </div>

      {/* VISTA KANBAN PIPELINE */}
      {viewMode === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {COLUMNAS_KANBAN.map((col) => {
            const columnOrders = filteredPedidos.filter((p) => p.estado === col.id);

            return (
              <div
                key={col.id}
                className="bg-canvas/80 rounded-3xl border border-trigo-200 p-4 flex flex-col min-h-[500px]"
              >
                {/* Cabecera de Columna */}
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-trigo-200">
                  <div className="flex items-center gap-2">
                    <Badge variant={col.badgeVariant} size="sm">
                      {col.label}
                    </Badge>
                    {col.id === 'entregado' && (
                      <span
                        className="text-[10px] font-bold text-chocolate-500 bg-white px-1.5 py-0.5 rounded border border-trigo-200"
                        title="Entregas de los últimos 7 días"
                      >
                        7 días
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-extrabold text-chocolate-700 bg-white px-2 py-0.5 rounded-full border border-trigo-300">
                    {columnOrders.length}
                  </span>
                </div>

                {/* Aviso y toggle en Columna Entregados */}
                {col.id === 'entregado' && historicosCount > 0 && !searchTerm && (
                  <div className="mb-3 p-2.5 rounded-2xl bg-white border border-trigo-200 text-center shadow-xs">
                    <p className="text-[11px] text-chocolate-600 font-medium mb-1.5">
                      {mostrarHistoricoEntregados
                        ? `Mostrando todo el historial (${columnOrders.length} entregas)`
                        : `🧹 ${historicosCount} entregas pasadas ocultas`}
                    </p>
                    <button
                      type="button"
                      onClick={() => setMostrarHistoricoEntregados(!mostrarHistoricoEntregados)}
                      className="w-full py-1.5 px-2 rounded-xl bg-chocolate-700 hover:bg-chocolate-800 text-white text-[11px] font-bold transition shadow-xs flex items-center justify-center gap-1.5"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>{mostrarHistoricoEntregados ? 'Ocultar Anteriores' : `Ver Anteriores (${historicosCount})`}</span>
                    </button>
                  </div>
                )}

                {/* Tarjetas de Pedidos en la Columna */}
                <div className="space-y-3 flex-1 overflow-y-auto">
                  {columnOrders.length === 0 ? (
                    <div className="text-center py-10 text-xs text-gray-400 italic">
                      Sin pedidos en este estado.
                    </div>
                  ) : (
                    columnOrders.map((pedido) => {
                      const isDelivery = pedido.tipo_despacho === 'delivery' || pedido.tipo_entrega === 'domicilio';
                      const mapsUrl = getGoogleMapsUrl(pedido.direccion_entrega || '', pedido.punto_referencia, pedido.maps_url);
                      const driverWaUrl = generateDriverWhatsAppMessage(
                        pedido.repartidor_telefono || '',
                        pedido,
                        { nombre: pedido.cliente_nombre, telefono: pedido.cliente_telefono }
                      );

                      return (
                        <div
                          key={pedido.id}
                          className="bg-white rounded-2xl border border-trigo-200 p-4 shadow-sm hover:shadow-warm transition-all space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-bold text-xs text-chocolate-800 bg-crema px-2 py-0.5 rounded-md border border-trigo-200">
                              {pedido.numero_factura}
                            </span>
                            <span className="text-xs font-extrabold text-chocolate-900">
                              {formatCurrency(pedido.total)}
                            </span>
                          </div>

                          <div>
                            <h4 className="font-bold text-chocolate-900 text-xs">
                              {pedido.cliente_nombre}
                            </h4>
                            <p className="text-[11px] text-gray-500">
                              📅 {formatDate(pedido.fecha_entrega)} • ⏰ {pedido.hora_entrega}
                            </p>

                            {/* Indicador de Despacho */}
                            {isDelivery ? (
                              <div className="mt-1.5 flex items-center gap-1 text-[11px] text-amber-900 bg-amber-50/90 px-2 py-1 rounded-lg border border-amber-200">
                                <Truck className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span className="truncate font-semibold">
                                  {pedido.direccion_entrega || 'Envío a domicilio'}
                                </span>
                              </div>
                            ) : (
                              <div className="mt-1 flex items-center gap-1 text-[11px] text-stone-600 bg-stone-100 px-2 py-0.5 rounded-lg border border-stone-200">
                                <span className="font-semibold">🏬 Retiro en Taller</span>
                              </div>
                            )}
                          </div>

                          <div className="space-y-1 bg-canvas/60 p-2 rounded-xl text-[11px] text-chocolate-700">
                            {pedido.items.map((item, i) => (
                              <p key={i} className="truncate font-medium">
                                • {item.receta_nombre} (x{item.cantidad})
                              </p>
                            ))}
                          </div>

                          <div className="flex items-center justify-between text-xs pt-1 border-t border-trigo-100">
                            {pedido.saldo_pendiente > 0 ? (
                              <span className="text-frambuesa-600 font-bold text-[11px]">
                                Saldo: {formatCurrency(pedido.saldo_pendiente)}
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-bold text-[11px]">
                                Pagado 100%
                              </span>
                            )}

                            <span className="text-[10px] text-green-700 font-semibold bg-green-50 px-1.5 py-0.5 rounded">
                              Stock Descontado ✓
                            </span>
                          </div>

                          {/* Botones */}
                          <div className="grid grid-cols-2 gap-1.5 pt-1">
                            <button
                              onClick={() => setSelectedPedido(pedido)}
                              className="py-1.5 px-2 rounded-lg bg-chocolate-700 hover:bg-chocolate-800 text-white text-[11px] font-bold text-center transition-colors"
                            >
                              Ver / Gestionar
                            </button>

                            {pedido.saldo_pendiente > 0 ? (
                              <button
                                onClick={() => setPaymentPedido(pedido)}
                                className="py-1.5 px-2 rounded-lg bg-frambuesa-500 hover:bg-frambuesa-600 text-white text-[11px] font-bold text-center transition-colors"
                              >
                                Cobrar Saldo
                              </button>
                            ) : (
                              <button
                                onClick={() => generarPdfPedido(pedido)}
                                className="py-1.5 px-2 rounded-lg bg-white border border-trigo-300 hover:bg-crema text-chocolate-700 text-[11px] font-bold text-center transition-colors"
                              >
                                Factura PDF
                              </button>
                            )}
                          </div>

                          {/* Botón de Edición Exclusivo para Confirmados */}
                          {pedido.estado === 'confirmado' && (
                            <button
                              type="button"
                              onClick={() => setEditingPedido(pedido)}
                              className="w-full py-1.5 px-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold text-center transition-colors flex items-center justify-center gap-1.5 shadow-xs"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Editar Pedido</span>
                            </button>
                          )}

                          {/* Acciones Rápidas de Logística (Para Delivery) */}
                          {isDelivery && (
                            <div className="p-2 rounded-xl bg-amber-50/80 border border-amber-200 space-y-1.5">
                              <div className="flex items-center justify-between text-[10px] font-extrabold text-amber-900 uppercase tracking-wider">
                                <span className="flex items-center gap-1">
                                  <Truck className="w-3 h-3 text-amber-700" /> Logística de Entrega
                                </span>
                                {pedido.costo_delivery ? (
                                  <span>Flete: {formatCurrency(pedido.costo_delivery)}</span>
                                ) : null}
                              </div>

                              <div className="grid grid-cols-3 gap-1">
                                <a
                                  href={mapsUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Abrir mapa en Google Maps"
                                  className="min-h-[36px] py-1 px-1.5 rounded-lg bg-white hover:bg-amber-100 text-stone-700 border border-amber-200 font-bold flex items-center justify-center gap-1 transition text-center shadow-xs"
                                >
                                  <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                                  <span className="text-[10px]">GPS Maps</span>
                                </a>

                                <a
                                  href={driverWaUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Despachar a Chofer con balance y cuidados"
                                  className="min-h-[36px] py-1 px-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-1 transition text-center shadow-xs"
                                >
                                  <Send className="w-3.5 h-3.5 shrink-0" />
                                  <span className="text-[10px]">A Chofer</span>
                                </a>

                                <button
                                  type="button"
                                  onClick={() => setCareCardPedido(pedido)}
                                  title="Ver e Imprimir Cuidados del Pastel"
                                  className="min-h-[36px] py-1 px-1.5 rounded-lg bg-amber-800 hover:bg-amber-900 text-white font-bold flex items-center justify-center gap-1 transition text-center shadow-xs"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                                  <span className="text-[10px]">Cuidados</span>
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Acciones Rápidas: WhatsApp, Ticket Térmico y Eliminar */}
                          <div className="flex items-center gap-1.5 pt-1 border-t border-trigo-100">
                            <a
                              href={generateOrderWhatsAppUrl(pedido)}
                              target="_blank"
                              rel="noreferrer"
                              title="Enviar por WhatsApp al Cliente"
                              className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors flex items-center justify-center flex-1"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span className="text-[10px] font-bold ml-1">WhatsApp</span>
                            </a>

                            <button
                              type="button"
                              onClick={() => setPrintTicketPedido(pedido)}
                              title="Imprimir comanda / ticket térmico"
                              className="p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors flex items-center justify-center flex-1"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span className="text-[10px] font-bold ml-1">Ticket POS</span>
                            </button>

                            {!isDelivery && (
                              <button
                                type="button"
                                onClick={() => setCareCardPedido(pedido)}
                                title="Etiqueta de Cuidados para el Cliente"
                                className="p-1.5 rounded-lg bg-amber-100 text-amber-800 hover:bg-amber-200 transition-colors"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setDeletePedido(pedido)}
                              title="Eliminar pedido y devolver a inventario (Requiere Admin/Coadmin)"
                              className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 hover:text-rose-800 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* VISTA TABLA LISTADO */}
      {viewMode === 'table' && (
        <div className="bg-white rounded-3xl border border-trigo-200 shadow-warm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-panadero">
              <thead className="bg-crema text-chocolate-800 font-bold uppercase tracking-wider border-b border-trigo-200">
                <tr>
                  <th className="py-3.5 px-4">Factura / Fecha</th>
                  <th className="py-3.5 px-4">Cliente & Contacto</th>
                  <th className="py-3.5 px-4">Entrega</th>
                  <th className="py-3.5 px-4">Productos</th>
                  <th className="py-3.5 px-4 text-right">Total</th>
                  <th className="py-3.5 px-4 text-right">Anticipo</th>
                  <th className="py-3.5 px-4 text-right">Saldo</th>
                  <th className="py-3.5 px-4 text-center">Estado</th>
                  <th className="py-3.5 px-4 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-trigo-100">
                {filteredPedidos.map((p) => (
                  <tr key={p.id} className="hover:bg-crema/20">
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="font-bold text-chocolate-900 block">{p.numero_factura}</span>
                      <span className="text-gray-400 text-[11px]">{formatDate(p.fecha_pedido)}</span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-bold text-chocolate-900 block">{p.cliente_nombre}</span>
                      <span className="text-gray-500 text-[11px]">{p.cliente_telefono}</span>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="font-medium text-chocolate-800 block">
                        {formatDate(p.fecha_entrega)}
                      </span>
                      <span className="text-gray-500 text-[11px] block">{p.hora_entrega}</span>
                      {(p.tipo_despacho === 'delivery' || p.tipo_entrega === 'domicilio') ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 bg-amber-100 px-1.5 py-0.5 rounded mt-0.5 border border-amber-200">
                          <Truck className="w-3 h-3 text-amber-700" /> Delivery
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-stone-600 bg-stone-100 px-1.5 py-0.5 rounded mt-0.5 border border-stone-200">
                          🏬 Retiro
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 max-w-xs truncate text-chocolate-700">
                      {p.items.map((i) => `${i.receta_nombre} (x${i.cantidad})`).join(', ')}
                    </td>
                    <td className="py-3.5 px-4 text-right font-extrabold text-chocolate-900 whitespace-nowrap">
                      {formatCurrency(p.total)}
                    </td>
                    <td className="py-3.5 px-4 text-right text-emerald-700 font-bold whitespace-nowrap">
                      {formatCurrency(p.anticipo_pagado)}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      {p.saldo_pendiente > 0 ? (
                        <span className="font-extrabold text-frambuesa-600">
                          {formatCurrency(p.saldo_pendiente)}
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-bold">¡Pagado!</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      <Badge
                        variant={
                          p.estado === 'entregado'
                            ? 'frambuesa'
                            : p.estado === 'listo'
                            ? 'success'
                            : p.estado === 'en_produccion'
                            ? 'info'
                            : 'warning'
                        }
                        size="sm"
                      >
                        {p.estado.toUpperCase()}
                      </Badge>
                    </td>
                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          onClick={() => setSelectedPedido(p)}
                          className="px-2.5 py-1 rounded-lg bg-chocolate-700 hover:bg-chocolate-800 text-white font-bold text-xs"
                        >
                          Ver
                        </button>

                        {p.estado === 'confirmado' && (
                          <button
                            onClick={() => setEditingPedido(p)}
                            title="Editar pedido antes de producción"
                            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs flex items-center gap-1 shadow-xs"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>
                        )}

                        {(p.tipo_despacho === 'delivery' || p.tipo_entrega === 'domicilio') && (
                          <>
                            <a
                              href={getGoogleMapsUrl(p.direccion_entrega || '', p.punto_referencia, p.maps_url)}
                              target="_blank"
                              rel="noreferrer"
                              title="Navegación GPS Google Maps"
                              className="p-1.5 rounded-lg bg-amber-50 text-rose-600 hover:bg-amber-100 transition-colors border border-amber-200"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                            </a>
                            <a
                              href={generateDriverWhatsAppMessage(p.repartidor_telefono || '', p, { nombre: p.cliente_nombre, telefono: p.cliente_telefono })}
                              target="_blank"
                              rel="noreferrer"
                              title="Despachar a Chofer vía WhatsApp"
                              className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors border border-emerald-200"
                            >
                              <Send className="w-3.5 h-3.5" />
                            </a>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => setCareCardPedido(p)}
                          title="Guía y Etiqueta de Cuidados"
                          className="p-1.5 rounded-lg bg-amber-800 text-white hover:bg-amber-900 transition-colors"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                        </button>

                        <a
                          href={generateOrderWhatsAppUrl(p)}
                          target="_blank"
                          rel="noreferrer"
                          title="Enviar por WhatsApp al Cliente"
                          className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => setPrintTicketPedido(p)}
                          title="Ticket Térmico POS"
                          className="p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => generarPdfPedido(p)}
                          title="PDF Factura"
                          className="p-1.5 rounded-lg border border-trigo-300 hover:bg-crema text-chocolate-700"
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletePedido(p)}
                          title="Eliminar pedido y devolver a inventario (Requiere Admin/Coadmin)"
                          className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modales */}
      {selectedPedido && (
        <OrderDetailModal
          isOpen={!!selectedPedido}
          onClose={() => setSelectedPedido(null)}
          pedido={selectedPedido}
          onChangeStatus={pedidos.cambiarEstadoPedido}
          onEditPedido={(p) => {
            setSelectedPedido(null);
            setEditingPedido(p);
          }}
          onRequestPrintTicket={setPrintTicketPedido}
          onRequestCancel={setCancelPedido}
          onRequestDelete={setDeletePedido}
          onSavePayment={pedidos.registrarPago}
        />
      )}

      {editingPedido && (
        <OrderEditModal
          isOpen={!!editingPedido}
          onClose={() => setEditingPedido(null)}
          pedido={editingPedido}
        />
      )}

      {paymentPedido && (
        <PaymentRecordModal
          isOpen={!!paymentPedido}
          onClose={() => setPaymentPedido(null)}
          pedido={paymentPedido}
          onSavePayment={pedidos.registrarPago}
        />
      )}

      {printTicketPedido && (
        <PrintTicketModal
          isOpen={!!printTicketPedido}
          onClose={() => setPrintTicketPedido(null)}
          pedido={printTicketPedido}
        />
      )}

      {cancelPedido && (
        <OrderCancellationDialog
          isOpen={!!cancelPedido}
          onClose={() => setCancelPedido(null)}
          pedido={cancelPedido}
          recetas={recetas}
          insumosMap={insumosMap}
          onConfirmCancellation={pedidos.cancelarPedidoConResolucion}
        />
      )}

      {deletePedido && (
        <OrderDeleteDialog
          isOpen={!!deletePedido}
          onClose={() => setDeletePedido(null)}
          pedido={deletePedido}
          recetas={recetas}
          insumosMap={insumosMap}
          onConfirmDelete={pedidos.eliminarPedido}
        />
      )}

      {/* Modal Guía y Etiqueta de Cuidados */}
      {careCardPedido && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in print:p-0 print:bg-white">
          <div className="relative max-w-sm w-full">
            <CakeCareCard
              pedidoId={careCardPedido.numero_factura}
              clienteNombre={careCardPedido.cliente_nombre}
              nombrePastel={careCardPedido.items.map((i) => i.receta_nombre).join(', ') || 'Pastel Artesanal'}
              fechaEntrega={formatDate(careCardPedido.fecha_entrega)}
              onClose={() => setCareCardPedido(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
};
