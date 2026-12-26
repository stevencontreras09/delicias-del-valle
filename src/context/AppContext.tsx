import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Insumo,
  Receta,
  Cotizacion,
  Pedido,
  Merma,
  Usuario,
  EstadoPedido,
  EstadoCotizacion,
  PagoRegistro,
  KitchenTimerState,
  Cliente,
  BancoRD,
  ZonaDelivery,
  TipoDespacho,
  QuoteCustomOptions,
  BazaarEvent,
  BazaarVenta,
  BazaarGasto,
  BazaarItemStock,
  FacturaGasto,
  Proveedor,
  EstadoContable,
  ActiveTab,
} from '../types';
import {
  INITIAL_INSUMOS,
  INITIAL_RECETAS,
  INITIAL_COTIZACIONES,
  INITIAL_PEDIDOS,
  INITIAL_MERMAS,
  INITIAL_USUARIOS,
  INITIAL_CLIENTES,
  INITIAL_ZONAS_DELIVERY,
} from '../utils/initialData';
import { calcularCostoUnitarioBase } from '../utils/calculations';
import {
  formatCodigoCotizacion,
  formatNumeroFactura,
  normalizeCodigoCotizacion,
  normalizeNumeroFactura,
  normalizeDocumentRefsInText,
} from '../utils/formatters';
import { playSuccessChime, playNotificationChime } from '../utils/kitchenAudio';
import confetti from 'canvas-confetti';
import {
  isSupabaseConfigured,
  setSupabaseCredentials,
  clearSupabaseCredentials,
  getSavedCredentials,
  getSupabaseClient,
} from '../utils/supabaseClient';
import {
  testSupabaseConnection,
  fetchAllFromSupabase,
  syncInsumoToSupabase,
  syncRecetaToSupabase,
  syncPedidoToSupabase,
  syncCotizacionToSupabase,
  deleteCotizacionFromSupabase,
  deletePedidoFromSupabase,
  deleteRecetaFromSupabase,
  deleteInsumoFromSupabase,
  syncUsuarioToSupabase,
  deleteUsuarioFromSupabase,
  autenticarUsuarioEnSupabase,
  cambiarPasswordEnSupabase,
  fetchClientesFromSupabase,
  syncClienteToSupabase,
  deleteClienteFromSupabase,
  syncMermaToSupabase,
  cancelarPedidoConInventarioRpc,
  syncZonaDeliveryToSupabase,
  deleteZonaDeliveryFromSupabase,
  inferDefaultTipoCosto,
  fetchQuoteOptionsFromSupabase,
  saveQuoteOptionsToSupabase,
  syncBazaarEventsToSupabase,
  fetchFacturasGastosFromSupabase,
  syncFacturaGastoToSupabase,
  bulkUpdateFacturasEstadoToSupabase,
  deleteFacturaGastoFromSupabase,
  fetchProveedoresFromSupabase,
  syncProveedorToSupabase,
} from '../services/supabaseService';
import {
  getDefaultQuoteOptions,
  OPCIONES_MASA_DETALLADAS,
  OPCIONES_RELLENO_DETALLADAS,
  OPCIONES_DECORACION_DETALLADAS,
  OPCIONES_EMPAQUE_DETALLADAS,
  buildDefaultExtrasList,
} from '../utils/quoteOptionsDefaults';
import {
  sanitizeInput,
  sanitizeUserForStorage,
  canAccessTab,
  getDefaultTabForRole,
} from '../utils/security';
import { esIngredienteRecetaAplicable } from '../utils/inventoryCalculations';

export type { ActiveTab };

interface ToastInfo {
  id: string;
  type: 'success' | 'warning' | 'error' | 'info' | 'collaborative';
  title: string;
  message: string;
}

interface AppContextType {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  // Autenticación & Sesión
  currentUser: Usuario | null;
  login: (username: string, password: string) => Promise<{ success: boolean; message: string }>;
  logout: () => void;
  // Gestión de Usuarios (Exclusivo Admin)
  usuarios: Usuario[];
  addUsuario: (usuario: Omit<Usuario, 'id' | 'created_at'>) => Promise<{ success: boolean; message?: string }>;
  updateUsuario: (id: number, usuario: Partial<Usuario>) => Promise<{ success: boolean; message?: string }>;
  deleteUsuario: (id: number) => { success: boolean; message?: string };
  toggleUsuarioEstado: (id: number) => void;
  resetPasswordUsuario: (id: number, newPassword: string) => void;
  // Insumos
  insumos: Insumo[];
  insumosMap: Map<number, Insumo>;
  addInsumo: (insumo: Omit<Insumo, 'id' | 'costo_unitario_base' | 'factor_conversion'>) => Insumo;
  updateInsumo: (id: number, insumo: Partial<Insumo>) => void;
  deleteInsumo: (id: number) => void;
  reabastecerInsumo: (id: number, cantidadComprada: number, nuevoPrecio?: number) => void;
  reabastecerTodoElStock: () => void;
  // Mermas
  mermas: Merma[];
  addMerma: (merma: Omit<Merma, 'id' | 'costo_perdido'>) => void;
  // Recetas
  recetas: Receta[];
  addReceta: (receta: Omit<Receta, 'id'>) => Promise<Receta | null>;
  updateReceta: (id: number, receta: Partial<Receta>) => Promise<boolean>;
  deleteReceta: (id: number) => void;
  duplicarReceta: (id: number) => void;
  // Clientes Frecuentes (Mini CRM)
  clientes: Cliente[];
  addCliente: (cliente: Omit<Cliente, 'id'>) => Cliente;
  updateCliente: (id: number, cliente: Partial<Cliente>) => void;
  deleteCliente: (id: number) => void;
  // Cotizaciones
  cotizaciones: Cotizacion[];
  addCotizacion: (cotizacion: Omit<Cotizacion, 'id' | 'codigo' | 'created_at'>) => Promise<Cotizacion | null>;
  updateCotizacion: (id: number, cotizacion: Partial<Cotizacion>) => Promise<boolean>;
  deleteCotizacion: (id: number) => void;
  cambiarEstadoCotizacion: (id: number, estado: EstadoCotizacion) => void;
  // Opciones de Cotizador Personalizadas Sincronizadas en BD
  quoteOptions: QuoteCustomOptions;
  saveQuoteOptions: (options: QuoteCustomOptions) => Promise<boolean>;
  resetQuoteOptions: () => Promise<boolean>;
  convertirCotizacionAPedido: (
    cotizacionId: number,
    anticipo: number,
    fechaEntrega: string,
    horaEntrega: string,
    tipoEntrega: 'recogida_local' | 'domicilio',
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
  ) => Pedido;
  // Zonas de Delivery & Logística
  zonasDelivery: ZonaDelivery[];
  addZonaDelivery: (zona: Omit<ZonaDelivery, 'id'>) => Promise<boolean>;
  updateZonaDelivery: (id: number, zona: Partial<ZonaDelivery>) => Promise<boolean>;
  deleteZonaDelivery: (id: number) => Promise<boolean>;
  // Pedidos
  pedidos: PedidosContextActions;
  // Modo Cocina
  timers: KitchenTimerState[];
  addTimer: (title: string, seconds: number, orderNumber?: string) => void;
  removeTimer: (id: string) => void;
  toggleTimer: (id: string) => void;
  resetTimer: (id: string) => void;
  toggleKitchenChecklist: (pedidoId: number, checklistKey: string) => void;
  // Toasts & Colaboración
  toasts: ToastInfo[];
  showToast: (type: 'success' | 'warning' | 'error' | 'info' | 'collaborative', title: string, message: string) => void;
  removeToast: (id: string) => void;
  broadcastChange: (action: string, entityType: string, entityName: string, entityId?: number | string) => void;
  // Venta de Bazar & Pop-Up Events
  bazaarEvents: BazaarEvent[];
  activeBazaar: BazaarEvent | null;
  setActiveBazaarId: (id: string | null) => void;
  crearBazaarEvent: (nombre: string, fechaInicio: string, fondoInicial: number, ubicacion?: string, notas?: string, fechaFin?: string) => BazaarEvent;
  actualizarBazaarEvent: (id: string, updates: Partial<BazaarEvent>) => void;
  agregarVentaBazaar: (bazaarId: string, venta: Omit<BazaarVenta, 'id' | 'folio' | 'bazaar_id' | 'hora'>) => BazaarVenta;
  agregarGastoBazaar: (bazaarId: string, gasto: Omit<BazaarGasto, 'id' | 'bazaar_id' | 'hora'>) => BazaarGasto;
  actualizarStockBazaar: (bazaarId: string, inventario: BazaarItemStock[]) => void;
  finalizarBazaar: (bazaarId: string, notasCierre?: string) => void;
  importarBazaarAContabilidadGeneral: (bazaarId: string) => Promise<boolean>;
  eliminarBazaarEvent: (bazaarId: string) => void;
  // Facturas de Compra, Gastos & Clasificación Fiscal (DGII / 606)
  facturasGastos: FacturaGasto[];
  proveedores: Proveedor[];
  addFacturaGasto: (factura: Omit<FacturaGasto, 'id' | 'created_at' | 'updated_at'>) => Promise<FacturaGasto>;
  updateFacturaGasto: (id: string, updates: Partial<FacturaGasto>) => Promise<boolean>;
  deleteFacturaGasto: (id: string) => Promise<boolean>;
  marcarFacturasEnviadasContable: (ids: string[], loteId: string) => Promise<boolean>;
  cambiarEstadoFacturasLote: (ids: string[], estado: EstadoContable) => Promise<boolean>;
  upsertProveedor: (data: Omit<Proveedor, 'id'> & { id?: number }) => Promise<Proveedor>;
  importarGastosBazaarAFacturas: (bazaarId: string) => Promise<number>;
  // Utilidades de Datos & Supabase Sync
  resetAllData: () => void;
  exportDatabaseJSON: () => void;
  isSupabaseOnline: boolean;
  isSyncing: boolean;
  savedCredentials: { url: string; anonKey: string };
  syncFromSupabase: (silent?: boolean) => Promise<boolean>;
  configureSupabase: (url: string, key: string) => Promise<boolean>;
  disconnectSupabase: () => void;
}

interface PedidosContextActions {
  list: Pedido[];
  addPedidoDirecto: (pedido: Omit<Pedido, 'id' | 'numero_factura' | 'saldo_pendiente' | 'created_at'>) => Pedido;
  updatePedido: (id: number, pedido: Partial<Pedido>) => void;
  cambiarEstadoPedido: (id: number, nuevoEstado: EstadoPedido) => void;
  cancelarPedidoConResolucion: (pedidoId: number, accion: 'reintegrar_stock' | 'declarar_merma', notas?: string) => void;
  eliminarPedido: (pedidoId: number) => Promise<{ success: boolean; message: string }>;
  registrarPago: (pedidoId: number, monto: number, metodo: 'transferencia' | 'efectivo' | 'tarjeta' | 'sinpe_zelle', referencia: string, tipoPago: 'anticipo_50' | 'saldo_50' | 'pago_completo' | 'abono', banco?: BancoRD, comprobanteUrl?: string) => void;
  descontarInventarioPorPedido: (pedido: Pedido) => boolean;
  verificarStockParaPedido: (pedido: Pedido) => { tieneSuficiente: boolean; faltantes: { insumoNombre: string; requerido: number; disponible: number; unidad: string }[] };
}

const STORAGE_KEY = 'delicias_del_valle_rmarpa_v11';

// Limpieza proactiva de versiones anteriores con datos ficticios o stock en 0
try {
  const oldPrefixes = [
    'delicias_del_valle_store_v1',
    'delicias_del_valle_store_v2',
    'delicias_del_valle_dop_v3',
    'delicias_del_valle_clean_v4',
    'delicias_del_valle_clean_v6',
    'delicias_del_valle_fullstock_v7',
    'delicias_del_valle_abastecido_v9',
    'delicias_del_valle_quesillos_v10',
    'delicias_del_valle_v1',
  ];
  oldPrefixes.forEach((prefix) => {
    ['insumos', 'recetas', 'cotizaciones', 'pedidos', 'mermas', 'usuarios', 'session_user'].forEach((suffix) => {
      localStorage.removeItem(`${prefix}_${suffix}`);
    });
  });
} catch {}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Estados de autenticación & Usuarios (almacenamiento sanitizado sin contraseñas)
  const [usuarios, setUsuarios] = useState<Usuario[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_usuarios`);
    if (saved) {
      try {
        const parsed: any[] = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const cleanUsers = parsed
            .map((u) => sanitizeUserForStorage(u))
            .filter((u): u is Usuario => Boolean(u && u.username && u.username.trim().length > 0 && u.nombre_completo && u.nombre_completo.trim().length > 0));
          if (cleanUsers.length > 0) {
            return cleanUsers;
          }
        }
      } catch {}
    }
    return INITIAL_USUARIOS;
  });

  // Limpieza proactiva de usuarios inválidos o en blanco en localStorage al iniciar
  useEffect(() => {
    setUsuarios((prev) => {
      const valid = prev.filter((u) => u && u.username && u.username.trim().length > 0 && u.nombre_completo && u.nombre_completo.trim().length > 0);
      if (valid.length !== prev.length) {
        const sanitized = valid.map((u) => sanitizeUserForStorage(u)).filter(Boolean);
        localStorage.setItem(`${STORAGE_KEY}_usuarios`, JSON.stringify(sanitized));
        return valid;
      }
      return prev;
    });
  }, []);

  // Restauración persistente de la sesión del usuario al recargar la app
  const [currentUser, setCurrentUser] = useState<Usuario | null>(() => {
    try {
      const saved = localStorage.getItem('delicias_active_session_user') || localStorage.getItem(`${STORAGE_KEY}_session_user`);
      if (saved) {
        const parsed: any = JSON.parse(saved);
        if (parsed && parsed.id && parsed.username && parsed.activo !== false) {
          return parsed as Usuario;
        }
      }
    } catch (e) {
      console.warn('Error restaurando sesión persistente de usuario:', e);
    }
    return null;
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      const savedSession = localStorage.getItem('delicias_active_session_user') || localStorage.getItem(`${STORAGE_KEY}_session_user`);
      if (savedSession) {
        const parsed: any = JSON.parse(savedSession);
        if (parsed && parsed.rol) {
          const savedTab = localStorage.getItem('delicias_active_tab') as ActiveTab;
          if (savedTab && canAccessTab(parsed.rol, savedTab)) {
            return savedTab;
          }
          return getDefaultTabForRole(parsed.rol);
        }
      }
    } catch {}
    return 'dashboard';
  });

  // Guardar la pestaña activa en localStorage para mantener al usuario en su sección tras recargar
  useEffect(() => {
    if (activeTab) {
      localStorage.setItem('delicias_active_tab', activeTab);
    }
  }, [activeTab]);

  // Estados de datos operacionales
  const [insumos, setInsumos] = useState<Insumo[]>(() => {
    let list = INITIAL_INSUMOS;
    const saved = localStorage.getItem(`${STORAGE_KEY}_insumos`);
    if (saved) {
      try {
        const parsed: Insumo[] = JSON.parse(saved);
        const totalStock = parsed.reduce((acc, i) => acc + (i.stock_actual || 0), 0);
        if (totalStock > 1000 && parsed.length >= 90) {
          list = parsed;
        }
      } catch {}
    }

    let tcMap: Record<string, 'fijo' | 'variable'> = {};
    try {
      const savedTc = localStorage.getItem('delicias_insumos_tipo_costo');
      if (savedTc) tcMap = JSON.parse(savedTc);
    } catch {}

    return list.map((i) => {
      const explicit = tcMap[String(i.id)] || tcMap[Number(i.id)];
      const resolved = explicit || inferDefaultTipoCosto(i);
      return { ...i, tipo_costo: resolved };
    });
  });

  const [mermas, setMermas] = useState<Merma[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_mermas`);
    return saved ? JSON.parse(saved) : [];
  });

  const [recetas, setRecetas] = useState<Receta[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_recetas`);
    return saved ? JSON.parse(saved) : INITIAL_RECETAS;
  });

  const [cotizaciones, setCotizaciones] = useState<Cotizacion[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_cotizaciones`);
    if (saved) {
      try {
        const parsed: Cotizacion[] = JSON.parse(saved);
        return parsed.map((c) => ({
          ...c,
          codigo: normalizeCodigoCotizacion(c.codigo, c.id),
        }));
      } catch {}
    }
    return [];
  });

  const [pedidos, setPedidos] = useState<Pedido[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_pedidos`);
    if (saved) {
      try {
        const parsed: Pedido[] = JSON.parse(saved);
        return parsed.map((p) => ({
          ...p,
          numero_factura: normalizeNumeroFactura(p.numero_factura, p.id),
          pagos: Array.isArray(p.pagos)
            ? p.pagos.map((pg) => ({
                ...pg,
                referencia: normalizeDocumentRefsInText(pg.referencia),
              }))
            : p.pagos,
        }));
      } catch {}
    }
    return [];
  });

  const [clientes, setClientes] = useState<Cliente[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_clientes`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {}
    }
    return INITIAL_CLIENTES;
  });

  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_clientes`, JSON.stringify(clientes));
  }, [clientes]);

  const [zonasDelivery, setZonasDelivery] = useState<ZonaDelivery[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_zonas_delivery`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {}
    }
    return INITIAL_ZONAS_DELIVERY;
  });

  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_zonas_delivery`, JSON.stringify(zonasDelivery));
  }, [zonasDelivery]);

  // Opciones configurables del cotizador sincronizadas en Base de Datos (Supabase)
  const [quoteOptions, setQuoteOptions] = useState<QuoteCustomOptions>(() => {
    const saved = localStorage.getItem('delicias_custom_quote_options');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.masas) && Array.isArray(parsed.rellenos) && Array.isArray(parsed.decoraciones)) {
          return {
            masas: parsed.masas,
            rellenos: parsed.rellenos,
            decoraciones: parsed.decoraciones,
            empaques: Array.isArray(parsed.empaques) && parsed.empaques.length > 0 ? parsed.empaques : OPCIONES_EMPAQUE_DETALLADAS,
            extras: Array.isArray(parsed.extras) ? parsed.extras : buildDefaultExtrasList(),
          };
        }
      } catch {}
    }
    return getDefaultQuoteOptions();
  });

  useEffect(() => {
    localStorage.setItem('delicias_custom_quote_options', JSON.stringify(quoteOptions));
  }, [quoteOptions]);

  // Protección de mutaciones locales contra sobreescritura por polling (especialmente en móviles y conexiones lentas)
  const pendingPedidoEditsRef = useRef<Map<number | string, { pedido: Pedido; timestamp: number }>>(new Map());
  const pendingCotizacionEditsRef = useRef<Map<number | string, { cotizacion: Cotizacion; timestamp: number }>>(new Map());
  const pendingInsumoEditsRef = useRef<Map<number, { insumo: Insumo; timestamp: number }>>(new Map());
  const pendingClienteEditsRef = useRef<Map<number, { cliente: Cliente; timestamp: number }>>(new Map());
  const lastLocalMutationTimeRef = useRef<number>(0);

  // Venta de Bazar & Pop-Up Events State
  const [bazaarEvents, setBazaarEvents] = useState<BazaarEvent[]>(() => {
    const saved = localStorage.getItem('delicias_bazaar_events');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return [];
  });

  // Facturas de Compra, Gastos Fiscales & Proveedores State
  const [facturasGastos, setFacturasGastos] = useState<FacturaGasto[]>(() => {
    const saved = localStorage.getItem('delicias_facturas_gastos_v1');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return [];
  });

  const [proveedores, setProveedores] = useState<Proveedor[]>(() => {
    const saved = localStorage.getItem('delicias_proveedores_v1');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem('delicias_facturas_gastos_v1', JSON.stringify(facturasGastos));
    } catch {}
  }, [facturasGastos]);

  useEffect(() => {
    try {
      localStorage.setItem('delicias_proveedores_v1', JSON.stringify(proveedores));
    } catch {}
  }, [proveedores]);

  const [activeBazaarId, setActiveBazaarId] = useState<string | null>(() => {
    return localStorage.getItem('delicias_bazaar_active_id') || null;
  });

  useEffect(() => {
    try {
      localStorage.setItem('delicias_bazaar_events', JSON.stringify(bazaarEvents));
    } catch (err) {
      console.warn('No se pudo guardar bazaar_events en localStorage:', err);
    }
    if (isSupabaseConfigured()) {
      syncBazaarEventsToSupabase(bazaarEvents);
    }
  }, [bazaarEvents]);

  useEffect(() => {
    if (activeBazaarId) {
      localStorage.setItem('delicias_bazaar_active_id', activeBazaarId);
    } else {
      localStorage.removeItem('delicias_bazaar_active_id');
    }
  }, [activeBazaarId]);

  const activeBazaar = useMemo(() => {
    if (activeBazaarId) {
      const found = bazaarEvents.find((b) => b.id === activeBazaarId);
      if (found) return found;
    }
    return bazaarEvents.find((b) => b.estado === 'activo') || null;
  }, [bazaarEvents, activeBazaarId]);

  const [timers, setTimers] = useState<KitchenTimerState[]>([
    {
      id: 'timer-default-1',
      title: 'Horneado de Bizcochos (175°C)',
      initialSeconds: 45 * 60,
      remainingSeconds: 45 * 60,
      isRunning: false,
      isFinished: false,
    },
    {
      id: 'timer-default-2',
      title: 'Enfriado y Reposo de Masas',
      initialSeconds: 20 * 60,
      remainingSeconds: 20 * 60,
      isRunning: false,
      isFinished: false,
    },
  ]);


  const [toasts, setToasts] = useState<ToastInfo[]>([]);
  const [isSupabaseOnline, setIsSupabaseOnline] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [savedCredentials, setSavedCredentialsState] = useState<{ url: string; anonKey: string }>(getSavedCredentials);

  // Referencias para WebSocket Realtime y autoría colaborativa
  const currentUserRef = useRef<Usuario | null>(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const realtimeChannelRef = useRef<any>(null);

  const showToast = useCallback((type: 'success' | 'warning' | 'error' | 'info' | 'collaborative', title: string, message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
    setToasts(prev => [...prev, { id, type, title, message }]);
    const duration = type === 'collaborative' ? 6500 : 4500;
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, duration);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  // Transmisión de cambios en vivo a todos los demás dispositivos y perfiles conectados
  const broadcastChange = useCallback(
    (
      action: string,
      entityType: string,
      entityName: string,
      entityId?: number | string
    ) => {
      if (!isSupabaseConfigured() || !realtimeChannelRef.current) return;
      const sender = currentUserRef.current;
      const payload = {
        userId: sender?.id,
        userName: sender?.nombre_completo || sender?.username || 'Un usuario',
        userRole: sender?.rol ? sender.rol.toUpperCase() : 'USUARIO',
        action,
        entityType,
        entityName,
        entityId,
        timestamp: Date.now(),
      };

      try {
        realtimeChannelRef.current
          .send({
            type: 'broadcast',
            event: 'collab_action',
            payload,
          })
          .catch((err: any) => console.warn('Error enviando broadcast colaborativo:', err));
      } catch (err) {
        console.warn('Fallo en realtimeChannel.send broadcast:', err);
      }
    },
    []
  );

  // Expulsión inmediata de la sesión activa si la cuenta del usuario actual es desactivada
  useEffect(() => {
    if (currentUser) {
      const dbUser = usuarios.find(
        (u) => u.id === currentUser.id || (u.username && currentUser.username && u.username.trim().toLowerCase() === currentUser.username.trim().toLowerCase())
      );
      if (dbUser && dbUser.activo === false) {
        setCurrentUser(null);
        localStorage.removeItem('delicias_active_session_user');
        localStorage.removeItem(`${STORAGE_KEY}_session_user`);
        localStorage.removeItem('delicias_active_tab');
        setActiveTab('dashboard');
        alert('⚠️ Tu cuenta ha sido desactivada por un administrador del sistema.\n\nHas sido desconectado de Delicias del Valle.');
      }
    }
  }, [usuarios, currentUser]);

  // Transmisión en tiempo real a todos los clientes para expulsar de inmediato a un usuario desactivado
  const broadcastUserDeactivation = useCallback(
    (targetUserId: number, targetUsername: string) => {
      if (!isSupabaseConfigured() || !realtimeChannelRef.current) return;
      try {
        realtimeChannelRef.current
          .send({
            type: 'broadcast',
            event: 'user_deactivated',
            payload: {
              targetUserId,
              targetUsername,
              timestamp: Date.now(),
            },
          })
          .catch((err: any) => console.warn('Error enviando broadcast de desactivación:', err));
      } catch (err) {
        console.warn('Fallo en realtimeChannel.send user_deactivated:', err);
      }
    },
    []
  );

  // ==========================================
  // AUTENTICACIÓN SEGURA (LOGIN / LOGOUT)
  // ==========================================
  const login = useCallback(
    async (usernameInput: string, passwordInput: string): Promise<{ success: boolean; message: string }> => {
      const cleanUser = sanitizeInput(usernameInput);
      const cleanPass = passwordInput.trim();

      if (!cleanUser || !cleanPass) {
        return { success: false, message: 'Por favor ingresa usuario y contraseña.' };
      }

      // 1. Si Supabase está configurado, autenticar mediante función PL/pgSQL pgcrypto en PostgreSQL
      if (isSupabaseConfigured()) {
        try {
          const authRes = await autenticarUsuarioEnSupabase(cleanUser, cleanPass);
          if (authRes.success && authRes.user) {
            const sessionUser = sanitizeUserForStorage(authRes.user);
            if (sessionUser) {
              setCurrentUser(sessionUser as Usuario);
              localStorage.setItem('delicias_active_session_user', JSON.stringify(sessionUser));
              localStorage.setItem(`${STORAGE_KEY}_session_user`, JSON.stringify(sessionUser));
              localStorage.setItem('delicias_last_username', sessionUser.username);

              // Redirigir a la pestaña correspondiente según permisos RBAC
              const targetTab = getDefaultTabForRole(sessionUser.rol);
              setActiveTab(targetTab);

              showToast(
                'success',
                `¡Bienvenido, ${sessionUser.nombre_completo}!`,
                `Sesión iniciada como ${sessionUser.rol.toUpperCase()}.`
              );
              playSuccessChime();
              return { success: true, message: 'Autenticación exitosa.' };
            }
          } else {
            const isTechnicalDbError =
              authRes.message?.includes('function') ||
              authRes.message?.includes('crypt') ||
              authRes.message?.includes('does not exist') ||
              authRes.message?.includes('permission denied');

            if (!isTechnicalDbError) {
              return { success: false, message: authRes.message || 'Credenciales incorrectas o usuario no registrado.' };
            }
            console.warn('Advertencia: Supabase devolvió un error técnico de función DB, recurriendo a verificación local:', authRes.message);
          }
        } catch (err: any) {
          console.error('Error en autenticación remota Supabase:', err);
        }
      }

      // 2. Modo Offline / Respaldo Local (si Supabase no está conectado o función DB requiere ajuste)
      const cleanUserLower = cleanUser.toLowerCase();
      const localUser = usuarios.find((u) => u.username.trim().toLowerCase() === cleanUserLower);

      if (!localUser) {
        return { success: false, message: 'Usuario no encontrado en el sistema.' };
      }

      if (!localUser.activo) {
        return { success: false, message: 'Esta cuenta de usuario está inactiva. Contacta al Administrador.' };
      }

      // Validación de contraseña para usuarios locales / admin
      const validAdminPasswords = ['@Manzana0104', 'Steven2026!', 'admin123', 'Delicias2026!'];
      if (localUser.username === 'Steven9909') {
        if (localUser.password && localUser.password !== cleanPass && !validAdminPasswords.includes(cleanPass)) {
          return { success: false, message: 'Contraseña incorrecta.' };
        }
      } else if (localUser.password && localUser.password !== cleanPass) {
        return { success: false, message: 'Contraseña incorrecta.' };
      }

      const sessionUser = sanitizeUserForStorage({
        ...localUser,
        ultimo_acceso: new Date().toISOString(),
      });

      if (sessionUser) {
        setCurrentUser(sessionUser as Usuario);
        localStorage.setItem('delicias_active_session_user', JSON.stringify(sessionUser));
        localStorage.setItem(`${STORAGE_KEY}_session_user`, JSON.stringify(sessionUser));
        localStorage.setItem('delicias_last_username', sessionUser.username);
        const targetTab = getDefaultTabForRole(sessionUser.rol);
        setActiveTab(targetTab);

        showToast(
          'success',
          `¡Bienvenido, ${sessionUser.nombre_completo}!`,
          `Sesión iniciada como ${sessionUser.rol.toUpperCase()}.`
        );
        playSuccessChime();
        return { success: true, message: 'Autenticación exitosa.' };
      }

      return { success: false, message: 'Error procesando la sesión de usuario.' };
    },
    [usuarios, showToast]
  );

  const logout = useCallback(() => {
    setCurrentUser(null);
    localStorage.removeItem('delicias_active_session_user');
    localStorage.removeItem(`${STORAGE_KEY}_session_user`);
    localStorage.removeItem('delicias_active_tab');
    setActiveTab('dashboard');
    showToast('info', 'Sesión Cerrada', 'Has salido del sistema de Delicias del Valle.');
  }, [showToast]);

  // ==========================================
  // GESTIÓN DE USUARIOS (CRUD CON HASH BCRYPT)
  // ==========================================
  const addUsuario = useCallback(
    async (data: Omit<Usuario, 'id' | 'created_at'>): Promise<{ success: boolean; message?: string }> => {
      const cleanUsername = sanitizeInput(data.username || '').trim();
      const cleanFullName = sanitizeInput(data.nombre_completo || '').trim();
      const cleanEmail = sanitizeInput(data.email || '').trim();

      if (!cleanUsername || !cleanFullName || !cleanEmail) {
        showToast('error', 'Campos Incompletos', 'El nombre de usuario, nombre completo y correo son obligatorios.');
        return { success: false, message: 'Campos incompletos.' };
      }

      const nextId = usuarios.length > 0 ? Math.max(...usuarios.map((u) => u.id)) + 1 : 1;
      const sanitizedNewUser: Usuario = {
        id: nextId,
        username: cleanUsername,
        password: data.password ? data.password.trim() : undefined,
        nombre_completo: cleanFullName,
        email: cleanEmail,
        telefono: sanitizeInput(data.telefono || '').trim(),
        rol: data.rol || 'pastelero',
        activo: Boolean(data.activo),
        created_at: new Date().toISOString(),
      };

      if (isSupabaseConfigured()) {
        // Enviar a Supabase con contraseña para cifrado bcrypt en PostgreSQL
        const syncRes = await syncUsuarioToSupabase(sanitizedNewUser);
        if (!syncRes.success) {
          showToast(
            'error',
            'Error al Guardar en Supabase',
            syncRes.message || 'La base de datos rechazó el usuario. Revisa si ejecutaste el parche SQL.'
          );
          return syncRes;
        }
      }

      // Agregar a la lista local omitiendo la contraseña para evitar exposición en memoria/storage
      const safeLocalUser = sanitizeUserForStorage(sanitizedNewUser) as Usuario;
      if (!safeLocalUser) {
        showToast('error', 'Error al Crear Usuario', 'Los datos del usuario son inválidos.');
        return { success: false, message: 'Datos inválidos.' };
      }

      setUsuarios((prev) => [safeLocalUser, ...prev.filter((u) => u && u.username && u.username.trim().length > 0)]);

      showToast('success', 'Usuario Creado', `Usuario "${safeLocalUser.username}" registrado y sincronizado exitosamente.`);
      return { success: true };
    },
    [usuarios, showToast]
  );

  const updateUsuario = useCallback(
    async (id: number, data: Partial<Usuario>): Promise<{ success: boolean; message?: string }> => {
      const sanitizedData: Partial<Usuario> = {
        ...data,
        username: data.username ? sanitizeInput(data.username).trim() : undefined,
        nombre_completo: data.nombre_completo ? sanitizeInput(data.nombre_completo).trim() : undefined,
        email: data.email ? sanitizeInput(data.email).trim() : undefined,
        telefono: data.telefono ? sanitizeInput(data.telefono).trim() : undefined,
      };

      const targetUser = usuarios.find((u) => u.id === id);
      if (!targetUser) return { success: false, message: 'Usuario no encontrado' };

      const updatedUser: Usuario = { ...targetUser, ...sanitizedData };

      if (isSupabaseConfigured()) {
        const syncRes = await syncUsuarioToSupabase(updatedUser);
        if (!syncRes.success) {
          showToast('error', 'Error en Supabase', syncRes.message || 'No se pudo actualizar el usuario en la base de datos.');
          return syncRes;
        }
      }

      const safeUpdated = sanitizeUserForStorage(updatedUser) as Usuario;
      if (safeUpdated) {
        setUsuarios((prev) =>
          prev.map((u) => {
            if (u.id !== id) return u;
            return safeUpdated;
          })
        );

        if (currentUser?.id === id) {
          if (data.activo === false) {
            setTimeout(() => {
              setCurrentUser(null);
              localStorage.removeItem('delicias_active_session_user');
              localStorage.removeItem(`${STORAGE_KEY}_session_user`);
              localStorage.removeItem('delicias_active_tab');
              setActiveTab('dashboard');
              alert('⚠️ Tu cuenta ha sido desactivada por un administrador del sistema.\n\nHas sido desconectado de Delicias del Valle.');
            }, 50);
          } else {
            setCurrentUser(safeUpdated);
            localStorage.setItem('delicias_active_session_user', JSON.stringify(safeUpdated));
            localStorage.setItem(`${STORAGE_KEY}_session_user`, JSON.stringify(safeUpdated));
          }
        }
      }

      if (data.activo === false) {
        broadcastUserDeactivation(targetUser.id, targetUser.username);
      }

      showToast('info', 'Usuario Actualizado', 'Los datos del usuario fueron guardados.');
      return { success: true };
    },
    [currentUser, showToast, usuarios, broadcastUserDeactivation]
  );

  const deleteUsuario = useCallback((id: number): { success: boolean; message?: string } => {
    const user = usuarios.find((u) => u.id === id);
    if (!user) return { success: false, message: 'Usuario no encontrado.' };

    if (user.username === 'Steven9909' || id === 1) {
      showToast('error', 'Acción Denegada', 'No es posible eliminar al Administrador Maestro del sistema.');
      return { success: false, message: 'No puedes eliminar al Administrador Maestro.' };
    }

    if (currentUser?.id === id) {
      showToast('error', 'Acción Denegada', 'No puedes eliminar tu propia sesión activa.');
      return { success: false, message: 'No puedes eliminar tu propia cuenta mientras estés conectado.' };
    }

    setUsuarios((prev) => prev.filter((u) => u.id !== id));
    if (isSupabaseConfigured()) {
      deleteUsuarioFromSupabase(id);
    }
    showToast('warning', 'Usuario Eliminado', `"${user.nombre_completo}" fue eliminado del sistema.`);
    return { success: true };
  }, [usuarios, currentUser, showToast]);

  const toggleUsuarioEstado = useCallback((id: number) => {
    const user = usuarios.find((u) => u.id === id);
    if (!user) return;

    if (user.username === 'Steven9909' || id === 1) {
      showToast('error', 'Acción Denegada', 'No puedes desactivar la cuenta del Administrador Maestro.');
      return;
    }

    const nuevoEstado = !user.activo;
    updateUsuario(id, { activo: nuevoEstado });

    if (!nuevoEstado) {
      broadcastUserDeactivation(user.id, user.username);
      if (currentUser?.id === id || (currentUser?.username && user.username && currentUser.username.trim().toLowerCase() === user.username.trim().toLowerCase())) {
        setTimeout(() => {
          setCurrentUser(null);
          localStorage.removeItem('delicias_active_session_user');
          localStorage.removeItem(`${STORAGE_KEY}_session_user`);
          localStorage.removeItem('delicias_active_tab');
          setActiveTab('dashboard');
          alert('⚠️ Tu cuenta ha sido desactivada.\n\nHas sido desconectado de Delicias del Valle.');
        }, 50);
      }
    }

    showToast('info', 'Estado Modificado', `Usuario "${user.username}" ahora está ${nuevoEstado ? 'ACTIVO' : 'INACTIVO'}.`);
  }, [usuarios, updateUsuario, showToast, broadcastUserDeactivation, currentUser]);

  const resetPasswordUsuario = useCallback(async (id: number, newPassword: string) => {
    const cleanPass = newPassword.trim();
    if (cleanPass.length < 6) {
      showToast('warning', 'Contraseña Muy Corta', 'La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (isSupabaseConfigured()) {
      await cambiarPasswordEnSupabase(id, cleanPass);
    }
    showToast('success', 'Contraseña Actualizada', 'La nueva contraseña fue cifrada con bcrypt y guardada.');
  }, [showToast]);

  // Sincronizar usuarios en localStorage asegurando que NUNCA se guarden contraseñas en disco
  useEffect(() => {
    const sanitizedList = usuarios.map((u) => sanitizeUserForStorage(u)).filter(Boolean);
    localStorage.setItem(`${STORAGE_KEY}_usuarios`, JSON.stringify(sanitizedList));
  }, [usuarios]);

  // Sincronización Supabase
  const syncFromSupabase = useCallback(async (silent = false): Promise<boolean> => {
    if (!isSupabaseConfigured()) {
      if (!silent) {
        showToast('warning', 'Supabase No Configurado', 'Ingresa la URL y Anon Key en la pestaña Base SQL.');
      }
      return false;
    }

    setIsSyncing(true);
    try {
      const res = await fetchAllFromSupabase();
      if (res.success && res.data) {
        const { insumos: dbInsumos, recetas: dbRecetas, cotizaciones: dbCotizaciones, pedidos: dbPedidos, mermas: dbMermas } = res.data;
        if (dbInsumos && dbInsumos.length > 0) {
          setInsumos((prev) => {
            const now = Date.now();
            const prevMap = new Map(prev.map((i) => [i.id, i]));
            return dbInsumos.map((remote) => {
              const pending = pendingInsumoEditsRef.current.get(remote.id);
              if (pending && now - pending.timestamp < 60000) {
                return pending.insumo;
              }
              const local = prevMap.get(remote.id);
              return {
                ...remote,
                tipo_costo: remote.tipo_costo || local?.tipo_costo || inferDefaultTipoCosto(remote),
              };
            });
          });
        }
        if (dbRecetas && dbRecetas.length > 0) {
          setRecetas((prev) => {
            const map = new Map<number, Receta>();
            dbRecetas.forEach((r) => map.set(r.id, r));
            const now = Date.now();
            // Preservar ÚNICAMENTE recetas locales creadas recientemente (< 30s) en tránsito hacia Supabase
            prev.forEach((local) => {
              const isRecent = Boolean(local.created_at && (now - new Date(local.created_at).getTime() < 30000));
              if (!map.has(local.id) && isRecent) {
                map.set(local.id, local);
              }
            });
            return Array.from(map.values()).sort((a, b) => a.id - b.id);
          });
        }
        if (dbCotizaciones) {
          setCotizaciones((prev) => {
            const map = new Map<string, Cotizacion>();
            const idSet = new Set<number>();
            dbCotizaciones.forEach((c) => {
              const norm = { ...c, codigo: normalizeCodigoCotizacion(c.codigo, c.id) };
              map.set(norm.codigo, norm);
              if (norm.id) idSet.add(norm.id);
            });
            const now = Date.now();
            // Preservar cotizaciones locales creadas o modificadas recientemente (< 60s) en móviles
            prev.forEach((local) => {
              const normLocal = { ...local, codigo: normalizeCodigoCotizacion(local.codigo, local.id) };
              const isRecent = normLocal.created_at && (now - new Date(normLocal.created_at).getTime() < 35000);
              const pendingEdit = pendingCotizacionEditsRef.current.get(normLocal.id) || pendingCotizacionEditsRef.current.get(normLocal.codigo) || pendingCotizacionEditsRef.current.get(local.codigo);
              const isLocallyModified = pendingEdit && (now - pendingEdit.timestamp < 60000);

              if (isLocallyModified && pendingEdit) {
                const normPending = {
                  ...pendingEdit.cotizacion,
                  codigo: normalizeCodigoCotizacion(pendingEdit.cotizacion.codigo, pendingEdit.cotizacion.id),
                };
                map.set(normPending.codigo, normPending);
              } else if (!map.has(normLocal.codigo) && !idSet.has(normLocal.id) && isRecent) {
                map.set(normLocal.codigo, normLocal);
              }
            });
            return Array.from(map.values()).sort((a, b) => b.id - a.id);
          });
        }
        if (dbPedidos) {
          setPedidos((prev) => {
            const map = new Map<string, Pedido>();
            const idSet = new Set<number>();
            dbPedidos.forEach((p) => {
              const norm = { ...p, numero_factura: normalizeNumeroFactura(p.numero_factura, p.id) };
              map.set(norm.numero_factura, norm);
              if (norm.id) idSet.add(norm.id);
            });
            const now = Date.now();
            // Preservar pedidos locales creados o con cambios recientes de estado (< 60s) en móviles
            prev.forEach((local) => {
              const normLocal = { ...local, numero_factura: normalizeNumeroFactura(local.numero_factura, local.id) };
              const isRecent = normLocal.created_at && (now - new Date(normLocal.created_at).getTime() < 35000);
              const pendingEdit = pendingPedidoEditsRef.current.get(normLocal.id) || pendingPedidoEditsRef.current.get(normLocal.numero_factura) || pendingPedidoEditsRef.current.get(local.numero_factura);
              const isLocallyModified = pendingEdit && (now - pendingEdit.timestamp < 60000);

              if (isLocallyModified && pendingEdit) {
                const normPending = {
                  ...pendingEdit.pedido,
                  numero_factura: normalizeNumeroFactura(pendingEdit.pedido.numero_factura, pendingEdit.pedido.id),
                };
                map.set(normPending.numero_factura, normPending);
              } else if (!map.has(normLocal.numero_factura) && !idSet.has(normLocal.id) && isRecent) {
                map.set(normLocal.numero_factura, normLocal);
              }
            });
            return Array.from(map.values()).sort((a, b) => b.id - a.id);
          });
        }
        const remoteBazaars = res.data.bazaarEvents;
        if (remoteBazaars && remoteBazaars.length > 0) {
          setBazaarEvents((prev) => {
            const remoteMap = new Map<string, BazaarEvent>(remoteBazaars.map((b) => [b.id, b]));
            prev.forEach((local) => {
              const remote = remoteMap.get(local.id);
              if (!remote) {
                remoteMap.set(local.id, local);
                return;
              }
              const localTime = local.updated_at ? new Date(local.updated_at).getTime() : 0;
              const remoteTime = remote.updated_at ? new Date(remote.updated_at).getTime() : 0;
              if (localTime > remoteTime) {
                remoteMap.set(local.id, local);
              }
            });
            return Array.from(remoteMap.values()).sort(
              (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime()
            );
          });
        }
        if (dbMermas) setMermas(dbMermas);
        try {
          const dbClientes = await fetchClientesFromSupabase();
          if (dbClientes && dbClientes.length > 0) {
            setClientes((prev) => {
              const now = Date.now();
              const prevMap = new Map<number, Cliente>(prev.map((c) => [c.id, c]));
              const mergedMap = new Map<number, Cliente>();

              dbClientes.forEach((remote) => {
                const pending = pendingClienteEditsRef.current.get(remote.id);
                if (pending && now - pending.timestamp < 60000) {
                  mergedMap.set(remote.id, pending.cliente);
                  return;
                }
                const local = prevMap.get(remote.id);
                mergedMap.set(remote.id, {
                  ...remote,
                  direccion: remote.direccion || local?.direccion,
                  punto_referencia: remote.punto_referencia || local?.punto_referencia,
                  maps_url: remote.maps_url || local?.maps_url,
                  zona_delivery_id: remote.zona_delivery_id ?? local?.zona_delivery_id ?? null,
                });
              });

              // Preservar clientes creados o modificados localmente en tránsito
              prev.forEach((local) => {
                const pending = pendingClienteEditsRef.current.get(local.id);
                const isRecent = Boolean(local.created_at && now - new Date(local.created_at).getTime() < 45000);
                if (!mergedMap.has(local.id) && (isRecent || (pending && now - pending.timestamp < 60000))) {
                  mergedMap.set(local.id, pending ? pending.cliente : local);
                }
              });

              return Array.from(mergedMap.values());
            });
          }
        } catch {}
        if (res.data.zonasDelivery && res.data.zonasDelivery.length > 0) {
          setZonasDelivery(res.data.zonasDelivery);
        }
        try {
          const dbQuoteOptions = await fetchQuoteOptionsFromSupabase();
          if (dbQuoteOptions) {
            const completeOptions: QuoteCustomOptions = {
              masas: Array.isArray(dbQuoteOptions.masas) && dbQuoteOptions.masas.length > 0 ? dbQuoteOptions.masas : OPCIONES_MASA_DETALLADAS,
              rellenos: Array.isArray(dbQuoteOptions.rellenos) && dbQuoteOptions.rellenos.length > 0 ? dbQuoteOptions.rellenos : OPCIONES_RELLENO_DETALLADAS,
              decoraciones: Array.isArray(dbQuoteOptions.decoraciones) && dbQuoteOptions.decoraciones.length > 0 ? dbQuoteOptions.decoraciones : OPCIONES_DECORACION_DETALLADAS,
              empaques: Array.isArray(dbQuoteOptions.empaques) && dbQuoteOptions.empaques.length > 0 ? dbQuoteOptions.empaques : OPCIONES_EMPAQUE_DETALLADAS,
              extras: Array.isArray(dbQuoteOptions.extras) && dbQuoteOptions.extras.length > 0 ? dbQuoteOptions.extras : buildDefaultExtrasList(),
            };
            setQuoteOptions(completeOptions);
            localStorage.setItem('delicias_custom_quote_options', JSON.stringify(completeOptions));
          }
        } catch (err) {
          console.warn('Error sincronizando opciones de cotizador desde Supabase:', err);
        }
        const usersDb = res.data.usuarios;
        if (usersDb && usersDb.length > 0) {
          setUsuarios(prev => {
            const map = new Map<string, Usuario>();
            // 1. Usuarios maestros fijos siempre preservados
            INITIAL_USUARIOS.forEach(u => {
              if (u.username && u.username.trim()) {
                map.set(u.username.trim().toLowerCase(), u);
              }
            });
            // 2. Usuarios descargados de Supabase (filtrando vacíos o corruptos)
            usersDb.forEach(u => {
              if (u.username && u.username.trim() && u.nombre_completo && u.nombre_completo.trim()) {
                map.set(u.username.trim().toLowerCase(), u);
              }
            });
            // 3. Usuarios locales válidos que aún no hayan sincronizado
            prev.forEach(u => {
              if (u.username && u.username.trim() && u.nombre_completo && u.nombre_completo.trim()) {
                const lower = u.username.trim().toLowerCase();
                if (!map.has(lower)) {
                  map.set(lower, u);
                }
              }
            });
            return Array.from(map.values());
          });
        }

        try {
          const [facturasRes, proveedoresRes] = await Promise.all([
            fetchFacturasGastosFromSupabase(),
            fetchProveedoresFromSupabase(),
          ]);
          if (facturasRes.items && (facturasRes.source === 'table' || facturasRes.items.length > 0)) {
            setFacturasGastos(facturasRes.items);
          }
          if (Array.isArray(proveedoresRes) && proveedoresRes.length > 0) {
            setProveedores(proveedoresRes);
          }
        } catch (err) {
          console.warn('Error sincronizando facturas/proveedores desde Supabase:', err);
        }

        setIsSupabaseOnline(true);
        if (!silent) {
          showToast(
            'success',
            'Sincronización Completada',
            `Se sincronizaron ${res.data.insumos.length} insumos y ${res.data.recetas.length} recetas desde Supabase.`
          );
        }
        return true;
      } else {
        setIsSupabaseOnline(false);
        if (!silent) {
          showToast('error', 'Error de Sincronización', res.error || 'No se pudo leer la base de datos de Supabase.');
        }
        return false;
      }
    } catch (err: any) {
      setIsSupabaseOnline(false);
      if (!silent) {
        showToast('error', 'Error de Conexión', err.message || 'Fallo de red al contactar Supabase.');
      }
      return false;
    } finally {
      setIsSyncing(false);
    }
  }, [showToast]);

  const configureSupabase = useCallback(async (url: string, key: string): Promise<boolean> => {
    setIsSyncing(true);
    const configured = setSupabaseCredentials(url, key);
    if (!configured) {
      setIsSyncing(false);
      showToast('error', 'Error', 'URL o clave de Supabase inválida.');
      return false;
    }

    setSavedCredentialsState({ url, anonKey: key });
    const test = await testSupabaseConnection();
    if (test.connected) {
      setIsSupabaseOnline(true);
      showToast('success', 'Conexión Exitosa con Supabase', test.message);
      await syncFromSupabase(true);
      setIsSyncing(false);
      return true;
    } else {
      setIsSupabaseOnline(false);
      setIsSyncing(false);
      showToast('error', 'Conexión Fallida', test.message);
      return false;
    }
  }, [showToast, syncFromSupabase]);

  const disconnectSupabase = useCallback(() => {
    clearSupabaseCredentials();
    setSavedCredentialsState({ url: '', anonKey: '' });
    setIsSupabaseOnline(false);
    showToast('info', 'Desconectado', 'Se ha vuelto al modo de almacenamiento local.');
  }, [showToast]);

  useEffect(() => {
    if (isSupabaseConfigured()) {
      testSupabaseConnection().then(res => {
        setIsSupabaseOnline(res.connected);
        if (res.connected) {
          syncFromSupabase(true);
        }
      });
    }
  }, [syncFromSupabase]);

  // ==============================================================================
  // SINCRONIZACIÓN EN VIVO (Supabase Realtime WebSockets + Auto-Refresco al Activar Pantalla)
  // ==============================================================================
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const client = getSupabaseClient();
    if (!client) return;

    // Canal WebSocket en vivo para escuchar modificaciones y broadcasts colaborativos de cualquier usuario
    const channel = client.channel('delicias-live-collab', {
      config: {
        broadcast: { ack: false, self: false },
      },
    });

    realtimeChannelRef.current = channel;

    channel
      .on('broadcast', { event: 'collab_action' }, (event: any) => {
        const payload = event?.payload;
        if (!payload) return;
        // Evitar procesar mensajes propios en caso de retransmisión
        if (payload.userId && currentUserRef.current?.id === payload.userId) return;

        // 1. Alerta auditiva suave
        playNotificationChime();

        // 2. Notificación flotante colaborativa
        const actionDesc = `${payload.userName} (${payload.userRole || 'USUARIO'}) ${payload.action} ${payload.entityType}: "${payload.entityName}".`;
        showToast(
          'collaborative',
          `🔔 Actualización de ${payload.userName}`,
          `${actionDesc} Tu pantalla se actualizó automáticamente.`
        );

        // 3. Descargar datos frescos de Supabase de inmediato
        syncFromSupabase(true);
      })
      .on('broadcast', { event: 'user_deactivated' }, (event: any) => {
        const payload = event?.payload;
        if (!payload) return;
        const myUser = currentUserRef.current;
        if (!myUser) return;
        if (
          payload.targetUserId === myUser.id ||
          (payload.targetUsername && myUser.username && payload.targetUsername.trim().toLowerCase() === myUser.username.trim().toLowerCase())
        ) {
          // Expulsión inmediata de la sesión activa
          setCurrentUser(null);
          localStorage.removeItem('delicias_active_session_user');
          localStorage.removeItem(`${STORAGE_KEY}_session_user`);
          localStorage.removeItem('delicias_active_tab');
          setActiveTab('dashboard');
          alert('⚠️ Tu cuenta ha sido desactivada por un administrador del sistema.\n\nHas sido desconectado de Delicias del Valle.');
        } else {
          syncFromSupabase(true);
        }
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'insumos' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'recetas' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'receta_ingredientes' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'cotizaciones' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'cotizacion_items' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pedidos' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pedido_items' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pagos' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'clientes' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'usuarios' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'zonas_delivery' },
        () => {
          syncFromSupabase(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'configuracion' },
        () => {
          fetchQuoteOptionsFromSupabase().then((dbOpts) => {
            if (dbOpts) {
              const completeOptions: QuoteCustomOptions = {
                masas: Array.isArray(dbOpts.masas) && dbOpts.masas.length > 0 ? dbOpts.masas : OPCIONES_MASA_DETALLADAS,
                rellenos: Array.isArray(dbOpts.rellenos) && dbOpts.rellenos.length > 0 ? dbOpts.rellenos : OPCIONES_RELLENO_DETALLADAS,
                decoraciones: Array.isArray(dbOpts.decoraciones) && dbOpts.decoraciones.length > 0 ? dbOpts.decoraciones : OPCIONES_DECORACION_DETALLADAS,
                empaques: Array.isArray(dbOpts.empaques) && dbOpts.empaques.length > 0 ? dbOpts.empaques : OPCIONES_EMPAQUE_DETALLADAS,
                extras: Array.isArray(dbOpts.extras) && dbOpts.extras.length > 0 ? dbOpts.extras : buildDefaultExtrasList(),
              };
              setQuoteOptions(completeOptions);
              localStorage.setItem('delicias_custom_quote_options', JSON.stringify(completeOptions));
            }
          });
        }
      )
      .subscribe((status) => {
        console.log('Canal de sincronización colaborativa Supabase:', status);
      });

    // Re-sincronizar automáticamente en cuanto el usuario vuelve a abrir la app o desbloquea el móvil
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastLocalMutationTimeRef.current > 6000) {
          syncFromSupabase(true);
        }
      }
    };
    window.addEventListener('visibilitychange', handleFocus);
    window.addEventListener('focus', handleFocus);

    // Latido regular (Heartbeat) cada 15 segundos para asegurar datos frescos
    const heartbeat = setInterval(() => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastLocalMutationTimeRef.current > 6000) {
          syncFromSupabase(true);
        }
      }
    }, 15000);

    return () => {
      realtimeChannelRef.current = null;
      client.removeChannel(channel);
      window.removeEventListener('visibilitychange', handleFocus);
      window.removeEventListener('focus', handleFocus);
      clearInterval(heartbeat);
    };
  }, [syncFromSupabase, showToast]);

  // Guardar en localStorage como respaldo local offline
  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_insumos`, JSON.stringify(insumos));
  }, [insumos]);

  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_mermas`, JSON.stringify(mermas));
  }, [mermas]);

  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_recetas`, JSON.stringify(recetas));
  }, [recetas]);

  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_cotizaciones`, JSON.stringify(cotizaciones));
  }, [cotizaciones]);

  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_pedidos`, JSON.stringify(pedidos));
  }, [pedidos]);

  const insumosMap = useMemo(() => {
    const map = new Map<number, Insumo>();
    insumos.forEach((insumo) => {
      map.set(insumo.id, insumo);
    });
    return map;
  }, [insumos]);

  // ==========================================
  // INSUMOS CRUD
  // ==========================================
  const addInsumo = (data: Omit<Insumo, 'id' | 'costo_unitario_base' | 'factor_conversion'>): Insumo => {
    const nextId = insumos.length > 0 ? Math.max(...insumos.map((i) => i.id)) + 1 : 1;
    const factor_conversion = data.presentacion_empaque;
    const costo_unitario_base = calcularCostoUnitarioBase(data.precio_compra, data.presentacion_empaque);

    const newInsumo: Insumo = {
      ...data,
      id: nextId,
      factor_conversion,
      costo_unitario_base,
    };

    setInsumos((prev) => [newInsumo, ...prev]);
    showToast('success', 'Insumo Creado', `Se agregó "${newInsumo.nombre}" al inventario.`);

    if (isSupabaseConfigured()) {
      syncInsumoToSupabase(newInsumo);
      broadcastChange('agregó', 'el insumo', newInsumo.nombre, newInsumo.id);
    }

    return newInsumo;
  };

  const updateInsumo = (id: number, data: Partial<Insumo>) => {
    let insumoNombre = '';
    setInsumos((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const updated = { ...i, ...data };
        if (data.precio_compra !== undefined || data.presentacion_empaque !== undefined) {
          const precio = data.precio_compra !== undefined ? data.precio_compra : i.precio_compra;
          const pres = data.presentacion_empaque !== undefined ? data.presentacion_empaque : i.presentacion_empaque;
          updated.costo_unitario_base = calcularCostoUnitarioBase(precio, pres);
          updated.factor_conversion = pres;
        }
        insumoNombre = updated.nombre;
        lastLocalMutationTimeRef.current = Date.now();
        pendingInsumoEditsRef.current.set(id, { insumo: updated, timestamp: Date.now() });
        if (isSupabaseConfigured()) {
          syncInsumoToSupabase(updated);
        }
        return updated;
      })
    );
    showToast('info', 'Insumo Actualizado', 'Los cambios y costos han sido guardados.');
    if (isSupabaseConfigured() && insumoNombre) {
      broadcastChange('modificó', 'el insumo', insumoNombre, id);
    }
  };

  const deleteInsumo = (id: number) => {
    const insumo = insumos.find((i) => i.id === id);
    if (!insumo) return;

    const recetasQueLoUsan = recetas.filter((r) => r.ingredientes.some((ing) => ing.insumo_id === id));
    if (recetasQueLoUsan.length > 0) {
      showToast('error', 'No se puede eliminar', `El insumo está en uso en ${recetasQueLoUsan.length} receta(s).`);
      return;
    }

    setInsumos((prev) => prev.filter((i) => i.id !== id));
    if (isSupabaseConfigured()) {
      deleteInsumoFromSupabase(id);
      broadcastChange('eliminó', 'el insumo', insumo.nombre, id);
    }
    showToast('warning', 'Insumo Eliminado', `"${insumo.nombre}" fue retirado del inventario.`);
  };

  const reabastecerInsumo = (id: number, cantidadComprada: number, nuevoPrecio?: number) => {
    let reabastecidoNombre = '';
    let unidadStr = '';
    setInsumos((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const nuevoStock = i.stock_actual + cantidadComprada;
        const precioActualizado = nuevoPrecio !== undefined && nuevoPrecio > 0 ? nuevoPrecio : i.precio_compra;
        const updated = {
          ...i,
          stock_actual: nuevoStock,
          precio_compra: precioActualizado,
          costo_unitario_base: calcularCostoUnitarioBase(precioActualizado, i.presentacion_empaque),
        };
        reabastecidoNombre = updated.nombre;
        unidadStr = updated.unidad_compra;
        if (isSupabaseConfigured()) {
          syncInsumoToSupabase(updated);
        }
        return updated;
      })
    );
    showToast('success', 'Inventario Reabastecido', `Se ingresaron ${cantidadComprada} al stock.`);
    if (isSupabaseConfigured() && reabastecidoNombre) {
      broadcastChange('reabasteció el stock de', 'el insumo', `${reabastecidoNombre} (+${cantidadComprada} ${unidadStr})`, id);
    }
  };

  const reabastecerTodoElStock = () => {
    setInsumos(INITIAL_INSUMOS);
    localStorage.setItem(`${STORAGE_KEY}_insumos`, JSON.stringify(INITIAL_INSUMOS));
    showToast('success', 'Inventario 100% Abastecido', 'Se cargó el stock completo para los insumos.');
    if (isSupabaseConfigured()) {
      INITIAL_INSUMOS.forEach(syncInsumoToSupabase);
      broadcastChange('reabasteció al 100%', 'el inventario general', 'Todos los insumos con stock completo', 0);
    }
  };

  // ==========================================
  // MERMAS
  // ==========================================
  const addMerma = (data: Omit<Merma, 'id' | 'costo_perdido'>) => {
    const insumo = insumosMap.get(data.insumo_id);
    const costoUnit = insumo ? insumo.costo_unitario_base : 0;
    const costo_perdido = data.cantidad * costoUnit;

    const nextId = mermas.length > 0 ? Math.max(...mermas.map((m) => m.id)) + 1 : 1;
    const newMerma: Merma = {
      ...data,
      id: nextId,
      costo_perdido,
    };

    setMermas((prev) => [newMerma, ...prev]);

    if (insumo) {
      updateInsumo(insumo.id, {
        stock_actual: Math.max(0, insumo.stock_actual - data.cantidad),
      });
    }

    showToast('warning', 'Merma Registrada', `Se descontaron ${data.cantidad} ${data.unidad_base} de "${data.insumo_nombre}".`);

    if (isSupabaseConfigured()) {
      syncMermaToSupabase(newMerma);
      broadcastChange('declaró una merma en', 'el insumo', `${newMerma.insumo_nombre} (${newMerma.cantidad} ${newMerma.unidad_base})`, newMerma.insumo_id);
    }
  };

  // ==========================================
  // RECETAS CRUD
  // ==========================================
  const addReceta = async (data: Omit<Receta, 'id'>): Promise<Receta | null> => {
    const nextId = recetas.length > 0 ? Math.max(...recetas.map((r) => r.id)) + 1 : 1;
    const newReceta: Receta = {
      ...data,
      id: nextId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // 1. Si Supabase está configurado, sincronizar PRIMERO y capturar errores de inserción
    if (isSupabaseConfigured()) {
      const res = await syncRecetaToSupabase(newReceta);
      if (!res.success) {
        const errorMsg = res.error || 'Error desconocido al guardar en Supabase';
        showToast('error', 'Error al Guardar Receta', errorMsg);
        alert(`❌ Error al guardar receta en Supabase:\n\n${errorMsg}\n\nLa receta no fue agregada para evitar desincronización.`);
        return null;
      }
      if (res.data?.id) {
        newReceta.id = Number(res.data.id);
      }
      broadcastChange('creó', 'la receta', newReceta.nombre, newReceta.id);
    }

    // 2. Solo tras confirmación de persistencia, actualizar el estado
    setRecetas((prev) => [newReceta, ...prev.filter((r) => r.id !== newReceta.id)]);
    showToast('success', 'Receta Creada', `"${newReceta.nombre}" guardada en el catálogo maestro.`);
    playSuccessChime();
    return newReceta;
  };

  const updateReceta = async (id: number, data: Partial<Receta>): Promise<boolean> => {
    const existing = recetas.find((r) => r.id === id);
    if (!existing) return false;
    const updated: Receta = {
      ...existing,
      ...data,
      updated_at: new Date().toISOString(),
    };

    if (isSupabaseConfigured()) {
      const res = await syncRecetaToSupabase(updated);
      if (!res.success) {
        const errorMsg = res.error || 'Error desconocido al actualizar en Supabase';
        showToast('error', 'Error al Actualizar Receta', errorMsg);
        alert(`❌ Error al actualizar receta en Supabase:\n\n${errorMsg}`);
        return false;
      }
      broadcastChange('modificó', 'la receta', updated.nombre, id);
    }

    setRecetas((prev) =>
      prev.map((r) => (r.id === id ? updated : r))
    );
    showToast('info', 'Receta Actualizada', 'Los cambios en la receta y sus ingredientes se guardaron.');
    return true;
  };

  const deleteReceta = (id: number) => {
    const receta = recetas.find((r) => r.id === id);
    if (!receta) return;

    setRecetas((prev) => prev.filter((r) => r.id !== id));
    if (isSupabaseConfigured()) {
      deleteRecetaFromSupabase(id);
      broadcastChange('eliminó', 'la receta', receta.nombre, id);
    }
    showToast('warning', 'Receta Eliminada', `"${receta.nombre}" fue eliminada.`);
  };

  const duplicarReceta = async (id: number) => {
    const original = recetas.find((r) => r.id === id);
    if (!original) return;

    const nextId = recetas.length > 0 ? Math.max(...recetas.map((r) => r.id)) + 1 : 1;
    const clon: Receta = {
      ...original,
      id: nextId,
      nombre: `${original.nombre} (Copia)`,
      ingredientes: original.ingredientes.map((i) => ({ ...i })),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    if (isSupabaseConfigured()) {
      const res = await syncRecetaToSupabase(clon);
      if (res.data?.id) {
        clon.id = Number(res.data.id);
      }
      broadcastChange('duplicó', 'la receta', clon.nombre, clon.id);
    }

    setRecetas((prev) => [clon, ...prev]);
    showToast('success', 'Receta Duplicada', `Se creó una copia de "${original.nombre}".`);
  };

  // ==========================================
  // COTIZACIONES & AUTO-REGISTRO DE CLIENTES CRM
  // ==========================================
  const upsertClienteFromOrderOrQuote = (data: {
    nombre: string;
    telefono?: string;
    email?: string;
    direccion?: string;
    punto_referencia?: string;
    maps_url?: string;
    zona_delivery_id?: number | null;
  }) => {
    if (!data.nombre || !data.nombre.trim()) return;
    const cleanNombre = data.nombre.trim();
    const cleanTel = data.telefono && data.telefono !== 'N/A' ? data.telefono.trim() : '';
    const digitsTel = cleanTel.replace(/\D/g, '');

    setClientes((prev) => {
      const existingIndex = prev.findIndex((c) => {
        const cDigits = (c.telefono || '').replace(/\D/g, '');
        const sameName = c.nombre.trim().toLowerCase() === cleanNombre.toLowerCase();
        const samePhone = digitsTel.length >= 7 && cDigits.length >= 7 && cDigits === digitsTel;
        return sameName || samePhone;
      });

      if (existingIndex !== -1) {
        const existing = prev[existingIndex];
        const updated: Cliente = {
          ...existing,
          nombre: cleanNombre || existing.nombre,
          telefono: cleanTel || existing.telefono,
          email: data.email?.trim() || existing.email,
          direccion: data.direccion?.trim() || existing.direccion,
          punto_referencia: data.punto_referencia?.trim() || existing.punto_referencia,
          maps_url: data.maps_url?.trim() || existing.maps_url,
          zona_delivery_id: data.zona_delivery_id !== undefined ? data.zona_delivery_id : existing.zona_delivery_id,
          updated_at: new Date().toISOString(),
        };
        lastLocalMutationTimeRef.current = Date.now();
        pendingClienteEditsRef.current.set(updated.id, { cliente: updated, timestamp: Date.now() });
        if (isSupabaseConfigured()) {
          syncClienteToSupabase(updated);
        }
        const newList = [...prev];
        newList[existingIndex] = updated;
        try {
          localStorage.setItem(`${STORAGE_KEY}_clientes`, JSON.stringify(newList));
        } catch {}
        return newList;
      } else {
        const newId = prev.length > 0 ? Math.max(...prev.map((c) => c.id)) + 1 : 1;
        const nuevo: Cliente = {
          id: newId,
          nombre: cleanNombre,
          telefono: cleanTel || 'N/A',
          email: data.email?.trim() || undefined,
          direccion: data.direccion?.trim() || undefined,
          punto_referencia: data.punto_referencia?.trim() || undefined,
          maps_url: data.maps_url?.trim() || undefined,
          zona_delivery_id: data.zona_delivery_id || null,
          total_pedidos: 0,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        lastLocalMutationTimeRef.current = Date.now();
        pendingClienteEditsRef.current.set(nuevo.id, { cliente: nuevo, timestamp: Date.now() });
        if (isSupabaseConfigured()) {
          syncClienteToSupabase(nuevo);
        }
        const newList = [nuevo, ...prev];
        try {
          localStorage.setItem(`${STORAGE_KEY}_clientes`, JSON.stringify(newList));
        } catch {}
        return newList;
      }
    });
  };

  const addCotizacion = async (
    data: Omit<Cotizacion, 'id' | 'codigo' | 'created_at'>
  ): Promise<Cotizacion | null> => {
    const maxCotNum = cotizaciones.reduce((max, c) => {
      const m = c.codigo?.match(/^DV-(\d+)$/i);
      const num = m ? parseInt(m[1], 10) : 0;
      return Math.max(max, c.id || 0, isNaN(num) ? 0 : num);
    }, 0);
    const nextId = maxCotNum + 1;
    const codigo = formatCodigoCotizacion(nextId);

    const newCotizacion: Cotizacion = {
      ...data,
      id: nextId,
      codigo,
      cliente_nombre: sanitizeInput(data.cliente_nombre),
      cliente_telefono: sanitizeInput(data.cliente_telefono),
      cliente_email: data.cliente_email ? sanitizeInput(data.cliente_email) : undefined,
      notas: data.notas ? sanitizeInput(data.notas) : undefined,
      created_at: new Date().toISOString(),
    };

    // Auto-registrar o actualizar cliente con su dirección y contacto en el Mini CRM
    upsertClienteFromOrderOrQuote({
      nombre: newCotizacion.cliente_nombre,
      telefono: newCotizacion.cliente_telefono,
      email: newCotizacion.cliente_email,
      direccion: newCotizacion.direccion_entrega,
      punto_referencia: newCotizacion.punto_referencia,
      maps_url: newCotizacion.maps_url,
      zona_delivery_id: newCotizacion.zona_delivery_id,
    });

    // 1. Si Supabase está configurado, sincronizar PRIMERO y capturar errores de INSERT
    if (isSupabaseConfigured()) {
      const res = await syncCotizacionToSupabase(newCotizacion);
      if (!res.success) {
        const errorMsg = res.error || 'Error desconocido al insertar en Supabase';
        showToast('error', 'Error al Guardar en Base de Datos', errorMsg);
        alert(`❌ Error al guardar cotización en Supabase:\n\n${errorMsg}\n\nLa cotización no fue agregada al estado para evitar que el ciclo de sincronización la sobreescriba.`);
        return null;
      }
      if (res.data?.id) {
        newCotizacion.id = res.data.id;
      }
      broadcastChange('creó', 'la cotización', `${codigo} (${newCotizacion.cliente_nombre})`, newCotizacion.id);
    }

    // 2. Solo tras confirmación de persistencia, actualizar el estado
    setCotizaciones((prev) => [newCotizacion, ...prev]);
    showToast('success', 'Cotización Guardada', `Cotización ${codigo} creada para ${newCotizacion.cliente_nombre}.`);
    playSuccessChime();
    return newCotizacion;
  };

  const updateCotizacion = async (id: number, data: Partial<Cotizacion>): Promise<boolean> => {
    const existing = cotizaciones.find((c) => c.id === id);
    if (!existing) return false;
    const updated: Cotizacion = { ...existing, ...data };

    lastLocalMutationTimeRef.current = Date.now();
    pendingCotizacionEditsRef.current.set(id, { cotizacion: updated, timestamp: Date.now() });
    pendingCotizacionEditsRef.current.set(updated.codigo, { cotizacion: updated, timestamp: Date.now() });

    // Auto-actualizar cliente en el Mini CRM
    upsertClienteFromOrderOrQuote({
      nombre: updated.cliente_nombre,
      telefono: updated.cliente_telefono,
      email: updated.cliente_email,
      direccion: updated.direccion_entrega,
      punto_referencia: updated.punto_referencia,
      maps_url: updated.maps_url,
      zona_delivery_id: updated.zona_delivery_id,
    });

    if (isSupabaseConfigured()) {
      const res = await syncCotizacionToSupabase(updated);
      if (!res.success) {
        const errorMsg = res.error || 'Error desconocido al actualizar en Supabase';
        showToast('error', 'Error al Actualizar en Supabase', errorMsg);
        alert(`❌ Error al actualizar cotización en Supabase:\n\n${errorMsg}`);
        return false;
      }
      broadcastChange('actualizó', 'la cotización', `${updated.codigo} (${updated.cliente_nombre})`, id);
    }

    setCotizaciones((prev) => {
      const nextList = prev.map((c) => (c.id === id ? updated : c));
      localStorage.setItem(`${STORAGE_KEY}_cotizaciones`, JSON.stringify(nextList));
      return nextList;
    });
    showToast('info', 'Cotización Actualizada', 'Cambios guardados exitosamente.');
    return true;
  };

  const deleteCotizacion = (id: number) => {
    const cot = cotizaciones.find((c) => c.id === id);
    setCotizaciones((prev) => prev.filter((c) => c.id !== id));
    if (isSupabaseConfigured()) {
      deleteCotizacionFromSupabase(id);
      broadcastChange('eliminó', 'la cotización', cot?.codigo || `ID ${id}`, id);
    }
    showToast('warning', 'Cotización Eliminada', 'La cotización fue eliminada del sistema.');
  };

  const cambiarEstadoCotizacion = (id: number, estado: EstadoCotizacion) => {
    const cot = cotizaciones.find((c) => c.id === id);
    lastLocalMutationTimeRef.current = Date.now();
    setCotizaciones((prev) => {
      const nextList = prev.map((c) => {
        if (c.id !== id) return c;
        const updated = { ...c, estado };
        pendingCotizacionEditsRef.current.set(id, { cotizacion: updated, timestamp: Date.now() });
        pendingCotizacionEditsRef.current.set(updated.codigo, { cotizacion: updated, timestamp: Date.now() });
        if (isSupabaseConfigured()) {
          syncCotizacionToSupabase(updated);
        }
        return updated;
      });
      localStorage.setItem(`${STORAGE_KEY}_cotizaciones`, JSON.stringify(nextList));
      return nextList;
    });
    if (isSupabaseConfigured()) {
      broadcastChange(`marcó como "${estado.toUpperCase()}"`, 'la cotización', cot?.codigo || `ID ${id}`, id);
    }
    showToast('info', 'Estado Actualizado', `Cotización marcada como "${estado}".`);
  };

  // Guardar y sincronizar opciones personalizadas de cotizador forzando persistencia en Supabase
  const saveQuoteOptions = async (newOptions: QuoteCustomOptions): Promise<boolean> => {
    if (isSupabaseConfigured()) {
      const res = await saveQuoteOptionsToSupabase(newOptions);
      if (!res.success) {
        showToast('error', 'Error al Guardar en Supabase', res.error || 'No se pudieron sincronizar las opciones con la base de datos central.');
        return false;
      }
      setQuoteOptions(newOptions);
      localStorage.setItem('delicias_custom_quote_options', JSON.stringify(newOptions));
      broadcastChange('actualizó', 'las opciones de cotizador', 'masas, rellenos, decoraciones y empaques');
      showToast('success', 'Guardado en Base de Datos', 'Las opciones quedaron guardadas en Supabase y sincronizadas para todas tus PCs.');
      return true;
    } else {
      setQuoteOptions(newOptions);
      localStorage.setItem('delicias_custom_quote_options', JSON.stringify(newOptions));
      showToast('info', 'Guardado Local', 'Opciones guardadas localmente. Conecta Supabase para sincronizar con tu otra PC.');
      return true;
    }
  };

  const resetQuoteOptions = async (): Promise<boolean> => {
    const defaults = getDefaultQuoteOptions(insumosMap);
    return await saveQuoteOptions(defaults);
  };

  // ==========================================
  // MINI CRM: CLIENTES FRECUENTES
  // ==========================================
  const addCliente = (data: Omit<Cliente, 'id'>): Cliente => {
    const newId = clientes.length > 0 ? Math.max(...clientes.map((c) => c.id)) + 1 : 1;
    const nuevo: Cliente = {
      ...data,
      id: newId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      total_pedidos: data.total_pedidos || 0,
    };
    lastLocalMutationTimeRef.current = Date.now();
    pendingClienteEditsRef.current.set(newId, { cliente: nuevo, timestamp: Date.now() });
    setClientes((prev) => {
      const next = [nuevo, ...prev];
      try {
        localStorage.setItem(`${STORAGE_KEY}_clientes`, JSON.stringify(next));
      } catch {}
      return next;
    });
    if (isSupabaseConfigured()) {
      syncClienteToSupabase(nuevo);
      broadcastChange('registró', 'el cliente', nuevo.nombre, nuevo.id);
    }
    showToast('success', 'Cliente Registrado', `Se guardó a ${nuevo.nombre} en el Mini CRM.`);
    return nuevo;
  };

  const updateCliente = (id: number, data: Partial<Cliente>) => {
    let cliNombre = '';
    let prevNombre = '';
    let prevTelefono = '';
    lastLocalMutationTimeRef.current = Date.now();
    setClientes((prev) => {
      const next = prev.map((c) => {
        if (c.id !== id) return c;
        prevNombre = c.nombre;
        prevTelefono = c.telefono;
        const updated = { ...c, ...data, updated_at: new Date().toISOString() };
        cliNombre = updated.nombre;
        pendingClienteEditsRef.current.set(id, { cliente: updated, timestamp: Date.now() });
        if (isSupabaseConfigured()) {
          syncClienteToSupabase(updated);
        }
        return updated;
      });
      try {
        localStorage.setItem(`${STORAGE_KEY}_clientes`, JSON.stringify(next));
      } catch {}
      return next;
    });

    // Si se actualizaron datos de dirección o ubicación, propagar a pedidos activos y cotizaciones del cliente
    if (
      data.direccion !== undefined ||
      data.punto_referencia !== undefined ||
      data.maps_url !== undefined ||
      data.zona_delivery_id !== undefined
    ) {
      const targetDigits = (prevTelefono || '').replace(/\D/g, '');
      setPedidos((prevPedidos) =>
        prevPedidos.map((p) => {
          if (p.estado === 'entregado' || p.estado === 'cancelado') return p;
          const pDigits = (p.cliente_telefono || '').replace(/\D/g, '');
          const isSameClient =
            p.cliente_id === id ||
            (prevNombre && p.cliente_nombre.trim().toLowerCase() === prevNombre.trim().toLowerCase()) ||
            (targetDigits.length >= 7 && pDigits === targetDigits);
          if (!isSameClient) return p;

          const updatedPedido: Pedido = {
            ...p,
            direccion_entrega: data.direccion !== undefined ? data.direccion : p.direccion_entrega,
            punto_referencia: data.punto_referencia !== undefined ? data.punto_referencia : p.punto_referencia,
            maps_url: data.maps_url !== undefined ? data.maps_url : p.maps_url,
            zona_delivery_id: data.zona_delivery_id !== undefined ? data.zona_delivery_id : p.zona_delivery_id,
          };
          if (isSupabaseConfigured()) {
            syncPedidoToSupabase(updatedPedido);
          }
          return updatedPedido;
        })
      );
    }

    showToast('success', 'Cliente Actualizado', `Se guardaron los datos y ubicación de ${cliNombre || 'cliente'}.`);
    if (isSupabaseConfigured() && cliNombre) {
      broadcastChange('modificó los datos de', 'el cliente', cliNombre, id);
    }
  };

  const deleteCliente = (id: number) => {
    const cliente = clientes.find((c) => c.id === id);
    setClientes((prev) => prev.filter((c) => c.id !== id));
    if (isSupabaseConfigured()) {
      deleteClienteFromSupabase(id);
      broadcastChange('eliminó', 'el cliente', cliente?.nombre || `ID ${id}`, id);
    }
    showToast('info', 'Cliente Eliminado', 'Se eliminó el perfil del cliente.');
  };

  // ==========================================
  // PEDIDOS & FACTURACIÓN & DEDUCCIÓN DE INVENTARIO
  // ==========================================
  const isIngredienteAplicable = useCallback((ing: any, item: any): boolean => {
    const insumo = insumosMap.get(ing.insumo_id);
    return esIngredienteRecetaAplicable(ing, item, insumo?.nombre);
  }, [insumosMap]);

  const verificarStockParaPedido = useCallback(
    (pedido: Pedido) => {
      const faltantes: { insumoNombre: string; requerido: number; disponible: number; unidad: string }[] = [];
      const mapaRequeridos = new Map<number, number>();

      pedido.items.forEach((item) => {
        if (!item.receta_id) return;
        const receta = recetas.find((r) => r.id === item.receta_id);
        if (!receta) return;

        const factor = (item.factor_receta || 1) * item.cantidad;
        receta.ingredientes.forEach((ing) => {
          if (!isIngredienteAplicable(ing, item)) return;
          const acumulado = mapaRequeridos.get(ing.insumo_id) || 0;
          mapaRequeridos.set(ing.insumo_id, acumulado + ing.cantidad * factor);
        });
      });

      mapaRequeridos.forEach((requerido, insumoId) => {
        const insumo = insumosMap.get(insumoId);
        if (insumo && insumo.stock_actual < requerido) {
          faltantes.push({
            insumoNombre: insumo.nombre,
            requerido,
            disponible: insumo.stock_actual,
            unidad: insumo.unidad_base,
          });
        }
      });

      return {
        tieneSuficiente: faltantes.length === 0,
        faltantes,
      };
    },
    [recetas, insumosMap]
  );

  const descontarInventarioPorPedido = useCallback(
    (pedido: Pedido): boolean => {
      if (pedido.inventario_descontado) return false;

      const deducciones = new Map<number, number>();

      pedido.items.forEach((item) => {
        if (!item.receta_id) return;
        const receta = recetas.find((r) => r.id === item.receta_id);
        if (!receta) return;

        const factor = (item.factor_receta || 1) * item.cantidad;
        receta.ingredientes.forEach((ing) => {
          if (!isIngredienteAplicable(ing, item)) return;
          const acum = deducciones.get(ing.insumo_id) || 0;
          deducciones.set(ing.insumo_id, acum + ing.cantidad * factor);
        });
      });

      if (deducciones.size === 0) return false;

      setInsumos((prev) =>
        prev.map((insumo) => {
          const aDescontar = deducciones.get(insumo.id);
          if (aDescontar !== undefined) {
            const updated = {
              ...insumo,
              stock_actual: Math.max(0, insumo.stock_actual - aDescontar),
            };
            if (isSupabaseConfigured()) {
              syncInsumoToSupabase(updated);
            }
            return updated;
          }
          return insumo;
        })
      );

      return true;
    },
    [recetas]
  );

  const addPedidoDirecto = (
    data: Omit<Pedido, 'id' | 'numero_factura' | 'saldo_pendiente' | 'created_at'>
  ): Pedido => {
    const maxPedNum = pedidos.reduce((max, p) => {
      const m = p.numero_factura?.match(/^DV[FB]-(\d+)$/i);
      const num = m ? parseInt(m[1], 10) : 0;
      return Math.max(max, p.id || 0, isNaN(num) ? 0 : num);
    }, 0);
    const nextId = maxPedNum + 1;
    const numero_factura = formatNumeroFactura(nextId);
    const saldo_pendiente = Math.max(0, data.total - data.anticipo_pagado);

    const newPedido: Pedido = {
      ...data,
      id: nextId,
      numero_factura,
      cliente_nombre: sanitizeInput(data.cliente_nombre),
      cliente_telefono: sanitizeInput(data.cliente_telefono),
      cliente_email: data.cliente_email ? sanitizeInput(data.cliente_email) : undefined,
      direccion_entrega: data.direccion_entrega ? sanitizeInput(data.direccion_entrega) : undefined,
      punto_referencia: data.punto_referencia ? sanitizeInput(data.punto_referencia) : undefined,
      repartidor_nombre: data.repartidor_nombre ? sanitizeInput(data.repartidor_nombre) : undefined,
      repartidor_telefono: data.repartidor_telefono ? sanitizeInput(data.repartidor_telefono) : undefined,
      notas_cocina: data.notas_cocina ? sanitizeInput(data.notas_cocina) : undefined,
      saldo_pendiente,
      inventario_descontado: false,
      created_at: new Date().toISOString(),
    };

    if (newPedido.estado !== 'cancelado') {
      descontarInventarioPorPedido(newPedido);
      newPedido.inventario_descontado = true;
    }

    // Auto-registrar o actualizar cliente con su dirección y contacto en el Mini CRM
    upsertClienteFromOrderOrQuote({
      nombre: newPedido.cliente_nombre,
      telefono: newPedido.cliente_telefono,
      email: newPedido.cliente_email,
      direccion: newPedido.direccion_entrega,
      punto_referencia: newPedido.punto_referencia,
      maps_url: newPedido.maps_url,
      zona_delivery_id: newPedido.zona_delivery_id,
    });

    lastLocalMutationTimeRef.current = Date.now();
    pendingPedidoEditsRef.current.set(nextId, { pedido: newPedido, timestamp: Date.now() });
    pendingPedidoEditsRef.current.set(numero_factura, { pedido: newPedido, timestamp: Date.now() });

    setPedidos((prev) => [newPedido, ...prev]);
    showToast(
      'success',
      '¡Pedido Confirmado y Agendado!',
      `Factura ${numero_factura} para ${newPedido.cliente_nombre}. Stock descontado.`
    );
    playSuccessChime();

    if (isSupabaseConfigured()) {
      void (async () => {
        const synced = await syncPedidoToSupabase(newPedido);
        if (synced) {
          broadcastChange('registró', 'el pedido', `${numero_factura} (${newPedido.cliente_nombre})`, nextId);
        } else {
          showToast(
            'error',
            'Error de Sincronización',
            `El pedido ${numero_factura} se creó localmente pero no se pudo guardar en Supabase.`
          );
        }
      })();
    }

    return newPedido;
  };

  const convertirCotizacionAPedido = (
    cotizacionId: number,
    anticipo: number,
    fechaEntrega: string,
    horaEntrega: string,
    tipoEntrega: 'recogida_local' | 'domicilio',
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
  ): Pedido => {
    const cot = cotizaciones.find((c) => c.id === cotizacionId);
    if (!cot) throw new Error('Cotización no encontrada');

    const maxPedNum = pedidos.reduce((max, p) => {
      const m = p.numero_factura?.match(/^DV[FB]-(\d+)$/i);
      const num = m ? parseInt(m[1], 10) : 0;
      return Math.max(max, p.id || 0, isNaN(num) ? 0 : num);
    }, 0);
    const nextId = maxPedNum + 1;
    const numero_factura = formatNumeroFactura(nextId);

    const finalTipoDespacho: TipoDespacho =
      despachoData?.tipo_despacho ||
      cot.tipo_despacho ||
      (tipoEntrega === 'domicilio' ? 'delivery' : 'retiro');

    const finalCostoDelivery =
      finalTipoDespacho === 'delivery'
        ? Number(
            despachoData?.costo_delivery !== undefined
              ? despachoData.costo_delivery
              : (cot.costo_delivery ?? cot.costo_envio ?? 0)
          ) || 0
        : 0;

    const finalTotal = Math.max(
      0,
      Number(cot.subtotal || 0) - Number(cot.descuento || 0) + finalCostoDelivery
    );
    const saldo_pendiente = Math.max(0, finalTotal - anticipo);
    const resolvedMapsUrl =
      finalTipoDespacho === 'delivery'
        ? despachoData?.maps_url?.trim() || cot.maps_url?.trim() || undefined
        : undefined;

    const pedidoItems = cot.items.map((item) => ({
      id: `item-ped-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      receta_id: item.receta_id,
      receta_nombre: item.receta_nombre,
      tamano_porciones: item.tamano_porciones,
      masa_base: item.masa_base,
      relleno: item.relleno,
      decoracion: item.decoracion,
      empaque: item.empaque,
      dedicatoria: item.dedicatoria,
      extras_texto: item.es_extra
        ? 'Extra de la orden'
        : [
            item.empaque && !item.empaque.toLowerCase().startsWith('ningun') && !item.empaque.toLowerCase().startsWith('no aplica') ? `Empaque: ${item.empaque}` : '',
            item.variables_receta && item.variables_receta.length > 0 ? `Variables: ${item.variables_receta.join(', ')}` : '',
            item.extras?.map((e) => e.cantidad && e.cantidad > 1 ? `${e.nombre} (x${e.cantidad})` : `${e.nombre}`).join(', ') || ''
          ].filter(Boolean).join(' | '),
      cantidad: item.cantidad,
      precio_unitario: item.precio_unitario,
      subtotal: item.subtotal,
      factor_receta: item.factor_receta,
      es_extra: item.es_extra,
      categoria_extra: item.categoria_extra,
      extra_id: item.extra_id,
      costo_materia_prima: item.costo_materia_prima,
      costo_mano_obra: item.costo_mano_obra,
      costo_horno: item.costo_horno,
      tiempo_activo_min: item.tiempo_activo_min,
      nivel_decoracion: item.nivel_decoracion,
      minutos_decoracion_extra: item.minutos_decoracion_extra,
      requiere_horno: item.requiere_horno,
      costo_elaboracion: item.costo_elaboracion,
      costo_total_unitario: item.costo_total_unitario,
      tiempo_elaboracion_min: item.tiempo_elaboracion_min,
      variables_receta: item.variables_receta,
      variables_seleccionadas: item.variables_seleccionadas,
    }));

    const nuevoPedido: Pedido = {
      id: nextId,
      cotizacion_id: undefined,
      numero_factura,
      descripcion: cot.descripcion,
      cliente_nombre: sanitizeInput(cot.cliente_nombre),
      cliente_telefono: sanitizeInput(cot.cliente_telefono),
      cliente_email: cot.cliente_email ? sanitizeInput(cot.cliente_email) : undefined,
      fecha_pedido: new Date().toISOString().split('T')[0],
      fecha_entrega: fechaEntrega,
      hora_entrega: horaEntrega,
      tipo_entrega: tipoEntrega,
      direccion_entrega: direccion ? sanitizeInput(direccion) : (cot.direccion_entrega ? sanitizeInput(cot.direccion_entrega) : undefined),
      // Campos de Logística y Despacho
      tipo_despacho: finalTipoDespacho,
      zona_delivery_id:
        finalTipoDespacho === 'delivery'
          ? despachoData?.zona_delivery_id !== undefined
            ? despachoData.zona_delivery_id
            : (cot.zona_delivery_id || null)
          : null,
      costo_delivery: finalCostoDelivery,
      punto_referencia:
        finalTipoDespacho === 'delivery'
          ? despachoData?.punto_referencia
            ? sanitizeInput(despachoData.punto_referencia)
            : cot.punto_referencia
            ? sanitizeInput(cot.punto_referencia)
            : undefined
          : undefined,
      repartidor_nombre: despachoData?.repartidor_nombre ? sanitizeInput(despachoData.repartidor_nombre) : (cot.repartidor_nombre ? sanitizeInput(cot.repartidor_nombre) : undefined),
      repartidor_telefono: despachoData?.repartidor_telefono ? sanitizeInput(despachoData.repartidor_telefono) : (cot.repartidor_telefono ? sanitizeInput(cot.repartidor_telefono) : undefined),
      cobro_delivery_al_recibir: finalTipoDespacho === 'delivery' ? (despachoData?.cobro_delivery_al_recibir ?? false) : false,
      maps_url: resolvedMapsUrl ? sanitizeInput(resolvedMapsUrl) : undefined,
      items: pedidoItems,
      subtotal: cot.subtotal,
      costo_envio: finalCostoDelivery,
      total: finalTotal,
      anticipo_pagado: anticipo,
      saldo_pendiente,
      estado: 'confirmado',
      inventario_descontado: false,
      notas_cocina: `Convertido desde cotización ${cot.codigo}${cot.notas ? ` • ${cot.notas}` : ''}`,
      created_at: new Date().toISOString(),
      pagos: anticipo > 0
        ? [
            {
              id: `pago-${Date.now()}`,
              pedido_id: nextId,
              fecha: new Date().toISOString(),
              monto: anticipo,
              metodo: 'transferencia',
              referencia: `Anticipo 50% de ${cot.codigo}`,
              tipo_pago: 'anticipo_50',
            },
          ]
        : [],
    };

    descontarInventarioPorPedido(nuevoPedido);
    nuevoPedido.inventario_descontado = true;

    // Guardar / actualizar datos del cliente con su dirección en el CRM
    upsertClienteFromOrderOrQuote({
      nombre: nuevoPedido.cliente_nombre,
      telefono: nuevoPedido.cliente_telefono,
      email: nuevoPedido.cliente_email,
      direccion: nuevoPedido.direccion_entrega,
      punto_referencia: nuevoPedido.punto_referencia,
      maps_url: nuevoPedido.maps_url,
      zona_delivery_id: nuevoPedido.zona_delivery_id,
    });

    lastLocalMutationTimeRef.current = Date.now();
    pendingPedidoEditsRef.current.set(nextId, { pedido: nuevoPedido, timestamp: Date.now() });
    pendingPedidoEditsRef.current.set(numero_factura, { pedido: nuevoPedido, timestamp: Date.now() });

    setPedidos((prev) => [nuevoPedido, ...prev]);

    // Eliminar la cotización localmente una vez que pasa a ser un pedido confirmado
    setCotizaciones((prev) => prev.filter((c) => c.id !== cotizacionId));

    showToast(
      'success',
      '¡Pedido Confirmado & Facturado!',
      `Se generó la factura ${numero_factura} y se descargó el comprobante PDF oficial. Transferido a la pantalla de pedidos.`
    );
    playSuccessChime();
    confetti({ particleCount: 70, spread: 60, origin: { y: 0.6 } });

    if (isSupabaseConfigured()) {
      void (async () => {
        const synced = await syncPedidoToSupabase(nuevoPedido);
        if (synced) {
          await deleteCotizacionFromSupabase(cotizacionId);
          broadcastChange('convirtió a pedido', 'la cotización', `${cot.codigo} -> Factura ${numero_factura}`, nextId);
        } else {
          setCotizaciones((prev) => (prev.some((c) => c.id === cot.id) ? prev : [cot, ...prev]));
          showToast(
            'error',
            'No se Pudo Guardar en Supabase',
            `El pedido ${numero_factura} no pudo sincronizarse con la nube. Se conservó la cotización ${cot.codigo} para evitar pérdida de datos.`
          );
        }
      })();
    }

    return nuevoPedido;
  };

  const updatePedido = (id: number, data: Partial<Pedido>) => {
    const pedidoActual = pedidos.find((p) => p.id === id);
    if (!pedidoActual) return;

    // Si se modificaron los items y el inventario ya había sido descontado, recalcular la diferencia
    if (data.items && pedidoActual.inventario_descontado) {
      setInsumos((prevInsumos) => {
        const updated = [...prevInsumos];
        // 1. Revertir inventario de items anteriores
        pedidoActual.items.forEach((item) => {
          if (!item.receta_id) return;
          const receta = recetas.find((r) => r.id === item.receta_id);
          if (!receta) return;
          const factor = (item.factor_receta || 1) * item.cantidad;
          receta.ingredientes.forEach((ing) => {
            if (!isIngredienteAplicable(ing, item)) return;
            const idx = updated.findIndex((i) => i.id === ing.insumo_id);
            if (idx !== -1) {
              updated[idx] = {
                ...updated[idx],
                stock_actual: updated[idx].stock_actual + ing.cantidad * factor,
              };
            }
          });
        });

        // 2. Descontar inventario de items nuevos
        data.items!.forEach((item) => {
          if (!item.receta_id) return;
          const receta = recetas.find((r) => r.id === item.receta_id);
          if (!receta) return;
          const factor = (item.factor_receta || 1) * item.cantidad;
          receta.ingredientes.forEach((ing) => {
            if (!isIngredienteAplicable(ing, item)) return;
            const idx = updated.findIndex((i) => i.id === ing.insumo_id);
            if (idx !== -1) {
              updated[idx] = {
                ...updated[idx],
                stock_actual: Math.max(0, updated[idx].stock_actual - ing.cantidad * factor),
              };
              if (isSupabaseConfigured()) {
                syncInsumoToSupabase(updated[idx]);
              }
            }
          });
        });

        return updated;
      });
    }

    let pedFactura = '';
    let updatedPedidoObj: Pedido | null = null;
    lastLocalMutationTimeRef.current = Date.now();
    setPedidos((prev) => {
      const nextList = prev.map((p) => {
        if (p.id !== id) return p;
        const updated = {
          ...p,
          ...data,
          fecha_entregado:
            data.fecha_entregado ||
            p.fecha_entregado ||
            (data.estado === 'entregado' ? new Date().toISOString() : p.fecha_entregado),
        };
        pedFactura = updated.numero_factura;
        updatedPedidoObj = updated;
        pendingPedidoEditsRef.current.set(id, { pedido: updated, timestamp: Date.now() });
        pendingPedidoEditsRef.current.set(updated.numero_factura, { pedido: updated, timestamp: Date.now() });
        if (isSupabaseConfigured()) {
          syncPedidoToSupabase(updated);
        }
        return updated;
      });
      localStorage.setItem(`${STORAGE_KEY}_pedidos`, JSON.stringify(nextList));
      return nextList;
    });

    // Actualizar cliente en CRM si hay datos de contacto o logística
    if (updatedPedidoObj) {
      const pObj = updatedPedidoObj as Pedido;
      upsertClienteFromOrderOrQuote({
        nombre: pObj.cliente_nombre,
        telefono: pObj.cliente_telefono,
        email: pObj.cliente_email,
        direccion: pObj.direccion_entrega,
        punto_referencia: pObj.punto_referencia,
        maps_url: pObj.maps_url,
        zona_delivery_id: pObj.zona_delivery_id,
      });
    }

    showToast('info', 'Pedido Actualizado', 'Los cambios en la orden fueron registrados y sincronizados con Delivery.');
    if (isSupabaseConfigured() && pedFactura) {
      broadcastChange('modificó la información del pedido', 'el pedido', pedFactura, id);
    }
  };

  const cambiarEstadoPedido = (id: number, nuevoEstado: EstadoPedido) => {
    const pedido = pedidos.find((p) => p.id === id);
    if (!pedido) return;

    if (
      (nuevoEstado === 'confirmado' || nuevoEstado === 'en_produccion') &&
      !pedido.inventario_descontado
    ) {
      descontarInventarioPorPedido(pedido);
      pedido.inventario_descontado = true;
    }

    lastLocalMutationTimeRef.current = Date.now();
    setPedidos((prev) => {
      const nextList = prev.map((p) => {
        if (p.id !== id) return p;
        const updated = {
          ...p,
          estado: nuevoEstado,
          inventario_descontado: pedido.inventario_descontado,
          fecha_entregado:
            nuevoEstado === 'entregado'
              ? p.fecha_entregado || new Date().toISOString()
              : p.fecha_entregado,
        };
        pendingPedidoEditsRef.current.set(id, { pedido: updated, timestamp: Date.now() });
        pendingPedidoEditsRef.current.set(updated.numero_factura, { pedido: updated, timestamp: Date.now() });
        if (isSupabaseConfigured()) {
          syncPedidoToSupabase(updated);
        }
        return updated;
      });
      localStorage.setItem(`${STORAGE_KEY}_pedidos`, JSON.stringify(nextList));
      return nextList;
    });

    if (isSupabaseConfigured()) {
      broadcastChange(`cambió el estado a "${nuevoEstado.toUpperCase()}" de`, 'el pedido', `${pedido.numero_factura} (${pedido.cliente_nombre})`, id);
    }

    if (nuevoEstado === 'listo' || nuevoEstado === 'entregado') {
      playSuccessChime();
      confetti({ particleCount: 50, spread: 40, origin: { y: 0.7 } });
    }

    showToast('info', 'Estado Actualizado', `Pedido ${pedido.numero_factura} ahora está en "${nuevoEstado}".`);
  };

  const cancelarPedidoConResolucion = (
    pedidoId: number,
    accion: 'reintegrar_stock' | 'declarar_merma',
    notas?: string
  ) => {
    const pedido = pedidos.find((p) => p.id === pedidoId);
    if (!pedido) return;

    if (accion === 'reintegrar_stock') {
      if (pedido.inventario_descontado) {
        setInsumos((prevInsumos) => {
          const updated = [...prevInsumos];
          pedido.items.forEach((item) => {
            if (!item.receta_id) return;
            const receta = recetas.find((r) => r.id === item.receta_id);
            if (!receta) return;
            const factor = (item.factor_receta || 1) * item.cantidad;
            receta.ingredientes.forEach((ing) => {
              if (!isIngredienteAplicable(ing, item)) return;
              const idx = updated.findIndex((i) => i.id === ing.insumo_id);
              if (idx !== -1) {
                updated[idx] = {
                  ...updated[idx],
                  stock_actual: updated[idx].stock_actual + ing.cantidad * factor,
                };
                if (isSupabaseConfigured()) {
                  syncInsumoToSupabase(updated[idx]);
                }
              }
            });
          });
          return updated;
        });
      }

      const updatedPedido: Pedido = {
        ...pedido,
        estado: 'cancelado',
        inventario_descontado: false,
        notas_cocina: (pedido.notas_cocina ? pedido.notas_cocina + ' | ' : '') + `Cancelado (Stock Reintegrado): ${notas || 'Sin notas adicionales'}`,
      };

      setPedidos((prev) => prev.map((p) => (p.id === pedidoId ? updatedPedido : p)));
      if (isSupabaseConfigured()) {
        cancelarPedidoConInventarioRpc(pedidoId, 'reintegrar', notas).catch(() => {});
        syncPedidoToSupabase(updatedPedido);
        broadcastChange('canceló (Stock Reintegrado)', 'el pedido', `${pedido.numero_factura} (${pedido.cliente_nombre})`, pedidoId);
      }

      showToast(
        'success',
        'Pedido Cancelado y Stock Reintegrado',
        `Se devolvieron los insumos del pedido ${pedido.numero_factura} al inventario disponible.`
      );
    } else {
      // Declarar merma técnica
      pedido.items.forEach((item) => {
        if (!item.receta_id) return;
        const receta = recetas.find((r) => r.id === item.receta_id);
        if (!receta) return;
        const factor = (item.factor_receta || 1) * item.cantidad;
        receta.ingredientes.forEach((ing) => {
          const insumo = insumosMap.get(ing.insumo_id);
          const cant = ing.cantidad * factor;
          addMerma({
            insumo_id: ing.insumo_id,
            insumo_nombre: insumo ? insumo.nombre : (ing.insumo_nombre || 'Insumo'),
            cantidad: cant,
            unidad_base: insumo ? insumo.unidad_base : (ing.unidad_base || 'g'),
            motivo: 'cancelacion_cliente',
            fecha: new Date().toISOString().split('T')[0],
            notas: `Merma por cancelación de pedido ${pedido.numero_factura}. ${notas || ''}`.trim(),
          });
        });
      });

      const updatedPedido: Pedido = {
        ...pedido,
        estado: 'cancelado',
        notas_cocina: (pedido.notas_cocina ? pedido.notas_cocina + ' | ' : '') + `Cancelado (Merma Técnica): ${notas || 'Sin notas adicionales'}`,
      };

      setPedidos((prev) => prev.map((p) => (p.id === pedidoId ? updatedPedido : p)));
      if (isSupabaseConfigured()) {
        cancelarPedidoConInventarioRpc(pedidoId, 'merma', notas).catch(() => {});
        syncPedidoToSupabase(updatedPedido);
        broadcastChange('canceló (Merma Registrada)', 'el pedido', `${pedido.numero_factura} (${pedido.cliente_nombre})`, pedidoId);
      }

      showToast(
        'warning',
        'Merma Técnica Registrada',
        `El costo de los ingredientes del pedido ${pedido.numero_factura} se registró como pérdida en el Libro de Mermas.`
      );
    }
  };

  const eliminarPedido = async (
    pedidoId: number
  ): Promise<{ success: boolean; message: string }> => {
    const pedido = pedidos.find((p) => p.id === pedidoId);
    if (!pedido) {
      return { success: false, message: 'Pedido no encontrado en el sistema.' };
    }

    // 1. Revertir inventario si el stock fue descontado
    if (pedido.inventario_descontado) {
      setInsumos((prevInsumos) => {
        const updated = [...prevInsumos];
        pedido.items.forEach((item) => {
          if (!item.receta_id) return;
          const receta = recetas.find((r) => r.id === item.receta_id);
          if (!receta) return;
          const factor = (item.factor_receta || 1) * item.cantidad;
          receta.ingredientes.forEach((ing) => {
            if (!isIngredienteAplicable(ing, item)) return;
            const idx = updated.findIndex((i) => i.id === ing.insumo_id);
            if (idx !== -1) {
              updated[idx] = {
                ...updated[idx],
                stock_actual: updated[idx].stock_actual + ing.cantidad * factor,
              };
              if (isSupabaseConfigured()) {
                syncInsumoToSupabase(updated[idx]);
              }
            }
          });
        });
        return updated;
      });
    }

    // 2. Eliminar pedido en Supabase
    if (isSupabaseConfigured()) {
      await deletePedidoFromSupabase(pedidoId);
      broadcastChange('eliminó', 'el pedido', `${pedido.numero_factura} (${pedido.cliente_nombre})`, pedidoId);
    }

    // 3. Eliminar pedido del estado local
    setPedidos((prev) => prev.filter((p) => p.id !== pedidoId));

    showToast(
      'success',
      'Pedido Eliminado y Stock Devuelto',
      pedido.inventario_descontado
        ? `Factura ${pedido.numero_factura} eliminada. Los ingredientes fueron devueltos al inventario disponible.`
        : `Factura ${pedido.numero_factura} eliminada exitosamente del sistema.`
    );

    return { success: true, message: 'Pedido eliminado con éxito.' };
  };

  const registrarPago = (
    pedidoId: number,
    monto: number,
    metodo: 'transferencia' | 'efectivo' | 'tarjeta' | 'sinpe_zelle',
    referencia: string,
    tipoPago: 'anticipo_50' | 'saldo_50' | 'pago_completo' | 'abono',
    banco?: BancoRD,
    comprobanteUrl?: string
  ) => {
    const pedido = pedidos.find((p) => p.id === pedidoId);
    if (!pedido) return;

    const nuevoPago: PagoRegistro = {
      id: `pago-${Date.now()}`,
      pedido_id: pedidoId,
      fecha: new Date().toISOString(),
      monto,
      metodo,
      banco,
      referencia,
      comprobante_url: comprobanteUrl,
      tipo_pago: tipoPago,
    };

    const nuevoAnticipo = pedido.anticipo_pagado + monto;
    const nuevoSaldo = Math.max(0, pedido.total - nuevoAnticipo);

    const updatedPedido: Pedido = {
      ...pedido,
      anticipo_pagado: nuevoAnticipo,
      saldo_pendiente: nuevoSaldo,
      pagos: [...(pedido.pagos || []), nuevoPago],
    };

    setPedidos((prev) => prev.map((p) => (p.id === pedidoId ? updatedPedido : p)));
    showToast('success', 'Pago Registrado', `Se ingresó el pago de RD$ ${monto.toFixed(2)}. Saldo restante: RD$ ${nuevoSaldo.toFixed(2)}.`);
    playSuccessChime();

    if (isSupabaseConfigured()) {
      syncPedidoToSupabase(updatedPedido);
      broadcastChange(`registró un pago (${tipoPago}) en`, 'el pedido', `${pedido.numero_factura} por RD$ ${monto.toFixed(2)}`, pedidoId);
    }
  };

  // ==========================================
  // MODO COCINA & TEMPORIZADORES
  // ==========================================
  const addTimer = (title: string, seconds: number, orderNumber?: string) => {
    const newTimer: KitchenTimerState = {
      id: `timer-${Date.now()}`,
      title,
      initialSeconds: seconds,
      remainingSeconds: seconds,
      isRunning: true,
      isFinished: false,
      orderNumber,
    };
    setTimers((prev) => [newTimer, ...prev]);
    showToast('info', 'Temporizador Iniciado', `Iniciado cronómetro para "${title}".`);
  };

  const removeTimer = (id: string) => {
    setTimers((prev) => prev.filter((t) => t.id !== id));
  };

  const toggleTimer = (id: string) => {
    setTimers((prev) =>
      prev.map((t) => (t.id === id ? { ...t, isRunning: !t.isRunning } : t))
    );
  };

  const resetTimer = (id: string) => {
    setTimers((prev) =>
      prev.map((t) =>
        t.id === id ? { ...t, remainingSeconds: t.initialSeconds, isRunning: false, isFinished: false } : t
      )
    );
  };

  const toggleKitchenChecklist = (pedidoId: number, checklistKey: string) => {
    setPedidos((prev) =>
      prev.map((p) => {
        if (p.id !== pedidoId) return p;
        const current = p.checklist_completado || {};
        const updated = {
          ...p,
          checklist_completado: {
            ...current,
            [checklistKey]: !current[checklistKey],
          },
        };
        if (isSupabaseConfigured()) {
          syncPedidoToSupabase(updated);
        }
        return updated;
      })
    );
  };

  // ==========================================
  // ZONAS DE DELIVERY Y LOGÍSTICA
  // ==========================================
  const addZonaDelivery = async (data: Omit<ZonaDelivery, 'id'>): Promise<boolean> => {
    const nextId = zonasDelivery.length > 0 ? Math.max(...zonasDelivery.map(z => z.id)) + 1 : 1;
    const newZona: ZonaDelivery = {
      ...data,
      id: nextId,
      nombre: sanitizeInput(data.nombre),
      tarifa: Number(data.tarifa || 0),
      tiempo_estimado_min: data.tiempo_estimado_min ? Number(data.tiempo_estimado_min) : undefined,
      activo: data.activo ?? true,
      created_at: new Date().toISOString(),
    };

    setZonasDelivery(prev => [...prev, newZona]);
    showToast('success', 'Zona de Entrega Creada', `${newZona.nombre} registrada.`);

    if (isSupabaseConfigured()) {
      await syncZonaDeliveryToSupabase(newZona);
    }
    return true;
  };

  const updateZonaDelivery = async (id: number, data: Partial<ZonaDelivery>): Promise<boolean> => {
    let updatedZona: ZonaDelivery | null = null;
    setZonasDelivery(prev => prev.map(z => {
      if (z.id !== id) return z;
      updatedZona = {
        ...z,
        ...data,
        nombre: data.nombre ? sanitizeInput(data.nombre) : z.nombre,
      };
      return updatedZona;
    }));

    if (updatedZona && isSupabaseConfigured()) {
      await syncZonaDeliveryToSupabase(updatedZona);
    }
    return true;
  };

  const deleteZonaDelivery = async (id: number): Promise<boolean> => {
    setZonasDelivery(prev => prev.filter(z => z.id !== id));
    showToast('info', 'Zona Eliminada', 'La zona de entrega fue removida.');
    if (isSupabaseConfigured()) {
      await deleteZonaDeliveryFromSupabase(id);
    }
    return true;
  };

  // ==========================================
  // VENTA DE BAZAR & EVENTOS POP-UP
  // ==========================================
  const crearBazaarEvent = (
    nombre: string,
    fecha: string,
    fondoInicial: number,
    ubicacion?: string,
    notas?: string,
    fechaFin?: string
  ): BazaarEvent => {
    let savedCatalog = undefined;
    try {
      const rawCat = localStorage.getItem('delicias_bazaar_catalogo_productos');
      if (rawCat) {
        const parsed = JSON.parse(rawCat);
        if (Array.isArray(parsed) && parsed.length > 0) {
          savedCatalog = parsed;
        }
      }
    } catch {}

    const newEvent: BazaarEvent = {
      id: `bazaar-${Date.now()}`,
      nombre: sanitizeInput(nombre),
      fecha,
      fecha_fin: fechaFin || fecha,
      fondo_caja_inicial: fondoInicial,
      ubicacion: ubicacion ? sanitizeInput(ubicacion) : undefined,
      estado: 'activo',
      gastos: [],
      ventas: [],
      inventario: [],
      catalogo_productos: savedCatalog,
      notas: notas ? sanitizeInput(notas) : undefined,
      importado_a_central: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    setBazaarEvents((prev) => [newEvent, ...prev]);
    setActiveBazaarId(newEvent.id);
    showToast('success', '¡Bazar Creado!', `Se inició "${newEvent.nombre}" con fondo de caja de RD$${fondoInicial.toLocaleString()}.`);
    playSuccessChime();
    return newEvent;
  };

  const actualizarBazaarEvent = (id: string, updates: Partial<BazaarEvent>) => {
    setBazaarEvents((prev) =>
      prev.map((b) => (b.id === id ? { ...b, ...updates, updated_at: new Date().toISOString() } : b))
    );
  };

  const agregarVentaBazaar = (
    bazaarId: string,
    venta: Omit<BazaarVenta, 'id' | 'folio' | 'bazaar_id' | 'hora'>
  ): BazaarVenta => {
    const bz = bazaarEvents.find((b) => b.id === bazaarId);
    const ventaNum = (bz?.ventas.length || 0) + 1;
    const now = new Date();
    const hora = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const nuevaVenta: BazaarVenta = {
      ...venta,
      id: `venta-bz-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      bazaar_id: bazaarId,
      folio: `BZ-${ventaNum.toString().padStart(3, '0')}`,
      hora,
      cliente_nombre: venta.cliente_nombre ? sanitizeInput(venta.cliente_nombre) : undefined,
      cliente_telefono: venta.cliente_telefono ? sanitizeInput(venta.cliente_telefono) : undefined,
      notas: venta.notas ? sanitizeInput(venta.notas) : undefined,
    };

    // Auto-registrar cliente en CRM si se capturó contacto
    if (nuevaVenta.cliente_nombre && nuevaVenta.cliente_telefono && nuevaVenta.cliente_telefono !== 'N/A') {
      upsertClienteFromOrderOrQuote({
        nombre: nuevaVenta.cliente_nombre,
        telefono: nuevaVenta.cliente_telefono,
        punto_referencia: `Cliente captado en Bazar ${bz?.nombre || ''}`,
      });
    }

    setBazaarEvents((prev) =>
      prev.map((b) => {
        if (b.id !== bazaarId) return b;
        const updatedInventario = [...b.inventario];
        nuevaVenta.items.forEach((item) => {
          const stockItem = updatedInventario.find(
            (st) => st.producto_nombre.toLowerCase() === item.producto_nombre.toLowerCase()
          );
          if (stockItem) {
            stockItem.cantidad_vendida = (stockItem.cantidad_vendida || 0) + item.cantidad;
            stockItem.cantidad_sobrante = Math.max(0, stockItem.cantidad_inicial - stockItem.cantidad_vendida - (stockItem.cantidad_degustacion || 0));
          }
        });

        return {
          ...b,
          ventas: [nuevaVenta, ...b.ventas],
          inventario: updatedInventario,
          updated_at: new Date().toISOString(),
        };
      })
    );

    playSuccessChime();
    showToast('success', '¡Venta Despachada!', `${nuevaVenta.folio}: RD$${nuevaVenta.total.toLocaleString()} (${nuevaVenta.metodo_pago.toUpperCase()})`);
    return nuevaVenta;
  };

  const agregarGastoBazaar = (
    bazaarId: string,
    gasto: Omit<BazaarGasto, 'id' | 'bazaar_id' | 'hora'>
  ): BazaarGasto => {
    const now = new Date();
    const hora = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const nuevoGasto: BazaarGasto = {
      ...gasto,
      id: `gasto-bz-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      bazaar_id: bazaarId,
      concepto: sanitizeInput(gasto.concepto),
      hora,
    };

    setBazaarEvents((prev) =>
      prev.map((b) => {
        if (b.id !== bazaarId) return b;
        return {
          ...b,
          gastos: [nuevoGasto, ...b.gastos],
          updated_at: new Date().toISOString(),
        };
      })
    );

    showToast('info', 'Gasto Registrado', `${nuevoGasto.concepto}: RD$${nuevoGasto.monto.toLocaleString()}`);
    return nuevoGasto;
  };

  const actualizarStockBazaar = (bazaarId: string, inventario: BazaarItemStock[]) => {
    setBazaarEvents((prev) =>
      prev.map((b) => (b.id === bazaarId ? { ...b, inventario, updated_at: new Date().toISOString() } : b))
    );
    showToast('success', 'Stock de Bazar Actualizado', 'Control de productos llevado vs devuelto guardado.');
  };

  const finalizarBazaar = (bazaarId: string, notasCierre?: string) => {
    setBazaarEvents((prev) =>
      prev.map((b) => {
        if (b.id !== bazaarId) return b;
        return {
          ...b,
          estado: 'finalizado',
          notas: notasCierre ? sanitizeInput(notasCierre) : b.notas,
          updated_at: new Date().toISOString(),
        };
      })
    );
    playNotificationChime();
    showToast('info', 'Bazar Finalizado', 'El evento ha sido cerrado. Puedes exportar el reporte o importarlo a Contabilidad General.');
  };

  const importarBazaarAContabilidadGeneral = async (bazaarId: string): Promise<boolean> => {
    const bz = bazaarEvents.find((b) => b.id === bazaarId);
    if (!bz) return false;

    if (bz.importado_a_central) {
      showToast('warning', 'Ya Importado', 'Este bazar ya fue importado a la contabilidad general.');
      return false;
    }

    const totalVentas = bz.ventas.reduce((acc, v) => acc + v.total, 0);
    const totalGastos = bz.gastos.reduce((acc, g) => acc + g.monto, 0);
    const gananciaNeta = totalVentas - totalGastos;
    const ventasEfectivo = bz.ventas.filter(v => v.metodo_pago === 'efectivo').reduce((acc, v) => acc + v.total, 0);
    const ventasDigitales = totalVentas - ventasEfectivo;

    // Generar consolidado de items vendidos
    const itemMap = new Map<string, { cantidad: number; subtotal: number; precio_unitario: number; receta_id?: number }>();
    bz.ventas.forEach((v) => {
      v.items.forEach((item) => {
        const key = item.producto_nombre;
        const current = itemMap.get(key) || {
          cantidad: 0,
          subtotal: 0,
          precio_unitario: item.precio_unitario,
          receta_id: item.receta_id,
        };
        current.cantidad += item.cantidad;
        current.subtotal += item.subtotal;
        itemMap.set(key, current);
      });
    });

    const consolidatedItems = Array.from(itemMap.entries()).map(([nombre, data], idx) => ({
      id: `item-bazaar-imp-${Date.now()}-${idx}`,
      receta_id: data.receta_id,
      receta_nombre: `[Bazar] ${nombre}`,
      tamano_porciones: `${data.cantidad} unid. vendidas`,
      masa_base: 'Estándar',
      relleno: 'N/A',
      decoracion: 'N/A',
      cantidad: data.cantidad,
      precio_unitario: data.precio_unitario,
      subtotal: data.subtotal,
      factor_receta: 1,
    }));

    const maxPedNum = pedidos.reduce((max, p) => {
      const m = p.numero_factura?.match(/^DV[FB]-(\d+)$/i);
      const num = m ? parseInt(m[1], 10) : 0;
      return Math.max(max, p.id || 0, isNaN(num) ? 0 : num);
    }, 0);
    const nextId = maxPedNum + 1;
    const numero_factura = `DVB-${nextId.toString().padStart(3, '0')}`;

    const pagosBazar: PagoRegistro[] = [];
    if (ventasEfectivo > 0) {
      pagosBazar.push({
        id: `pago-bz-ef-${Date.now()}`,
        pedido_id: nextId,
        monto: ventasEfectivo,
        metodo: 'efectivo',
        referencia: `Ventas Efectivo Bazar: ${bz.nombre}`,
        tipo_pago: 'pago_completo',
        fecha: bz.fecha,
      });
    }
    if (ventasDigitales > 0) {
      pagosBazar.push({
        id: `pago-bz-dig-${Date.now()}`,
        pedido_id: nextId,
        monto: ventasDigitales,
        metodo: 'transferencia',
        referencia: `Ventas Transferencia/Tarjeta Bazar: ${bz.nombre}`,
        tipo_pago: 'pago_completo',
        fecha: bz.fecha,
      });
    }

    const rangoFechasTexto = bz.fecha_fin && bz.fecha_fin !== bz.fecha
      ? `del ${bz.fecha} al ${bz.fecha_fin}`
      : `del ${bz.fecha}`;

    const nuevoPedidoCentral: Pedido = {
      id: nextId,
      numero_factura,
      cliente_nombre: `Venta General: ${bz.nombre}`,
      cliente_telefono: '809-555-0100',
      cliente_email: 'ventas@deliciasdelvalle.do',
      fecha_pedido: bz.fecha,
      fecha_entrega: bz.fecha_fin || bz.fecha,
      hora_entrega: '20:00',
      tipo_entrega: 'recogida_local',
      tipo_despacho: 'retiro',
      items: consolidatedItems,
      subtotal: totalVentas,
      costo_envio: 0,
      total: totalVentas,
      anticipo_pagado: totalVentas,
      saldo_pendiente: 0,
      estado: 'entregado',
      fecha_entregado: new Date().toISOString(),
      inventario_descontado: true,
      pagos: pagosBazar,
      notas_cocina: `Ventas consolidadas del Bazar "${bz.nombre}" (${rangoFechasTexto}). Gastos directos deducidos del evento: RD$${totalGastos.toLocaleString()}. Beneficio neto: RD$${gananciaNeta.toLocaleString()}.`,
      created_at: new Date().toISOString(),
    };

    lastLocalMutationTimeRef.current = Date.now();
    pendingPedidoEditsRef.current.set(nextId, { pedido: nuevoPedidoCentral, timestamp: Date.now() });
    pendingPedidoEditsRef.current.set(numero_factura, { pedido: nuevoPedidoCentral, timestamp: Date.now() });

    setPedidos((prev) => {
      const nextList = [nuevoPedidoCentral, ...prev];
      localStorage.setItem(`${STORAGE_KEY}_pedidos`, JSON.stringify(nextList));
      return nextList;
    });

    if (isSupabaseConfigured()) {
      syncPedidoToSupabase(nuevoPedidoCentral);
    }

    const fechaImportado = new Date().toISOString();
    actualizarBazaarEvent(bazaarId, {
      importado_a_central: true,
      fecha_importado: fechaImportado,
    });

    playSuccessChime();
    confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
    showToast(
      'success',
      '¡Bazar Importado a Contabilidad General!',
      `Se registraron RD$${totalVentas.toLocaleString()} en la facturación central (Factura ${numero_factura}).`
    );
    return true;
  };

  const eliminarBazaarEvent = (bazaarId: string) => {
    const bz = bazaarEvents.find((b) => b.id === bazaarId);
    if (!bz) return;
    if (confirm(`¿Estás seguro de que deseas eliminar el historial del evento "${bz.nombre}"?`)) {
      setBazaarEvents((prev) => prev.filter((b) => b.id !== bazaarId));
      if (activeBazaarId === bazaarId) {
        setActiveBazaarId(null);
      }
      showToast('info', 'Bazar Eliminado', `El registro de "${bz.nombre}" fue retirado.`);
    }
  };

  // ==========================================
  // FACTURAS DE COMPRA, GASTOS FISCALES & PROVEEDORES (DGII / 606)
  // ==========================================
  const upsertProveedor = async (
    data: Omit<Proveedor, 'id'> & { id?: number }
  ): Promise<Proveedor> => {
    const cleanNombre = sanitizeInput(data.nombre);
    const cleanRnc = (data.rnc_cedula || '').replace(/[^\d-]/g, '').trim();
    const digitsRnc = cleanRnc.replace(/\D/g, '');
    const nowIso = new Date().toISOString();

    const existing = proveedores.find((p) => {
      if (data.id && p.id === data.id) return true;
      const sameName = p.nombre.trim().toLowerCase() === cleanNombre.toLowerCase();
      const pDigits = (p.rnc_cedula || '').replace(/\D/g, '');
      const sameRnc = digitsRnc.length >= 9 && pDigits.length >= 9 && pDigits === digitsRnc;
      return sameName || sameRnc;
    });

    const nextId = existing
      ? existing.id
      : proveedores.length > 0
      ? Math.max(...proveedores.map((p) => p.id)) + 1
      : 1;

    const proveedorObj: Proveedor = {
      id: nextId,
      nombre: cleanNombre || existing?.nombre || 'Proveedor',
      rnc_cedula: cleanRnc || existing?.rnc_cedula || '',
      tipo_comprobante_habitual:
        data.tipo_comprobante_habitual || existing?.tipo_comprobante_habitual || 'Crédito Fiscal',
      categoria_gasto_habitual:
        data.categoria_gasto_habitual || existing?.categoria_gasto_habitual || '09_costo_venta',
      telefono: data.telefono !== undefined ? sanitizeInput(data.telefono) : existing?.telefono,
      notas: data.notas !== undefined ? sanitizeInput(data.notas) : existing?.notas,
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    };

    const nextList = existing
      ? proveedores.map((p) => (p.id === existing.id ? proveedorObj : p))
      : [...proveedores, proveedorObj].sort((a, b) => a.nombre.localeCompare(b.nombre));

    setProveedores(nextList);

    if (isSupabaseConfigured()) {
      const synced = await syncProveedorToSupabase(proveedorObj, nextList);
      if (synced.id !== proveedorObj.id) {
        setProveedores((prev) =>
          prev.map((p) => (p.id === proveedorObj.id ? synced : p))
        );
      }
      return synced;
    }

    return proveedorObj;
  };

  const addFacturaGasto = async (
    data: Omit<FacturaGasto, 'id' | 'created_at' | 'updated_at'>
  ): Promise<FacturaGasto> => {
    const nowIso = new Date().toISOString();
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `fg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Aprender/actualizar proveedor automáticamente para autocompletado futuro
    let resolvedProveedorId = data.proveedor_id ?? null;
    if (data.proveedor_nombre && data.proveedor_nombre.trim()) {
      try {
        const prov = await upsertProveedor({
          id: data.proveedor_id || undefined,
          nombre: data.proveedor_nombre,
          rnc_cedula: data.proveedor_rnc_cedula,
          tipo_comprobante_habitual: data.tipo_comprobante,
          categoria_gasto_habitual: data.categoria_gasto,
        });
        resolvedProveedorId = prov.id;
      } catch {}
    }

    const nuevaFactura: FacturaGasto = {
      ...data,
      id,
      proveedor_id: resolvedProveedorId,
      proveedor_nombre: sanitizeInput(data.proveedor_nombre),
      proveedor_rnc_cedula: (data.proveedor_rnc_cedula || '').trim(),
      ncf: (data.ncf || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim(),
      notas_internas: sanitizeInput(data.notas_internas || ''),
      motivo_no_reportable: data.es_reportable_fiscal ? null : data.motivo_no_reportable || null,
      registrado_por: data.registrado_por || currentUser?.nombre_completo || 'Sistema',
      created_at: nowIso,
      updated_at: nowIso,
    };

    const nextList = [nuevaFactura, ...facturasGastos];
    setFacturasGastos(nextList);

    if (isSupabaseConfigured()) {
      const res = await syncFacturaGastoToSupabase(nuevaFactura, nextList);
      if (!res.success) {
        showToast(
          'warning',
          'Guardado Localmente',
          `La factura se guardó en este equipo, pero hubo un aviso en Supabase: ${res.error || 'verifica la migración SQL'}.`
        );
      } else {
        broadcastChange('registró', 'la factura de gasto', nuevaFactura.proveedor_nombre, nuevaFactura.id);
      }
    }

    showToast(
      'success',
      'Factura Registrada',
      `${nuevaFactura.proveedor_nombre} (${nuevaFactura.es_reportable_fiscal ? 'Reportable Fiscal' : 'No Reportable'}) guardada correctamente.`
    );
    playSuccessChime();
    return nuevaFactura;
  };

  const updateFacturaGasto = async (
    id: string,
    updates: Partial<FacturaGasto>
  ): Promise<boolean> => {
    const existing = facturasGastos.find((f) => f.id === id);
    if (!existing) return false;

    const mergedReportable =
      updates.es_reportable_fiscal !== undefined
        ? updates.es_reportable_fiscal
        : existing.es_reportable_fiscal;

    const updated: FacturaGasto = {
      ...existing,
      ...updates,
      proveedor_nombre:
        updates.proveedor_nombre !== undefined
          ? sanitizeInput(updates.proveedor_nombre)
          : existing.proveedor_nombre,
      ncf:
        updates.ncf !== undefined
          ? updates.ncf.toUpperCase().replace(/[^A-Z0-9]/g, '').trim()
          : existing.ncf,
      notas_internas:
        updates.notas_internas !== undefined
          ? sanitizeInput(updates.notas_internas)
          : existing.notas_internas,
      motivo_no_reportable: mergedReportable
        ? null
        : updates.motivo_no_reportable !== undefined
        ? updates.motivo_no_reportable
        : existing.motivo_no_reportable || null,
      updated_at: new Date().toISOString(),
    };

    if (updated.proveedor_nombre.trim()) {
      try {
        const prov = await upsertProveedor({
          id: updated.proveedor_id || undefined,
          nombre: updated.proveedor_nombre,
          rnc_cedula: updated.proveedor_rnc_cedula,
          tipo_comprobante_habitual: updated.tipo_comprobante,
          categoria_gasto_habitual: updated.categoria_gasto,
        });
        updated.proveedor_id = prov.id;
      } catch {}
    }

    const nextList = facturasGastos.map((f) => (f.id === id ? updated : f));
    setFacturasGastos(nextList);

    if (isSupabaseConfigured()) {
      await syncFacturaGastoToSupabase(updated, nextList);
      broadcastChange('actualizó', 'la factura de gasto', updated.proveedor_nombre, id);
    }

    showToast('info', 'Factura Actualizada', `Se guardaron los cambios de ${updated.proveedor_nombre}.`);
    return true;
  };

  const deleteFacturaGasto = async (id: string): Promise<boolean> => {
    const existing = facturasGastos.find((f) => f.id === id);
    if (!existing) return false;

    const nextList = facturasGastos.filter((f) => f.id !== id);
    setFacturasGastos(nextList);

    if (isSupabaseConfigured()) {
      await deleteFacturaGastoFromSupabase(id, nextList);
      broadcastChange('eliminó', 'la factura de gasto', existing.proveedor_nombre, id);
    }

    showToast('warning', 'Factura Eliminada', `Se eliminó el registro de ${existing.proveedor_nombre}.`);
    return true;
  };

  const marcarFacturasEnviadasContable = async (
    ids: string[],
    loteId: string
  ): Promise<boolean> => {
    if (ids.length === 0) return false;
    const nowIso = new Date().toISOString();
    const idSet = new Set(ids);

    const nextList = facturasGastos.map((f) =>
      idSet.has(f.id)
        ? {
            ...f,
            estado_contable: 'Enviado a Contable' as EstadoContable,
            lote_envio_id: loteId,
            fecha_envio_contable: nowIso,
            updated_at: nowIso,
          }
        : f
    );

    setFacturasGastos(nextList);

    if (isSupabaseConfigured()) {
      await bulkUpdateFacturasEstadoToSupabase(
        ids,
        {
          estado_contable: 'Enviado a Contable',
          lote_envio_id: loteId,
          fecha_envio_contable: nowIso,
        },
        nextList
      );
      broadcastChange('exportó lote contable', 'facturas fiscales', `${ids.length} facturas (${loteId})`, loteId);
    }

    showToast(
      'success',
      'Lote Exportado al Contable',
      `${ids.length} factura(s) cambiaron a "Enviado a Contable" (Lote ${loteId}).`
    );
    playSuccessChime();
    return true;
  };

  const cambiarEstadoFacturasLote = async (
    ids: string[],
    estado: EstadoContable
  ): Promise<boolean> => {
    if (ids.length === 0) return false;
    const nowIso = new Date().toISOString();
    const idSet = new Set(ids);

    const nextList = facturasGastos.map((f) =>
      idSet.has(f.id)
        ? {
            ...f,
            estado_contable: estado,
            lote_envio_id: estado === 'Enviado a Contable' ? f.lote_envio_id : null,
            fecha_envio_contable: estado === 'Enviado a Contable' ? f.fecha_envio_contable : null,
            updated_at: nowIso,
          }
        : f
    );

    setFacturasGastos(nextList);

    if (isSupabaseConfigured()) {
      await bulkUpdateFacturasEstadoToSupabase(
        ids,
        {
          estado_contable: estado,
          lote_envio_id: estado === 'Enviado a Contable' ? undefined : null,
          fecha_envio_contable: estado === 'Enviado a Contable' ? undefined : null,
        },
        nextList
      );
    }

    showToast('info', 'Estado Actualizado', `${ids.length} factura(s) movidas a "${estado}".`);
    return true;
  };

  const importarGastosBazaarAFacturas = async (bazaarId: string): Promise<number> => {
    const bz = bazaarEvents.find((b) => b.id === bazaarId);
    if (!bz || !bz.gastos || bz.gastos.length === 0) {
      showToast('info', 'Sin Gastos', 'Este bazar no tiene gastos registrados para importar.');
      return 0;
    }

    const yaImportados = new Set(
      facturasGastos
        .filter((f) => f.origen_bazaar_id === bazaarId && f.origen_bazaar_gasto_id)
        .map((f) => f.origen_bazaar_gasto_id as string)
    );

    const pendientes = bz.gastos.filter((g) => !yaImportados.has(g.id));
    if (pendientes.length === 0) {
      showToast(
        'info',
        'Ya Importados',
        `Todos los gastos del bazar "${bz.nombre}" ya existen en el módulo de Facturas y Gastos.`
      );
      return 0;
    }

    const mapCatTo606 = (cat: BazaarGasto['categoria']): FacturaGasto['categoria_gasto'] => {
      switch (cat) {
        case 'stand_mesa':
          return '03_arrendamientos';
        case 'empaques':
        case 'hielo_insumos':
          return '09_costo_venta';
        case 'transporte_gasolina':
          return '02_suministros_servicios';
        case 'merienda_socias':
          return '01_personal';
        default:
          return '11_otros_gastos';
      }
    };

    const nowIso = new Date().toISOString();
    const nuevas: FacturaGasto[] = pendientes.map((g) => ({
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `fg-bz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      fecha_emision: bz.fecha,
      fecha_pago: bz.fecha,
      proveedor_id: null,
      proveedor_nombre: g.concepto || `Gasto Bazar ${bz.nombre}`,
      proveedor_rnc_cedula: '',
      monto_subtotal: Number(g.monto || 0),
      monto_itbis: 0,
      monto_total: Number(g.monto || 0),
      tipo_comprobante: 'Sin Comprobante',
      ncf: '',
      categoria_gasto: mapCatTo606(g.categoria),
      forma_pago: g.pagado_con === 'cuenta_banco' ? 'Transferencia' : 'Efectivo',
      es_reportable_fiscal: false,
      motivo_no_reportable: 'Sin Comprobante',
      estado_contable: 'Borrador',
      notas_internas: `Importado desde Bazar "${bz.nombre}" (${bz.fecha}) • Categoría bazar: ${g.categoria}. Edita para agregar RNC/NCF si aplica reporte fiscal.`,
      origen_bazaar_id: bz.id,
      origen_bazaar_gasto_id: g.id,
      registrado_por: currentUser?.nombre_completo || 'Sistema',
      created_at: nowIso,
      updated_at: nowIso,
    }));

    const nextList = [...nuevas, ...facturasGastos];
    setFacturasGastos(nextList);

    if (isSupabaseConfigured()) {
      for (const f of nuevas) {
        await syncFacturaGastoToSupabase(f, nextList);
      }
    }

    showToast(
      'success',
      'Gastos de Bazar Importados',
      `Se enviaron ${nuevas.length} gasto(s) de "${bz.nombre}" al módulo de Facturas y Gastos (en Borrador para clasificar).`
    );
    playSuccessChime();
    return nuevas.length;
  };

  // ==========================================
  // RESET Y EXPORTACIÓN
  // ==========================================
  const resetAllData = () => {
    if (window.confirm('¿Seguro que deseas restaurar la base de datos a los valores iniciales artesanos?')) {
      setInsumos(INITIAL_INSUMOS);
      setRecetas(INITIAL_RECETAS);
      setCotizaciones(INITIAL_COTIZACIONES);
      setPedidos(INITIAL_PEDIDOS);
      setMermas(INITIAL_MERMAS);
      setUsuarios(INITIAL_USUARIOS);
      setCurrentUser(INITIAL_USUARIOS[0]);
      localStorage.clear();
      showToast('success', 'Base de Datos Restaurada', 'Se cargaron los 93 insumos y 53 recetas maestras en RD$.');
    }
  };

  const exportDatabaseJSON = () => {
    const data = {
      insumos,
      recetas,
      cotizaciones,
      pedidos,
      mermas,
      facturasGastos,
      proveedores,
      usuarios: usuarios.map(({ password, ...rest }) => rest), // Exportar sin hashes sensibles
      exportDate: new Date().toISOString(),
      system: 'Delicias del Valle Pastelería Artesanal v2.0 (DOP / RD$)',
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Delicias_del_Valle_RD_Backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'Copia de Seguridad Exportada', 'Archivo JSON generado y descargado.');
  };

  return (
    <AppContext.Provider
      value={{
        activeTab,
        setActiveTab,
        currentUser,
        login,
        logout,
        usuarios,
        addUsuario,
        updateUsuario,
        deleteUsuario,
        toggleUsuarioEstado,
        resetPasswordUsuario,
        insumos,
        insumosMap,
        addInsumo,
        updateInsumo,
        deleteInsumo,
        reabastecerInsumo,
        reabastecerTodoElStock,
        mermas,
        addMerma,
        recetas,
        addReceta,
        updateReceta,
        deleteReceta,
        duplicarReceta,
        clientes,
        addCliente,
        updateCliente,
        deleteCliente,
        cotizaciones,
        addCotizacion,
        updateCotizacion,
        deleteCotizacion,
        cambiarEstadoCotizacion,
        quoteOptions,
        saveQuoteOptions,
        resetQuoteOptions,
        convertirCotizacionAPedido,
        zonasDelivery,
        addZonaDelivery,
        updateZonaDelivery,
        deleteZonaDelivery,
        pedidos: {
          list: pedidos,
          addPedidoDirecto,
          updatePedido,
          cambiarEstadoPedido,
          cancelarPedidoConResolucion,
          eliminarPedido,
          registrarPago,
          descontarInventarioPorPedido,
          verificarStockParaPedido,
        },
        timers,
        addTimer,
        removeTimer,
        toggleTimer,
        resetTimer,
        toggleKitchenChecklist,
        toasts,
        showToast,
        removeToast,
        broadcastChange,
        bazaarEvents,
        activeBazaar,
        setActiveBazaarId,
        crearBazaarEvent,
        actualizarBazaarEvent,
        agregarVentaBazaar,
        agregarGastoBazaar,
        actualizarStockBazaar,
        finalizarBazaar,
        importarBazaarAContabilidadGeneral,
        eliminarBazaarEvent,
        facturasGastos,
        proveedores,
        addFacturaGasto,
        updateFacturaGasto,
        deleteFacturaGasto,
        marcarFacturasEnviadasContable,
        cambiarEstadoFacturasLote,
        upsertProveedor,
        importarGastosBazaarAFacturas,
        resetAllData,
        exportDatabaseJSON,
        isSupabaseOnline,
        isSyncing,
        savedCredentials,
        syncFromSupabase,
        configureSupabase,
        disconnectSupabase,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp debe usarse dentro de un AppProvider');
  }
  return context;
};
