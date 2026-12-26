/**
 * Una semana de tienda para las pruebas del reporte impreso (reporte.cjs): tres
 * cajas, seis personas, cerca de 3,000 tickets en efectivo, débito y crédito,
 * artículos del catálogo (por pieza y por peso) y ventas libres por departamento,
 * descuentos, cambios de precio, devoluciones, líneas anuladas, tickets
 * cancelados, retiros, entradas y pagos de caja, aperturas de cajón, faltantes y
 * sobrantes, un turno cerrado por un admin y otro que sigue abierto. Además, un
 * mes anterior con un turno pequeño por día, para los reportes de periodos largos.
 *
 * Las ventas y los cortes se arman con los mismos módulos que usa la caja
 * (js/ticket.js y js/turnos.js): los totales son los que daría la caja. Los
 * números salen de una semilla fija, así cada corrida siembra lo mismo. Solo se
 * guardan los turnos con su resumen (el reporte no lee los tickets). Todo queda
 * en los emuladores: nunca toca datos reales.
 */
const c = require('./comun.cjs');

const TIENDA = { id: 'talbot', nombre: 'El Águila Market' };
/** Domingo a sábado. El domingo 1 de noviembre de 2026 cambia la hora en Ontario (día de 25 horas). */
const SEMANA = { desde: '2026-11-01', hasta: '2026-11-07' };
/** El mes anterior, entero. */
const MES = { desde: '2026-10-01', hasta: '2026-10-31' };

const PERSONAS = [
  { codigo: c.EMPLEADA.codigo, nombre: c.EMPLEADA.nombre },
  { codigo: '100124', nombre: 'Luis Ortega' },
  { codigo: '100131', nombre: 'Ana Gutiérrez' },
  { codigo: '100142', nombre: 'Sara Domínguez' },
  { codigo: '100155', nombre: 'Laura Hernández' },
  { codigo: '100167', nombre: 'José Antonio Ramírez Castellanos' }, // un nombre largo, para ver que la tabla aguanta
];

// [id, marca, nombre, presentación, precio en centavos (por libra si se pesa), clase fiscal, unidad, qué tanto se vende, código]
const CATALOGO = [
  ['tortillas', 'LA BANDERITA', 'TORTILLAS DE MAIZ', '30pz', 399, 'tasaCero', 'pieza', 16, '036000291452'],
  ['maseca', 'MASECA', 'HARINA DE MAIZ', '1.8kg', 549, 'tasaCero', 'pieza', 9, '074734040014'],
  ['frijol', 'LA COSTEÑA', 'FRIJOLES NEGROS REFRITOS', '580g', 329, 'tasaCero', 'pieza', 8, '076397004105'],
  ['jalapenos', 'LA COSTEÑA', 'CHILES JALAPEÑOS EN RAJAS', '380g', 279, 'tasaCero', 'pieza', 7, '076397001302'],
  ['chipotle', 'SAN MARCOS', 'CHILES CHIPOTLES ADOBADOS', '215g', 249, 'tasaCero', 'pieza', 5, '074234951518'],
  ['valentina', 'VALENTINA', 'SALSA PICANTE', '370mL', 349, 'tasaCero', 'pieza', 7, '7501234567893'],
  ['tajin', 'TAJIN', 'CLASICO', '142g', 499, 'tasaCero', 'pieza', 6, '633148100013'],
  ['arroz', 'VERDE VALLE', 'ARROZ SUPER EXTRA', '900g', 429, 'tasaCero', 'pieza', 5, '7501071301452'],
  ['queso', 'EL MEXICANO', 'QUESO FRESCO', '283g', 699, 'tasaCero', 'pieza', 8, '042743120010'],
  ['crema', 'EL MEXICANO', 'CREMA MEXICANA', '425g', 549, 'tasaCero', 'pieza', 5, '042743120539'],
  ['chorizo', 'CACIQUE', 'CHORIZO DE PUERCO', '255g', 579, 'tasaCero', 'pieza', 5, '074562000117'],
  ['tostadas', 'CHARRAS', 'TOSTADAS DE MAIZ', '350g', 449, 'tasaCero', 'pieza', 6, '7501030420104'],
  ['mole', 'DOÑA MARIA', 'MOLE ROJO', '235g', 599, 'tasaCero', 'pieza', 3, '7501003340108'],
  ['pan', 'BIMBO', 'CONCHAS', '6pz', 529, 'tasaCero', 'pieza', 6, '7441029500615'],
  ['galletas', 'GAMESA', 'GALLETAS MARIA', '850g', 649, 'gravado', 'pieza', 4, '7501000658107'],
  ['coca', 'COCA-COLA', 'COCA COLA', '355mL', 199, 'gravado', 'pieza', 14, '049000006346'],
  ['coca2', 'COCA-COLA', 'COCA COLA', '2L', 399, 'gravado', 'pieza', 6, '049000050103'],
  ['jarritos', 'JARRITOS', 'TAMARINDO', '370mL', 229, 'gravado', 'pieza', 9, '090478410012'],
  ['jarritos2', 'JARRITOS', 'MANDARINA', '370mL', 229, 'gravado', 'pieza', 7, '090478410029'],
  ['jumex', 'JUMEX', 'NECTAR DE MANGO', '473mL', 219, 'gravado', 'pieza', 6, '076406011001'],
  ['takis', 'BARCEL', 'TAKIS FUEGO', '280g', 599, 'gravado', 'pieza', 8, '757528008680'],
  ['sabritas', 'SABRITAS', 'PAPAS ADOBADAS', '160g', 479, 'gravado', 'pieza', 5, '7501011115330'],
  ['pulparindo', 'DE LA ROSA', 'PULPARINDO', '20pz', 699, 'gravado', 'pieza', 3, '724869002011'],
  ['mazapan', 'DE LA ROSA', 'MAZAPAN', '30pz', 899, 'gravado', 'pieza', 3, '724869003018'],
  ['veladora', 'LA CATEDRAL', 'VELADORA GUADALUPE', '', 499, 'gravado', 'pieza', 2, '817845010127'],
  ['zote', 'ZOTE', 'JABON ROSA', '400g', 279, 'gravado', 'pieza', 3, '7501026005688'],
  ['foca', 'FOCA', 'DETERGENTE EN POLVO', '1kg', 549, 'gravado', 'pieza', 2, '7501026004568'],
  ['aguacate', null, 'AGUACATE HASS', '', 549, 'tasaCero', 'peso', 10, null],
  ['tomatillo', null, 'TOMATILLO', '', 299, 'tasaCero', 'peso', 6, null],
  ['jalapeno', null, 'CHILE JALAPEÑO', '', 249, 'tasaCero', 'peso', 6, null],
  ['poblano', null, 'CHILE POBLANO', '', 399, 'tasaCero', 'peso', 4, null],
  ['limon', null, 'LIMON', '', 299, 'tasaCero', 'peso', 8, null],
  ['platano', null, 'PLATANO MACHO', '', 149, 'tasaCero', 'peso', 4, null],
  ['guajillo', null, 'CHILE GUAJILLO', '', 1099, 'tasaCero', 'peso', 3, null],
].map(([id, marca, nombre, presentacion, precio, claseFiscal, unidadVenta, peso, upc]) => ({
  producto: {
    id: `p-${id}`, upc, plu: null, marca, nombre, presentacion, claseFiscal, unidadVenta,
    precioCentavos: unidadVenta === 'peso' ? 100 : precio, precioPorLbCentavos: unidadVenta === 'peso' ? precio : null, precioPorKgCentavos: null,
  },
  peso,
}));

// Ventas libres: [departamento (como en js/config-pos.js), qué tanto se usa, importe mínimo y máximo en centavos, ¿por peso?]
const DEPARTAMENTOS = [
  [{ id: 'carniceria', nombre: 'Carnicería', claseFiscal: 'tasaCero' }, 10, 899, 1699, true],
  [{ id: 'frutas-verduras', nombre: 'Frutas y verduras', claseFiscal: 'tasaCero' }, 7, 150, 900, false],
  [{ id: 'abarrotes', nombre: 'Abarrotes', claseFiscal: 'tasaCero' }, 5, 199, 1299, false],
  [{ id: 'panaderia', nombre: 'Panadería', claseFiscal: 'tasaCero' }, 4, 125, 650, false],
  [{ id: 'bebidas-tx', nombre: 'Bebidas +Tx', claseFiscal: 'gravado' }, 3, 199, 599, false],
  [{ id: 'varios-tx', nombre: 'Varios +Tx', claseFiscal: 'gravado' }, 2, 299, 2499, false],
];

/** Números al azar repetibles (misma semilla, mismos números). */
function azarDe(semilla) {
  let s = semilla >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const elegir = (azar, opciones, pesoDe) => {
  let resto = azar() * opciones.reduce((acc, o) => acc + pesoDe(o), 0);
  for (const o of opciones) {
    resto -= pesoDe(o);
    if (resto < 0) return o;
  }
  return opciones[opciones.length - 1];
};
const entre = (azar, minimo, maximo) => minimo + Math.floor(azar() * (maximo - minimo + 1));

/** "2026-11-01" → ese día a esa hora local. */
function aLas(dia, hora, minuto = 0) {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(a, m - 1, d, hora, minuto);
}

/** Los días de `desde` a `hasta`, ambos incluidos. */
function diasDe({ desde, hasta }) {
  const dias = [];
  const fin = aLas(hasta, 12).getTime();
  for (let f = aLas(desde, 12); f.getTime() <= fin; f = new Date(f.getFullYear(), f.getMonth(), f.getDate() + 1, 12)) {
    dias.push(`${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`);
  }
  return dias;
}

/**
 * Un turno con sus ventas, cerrado con el resumen que guardaría la caja.
 * @returns {{ id: string, turno: object, ventas: object[] }}
 */
function armarTurno(m, azar, { id, persona, numeroCaja, abre, cierre, tickets, diferencia = 0, forzado = false, abierto = false, consecutivo }) {
  const { lineaDeProducto, lineaDeDepartamento, calcularTicket, registrarPago, armarVenta, folioVenta, claveDia } = m.ticket;
  const base = {
    caja: `talbot-${numeroCaja}`, cajaNombre: `Caja ${numeroCaja}`, numeroCaja, tienda: TIENDA.id, tiendaNombre: TIENDA.nombre,
    cajero: persona.codigo, cajeroNombre: persona.nombre,
  };
  const turno = {
    ...base, estado: 'abierto', abiertoEn: abre, fondoInicialCentavos: 15000, cerradoEn: null, cerradoPor: null, cierreRegistradoEn: null, cierreForzado: false,
    efectivoContadoCentavos: null, conteo: null, diferenciaCentavos: null, resumen: null, notaCierre: null,
  };
  if (abierto) return { id, turno, ventas: [] };

  const lineaAlAzar = (signo) => {
    if (azar() < 0.11) {
      const [departamento, , minimo, maximo, porPeso] = elegir(azar, DEPARTAMENTOS, (d) => d[1]);
      return porPeso
        ? lineaDeDepartamento(departamento, entre(azar, minimo, maximo), { pesoMilesimasLb: signo * entre(azar, 450, 3200) })
        : lineaDeDepartamento(departamento, entre(azar, minimo, maximo), { cantidad: signo });
    }
    const { producto } = elegir(azar, CATALOGO, (p) => p.peso);
    return producto.unidadVenta === 'peso'
      ? lineaDeProducto(producto, { pesoMilesimasLb: signo * entre(azar, 280, 2600) })
      : lineaDeProducto(producto, { cantidad: signo * (azar() < 0.72 ? 1 : entre(azar, 2, 4)) });
  };

  const duracion = cierre.getTime() - abre.getTime();
  const ventas = [];
  for (let n = 1; n <= tickets; n += 1) {
    const fecha = new Date(abre.getTime() + 60000 + Math.floor((duracion - 180000) * (n / (tickets + 1))));
    const devolucion = azar() < 0.006;
    const lineas = [];
    const cuantas = devolucion ? 1 : 1 + Math.floor(azar() ** 1.9 * 7);
    for (let i = 0; i < cuantas; i += 1) lineas.push(lineaAlAzar(devolucion ? -1 : 1));
    const meta = {};
    let descuentoTicket = null;
    if (!devolucion) {
      const suerte = azar();
      if (suerte < 0.007) {
        lineas[0].descuento = { tipo: 'porcentaje', puntosBase: 1000 };
        meta.autorizacion = 'descuento';
      } else if (suerte < 0.011) {
        descuentoTicket = { tipo: 'monto', centavos: 200 };
        meta.autorizacion = 'descuento';
      } else if (suerte < 0.019 && lineas[0].unidad === 'pieza' && lineas[0].productoId) {
        lineas[0].precioOriginalCentavos = lineas[0].precioUnitarioCentavos;
        lineas[0].precioUnitarioCentavos = Math.max(5, Math.round(lineas[0].precioUnitarioCentavos * 0.8));
        meta.autorizacion = 'precio';
      }
      if (azar() < 0.015) {
        meta.lineasAnuladas = azar() < 0.8 ? 1 : 2;
        meta.lineasAnuladasCentavos = meta.lineasAnuladas * entre(azar, 199, 899);
      }
    } else {
      meta.autorizacion = 'devolucion';
    }
    // Dos dólares menos solo en tickets que los aguantan (uno de $1.50 quedaría en cero).
    if (descuentoTicket && calcularTicket(lineas).subtotalCentavos < 1000) descuentoTicket = null;
    const calculo = calcularTicket(lineas, { descuentoTicket });
    const suertePago = azar();
    const metodo = devolucion || suertePago < 0.8 ? 'efectivo' : suertePago < 0.97 ? 'debito' : 'credito';
    const recibido = metodo === 'efectivo' && !devolucion && azar() < 0.7 ? Math.ceil((calculo.totalCentavos + 2) / 500) * 500 : 0;
    const { pago } = registrarPago(calculo.totalCentavos, [], { metodo, montoCentavos: recibido });
    consecutivo.n += 1;
    ventas.push(armarVenta(calculo, [pago], {
      ...base, ...meta, folio: folioVenta(fecha, numeroCaja, consecutivo.n), numero: consecutivo.n, dia: claveDia(fecha),
      tipo: devolucion ? 'devolucion' : 'venta', turno: id, fecha,
    }));
  }

  const movimientos = [];
  const efectivoVendido = ventas.reduce((acc, v) => acc + Math.max(0, v.porMetodo.efectivo), 0);
  for (let retirado = 0; efectivoVendido - retirado > 90000; retirado += 50000) movimientos.push({ tipo: 'retiro', importeCentavos: 50000 });
  if (azar() < 0.12) movimientos.push({ tipo: 'entrada', importeCentavos: 10000 });
  if (azar() < 0.15) movimientos.push({ tipo: 'pago', importeCentavos: entre(azar, 1500, 6500) });
  for (let i = entre(azar, 0, 2); i > 0; i -= 1) movimientos.push({ tipo: 'apertura', importeCentavos: 0 });
  if (azar() < 0.3) movimientos.push({ tipo: 'cancelacion', importeCentavos: entre(azar, 350, 4200) });

  const resumen = m.turnos.resumirTurno({ turno: { ...turno, cerradoEn: cierre }, ventas, movimientos, hasta: cierre.getTime() });
  const contado = resumen.efectivo.esperadoCentavos + diferencia;
  Object.assign(turno, {
    estado: 'cerrado', cerradoEn: cierre, cerradoPor: forzado ? c.ADMIN.correo : persona.codigo, cierreRegistradoEn: cierre, cierreForzado: forzado, resumen,
    efectivoContadoCentavos: contado, diferenciaCentavos: diferencia,
  });
  return { id, turno, ventas };
}

/**
 * Los turnos de la semana (sin guardarlos). Caja 1 abre mañana y tarde; Caja 2, un turno
 * largo; Caja 3, solo viernes, sábado y domingo. El sábado queda un turno abierto.
 */
function turnosDeLaSemana(m) {
  const azar = azarDe(20261101);
  const [maria, luis, ana, sara, laura, jose] = PERSONAS;
  const turnos = [];
  const diferencias = { '2026-11-02-1m': -500, '2026-11-03-2': 235, '2026-11-05-1t': -25, '2026-11-06-3': -1000, '2026-11-07-2': 5 };
  for (const [i, dia] of diasDe(SEMANA).entries()) {
    const finDeSemana = i === 0 || i >= 5; // domingo, viernes y sábado
    const mas = finDeSemana ? 1.28 : 1;
    const consecutivos = [{ n: 0 }, { n: 0 }, { n: 0 }];
    const turno = (sufijo, datos) => turnos.push(armarTurno(m, azar, {
      id: `sem-${dia}-${sufijo}`, consecutivo: consecutivos[datos.numeroCaja - 1], diferencia: diferencias[`${dia}-${sufijo}`] ?? 0, ...datos,
    }));
    turno('1m', { persona: i % 2 ? maria : ana, numeroCaja: 1, abre: aLas(dia, 8, 2), cierre: aLas(dia, 15, 4), tickets: Math.round(102 * mas) });
    turno('1t', { persona: i % 2 ? sara : luis, numeroCaja: 1, abre: aLas(dia, 15, 10), cierre: aLas(dia, 21, 6), tickets: Math.round(84 * mas) });
    turno('2', { persona: i % 2 ? laura : maria, numeroCaja: 2, abre: aLas(dia, 9, 0), cierre: aLas(dia, 19, 32), tickets: Math.round(152 * mas), forzado: dia === '2026-11-04' });
    if (finDeSemana) turno('3', { persona: jose, numeroCaja: 3, abre: aLas(dia, 10, 0), cierre: aLas(dia, 18, 15), tickets: 118 });
  }
  // Un turno que sigue abierto: no entra en el reporte, y el reporte lo dice.
  turnos.push(armarTurno(m, azar, { id: 'sem-abierto', persona: sara, numeroCaja: 3, abre: aLas(SEMANA.hasta, 18, 30), abierto: true }));
  return turnos;
}

/** Un turno pequeño por día del mes anterior (para reportes por semana y por mes). */
function turnosDelMes(m) {
  const azar = azarDe(20261001);
  return diasDe(MES).map((dia, i) => armarTurno(m, azar, {
    id: `mes-${dia}`, persona: PERSONAS[i % 4], numeroCaja: 1 + (i % 2), abre: aLas(dia, 9, 0), cierre: aLas(dia, 17, 0),
    tickets: 6 + (i % 5), consecutivo: { n: 0 },
  }));
}

async function guardarTurnos(turnos) {
  for (let i = 0; i < turnos.length; i += 8) {
    await Promise.all(turnos.slice(i, i + 8).map(({ id, turno }) => c.rest('PATCH', `turnos/${id}`, c.campos(turno))));
  }
}

/**
 * Siembra el administrador, las tiendas y los turnos de la semana y del mes anterior.
 * @returns {Promise<{ m: object, semana: object[], mes: object[] }>} los módulos de la caja y lo sembrado
 */
async function sembrarSemana() {
  const m = { ticket: await import('../../js/ticket.js'), turnos: await import('../../js/turnos.js') };
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.rest('PATCH', `stores/${TIENDA.id}`, c.campos({ nombre: TIENDA.nombre, direccion: '42 Erie St S, Leamington ON N8H 3A9', activo: true }));
  const semana = turnosDeLaSemana(m);
  const mes = turnosDelMes(m);
  await guardarTurnos([...semana, ...mes]);
  return { m, semana, mes };
}

module.exports = { TIENDA, SEMANA, MES, PERSONAS, sembrarSemana, turnosDeLaSemana, turnosDelMes, diasDe, aLas };
