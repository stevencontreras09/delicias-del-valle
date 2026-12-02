-- =============================================================================
-- Migración de Numeración Corporativa Delicias del Valle
-- Cotizaciones: COT-YYYY-NNN -> DV-NNN
-- Facturas / Pedidos: FAC-YYYY-NNN -> DVF-NNN (Bazar: BAZAR-...-NNN -> DVB-NNN)
-- =============================================================================

-- 1. Actualizar códigos de cotizaciones existentes
UPDATE public.cotizaciones
SET codigo = 'DV-' || LPAD((regexp_match(codigo, '(\d+)$'))[1], 3, '0')
WHERE codigo ~* '^COT-(?:\d{4}-)?\d+$';

-- 2. Actualizar números de factura de pedidos existentes
UPDATE public.pedidos
SET numero_factura = 'DVF-' || LPAD((regexp_match(numero_factura, '(\d+)$'))[1], 3, '0')
WHERE numero_factura ~* '^(?:FAC|PED)-(?:\d{4}-)?\d+$';

UPDATE public.pedidos
SET numero_factura = 'DVB-' || LPAD((regexp_match(numero_factura, '(\d+)$'))[1], 3, '0')
WHERE numero_factura ~* '^BAZAR-\d+-\d+$';

-- 3. Actualizar referencias históricas en tabla de pagos
UPDATE public.pagos
SET
  referencia = regexp_replace(
    regexp_replace(COALESCE(referencia, ''), 'COT-(?:\d{4}-)?(\d+)', 'DV-\1', 'gi'),
    'FAC-(?:\d{4}-)?(\d+)', 'DVF-\1', 'gi'
  ),
  numero_referencia = regexp_replace(
    regexp_replace(COALESCE(numero_referencia, ''), 'COT-(?:\d{4}-)?(\d+)', 'DV-\1', 'gi'),
    'FAC-(?:\d{4}-)?(\d+)', 'DVF-\1', 'gi'
  )
WHERE referencia ~* '(?:COT|FAC)-' OR numero_referencia ~* '(?:COT|FAC)-';
