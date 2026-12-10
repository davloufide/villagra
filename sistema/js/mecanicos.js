document.addEventListener('DOMContentLoaded', async () => {

  // Mecánicos: su taller (mecánico) + supervisión (admin)
  const rol = iniciarLayout(['administrador', 'mecanico']);
  if (!rol) return;

  let serviciosCache = [];
  let panelMantId = null;
  let repMantId   = null;   // mantenimiento activo en el modal de repuestos
  let misMants    = [];

  // ── Cargar lista de mantenimientos + KPIs ─────────────────
  async function cargarMisMantenimientos() {
    try {
      const lista = await mantenimientos.lista();
      misMants = lista;
      const activos = lista.filter(m => m.estado !== 'terminado' && m.estado !== 'cancelado');

      document.getElementById('mec-asignados').textContent  = activos.length;
      document.getElementById('mec-completados').textContent = lista.filter(m => m.estado === 'terminado').length;
      document.getElementById('mec-pendientes').textContent  = activos.filter(m => m.estado === 'recibido').length;

      pagMecLista.set(lista);
    } catch (e) {
      toast('Error cargando mantenimientos: ' + e.message, 'error');
    }
  }

  function renderMecLista(lista) {
    const cont = document.getElementById('mec-lista');
    cont.innerHTML = lista.length
      ? lista.map(m => `
          <div class="list-item" style="flex-direction:column;align-items:stretch;gap:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <div>
                <strong>${m.vehiculos?.placa ?? '-'} · ${m.vehiculos?.marcas?.nombre_marca ?? ''}</strong>
                <div style="color:#64748b;font-size:0.82rem;margin-top:2px;">${m.vehiculos?.clientes?.usuarios?.nombre ?? '-'}</div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                ${tagEstado(m.estado)}
                <button class="btn btn-outline btn-sm" onclick="abrirModalRepuestos(${m.id_mantenimiento})"><i class="fas fa-boxes-stacked"></i> Repuesto</button>
                <button class="btn btn-outline btn-sm" onclick="gestionarMant(${m.id_mantenimiento})"><i class="fas fa-screwdriver-wrench"></i> Gestionar</button>
              </div>
            </div>
            <div class="progress"><span style="width:${m.porcentaje_avance ?? 0}%"></span></div>
            <small style="color:#94a3b8;">${m.porcentaje_avance ?? 0}% completado</small>
          </div>`).join('')
      : '<p style="color:#94a3b8;padding:12px;font-size:0.88rem;">Sin mantenimientos. Usa "Nuevo mantenimiento" para registrar uno.</p>';
  }

  const pagMecLista = crearPaginador('pag-mec-lista', renderMecLista, 5);

  // ── Cargar selectores (clientes, marcas, servicios) ───────
  async function cargarSelectores() {
    try {
      const [clientes, marcas, servicios] = await Promise.all([
        apiFetch('/clientes'), vehiculos.marcas(), apiFetch('/tipos-servicio')
      ]);
      serviciosCache = servicios;

      const selC = document.getElementById('mec-n-cliente');
      clientes.forEach(c => selC.innerHTML += `<option value="${c.id_cliente}">${c.usuarios?.nombre ?? 'Cliente ' + c.id_cliente}</option>`);
      const selM = document.getElementById('mec-n-marca');
      marcas.forEach(m => selM.innerHTML += `<option value="${m.id_marca}">${m.nombre_marca}</option>`);

      const contServ = document.getElementById('mec-n-servicios');
      contServ.innerHTML = servicios.map(s => `
        <label style="display:flex;align-items:center;gap:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;padding:9px 12px;cursor:pointer;font-size:0.86rem;">
          <input type="checkbox" class="mec-serv-check" value="${s.id_tipo_servicio}" style="width:16px;height:16px;cursor:pointer;">
          <span>${s.nombre}</span>
        </label>`).join('');

      const selAdd = document.getElementById('mec-p-add-servicio');
      servicios.forEach(s => selAdd.innerHTML += `<option value="${s.id_tipo_servicio}">${s.nombre}</option>`);

      // Repuestos disponibles (GM-006)
      const productos = await inventario.lista();
      const selR = document.getElementById('mec-p-repuesto');
      productos.forEach(p => selR.innerHTML += `<option value="${p.id_producto}">${p.nombre} (${p.codigo}) · stock: ${p.cantidad_stock}</option>`);
    } catch (e) { console.error('[Mecanicos selectores]', e); }
  }

  async function cargarRepuestos(idMant) {
    try {
      const movs = await inventario.movimientosDe(idMant);
      const salidas = movs.filter(m => m.tipo === 'salida');
      document.getElementById('mec-p-repuestos').innerHTML = salidas.length
        ? salidas.map(m => `
            <tr>
              <td>${m.productos?.nombre ?? '-'} <small style="color:#94a3b8;">${m.productos?.codigo ?? ''}</small></td>
              <td>${m.cantidad}</td>
              <td style="font-size:0.82rem;color:#64748b;">${m.fecha ? new Date(m.fecha).toLocaleDateString('es-CR') : '-'}</td>
            </tr>`).join('')
        : '<tr><td colspan="3" style="text-align:center;color:#94a3b8;">Sin repuestos solicitados</td></tr>';
    } catch (e) { console.error('[Repuestos]', e); }
  }

  // Al elegir cliente, cargar SOLO sus vehículos (placas) en el select
  window.cargarVehiculosClienteMec = async (idCliente) => {
    const sel = document.getElementById('mec-n-vehiculo');
    document.getElementById('mec-nuevo-placa-wrap').style.display = 'none';
    document.getElementById('mec-nuevo-marca-wrap').style.display = 'none';
    if (!idCliente) { sel.innerHTML = '<option value="">-- Primero elige el cliente --</option>'; return; }
    sel.innerHTML = '<option value="">Cargando...</option>';
    try {
      const vehs = await clientes.vehiculos(idCliente);
      const opts = vehs.map(v => `<option value="${v.id_vehiculo}">${v.placa}${v.marcas?.nombre_marca ? ' · ' + v.marcas.nombre_marca : ''}</option>`).join('');
      sel.innerHTML = '<option value="">-- Selecciona el vehículo --</option>' + opts +
        '<option value="__nuevo__">+ Registrar vehículo nuevo…</option>';
    } catch (e) {
      sel.innerHTML = '<option value="">-- Selecciona el vehículo --</option><option value="__nuevo__">+ Registrar vehículo nuevo…</option>';
    }
  };
  window.onMecVehiculoChange = (val) => {
    const nuevo = val === '__nuevo__';
    document.getElementById('mec-nuevo-placa-wrap').style.display = nuevo ? '' : 'none';
    document.getElementById('mec-nuevo-marca-wrap').style.display = nuevo ? '' : 'none';
  };

  // ══════════════════════════════════════════════════════
  // OPE-002: crear mantenimiento
  // ══════════════════════════════════════════════════════
  // La navegación entre "lista" y "nuevo" la maneja mostrarVista (ui.js).
  document.getElementById('btn-crear-mant-mec').addEventListener('click', async () => {
    const btn = document.getElementById('btn-crear-mant-mec');
    const id_cliente = document.getElementById('mec-n-cliente').value;
    const vehSel     = document.getElementById('mec-n-vehiculo').value;
    const fecha      = document.getElementById('mec-n-fecha').value;
    const obs        = document.getElementById('mec-n-obs').value.trim();
    const servicios  = [...document.querySelectorAll('.mec-serv-check:checked')].map(c => parseInt(c.value));

    if (!id_cliente) { toast('Selecciona el cliente', 'error'); return; }
    if (!vehSel)     { toast('Selecciona el vehículo del cliente', 'error'); return; }
    if (!servicios.length) { toast('Selecciona al menos una tarea', 'error'); return; }
    const errFecha = errorFechaEntrega(fecha);
    if (errFecha) { toast(errFecha, 'error'); return; }

    btnLoading(btn, true);
    try {
      let id_vehiculo;
      if (vehSel === '__nuevo__') {
        const placa    = document.getElementById('mec-n-placa').value.trim().toUpperCase();
        const id_marca = document.getElementById('mec-n-marca').value;
        if (!placa || !id_marca) { toast('Ingresa la placa y la marca del vehículo nuevo', 'error'); btnLoading(btn, false); return; }
        const nuevo = await vehiculos.crear({ id_cliente: parseInt(id_cliente), placa, id_marca: parseInt(id_marca) });
        id_vehiculo = nuevo.id_vehiculo;
      } else {
        id_vehiculo = parseInt(vehSel);
      }
      const mant = await mantenimientos.crear({ id_vehiculo, fecha_estimada_entrega: fecha || null, observaciones_cliente: obs || null });
      for (const sid of servicios) {
        await mantenimientos.agregarTarea(mant.id_mantenimiento, { id_tipo_servicio: sid }); // backend asigna al mecánico
      }
      toast(`Mantenimiento creado con ${servicios.length} tarea(s)`);
      document.getElementById('mec-n-cliente').value = '';
      document.getElementById('mec-n-vehiculo').innerHTML = '<option value="">-- Primero elige el cliente --</option>';
      document.getElementById('mec-n-placa').value   = '';
      document.getElementById('mec-n-marca').value   = '';
      document.getElementById('mec-nuevo-placa-wrap').style.display = 'none';
      document.getElementById('mec-nuevo-marca-wrap').style.display = 'none';
      document.getElementById('mec-n-fecha').value   = '';
      document.getElementById('mec-n-obs').value     = '';
      document.querySelectorAll('.mec-serv-check:checked').forEach(c => { c.checked = false; });
      cerrarModal('modal-nuevo-mec');
      await cargarMisMantenimientos();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btnLoading(btn, false);
    }
  });

  // ══════════════════════════════════════════════════════
  // OPE-004: gestionar / editar mantenimiento
  // ══════════════════════════════════════════════════════
  window.gestionarMant = async (id) => {
    panelMantId = id;
    abrirModal('modal-mec-panel');
    document.getElementById('mec-p-titulo').textContent = 'Cargando...';
    document.getElementById('mec-p-tareas').innerHTML = '';
    try {
      const det = await mantenimientos.detalle(id);
      document.getElementById('mec-p-titulo').textContent =
        `${det.vehiculos?.placa ?? '-'}${det.vehiculos?.marcas?.nombre_marca ? ' · ' + det.vehiculos.marcas.nombre_marca : ''}`;
      document.getElementById('mec-p-sub').innerHTML =
        `Cliente: ${det.vehiculos?.clientes?.usuarios?.nombre ?? '-'} · Estado: ${tagEstado(det.estado)}`;
      document.getElementById('mec-p-obs').value   = det.observaciones_cliente ?? '';
      document.getElementById('mec-p-fecha').value = det.fecha_estimada_entrega ?? '';

      // Cancelado (OPE-012 / GM-003): solo lectura, no se marcan ni agregan tareas
      const cancelado = det.estado === 'cancelado';
      document.getElementById('mec-cancelado-box').style.display = cancelado ? '' : 'none';
      document.getElementById('mec-edit-wrap').style.display     = cancelado ? 'none' : '';
      document.getElementById('mec-add-wrap').style.display      = cancelado ? 'none' : '';
      const puedeReabrir = !det.facturas;

      const tareas = det.tareas ?? [];
      document.getElementById('mec-p-tareas').innerHTML = tareas.length
        ? tareas.map(t => {
            const completa = t.estado === 'completada';
            return `
              <tr>
                <td>${t.tipos_servicio?.nombre ?? t.descripcion ?? '-'}</td>
                <td style="font-size:0.84rem;">${t.empleados?.usuarios?.nombre ?? '-'}</td>
                <td>${tagEstado(t.estado)}</td>
                <td>
                  ${cancelado ? '' : `
                  <div style="display:flex;gap:5px;">
                    ${!completa
                      ? `<button class="btn btn-success btn-sm" onclick="completarTareaMec(${t.id_tarea})" title="Marcar como completada"><i class="fas fa-check"></i></button>`
                      : (puedeReabrir ? `<button class="btn btn-outline btn-sm" onclick="reabrirTareaMec(${t.id_tarea})" title="Desmarcar (completada por error)"><i class="fas fa-rotate-left"></i></button>` : '')}
                    <button class="btn btn-outline btn-sm" onclick="eliminarTareaMec(${t.id_tarea})" title="Quitar"><i class="fas fa-trash" style="color:#dc2626;"></i></button>
                  </div>`}
                </td>
              </tr>`;
          }).join('')
        : '<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:14px;">Sin tareas. Agrega una abajo.</td></tr>';
    } catch (e) {
      toast('Error cargando el mantenimiento: ' + e.message, 'error');
    }
  };

  // ── Modal de repuestos (GM-006) ───────────────────────────
  window.abrirModalRepuestos = async (id) => {
    repMantId = id ?? panelMantId;
    if (!repMantId) { toast('Selecciona un mantenimiento primero', 'error'); return; }
    const m = misMants.find(x => x.id_mantenimiento === repMantId);
    document.getElementById('rep-modal-sub').textContent = m
      ? `${m.vehiculos?.placa ?? ''} · ${m.vehiculos?.clientes?.usuarios?.nombre ?? ''}`
      : document.getElementById('mec-p-titulo').textContent;
    document.getElementById('rep-modal').style.display = 'flex';
    await cargarRepuestos(repMantId);
  };
  window.cerrarModalRepuestos = () => { document.getElementById('rep-modal').style.display = 'none'; };
  document.getElementById('rep-modal').addEventListener('click', (e) => {
    if (e.target.id === 'rep-modal') cerrarModalRepuestos();
  });

  window.cerrarPanelMec = () => { panelMantId = null; cerrarModal('modal-mec-panel'); };

  // Guardar info editada
  document.getElementById('btn-guardar-mant-mec').addEventListener('click', async () => {
    if (!panelMantId) return;
    const errFecha = errorFechaEntrega(document.getElementById('mec-p-fecha').value);
    if (errFecha) { toast(errFecha, 'error'); return; }
    const btn = document.getElementById('btn-guardar-mant-mec');
    btnLoading(btn, true);
    try {
      await mantenimientos.editar(panelMantId, {
        observaciones_cliente: document.getElementById('mec-p-obs').value.trim(),
        fecha_estimada_entrega: document.getElementById('mec-p-fecha').value || null
      });
      toast('Mantenimiento actualizado');
      await cargarMisMantenimientos();
    } catch (e) { toast(e.message, 'error'); }
    finally { btnLoading(btn, false); }
  });

  // Agregar tarea (se asigna al propio mecánico)
  document.getElementById('btn-agregar-tarea-mec').addEventListener('click', async () => {
    if (!panelMantId) return;
    const sid = document.getElementById('mec-p-add-servicio').value;
    if (!sid) { toast('Selecciona un servicio', 'error'); return; }
    const btn = document.getElementById('btn-agregar-tarea-mec');
    btnLoading(btn, true);
    try {
      await mantenimientos.agregarTarea(panelMantId, { id_tipo_servicio: parseInt(sid) });
      toast('Tarea agregada');
      document.getElementById('mec-p-add-servicio').value = '';
      await gestionarMant(panelMantId);
      cargarMisMantenimientos();
    } catch (e) { toast(e.message, 'error'); }
    finally { btnLoading(btn, false); }
  });

  window.completarTareaMec = async (idTarea) => {
    try {
      await mantenimientos.actualizarTarea(idTarea, { estado: 'completada' });
      toast('Tarea completada');
      if (panelMantId) await gestionarMant(panelMantId);
      cargarMisMantenimientos();
    } catch (e) { toast(e.message, 'error'); }
  };

  // Desmarcar una tarea completada por error (GM-003): vuelve a pendiente
  window.reabrirTareaMec = async (idTarea) => {
    try {
      await mantenimientos.actualizarTarea(idTarea, { estado: 'pendiente' });
      toast('Tarea devuelta a pendiente');
      if (panelMantId) await gestionarMant(panelMantId);
      cargarMisMantenimientos();
    } catch (e) { toast(e.message, 'error'); }
  };

  window.eliminarTareaMec = async (idTarea) => {
    if (!(await confirmar({ titulo: 'Quitar tarea', mensaje: '¿Seguro que quieres quitar esta tarea del mantenimiento?', confirmar: 'Quitar' }))) return;
    try {
      await mantenimientos.eliminarTarea(idTarea);
      toast('Tarea eliminada');
      if (panelMantId) await gestionarMant(panelMantId);
      cargarMisMantenimientos();
    } catch (e) { toast(e.message, 'error'); }
  };

  // Solicitar repuesto del inventario (GM-006)
  document.getElementById('btn-solicitar-repuesto').addEventListener('click', async () => {
    if (!repMantId) return;
    const idProd = document.getElementById('mec-p-repuesto').value;
    const cant   = parseInt(document.getElementById('mec-p-rep-cant').value);
    if (!idProd) { toast('Selecciona un repuesto', 'error'); return; }
    if (!cant || cant <= 0) { toast('Ingresa una cantidad válida', 'error'); return; }
    const btn = document.getElementById('btn-solicitar-repuesto');
    btnLoading(btn, true);
    try {
      await inventario.movimiento({ id_producto: parseInt(idProd), id_mantenimiento: repMantId, tipo: 'salida', cantidad: cant });
      toast('Repuesto solicitado y descontado del inventario');
      document.getElementById('mec-p-rep-cant').value = '';
      // refrescar el stock mostrado en el selector
      const selR = document.getElementById('mec-p-repuesto');
      selR.innerHTML = '<option value="">-- Seleccionar repuesto --</option>';
      const productos = await inventario.lista();
      productos.forEach(p => selR.innerHTML += `<option value="${p.id_producto}">${p.nombre} (${p.codigo}) · stock: ${p.cantidad_stock}</option>`);
      await cargarRepuestos(repMantId);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btnLoading(btn, false);
    }
  });

  // ══════════════════════════════════════════════════════
  // SOLICITUDES DE CITA (bolsa): el mecánico "toma" una cita (se autoasigna)
  // ══════════════════════════════════════════════════════
  window.cargarSolicitudesMec = async () => {
    const cont = document.getElementById('mec-solicitudes');
    if (!cont) return;
    try {
      const sols = await mantenimientos.solicitudes();
      cont.innerHTML = sols.length
        ? sols.map(m => {
            const servs = (m.tareas ?? []).map(t => t.tipos_servicio?.nombre).filter(Boolean).join(', ') || '—';
            const diaCita = m.fecha_cita ?? m.fecha_estimada_entrega;
            const fecha = diaCita
              ? new Date(diaCita + 'T00:00:00').toLocaleDateString('es-CR') + (m.hora_cita ? ', ' + horaBonita(m.hora_cita) : '') : 'sin fecha';
            const tel = m.vehiculos?.clientes?.telefono ?? '';
            return `
              <div class="list-item" style="flex-direction:column;align-items:stretch;gap:8px;">
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;">
                  <div>
                    <strong>${m.vehiculos?.placa ?? '-'} · ${m.vehiculos?.marcas?.nombre_marca ?? ''}</strong>
                    <div style="color:#64748b;font-size:0.82rem;">
                      ${m.vehiculos?.clientes?.usuarios?.nombre ?? '-'} · ${fecha}
                      ${m.vehiculos?.clientes?.usuarios?.es_invitado ? '<span class="tag info" style="margin-left:6px;">Sin registro</span>' : ''}
                    </div>
                    ${tel ? `<div style="color:#475569;font-size:0.82rem;margin-top:3px;"><i class="fas fa-phone" style="width:13px;"></i> <a href="tel:${tel}" style="color:var(--primary-2);font-weight:600;">${tel}</a></div>` : ''}
                    <div style="color:#475569;font-size:0.82rem;margin-top:3px;">Servicios: ${servs}</div>
                  </div>
                  <button class="btn btn-success btn-sm" onclick="tomarCita(${m.id_mantenimiento})"><i class="fas fa-hand"></i> Tomar</button>
                </div>
              </div>`;
          }).join('')
        : '<p style="color:#94a3b8;padding:12px;font-size:0.88rem;">No hay solicitudes disponibles.</p>';
    } catch (e) {
      const falta = /estado_cita|column|does not exist|solicitudes/i.test(e.message || '');
      cont.innerHTML = `<p style="color:#dc2626;padding:12px;font-size:0.86rem;">No se pudieron cargar las solicitudes.${falta ? ' (Falta correr la migración migracion-citas.sql.)' : ' ' + e.message}</p>`;
    }
  };

  window.tomarCita = async (id) => {
    try {
      await mantenimientos.confirmar(id);   // sin body: el backend la asigna al mecánico actual
      toast('Cita tomada. Ya aparece en "Mis mantenimientos".');
      await Promise.all([cargarSolicitudesMec(), cargarMisMantenimientos()]);
    } catch (e) { toast(e.message, 'error'); }
  };

  window.rechazarCitaMec = async () => {
    if (!panelMantId) return;
    if (!(await confirmar({ titulo: 'Rechazar cita', mensaje: 'La cita volverá a quedar disponible para otro mecánico (se te desasignará). ¿Continuar?', confirmar: 'Rechazar' }))) return;
    try {
      await mantenimientos.rechazar(panelMantId);
      toast('Cita devuelta a solicitudes');
      cerrarPanelMec();
      await Promise.all([cargarMisMantenimientos(), cargarSolicitudesMec()]);
    } catch (e) { toast(e.message, 'error'); }
  };

  // ══════════════════════════════════════════════════════
  // DÍAS FALTANTES: el empleado avisa qué días falta y ve el estado
  // ══════════════════════════════════════════════════════
  const ESTADO_VAC = {
    pendiente: ['warning', 'Pendiente'],
    aprobada:  ['success', 'Aprobada'],
    rechazada: ['danger',  'Rechazada']
  };

  // Autocompleta los días hábiles (lun-vie) del rango elegido (editable).
  window.autoCalcularDiasVac = () => {
    const ini = document.getElementById('mvac-inicio').value;
    const fin = document.getElementById('mvac-fin').value;
    if (!ini || !fin) return;
    const d1 = new Date(ini + 'T00:00:00'), d2 = new Date(fin + 'T00:00:00');
    if (d2 < d1) return;
    let habiles = 0;
    for (let d = new Date(d1); d <= d2; d.setDate(d.getDate() + 1)) {
      const dow = d.getDay();
      if (dow !== 0 && dow !== 6) habiles++;
    }
    document.getElementById('mvac-dias').value = habiles;
  };

  window.cargarMisVacaciones = async () => {
    const cont = document.getElementById('mvac-lista');
    try {
      const r = await empleados.misVacaciones();
      const saldo = document.getElementById('mvac-saldo');
      if (saldo) saldo.textContent = r.dias_faltados ?? 0;
      const sols = r.solicitudes ?? [];
      if (cont) cont.innerHTML = sols.length
        ? sols.map(v => {
            const [cls, label] = ESTADO_VAC[v.estado] ?? ['neutral', v.estado];
            return `
              <div class="list-item" style="${v.motivo_rechazo ? 'flex-direction:column;align-items:stretch;gap:8px;' : ''}">
                <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;">
                  <div>
                    <strong style="font-size:0.9rem;">${v.fecha_inicio} al ${v.fecha_fin}</strong>
                    <div style="color:#64748b;font-size:0.8rem;">${v.dias_habiles} día(s) hábiles</div>
                  </div>
                  <span class="tag ${cls}">${label}</span>
                </div>
                ${v.motivo_rechazo ? `
                  <div style="background:var(--danger-soft);border:1px solid rgba(220,38,38,0.25);border-radius:9px;padding:10px 12px;">
                    <strong style="color:var(--danger);font-size:0.78rem;text-transform:uppercase;letter-spacing:.4px;">Motivo del rechazo</strong>
                    <p style="color:var(--text-2);font-size:0.86rem;margin-top:4px;line-height:1.5;">${v.motivo_rechazo}</p>
                  </div>` : ''}
              </div>`;
          }).join('')
        : '<p style="color:#94a3b8;padding:12px;font-size:0.88rem;">Aún no registraste días faltantes.</p>';
    } catch (e) {
      if (cont) cont.innerHTML = `<p style="color:#dc2626;padding:12px;font-size:0.86rem;">${e.message}</p>`;
    }
  };

  const btnSolVac = document.getElementById('btn-solicitar-vac');
  if (btnSolVac) {
    btnSolVac.addEventListener('click', async () => {
      const fecha_inicio = document.getElementById('mvac-inicio').value;
      const fecha_fin    = document.getElementById('mvac-fin').value;
      const dias_habiles = parseInt(document.getElementById('mvac-dias').value);
      if (!fecha_inicio || !fecha_fin) { toast('Indica las fechas de inicio y fin', 'error'); return; }
      if (new Date(fecha_fin) < new Date(fecha_inicio)) { toast('La fecha fin no puede ser anterior a la de inicio', 'error'); return; }
      if (!dias_habiles || dias_habiles <= 0) { toast('Los días hábiles deben ser mayores a 0', 'error'); return; }
      btnLoading(btnSolVac, true);
      try {
        await empleados.solicitarVac({ fecha_inicio, fecha_fin, dias_habiles });
        toast('Solicitud enviada. Espera la aprobación del administrador.');
        document.getElementById('mvac-inicio').value = '';
        document.getElementById('mvac-fin').value    = '';
        document.getElementById('mvac-dias').value   = '';
        await cargarMisVacaciones();
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        btnLoading(btnSolVac, false);
      }
    });
  }

  await Promise.all([cargarMisMantenimientos(), cargarSelectores(), cargarSolicitudesMec(), cargarMisVacaciones()]);
});
