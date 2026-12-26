import React, { useState, useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Pedido } from '../../types';
import {
  DELICIAS_WORKSHOP_COORDS,
  WorkshopLocation,
  getSavedWorkshopCoords,
  optimizeDeliveryRoute,
  RouteStop,
  OptimizedRouteResult,
  extractCoordsFromPedido,
  buildGoogleMapsMultiStopUrl,
  calculateHaversineDistanceKm,
  estimateDrivingMinutes,
  fetchRoadRouteGeometry,
} from '../../utils/routeOptimizer';
import {
  fetchWorkshopLocationFromSupabase,
  saveWorkshopLocationInSupabase,
} from '../../services/supabaseService';
import { LocationGoogleMapsModal } from '../quotes/LocationGoogleMapsModal';
import { formatCurrency } from '../../utils/formatters';
import {
  getGoogleMapsUrl,
  getWazeUrl,
  generateClientDeliveryNotificationUrl,
  generateArrivingSoonWhatsAppUrl,
  buildPublicTrackingUrl,
} from '../../utils/deliveryHelper';
import {
  Navigation,
  Compass,
  MapPin,
  Clock,
  Phone,
  MessageSquare,
  AlertTriangle,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  ExternalLink,
  Crosshair,
  Truck,
  Store,
  Check,
  Layers,
  Copy,
  Bell,
  Edit3,
} from 'lucide-react';

interface DeliveryRoutePlannerProps {
  pedidos: Pedido[];
  liveDriverCoords?: { lat: number; lng: number } | null;
  onMarkAsDelivered: (pedido: Pedido) => void;
  onStartRoute: (pedidoId: number) => void;
  onOpenLocationModal?: (pedido: Pedido) => void;
}

const createOriginMarkerIcon = (isGps: boolean) =>
  L.divIcon({
    className: 'custom-route-origin-pin',
    html: `
      <div style="width: 36px; height: 36px; border-radius: 9999px; background: ${
        isGps ? '#0284c7' : '#5D4037'
      }; color: #ffffff; border: 3px solid #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.35); display: flex; align-items: center; justify-content: center; font-size: 16px;">
        ${isGps ? '🛵' : '🏬'}
      </div>
    `,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });

const createNumberedStopIcon = (stopIndex: number, isEnCamino: boolean) =>
  L.divIcon({
    className: 'custom-route-stop-pin',
    html: `
      <div style="width: 32px; height: 32px; border-radius: 9999px; background: ${
        isEnCamino ? '#0284c7' : '#E91E63'
      }; color: #ffffff; border: 3px solid #ffffff; box-shadow: 0 4px 10px rgba(0,0,0,0.35); display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">
        ${stopIndex}
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });

const escapeHtml = (value: string): string =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const DeliveryRoutePlanner: React.FC<DeliveryRoutePlannerProps> = ({
  pedidos,
  liveDriverCoords = null,
  onMarkAsDelivered,
  onStartRoute,
  onOpenLocationModal,
}) => {
  // Modo de origen: 'workshop' (Taller Delicias del Valle) o 'current_gps' (Ubicación actual del motorista)
  const [originMode, setOriginMode] = useState<'workshop' | 'current_gps'>(
    liveDriverCoords ? 'current_gps' : 'workshop'
  );
  const [currentGps, setCurrentGps] = useState<{ lat: number; lng: number } | null>(liveDriverCoords);
  const [isLocating, setIsLocating] = useState(false);
  const [mapLayerType, setMapLayerType] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [workshopLocation, setWorkshopLocation] = useState<WorkshopLocation>(() =>
    getSavedWorkshopCoords()
  );
  const [isWorkshopModalOpen, setIsWorkshopModalOpen] = useState(false);

  // Cargar ubicación personalizada del taller desde Supabase al abrir el planificador
  useEffect(() => {
    let active = true;
    fetchWorkshopLocationFromSupabase().then((loc) => {
      if (active && loc) {
        setWorkshopLocation(loc);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Lista de pedidos mapeados ordenada (respetando cambios manuales mientras no cambien los IDs)
  const [customSequenceIds, setCustomSequenceIds] = useState<number[]>([]);
  const lastMappedSignatureRef = useRef<string>('');

  // Refs de Leaflet
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);

  // Sincronizar liveDriverCoords si el repartidor activa el GPS desde la barra superior
  useEffect(() => {
    if (liveDriverCoords) {
      setCurrentGps(liveDriverCoords);
    }
  }, [liveDriverCoords]);

  // Origen activo
  const activeOrigin = useMemo(() => {
    if (originMode === 'current_gps' && currentGps) {
      return {
        lat: currentGps.lat,
        lng: currentGps.lng,
        name: 'Mi Ubicación Actual (Motorista)',
      };
    }
    return workshopLocation || DELICIAS_WORKSHOP_COORDS;
  }, [originMode, currentGps, workshopLocation]);

  // Re-optimizar solo cuando cambian los pedidos mapeados o el modo de origen
  useEffect(() => {
    const mappedIds = pedidos
      .filter((p) => Boolean(extractCoordsFromPedido(p)))
      .map((p) => p.id)
      .sort((a, b) => a - b)
      .join(',');

    const sig = `${originMode}|${mappedIds}`;
    if (sig !== lastMappedSignatureRef.current) {
      lastMappedSignatureRef.current = sig;
      const route = optimizeDeliveryRoute(pedidos, activeOrigin);
      setCustomSequenceIds(route.stops.map((s) => s.pedido.id));
    }
  }, [pedidos, originMode, activeOrigin]);

  // Resolver lista actual de objetos Pedido a partir de customSequenceIds
  const customSequence = useMemo(() => {
    const pedidoById = new Map(pedidos.map((p) => [p.id, p]));
    return customSequenceIds
      .map((id) => pedidoById.get(id))
      .filter((p): p is Pedido => Boolean(p && extractCoordsFromPedido(p)));
  }, [customSequenceIds, pedidos]);

  // Obtener geolocalización del motorista
  const handleGetGpsLocation = () => {
    if (liveDriverCoords) {
      setCurrentGps(liveDriverCoords);
      setOriginMode('current_gps');
      return;
    }

    if (!navigator.geolocation) {
      alert('Tu navegador o dispositivo no soporta geolocalización GPS.');
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCurrentGps({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setOriginMode('current_gps');
        setIsLocating(false);
      },
      (err) => {
        console.warn('Error obteniendo GPS:', err.message);
        alert('No se pudo acceder a tu GPS. Verifica los permisos de ubicación en tu navegador.');
        setIsLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Calcular ruta según la secuencia actual
  const currentRouteData: OptimizedRouteResult = useMemo(() => {
    if (customSequence.length > 0) {
      const stops: RouteStop[] = [];
      let prevLat = activeOrigin.lat;
      let prevLng = activeOrigin.lng;
      let totalKm = 0;
      let totalMins = 0;

      customSequence.forEach((p, idx) => {
        const coords = extractCoordsFromPedido(p);
        if (!coords) return;

        const straightKm = calculateHaversineDistanceKm(prevLat, prevLng, coords.lat, coords.lng);
        const legDist = Math.round(straightKm * 1.3 * 10) / 10;
        const legMins = estimateDrivingMinutes(legDist);

        totalKm += legDist;
        totalMins += legMins;

        stops.push({
          pedido: p,
          stopIndex: idx + 1,
          latitude: coords.lat,
          longitude: coords.lng,
          distanceFromPreviousKm: legDist,
          estimatedMinutesFromPrevious: legMins,
          cumulativeDistanceKm: Math.round(totalKm * 10) / 10,
          cumulativeMinutes: totalMins,
        });

        prevLat = coords.lat;
        prevLng = coords.lng;
      });

      const unmapped = pedidos.filter((p) => !extractCoordsFromPedido(p));

      return {
        origin: activeOrigin,
        stops,
        totalDistanceKm: Math.round(totalKm * 10) / 10,
        totalEstimatedMinutes: totalMins,
        unmappedPedidos: unmapped,
        googleMapsUrl: buildGoogleMapsMultiStopUrl(
          activeOrigin,
          stops.map((s) => ({ pedido: s.pedido, lat: s.latitude, lng: s.longitude }))
        ),
      };
    }

    return optimizeDeliveryRoute(pedidos, activeOrigin);
  }, [customSequence, activeOrigin, pedidos]);

  // Inicializar mapa interactivo Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [activeOrigin.lat, activeOrigin.lng],
      zoom: 13,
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

    const layerGroup = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    tileLayerRef.current = tileLayer;
    routeLayerGroupRef.current = layerGroup;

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
      routeLayerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cambiar capa Calles / Satélite
  useEffect(() => {
    if (!tileLayerRef.current) return;
    const url =
      mapLayerType === 'hybrid'
        ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=es'
        : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=es';
    tileLayerRef.current.setUrl(url);
  }, [mapLayerType]);

  // Dibujar origen, paradas numeradas y polilínea de la ruta vial real
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = routeLayerGroupRef.current;
    if (!map || !layerGroup) return;

    const abortController = new AbortController();
    layerGroup.clearLayers();

    const originLatLng: [number, number] = [currentRouteData.origin.lat, currentRouteData.origin.lng];
    L.marker(originLatLng, {
      icon: createOriginMarkerIcon(originMode === 'current_gps'),
      zIndexOffset: 500,
    })
      .bindPopup(
        `<div style="font-size:12px;"><strong>${escapeHtml(
          currentRouteData.origin.name
        )}</strong><br/>Punto de salida de la ruta</div>`
      )
      .addTo(layerGroup);

    const boundsPoints: [number, number][] = [originLatLng];

    currentRouteData.stops.forEach((stop) => {
      const p = stop.pedido;
      const isEnCamino = (p.estado as string) === 'en_camino' || p.estado === 'listo';
      const pt: [number, number] = [stop.latitude, stop.longitude];
      boundsPoints.push(pt);

      const saldo = Number(p.saldo_pendiente) || 0;
      const popupHtml = `
        <div style="font-size:12px; min-width:160px;">
          <div style="font-weight:800; color:#5D4037;">Parada #${stop.stopIndex} — ${escapeHtml(
        p.cliente_nombre
      )}</div>
          <div style="font-size:11px; color:#666; margin-top:2px;">${escapeHtml(
            p.numero_factura
          )} • +${stop.distanceFromPreviousKm} km (~${stop.estimatedMinutesFromPrevious} min)</div>
          <div style="font-size:11px; margin-top:4px;">${escapeHtml(
            p.direccion_entrega || 'Ubicación GPS'
          )}</div>
          ${
            saldo > 0
              ? `<div style="font-size:11px; color:#dc2626; font-weight:700; margin-top:4px;">Cobrar: ${escapeHtml(
                  formatCurrency(saldo)
                )}</div>`
              : ''
          }
        </div>
      `;

      L.marker(pt, {
        icon: createNumberedStopIcon(stop.stopIndex, isEnCamino),
        zIndexOffset: 400 + stop.stopIndex,
      })
        .bindPopup(popupHtml)
        .addTo(layerGroup);
    });

    if (currentRouteData.stops.length > 0) {
      const routePoints = [
        { lat: currentRouteData.origin.lat, lng: currentRouteData.origin.lng },
        ...currentRouteData.stops.map((s) => ({ lat: s.latitude, lng: s.longitude })),
      ];

      // Polilínea inicial inmediata (línea punteada suave mientras carga la ruta vial real)
      const fallbackPolyline = L.polyline(
        routePoints.map((pt) => [pt.lat, pt.lng] as [number, number]),
        {
          color: '#E91E63',
          weight: 4,
          opacity: 0.7,
          dashArray: '8, 8',
        }
      ).addTo(layerGroup);

      // Consultar trazado real por calles (OSRM)
      fetchRoadRouteGeometry(routePoints, abortController.signal).then((geo) => {
        if (abortController.signal.aborted) return;
        if (geo.isRoadGeometry && geo.coordinates.length >= 2) {
          layerGroup.removeLayer(fallbackPolyline);
          L.polyline(geo.coordinates, {
            color: '#E91E63',
            weight: 5,
            opacity: 0.9,
            lineJoin: 'round',
          }).addTo(layerGroup);
        }
      });
    }

    if (boundsPoints.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [36, 36], maxZoom: 16 });
    } else if (boundsPoints.length === 1) {
      map.setView(boundsPoints[0], 14);
    }

    return () => {
      abortController.abort();
    };
  }, [currentRouteData, originMode]);

  // Reordenar paradas manualmente
  const handleMoveStop = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= customSequenceIds.length) return;

    const updated = [...customSequenceIds];
    const [moved] = updated.splice(index, 1);
    updated.splice(targetIndex, 0, moved);
    setCustomSequenceIds(updated);
  };

  // Re-optimizar automáticamente desde cero
  const handleResetOptimalRoute = () => {
    const route = optimizeDeliveryRoute(pedidos, activeOrigin);
    setCustomSequenceIds(route.stops.map((s) => s.pedido.id));
  };

  const handleCopyTracking = (p: Pedido) => {
    const url = buildPublicTrackingUrl(p);
    navigator.clipboard.writeText(url);
    setCopiedId(p.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-4 animate-fade-in">
      {/* 1. Panel Superior de Métricas y Control de Ruta */}
      <div className="bg-gradient-to-r from-chocolate-900 via-chocolate-800 to-chocolate-900 text-white p-4 sm:p-5 rounded-3xl shadow-warm border border-chocolate-700/80">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-frambuesa-500/20 text-frambuesa-300 border border-frambuesa-500/30 flex items-center justify-center shrink-0">
              <Compass className="w-5 h-5 animate-spin-slow" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black tracking-wide flex items-center gap-2">
                <span>Ruta Inteligente de Entrega</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-frambuesa-500 text-white font-mono">
                  {currentRouteData.stops.length} Paradas
                </span>
              </h3>
              <p className="text-[11px] text-trigo-200 mt-0.5">
                Secuencia optimizada con algoritmo 2-Opt para menor distancia y tiempo en tránsito.
              </p>
            </div>
          </div>

          {/* Selector de Origen: Taller vs GPS + Botón Ajustar Pin del Taller */}
          <div className="flex items-center gap-1.5 flex-wrap self-start sm:self-auto text-xs">
            <div className="flex items-center gap-1.5 bg-black/30 p-1 rounded-2xl border border-white/10">
              <button
                type="button"
                onClick={() => setOriginMode('workshop')}
                className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 ${
                  originMode === 'workshop'
                    ? 'bg-frambuesa-500 text-white shadow-xs'
                    : 'text-trigo-200 hover:text-white'
                }`}
              >
                <Store className="w-3.5 h-3.5" />
                <span>Taller</span>
              </button>
              <button
                type="button"
                onClick={handleGetGpsLocation}
                disabled={isLocating}
                className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 ${
                  originMode === 'current_gps'
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'text-trigo-200 hover:text-white'
                }`}
              >
                <Crosshair className={`w-3.5 h-3.5 ${isLocating ? 'animate-spin' : ''}`} />
                <span>{isLocating ? 'Ubicando...' : 'Mi GPS'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsWorkshopModalOpen(true)}
              className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-trigo-100 border border-white/15 font-bold flex items-center gap-1 transition cursor-pointer"
              title="Ajustar la ubicación exacta del Taller en el mapa"
            >
              <Edit3 className="w-3.5 h-3.5 text-amber-300" />
              <span>Ajustar Taller</span>
            </button>
          </div>
        </div>

        {/* Métricas Ejecutivas de la Ruta */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-3.5">
          <div className="bg-white/10 backdrop-blur-xs p-2.5 rounded-2xl border border-white/10">
            <span className="text-[10px] uppercase font-bold text-trigo-300 block">Distancia Total</span>
            <p className="text-base font-black text-white font-mono mt-0.5">
              {currentRouteData.totalDistanceKm} <span className="text-xs text-trigo-300 font-normal">km</span>
            </p>
          </div>

          <div className="bg-white/10 backdrop-blur-xs p-2.5 rounded-2xl border border-white/10">
            <span className="text-[10px] uppercase font-bold text-trigo-300 block">Tiempo en Ruta</span>
            <p className="text-base font-black text-amber-300 font-mono mt-0.5">
              ~{currentRouteData.totalEstimatedMinutes} <span className="text-xs text-amber-200 font-normal">min</span>
            </p>
          </div>

          <div className="bg-white/10 backdrop-blur-xs p-2.5 rounded-2xl border border-white/10">
            <span className="text-[10px] uppercase font-bold text-trigo-300 block">Punto de Inicio</span>
            <p className="text-xs font-bold text-white truncate mt-0.5" title={activeOrigin.name}>
              {originMode === 'workshop' ? '🏬 Taller Central' : '📍 Tu GPS en Vivo'}
            </p>
          </div>

          <div className="flex flex-col justify-center">
            {currentRouteData.googleMapsUrl ? (
              <a
                href={currentRouteData.googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full px-3 py-2.5 bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white font-bold text-xs rounded-xl shadow-warm flex items-center justify-center gap-1.5 transition-all"
              >
                <Navigation className="w-4 h-4 fill-white" />
                <span>Iniciar en Google Maps</span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="w-full px-3 py-2.5 bg-white/10 text-white/40 font-bold text-xs rounded-xl flex items-center justify-center gap-1"
              >
                <span>Sin coordenadas</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Mapa Interactivo Multi-Parada con Trazado Real de Ruta */}
      <div className="rounded-3xl overflow-hidden border-2 border-trigo-300 shadow-warm bg-white">
        <div className="relative">
          <div ref={mapContainerRef} className="w-full h-[320px] z-0" />

          {/* Selector de Capa Calles / Satélite */}
          <button
            type="button"
            onClick={() => setMapLayerType((prev) => (prev === 'roadmap' ? 'hybrid' : 'roadmap'))}
            className="absolute top-3 right-3 z-[400] px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-white text-chocolate-800 border border-trigo-300 shadow-md text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            title="Cambiar vista del mapa"
          >
            <Layers className="w-3.5 h-3.5 text-frambuesa-600" />
            <span>{mapLayerType === 'roadmap' ? 'Satélite' : 'Calles'}</span>
          </button>

          {/* Leyenda de Pines */}
          <div className="absolute bottom-3 left-3 z-[400] bg-white/95 backdrop-blur-xs px-2.5 py-1.5 rounded-xl border border-trigo-200 shadow-sm text-[10px] font-bold text-chocolate-800 flex items-center gap-2.5">
            <span>{originMode === 'current_gps' ? '🛵 Origen GPS' : '🏬 Taller'}</span>
            <span className="text-frambuesa-600">● Paradas ({currentRouteData.stops.length})</span>
          </div>
        </div>

        <div className="p-3 bg-crema/70 border-t border-trigo-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-chocolate-800">
            <Navigation className="w-4 h-4 text-frambuesa-600 shrink-0" />
            <div>
              <p className="font-bold">Mapa en Vivo de Ruta Optimizada</p>
              <p className="text-[11px] text-chocolate-600">
                Secuencia optimizada de {currentRouteData.stops.length} paradas lista para navegación GPS paso a paso.
              </p>
            </div>
          </div>
          {currentRouteData.googleMapsUrl && (
            <a
              href={currentRouteData.googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs shrink-0 flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <span>Abrir Ruta Completa en Google Maps</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* 3. Lista Interactiva de Paradas Secuenciadas */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-black uppercase text-chocolate-800 tracking-wider flex items-center gap-2">
            <span>Secuencia de Entrega Recomendada</span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-crema text-chocolate-700 border border-trigo-200">
              {currentRouteData.stops.length} pedidos listos
            </span>
          </h4>

          <button
            type="button"
            onClick={handleResetOptimalRoute}
            className="text-[11px] text-frambuesa-600 hover:text-frambuesa-700 font-bold flex items-center gap-1 hover:underline"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Re-optimizar Ruta</span>
          </button>
        </div>

        {currentRouteData.stops.length === 0 ? (
          <div className="p-8 text-center bg-canvas rounded-3xl border-2 border-dashed border-trigo-300 text-chocolate-500 text-xs">
            No hay pedidos activos con coordenadas GPS para trazar la ruta. Revisa la sección de abajo para añadir ubicaciones a los pedidos pendientes.
          </div>
        ) : (
          <div className="space-y-2.5">
            {currentRouteData.stops.map((stop, idx) => {
              const p = stop.pedido;
              const isFirst = idx === 0;
              const isLast = idx === currentRouteData.stops.length - 1;
              const isEnCamino = (p.estado as string) === 'en_camino' || p.estado === 'listo';
              const isEntregado = p.estado === 'entregado';
              const saldo = Number(p.saldo_pendiente) || 0;
              const mapsUrl = getGoogleMapsUrl(p.direccion_entrega || '', p.punto_referencia, p.maps_url);
              const wazeUrl = getWazeUrl(p.direccion_entrega || '', p.maps_url);
              const clientNotifyWaUrl = generateClientDeliveryNotificationUrl(p);

              return (
                <div
                  key={p.id}
                  className={`p-3.5 rounded-2xl border-2 transition-all bg-white flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xs ${
                    isEnCamino
                      ? 'border-sky-500 ring-2 ring-sky-200'
                      : isEntregado
                      ? 'border-emerald-200 bg-stone-50/60 opacity-80'
                      : 'border-trigo-200 hover:border-frambuesa-300'
                  }`}
                >
                  {/* Info de Parada */}
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-chocolate-700 text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs font-mono">
                      {stop.stopIndex}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-xs text-chocolate-900">
                          {p.cliente_nombre}
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-crema text-chocolate-700 font-bold border border-trigo-200">
                          {p.numero_factura}
                        </span>
                        {p.hora_entrega && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200 flex items-center gap-1 font-mono">
                            <Clock className="w-3 h-3" />
                            {p.hora_entrega}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-gray-600 mt-1 truncate flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-frambuesa-500 shrink-0" />
                        <span>{p.direccion_entrega || 'Dirección sin especificar'}</span>
                      </p>

                      {p.punto_referencia && (
                        <p className="text-[11px] text-frambuesa-700 font-medium italic mt-0.5 pl-4.5 truncate">
                          Ref: {p.punto_referencia}
                        </p>
                      )}

                      {/* Tramo intermedio */}
                      <div className="flex items-center gap-3 mt-1.5 text-[10px] text-gray-500 font-mono flex-wrap">
                        <span>
                          Tramo: <b>+{stop.distanceFromPreviousKm} km</b> (~{stop.estimatedMinutesFromPrevious} min)
                        </span>
                        <span>•</span>
                        <span>
                          Acumulado: <b>{stop.cumulativeDistanceKm} km</b> (~{stop.cumulativeMinutes} min)
                        </span>
                        {saldo > 0 && (
                          <>
                            <span>•</span>
                            <span className="text-red-600 font-bold">
                              Cobrar: {formatCurrency(saldo)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Acciones Rápidas del Motorista */}
                  <div className="flex items-center gap-1.5 flex-wrap self-end md:self-auto shrink-0">
                    {/* Botones de Reordenamiento */}
                    <div className="flex items-center border border-trigo-200 rounded-lg overflow-hidden mr-1">
                      <button
                        type="button"
                        onClick={() => handleMoveStop(idx, 'up')}
                        disabled={isFirst}
                        title="Mover parada antes"
                        className="p-1 hover:bg-crema disabled:opacity-30 text-chocolate-700"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveStop(idx, 'down')}
                        disabled={isLast}
                        title="Mover parada después"
                        className="p-1 hover:bg-crema disabled:opacity-30 text-chocolate-700"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Teléfono */}
                    {p.cliente_telefono && (
                      <a
                        href={`tel:${p.cliente_telefono.replace(/\D/g, '')}`}
                        className="p-2 rounded-xl bg-crema hover:bg-amber-100 text-chocolate-800 transition"
                        title="Llamar al cliente"
                      >
                        <Phone className="w-4 h-4" />
                      </a>
                    )}

                    {/* WhatsApp con enlace de rastreo */}
                    <a
                      href={clientNotifyWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition"
                      title="Enviar enlace de rastreo en vivo por WhatsApp"
                    >
                      <MessageSquare className="w-4 h-4" />
                    </a>

                    {/* Aviso rápido Llegando en 5 min */}
                    <a
                      href={generateArrivingSoonWhatsAppUrl(
                        p,
                        Math.min(10, Math.max(3, stop.estimatedMinutesFromPrevious))
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] flex items-center gap-1 transition"
                      title="Avisar por WhatsApp que estás llegando en pocos minutos"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>5 min</span>
                    </a>

                    {/* Copiar enlace de rastreo */}
                    <button
                      type="button"
                      onClick={() => handleCopyTracking(p)}
                      className="p-2 rounded-xl bg-canvas hover:bg-crema border border-trigo-200 text-chocolate-700 transition cursor-pointer"
                      title="Copiar enlace de rastreo público del cliente"
                    >
                      {copiedId === p.id ? (
                        <Check className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>

                    {/* Navegar en Google Maps */}
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-xl bg-chocolate-700 hover:bg-chocolate-800 text-white font-bold text-xs flex items-center gap-1 shadow-xs transition"
                      title="Navegar a esta parada con Google Maps"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>Maps</span>
                    </a>

                    {/* Navegar en Waze */}
                    <a
                      href={wazeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs flex items-center gap-1 shadow-xs transition"
                      title="Navegar a esta parada con Waze"
                    >
                      <span>Waze</span>
                    </a>

                    {/* Botón de Estado */}
                    {!isEntregado && (
                      <>
                        {!isEnCamino && (
                          <button
                            type="button"
                            onClick={() => onStartRoute(p.id)}
                            className="px-2.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs flex items-center gap-1 shadow-xs transition"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>En camino</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onMarkAsDelivered(p)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1 shadow-xs transition"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Entregado</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Pedidos Sin Coordenadas GPS (Para ubicarlos en el mapa) */}
      {currentRouteData.unmappedPedidos.length > 0 && (
        <div className="bg-amber-50/70 p-4 rounded-3xl border border-amber-200 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {currentRouteData.unmappedPedidos.length} Pedido(s) sin Coordenadas GPS exactas
            </span>
          </div>
          <p className="text-[11px] text-amber-800">
            Estos pedidos tienen dirección escrita pero no cuentan con pin geográfico. Puedes hacer clic en "📍 Ubicar" para posicionar su marcador y sumarlos a la ruta optimizada.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            {currentRouteData.unmappedPedidos.map((p) => (
              <div
                key={p.id}
                className="bg-white p-3 rounded-xl border border-amber-200 text-xs flex items-center justify-between gap-2 shadow-2xs"
              >
                <div className="min-w-0">
                  <span className="font-bold text-chocolate-900 block truncate">
                    {p.cliente_nombre} ({p.numero_factura})
                  </span>
                  <span className="text-[11px] text-gray-500 block truncate">
                    {p.direccion_entrega || 'Sin dirección'}
                  </span>
                </div>

                {onOpenLocationModal && (
                  <button
                    type="button"
                    onClick={() => onOpenLocationModal(p)}
                    className="px-2.5 py-1.5 rounded-lg bg-frambuesa-50 hover:bg-frambuesa-100 text-frambuesa-700 font-bold text-[11px] shrink-0 border border-frambuesa-200 transition"
                  >
                    📍 Ubicar
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal para fijar la ubicación exacta del Taller */}
      {isWorkshopModalOpen && (
        <LocationGoogleMapsModal
          isOpen={isWorkshopModalOpen}
          onClose={() => setIsWorkshopModalOpen(false)}
          direccion={workshopLocation.address}
          mapsUrl={workshopLocation.googleMapsUrl}
          clienteNombre="Taller Central - Delicias del Valle"
          zonaNombre="Punto de partida para rutas y mapa del cliente"
          hideDistanceEstimate={true}
          onSave={async (data) => {
            const parsedCoords = extractCoordsFromPedido({
              maps_url: data.mapsUrl,
              direccion_entrega: data.direccion,
            } as Pedido);
            const nextLoc: WorkshopLocation = {
              lat: parsedCoords?.lat ?? workshopLocation.lat,
              lng: parsedCoords?.lng ?? workshopLocation.lng,
              name: 'Taller Central - Delicias del Valle',
              address: data.direccion || workshopLocation.address,
              googleMapsUrl:
                data.mapsUrl ||
                `https://www.google.com/maps?q=${(parsedCoords?.lat ?? workshopLocation.lat).toFixed(
                  6
                )},${(parsedCoords?.lng ?? workshopLocation.lng).toFixed(6)}`,
              updatedAt: new Date().toISOString(),
            };
            setWorkshopLocation(nextLoc);
            setOriginMode('workshop');
            await saveWorkshopLocationInSupabase(nextLoc);
            setIsWorkshopModalOpen(false);
          }}
        />
      )}
    </div>
  );
};
export default DeliveryRoutePlanner;
