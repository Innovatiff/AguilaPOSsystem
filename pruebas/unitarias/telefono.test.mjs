/**
 * App de teléfono (/telefono/): los cálculos de js/tel-calculos.js.
 * Son los mismos números del back office de computadora; aquí se comprueban
 * con ventas armadas como las arma la caja (js/ticket.js) y turnos resumidos
 * como los resume el cierre (js/turnos.js).
 */
import assert from 'node:assert/strict';
import { lineaDeProducto, lineaDeDepartamento, calcularTicket, registrarPago, armarVenta, METODOS_PAGO } from '../../js/ticket.js';
import { resumirTurno } from '../../js/turnos.js';
import { LIMITES } from '../../js/esquema.js';
import {
  HORA_APERTURA, HORA_CIERRE, MAXIMO_DIAS_VENTAS,
  resumirDia, promedioDelDia, horasDelDia, partesDePago, ultimasVentas,
  marcasDeVenta, transacciones, textoDeBusqueda, cumpleTransaccion, resumenTransacciones, agruparPorDia,
  periodoDe, nombreDePeriodo, ajustarRango, rangoConAnio,
  minutosDeTurno, cuadreDeTurno, cumpleTurno, ordenarTurnos, resumenDeTurnos, vendidoPorTurno, pasosDeEfectivo,
  abrioOtroDia, abiertoOtroDia, turnosDelDia,
  promedioDe, calcularReporte, productosMasVendidos, departamentosDe,
  ordenarPendientes, ordenarCatalogo, buscarEnCatalogo, cuentasDelCatalogo, cambiosDePrecio, mismoPrecio,
} from '../../js/tel-calculos.js';

const TAJIN = { id: 'p-tajin', upc: '633148100013', nombre: 'Clasico', marca: 'Tajin', presentacion: '142g', precioCentavos: 499, unidadVenta: 'pieza', claseFiscal: 'gravado' };
const TORTILLAS = { id: 'p-tortillas', upc: '012000001291', nombre: 'Tortillas de maiz', marca: 'La Banderita', presentacion: '30pz', precioCentavos: 349, unidadVenta: 'pieza', claseFiscal: 'tasaCero' };
const AGUACATE = { id: 'p-aguacate', plu: '4225', nombre: 'Aguacate', presentacion: '', precioCentavos: 100, unidadVenta: 'peso', precioPorLbCentavos: 549, precioPorKgCentavos: null, claseFiscal: 'tasaCero' };
const CARNE = { id: 'carniceria', nombre: 'Carnicería', claseFiscal: 'tasaCero' };

let numero = 0;
/** Una venta como la guarda la caja; `cuando` = [hora, minuto] del 23 de diciembre (o una fecha). */
function venta(lineas, metodo, monto, extra = {}, cuando = [9, 15]) {
  numero += 1;
  const calculo = calcularTicket(lineas);
  const { pago } = registrarPago(calculo.totalCentavos, [], { metodo, montoCentavos: monto });
  const fecha = cuando instanceof Date ? cuando : new Date(2026, 11, 23, cuando[0], cuando[1]);
  return {
    id: `v${numero}`,
    ...armarVenta(calculo, [pago], {
      folio: `261223-01-${String(numero).padStart(4, '0')}`, numero, dia: '2026-12-23', turno: 't-maria', caja: 'c1', cajaNombre: 'Caja 1', numeroCaja: 1,
      tienda: 'talbot', tiendaNombre: 'El Águila Market', cajero: '100123', cajeroNombre: 'María López', fecha, ...extra,
    }),
  };
}

describe('teléfono · el día (Hoy)', () => {
  const v1 = venta([lineaDeProducto(TAJIN, { cantidad: 2 })], 'efectivo', 2000, {}, [9, 15]); // 9.98 + 1.30 = 11.28 → 11.30 en efectivo
  const v2 = venta([lineaDeProducto(TORTILLAS, { cantidad: 1 }), lineaDeDepartamento(CARNE, 1250, { cantidad: 1 })], 'debito', 0, { turno: 't-luis', caja: 'c2', cajaNombre: 'Caja 2' }, [9, 40]); // 15.99
  const dev = venta([lineaDeProducto(TAJIN, { cantidad: -1 })], 'efectivo', 0, { tipo: 'devolucion', ventaOriginal: v1.folio }, [13, 5]); // −5.64 → −5.65
  const tarde = venta([lineaDeProducto(TORTILLAS, { cantidad: 2 })], 'credito', 0, {}, [22, 10]); // 6.98, fuera de horario
  const ventas = [v1, v2, dev, tarde];
  const r = resumirDia(ventas);

  it('suma lo cobrado restando las devoluciones, en centavos enteros', () => {
    assert.equal(r.total, 1128 + 1599 - 564 + 698);
    assert.equal(r.vendido, 1128 + 1599 + 698);
    assert.equal(r.devuelto, 564);
    assert.equal(r.tickets, 3);
    assert.equal(r.devoluciones, 1);
    assert.equal(r.articulos, 2 + 2 + 2);
    assert.equal(r.impuesto, 130 - 65);
    assert.equal(r.netas, 998 + 1599 - 499 + 698);
    assert.equal(r.total, r.netas + r.impuesto);
    for (const campo of ['total', 'vendido', 'devuelto', 'impuesto', 'netas']) assert.ok(Number.isInteger(r[campo]), campo);
  });

  it('reparte por forma de pago, por hora y por turno', () => {
    assert.deepEqual(r.porMetodo, { efectivo: 1130 - 565, debito: 1599, credito: 698, otro: 0 });
    assert.deepEqual(r.porHora.get(9), { total: 1128 + 1599, tickets: 2 });
    assert.deepEqual(r.porHora.get(13), { total: -564, tickets: 0 });
    assert.equal(r.porTurno.get('t-maria'), 1128 - 564 + 698);
    assert.equal(r.porTurno.get('t-luis'), 1599);
    assert.deepEqual([...vendidoPorTurno(ventas)].sort(), [...r.porTurno].sort());
  });

  it('el ticket promedio no cuenta las devoluciones; sin tickets no hay promedio', () => {
    assert.equal(promedioDelDia(r), Math.round((1128 + 1599 + 698) / 3));
    assert.equal(promedioDelDia(resumirDia([])), null);
    assert.equal(resumirDia([]).total, 0);
  });

  it('la gráfica va de la apertura al cierre y se ensancha si hubo ventas fuera de horario', () => {
    const normales = horasDelDia(resumirDia([v1]).porHora);
    assert.equal(normales[0].hora, HORA_APERTURA);
    assert.equal(normales.at(-1).hora, HORA_CIERRE);
    assert.equal(normales.length, HORA_CIERRE - HORA_APERTURA + 1);
    assert.deepEqual(normales.find((h) => h.hora === 9), { hora: 9, total: 1128, tickets: 1, conDatos: true });
    assert.deepEqual(normales.find((h) => h.hora === 10), { hora: 10, total: 0, tickets: 0, conDatos: false });
    assert.equal(horasDelDia(r.porHora).at(-1).hora, 22);
    assert.equal(horasDelDia(new Map()).length, HORA_CIERRE - HORA_APERTURA + 1);
  });

  it('las formas de pago son partes de lo cobrado; un método en negativo no ocupa barra', () => {
    const partes = partesDePago({ efectivo: 5000, debito: 2500, credito: 2500, otro: 0 });
    assert.deepEqual(partes.map((p) => p.metodo), [...METODOS_PAGO]);
    assert.deepEqual(partes.map((p) => p.porcentaje), [50, 25, 25, 0]);
    const conNegativo = partesDePago({ efectivo: -565, debito: 1000, credito: 0, otro: 0 });
    assert.deepEqual(conNegativo[0], { metodo: 'efectivo', importe: -565, valor: 0, porcentaje: 0 });
    assert.equal(conNegativo[1].porcentaje, 100);
    assert.deepEqual(partesDePago({}).map((p) => p.porcentaje), [null, null, null, null]);
    assert.deepEqual(partesDePago(undefined).map((p) => p.importe), [0, 0, 0, 0]);
  });

  it('los últimos tickets van del más reciente al más antiguo', () => {
    assert.deepEqual(ultimasVentas(ventas, 3).map((v) => v.id), [tarde.id, dev.id, v2.id]);
    assert.equal(ultimasVentas(ventas).length, 4);
  });
});

describe('teléfono · ventas (transacciones)', () => {
  const original = venta([lineaDeProducto(TAJIN, { cantidad: 2 })], 'efectivo', 2000, {}, [10, 0]);
  const devolucion = venta([lineaDeProducto(TAJIN, { cantidad: -1 })], 'efectivo', 0, { tipo: 'devolucion', ventaOriginal: original.folio }, [10, 30]);
  const sinRecibo = venta([lineaDeProducto(TORTILLAS, { cantidad: -1 })], 'efectivo', 0, { tipo: 'devolucion', autorizacion: 'a1', autorizadoPor: 'admin@aguila.test' }, [11, 0]);
  const libre = venta([lineaDeDepartamento(CARNE, 1250, { cantidad: 1 })], 'debito', 0, { caja: 'c2', cajaNombre: 'Caja 2', cajero: '100124', cajeroNombre: 'Luis Ortega' }, [12, 0]);
  const conMarcas = venta([lineaDeProducto(TORTILLAS, { cantidad: 1 })], 'credito', 0, {}, [12, 30]);
  conMarcas.cambiosPrecio = 1;
  conMarcas.lineasAnuladas = 2;
  conMarcas.descuentoTicketCentavos = 50;
  const cancelacion = { id: 'm1', tipo: 'cancelacion', fecha: new Date(2026, 11, 23, 12, 45), cajero: '100123', cajeroNombre: 'María López', caja: 'c1', importeCentavos: 1128, motivo: '2 artículos' };
  const filas = transacciones([original, devolucion, sinRecibo, libre, conMarcas], [cancelacion], (id) => ({ c1: 'Caja 1', c2: 'Caja 2' })[id]);

  it('marca lo que hay que revisar en cada venta', () => {
    assert.deepEqual(marcasDeVenta(original), []);
    assert.deepEqual(marcasDeVenta(libre), [{ clave: 'libre' }]);
    assert.deepEqual(marcasDeVenta(sinRecibo), [{ clave: 'autorizada' }, { clave: 'sin-recibo' }]);
    assert.deepEqual(marcasDeVenta(devolucion), []);
    assert.deepEqual(marcasDeVenta(conMarcas), [{ clave: 'descuento' }, { clave: 'precio' }, { clave: 'anuladas', n: 2 }]);
  });

  it('une ventas, devoluciones y cancelados, del más reciente al más antiguo', () => {
    assert.deepEqual(filas.map((f) => f.id), ['m1', conMarcas.id, libre.id, sinRecibo.id, devolucion.id, original.id]);
    assert.deepEqual(filas.map((f) => f.estado), ['anulada', 'completada', 'completada', 'devolucion', 'devolucion', 'devuelta']);
    const anulada = filas[0];
    assert.equal(anulada.clase, 'cancelacion');
    assert.equal(anulada.folio, null);
    assert.equal(anulada.articulos, 2);
    assert.equal(anulada.cajaNombre, 'Caja 1');
    assert.equal(anulada.total, 1128);
    assert.equal(filas.at(-1).articulos, 2);
    assert.equal(filas.find((f) => f.id === devolucion.id).articulos, 1, 'los artículos de una devolución se muestran en positivo');
    assert.deepEqual(filas.find((f) => f.id === libre.id).pagos, ['debito']);
  });

  it('un cancelado sin el nombre de su caja conserva el id', () => {
    const [fila] = transacciones([], [{ ...cancelacion, caja: 'c9' }], () => undefined);
    assert.equal(fila.cajaNombre, 'c9');
    assert.equal(transacciones([], [{ ...cancelacion, motivo: undefined }])[0].articulos, 0);
  });

  it('filtra por persona, caja, estado, marca, forma de pago y texto', () => {
    const ids = (f) => filas.filter((tx) => cumpleTransaccion(tx, f)).map((tx) => tx.id);
    assert.equal(ids({}).length, filas.length);
    assert.deepEqual(ids({ cajero: '100124' }), [libre.id]);
    assert.deepEqual(ids({ caja: 'c2' }), [libre.id]);
    assert.deepEqual(ids({ estado: 'anulada' }), ['m1']);
    assert.deepEqual(ids({ estado: 'devuelta' }), [original.id]);
    assert.deepEqual(ids({ marca: 'libre' }), [libre.id]);
    assert.deepEqual(ids({ marca: 'sin-recibo' }), [sinRecibo.id]);
    assert.deepEqual(ids({ marca: 'ninguna' }), ['m1', devolucion.id, original.id]);
    assert.deepEqual(ids({ pago: 'credito' }), [conMarcas.id]);
    assert.deepEqual(ids({ pago: 'debito', cajero: '100123' }), []);
    assert.deepEqual(ids({ buscar: textoDeBusqueda('Tortíllas') }), [conMarcas.id, sinRecibo.id]);
    assert.deepEqual(ids({ buscar: textoDeBusqueda(original.folio) }), [original.id]);
    assert.deepEqual(ids({ buscar: textoDeBusqueda('633148100013') }), [devolucion.id, original.id]);
    assert.deepEqual(ids({ buscar: textoDeBusqueda('tajin tortillas') }), []);
  });

  it('la búsqueda ignora acentos, mayúsculas y los guiones del folio', () => {
    assert.equal(textoDeBusqueda('261223-01-0007'), '261223010007');
    assert.equal(textoDeBusqueda('  CARNICERÍA '), 'carniceria');
  });

  it('los totales de la lista: un cancelado no se cobró y no suma a lo vendido', () => {
    const r = resumenTransacciones(filas);
    assert.equal(r.n, 6);
    assert.equal(r.vendido, original.totalCentavos + libre.totalCentavos + conMarcas.totalCentavos);
    assert.equal(r.devuelto, -(devolucion.totalCentavos + sinRecibo.totalCentavos));
    assert.equal(r.anuladas, 1);
    assert.deepEqual(resumenTransacciones([]), { n: 0, vendido: 0, devuelto: 0, anuladas: 0 });
  });

  it('agrupa por día local conservando el orden', () => {
    const ayer = venta([lineaDeProducto(TAJIN, { cantidad: 1 })], 'efectivo', 1000, {}, new Date(2026, 11, 22, 23, 50));
    const grupos = agruparPorDia(transacciones([original, ayer, libre]));
    assert.deepEqual(grupos.map((g) => [g.dia, g.filas.length]), [['2026-12-23', 2], ['2026-12-22', 1]]);
    assert.deepEqual(agruparPorDia([]), []);
    assert.deepEqual(agruparPorDia([{ fecha: null }]).map((g) => g.dia), ['']);
  });
});

describe('teléfono · periodos', () => {
  it('hoy, ayer, 7 días, este mes y el mes pasado', () => {
    assert.deepEqual(periodoDe('hoy', '2026-12-23'), ['2026-12-23', '2026-12-23']);
    assert.deepEqual(periodoDe('ayer', '2026-12-23'), ['2026-12-22', '2026-12-22']);
    assert.deepEqual(periodoDe('semana', '2026-12-23'), ['2026-12-17', '2026-12-23']);
    assert.deepEqual(periodoDe('mes', '2026-12-23'), ['2026-12-01', '2026-12-23']);
    assert.deepEqual(periodoDe('mes-pasado', '2026-12-23'), ['2026-11-01', '2026-11-30']);
  });

  it('cruza bien los cambios de mes y de año', () => {
    assert.deepEqual(periodoDe('ayer', '2027-01-01'), ['2026-12-31', '2026-12-31']);
    assert.deepEqual(periodoDe('semana', '2027-01-03'), ['2026-12-28', '2027-01-03']);
    assert.deepEqual(periodoDe('mes-pasado', '2027-01-15'), ['2026-12-01', '2026-12-31']);
    assert.deepEqual(periodoDe('mes-pasado', '2028-03-31'), ['2028-02-01', '2028-02-29']);
    assert.deepEqual(periodoDe('mes', '2027-01-01'), ['2027-01-01', '2027-01-01']);
  });

  it('reconoce el periodo con nombre de un rango, o ninguno si es a mano', () => {
    const claves = ['hoy', 'semana', 'mes', 'mes-pasado'];
    assert.equal(nombreDePeriodo('2026-12-17', '2026-12-23', claves, '2026-12-23'), 'semana');
    assert.equal(nombreDePeriodo('2026-11-01', '2026-11-30', claves, '2026-12-23'), 'mes-pasado');
    assert.equal(nombreDePeriodo('2026-12-10', '2026-12-12', claves, '2026-12-23'), null);
    assert.equal(nombreDePeriodo('2026-12-01', '2026-12-01', ['hoy', 'mes'], '2026-12-01'), 'hoy', 'el día 1, «hoy» y «este mes» coinciden: gana el primero');
  });

  it('ordena el rango y lo recorta al máximo de días', () => {
    assert.deepEqual(ajustarRango('2026-12-23', '2026-12-20'), { desde: '2026-12-20', hasta: '2026-12-23', recortado: false });
    assert.deepEqual(ajustarRango('2026-10-01', '2026-12-23'), { desde: '2026-11-23', hasta: '2026-12-23', recortado: true });
    assert.equal(MAXIMO_DIAS_VENTAS, 31);
    assert.deepEqual(ajustarRango('2026-11-23', '2026-12-23'), { desde: '2026-11-23', hasta: '2026-12-23', recortado: false });
    assert.deepEqual(ajustarRango('2026-01-01', '2026-12-31', 366), { desde: '2026-01-01', hasta: '2026-12-31', recortado: false });
    assert.deepEqual(ajustarRango('2026-12-01', '2026-12-10', 7), { desde: '2026-12-04', hasta: '2026-12-10', recortado: true });
  });

  it('un rango lleva el año cuando no cae entero en el año en curso', () => {
    assert.equal(rangoConAnio('2026-12-01', '2026-12-23', '2026-12-23'), false);
    assert.equal(rangoConAnio('2025-12-24', '2026-12-23', '2026-12-23'), true, 'empieza el año pasado: «24 dic – 23 dic» sin año no se entiende');
    assert.equal(rangoConAnio('2025-11-01', '2025-11-30', '2026-12-23'), true, 'entero en otro año');
    assert.equal(rangoConAnio('2026-12-28', '2027-01-03', '2027-01-03'), true);
    assert.equal(rangoConAnio('2027-01-01', '2027-01-03', '2027-01-03'), false);
  });
});

describe('teléfono · turnos que cruzan de día', () => {
  const HOY = '2026-12-23';
  const abiertoHoy = { id: 'a', estado: 'abierto', abiertoEn: new Date(2026, 11, 23, 8, 0) };
  const abiertoAyer = { id: 'b', estado: 'abierto', abiertoEn: new Date(2026, 11, 22, 8, 0) };
  const cerradoHoy = { id: 'c', estado: 'cerrado', abiertoEn: new Date(2026, 11, 23, 7, 0), cerradoEn: new Date(2026, 11, 23, 12, 10), diferenciaCentavos: 0 };
  const deAyerCerradoHoy = { id: 'd', estado: 'cerrado', abiertoEn: new Date(2026, 11, 22, 8, 0), cerradoEn: new Date(2026, 11, 23, 7, 50), diferenciaCentavos: -2000 };
  const deAyer = { id: 'e', estado: 'cerrado', abiertoEn: new Date(2026, 11, 22, 8, 0), cerradoEn: new Date(2026, 11, 22, 17, 0), diferenciaCentavos: -500 };
  const reciente = { id: 'f', estado: 'abierto', abiertoEn: null }; // recién abierto: el servidor aún no le puso la hora
  const todos = [abiertoHoy, abiertoAyer, cerradoHoy, deAyerCerradoHoy, deAyer, reciente];

  it('distingue el turno que sigue abierto desde otro día (alguien se fue sin cerrarlo)', () => {
    assert.equal(abiertoOtroDia(abiertoAyer, HOY), true);
    assert.equal(abiertoOtroDia(abiertoHoy, HOY), false);
    assert.equal(abiertoOtroDia(deAyer, HOY), false, 'ya está cerrado');
    assert.equal(abiertoOtroDia(reciente, HOY), false, 'sin hora todavía no se sabe: no se marca');
    assert.equal(abrioOtroDia(deAyerCerradoHoy, HOY), true);
    assert.equal(abrioOtroDia(cerradoHoy, HOY), false);
    assert.equal(abrioOtroDia(reciente, HOY), false);
  });

  it('los turnos de hoy: los que se abrieron hoy y, aparte, los que se cerraron hoy aunque vinieran de antes', () => {
    const { abiertosHoy, cerradosHoy } = turnosDelDia(todos, HOY);
    assert.deepEqual(abiertosHoy.map((tu) => tu.id), ['a', 'c'], 'lo mismo que lista Turnos en computadora para hoy');
    assert.deepEqual(cerradosHoy.map((tu) => tu.id), ['c', 'd'], 'el de ayer que se cerró esta mañana es noticia de hoy');
    assert.equal(cerradosHoy.filter((tu) => tu.diferenciaCentavos < 0).reduce((acc, tu) => acc + tu.diferenciaCentavos, 0), -2000, 'su faltante sale en el aviso de hoy; el de ayer, no');
  });

  it('no cuenta para otro día lo que es de hoy', () => {
    const { abiertosHoy, cerradosHoy } = turnosDelDia(todos, '2026-12-22');
    assert.deepEqual(abiertosHoy.map((tu) => tu.id), ['b', 'd', 'e']);
    assert.deepEqual(cerradosHoy.map((tu) => tu.id), ['e']);
    assert.deepEqual(turnosDelDia([], HOY), { abiertosHoy: [], cerradosHoy: [] });
  });

  it('entiende las marcas de tiempo como las entrega Firestore', () => {
    const marca = (fecha) => ({ toMillis: () => fecha.getTime() });
    const turno = { id: 'g', estado: 'cerrado', abiertoEn: marca(new Date(2026, 11, 22, 23, 30)), cerradoEn: marca(new Date(2026, 11, 23, 0, 20)) };
    assert.equal(abrioOtroDia(turno, HOY), true);
    assert.deepEqual(turnosDelDia([turno], HOY).cerradosHoy.map((tu) => tu.id), ['g']);
    assert.deepEqual(turnosDelDia([turno], HOY).abiertosHoy, []);
  });
});

/** Un turno cerrado con su resumen calculado como al cerrar. */
function turnoCerrado(id, { cajero, cajeroNombre, caja, cajaNombre, tienda = 'talbot', dia = 23, ventas = [], diferencia = 0, forzado = false, movimientos = [] }) {
  const abiertoEn = new Date(2026, 11, dia, 8, 0);
  const cerradoEn = new Date(2026, 11, dia, 16, 30);
  const turno = { fondoInicialCentavos: 15000, abiertoEn, cerradoEn };
  const resumen = resumirTurno({ turno, ventas, movimientos, departamentos: [CARNE], hasta: cerradoEn.getTime() });
  return {
    id, estado: 'cerrado', cajero, cajeroNombre, caja, cajaNombre, tienda, abiertoEn, cerradoEn, fondoInicialCentavos: 15000,
    resumen, diferenciaCentavos: diferencia, cierreForzado: forzado,
  };
}

describe('teléfono · turnos', () => {
  const ventasMaria = [
    venta([lineaDeProducto(TAJIN, { cantidad: 2 })], 'efectivo', 2000, {}, [9, 0]),
    venta([lineaDeProducto(TORTILLAS, { cantidad: 3 })], 'debito', 0, {}, [10, 0]),
  ];
  const ventasLuis = [venta([lineaDeProducto(AGUACATE, { pesoMilesimasLb: 2000 })], 'efectivo', 2000, {}, [11, 0])];
  const maria = turnoCerrado('t1', { cajero: '100123', cajeroNombre: 'María López', caja: 'c1', cajaNombre: 'Caja 1', ventas: ventasMaria });
  const luis = turnoCerrado('t2', { cajero: '100124', cajeroNombre: 'Luis Ortega', caja: 'c2', cajaNombre: 'Caja 2', ventas: ventasLuis, diferencia: -500, forzado: true });
  const sobrado = turnoCerrado('t3', { cajero: '100123', cajeroNombre: 'María López', caja: 'c1', cajaNombre: 'Caja 1', dia: 22, diferencia: 125 });
  const abierto = { id: 't4', estado: 'abierto', cajero: '100124', cajeroNombre: 'Luis Ortega', caja: 'c2', cajaNombre: 'Caja 2', tienda: 'talbot', abiertoEn: new Date(2026, 11, 23, 17, 0), fondoInicialCentavos: 15000 };
  const sinConteo = { ...maria, id: 't5', diferenciaCentavos: null };

  it('dice cómo cuadró cada turno', () => {
    assert.equal(cuadreDeTurno(maria), 'cuadra');
    assert.equal(cuadreDeTurno(luis), 'faltante');
    assert.equal(cuadreDeTurno(sobrado), 'sobrante');
    assert.equal(cuadreDeTurno(abierto), 'abierto');
    assert.equal(cuadreDeTurno(sinConteo), 'sin-conteo');
    assert.equal(cuadreDeTurno({ estado: 'cerrado' }), 'sin-conteo');
  });

  it('filtra por caja, persona y estado', () => {
    const todos = [maria, luis, sobrado, abierto, sinConteo];
    const ids = (f) => todos.filter((tu) => cumpleTurno(tu, f)).map((tu) => tu.id);
    assert.deepEqual(ids({}), ['t1', 't2', 't3', 't4', 't5']);
    assert.deepEqual(ids({ caja: 'c2' }), ['t2', 't4']);
    assert.deepEqual(ids({ persona: '100123' }), ['t1', 't3', 't5']);
    assert.deepEqual(ids({ estado: 'abierto' }), ['t4']);
    assert.deepEqual(ids({ estado: 'cerrado' }), ['t1', 't2', 't3', 't5']);
    assert.deepEqual(ids({ estado: 'diferencia' }), ['t2', 't3']);
    assert.deepEqual(ids({ estado: 'forzado' }), ['t2']);
    assert.deepEqual(ids({ estado: 'diferencia', caja: 'c1' }), ['t3']);
  });

  it('los ordena del más reciente al más antiguo', () => {
    assert.deepEqual(ordenarTurnos([sobrado, maria, abierto]).map((tu) => tu.id), ['t4', 't1', 't3']);
  });

  it('los minutos de un turno cerrado son los guardados; los de uno abierto corren hasta ahora', () => {
    assert.equal(minutosDeTurno(maria), 8 * 60 + 30);
    assert.equal(minutosDeTurno(abierto, new Date(2026, 11, 23, 18, 30).getTime()), 90);
  });

  it('en los totales, lo vendido y las diferencias cuentan solo en los cerrados', () => {
    const ahora = new Date(2026, 11, 23, 18, 0).getTime();
    const r = resumenDeTurnos([maria, luis, sobrado, abierto], ahora);
    assert.equal(r.turnos, 4);
    assert.equal(r.cerrados, 3);
    assert.equal(r.abiertos, 1);
    assert.equal(r.personas, 2);
    assert.equal(r.vendido, maria.resumen.totalCentavos + luis.resumen.totalCentavos);
    assert.equal(r.faltantes, 500);
    assert.equal(r.nFaltantes, 1);
    assert.equal(r.sobrantes, 125);
    assert.equal(r.nSobrantes, 1);
    assert.equal(r.minutos, 3 * (8 * 60 + 30) + 60);
    assert.deepEqual(resumenDeTurnos([]), { turnos: 0, cerrados: 0, abiertos: 0, minutos: 0, personas: 0, vendido: 0, faltantes: 0, nFaltantes: 0, sobrantes: 0, nSobrantes: 0 });
  });

  it('explica el efectivo esperado paso a paso y omite lo que vale cero', () => {
    const pasos = pasosDeEfectivo({ fondoCentavos: 15000, ventasCentavos: 5270, devolucionesCentavos: 565, retirosCentavos: 0, entradasCentavos: 0, pagosCentavos: 0 });
    assert.deepEqual(pasos, [
      { clave: 'fondo', signo: 1, centavos: 15000 },
      { clave: 'ventas', signo: 1, centavos: 5270 },
      { clave: 'devoluciones', signo: -1, centavos: 565 },
    ]);
    assert.equal(pasos.reduce((acc, p) => acc + p.signo * p.centavos, 0), 19705);
    const completos = pasosDeEfectivo({ fondoCentavos: 0, ventasCentavos: 100, devolucionesCentavos: 10, retirosCentavos: 20, entradasCentavos: 30, pagosCentavos: 40 });
    assert.deepEqual(completos.map((p) => p.clave), ['fondo', 'ventas', 'devoluciones', 'retiros', 'entradas', 'pagos']);
    assert.equal(completos.reduce((acc, p) => acc + p.signo * p.centavos, 0), 100 - 10 - 20 + 30 - 40);
    assert.deepEqual(pasosDeEfectivo(undefined), [{ clave: 'fondo', signo: 1, centavos: 0 }]);
  });

  it('los pasos del efectivo dan lo mismo que el corte del turno', () => {
    const movimientos = [{ tipo: 'retiro', importeCentavos: 1000 }, { tipo: 'entrada', importeCentavos: 500 }, { tipo: 'pago', importeCentavos: 250 }];
    const conMovimientos = turnoCerrado('t6', { cajero: '100123', cajeroNombre: 'María López', caja: 'c1', cajaNombre: 'Caja 1', ventas: ventasMaria, movimientos });
    const e = conMovimientos.resumen.efectivo;
    const suma = pasosDeEfectivo(e).reduce((acc, p) => acc + p.signo * p.centavos, 0);
    assert.equal(suma, e.esperadoCentavos);
    assert.equal(suma, 15000 + 1130 - 1000 + 500 - 250);
  });

  describe('reporte del periodo', () => {
    const r = calcularReporte([maria, luis, sobrado, abierto]);

    it('suma solo los turnos cerrados; los abiertos se avisan aparte', () => {
      assert.deepEqual(r.cerrados.map((tu) => tu.id), ['t1', 't2', 't3']);
      assert.deepEqual(r.abiertos.map((tu) => tu.id), ['t4']);
      assert.equal(r.total.totalCentavos, maria.resumen.totalCentavos + luis.resumen.totalCentavos);
      assert.equal(r.total.ventas, 3);
      assert.ok(Number.isInteger(r.total.totalCentavos));
    });

    it('agrupa por día (en orden), por persona (la que más vendió primero) y por caja', () => {
      assert.deepEqual(r.porDia.map((d) => d.clave), ['2026-12-22', '2026-12-23']);
      assert.equal(r.porDia[1].resumen.totalCentavos, r.total.totalCentavos);
      assert.equal(r.porDia[0].resumen.totalCentavos, 0);
      assert.deepEqual(r.porPersona.map((p) => p.nombre), ['María López', 'Luis Ortega']);
      assert.equal(r.porPersona[0].turnos.length, 2);
      assert.equal(r.porPersona[0].diferencia, 125);
      assert.equal(r.porPersona[1].diferencia, -500);
      assert.deepEqual(r.porCaja.map((c) => c.nombre), ['Caja 1', 'Caja 2']);
    });

    it('lleva la cuenta de faltantes, sobrantes y cierres hechos por un administrador', () => {
      assert.equal(r.faltanteCentavos, 500);
      assert.equal(r.sobranteCentavos, 125);
      assert.deepEqual(r.faltantes.map((tu) => tu.id), ['t2']);
      assert.deepEqual(r.sobrantes.map((tu) => tu.id), ['t3']);
      assert.equal(r.forzados, 1);
    });

    it('filtra por tienda y por caja', () => {
      assert.deepEqual(calcularReporte([maria, luis, sobrado, abierto], { caja: 'c2' }).cerrados.map((tu) => tu.id), ['t2']);
      assert.deepEqual(calcularReporte([maria, luis, sobrado, abierto], { caja: 'c2' }).abiertos.map((tu) => tu.id), ['t4']);
      assert.equal(calcularReporte([maria, luis], { tienda: 'erie' }).cerrados.length, 0);
      assert.equal(calcularReporte([maria, luis], { tienda: 'erie' }).total.totalCentavos, 0);
      assert.equal(calcularReporte([maria, luis], { tienda: 'talbot' }).cerrados.length, 2);
    });

    it('un periodo sin turnos da un reporte en ceros, sin fallar', () => {
      const vacio = calcularReporte([]);
      assert.equal(vacio.total.totalCentavos, 0);
      assert.deepEqual([vacio.porDia, vacio.porPersona, vacio.porCaja, vacio.cerrados, vacio.abiertos], [[], [], [], [], []]);
      assert.equal(vacio.faltanteCentavos, 0);
      assert.equal(vacio.sobranteCentavos, 0);
      assert.equal(promedioDe(vacio.total), 0);
    });

    it('el ticket promedio es lo vendido (sin restar devoluciones) entre los tickets', () => {
      const conDevolucion = turnoCerrado('t7', {
        cajero: '100123', cajeroNombre: 'María López', caja: 'c1', cajaNombre: 'Caja 1',
        ventas: [...ventasMaria, venta([lineaDeProducto(TAJIN, { cantidad: -1 })], 'efectivo', 0, { tipo: 'devolucion' }, [12, 0])],
      });
      const resumen = conDevolucion.resumen;
      assert.equal(resumen.ventas, 2);
      assert.equal(promedioDe(resumen), Math.round((1128 + 1047) / 2));
    });

    it('los productos y los departamentos van del que más vendió al que menos', () => {
      const productos = productosMasVendidos(r.total);
      assert.deepEqual(productos.map((p) => p.nombre), ['Aguacate', 'La Banderita Tortillas de maiz', 'Tajin Clasico']);
      assert.ok(productos.every((p, i) => i === 0 || productos[i - 1].netoCentavos >= p.netoCentavos));
      assert.equal(productosMasVendidos(r.total, 2).length, 2);
      assert.deepEqual(productosMasVendidos({}), []);
      const departamentos = departamentosDe(r.total);
      assert.ok(departamentos.every((d, i) => i === 0 || departamentos[i - 1].netoCentavos >= d.netoCentavos));
      assert.deepEqual(departamentosDe({}), []);
    });
  });
});

describe('teléfono · solicitudes pendientes', () => {
  const marca = (ms) => ({ toMillis: () => ms });
  it('van de la más antigua a la más nueva, con las altas del mismo código juntas', () => {
    const lista = [
      { id: 'b', tipo: 'baja', creadaEn: marca(3000) },
      { id: 'a2', tipo: 'alta', producto: { upc: '012000001291' }, creadaEn: marca(5000) },
      { id: 'otra', tipo: 'alta', producto: { upc: '633148100013' }, creadaEn: marca(2000) },
      { id: 'a1', tipo: 'alta', producto: { upc: '012000001291' }, creadaEn: marca(1000) },
    ];
    assert.deepEqual(ordenarPendientes(lista).map((s) => s.id), ['a1', 'a2', 'otra', 'b']);
  });

  it('las altas sin código no se juntan; una recién creada (sin fecha del servidor) va al final', () => {
    const lista = [
      { id: 'nueva', tipo: 'alta', producto: { upc: null }, creadaEn: null },
      { id: 'vieja', tipo: 'alta', producto: { upc: null }, creadaEn: marca(1000) },
      { id: 'media', tipo: 'baja', creadaEn: marca(2000) },
    ];
    assert.deepEqual(ordenarPendientes(lista, 9000).map((s) => s.id), ['vieja', 'media', 'nueva']);
    assert.deepEqual(ordenarPendientes([]), []);
  });

  it('no cambia la lista que recibe', () => {
    const lista = [{ id: 'z', tipo: 'baja', creadaEn: marca(2) }, { id: 'y', tipo: 'baja', creadaEn: marca(1) }];
    ordenarPendientes(lista);
    assert.deepEqual(lista.map((s) => s.id), ['z', 'y']);
  });
});

describe('teléfono · productos', () => {
  const p = (id, nombre, marca, extra = {}) => ({ id, nombre, marca, upc: null, plu: null, precioCentavos: 499, activo: true, ultimoPrecioImpresoCentavos: 499, ...extra });
  const catalogo = [
    p('3', 'TORTILLAS DE MAIZ', 'LA BANDERITA', { upc: '012000001291', ultimoPrecioImpresoCentavos: null }),
    p('1', 'CLASICO', 'TAJIN', { upc: '633148100013' }),
    p('4', 'AGUACATE', null, { plu: '4225', ultimoPrecioImpresoCentavos: 399 }),
    p('2', 'CLASICO', 'CHOLULA', { upc: '049733090018' }),
    p('5', 'FRIJOL NEGRO', 'LA COSTEÑA', { activo: false, ultimoPrecioImpresoCentavos: null }),
    p('6', 'SALSA 10', 'VALENTINA'),
    p('7', 'SALSA 2', 'VALENTINA'),
  ];
  const ordenados = ordenarCatalogo(catalogo);

  it('ordena por nombre y luego por marca, con los números en su orden natural', () => {
    assert.deepEqual(ordenados.map((x) => x.id), ['4', '2', '1', '5', '7', '6', '3']);
    assert.deepEqual(catalogo.map((x) => x.id), ['3', '1', '4', '2', '5', '6', '7'], 'no cambia la lista original');
  });

  it('busca por el principio de las palabras del nombre o la marca, o por el código', () => {
    const ids = (consulta, opciones) => buscarEnCatalogo(ordenados, consulta, opciones).lista.map((x) => x.id);
    assert.deepEqual(ids(''), ['4', '2', '1', '7', '6', '3']);
    assert.deepEqual(ids('clas'), ['2', '1']);
    assert.deepEqual(ids('clasico taj'), ['1']);
    assert.deepEqual(ids('maíz'), ['3']);
    assert.deepEqual(ids('0120'), ['3']);
    assert.deepEqual(ids('4225'), ['4']);
    assert.deepEqual(ids('asico'), [], 'no busca en medio de la palabra');
    assert.deepEqual(ids('frijol'), [], 'los inactivos no salen entre los activos');
  });

  it('los filtros: etiqueta pendiente e inactivos', () => {
    const ids = (filtro, consulta = '') => buscarEnCatalogo(ordenados, consulta, { filtro }).lista.map((x) => x.id);
    assert.deepEqual(ids('pendientes'), ['4', '3']);
    assert.deepEqual(ids('inactivos'), ['5']);
    assert.deepEqual(ids('inactivos', 'frijol'), ['5']);
    assert.deepEqual(ids('pendientes', 'tortillas'), ['3']);
  });

  it('cuenta todos los que coinciden aunque solo entregue los primeros', () => {
    const r = buscarEnCatalogo(ordenados, '', { limite: 2 });
    assert.equal(r.total, 6);
    assert.deepEqual(r.lista.map((x) => x.id), ['4', '2']);
  });

  it('las cuentas de las pestañas coinciden con las listas', () => {
    assert.deepEqual(cuentasDelCatalogo(catalogo), { activos: 6, pendientes: 2, inactivos: 1 });
    assert.deepEqual(cuentasDelCatalogo([]), { activos: 0, pendientes: 0, inactivos: 0 });
    for (const [filtro, clave] of [['activos', 'activos'], ['pendientes', 'pendientes'], ['inactivos', 'inactivos']]) {
      assert.equal(buscarEnCatalogo(ordenados, '', { filtro }).total, cuentasDelCatalogo(catalogo)[clave], filtro);
    }
  });
});

describe('teléfono · cambio rápido de precio', () => {
  const pieza = { unidadVenta: 'pieza', precioCentavos: 499 };
  const peso = { unidadVenta: 'peso', precioCentavos: 100, precioPorLbCentavos: 549, precioPorKgCentavos: null };
  const deKilo = { unidadVenta: 'peso', precioCentavos: 100, precioPorLbCentavos: null, precioPorKgCentavos: 1210 };

  it('por pieza: guarda solo el precio, y nada si no cambió', () => {
    assert.deepEqual(cambiosDePrecio(pieza, { precioCentavos: 549 }), { cambios: { precioCentavos: 549 } });
    assert.deepEqual(cambiosDePrecio(pieza, { precioCentavos: 499 }), { cambios: {} });
    assert.deepEqual(cambiosDePrecio(pieza, { precioCentavos: 549, porLibraCentavos: 999 }), { cambios: { precioCentavos: 549 } }, 'un producto por pieza no lleva precio por libra');
  });

  it('por pieza: rechaza cero, negativos, decimales y lo que no es un importe', () => {
    for (const malo of [0, -1, 4.99, NaN, null, undefined, '499', Infinity]) {
      assert.deepEqual(cambiosDePrecio(pieza, { precioCentavos: malo }), { error: 'precio' }, String(malo));
    }
    assert.deepEqual(cambiosDePrecio(pieza), { error: 'precio' });
    assert.deepEqual(cambiosDePrecio(pieza, { precioCentavos: LIMITES.precioCentavosMaximo + 1 }), { error: 'maximo' });
    assert.deepEqual(cambiosDePrecio(pieza, { precioCentavos: LIMITES.precioCentavosMaximo }), { cambios: { precioCentavos: LIMITES.precioCentavosMaximo } });
  });

  it('por peso: el precio por libra es obligatorio; el de la etiqueta, opcional', () => {
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 599 }), { cambios: { precioPorLbCentavos: 599 } });
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 549 }), { cambios: {} });
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 599, precioCentavos: 129 }), { cambios: { precioPorLbCentavos: 599, precioCentavos: 129 } });
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 549, precioCentavos: 100 }), { cambios: {} });
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 549, precioCentavos: 0 }), { cambios: { precioCentavos: 0 } }, 'la etiqueta de un producto por peso puede no llevar precio de referencia');
  });

  it('por peso: rechaza un precio por libra o de etiqueta que no vale', () => {
    for (const malo of [0, -5, 5.5, NaN, null, undefined]) {
      assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: malo, precioCentavos: 100 }), { error: 'libra' }, String(malo));
    }
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: LIMITES.precioCentavosMaximo + 1 }), { error: 'maximo' });
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 599, precioCentavos: -1 }), { error: 'precio' });
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 599, precioCentavos: 1.5 }), { error: 'precio' });
    assert.deepEqual(cambiosDePrecio(peso, { porLibraCentavos: 599, precioCentavos: LIMITES.precioCentavosMaximo + 1 }), { error: 'maximo' });
  });

  it('un producto de los de antes, con precio por kilo, pasa a libras', () => {
    assert.deepEqual(cambiosDePrecio(deKilo, { porLibraCentavos: 549 }), { cambios: { precioPorLbCentavos: 549, precioPorKgCentavos: null } });
  });

  it('nota que el precio cambió en otra estación mientras la hoja estaba abierta', () => {
    // La hoja enseña el precio que había al abrirla; al guardar se compara con el de ahora.
    assert.equal(mismoPrecio(pieza, { ...pieza }), true);
    assert.equal(mismoPrecio(pieza, { ...pieza, nombre: 'Otro nombre', actualizadoEn: {} }), true, 'solo importa el precio y cómo se vende');
    assert.equal(mismoPrecio(pieza, { ...pieza, precioCentavos: 549 }), false);
    assert.equal(mismoPrecio(peso, { ...peso, precioPorLbCentavos: 599 }), false);
    assert.equal(mismoPrecio(peso, { ...peso, precioCentavos: 129 }), false, 'el precio de referencia de la etiqueta también cuenta');
    assert.equal(mismoPrecio(deKilo, { ...deKilo, precioPorLbCentavos: 549, precioPorKgCentavos: null }), false, 'pasó de kilos a libras');
    assert.equal(mismoPrecio(pieza, { ...pieza, unidadVenta: 'peso', precioPorLbCentavos: 299 }), false);
    assert.equal(mismoPrecio({ unidadVenta: 'pieza', precioCentavos: 499 }, { unidadVenta: 'pieza', precioCentavos: 499, precioPorLbCentavos: null, precioPorKgCentavos: null }), true, 'un campo que falta vale lo mismo que null');
    // El caso que se evita: se abrió con 4.99, otra estación puso 5.49 y aquí se pulsa «Guardar» sin tocar nada.
    const alAbrir = pieza;
    const ahora = { ...pieza, precioCentavos: 549 };
    assert.deepEqual(cambiosDePrecio(ahora, { precioCentavos: alAbrir.precioCentavos }), { cambios: { precioCentavos: 499 } }, 'sin la comparación, esto devolvería el precio viejo');
    assert.equal(mismoPrecio(alAbrir, ahora), false, 'y por eso no se guarda');
  });

  it('nunca entrega un importe que no sea un entero en centavos', () => {
    for (const producto of [pieza, peso, deKilo]) {
      for (const entrada of [{ precioCentavos: 549 }, { porLibraCentavos: 599 }, { porLibraCentavos: 599, precioCentavos: 129 }, { precioCentavos: 5.49 }]) {
        const { cambios = {} } = cambiosDePrecio(producto, entrada);
        for (const [campo, valor] of Object.entries(cambios)) assert.ok(valor === null || Number.isSafeInteger(valor), `${campo}=${valor}`);
      }
    }
  });
});
