const router   = require('express').Router();
const supabase = require('../db/supabase');
const { verificarToken, soloRol } = require('../middleware/auth');
const { hoyCR, esFechaValida } = require('../utils/fechas');
const { HORAS_POSIBLES, MSG_MIGRACION, horasPorDefecto, faltaMigracion } = require('../utils/horarios');

// GET /api/dias-bloqueados — lista de días no disponibles.
// Cualquier rol autenticado la lee (el cliente la necesita para pintar el
// calendario). Opcional: ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
router.get('/', verificarToken, async (req, res) => {
  let q = supabase.from('dias_bloqueados').select('fecha, motivo').order('fecha');
  const { desde, hasta } = req.query;
  if (desde) q = q.gte('fecha', desde);
  if (hasta) q = q.lte('fecha', hasta);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data ?? []);
});

// POST /api/dias-bloqueados — bloquear un día (admin). Body { fecha, motivo? }
router.post('/', verificarToken, soloRol('administrador'), async (req, res) => {
  const { fecha, motivo } = req.body;
  if (!fecha) return res.status(400).json({ error: 'La fecha es requerida' });
  const { data, error } = await supabase
    .from('dias_bloqueados').insert({ fecha, motivo: motivo || null }).select().single();
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ese día ya está marcado como no disponible' });
    return res.status(500).json({ error: error.message });
  }
  res.status(201).json(data);
});

// DELETE /api/dias-bloqueados/:fecha — volver a habilitar un día (admin)
router.delete('/:fecha', verificarToken, soloRol('administrador'), async (req, res) => {
  const { error } = await supabase.from('dias_bloqueados').delete().eq('fecha', req.params.fecha);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// GET /api/dias-bloqueados/horas/:fecha — horas de un día (admin): las que se
// ofrecen y las que ya tienen cita, con los datos de quién la pidió.
router.get('/horas/:fecha', verificarToken, soloRol('administrador'), async (req, res) => {
  const { fecha } = req.params;
  if (!esFechaValida(fecha)) return res.status(400).json({ error: 'La fecha no es válida' });

  const [bloq, conf, citas] = await Promise.all([
    supabase.from('dias_bloqueados').select('fecha').eq('fecha', fecha).maybeSingle(),
    supabase.from('horas_cita').select('horas').eq('fecha', fecha).maybeSingle(),
    supabase.from('mantenimientos')
      .select('id_mantenimiento, hora_cita, estado_cita, vehiculos(placa, clientes(usuarios(nombre)))')
      .eq('fecha_cita', fecha).not('hora_cita', 'is', null).neq('estado', 'cancelado').order('hora_cita')
  ]);
  const error = [bloq, conf, citas].map(r => r.error).find(e => e && !faltaMigracion(e));
  if (error) return res.status(500).json({ error: error.message });

  res.json({
    fecha,
    bloqueado: !!bloq.data,
    posibles: HORAS_POSIBLES,
    horas: conf.data?.horas ?? horasPorDefecto(fecha),
    citas: (citas.data ?? []).map(c => ({
      hora: c.hora_cita, numero: c.id_mantenimiento, estado_cita: c.estado_cita,
      placa: c.vehiculos?.placa ?? null, cliente: c.vehiculos?.clientes?.usuarios?.nombre ?? null
    }))
  });
});

// PUT /api/dias-bloqueados/horas/:fecha — definir las horas de un día (admin)
// Body { horas: ['08:00', ...] }. Las citas ya pedidas no se tocan.
router.put('/horas/:fecha', verificarToken, soloRol('administrador'), async (req, res) => {
  const { fecha } = req.params;
  if (!esFechaValida(fecha)) return res.status(400).json({ error: 'La fecha no es válida' });
  if (fecha < hoyCR()) return res.status(400).json({ error: 'No se pueden cambiar las horas de un día que ya pasó' });

  const pedidas = Array.isArray(req.body.horas) ? req.body.horas : null;
  if (!pedidas || pedidas.some(h => !HORAS_POSIBLES.includes(h)))
    return res.status(400).json({ error: 'La lista de horas no es válida' });
  if (!pedidas.length)
    return res.status(400).json({ error: 'Elegí al menos una hora. Si no vas a atender ese día, bloquealo.' });

  const horas = HORAS_POSIBLES.filter(h => pedidas.includes(h));   // ordenadas y sin repetir
  const { error } = await supabase
    .from('horas_cita').upsert({ fecha, horas, actualizado_en: new Date().toISOString() }, { onConflict: 'fecha' });
  if (error) return res.status(faltaMigracion(error) ? 503 : 500).json({ error: faltaMigracion(error) ? MSG_MIGRACION : error.message });
  res.json({ fecha, horas });
});

module.exports = router;
