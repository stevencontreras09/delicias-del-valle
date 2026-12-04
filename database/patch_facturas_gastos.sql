-- ==============================================================================
-- DELICIAS DEL VALLE - MÓDULO DE REGISTRO DE FACTURAS DE COMPRA Y CLASIFICACIÓN FISCAL
-- Compatible con normativa DGII República Dominicana (NCF / e-CF / Formato 606)
-- ==============================================================================
-- INSTRUCCIONES:
-- Ejecuta este script completo en el SQL Editor de tu proyecto Supabase.
-- Incluye:
--   1. Tabla de Proveedores (autocompletado de RNC, NCF habitual y categoría)
--   2. Tabla de Facturas de Compra y Gastos (Reportables vs No Reportables)
--   3. Índices de rendimiento y control de duplicados NCF
--   4. Bucket de Supabase Storage 'comprobantes-gastos' para fotos y PDFs
--   5. Políticas RLS y soporte opcional de Realtime
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. TABLA DE PROVEEDORES
CREATE TABLE IF NOT EXISTS public.proveedores (
  id BIGSERIAL PRIMARY KEY,
  nombre VARCHAR(180) NOT NULL,
  rnc_cedula VARCHAR(30),
  tipo_comprobante_habitual VARCHAR(60) DEFAULT 'Crédito Fiscal',
  categoria_gasto_habitual VARCHAR(60) DEFAULT '09_costo_venta',
  telefono VARCHAR(30),
  notas TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proveedores_nombre ON public.proveedores (LOWER(nombre));
CREATE INDEX IF NOT EXISTS idx_proveedores_rnc ON public.proveedores (rnc_cedula);

-- 2. TABLA DE FACTURAS DE COMPRA Y GASTOS
CREATE TABLE IF NOT EXISTS public.facturas_gastos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha_emision DATE NOT NULL DEFAULT CURRENT_DATE,
  fecha_pago DATE,
  proveedor_id BIGINT REFERENCES public.proveedores(id) ON DELETE SET NULL,
  proveedor_nombre VARCHAR(180) NOT NULL,
  proveedor_rnc_cedula VARCHAR(30),
  monto_subtotal DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (monto_subtotal >= 0),
  monto_itbis DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (monto_itbis >= 0),
  monto_total DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (monto_total >= 0),
  tipo_comprobante VARCHAR(60) NOT NULL DEFAULT 'Crédito Fiscal',
  ncf VARCHAR(30),
  categoria_gasto VARCHAR(60) NOT NULL DEFAULT '09_costo_venta',
  forma_pago VARCHAR(40) NOT NULL DEFAULT 'Efectivo',
  es_reportable_fiscal BOOLEAN NOT NULL DEFAULT TRUE,
  motivo_no_reportable VARCHAR(60),
  estado_contable VARCHAR(40) NOT NULL DEFAULT 'Borrador'
    CHECK (estado_contable IN ('Borrador', 'Listo para Contable', 'Enviado a Contable')),
  comprobante_url TEXT,
  comprobante_nombre VARCHAR(255),
  comprobante_mime VARCHAR(100),
  notas_internas TEXT,
  lote_envio_id VARCHAR(60),
  fecha_envio_contable TIMESTAMPTZ,
  origen_bazaar_id VARCHAR(100),
  origen_bazaar_gasto_id VARCHAR(100),
  registrado_por VARCHAR(120),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_facturas_gastos_fecha ON public.facturas_gastos (fecha_emision DESC);
CREATE INDEX IF NOT EXISTS idx_facturas_gastos_fiscal ON public.facturas_gastos (es_reportable_fiscal, estado_contable);
CREATE INDEX IF NOT EXISTS idx_facturas_gastos_lote ON public.facturas_gastos (lote_envio_id);
CREATE INDEX IF NOT EXISTS idx_facturas_gastos_ncf ON public.facturas_gastos (proveedor_rnc_cedula, ncf)
  WHERE ncf IS NOT NULL AND TRIM(ncf) <> '';

-- 3. TRIGGER DE UPDATED_AT AUTOMÁTICO
CREATE OR REPLACE FUNCTION public.set_updated_at_facturas_gastos()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_proveedores_updated_at ON public.proveedores;
CREATE TRIGGER trg_proveedores_updated_at
  BEFORE UPDATE ON public.proveedores
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at_facturas_gastos();

DROP TRIGGER IF EXISTS trg_facturas_gastos_updated_at ON public.facturas_gastos;
CREATE TRIGGER trg_facturas_gastos_updated_at
  BEFORE UPDATE ON public.facturas_gastos
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at_facturas_gastos();

-- 4. ROW LEVEL SECURITY (RLS)
ALTER TABLE public.proveedores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facturas_gastos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "proveedores_select_policy" ON public.proveedores;
DROP POLICY IF EXISTS "proveedores_modify_policy" ON public.proveedores;
CREATE POLICY "proveedores_select_policy" ON public.proveedores FOR SELECT USING (true);
CREATE POLICY "proveedores_modify_policy" ON public.proveedores FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "facturas_gastos_select_policy" ON public.facturas_gastos;
DROP POLICY IF EXISTS "facturas_gastos_modify_policy" ON public.facturas_gastos;
CREATE POLICY "facturas_gastos_select_policy" ON public.facturas_gastos FOR SELECT USING (true);
CREATE POLICY "facturas_gastos_modify_policy" ON public.facturas_gastos FOR ALL USING (true) WITH CHECK (true);

-- 5. SUPABASE STORAGE BUCKET PARA FOTOS Y PDFs DE COMPROBANTES
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'comprobantes-gastos',
  'comprobantes-gastos',
  true,
  10485760, -- 10 MB por archivo
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "comprobantes_gastos_public_read" ON storage.objects;
DROP POLICY IF EXISTS "comprobantes_gastos_public_insert" ON storage.objects;
DROP POLICY IF EXISTS "comprobantes_gastos_public_update" ON storage.objects;
DROP POLICY IF EXISTS "comprobantes_gastos_public_delete" ON storage.objects;

CREATE POLICY "comprobantes_gastos_public_read"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'comprobantes-gastos');

CREATE POLICY "comprobantes_gastos_public_insert"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'comprobantes-gastos');

CREATE POLICY "comprobantes_gastos_public_update"
  ON storage.objects FOR UPDATE
  USING (bucket_id = 'comprobantes-gastos')
  WITH CHECK (bucket_id = 'comprobantes-gastos');

CREATE POLICY "comprobantes_gastos_public_delete"
  ON storage.objects FOR DELETE
  USING (bucket_id = 'comprobantes-gastos');

-- 6. HABILITAR REALTIME (OPCIONAL, TOLERANTE A ERRORES)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.proveedores;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.facturas_gastos;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT 'MIGRACIÓN FACTURAS Y GASTOS FISCALES COMPLETADA' AS status;
