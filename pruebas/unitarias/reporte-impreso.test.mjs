import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lineaDeProducto, lineaDeDepartamento, calcularTicket, registrarPago, armarVenta, claveDia, METODOS_PAGO } from '../../js/ticket.js';
import { resumirTurno, sumarResumenes, ventasNetas, milisDe } from '../../js/turnos.js';
import { configConDefectos } from '../../js/config-pos.js';
import { cargarIngles, fijarIdioma, faltantes } from '../../js/idioma.js';
import {
  modeloPortada, textoPeriodo, tituloReporte, tramosDelPeriodo, tramosPorHora, MAXIMO_DIAS, MAXIMO_DIAS_POR_SEMANA,
} from '../../js/reporte-impreso.js';

const CONFIG = configConDefectos(null); // HST al 13 %
const TAJIN = { id: 'p-tajin', upc: '633148100013', nombre: 'Clasico', marca: 'Tajin', presentacion: '142g', precioCentavos: 499, unidadVenta: 'pieza', claseFiscal: 'gravado' };
const AGUACATE = { id: 'p-aguacate', plu: '4225', nombre: 'Aguacate', presentacion: '', precioCentavos: 100, unidadVenta: 'peso', precioPorLbCentavos: 549, precioPorKgCentavos: null, claseFiscal: 'tasaCero' };
const CARNE = { id: 'carniceria', nombre: 'Carnicería', claseFiscal: 'tasaCero' };
const MARIA = { cajero: '100123', cajeroNombre: 'María López' };
const LUIS = { cajero: '100124', cajeroNombre: 'Luis Ortega' };
const SARA = { cajero: '100142', cajeroNombre: 'Sara Domínguez' };
const NBSP = '\u00a0';

/** Corre `prueba` con la página en inglés y vuelve al español (el de siempre en Node). */
async function enInglesDurante(prueba) {
  await cargarIngles();
  fijarIdioma('en');
  try {
    return await prueba();
  } finally {
    fijarIdioma(null);
  }
}

/** [año, mes (1 a 12), día] de 'AAAA-MM-DD'. */
const partesDe = (dia) => dia.split('-').map(Number);
const aLas = (dia, hora, minuto = 0) => {
  const [a, m, d] = partesDe(dia);
  return new Date(a, m - 1, d, hora, minuto);
};

let folio = 0;
/** Una venta armada como la arma la caja. `lineas` son líneas de ticket; `extra`, lo que lleva la venta (tipo, líneas anuladas…). */
function venta(dia, hora, lineas, metodo, recibido = 0, extra = {}) {
  folio += 1;
  const { descuentoTicket = null, ...meta } = extra;
  const calculo = calcularTicket(lineas, { descuentoTicket });
  const { pago } = registrarPago(calculo.totalCentavos, [], { metodo, montoCentavos: recibido });
  return armarVenta(calculo, [pago], { folio: `f-${folio}`, numero: folio, dia, turno: 't', fecha: aLas(dia, hora, 15), ...meta });
}

/** Un turno cerrado con su resumen, como queda guardado; `diferencia` es lo contado menos lo esperado. */
function turnoCerrado({ dia, abre = 8, cierra = 16, persona = MARIA, caja = 1, tienda = 'talbot', tiendaNombre = 'El Águila Market', ventas = [], movimientos = [], diferencia = 0 }) {
  const turno = {
    estado: 'cerrado', tienda, tiendaNombre, caja: `${tienda}-${caja}`, cajaNombre: `Caja ${caja}`, ...persona,
    fondoInicialCentavos: 15000, abiertoEn: aLas(dia, abre, 2), cerradoEn: aLas(dia, cierra, 5), diferenciaCentavos: diferencia,
  };
  turno.resumen = resumirTurno({ turno, ventas, movimientos, departamentos: [CARNE], hasta: turno.cerradoEn.getTime() });
  return turno;
}

const turnoAbierto = (dia, persona = SARA) => ({
  estado: 'abierto', tienda: 'talbot', tiendaNombre: 'El Águila Market', caja: 'talbot-3', cajaNombre: 'Caja 3', ...persona,
  fondoInicialCentavos: 15000, abiertoEn: aLas(dia, 18, 30), cerradoEn: null,
});

/** Los grupos que arma js/bo-reportes.js (calcular) con los turnos del filtro. */
function calcular(turnos) {
  const cerrados = turnos.filter((tu) => tu.estado === 'cerrado' && tu.resumen);
  const abiertos = turnos.filter((tu) => tu.estado === 'abierto');
  const agrupar = (claveDe, nombreDe) => {
    const grupos = new Map();
    for (const tu of cerrados) {
      const clave = claveDe(tu);
      const g = grupos.get(clave) ?? { clave, nombre: nombreDe(tu), turnos: [] };
      g.turnos.push(tu);
      grupos.set(clave, g);
    }
    return [...grupos.values()].map((g) => ({ ...g, resumen: sumarResumenes(g.turnos.map((tu) => tu.resumen)), diferencia: g.turnos.reduce((acc, tu) => acc + (tu.diferenciaCentavos ?? 0), 0) }));
  };
  const diaDe = (tu) => claveDia(new Date(milisDe(tu.abiertoEn)));
  return {
    cerrados,
    abiertos,
    total: sumarResumenes(cerrados.map((tu) => tu.resumen)),
    porDia: agrupar(diaDe, diaDe),
    porPersona: agrupar((tu) => tu.cajero, (tu) => tu.cajeroNombre).sort((a, b) => b.resumen.totalCentavos - a.resumen.totalCentavos),
  };
}

const modelo = (turnos, desde, hasta, extra = {}) => modeloPortada({ calculo: calcular(turnos), config: CONFIG, desde, hasta, ...extra });
const suma = (lista, campo) => lista.reduce((acc, x) => acc + x[campo], 0);
/** «38.6 %» / «38.6%» → 386 décimas; '' → 0. */
const decimas = (parte) => (parte ? Math.round(Number.parseFloat(parte) * 10) : 0);

/**
 * La semana de la prueba (domingo 1 a sábado 7 de noviembre de 2026), tres turnos cerrados y uno abierto:
 *  lunes, María, caja 1: dos Tajín en efectivo ($11.28 → $11.30), carnicería $12.50 con débito y la devolución de un Tajín (−$5.64 → −$5.65);
 *  martes, Luis, caja 2: un Tajín con 10 % de descuento a crédito ($5.07) y 1.250 lb de aguacate en efectivo ($6.86 → $6.85);
 *  martes, María, caja 1: tres Tajín en efectivo ($16.92 → $16.90), con una línea anulada y un ticket cancelado antes.
 */
function semana() {
  const lunes = '2026-11-02';
  const martes = '2026-11-03';
  const conDescuento = lineaDeProducto(TAJIN, { cantidad: 1 });
  conDescuento.descuento = { tipo: 'porcentaje', puntosBase: 1000 };
  return [
    turnoCerrado({
      dia: lunes,
      diferencia: -500,
      ventas: [
        venta(lunes, 9, [lineaDeProducto(TAJIN, { cantidad: 2 })], 'efectivo', 2000),
        venta(lunes, 10, [lineaDeDepartamento(CARNE, 1250, { cantidad: 1 })], 'debito'),
        venta(lunes, 11, [lineaDeProducto(TAJIN, { cantidad: -1 })], 'efectivo', 0, { tipo: 'devolucion', autorizacion: 'a1', autorizadoPor: 'admin' }),
      ],
    }),
    turnoCerrado({
      dia: martes,
      persona: LUIS,
      caja: 2,
      abre: 9,
      ventas: [
        venta(martes, 12, [conDescuento], 'credito', 0, { autorizacion: 'a2', autorizadoPor: '100123' }),
        venta(martes, 13, [lineaDeProducto(AGUACATE, { pesoMilesimasLb: 1250 })], 'efectivo'),
      ],
    }),
    turnoCerrado({
      dia: martes,
      abre: 15,
      cierra: 21,
      ventas: [venta(martes, 16, [lineaDeProducto(TAJIN, { cantidad: 3 })], 'efectivo', 0, { lineasAnuladas: 1, lineasAnuladasCentavos: 299 })],
      movimientos: [{ tipo: 'cancelacion', importeCentavos: 731 }, { tipo: 'apertura', importeCentavos: 0 }],
    }),
    turnoAbierto('2026-11-07'),
  ];
}

describe('hoja impresa del reporte: el modelo de la primera hoja (js/reporte-impreso.js)', () => {
  const turnos = semana();
  const m = modelo(turnos, '2026-11-01', '2026-11-07');
  const r = calcular(turnos).total;

  it('la semana de la prueba da lo que se cuenta a mano', () => {
    assert.equal(r.ventas, 5);
    assert.equal(r.devoluciones, 1);
    assert.equal(r.totalCentavos, 1128 + 1250 - 564 + 507 + 686 + 1692);
    assert.equal(ventasNetas(r), 998 + 1250 - 499 + 449 + 686 + 1497);
    assert.equal(r.impuestoCentavos, 130 - 65 + 58 + 195);
    assert.equal(r.descuentosCentavos, 50);
    assert.deepEqual(r.porMetodo, { efectivo: 1130 - 565 + 685 + 1690, debito: 1250, credito: 507, otro: 0 });
    assert.equal(r.redondeoCentavos, 2 - 1 - 1 - 2);
  });

  it('encabezado: la tienda de los turnos, el título de una semana, sus fechas y la frase con lo vendido', () => {
    assert.equal(m.marca, 'El Águila Market');
    assert.equal(m.titulo, 'Reporte semanal de ventas');
    assert.equal(m.periodoTexto, 'Del 1 al 7 de noviembre de 2026');
    assert.equal(m.frase, `La tienda vendió $46.99 con impuesto, en 5 ventas. Los clientes pagaron cerca de un 62${NBSP}% en efectivo, un 27${NBSP}% con débito y un 11${NBSP}% con crédito.`);
    assert.deepEqual(m.avisos, ['Un turno del periodo sigue abierto y todavía no entra en el reporte: se suma cuando se cierre.']);
    assert.equal(m.fuente, 'Fuente: Águila POS, 3 turnos cerrados del 2026-11-01 al 2026-11-07.');
  });

  it('los cuatro recuadros: total, ventas netas, el 13 % del total y la venta promedio sin impuesto', () => {
    assert.deepEqual(m.fichas.map((f) => [f.clave, f.etiqueta, f.valor]), [
      ['total', 'Total con impuesto', '$46.99'],
      ['netas', 'Ventas netas, sin impuesto', '$43.81'],
      ['tasa', `13${NBSP}% del total con impuesto`, '$6.11'], // 13 % de 4699 = 610.87
      ['promedio', 'Venta promedio, sin impuesto', '$9.76'], // (4381 netas + 499 devueltos) / 5 ventas
    ]);
    assert.deepEqual(m.fichas.map((f) => Boolean(f.heroe)), [true, false, false, false]);
  });

  it('«Cómo se llega al total» suma renglón por renglón hasta el total', () => {
    assert.deepEqual(m.suma.map((f) => [f.clave, f.etiqueta, f.valor]), [
      ['ventas', 'Ventas', '$49.30'],
      ['descuentos', 'Descuentos', '-$0.50'],
      ['devoluciones', 'Devoluciones (sin impuesto)', '-$4.99'],
      ['netas', 'Ventas netas', '$43.81'],
      ['impuesto', 'HST cobrado', '$3.18'],
      ['total', 'Total con impuesto', '$46.99'],
    ]);
    const c = Object.fromEntries(m.suma.map((f) => [f.clave, f.centavos]));
    assert.equal(c.ventas, r.brutoVentasCentavos, 'la primera fila es lo vendido antes de descuentos y devoluciones');
    assert.equal(c.ventas + c.descuentos + c.devoluciones, c.netas);
    assert.equal(c.netas + c.impuesto, c.total);
    assert.equal(m.suma.at(-1).total, true);
  });

  it('formas de pago: cada una con su monto y su parte; las partes suman 100.0 y el total es lo cobrado', () => {
    assert.deepEqual(m.pagos.filas.map((f) => [f.clave, f.nombre, f.monto, f.parte]), [
      ['efectivo', 'Efectivo', '$29.40', '62.6 %'],
      ['debito', 'Débito', '$12.50', '26.6 %'],
      ['credito', 'Crédito', '$5.07', '10.8 %'],
    ]);
    assert.equal(suma(m.pagos.filas, 'centavos'), m.pagos.totalCentavos);
    assert.equal(m.pagos.total, '$46.97');
    assert.equal(m.pagos.filas.reduce((acc, f) => acc + decimas(f.parte), 0), 1000);
    assert.equal(m.pagos.totalCentavos - r.totalCentavos, r.redondeoCentavos);
  });

  it('ventas por día: los siete días (también los que no vendieron), con barras y partes que suman 100.0', () => {
    assert.equal(m.periodo.modo, 'dia');
    assert.equal(m.periodo.titulo, 'Ventas por día');
    assert.deepEqual(m.periodo.filas.map((f) => [f.primero, f.tickets, f.monto, f.parte, f.barra]), [
      ['2026-11-01', 0, '$0.00', '', 0],
      ['2026-11-02', 2, '$18.14', '38.6 %', 62.9],
      ['2026-11-03', 3, '$28.85', '61.4 %', 100],
      ['2026-11-04', 0, '$0.00', '', 0],
      ['2026-11-05', 0, '$0.00', '', 0],
      ['2026-11-06', 0, '$0.00', '', 0],
      ['2026-11-07', 0, '$0.00', '', 0],
    ]);
    assert.match(m.periodo.filas[0].etiqueta, /^Domingo, 1 nov\.?$/);
    assert.match(m.periodo.filas[6].etiqueta, /^Sábado, 7 nov\.?$/);
    assert.equal(m.periodo.tickets, r.ventas);
    assert.equal(m.periodo.totalCentavos, r.totalCentavos);
    assert.equal(m.notaMontos, 'Lo vendido incluye el impuesto.');
  });

  it('ventas por persona, de quien más vendió a quien menos, y su total es el del reporte', () => {
    assert.deepEqual(m.personas.filas.map((f) => [f.nombre, f.codigo, f.tickets, f.monto]), [
      ['María López', '100123', 3, '$35.06'],
      ['Luis Ortega', '100124', 2, '$11.93'],
    ]);
    assert.equal(m.personas.tickets, r.ventas);
    assert.equal(m.personas.totalCentavos, r.totalCentavos);
  });

  it('correcciones: líneas anuladas, tickets cancelados y devoluciones (con impuesto)', () => {
    assert.deepEqual(m.correcciones.map((f) => [f.clave, f.etiqueta, f.cantidad, f.monto]), [
      ['anuladas', 'Líneas anuladas', 1, '$2.99'],
      ['canceladas', 'Tickets cancelados', 1, '$7.31'],
      ['devoluciones', 'Devoluciones (con impuesto)', 1, '$5.64'],
    ]);
  });

  it('las notas dicen de dónde sale el impuesto, qué son las correcciones y por qué lo cobrado no es el total', () => {
    assert.deepEqual(m.notas, [
      `Se cobraron $3.18 de HST: el 13${NBSP}% sobre $24.45 de artículos gravados solamente. El recuadro «13${NBSP}% del total con impuesto» es un cálculo sobre el total completo, no el impuesto cobrado.`,
      'Las líneas anuladas y los tickets cancelados van como información: no se cobraron y no están en el total. Las devoluciones ya están restadas del total.',
      'El total cobrado ($46.97) es $0.02 menos que el total con impuesto ($46.99): el efectivo se redondea a 5 centavos.',
    ]);
  });

  it('en inglés: los mismos números con sus textos', async () => {
    await enInglesDurante(() => {
      faltantes.clear();
      const en = modelo(turnos, '2026-11-01', '2026-11-07');
      assert.equal(en.titulo, 'Weekly Sales Report');
      assert.equal(en.periodoTexto, 'November 1 to 7, 2026');
      assert.equal(en.frase, 'The store sold $46.99 including tax, across 5 sales. Customers paid about 62% in cash, 27% by debit and 11% by credit.');
      assert.deepEqual(en.avisos, ['One shift in this period is still open and is not in the report yet: it is added once it is closed.']);
      assert.deepEqual(en.fichas.map((f) => f.etiqueta), ['Total including tax', 'Net sales, before tax', '13% of total including tax', 'Average sale, before tax']);
      assert.deepEqual(en.fichas.map((f) => f.valor), m.fichas.map((f) => f.valor));
      assert.deepEqual(en.suma.map((f) => f.etiqueta), ['Sales', 'Discounts', 'Returns (before tax)', 'Net sales', 'HST collected', 'Total including tax']);
      assert.deepEqual(en.pagos.filas.map((f) => [f.nombre, f.parte]), [['Cash', '62.6%'], ['Debit', '26.6%'], ['Credit', '10.8%']]);
      assert.equal(en.periodo.titulo, 'Sales by Day');
      assert.match(en.periodo.filas[1].etiqueta, /^Monday, Nov\.? 2$/);
      assert.deepEqual(en.correcciones.map((f) => f.etiqueta), ['Voided lines', 'Cancelled tickets', 'Returns (including tax)']);
      assert.deepEqual(en.notas, [
        'The registers collected $3.18 of HST: 13% on $24.45 of taxable items only. The “13% of total including tax” box is a calculation on the full total, not tax collected.',
        'Voided lines and cancelled tickets are listed for information: they were not charged and are not in the total. Returns are already subtracted from the total.',
        'Total paid ($46.97) is $0.02 less than the total including tax ($46.99): cash is rounded to the nearest 5 cents.',
      ]);
      assert.equal(en.fuente, 'Source: Águila POS, 3 closed shifts from 2026-11-01 to 2026-11-07.');
      assert.equal(en.notaMontos, 'Sold amounts include tax.');
      assert.deepEqual([...faltantes], [], 'ningún texto de la hoja se queda sin traducir');
    });
  });

  it('con una caja o una tienda elegida en los filtros, el encabezado y la frase lo dicen', () => {
    const deCaja = modelo(turnos, '2026-11-01', '2026-11-07', { tienda: 'El Águila Market', caja: 'Caja 2', tiendas: ['El Águila Market', 'Águila Erie'] });
    assert.equal(deCaja.marca, 'El Águila Market · Caja 2');
    assert.match(deCaja.frase, /^Caja 2 vendió \$46\.99 con impuesto, en 5 ventas\./);
    const dosTiendas = [...turnos, turnoCerrado({ dia: '2026-11-04', tienda: 'erie', tiendaNombre: 'Águila Erie', ventas: [venta('2026-11-04', 10, [lineaDeDepartamento(CARNE, 500, { cantidad: 1 })], 'debito')] })];
    const negocio = modelo(dosTiendas, '2026-11-01', '2026-11-07', { tiendas: ['El Águila Market', 'Águila Erie'] });
    assert.equal(negocio.marca, 'El Águila Market · Águila Erie');
    assert.match(negocio.frase, /^El negocio vendió \$51\.99 con impuesto, en 6 ventas\./);
  });
});

describe('hoja impresa del reporte: periodos sin ventas, de una venta y casos raros', () => {
  it('sin turnos cerrados: lo dice, todo en ceros, sin promedio y sin notas', () => {
    const vacio = modelo([], '2026-09-01', '2026-09-07', { tiendas: ['El Águila Market'] });
    assert.equal(vacio.marca, 'El Águila Market', 'con una sola tienda en el negocio, su nombre');
    assert.equal(modelo([], '2026-09-01', '2026-09-07', { tiendas: ['A', 'B'] }).marca, 'Águila Marketplace');
    assert.equal(vacio.frase, 'No hay ventas de turnos cerrados en este periodo.');
    assert.deepEqual(vacio.avisos, []);
    assert.deepEqual(vacio.fichas.map((f) => f.valor), ['$0.00', '$0.00', '$0.00', '—']);
    assert.deepEqual(vacio.suma.map((f) => f.clave), ['ventas', 'descuentos', 'netas', 'impuesto', 'total'], 'sin devoluciones no hay renglón de devoluciones');
    assert.deepEqual(vacio.pagos.filas.map((f) => [f.clave, f.monto, f.parte]), [['efectivo', '$0.00', '']]);
    assert.equal(vacio.periodo.filas.length, 7);
    assert.ok(vacio.periodo.filas.every((f) => f.centavos === 0 && f.parte === '' && f.barra === 0));
    assert.deepEqual(vacio.personas, { filas: [], tickets: 0, totalCentavos: 0 });
    assert.deepEqual(vacio.notas, []);
    assert.equal(vacio.fuente, 'Fuente: Águila POS, 0 turnos cerrados del 2026-09-01 al 2026-09-07.');
  });

  it('una sola venta en efectivo, de un turno: singulares y «todo en efectivo»', () => {
    const dia = '2026-11-05';
    const uno = modelo([turnoCerrado({ dia, ventas: [venta(dia, 10, [lineaDeDepartamento(CARNE, 1000, { cantidad: 1 })], 'efectivo')] })], dia, dia);
    assert.equal(uno.titulo, 'Reporte de ventas del día');
    assert.equal(uno.frase, 'La tienda vendió $10.00 con impuesto, en una venta. Los clientes pagaron todo en efectivo.');
    assert.equal(uno.fuente, 'Fuente: Águila POS, un turno cerrado del 2026-11-05 al 2026-11-05.');
    assert.deepEqual(uno.pagos.filas.map((f) => [f.clave, f.parte]), [['efectivo', '100.0 %']]);
    assert.deepEqual(uno.notas, ['Se cobraron $0.00 de HST: el 13\u00a0% sobre $0.00 de artículos gravados solamente. El recuadro «13\u00a0% del total con impuesto» es un cálculo sobre el total completo, no el impuesto cobrado.']);
  });

  it('varios turnos abiertos se avisan en plural', () => {
    const abiertos = modelo([turnoAbierto('2026-11-07'), turnoAbierto('2026-11-07', LUIS)], '2026-11-07', '2026-11-07');
    assert.deepEqual(abiertos.avisos, ['2 turnos del periodo siguen abiertos y todavía no entran en el reporte: se suman cuando se cierren.']);
    assert.equal(abiertos.marca, 'El Águila Market', 'la tienda sale de los turnos abiertos si no hay cerrados');
  });

  it('una forma de pago que devolvió más de lo que cobró sale en negativo y sin parte; una parte mínima dice «<0.1 %»', () => {
    const dia = '2026-11-05';
    const turnos = [turnoCerrado({
      dia,
      ventas: [
        venta(dia, 9, [lineaDeDepartamento(CARNE, 200000, { cantidad: 1 })], 'debito'),
        venta(dia, 10, [lineaDeDepartamento(CARNE, 100, { cantidad: 1 })], 'credito'),
        venta(dia, 11, [lineaDeDepartamento(CARNE, 500, { cantidad: -1 })], 'efectivo', 0, { tipo: 'devolucion', autorizacion: 'a1', autorizadoPor: 'admin' }),
      ],
    })];
    const raro = modelo(turnos, dia, dia);
    assert.deepEqual(raro.pagos.filas.map((f) => [f.clave, f.monto, f.parte]), [
      ['efectivo', '-$5.00', ''],
      ['debito', '$2,000.00', '100.0 %'],
      ['credito', '$1.00', '<0.1 %'],
    ]);
    assert.equal(raro.pagos.total, '$1,996.00');
    assert.equal(raro.frase, 'La tienda vendió $1,996.00 con impuesto, en 2 ventas. Los clientes pagaron cerca de un 100\u00a0% con débito.');
    assert.equal(raro.fichas[3].valor, '$1,000.50', 'el promedio es de lo vendido: la devolución no lo baja');
  });

  it('si lo guardado no cuadra, la hoja lo dice en vez de callarlo', () => {
    const turnos = semana();
    turnos[0].resumen.porMetodo.debito += 300; // cobrado ≠ total + redondeo
    turnos[1].resumen.impuestoCentavos += 7; // netas + impuesto ≠ total
    const descuadrado = modelo(turnos, '2026-11-01', '2026-11-07');
    assert.ok(descuadrado.notas.includes('El total cobrado ($49.97) no coincide con el total con impuesto ($46.99): hay $2.98 de diferencia y el redondeo del efectivo suma -$0.02.'));
    assert.ok(descuadrado.notas.includes('Las ventas netas más el impuesto no dan el total guardado: hay $0.07 de diferencia. Conviene verificar los turnos del periodo en Turnos.'));
    // Un impuesto que no corresponde a la tasa sobre lo gravado no se explica con la tasa.
    turnos[2].resumen.impuestoCentavos += 500;
    assert.match(modelo(turnos, '2026-11-01', '2026-11-07').notas[0], /^Se cobraron \$8\.25 de HST sobre \$24\.45 de artículos gravados\. El recuadro/);
  });

  it('cuando el efectivo se redondea hacia arriba, la nota dice «más»', () => {
    const dia = '2026-11-05';
    const arriba = modelo([turnoCerrado({ dia, ventas: [venta(dia, 10, [lineaDeProducto(TAJIN, { cantidad: 2 })], 'efectivo', 2000)] })], dia, dia);
    assert.equal(arriba.notas.at(-1), 'El total cobrado ($11.30) es $0.02 más que el total con impuesto ($11.28): el efectivo se redondea a 5 centavos.');
  });

  it('las partes siempre suman 100.0 y las tablas el total, con montos cualesquiera', () => {
    let semilla = 20261226;
    const azar = () => {
      semilla = (Math.imul(semilla, 1664525) + 1013904223) >>> 0;
      return semilla / 4294967296;
    };
    for (let vuelta = 0; vuelta < 40; vuelta += 1) {
      const turnos = [];
      for (let d = 1; d <= 7; d += 1) {
        const dia = `2026-11-0${d}`;
        const ventas = [];
        for (let n = 0, cuantas = Math.floor(azar() * 6); n < cuantas; n += 1) {
          const lineas = azar() < 0.5 ? [lineaDeProducto(TAJIN, { cantidad: 1 + Math.floor(azar() * 4) })] : [lineaDeDepartamento(CARNE, 100 + Math.floor(azar() * 9000), { cantidad: 1 })];
          ventas.push(venta(dia, 9 + Math.floor(azar() * 10), lineas, METODOS_PAGO[Math.floor(azar() * METODOS_PAGO.length)]));
        }
        if (ventas.length) turnos.push(turnoCerrado({ dia, persona: [MARIA, LUIS, SARA][Math.floor(azar() * 3)], ventas }));
      }
      const x = modelo(turnos, '2026-11-01', '2026-11-07');
      const total = calcular(turnos).total;
      for (const filas of [x.pagos.filas, x.periodo.filas]) {
        const positivas = filas.filter((f) => f.centavos > 0);
        if (positivas.length) assert.equal(positivas.reduce((acc, f) => acc + decimas(f.parte), 0), 1000, JSON.stringify(filas.map((f) => f.parte)));
      }
      assert.equal(suma(x.pagos.filas, 'centavos'), total.totalCentavos + total.redondeoCentavos);
      assert.equal(suma(x.periodo.filas, 'centavos'), total.totalCentavos);
      assert.equal(suma(x.personas.filas, 'centavos'), total.totalCentavos);
      assert.equal(suma(x.periodo.filas, 'tickets'), total.ventas);
      const c = Object.fromEntries(x.suma.map((f) => [f.clave, f.centavos]));
      assert.equal(c.ventas + c.descuentos + (c.devoluciones ?? 0) + c.impuesto, c.total);
      assert.equal(Math.max(0, ...x.periodo.filas.map((f) => f.barra)), turnos.length ? 100 : 0);
    }
  });
});

describe('hoja impresa del reporte: título, fechas y tramos del periodo', () => {
  it('el título dice si es un día, una semana, un mes entero u otro periodo', () => {
    assert.equal(tituloReporte('2026-11-06', '2026-11-06'), 'Reporte de ventas del día');
    assert.equal(tituloReporte('2026-11-01', '2026-11-07'), 'Reporte semanal de ventas');
    assert.equal(tituloReporte('2026-10-28', '2026-11-03'), 'Reporte semanal de ventas');
    assert.equal(tituloReporte('2026-10-01', '2026-10-31'), 'Reporte mensual de ventas');
    assert.equal(tituloReporte('2026-02-01', '2026-02-28'), 'Reporte mensual de ventas');
    assert.equal(tituloReporte('2028-02-01', '2028-02-29'), 'Reporte mensual de ventas');
    assert.equal(tituloReporte('2028-02-01', '2028-02-28'), 'Reporte de ventas', 'febrero bisiesto sin su último día no es el mes entero');
    assert.equal(tituloReporte('2026-10-02', '2026-10-31'), 'Reporte de ventas');
    assert.equal(tituloReporte('2026-10-01', '2026-11-07'), 'Reporte de ventas');
  });

  it('las fechas del periodo, en español y en inglés', async () => {
    assert.equal(textoPeriodo('2026-11-06', '2026-11-06'), 'Viernes, 6 de noviembre de 2026');
    assert.equal(textoPeriodo('2026-11-01', '2026-11-07'), 'Del 1 al 7 de noviembre de 2026');
    assert.equal(textoPeriodo('2026-10-25', '2026-11-07'), 'Del 25 de octubre al 7 de noviembre de 2026');
    assert.equal(textoPeriodo('2026-12-28', '2027-01-03'), 'Del 28 de diciembre de 2026 al 3 de enero de 2027');
    await enInglesDurante(() => {
      assert.equal(textoPeriodo('2026-11-06', '2026-11-06'), 'Friday, November 6, 2026');
      assert.equal(textoPeriodo('2026-11-01', '2026-11-07'), 'November 1 to 7, 2026');
      assert.equal(textoPeriodo('2026-10-25', '2026-11-07'), 'October 25 to November 7, 2026');
      assert.equal(textoPeriodo('2026-12-28', '2027-01-03'), 'December 28, 2026 to January 3, 2027');
      assert.equal(tituloReporte('2026-11-06', '2026-11-06'), 'Daily Sales Report');
      assert.equal(tituloReporte('2026-10-01', '2026-10-31'), 'Monthly Sales Report');
      assert.equal(tituloReporte('2026-10-01', '2026-11-07'), 'Sales Report');
    });
  });

  /** Un grupo por día con `centavos` vendidos en una venta. */
  const grupo = (clave, centavos) => ({ clave, resumen: { ventas: 1, totalCentavos: centavos } });

  it(`hasta ${MAXIMO_DIAS} días van día por día; hasta ${MAXIMO_DIAS_POR_SEMANA}, por semana de domingo a sábado; después, por mes`, async () => {
    const catorce = tramosDelPeriodo([grupo('2026-10-25', 100), grupo('2026-11-07', 300)], '2026-10-25', '2026-11-07');
    assert.equal(catorce.modo, 'dia');
    assert.equal(catorce.tramos.length, 14);
    assert.deepEqual([catorce.tramos[0].centavos, catorce.tramos[13].centavos, suma(catorce.tramos, 'centavos')], [100, 300, 400]);

    // Del jueves 1 de octubre al sábado 7 de noviembre de 2026: la primera semana empieza en jueves.
    const semanas = tramosDelPeriodo([grupo('2026-10-01', 100), grupo('2026-10-03', 50), grupo('2026-10-04', 200), grupo('2026-10-31', 400), grupo('2026-11-01', 800)], '2026-10-01', '2026-11-07');
    assert.equal(semanas.modo, 'semana');
    assert.deepEqual(semanas.tramos.map((x) => [x.primero, x.ultimo, x.tickets, x.centavos]), [
      ['2026-10-01', '2026-10-03', 2, 150],
      ['2026-10-04', '2026-10-10', 1, 200],
      ['2026-10-11', '2026-10-17', 0, 0],
      ['2026-10-18', '2026-10-24', 0, 0],
      ['2026-10-25', '2026-10-31', 1, 400],
      ['2026-11-01', '2026-11-07', 1, 800],
    ]);
    assert.match(semanas.tramos[0].etiqueta, /^1 al 3 de oct$/);
    assert.match(semanas.tramos[5].etiqueta, /^1 al 7 de nov$/);
    // Una semana a caballo entre dos meses lleva los dos.
    const dosMeses = tramosDelPeriodo([], '2026-10-27', '2026-11-12');
    assert.match(dosMeses.tramos[1].etiqueta, /^1 al 7 de nov$/);
    assert.match(dosMeses.tramos[0].etiqueta, /^27 al 31 de oct$/);
    const cruzada = tramosDelPeriodo([], '2026-11-27', '2026-12-13');
    assert.match(cruzada.tramos[1].etiqueta, /^29 de nov al 5 de dic$/);
    await enInglesDurante(() => {
      assert.match(tramosDelPeriodo([], '2026-11-27', '2026-12-13').tramos[1].etiqueta, /^Nov 29 to Dec 5$/);
      assert.match(tramosDelPeriodo([], '2026-10-01', '2026-11-07').tramos[0].etiqueta, /^Oct 1 to 3$/);
    });

    assert.equal(tramosDelPeriodo([], '2026-01-01', '2026-04-08').modo, 'semana', '98 días todavía van por semana');
    const meses = tramosDelPeriodo([grupo('2026-01-15', 100), grupo('2026-03-31', 300), grupo('2026-04-09', 50)], '2026-01-01', '2026-04-09');
    assert.equal(meses.modo, 'mes');
    assert.deepEqual(meses.tramos.map((x) => [x.primero, x.ultimo, x.centavos]), [
      ['2026-01-01', '2026-01-31', 100],
      ['2026-02-01', '2026-02-28', 0],
      ['2026-03-01', '2026-03-31', 300],
      ['2026-04-01', '2026-04-09', 50],
    ]);
    assert.match(meses.tramos[0].etiqueta, /^Enero de 2026$/);
  });

  it('un día con turnos fuera de las fechas pedidas entra igual: la tabla suma lo mismo que el total', () => {
    const { tramos } = tramosDelPeriodo([grupo('2026-10-31', 700), grupo('2026-11-02', 100)], '2026-11-01', '2026-11-03');
    assert.deepEqual(tramos.map((x) => [x.primero, x.centavos]), [['2026-10-31', 700], ['2026-11-01', 0], ['2026-11-02', 100], ['2026-11-03', 0]]);
  });

  it('un solo día se ve por hora, de la primera a la última con ventas (también las horas sin ventas)', async () => {
    const dia = '2026-11-06';
    const turnos = [turnoCerrado({
      dia,
      ventas: [
        venta(dia, 8, [lineaDeDepartamento(CARNE, 1000, { cantidad: 1 })], 'debito'),
        venta(dia, 8, [lineaDeDepartamento(CARNE, 500, { cantidad: 1 })], 'debito'),
        venta(dia, 11, [lineaDeDepartamento(CARNE, 2000, { cantidad: 1 })], 'debito'),
        venta(dia, 13, [lineaDeDepartamento(CARNE, 300, { cantidad: -1 })], 'debito', 0, { tipo: 'devolucion', autorizacion: 'a1', autorizadoPor: 'admin' }),
      ],
    })];
    const m = modelo(turnos, dia, dia);
    assert.equal(m.periodo.modo, 'hora');
    assert.equal(m.periodo.titulo, 'Ventas por hora');
    assert.deepEqual(m.periodo.filas.map((f) => [f.etiqueta, f.tickets, f.monto, f.parte]), [
      ['08:00 a.m.', 2, '$15.00', '42.9 %'],
      ['09:00 a.m.', 0, '$0.00', ''],
      ['10:00 a.m.', 0, '$0.00', ''],
      ['11:00 a.m.', 1, '$20.00', '57.1 %'],
      ['12:00 p.m.', 0, '$0.00', ''],
      ['01:00 p.m.', 0, '-$3.00', ''], // la devolución resta en su hora y no cuenta como venta
    ]);
    assert.equal(m.periodo.totalCentavos, 3200);
    assert.equal(m.periodo.tickets, 3);
    await enInglesDurante(() => {
      const en = modelo(turnos, dia, dia);
      assert.equal(en.periodo.titulo, 'Sales by Hour');
      assert.deepEqual(en.periodo.filas.map((f) => f.etiqueta), ['08:00 AM', '09:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '01:00 PM']);
    });
  });

  it('si las horas guardadas no dan el total (resúmenes de antes), el día se ve como un día', () => {
    const dia = '2026-11-06';
    const turnos = [turnoCerrado({ dia, ventas: [venta(dia, 8, [lineaDeDepartamento(CARNE, 1000, { cantidad: 1 })], 'debito')] })];
    assert.equal(tramosPorHora(turnos[0].resumen).length, 1);
    delete turnos[0].resumen.porHora;
    assert.equal(tramosPorHora(turnos[0].resumen), null);
    const m = modelo(turnos, dia, dia);
    assert.equal(m.periodo.modo, 'dia');
    assert.deepEqual(m.periodo.filas.map((f) => [f.primero, f.monto, f.parte]), [['2026-11-06', '$10.00', '100.0 %']]);
    assert.equal(tramosPorHora({ ventas: 2, totalCentavos: 1500, porHora: { '08': { ventas: 1, totalCentavos: 1000 } } }), null, 'horas que no suman el total');
    assert.equal(tramosPorHora({ ventas: 0, totalCentavos: 0, porHora: {} }), null);
  });

  it('con la hora de la tienda, la semana del cambio de horario sigue siendo de siete días', () => {
    const modulo = new URL('../../js/reporte-impreso.js', import.meta.url).href;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { tituloReporte, tramosDelPeriodo, textoPeriodo } from '${modulo}';
      const dias = (desde, hasta) => tramosDelPeriodo([], desde, hasta).tramos.map((x) => x.primero);
      console.log(JSON.stringify({
        otono: [tituloReporte('2026-11-01', '2026-11-07'), dias('2026-10-31', '2026-11-02'), textoPeriodo('2026-11-01', '2026-11-07')],
        primavera: [tituloReporte('2026-03-08', '2026-03-14'), dias('2026-03-07', '2026-03-09')],
        semanas: tramosDelPeriodo([], '2026-10-18', '2026-11-14').tramos.map((x) => x.primero + '..' + x.ultimo),
      }));`,
    ], { env: { ...process.env, TZ: 'America/Toronto' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), {
      otono: ['Reporte semanal de ventas', ['2026-10-31', '2026-11-01', '2026-11-02'], 'Del 1 al 7 de noviembre de 2026'],
      primavera: ['Reporte semanal de ventas', ['2026-03-07', '2026-03-08', '2026-03-09']],
      semanas: ['2026-10-18..2026-10-24', '2026-10-25..2026-10-31', '2026-11-01..2026-11-07', '2026-11-08..2026-11-14'],
    });
  });
});
