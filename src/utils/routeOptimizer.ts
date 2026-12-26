import { Pedido } from '../types';

export interface WorkshopLocation {
  lat: number;
  lng: number;
  name: string;
  address: string;
  googleMapsUrl: string;
  updatedAt?: string;
}

export const WORKSHOP_LOCATION_STORAGE_KEY = 'delicias_workshop_location';

// Ubicación por defecto del Taller Central de Delicias del Valle (editable desde la app)
export const DELICIAS_WORKSHOP_COORDS: WorkshopLocation = {
  lat: 18.4861,
  lng: -69.9312,
  name: 'Taller Central - Delicias del Valle',
  address: 'Santo Domingo, Distrito Nacional, República Dominicana',
  googleMapsUrl: 'https://maps.google.com/?q=18.4861,-69.9312',
};

/**
 * Lee las coordenadas del taller guardadas localmente (actualizadas desde Supabase o por el admin)
 */
export function getSavedWorkshopCoords(): WorkshopLocation {
  if (typeof window === 'undefined') return DELICIAS_WORKSHOP_COORDS;
  try {
    const raw = localStorage.getItem(WORKSHOP_LOCATION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const lat = Number(parsed?.lat);
      const lng = Number(parsed?.lng);
      if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return {
          lat,
          lng,
          name: parsed.name || DELICIAS_WORKSHOP_COORDS.name,
          address: parsed.address || DELICIAS_WORKSHOP_COORDS.address,
          googleMapsUrl:
            parsed.googleMapsUrl || `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`,
          updatedAt: parsed.updatedAt,
        };
      }
    }
  } catch {}
  return DELICIAS_WORKSHOP_COORDS;
}

/**
 * Guarda en caché local las coordenadas personalizadas del taller
 */
export function cacheWorkshopCoords(loc: WorkshopLocation): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(WORKSHOP_LOCATION_STORAGE_KEY, JSON.stringify(loc));
  } catch {}
}

export interface RouteStop {
  pedido: Pedido;
  stopIndex: number;
  latitude: number;
  longitude: number;
  distanceFromPreviousKm: number;
  estimatedMinutesFromPrevious: number;
  cumulativeDistanceKm: number;
  cumulativeMinutes: number;
}

export interface OptimizedRouteResult {
  origin: { lat: number; lng: number; name: string };
  stops: RouteStop[];
  totalDistanceKm: number;
  totalEstimatedMinutes: number;
  unmappedPedidos: Pedido[]; // Pedidos sin coordenadas GPS exactas
  googleMapsUrl: string;
}

/**
 * Extrae coordenadas GPS de un pedido, buscando en latitud/longitud directas
 * o parseando enlaces oficiales de Google Maps y Waze (incluyendo URLs codificadas).
 */
export function extractCoordsFromPedido(pedido: Pedido): { lat: number; lng: number } | null {
  const rawLat = Number((pedido as any).latitud);
  const rawLng = Number((pedido as any).longitud);
  if (
    (pedido as any).latitud !== undefined &&
    (pedido as any).latitud !== null &&
    !isNaN(rawLat) &&
    !isNaN(rawLng) &&
    rawLat !== 0 &&
    rawLng !== 0 &&
    rawLat >= -90 &&
    rawLat <= 90 &&
    rawLng >= -180 &&
    rawLng <= 180
  ) {
    return { lat: rawLat, lng: rawLng };
  }

  const candidates = [pedido.maps_url, pedido.direccion_entrega].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  );

  for (const raw of candidates) {
    let text = raw.trim();
    try {
      text = decodeURIComponent(text);
    } catch {
      // mantener texto original si tiene secuencias % inválidas
    }

    const match =
      text.match(/[?&](?:q|query|ll|destination|daddr)=(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/i) ||
      text.match(/@(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/) ||
      text.match(/place\/[^/]*?(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/i) ||
      text.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/) ||
      text.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);

    if (match) {
      const lat = parseFloat(match[1]);
      const lng = parseFloat(match[2]);
      if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { lat, lng };
      }
    }
  }

  return null;
}

export interface RoadRouteGeometry {
  coordinates: [number, number][]; // [lat, lng] para Leaflet
  distanceKm: number | null;
  durationMinutes: number | null;
  isRoadGeometry: boolean;
}

/**
 * Obtiene el trazado vial real por calles entre 2 o más puntos usando OSRM público.
 * Si no hay conexión o la API no responde en 4.5s, devuelve la polilínea directa como respaldo.
 */
export async function fetchRoadRouteGeometry(
  points: { lat: number; lng: number }[],
  signal?: AbortSignal
): Promise<RoadRouteGeometry> {
  const fallbackCoords: [number, number][] = points.map((pt) => [pt.lat, pt.lng]);

  if (points.length < 2) {
    return {
      coordinates: fallbackCoords,
      distanceKm: null,
      durationMinutes: null,
      isRoadGeometry: false,
    };
  }

  const controller = new AbortController();
  const timeoutId = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 4500) : null;
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const coordStr = points.map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)}`).join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: controller.signal });
    if (res.ok) {
      const data = await res.json();
      const route = data?.routes?.[0];
      const rawCoords = route?.geometry?.coordinates;
      if (Array.isArray(rawCoords) && rawCoords.length >= 2) {
        const latLngCoords: [number, number][] = rawCoords.map((pair: [number, number]) => [
          Number(pair[1]),
          Number(pair[0]),
        ]);
        const distanceKm =
          typeof route.distance === 'number' ? Math.round((route.distance / 1000) * 10) / 10 : null;
        const durationMinutes =
          typeof route.duration === 'number' ? Math.max(2, Math.round(route.duration / 60)) : null;
        return {
          coordinates: latLngCoords,
          distanceKm,
          durationMinutes,
          isRoadGeometry: true,
        };
      }
    }
  } catch {
    // Fallback silencioso a polilínea directa
  } finally {
    if (timeoutId !== null && typeof window !== 'undefined') {
      window.clearTimeout(timeoutId);
    }
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }

  return {
    coordinates: fallbackCoords,
    distanceKm: null,
    durationMinutes: null,
    isRoadGeometry: false,
  };
}

/**
 * Fórmula de Haversine para calcular distancia esférica en kilómetros entre dos coordenadas
 */
export function calculateHaversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Radio de la Tierra en km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Estima los minutos de traslado en moto/vehículo en tráfico urbano dominicano
 * Velocidad promedio estimada: 22 km/h + 4 minutos por entrega para parquear y entregar
 */
export function estimateDrivingMinutes(distanceKm: number): number {
  const averageSpeedKmH = 22; // velocidad realista en tránsito urbano
  const travelTimeMinutes = (distanceKm / averageSpeedKmH) * 60;
  const stopHandlingMinutes = 4; // tiempo estimado por entrega
  return Math.max(3, Math.round(travelTimeMinutes + stopHandlingMinutes));
}

/**
 * Algoritmo del Vecino Más Cercano (Nearest Neighbor) con optimización de 2-opt
 * para secuenciar la ruta de pedidos minimizando la distancia y tiempo total de recorrido.
 */
export function optimizeDeliveryRoute(
  pedidos: Pedido[],
  startCoords: { lat: number; lng: number; name?: string } = DELICIAS_WORKSHOP_COORDS
): OptimizedRouteResult {
  const mappedList: { pedido: Pedido; lat: number; lng: number }[] = [];
  const unmappedPedidos: Pedido[] = [];

  pedidos.forEach((p) => {
    const coords = extractCoordsFromPedido(p);
    if (coords) {
      mappedList.push({ pedido: p, lat: coords.lat, lng: coords.lng });
    } else {
      unmappedPedidos.push(p);
    }
  });

  if (mappedList.length === 0) {
    return {
      origin: { ...startCoords, name: startCoords.name || 'Punto de Partida' },
      stops: [],
      totalDistanceKm: 0,
      totalEstimatedMinutes: 0,
      unmappedPedidos,
      googleMapsUrl: '',
    };
  }

  // Si solo hay 1 pedido mapeado
  if (mappedList.length === 1) {
    const single = mappedList[0];
    const dist = calculateHaversineDistanceKm(
      startCoords.lat,
      startCoords.lng,
      single.lat,
      single.lng
    );
    const mins = estimateDrivingMinutes(dist);

    const singleStop: RouteStop = {
      pedido: single.pedido,
      stopIndex: 1,
      latitude: single.lat,
      longitude: single.lng,
      distanceFromPreviousKm: Math.round(dist * 10) / 10,
      estimatedMinutesFromPrevious: mins,
      cumulativeDistanceKm: Math.round(dist * 10) / 10,
      cumulativeMinutes: mins,
    };

    return {
      origin: { ...startCoords, name: startCoords.name || 'Punto de Partida' },
      stops: [singleStop],
      totalDistanceKm: Math.round(dist * 10) / 10,
      totalEstimatedMinutes: mins,
      unmappedPedidos,
      googleMapsUrl: buildGoogleMapsMultiStopUrl(startCoords, [single]),
    };
  }

  // 1. Algoritmo Nearest Neighbor partiendo del origen
  const remaining = [...mappedList];
  const orderedList: { pedido: Pedido; lat: number; lng: number }[] = [];

  let currentLat = startCoords.lat;
  let currentLng = startCoords.lng;

  while (remaining.length > 0) {
    let nearestIndex = 0;
    let shortestDist = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const dist = calculateHaversineDistanceKm(
        currentLat,
        currentLng,
        candidate.lat,
        candidate.lng
      );

      // Si tiene horario de entrega temprano, prioridad ligera
      const effectiveDist = dist;

      if (effectiveDist < shortestDist) {
        shortestDist = effectiveDist;
        nearestIndex = i;
      }
    }

    const nextItem = remaining.splice(nearestIndex, 1)[0];
    orderedList.push(nextItem);
    currentLat = nextItem.lat;
    currentLng = nextItem.lng;
  }

  // 2. Refinamiento 2-Opt para evitar cruces en la ruta
  if (orderedList.length >= 4) {
    let improved = true;
    let iterations = 0;
    const maxIterations = 20;

    const calcRouteTotalDist = (list: { lat: number; lng: number }[]): number => {
      let sum = calculateHaversineDistanceKm(
        startCoords.lat,
        startCoords.lng,
        list[0].lat,
        list[0].lng
      );
      for (let i = 0; i < list.length - 1; i++) {
        sum += calculateHaversineDistanceKm(
          list[i].lat,
          list[i].lng,
          list[i + 1].lat,
          list[i + 1].lng
        );
      }
      return sum;
    };

    while (improved && iterations < maxIterations) {
      improved = false;
      iterations++;
      let bestDist = calcRouteTotalDist(orderedList);

      for (let i = 0; i < orderedList.length - 1; i++) {
        for (let k = i + 1; k < orderedList.length; k++) {
          const newRoute = [
            ...orderedList.slice(0, i),
            ...orderedList.slice(i, k + 1).reverse(),
            ...orderedList.slice(k + 1),
          ];
          const newDist = calcRouteTotalDist(newRoute);

          if (newDist < bestDist - 0.05) {
            orderedList.splice(0, orderedList.length, ...newRoute);
            bestDist = newDist;
            improved = true;
            break;
          }
        }
        if (improved) break;
      }
    }
  }

  // 3. Construir paradas con distancias y tiempos acumulados
  const stops: RouteStop[] = [];
  let prevLat = startCoords.lat;
  let prevLng = startCoords.lng;
  let totalKm = 0;
  let totalMins = 0;

  orderedList.forEach((item, idx) => {
    const legDist = calculateHaversineDistanceKm(
      prevLat,
      prevLng,
      item.lat,
      item.lng
    );
    // Factor de ruta vial (+30% por trazado de calles)
    const roadDist = Math.round(legDist * 1.3 * 10) / 10;
    const legMins = estimateDrivingMinutes(roadDist);

    totalKm += roadDist;
    totalMins += legMins;

    stops.push({
      pedido: item.pedido,
      stopIndex: idx + 1,
      latitude: item.lat,
      longitude: item.lng,
      distanceFromPreviousKm: roadDist,
      estimatedMinutesFromPrevious: legMins,
      cumulativeDistanceKm: Math.round(totalKm * 10) / 10,
      cumulativeMinutes: totalMins,
    });

    prevLat = item.lat;
    prevLng = item.lng;
  });

  return {
    origin: { ...startCoords, name: startCoords.name || 'Punto de Partida' },
    stops,
    totalDistanceKm: Math.round(totalKm * 10) / 10,
    totalEstimatedMinutes: totalMins,
    unmappedPedidos,
    googleMapsUrl: buildGoogleMapsMultiStopUrl(startCoords, orderedList),
  };
}

/**
 * Genera la URL nativa oficial de Google Maps con múltiples paradas secuenciadas
 */
export function buildGoogleMapsMultiStopUrl(
  origin: { lat: number; lng: number },
  stopsInSequence: { pedido: Pedido; lat?: number; lng?: number }[]
): string {
  if (stopsInSequence.length === 0) return '';

  const originStr = `${origin.lat},${origin.lng}`;

  if (stopsInSequence.length === 1) {
    const s = stopsInSequence[0];
    const dest =
      s.lat && s.lng
        ? `${s.lat},${s.lng}`
        : encodeURIComponent(s.pedido.direccion_entrega || '');
    return `https://www.google.com/maps/dir/?api=1&origin=${originStr}&destination=${dest}&travelmode=driving`;
  }

  // La última parada es el destino final
  const last = stopsInSequence[stopsInSequence.length - 1];
  const destStr =
    last.lat && last.lng
      ? `${last.lat},${last.lng}`
      : encodeURIComponent(last.pedido.direccion_entrega || '');

  // Las paradas intermedias son los waypoints (Google Maps soporta hasta 9 waypoints en URL)
  const waypoints = stopsInSequence
    .slice(0, stopsInSequence.length - 1)
    .map((s) =>
      s.lat && s.lng
        ? `${s.lat},${s.lng}`
        : encodeURIComponent(s.pedido.direccion_entrega || '')
    )
    .filter(Boolean)
    .slice(0, 9);

  const waypointsParam =
    waypoints.length > 0 ? `&waypoints=${waypoints.join('|')}` : '';

  return `https://www.google.com/maps/dir/?api=1&origin=${originStr}&destination=${destStr}${waypointsParam}&travelmode=driving`;
}
