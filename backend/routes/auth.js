const router  = require('express').Router();
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const crypto  = require('crypto');
const supabase = require('../db/supabase');
const { enviarCorreo, correoConfigurado } = require('../utils/mailer');
const { esCorreoValido, MSG_CORREO } = require('../utils/validacion');
const { verificarToken } = require('../middleware/auth');

// GET /api/auth/sesion — ¿la sesión sigue siendo válida? (lo consulta el frontend)
router.get('/sesion', verificarToken, (req, res) => res.json({ ok: true }));

// POST /api/auth/logout — libera la sesión para que no quede "ocupada"
router.post('/logout', verificarToken, async (req, res) => {
  if (req.usuario.sid) {
    await supabase.from('usuarios').update({ sesion_id: null })
      .eq('id_usuario', req.usuario.id).eq('sesion_id', req.usuario.sid);
  }
  res.json({ ok: true });
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { correo, password } = req.body;
  if (typeof correo !== 'string' || typeof password !== 'string' || !correo || !password)
    return res.status(400).json({ error: 'Correo y contraseña requeridos' });

  // El correo se usa tal cual: con un espacio (al inicio, al final o en medio)
  // no es el mismo correo y no entra. No se recorta.
  if (/\s/.test(correo))
    return res.status(400).json({ error: 'El correo no puede tener espacios' });

  const { data: usuario, error } = await supabase
    .from('usuarios')
    .select('id_usuario, nombre, correo, password_hash, activo, roles(nombre)')
    .eq('correo', correo.toLowerCase())
    .single();

  if (error || !usuario)
    return res.status(401).json({ error: 'Credenciales incorrectas' });

  if (!usuario.activo)
    return res.status(403).json({ error: 'Cuenta desactivada' });

  const coincide = await bcrypt.compare(password, usuario.password_hash);
  if (!coincide)
    return res.status(401).json({ error: 'Credenciales incorrectas' });

  // Sesión única: cada login genera un id de sesión nuevo y lo guarda en el
  // usuario. El token anterior (otro navegador u otro equipo) deja de servir,
  // porque verificarToken exige que el id del token sea el guardado.
  let sid = crypto.randomUUID();
  const { error: errSid } = await supabase
    .from('usuarios').update({ sesion_id: sid }).eq('id_usuario', usuario.id_usuario);
  if (errSid) {
    // Falta correr backend/migracion-sesion-unica.sql: se entra sin sesión única
    console.warn('[Auth] No se pudo guardar sesion_id:', errSid.message);
    sid = undefined;
  }

  const token = jwt.sign(
    {
      id: usuario.id_usuario,
      nombre: usuario.nombre,
      correo: usuario.correo,
      rol: usuario.roles.nombre,
      ...(sid ? { sid } : {})
    },
    process.env.JWT_SECRET,
    { expiresIn: '30m' }
  );

  res.json({
    token,
    usuario: {
      id: usuario.id_usuario,
      nombre: usuario.nombre,
      correo: usuario.correo,
      rol: usuario.roles.nombre
    }
  });
});

// POST /api/auth/registro (solo admin crea usuarios)
// ── Reclamar una cuenta de cliente invitado ──────────────────
// Un invitado (agendó sin registrarse) no tiene contraseña utilizable. Si
// después quiere su cuenta, se la damos verificando el teléfono que dejó.
// Solo aplica a usuarios con es_invitado = true: una cuenta real nunca se
// puede tomar por este camino.
const soloDigitos = (t) => String(t || '').replace(/\D/g, '');

async function intentarReclamarInvitado({ correo, password_hash, nombre, telefono }) {
  const { data: usuario } = await supabase
    .from('usuarios').select('id_usuario, nombre, correo, id_rol, es_invitado')
    .eq('correo', correo).maybeSingle();

  // Sin columna es_invitado (migración no corrida) o cuenta real: no se reclama.
  if (!usuario || usuario.es_invitado !== true)
    return { ok: false, respuesta: { error: 'Correo ya registrado' } };

  const { data: cliente } = await supabase
    .from('clientes').select('id_cliente, telefono').eq('id_usuario', usuario.id_usuario).maybeSingle();

  const tel = soloDigitos(telefono);
  if (!tel)
    return {
      ok: false,
      respuesta: {
        error: 'Ya agendaste una cita con ese correo. Para activar tu cuenta, escribí el teléfono que dejaste al agendar.',
        requiere_telefono: true
      }
    };

  if (!cliente || soloDigitos(cliente.telefono) !== tel)
    return {
      ok: false,
      respuesta: {
        error: 'El teléfono no coincide con el que dejaste al agendar. Revisalo o llamá al taller.',
        requiere_telefono: true
      }
    };

  // Coincide: se le pone la contraseña y deja de ser invitado.
  const cambios = { password_hash, nombre: nombre || usuario.nombre, es_invitado: false };
  let error;
  ({ error } = await supabase.from('usuarios').update(cambios).eq('id_usuario', usuario.id_usuario));
  if (error && /es_invitado/i.test(error.message || '')) {
    const { es_invitado, ...sinFlag } = cambios;
    ({ error } = await supabase.from('usuarios').update(sinFlag).eq('id_usuario', usuario.id_usuario));
  }
  if (error) return { ok: false, respuesta: { error: 'No se pudo activar la cuenta' } };

  return {
    ok: true,
    usuario: {
      id_usuario: usuario.id_usuario,
      nombre: nombre || usuario.nombre,
      correo: usuario.correo,
      reclamada: true,
      mensaje: 'Cuenta activada. Conservás tu vehículo y tus citas anteriores.'
    }
  };
}

router.post('/registro', async (req, res) => {
  const { nombre, correo, password, id_rol } = req.body;
  if (!nombre || !correo || !password || !id_rol)
    return res.status(400).json({ error: 'Todos los campos son requeridos' });

  if (!esCorreoValido(correo))
    return res.status(400).json({ error: MSG_CORREO });

  if (password.length < 8)
    return res.status(400).json({ error: 'Contraseña mínimo 8 caracteres' });

  const hash = await bcrypt.hash(password, 10);

  const { data, error } = await supabase
    .from('usuarios')
    .insert({ nombre, correo: correo.toLowerCase().trim(), password_hash: hash, id_rol })
    .select('id_usuario, nombre, correo')
    .single();

  if (error) {
    if (error.code === '23505') {
      // El correo ya existe. Puede ser un CLIENTE INVITADO: alguien que
      // agendó sin cuenta dejando ese correo. En ese caso puede "reclamar"
      // su cuenta y conservar su vehículo y su historial, verificando con el
      // teléfono que dejó al agendar (no se usa el correo para verificar
      // porque justamente puede no llegarle).
      const reclamada = await intentarReclamarInvitado({
        correo: correo.toLowerCase().trim(),
        password_hash: hash,
        nombre,
        telefono: req.body.telefono
      });
      if (reclamada.ok) return res.status(200).json(reclamada.usuario);
      return res.status(409).json(reclamada.respuesta);
    }
    return res.status(500).json({ error: 'Error al crear usuario' });
  }

  // Si es rol cliente (id_rol=3), crear automáticamente su perfil en clientes
  if (parseInt(id_rol) === 3) {
    await supabase.from('clientes').insert({ id_usuario: data.id_usuario });
  }

  res.status(201).json(data);
});

// POST /api/auth/recuperar — solicitar recuperación de contraseña
// Genera un token JWT de un solo propósito (expira en 1h). En MODO DEMO
// se devuelve el token en la respuesta y se imprime en consola; en producción
// se enviaría por correo y NO se devolvería.
router.post('/recuperar', async (req, res) => {
  const { correo } = req.body;
  if (!correo) return res.status(400).json({ error: 'Correo requerido' });

  const { data: usuario } = await supabase
    .from('usuarios')
    .select('id_usuario, nombre, activo')
    .eq('correo', correo.toLowerCase().trim())
    .single();

  // Respuesta genérica: no revelamos si el correo existe (buena práctica)
  const respuestaGenerica = { mensaje: 'Si el correo está registrado, se generó un enlace de recuperación.' };

  if (!usuario || !usuario.activo) {
    return res.json(respuestaGenerica);
  }

  const token = jwt.sign(
    { id: usuario.id_usuario, tipo: 'reset' },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

  // Construir el enlace de restablecimiento
  const base   = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const enlace = `${base}/reset.html?token=${token}`;

  // Si el correo está configurado (SMTP), lo enviamos de verdad
  if (correoConfigurado()) {
    try {
      await enviarCorreo({
        para: correo,
        asunto: 'Recuperación de contraseña · Lubricentro Villagra',
        html: `
          <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;color:#0f172a;">
            <h2 style="color:#1e3a8a;">Lubricentro Villagra</h2>
            <p>Hola ${usuario.nombre},</p>
            <p>Recibimos una solicitud para restablecer tu contraseña. Hacé clic en el botón para crear una nueva (el enlace vence en 1 hora):</p>
            <p style="text-align:center;margin:26px 0;">
              <a href="${enlace}" style="background:#2563eb;color:#fff;text-decoration:none;padding:13px 26px;border-radius:10px;font-weight:700;display:inline-block;">Restablecer contraseña</a>
            </p>
            <p style="font-size:0.85rem;color:#64748b;">Si el botón no funciona, copiá y pegá este enlace en tu navegador:<br>
              <a href="${enlace}" style="color:#2563eb;word-break:break-all;">${enlace}</a></p>
            <p style="font-size:0.85rem;color:#64748b;">Si no solicitaste esto, ignorá este correo; tu contraseña no cambiará.</p>
          </div>`
      });
      return res.json({ mensaje: 'Si el correo está registrado, te enviamos un enlace para restablecer la contraseña. Revisá tu bandeja de entrada (y spam).' });
    } catch (e) {
      console.error('[Error enviando correo de recuperación]', e.message);
      // Si falla el envío, seguimos en modo demo para no bloquear al usuario.
    }
  }

  // MODO DEMO (sin SMTP o si falló el envío): devolvemos el token para mostrar el enlace en pantalla.
  console.log(`\n[RECUPERAR CONTRASEÑA] ${usuario.nombre} (${correo})`);
  console.log(`  Enlace (válido 1h): ${enlace}\n`);
  res.json({ ...respuestaGenerica, demo: true, token });
});

// POST /api/auth/reset — establecer nueva contraseña con el token
router.post('/reset', async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password)
    return res.status(400).json({ error: 'Token y nueva contraseña son requeridos' });
  if (password.length < 8)
    return res.status(400).json({ error: 'La contraseña debe tener mínimo 8 caracteres' });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(400).json({ error: 'El enlace es inválido o expiró. Solicita uno nuevo.' });
  }
  if (payload.tipo !== 'reset')
    return res.status(400).json({ error: 'Token no válido para esta acción' });

  const hash = await bcrypt.hash(password, 10);

  // Si era un cliente "invitado" (agendó sin registrarse y dejó su correo),
  // al fijar contraseña reclama la cuenta y deja de ser invitado.
  let { error } = await supabase
    .from('usuarios')
    .update({ password_hash: hash, es_invitado: false })
    .eq('id_usuario', payload.id);
  if (error && (error.code === 'PGRST204' || /es_invitado/i.test(error.message || ''))) {
    ({ error } = await supabase
      .from('usuarios')
      .update({ password_hash: hash })
      .eq('id_usuario', payload.id));
  }

  if (error) return res.status(500).json({ error: 'No se pudo actualizar la contraseña' });
  res.json({ mensaje: 'Contraseña actualizada. Ya puedes iniciar sesión.' });
});

module.exports = router;
