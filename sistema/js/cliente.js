// La relación mantenimiento→factura es 1:1; PostgREST puede devolver
// `facturas` como objeto único, array o null. Esta función normaliza.
function facturaDe(m) {
  const f = m?.facturas;
  if (!f) return null;
  return Array.isArray(f) ? (f[0] ?? null) : f;
}

document.addEventListener('DOMContentLoaded', async () => {

  // Clientes: admin (ve a todos los clientes) y cliente (ve su propio vehículo).
  // El mecánico es redirigido a su taller por iniciarLayout.
  const rol = iniciarLayout(['administrador', 'cliente']);
  if (!rol) return;

  // Estado de "Mis vehículos" (vista cliente)
  let misVehiculos = [];
  let marcasCache  = [];
  let editandoVehId = null;
  let selHorasCita = null;   // horas libres del día elegido
  let calCita = null;   // calendario del formulario de cita

  // Paginadores (las funciones render están hoisteadas, se pueden referenciar
  // aquí aunque se definan más abajo). pag-clientes = tabla admin; pag-cli-facturas = facturas del cliente.
  const pagClientes    = crearPaginador('pag-clientes', renderTablaClientes, 5);
  const pagCliFacturas = crearPaginador('pag-cli-facturas', renderFacturasCli, 5);

  if (rol === 'administrador') {
    iniciarVistaAdmin();
  } else {
    iniciarVistaCliente();
  }

  // ══════════════════════════════════════════════════════
  // VISTA ADMIN
  // ══════════════════════════════════════════════════════
  async function iniciarVistaAdmin() {
    // El admin no usa los submódulos del cliente
    document.querySelectorAll('.cliente-only').forEach(el => { el.style.display = 'none'; });
    document.getElementById('vista-admin').style.display = 'block';
    let todosClientes = [];

    try {
      todosClientes = await apiFetch('/clientes');
    } catch (e) {
      toast('Error cargando clientes: ' + e.message, 'error');
      console.error('[Clientes Admin]', e);
      return;
    }

    document.getElementById('adm-total-cli').textContent    = todosClientes.length;
    document.getElementById('adm-nuevos').textContent       = '-';
    document.getElementById('adm-con-vehiculo').textContent = '-';
    document.getElementById('adm-en-servicio').textContent  = '-';

    pagClientes.set(todosClientes);

    window.filtrarClientes = (q) => {
      const lower = q.toLowerCase();
      pagClientes.set(todosClientes.filter(c =>
        (c.usuarios?.nombre ?? '').toLowerCase().includes(lower) ||
        (c.usuarios?.correo ?? '').toLowerCase().includes(lower)
      ));
    };
  }

  // Los invitados que no dejaron correo llevan uno de relleno generado por el
  // backend (invitado.<tel>@sin-registro.local): no tiene sentido mostrarlo.
  const esCorreoRelleno = (correo) => /@sin-registro\.local$/i.test(correo || '');

  function renderTablaClientes(lista) {
    const tbody = document.getElementById('cli-tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:24px;">Sin clientes registrados</td></tr>';
      return;
    }
    tbody.innerHTML = lista.map(c => {
      const nombre = c.usuarios?.nombre ?? '-';
      const ini    = nombre.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
      const fecha  = '-';
      return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:9px;">
              <div style="width:32px;height:32px;border-radius:50%;background:#1554b8;display:flex;align-items:center;justify-content:center;font-size:0.72rem;font-weight:700;color:#fff;flex-shrink:0;">${ini}</div>
              <div>
                <strong style="font-size:0.88rem;">${nombre}</strong>
                ${c.usuarios?.es_invitado ? '<span class="tag info" style="margin-left:6px;font-size:0.68rem;">Sin registro</span>' : ''}
              </div>
            </div>
          </td>
          <td style="font-size:0.86rem;">${esCorreoRelleno(c.usuarios?.correo) ? '<span style="color:#94a3b8;">— no dejó correo —</span>' : (c.usuarios?.correo ?? '-')}</td>
          <td style="font-size:0.86rem;">${c.telefono ?? '-'}</td>
          <td style="font-size:0.82rem;color:#64748b;">${fecha}</td>
          <td>
            <button class="btn btn-outline btn-sm" onclick="verDetalleCliente(${c.id_cliente},'${nombre.replace(/'/g,"\\'")}','${(c.usuarios?.correo ?? '').replace(/'/g,"\\'")}')">
              <i class="fas fa-eye"></i> Ver detalle
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  window.verDetalleCliente = async (id, nombre, correo) => {
    document.getElementById('det-nombre').textContent = nombre;
    document.getElementById('det-correo').textContent = correo;
    document.getElementById('det-vehiculos').innerHTML      = '<p style="color:#94a3b8;font-size:0.85rem;padding:8px;">Cargando...</p>';
    document.getElementById('det-mantenimientos').innerHTML = '<tr><td colspan="3" style="color:#94a3b8;text-align:center;">Cargando...</td></tr>';
    abrirModal('modal-cli-detalle');

    try {
      const cli = await apiFetch(`/clientes/${id}`);

      // Vehículos
      const vehDiv = document.getElementById('det-vehiculos');
      vehDiv.innerHTML = cli.vehiculos?.length
        ? cli.vehiculos.map(v => `
            <div class="list-item">
              <div style="display:flex;align-items:center;gap:10px;">
                <i class="fas fa-car" style="color:var(--primary-2);font-size:1.1rem;"></i>
                <div>
                  <strong style="font-size:0.9rem;">${v.placa}</strong>
                  <div style="color:#64748b;font-size:0.8rem;">${v.marcas?.nombre_marca ?? '-'}</div>
                </div>
              </div>
              <span class="tag info">${v.mantenimientos?.length ?? 0} servicios</span>
            </div>
          `).join('')
        : '<p style="color:#94a3b8;font-size:0.85rem;padding:8px;">Sin vehículos registrados</p>';

      // Mantenimientos de todos sus vehículos
      const mants = (cli.vehiculos ?? []).flatMap(v =>
        (v.mantenimientos ?? []).map(m => ({ ...m, placa: v.placa }))
      ).sort((a, b) => new Date(b.fecha_ingreso) - new Date(a.fecha_ingreso));

      const tbody = document.getElementById('det-mantenimientos');
      tbody.innerHTML = mants.length
        ? mants.map(m => {
            const fac = facturaDe(m);
            return `
              <tr>
                <td style="font-size:0.84rem;">${new Date(m.fecha_ingreso).toLocaleDateString('es-CR')}<br>
                  <small style="color:#94a3b8;">${m.placa}</small></td>
                <td>${tagEstado(m.estado)}</td>
                <td style="font-size:0.84rem;">${fac
                  ? `₡${Number(fac.total).toLocaleString('es')} · ${tagEstado(fac.estado)}`
                  : '<span style="color:#94a3b8;">Sin factura</span>'}</td>
              </tr>
            `;
          }).join('')
        : '<tr><td colspan="3" style="color:#94a3b8;text-align:center;padding:16px;">Sin historial</td></tr>';

    } catch (e) {
      toast('Error cargando detalle: ' + e.message, 'error');
      console.error('[Clientes Admin Detail]', e);
    }
  };

  window.cerrarDetalle = () => {
    cerrarModal('modal-cli-detalle');
  };


  // ══════════════════════════════════════════════════════
  // VISTA CLIENTE
  // ══════════════════════════════════════════════════════
  async function iniciarVistaCliente() {
    // Adaptar sidebar: ocultar items de admin
    document.querySelectorAll('.admin-only').forEach(el => el.style.display = 'none');
    document.querySelectorAll('.cliente-only').forEach(el => { el.style.display = ''; });
    document.querySelector('.menu-text-admin').style.display   = 'none';
    document.querySelector('.menu-text-cliente').style.display = '';

    document.getElementById('vista-cliente').style.display = 'block';
    mostrarVista('panel');   // submódulo por defecto del cliente
    await cargarDatosCliente();
    await cargarServiciosCita();
    await initCalendarioCita();

    // Listener del botón de cita (una sola vez)
    const btnCita = document.getElementById('btn-guardar-cita');
    btnCita.onclick = async () => {
      const placa       = document.getElementById('cita-placa').value.trim().toUpperCase();
      const idVehSelect = parseInt(document.getElementById('cita-vehiculo').value) || 0;
      const idMarca     = parseInt(document.getElementById('cita-marca').value) || 0;
      const serviciosSel = [...document.querySelectorAll('.cita-serv-check:checked')].map(c => parseInt(c.value));
      const fecha       = document.getElementById('cita-fecha').value;
      const obs         = document.getElementById('cita-obs').value.trim();

      if (!placa && !idVehSelect) { toast('Selecciona un vehículo o ingresa tu placa', 'error'); return; }
      if (!serviciosSel.length) { toast('Selecciona al menos un servicio', 'error'); return; }
      if (!fecha) { toast('Elige el día de la cita en el calendario', 'error'); return; }
      const hora = selHorasCita?.getHora();
      if (!hora) { toast('Elige la hora de la cita', 'error'); return; }

      btnLoading(btnCita, true);
      try {
        let id_vehiculo = idVehSelect;

        if (placa) {
          try {
            // Intentar encontrar el vehículo por placa
            const veh = await apiFetch(`/vehiculos/placa/${encodeURIComponent(placa)}`);
            id_vehiculo = veh.id_vehiculo;
            // Ocultar sección de registro si estaba visible
            document.getElementById('registro-vehiculo-section').style.display = 'none';
          } catch {
            // Vehículo no encontrado — ¿ya se mostró la sección de registro?
            const secReg = document.getElementById('registro-vehiculo-section');
            if (secReg.style.display === 'none') {
              // Primera vez: mostrar sección de registro con marcas
              secReg.style.display = '';
              const selMarca = document.getElementById('cita-marca');
              if (selMarca.options.length <= 1) {
                const marcas = await apiFetch('/vehiculos/marcas/lista');
                selMarca.innerHTML = '<option value="">-- Seleccionar marca --</option>';
                marcas.forEach(m => selMarca.innerHTML += `<option value="${m.id_marca}">${m.nombre_marca}</option>`);
              }
              toast('Vehículo no encontrado. Selecciona la marca para registrarlo.', 'error');
              btnLoading(btnCita, false);
              return;
            }

            // Segunda vez: registrar el vehículo con la marca seleccionada
            if (!idMarca) {
              toast('Selecciona la marca del vehículo', 'error');
              btnLoading(btnCita, false);
              return;
            }
            const nuevoVeh = await apiFetch('/vehiculos', {
              method: 'POST',
              body: JSON.stringify({ placa, id_marca: idMarca })
            });
            id_vehiculo = nuevoVeh.id_vehiculo;
          }
        }

        if (!id_vehiculo) {
          toast('No se pudo determinar el vehículo', 'error');
          btnLoading(btnCita, false);
          return;
        }

        const resp = await apiFetch('/mantenimientos', {
          method: 'POST',
          body: JSON.stringify({ id_vehiculo, fecha_estimada_entrega: fecha, hora_cita: hora, observaciones_cliente: obs, servicios: serviciosSel })
        });

        toast(resp?.aviso || `Cita solicitada con ${serviciosSel.length} servicio(s). Quedará pendiente hasta que el taller la confirme.`);
        cerrarModal('modal-cita');
        document.getElementById('registro-vehiculo-section').style.display = 'none';
        document.getElementById('cita-placa').value = '';
        document.getElementById('cita-marca').value = '';
        document.querySelectorAll('.cita-serv-check:checked').forEach(c => { c.checked = false; });
        document.getElementById('cita-obs').value   = '';
        document.getElementById('cita-fecha').value = '';
        document.getElementById('cita-fecha-label').textContent = 'Ningún día seleccionado.';
        if (calCita) calCita.setSeleccion(null);
        selHorasCita?.limpiar();
        await cargarDatosCliente();
      } catch (e) {
        toast(e.message, 'error');
        console.error('[Agendar Cita]', e);
        selHorasCita?.cargar(fecha);   // por si alguien tomó esa hora
      } finally {
        btnLoading(btnCita, false);
      }
    };
  }

  // Calendario del formulario de cita: días bloqueados por el admin en rojo.
  async function initCalendarioCita() {
    let dias = [];
    try { dias = await publico.diasBloqueados(); } catch {}
    selHorasCita = crearSelectorHoras('cita-horas');
    calCita = crearCalendario('cita-cal', {
      soloFuturo: true,
      bloqueados: dias,
      onSelect: (f) => {
        document.getElementById('cita-fecha').value = f;
        const [y, m, d] = f.split('-');
        document.getElementById('cita-fecha-label').innerHTML =
          `Día elegido: <strong style="color:#0f172a;">${d}/${m}/${y}</strong>`;
        selHorasCita.cargar(f);
      }
    });
  }

  // Abrir el modal de cita refrescando los días bloqueados (por si el admin
  // cambió la disponibilidad mientras el cliente tenía la página abierta).
  window.abrirCitaModal = async () => {
    abrirModal('modal-cita');
    if (calCita) {
      try { calCita.setBloqueados(await publico.diasBloqueados()); } catch {}
    }
  };

  async function cargarServiciosCita() {
    const cont = document.getElementById('cita-servicios');
    if (!cont || cont.dataset.cargado) return;
    try {
      const servicios = await apiFetch('/tipos-servicio');
      // El cliente NO ve precios al elegir servicios: el monto se define
      // al facturar (puede variar según lo que encuentre el mecánico).
      cont.innerHTML = servicios.map(s => {
        return `
          <label style="display:flex;align-items:center;gap:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;padding:9px 12px;cursor:pointer;font-size:0.86rem;">
            <input type="checkbox" class="cita-serv-check" value="${s.id_tipo_servicio}" style="width:16px;height:16px;cursor:pointer;">
            <span>${s.nombre}</span>
          </label>`;
      }).join('');
      cont.dataset.cargado = '1';
    } catch (e) {
      console.error('[Servicios cita]', e);
    }
  }

  async function cargarDatosCliente() {
    let perfil;
    try {
      perfil = await apiFetch('/clientes/mi-perfil');
    } catch (e) {
      toast('Error cargando tu perfil: ' + e.message, 'error');
      console.error('[Cliente Perfil]', e);
      return;
    }

    const vehiculos = perfil.vehiculos ?? [];
    misVehiculos = vehiculos;
    renderMisVehiculos();

    // Poblar select de vehículos
    const selVeh = document.getElementById('cita-vehiculo');
    selVeh.innerHTML = vehiculos.length
      ? vehiculos.map(v => `<option value="${v.id_vehiculo}">${v.placa} · ${v.marcas?.nombre_marca ?? ''}</option>`).join('')
      : '<option value="">Sin vehículos registrados</option>';

    // KPI vehículo
    const primerVeh = vehiculos[0];
    document.getElementById('cli-placa').textContent = primerVeh?.placa ?? 'Sin vehículo';
    document.getElementById('cli-marca').textContent = primerVeh?.marcas?.nombre_marca ?? '-';

    // Todos los mantenimientos ordenados
    const todosMants = vehiculos.flatMap(v =>
      (v.mantenimientos ?? []).map(m => ({ ...m, placa: v.placa, marca: v.marcas?.nombre_marca }))
    ).sort((a, b) => new Date(b.fecha_ingreso) - new Date(a.fecha_ingreso));

    // Servicio activo
    const activo = todosMants.find(m => m.estado === 'en_progreso' || m.estado === 'recibido');
    if (activo) {
      document.getElementById('cli-estado').textContent = activo.estado === 'en_progreso' ? 'En proceso' : 'Recibido';
      document.getElementById('cli-avance').textContent  = (activo.porcentaje_avance ?? 0) + '%';
      document.getElementById('cli-barra-prog').style.width = (activo.porcentaje_avance ?? 0) + '%';
      document.getElementById('cli-serv-fecha').textContent = 'Ingresó: ' + new Date(activo.fecha_ingreso).toLocaleDateString('es-CR');
      document.getElementById('cli-serv-tag').innerHTML = tagEstado(activo.estado);

      const tareas = activo.tareas ?? [];
      const comp   = tareas.filter(t => t.estado === 'completada').length;
      document.getElementById('cli-prog-label').textContent =
        tareas.length ? `${comp} de ${tareas.length} tareas completadas` : 'Sin tareas asignadas aún';

      document.getElementById('cli-tareas').innerHTML = tareas.length
        ? tareas.map(t => {
            const icon  = t.estado === 'completada' ? 'fa-check-circle' : t.estado === 'en_proceso' ? 'fa-circle-half-stroke' : 'fa-clock';
            const color = t.estado === 'completada' ? '#16a34a' : t.estado === 'en_proceso' ? '#f59e0b' : '#94a3b8';
            return `
              <tr>
                <td><i class="fas ${icon}" style="color:${color};margin-right:7px;"></i>${t.tipos_servicio?.nombre ?? t.descripcion ?? 'Servicio'}</td>
                <td style="font-size:0.84rem;">${t.empleados?.usuarios?.nombre ?? '-'}</td>
                <td>${tagEstado(t.estado)}</td>
              </tr>
            `;
          }).join('')
        : '<tr><td colspan="3" style="text-align:center;color:#94a3b8;padding:16px;">Sin tareas asignadas aún</td></tr>';
    } else {
      document.getElementById('cli-estado').textContent        = 'Sin servicio activo';
      document.getElementById('cli-avance').textContent        = '-';
      document.getElementById('cli-serv-fecha').textContent    = 'No hay servicio en curso';
      document.getElementById('cli-serv-tag').innerHTML        = '';
      document.getElementById('cli-prog-label').textContent    = '';
      document.getElementById('cli-tareas').innerHTML          =
        '<tr><td colspan="3" style="text-align:center;color:#94a3b8;padding:20px;">Sin servicio activo</td></tr>';
    }

    // Facturas
    const todasFacturas = todosMants
      .map(m => { const f = facturaDe(m); return f ? { ...f, _fecha: m.fecha_ingreso } : null; })
      .filter(Boolean)
      .sort((a, b) => new Date(b._fecha) - new Date(a._fecha));

    const ultimaFac = todasFacturas[0];
    document.getElementById('cli-factura-total').textContent = ultimaFac ? '₡' + Number(ultimaFac.total).toLocaleString('es') : '₡0';
    document.getElementById('cli-factura-estado').innerHTML  = ultimaFac ? tagEstado(ultimaFac.estado) : '-';

    // Lista completa de mantenimientos (activos e históricos) con su estado y tareas
    document.getElementById('cli-historial').innerHTML = todosMants.length
      ? todosMants.map(m => {
          const fac    = facturaDe(m);
          const tareas = m.tareas ?? [];
          const comp   = tareas.filter(t => t.estado === 'completada').length;
          const avance = m.porcentaje_avance ?? 0;
          const tareasHtml = tareas.length
            ? tareas.map(t => {
                const done = t.estado === 'completada';
                return `<div style="display:flex;align-items:center;gap:7px;font-size:0.82rem;color:${done ? '#16a34a' : '#64748b'};padding:2px 0;">
                  <i class="fas ${done ? 'fa-circle-check' : 'fa-clock'}"></i>
                  <span>${t.tipos_servicio?.nombre ?? t.descripcion ?? 'Servicio'}</span>
                </div>`;
              }).join('')
            : '<div style="font-size:0.8rem;color:#94a3b8;">Aún sin tareas asignadas</div>';
          return `
            <div style="border:1px solid #e2e8f0;border-radius:11px;padding:13px 15px;margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px;">
                <div>
                  <strong style="font-size:0.9rem;">${m.placa} · ${m.marca ?? ''}</strong>
                  <div style="color:#94a3b8;font-size:0.78rem;">${new Date(m.fecha_ingreso).toLocaleDateString('es-CR')}${fac ? ' · ₡' + Number(fac.total).toLocaleString('es') : ''}</div>
                  ${m.hora_cita ? `<div style="color:var(--text-2);font-size:0.82rem;margin-top:2px;">Cita: ${new Date(m.fecha_cita + 'T00:00:00').toLocaleDateString('es-CR')}, ${horaBonita(m.hora_cita)}</div>` : ''}
                </div>
                ${m.estado_cita === 'solicitada' && m.estado !== 'cancelado'
                  ? '<span class="tag warning">Pendiente de confirmación</span>'
                  : tagEstado(m.estado)}
              </div>
              ${m.estado === 'cancelado' ? `
                <div style="background:var(--danger-soft);border:1px solid rgba(220,38,38,0.25);border-radius:9px;padding:9px 12px;margin-bottom:8px;font-size:0.82rem;color:var(--text-2);">
                  <strong style="color:var(--danger);">Mantenimiento cancelado por el taller.</strong>
                  ${m.motivo_cancelacion ? `Motivo: ${m.motivo_cancelacion}` : ''}
                </div>` : `
                <div style="font-size:0.78rem;color:#64748b;margin-bottom:6px;">Entrega estimada: ${m.fecha_estimada_entrega ? new Date(m.fecha_estimada_entrega + 'T00:00:00').toLocaleDateString('es-CR') : 'Por confirmar'}</div>`}
              <div class="progress" style="margin-bottom:6px;"><span style="width:${avance}%"></span></div>
              <div style="font-size:0.78rem;color:#94a3b8;margin-bottom:8px;">${comp} de ${tareas.length} tareas completadas (${avance}%)</div>
              ${tareasHtml}
            </div>
          `;
        }).join('')
      : '<p style="color:#94a3b8;padding:12px;font-size:0.88rem;">Aún no tienes mantenimientos registrados</p>';

    // Tabla facturas (paginada)
    pagCliFacturas.set(todasFacturas);
  }

  function renderFacturasCli(lista) {
    document.getElementById('cli-facturas-tbody').innerHTML = lista.length
      ? lista.map(f => `
          <tr>
            <td style="font-size:0.84rem;">${f._fecha ? new Date(f._fecha).toLocaleDateString('es-CR') : '-'}</td>
            <td style="font-weight:700;">₡${Number(f.total).toLocaleString('es')}</td>
            <td>${tagEstado(f.estado)}</td>
            <td><button class="btn btn-outline btn-sm" onclick="descargarFacturaPDF(${f.id_factura})"><i class="fas fa-file-pdf"></i> PDF</button></td>
          </tr>
        `).join('')
      : '<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:16px;">Sin facturas</td></tr>';
  }

  // Toggle formulario de cita
  // "Nueva cita" es ahora un modal (abrirModal('modal-cita')).

  // ══════════════════════════════════════════════════════
  // MIS VEHÍCULOS (registrar / editar — solo los propios)
  // ══════════════════════════════════════════════════════
  function renderMisVehiculos() {
    const cont = document.getElementById('veh-lista');
    if (!cont) return;
    cont.innerHTML = misVehiculos.length
      ? misVehiculos.map(v => `
          <div class="list-item">
            <div style="display:flex;align-items:center;gap:11px;">
              <i class="fas fa-car" style="color:var(--primary-2);font-size:1.15rem;"></i>
              <div>
                <strong style="font-size:0.92rem;">${v.placa}</strong>
                <div style="color:#64748b;font-size:0.8rem;">${v.marcas?.nombre_marca ?? '-'}${v.observaciones ? ' · ' + v.observaciones : ''}</div>
              </div>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-outline btn-sm" onclick="verHistorialVehiculo(${v.id_vehiculo})"><i class="fas fa-clock-rotate-left"></i> Historial</button>
              <button class="btn btn-outline btn-sm" onclick="editarVehiculo(${v.id_vehiculo})"><i class="fas fa-pen"></i> Editar</button>
            </div>
          </div>`).join('')
      : '<p style="color:#94a3b8;padding:12px;font-size:0.88rem;">Aún no tienes vehículos registrados. Usa "Registrar vehículo".</p>';
  }

  // ── Historial de mantenimientos de UN vehículo (GV-003) ──
  // Ordenado por fecha (más reciente primero), con estado y descripción; cada
  // mantenimiento se despliega para ver su detalle (tareas, fechas, factura).
  window.verHistorialVehiculo = (id) => {
    const v = misVehiculos.find(x => x.id_vehiculo === id);
    if (!v) return;
    const mants = [...(v.mantenimientos ?? [])]
      .sort((a, b) => new Date(b.fecha_ingreso) - new Date(a.fecha_ingreso));
    const fecha = f => f ? new Date(String(f).length === 10 ? f + 'T00:00:00' : f).toLocaleDateString('es-CR') : null;

    document.getElementById('vh-titulo').textContent = `Historial · ${v.placa}`;
    document.getElementById('vh-sub').textContent =
      `${v.marcas?.nombre_marca ?? ''} · ${mants.length} mantenimiento(s), del más reciente al más antiguo`;

    document.getElementById('vh-lista').innerHTML = mants.length
      ? mants.map(m => {
          const tareas = m.tareas ?? [];
          const servicios = tareas.map(t => t.tipos_servicio?.nombre ?? t.descripcion).filter(Boolean).join(', ') || 'Sin servicios asignados';
          const fac = facturaDe(m);
          const estadoTag = m.estado_cita === 'solicitada' && m.estado !== 'cancelado'
            ? '<span class="tag warning">Pendiente de confirmación</span>' : tagEstado(m.estado);
          return `
            <details style="border:1px solid var(--border);border-radius:11px;padding:12px 14px;margin-bottom:10px;">
              <summary style="cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <div>
                  <strong style="font-size:0.9rem;">${fecha(m.fecha_ingreso)}</strong>
                  <div style="color:#64748b;font-size:0.8rem;margin-top:2px;">${servicios}</div>
                </div>
                ${estadoTag}
              </summary>
              <div style="margin-top:10px;border-top:1px solid var(--border);padding-top:10px;font-size:0.84rem;color:#475569;line-height:1.7;">
                <div><strong>Avance:</strong> ${m.porcentaje_avance ?? 0}% (${tareas.filter(t => t.estado === 'completada').length} de ${tareas.length} tareas)</div>
                <div><strong>Entrega estimada:</strong> ${fecha(m.fecha_estimada_entrega) ?? 'Por confirmar'}</div>
                ${m.observaciones_cliente ? `<div><strong>Observaciones:</strong> ${m.observaciones_cliente}</div>` : ''}
                ${m.estado === 'cancelado' ? `<div style="color:var(--danger);"><strong>Motivo de cancelación:</strong> ${m.motivo_cancelacion ?? 'Ver observaciones'}</div>` : ''}
                ${tareas.map(t => `<div><i class="fas ${t.estado === 'completada' ? 'fa-circle-check' : 'fa-clock'}" style="color:${t.estado === 'completada' ? '#16a34a' : '#94a3b8'};width:16px;"></i> ${t.tipos_servicio?.nombre ?? t.descripcion ?? 'Servicio'} ${tagEstado(t.estado)}</div>`).join('')}
                ${fac ? `<div style="margin-top:6px;"><strong>Factura:</strong> ₡${Number(fac.total).toLocaleString('es')} ${tagEstado(fac.estado)}
                  <button class="btn btn-outline btn-sm" style="margin-left:6px;" onclick="descargarFacturaPDF(${fac.id_factura})"><i class="fas fa-file-pdf"></i> PDF</button></div>` : ''}
              </div>
            </details>`;
        }).join('')
      : '<p style="color:#94a3b8;padding:12px;font-size:0.88rem;">Este vehículo aún no tiene mantenimientos registrados.</p>';

    abrirModal('modal-veh-historial');
  };

  async function cargarMarcasVehiculo() {
    const sel = document.getElementById('veh-f-marca');
    if (!sel || sel.options.length > 1) return;
    try {
      marcasCache = await vehiculos.marcas();
      marcasCache.forEach(m => sel.innerHTML += `<option value="${m.id_marca}">${m.nombre_marca}</option>`);
    } catch (e) { console.error('[Marcas vehiculo]', e); }
  }

  window.abrirFormVehiculo = async () => {
    editandoVehId = null;
    document.getElementById('veh-form-titulo').textContent = 'Registrar vehículo';
    document.getElementById('veh-f-placa').value = '';
    document.getElementById('veh-f-marca').value = '';
    document.getElementById('veh-f-obs').value   = '';
    await cargarMarcasVehiculo();
    abrirModal('modal-veh-cli');
  };

  window.editarVehiculo = async (id) => {
    const v = misVehiculos.find(x => x.id_vehiculo === id);
    if (!v) return;
    await cargarMarcasVehiculo();
    editandoVehId = id;
    document.getElementById('veh-form-titulo').textContent = 'Editar vehículo';
    document.getElementById('veh-f-placa').value = v.placa ?? '';
    // marca: buscar por nombre en marcasCache (mi-perfil trae nombre, no id)
    const marca = marcasCache.find(m => m.nombre_marca === v.marcas?.nombre_marca);
    document.getElementById('veh-f-marca').value = marca ? marca.id_marca : '';
    document.getElementById('veh-f-obs').value   = v.observaciones ?? '';
    abrirModal('modal-veh-cli');
  };

  window.cerrarFormVehiculo = () => {
    cerrarModal('modal-veh-cli');
    editandoVehId = null;
  };

  document.getElementById('btn-guardar-vehiculo').addEventListener('click', async () => {
    const btn   = document.getElementById('btn-guardar-vehiculo');
    const placa = document.getElementById('veh-f-placa').value.trim().toUpperCase();
    const id_marca = document.getElementById('veh-f-marca').value;
    const obs   = document.getElementById('veh-f-obs').value.trim();

    if (!placa || !id_marca) { toast('Placa y marca son requeridas', 'error'); return; }

    btnLoading(btn, true);
    try {
      if (editandoVehId) {
        await vehiculos.actualizar(editandoVehId, { placa, id_marca, observaciones: obs });
        toast('Vehículo actualizado');
      } else {
        await vehiculos.crear({ placa, id_marca, observaciones: obs });
        toast('Vehículo registrado');
      }
      cerrarFormVehiculo();
      await cargarDatosCliente();  // recarga perfil + vehículos + citas
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btnLoading(btn, false);
    }
  });

});
