import React, { useState, useEffect, useMemo } from 'react';
import {
  Navigation,
  Settings,
  Check,
  Sparkles,
  Minus,
  Plus,
  MapPin,
  Loader2,
  Route,
} from 'lucide-react';
import { Pedido } from '../../types';
import {
  extractCoordsFromPedido,
  fetchRoadRouteGeometry,
  getSavedWorkshopCoords,
  WorkshopLocation,
} from '../../utils/routeOptimizer';
import {
  calcularTarifaPorDistancia,
  DeliveryPricingConfig,
  getSavedDeliveryPricingConfig,
  DistanceDeliveryEstimate,
} from '../../utils/deliveryHelper';
import {
  fetchWorkshopLocationFromSupabase,
  fetchDeliveryPricingConfigFromSupabase,
  saveDeliveryPricingConfigInSupabase,
} from '../../services/supabaseService';
import { formatCurrency } from '../../utils/formatters';

interface DistanceDeliveryEstimatorCardProps {
  mapsUrl?: string | null;
  direccionEntrega?: string;
  subtotalPedido: number;
  currentPrice: number;
  onApplyPrice: (newPrice: number) => void;
  onOpenMap?: () => void;
  compact?: boolean;
}

export const DistanceDeliveryEstimatorCard: React.FC<DistanceDeliveryEstimatorCardProps> = ({
  mapsUrl,
  direccionEntrega,
  subtotalPedido,
  currentPrice,
  onApplyPrice,
  onOpenMap,
  compact = false,
}) => {
  const [workshop, setWorkshop] = useState<WorkshopLocation>(() => getSavedWorkshopCoords());
  const [pricingConfig, setPricingConfig] = useState<DeliveryPricingConfig>(() =>
    getSavedDeliveryPricingConfig()
  );
  const [roadMetrics, setRoadMetrics] = useState<{ km: number; minutes: number } | null>(null);
  const [isCalculatingRoad, setIsCalculatingRoad] = useState(false);

  // Panel desplegable para ajustar tarifa base y precio por km
  const [showConfigEditor, setShowConfigEditor] = useState(false);
  const [draftBase, setDraftBase] = useState(String(pricingConfig.tarifaBase));
  const [draftKmIncluidos, setDraftKmIncluidos] = useState(String(pricingConfig.kmIncluidos));
  const [draftPrecioKm, setDraftPrecioKm] = useState(String(pricingConfig.precioPorKm));
  const [draftRedondeo, setDraftRedondeo] = useState(String(pricingConfig.redondeoMultiplo));
  const [draftMaxSD, setDraftMaxSD] = useState(String(pricingConfig.tarifaMaximaSantoDomingo));
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [savedConfigFeedback, setSavedConfigFeedback] = useState(false);

  // Cargar ubicación del taller y configuración de precios/km desde Supabase
  useEffect(() => {
    let active = true;
    Promise.all([
      fetchWorkshopLocationFromSupabase(),
      fetchDeliveryPricingConfigFromSupabase(),
    ]).then(([ws, cfg]) => {
      if (!active) return;
      if (ws) setWorkshop(ws);
      if (cfg) {
        setPricingConfig(cfg);
        setDraftBase(String(cfg.tarifaBase));
        setDraftKmIncluidos(String(cfg.kmIncluidos));
        setDraftPrecioKm(String(cfg.precioPorKm));
        setDraftRedondeo(String(cfg.redondeoMultiplo));
        setDraftMaxSD(String(cfg.tarifaMaximaSantoDomingo));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Extraer coordenadas del cliente desde mapsUrl o dirección
  const clientCoords = useMemo(() => {
    return extractCoordsFromPedido({
      maps_url: mapsUrl || undefined,
      direccion_entrega: direccionEntrega || '',
    } as Pedido);
  }, [mapsUrl, direccionEntrega]);

  // Consultar distancia vial real por calles (OSRM) desde el Taller al cliente
  useEffect(() => {
    if (!clientCoords) {
      setRoadMetrics(null);
      setIsCalculatingRoad(false);
      return;
    }

    const controller = new AbortController();
    setIsCalculatingRoad(true);

    fetchRoadRouteGeometry(
      [
        { lat: workshop.lat, lng: workshop.lng },
        { lat: clientCoords.lat, lng: clientCoords.lng },
      ],
      controller.signal
    )
      .then((geo) => {
        if (controller.signal.aborted) return;
        if (geo.isRoadGeometry && geo.distanceKm !== null && geo.durationMinutes !== null) {
          setRoadMetrics({ km: geo.distanceKm, minutes: geo.durationMinutes });
        } else {
          setRoadMetrics(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsCalculatingRoad(false);
      });

    return () => controller.abort();
  }, [clientCoords?.lat, clientCoords?.lng, workshop.lat, workshop.lng]);

  const estimate: DistanceDeliveryEstimate | null = useMemo(() => {
    if (!clientCoords) return null;
    return calcularTarifaPorDistancia({
      clientCoords,
      workshopCoords: workshop,
      direccionEntrega,
      subtotalPedido,
      roadDistanceKm: roadMetrics?.km ?? null,
      roadMinutes: roadMetrics?.minutes ?? null,
      config: pricingConfig,
    });
  }, [clientCoords, workshop, direccionEntrega, subtotalPedido, roadMetrics, pricingConfig]);

  const handleSaveConfig = async () => {
    setIsSavingConfig(true);
    const nextConfig: DeliveryPricingConfig = {
      tarifaBase: Math.max(0, parseFloat(draftBase) || 0),
      kmIncluidos: Math.max(0, parseFloat(draftKmIncluidos) || 0),
      precioPorKm: Math.max(0, parseFloat(draftPrecioKm) || 0),
      redondeoMultiplo: Math.max(1, parseInt(draftRedondeo, 10) || 25),
      tarifaMinima: Math.max(0, parseFloat(draftBase) || 0),
      tarifaMaximaSantoDomingo: Math.max(0, parseFloat(draftMaxSD) || 0),
    };
    await saveDeliveryPricingConfigInSupabase(nextConfig);
    setPricingConfig(nextConfig);
    setIsSavingConfig(false);
    setSavedConfigFeedback(true);
    setTimeout(() => {
      setSavedConfigFeedback(false);
      setShowConfigEditor(false);
    }, 900);
  };

  const adjustCurrentPrice = (delta: number) => {
    const base = Number(currentPrice) || 0;
    onApplyPrice(Math.max(0, Math.round(base + delta)));
  };

  return (
    <div
      className={`rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50/90 via-white to-crema/60 shadow-2xs space-y-2.5 ${
        compact ? 'p-3' : 'p-3.5'
      }`}
    >
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
            <Route className="w-4 h-4" />
          </div>
          <div>
            <span className="text-xs font-black text-chocolate-900 block leading-tight">
              Precio Recomendado por Distancia (Taller → Cliente)
            </span>
            <span className="text-[10px] text-chocolate-600 block">
              Base {formatCurrency(pricingConfig.tarifaBase)} ({pricingConfig.kmIncluidos} km incl.) +{' '}
              {formatCurrency(pricingConfig.precioPorKm)}/km
              {pricingConfig.tarifaMaximaSantoDomingo > 0 && (
                <> • Máx. Santo Domingo: <b>{formatCurrency(pricingConfig.tarifaMaximaSantoDomingo)}</b></>
              )}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowConfigEditor((v) => !v)}
          className="px-2.5 py-1 rounded-xl bg-white hover:bg-crema border border-trigo-300 text-[10px] font-bold text-chocolate-700 flex items-center gap-1 transition cursor-pointer"
          title="Configurar precio base y costo por kilómetro"
        >
          <Settings className="w-3 h-3 text-frambuesa-600" />
          <span>{showConfigEditor ? 'Cerrar tarifa/km' : 'Ajustar tarifa/km'}</span>
        </button>
      </div>

      {/* Editor rápido de parámetros de tarifa por km */}
      {showConfigEditor && (
        <div className="bg-white p-3 rounded-xl border border-trigo-300 space-y-2.5 animate-fade-in">
          <p className="text-[10px] font-bold text-chocolate-700">
            Personaliza la fórmula de envío por distancia (se guarda para todo el sistema):
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
            <div>
              <label className="block font-bold text-chocolate-700 mb-0.5">Base (RD$)</label>
              <input
                type="number"
                min="0"
                step="25"
                value={draftBase}
                onChange={(e) => setDraftBase(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-trigo-300 bg-canvas font-mono font-bold text-chocolate-900 text-xs"
              />
            </div>
            <div>
              <label className="block font-bold text-chocolate-700 mb-0.5">Km incluidos</label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={draftKmIncluidos}
                onChange={(e) => setDraftKmIncluidos(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-trigo-300 bg-canvas font-mono font-bold text-chocolate-900 text-xs"
              />
            </div>
            <div>
              <label className="block font-bold text-chocolate-700 mb-0.5">RD$ / km extra</label>
              <input
                type="number"
                min="0"
                step="5"
                value={draftPrecioKm}
                onChange={(e) => setDraftPrecioKm(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-trigo-300 bg-canvas font-mono font-bold text-chocolate-900 text-xs"
              />
            </div>
            <div>
              <label className="block font-bold text-chocolate-700 mb-0.5">Tope Sto. Dgo.</label>
              <input
                type="number"
                min="0"
                step="25"
                value={draftMaxSD}
                onChange={(e) => setDraftMaxSD(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50/50 font-mono font-bold text-emerald-900 text-xs"
                title="Monto máximo de envío únicamente dentro de Santo Domingo (0 = sin tope)"
              />
            </div>
            <div>
              <label className="block font-bold text-chocolate-700 mb-0.5">Redondeo</label>
              <select
                value={draftRedondeo}
                onChange={(e) => setDraftRedondeo(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-trigo-300 bg-canvas font-mono font-bold text-chocolate-900 text-xs"
              >
                <option value="1">Exacto (RD$ 1)</option>
                <option value="10">RD$ 10</option>
                <option value="25">RD$ 25</option>
                <option value="50">RD$ 50</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSaveConfig}
              disabled={isSavingConfig}
              className="px-3 py-1.5 rounded-xl bg-chocolate-800 hover:bg-chocolate-900 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isSavingConfig ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>{savedConfigFeedback ? '¡Guardado!' : 'Guardar Fórmula'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Resultado del cálculo por distancia */}
      {estimate ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2.5 rounded-xl border border-sky-200/90">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 text-xs font-black text-sky-900 font-mono">
                  <Navigation className="w-3.5 h-3.5 text-sky-600" />
                  {estimate.distanceKm} km
                </span>
                <span className="text-[11px] font-bold text-chocolate-600">
                  (~{estimate.estimatedMinutes} min {estimate.isRoadDistance ? 'por calles' : 'estimado'})
                </span>
                {isCalculatingRoad && (
                  <Loader2 className="w-3 h-3 animate-spin text-sky-500" />
                )}
              </div>
              <p className="text-[11px] text-chocolate-600">
                Distancia: <b>{formatCurrency(estimate.precioSoloDistancia)}</b>
                {estimate.recargoVolumen > 0 && (
                  <span className="text-amber-800 font-semibold">
                    {' '}
                    + Cuidado/Volumen: <b>+{formatCurrency(estimate.recargoVolumen)}</b>
                  </span>
                )}
                {' = '}
                <strong className="text-frambuesa-600 text-xs">
                  {formatCurrency(estimate.precioRecomendado)}
                </strong>
                {estimate.topeAplicado && (
                  <span className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-extrabold">
                    Tope Sto. Dgo. aplicado (antes {formatCurrency(estimate.precioSinTope)})
                  </span>
                )}
                {!estimate.esSantoDomingo && (
                  <span className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold">
                    Fuera de Sto. Dgo. (sin tope)
                  </span>
                )}
              </p>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {estimate.recargoVolumen > 0 && (
                <button
                  type="button"
                  onClick={() => onApplyPrice(estimate.precioSoloDistancia)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                    Number(currentPrice) === estimate.precioSoloDistancia
                      ? 'bg-sky-600 text-white border-sky-700'
                      : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-300'
                  }`}
                  title="Aplicar solo la tarifa por kilómetros sin recargo por volumen"
                >
                  Solo Km: {formatCurrency(estimate.precioSoloDistancia)}
                </button>
              )}
              <button
                type="button"
                onClick={() => onApplyPrice(estimate.precioRecomendado)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex items-center gap-1 shadow-2xs transition cursor-pointer ${
                  Number(currentPrice) === estimate.precioRecomendado
                    ? 'bg-emerald-600 text-white'
                    : 'bg-frambuesa-600 hover:bg-frambuesa-700 text-white'
                }`}
                title="Aplicar el precio recomendado calculado por distancia"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {Number(currentPrice) === estimate.precioRecomendado
                    ? `Aplicado (${formatCurrency(estimate.precioRecomendado)})`
                    : `Aplicar ${formatCurrency(estimate.precioRecomendado)}`}
                </span>
              </button>
            </div>
          </div>

          {/* Ajuste rápido manual por si el precio recomendado resulta muy alto o requiere redondeo */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-chocolate-600 font-semibold">
              ¿El monto parece alto? Ajústalo manualmente o en 1 toque:
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => adjustCurrentPrice(-50)}
                className="px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-mono font-bold flex items-center gap-0.5 cursor-pointer"
                title="Rebajar RD$ 50 al costo de envío"
              >
                <Minus className="w-3 h-3" />
                <span>50</span>
              </button>
              <button
                type="button"
                onClick={() => adjustCurrentPrice(-25)}
                className="px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-mono font-bold flex items-center gap-0.5 cursor-pointer"
                title="Rebajar RD$ 25 al costo de envío"
              >
                <Minus className="w-3 h-3" />
                <span>25</span>
              </button>
              <button
                type="button"
                onClick={() => adjustCurrentPrice(25)}
                className="px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono font-bold flex items-center gap-0.5 cursor-pointer"
                title="Sumar RD$ 25 al costo de envío"
              >
                <Plus className="w-3 h-3" />
                <span>25</span>
              </button>
              <button
                type="button"
                onClick={() => adjustCurrentPrice(50)}
                className="px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono font-bold flex items-center gap-0.5 cursor-pointer"
                title="Sumar RD$ 50 al costo de envío"
              >
                <Plus className="w-3 h-3" />
                <span>50</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white/80 p-2.5 rounded-xl border border-dashed border-sky-300 text-[11px] text-chocolate-700">
          <span className="flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>
              Fija el pin del cliente en el mapa para calcular automáticamente los kilómetros y el precio sugerido desde el taller.
            </span>
          </span>
          {onOpenMap && (
            <button
              type="button"
              onClick={onOpenMap}
              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] shrink-0 cursor-pointer"
            >
              📍 Fijar en Mapa
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default DistanceDeliveryEstimatorCard;
