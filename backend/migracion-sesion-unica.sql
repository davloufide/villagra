-- ─────────────────────────────────────────────────────────────
-- Migración: una sola sesión activa por usuario (2026-12-10)
-- Correr UNA vez en el SQL Editor de Supabase.
-- ─────────────────────────────────────────────────────────────
-- Cada login guarda aquí un id de sesión nuevo; el token de cualquier
-- sesión anterior de esa cuenta deja de servir y ese navegador vuelve
-- al login. Sin esta columna el sistema funciona, pero permite varias
-- sesiones a la vez.
ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS sesion_id TEXT;
