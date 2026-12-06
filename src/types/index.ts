// Tipos de datos para el sistema gastronómico "Delicias del Valle"

export type UnidadBase = 'g' | 'ml' | 'ud';

export interface Insumo {
  id: number;
  nombre: string;
  categoria: string;
  unidad_compra: string;
  precio_compra: number;
  presentacion_empaque: number; // en unidad_base
  unidad_base: UnidadBase;
  factor_conversion: number; // igual a presentacion_empaque
  costo_unitario_base: number; // precio_compra / presentacion_empaque
  stock_actual: number; // en unidad_base
  stock_minimo: number; // en unidad_base
  activo: boolean;
  tipo_costo?: 'fijo' | 'variable'; // Fijo (materia prima base) o Variable (empaque, decoración, etc.)
}

export type MermaMotivo = 'caducidad' | 'quemado' | 'derrame' | 'error_pesado' | 'calidad' | 'cancelacion_cliente' | 'otro';

export interface Merma {
  id: number;
  insumo_id: number;
  insumo_nombre: string;
  cantidad: number; // en unidad_base
  unidad_base: UnidadBase;
  motivo: MermaMotivo;
  costo_perdido: number;
  fecha: string;
  notas: string;
}

export type TipoIngrediente = 'fijo' | 'variable';

export interface RecetaIngrediente {
  id?: number;
  receta_id?: number;
  insumo_id: number;
  insumo_nombre?: string;
  cantidad: number; // cantidad en unidad_base para el rendimiento base
  tipo: TipoIngrediente; // 'fijo' (base/masa) o 'variable' (relleno, cobertura, decoración, empaque específico)
  unidad_base?: UnidadBase;
  precio_compra?: number;
  presentacion_empaque?: number;
  costo_unitario_base?: number;
  costo_calculado?: number; // (cantidad * precio_compra) / presentacion_empaque
}

export type CategoriaReceta = 
  | 'Tortas'
  | 'Brownies'
  | 'Cupcakes'
  | 'Galletas'
  | 'Alfajores'
  | 'Panes y Salados'
  | 'Postres'
  | 'Tres Leches'
  | 'Tortas y Pasteles'
  | 'Cupcakes y Muffins'
  | 'Galletas y Alfajores'
  | 'Brownies y Blondies'
  | 'Tres Leches y Postres Fríos'
  | 'Panes y Masas Saladas'
  | 'Cheesecakes y Tartas'
  | 'Rellenos y Coberturas'
  | string;

export type FormatoPresentacion = 'libra' | 'porcion' | 'mini';

export interface Receta {
  id: number;
  nombre: string;
  categoria: CategoriaReceta;
  descripcion?: string;
  rendimiento_base: number; // por ejemplo 1
  rendimiento_unidad: string; // ej: "1 LB (16-20 porciones)", "12 unidades", "1 molde 24cm"
  tiempo_preparacion_min: number;
  tiempo_horneado_min: number;
  temperatura_horno_c?: number;
  // Porcentajes de recargo sobre Materia Prima Directa (MPD)
  materiales_indirectos_pct: number; // default 10%
  costos_operativos_pct: number; // default 15% (energía, gas, agua)
  reposicion_equipos_pct: number; // default 10%
  mano_obra_pct: number; // default 30%
  margen_beneficio_pct: number; // default 50% (margen comercial sobre venta)
  formatos_permitidos?: FormatoPresentacion[]; // Divisiones de presentación habilitadas: libra, porcion, mini
  ingredientes: RecetaIngrediente[];
  instrucciones?: string[];
  activa: boolean;
  nombre_base?: string;
  es_variante_de?: number;
  orden_variante?: number;
  created_at?: string;
  updated_at?: string;
}

// Estructura calculada en tiempo real
export interface RecetaCostosCalculados {
  costo_ingredientes_fijos: number;
  costo_ingredientes_variables: number; // Suma total de todos los variables
  costo_variables_aplicados?: number; // Suma de solo los variables seleccionados/activos
  costo_variables_excluidos?: number; // Suma de los variables desmarcados
  costo_directo_materia_prima: number;
  costo_merma: number; // 3% de merma técnica de producción
  costo_materiales_indirectos: number;
  costo_operativo: number;
  costo_reposicion_equipos: number;
  costo_mano_obra: number;
  costo_total_produccion: number; // CTP = MPD + Indirectos + Operativos + Reposición + Mano Obra
  precio_sugerido_markup: number;
  precio_sugerido_markup_raw?: number;
  precio_sugerido_margen_venta: number;
  precio_sugerido_margen_venta_raw?: number;
  precio_sugerido_venta?: number;
  ganancia_estimada: number;
  ganancia_estimada_raw?: number;
  costo_elaboracion_tiempo?: number;
  tiempo_total_min?: number;
}

export type CategoriaExtra = 'empaque' | 'topper' | 'sticker' | 'tarjeta' | 'otro';

export type NivelDecoracion = 'basica' | 'intermedia' | 'avanzada' | 'personalizada';

export interface OpcionConfigurable {
  id: string;
  nombre: string;
  precio_adicional_base: number; // en RD$ (para tamaño estándar 1 LB / 1x o unidad)
  descripcion?: string;
}

export interface QuoteCustomOptions {
  masas: OpcionConfigurable[];
  rellenos: OpcionConfigurable[];
  decoraciones: OpcionConfigurable[];
  empaques: OpcionConfigurable[];
  extras: CotizacionExtra[];
}

export interface CotizacionExtra {
  id: string;
  nombre: string;
  precio: number;
  categoria?: CategoriaExtra;
  cantidad?: number;
}

export interface CotizacionItem {
  id: string;
  receta_id?: number;
  receta_nombre: string;
  tamano_porciones: string;
  masa_base: string;
  relleno: string;
  decoracion: string;
  empaque?: string;
  dedicatoria?: string;
  extras: CotizacionExtra[];
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  factor_receta: number; // escala respecto al rendimiento base (ej: 0.5, 1, 1.5, 2)
  variables_receta?: string[]; // Nombres descriptivos de variables de la receta seleccionadas
  variables_seleccionadas?: number[]; // IDs de insumos variables seleccionados de la receta
  tipo_precio_aplicado?: 'redondeado' | 'real' | 'personalizado';
  precio_real_base?: number;
  precio_redondeado_base?: number;
  costo_materia_prima?: number;
  costo_mano_obra?: number;
  costo_horno?: number;
  tiempo_activo_min?: number;
  nivel_decoracion?: NivelDecoracion | string;
  minutos_decoracion_extra?: number;
  requiere_horno?: boolean;
  costo_elaboracion?: number; // compatibilidad: costo_mano_obra + costo_horno
  costo_total_unitario?: number;
  tiempo_elaboracion_min?: number;
  es_extra?: boolean;
  categoria_extra?: CategoriaExtra;
  extra_id?: string;
}

export type EstadoCotizacion = 'pendiente' | 'enviada' | 'aprobada' | 'rechazada' | 'convertida';

export type TipoDespacho = 'retiro' | 'delivery';

export interface ZonaDelivery {
  id: number;
  nombre: string;
  tarifa: number;
  tiempo_estimado_min?: number;
  activo: boolean;
  created_at?: string;
}

export interface Cotizacion {
  id: number;
  codigo: string; // 'DV-001'
  descripcion?: string; // Concepto o descripción general del evento / pedido
  cliente_id?: number;
  cliente_nombre: string;
  cliente_telefono: string;
  cliente_email?: string;
  fecha_emision: string;
  fecha_evento?: string;
  validez_dias: number; // default 5
  items: CotizacionItem[];
  subtotal: number;
  descuento: number;
  costo_envio: number;
  total: number;
  notas?: string;
  estado: EstadoCotizacion;
  // Campos de Logística & Despacho
  tipo_despacho?: TipoDespacho;
  zona_delivery_id?: number | null;
  costo_delivery?: number;
  direccion_entrega?: string;
  punto_referencia?: string;
  repartidor_nombre?: string;
  repartidor_telefono?: string;
  direccion_confirmada?: boolean;
  maps_url?: string;
  // Campos de Pago
  metodo_pago?: MetodoPago;
  pago_delivery?: 'completo' | 'efectivo_aparte';
  cobro_delivery_al_recibir?: boolean;
  cobro_contra_entrega?: boolean;
  created_at: string;
}

export type TipoEntrega = 'recogida_local' | 'domicilio';
export type EstadoPedido = 'confirmado' | 'en_produccion' | 'listo' | 'entregado' | 'cancelado';
export type MetodoPago = 'transferencia' | 'efectivo' | 'tarjeta' | 'sinpe_zelle';
export type TipoPago = 'anticipo_50' | 'saldo_50' | 'pago_completo' | 'abono';
export type BancoRD = 'Banco Popular' | 'Banreservas' | 'BHD' | 'Efectivo' | 'Otro';

export interface PagoRegistro {
  id: string;
  pedido_id: number;
  fecha: string;
  monto: number;
  metodo: MetodoPago;
  banco?: BancoRD;
  referencia: string;
  numero_referencia?: string;
  comprobante_url?: string;
  estado_conciliacion?: 'pendiente' | 'confirmado';
  tipo_pago: TipoPago;
}

export interface PedidoItem {
  id: string;
  receta_id?: number;
  receta_nombre: string;
  tamano_porciones: string;
  masa_base: string;
  relleno: string;
  decoracion: string;
  empaque?: string;
  dedicatoria?: string;
  extras_texto?: string;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  factor_receta: number;
  costo_materia_prima?: number;
  costo_mano_obra?: number;
  costo_horno?: number;
  tiempo_activo_min?: number;
  nivel_decoracion?: NivelDecoracion | string;
  minutos_decoracion_extra?: number;
  requiere_horno?: boolean;
  costo_elaboracion?: number; // compatibilidad: costo_mano_obra + costo_horno
  costo_total_unitario?: number;
  tiempo_elaboracion_min?: number;
  es_extra?: boolean;
  categoria_extra?: CategoriaExtra;
  extra_id?: string;
  variables_receta?: string[];
  variables_seleccionadas?: number[];
}

export interface Pedido {
  id: number;
  cotizacion_id?: number;
  cliente_id?: number;
  numero_factura: string; // 'DVF-001'
  descripcion?: string; // Concepto o descripción general del pedido / evento
  cliente_nombre: string;
  cliente_telefono: string;
  cliente_email?: string;
  fecha_pedido: string;
  fecha_entrega: string;
  hora_entrega: string;
  tipo_entrega: TipoEntrega;
  direccion_entrega?: string;
  items: PedidoItem[];
  subtotal: number;
  costo_envio: number;
  total: number;
  anticipo_pagado: number;
  saldo_pendiente: number;
  pagos: PagoRegistro[];
  estado: EstadoPedido;
  inventario_descontado: boolean;
  notas_cocina?: string;
  checklist_completado?: { [key: string]: boolean };
  // Campos de Logística & Despacho
  tipo_despacho?: TipoDespacho;
  zona_delivery_id?: number | null;
  costo_delivery?: number;
  punto_referencia?: string;
  repartidor_nombre?: string;
  repartidor_telefono?: string;
  cobro_delivery_al_recibir?: boolean;
  maps_url?: string;
  fecha_entregado?: string;
  created_at: string;
}

export interface KitchenTimerState {
  id: string;
  title: string;
  initialSeconds: number;
  remainingSeconds: number;
  isRunning: boolean;
  isFinished: boolean;
  orderNumber?: string;
}

// ==========================================
// USUARIOS & AUTENTICACIÓN (RBAC)
// ==========================================
export type UserRole = 'admin' | 'coadmin' | 'pastelero' | 'cajero' | 'operador' | 'delivery';

export interface Usuario {
  id: number;
  username: string; // ej: "Steven9909"
  password?: string; // Campo estrictamente de escritura al crear/editar; NUNCA devuelto ni persistido en sesión
  nombre_completo: string;
  email: string;
  telefono?: string;
  rol: UserRole;
  activo: boolean;
  avatar_url?: string;
  ultimo_acceso?: string;
  created_at: string;
}

export type UsuarioSesion = Omit<Usuario, 'password'>;

export type ActiveTab =
  | 'dashboard'
  | 'inventory'
  | 'recipes'
  | 'quotes'
  | 'orders'
  | 'expenses'
  | 'clients'
  | 'catalog'
  | 'kitchen'
  | 'delivery'
  | 'bazaar'
  | 'users'
  | 'database';

// ==========================================
// VENTA DE BAZAR & EVENTOS POP-UP
// ==========================================
export interface BazaarVentaItem {
  id: string;
  producto_nombre: string;
  precio_unitario: number;
  cantidad: number;
  subtotal: number;
  receta_id?: number;
}

export type MetodoPagoBazaar = 'efectivo' | 'transferencia' | 'tarjeta';

export interface BazaarVenta {
  id: string;
  bazaar_id: string;
  folio: string;
  hora: string;
  items: BazaarVentaItem[];
  total: number;
  metodo_pago: MetodoPagoBazaar;
  dinero_recibido?: number;
  cambio_devuelto?: number;
  comprobante_url?: string;
  comprobante_nombre?: string;
  comprobante_mime?: string;
  cliente_nombre?: string;
  cliente_telefono?: string;
  notas?: string;
}

export type CategoriaGastoBazaar = 'stand_mesa' | 'transporte_gasolina' | 'hielo_insumos' | 'empaques' | 'merienda_socias' | 'otro';

export interface BazaarGasto {
  id: string;
  bazaar_id: string;
  concepto: string;
  monto: number;
  categoria: CategoriaGastoBazaar;
  hora: string;
  pagado_con: 'caja_efectivo' | 'cuenta_banco';
}

export interface BazaarCatalogoProducto {
  id: string;
  nombre: string;
  precio: number;
  icono: string;
  receta_id?: number;
}

export interface BazaarItemStock {
  id: string;
  producto_nombre: string;
  precio_unitario: number;
  cantidad_inicial: number;
  cantidad_vendida: number;
  cantidad_sobrante: number;
  cantidad_degustacion: number; // Muestras de prueba / sampling para clientes
  receta_id?: number;
}

export interface BazaarEvent {
  id: string;
  nombre: string;
  fecha: string; // Fecha de inicio del evento
  fecha_fin?: string; // Fecha final del evento (para bazares de varios días)
  ubicacion?: string;
  fondo_caja_inicial: number;
  estado: 'activo' | 'finalizado';
  gastos: BazaarGasto[];
  ventas: BazaarVenta[];
  inventario: BazaarItemStock[];
  catalogo_productos?: BazaarCatalogoProducto[];
  notas?: string;
  importado_a_central?: boolean;
  fecha_importado?: string;
  created_at: string;
  updated_at: string;
}

// ==========================================
// CLIENTES FRECUENTES (MINI CRM)
// ==========================================
export interface Cliente {
  id: number;
  nombre: string;
  telefono: string;
  email?: string;
  direccion?: string;
  punto_referencia?: string;
  maps_url?: string;
  zona_delivery_id?: number | null;
  alergias_preferencias?: string;
  fecha_cumpleanos?: string;
  cumpleanos_familiar?: string;
  total_pedidos?: number;
  total_pedidos_historico?: number;
  ultimo_pedido?: string;
  created_at?: string;
  updated_at?: string;
}

// ==========================================
// MODO COCINA PRO
// ==========================================
export type EstacionCocina = 'todas' | 'horneado' | 'decoracion';

// ==========================================
// CATÁLOGO VISUAL PÚBLICO & SOLICITUDES DE PEDIDO (SIN PRECIOS)
// ==========================================
export interface CatalogProductItem {
  id: string;
  receta_id?: number;
  nombre: string;
  categoria: string;
  descripcion: string;
  imagen_url?: string;
  galeria_urls?: string[];
  tamanos_disponibles: string[];
  masas_disponibles: string[];
  rellenos_disponibles: string[];
  decoraciones_disponibles: string[];
  permite_personalizacion: boolean;
  permite_dedicatoria: boolean;
  destacado?: boolean;
  activo: boolean;
  orden?: number;
  updated_at?: string;
}

export interface CatalogOrderItemSelection {
  id: string;
  catalog_item_id: string;
  receta_id?: number;
  producto_nombre: string;
  imagen_url?: string;
  cantidad: number;
  tamano_porciones: string;
  masa_base: string;
  relleno: string;
  decoracion: string;
  dedicatoria?: string;
  notas_personalizacion?: string;
}

export interface CatalogOrderRequest {
  id: string;
  folio: string;
  cliente_nombre: string;
  cliente_telefono: string;
  cliente_email?: string;
  fecha_entrega_deseada: string;
  hora_entrega_deseada?: string;
  tipo_despacho: 'retiro' | 'delivery';
  direccion_entrega?: string;
  punto_referencia?: string;
  maps_url?: string;
  notas_generales?: string;
  items: CatalogOrderItemSelection[];
  estado: 'pendiente' | 'cotizado' | 'confirmado' | 'descartado';
  cotizacion_id?: number;
  created_at: string;
}


// ==========================================
// FACTURAS DE COMPRA, GASTOS & CLASIFICACIÓN FISCAL (DGII / 606)
// ==========================================
export type TipoComprobanteFiscal =
  | 'Crédito Fiscal'
  | 'Gasto Informal'
  | 'Gastos Menores'
  | 'Regímenes Especiales'
  | 'Gubernamental'
  | 'Nota de Crédito'
  | 'Factura de Consumo'
  | 'Sin Comprobante';

export type MotivoNoReportable =
  | 'Sin Comprobante'
  | 'Gasto Personal'
  | 'No Deducible'
  | 'Otro';

export type EstadoContable =
  | 'Borrador'
  | 'Listo para Contable'
  | 'Enviado a Contable';

export type FormaPagoFiscal =
  | 'Efectivo'
  | 'Transferencia'
  | 'Tarjeta'
  | 'Cheque'
  | 'Crédito';

export type CategoriaGasto606 =
  | '09_costo_venta'
  | '02_suministros_servicios'
  | '03_arrendamientos'
  | '04_activos_fijos'
  | '05_representacion'
  | '01_personal'
  | '06_otras_deducciones'
  | '11_otros_gastos';

export interface Proveedor {
  id: number;
  nombre: string;
  rnc_cedula?: string;
  tipo_comprobante_habitual?: TipoComprobanteFiscal;
  categoria_gasto_habitual?: CategoriaGasto606;
  telefono?: string;
  notas?: string;
  created_at?: string;
  updated_at?: string;
}

export interface FacturaGasto {
  id: string;
  fecha_emision: string; // YYYY-MM-DD
  fecha_pago?: string; // YYYY-MM-DD
  proveedor_id?: number | null;
  proveedor_nombre: string;
  proveedor_rnc_cedula?: string;
  monto_subtotal: number;
  monto_itbis: number;
  monto_total: number;
  tipo_comprobante: TipoComprobanteFiscal;
  ncf?: string;
  categoria_gasto: CategoriaGasto606;
  forma_pago: FormaPagoFiscal;
  es_reportable_fiscal: boolean;
  motivo_no_reportable?: MotivoNoReportable | null;
  estado_contable: EstadoContable;
  comprobante_url?: string;
  comprobante_nombre?: string;
  comprobante_mime?: string;
  notas_internas?: string;
  lote_envio_id?: string | null;
  fecha_envio_contable?: string | null;
  origen_bazaar_id?: string | null;
  origen_bazaar_gasto_id?: string | null;
  registrado_por?: string;
  created_at: string;
  updated_at: string;
}
