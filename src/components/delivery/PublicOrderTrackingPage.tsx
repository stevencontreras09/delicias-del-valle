import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import logoDelicias from '../../assets/logo_delicias.jpg';
import { getSupabaseClient } from '../../utils/supabaseClient';
import {
  fetchPublicOrderForTracking,
  fetchDriverLiveTrackingFromSupabase,
  fetchWorkshopLocationFromSupabase,
  fetchOrderDeliveryMetaFromSupabase,
  saveOrderDeliveryMetaInSupabase,
  DriverLiveLocation,
  OrderDeliveryTrackingMeta,
} from '../../services/supabaseService';
import { Pedido } from '../../types';
import { formatCurrency, formatDate, formatDisplayTamano } from '../../utils/formatters';
import {
  DELICIAS_WORKSHOP_COORDS,
  WorkshopLocation,
  getSavedWorkshopCoords,
  calculateHaversineDistanceKm,
  extractCoordsFromPedido,
  fetchRoadRouteGeometry,
} from '../../utils/routeOptimizer';
import {
  generateOrderDeliveryPin,
  generateClientToDriverWhatsAppUrl,
  generateClientToWorkshopWhatsAppUrl,
} from '../../utils/deliveryHelper';
import {
  Cake,
  Flame,
  Truck,
  CheckCircle2,
  MapPin,
  Phone,
  MessageSquare,
  Share2,
  AlertCircle,
  Check,
  Navigation,
  ExternalLink,
  RefreshCw,
  Layers,
  Store,
  Bell,
  KeyRound,
  Camera,
  Snowflake,
  ShieldCheck,
  Clock,
  X,
  Crosshair,
  Sparkles,
  Heart,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface PublicOrderTrackingPageProps {
  orderQuery: string;
  pedidoIdParam?: string | null;
  onBackToApp?: () => void;
}

const createDriverMarkerIcon = () =>
  L.divIcon({
    className: 'custom-live-driver-pin',
    html: `
      <div style="position:relative; width:48px; height:48px; display:flex; align-items:center; justify-content:center;">
        <span style="position:absolute; inset:0; border-radius:9999px; background:rgba(233,30,99,0.32); animation:ping 1.6s cubic-bezier(0,0,0.2,1) infinite;"></span>
        <div style="position:relative; width:40px; height:40px; border-radius:9999px; background:linear-gradient(135deg,#E91E63,#AD1457); color:#ffffff; border:3px solid #ffffff; box-shadow:0 6px 16px rgba(233,30,99,0.45); display:flex; align-items:center; justify-content:center; font-size:19px;">
          🛵
        </div>
      </div>
    `,
    iconSize: [48, 48],
    iconAnchor: [24, 24],
  });

const createWorkshopMarkerIcon = () =>
  L.divIcon({
    className: 'custom-workshop-pin',
    html: `
      <div style="width:40px; height:40px; border-radius:9999px; background:linear-gradient(135deg,#5D4037,#3E2723); color:#FDF4E0; border:3px solid #EAD8C3; box-shadow:0 6px 14px rgba(62,39,35,0.4); display:flex; align-items:center; justify-content:center; font-size:18px;">
        🏬
      </div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });

const createClientMarkerIcon = () =>
  L.divIcon({
    className: 'custom-client-dest-pin',
    html: `
      <div style="width:40px; height:40px; border-radius:9999px; background:linear-gradient(135deg,#C5A076,#7E5F3B); color:#ffffff; border:3px solid #ffffff; box-shadow:0 6px 14px rgba(93,64,55,0.42); display:flex; align-items:center; justify-content:center; font-size:18px;">
        🏠
      </div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });

const escapeHtml = (value: string): string =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const formatSignalAge = (
  timestampMs: number,
  nowMs: number
): { label: string; tone: 'fresh' | 'warm' | 'stale' } => {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 12) return { label: 'Hace unos segundos', tone: 'fresh' };
  if (diffSec < 45) return { label: `Hace ${diffSec} s`, tone: 'fresh' };
  if (diffSec < 180) {
    const mins = Math.max(1, Math.round(diffSec / 60));
    return { label: `Hace ${mins} min`, tone: 'warm' };
  }
  const mins = Math.round(diffSec / 60);
  return { label: `Última señal hace ${mins} min`, tone: 'stale' };
};

const formatEstimatedClockTime = (minutesFromNow: number, nowMs: number): string => {
  const arrival = new Date(nowMs + minutesFromNow * 60 * 1000);
  return arrival.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit', hour12: true });
};

// ============================================================================
// COMPONENTE DEDICADO DEL MAPA DE RUTA EN VIVO (Garantiza montaje limpio en DOM)
// ============================================================================
interface LiveTrackingRouteMapProps {
  routeOrigin: { lat: number; lng: number; label: string; isLiveDriver: boolean };
  clientCoords: { lat: number; lng: number } | null;
  direccionEntrega?: string;
  signalAgeInfo: { label: string; tone: 'fresh' | 'warm' | 'stale' } | null;
  onRoadMetrics: (metrics: { km: number; minutes: number } | null) => void;
}

const LiveTrackingRouteMap: React.FC<LiveTrackingRouteMapProps> = ({
  routeOrigin,
  clientCoords,
  direccionEntrega,
  signalAgeInfo,
  onRoadMetrics,
}) => {
  const [mapLayerType, setMapLayerType] = useState<'roadmap' | 'hybrid'>('roadmap');
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const lastBoundsRef = useRef<L.LatLngBounds | null>(null);

  // 1. Inicializar Leaflet una sola vez cuando el contenedor ya existe en el DOM
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;

    const initialCenter: [number, number] = [routeOrigin.lat, routeOrigin.lng];
    const map = L.map(container, {
      center: initialCenter,
      zoom: 14,
      zoomControl: true,
      attributionControl: false,
    });

    const tileLayer = L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=es', {
      maxZoom: 20,
    }).addTo(map);

    let switchedToBackup = false;
    tileLayer.on('tileerror', () => {
      if (!switchedToBackup) {
        switchedToBackup = true;
        tileLayer.setUrl('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
      }
    });

    const group = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    tileLayerRef.current = tileLayer;
    overlayGroupRef.current = group;

    const t1 = window.setTimeout(() => map.invalidateSize(), 60);
    const t2 = window.setTimeout(() => {
      map.invalidateSize();
      if (lastBoundsRef.current) {
        map.fitBounds(lastBoundsRef.current, { padding: [46, 46], maxZoom: 16 });
      }
    }, 320);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => map.invalidateSize());
      resizeObserver.observe(container);
    }

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      if (resizeObserver) resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      overlayGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Cambiar entre vista Calles y Satélite
  useEffect(() => {
    if (!tileLayerRef.current) return;
    const url =
      mapLayerType === 'hybrid'
        ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=es'
        : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=es';
    tileLayerRef.current.setUrl(url);
  }, [mapLayerType]);

  // 3. Dibujar marcadores y trazado vial real de la ruta
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    const abortController = new AbortController();
    group.clearLayers();

    const boundsPoints: [number, number][] = [];
    const originPos: [number, number] = [routeOrigin.lat, routeOrigin.lng];
    boundsPoints.push(originPos);

    L.marker(originPos, {
      icon: routeOrigin.isLiveDriver ? createDriverMarkerIcon() : createWorkshopMarkerIcon(),
      zIndexOffset: 600,
    })
      .bindPopup(
        `<div style="font-size:12px; font-family:Montserrat,sans-serif;">
          <strong style="color:#5D4037;">${escapeHtml(routeOrigin.label)}</strong><br/>
          <span style="color:#795548;">${
            routeOrigin.isLiveDriver ? 'Ubicación GPS en vivo' : 'Taller Delicias del Valle'
          }</span>
        </div>`
      )
      .addTo(group);

    if (clientCoords) {
      const destPos: [number, number] = [clientCoords.lat, clientCoords.lng];
      boundsPoints.push(destPos);

      L.marker(destPos, {
        icon: createClientMarkerIcon(),
        zIndexOffset: 500,
      })
        .bindPopup(
          `<div style="font-size:12px; font-family:Montserrat,sans-serif;">
            <strong style="color:#E91E63;">Tu Ubicación de Entrega</strong><br/>
            <span style="color:#5D4037;">${escapeHtml(
              direccionEntrega || 'Destino del pedido'
            )}</span>
          </div>`
        )
        .addTo(group);

      const routeColor = routeOrigin.isLiveDriver ? '#E91E63' : '#7E5F3B';

      // Polilínea inmediata mientras se carga la geometría real por calles
      const fallbackLine = L.polyline([originPos, destPos], {
        color: routeColor,
        weight: 4,
        opacity: 0.72,
        dashArray: '8, 8',
      }).addTo(group);

      fetchRoadRouteGeometry([routeOrigin, clientCoords], abortController.signal).then((geo) => {
        if (abortController.signal.aborted) return;
        if (geo.distanceKm !== null && geo.durationMinutes !== null) {
          onRoadMetrics({ km: geo.distanceKm, minutes: geo.durationMinutes });
        }
        if (geo.isRoadGeometry && geo.coordinates.length >= 2) {
          group.removeLayer(fallbackLine);
          // Halo suave blanco/crema debajo de la ruta para máximo contraste
          L.polyline(geo.coordinates, {
            color: '#ffffff',
            weight: 9,
            opacity: 0.85,
            lineJoin: 'round',
          }).addTo(group);
          const roadLine = L.polyline(geo.coordinates, {
            color: routeColor,
            weight: 5,
            opacity: 0.96,
            lineJoin: 'round',
          }).addTo(group);

          const lineBounds = roadLine.getBounds();
          lastBoundsRef.current = lineBounds;
          map.fitBounds(lineBounds, { padding: [46, 46], maxZoom: 16 });
        }
      });
    } else {
      onRoadMetrics(null);
    }

    if (boundsPoints.length >= 2) {
      const b = L.latLngBounds(boundsPoints);
      lastBoundsRef.current = b;
      map.fitBounds(b, { padding: [46, 46], maxZoom: 16 });
    } else if (boundsPoints.length === 1) {
      lastBoundsRef.current = null;
      map.setView(boundsPoints[0], 15);
    }

    return () => {
      abortController.abort();
    };
  }, [
    routeOrigin.lat,
    routeOrigin.lng,
    routeOrigin.label,
    routeOrigin.isLiveDriver,
    clientCoords?.lat,
    clientCoords?.lng,
    direccionEntrega,
    onRoadMetrics,
  ]);

  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.invalidateSize();
    if (lastBoundsRef.current) {
      map.fitBounds(lastBoundsRef.current, { padding: [46, 46], maxZoom: 16 });
    } else {
      map.setView([routeOrigin.lat, routeOrigin.lng], 15);
    }
  };

  return (
    <div className="relative rounded-2xl overflow-hidden border-2 border-trigo-300 shadow-warm bg-crema/50">
      <div ref={mapContainerRef} className="w-full h-[330px] sm:h-[370px] z-0" />

      {/* Controles flotantes (Satélite + Centrar Ruta) */}
      <div className="absolute top-3 right-3 z-[400] flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleRecenter}
          className="px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-crema text-chocolate-800 border border-trigo-300 shadow-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition"
          title="Centrar toda la ruta en pantalla"
        >
          <Crosshair className="w-3.5 h-3.5 text-frambuesa-600" />
          <span className="hidden sm:inline">Centrar</span>
        </button>

        <button
          type="button"
          onClick={() => setMapLayerType((prev) => (prev === 'roadmap' ? 'hybrid' : 'roadmap'))}
          className="px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-crema text-chocolate-800 border border-trigo-300 shadow-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition"
          title="Cambiar entre mapa de calles y satélite"
        >
          <Layers className="w-3.5 h-3.5 text-frambuesa-600" />
          <span>{mapLayerType === 'roadmap' ? 'Satélite' : 'Calles'}</span>
        </button>
      </div>

      {/* Indicador de señal GPS fresca */}
      <div className="absolute bottom-3 left-3 z-[400] bg-chocolate-900/90 text-crema backdrop-blur-md px-3 py-1.5 rounded-xl border border-trigo-500/40 text-[10px] font-bold flex items-center gap-2 shadow-lg">
        <span
          className={`w-2 h-2 rounded-full inline-block shrink-0 ${
            routeOrigin.isLiveDriver
              ? signalAgeInfo?.tone === 'stale'
                ? 'bg-trigo-300'
                : signalAgeInfo?.tone === 'warm'
                ? 'bg-amber-400'
                : 'bg-emerald-400 animate-ping'
              : 'bg-amber-400'
          }`}
        />
        <span>
          {routeOrigin.isLiveDriver && signalAgeInfo
            ? `GPS en vivo • ${signalAgeInfo.label}`
            : 'Ruta desde el Taller • Esperando señal GPS'}
        </span>
      </div>
    </div>
  );
};

// ============================================================================
// PÁGINA PÚBLICA DE SEGUIMIENTO CON IDENTIDAD ARTESANAL DELICIAS DEL VALLE
// ============================================================================
export const PublicOrderTrackingPage: React.FC<PublicOrderTrackingPageProps> = ({
  orderQuery,
  pedidoIdParam = null,
  onBackToApp,
}) => {
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const [workshopLocation, setWorkshopLocation] = useState<WorkshopLocation>(() =>
    getSavedWorkshopCoords()
  );

  const [deliveryMeta, setDeliveryMeta] = useState<OrderDeliveryTrackingMeta | null>(null);
  const [isUpdatingPinPref, setIsUpdatingPinPref] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<{ url: string; title: string } | null>(null);
  const [geocodedClientCoords, setGeocodedClientCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [driverCoords, setDriverCoords] = useState<DriverLiveLocation | null>(null);
  const [roadMetrics, setRoadMetrics] = useState<{ km: number; minutes: number } | null>(null);

  const supabase = getSupabaseClient();

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    fetchWorkshopLocationFromSupabase().then((loc) => {
      if (active && loc) setWorkshopLocation(loc);
    });
    return () => {
      active = false;
    };
  }, []);

  const loadPedido = useCallback(
    async (silent = false) => {
      if (!orderQuery && !pedidoIdParam) return;
      if (!supabase) {
        setIsLoading(false);
        return;
      }

      if (!silent) setIsLoading(true);
      else setIsRefreshing(true);
      setNotFound(false);

      try {
        const found = await fetchPublicOrderForTracking(orderQuery, pedidoIdParam);
        if (found) {
          const [liveLoc, orderMeta] = await Promise.all([
            fetchDriverLiveTrackingFromSupabase(found.id, found.repartidor_nombre),
            fetchOrderDeliveryMetaFromSupabase(found.id),
          ]);

          setPedido(found);
          setNotFound(false);
          setLastUpdated(new Date());
          if (liveLoc) setDriverCoords(liveLoc);
          if (orderMeta) setDeliveryMeta(orderMeta);
        } else {
          setNotFound(true);
          setPedido(null);
        }
      } catch (err) {
        console.warn('Error al cargar pedido de seguimiento:', err);
        if (!silent) {
          setNotFound(true);
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [orderQuery, pedidoIdParam, supabase]
  );

  useEffect(() => {
    loadPedido(false);
  }, [loadPedido]);

  // Suscripción Realtime a cambios de estado del pedido
  useEffect(() => {
    if (!pedido?.id || !supabase) return;
    const client = supabase;

    const channel = client
      .channel(`public:tracking:${pedido.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'pedidos',
          filter: `id=eq.${pedido.id}`,
        },
        (payload: any) => {
          if (payload.new) {
            const updated = payload.new as Partial<Pedido>;
            setPedido((prev) => {
              if (!prev) return prev;
              const prevEstado = prev.estado;
              const nextEstado = updated.estado || prev.estado;
              if (prevEstado !== nextEstado && nextEstado === 'entregado') {
                try {
                  confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
                } catch (_) {}
              }
              return {
                ...prev,
                ...updated,
                id: prev.id,
                numero_factura: prev.numero_factura,
                items: prev.items || [],
                maps_url: updated.maps_url || prev.maps_url,
                punto_referencia: updated.punto_referencia || prev.punto_referencia,
                saldo_pendiente:
                  updated.saldo_pendiente !== undefined
                    ? Number(updated.saldo_pendiente)
                    : prev.saldo_pendiente,
                total: updated.total !== undefined ? Number(updated.total) : prev.total,
              };
            });
            setLastUpdated(new Date());
            void fetchOrderDeliveryMetaFromSupabase(pedido.id).then((m) => {
              if (m) setDeliveryMeta(m);
            });
          }
        }
      )
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }, [pedido?.id, supabase]);

  // Suscripción al Canal Broadcast GPS + refresco cada 10 segundos
  useEffect(() => {
    if (!pedido?.id || !supabase) return;
    const client = supabase;
    const pedidoId = pedido.id;
    const driverAssigned = pedido.repartidor_nombre;

    try {
      const cached = localStorage.getItem('delicias_driver_live_coords');
      if (cached) {
        const parsed = JSON.parse(cached) as DriverLiveLocation;
        if (
          parsed &&
          parsed.active !== false &&
          typeof parsed.lat === 'number' &&
          typeof parsed.lng === 'number' &&
          Date.now() - (parsed.timestamp || 0) < 1000 * 60 * 45
        ) {
          setDriverCoords((prev) => prev || parsed);
        }
      }
    } catch (_) {}

    const acceptDriverPayload = (incoming: any): boolean => {
      if (!incoming || typeof incoming.lat !== 'number' || typeof incoming.lng !== 'number') {
        return false;
      }
      if (incoming.active === false) return false;
      if (Array.isArray(incoming.activePedidoIds) && incoming.activePedidoIds.length > 0) {
        return incoming.activePedidoIds.includes(pedidoId);
      }
      if (driverAssigned && incoming.driverName) {
        const a = driverAssigned.toLowerCase();
        const b = String(incoming.driverName).toLowerCase();
        return a.includes(b) || b.includes(a);
      }
      return true;
    };

    const trackingChannel = client
      .channel('delicias-live-tracking')
      .on('broadcast', { event: 'driver-location' }, (payload: any) => {
        const data = payload?.payload;
        if (acceptDriverPayload(data)) {
          const normalizedSpeed =
            typeof data.speedKmh === 'number'
              ? data.speedKmh
              : typeof data.speed === 'number'
              ? Math.round(data.speed)
              : null;

          setDriverCoords({
            driverId: data.driverId,
            driverName: data.driverName || driverAssigned || 'Repartidor Delicias',
            lat: Number(data.lat),
            lng: Number(data.lng),
            heading: data.heading ?? null,
            speedKmh: normalizedSpeed,
            timestamp: data.timestamp || Date.now(),
            activePedidoIds: data.activePedidoIds,
            active: true,
          });
          setLastUpdated(new Date());
          setNowTick(Date.now());
        }
      })
      .subscribe();

    const pollInterval = window.setInterval(async () => {
      if (document.hidden) return;
      const [latest, latestMeta] = await Promise.all([
        fetchDriverLiveTrackingFromSupabase(pedidoId, driverAssigned),
        fetchOrderDeliveryMetaFromSupabase(pedidoId),
      ]);
      if (latest) {
        setDriverCoords(latest);
        setLastUpdated(new Date());
      }
      if (latestMeta) {
        setDeliveryMeta(latestMeta);
      }
    }, 10000);

    return () => {
      window.clearInterval(pollInterval);
      client.removeChannel(trackingChannel);
    };
  }, [pedido?.id, pedido?.repartidor_nombre, supabase]);

  const directClientCoords = useMemo(() => {
    if (!pedido) return null;
    return extractCoordsFromPedido(pedido);
  }, [pedido]);

  useEffect(() => {
    if (!pedido || directClientCoords) {
      setGeocodedClientCoords(null);
      return;
    }
    const rawAddr = (pedido.direccion_entrega || '').trim();
    if (rawAddr.length < 5 || rawAddr.toLowerCase().includes('retiro en taller')) {
      return;
    }

    const controller = new AbortController();
    const q = encodeURIComponent(`${rawAddr}, República Dominicana`);
    fetch(
      `https://photon.komoot.io/api/?q=${q}&lat=${workshopLocation.lat}&lon=${workshopLocation.lng}&limit=1`,
      { signal: controller.signal }
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const coords = data?.features?.[0]?.geometry?.coordinates;
        if (Array.isArray(coords) && coords.length >= 2) {
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!isNaN(lat) && !isNaN(lng)) {
            setGeocodedClientCoords({ lat, lng });
          }
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [pedido, directClientCoords, workshopLocation.lat, workshopLocation.lng]);

  const clientCoords = directClientCoords || geocodedClientCoords;

  const currentStep = useMemo(() => {
    if (!pedido) return 1;
    const st = (pedido.estado || '').toLowerCase().trim();
    if (st === 'cancelado') return -1;
    if (st === 'entregado') return 4;
    if (st === 'en_camino' || st === 'listo' || Boolean(driverCoords)) return 3;
    if (st === 'en_produccion' || st === 'en_preparacion' || st === 'confirmado') return 2;
    return 1;
  }, [pedido, driverCoords]);

  const isEnCamino =
    Boolean(pedido) &&
    ((pedido!.estado as string) === 'en_camino' ||
      pedido!.estado === 'listo' ||
      Boolean(driverCoords));
  const isEntregado = pedido?.estado === 'entregado';
  const isDeliveryOrder = Boolean(
    pedido &&
      (pedido.tipo_despacho === 'delivery' ||
        pedido.tipo_entrega === 'domicilio' ||
        Boolean(clientCoords) ||
        Boolean(driverCoords) ||
        Boolean(pedido.direccion_entrega && pedido.direccion_entrega.trim().length > 3))
  );

  const routeOrigin = useMemo(() => {
    if (driverCoords) {
      return {
        lat: driverCoords.lat,
        lng: driverCoords.lng,
        label: driverCoords.driverName || pedido?.repartidor_nombre || 'Repartidor en camino',
        isLiveDriver: true,
      };
    }
    return {
      lat: workshopLocation.lat || DELICIAS_WORKSHOP_COORDS.lat,
      lng: workshopLocation.lng || DELICIAS_WORKSHOP_COORDS.lng,
      label: workshopLocation.name || DELICIAS_WORKSHOP_COORDS.name,
      isLiveDriver: false,
    };
  }, [driverCoords, pedido?.repartidor_nombre, workshopLocation]);

  const liveDistanceInfo = useMemo(() => {
    if (roadMetrics) return roadMetrics;
    if (!clientCoords) return null;
    const dist = calculateHaversineDistanceKm(
      routeOrigin.lat,
      routeOrigin.lng,
      clientCoords.lat,
      clientCoords.lng
    );
    const roadDist = Math.round(dist * 1.3 * 10) / 10;
    const mins = Math.max(2, Math.round((roadDist / 22) * 60));
    return { km: roadDist, minutes: mins };
  }, [clientCoords, routeOrigin.lat, routeOrigin.lng, roadMetrics]);

  const isDriverNearby = Boolean(
    !isEntregado &&
      ((routeOrigin.isLiveDriver &&
        liveDistanceInfo &&
        (liveDistanceInfo.km <= 0.5 || liveDistanceInfo.minutes <= 5)) ||
        (deliveryMeta?.ultimaAlertaCercaniaAt &&
          nowTick - new Date(deliveryMeta.ultimaAlertaCercaniaAt).getTime() < 1000 * 60 * 15))
  );

  const etaClockString = useMemo(() => {
    if (!liveDistanceInfo) return null;
    return formatEstimatedClockTime(liveDistanceInfo.minutes, nowTick);
  }, [liveDistanceInfo, nowTick]);

  const signalAgeInfo = useMemo(() => {
    if (!driverCoords?.timestamp) return null;
    return formatSignalAge(driverCoords.timestamp, nowTick);
  }, [driverCoords?.timestamp, nowTick]);

  const externalRouteUrl = useMemo(() => {
    const originStr = `${routeOrigin.lat},${routeOrigin.lng}`;
    if (clientCoords) {
      return `https://www.google.com/maps/dir/?api=1&origin=${originStr}&destination=${clientCoords.lat},${clientCoords.lng}&travelmode=driving`;
    }
    if (pedido?.maps_url) return pedido.maps_url;
    if (pedido?.direccion_entrega) {
      return `https://www.google.com/maps/dir/?api=1&origin=${originStr}&destination=${encodeURIComponent(
        `${pedido.direccion_entrega}, República Dominicana`
      )}&travelmode=driving`;
    }
    return '';
  }, [routeOrigin.lat, routeOrigin.lng, clientCoords, pedido?.maps_url, pedido?.direccion_entrega]);

  const handleRoadMetrics = useCallback((m: { km: number; minutes: number } | null) => {
    setRoadMetrics(m);
  }, []);

  const handleCopyLink = () => {
    const url = window.location.href;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-crema via-canvas to-trigo-50 flex flex-col items-center justify-center p-6">
        <div className="relative mb-4">
          <div className="w-20 h-20 rounded-full p-1 bg-gradient-to-br from-frambuesa-500 via-trigo-500 to-chocolate-700 shadow-warm-lg animate-pulse">
            <img
              src={logoDelicias}
              alt="Delicias del Valle"
              className="w-full h-full rounded-full object-cover border-2 border-white"
            />
          </div>
        </div>
        <h2 className="font-serif text-xl font-black text-chocolate-900">Delicias del Valle</h2>
        <p className="font-artisan text-lg text-frambuesa-600 -mt-0.5">Pastelería & Panadería Artesanal</p>
        <p className="text-xs text-chocolate-600 font-semibold mt-3 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-frambuesa-500 animate-ping" />
          <span>Cargando tu seguimiento en vivo...</span>
        </p>
      </div>
    );
  }

  if (notFound || !pedido) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-crema via-canvas to-trigo-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm w-full bg-white p-7 rounded-3xl border border-trigo-200 shadow-warm-lg space-y-4">
          <div className="w-16 h-16 mx-auto rounded-full p-1 bg-gradient-to-br from-frambuesa-500 to-trigo-500">
            <img
              src={logoDelicias}
              alt="Delicias del Valle"
              className="w-full h-full rounded-full object-cover border-2 border-white"
            />
          </div>
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-50 text-frambuesa-600 flex items-center justify-center border border-rose-200">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-serif text-xl font-black text-chocolate-900">Pedido no encontrado</h2>
            <p className="text-xs text-chocolate-600 mt-1.5 leading-relaxed">
              No pudimos localizar una orden con el código <b>"{orderQuery}"</b>. Verifica el enlace enviado por WhatsApp o escríbenos al taller.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => loadPedido(false)}
              className="px-4 py-2.5 bg-frambuesa-600 hover:bg-frambuesa-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-warm cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reintentar</span>
            </button>
            {onBackToApp && (
              <button
                type="button"
                onClick={onBackToApp}
                className="px-4 py-2.5 bg-chocolate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                Volver al Inicio
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const saldoPendiente = Number(pedido.saldo_pendiente) || 0;
  const safeItems = Array.isArray(pedido.items) ? pedido.items : [];
  const deliveryPin = deliveryMeta?.pinEntrega || generateOrderDeliveryPin(pedido.id, pedido.numero_factura);
  const firstName = (pedido.cliente_nombre || 'Cliente').trim().split(/\s+/)[0];
  const showRouteMap = Boolean(!isEntregado && currentStep !== -1 && isDeliveryOrder);

  // Seguridad: si el enlace se abre desde un dispositivo con sesión activa de rol 'delivery', ocultar el PIN
  let isDeliveryStaffViewer = false;
  if (typeof window !== 'undefined') {
    try {
      const saved =
        localStorage.getItem('delicias_active_session_user') ||
        localStorage.getItem('delicias_del_valle_session_user');
      if (saved) {
        const parsed = JSON.parse(saved);
        isDeliveryStaffViewer = String(parsed?.rol || '').toLowerCase() === 'delivery';
      }
    } catch {}
  }

  const driverWaUrl = pedido.repartidor_telefono
    ? generateClientToDriverWhatsAppUrl(pedido.repartidor_telefono, pedido)
    : '';
  const workshopWaUrl = generateClientToWorkshopWhatsAppUrl(pedido);
  const isPinDisabledByClient = Boolean(deliveryMeta?.pinDesactivadoPorCliente);

  const handleToggleClientPinRequirement = async () => {
    if (isDeliveryStaffViewer || isEntregado || deliveryMeta?.pinVerificado || isUpdatingPinPref) return;
    setIsUpdatingPinPref(true);
    const nextDisabled = !isPinDisabledByClient;
    try {
      const saved = await saveOrderDeliveryMetaInSupabase(pedido.id, {
        pinEntrega: deliveryPin,
        pinDesactivadoPorCliente: nextDisabled,
        pinPreferenciaUpdatedAt: new Date().toISOString(),
      });
      if (saved) {
        setDeliveryMeta(saved);
      }
      setLastUpdated(new Date());
    } finally {
      setIsUpdatingPinPref(false);
    }
  };

  const progressWidthPct =
    currentStep <= 1 ? '12%' : currentStep === 2 ? '42%' : currentStep === 3 ? '74%' : '100%';

  return (
    <div className="min-h-screen bg-gradient-to-b from-crema/90 via-canvas to-trigo-50 text-chocolate-900 pb-10">
      {/* HERO HEADER CON IDENTIDAD VISUAL DELICIAS DEL VALLE */}
      <div className="bg-gradient-to-br from-chocolate-900 via-chocolate-800 to-chocolate-700 text-crema relative overflow-hidden shadow-warm-xl">
        {/* Acentos suaves decorativos */}
        <div className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-frambuesa-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-12 w-64 h-64 rounded-full bg-trigo-500/20 blur-3xl" />

        <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-6 pb-8 relative z-10 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full p-0.5 bg-gradient-to-br from-trigo-300 via-frambuesa-400 to-trigo-500 shadow-lg shrink-0">
                <img
                  src={logoDelicias}
                  alt="Delicias del Valle"
                  className="w-full h-full rounded-full object-cover border-2 border-chocolate-900"
                />
              </div>
              <div>
                <h1 className="font-serif text-xl sm:text-2xl font-black tracking-tight text-white leading-none">
                  Delicias del Valle
                </h1>
                <p className="font-artisan text-lg sm:text-xl text-trigo-200 leading-tight mt-0.5">
                  Pastelería &amp; Panadería Artesanal
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyLink}
                className="p-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-crema border border-white/15 transition cursor-pointer backdrop-blur-xs"
                title="Compartir enlace de seguimiento"
              >
                {copiedLink ? <Check className="w-4 h-4 text-emerald-300" /> : <Share2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => loadPedido(true)}
                disabled={isRefreshing}
                className="p-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-crema border border-white/15 transition cursor-pointer disabled:opacity-50 backdrop-blur-xs"
                title="Actualizar seguimiento en vivo"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Saludo personalizado y folio del pedido */}
          <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-[10px] uppercase tracking-[0.18em] font-bold text-trigo-200 flex items-center gap-1.5">
                <Sparkles className="w-3 h-3 text-frambuesa-300" />
                <span>Seguimiento de tu Pedido</span>
              </span>
              <p className="font-serif text-base sm:text-lg font-bold text-white mt-0.5">
                ¡Hola, {firstName}!{' '}
                <span className="font-sans text-xs font-medium text-crema/90">
                  {isEntregado
                    ? 'Gracias por disfrutar nuestras delicias.'
                    : isEnCamino
                    ? 'Tu pedido va en camino hacia ti.'
                    : 'Estamos cuidando cada detalle de tu orden.'}
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-crema text-chocolate-900 font-mono text-xs font-black shadow-xs">
                {pedido.numero_factura}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 text-[10px] font-extrabold flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>En vivo</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* CONTENIDO PRINCIPAL */}
      <div className="max-w-2xl mx-auto px-4 sm:px-6 -mt-4 relative z-20 space-y-4">
        {/* BANNER DE ALERTA DE CERCANÍA (< 5 min o < 500 m) */}
        {isDriverNearby && (
          <div className="bg-gradient-to-r from-frambuesa-600 via-frambuesa-500 to-rose-500 text-white p-4 rounded-3xl shadow-frambuesa-glow border border-frambuesa-300/60 flex items-center gap-3.5 animate-fade-in">
            <div className="w-12 h-12 rounded-2xl bg-white/20 flex items-center justify-center shrink-0 animate-bounce">
              <Bell className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="font-serif text-base font-black tracking-tight">
                ¡Tu repartidor está muy cerca!
              </p>
              <p className="text-xs text-rose-50 font-medium mt-0.5">
                {liveDistanceInfo && etaClockString
                  ? `Llegada estimada en ~${liveDistanceInfo.minutes} min (${etaClockString})${
                      !isDeliveryStaffViewer && !isPinDisabledByClient
                        ? ` • Ten tu PIN ${deliveryPin} a mano.`
                        : ''
                    }`
                  : `Prepárate para recibir tu pedido artesanal en los próximos minutos${
                      !isDeliveryStaffViewer && !isPinDisabledByClient ? ` • PIN: ${deliveryPin}` : ''
                    }`}
              </p>
            </div>
          </div>
        )}

        {/* TARJETA DE PROGRESO ARTESANAL */}
        <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-trigo-100 pb-3.5">
            <div>
              <span className="text-[10px] font-black uppercase tracking-[0.16em] text-trigo-700 block">
                Estado Actual
              </span>
              <h2 className="font-serif text-base sm:text-lg font-black text-chocolate-900 mt-0.5">
                {currentStep === -1
                  ? '❌ Este pedido fue cancelado'
                  : isEntregado
                  ? '🎉 ¡Tu pedido fue entregado con amor!'
                  : isEnCamino
                  ? '🛵 ¡Tu pedido va en camino!'
                  : currentStep === 2
                  ? '🍰 En taller: Horneando y decorando'
                  : '📋 Pedido confirmado en taller'}
              </h2>
            </div>

            {!isEntregado && liveDistanceInfo && (
              <div className="px-3 py-1.5 rounded-2xl bg-crema border border-trigo-300 text-right">
                <span className="text-[10px] uppercase font-extrabold text-trigo-800 block leading-none">
                  {routeOrigin.isLiveDriver ? 'Llegada aprox.' : 'Trayecto est.'}
                </span>
                <span className="font-mono text-xs sm:text-sm font-black text-frambuesa-600">
                  {routeOrigin.isLiveDriver && etaClockString
                    ? `${etaClockString} (~${liveDistanceInfo.minutes} min)`
                    : `~${liveDistanceInfo.minutes} min (${liveDistanceInfo.km} km)`}
                </span>
              </div>
            )}
          </div>

          {/* Línea de Progreso Continua con 4 Hitos */}
          <div className="relative pt-1">
            <div className="absolute top-5 left-[12%] right-[12%] h-1.5 bg-trigo-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-trigo-500 via-frambuesa-500 to-emerald-500 rounded-full transition-all duration-700"
                style={{ width: currentStep === -1 ? '0%' : progressWidthPct }}
              />
            </div>

            <div className="grid grid-cols-4 gap-2 text-center relative z-10">
              {[
                { step: 1, label: 'Confirmado', icon: <Check className="w-4 h-4" /> },
                { step: 2, label: 'En Taller', icon: <Flame className="w-4 h-4" /> },
                { step: 3, label: 'En Camino', icon: <Truck className="w-4 h-4" /> },
                { step: 4, label: 'Entregado', icon: <CheckCircle2 className="w-4 h-4" /> },
              ].map((item) => {
                const isDone = currentStep > item.step || (item.step === 4 && currentStep === 4);
                const isActive = currentStep === item.step && item.step < 4;
                return (
                  <div key={item.step} className="space-y-1.5">
                    <div
                      className={`w-10 h-10 mx-auto rounded-full flex items-center justify-center font-bold text-xs transition-all border-2 ${
                        isDone
                          ? 'bg-emerald-600 text-white border-emerald-200 shadow-sm'
                          : isActive
                          ? 'bg-frambuesa-500 text-white border-frambuesa-200 shadow-frambuesa-glow scale-105'
                          : 'bg-white text-trigo-400 border-trigo-200'
                      }`}
                    >
                      {item.icon}
                    </div>
                    <span
                      className={`text-[10px] sm:text-[11px] font-bold block ${
                        isActive
                          ? 'text-frambuesa-700'
                          : isDone
                          ? 'text-chocolate-800'
                          : 'text-trigo-600'
                      }`}
                    >
                      {item.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* MAPA INTERACTIVO DE RUTA EN VIVO (SIEMPRE VISIBLE PARA DELIVERY ACTIVO) */}
        {showRouteMap && (
          <div className="bg-white p-4 sm:p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                    routeOrigin.isLiveDriver
                      ? 'bg-frambuesa-50 text-frambuesa-600 border-frambuesa-200'
                      : 'bg-crema text-chocolate-700 border-trigo-300'
                  }`}
                >
                  {routeOrigin.isLiveDriver ? (
                    <Navigation className="w-5 h-5" />
                  ) : (
                    <Store className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="font-serif text-sm sm:text-base font-black text-chocolate-900 leading-tight">
                    {routeOrigin.isLiveDriver
                      ? 'Ruta en Vivo de tu Repartidor'
                      : 'Mapa de Ruta de Entrega'}
                  </h3>
                  {liveDistanceInfo ? (
                    <p className="text-xs text-chocolate-600 font-semibold mt-0.5">
                      {routeOrigin.isLiveDriver ? (
                        <>
                          A <b className="text-frambuesa-600">{liveDistanceInfo.km} km</b> (~{liveDistanceInfo.minutes} min)
                          {etaClockString ? ` • Llega aprox. ${etaClockString}` : ''}
                        </>
                      ) : (
                        <>
                          Desde el taller: <b className="text-chocolate-900">{liveDistanceInfo.km} km</b> (~{liveDistanceInfo.minutes} min)
                        </>
                      )}
                    </p>
                  ) : (
                    <p className="text-[11px] text-chocolate-500 mt-0.5">
                      {routeOrigin.isLiveDriver
                        ? 'Ubicación GPS activa en tiempo real'
                        : 'Esperando inicio del recorrido desde el taller'}
                    </p>
                  )}
                </div>
              </div>

              {driverCoords?.speedKmh !== null &&
                driverCoords?.speedKmh !== undefined &&
                driverCoords.speedKmh > 0 && (
                  <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-crema text-chocolate-800 border border-trigo-300 font-black shrink-0">
                    {driverCoords.speedKmh} km/h
                  </span>
                )}
            </div>

            {/* Componente dedicado del mapa Leaflet (siempre monta limpio en DOM) */}
            <LiveTrackingRouteMap
              routeOrigin={routeOrigin}
              clientCoords={clientCoords}
              direccionEntrega={pedido.direccion_entrega}
              signalAgeInfo={signalAgeInfo}
              onRoadMetrics={handleRoadMetrics}
            />

            {/* Pie del Mapa: Leyenda + Botón Google Maps */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
              <div className="flex items-center gap-3 text-chocolate-700 font-bold">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-crema border border-trigo-200">
                  {routeOrigin.isLiveDriver ? '🛵 Repartidor' : '🏬 Taller'}
                </span>
                {clientCoords && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-frambuesa-50 text-frambuesa-800 border border-frambuesa-200">
                    🏠 Tu entrega
                  </span>
                )}
              </div>

              {externalRouteUrl && (
                <a
                  href={externalRouteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-chocolate-800 hover:bg-chocolate-900 text-crema font-bold flex items-center gap-1.5 shadow-warm transition"
                >
                  <span>Ver ruta en Google Maps</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* PIN DE ENTREGA SEGURA (Estética Sello Dorado Artesanal + Control Cliente) */}
        {isDeliveryOrder && currentStep !== -1 && (
          <div
            className={`p-5 rounded-3xl border-2 shadow-warm space-y-3.5 ${
              deliveryMeta?.pinVerificado
                ? 'bg-emerald-50/90 border-emerald-300'
                : isPinDisabledByClient
                ? 'bg-trigo-50 border-trigo-300'
                : 'bg-gradient-to-br from-crema via-white to-frambuesa-50/50 border-trigo-300'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${
                    deliveryMeta?.pinVerificado
                      ? 'bg-emerald-600 text-white'
                      : isPinDisabledByClient
                      ? 'bg-trigo-200 text-chocolate-700'
                      : 'bg-gradient-to-br from-frambuesa-500 to-frambuesa-600 text-white'
                  }`}
                >
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-sm sm:text-base font-black text-chocolate-900">
                    {deliveryMeta?.pinVerificado
                      ? 'Entrega Verificada con PIN Seguro'
                      : isPinDisabledByClient
                      ? 'PIN de Entrega Desactivado'
                      : 'Tu PIN de Entrega Segura'}
                  </h3>
                  <p className="text-[11px] text-chocolate-600 mt-0.5 leading-snug">
                    {deliveryMeta?.pinVerificado
                      ? 'Tu código fue validado exitosamente al entregar tu pedido.'
                      : isPinDisabledByClient
                      ? 'Autorizaste recibir sin PIN (el repartidor igual tomará foto de respaldo).'
                      : 'Dicta este código de 4 dígitos al repartidor únicamente cuando tengas tu pedido en mano.'}
                  </p>
                </div>
              </div>

              {!isPinDisabledByClient && (
                <div className="flex items-center gap-2 self-end sm:self-center">
                  {isDeliveryStaffViewer ? (
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1.5">
                        {['•', '•', '•', '•'].map((dot, i) => (
                          <span
                            key={i}
                            className="w-10 h-11 rounded-2xl font-mono text-xl font-black flex items-center justify-center border-2 bg-stone-100 text-stone-400 border-stone-300"
                          >
                            {dot}
                          </span>
                        ))}
                      </div>
                      <span className="text-[10px] font-bold text-stone-500">
                        Oculto para rol repartidor (solo cliente)
                      </span>
                    </div>
                  ) : (
                    deliveryPin.split('').map((digit, i) => (
                      <span
                        key={i}
                        className={`w-10 h-11 rounded-2xl font-mono text-xl font-black flex items-center justify-center border-2 shadow-sm ${
                          deliveryMeta?.pinVerificado
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : 'bg-white text-chocolate-900 border-trigo-400'
                        }`}
                      >
                        {digit}
                      </span>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Interruptor exclusivo del cliente */}
            {!isEntregado && !deliveryMeta?.pinVerificado && !isDeliveryStaffViewer && (
              <div className="pt-3 border-t border-trigo-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-chocolate-600 font-medium">
                  {isPinDisabledByClient
                    ? '¿Deseas volver a exigir el PIN al entregar?'
                    : '¿Recibe un familiar/recepción o prefieres entregar sin PIN?'}
                </span>
                <button
                  type="button"
                  onClick={handleToggleClientPinRequirement}
                  disabled={isUpdatingPinPref}
                  className={`px-3.5 py-1.5 rounded-xl font-bold text-[11px] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    isPinDisabledByClient
                      ? 'bg-frambuesa-600 hover:bg-frambuesa-700 text-white shadow-xs'
                      : 'bg-white hover:bg-crema text-chocolate-800 border border-trigo-300'
                  }`}
                >
                  <span>
                    {isUpdatingPinPref
                      ? 'Guardando...'
                      : isPinDisabledByClient
                      ? 'Activar PIN de Seguridad'
                      : 'Desactivar PIN de Entrega'}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* FOTOS DE CONFIANZA (ESTILO POLAROID BOUTIQUE) */}
        {(deliveryMeta?.fotoSalidaUrl || deliveryMeta?.fotoEntregaUrl) && (
          <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-3.5">
            <div className="flex items-center gap-2 border-b border-trigo-100 pb-2.5">
              <Camera className="w-4 h-4 text-frambuesa-600" />
              <h3 className="font-serif text-sm font-black text-chocolate-900">
                Verificación Fotográfica de tu Pedido
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {deliveryMeta.fotoSalidaUrl && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxPhoto({
                      url: deliveryMeta.fotoSalidaUrl!,
                      title: 'Tu pedido listo al salir del taller',
                    })
                  }
                  className="text-left p-2.5 rounded-2xl border border-trigo-200 hover:border-frambuesa-400 bg-crema/40 transition group cursor-pointer shadow-2xs"
                >
                  <div className="rounded-xl overflow-hidden bg-white">
                    <img
                      src={deliveryMeta.fotoSalidaUrl}
                      alt="Pastel listo al salir"
                      className="w-full h-44 object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  </div>
                  <div className="pt-2.5 px-1">
                    <span className="text-xs font-black text-chocolate-900 block">
                      📸 Listo al salir del taller
                    </span>
                    {deliveryMeta.fotoSalidaAt && (
                      <span className="text-[10px] text-chocolate-500">
                        {new Date(deliveryMeta.fotoSalidaAt).toLocaleTimeString('es-DO', {
                          hour: 'numeric',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </span>
                    )}
                  </div>
                </button>
              )}

              {deliveryMeta.fotoEntregaUrl && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxPhoto({
                      url: deliveryMeta.fotoEntregaUrl!,
                      title: 'Prueba fotográfica de entrega confirmada',
                    })
                  }
                  className="text-left p-2.5 rounded-2xl border border-emerald-200 hover:border-emerald-400 bg-emerald-50/50 transition group cursor-pointer shadow-2xs"
                >
                  <div className="rounded-xl overflow-hidden bg-white">
                    <img
                      src={deliveryMeta.fotoEntregaUrl}
                      alt="Foto de entrega"
                      className="w-full h-44 object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  </div>
                  <div className="pt-2.5 px-1">
                    <span className="text-xs font-black text-emerald-900 block">
                      ✅ Entrega confirmada
                    </span>
                    {deliveryMeta.fotoEntregaAt && (
                      <span className="text-[10px] text-emerald-700">
                        {new Date(deliveryMeta.fotoEntregaAt).toLocaleTimeString('es-DO', {
                          hour: 'numeric',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </span>
                    )}
                  </div>
                </button>
              )}
            </div>
          </div>
        )}

        {/* DIRECCIÓN, REPARTIDOR Y CONTACTO */}
        <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-trigo-100 pb-3">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-frambuesa-600" />
              <h3 className="font-serif text-sm font-black text-chocolate-900">
                Detalles de Entrega
              </h3>
            </div>
            <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-crema text-chocolate-800 border border-trigo-200">
              {pedido.fecha_entrega ? `${formatDate(pedido.fecha_entrega)} • ` : ''}
              {pedido.hora_entrega || 'Por coordinar'}
            </span>
          </div>

          <div className="bg-canvas p-3.5 rounded-2xl border border-trigo-200/80 space-y-1">
            <p className="text-xs sm:text-sm text-chocolate-900 font-bold leading-snug">
              {pedido.direccion_entrega || 'Retiro en taller Delicias del Valle'}
            </p>
            {pedido.punto_referencia && (
              <p className="text-xs text-frambuesa-700 font-medium italic">
                📌 Referencia: {pedido.punto_referencia}
              </p>
            )}
          </div>

          {(pedido.repartidor_nombre || driverCoords?.driverName) && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-crema to-trigo-50 border border-trigo-300 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-chocolate-800 text-crema flex items-center justify-center font-bold text-base shadow-sm">
                  🛵
                </div>
                <div>
                  <span className="text-[10px] text-trigo-800 uppercase font-extrabold tracking-wider block">
                    Tu Repartidor Asignado
                  </span>
                  <span className="text-sm font-black text-chocolate-900">
                    {pedido.repartidor_nombre || driverCoords?.driverName}
                  </span>
                </div>
              </div>

              {pedido.repartidor_telefono && (
                <div className="flex items-center gap-1.5">
                  <a
                    href={`tel:${pedido.repartidor_telefono.replace(/\D/g, '')}`}
                    className="px-3.5 py-2 bg-chocolate-800 hover:bg-chocolate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Llamar</span>
                  </a>
                  {driverWaUrl && (
                    <a
                      href={driverWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 bg-[#25D366] hover:bg-[#1EBE5D] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          <a
            href={workshopWaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3 px-4 rounded-2xl bg-crema hover:bg-trigo-100 text-chocolate-900 border border-trigo-300 text-xs font-extrabold flex items-center justify-center gap-2 transition shadow-2xs"
          >
            <MessageSquare className="w-4 h-4 text-frambuesa-600" />
            <span>¿Necesitas ayuda? Escribir al Taller Delicias del Valle</span>
          </a>
        </div>

        {/* TARJETA DE CUIDADOS DEL PASTEL ARTESANAL */}
        <div className="bg-gradient-to-br from-crema via-crema-light to-white p-5 rounded-3xl border border-trigo-300 shadow-warm space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-chocolate-800 text-crema flex items-center justify-center shrink-0">
              <Snowflake className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-serif text-sm font-black text-chocolate-900">
                Cuidados para tu Pastel Artesanal
              </h3>
              <p className="text-[11px] text-chocolate-600">
                Recomendaciones de nuestro taller para conservar su frescura:
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] text-chocolate-800">
            <div className="bg-white/90 p-3 rounded-2xl border border-trigo-200 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-frambuesa-600 shrink-0 mt-0.5" />
              <span>
                <strong>Refrigera al recibir:</strong> guárdalo en nevera (4°C – 6°C) lejos de olores fuertes.
              </span>
            </div>
            <div className="bg-white/90 p-3 rounded-2xl border border-trigo-200 flex items-start gap-2">
              <Clock className="w-4 h-4 text-trigo-700 shrink-0 mt-0.5" />
              <span>
                <strong>Antes de servir:</strong> sácalo 15 a 20 min antes de cortar para máxima suavidad.
              </span>
            </div>
            <div className="bg-white/90 p-3 rounded-2xl border border-trigo-200 flex items-start gap-2">
              <Truck className="w-4 h-4 text-chocolate-700 shrink-0 mt-0.5" />
              <span>
                <strong>Al trasladarlo:</strong> llévalo en superficie plana y con aire acondicionado.
              </span>
            </div>
            <div className="bg-white/90 p-3 rounded-2xl border border-trigo-200 flex items-start gap-2">
              <Flame className="w-4 h-4 text-frambuesa-600 shrink-0 mt-0.5" />
              <span>
                <strong>Evita calor directo:</strong> mantenlo alejado del sol o ventanas calientes.
              </span>
            </div>
          </div>
        </div>

        {/* DETALLE DEL PEDIDO */}
        <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-3">
          <div className="flex items-center justify-between border-b border-trigo-100 pb-2.5">
            <h3 className="font-serif text-sm font-black text-chocolate-900 flex items-center gap-2">
              <Cake className="w-4 h-4 text-frambuesa-600" />
              <span>Detalle de tu Pedido</span>
            </h3>
            <span className="text-[11px] font-bold text-trigo-700">
              {safeItems.length} producto{safeItems.length !== 1 ? 's' : ''}
            </span>
          </div>

          {safeItems.length > 0 ? (
            <div className="divide-y divide-trigo-100 text-xs">
              {safeItems.map((item, idx) => (
                <div key={item.id || idx} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-bold text-chocolate-900 block">
                      {item.cantidad}x {item.receta_nombre}
                    </span>
                    <span className="text-[11px] text-chocolate-500 block mt-0.5">
                      {[formatDisplayTamano(item.tamano_porciones), item.masa_base, item.relleno]
                        .filter((v) => v && !v.toLowerCase().startsWith('no aplica'))
                        .join(' • ')}
                    </span>
                    {item.dedicatoria && (
                      <span className="text-[11px] text-frambuesa-700 italic block mt-0.5">
                        “{item.dedicatoria}”
                      </span>
                    )}
                  </div>
                  <span className="font-extrabold text-chocolate-900 font-mono shrink-0">
                    {formatCurrency(item.subtotal)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-chocolate-500 py-2">
              Tu pedido artesanal está registrado y en seguimiento activo.
            </p>
          )}

          <div className="pt-3 border-t border-trigo-200 flex items-center justify-between text-xs font-bold">
            <span className="text-chocolate-600">Total de la Orden:</span>
            <span className="font-mono text-base font-black text-chocolate-900">
              {formatCurrency(pedido.total)}
            </span>
          </div>

          {saldoPendiente > 0 && !isEntregado && (
            <div className="p-3.5 rounded-2xl bg-frambuesa-50 border border-frambuesa-200 flex items-center justify-between text-xs">
              <span className="font-bold text-chocolate-900">Saldo Pendiente al Recibir:</span>
              <span className="font-black text-base text-frambuesa-600 font-mono">
                {formatCurrency(saldoPendiente)}
              </span>
            </div>
          )}
        </div>

        {/* PIE DE MARCA */}
        <div className="text-center pt-4 pb-2 space-y-1">
          <p className="font-artisan text-2xl text-chocolate-800">Delicias del Valle</p>
          <p className="text-[11px] font-semibold text-chocolate-600 flex items-center justify-center gap-1">
            <span>Hecho con amor</span>
            <Heart className="w-3 h-3 text-frambuesa-500 fill-frambuesa-500" />
            <span>@deliciasdelvallerd</span>
          </p>
          <p className="text-[10px] text-trigo-700">
            Última actualización: {lastUpdated.toLocaleTimeString('es-DO')}
          </p>
        </div>
      </div>

      {/* Lightbox para ver fotos en grande */}
      {lightboxPhoto && (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-chocolate-900/85 backdrop-blur-sm animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl p-4 max-w-md w-full space-y-3 shadow-2xl border border-trigo-300"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-serif text-sm font-black text-chocolate-900">
                {lightboxPhoto.title}
              </h4>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="p-1.5 rounded-full bg-crema hover:bg-trigo-200 text-chocolate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxPhoto.url}
              alt={lightboxPhoto.title}
              className="w-full max-h-[75vh] object-contain rounded-2xl border border-trigo-200 bg-canvas"
            />
          </div>
        </div>
      )}
    </div>
  );
};
export default PublicOrderTrackingPage;
