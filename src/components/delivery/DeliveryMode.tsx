import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useApp } from '../../context/AppContext';
import { Pedido } from '../../types';
import {
  Truck,
  MapPin,
  Navigation,
  Phone,
  MessageSquare,
  CheckCircle2,
  Clock,
  DollarSign,
  AlertTriangle,
  Search,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  Snowflake,
  Car,
  User,
  Check,
  X,
  Sparkles,
  Route,
  Share2,
  Copy,
  ChevronRight,
  Radio,
  Camera,
  Bell,
  KeyRound,
  Loader2,
  Image as ImageIcon,
} from 'lucide-react';
import { formatCurrency, formatDate, formatDisplayTamano } from '../../utils/formatters';
import {
  getGoogleMapsUrl,
  getWazeUrl,
  generateClientDeliveryNotificationUrl,
  generateArrivingSoonWhatsAppUrl,
  generateOrderDeliveryPin,
  buildPublicTrackingUrl,
  calcularTarifaDeliveryEscalonada,
  calcularTarifaPorDistancia,
  DeliveryPricingConfig,
  getSavedDeliveryPricingConfig,
} from '../../utils/deliveryHelper';
import {
  extractCoordsFromPedido,
  getSavedWorkshopCoords,
  WorkshopLocation,
} from '../../utils/routeOptimizer';
import { CakeCareCard } from './CakeCareCard';
import { LocationGoogleMapsModal } from '../quotes/LocationGoogleMapsModal';
import { DeliveryRoutePlanner } from './DeliveryRoutePlanner';
import { getSupabaseClient } from '../../utils/supabaseClient';
import {
  saveDriverLiveLocationInSupabase,
  DriverLiveLocation,
  OrderDeliveryTrackingMeta,
  fetchAllDeliveryMetaFromSupabase,
  saveOrderDeliveryMetaInSupabase,
  uploadDeliveryPhotoToSupabase,
  fetchWorkshopLocationFromSupabase,
  fetchDeliveryPricingConfigFromSupabase,
} from '../../services/supabaseService';
import { isPedidoSemanaActual } from '../../utils/orderHelper';
import confetti from 'canvas-confetti';

type FilterType = 'pendientes' | 'en_camino' | 'entregados' | 'todos';

export const DeliveryMode: React.FC = () => {
  const { pedidos, zonasDelivery, currentUser, showToast, syncFromSupabase, isSyncing } = useApp();

  const [viewMode, setViewMode] = useState<'pedidos' | 'ruta'>('pedidos');
  const [isTransmittingGps, setIsTransmittingGps] = useState<boolean>(false);
  const [currentCoords, setCurrentCoords] = useState<{ lat: number; lng: number } | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const liveChannelRef = useRef<any>(null);
  const liveChannelSubscribedRef = useRef<boolean>(false);
  const lastSupabasePersistRef = useRef<number>(0);
  const enRutaIdsRef = useRef<number[]>([]);
  const latestPayloadRef = useRef<DriverLiveLocation | null>(null);

  const [filter, setFilter] = useState<FilterType>('pendientes');
  const [onlyMine, setOnlyMine] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [mostrarHistoricoEntregas, setMostrarHistoricoEntregas] = useState<boolean>(false);
  const [careModalPedido, setCareModalPedido] = useState<Pedido | null>(null);
  const [salidaModalPedido, setSalidaModalPedido] = useState<Pedido | null>(null);
  const [cobroModalPedido, setCobroModalPedido] = useState<Pedido | null>(null);
  const [mapModalPedido, setMapModalPedido] = useState<Pedido | null>(null);

  // Metadata de verificación (fotos de pastel en salida/entrega y PIN de entrega segura)
  const [deliveryMetaMap, setDeliveryMetaMap] = useState<Record<string, OrderDeliveryTrackingMeta>>({});
  const [workshopLocation, setWorkshopLocation] = useState<WorkshopLocation>(() =>
    getSavedWorkshopCoords()
  );
  const [pricingConfig, setPricingConfig] = useState<DeliveryPricingConfig>(() =>
    getSavedDeliveryPricingConfig()
  );
  const [uploadingPhotoKey, setUploadingPhotoKey] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState<string>('');
  const [previewPhotoModal, setPreviewPhotoModal] = useState<{ url: string; title: string } | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPhotoTargetRef = useRef<{ pedidoId: number; tipo: 'salida' | 'entrega' } | null>(null);

  // Cargar fotos, verificaciones PIN, ubicación del taller y tarifas/km desde Supabase
  useEffect(() => {
    let active = true;
    Promise.all([
      fetchAllDeliveryMetaFromSupabase(),
      fetchWorkshopLocationFromSupabase(),
      fetchDeliveryPricingConfigFromSupabase(),
    ]).then(([meta, ws, cfg]) => {
      if (!active) return;
      setDeliveryMetaMap(meta);
      if (ws) setWorkshopLocation(ws);
      if (cfg) setPricingConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  const triggerDeliveryPhotoCapture = (pedidoId: number, tipo: 'salida' | 'entrega') => {
    pendingPhotoTargetRef.current = { pedidoId, tipo };
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
      photoInputRef.current.click();
    }
  };

  const handleDeliveryPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = pendingPhotoTargetRef.current;
    if (!file || !target) return;

    const key = `${target.pedidoId}-${target.tipo}`;
    setUploadingPhotoKey(key);

    try {
      const uploaded = await uploadDeliveryPhotoToSupabase(file, target.pedidoId, target.tipo);
      if (!uploaded.success || !uploaded.url) {
        showToast('error', 'Error al subir foto', uploaded.error || 'No se pudo procesar la foto.');
        return;
      }

      const nowIso = new Date().toISOString();
      const patch: Partial<OrderDeliveryTrackingMeta> =
        target.tipo === 'salida'
          ? { fotoSalidaUrl: uploaded.url, fotoSalidaAt: nowIso }
          : { fotoEntregaUrl: uploaded.url, fotoEntregaAt: nowIso };

      const saved = await saveOrderDeliveryMetaInSupabase(target.pedidoId, patch);
      if (saved) {
        setDeliveryMetaMap((prev) => ({
          ...prev,
          [String(target.pedidoId)]: saved,
        }));
      }

      showToast(
        'success',
        target.tipo === 'salida' ? '📸 Foto de Salida Guardada' : '📸 Prueba de Entrega Guardada',
        target.tipo === 'salida'
          ? 'El cliente ya puede ver la foto de su pastel listo en su enlace de rastreo.'
          : 'La fotografía de entrega fue adjuntada al pedido.'
      );
    } finally {
      setUploadingPhotoKey(null);
      pendingPhotoTargetRef.current = null;
    }
  };

  // Registro local de pedidos que el chofer marcó como "En camino"
  const [enRutaIds, setEnRutaIds] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem('delicias_delivery_en_ruta');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    enRutaIdsRef.current = enRutaIds;
    localStorage.setItem('delicias_delivery_en_ruta', JSON.stringify(enRutaIds));

    // Si el GPS ya está activo y cambian los pedidos en ruta, actualizar inmediatamente
    if (isTransmittingGps && latestPayloadRef.current) {
      const updatedPayload: DriverLiveLocation = {
        ...latestPayloadRef.current,
        activePedidoIds: enRutaIds,
        timestamp: Date.now(),
        active: true,
      };
      latestPayloadRef.current = updatedPayload;
      if (liveChannelRef.current && liveChannelSubscribedRef.current) {
        liveChannelRef.current.send({
          type: 'broadcast',
          event: 'driver-location',
          payload: updatedPayload,
        });
      }
      void saveDriverLiveLocationInSupabase(updatedPayload);
    }
  }, [enRutaIds, isTransmittingGps]);

  // Lista base de pedidos con despacho o entrega a domicilio
  const deliveryPedidos = useMemo(() => {
    return pedidos.list.filter((p) => {
      const isDeliveryType =
        p.tipo_despacho === 'delivery' ||
        p.tipo_entrega === 'domicilio' ||
        Boolean(p.direccion_entrega && p.direccion_entrega.trim().length > 3);
      const notCancelled = p.estado !== 'cancelado';
      return isDeliveryType && notCancelled;
    });
  }, [pedidos.list]);

  // Filtrado por chofer asignado y búsqueda
  const filteredList = useMemo(() => {
    let list = deliveryPedidos;

    // Filtro por chofer si aplica
    if (onlyMine && currentUser?.nombre_completo) {
      const driverName = currentUser.nombre_completo.toLowerCase();
      const driverUser = currentUser.username.toLowerCase();
      const hasMine = list.some(
        (p) =>
          (p.repartidor_nombre && p.repartidor_nombre.toLowerCase().includes(driverName)) ||
          (p.repartidor_nombre && p.repartidor_nombre.toLowerCase().includes(driverUser))
      );
      // Solo filtrar estrictamente si hay al menos uno asignado a este chofer; si no, mostrar todos
      if (hasMine) {
        list = list.filter(
          (p) =>
            (p.repartidor_nombre && p.repartidor_nombre.toLowerCase().includes(driverName)) ||
            (p.repartidor_nombre && p.repartidor_nombre.toLowerCase().includes(driverUser))
        );
      }
    }

    // Filtro por término de búsqueda
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      list = list.filter(
        (p) =>
          p.numero_factura.toLowerCase().includes(q) ||
          p.cliente_nombre.toLowerCase().includes(q) ||
          p.cliente_telefono.includes(q) ||
          (p.direccion_entrega && p.direccion_entrega.toLowerCase().includes(q)) ||
          (p.punto_referencia && p.punto_referencia.toLowerCase().includes(q))
      );
    }

    // Limpieza semanal automática de pedidos entregados:
    // Ocultar pedidos entregados de semanas anteriores (> 7 días) salvo si se busca o se habilita ver historial
    const isSearchActive = searchTerm.trim().length > 0;
    if (!mostrarHistoricoEntregas && !isSearchActive) {
      list = list.filter((p) => isPedidoSemanaActual(p));
    }

    // Filtro por estado
    switch (filter) {
      case 'pendientes':
        return list.filter((p) => p.estado !== 'entregado' && !enRutaIds.includes(p.id));
      case 'en_camino':
        return list.filter((p) => p.estado !== 'entregado' && enRutaIds.includes(p.id));
      case 'entregados':
        return list.filter((p) => p.estado === 'entregado');
      case 'todos':
      default:
        return list;
    }
  }, [deliveryPedidos, onlyMine, currentUser, searchTerm, filter, enRutaIds, mostrarHistoricoEntregas]);

  // Conteo de pedidos entregados archivados (> 7 días)
  const historicosEntregasCount = useMemo(() => {
    return deliveryPedidos.filter((p) => p.estado === 'entregado' && !isPedidoSemanaActual(p)).length;
  }, [deliveryPedidos]);

  // Contadores para chips superiores
  const counts = useMemo(() => {
    const pendientes = deliveryPedidos.filter((p) => p.estado !== 'entregado' && !enRutaIds.includes(p.id)).length;
    const enCamino = deliveryPedidos.filter((p) => p.estado !== 'entregado' && enRutaIds.includes(p.id)).length;
    const entregados = deliveryPedidos.filter(
      (p) => p.estado === 'entregado' && (mostrarHistoricoEntregas || isPedidoSemanaActual(p))
    ).length;
    const total = deliveryPedidos.filter(
      (p) => mostrarHistoricoEntregas || isPedidoSemanaActual(p)
    ).length;
    return { pendientes, enCamino, entregados, historicos: historicosEntregasCount, total };
  }, [deliveryPedidos, enRutaIds, mostrarHistoricoEntregas, historicosEntregasCount]);

  const publishDriverLocation = useCallback(
    (payload: DriverLiveLocation, forcePersist = false) => {
      latestPayloadRef.current = payload;

      // 1. Broadcast en tiempo real sobre el canal suscrito
      try {
        if (liveChannelRef.current && liveChannelSubscribedRef.current) {
          liveChannelRef.current.send({
            type: 'broadcast',
            event: 'driver-location',
            payload,
          });
        }
      } catch (_) {}

      // 2. Respaldo en localStorage del mismo dispositivo
      try {
        localStorage.setItem('delicias_driver_live_coords', JSON.stringify(payload));
      } catch (_) {}

      // 3. Persistencia en Supabase (inmediata o cada 6 segundos) para clientes que abran el enlace después
      const now = Date.now();
      if (forcePersist || now - lastSupabasePersistRef.current >= 6000) {
        lastSupabasePersistRef.current = now;
        void saveDriverLiveLocationInSupabase(payload);
      }
    },
    []
  );

  // Transmisión de ubicación GPS en tiempo real para los clientes
  const startGpsTransmission = (extraPedidoId?: number) => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      showToast('error', 'GPS no disponible', 'Tu navegador o dispositivo no soporta geolocalización GPS.');
      return;
    }

    const activeIds = extraPedidoId
      ? Array.from(new Set([...enRutaIdsRef.current, extraPedidoId]))
      : enRutaIdsRef.current;

    // Suscribir un único canal Realtime para broadcast
    const client = getSupabaseClient();
    if (client && !liveChannelRef.current) {
      const channel = client.channel('delicias-live-tracking', {
        config: { broadcast: { self: false } },
      });
      liveChannelRef.current = channel;
      channel.subscribe((status: string) => {
        liveChannelSubscribedRef.current = status === 'SUBSCRIBED';
        if (status === 'SUBSCRIBED' && latestPayloadRef.current) {
          channel.send({
            type: 'broadcast',
            event: 'driver-location',
            payload: latestPayloadRef.current,
          });
        }
      });
    }

    if (gpsWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }

    setIsTransmittingGps(true);
    let isFirstFix = true;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCurrentCoords(coords);

        const speedKmh =
          typeof pos.coords.speed === 'number' && !isNaN(pos.coords.speed) && pos.coords.speed >= 0
            ? Math.round(pos.coords.speed * 3.6)
            : null;

        const payload: DriverLiveLocation = {
          driverId: currentUser?.id,
          driverName: currentUser?.nombre_completo || currentUser?.username || 'Repartidor Delicias',
          lat: coords.lat,
          lng: coords.lng,
          heading: pos.coords.heading ?? null,
          speedKmh,
          timestamp: Date.now(),
          activePedidoIds: enRutaIdsRef.current.length > 0 ? enRutaIdsRef.current : activeIds,
          active: true,
        };

        publishDriverLocation(payload, isFirstFix);
        isFirstFix = false;
      },
      (err) => {
        console.warn('Aviso de GPS:', err.message);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 4000,
        timeout: 12000,
      }
    );

    gpsWatchIdRef.current = id;
    showToast('success', '📡 GPS en Vivo Activado', 'Tus clientes ahora pueden ver tu ruta y ubicación en el mapa en tiempo real.');
  };

  const stopGpsTransmission = () => {
    if (gpsWatchIdRef.current !== null && typeof window !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
    if (latestPayloadRef.current) {
      const inactivePayload: DriverLiveLocation = {
        ...latestPayloadRef.current,
        active: false,
        timestamp: Date.now(),
      };
      void saveDriverLiveLocationInSupabase(inactivePayload);
    }
    const client = getSupabaseClient();
    if (client && liveChannelRef.current) {
      client.removeChannel(liveChannelRef.current);
      liveChannelRef.current = null;
      liveChannelSubscribedRef.current = false;
    }
    setIsTransmittingGps(false);
    showToast('info', 'GPS en Vivo Pausado', 'Se detuvo la transmisión de coordenadas a los clientes.');
  };

  useEffect(() => {
    return () => {
      if (gpsWatchIdRef.current !== null && typeof window !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
      const client = getSupabaseClient();
      if (client && liveChannelRef.current) {
        client.removeChannel(liveChannelRef.current);
        liveChannelRef.current = null;
        liveChannelSubscribedRef.current = false;
      }
    };
  }, []);

  // Manejador para marcar "Salir a Entregar" (exige Foto Inicial del producto antes de salir)
  const ejecutarInicioRuta = (pedido: Pedido) => {
    if (!enRutaIds.includes(pedido.id)) {
      const updatedIds = [...enRutaIds, pedido.id];
      enRutaIdsRef.current = updatedIds;
      setEnRutaIds(updatedIds);
    }
    // Si el pedido no estaba en listo, actualizar estado a listo para que cocina y el cliente vean que salió
    if (pedido.estado === 'confirmado' || pedido.estado === 'en_produccion') {
      pedidos.cambiarEstadoPedido(pedido.id, 'listo');
    }
    if (!isTransmittingGps) {
      startGpsTransmission(pedido.id);
    }
    setSalidaModalPedido(null);
    showToast('info', '¡Ruta Iniciada!', `Foto verificada. Vas en camino a entregar el pedido #${pedido.numero_factura}.`);
  };

  const handleIniciarRuta = (pedido: Pedido) => {
    const hasSalidaPhoto = Boolean(deliveryMetaMap[String(pedido.id)]?.fotoSalidaUrl);
    if (!hasSalidaPhoto) {
      setSalidaModalPedido(pedido);
      return;
    }
    ejecutarInicioRuta(pedido);
  };

  // Mientras el modal de confirmación está abierto, refrescar cada 5s por si el cliente desactiva/activa el PIN
  useEffect(() => {
    if (!cobroModalPedido) return;
    const timer = window.setInterval(() => {
      void fetchAllDeliveryMetaFromSupabase().then((meta) => {
        if (meta) setDeliveryMetaMap(meta);
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [cobroModalPedido]);

  // Manejador para completar la entrega (abre modal de confirmación y sincroniza preferencia de PIN del cliente)
  const handleConfirmarEntrega = (pedido: Pedido) => {
    setPinInput('');
    setCobroModalPedido(pedido);
    // Refrescar metadata desde Supabase por si el cliente activó o desactivó su PIN hace segundos
    void fetchAllDeliveryMetaFromSupabase().then((meta) => {
      if (meta) setDeliveryMetaMap(meta);
    });
  };

  const persistPinVerificationIfMatched = async (pedido: Pedido) => {
    const expectedPin = generateOrderDeliveryPin(pedido.id, pedido.numero_factura);
    const cleaned = pinInput.replace(/\D/g, '').trim();
    if (cleaned === expectedPin) {
      const saved = await saveOrderDeliveryMetaInSupabase(pedido.id, {
        pinEntrega: expectedPin,
        pinVerificado: true,
        pinVerificadoAt: new Date().toISOString(),
        pinVerificadoPor: currentUser?.nombre_completo || currentUser?.username || 'Repartidor',
      });
      if (saved) {
        setDeliveryMetaMap((prev) => ({ ...prev, [String(pedido.id)]: saved }));
      }
      return true;
    }
    return false;
  };

  const isPinValidForPedido = (pedido: Pedido): boolean => {
    const meta = deliveryMetaMap[String(pedido.id)];
    if (meta?.pinVerificado || meta?.pinDesactivadoPorCliente) return true;
    const expectedPin = generateOrderDeliveryPin(pedido.id, pedido.numero_factura);
    const cleaned = pinInput.replace(/\D/g, '').trim();
    return cleaned.length === 4 && cleaned === expectedPin;
  };

  const finalizarEntrega = async (pedidoId: number) => {
    const target = deliveryPedidos.find((p) => p.id === pedidoId) || cobroModalPedido;
    const hasSalidaPhoto = Boolean(deliveryMetaMap[String(pedidoId)]?.fotoSalidaUrl);
    if (!hasSalidaPhoto) {
      showToast(
        'error',
        '📸 Foto Inicial Obligatoria',
        'Falta la foto de salida del producto. Tómala antes de cerrar la entrega.'
      );
      return;
    }

    const hasDeliveryPhoto = Boolean(deliveryMetaMap[String(pedidoId)]?.fotoEntregaUrl);
    if (!hasDeliveryPhoto) {
      showToast(
        'error',
        '📸 Foto de Entrega Obligatoria',
        'Debes tomar una foto del pedido entregado antes de finalizar la entrega.'
      );
      return;
    }

    if (!target || !isPinValidForPedido(target)) {
      showToast(
        'error',
        '🔑 PIN del Cliente Obligatorio',
        'Ingresa el código PIN correcto de 4 dígitos del cliente para poder confirmar la entrega.'
      );
      return;
    }

    await persistPinVerificationIfMatched(target);

    pedidos.cambiarEstadoPedido(pedidoId, 'entregado');
    setEnRutaIds((prev) => prev.filter((id) => id !== pedidoId));
    setCobroModalPedido(null);
    setPinInput('');
    showToast(
      'success',
      '¡Entrega Verificada con Fotos y PIN!',
      'Las fotos de salida/entrega y el PIN del cliente fueron validados correctamente.'
    );
    try {
      confetti({ particleCount: 70, spread: 60, origin: { y: 0.7 } });
    } catch {}
  };

  const finalizarEntregaConCobro = async (pedido: Pedido) => {
    const hasSalidaPhoto = Boolean(deliveryMetaMap[String(pedido.id)]?.fotoSalidaUrl);
    const hasDeliveryPhoto = Boolean(deliveryMetaMap[String(pedido.id)]?.fotoEntregaUrl);
    const hasValidPin = isPinValidForPedido(pedido);

    if (!hasSalidaPhoto || !hasDeliveryPhoto || !hasValidPin) {
      showToast(
        'error',
        '🔒 Verificación Incompleta',
        !hasSalidaPhoto
          ? 'Falta la foto inicial de salida del producto.'
          : !hasDeliveryPhoto
          ? 'Falta la foto de confirmación de entrega.'
          : 'Debes ingresar el PIN correcto de 4 dígitos del cliente antes de registrar el cobro.'
      );
      return;
    }

    const flete = Number(pedido.costo_delivery ?? pedido.costo_envio ?? 0);
    const saldo = Number(pedido.saldo_pendiente ?? 0);
    const totalCobro = saldo + (pedido.cobro_delivery_al_recibir ? flete : 0);

    if (saldo > 0) {
      pedidos.registrarPago(
        pedido.id,
        saldo,
        'efectivo',
        `Cobro en efectivo contra entrega por repartidor (${currentUser?.nombre_completo || 'Delivery'})`,
        'saldo_50',
        'Efectivo'
      );
    }

    await finalizarEntrega(pedido.id);
    if (totalCobro > 0) {
      showToast('success', '¡Cobro y Entrega Registrados!', `Se registró el cobro de ${formatCurrency(totalCobro)} en efectivo.`);
    }
  };

  const handleReabrir = (pedidoId: number) => {
    pedidos.cambiarEstadoPedido(pedidoId, 'listo');
    setEnRutaIds((prev) => [...prev, pedidoId]);
    showToast('info', 'Pedido Reabierto', 'El estado volvió a pendiente de entrega.');
  };

  return (
    <div className="space-y-4 animate-fade-in pb-12 select-none">
      {/* 1. Barra Superior del Chofer */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-trigo-200 shadow-sm">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-trigo-100">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-frambuesa-600 text-white flex items-center justify-center shadow-warm shrink-0">
              <Truck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black text-chocolate-900 tracking-tight font-serif">
                  Modo Delivery
                </h1>
                <span className="flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  En Servicio
                </span>
              </div>
              <p className="text-xs text-chocolate-600 font-medium">
                Chofer: <strong className="text-chocolate-900">{currentUser?.nombre_completo || currentUser?.username || 'Repartidor'}</strong>
              </p>
            </div>
          </div>

          {/* Toggle Mis Asignados vs Todos */}
          <div className="flex items-center gap-1.5 self-stretch sm:self-auto bg-canvas p-1 rounded-2xl border border-trigo-200 text-xs font-bold">
            <button
              type="button"
              onClick={() => setOnlyMine(true)}
              className={`flex-1 sm:flex-none px-3 py-1.5 rounded-xl transition-all ${
                onlyMine ? 'bg-chocolate-700 text-white shadow-sm' : 'text-chocolate-600 hover:bg-crema'
              }`}
            >
              Mis Envíos
            </button>
            <button
              type="button"
              onClick={() => setOnlyMine(false)}
              className={`flex-1 sm:flex-none px-3 py-1.5 rounded-xl transition-all ${
                !onlyMine ? 'bg-chocolate-700 text-white shadow-sm' : 'text-chocolate-600 hover:bg-crema'
              }`}
            >
              Todos ({counts.total})
            </button>
            {/* Botón de Transmisión GPS en Vivo (WebSockets Broadcast a Clientes) */}
            <button
              type="button"
              onClick={() => (isTransmittingGps ? stopGpsTransmission() : startGpsTransmission())}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer ${
                isTransmittingGps
                  ? 'bg-emerald-600 text-white shadow-emerald-600/25 ring-2 ring-emerald-300'
                  : 'bg-canvas hover:bg-crema border border-trigo-200 text-chocolate-700'
              }`}
              title={
                isTransmittingGps
                  ? 'GPS transmitiendo en tiempo real a los clientes (clic para pausar)'
                  : 'Activar GPS en tiempo real para que los clientes vean tu trayecto en el mapa'
              }
            >
              <span className="relative flex h-2 w-2">
                <span
                  className={`absolute inline-flex h-full w-full rounded-full ${
                    isTransmittingGps ? 'bg-white animate-ping opacity-75' : 'bg-gray-400'
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    isTransmittingGps ? 'bg-white' : 'bg-gray-500'
                  }`}
                />
              </span>
              <span className="hidden sm:inline">
                {isTransmittingGps ? 'GPS en Vivo' : 'Activar GPS'}
              </span>
              <span className="sm:hidden">{isTransmittingGps ? 'GPS ●' : 'GPS'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                syncFromSupabase(false);
                showToast('info', 'Sincronizando', 'Actualizando entregas desde la nube...');
              }}
              disabled={isSyncing}
              className="p-1.5 rounded-xl border border-trigo-200 hover:bg-stone-100 text-chocolate-700 transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Refrescar y sincronizar entregas"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-chocolate-600 ${isSyncing ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline text-[11px] font-bold">Refrescar</span>
            </button>
          </div>
        </div>

        {/* Banner de Cuidados Rápidos durante Conducción */}
        <div className="mt-3 bg-amber-50 border border-amber-200 rounded-2xl p-2.5 sm:p-3 flex items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2 overflow-hidden">
            <div className="p-1.5 rounded-xl bg-amber-200/80 text-amber-800 shrink-0">
              <Snowflake className="w-4 h-4 animate-spin-slow" />
            </div>
            <p className="text-[11px] sm:text-xs font-medium truncate">
              <strong>Recordatorio:</strong> A/C encendido • Pastel en piso copiloto • No frenar brusco.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCareModalPedido(deliveryPedidos[0] || null)}
            className="shrink-0 px-2.5 py-1 bg-amber-200/80 hover:bg-amber-300 text-amber-900 font-bold rounded-xl text-[11px] transition-colors flex items-center gap-1"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-rose-600" />
            <span className="hidden sm:inline">Guía de Cuidados</span>
            <span className="sm:hidden">Cuidados</span>
          </button>
        </div>

        {/* Buscador Rápido */}
        <div className="mt-3 relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-chocolate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por cliente, factura o dirección..."
            className="w-full pl-10 pr-10 py-2.5 bg-canvas rounded-2xl border border-trigo-200 text-xs sm:text-sm text-chocolate-900 placeholder:text-chocolate-400 focus:outline-none focus:ring-2 focus:ring-frambuesa-500 font-medium"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-chocolate-400 hover:text-chocolate-700"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Selector de Modo: Lista de Entregas vs Ruta Inteligente Multi-Parada */}
        <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-trigo-100">
          <button
            type="button"
            onClick={() => setViewMode('pedidos')}
            className={`py-2 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              viewMode === 'pedidos'
                ? 'bg-chocolate-700 text-white shadow-sm'
                : 'bg-canvas text-chocolate-700 hover:bg-crema border border-trigo-200'
            }`}
          >
            <Truck className="w-4 h-4" />
            <span>Lista de Pedidos ({counts.pendientes + counts.enCamino})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('ruta')}
            className={`py-2 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              viewMode === 'ruta'
                ? 'bg-frambuesa-600 text-white shadow-sm ring-2 ring-frambuesa-300'
                : 'bg-canvas text-chocolate-700 hover:bg-crema border border-trigo-200'
            }`}
          >
            <Route className="w-4 h-4" />
            <span>Ruta Inteligente (TSP)</span>
          </button>
        </div>
      </div>

      {/* VISTA 1: PLANIFICADOR DE RUTA ÓPTIMA CON MAPA INTERACTIVO Y ALGORITMO 2-OPT */}
      {viewMode === 'ruta' ? (
        <DeliveryRoutePlanner
          pedidos={deliveryPedidos.filter((p) => p.estado !== 'entregado')}
          liveDriverCoords={currentCoords}
          onMarkAsDelivered={handleConfirmarEntrega}
          onStartRoute={(id) => {
            const p = deliveryPedidos.find((item) => item.id === id);
            if (p) handleIniciarRuta(p);
          }}
          onOpenLocationModal={(p) => setMapModalPedido(p)}
        />
      ) : (
        <>
          {/* Banner de Acceso Rápido a Ruta Óptima cuando hay 2 o más entregas activas */}
          {counts.pendientes + counts.enCamino >= 2 && (
            <div
              onClick={() => setViewMode('ruta')}
              className="p-3.5 rounded-3xl bg-chocolate-900 text-white cursor-pointer shadow-md hover:bg-black transition-all flex items-center justify-between group active:scale-[0.98] border border-chocolate-800"
            >
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-frambuesa-500/20 text-frambuesa-400 flex items-center justify-center shrink-0 border border-frambuesa-500/30">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-xs flex items-center gap-1.5">
                    <span>Optimizar Ruta de Entregas con Google Maps</span>
                    <span className="text-[10px] font-mono bg-frambuesa-500/30 text-rose-300 px-1.5 py-0.5 rounded-full">
                      {counts.pendientes + counts.enCamino} entregas
                    </span>
                  </h4>
                  <p className="text-[11px] text-stone-300">
                    Ahorra combustible y tiempo calculando la secuencia más rápida en Jarabacoa / La Vega
                  </p>
                </div>
              </div>
              <div className="flex items-center space-x-1 text-xs font-bold text-rose-300 group-hover:translate-x-1 transition-transform">
                <span>Ver Ruta</span>
                <ChevronRight className="w-4 h-4" />
              </div>
            </div>
          )}

      {/* 2. Chips / Filtros Táctiles Grandes */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => setFilter('pendientes')}
          className={`p-3 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
            filter === 'pendientes'
              ? 'bg-amber-500 text-white border-amber-600 shadow-md ring-2 ring-amber-300'
              : 'bg-white text-chocolate-800 border-trigo-200 hover:bg-amber-50/50'
          }`}
        >
          <span className="text-xl font-black">{counts.pendientes}</span>
          <span className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1">
            <Clock className="w-3 h-3" /> Por Entregar
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFilter('en_camino')}
          className={`p-3 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
            filter === 'en_camino'
              ? 'bg-sky-600 text-white border-sky-700 shadow-md ring-2 ring-sky-300'
              : 'bg-white text-chocolate-800 border-trigo-200 hover:bg-sky-50/50'
          }`}
        >
          <span className="text-xl font-black">{counts.enCamino}</span>
          <span className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1">
            <Truck className="w-3 h-3" /> En Camino
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFilter('entregados')}
          className={`p-3 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
            filter === 'entregados'
              ? 'bg-emerald-600 text-white border-emerald-700 shadow-md ring-2 ring-emerald-300'
              : 'bg-white text-chocolate-800 border-trigo-200 hover:bg-emerald-50/50'
          }`}
        >
          <span className="text-xl font-black">{counts.entregados}</span>
          <span className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" /> Entregados
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFilter('todos')}
          className={`p-3 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
            filter === 'todos'
              ? 'bg-chocolate-700 text-white border-chocolate-800 shadow-md ring-2 ring-chocolate-300'
              : 'bg-white text-chocolate-800 border-trigo-200 hover:bg-crema'
          }`}
        >
          <span className="text-xl font-black">{counts.total}</span>
          <span className="text-[11px] font-bold uppercase tracking-wider">Todos</span>
        </button>
      </div>

      {/* Banner de Limpieza Semanal de Entregas */}
      {historicosEntregasCount > 0 && (filter === 'entregados' || filter === 'todos') && !searchTerm && (
        <div className="bg-emerald-50/90 border border-emerald-200 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-emerald-950">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-xl bg-emerald-100 text-emerald-800 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <p className="text-[11px] sm:text-xs">
              <strong>Limpieza semanal activa:</strong>{' '}
              {mostrarHistoricoEntregas
                ? `Mostrando todo el historial de entregas (${historicosEntregasCount} anteriores incluidas).`
                : `Mostrando entregas de los últimos 7 días. Se ocultan ${historicosEntregasCount} entregas de semanas anteriores para despejar tu pantalla.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMostrarHistoricoEntregas(!mostrarHistoricoEntregas)}
            className="self-end sm:self-auto px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[11px] transition shadow-xs shrink-0 cursor-pointer"
          >
            {mostrarHistoricoEntregas ? 'Ocultar Anteriores' : `Ver Anteriores (${historicosEntregasCount})`}
          </button>
        </div>
      )}

      {/* 3. Lista de Tarjetas de Entrega (Mobile-First) */}
      <div className="space-y-3.5">
        {filteredList.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 text-center border border-trigo-200 shadow-sm">
            <div className="w-16 h-16 bg-amber-100 text-amber-800 rounded-full flex items-center justify-center mx-auto mb-3 shadow-inner">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-base font-bold text-chocolate-900 mb-1">
              {filter === 'pendientes'
                ? '¡Excelente trabajo! No hay entregas pendientes.'
                : filter === 'en_camino'
                ? 'No tienes ningún pedido marcado en camino actualmente.'
                : 'No se encontraron entregas con los filtros aplicados.'}
            </h3>
            <p className="text-xs text-chocolate-600 max-w-sm mx-auto mb-4">
              Revisa los demás filtros o actualiza la lista para ver nuevos despachos generados por el taller.
            </p>
            <button
              type="button"
              onClick={() => {
                setFilter('todos');
                setSearchTerm('');
              }}
              className="px-4 py-2 bg-chocolate-700 hover:bg-chocolate-800 text-white text-xs font-bold rounded-xl shadow-warm transition-all"
            >
              Ver Todas las Entregas
            </button>
          </div>
        ) : (
          filteredList.map((p) => {
            const isEnRuta = enRutaIds.includes(p.id) && p.estado !== 'entregado';
            const isEntregado = p.estado === 'entregado';
            const flete = Number(p.costo_delivery ?? p.costo_envio ?? 0);
            const saldo = Number(p.saldo_pendiente ?? 0);
            const fleteAlRecibir = Boolean(p.cobro_delivery_al_recibir);
            const totalACobrar = saldo + (fleteAlRecibir ? flete : 0);
            const escalaDelivery = calcularTarifaDeliveryEscalonada(0, Number(p.subtotal || 0));

            const mapsUrl =
              p.maps_url && (p.maps_url.startsWith('http://') || p.maps_url.startsWith('https://'))
                ? p.maps_url
                : getGoogleMapsUrl(p.direccion_entrega || '', p.punto_referencia, p.maps_url);

            const wazeUrl = getWazeUrl(p.direccion_entrega || '', p.maps_url);
            const clientNotifyWaUrl = generateClientDeliveryNotificationUrl(p);
            const arrivingSoonWaUrl = generateArrivingSoonWhatsAppUrl(p, 5);
            const orderMeta = deliveryMetaMap[String(p.id)];
            const isUploadingSalida = uploadingPhotoKey === `${p.id}-salida`;
            const isUploadingEntrega = uploadingPhotoKey === `${p.id}-entrega`;
            const pedidoCoords = extractCoordsFromPedido(p);
            const distanceEstimate = pedidoCoords
              ? calcularTarifaPorDistancia({
                  clientCoords: pedidoCoords,
                  workshopCoords: workshopLocation,
                  direccionEntrega: p.direccion_entrega,
                  subtotalPedido: Number(p.subtotal || 0),
                  config: pricingConfig,
                })
              : null;

            return (
              <div
                key={p.id}
                className={`bg-white rounded-3xl border-2 transition-all shadow-sm overflow-hidden ${
                  isEnRuta
                    ? 'border-sky-500 ring-2 ring-sky-200 shadow-md'
                    : isEntregado
                    ? 'border-emerald-200 bg-stone-50/50 opacity-90'
                    : 'border-trigo-200 hover:border-frambuesa-400'
                }`}
              >
                {/* Encabezado de la Tarjeta */}
                <div
                  className={`px-4 py-2.5 flex items-center justify-between gap-2 border-b ${
                    isEnRuta
                      ? 'bg-sky-600 text-white border-sky-700'
                      : isEntregado
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-200'
                      : 'bg-crema/80 text-chocolate-900 border-trigo-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-black text-sm sm:text-base">
                      #{p.numero_factura}
                    </span>
                    {isEnRuta && (
                      <span className="flex items-center gap-1 text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-white text-sky-800 shadow-sm animate-pulse">
                        <Truck className="w-3 h-3" /> En Camino
                      </span>
                    )}
                    {isEntregado && (
                      <span className="flex items-center gap-1 text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-600 text-white shadow-sm">
                        <Check className="w-3 h-3" /> Entregado
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 text-xs font-bold">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {formatDate(p.fecha_entrega)} • {p.hora_entrega || 'Hora convenida'}
                    </span>
                  </div>
                </div>

                <div className="p-4 sm:p-5 space-y-4">
                  {/* Cliente y Botones Gigantes de Contacto */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-bold text-chocolate-500 block">
                        Cliente
                      </span>
                      <h2 className="text-lg sm:text-xl font-black text-chocolate-900 font-serif leading-tight">
                        {p.cliente_nombre}
                      </h2>
                      <p className="text-xs text-chocolate-600 font-medium">
                        Tel: <span className="font-mono font-bold text-chocolate-900">{p.cliente_telefono}</span>
                      </p>
                    </div>

                    {/* Botones de Contacto Rápido */}
                    <div className="grid grid-cols-2 gap-2 w-full sm:w-auto">
                      <a
                        href={`tel:${p.cliente_telefono.replace(/\D/g, '')}`}
                        className="flex items-center justify-center gap-1.5 px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-warm active:scale-95 transition-all text-center"
                      >
                        <Phone className="w-4 h-4" />
                        <span>Llamar</span>
                      </a>

                      <a
                        href={clientNotifyWaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-1.5 px-4 py-3 rounded-2xl bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs sm:text-sm font-black shadow-warm active:scale-95 transition-all text-center"
                      >
                        <MessageSquare className="w-4 h-4" />
                        <span>Avisar WA</span>
                      </a>
                    </div>
                  </div>

                  {/* Fila de Compartir Enlace de Rastreo GPS en Vivo + Aviso 5 min */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <a
                      href={clientNotifyWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-w-[170px] flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold transition-all text-center shadow-2xs"
                      title="Enviar mensaje de WhatsApp al cliente con su enlace de rastreo en vivo"
                    >
                      <Share2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>📲 Enviar Rastreo al Cliente</span>
                    </a>
                    {!isEntregado && (
                      <a
                        href={arrivingSoonWaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void saveOrderDeliveryMetaInSupabase(p.id, {
                            ultimaAlertaCercaniaAt: new Date().toISOString(),
                          });
                        }}
                        className="py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold transition flex items-center gap-1.5 shadow-2xs"
                        title="Avisar por WhatsApp al cliente que estás a ~5 minutos"
                      >
                        <Bell className="w-3.5 h-3.5 text-amber-600" />
                        <span>Llegando (5 min)</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const trackingUrl = buildPublicTrackingUrl(p);
                        navigator.clipboard.writeText(trackingUrl);
                        showToast('success', 'Enlace Copiado', 'Enlace de rastreo público copiado al portapapeles.');
                      }}
                      className="py-2 px-2.5 rounded-xl bg-canvas hover:bg-crema text-chocolate-700 border border-trigo-200 text-xs font-bold transition flex items-center gap-1 cursor-pointer active:scale-95"
                      title="Copiar enlace de rastreo público para el cliente"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Copiar Link</span>
                    </button>
                  </div>

                  {/* Fotos de Confianza (Pastel Antes de Salir + Prueba de Entrega) y Estado PIN */}
                  <div className="bg-crema/50 p-3 rounded-2xl border border-trigo-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase font-black text-chocolate-700 tracking-wider flex items-center gap-1">
                        <Camera className="w-3.5 h-3.5 text-frambuesa-600" />
                        <span>Verificación Visual para el Cliente</span>
                      </span>
                      {orderMeta?.pinVerificado && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                          <KeyRound className="w-3 h-3" />
                          PIN Verificado
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => triggerDeliveryPhotoCapture(p.id, 'salida')}
                        disabled={isUploadingSalida}
                        className={`py-2 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${
                          orderMeta?.fotoSalidaUrl
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                            : 'bg-white border-trigo-300 text-chocolate-800 hover:bg-crema'
                        }`}
                      >
                        {isUploadingSalida ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Camera className="w-3.5 h-3.5" />
                        )}
                        <span>{orderMeta?.fotoSalidaUrl ? '✓ Foto Salida' : 'Foto Salida *'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => triggerDeliveryPhotoCapture(p.id, 'entrega')}
                        disabled={isUploadingEntrega}
                        className={`py-2 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${
                          orderMeta?.fotoEntregaUrl
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                            : 'bg-white border-trigo-300 text-chocolate-800 hover:bg-crema'
                        }`}
                      >
                        {isUploadingEntrega ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ImageIcon className="w-3.5 h-3.5" />
                        )}
                        <span>{orderMeta?.fotoEntregaUrl ? '✓ Foto Entrega' : 'Foto Entrega *'}</span>
                      </button>
                    </div>

                    {(orderMeta?.fotoSalidaUrl || orderMeta?.fotoEntregaUrl) && (
                      <div className="flex items-center gap-2 pt-1">
                        {orderMeta.fotoSalidaUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPhotoModal({
                                url: orderMeta.fotoSalidaUrl!,
                                title: `Foto de Salida — #${p.numero_factura}`,
                              })
                            }
                            className="flex items-center gap-1.5 p-1 pr-2.5 rounded-xl bg-white border border-trigo-200 hover:border-frambuesa-400 transition cursor-pointer"
                          >
                            <img
                              src={orderMeta.fotoSalidaUrl}
                              alt="Foto salida"
                              className="w-8 h-8 rounded-lg object-cover"
                            />
                            <span className="text-[10px] font-bold text-chocolate-800">Ver Salida</span>
                          </button>
                        )}
                        {orderMeta.fotoEntregaUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPhotoModal({
                                url: orderMeta.fotoEntregaUrl!,
                                title: `Prueba de Entrega — #${p.numero_factura}`,
                              })
                            }
                            className="flex items-center gap-1.5 p-1 pr-2.5 rounded-xl bg-white border border-emerald-200 hover:border-emerald-400 transition cursor-pointer"
                          >
                            <img
                              src={orderMeta.fotoEntregaUrl}
                              alt="Foto entrega"
                              className="w-8 h-8 rounded-lg object-cover"
                            />
                            <span className="text-[10px] font-bold text-emerald-800">Ver Entrega</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Cuadro de Dirección & Referencia (Alta Visibilidad Nocturna y Diurna) */}
                  <div className="bg-slate-900 text-slate-100 p-4 rounded-2xl space-y-2.5 shadow-inner">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 flex-1 min-w-0">
                        <MapPin className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                            Dirección de Entrega
                          </span>
                          <p className="text-sm sm:text-base font-bold text-white leading-snug break-words">
                            {p.direccion_entrega || 'Dirección acordada por teléfono'}
                          </p>
                        </div>
                      </div>

                      {/* Botón para ver/ajustar mapa interactivo directamente */}
                      <button
                        type="button"
                        onClick={() => setMapModalPedido(p)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-400 hover:text-sky-300 border border-slate-700 text-[11px] font-bold transition flex items-center gap-1 shrink-0 cursor-pointer active:scale-95"
                        title="Ver mapa interactivo o ajustar ubicación de entrega"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>Ver Mapa</span>
                      </button>
                    </div>

                    {p.punto_referencia && (
                      <div className="pt-2 border-t border-slate-800 flex items-start gap-2">
                        <span className="text-xs font-black text-amber-400 shrink-0">📌 Ref:</span>
                        <p className="text-xs sm:text-sm font-bold text-amber-300">
                          {p.punto_referencia}
                        </p>
                      </div>
                    )}

                    {p.zona_delivery_id && (
                      <div className="pt-1 text-[11px] text-slate-400 flex items-center gap-1">
                        <span>Zona:</span>
                        <span className="text-slate-200 font-semibold">
                          {zonasDelivery.find((z) => z.id === p.zona_delivery_id)?.nombre || 'Zona asignada'}
                        </span>
                      </div>
                    )}

                    {distanceEstimate && (
                      <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-sky-300 font-bold flex items-center gap-1">
                          <Route className="w-3.5 h-3.5" />
                          <span>
                            {distanceEstimate.distanceKm} km desde el taller (~{distanceEstimate.estimatedMinutes} min)
                          </span>
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-800 text-amber-300 border border-slate-700 font-mono font-bold">
                          Ref. flete por km: {formatCurrency(distanceEstimate.precioRecomendado)}
                          {distanceEstimate.topeAplicado ? ' (Tope SD)' : ''}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* BOTONES DE NAVEGACIÓN GPS DIRECTA DE 1 SOLO TOQUE */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] uppercase font-bold text-chocolate-500 tracking-wider block">
                      Navegación GPS Directa
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 py-3.5 px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs sm:text-sm font-black shadow-md transition-all text-center"
                      >
                        <Navigation className="w-4 h-4 shrink-0" />
                        <span>Google Maps</span>
                      </a>

                      <a
                        href={wazeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 py-3.5 px-3 rounded-2xl bg-sky-600 hover:bg-sky-700 active:scale-95 text-white text-xs sm:text-sm font-black shadow-md transition-all text-center"
                      >
                        <Navigation className="w-4 h-4 shrink-0" />
                        <span>Abrir en Waze</span>
                      </a>
                    </div>
                  </div>

                  {/* COBRO EN DESTINO: Alerta Financiera para el Chofer */}
                  <div className="pt-1">
                    {totalACobrar > 0 ? (
                      <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-3.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-amber-900 font-black text-xs uppercase tracking-wider">
                            <DollarSign className="w-4 h-4 text-amber-700" />
                            <span>Cobrar en Destino:</span>
                          </div>
                          <div className="text-right">
                            <span className="text-base sm:text-xl font-black text-frambuesa-700">
                              {formatCurrency(totalACobrar)}
                            </span>
                          </div>
                        </div>

                        <div className="mt-2 pt-2 border-t border-amber-200/80 grid grid-cols-2 text-[11px] text-amber-900">
                          <div>
                            Saldo pastel: <strong>{formatCurrency(saldo)}</strong>
                          </div>
                          <div className="text-right">
                            Flete chofer:{' '}
                            <strong>
                              {fleteAlRecibir ? `${formatCurrency(flete)} (Efectivo)` : 'Prepagado'}
                            </strong>
                            {escalaDelivery.recargoMonto > 0 && (
                              <span className="block text-[9px] text-amber-800 font-extrabold">
                                {escalaDelivery.badgeLabel}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-emerald-800 text-xs font-bold">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>¡PEDIDO PAGADO AL 100%! No cobrar dinero al cliente.</span>
                        </div>
                        {flete > 0 && (
                          <span className="text-[11px] font-black text-emerald-900 bg-emerald-100/90 px-2 py-0.5 rounded-lg border border-emerald-300">
                            Flete para ti: {formatCurrency(flete)} {escalaDelivery.recargoMonto > 0 ? `(${escalaDelivery.badgeLabel})` : ''}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Resumen de Productos / Cajas a transportar */}
                  <div className="bg-canvas p-3 rounded-2xl border border-trigo-200 text-xs text-chocolate-800 space-y-1">
                    <span className="text-[10px] uppercase font-bold text-chocolate-500 block">
                      Contenido a Entregar ({p.items.length} {p.items.length === 1 ? 'producto' : 'productos'})
                    </span>
                    {p.items.map((it, idx) => (
                      <div key={idx} className="flex justify-between font-medium">
                        <span>
                          • {it.cantidad}x <strong>{it.receta_nombre}</strong> ({formatDisplayTamano(it.tamano_porciones)})
                        </span>
                      </div>
                    ))}
                    {p.items.some((i) => i.dedicatoria) && (
                      <p className="text-[11px] text-frambuesa-700 italic pt-1">
                        Dedicatoria: "{p.items.find((i) => i.dedicatoria)?.dedicatoria}"
                      </p>
                    )}
                  </div>

                  {/* BOTONES DE ACCIÓN RÁPIDA DE 1 TOQUE */}
                  <div className="pt-2">
                    {!isEntregado ? (
                      <div className="space-y-2">
                        {!isEnRuta && (
                          <button
                            type="button"
                            onClick={() => handleIniciarRuta(p)}
                            className="w-full py-3.5 px-4 rounded-2xl bg-chocolate-700 hover:bg-chocolate-800 active:scale-95 text-white font-black text-sm shadow-warm flex items-center justify-center gap-2 transition-all"
                          >
                            <Truck className="w-4 h-4" />
                            <span>Iniciar Reparto (Marcar En Camino)</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleConfirmarEntrega(p)}
                          className={`w-full py-4 px-4 rounded-2xl text-white font-black text-sm sm:text-base shadow-lg flex items-center justify-center gap-2 transition-all active:scale-95 ${
                            isEnRuta
                              ? 'bg-emerald-600 hover:bg-emerald-700 ring-2 ring-emerald-300'
                              : 'bg-emerald-700 hover:bg-emerald-800'
                          }`}
                        >
                          <CheckCircle2 className="w-5 h-5" />
                          <span>
                            {totalACobrar > 0
                              ? `✅ Marcar Entregado & Cobrar ${formatCurrency(totalACobrar)}`
                              : '✅ Marcar como Entregado'}
                          </span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 p-2 bg-emerald-50 rounded-2xl border border-emerald-200 text-xs">
                        <span className="text-emerald-800 font-bold flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-emerald-600" />
                          Entregado con éxito
                        </span>
                        <button
                          type="button"
                          onClick={() => handleReabrir(p.id)}
                          className="text-[11px] text-chocolate-600 hover:text-chocolate-900 underline font-semibold px-2 py-1"
                        >
                          Reabrir por error
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      </>
      )}

      {/* Input oculto para capturar o seleccionar fotos de salida / entrega */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleDeliveryPhotoSelected}
        className="hidden"
      />

      {/* MODAL: Verificación Inicial Obligatoria al Salir del Taller */}
      {salidaModalPedido && (() => {
        const salidaMeta = deliveryMetaMap[String(salidaModalPedido.id)];
        const hasSalidaPhoto = Boolean(salidaMeta?.fotoSalidaUrl);
        const isUploadingSalidaModal = uploadingPhotoKey === `${salidaModalPedido.id}-salida`;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
            <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-sm w-full shadow-2xl border-2 border-sky-300 space-y-4 animate-scale-in max-h-[92vh] overflow-y-auto">
              <div className="text-center">
                <div className="w-14 h-14 bg-sky-100 text-sky-700 rounded-full flex items-center justify-center mx-auto mb-2 shadow-inner">
                  <Camera className="w-7 h-7" />
                </div>
                <h3 className="text-lg font-black text-chocolate-900 font-serif">
                  Foto Inicial Obligatoria
                </h3>
                <p className="text-xs text-chocolate-600 mt-0.5">
                  Confirma que retiras el producto correcto antes de iniciar el recorrido.
                </p>
              </div>

              {/* Resumen del producto a retirar para verificar que corresponde al cliente */}
              <div className="bg-canvas p-3.5 rounded-2xl border border-trigo-200 space-y-1.5 text-xs">
                <div className="flex items-center justify-between border-b border-trigo-100 pb-1.5">
                  <span className="font-mono font-black text-chocolate-900">
                    #{salidaModalPedido.numero_factura}
                  </span>
                  <span className="font-bold text-frambuesa-700 truncate max-w-[170px]">
                    {salidaModalPedido.cliente_nombre}
                  </span>
                </div>
                <div className="space-y-1 pt-0.5">
                  {salidaModalPedido.items.map((it, idx) => (
                    <div key={idx} className="text-chocolate-800 font-medium">
                      • {it.cantidad}x <strong>{it.receta_nombre}</strong> ({formatDisplayTamano(it.tamano_porciones)})
                    </div>
                  ))}
                  {salidaModalPedido.items.some((i) => i.dedicatoria) && (
                    <p className="text-[11px] text-frambuesa-700 italic">
                      Dedicatoria: "{salidaModalPedido.items.find((i) => i.dedicatoria)?.dedicatoria}"
                    </p>
                  )}
                </div>
              </div>

              {/* Captura de Foto de Salida */}
              <div
                className={`p-3.5 rounded-2xl border-2 space-y-2.5 transition-all ${
                  hasSalidaPhoto
                    ? 'bg-emerald-50/80 border-emerald-300'
                    : 'bg-rose-50/80 border-rose-300 border-dashed'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {salidaMeta?.fotoSalidaUrl ? (
                    <img
                      src={salidaMeta.fotoSalidaUrl}
                      alt="Producto en salida"
                      className="w-14 h-14 rounded-xl object-cover border-2 border-emerald-400 shrink-0 cursor-pointer"
                      onClick={() =>
                        setPreviewPhotoModal({
                          url: salidaMeta.fotoSalidaUrl!,
                          title: `Foto Inicial — #${salidaModalPedido.numero_factura}`,
                        })
                      }
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-white border border-rose-200 flex items-center justify-center text-rose-500 shrink-0">
                      <Camera className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <span className="text-xs font-black text-chocolate-900 flex items-center gap-1.5">
                      <span>Foto del Producto</span>
                      <span
                        className={`text-[9px] uppercase px-1.5 py-0.5 rounded-full font-black ${
                          hasSalidaPhoto ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                        }`}
                      >
                        {hasSalidaPhoto ? 'Lista ✓' : 'Obligatoria'}
                      </span>
                    </span>
                    <span
                      className={`text-[10px] block mt-0.5 font-medium ${
                        hasSalidaPhoto ? 'text-emerald-800' : 'text-rose-700'
                      }`}
                    >
                      {hasSalidaPhoto
                        ? 'Verificada. El cliente también verá su pedido listo.'
                        : 'Toma una foto del pastel/caja antes de salir del taller.'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => triggerDeliveryPhotoCapture(salidaModalPedido.id, 'salida')}
                  disabled={isUploadingSalidaModal}
                  className={`w-full py-2.5 px-3 rounded-xl text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-60 ${
                    hasSalidaPhoto
                      ? 'bg-chocolate-700 hover:bg-chocolate-800'
                      : 'bg-frambuesa-600 hover:bg-frambuesa-700 ring-2 ring-rose-300'
                  }`}
                >
                  {isUploadingSalidaModal ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Camera className="w-4 h-4" />
                  )}
                  <span>
                    {isUploadingSalidaModal
                      ? 'Guardando fotografía...'
                      : hasSalidaPhoto
                      ? 'Tomar otra foto'
                      : '📸 Tomar Foto de Salida (Obligatoria)'}
                  </span>
                </button>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!hasSalidaPhoto || isUploadingSalidaModal}
                  onClick={() => ejecutarInicioRuta(salidaModalPedido)}
                  className="w-full py-3.5 px-4 rounded-2xl bg-sky-600 hover:bg-sky-700 active:scale-95 text-white font-black text-xs sm:text-sm shadow-warm flex items-center justify-center gap-2 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Truck className="w-4 h-4" />
                  <span>Confirmar Salida e Iniciar Reparto</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSalidaModalPedido(null)}
                  className="w-full py-2 text-center text-xs text-chocolate-500 hover:text-chocolate-800 font-bold"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Confirmación de Entrega (PIN Seguro, Foto de Salida/Entrega Obligatorias y Cobro) */}
      {cobroModalPedido && (() => {
        const modalFlete = Number(cobroModalPedido.costo_delivery ?? cobroModalPedido.costo_envio ?? 0);
        const modalSaldo = Number(cobroModalPedido.saldo_pendiente ?? 0);
        const modalTotalCobro = modalSaldo + (cobroModalPedido.cobro_delivery_al_recibir ? modalFlete : 0);
        const expectedPin = generateOrderDeliveryPin(cobroModalPedido.id, cobroModalPedido.numero_factura);
        const cleanedPin = pinInput.replace(/\D/g, '');
        const isPinMatch = cleanedPin.length === 4 && cleanedPin === expectedPin;
        const isPinWrong = cleanedPin.length === 4 && cleanedPin !== expectedPin;
        const modalMeta = deliveryMetaMap[String(cobroModalPedido.id)];
        const isPinDisabledByClient = Boolean(modalMeta?.pinDesactivadoPorCliente);
        const isPinAlreadyVerified = Boolean(modalMeta?.pinVerificado);
        const isPinValid = isPinMatch || isPinAlreadyVerified || isPinDisabledByClient;
        const hasSalidaPhoto = Boolean(modalMeta?.fotoSalidaUrl);
        const hasDeliveryPhoto = Boolean(modalMeta?.fotoEntregaUrl);
        const canConfirmDelivery = hasSalidaPhoto && hasDeliveryPhoto && isPinValid;
        const missingRequirements = [
          !hasSalidaPhoto ? 'Foto de Salida' : null,
          !hasDeliveryPhoto ? 'Foto de Entrega' : null,
          !isPinValid ? 'PIN del Cliente' : null,
        ].filter(Boolean) as string[];
        const isUploadingModalSalida = uploadingPhotoKey === `${cobroModalPedido.id}-salida`;
        const isUploadingModalPhoto = uploadingPhotoKey === `${cobroModalPedido.id}-entrega`;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
            <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-sm w-full shadow-2xl border-2 border-amber-300 space-y-4 animate-scale-in max-h-[92vh] overflow-y-auto">
              <div className="text-center">
                <div className="w-14 h-14 bg-emerald-100 text-emerald-800 rounded-full flex items-center justify-center mx-auto mb-2 shadow-inner">
                  {modalTotalCobro > 0 ? <DollarSign className="w-8 h-8 text-amber-700" /> : <CheckCircle2 className="w-8 h-8" />}
                </div>
                <h3 className="text-lg font-black text-chocolate-900 font-serif">
                  {modalTotalCobro > 0 ? 'Confirmar Cobro y Entrega' : 'Confirmar Entrega Segura'}
                </h3>
                <p className="text-xs text-chocolate-600 mt-0.5">
                  Pedido #{cobroModalPedido.numero_factura} • {cobroModalPedido.cliente_nombre}
                </p>
              </div>

              {modalTotalCobro > 0 ? (
                <div className="bg-amber-50 p-3.5 rounded-2xl border border-amber-200 text-center">
                  <span className="text-[11px] uppercase font-bold text-amber-800 block">
                    Total a recibir del cliente
                  </span>
                  <span className="text-2xl font-black text-frambuesa-700 block mt-0.5">
                    {formatCurrency(modalTotalCobro)}
                  </span>
                </div>
              ) : (
                <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-200 text-center text-xs font-bold text-emerald-800">
                  ✅ Pedido pagado al 100% — Sin cobro pendiente
                </div>
              )}

              {/* Verificación de PIN de 4 dígitos (OBLIGATORIO salvo que el cliente lo desactive) */}
              <div
                className={`p-3.5 rounded-2xl border-2 space-y-2 transition-all ${
                  isPinDisabledByClient
                    ? 'bg-sky-50/80 border-sky-200'
                    : isPinValid
                    ? 'bg-emerald-50/80 border-emerald-300'
                    : 'bg-rose-50/60 border-rose-300 border-dashed'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-black text-chocolate-900 uppercase tracking-wider flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-frambuesa-600" />
                    <span>PIN de Entrega del Cliente</span>
                  </label>
                  <span
                    className={`text-[9px] uppercase px-1.5 py-0.5 rounded-full font-black ${
                      isPinDisabledByClient
                        ? 'bg-sky-600 text-white'
                        : isPinValid
                        ? 'bg-emerald-600 text-white'
                        : 'bg-rose-600 text-white'
                    }`}
                  >
                    {isPinDisabledByClient
                      ? 'Desactivado por cliente'
                      : isPinValid
                      ? 'Verificado ✓'
                      : 'Obligatorio'}
                  </span>
                </div>
                {isPinDisabledByClient ? (
                  <p className="text-[11px] font-bold text-sky-900 text-center py-1">
                    🔓 El cliente desactivó el PIN desde su enlace. Puedes completar la entrega adjuntando las fotos obligatorias.
                  </p>
                ) : isPinAlreadyVerified ? (
                  <p className="text-xs font-bold text-emerald-800 text-center py-1">
                    ✅ PIN del cliente ya fue validado para este pedido.
                  </p>
                ) : (
                  <>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="Pide los 4 dígitos al cliente"
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-center font-mono text-lg font-black tracking-[0.4em] bg-white focus:outline-none focus:ring-2 ${
                        isPinMatch
                          ? 'border-emerald-500 text-emerald-700 focus:ring-emerald-400'
                          : isPinWrong
                          ? 'border-red-400 text-red-600 focus:ring-red-300'
                          : 'border-trigo-300 text-chocolate-900 focus:ring-frambuesa-400'
                      }`}
                    />
                    {isPinMatch && (
                      <p className="text-[11px] font-bold text-emerald-700 text-center">
                        ✅ PIN correcto — Entrega verificada con el cliente
                      </p>
                    )}
                    {isPinWrong && (
                      <p className="text-[11px] font-bold text-red-600 text-center">
                        ⚠️ El código no coincide. Pídele al cliente el PIN de su enlace de rastreo.
                      </p>
                    )}
                  </>
                )}
              </div>

              {/* Verificación de Foto Inicial de Salida (si no se había tomado aún) */}
              {!hasSalidaPhoto ? (
                <div className="p-3 rounded-2xl border-2 border-amber-300 border-dashed bg-amber-50/90 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                      <span>Foto Inicial de Salida</span>
                      <span className="text-[9px] uppercase px-1.5 py-0.5 rounded-full bg-amber-600 text-white font-black">
                        Obligatoria
                      </span>
                    </span>
                  </div>
                  <p className="text-[10px] text-amber-800 font-medium">
                    No se registró la foto inicial de salida para este pedido. Adjúntala para poder confirmar.
                  </p>
                  <button
                    type="button"
                    onClick={() => triggerDeliveryPhotoCapture(cobroModalPedido.id, 'salida')}
                    disabled={isUploadingModalSalida}
                    className="w-full py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {isUploadingModalSalida ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>{isUploadingModalSalida ? 'Guardando...' : '📸 Tomar Foto de Salida'}</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-bold">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Foto inicial de salida verificada</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewPhotoModal({
                        url: modalMeta!.fotoSalidaUrl!,
                        title: `Foto de Salida — #${cobroModalPedido.numero_factura}`,
                      })
                    }
                    className="underline text-emerald-700 text-[10px]"
                  >
                    Ver
                  </button>
                </div>
              )}

              {/* Foto de Entrega (OBLIGATORIA) */}
              <div
                className={`p-3.5 rounded-2xl border-2 space-y-2.5 transition-all ${
                  hasDeliveryPhoto
                    ? 'bg-emerald-50/80 border-emerald-300'
                    : 'bg-rose-50/80 border-rose-300 border-dashed'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {modalMeta?.fotoEntregaUrl ? (
                      <img
                        src={modalMeta.fotoEntregaUrl}
                        alt="Prueba de entrega"
                        className="w-12 h-12 rounded-xl object-cover border-2 border-emerald-400 shrink-0 cursor-pointer"
                        onClick={() =>
                          setPreviewPhotoModal({
                            url: modalMeta.fotoEntregaUrl!,
                            title: `Prueba de Entrega — #${cobroModalPedido.numero_factura}`,
                          })
                        }
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-white border border-rose-200 flex items-center justify-center text-rose-500 shrink-0">
                        <Camera className="w-6 h-6" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <span className="text-xs font-black text-chocolate-900 flex items-center gap-1.5">
                        <span>Foto de Entrega</span>
                        <span
                          className={`text-[9px] uppercase px-1.5 py-0.5 rounded-full font-black ${
                            hasDeliveryPhoto
                              ? 'bg-emerald-600 text-white'
                              : 'bg-rose-600 text-white'
                          }`}
                        >
                          {hasDeliveryPhoto ? 'Lista ✓' : 'Obligatoria'}
                        </span>
                      </span>
                      <span
                        className={`text-[10px] block mt-0.5 font-medium ${
                          hasDeliveryPhoto ? 'text-emerald-800' : 'text-rose-700'
                        }`}
                      >
                        {hasDeliveryPhoto
                          ? 'Fotografía guardada como respaldo de entrega.'
                          : 'Toma una foto del pedido entregado para poder finalizar.'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => triggerDeliveryPhotoCapture(cobroModalPedido.id, 'entrega')}
                  disabled={isUploadingModalPhoto}
                  className={`w-full py-2.5 px-3 rounded-xl text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-60 ${
                    hasDeliveryPhoto
                      ? 'bg-chocolate-700 hover:bg-chocolate-800'
                      : 'bg-frambuesa-600 hover:bg-frambuesa-700 ring-2 ring-rose-300'
                  }`}
                >
                  {isUploadingModalPhoto ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Camera className="w-4 h-4" />
                  )}
                  <span>
                    {isUploadingModalPhoto
                      ? 'Guardando fotografía...'
                      : hasDeliveryPhoto
                      ? 'Tomar otra foto'
                      : '📸 Tomar Foto de Entrega (Obligatoria)'}
                  </span>
                </button>
              </div>

              {!canConfirmDelivery && (
                <p className="text-[11px] font-bold text-rose-700 text-center bg-rose-50 px-3 py-1.5 rounded-xl border border-rose-200">
                  🔒 Requisitos pendientes: {missingRequirements.join(' • ')}
                </p>
              )}

              <div className="space-y-2">
                {modalTotalCobro > 0 ? (
                  <>
                    <button
                      type="button"
                      disabled={!canConfirmDelivery || isUploadingModalPhoto || isUploadingModalSalida}
                      onClick={() => finalizarEntregaConCobro(cobroModalPedido)}
                      className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black text-xs sm:text-sm shadow-warm flex items-center justify-center gap-2 transition-all disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100"
                    >
                      <Check className="w-4 h-4" />
                      <span>Sí, Cobro Recibido y Entregado</span>
                    </button>

                    <button
                      type="button"
                      disabled={!canConfirmDelivery || isUploadingModalPhoto || isUploadingModalSalida}
                      onClick={() => finalizarEntrega(cobroModalPedido.id)}
                      className="w-full py-2.5 px-4 rounded-2xl bg-canvas hover:bg-crema text-chocolate-700 font-bold text-xs border border-trigo-200 transition-all text-center disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      Entregado sin Cobro (Ya pagado o transferido)
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={!canConfirmDelivery || isUploadingModalPhoto || isUploadingModalSalida}
                    onClick={() => finalizarEntrega(cobroModalPedido.id)}
                    className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black text-xs sm:text-sm shadow-warm flex items-center justify-center gap-2 transition-all disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100"
                  >
                    <Check className="w-4 h-4" />
                    <span>Confirmar Pedido Entregado</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCobroModalPedido(null)}
                  className="w-full py-2 text-center text-xs text-chocolate-500 hover:text-chocolate-800 font-bold"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Lightbox de Fotografía */}
      {previewPhotoModal && (
        <div
          onClick={() => setPreviewPhotoModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl p-4 max-w-md w-full space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-black text-chocolate-900 uppercase tracking-wider">
                {previewPhotoModal.title}
              </h4>
              <button
                type="button"
                onClick={() => setPreviewPhotoModal(null)}
                className="p-1.5 rounded-full bg-crema hover:bg-amber-100 text-chocolate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewPhotoModal.url}
              alt={previewPhotoModal.title}
              className="w-full max-h-[70vh] object-contain rounded-2xl border border-trigo-200 bg-canvas"
            />
          </div>
        </div>
      )}

      {/* MODAL: Guía de Cuidados del Pastel */}
      {careModalPedido && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-sm">
            <button
              type="button"
              onClick={() => setCareModalPedido(null)}
              className="absolute -top-3 -right-3 z-10 p-2 rounded-full bg-white text-chocolate-700 shadow-md hover:bg-rose-50 hover:text-rose-600 border border-trigo-200"
            >
              <X className="w-4 h-4" />
            </button>
            <CakeCareCard
              pedidoId={careModalPedido.numero_factura}
              nombrePastel={careModalPedido.items[0]?.receta_nombre || 'Pastel Artesanal'}
              clienteNombre={careModalPedido.cliente_nombre}
              fechaEntrega={careModalPedido.fecha_entrega}
              onClose={() => setCareModalPedido(null)}
            />
          </div>
        </div>
      )}

      {/* MODAL: Vista Previa y Corrección de Ubicación en Tiempo Real */}
      {mapModalPedido && (
        <LocationGoogleMapsModal
          isOpen={Boolean(mapModalPedido)}
          onClose={() => setMapModalPedido(null)}
          direccion={mapModalPedido.direccion_entrega || ''}
          puntoReferencia={mapModalPedido.punto_referencia}
          mapsUrl={mapModalPedido.maps_url}
          zonaNombre={zonasDelivery.find((z) => z.id === mapModalPedido.zona_delivery_id)?.nombre}
          clienteNombre={mapModalPedido.cliente_nombre}
          subtotalPedido={Number(mapModalPedido.subtotal || 0)}
          onSave={(data) => {
            pedidos.updatePedido(mapModalPedido.id, {
              direccion_entrega: data.direccion,
              punto_referencia: data.punto_referencia,
              maps_url: data.mapsUrl,
            });
            setMapModalPedido(null);
            showToast('success', 'Ubicación Actualizada', 'La ubicación del pedido fue actualizada y guardada con éxito.');
          }}
        />
      )}
    </div>
  );
};
