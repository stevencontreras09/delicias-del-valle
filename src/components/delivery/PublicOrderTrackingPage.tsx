import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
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
      <div style="position:relative; width:44px; height:44px; display:flex; align-items:center; justify-content:center;">
        <span style="position:absolute; inset:0; border-radius:9999px; background:rgba(14,165,233,0.35); animation:ping 1.6s cubic-bezier(0,0,0.2,1) infinite;"></span>
        <div style="position:relative; width:38px; height:38px; border-radius:9999px; background:#0284c7; color:#ffffff; border:3px solid #ffffff; box-shadow:0 6px 14px rgba(2,132,199,0.45); display:flex; align-items:center; justify-content:center; font-size:18px;">
          🛵
        </div>
      </div>
    `,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });

const createWorkshopMarkerIcon = () =>
  L.divIcon({
    className: 'custom-workshop-pin',
    html: `
      <div style="width:36px; height:36px; border-radius:9999px; background:#5D4037; color:#ffffff; border:3px solid #ffffff; box-shadow:0 4px 12px rgba(0,0,0,0.35); display:flex; align-items:center; justify-content:center; font-size:17px;">
        🏬
      </div>
    `,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });

const createClientMarkerIcon = () =>
  L.divIcon({
    className: 'custom-client-dest-pin',
    html: `
      <div style="width:38px; height:38px; border-radius:9999px; background:#E91E63; color:#ffffff; border:3px solid #ffffff; box-shadow:0 5px 14px rgba(233,30,99,0.45); display:flex; align-items:center; justify-content:center; font-size:18px;">
        🏠
      </div>
    `,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });

const escapeHtml = (value: string): string =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const formatSignalAge = (timestampMs: number, nowMs: number): { label: string; tone: 'fresh' | 'warm' | 'stale' } => {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 10) return { label: 'Actualizado hace unos segundos', tone: 'fresh' };
  if (diffSec < 45) return { label: `Actualizado hace ${diffSec} s`, tone: 'fresh' };
  if (diffSec < 180) {
    const mins = Math.max(1, Math.round(diffSec / 60));
    return { label: `Actualizado hace ${mins} min`, tone: 'warm' };
  }
  const mins = Math.round(diffSec / 60);
  return { label: `Última señal hace ${mins} min`, tone: 'stale' };
};

const formatEstimatedClockTime = (minutesFromNow: number, nowMs: number): string => {
  const arrival = new Date(nowMs + minutesFromNow * 60 * 1000);
  return arrival.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit', hour12: true });
};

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
  const [mapLayerType, setMapLayerType] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Ubicación del taller (configurable desde la app)
  const [workshopLocation, setWorkshopLocation] = useState<WorkshopLocation>(() =>
    getSavedWorkshopCoords()
  );

  // Metadata de entrega (fotos de salida/entrega + estado de PIN)
  const [deliveryMeta, setDeliveryMeta] = useState<OrderDeliveryTrackingMeta | null>(null);
  const [isUpdatingPinPref, setIsUpdatingPinPref] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<{ url: string; title: string } | null>(null);

  // Coordenadas del cliente geocodificadas automáticamente si el pedido solo tenía dirección escrita
  const [geocodedClientCoords, setGeocodedClientCoords] = useState<{ lat: number; lng: number } | null>(null);

  // Coordenadas en tiempo real del repartidor
  const [driverCoords, setDriverCoords] = useState<DriverLiveLocation | null>(null);

  // Distancia y duración real de la ruta vial (OSRM)
  const [roadMetrics, setRoadMetrics] = useState<{ km: number; minutes: number } | null>(null);

  // Refs de Leaflet
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);

  const supabase = getSupabaseClient();

  // Reloj ligero cada 5s para mantener fresco el contador "Actualizado hace X s" y la hora estimada
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  // Cargar ubicación personalizada del taller
  useEffect(() => {
    let active = true;
    fetchWorkshopLocationFromSupabase().then((loc) => {
      if (active && loc) setWorkshopLocation(loc);
    });
    return () => {
      active = false;
    };
  }, []);

  // 1. Cargar pedido público (con pedido_items + ubicaciones_gps_meta), GPS persistido y fotos/PIN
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
          setPedido(found);
          setNotFound(false);
          setLastUpdated(new Date());

          const [liveLoc, orderMeta] = await Promise.all([
            fetchDriverLiveTrackingFromSupabase(found.id, found.repartidor_nombre),
            fetchOrderDeliveryMetaFromSupabase(found.id),
          ]);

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

  // 2. Suscripción en Tiempo Real con Supabase WebSockets para cambios de estado de este pedido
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
                  confetti({ particleCount: 80, spread: 60, origin: { y: 0.6 } });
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

  // 3. Suscripción al Canal Broadcast GPS en Tiempo Real + refresco periódico desde Supabase
  useEffect(() => {
    if (!pedido?.id || !supabase) return;
    const client = supabase;
    const pedidoId = pedido.id;
    const driverAssigned = pedido.repartidor_nombre;

    // Respaldo inmediato de caché local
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

    // Refresco periódico cada 12 segundos (GPS + fotos/PIN) por si el navegador móvil pausa WebSockets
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
    }, 12000);

    return () => {
      window.clearInterval(pollInterval);
      client.removeChannel(trackingChannel);
    };
  }, [pedido?.id, pedido?.repartidor_nombre, supabase]);

  // Coordenadas directas del cliente (desde lat/lng o maps_url)
  const directClientCoords = useMemo(() => {
    if (!pedido) return null;
    return extractCoordsFromPedido(pedido);
  }, [pedido]);

  // Si el pedido solo tiene dirección escrita sin pin GPS, intentar geocodificar con Photon/OSM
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

  // Etapa numérica del stepper (1 a 4)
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

  // Punto de origen de la ruta: si hay GPS del repartidor en vivo, partir desde el repartidor; si no, desde el Taller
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

  // Distancia y tiempo estimado (prioriza OSRM real, con fallback Haversine)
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

  // Alerta de cercanía (<= 0.5 km o <= 5 min con GPS activo, o alerta manual reciente < 15 min)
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

  // Enlace externo a Google Maps con la ruta trazada origen -> destino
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

  const showRouteMap = Boolean(pedido && !isEntregado && currentStep !== -1 && isDeliveryOrder);

  // 4. Inicializar mapa Leaflet cuando la sección del mapa está visible
  useEffect(() => {
    if (!showRouteMap || !mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    const initialCenter: [number, number] = driverCoords
      ? [driverCoords.lat, driverCoords.lng]
      : clientCoords
      ? [clientCoords.lat, clientCoords.lng]
      : [workshopLocation.lat, workshopLocation.lng];

    const map = L.map(mapContainerRef.current, {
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

    const timer = window.setTimeout(() => map.invalidateSize(), 200);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && mapContainerRef.current) {
      resizeObserver = new ResizeObserver(() => map.invalidateSize());
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      window.clearTimeout(timer);
      if (resizeObserver) resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      overlayGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showRouteMap]);

  // Cambiar capa Calles / Satélite
  useEffect(() => {
    if (!tileLayerRef.current) return;
    const url =
      mapLayerType === 'hybrid'
        ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=es'
        : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=es';
    tileLayerRef.current.setUrl(url);
  }, [mapLayerType]);

  // 5. Renderizar pines y trazado de ruta real en Leaflet
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = overlayGroupRef.current;
    if (!showRouteMap || !map || !group) return;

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
        `<div style="font-size:12px;"><strong>${escapeHtml(
          routeOrigin.label
        )}</strong><br/>${
          routeOrigin.isLiveDriver ? 'Ubicación GPS en vivo' : 'Punto de salida del pedido'
        }</div>`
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
          `<div style="font-size:12px;"><strong>Tu Ubicación de Entrega</strong><br/>${escapeHtml(
            pedido?.direccion_entrega || 'Destino del pedido'
          )}</div>`
        )
        .addTo(group);

      const routeColor = routeOrigin.isLiveDriver ? '#0284c7' : '#E91E63';
      const fallbackLine = L.polyline([originPos, destPos], {
        color: routeColor,
        weight: 4,
        opacity: 0.7,
        dashArray: '8, 8',
      }).addTo(group);

      fetchRoadRouteGeometry([routeOrigin, clientCoords], abortController.signal).then((geo) => {
        if (abortController.signal.aborted) return;
        if (geo.distanceKm !== null && geo.durationMinutes !== null) {
          setRoadMetrics({ km: geo.distanceKm, minutes: geo.durationMinutes });
        }
        if (geo.isRoadGeometry && geo.coordinates.length >= 2) {
          group.removeLayer(fallbackLine);
          L.polyline(geo.coordinates, {
            color: routeColor,
            weight: 5,
            opacity: 0.92,
            lineJoin: 'round',
          }).addTo(group);
        }
      });
    } else {
      setRoadMetrics(null);
    }

    if (boundsPoints.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [42, 42], maxZoom: 16 });
    } else if (boundsPoints.length === 1) {
      map.setView(boundsPoints[0], 15);
    }

    return () => {
      abortController.abort();
    };
  }, [showRouteMap, routeOrigin, clientCoords, pedido?.direccion_entrega]);

  const handleCopyLink = () => {
    const url = window.location.href;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 rounded-2xl bg-frambuesa-500/20 text-frambuesa-600 flex items-center justify-center animate-bounce mb-3 shadow-warm">
          <Cake className="w-6 h-6" />
        </div>
        <p className="text-sm font-bold text-chocolate-900">Consultando tu pedido en vivo...</p>
        <p className="text-xs text-chocolate-500 mt-1">Delicias del Valle • Repostería Fina</p>
      </div>
    );
  }

  if (notFound || !pedido) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-full bg-red-100 text-red-500 flex items-center justify-center mb-4 shadow-sm">
          <AlertCircle className="w-8 h-8" />
        </div>
        <h2 className="text-lg font-black text-chocolate-900 mb-1">Pedido no encontrado</h2>
        <p className="text-xs text-chocolate-600 max-w-sm mb-5">
          No pudimos localizar una orden con el código "{orderQuery}". Verifica el enlace que te enviamos por WhatsApp o comunícate con el taller.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => loadPedido(false)}
            className="px-4 py-2 bg-frambuesa-600 hover:bg-frambuesa-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reintentar</span>
          </button>
          {onBackToApp && (
            <button
              type="button"
              onClick={onBackToApp}
              className="px-4 py-2 bg-chocolate-700 text-white rounded-xl text-xs font-bold"
            >
              Volver al Inicio
            </button>
          )}
        </div>
      </div>
    );
  }

  const saldoPendiente = Number(pedido.saldo_pendiente) || 0;
  const safeItems = Array.isArray(pedido.items) ? pedido.items : [];
  const deliveryPin = deliveryMeta?.pinEntrega || generateOrderDeliveryPin(pedido.id, pedido.numero_factura);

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

  return (
    <div className="min-h-screen bg-canvas text-chocolate-900 py-6 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-4">
        {/* Encabezado de Marca */}
        <div className="bg-white p-4 sm:p-5 rounded-3xl border border-trigo-200 shadow-warm flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-frambuesa-500 to-frambuesa-600 text-white flex items-center justify-center shadow-warm shrink-0">
              <Cake className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[10px] uppercase font-black text-frambuesa-600 tracking-wider block">
                Seguimiento en Tiempo Real
              </span>
              <h1 className="text-base sm:text-lg font-black text-chocolate-900">
                Delicias del Valle
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="text-right">
              <span className="text-xs font-mono font-black text-chocolate-900 block">
                {pedido.numero_factura}
              </span>
              <span className="text-[10px] text-emerald-600 font-bold flex items-center justify-end gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>En vivo</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => loadPedido(true)}
              disabled={isRefreshing}
              className="p-2 rounded-xl bg-crema hover:bg-amber-100 text-chocolate-700 border border-trigo-200 transition cursor-pointer disabled:opacity-50"
              title="Actualizar estado y ubicación"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* BANNER DE ALERTA DE CERCANÍA (< 5 min o < 500 m) */}
        {isDriverNearby && (
          <div className="bg-gradient-to-r from-sky-600 to-emerald-600 text-white p-4 rounded-3xl shadow-lg border border-sky-400/50 flex items-center justify-between gap-3 animate-fade-in">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-white/20 flex items-center justify-center shrink-0 animate-bounce">
                <Bell className="w-6 h-6 text-white" />
              </div>
              <div>
                <p className="text-sm font-black tracking-tight">
                  ¡Tu repartidor está muy cerca!
                </p>
                <p className="text-xs text-sky-50 font-medium mt-0.5">
                  {liveDistanceInfo && etaClockString
                    ? `Llegada estimada en ~${liveDistanceInfo.minutes} min (${etaClockString})${
                        !isDeliveryStaffViewer && !isPinDisabledByClient ? ` • Ten tu PIN ${deliveryPin} a mano.` : ''
                      }`
                    : `Prepárate para recibir tu pedido en los próximos minutos${
                        !isDeliveryStaffViewer && !isPinDisabledByClient ? ` • PIN: ${deliveryPin}` : ''
                      }`}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Stepper Visual de Estado del Pedido */}
        <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-5">
          <div className="flex items-center justify-between border-b border-trigo-100 pb-3">
            <div>
              <h2 className="text-xs font-black uppercase text-chocolate-800 tracking-wider">
                Estado de tu Pedido
              </h2>
              <p className="text-sm font-bold text-frambuesa-600 mt-0.5">
                {currentStep === -1
                  ? '❌ Este pedido fue cancelado'
                  : isEntregado
                  ? '🎉 ¡Tu pedido ha sido entregado!'
                  : isEnCamino
                  ? '🛵 ¡Tu pedido va en camino a tu dirección!'
                  : currentStep === 2
                  ? '🍰 En taller: Horneando y decorando con amor'
                  : '📋 Pedido confirmado en taller'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleCopyLink}
              className="p-2 rounded-xl bg-crema hover:bg-amber-100 text-chocolate-700 text-xs font-bold flex items-center gap-1.5 transition"
              title="Copiar enlace de seguimiento"
            >
              {copiedLink ? <Check className="w-4 h-4 text-emerald-600" /> : <Share2 className="w-4 h-4" />}
              <span className="hidden sm:inline">{copiedLink ? '¡Copiado!' : 'Compartir'}</span>
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="space-y-1.5">
              <div
                className={`w-9 h-9 mx-auto rounded-full flex items-center justify-center font-bold text-xs transition-all ${
                  currentStep >= 1
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : 'bg-trigo-100 text-gray-400'
                }`}
              >
                ✓
              </div>
              <span className="text-[10px] font-bold block text-chocolate-700">Confirmado</span>
            </div>

            <div className="space-y-1.5">
              <div
                className={`w-9 h-9 mx-auto rounded-full flex items-center justify-center font-bold text-xs transition-all ${
                  currentStep >= 2
                    ? 'bg-amber-500 text-white shadow-xs ring-4 ring-amber-100'
                    : 'bg-trigo-100 text-gray-400'
                } ${currentStep === 2 ? 'animate-pulse' : ''}`}
              >
                <Flame className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold block text-chocolate-700">En Taller</span>
            </div>

            <div className="space-y-1.5">
              <div
                className={`w-9 h-9 mx-auto rounded-full flex items-center justify-center font-bold text-xs transition-all ${
                  currentStep >= 3
                    ? 'bg-sky-500 text-white shadow-xs ring-4 ring-sky-100'
                    : 'bg-trigo-100 text-gray-400'
                } ${currentStep === 3 ? 'animate-pulse' : ''}`}
              >
                <Truck className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold block text-chocolate-700">En Camino</span>
            </div>

            <div className="space-y-1.5">
              <div
                className={`w-9 h-9 mx-auto rounded-full flex items-center justify-center font-bold text-xs transition-all ${
                  currentStep >= 4
                    ? 'bg-emerald-600 text-white shadow-xs ring-4 ring-emerald-100'
                    : 'bg-trigo-100 text-gray-400'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold block text-chocolate-700">Entregado</span>
            </div>
          </div>
        </div>

        {/* Mapa Interactivo de Ruta de Entrega con ETA exacta e indicador de señal fresca */}
        {showRouteMap && (
          <div className="bg-white p-4 sm:p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold shrink-0 ${
                    routeOrigin.isLiveDriver
                      ? 'bg-sky-50 text-sky-600'
                      : 'bg-frambuesa-50 text-frambuesa-600'
                  }`}
                >
                  {routeOrigin.isLiveDriver ? (
                    <Navigation className="w-4 h-4" />
                  ) : (
                    <Store className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h3 className="text-xs font-black uppercase text-chocolate-900 tracking-wider">
                    {routeOrigin.isLiveDriver
                      ? 'Ruta en Vivo del Repartidor'
                      : 'Ruta Estimada de Entrega'}
                  </h3>
                  {liveDistanceInfo ? (
                    <p className="text-xs text-sky-700 font-bold">
                      {routeOrigin.isLiveDriver
                        ? `A ~${liveDistanceInfo.minutes} min (${liveDistanceInfo.km} km)${
                            etaClockString ? ` • Llega aprox. ${etaClockString}` : ''
                          }`
                        : `Trayecto desde el taller: ~${liveDistanceInfo.minutes} min (${liveDistanceInfo.km} km)`}
                    </p>
                  ) : (
                    <p className="text-[11px] text-gray-500">
                      {routeOrigin.isLiveDriver
                        ? 'Repartidor transmitiendo ubicación en vivo'
                        : 'Esperando señal GPS del repartidor al iniciar el recorrido'}
                    </p>
                  )}
                </div>
              </div>

              {driverCoords?.speedKmh !== null &&
                driverCoords?.speedKmh !== undefined &&
                driverCoords.speedKmh > 0 && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 font-bold shrink-0">
                    {driverCoords.speedKmh} km/h
                  </span>
                )}
            </div>

            {/* Mapa Interactivo Leaflet */}
            <div className="relative rounded-2xl overflow-hidden border border-trigo-300 shadow-xs">
              <div ref={mapContainerRef} className="w-full h-[300px] z-0" />

              <button
                type="button"
                onClick={() => setMapLayerType((prev) => (prev === 'roadmap' ? 'hybrid' : 'roadmap'))}
                className="absolute top-2.5 right-2.5 z-[400] px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-white text-chocolate-800 border border-trigo-300 shadow-md text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                title="Cambiar vista de mapa"
              >
                <Layers className="w-3.5 h-3.5 text-frambuesa-600" />
                <span>{mapLayerType === 'roadmap' ? 'Satélite' : 'Calles'}</span>
              </button>

              {/* Indicador de Señal Fresca */}
              <div className="absolute bottom-2.5 left-2.5 z-[400] bg-white/95 backdrop-blur-md px-2.5 py-1 rounded-lg border border-trigo-200 text-[10px] text-chocolate-800 font-bold flex items-center gap-1.5 shadow-sm">
                <span
                  className={`w-2 h-2 rounded-full inline-block ${
                    routeOrigin.isLiveDriver
                      ? signalAgeInfo?.tone === 'stale'
                        ? 'bg-slate-400'
                        : signalAgeInfo?.tone === 'warm'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500 animate-ping'
                      : 'bg-amber-500'
                  }`}
                ></span>
                <span>
                  {routeOrigin.isLiveDriver && signalAgeInfo
                    ? `GPS activo • ${signalAgeInfo.label}`
                    : 'Esperando inicio de GPS del repartidor'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
              <div className="flex items-center gap-3 text-chocolate-700 font-semibold">
                <span>{routeOrigin.isLiveDriver ? '🛵 Repartidor' : '🏬 Taller'}</span>
                {clientCoords && <span>🏠 Tu entrega</span>}
                {etaClockString && routeOrigin.isLiveDriver && (
                  <span className="inline-flex items-center gap-1 text-sky-700 font-bold">
                    <Clock className="w-3 h-3" />
                    {etaClockString}
                  </span>
                )}
              </div>

              {externalRouteUrl && (
                <a
                  href={externalRouteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-crema hover:bg-amber-100 text-chocolate-800 border border-trigo-300 font-bold flex items-center gap-1.5 transition"
                >
                  <span>Ver ruta en Google Maps</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* PIN DE ENTREGA SEGURA (4 dígitos, activable/desactivable por el cliente) */}
        {isDeliveryOrder && currentStep !== -1 && (
          <div
            className={`p-4 sm:p-5 rounded-3xl border shadow-warm space-y-3 ${
              deliveryMeta?.pinVerificado
                ? 'bg-emerald-50 border-emerald-300'
                : isPinDisabledByClient
                ? 'bg-stone-50 border-stone-300'
                : 'bg-white border-trigo-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    deliveryMeta?.pinVerificado
                      ? 'bg-emerald-600 text-white'
                      : isPinDisabledByClient
                      ? 'bg-stone-200 text-stone-600'
                      : 'bg-frambuesa-50 text-frambuesa-600 border border-frambuesa-200'
                  }`}
                >
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-xs font-black uppercase tracking-wider text-chocolate-900">
                    {deliveryMeta?.pinVerificado
                      ? 'Entrega Verificada con PIN Seguro'
                      : isPinDisabledByClient
                      ? 'PIN de Entrega Desactivado'
                      : 'Tu PIN de Entrega Segura'}
                  </h3>
                  <p className="text-[11px] text-chocolate-600 mt-0.5">
                    {deliveryMeta?.pinVerificado
                      ? 'Tu código fue confirmado al momento de recibir el pedido.'
                      : isPinDisabledByClient
                      ? 'Autorizaste entregar tu pedido sin código PIN (el repartidor igual tomará foto de entrega).'
                      : 'Entrega este código obligatorio a tu repartidor al recibir tu pedido para confirmar la entrega.'}
                  </p>
                </div>
              </div>

              {!isPinDisabledByClient && (
                <div className="flex items-center gap-1.5 self-end sm:self-center">
                  {isDeliveryStaffViewer ? (
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1.5">
                        {['•', '•', '•', '•'].map((dot, i) => (
                          <span
                            key={i}
                            className="w-9 h-10 rounded-xl font-mono text-lg font-black flex items-center justify-center border bg-stone-100 text-stone-400 border-stone-300"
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
                        className={`w-9 h-10 rounded-xl font-mono text-lg font-black flex items-center justify-center border shadow-2xs ${
                          deliveryMeta?.pinVerificado
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : 'bg-crema text-chocolate-900 border-trigo-300'
                        }`}
                      >
                        {digit}
                      </span>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Interruptor exclusivo del cliente para activar o desactivar el PIN */}
            {!isEntregado && !deliveryMeta?.pinVerificado && !isDeliveryStaffViewer && (
              <div className="pt-2.5 border-t border-trigo-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-chocolate-600 font-medium">
                  {isPinDisabledByClient
                    ? '¿Prefieres mayor seguridad con código al recibir?'
                    : '¿Recibe un familiar/recepción o prefieres entregar sin PIN?'}
                </span>
                <button
                  type="button"
                  onClick={handleToggleClientPinRequirement}
                  disabled={isUpdatingPinPref}
                  className={`px-3 py-1.5 rounded-xl font-bold text-[11px] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    isPinDisabledByClient
                      ? 'bg-frambuesa-600 hover:bg-frambuesa-700 text-white shadow-2xs'
                      : 'bg-white hover:bg-stone-100 text-chocolate-700 border border-trigo-300'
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

        {/* FOTOS DE CONFIANZA: Pastel antes de salir + Prueba de entrega */}
        {(deliveryMeta?.fotoSalidaUrl || deliveryMeta?.fotoEntregaUrl) && (
          <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-3">
            <div className="flex items-center gap-2 border-b border-trigo-100 pb-2.5">
              <Camera className="w-4 h-4 text-frambuesa-600" />
              <h3 className="text-xs font-black uppercase text-chocolate-800 tracking-wider">
                Verificación Visual de tu Pedido
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {deliveryMeta.fotoSalidaUrl && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxPhoto({
                      url: deliveryMeta.fotoSalidaUrl!,
                      title: 'Tu pastel listo al salir del taller',
                    })
                  }
                  className="text-left rounded-2xl overflow-hidden border border-trigo-200 hover:border-frambuesa-400 bg-canvas transition group cursor-pointer"
                >
                  <img
                    src={deliveryMeta.fotoSalidaUrl}
                    alt="Pastel listo al salir"
                    className="w-full h-44 object-cover group-hover:scale-[1.02] transition-transform"
                  />
                  <div className="p-2.5">
                    <span className="text-xs font-black text-chocolate-900 block">
                      📸 Pastel listo antes de salir
                    </span>
                    {deliveryMeta.fotoSalidaAt && (
                      <span className="text-[10px] text-chocolate-500">
                        Tomada a las{' '}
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
                      title: 'Confirmación fotográfica de entrega',
                    })
                  }
                  className="text-left rounded-2xl overflow-hidden border border-emerald-200 hover:border-emerald-400 bg-emerald-50/40 transition group cursor-pointer"
                >
                  <img
                    src={deliveryMeta.fotoEntregaUrl}
                    alt="Foto de entrega"
                    className="w-full h-44 object-cover group-hover:scale-[1.02] transition-transform"
                  />
                  <div className="p-2.5">
                    <span className="text-xs font-black text-emerald-900 block">
                      ✅ Foto de Entrega Confirmada
                    </span>
                    {deliveryMeta.fotoEntregaAt && (
                      <span className="text-[10px] text-emerald-700">
                        Entregado a las{' '}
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

        {/* Datos de Entrega, Repartidor y Contacto Directo */}
        <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-4">
          <div className="flex items-center justify-between border-b border-trigo-100 pb-3">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-frambuesa-600" />
              <span className="text-xs font-bold text-chocolate-800 uppercase tracking-wider">
                Dirección de Despacho
              </span>
            </div>
            <span className="text-xs font-bold text-chocolate-700">
              {pedido.fecha_entrega ? `${formatDate(pedido.fecha_entrega)} • ` : ''}
              {pedido.hora_entrega || 'Por coordinar'}
            </span>
          </div>

          <p className="text-xs text-chocolate-900 font-medium">
            {pedido.direccion_entrega || 'Retiro en taller'}
          </p>

          {pedido.punto_referencia && (
            <p className="text-[11px] text-frambuesa-700 font-medium italic">
              Punto de referencia: {pedido.punto_referencia}
            </p>
          )}

          {(pedido.repartidor_nombre || driverCoords?.driverName) && (
            <div className="p-3 rounded-2xl bg-crema/70 border border-trigo-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-chocolate-700 text-white flex items-center justify-center font-bold text-sm">
                  🛵
                </div>
                <div>
                  <span className="text-[10px] text-gray-500 uppercase font-bold block">
                    Tu Repartidor Asignado
                  </span>
                  <span className="text-xs font-bold text-chocolate-900">
                    {pedido.repartidor_nombre || driverCoords?.driverName}
                  </span>
                </div>
              </div>

              {pedido.repartidor_telefono && (
                <div className="flex items-center gap-1.5">
                  <a
                    href={`tel:${pedido.repartidor_telefono.replace(/\D/g, '')}`}
                    className="px-3 py-1.5 bg-chocolate-700 hover:bg-chocolate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs transition"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Llamar</span>
                  </a>
                  {driverWaUrl && (
                    <a
                      href={driverWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 bg-[#25D366] hover:bg-[#1EBE5D] text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs transition"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Contacto Directo con el Taller */}
          <a
            href={workshopWaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 px-3.5 rounded-2xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold flex items-center justify-center gap-2 transition"
          >
            <MessageSquare className="w-4 h-4 text-emerald-600" />
            <span>¿Necesitas ayuda? Escribir al Taller Delicias del Valle</span>
          </a>
        </div>

        {/* GUÍA RÁPIDA DE CUIDADOS DEL PASTEL */}
        <div className="bg-amber-50/80 p-5 rounded-3xl border border-amber-200 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-200/80 text-amber-900 flex items-center justify-center shrink-0">
              <Snowflake className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs font-black uppercase text-amber-950 tracking-wider">
                Cuidados Rápidos al Recibir tu Pastel
              </h3>
              <p className="text-[11px] text-amber-800">
                Para disfrutarlo fresco y con su decoración perfecta:
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-amber-950">
            <div className="bg-white/80 p-2.5 rounded-2xl border border-amber-200/80 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-frambuesa-600 shrink-0 mt-0.5" />
              <span>
                <strong>Refrigera al llegar:</strong> guárdalo en nevera (4°C – 6°C) lejos de olores fuertes.
              </span>
            </div>
            <div className="bg-white/80 p-2.5 rounded-2xl border border-amber-200/80 flex items-start gap-2">
              <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                <strong>Antes de picar:</strong> sácalo 15 a 20 min antes de servir para máxima suavidad.
              </span>
            </div>
            <div className="bg-white/80 p-2.5 rounded-2xl border border-amber-200/80 flex items-start gap-2">
              <Truck className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
              <span>
                <strong>Si lo trasladas:</strong> colócalo siempre en superficie plana y con aire acondicionado.
              </span>
            </div>
            <div className="bg-white/80 p-2.5 rounded-2xl border border-amber-200/80 flex items-start gap-2">
              <Flame className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                <strong>Evita calor directo:</strong> mantenlo alejado del sol o ventanas calientes.
              </span>
            </div>
          </div>
        </div>

        {/* Resumen del Pedido y Saldo */}
        <div className="bg-white p-5 rounded-3xl border border-trigo-200 shadow-warm space-y-3">
          <h3 className="text-xs font-bold text-chocolate-800 uppercase tracking-wider border-b border-trigo-100 pb-2">
            Detalle del Pedido ({safeItems.length} producto{safeItems.length !== 1 ? 's' : ''})
          </h3>

          {safeItems.length > 0 ? (
            <div className="divide-y divide-trigo-100 text-xs">
              {safeItems.map((item, idx) => (
                <div key={item.id || idx} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-bold text-chocolate-900 block">
                      {item.cantidad}x {item.receta_nombre}
                    </span>
                    <span className="text-[11px] text-gray-500 block">
                      {[formatDisplayTamano(item.tamano_porciones), item.masa_base, item.relleno]
                        .filter((v) => v && !v.toLowerCase().startsWith('no aplica'))
                        .join(' • ')}
                    </span>
                    {item.dedicatoria && (
                      <span className="text-[10px] text-frambuesa-700 italic block mt-0.5">
                        Dedicatoria: "{item.dedicatoria}"
                      </span>
                    )}
                  </div>
                  <span className="font-extrabold text-chocolate-900 font-mono">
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
            <span className="text-gray-500">Total de la Orden:</span>
            <span className="font-mono text-sm text-chocolate-900">{formatCurrency(pedido.total)}</span>
          </div>

          {saldoPendiente > 0 && !isEntregado && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex items-center justify-between text-xs">
              <span className="font-bold text-amber-900">Saldo Pendiente al Recibir:</span>
              <span className="font-black text-sm text-red-600 font-mono">
                {formatCurrency(saldoPendiente)}
              </span>
            </div>
          )}
        </div>

        {/* Pie de Página */}
        <div className="text-center text-[11px] text-gray-500 py-4">
          <p>Delicias del Valle • Repostería Artesanal Dominicana</p>
          <p className="text-[10px] text-gray-400 mt-0.5">
            Última actualización: {lastUpdated.toLocaleTimeString()}
          </p>
        </div>
      </div>

      {/* Lightbox para ver fotos en grande */}
      {lightboxPhoto && (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl p-4 max-w-md w-full space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-black text-chocolate-900 uppercase tracking-wider">
                {lightboxPhoto.title}
              </h4>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="p-1.5 rounded-full bg-crema hover:bg-amber-100 text-chocolate-700"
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
