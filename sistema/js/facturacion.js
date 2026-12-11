document.addEventListener('DOMContentLoaded', async () => {
  const rol = iniciarLayout(['administrador']);
  if (!rol) return;

  const IVA = 0.13;
  let facturables = [];   // mantenimientos terminados sin factura
  let lineas = [];        // líneas en edición [{descripcion, cantidad, precio_unitario}]
  let serviciosCatalogo = [];   // catálogo de servicios (para precargar líneas)

  const money = n => '₡' + Number(n || 0).toLocaleString('es');

  // ── Cargar mantenimientos facturables ─────────────────────
  async function cargarFacturables() {
    try {
      facturables = await facturacion.facturables();
      const sel = document.getElementById('fac-mantenimiento');
      sel.innerHTML = '<option value="">-- Seleccionar --</option>';
      facturables.forEach(m => {
        const placa   = m.vehiculos?.placa ?? '-';
        const cliente = m.vehiculos?.clientes?.usuarios?.nombre ?? '-';
        sel.innerHTML += `<option value="${m.id_mantenimiento}">#${m.id_mantenimiento} · ${placa} · ${cliente}</option>`;
      });
      document.getElementById('fac-vacio').style.display = facturables.length ? 'none' : 'block';
    } catch (e) {
      toast('Error cargando mantenimientos: ' + e.message, 'error');
    }
  }

  // ── Al elegir un mantenimiento, prellenar líneas con sus tareas ──
  document.getElementById('fac-mantenimiento').addEventListener('change', (e) => {
    const m = facturables.find(x => x.id_mantenimiento === parseInt(e.target.value));
    lineas = [];
    if (m) {
      const tareas = m.tareas ?? [];
      if (tareas.length) {
        tareas
          .filter(t => t.id_tipo_servicio)
          .forEach(t => lineas.push({
            id_tipo_servicio: t.id_tipo_servicio,
            descripcion: t.tipos_servicio?.nombre ?? 'Servicio',
            cantidad: 1,
            precio_unitario: Number(t.tipos_servicio?.precio_base ?? 0)
          }));
      }
    }
    renderLineas();
    renderPreview(m);
  });

  // ── Edición de líneas ─────────────────────────────────────
  // NO existe "línea manual": no se puede escribir una descripción ni un
  // precio a mano. Toda línea sale del catálogo y el servidor recalcula el
  // precio al generar la factura, así el monto no se puede inventar.

  // Precargar una línea desde el catálogo: carga el nombre y el precio SIN IVA
  // automáticamente (el usuario no escribe nombre ni precio). El IVA y el total
  // se calculan solos en el preview (subtotal → IVA 13% → total).
  window.agregarLineaServicio = (idServ) => {
    const s = serviciosCatalogo.find(x => String(x.id_tipo_servicio) === String(idServ));
    if (s) {
      lineas.push({
        id_tipo_servicio: s.id_tipo_servicio,
        descripcion: s.nombre,
        cantidad: 1,
        precio_unitario: Number(s.precio_base) || 0
      });
      renderLineas();
      renderPreview(mantActual());
    }
    const sel = document.getElementById('fac-add-servicio');
    if (sel) sel.value = '';   // resetear para poder elegir el mismo servicio otra vez
  };

  async function cargarServiciosCatalogo() {
    try {
      serviciosCatalogo = await apiFetch('/tipos-servicio');
      const sel = document.getElementById('fac-add-servicio');
      if (sel) sel.innerHTML = '<option value="">+ Servicio del catálogo…</option>' +
        serviciosCatalogo.map(s => `<option value="${s.id_tipo_servicio}">${s.nombre}${s.precio_base ? ' · ₡' + Number(s.precio_base).toLocaleString('es') : ''}</option>`).join('');
    } catch (e) { console.error('[Factura catálogo]', e); }
  }
  window.quitarLinea  = (i) => { lineas.splice(i, 1); renderLineas(); renderPreview(mantActual()); };
  // Solo la CANTIDAD es editable. La descripción y el precio vienen del
  // catálogo y el servidor los vuelve a resolver al generar la factura.
  window.editarCantidad = (i, val) => {
    const n = Math.floor(Number(val));
    lineas[i].cantidad = Number.isInteger(n) && n >= 1 ? Math.min(n, 999) : 1;
    renderPreview(mantActual());
  };

  function mantActual() {
    return facturables.find(x => x.id_mantenimiento === parseInt(document.getElementById('fac-mantenimiento').value));
  }

  function renderLineas() {
    const cont = document.getElementById('fac-lineas');
    if (!lineas.length) {
      cont.innerHTML = '<p style="color:#94a3b8;font-size:0.85rem;padding:8px;">Elegí un mantenimiento, o agregá servicios del catálogo con el selector de arriba.</p>';
      return;
    }
    cont.innerHTML = lineas.map((l, i) => `
      <div class="form-grid" style="grid-template-columns:2.5fr 0.7fr 1fr auto;gap:8px;align-items:end;margin-bottom:8px;">
        <div class="field" style="margin:0;">
          ${i === 0 ? '<label>Servicio</label>' : ''}
          <div style="padding:9px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;font-size:0.86rem;">${l.descripcion}</div>
        </div>
        <div class="field" style="margin:0;">
          ${i === 0 ? '<label>Cant.</label>' : ''}
          <input type="number" min="1" max="999" step="1" value="${l.cantidad}" oninput="editarCantidad(${i},this.value)">
        </div>
        <div class="field" style="margin:0;">
          ${i === 0 ? '<label>Precio unit. (sin IVA)</label>' : ''}
          <div title="El precio lo define el catálogo" style="padding:9px 12px;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:9px;font-size:0.86rem;color:#475569;display:flex;align-items:center;gap:6px;">
            <i class="fas fa-lock" style="font-size:0.7rem;color:#94a3b8;"></i>${money(l.precio_unitario)}
          </div>
        </div>
        <button class="btn btn-outline btn-sm" onclick="quitarLinea(${i})" title="Quitar esta línea" style="margin-bottom:1px;"><i class="fas fa-trash" style="color:#dc2626;"></i></button>
      </div>`).join('');
  }

  // Lee el % de descuento del form, acotado a 0..100
  function descuentoPct() {
    const v = parseFloat(document.getElementById('fac-descuento')?.value);
    if (!Number.isFinite(v) || v <= 0) return 0;
    return Math.min(100, v);
  }

  function calcular() {
    const subtotal  = lineas.reduce((s, l) => s + (l.cantidad * l.precio_unitario), 0);
    const pct       = descuentoPct();
    const descuento = Math.round(subtotal * pct / 100);
    const base      = subtotal - descuento;
    const iva       = Math.round(base * IVA);
    return { subtotal, pct, descuento, base, iva, total: base + iva };
  }

  // Reusable desde el oninput del campo de descuento
  window.renderPreviewActual = () => renderPreview(mantActual());

  function renderPreview(m) {
    document.getElementById('pv-fecha').textContent    = new Date().toLocaleDateString('es-CR');
    document.getElementById('pv-cliente').textContent  = m?.vehiculos?.clientes?.usuarios?.nombre ?? '-';
    document.getElementById('pv-vehiculo').textContent = m
      ? `${m.vehiculos?.placa ?? ''} · ${m.vehiculos?.marcas?.nombre_marca ?? ''}` : '-';

    const tbody = document.getElementById('pv-lineas');
    tbody.innerHTML = lineas.length
      ? lineas.map(l => `
          <tr>
            <td>${l.descripcion || '<span style="color:#cbd5e1;">(sin descripción)</span>'}</td>
            <td style="text-align:center;">${l.cantidad}</td>
            <td style="text-align:right;font-weight:600;">${money(l.cantidad * l.precio_unitario)}</td>
          </tr>`).join('')
      : '<tr><td colspan="3" style="color:#94a3b8;text-align:center;padding:14px;">Sin líneas</td></tr>';

    const { subtotal, pct, descuento, iva, total } = calcular();
    document.getElementById('pv-subtotal').textContent = money(subtotal);
    document.getElementById('pv-iva').textContent      = money(iva);
    document.getElementById('pv-total').textContent    = money(total);

    const row = document.getElementById('pv-descuento-row');
    if (pct > 0 && descuento > 0) {
      row.style.display = 'flex';
      document.getElementById('pv-descuento-label').textContent = `Descuento (${pct}%)`;
      document.getElementById('pv-descuento').textContent       = '-' + money(descuento);
    } else {
      row.style.display = 'none';
    }
  }

  // ── Generar factura ───────────────────────────────────────
  document.getElementById('btn-generar-factura').addEventListener('click', async () => {
    const btn = document.getElementById('btn-generar-factura');
    const idMant = parseInt(document.getElementById('fac-mantenimiento').value);
    if (!idMant) { toast('Selecciona un mantenimiento', 'error'); return; }

    // Se manda QUÉ se cobra, no CUÁNTO: el servidor busca el precio en el catálogo.
    const items = lineas
      .filter(l => l.id_tipo_servicio)
      .map(l => ({ id_tipo_servicio: l.id_tipo_servicio, cantidad: l.cantidad }));
    if (!items.length) { toast('Agregá al menos un servicio del catálogo', 'error'); return; }

    // FACT-005: si hay descuento, debe estar entre 1% y 100%
    const rawDesc = document.getElementById('fac-descuento').value.trim();
    let descuento_pct = 0;
    if (rawDesc !== '' && parseFloat(rawDesc) !== 0) {
      descuento_pct = parseFloat(rawDesc);
      if (!Number.isFinite(descuento_pct) || descuento_pct < 1 || descuento_pct > 100) {
        toast('El descuento debe ser un porcentaje entre 1% y 100%', 'error');
        return;
      }
    }

    btnLoading(btn, true);
    try {
      await facturacion.crear({
        id_mantenimiento: idMant,
        metodo_pago: document.getElementById('fac-metodo').value,
        descuento_pct,
        items
      });
      toast('Factura generada correctamente');
      lineas = [];
      document.getElementById('fac-mantenimiento').value = '';
      document.getElementById('fac-descuento').value = '0';
      renderLineas();
      renderPreview(null);
      await Promise.all([cargarFacturables(), cargarHistorial()]);
      mostrarVista('historial');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btnLoading(btn, false);
    }
  });

  // ── Historial + KPIs ──────────────────────────────────────
  async function cargarHistorial() {
    try {
      const lista = await facturacion.lista();

      // KPIs
      const ahora = new Date();
      const delMes = lista.filter(f => {
        const d = new Date(f.fecha_emision);
        return d.getMonth() === ahora.getMonth() && d.getFullYear() === ahora.getFullYear();
      });
      const totalMes = delMes.reduce((s, f) => s + Number(f.total), 0);
      const pendientes = lista.filter(f => f.estado === 'pendiente');
      const ticket = lista.length ? lista.reduce((s, f) => s + Number(f.total), 0) / lista.length : 0;

      document.getElementById('fac-mes').textContent       = money(totalMes);
      document.getElementById('fac-mes-count').textContent = `${delMes.length} factura(s)`;
      document.getElementById('fac-total').textContent     = lista.length;
      document.getElementById('fac-pendientes').textContent = pendientes.length;
      document.getElementById('fac-ticket').textContent    = money(Math.round(ticket));

      // Historial = facturas ya cobradas (pagadas). Pendientes = sin cobrar.
      // Se conserva lo escrito en cada buscador al recargar (p. ej. tras cobrar).
      cobradasTodas    = lista.filter(f => f.estado === 'pagada');
      pendientesTodas  = pendientes;
      filtrarHistorial(document.getElementById('fac-buscar-hist')?.value ?? '', true);
      filtrarPendientes(document.getElementById('fac-buscar-pend')?.value ?? '', true);
    } catch (e) {
      toast('Error cargando historial: ' + e.message, 'error');
    }
  }

  function renderPendientes(lista) {
    const tbody = document.getElementById('fac-pendientes-tbody');
    if (!tbody) return;
    tbody.innerHTML = lista.length
      ? lista.map(f => {
          const cli = f.mantenimientos?.vehiculos?.clientes?.usuarios?.nombre ?? '-';
          const veh = f.mantenimientos?.vehiculos?.placa ?? '-';
          return `
            <tr>
              <td><strong>${f.numero_orden ?? '#' + f.id_factura}</strong></td>
              <td>${cli}</td>
              <td>${veh}</td>
              <td style="font-size:0.82rem;color:#94a3b8;">${new Date(f.fecha_emision).toLocaleDateString('es-CR')}</td>
              <td style="font-weight:700;">${money(f.total)}</td>
              <td>
                <div style="display:flex;gap:5px;">
                  <button class="btn btn-success btn-sm" onclick="marcarPagada(${f.id_factura})"><i class="fas fa-check"></i> Cobrar</button>
                  <button class="btn btn-outline btn-sm" onclick="descargarPDF(${f.id_factura})"><i class="fas fa-file-pdf"></i> PDF</button>
                </div>
              </td>
            </tr>`;
        }).join('')
      : (document.getElementById('fac-buscar-pend')?.value.trim()
          ? '<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:24px;">Ninguna factura coincide con la búsqueda</td></tr>'
          : '<tr><td colspan="6" style="text-align:center;color:#16a34a;padding:24px;"><i class="fas fa-check-circle"></i> No hay facturas pendientes de cobro</td></tr>');
  }

  function renderHistorial(lista) {
    const tbody = document.getElementById('fac-historial');
    tbody.innerHTML = lista.length
      ? lista.map(f => {
          const cli = f.mantenimientos?.vehiculos?.clientes?.usuarios?.nombre ?? '-';
          const veh = f.mantenimientos?.vehiculos?.placa ?? '-';
          const pagar = f.estado === 'pendiente'
            ? `<button class="btn btn-success btn-sm" onclick="marcarPagada(${f.id_factura})"><i class="fas fa-check"></i> Cobrar</button>`
            : '';
          return `
            <tr>
              <td><strong>${f.numero_orden ?? '#' + f.id_factura}</strong></td>
              <td>${cli}</td>
              <td>${veh}</td>
              <td style="font-size:0.82rem;color:#64748b;">${new Date(f.fecha_emision).toLocaleDateString('es-CR')}</td>
              <td style="font-weight:700;">${money(f.total)}</td>
              <td>${tagEstado(f.estado)}</td>
              <td>
                <div style="display:flex;gap:5px;">
                  <button class="btn btn-outline btn-sm" onclick="descargarPDF(${f.id_factura})"><i class="fas fa-file-pdf"></i> PDF</button>
                  ${pagar}
                </div>
              </td>
            </tr>`;
        }).join('')
      : `<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px;">${document.getElementById('fac-buscar-hist')?.value.trim() ? 'Ninguna factura coincide con la búsqueda' : 'Sin facturas cobradas'}</td></tr>`;
  }

  const pagFacturas   = crearPaginador('pag-facturas', renderHistorial, 5);
  const pagPendientes = crearPaginador('pag-pendientes', renderPendientes, 5);
  let cobradasTodas = [], pendientesTodas = [];

  // ── Búsqueda: n.º de orden, cliente, placa, fecha (dd/mm/aaaa) o total ──
  const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function coincide(f, q) {
    if (!q) return true;
    const campos = [
      f.numero_orden, '#' + f.id_factura, f.id_factura,
      f.mantenimientos?.vehiculos?.clientes?.usuarios?.nombre,
      f.mantenimientos?.vehiculos?.placa,
      new Date(f.fecha_emision).toLocaleDateString('es-CR'),
      f.total, money(f.total)
    ];
    return campos.some(c => sinTildes(c).includes(q));
  }
  // mantenerPagina = true al recargar datos, para no saltar a la página 1
  function filtrarLista(todas, pag, texto, mantenerPagina) {
    const q = sinTildes(texto).trim();
    pag.set(todas.filter(f => coincide(f, q)), mantenerPagina && !q);
  }
  function filtrarHistorial(texto, mantenerPagina = false) {
    filtrarLista(cobradasTodas, pagFacturas, texto, mantenerPagina);
  }
  function filtrarPendientes(texto, mantenerPagina = false) {
    filtrarLista(pendientesTodas, pagPendientes, texto, mantenerPagina);
  }
  window.filtrarHistorial  = (t) => filtrarHistorial(t);
  window.filtrarPendientes = (t) => filtrarPendientes(t);

  window.descargarPDF = (id) => descargarFacturaPDF(id);

  window.marcarPagada = async (id) => {
    try {
      await facturacion.pagar(id, {});
      toast('Factura marcada como pagada');
      await cargarHistorial();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  renderLineas();
  await Promise.all([cargarFacturables(), cargarHistorial(), cargarServiciosCatalogo()]);
});
