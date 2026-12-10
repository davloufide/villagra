-- ─────────────────────────────────────────────────────────────
-- Migración: horas disponibles por día para las citas
-- (2026-12-10). Correr UNA vez en el SQL Editor de Supabase.
-- ─────────────────────────────────────────────────────────────

-- 1) Horas que el admin ofrece en un día concreto. Si un día no tiene fila,
--    se usa el horario normal del taller (ver backend/utils/horarios.js).
CREATE TABLE IF NOT EXISTS horas_cita (
  fecha          DATE PRIMARY KEY,
  horas          TEXT[] NOT NULL,
  actualizado_en TIMESTAMPTZ DEFAULT NOW()
);

-- 2) Día y hora que pidió el cliente. Va aparte de fecha_estimada_entrega
--    porque esa fecha la puede cambiar el taller.
ALTER TABLE mantenimientos ADD COLUMN IF NOT EXISTS fecha_cita DATE;
ALTER TABLE mantenimientos ADD COLUMN IF NOT EXISTS hora_cita  VARCHAR(5);

-- 3) Una sola cita por hora, aunque dos personas la pidan al mismo tiempo.
--    Al cancelar un mantenimiento, su hora vuelve a quedar libre.
CREATE UNIQUE INDEX IF NOT EXISTS ux_cita_fecha_hora
  ON mantenimientos (fecha_cita, hora_cita)
  WHERE hora_cita IS NOT NULL AND estado <> 'cancelado';

-- Que la API de Supabase reconozca los cambios de inmediato
NOTIFY pgrst, 'reload schema';
