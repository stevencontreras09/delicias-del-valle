import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Sparkles, RefreshCw, X } from 'lucide-react';

const LAST_APPLIED_BUILD_KEY = 'delicias_last_applied_build_time';

export const UpdateNotificationBanner: React.FC = () => {
  const [hasUpdate, setHasUpdate] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const remoteBuildTimeRef = useRef<number | null>(null);

  // Limpiar parámetro temporal ?_v=... de la URL tras una recarga exitosa
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('_v')) {
        url.searchParams.delete('_v');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
      // Registrar que el build actual ya está activo
      if (typeof __APP_BUILD_TIME__ === 'number') {
        const applied = Number(sessionStorage.getItem(LAST_APPLIED_BUILD_KEY) || '0');
        if (applied && __APP_BUILD_TIME__ >= applied) {
          sessionStorage.removeItem(LAST_APPLIED_BUILD_KEY);
        }
      }
    } catch {}
  }, []);

  // Comprobar si hay una nueva versión publicada en Vercel/GitHub usando /version.json como fuente única de verdad
  const checkForUpdate = useCallback(async () => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
      });

      if (!res.ok) return;

      const data = await res.json();
      if (data && typeof data.buildTime === 'number' && typeof __APP_BUILD_TIME__ === 'number') {
        if (data.buildTime > __APP_BUILD_TIME__) {
          // Evitar bucles si el usuario acaba de presionar recargar para este mismo build hace pocos segundos
          const recentlyApplied = Number(sessionStorage.getItem(LAST_APPLIED_BUILD_KEY) || '0');
          if (recentlyApplied === data.buildTime) {
            return;
          }
          remoteBuildTimeRef.current = data.buildTime;
          setHasUpdate(true);
        } else {
          // Ya estamos en la última versión: asegurar que el banner permanezca oculto
          setHasUpdate(false);
        }
      }
    } catch {
      // Silencioso ante fallos de red
    }
  }, []);

  useEffect(() => {
    // Chequeo inicial tras 5 segundos de carga
    const initialTimer = setTimeout(() => {
      checkForUpdate();
    }, 5000);

    // Chequeo regular cada 60 segundos si la pantalla está visible
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkForUpdate();
      }
    }, 60000);

    // Chequeo al volver a enfocar la ventana o desbloquear el móvil
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        checkForUpdate();
      }
    };
    window.addEventListener('visibilitychange', handleFocus);
    window.addEventListener('focus', handleFocus);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      window.removeEventListener('visibilitychange', handleFocus);
      window.removeEventListener('focus', handleFocus);
    };
  }, [checkForUpdate]);

  const handleApplyUpdate = async () => {
    setIsUpdating(true);
    const targetBuild = remoteBuildTimeRef.current || Date.now();
    try {
      sessionStorage.setItem(LAST_APPLIED_BUILD_KEY, String(targetBuild));
    } catch {}

    try {
      // 1. Desregistrar Service Workers viejos
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
          await reg.unregister();
        }
      }
      // 2. Limpiar caches de Workbox / PWA
      if ('caches' in window) {
        const keys = await caches.keys();
        for (const key of keys) {
          await caches.delete(key);
        }
      }
    } catch (e) {
      console.warn('Error purgando caches:', e);
    }

    // 3. Forzar descarga limpia de index.html desde el servidor (evita caché HTTP móvil)
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('_v', String(targetBuild));
      window.location.replace(nextUrl.toString());
    } catch {
      window.location.reload();
    }
  };

  if (!hasUpdate || dismissed) return null;

  return (
    <aside
      aria-label="Aviso de actualización"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 max-w-2xl w-[94%] bg-gradient-to-r from-amber-600 via-chocolate-800 to-frambuesa-600 text-white p-3 sm:p-3.5 rounded-2xl shadow-2xl border-2 border-white/30 flex items-center justify-between gap-3 animate-slide-down"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0 shadow-sm">
          <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-amber-300 animate-spin" />
        </div>
        <div className="min-w-0">
          <p className="font-bold text-xs sm:text-sm leading-tight flex items-center gap-1.5">
            <span>¡Nueva versión disponible en Delicias del Valle!</span>
            <span className="bg-amber-400 text-chocolate-900 text-[9px] font-extrabold px-1.5 py-0.2 rounded-full uppercase">
              Nuevo
            </span>
          </p>
          <p className="text-[11px] sm:text-xs text-white/90 leading-snug mt-0.5 truncate sm:whitespace-normal">
            Se han publicado nuevas mejoras al sistema. Recarga la página para aplicarlas de inmediato.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={handleApplyUpdate}
          disabled={isUpdating}
          className="flex items-center gap-1.5 px-3 sm:px-4 py-2 bg-white hover:bg-amber-50 active:scale-95 text-chocolate-800 font-bold text-xs rounded-xl shadow-lg transition-all transform whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-chocolate-700 ${isUpdating ? 'animate-spin' : ''}`} />
          <span>{isUpdating ? 'Actualizando...' : 'Recargar Ahora'}</span>
        </button>
        <button
          onClick={() => setDismissed(true)}
          className="p-1.5 text-white/70 hover:text-white rounded-lg hover:bg-white/10 transition-colors"
          title="Posponer"
          aria-label="Posponer aviso de actualización"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
};
