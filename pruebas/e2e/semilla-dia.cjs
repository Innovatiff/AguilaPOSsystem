/**
 * Un día de tienda para las pruebas de la app de teléfono (telefono.cjs): dos
 * cajas, un turno de ayer, uno de hoy ya cerrado (con faltante) y otro
 * abierto, ventas en efectivo y con tarjeta, una con descuento, una
 * devolución, un ticket cancelado, un retiro, los movimientos en vivo, tres
 * solicitudes pendientes (dos del mismo código) y un par de existencias.
 *
 * Las ventas y los cortes se arman con los mismos módulos que usa la caja
 * (js/ticket.js y js/turnos.js), así que los totales son los que daría la caja.
 * Todo queda en los emuladores: nunca toca datos reales.
 */
const c = require('./comun.cjs');

const MARIA = { codigo: c.EMPLEADA.codigo, nip: c.EMPLEADA.nip, nombre: c.EMPLEADA.nombre };
const LUIS = { codigo: '100124', nip: '593017', nombre: 'Luis Ortega' };
const TIENDA = { id: 'talbot', nombre: 'El Águila Market' };

const PRODUCTOS = {
  tajin: { id: 'p-tajin', upc: '633148100013', nombre: 'CLASICO', marca: 'TAJIN', presentacion: '142g', precioCentavos: 499, unidadVenta: 'pieza', claseFiscal: 'gravado' },
  coca: { id: 'p-coca', upc: '049000006346', nombre: 'COCA COLA', marca: 'COCA-COLA', presentacion: '355mL', precioCentavos: 199, unidadVenta: 'pieza', claseFiscal: 'gravado' },
  maseca: { id: 'p-maseca', upc: '074734040014', nombre: 'HARINA DE MAIZ', marca: 'MASECA', presentacion: '1.8kg', precioCentavos: 549, unidadVenta: 'pieza', claseFiscal: 'tasaCero' },
  valentina: { id: 'p-valentina', upc: '7501234567893', nombre: 'SALSA PICANTE', marca: 'VALENTINA', presentacion: '370mL', precioCentavos: 349, unidadVenta: 'pieza', claseFiscal: 'gravado' },
  jarritos: { id: 'p-jarritos', upc: '090478410012', nombre: 'TAMARINDO', marca: 'JARRITOS', presentacion: '370mL', precioCentavos: 229, unidadVenta: 'pieza', claseFiscal: 'gravado' },
  tortillas: { id: 'p-tortillas', upc: '036000291452', nombre: 'TORTILLAS DE MAIZ', marca: 'LA BANDERITA', presentacion: '30pz', precioCentavos: 399, unidadVenta: 'pieza', claseFiscal: 'tasaCero' },
  aguacate: { id: 'p-aguacate', plu: '4225', nombre: 'AGUACATE HASS', presentacion: '', precioCentavos: 100, unidadVenta: 'peso', precioPorLbCentavos: 549, precioPorKgCentavos: null, claseFiscal: 'tasaCero' },
  chile: { id: 'p-chile', plu: '4690', nombre: 'CHILE GUAJILLO', presentacion: '', precioCentavos: 500, unidadVenta: 'peso', precioPorLbCentavos: 1099, precioPorKgCentavos: null, claseFiscal: 'tasaCero' },
};
const CARNICERIA = { id: 'carniceria', nombre: 'Carnicería', claseFiscal: 'tasaCero' };

const caja = (extra = {}) => ({
  nombre: 'Caja 1', numero: 1, tienda: TIENDA.id, activo: true,
  turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
  actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo, ...extra,
});

/** Hoy (o `diasAtras` días antes) a esa hora local; si aún no llega, hace un minuto. */
function en(diasAtras, hora, minuto = 0) {
  const hoy = new Date();
  const f = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - diasAtras, hora, minuto);
  return f.getTime() > Date.now() ? new Date(Date.now() - 60000) : f;
}

/**
 * Siembra un turno con sus ventas y movimientos de efectivo; lo cierra con su resumen si lleva `cierre`.
 * Cada venta: { fecha, metodo, recibido?, lineas: [[producto, cantidad o milésimas de lb]], descuento?, devolucion?, autorizo? }.
 */
async function sembrarTurno(m, { id, persona, cajaId, numeroCaja, cajaNombre, abre, cierre = null, contado = null, conteo = null, ventas: definiciones, movimientos = [] }) {
  const { lineaDeProducto, lineaDeDepartamento, calcularTicket, registrarPago, armarVenta, folioVenta, claveDia } = m.ticket;
  const turno = {
    caja: cajaId, cajaNombre, numeroCaja, tienda: TIENDA.id, tiendaNombre: TIENDA.nombre, cajero: persona.codigo, cajeroNombre: persona.nombre,
    estado: 'abierto', abiertoEn: abre, fondoInicialCentavos: 15000, cerradoEn: null, cerradoPor: null, cierreRegistradoEn: null, cierreForzado: false,
    efectivoContadoCentavos: null, conteo: null, diferenciaCentavos: null, resumen: null, notaCierre: null,
  };
  const ventas = [];
  let numero = m.consecutivo.get(`${cajaId}-${claveDia(abre)}`) ?? 0;
  for (const def of definiciones) {
    numero += 1;
    const signo = def.devolucion ? -1 : 1;
    const lineas = def.lineas.map(([que, cantidad]) => {
      if (que === 'carniceria') return lineaDeDepartamento(CARNICERIA, cantidad);
      const producto = PRODUCTOS[que];
      return producto.unidadVenta === 'peso'
        ? lineaDeProducto(producto, { pesoMilesimasLb: signo * cantidad })
        : lineaDeProducto(producto, { cantidad: signo * cantidad });
    });
    const calculo = calcularTicket(lineas, def.descuento ? { descuentoTicket: def.descuento } : {});
    const { pago } = registrarPago(calculo.totalCentavos, [], { metodo: def.metodo, montoCentavos: def.recibido ?? 0 });
    const fecha = new Date(def.fecha);
    const autorizacion = def.autorizo ? { tipo: def.devolucion ? 'devolucion' : 'modificacion', por: def.autorizo.codigo, nombre: def.autorizo.nombre } : null;
    const venta = armarVenta(calculo, [pago], {
      folio: folioVenta(fecha, numeroCaja, numero), numero, dia: claveDia(fecha), tipo: def.devolucion ? 'devolucion' : 'venta',
      turno: id, caja: cajaId, cajaNombre, numeroCaja, tienda: TIENDA.id, tiendaNombre: TIENDA.nombre, cajero: persona.codigo, cajeroNombre: persona.nombre, fecha,
      autorizacion, autorizadoPor: def.autorizo?.nombre ?? null, ventaOriginal: def.devolucion ? (def.original ?? null) : null,
    });
    ventas.push({ ...venta, registradoEn: fecha });
  }
  m.consecutivo.set(`${cajaId}-${claveDia(abre)}`, numero);
  for (const [i, v] of ventas.entries()) await c.rest('PATCH', `ventas/${id}-v${i + 1}`, c.campos(v));
  const movs = movimientos.map((mov) => ({
    turno: id, caja: cajaId, tienda: TIENDA.id, cajero: persona.codigo, cajeroNombre: persona.nombre,
    tipo: mov.tipo, importeCentavos: mov.importeCentavos ?? 0, motivo: mov.motivo ?? null, fecha: mov.fecha, registradoEn: mov.fecha,
  }));
  for (const [i, mov] of movs.entries()) await c.rest('PATCH', `movimientosCaja/${id}-m${i + 1}`, c.campos(mov));
  if (cierre) {
    const resumen = m.turnos.resumirTurno({ turno: { ...turno, cerradoEn: cierre }, ventas, movimientos: movs, hasta: cierre.getTime() });
    const efectivoContado = typeof contado === 'function' ? contado(resumen) : contado;
    Object.assign(turno, {
      estado: 'cerrado', cerradoEn: cierre, cerradoPor: persona.codigo, cierreRegistradoEn: cierre, resumen,
      efectivoContadoCentavos: efectivoContado, conteo, diferenciaCentavos: efectivoContado === null ? null : efectivoContado - resumen.efectivo.esperadoCentavos,
    });
  }
  await c.rest('PATCH', `turnos/${id}`, c.campos(turno));
  return { turno, ventas, movimientos: movs };
}

/**
 * Siembra el día completo sobre emuladores vacíos.
 * @returns lo sembrado, para comparar con lo que muestra la app: { hoy: { ventas, total, tickets, devoluciones, … }, turnos, solicitudes, personas }
 */
async function sembrarDia() {
  const m = { ticket: await import('../../js/ticket.js'), turnos: await import('../../js/turnos.js'), consecutivo: new Map() };
  const dinero = m.ticket.formatearMonto;
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.rest('PATCH', `stores/${TIENDA.id}`, c.campos({
    nombre: TIENDA.nombre, direccion: '42 Erie St S, Leamington ON N8H 3A9', activo: true,
    telefono: '519-322-4222', correo: 'pleaguila@gmail.com', numeroImpuesto: '81234 5678 RT0001',
  }));
  await c.sembrarEmpleadaCodigo({ catalogo: true });
  await c.sembrarEmpleadaCodigo({ codigo: LUIS.codigo, nip: LUIS.nip, nombre: LUIS.nombre });
  for (const p of Object.values(PRODUCTOS)) {
    const { id, ...datos } = p;
    await c.sembrarProducto(id, { ...datos, upc: datos.upc ?? null, plu: datos.plu ?? null, tiendas: [TIENDA.id], tokensBusqueda: c.tokens(datos.nombre, datos.marca) });
  }
  await c.sembrarProducto('p-viejo', { upc: '041331092609', nombre: 'FRIJOL NEGRO', marca: 'GOYA', presentacion: '439g', precioCentavos: 249, claseFiscal: 'tasaCero', tiendas: [TIENDA.id], activo: false, tokensBusqueda: c.tokens('FRIJOL NEGRO', 'GOYA') });
  await c.rest('PATCH', 'cajas/talbot-1', c.campos(caja()));
  await c.rest('PATCH', 'cajas/talbot-2', c.campos(caja({ nombre: 'Caja 2', numero: 2 })));

  // Ayer: María todo el día en la Caja 1; cuadró exacto.
  const ayer = await sembrarTurno(m, {
    id: 'turno-ayer-maria', persona: MARIA, cajaId: 'talbot-1', numeroCaja: 1, cajaNombre: 'Caja 1', abre: en(1, 8, 0), cierre: en(1, 17, 5),
    contado: (r) => r.efectivo.esperadoCentavos,
    ventas: [
      { fecha: en(1, 9, 10), metodo: 'efectivo', recibido: 2000, lineas: [['tajin', 2], ['maseca', 1]] },
      { fecha: en(1, 10, 30), metodo: 'debito', lineas: [['coca', 6], ['aguacate', 1180]] },
      { fecha: en(1, 12, 5), metodo: 'efectivo', recibido: 5000, lineas: [['carniceria', 2350], ['maseca', 2]] },
      { fecha: en(1, 14, 45), metodo: 'credito', lineas: [['tajin', 1], ['coca', 2]] },
      { fecha: en(1, 16, 20), metodo: 'efectivo', recibido: 2000, lineas: [['tortillas', 2], ['valentina', 1]] },
    ],
  });

  // Hoy: Luis abrió la Caja 2 temprano y cerró a mediodía con $5.00 de menos.
  const luis = await sembrarTurno(m, {
    id: 'turno-hoy-luis', persona: LUIS, cajaId: 'talbot-2', numeroCaja: 2, cajaNombre: 'Caja 2', abre: en(0, 7, 0), cierre: en(0, 12, 10),
    contado: (r) => r.efectivo.esperadoCentavos - 500,
    ventas: [
      { fecha: en(0, 7, 40), metodo: 'efectivo', recibido: 2000, lineas: [['tajin', 3]] },
      { fecha: en(0, 8, 25), metodo: 'debito', lineas: [['tortillas', 2], ['aguacate', 1420]] },
      { fecha: en(0, 9, 15), metodo: 'credito', lineas: [['maseca', 4], ['coca', 1]] },
      { fecha: en(0, 10, 5), metodo: 'efectivo', recibido: 4000, lineas: [['carniceria', 2890], ['jarritos', 2]] },
      { fecha: en(0, 11, 30), metodo: 'debito', lineas: [['valentina', 2], ['chile', 380]] },
    ],
    movimientos: [{ tipo: 'retiro', importeCentavos: 2000, motivo: 'Cambio para la Caja 1', fecha: en(0, 10, 40) }],
  });

  // Hoy: María sigue con la Caja 1 abierta. Una venta con descuento (autorizada) y una devolución.
  const maria = await sembrarTurno(m, {
    id: 'turno-hoy-maria', persona: MARIA, cajaId: 'talbot-1', numeroCaja: 1, cajaNombre: 'Caja 1', abre: en(0, 8, 2),
    ventas: [
      { fecha: en(0, 8, 30), metodo: 'efectivo', recibido: 2000, lineas: [['coca', 2], ['tajin', 1]] },
      { fecha: en(0, 9, 50), metodo: 'debito', lineas: [['carniceria', 1875], ['aguacate', 950]] },
      { fecha: en(0, 11, 20), metodo: 'efectivo', recibido: 3000, lineas: [['maseca', 3], ['tajin', 2]] },
      { fecha: en(0, 12, 40), metodo: 'credito', lineas: [['coca', 12]], descuento: { tipo: 'porcentaje', puntosBase: 1000 }, autorizo: { codigo: c.ADMIN.correo, nombre: c.ADMIN.nombre } },
      { fecha: en(0, 13, 5), metodo: 'debito', lineas: [['tortillas', 3], ['jarritos', 4], ['valentina', 1]] },
      { fecha: en(0, 14, 15), metodo: 'efectivo', lineas: [['tajin', 1]], devolucion: true, autorizo: { codigo: c.ADMIN.correo, nombre: c.ADMIN.nombre } },
      { fecha: en(0, 15, 45), metodo: 'efectivo', recibido: 2000, lineas: [['tajin', 2], ['aguacate', 640]] },
    ],
    movimientos: [{ tipo: 'cancelacion', importeCentavos: 1128, motivo: '2 artículo(s)', fecha: en(0, 13, 30) }],
  });
  maria.ventas[5].ventaOriginal = maria.ventas[0].folio;
  await c.rest('PATCH', 'ventas/turno-hoy-maria-v6', c.campos(maria.ventas[5]));
  await c.rest('PATCH', 'cajas/talbot-1', c.campos(caja({ turnoActual: 'turno-hoy-maria', turnoCajero: MARIA.codigo, turnoCajeroNombre: MARIA.nombre, turnoDesde: en(0, 8, 2) })));

  // Movimientos en vivo de hoy (los más recientes primero en la app).
  const inicioHoy = en(0, 0, 0).getTime();
  const haceMin = (minutos) => new Date(Math.max(inicioHoy + 1000 + (200 - minutos) * 10, Date.now() - minutos * 60000 - 5000));
  const primera = maria.ventas[0];
  const ultima = maria.ventas[6];
  const base = { turno: 'turno-hoy-maria', caja: 'talbot-1', cajaNombre: 'Caja 1', numeroCaja: 1, tienda: TIENDA.id, cajero: MARIA.codigo, cajeroNombre: MARIA.nombre, ticket: null, folio: null, importeCentavos: null };
  const eventos = [
    { id: 'ev-01', tipo: 'turno_abierto', texto: 'Turno abierto con $150.00 de fondo', importeCentavos: 15000, fecha: haceMin(180) },
    { id: 'ev-02', tipo: 'venta_iniciada', ticket: 't-demo1', texto: 'Venta iniciada', fecha: haceMin(150) },
    { id: 'ev-03', tipo: 'articulo', ticket: 't-demo1', texto: '2× COCA-COLA COCA COLA — $3.98', importeCentavos: 398, fecha: haceMin(149) },
    { id: 'ev-04', tipo: 'articulo', ticket: 't-demo1', texto: '1× TAJIN CLASICO — $4.99', importeCentavos: 499, fecha: haceMin(148) },
    { id: 'ev-05', tipo: 'pago', ticket: 't-demo1', folio: primera.folio, texto: `Efectivo $20.00 en ${primera.folio} (saldo $0.00)`, importeCentavos: primera.totalCentavos, fecha: haceMin(147) },
    { id: 'ev-06', tipo: 'venta_completada', ticket: 't-demo1', folio: primera.folio, texto: `Venta ${primera.folio} completada — ${dinero(primera.totalCentavos)} (3 artículos, efectivo)`, importeCentavos: primera.totalCentavos, fecha: haceMin(146) },
    { id: 'ev-07', tipo: 'venta_iniciada', ticket: 't-demo2', texto: 'Venta iniciada', fecha: haceMin(60) },
    { id: 'ev-08', tipo: 'articulo', ticket: 't-demo2', texto: '2× TAJIN CLASICO — $9.98', importeCentavos: 998, fecha: haceMin(59) },
    { id: 'ev-09', tipo: 'venta_cancelada', ticket: 't-demo2', texto: 'Venta cancelada — $11.28 (2 artículos)', importeCentavos: 1128, fecha: haceMin(58) },
    { id: 'ev-10', tipo: 'venta_iniciada', ticket: 't-demo3', texto: 'Venta iniciada', fecha: haceMin(12) },
    { id: 'ev-11', tipo: 'articulo', ticket: 't-demo3', texto: '2× TAJIN CLASICO — $9.98', importeCentavos: 998, fecha: haceMin(11) },
    { id: 'ev-12', tipo: 'venta_completada', ticket: 't-demo3', folio: ultima.folio, texto: `Venta ${ultima.folio} completada — ${dinero(ultima.totalCentavos)} (3 artículos, efectivo)`, importeCentavos: ultima.totalCentavos, fecha: haceMin(10) },
  ];
  for (const { id, ...e } of eventos) await c.rest('PATCH', `eventos/${id}`, c.campos({ ...base, ...e, registradoEn: e.fecha }));

  // Solicitudes pendientes: un alta desde el Catálogo, la misma desde la caja (con lo que se cobró) y una baja.
  const solicitud = (extra) => ({
    estado: 'pendiente', motivo: '', creadaPor: MARIA.codigo, creadaPorNombre: MARIA.nombre, creadaEn: en(0, 9, 0),
    resueltaPor: null, resueltaEn: null, nota: null, ...extra,
  });
  const propuesta = { upc: '012000001291', plu: null, nombre: 'AGUA MINERAL', marca: 'TOPO CHICO', descriptor: null, presentacion: '355mL', unidadVenta: 'pieza', tiendas: [TIENDA.id], proveedor: null };
  await c.rest('PATCH', 'solicitudes/sol-alta', c.campos(solicitud({ tipo: 'alta', producto: propuesta, productoId: null, productoNombre: 'TOPO CHICO AGUA MINERAL 355mL', motivo: 'La piden mucho' })));
  await c.rest('PATCH', 'solicitudes/sol-alta-caja', c.campos(solicitud({
    tipo: 'alta', producto: propuesta, productoId: null, productoNombre: 'TOPO CHICO AGUA MINERAL 355mL', creadaPor: LUIS.codigo, creadaPorNombre: LUIS.nombre, creadaEn: en(0, 10, 15),
    vendidoHoy: { precioCentavos: 249, departamento: 'Bebidas +Tx', claseFiscal: 'gravado', caja: 'Caja 2' },
  })));
  await c.rest('PATCH', 'solicitudes/sol-baja', c.campos(solicitud({ tipo: 'baja', producto: null, productoId: 'p-jarritos', productoNombre: 'JARRITOS TAMARINDO 370mL', motivo: 'Ya no lo trae el proveedor', creadaEn: en(0, 11, 0) })));
  await c.rest('PATCH', 'solicitudes/sol-vieja', c.campos(solicitud({
    tipo: 'baja', producto: null, productoId: 'p-viejo', productoNombre: 'GOYA FRIJOL NEGRO 439g', creadaEn: en(2, 11, 0),
    estado: 'aprobada', resueltaPor: c.ADMIN.correo, resueltaEn: en(1, 9, 0),
  })));

  const deHoy = [...luis.ventas, ...maria.ventas];
  const cobradas = deHoy.filter((v) => v.tipo !== 'devolucion');
  return {
    m, dinero, MARIA, LUIS, TIENDA, PRODUCTOS,
    turnos: { ayer, luis, maria },
    hoy: {
      ventas: deHoy,
      total: deHoy.reduce((suma, v) => suma + v.totalCentavos, 0),
      tickets: cobradas.length,
      devoluciones: deHoy.length - cobradas.length,
      impuesto: deHoy.reduce((suma, v) => suma + v.impuestoCentavos, 0),
      porMetodo: Object.fromEntries(m.ticket.METODOS_PAGO.map((metodo) => [metodo, deHoy.reduce((suma, v) => suma + (v.porMetodo?.[metodo] ?? 0), 0)])),
    },
    eventos,
  };
}

module.exports = { sembrarDia, sembrarTurno, en, MARIA, LUIS, TIENDA, PRODUCTOS };
