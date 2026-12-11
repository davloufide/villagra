const jwt = require('jsonwebtoken');
const supabase = require('../db/supabase');

// Además de la firma del token, revisa en la BD que la cuenta siga activa: así
// al desactivar a alguien su sesión abierta deja de servir de inmediato.
async function verificarToken(req, res, next) {
  const header = req.headers['authorization'];
  if (!header) return res.status(401).json({ error: 'Token requerido' });

  const token = header.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Formato: Bearer <token>' });

  try {
    req.usuario = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Token inválido o expirado' });
  }

  let data, error;
  try {
    ({ data, error } = await supabase
      .from('usuarios').select('activo, sesion_id').eq('id_usuario', req.usuario.id).maybeSingle());
    // Sin la columna sesion_id (migración no corrida) se revisa solo "activo"
    if (error && /sesion_id/i.test(error.message || '')) {
      ({ data, error } = await supabase
        .from('usuarios').select('activo').eq('id_usuario', req.usuario.id).maybeSingle());
    }
  } catch (e) { error = e; }

  // Un fallo de la BD no es una sesión inválida: no se saca al usuario por eso
  if (error) return res.status(503).json({ error: 'No se pudo verificar la sesión. Intentá de nuevo.' });
  if (!data?.activo)
    return res.status(401).json({ error: 'Tu cuenta fue desactivada', codigo: 'CUENTA_DESACTIVADA' });

  // Sesión única: si la cuenta inició sesión en otro lado, este token ya no vale
  if (data.sesion_id && req.usuario.sid !== data.sesion_id)
    return res.status(401).json({
      error: 'Se inició sesión con esta cuenta en otro dispositivo',
      codigo: 'SESION_REEMPLAZADA'
    });

  next();
}

function soloRol(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.usuario.rol)) {
      return res.status(403).json({ error: 'Sin permiso para esta acción' });
    }
    next();
  };
}

module.exports = { verificarToken, soloRol };
