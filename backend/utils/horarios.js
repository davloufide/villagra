// Horas disponibles para citas.
// - El admin define las horas de cada día (tabla horas_cita).
// - Un día sin definir usa el horario normal del taller.
// - Cada hora admite una sola cita; si se cancela, la hora se libera.
const supabase = require('../db/supabase');
const { hoyCR, esFechaValida } = require('./fechas');

const rango = (desde, hasta) =>
  Array.from({ length: hasta - desde + 1 }, (_, i) => `${String(desde + i).padStart(2, '0')}:00`);

// Horas que el admin puede ofrecer
const HORAS_POSIBLES = rango(6, 18);

const DIAS_A_FUTURO = 365;   // hasta cuándo se puede pedir cita
const MSG_MIGRACION = 'Falta correr la migración migracion-horas-cita.sql en Supabase';
const MSG_HORA_OCUPADA = 'Esa hora ya no está disponible. Elige otra.';

// Horario normal: L-V 7:00 a 16:30 (última cita 15:00), sáb. 7:00 a 15:00
// (última 14:00), domingo cerrado.
function horasPorDefecto(fecha) {
  const dia = new Date(`${fecha}T00:00:00Z`).getUTCDay();
  if (dia === 0) return [];
  return rango(7, dia === 6 ? 14 : 15);
}

// La tabla o las columnas nuevas todavía no existen en la BD
const faltaMigracion = (e) => !!e && (
  ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(e.code) || /horas_cita|hora_cita|fecha_cita/i.test(e.message || ''));

const sumarDias = (fecha, n) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const horaActualCR = () => new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString().slice(11, 16);

// Filas de una consulta; sin la migración se trabaja como si no hubiera ninguna
async function filas(consulta) {
  const { data, error } = await consulta;
  if (error && !faltaMigracion(error)) throw new Error(error.message);
  return data ?? [];
}

// Bloqueos, horas definidas y horas ocupadas entre dos fechas (inclusive)
async function cargarAgenda(desde, hasta) {
  const [bloq, conf, citas] = await Promise.all([
    filas(supabase.from('dias_bloqueados').select('fecha').gte('fecha', desde).lte('fecha', hasta)),
    filas(supabase.from('horas_cita').select('fecha, horas').gte('fecha', desde).lte('fecha', hasta)),
    filas(supabase.from('mantenimientos').select('fecha_cita, hora_cita')
      .gte('fecha_cita', desde).lte('fecha_cita', hasta).not('hora_cita', 'is', null).neq('estado', 'cancelado'))
  ]);
  const ocupadas = new Map();
  citas.forEach(c => ocupadas.set(c.fecha_cita, [...(ocupadas.get(c.fecha_cita) ?? []), c.hora_cita]));
  return {
    bloqueados: new Set(bloq.map(b => b.fecha)),
    definidas: new Map(conf.map(c => [c.fecha, c.horas ?? []])),
    ocupadas
  };
}

function libresDe(agenda, fecha) {
  const hoy = hoyCR();
  if (fecha < hoy || agenda.bloqueados.has(fecha)) return [];
  const tomadas = agenda.ocupadas.get(fecha) ?? [];
  const ahora = horaActualCR();
  return (agenda.definidas.get(fecha) ?? horasPorDefecto(fecha))
    .filter(h => !tomadas.includes(h) && (fecha > hoy || h > ahora));
}

// Horas que el cliente puede elegir en un día
async function horasLibres(fecha) {
  return libresDe(await cargarAgenda(fecha, fecha), fecha);
}

// Días sin ninguna hora libre (bloqueados, cerrados o llenos), para el calendario
async function diasNoDisponibles() {
  const hoy = hoyCR();
  const agenda = await cargarAgenda(hoy, sumarDias(hoy, DIAS_A_FUTURO));
  const dias = [];
  for (let i = 0; i <= DIAS_A_FUTURO; i++) {
    const f = sumarDias(hoy, i);
    if (!libresDe(agenda, f).length) dias.push(f);
  }
  return dias;
}

// Valida el día y la hora que pide un cliente: null o { status, error }
async function errorCita(fecha, hora) {
  if (!fecha) return { status: 400, error: 'Elige el día de la cita' };
  if (!esFechaValida(fecha)) return { status: 400, error: 'La fecha de la cita no es válida' };
  if (fecha < hoyCR()) return { status: 400, error: 'La fecha de la cita no puede ser en el pasado' };
  if (fecha > sumarDias(hoyCR(), DIAS_A_FUTURO)) return { status: 400, error: 'Esa fecha está demasiado lejos' };
  if (!hora) return { status: 400, error: 'Elige la hora de la cita' };
  const libres = await horasLibres(fecha);
  if (!libres.length) return { status: 409, error: 'Ese día no está disponible para citas. Elige otra fecha.' };
  if (!libres.includes(hora)) return { status: 409, error: MSG_HORA_OCUPADA };
  return null;
}

// Inserta la solicitud de un cliente con su día y hora. Si otra persona tomó
// la hora un instante antes, el índice único lo detecta (horaOcupada).
async function insertarSolicitud(registro, fecha, hora) {
  let r = await supabase.from('mantenimientos')
    .insert({ ...registro, estado_cita: 'solicitada', fecha_cita: fecha, hora_cita: hora }).select().single();
  // Sin la migración, la hora se anota en las observaciones para no perderla
  if (faltaMigracion(r.error)) {
    const obs = [`Hora solicitada: ${hora}`, registro.observaciones_cliente].filter(Boolean).join(' — ');
    r = await supabase.from('mantenimientos')
      .insert({ ...registro, estado_cita: 'solicitada', observaciones_cliente: obs }).select().single();
  }
  return { ...r, horaOcupada: r.error?.code === '23505' };
}

module.exports = {
  HORAS_POSIBLES, MSG_MIGRACION, MSG_HORA_OCUPADA,
  horasPorDefecto, faltaMigracion, horasLibres, diasNoDisponibles, errorCita, insertarSolicitud
};
