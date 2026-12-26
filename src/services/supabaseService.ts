import { getSupabaseClient } from '../utils/supabaseClient';
import { Insumo, Merma, Receta, Cotizacion, Pedido, Usuario, Cliente, FormatoPresentacion, ZonaDelivery, QuoteCustomOptions, BazaarEvent, CatalogProductItem, CatalogOrderRequest, FacturaGasto, Proveedor } from '../types';
import { normalizeCodigoCotizacion, normalizeNumeroFactura, normalizeDocumentRefsInText } from '../utils/formatters';
import { blobToDataUrl, compressReceiptImage } from '../utils/fiscalHelper';
import {
  WorkshopLocation,
  DELICIAS_WORKSHOP_COORDS,
  getSavedWorkshopCoords,
  cacheWorkshopCoords,
} from '../utils/routeOptimizer';
import {
  DeliveryPricingConfig,
  DEFAULT_DELIVERY_PRICING_CONFIG,
  getSavedDeliveryPricingConfig,
  cacheDeliveryPricingConfig,
} from '../utils/deliveryHelper';

export interface SyncResult {
  success: boolean;
  message: string;
  counts?: {
    insumos: number;
    recetas: number;
    cotizaciones: number;
    pedidos: number;
    mermas: number;
  };
}

/**
 * Prueba la conexión con el servidor Supabase
 */
export async function testSupabaseConnection(): Promise<{ connected: boolean; message: string; insumosCount?: number }> {
  const client = getSupabaseClient();
  if (!client) {
    return { connected: false, message: 'Credenciales de Supabase no configuradas.' };
  }

  try {
    const { data, count, error } = await client
      .from('insumos')
      .select('*', { count: 'exact', head: false })
      .limit(5);

    if (error) {
      return { connected: false, message: `Error de Supabase: ${error.message}` };
    }

    return {
      connected: true,
      message: `Conexión exitosa. Se encontraron ${count ?? data?.length ?? 0} insumos en la base de datos.`,
      insumosCount: count ?? data?.length ?? 0,
    };
  } catch (err: any) {
    return { connected: false, message: `Error de conexión: ${err.message || err}` };
  }
}

/**
 * Infiere la clasificación por defecto de un insumo:
 * - Empaques, cajas, fundas, stickers, domos, cintas -> 'variable'
 * - Materias primas base (harina, huevos, mantequilla, leche, etc.) -> 'fijo'
 */
export function inferDefaultTipoCosto(insumo: { nombre?: string; categoria?: string }): 'fijo' | 'variable' {
  const cat = (insumo.categoria || '').toLowerCase();
  const nom = (insumo.nombre || '').toLowerCase();
  if (
    cat.includes('empaque') ||
    cat.includes('desechable') ||
    nom.includes('caja') ||
    nom.includes('bolsa') ||
    nom.includes('funda') ||
    nom.includes('sticker') ||
    nom.includes('etiqueta') ||
    nom.includes('domo') ||
    nom.includes('topper') ||
    nom.includes('lazo') ||
    nom.includes('cinta') ||
    nom.includes('capacillo') ||
    nom.includes('blonda') ||
    nom.includes('envase') ||
    nom.includes('vasito') ||
    nom.includes('cucharita') ||
    nom.includes('plato') ||
    nom.includes('papel')
  ) {
    return 'variable';
  }
  return 'fijo';
}

/**
 * Descarga todo el dataset desde Supabase a la aplicación web
 */
export async function fetchAllFromSupabase(): Promise<{
  success: boolean;
  error?: string;
  data?: {
    insumos: Insumo[];
    recetas: Receta[];
    cotizaciones: Cotizacion[];
    pedidos: Pedido[];
    mermas: Merma[];
    usuarios?: Usuario[];
    zonasDelivery?: ZonaDelivery[];
    bazaarEvents?: BazaarEvent[];
  };
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, error: 'Supabase no está configurado.' };
  }

  try {
    // 1. Fetch Insumos
    const { data: insumosDb, error: insumosErr } = await client
      .from('insumos')
      .select('*')
      .order('id', { ascending: true });

    if (insumosErr) throw new Error(`Error cargando insumos: ${insumosErr.message}`);

    // 2. Fetch Recetas con sus ingredientes
    const { data: recetasDb, error: recetasErr } = await client
      .from('recetas')
      .select('*, receta_ingredientes(*)')
      .order('id', { ascending: true });

    if (recetasErr) throw new Error(`Error cargando recetas: ${recetasErr.message}`);

    // 3. Fetch Cotizaciones con sus items
    const { data: cotizacionesDb, error: cotErr } = await client
      .from('cotizaciones')
      .select('*, cotizacion_items(*)')
      .order('id', { ascending: true });

    if (cotErr) throw new Error(`Error cargando cotizaciones: ${cotErr.message}`);

    // 4. Fetch Pedidos con items y pagos
    const { data: pedidosDb, error: pedErr } = await client
      .from('pedidos')
      .select('*, pedido_items(*), pagos(*)')
      .order('id', { ascending: true });

    if (pedErr) throw new Error(`Error cargando pedidos: ${pedErr.message}`);

    // 5. Fetch Mermas
    const { data: mermasDb, error: mermasErr } = await client
      .from('mermas')
      .select('*')
      .order('id', { ascending: true });

    if (mermasErr) throw new Error(`Error cargando mermas: ${mermasErr.message}`);

    // 6. Fetch Zonas de Delivery
    let zonasDelivery: ZonaDelivery[] = [];
    try {
      const { data: zonasDb } = await client
        .from('zonas_delivery')
        .select('*')
        .order('id', { ascending: true });

      if (zonasDb && Array.isArray(zonasDb)) {
        zonasDelivery = zonasDb.map((z: any) => ({
          id: Number(z.id),
          nombre: z.nombre,
          tarifa: Number(z.tarifa || 0),
          tiempo_estimado_min: z.tiempo_estimado_min ? Number(z.tiempo_estimado_min) : undefined,
          activo: z.activo ?? true,
          created_at: z.created_at,
        }));
      }
    } catch (e) {
      console.warn('Tabla zonas_delivery no disponible en Supabase:', e);
    }

    // 7. Cargar configuraciones adicionales (tipo_costo de insumos, eventos de bazar, ubicaciones GPS)
    let tipoCostoMap: Record<string, 'fijo' | 'variable'> = {};
    let bazaarEventsRemote: BazaarEvent[] = [];
    let ubicacionesMeta: {
      clientes: Record<string, any>;
      pedidos: Record<string, any>;
      cotizaciones: Record<string, any>;
    } = { clientes: {}, pedidos: {}, cotizaciones: {} };
    try {
      const localTc = localStorage.getItem('delicias_insumos_tipo_costo');
      if (localTc) {
        try { tipoCostoMap = { ...JSON.parse(localTc) }; } catch {}
      }
      const localUbi = localStorage.getItem('delicias_ubicaciones_gps_meta');
      if (localUbi) {
        try {
          const parsedUbi = JSON.parse(localUbi);
          if (parsedUbi && typeof parsedUbi === 'object') {
            ubicacionesMeta = {
              clientes: { ...(parsedUbi.clientes || {}) },
              pedidos: { ...(parsedUbi.pedidos || {}) },
              cotizaciones: { ...(parsedUbi.cotizaciones || {}) },
            };
          }
        } catch {}
      }
      const { data: configDb } = await client.from('configuracion').select('clave, valor');
      if (configDb && Array.isArray(configDb)) {
        const tcConfig = configDb.find((c: any) => c.clave === 'insumos_tipo_costo');
        if (tcConfig && tcConfig.valor && typeof tcConfig.valor === 'object') {
          tipoCostoMap = { ...tipoCostoMap, ...tcConfig.valor };
        }
        const bzConfig = configDb.find((c: any) => c.clave === 'bazaar_events');
        if (bzConfig && Array.isArray(bzConfig.valor)) {
          bazaarEventsRemote = bzConfig.valor;
        }
        const ubiConfig = configDb.find((c: any) => c.clave === 'ubicaciones_gps_meta');
        if (ubiConfig && ubiConfig.valor && typeof ubiConfig.valor === 'object') {
          ubicacionesMeta = {
            clientes: { ...ubicacionesMeta.clientes, ...(ubiConfig.valor.clientes || {}) },
            pedidos: { ...ubicacionesMeta.pedidos, ...(ubiConfig.valor.pedidos || {}) },
            cotizaciones: { ...ubicacionesMeta.cotizaciones, ...(ubiConfig.valor.cotizaciones || {}) },
          };
          try {
            localStorage.setItem('delicias_ubicaciones_gps_meta', JSON.stringify(ubicacionesMeta));
          } catch {}
        }
      }
    } catch (e) {
      console.warn('Error leyendo configuraciones de Supabase:', e);
    }

    // Transformar a tipos de la aplicación
    const insumos: Insumo[] = (insumosDb || []).map((i: any) => {
      const explicit = i.tipo_costo || tipoCostoMap[String(i.id)] || tipoCostoMap[Number(i.id)];
      const resolvedTipo = (explicit || inferDefaultTipoCosto(i)) as 'fijo' | 'variable';
      return {
        id: Number(i.id),
        nombre: i.nombre,
        categoria: i.categoria,
        unidad_compra: i.unidad_compra,
        precio_compra: Number(i.precio_compra),
        presentacion_empaque: Number(i.presentacion_empaque),
        unidad_base: i.unidad_base,
        factor_conversion: Number(i.factor_conversion),
        costo_unitario_base: Number(i.costo_unitario_base),
        stock_actual: Number(i.stock_actual),
        stock_minimo: Number(i.stock_minimo),
        activo: Boolean(i.activo),
        tipo_costo: resolvedTipo,
      };
    });

    const recetas: Receta[] = (recetasDb || []).map((r: any) => {
      let formatosPermitidos: FormatoPresentacion[] = ['libra', 'porcion', 'mini'];
      if (Array.isArray(r.formatos_permitidos) && r.formatos_permitidos.length > 0) {
        formatosPermitidos = r.formatos_permitidos;
      } else if (typeof r.descripcion === 'string' && r.descripcion.includes('<!--formatos:')) {
        try {
          const match = r.descripcion.match(/<!--formatos:(.*?)-->/);
          if (match && match[1]) {
            const parsed = JSON.parse(match[1]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              formatosPermitidos = parsed;
            }
          }
        } catch {}
      }

      const cleanDesc = typeof r.descripcion === 'string'
        ? r.descripcion.replace(/<!--formatos:.*?-->/g, '').trim()
        : '';

      return {
        id: Number(r.id),
        nombre: r.nombre,
        categoria: r.categoria,
        descripcion: cleanDesc,
        rendimiento_base: Number(r.rendimiento_base),
        rendimiento_unidad: r.rendimiento_unidad,
        tiempo_preparacion_min: Number(r.tiempo_preparacion_min),
        tiempo_horneado_min: Number(r.tiempo_horneado_min),
        temperatura_horno_c: Number(r.temperatura_horno_c) || 180,
        materiales_indirectos_pct: Number(r.materiales_indirectos_pct ?? 10),
        costos_operativos_pct: Number(r.costos_operativos_pct ?? 15),
        reposicion_equipos_pct: Number(r.reposicion_equipos_pct ?? 10),
        mano_obra_pct: Number(r.mano_obra_pct ?? 30),
        margen_beneficio_pct: Number(r.margen_beneficio_pct ?? 50),
        formatos_permitidos: formatosPermitidos,
        activa: Boolean(r.activa),
        nombre_base: r.nombre_base || undefined,
        es_variante_de: r.es_variante_de ? Number(r.es_variante_de) : undefined,
        orden_variante: r.orden_variante !== undefined ? Number(r.orden_variante) : undefined,
        created_at: r.created_at || r.updated_at || undefined,
        updated_at: r.updated_at || undefined,
        instrucciones: Array.isArray(r.instrucciones) ? r.instrucciones : [],
        ingredientes: (r.receta_ingredientes || []).map((ing: any) => ({
          insumo_id: Number(ing.insumo_id),
          cantidad: Number(ing.cantidad),
          tipo: ing.tipo,
        })),
      };
    });

    const cotizaciones: Cotizacion[] = (cotizacionesDb || []).map((c: any) => {
      let rawNotas = c.notas || '';
      let descripcion = c.descripcion;
      if (rawNotas) {
        const descMatch = rawNotas.match(/^\[DESCRIPCION:\s*(.+?)\](?:\n|\r\n)?/);
        if (descMatch) {
          descripcion = descMatch[1].trim();
          rawNotas = rawNotas.replace(/^\[DESCRIPCION:\s*(.+?)\](?:\n|\r\n)?/, '').trim();
        }
      }

      const normalizedCotCodigo = normalizeCodigoCotizacion(c.codigo, Number(c.id));
      return {
        id: Number(c.id),
        codigo: normalizedCotCodigo,
        descripcion: descripcion || undefined,
        cliente_nombre: c.cliente_nombre,
        cliente_telefono: c.cliente_telefono,
        fecha_emision: c.fecha_emision,
        fecha_evento: c.fecha_evento || undefined,
        validez_dias: Number(c.validez_dias),
        subtotal: Number(c.subtotal),
        descuento: Number(c.descuento || 0),
        costo_envio: Number(c.costo_envio || 0),
        total: Number(c.total),
        notas: rawNotas,
        estado: c.estado,
        tipo_despacho: (c.tipo_despacho as any) || (Number(c.costo_delivery || c.costo_envio || 0) > 0 ? 'delivery' : 'retiro'),
        zona_delivery_id: c.zona_delivery_id ? Number(c.zona_delivery_id) : undefined,
        costo_delivery: Number(c.costo_delivery ?? c.costo_envio ?? 0),
        direccion_entrega: c.direccion_entrega || ubicacionesMeta.cotizaciones[String(c.id)]?.direccion_entrega || ubicacionesMeta.cotizaciones[normalizedCotCodigo]?.direccion_entrega || ubicacionesMeta.cotizaciones[c.codigo]?.direccion_entrega || '',
        punto_referencia: c.punto_referencia || ubicacionesMeta.cotizaciones[String(c.id)]?.punto_referencia || ubicacionesMeta.cotizaciones[normalizedCotCodigo]?.punto_referencia || ubicacionesMeta.cotizaciones[c.codigo]?.punto_referencia || '',
        repartidor_nombre: c.repartidor_nombre || '',
        repartidor_telefono: c.repartidor_telefono || '',
        direccion_confirmada: Boolean(c.direccion_confirmada),
        maps_url: c.maps_url || ubicacionesMeta.cotizaciones[String(c.id)]?.maps_url || ubicacionesMeta.cotizaciones[normalizedCotCodigo]?.maps_url || ubicacionesMeta.cotizaciones[c.codigo]?.maps_url || undefined,
        metodo_pago: c.metodo_pago || 'transferencia',
        pago_delivery: c.pago_delivery || (c.cobro_delivery_al_recibir ? 'efectivo_aparte' : 'completo'),
        cobro_delivery_al_recibir: Boolean(c.cobro_delivery_al_recibir || c.pago_delivery === 'efectivo_aparte'),
        cobro_contra_entrega: Boolean(c.cobro_contra_entrega),
        created_at: c.created_at || new Date().toISOString(),
        items: (c.cotizacion_items || []).map((item: any) => {
        const isExtra = !item.receta_id && (
          Boolean(item.tamano_porciones?.toLowerCase().includes('extra')) ||
          (Array.isArray(item.extras) && item.extras.some((e: any) => e.id === 'es_extra'))
        );
        const extraMeta = Array.isArray(item.extras) ? item.extras.find((e: any) => e.id === 'es_extra') : null;
        const costoMeta = Array.isArray(item.extras) ? item.extras.find((e: any) => e.id === 'costo_meta') : null;
        return {
          id: `item-cot-${item.id}`,
          receta_id: item.receta_id ? Number(item.receta_id) : undefined,
          receta_nombre: item.receta_nombre,
          tamano_porciones: item.tamano_porciones,
          masa_base: item.masa_base,
          relleno: item.relleno,
          decoracion: item.decoracion,
          empaque: item.empaque || (
            Array.isArray(item.extras)
              ? item.extras.find((e: any) => e.id === 'empaque_meta')?.nombre
              : undefined
          ) || 'Ninguno / Estándar de la Receta',
          dedicatoria: item.dedicatoria || '',
          extras: Array.isArray(item.extras)
            ? item.extras.filter((e: any) => e.id !== 'variables_receta' && e.id !== 'variables_seleccionadas' && e.id !== 'es_extra' && e.id !== 'costo_meta' && e.id !== 'empaque_meta')
            : [],
          variables_receta: item.variables_receta || (
            Array.isArray(item.extras)
              ? item.extras.find((e: any) => e.id === 'variables_receta')?.nombre?.replace(/^Variables:\s*/, '').split(', ')
              : undefined
          ),
          variables_seleccionadas: Array.isArray(item.variables_seleccionadas)
            ? item.variables_seleccionadas
            : (() => {
                if (!Array.isArray(item.extras)) return undefined;
                const varObj = item.extras.find((e: any) => e.id === 'variables_receta');
                if (varObj && Array.isArray(varObj.ids)) return varObj.ids.map(Number);
                const varSelObj = item.extras.find((e: any) => e.id === 'variables_seleccionadas');
                if (varSelObj && Array.isArray(varSelObj.ids)) return varSelObj.ids.map(Number);
                return undefined;
              })(),
          cantidad: Number(item.cantidad),
          precio_unitario: Number(item.precio_unitario),
          subtotal: Number(item.subtotal),
          factor_receta: Number(item.factor_receta || 1),
          es_extra: isExtra,
          categoria_extra: extraMeta?.nombre as any || undefined,
          costo_materia_prima: item.costo_materia_prima ?? (costoMeta?.costo_materia_prima !== undefined ? Number(costoMeta.costo_materia_prima) : (costoMeta?.mp !== undefined ? Number(costoMeta.mp) : undefined)),
          costo_mano_obra: item.costo_mano_obra ?? (costoMeta?.costo_mano_obra !== undefined ? Number(costoMeta.costo_mano_obra) : (costoMeta?.mod !== undefined ? Number(costoMeta.mod) : (costoMeta?.costo_elaboracion !== undefined ? Number(costoMeta.costo_elaboracion) : undefined))),
          costo_horno: item.costo_horno ?? (costoMeta?.costo_horno !== undefined ? Number(costoMeta.costo_horno) : (costoMeta?.horno !== undefined ? Number(costoMeta.horno) : undefined)),
          tiempo_activo_min: item.tiempo_activo_min ?? (costoMeta?.tiempo_activo_min !== undefined ? Number(costoMeta.tiempo_activo_min) : (costoMeta?.tiempo !== undefined ? Number(costoMeta.tiempo) : undefined)),
          nivel_decoracion: item.nivel_decoracion ?? (costoMeta?.nivel_decoracion || costoMeta?.nivel_deco || undefined),
          requiere_horno: item.requiere_horno ?? (costoMeta?.requiere_horno !== undefined ? Boolean(costoMeta.requiere_horno) : undefined),
          costo_elaboracion: item.costo_elaboracion ?? (costoMeta?.costo_elaboracion !== undefined ? Number(costoMeta.costo_elaboracion) : (costoMeta?.elab !== undefined ? Number(costoMeta.elab) : undefined)),
          costo_total_unitario: item.costo_total_unitario ?? (costoMeta?.costo_total_unitario !== undefined ? Number(costoMeta.costo_total_unitario) : (costoMeta?.ctp !== undefined ? Number(costoMeta.ctp) : undefined)),
          tiempo_elaboracion_min: item.tiempo_elaboracion_min ?? (costoMeta?.tiempo_elaboracion_min !== undefined ? Number(costoMeta.tiempo_elaboracion_min) : (costoMeta?.tiempo !== undefined ? Number(costoMeta.tiempo) : undefined)),
        };
      }),
    };
  });

    const pedidos: Pedido[] = (pedidosDb || []).map((p: any) => {
      const normalizedFactura = normalizeNumeroFactura(p.numero_factura, Number(p.id));
      return {
      id: Number(p.id),
      cotizacion_id: p.cotizacion_id ? Number(p.cotizacion_id) : undefined,
      numero_factura: normalizedFactura,
      cliente_nombre: p.cliente_nombre,
      cliente_telefono: p.cliente_telefono,
      fecha_pedido: p.fecha_pedido,
      fecha_entrega: p.fecha_entrega,
      hora_entrega: p.hora_entrega || '14:00',
      tipo_entrega: p.tipo_entrega,
      direccion_entrega: p.direccion_entrega || '',
      subtotal: Number(p.subtotal),
      costo_envio: Number(p.costo_envio || 0),
      total: Number(p.total),
      anticipo_pagado: Number(p.anticipo_pagado || 0),
      saldo_pendiente: Number(p.saldo_pendiente || 0),
      estado: p.estado,
      checklist_completado: p.checklist_completado || {},
      inventario_descontado: Boolean(p.inventario_descontado),
      tipo_despacho: (p.tipo_despacho as any) || (p.tipo_entrega === 'domicilio' ? 'delivery' : 'retiro'),
      zona_delivery_id: p.zona_delivery_id ? Number(p.zona_delivery_id) : undefined,
      costo_delivery: Number(p.costo_delivery ?? p.costo_envio ?? 0),
      punto_referencia: p.punto_referencia || ubicacionesMeta.pedidos[String(p.id)]?.punto_referencia || ubicacionesMeta.pedidos[normalizedFactura]?.punto_referencia || ubicacionesMeta.pedidos[p.numero_factura]?.punto_referencia || '',
      repartidor_nombre: p.repartidor_nombre || '',
      repartidor_telefono: p.repartidor_telefono || '',
      cobro_delivery_al_recibir: Boolean(p.cobro_delivery_al_recibir),
      maps_url: p.maps_url || ubicacionesMeta.pedidos[String(p.id)]?.maps_url || ubicacionesMeta.pedidos[normalizedFactura]?.maps_url || ubicacionesMeta.pedidos[p.numero_factura]?.maps_url || undefined,
      created_at: p.created_at || new Date().toISOString(),
      items: (p.pedido_items || []).map((item: any) => {
        const isExtra = !item.receta_id && (
          Boolean(item.tamano_porciones?.toLowerCase().includes('extra')) ||
          Boolean(item.extras_texto?.toLowerCase().includes('extra'))
        );
        let extrasTexto = item.extras_texto || '';
        let costoMeta: any = null;
        const metaMatch = extrasTexto.match(/<!--costo_meta:(.*?)-->/);
        if (metaMatch) {
          try {
            costoMeta = JSON.parse(metaMatch[1]);
          } catch {}
          extrasTexto = extrasTexto.replace(/<!--costo_meta:.*?-->/g, '').trim();
        }
        return {
          id: `item-ped-${item.id}`,
          receta_id: item.receta_id ? Number(item.receta_id) : undefined,
          receta_nombre: item.receta_nombre,
          tamano_porciones: item.tamano_porciones,
          masa_base: item.masa_base,
          relleno: item.relleno,
          decoracion: item.decoracion,
          empaque: item.empaque || (
            costoMeta?.emp || (
              extrasTexto.includes('Empaque: ')
                ? extrasTexto.split('Empaque: ')[1]?.split('|')[0]?.split('<!--')[0]?.trim()
                : undefined
            )
          ) || 'Ninguno / Estándar de la Receta',
          dedicatoria: item.dedicatoria || '',
          extras_texto: extrasTexto,
          cantidad: Number(item.cantidad),
          precio_unitario: Number(item.precio_unitario),
          subtotal: Number(item.subtotal),
          factor_receta: Number(item.factor_receta || 1),
          es_extra: isExtra,
          costo_materia_prima: item.costo_materia_prima ?? (costoMeta?.mp !== undefined ? Number(costoMeta.mp) : undefined),
          costo_mano_obra: item.costo_mano_obra ?? (costoMeta?.mod !== undefined ? Number(costoMeta.mod) : (costoMeta?.elab !== undefined ? Number(costoMeta.elab) : undefined)),
          costo_horno: item.costo_horno ?? (costoMeta?.horno !== undefined ? Number(costoMeta.horno) : undefined),
          tiempo_activo_min: item.tiempo_activo_min ?? (costoMeta?.tiempo !== undefined ? Number(costoMeta.tiempo) : undefined),
          nivel_decoracion: item.nivel_decoracion ?? (costoMeta?.nivel_deco || undefined),
          requiere_horno: item.requiere_horno ?? (costoMeta?.horno !== undefined ? Number(costoMeta.horno) > 0 : undefined),
          costo_elaboracion: item.costo_elaboracion ?? (costoMeta?.elab !== undefined ? Number(costoMeta.elab) : undefined),
          costo_total_unitario: item.costo_total_unitario ?? (costoMeta?.ctp !== undefined ? Number(costoMeta.ctp) : undefined),
          tiempo_elaboracion_min: item.tiempo_elaboracion_min ?? (costoMeta?.tiempo !== undefined ? Number(costoMeta.tiempo) : undefined),
          variables_seleccionadas: item.variables_seleccionadas || (Array.isArray(costoMeta?.var_ids) ? costoMeta.var_ids.map(Number) : undefined),
          variables_receta: item.variables_receta || (Array.isArray(costoMeta?.vars) ? costoMeta.vars : undefined),
        };
      }),
      pagos: (p.pagos || []).map((pago: any) => ({
        id: `pago-${pago.id}`,
        pedido_id: Number(pago.pedido_id),
        monto: Number(pago.monto),
        metodo: pago.metodo,
        referencia: normalizeDocumentRefsInText(pago.referencia || ''),
        tipo_pago: pago.tipo_pago,
        fecha: pago.fecha,
      })),
    };
    });

    const mermas: Merma[] = (mermasDb || []).map((m: any) => ({
      id: Number(m.id),
      insumo_id: Number(m.insumo_id),
      insumo_nombre: m.insumo_nombre,
      cantidad: Number(m.cantidad),
      unidad_base: m.unidad_base,
      motivo: m.motivo,
      costo_perdido: Number(m.costo_perdido),
      fecha: m.fecha,
      notas: m.notas || '',
    }));

    // 6. Fetch Usuarios Seguros (sin columna password)
    let usuarios: Usuario[] = [];
    try {
      // Intentar primero con la vista segura usuarios_seguros
      let { data: usuariosDb, error: userErr } = await client
        .from('usuarios_seguros')
        .select('*')
        .order('id', { ascending: true });

      // Si aún no se ha creado la vista, fallback a usuarios excluyendo la columna password
      if (userErr) {
        const fallbackRes = await client
          .from('usuarios')
          .select('id, username, nombre_completo, email, telefono, rol, activo, avatar_url, ultimo_acceso, created_at')
          .order('id', { ascending: true });
        usuariosDb = fallbackRes.data;
        userErr = fallbackRes.error;
      }

      if (!userErr && usuariosDb) {
        usuarios = usuariosDb.map((u: any) => ({
          id: Number(u.id),
          username: u.username,
          nombre_completo: u.nombre_completo,
          email: u.email || '',
          telefono: u.telefono || '',
          rol: u.rol,
          activo: Boolean(u.activo),
          avatar_url: u.avatar_url || '',
          ultimo_acceso: u.ultimo_acceso || undefined,
          created_at: u.created_at || new Date().toISOString(),
        }));
      }
    } catch {
      // Continuar sin interrumpir la carga de otros datos
    }

    return {
      success: true,
      data: {
        insumos,
        recetas,
        cotizaciones,
        pedidos,
        mermas,
        usuarios,
        zonasDelivery,
        bazaarEvents: bazaarEventsRemote,
      },
    };
  } catch (err: any) {
    console.error('Error sincronizando con Supabase:', err);
    return { success: false, error: err.message || 'Error desconocido al conectar con Supabase' };
  }
}

/**
 * Sube o actualiza un insumo en Supabase
 */
export async function syncInsumoToSupabase(insumo: Insumo): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    // 1. Guardar mapeo tipo_costo en localStorage y en la tabla configuracion de Supabase
    if (insumo.tipo_costo) {
      try {
        let tcMap: Record<string, string> = {};
        const localTc = localStorage.getItem('delicias_insumos_tipo_costo');
        if (localTc) {
          try { tcMap = JSON.parse(localTc); } catch {}
        }
        tcMap[String(insumo.id)] = insumo.tipo_costo;
        localStorage.setItem('delicias_insumos_tipo_costo', JSON.stringify(tcMap));

        // Obtener configuración actual de Supabase y hacer merge
        const { data: currentConfig } = await client
          .from('configuracion')
          .select('valor')
          .eq('clave', 'insumos_tipo_costo')
          .maybeSingle();

        const remoteMap = currentConfig?.valor && typeof currentConfig.valor === 'object' ? currentConfig.valor : {};
        remoteMap[String(insumo.id)] = insumo.tipo_costo;

        await client.from('configuracion').upsert({
          clave: 'insumos_tipo_costo',
          valor: remoteMap,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'clave' });
      } catch (err) {
        console.warn('Advertencia al sincronizar tipo_costo en configuracion:', err);
      }
    }

    // 2. Intentar guardar en insumos con tipo_costo; si Postgres no tiene la columna, reintentar sin ella
    const payloadWithTipo: any = {
      id: insumo.id,
      nombre: insumo.nombre,
      categoria: insumo.categoria,
      unidad_compra: insumo.unidad_compra,
      precio_compra: insumo.precio_compra,
      presentacion_empaque: insumo.presentacion_empaque,
      unidad_base: insumo.unidad_base,
      factor_conversion: insumo.factor_conversion,
      costo_unitario_base: insumo.costo_unitario_base,
      stock_actual: insumo.stock_actual,
      stock_minimo: insumo.stock_minimo,
      activo: insumo.activo,
      tipo_costo: insumo.tipo_costo || inferDefaultTipoCosto(insumo),
      updated_at: new Date().toISOString(),
    };

    let { error } = await client.from('insumos').upsert(payloadWithTipo);
    if (error && (error.code === 'PGRST204' || error.message?.includes('tipo_costo'))) {
      const { tipo_costo: _, ...payloadWithoutTipo } = payloadWithTipo;
      const resFallback = await client.from('insumos').upsert(payloadWithoutTipo);
      error = resFallback.error;
    }

    return !error;
  } catch {
    return false;
  }
}

/**
 * Sube o actualiza una receta en Supabase con sus ingredientes
 */
export async function syncRecetaToSupabase(receta: Receta): Promise<{ success: boolean; data?: any; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Cliente de Supabase no configurado' };

  try {
    const formatos = receta.formatos_permitidos && receta.formatos_permitidos.length > 0
      ? receta.formatos_permitidos
      : ['libra', 'porcion', 'mini'];

    const cleanDesc = (receta.descripcion || '').replace(/<!--formatos:.*?-->/g, '').trim();

    const baseRow: any = {
      id: receta.id,
      nombre: receta.nombre,
      categoria: receta.categoria,
      descripcion: cleanDesc,
      rendimiento_base: receta.rendimiento_base,
      rendimiento_unidad: receta.rendimiento_unidad,
      tiempo_preparacion_min: receta.tiempo_preparacion_min,
      tiempo_horneado_min: receta.tiempo_horneado_min,
      temperatura_horno_c: receta.temperatura_horno_c,
      materiales_indirectos_pct: receta.materiales_indirectos_pct,
      costos_operativos_pct: receta.costos_operativos_pct,
      reposicion_equipos_pct: receta.reposicion_equipos_pct,
      mano_obra_pct: receta.mano_obra_pct,
      margen_beneficio_pct: receta.margen_beneficio_pct,
      activa: receta.activa,
      instrucciones: receta.instrucciones,
      updated_at: new Date().toISOString(),
    };

    // 1. Intentar upsert con la columna formatos_permitidos
    let { data: recDb, error: recErr } = await client.from('recetas').upsert({
      ...baseRow,
      formatos_permitidos: formatos,
    }).select().single();

    // 2. Si la columna aún no existe en Supabase (error PGRST204), fallback guardando metadata en descripcion
    if (recErr && (recErr.code === 'PGRST204' || recErr.message?.includes('formatos_permitidos'))) {
      console.warn('Columna formatos_permitidos no detectada en Supabase. Aplicando metadato de compatibilidad.');
      const descConMeta = `${cleanDesc}\n<!--formatos:${JSON.stringify(formatos)}-->`.trim();
      const retry = await client.from('recetas').upsert({
        ...baseRow,
        descripcion: descConMeta,
      }).select().single();
      recDb = retry.data;
      recErr = retry.error;
    }

    if (recErr) {
      console.error('Error al guardar receta en Supabase:', recErr);
      return { success: false, error: recErr.message };
    }

    // Eliminar ingredientes antiguos e insertar los actuales
    await client.from('receta_ingredientes').delete().eq('receta_id', recDb.id);

    if (receta.ingredientes.length > 0) {
      const ingRows = receta.ingredientes.map(ing => ({
        receta_id: recDb.id,
        insumo_id: ing.insumo_id,
        cantidad: ing.cantidad,
        tipo: ing.tipo,
      }));
      const { error: ingErr } = await client.from('receta_ingredientes').insert(ingRows);
      if (ingErr) console.warn('Advertencia guardando receta_ingredientes:', ingErr.message);
    }

    return { success: true, data: recDb };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error inesperado al sincronizar receta' };
  }
}

const OPTIONAL_PEDIDO_COLUMNS = new Set([
  'maps_url',
  'cliente_id',
  'checklist_completado',
  'tipo_despacho',
  'zona_delivery_id',
  'costo_delivery',
  'punto_referencia',
  'repartidor_nombre',
  'repartidor_telefono',
  'cobro_delivery_al_recibir',
  'notas',
  'notas_cocina',
  'descripcion',
  'saldo_pendiente',
]);

/**
 * Sube un nuevo pedido y descuenta inventario en Supabase
 */
export async function syncPedidoToSupabase(pedido: Pedido): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const payload: Record<string, any> = {
      id: pedido.id,
      cotizacion_id: pedido.cotizacion_id || null,
      cliente_id: pedido.cliente_id || null,
      numero_factura: pedido.numero_factura,
      cliente_nombre: pedido.cliente_nombre,
      cliente_telefono: pedido.cliente_telefono,
      fecha_pedido: pedido.fecha_pedido,
      fecha_entrega: pedido.fecha_entrega,
      hora_entrega: pedido.hora_entrega,
      tipo_entrega: pedido.tipo_entrega,
      direccion_entrega: pedido.direccion_entrega || '',
      subtotal: pedido.subtotal,
      costo_envio: pedido.costo_envio,
      total: pedido.total,
      anticipo_pagado: pedido.anticipo_pagado,
      saldo_pendiente: pedido.saldo_pendiente,
      estado: pedido.estado,
      inventario_descontado: pedido.inventario_descontado,
      tipo_despacho: pedido.tipo_despacho || (pedido.tipo_entrega === 'domicilio' ? 'delivery' : 'retiro'),
      zona_delivery_id: pedido.zona_delivery_id || null,
      costo_delivery: pedido.costo_delivery ?? pedido.costo_envio ?? 0,
      punto_referencia: pedido.punto_referencia || '',
      repartidor_nombre: pedido.repartidor_nombre || '',
      repartidor_telefono: pedido.repartidor_telefono || '',
      cobro_delivery_al_recibir: Boolean(pedido.cobro_delivery_al_recibir),
      updated_at: new Date().toISOString(),
    };
    if (pedido.checklist_completado !== undefined) {
      payload.checklist_completado = pedido.checklist_completado;
    }
    if (pedido.maps_url) {
      payload.maps_url = pedido.maps_url;
    }

    let pedDb: any = null;
    let pedErr: any = null;

    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await client.from('pedidos').upsert(payload).select().single();
      pedDb = res.data;
      pedErr = res.error;
      if (!pedErr) break;

      const msg = String(pedErr.message || '');
      const details = String(pedErr.details || '');
      const errText = `${msg} ${details}`;
      console.warn('Error en upsert de pedidos en Supabase (reintentando si aplica):', pedErr.code, msg);

      let mutated = false;

      // Caso A: Violación de clave foránea (ej. cotización ya eliminada o zona/cliente inexistente)
      if (pedErr.code === '23503' || errText.toLowerCase().includes('foreign key')) {
        if (errText.includes('cotizacion_id') && payload.cotizacion_id !== null) {
          payload.cotizacion_id = null;
          mutated = true;
        } else if (errText.includes('zona_delivery_id') && payload.zona_delivery_id !== null) {
          payload.zona_delivery_id = null;
          mutated = true;
        } else if (errText.includes('cliente_id') && payload.cliente_id !== null) {
          payload.cliente_id = null;
          mutated = true;
        }
      }

      // Caso B: Columna generada (ej. saldo_pendiente GENERATED ALWAYS AS)
      if (!mutated && (pedErr.code === '428C9' || msg.toLowerCase().includes('generated column'))) {
        if ('saldo_pendiente' in payload) {
          delete payload.saldo_pendiente;
          mutated = true;
        }
      }

      // Caso C: Columna opcional ausente en el esquema de Supabase
      if (
        !mutated &&
        (pedErr.code === 'PGRST204' ||
          pedErr.code === '42703' ||
          msg.includes('Could not find the'))
      ) {
        const match = msg.match(/'([^']+)' column/) || msg.match(/column "([^"]+)"/);
        const missingCol = match?.[1];
        if (missingCol && missingCol in payload && OPTIONAL_PEDIDO_COLUMNS.has(missingCol)) {
          delete payload[missingCol];
          mutated = true;
        } else {
          for (const optCol of OPTIONAL_PEDIDO_COLUMNS) {
            if (optCol in payload) {
              delete payload[optCol];
              mutated = true;
            }
          }
        }
      }

      if (!mutated) break;
    }

    if (pedErr || !pedDb) {
      console.error('Error definitivo guardando pedido en Supabase:', pedErr, payload);
      return false;
    }

    if (pedido.maps_url || pedido.direccion_entrega || pedido.punto_referencia) {
      try {
        await persistUbicacionMetaInSupabase('pedidos', String(pedDb.id), {
          maps_url: pedido.maps_url || undefined,
          direccion_entrega: pedido.direccion_entrega || undefined,
          punto_referencia: pedido.punto_referencia || undefined,
          zona_delivery_id: pedido.zona_delivery_id ?? null,
          updated_at: new Date().toISOString(),
        }, pedido.numero_factura ? [pedido.numero_factura] : []);
      } catch (metaErr) {
        console.warn('No se pudo guardar metadata de ubicación para el pedido:', metaErr);
      }
    }

    // Eliminar e insertar items
    await client.from('pedido_items').delete().eq('pedido_id', pedDb.id);
    if (pedido.items.length > 0) {
      const itemRows = pedido.items.map(item => {
        let extrasTexto = item.extras_texto || '';
        if (item.costo_elaboracion !== undefined || item.costo_materia_prima !== undefined || item.costo_mano_obra !== undefined) {
          extrasTexto = extrasTexto.replace(/<!--costo_meta:.*?-->/g, '').trim();
          const metaJson = JSON.stringify({
            mp: item.costo_materia_prima,
            mod: item.costo_mano_obra ?? item.costo_elaboracion,
            horno: item.costo_horno ?? 0,
            elab: item.costo_elaboracion ?? ((item.costo_mano_obra || 0) + (item.costo_horno || 0)),
            ctp: item.costo_total_unitario,
            tiempo: item.tiempo_activo_min ?? item.tiempo_elaboracion_min,
            nivel_deco: item.nivel_decoracion,
            var_ids: item.variables_seleccionadas,
            vars: item.variables_receta,
          });
          extrasTexto = extrasTexto ? `${extrasTexto} <!--costo_meta:${metaJson}-->` : `<!--costo_meta:${metaJson}-->`;
        }
        if (item.empaque && !item.empaque.toLowerCase().startsWith('ningun') && !item.empaque.toLowerCase().startsWith('no aplica')) {
          if (!extrasTexto.includes('Empaque:')) {
            extrasTexto = extrasTexto ? `Empaque: ${item.empaque} | ${extrasTexto}` : `Empaque: ${item.empaque}`;
          }
        }
        return {
          pedido_id: pedDb.id,
          receta_id: item.receta_id || null,
          receta_nombre: item.receta_nombre,
          tamano_porciones: item.tamano_porciones || (item.es_extra ? 'Extra de la orden' : 'Estándar'),
          masa_base: item.masa_base || 'No aplica',
          relleno: item.relleno || 'No aplica',
          decoracion: item.decoracion || 'Estándar',
          dedicatoria: item.dedicatoria || '',
          extras_texto: extrasTexto,
          cantidad: item.cantidad || 1,
          precio_unitario: item.precio_unitario || 0,
          subtotal: item.subtotal || 0,
          factor_receta: item.factor_receta || 1,
        };
      });
      const { error: itemsErr } = await client.from('pedido_items').insert(itemRows);
      if (itemsErr) {
        console.error('Error al insertar pedido_items en Supabase:', itemsErr);
      }
    }

    // Pagos con conciliación bancaria (solo montos > 0 por restricción CHECK)
    await client.from('pagos').delete().eq('pedido_id', pedDb.id);
    const validPagos = (pedido.pagos || []).filter((p) => Number(p.monto) > 0);
    if (validPagos.length > 0) {
      const pagoRows = validPagos.map(p => ({
        pedido_id: pedDb.id,
        monto: p.monto,
        metodo: p.metodo,
        referencia: p.referencia || p.numero_referencia || '',
        numero_referencia: p.numero_referencia || p.referencia || '',
        banco: p.banco || null,
        comprobante_url: p.comprobante_url || null,
        estado_conciliacion: p.estado_conciliacion || 'confirmado',
        tipo_pago: p.tipo_pago,
        fecha: p.fecha || new Date().toISOString(),
      }));
      let { error: pagosErr } = await client.from('pagos').insert(pagoRows);
      if (pagosErr && (pagosErr.code === 'PGRST204' || pagosErr.code === '42703')) {
        const minPagoRows = validPagos.map(p => ({
          pedido_id: pedDb.id,
          monto: p.monto,
          metodo: p.metodo,
          referencia: p.referencia || p.numero_referencia || '',
          tipo_pago: p.tipo_pago,
          fecha: p.fecha || new Date().toISOString(),
        }));
        const retryPagos = await client.from('pagos').insert(minPagoRows);
        pagosErr = retryPagos.error;
      }
      if (pagosErr) {
        console.error('Error al insertar pagos en Supabase:', pagosErr);
      }
    }

    return true;
  } catch (err) {
    console.error('Excepción en syncPedidoToSupabase:', err);
    return false;
  }
}

/**
 * Sube o actualiza una cotización en Supabase con sus items, capturando errores de RLS o constraints
 */
export async function syncCotizacionToSupabase(
  cotizacion: Cotizacion
): Promise<{ success: boolean; data?: Cotizacion; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Supabase no está configurado.' };

  try {
    let notasFinal = cotizacion.notas || '';
    if (cotizacion.descripcion && cotizacion.descripcion.trim()) {
      notasFinal = `[DESCRIPCION: ${cotizacion.descripcion.trim()}]\n${notasFinal}`.trim();
    }

    const payload: any = {
      id: cotizacion.id,
      codigo: cotizacion.codigo,
      cliente_nombre: cotizacion.cliente_nombre,
      cliente_telefono: cotizacion.cliente_telefono,
      fecha_emision: cotizacion.fecha_emision,
      validez_dias: cotizacion.validez_dias,
      subtotal: cotizacion.subtotal,
      descuento: cotizacion.descuento || 0,
      costo_envio: cotizacion.costo_envio || 0,
      total: cotizacion.total,
      notas: notasFinal,
      estado: cotizacion.estado,
      updated_at: new Date().toISOString(),
    };

    if (cotizacion.cliente_id) payload.cliente_id = cotizacion.cliente_id;
    if (cotizacion.fecha_evento) payload.fecha_evento = cotizacion.fecha_evento;
    if (cotizacion.cliente_email) payload.cliente_email = cotizacion.cliente_email;
    if (cotizacion.tipo_despacho) payload.tipo_despacho = cotizacion.tipo_despacho;
    if (cotizacion.zona_delivery_id !== undefined) payload.zona_delivery_id = cotizacion.zona_delivery_id;
    if (cotizacion.costo_delivery !== undefined) payload.costo_delivery = cotizacion.costo_delivery;
    if (cotizacion.direccion_entrega) payload.direccion_entrega = cotizacion.direccion_entrega;
    if (cotizacion.punto_referencia) payload.punto_referencia = cotizacion.punto_referencia;
    if (cotizacion.repartidor_nombre) payload.repartidor_nombre = cotizacion.repartidor_nombre;
    if (cotizacion.repartidor_telefono) payload.repartidor_telefono = cotizacion.repartidor_telefono;
    if (cotizacion.direccion_confirmada !== undefined) payload.direccion_confirmada = cotizacion.direccion_confirmada;
    if (cotizacion.metodo_pago) payload.metodo_pago = cotizacion.metodo_pago;
    if (cotizacion.pago_delivery) payload.pago_delivery = cotizacion.pago_delivery;
    if (cotizacion.cobro_delivery_al_recibir !== undefined) payload.cobro_delivery_al_recibir = cotizacion.cobro_delivery_al_recibir;
    if (cotizacion.cobro_contra_entrega !== undefined) payload.cobro_contra_entrega = cotizacion.cobro_contra_entrega;
    if (cotizacion.maps_url || cotizacion.direccion_entrega || cotizacion.punto_referencia) {
      await persistUbicacionMetaInSupabase('cotizaciones', String(cotizacion.id), {
        maps_url: cotizacion.maps_url || undefined,
        direccion_entrega: cotizacion.direccion_entrega || undefined,
        punto_referencia: cotizacion.punto_referencia || undefined,
        zona_delivery_id: cotizacion.zona_delivery_id ?? null,
        updated_at: new Date().toISOString(),
      }, cotizacion.codigo ? [cotizacion.codigo] : []);
    }
    if (cotizacion.maps_url) payload.maps_url = cotizacion.maps_url;

    let { data: cotDb, error: cotErr } = await client.from('cotizaciones').upsert(payload).select().single();

    // Si falla porque alguna columna opcional no existe aún en la tabla de Supabase
    if (cotErr && (cotErr.message?.includes('cliente_email') || cotErr.message?.includes('metodo_pago') || cotErr.message?.includes('pago_delivery') || cotErr.message?.includes('direccion_confirmada') || cotErr.message?.includes('cobro_contra_entrega') || cotErr.message?.includes('maps_url') || cotErr.code === 'PGRST204')) {
      delete payload.cliente_email;
      delete payload.metodo_pago;
      delete payload.pago_delivery;
      delete payload.direccion_confirmada;
      delete payload.cobro_delivery_al_recibir;
      delete payload.cobro_contra_entrega;
      delete payload.maps_url;
      const retry = await client.from('cotizaciones').upsert(payload).select().single();
      cotDb = retry.data;
      cotErr = retry.error;
    }

    if (cotErr) {
      console.error('Error en INSERT/UPSERT cotizaciones en Supabase:', cotErr);
      return { success: false, error: cotErr.message };
    }

    // Eliminar e insertar items de la cotización
    await client.from('cotizacion_items').delete().eq('cotizacion_id', cotDb.id);
    if (cotizacion.items && cotizacion.items.length > 0) {
      const itemRows = cotizacion.items.map(item => ({
        cotizacion_id: cotDb.id,
        receta_id: item.receta_id || null,
        receta_nombre: item.receta_nombre,
        tamano_porciones: item.tamano_porciones || (item.es_extra ? 'Extra de la orden' : '1 LB (16-20 porciones)'),
        masa_base: item.masa_base || (item.es_extra ? 'No aplica' : 'Tradicional'),
        relleno: item.relleno || (item.es_extra ? 'No aplica' : 'Sin relleno'),
        decoracion: item.decoracion || (item.es_extra ? 'No aplica' : 'Estándar'),
        dedicatoria: item.dedicatoria || '',
        extras: [
          ...(Array.isArray(item.extras) ? item.extras.filter((e: any) => e.id !== 'variables_receta' && e.id !== 'es_extra' && e.id !== 'costo_meta' && e.id !== 'empaque_meta') : []),
          ...(item.empaque && !item.empaque.toLowerCase().startsWith('ningun') && !item.empaque.toLowerCase().startsWith('no aplica')
            ? [{ id: 'empaque_meta', nombre: item.empaque, precio: 0 }]
            : []),
          ...(item.es_extra ? [{ id: 'es_extra', nombre: item.categoria_extra || 'extra', precio: 0 }] : []),
          ...(item.variables_receta && item.variables_receta.length > 0
            ? [{
                id: 'variables_receta',
                nombre: `Variables: ${item.variables_receta.join(', ')}`,
                precio: 0,
                ids: item.variables_seleccionadas || []
              }]
            : (Array.isArray(item.variables_seleccionadas) && item.variables_seleccionadas.length > 0
                ? [{ id: 'variables_receta', nombre: 'Variables seleccionadas', precio: 0, ids: item.variables_seleccionadas }]
                : [])),
          ...((item.costo_elaboracion !== undefined || item.costo_materia_prima !== undefined || item.costo_mano_obra !== undefined)
            ? [{
                id: 'costo_meta',
                nombre: 'costo_meta',
                precio: 0,
                costo_materia_prima: item.costo_materia_prima,
                costo_mano_obra: item.costo_mano_obra,
                costo_horno: item.costo_horno,
                tiempo_activo_min: item.tiempo_activo_min,
                nivel_decoracion: item.nivel_decoracion,
                requiere_horno: item.requiere_horno,
                costo_elaboracion: item.costo_elaboracion ?? ((item.costo_mano_obra || 0) + (item.costo_horno || 0)),
                costo_total_unitario: item.costo_total_unitario,
                tiempo_elaboracion_min: item.tiempo_elaboracion_min ?? item.tiempo_activo_min,
              }]
            : [])
        ],
        cantidad: item.cantidad || 1,
        precio_unitario: item.precio_unitario || 0,
        subtotal: item.subtotal || 0,
        factor_receta: item.factor_receta || 1,
      }));

      const { error: itemsErr } = await client.from('cotizacion_items').insert(itemRows);
      if (itemsErr) {
        console.error('Error al insertar cotizacion_items en Supabase:', itemsErr);
        return { success: false, error: itemsErr.message };
      }
    }

    return { success: true, data: { ...cotizacion, id: cotDb.id } };
  } catch (err: any) {
    console.error('Excepción en syncCotizacionToSupabase:', err);
    return { success: false, error: err?.message || 'Error de conexión con Supabase' };
  }
}

/**
 * Elimina una cotización en Supabase
 */
export async function deleteCotizacionFromSupabase(id: number): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    await client.from('cotizacion_items').delete().eq('cotizacion_id', id);
    const { error } = await client.from('cotizaciones').delete().eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Elimina un pedido en Supabase
 */
export async function deletePedidoFromSupabase(id: number): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    await client.from('pagos').delete().eq('pedido_id', id);
    await client.from('pedido_items').delete().eq('pedido_id', id);
    const { error } = await client.from('pedidos').delete().eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Elimina una receta en Supabase
 */
export async function deleteRecetaFromSupabase(id: number): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    await client.from('receta_ingredientes').delete().eq('receta_id', id);
    const { error } = await client.from('recetas').delete().eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Elimina un insumo en Supabase
 */
export async function deleteInsumoFromSupabase(id: number): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from('insumos').delete().eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Registra una merma en Supabase
 */
export async function syncMermaToSupabase(merma: Merma): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from('mermas').upsert({
      id: merma.id,
      insumo_id: merma.insumo_id,
      cantidad: merma.cantidad,
      motivo: merma.motivo,
      costo_perdido: merma.costo_perdido,
      fecha: merma.fecha,
      notas: merma.notas,
    });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Autentica un usuario mediante función segura PL/pgSQL en PostgreSQL
 * Valida el hash bcrypt en el servidor y retorna el perfil sin exponer contraseñas
 */
export async function autenticarUsuarioEnSupabase(
  username: string,
  password: string
): Promise<{ success: boolean; message: string; user?: Usuario }> {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: 'Supabase no está configurado.' };
  }

  try {
    const { data, error } = await client.rpc('autenticar_usuario', {
      p_username: username.trim(),
      p_password: password.trim(),
    });

    if (error) {
      return { success: false, message: `Error de autenticación: ${error.message}` };
    }

    if (data && typeof data === 'object') {
      if (data.success && data.user) {
        const u = data.user;
        const parsedUser: Usuario = {
          id: Number(u.id),
          username: u.username,
          nombre_completo: u.nombre_completo,
          email: u.email || '',
          telefono: u.telefono || '',
          rol: u.rol,
          activo: Boolean(u.activo),
          avatar_url: u.avatar_url || '',
          ultimo_acceso: u.ultimo_acceso || new Date().toISOString(),
          created_at: u.created_at || new Date().toISOString(),
        };
        return { success: true, message: data.message || 'Autenticación exitosa', user: parsedUser };
      }
      return { success: false, message: data.message || 'Credenciales inválidas.' };
    }

    return { success: false, message: 'Respuesta inválida del servidor.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Error de conexión con el servidor.' };
  }
}

/**
 * Sube o actualiza un usuario en Supabase de forma segura
 * Cifra la contraseña con bcrypt en el servidor mediante la función RPC 'guardar_usuario_seguro'
 */
export async function syncUsuarioToSupabase(usuario: Usuario): Promise<{ success: boolean; message?: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Supabase no está configurado o conectado.' };

  try {
    // Intentar primero con la función RPC segura (con cifrado bcrypt en Postgres)
    const { data, error } = await client.rpc('guardar_usuario_seguro', {
      p_id: usuario.id,
      p_username: usuario.username.trim(),
      p_password: usuario.password ? usuario.password.trim() : '',
      p_nombre_completo: usuario.nombre_completo.trim(),
      p_email: (usuario.email || '').trim(),
      p_telefono: (usuario.telefono || '').trim(),
      p_rol: usuario.rol,
      p_activo: usuario.activo,
      p_avatar_url: usuario.avatar_url || null,
    });

    if (error) {
      console.error('Error en RPC guardar_usuario_seguro:', error);
      return { success: false, message: error.message };
    }

    if (data && typeof data === 'object') {
      if (data.success) {
        return { success: true, message: data.message };
      } else {
        console.warn('guardar_usuario_seguro devolvió error:', data.message);
        return {
          success: false,
          message: data.message || 'El servidor rechazó el guardado del usuario.',
        };
      }
    }

    return { success: true };
  } catch (err: any) {
    console.error('Error conectando con Supabase para guardar usuario:', err);
    return { success: false, message: err?.message || 'Error de conexión con Supabase.' };
  }
}

/**
 * Cambia la contraseña de un usuario en Supabase mediante hash bcrypt seguro
 */
export async function cambiarPasswordEnSupabase(id: number, newPassword: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { data, error } = await client.rpc('cambiar_password_usuario', {
      p_id: id,
      p_new_password: newPassword.trim(),
    });

    return !error && Boolean(data?.success);
  } catch {
    return false;
  }
}

/**
 * Elimina un usuario en Supabase de forma segura
 */
export async function deleteUsuarioFromSupabase(id: number): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    // Intentar con la función segura que protege al Admin Maestro
    const { data, error } = await client.rpc('eliminar_usuario_seguro', { p_id: id });
    if (!error && data?.success) {
      return true;
    }

    // Fallback si la función aún no existe
    const { error: delErr } = await client.from('usuarios').delete().eq('id', id);
    return !delErr;
  } catch {
    return false;
  }
}

// ==============================================================================
// MINI CRM: CLIENTES FRECUENTES & METADATOS DE UBICACIÓN GPS EN SUPABASE
// ==============================================================================

const UBICACIONES_META_LOCAL_KEY = 'delicias_ubicaciones_gps_meta';

function readLocalUbicacionesMeta(): {
  clientes: Record<string, any>;
  pedidos: Record<string, any>;
  cotizaciones: Record<string, any>;
} {
  try {
    const raw = localStorage.getItem(UBICACIONES_META_LOCAL_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          clientes: { ...(parsed.clientes || {}) },
          pedidos: { ...(parsed.pedidos || {}) },
          cotizaciones: { ...(parsed.cotizaciones || {}) },
        };
      }
    }
  } catch {}
  return { clientes: {}, pedidos: {}, cotizaciones: {} };
}

function writeLocalUbicacionesMeta(meta: {
  clientes: Record<string, any>;
  pedidos: Record<string, any>;
  cotizaciones: Record<string, any>;
}) {
  try {
    localStorage.setItem(UBICACIONES_META_LOCAL_KEY, JSON.stringify(meta));
  } catch {}
}

export async function persistUbicacionMetaInSupabase(
  bucket: 'clientes' | 'pedidos' | 'cotizaciones',
  primaryKey: string,
  entry: Record<string, any>,
  extraKeys: string[] = []
): Promise<boolean> {
  const localMeta = readLocalUbicacionesMeta();
  localMeta[bucket][primaryKey] = {
    ...(localMeta[bucket][primaryKey] || {}),
    ...entry,
  };
  extraKeys.forEach((k) => {
    if (k && k.trim()) {
      localMeta[bucket][k.trim()] = {
        ...(localMeta[bucket][k.trim()] || {}),
        ...entry,
      };
    }
  });
  writeLocalUbicacionesMeta(localMeta);

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { data: currentRow } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', 'ubicaciones_gps_meta')
      .maybeSingle();

    const remoteVal = currentRow?.valor && typeof currentRow.valor === 'object' ? currentRow.valor : {};
    const merged = {
      clientes: { ...(remoteVal.clientes || {}), ...localMeta.clientes },
      pedidos: { ...(remoteVal.pedidos || {}), ...localMeta.pedidos },
      cotizaciones: { ...(remoteVal.cotizaciones || {}), ...localMeta.cotizaciones },
    };
    merged[bucket][primaryKey] = {
      ...(merged[bucket][primaryKey] || {}),
      ...entry,
    };
    extraKeys.forEach((k) => {
      if (k && k.trim()) {
        merged[bucket][k.trim()] = {
          ...(merged[bucket][k.trim()] || {}),
          ...entry,
        };
      }
    });

    writeLocalUbicacionesMeta(merged);

    const { error } = await client.from('configuracion').upsert(
      {
        clave: 'ubicaciones_gps_meta',
        valor: merged,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'clave' }
    );
    return !error;
  } catch (err) {
    console.warn('Error sincronizando ubicaciones_gps_meta en Supabase:', err);
    return false;
  }
}

/**
 * Obtiene todos los clientes desde Supabase fusionando sus ubicaciones GPS (maps_url, punto_referencia, zona_delivery_id)
 */
export async function fetchClientesFromSupabase(): Promise<Cliente[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const [clientesRes, ubiConfigRes] = await Promise.all([
      client.from('clientes').select('*').order('nombre', { ascending: true }),
      client.from('configuracion').select('valor').eq('clave', 'ubicaciones_gps_meta').maybeSingle(),
    ]);

    const localMeta = readLocalUbicacionesMeta();
    const remoteClientesMeta =
      ubiConfigRes.data?.valor && typeof ubiConfigRes.data.valor === 'object'
        ? ubiConfigRes.data.valor.clientes || {}
        : {};

    const clientesMeta: Record<string, any> = {
      ...localMeta.clientes,
      ...remoteClientesMeta,
    };

    if (ubiConfigRes.data?.valor && typeof ubiConfigRes.data.valor === 'object') {
      writeLocalUbicacionesMeta({
        clientes: clientesMeta,
        pedidos: { ...localMeta.pedidos, ...(ubiConfigRes.data.valor.pedidos || {}) },
        cotizaciones: { ...localMeta.cotizaciones, ...(ubiConfigRes.data.valor.cotizaciones || {}) },
      });
    }

    const dbRows = Array.isArray(clientesRes.data) ? clientesRes.data : [];
    const seenIds = new Set<number>();

    const mergedList: Cliente[] = dbRows.map((c: any) => {
      const idNum = Number(c.id);
      seenIds.add(idNum);
      const normNameKey = c.nombre ? `name:${String(c.nombre).trim().toLowerCase()}` : '';
      const digitsTel = c.telefono ? String(c.telefono).replace(/\D/g, '') : '';
      const phoneKey = digitsTel.length >= 7 ? `tel:${digitsTel}` : '';

      const meta =
        clientesMeta[String(c.id)] ||
        (normNameKey ? clientesMeta[normNameKey] : undefined) ||
        (phoneKey ? clientesMeta[phoneKey] : undefined) ||
        {};

      return {
        ...c,
        id: idNum,
        direccion: c.direccion || meta.direccion || undefined,
        punto_referencia: c.punto_referencia || meta.punto_referencia || undefined,
        maps_url: c.maps_url || meta.maps_url || undefined,
        zona_delivery_id: c.zona_delivery_id ?? meta.zona_delivery_id ?? null,
        total_pedidos: c.total_pedidos ?? c.total_pedidos_historico ?? meta.total_pedidos ?? 0,
        total_pedidos_historico: c.total_pedidos_historico ?? c.total_pedidos ?? meta.total_pedidos ?? 0,
        cumpleanos_familiar:
          c.cumpleanos_familiar || meta.cumpleanos_familiar || (c.fecha_cumpleanos ? String(c.fecha_cumpleanos) : ''),
      } as Cliente;
    });

    // Incluir clientes guardados en clientesMeta con ID numérico que aún no estén en la tabla clientes
    Object.entries(clientesMeta).forEach(([key, val]) => {
      if (/^\d+$/.test(key) && val && typeof val === 'object' && val.nombre && ! val._deleted) {
        const numId = Number(key);
        if (!seenIds.has(numId)) {
          seenIds.add(numId);
          mergedList.push({
            id: numId,
            nombre: val.nombre,
            telefono: val.telefono || 'N/A',
            email: val.email || undefined,
            direccion: val.direccion || undefined,
            punto_referencia: val.punto_referencia || undefined,
            maps_url: val.maps_url || undefined,
            zona_delivery_id: val.zona_delivery_id ?? null,
            alergias_preferencias: val.alergias_preferencias || undefined,
            cumpleanos_familiar: val.cumpleanos_familiar || undefined,
            total_pedidos: val.total_pedidos || 0,
            ultimo_pedido: val.ultimo_pedido || undefined,
            created_at: val.created_at || val.updated_at || new Date().toISOString(),
            updated_at: val.updated_at,
          });
        }
      }
    });

    return mergedList.sort((a, b) => a.nombre.localeCompare(b.nombre));
  } catch {
    return [];
  }
}

/**
 * Guarda o actualiza un cliente en Supabase (tabla clientes + ubicaciones_gps_meta en configuracion)
 */
export async function syncClienteToSupabase(cliente: Cliente): Promise<boolean> {
  const normNameKey = cliente.nombre ? `name:${cliente.nombre.trim().toLowerCase()}` : '';
  const digitsTel = (cliente.telefono || '').replace(/\D/g, '');
  const phoneKey = digitsTel.length >= 7 ? `tel:${digitsTel}` : '';

  // 1. Persistir siempre en ubicaciones_gps_meta (localStorage + tabla configuracion de Supabase)
  await persistUbicacionMetaInSupabase(
    'clientes',
    String(cliente.id),
    {
      id: cliente.id,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      email: cliente.email || null,
      direccion: cliente.direccion || null,
      punto_referencia: cliente.punto_referencia || null,
      maps_url: cliente.maps_url || null,
      zona_delivery_id: cliente.zona_delivery_id ?? null,
      alergias_preferencias: cliente.alergias_preferencias || null,
      cumpleanos_familiar: cliente.cumpleanos_familiar || null,
      total_pedidos: cliente.total_pedidos || cliente.total_pedidos_historico || 0,
      ultimo_pedido: cliente.ultimo_pedido || null,
      updated_at: new Date().toISOString(),
    },
    [normNameKey, phoneKey].filter(Boolean)
  );

  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const payload: any = {
      id: cliente.id,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      email: cliente.email || null,
      direccion: cliente.direccion || null,
      punto_referencia: cliente.punto_referencia || null,
      maps_url: cliente.maps_url || null,
      zona_delivery_id: cliente.zona_delivery_id || null,
      alergias_preferencias: cliente.alergias_preferencias || null,
      cumpleanos_familiar: cliente.cumpleanos_familiar || null,
      fecha_cumpleanos: cliente.fecha_cumpleanos || null,
      total_pedidos: cliente.total_pedidos || cliente.total_pedidos_historico || 0,
      total_pedidos_historico: cliente.total_pedidos_historico || cliente.total_pedidos || 0,
      ultimo_pedido: cliente.ultimo_pedido || null,
      updated_at: new Date().toISOString(),
    };

    let { error } = await client.from('clientes').upsert(payload);

    // Si falla por columna no existente en schema de Supabase (PGRST204), reintentar con payload base
    if (error && (error as any).code === 'PGRST204') {
      delete payload.punto_referencia;
      delete payload.maps_url;
      delete payload.zona_delivery_id;
      const retry = await client.from('clientes').upsert(payload);
      error = retry.error;
    }

    return !error;
  } catch {
    return false;
  }
}

/**
 * Elimina un cliente de Supabase
 */
export async function deleteClienteFromSupabase(id: number): Promise<boolean> {
  await persistUbicacionMetaInSupabase('clientes', String(id), { _deleted: true, maps_url: null, punto_referencia: null });
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('clientes').delete().eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Ejecuta la función PL/pgSQL atómica cancelar_pedido_con_inventario en Supabase
 */
export async function cancelarPedidoConInventarioRpc(
  pedidoId: number,
  accion: 'reintegrar' | 'merma',
  motivoDetalle?: string
): Promise<{ success: boolean; data?: any; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Sin conexión a Supabase' };

  try {
    const { data, error } = await client.rpc('cancelar_pedido_con_inventario', {
      p_pedido_id: pedidoId,
      p_accion: accion,
      p_usuario_id: null,
      p_motivo_detalle: motivoDetalle || 'Cancelación de pedido por cliente',
    });

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: !!data?.success, data };
  } catch (e: any) {
    return { success: false, error: e?.message };
  }
}

/**
 * Sube o actualiza una zona de delivery en Supabase
 */
export async function syncZonaDeliveryToSupabase(zona: ZonaDelivery): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('zonas_delivery').upsert({
      id: zona.id,
      nombre: zona.nombre,
      tarifa: zona.tarifa,
      tiempo_estimado_min: zona.tiempo_estimado_min,
      activo: zona.activo,
    });

    if (error) {
      console.warn('No se pudo guardar la zona de delivery en Supabase:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Error sincronizando zona de delivery:', err);
    return false;
  }
}

/**
 * Elimina una zona de delivery en Supabase
 */
export async function deleteZonaDeliveryFromSupabase(id: number): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('zonas_delivery').delete().eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Obtiene las opciones configurables del cotizador (masas, rellenos, decoraciones, empaques, extras) desde Supabase
 */
export async function fetchQuoteOptionsFromSupabase(): Promise<QuoteCustomOptions | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', 'custom_quote_options')
      .maybeSingle();

    if (error) {
      console.warn('Error leyendo custom_quote_options de Supabase:', error.message);
      return null;
    }

    if (data && data.valor && typeof data.valor === 'object') {
      const val = data.valor as any;
      if (Array.isArray(val.masas) && Array.isArray(val.rellenos) && Array.isArray(val.decoraciones)) {
        return val as QuoteCustomOptions;
      }
    }
    return null;
  } catch (err) {
    console.warn('Excepción al cargar custom_quote_options de Supabase:', err);
    return null;
  }
}

/**
 * Guarda las opciones configurables del cotizador directamente en la tabla configuracion de Supabase
 */
export async function saveQuoteOptionsToSupabase(
  options: QuoteCustomOptions
): Promise<{ success: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, error: 'Supabase no está conectado.' };
  }

  try {
    const { error } = await client
      .from('configuracion')
      .upsert(
        {
          clave: 'custom_quote_options',
          valor: options,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'clave' }
      );

    if (error) {
      console.error('Error guardando opciones en Supabase configuracion:', error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err: any) {
    console.error('Excepción guardando opciones en Supabase configuracion:', err);
    return { success: false, error: err?.message || 'Error de conexión' };
  }
}

/**
 * Sincroniza la lista de eventos de bazar (ventas express, gastos e inventario) con Supabase
 */
export async function syncBazaarEventsToSupabase(events: BazaarEvent[]): Promise<boolean> {
  try {
    localStorage.setItem('delicias_bazaar_events', JSON.stringify(events));
  } catch {}

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client.from('configuracion').upsert({
      clave: 'bazaar_events',
      valor: events,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'clave' });

    if (error) {
      console.warn('Error al guardar bazaar_events en Supabase:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Excepción al sincronizar bazaar_events:', err);
    return false;
  }
}

/**
 * Obtiene la lista histórica de eventos de bazar desde Supabase o localStorage
 */
export async function fetchBazaarEventsFromSupabase(): Promise<BazaarEvent[]> {
  const client = getSupabaseClient();
  if (!client) {
    try {
      const local = localStorage.getItem('delicias_bazaar_events');
      return local ? JSON.parse(local) : [];
    } catch {
      return [];
    }
  }

  try {
    const { data, error } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', 'bazaar_events')
      .maybeSingle();

    if (!error && data?.valor && Array.isArray(data.valor)) {
      try {
        localStorage.setItem('delicias_bazaar_events', JSON.stringify(data.valor));
      } catch {}
      return data.valor as BazaarEvent[];
    }
  } catch (err) {
    console.warn('Error al cargar bazaar_events de Supabase:', err);
  }

  try {
    const local = localStorage.getItem('delicias_bazaar_events');
    return local ? JSON.parse(local) : [];
  } catch {
    return [];
  }
}

// ==============================================================================
// CATÁLOGO VISUAL PÚBLICO & SOLICITUDES DE PEDIDO (SIN PRECIOS)
// ==============================================================================

export async function fetchCatalogItemsFromSupabase(): Promise<CatalogProductItem[]> {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('configuracion')
        .select('valor')
        .eq('clave', 'catalogo_publico_items')
        .maybeSingle();

      if (!error && data?.valor && Array.isArray(data.valor)) {
        try {
          localStorage.setItem('delicias_catalogo_items', JSON.stringify(data.valor));
        } catch {}
        return data.valor as CatalogProductItem[];
      }
    } catch (err) {
      console.warn('Error cargando catalogo_publico_items de Supabase:', err);
    }
  }

  try {
    const local = localStorage.getItem('delicias_catalogo_items');
    return local ? JSON.parse(local) : [];
  } catch {
    return [];
  }
}

export async function syncCatalogItemsToSupabase(items: CatalogProductItem[]): Promise<boolean> {
  try {
    localStorage.setItem('delicias_catalogo_items', JSON.stringify(items));
  } catch {}

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client.from('configuracion').upsert(
      {
        clave: 'catalogo_publico_items',
        valor: items,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'clave' }
    );
    return !error;
  } catch (err) {
    console.warn('Error guardando catalogo_publico_items en Supabase:', err);
    return false;
  }
}

export async function fetchCatalogOrdersFromSupabase(): Promise<CatalogOrderRequest[]> {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('configuracion')
        .select('valor')
        .eq('clave', 'solicitudes_catalogo')
        .maybeSingle();

      if (!error && data?.valor && Array.isArray(data.valor)) {
        try {
          localStorage.setItem('delicias_solicitudes_catalogo', JSON.stringify(data.valor));
        } catch {}
        return data.valor as CatalogOrderRequest[];
      }
    } catch (err) {
      console.warn('Error cargando solicitudes_catalogo de Supabase:', err);
    }
  }

  try {
    const local = localStorage.getItem('delicias_solicitudes_catalogo');
    return local ? JSON.parse(local) : [];
  } catch {
    return [];
  }
}

export async function syncCatalogOrdersToSupabase(orders: CatalogOrderRequest[]): Promise<boolean> {
  try {
    localStorage.setItem('delicias_solicitudes_catalogo', JSON.stringify(orders));
  } catch {}

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client.from('configuracion').upsert(
      {
        clave: 'solicitudes_catalogo',
        valor: orders,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'clave' }
    );
    return !error;
  } catch (err) {
    console.warn('Error guardando solicitudes_catalogo en Supabase:', err);
    return false;
  }
}

export async function submitPublicCatalogOrderToSupabase(
  newOrder: CatalogOrderRequest
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentOrders = await fetchCatalogOrdersFromSupabase();
    const updated = [newOrder, ...currentOrders.filter((o) => o.id !== newOrder.id)];
    const ok = await syncCatalogOrdersToSupabase(updated);

    // También registrar o actualizar al cliente y su ubicación GPS en Supabase
    if (newOrder.cliente_nombre && newOrder.cliente_telefono) {
      await persistUbicacionMetaInSupabase(
        'clientes',
        `name:${newOrder.cliente_nombre.trim().toLowerCase()}`,
        {
          nombre: newOrder.cliente_nombre.trim(),
          telefono: newOrder.cliente_telefono.trim(),
          email: newOrder.cliente_email?.trim() || null,
          direccion: newOrder.direccion_entrega?.trim() || null,
          punto_referencia: newOrder.punto_referencia?.trim() || null,
          maps_url: newOrder.maps_url?.trim() || null,
          updated_at: new Date().toISOString(),
        },
        [`tel:${newOrder.cliente_telefono.replace(/\D/g, '')}`]
      );
    }

    return { success: ok };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error enviando pedido del catálogo' };
  }
}


// ==============================================================================
// MÓDULO DE FACTURAS DE COMPRA, GASTOS FISCALES Y PROVEEDORES (DGII / 606)
// ==============================================================================

const FACTURAS_LOCAL_KEY = 'delicias_facturas_gastos_v1';
const PROVEEDORES_LOCAL_KEY = 'delicias_proveedores_v1';
const COMPROBANTES_BUCKET = 'comprobantes-gastos';

function mapDbRowToFacturaGasto(row: any): FacturaGasto {
  return {
    id: String(row.id),
    fecha_emision: String(row.fecha_emision || '').split('T')[0],
    fecha_pago: row.fecha_pago ? String(row.fecha_pago).split('T')[0] : undefined,
    proveedor_id: row.proveedor_id !== null && row.proveedor_id !== undefined ? Number(row.proveedor_id) : null,
    proveedor_nombre: String(row.proveedor_nombre || ''),
    proveedor_rnc_cedula: row.proveedor_rnc_cedula ? String(row.proveedor_rnc_cedula) : '',
    monto_subtotal: Number(row.monto_subtotal || 0),
    monto_itbis: Number(row.monto_itbis || 0),
    monto_total: Number(row.monto_total || 0),
    tipo_comprobante: row.tipo_comprobante || 'Crédito Fiscal',
    ncf: row.ncf ? String(row.ncf) : '',
    categoria_gasto: row.categoria_gasto || '09_costo_venta',
    forma_pago: row.forma_pago || 'Efectivo',
    es_reportable_fiscal: Boolean(row.es_reportable_fiscal),
    motivo_no_reportable: row.motivo_no_reportable || null,
    estado_contable: row.estado_contable || 'Borrador',
    comprobante_url: row.comprobante_url || undefined,
    comprobante_nombre: row.comprobante_nombre || undefined,
    comprobante_mime: row.comprobante_mime || undefined,
    notas_internas: row.notas_internas || '',
    lote_envio_id: row.lote_envio_id || null,
    fecha_envio_contable: row.fecha_envio_contable || null,
    origen_bazaar_id: row.origen_bazaar_id || null,
    origen_bazaar_gasto_id: row.origen_bazaar_gasto_id || null,
    registrado_por: row.registrado_por || undefined,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || new Date().toISOString(),
  };
}

function mapDbRowToProveedor(row: any): Proveedor {
  return {
    id: Number(row.id),
    nombre: String(row.nombre || ''),
    rnc_cedula: row.rnc_cedula ? String(row.rnc_cedula) : '',
    tipo_comprobante_habitual: row.tipo_comprobante_habitual || 'Crédito Fiscal',
    categoria_gasto_habitual: row.categoria_gasto_habitual || '09_costo_venta',
    telefono: row.telefono || undefined,
    notas: row.notas || undefined,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isMissingTableError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

/**
 * Descarga todas las facturas de compra / gastos desde Supabase (tabla dedicada o respaldo en configuracion)
 */
export async function fetchFacturasGastosFromSupabase(): Promise<{
  items: FacturaGasto[];
  source: 'table' | 'config_fallback' | 'local';
}> {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('facturas_gastos')
        .select('*')
        .order('fecha_emision', { ascending: false })
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const mapped = data.map(mapDbRowToFacturaGasto);
        try {
          localStorage.setItem(FACTURAS_LOCAL_KEY, JSON.stringify(mapped));
        } catch {}
        return { items: mapped, source: 'table' };
      }

      if (error && isMissingTableError(error)) {
        const { data: cfg } = await client
          .from('configuracion')
          .select('valor')
          .eq('clave', 'facturas_gastos_backup')
          .maybeSingle();

        if (cfg && Array.isArray(cfg.valor)) {
          const mapped = cfg.valor.map(mapDbRowToFacturaGasto);
          try {
            localStorage.setItem(FACTURAS_LOCAL_KEY, JSON.stringify(mapped));
          } catch {}
          return { items: mapped, source: 'config_fallback' };
        }
      }
    } catch (err) {
      console.warn('Error cargando facturas_gastos desde Supabase:', err);
    }
  }

  try {
    const local = localStorage.getItem(FACTURAS_LOCAL_KEY);
    return { items: local ? JSON.parse(local) : [], source: 'local' };
  } catch {
    return { items: [], source: 'local' };
  }
}

/**
 * Guarda o actualiza una factura de compra en Supabase (con fallback automático a configuracion)
 */
export async function syncFacturaGastoToSupabase(
  factura: FacturaGasto,
  allFacturasFallback?: FacturaGasto[]
): Promise<{ success: boolean; mode: 'table' | 'config_fallback' | 'local'; error?: string }> {
  if (allFacturasFallback) {
    try {
      localStorage.setItem(FACTURAS_LOCAL_KEY, JSON.stringify(allFacturasFallback));
    } catch {}
  }

  const client = getSupabaseClient();
  if (!client) return { success: true, mode: 'local' };

  try {
    const payload = {
      id: factura.id,
      fecha_emision: factura.fecha_emision,
      fecha_pago: factura.fecha_pago || null,
      proveedor_id: factura.proveedor_id || null,
      proveedor_nombre: factura.proveedor_nombre,
      proveedor_rnc_cedula: factura.proveedor_rnc_cedula || null,
      monto_subtotal: Number(factura.monto_subtotal || 0),
      monto_itbis: Number(factura.monto_itbis || 0),
      monto_total: Number(factura.monto_total || 0),
      tipo_comprobante: factura.tipo_comprobante,
      ncf: factura.ncf || null,
      categoria_gasto: factura.categoria_gasto || '09_costo_venta',
      forma_pago: factura.forma_pago || 'Efectivo',
      es_reportable_fiscal: Boolean(factura.es_reportable_fiscal),
      motivo_no_reportable: factura.es_reportable_fiscal ? null : factura.motivo_no_reportable || null,
      estado_contable: factura.estado_contable,
      comprobante_url: factura.comprobante_url || null,
      comprobante_nombre: factura.comprobante_nombre || null,
      comprobante_mime: factura.comprobante_mime || null,
      notas_internas: factura.notas_internas || null,
      lote_envio_id: factura.lote_envio_id || null,
      fecha_envio_contable: factura.fecha_envio_contable || null,
      origen_bazaar_id: factura.origen_bazaar_id || null,
      origen_bazaar_gasto_id: factura.origen_bazaar_gasto_id || null,
      registrado_por: factura.registrado_por || null,
      updated_at: new Date().toISOString(),
    };

    const { error } = await client
      .from('facturas_gastos')
      .upsert(payload, { onConflict: 'id' });

    if (!error) {
      return { success: true, mode: 'table' };
    }

    if (isMissingTableError(error) && allFacturasFallback) {
      const { error: cfgErr } = await client.from('configuracion').upsert(
        {
          clave: 'facturas_gastos_backup',
          valor: allFacturasFallback,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'clave' }
      );
      if (!cfgErr) {
        return { success: true, mode: 'config_fallback' };
      }
      return { success: false, mode: 'local', error: cfgErr.message };
    }

    return { success: false, mode: 'local', error: error.message };
  } catch (err: any) {
    return { success: false, mode: 'local', error: err?.message || 'Error guardando factura' };
  }
}

/**
 * Actualiza en lote el estado contable (ej. al exportar lote al contable)
 */
export async function bulkUpdateFacturasEstadoToSupabase(
  ids: string[],
  updates: {
    estado_contable: FacturaGasto['estado_contable'];
    lote_envio_id?: string | null;
    fecha_envio_contable?: string | null;
  },
  allFacturasFallback?: FacturaGasto[]
): Promise<{ success: boolean; error?: string }> {
  if (allFacturasFallback) {
    try {
      localStorage.setItem(FACTURAS_LOCAL_KEY, JSON.stringify(allFacturasFallback));
    } catch {}
  }

  const client = getSupabaseClient();
  if (!client || ids.length === 0) return { success: true };

  try {
    const { error } = await client
      .from('facturas_gastos')
      .update({
        estado_contable: updates.estado_contable,
        lote_envio_id: updates.lote_envio_id ?? null,
        fecha_envio_contable: updates.fecha_envio_contable ?? null,
        updated_at: new Date().toISOString(),
      })
      .in('id', ids);

    if (!error) return { success: true };

    if (isMissingTableError(error) && allFacturasFallback) {
      const { error: cfgErr } = await client.from('configuracion').upsert(
        {
          clave: 'facturas_gastos_backup',
          valor: allFacturasFallback,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'clave' }
      );
      return { success: !cfgErr, error: cfgErr?.message };
    }

    return { success: false, error: error.message };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error actualizando lote' };
  }
}

/**
 * Elimina una factura de compra en Supabase
 */
export async function deleteFacturaGastoFromSupabase(
  id: string,
  allFacturasFallback?: FacturaGasto[]
): Promise<boolean> {
  if (allFacturasFallback) {
    try {
      localStorage.setItem(FACTURAS_LOCAL_KEY, JSON.stringify(allFacturasFallback));
    } catch {}
  }

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client.from('facturas_gastos').delete().eq('id', id);
    if (!error) return true;

    if (isMissingTableError(error) && allFacturasFallback) {
      const { error: cfgErr } = await client.from('configuracion').upsert(
        {
          clave: 'facturas_gastos_backup',
          valor: allFacturasFallback,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'clave' }
      );
      return !cfgErr;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Obtiene el directorio de proveedores desde Supabase
 */
export async function fetchProveedoresFromSupabase(): Promise<Proveedor[]> {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('proveedores')
        .select('*')
        .order('nombre', { ascending: true });

      if (!error && Array.isArray(data)) {
        const mapped = data.map(mapDbRowToProveedor);
        try {
          localStorage.setItem(PROVEEDORES_LOCAL_KEY, JSON.stringify(mapped));
        } catch {}
        return mapped;
      }

      if (error && isMissingTableError(error)) {
        const { data: cfg } = await client
          .from('configuracion')
          .select('valor')
          .eq('clave', 'proveedores_backup')
          .maybeSingle();

        if (cfg && Array.isArray(cfg.valor)) {
          const mapped = cfg.valor.map(mapDbRowToProveedor);
          try {
            localStorage.setItem(PROVEEDORES_LOCAL_KEY, JSON.stringify(mapped));
          } catch {}
          return mapped;
        }
      }
    } catch (err) {
      console.warn('Error cargando proveedores desde Supabase:', err);
    }
  }

  try {
    const local = localStorage.getItem(PROVEEDORES_LOCAL_KEY);
    return local ? JSON.parse(local) : [];
  } catch {
    return [];
  }
}

/**
 * Sincroniza un proveedor en Supabase (o respaldo en configuracion)
 */
export async function syncProveedorToSupabase(
  proveedor: Proveedor,
  allProveedoresFallback?: Proveedor[]
): Promise<Proveedor> {
  if (allProveedoresFallback) {
    try {
      localStorage.setItem(PROVEEDORES_LOCAL_KEY, JSON.stringify(allProveedoresFallback));
    } catch {}
  }

  const client = getSupabaseClient();
  if (!client) return proveedor;

  try {
    const { data, error } = await client
      .from('proveedores')
      .upsert(
        {
          id: proveedor.id,
          nombre: proveedor.nombre,
          rnc_cedula: proveedor.rnc_cedula || null,
          tipo_comprobante_habitual: proveedor.tipo_comprobante_habitual || 'Crédito Fiscal',
          categoria_gasto_habitual: proveedor.categoria_gasto_habitual || '09_costo_venta',
          telefono: proveedor.telefono || null,
          notas: proveedor.notas || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      )
      .select()
      .maybeSingle();

    if (!error && data) {
      return mapDbRowToProveedor(data);
    }

    if (error && isMissingTableError(error) && allProveedoresFallback) {
      await client.from('configuracion').upsert(
        {
          clave: 'proveedores_backup',
          valor: allProveedoresFallback,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'clave' }
      );
    }
  } catch (err) {
    console.warn('Error sincronizando proveedor:', err);
  }
  return proveedor;
}

/**
 * Sube la foto o PDF de una factura al bucket Supabase Storage 'comprobantes-gastos'.
 * Si el bucket aún no está configurado o no hay conexión, comprime y guarda un fallback seguro en Data URL.
 */
export async function uploadComprobanteGastoToSupabase(file: File): Promise<{
  success: boolean;
  url?: string;
  fileName: string;
  mimeType: string;
  storageMode: 'supabase_storage' | 'inline_fallback';
  error?: string;
}> {
  const isImage = file.type.startsWith('image/');
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (!isImage && !isPdf) {
    return {
      success: false,
      fileName: file.name,
      mimeType: file.type,
      storageMode: 'inline_fallback',
      error: 'Formato no soportado. Adjunta una foto (JPG, PNG, WEBP) o un archivo PDF.',
    };
  }

  let uploadBlob: Blob = file;
  let finalMime = file.type || (isPdf ? 'application/pdf' : 'image/jpeg');
  let ext = isPdf ? 'pdf' : 'jpg';

  if (isImage) {
    try {
      uploadBlob = await compressReceiptImage(file);
      finalMime = 'image/jpeg';
      ext = 'jpg';
    } catch {
      uploadBlob = file;
    }
  }

  const safeBaseName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const client = getSupabaseClient();

  if (client) {
    try {
      const now = new Date();
      const folder = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const uniqueId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const storagePath = `facturas/${folder}/${uniqueId}.${ext}`;

      const { error: uploadErr } = await client.storage
        .from(COMPROBANTES_BUCKET)
        .upload(storagePath, uploadBlob, {
          contentType: finalMime,
          upsert: false,
        });

      if (!uploadErr) {
        const { data: pubData } = client.storage
          .from(COMPROBANTES_BUCKET)
          .getPublicUrl(storagePath);

        if (pubData?.publicUrl) {
          return {
            success: true,
            url: pubData.publicUrl,
            fileName: safeBaseName,
            mimeType: finalMime,
            storageMode: 'supabase_storage',
          };
        }
      } else {
        console.warn('Supabase Storage no disponible para comprobantes-gastos, usando fallback:', uploadErr.message);
      }
    } catch (err) {
      console.warn('Excepción subiendo comprobante a Storage, usando fallback:', err);
    }
  }

  // Fallback seguro si el bucket aún no fue creado en Supabase
  if (isPdf && uploadBlob.size > 2.5 * 1024 * 1024) {
    return {
      success: false,
      fileName: safeBaseName,
      mimeType: finalMime,
      storageMode: 'inline_fallback',
      error:
        'El PDF supera 2.5 MB y el bucket "comprobantes-gastos" aún no está activo en Supabase Storage. Ejecuta database/patch_facturas_gastos.sql en Supabase o adjunta una versión más ligera.',
    };
  }

  try {
    const dataUrl = await blobToDataUrl(uploadBlob);
    return {
      success: true,
      url: dataUrl,
      fileName: safeBaseName,
      mimeType: finalMime,
      storageMode: 'inline_fallback',
    };
  } catch (err: any) {
    return {
      success: false,
      fileName: safeBaseName,
      mimeType: finalMime,
      storageMode: 'inline_fallback',
      error: err?.message || 'No se pudo procesar el archivo adjunto.',
    };
  }
}

/**
 * Sube la foto del comprobante de transferencia de una venta de bazar a Supabase Storage.
 * Si no hay conexión o el bucket no está configurado, comprime la imagen a Data URL como respaldo.
 */
export async function uploadComprobanteBazaarToSupabase(
  file: File,
  bazaarId: string
): Promise<{
  success: boolean;
  url?: string;
  fileName: string;
  mimeType: string;
  storageMode: 'supabase_storage' | 'inline_fallback';
  error?: string;
}> {
  const lowerName = file.name.toLowerCase();
  const isImage =
    file.type.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|heic|heif)$/i.test(lowerName);

  if (!isImage) {
    return {
      success: false,
      fileName: file.name,
      mimeType: file.type,
      storageMode: 'inline_fallback',
      error: 'Formato no soportado. Toma o selecciona una foto (JPG, PNG, WEBP).',
    };
  }

  let uploadBlob: Blob = file;
  let finalMime = 'image/jpeg';

  try {
    uploadBlob = await compressReceiptImage(file);
  } catch {
    uploadBlob = file;
    finalMime = file.type || 'image/jpeg';
  }

  const safeBazaarId = bazaarId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'general';
  const safeBaseName =
    file.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'comprobante-transferencia.jpg';
  const client = getSupabaseClient();

  if (client) {
    try {
      const uniqueId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const storagePath = `bazar/${safeBazaarId}/${uniqueId}.jpg`;

      const { error: uploadErr } = await client.storage
        .from(COMPROBANTES_BUCKET)
        .upload(storagePath, uploadBlob, {
          contentType: finalMime,
          upsert: false,
        });

      if (!uploadErr) {
        const { data: pubData } = client.storage
          .from(COMPROBANTES_BUCKET)
          .getPublicUrl(storagePath);

        if (pubData?.publicUrl) {
          return {
            success: true,
            url: pubData.publicUrl,
            fileName: safeBaseName,
            mimeType: finalMime,
            storageMode: 'supabase_storage',
          };
        }
      } else {
        console.warn(
          'Supabase Storage no disponible para comprobante de bazar, usando fallback:',
          uploadErr.message
        );
      }
    } catch (err) {
      console.warn('Excepción subiendo comprobante de bazar a Storage, usando fallback:', err);
    }
  }

  try {
    const dataUrl = await blobToDataUrl(uploadBlob);
    return {
      success: true,
      url: dataUrl,
      fileName: safeBaseName,
      mimeType: finalMime,
      storageMode: 'inline_fallback',
    };
  } catch (err: any) {
    return {
      success: false,
      fileName: safeBaseName,
      mimeType: finalMime,
      storageMode: 'inline_fallback',
      error: err?.message || 'No se pudo procesar la foto del comprobante.',
    };
  }
}

// ============================================================================
// RASTREO PÚBLICO DE PEDIDOS Y GPS EN VIVO DEL REPARTIDOR
// ============================================================================

export interface DriverLiveLocation {
  driverId?: number | string;
  driverName: string;
  lat: number;
  lng: number;
  heading?: number | null;
  speedKmh?: number | null;
  timestamp: number;
  activePedidoIds?: number[];
  active?: boolean;
}

const DRIVER_TRACKING_CONFIG_KEY = 'driver_live_tracking';
const DRIVER_LOCATION_MAX_AGE_MS = 1000 * 60 * 45; // 45 minutos

/**
 * Persiste la última posición GPS del repartidor en Supabase (`configuracion`),
 * permitiendo que el cliente vea la ruta y ubicación en vivo inmediatamente al abrir
 * el enlace de rastreo, sin depender únicamente de eventos Broadcast efímeros.
 */
export async function saveDriverLiveLocationInSupabase(
  location: DriverLiveLocation
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const driverKey = String(location.driverId || location.driverName || 'default')
      .trim()
      .toLowerCase();

    const { data: currentRow } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', DRIVER_TRACKING_CONFIG_KEY)
      .maybeSingle();

    const prevVal =
      currentRow?.valor && typeof currentRow.valor === 'object' ? currentRow.valor : {};
    const byDriver: Record<string, DriverLiveLocation> = {
      ...(prevVal.byDriver && typeof prevVal.byDriver === 'object' ? prevVal.byDriver : {}),
    };

    const normalizedLoc: DriverLiveLocation = {
      ...location,
      timestamp: location.timestamp || Date.now(),
      active: location.active !== false,
    };

    byDriver[driverKey] = normalizedLoc;

    // Limpiar entradas muy antiguas (> 6 horas) para mantener el registro compacto
    const now = Date.now();
    Object.keys(byDriver).forEach((k) => {
      if (now - (byDriver[k]?.timestamp || 0) > 1000 * 60 * 60 * 6) {
        delete byDriver[k];
      }
    });

    const nextVal = {
      latest: normalizedLoc,
      byDriver,
      updated_at: new Date().toISOString(),
    };

    const { error } = await client.from('configuracion').upsert(
      {
        clave: DRIVER_TRACKING_CONFIG_KEY,
        valor: nextVal,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'clave' }
    );

    return !error;
  } catch (err) {
    console.warn('No se pudo persistir ubicación GPS del repartidor en Supabase:', err);
    return false;
  }
}

/**
 * Consulta en Supabase la última ubicación GPS activa del repartidor para un pedido específico.
 */
export async function fetchDriverLiveTrackingFromSupabase(
  pedidoId?: number,
  repartidorNombre?: string
): Promise<DriverLiveLocation | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data: row } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', DRIVER_TRACKING_CONFIG_KEY)
      .maybeSingle();

    const val = row?.valor;
    if (!val || typeof val !== 'object') return null;

    const now = Date.now();
    const isFresh = (loc?: DriverLiveLocation | null): loc is DriverLiveLocation =>
      Boolean(
        loc &&
          loc.active !== false &&
          typeof loc.lat === 'number' &&
          typeof loc.lng === 'number' &&
          !isNaN(loc.lat) &&
          !isNaN(loc.lng) &&
          now - (loc.timestamp || 0) < DRIVER_LOCATION_MAX_AGE_MS
      );

    const drivers: DriverLiveLocation[] =
      val.byDriver && typeof val.byDriver === 'object' ? Object.values(val.byDriver) : [];

    // 1. Prioridad máxima: repartidor que tiene explícitamente este pedido en su lista de ruta activa
    if (pedidoId) {
      const byPedido = drivers.find(
        (d) => isFresh(d) && Array.isArray(d.activePedidoIds) && d.activePedidoIds.includes(pedidoId)
      );
      if (byPedido) return byPedido;
    }

    // 2. Coincidencia por nombre del repartidor asignado al pedido
    if (repartidorNombre && repartidorNombre.trim()) {
      const targetName = repartidorNombre.trim().toLowerCase();
      const byName = drivers.find(
        (d) =>
          isFresh(d) &&
          d.driverName &&
          (d.driverName.toLowerCase().includes(targetName) ||
            targetName.includes(d.driverName.toLowerCase()))
      );
      if (byName) return byName;
    }

    // 3. Fallback al repartidor activo más reciente
    if (isFresh(val.latest)) {
      return val.latest;
    }

    const anyFresh = drivers
      .filter(isFresh)
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0];

    return anyFresh || null;
  } catch (err) {
    console.warn('Error consultando GPS del repartidor:', err);
    return null;
  }
}

/**
 * Carga un pedido público para la página de rastreo del cliente, incluyendo:
 * - Sus ítems (`pedido_items(*)`) para evitar fallos de renderizado.
 * - Su metadata GPS (`maps_url` y `punto_referencia`) desde `configuracion.ubicaciones_gps_meta`.
 * - Búsqueda tolerante por ID (`pid`), número de factura normalizado/legado o teléfono.
 */
export async function fetchPublicOrderForTracking(
  orderQuery: string,
  pedidoIdParam?: string | null
): Promise<Pedido | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  const query = decodeURIComponent(orderQuery || '').trim();
  const explicitId = pedidoIdParam ? parseInt(String(pedidoIdParam).trim(), 10) : NaN;
  let foundRow: any = null;

  // Intento 0: ID explícito en el enlace (?pid=123)
  if (!isNaN(explicitId) && explicitId > 0) {
    const { data } = await client
      .from('pedidos')
      .select('*, pedido_items(*)')
      .eq('id', explicitId)
      .maybeSingle();
    if (data) foundRow = data;
  }

  // Intento A: query es un ID numérico directo
  if (!foundRow && query) {
    const numericId = parseInt(query, 10);
    if (!isNaN(numericId) && String(numericId) === query) {
      const { data } = await client
        .from('pedidos')
        .select('*, pedido_items(*)')
        .eq('id', numericId)
        .maybeSingle();
      if (data) foundRow = data;
    }
  }

  // Intento B: buscar por número de factura (exacto, normalizado o legado FAC-/PED-/DVF-)
  if (!foundRow && query) {
    const normalizedQuery = normalizeNumeroFactura(query);
    const filters: string[] = [`numero_factura.ilike.%${query}%`];
    if (normalizedQuery && normalizedQuery.toLowerCase() !== query.toLowerCase()) {
      filters.push(`numero_factura.ilike.%${normalizedQuery}%`);
    }
    const suffixMatch = query.match(/^(?:DVF|FAC|PED)-(?:\d{4}-)?(\d+)$/i);
    if (suffixMatch) {
      const numOnly = parseInt(suffixMatch[1], 10);
      if (!isNaN(numOnly) && numOnly > 0) {
        const padded3 = String(numOnly).padStart(3, '0');
        filters.push(`numero_factura.ilike.%-${padded3}`);
        filters.push(`id.eq.${numOnly}`);
      }
    }

    const { data } = await client
      .from('pedidos')
      .select('*, pedido_items(*)')
      .or(Array.from(new Set(filters)).join(','))
      .order('id', { ascending: false })
      .limit(1);

    if (data && data.length > 0) foundRow = data[0];
  }

  // Intento C: buscar por teléfono del cliente
  if (!foundRow && query.length >= 7) {
    const cleanPhone = query.replace(/\D/g, '');
    if (cleanPhone.length >= 7) {
      const { data } = await client
        .from('pedidos')
        .select('*, pedido_items(*)')
        .ilike('cliente_telefono', `%${cleanPhone}%`)
        .order('id', { ascending: false })
        .limit(1);
      if (data && data.length > 0) foundRow = data[0];
    }
  }

  if (!foundRow) return null;

  // Hidratar maps_url y punto_referencia desde configuracion.ubicaciones_gps_meta
  let metaMapsUrl: string | undefined;
  let metaPuntoRef: string | undefined;
  try {
    const { data: ubiRow } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', 'ubicaciones_gps_meta')
      .maybeSingle();

    const ubiVal = ubiRow?.valor;
    if (ubiVal && typeof ubiVal === 'object') {
      const normalizedFactura = normalizeNumeroFactura(foundRow.numero_factura, Number(foundRow.id));
      const pedMeta =
        ubiVal.pedidos?.[String(foundRow.id)] ||
        ubiVal.pedidos?.[normalizedFactura] ||
        ubiVal.pedidos?.[foundRow.numero_factura];

      if (pedMeta) {
        metaMapsUrl = pedMeta.maps_url || undefined;
        metaPuntoRef = pedMeta.punto_referencia || undefined;
      }

      // Si el pedido no tenía maps_url, intentar recuperarlo de la ficha del cliente por teléfono o nombre
      if (!foundRow.maps_url && !metaMapsUrl && ubiVal.clientes && typeof ubiVal.clientes === 'object') {
        const cleanPhone = String(foundRow.cliente_telefono || '').replace(/\D/g, '');
        const cleanName = String(foundRow.cliente_nombre || '').trim().toLowerCase();
        const clientEntries: any[] = Object.values(ubiVal.clientes);
        const matchedClientMeta = clientEntries.find((entry) => {
          if (!entry || entry._deleted || !entry.maps_url) return false;
          const entryPhone = String(entry.telefono || '').replace(/\D/g, '');
          const entryName = String(entry.nombre || '').trim().toLowerCase();
          return (
            (cleanPhone.length >= 7 && entryPhone.includes(cleanPhone.slice(-7))) ||
            (cleanName.length >= 3 && entryName === cleanName)
          );
        });
        if (matchedClientMeta) {
          metaMapsUrl = matchedClientMeta.maps_url;
          if (!metaPuntoRef && matchedClientMeta.punto_referencia) {
            metaPuntoRef = matchedClientMeta.punto_referencia;
          }
        }
      }
    }
  } catch (err) {
    console.warn('No se pudo cargar ubicaciones_gps_meta para seguimiento público:', err);
  }

  const normalizedFactura = normalizeNumeroFactura(foundRow.numero_factura, Number(foundRow.id));

  return {
    id: Number(foundRow.id),
    cotizacion_id: foundRow.cotizacion_id ? Number(foundRow.cotizacion_id) : undefined,
    numero_factura: normalizedFactura,
    cliente_nombre: foundRow.cliente_nombre || 'Cliente',
    cliente_telefono: foundRow.cliente_telefono || '',
    fecha_pedido: foundRow.fecha_pedido || '',
    fecha_entrega: foundRow.fecha_entrega || '',
    hora_entrega: foundRow.hora_entrega || 'Por coordinar',
    tipo_entrega: foundRow.tipo_entrega || 'domicilio',
    direccion_entrega: foundRow.direccion_entrega || '',
    subtotal: Number(foundRow.subtotal || 0),
    costo_envio: Number(foundRow.costo_envio || 0),
    total: Number(foundRow.total || 0),
    anticipo_pagado: Number(foundRow.anticipo_pagado || 0),
    saldo_pendiente: Number(foundRow.saldo_pendiente || 0),
    estado: foundRow.estado || 'confirmado',
    checklist_completado: foundRow.checklist_completado || {},
    inventario_descontado: Boolean(foundRow.inventario_descontado),
    tipo_despacho:
      (foundRow.tipo_despacho as any) ||
      (foundRow.tipo_entrega === 'domicilio' ? 'delivery' : 'retiro'),
    zona_delivery_id: foundRow.zona_delivery_id ? Number(foundRow.zona_delivery_id) : undefined,
    costo_delivery: Number(foundRow.costo_delivery ?? foundRow.costo_envio ?? 0),
    punto_referencia: foundRow.punto_referencia || metaPuntoRef || '',
    repartidor_nombre: foundRow.repartidor_nombre || '',
    repartidor_telefono: foundRow.repartidor_telefono || '',
    cobro_delivery_al_recibir: Boolean(foundRow.cobro_delivery_al_recibir),
    maps_url: foundRow.maps_url || metaMapsUrl || undefined,
    created_at: foundRow.created_at || new Date().toISOString(),
    items: (foundRow.pedido_items || []).map((item: any) => ({
      id: `item-ped-${item.id}`,
      receta_id: item.receta_id ? Number(item.receta_id) : undefined,
      receta_nombre: item.receta_nombre || 'Producto artesanal',
      tamano_porciones: item.tamano_porciones || 'Estándar',
      masa_base: item.masa_base || '',
      relleno: item.relleno || '',
      decoracion: item.decoracion || '',
      dedicatoria: item.dedicatoria || '',
      extras_texto: (item.extras_texto || '').replace(/<!--costo_meta:.*?-->/g, '').trim(),
      cantidad: Number(item.cantidad || 1),
      precio_unitario: Number(item.precio_unitario || 0),
      subtotal: Number(item.subtotal || 0),
      factor_receta: Number(item.factor_receta || 1),
    })),
    pagos: [],
  };
}

// ============================================================================
// UBICACIÓN EDITABLE DEL TALLER + FOTOS DE VERIFICACIÓN + PIN DE ENTREGA
// ============================================================================

const WORKSHOP_LOCATION_CONFIG_KEY = 'workshop_location';
const DELIVERY_META_CONFIG_KEY = 'delivery_tracking_meta';
const DELIVERY_META_LOCAL_KEY = 'delicias_delivery_tracking_meta';

export interface OrderDeliveryTrackingMeta {
  pedidoId: number;
  pinEntrega?: string;
  pinVerificado?: boolean;
  pinVerificadoAt?: string;
  pinVerificadoPor?: string;
  pinDesactivadoPorCliente?: boolean;
  pinPreferenciaUpdatedAt?: string;
  fotoSalidaUrl?: string;
  fotoSalidaAt?: string;
  fotoEntregaUrl?: string;
  fotoEntregaAt?: string;
  ultimaAlertaCercaniaAt?: string;
  updatedAt?: string;
}

/**
 * Obtiene la ubicación exacta del Taller desde Supabase (o caché local / valor por defecto)
 */
export async function fetchWorkshopLocationFromSupabase(): Promise<WorkshopLocation> {
  const cached = getSavedWorkshopCoords();
  const client = getSupabaseClient();
  if (!client) return cached;

  try {
    const { data: row } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', WORKSHOP_LOCATION_CONFIG_KEY)
      .maybeSingle();

    const v = row?.valor;
    if (v && typeof v === 'object') {
      const lat = Number(v.lat);
      const lng = Number(v.lng);
      if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        const resolved: WorkshopLocation = {
          lat,
          lng,
          name: v.name || DELICIAS_WORKSHOP_COORDS.name,
          address: v.address || DELICIAS_WORKSHOP_COORDS.address,
          googleMapsUrl:
            v.googleMapsUrl || `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`,
          updatedAt: v.updatedAt,
        };
        cacheWorkshopCoords(resolved);
        return resolved;
      }
    }
  } catch (err) {
    console.warn('No se pudo leer workshop_location de Supabase:', err);
  }

  return cached;
}

/**
 * Guarda la ubicación exacta del Taller en Supabase para que rutas y clientes usen el pin real
 */
export async function saveWorkshopLocationInSupabase(
  location: Omit<WorkshopLocation, 'googleMapsUrl'> & { googleMapsUrl?: string }
): Promise<boolean> {
  const normalized: WorkshopLocation = {
    lat: Number(location.lat.toFixed(6)),
    lng: Number(location.lng.toFixed(6)),
    name: location.name || DELICIAS_WORKSHOP_COORDS.name,
    address: location.address || DELICIAS_WORKSHOP_COORDS.address,
    googleMapsUrl:
      location.googleMapsUrl ||
      `https://www.google.com/maps?q=${location.lat.toFixed(6)},${location.lng.toFixed(6)}`,
    updatedAt: new Date().toISOString(),
  };

  cacheWorkshopCoords(normalized);

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client.from('configuracion').upsert(
      {
        clave: WORKSHOP_LOCATION_CONFIG_KEY,
        valor: normalized,
        updated_at: normalized.updatedAt,
      },
      { onConflict: 'clave' }
    );
    return !error;
  } catch (err) {
    console.warn('Error guardando workshop_location en Supabase:', err);
    return false;
  }
}

function readLocalDeliveryMetaMap(): Record<string, OrderDeliveryTrackingMeta> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DELIVERY_META_LOCAL_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {};
}

function writeLocalDeliveryMetaMap(map: Record<string, OrderDeliveryTrackingMeta>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DELIVERY_META_LOCAL_KEY, JSON.stringify(map));
  } catch {}
}

/**
 * Descarga el mapa de fotos y verificaciones PIN de entregas desde Supabase
 */
export async function fetchAllDeliveryMetaFromSupabase(): Promise<
  Record<string, OrderDeliveryTrackingMeta>
> {
  const localMap = readLocalDeliveryMetaMap();
  const client = getSupabaseClient();
  if (!client) return localMap;

  try {
    const { data: row } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', DELIVERY_META_CONFIG_KEY)
      .maybeSingle();

    const remoteVal =
      row?.valor && typeof row.valor === 'object' ? (row.valor as Record<string, OrderDeliveryTrackingMeta>) : {};

    const merged: Record<string, OrderDeliveryTrackingMeta> = { ...localMap };
    Object.entries(remoteVal).forEach(([k, v]) => {
      merged[k] = { ...(merged[k] || {}), ...v };
    });

    writeLocalDeliveryMetaMap(merged);
    return merged;
  } catch (err) {
    console.warn('Error cargando delivery_tracking_meta:', err);
    return localMap;
  }
}

/**
 * Consulta la metadata de verificación (fotos de salida/entrega y PIN) para un pedido específico
 */
export async function fetchOrderDeliveryMetaFromSupabase(
  pedidoId: number
): Promise<OrderDeliveryTrackingMeta | null> {
  const map = await fetchAllDeliveryMetaFromSupabase();
  return map[String(pedidoId)] || null;
}

/**
 * Guarda/actualiza la metadata de verificación (fotos de salida/entrega, PIN verificado, alertas) de un pedido
 */
export async function saveOrderDeliveryMetaInSupabase(
  pedidoId: number,
  patch: Partial<OrderDeliveryTrackingMeta>
): Promise<OrderDeliveryTrackingMeta | null> {
  const key = String(pedidoId);
  const nowIso = new Date().toISOString();
  const localMap = readLocalDeliveryMetaMap();
  const nextEntry: OrderDeliveryTrackingMeta = {
    ...(localMap[key] || { pedidoId }),
    ...patch,
    pedidoId,
    updatedAt: nowIso,
  };
  localMap[key] = nextEntry;
  writeLocalDeliveryMetaMap(localMap);

  const client = getSupabaseClient();
  if (!client) return nextEntry;

  try {
    const { data: row } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', DELIVERY_META_CONFIG_KEY)
      .maybeSingle();

    const remoteMap: Record<string, OrderDeliveryTrackingMeta> =
      row?.valor && typeof row.valor === 'object' ? { ...row.valor } : {};

    remoteMap[key] = {
      ...(remoteMap[key] || { pedidoId }),
      ...patch,
      pedidoId,
      updatedAt: nowIso,
    };

    // Mantener el documento compacto conservando los últimos 120 pedidos con metadata
    const entries = Object.entries(remoteMap);
    if (entries.length > 120) {
      entries.sort((a, b) =>
        String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || ''))
      );
      const trimmed = Object.fromEntries(entries.slice(0, 120));
      writeLocalDeliveryMetaMap(trimmed);
      await client.from('configuracion').upsert(
        {
          clave: DELIVERY_META_CONFIG_KEY,
          valor: trimmed,
          updated_at: nowIso,
        },
        { onConflict: 'clave' }
      );
      return trimmed[key] || nextEntry;
    }

    writeLocalDeliveryMetaMap(remoteMap);
    await client.from('configuracion').upsert(
      {
        clave: DELIVERY_META_CONFIG_KEY,
        valor: remoteMap,
        updated_at: nowIso,
      },
      { onConflict: 'clave' }
    );
    return remoteMap[key];
  } catch (err) {
    console.warn('Error guardando delivery_tracking_meta en Supabase:', err);
    return nextEntry;
  }
}

/**
 * Sube una foto de verificación de pastel (antes de salir o al entregar) a Supabase Storage
 * con compresión automática y respaldo DataURL si Storage no está configurado.
 */
export async function uploadDeliveryPhotoToSupabase(
  file: File,
  pedidoId: number,
  tipo: 'salida' | 'entrega'
): Promise<{
  success: boolean;
  url?: string;
  error?: string;
}> {
  let uploadBlob: Blob = file;
  let finalMime = file.type || 'image/jpeg';

  try {
    if (file.type.startsWith('image/')) {
      uploadBlob = await compressReceiptImage(file);
      finalMime = 'image/jpeg';
    }
  } catch {
    uploadBlob = file;
  }

  const client = getSupabaseClient();
  const storagePath = `delivery/pedido_${pedidoId}/${tipo}_${Date.now()}.jpg`;

  if (client) {
    try {
      const { error: uploadErr } = await client.storage
        .from(COMPROBANTES_BUCKET)
        .upload(storagePath, uploadBlob, {
          contentType: finalMime,
          upsert: false,
        });

      if (!uploadErr) {
        const { data: pubData } = client.storage
          .from(COMPROBANTES_BUCKET)
          .getPublicUrl(storagePath);
        if (pubData?.publicUrl) {
          return { success: true, url: pubData.publicUrl };
        }
      }
    } catch (err) {
      console.warn('Storage no disponible para foto de delivery, usando fallback comprimido:', err);
    }
  }

  try {
    const dataUrl = await blobToDataUrl(uploadBlob);
    return { success: true, url: dataUrl };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'No se pudo procesar la fotografía.',
    };
  }
}

// ============================================================================
// CONFIGURACIÓN DE TARIFAS DE DELIVERY POR KILÓMETRO (DISTANCIA TALLER -> CLIENTE)
// ============================================================================

const DELIVERY_PRICING_CONFIG_KEY = 'delivery_pricing_config';

export async function fetchDeliveryPricingConfigFromSupabase(): Promise<DeliveryPricingConfig> {
  const cached = getSavedDeliveryPricingConfig();
  const client = getSupabaseClient();
  if (!client) return cached;

  try {
    const { data: row } = await client
      .from('configuracion')
      .select('valor')
      .eq('clave', DELIVERY_PRICING_CONFIG_KEY)
      .maybeSingle();

    const v = row?.valor;
    if (v && typeof v === 'object') {
      const resolved: DeliveryPricingConfig = {
        tarifaBase: Math.max(0, Number(v.tarifaBase ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaBase)),
        kmIncluidos: Math.max(0, Number(v.kmIncluidos ?? DEFAULT_DELIVERY_PRICING_CONFIG.kmIncluidos)),
        precioPorKm: Math.max(0, Number(v.precioPorKm ?? DEFAULT_DELIVERY_PRICING_CONFIG.precioPorKm)),
        redondeoMultiplo: Math.max(
          1,
          Number(v.redondeoMultiplo ?? DEFAULT_DELIVERY_PRICING_CONFIG.redondeoMultiplo)
        ),
        tarifaMinima: Math.max(
          0,
          Number(v.tarifaMinima ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaMinima)
        ),
        tarifaMaximaSantoDomingo: Math.max(
          0,
          Number(v.tarifaMaximaSantoDomingo ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaMaximaSantoDomingo)
        ),
        updatedAt: v.updatedAt,
      };
      cacheDeliveryPricingConfig(resolved);
      return resolved;
    }
  } catch (err) {
    console.warn('No se pudo cargar delivery_pricing_config de Supabase:', err);
  }

  return cached;
}

export async function saveDeliveryPricingConfigInSupabase(
  config: DeliveryPricingConfig
): Promise<boolean> {
  const normalized: DeliveryPricingConfig = {
    tarifaBase: Math.max(0, Number(config.tarifaBase) || 0),
    kmIncluidos: Math.max(0, Number(config.kmIncluidos) || 0),
    precioPorKm: Math.max(0, Number(config.precioPorKm) || 0),
    redondeoMultiplo: Math.max(1, Number(config.redondeoMultiplo) || 25),
    tarifaMinima: Math.max(0, Number(config.tarifaMinima) || 0),
    tarifaMaximaSantoDomingo: Math.max(
      0,
      Number(config.tarifaMaximaSantoDomingo ?? DEFAULT_DELIVERY_PRICING_CONFIG.tarifaMaximaSantoDomingo)
    ),
    updatedAt: new Date().toISOString(),
  };

  cacheDeliveryPricingConfig(normalized);

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client.from('configuracion').upsert(
      {
        clave: DELIVERY_PRICING_CONFIG_KEY,
        valor: normalized,
        updated_at: normalized.updatedAt,
      },
      { onConflict: 'clave' }
    );
    return !error;
  } catch (err) {
    console.warn('Error guardando delivery_pricing_config en Supabase:', err);
    return false;
  }
}
