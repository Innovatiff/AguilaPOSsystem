/**
 * Hoja impresa del reporte (reportes.html): lo que sale en papel al imprimir.
 *
 * La primera hoja es el resumen del periodo: nombre de la tienda, título y
 * fechas, una frase con lo vendido, cuatro recuadros, cómo se llega al total,
 * formas de pago, ventas por día con barras (por hora si es un solo día; por
 * semana o por mes si el periodo es largo), ventas por persona, correcciones y
 * las notas. Después van las tablas de la pantalla que se pidió conservar
 * (impuestos, por caja, productos más vendidos, venta libre por departamento y
 * control) con el contenido que se ve en ella: se leen de la pantalla, así el
 * papel nunca dice otra cosa. La tabla por persona con horas y diferencias de
 * efectivo se queda en la pantalla: en papel va el resumen por persona de la
 * primera hoja.
 *
 * En pantalla no cambia nada: la hoja existe oculta dentro de <main> y
 * css/reporte-impreso.css la muestra, sola, al imprimir. js/bo-reportes.js carga
 * este módulo con import(): si este archivo o su hoja de estilos no llegan, o si
 * algo aquí falla, el reporte se imprime como se ve en pantalla.
 *
 * Todo en centavos enteros. modeloPortada() es puro (se prueba en Node); solo
 * pintarReporteImpreso() toca el DOM.
 */
import { h } from './dom.js';
import { t, locale, numero, hora12 } from './idioma.js';
import { METODOS_PAGO, nombreMetodo, formatearMonto as dinero, formatearPorcentaje, dividirRedondeado, repartirProporcional, claveDia } from './ticket.js';
import { ventasNetas } from './turnos.js';

/** Hasta cuántos días se listan uno por uno, y hasta cuántos por semana (después, por mes). */
export const MAXIMO_DIAS = 14;
export const MAXIMO_DIAS_POR_SEMANA = 98;

// ------------------------------------------------------------- fechas (hora local de la tienda)

const MILIS_DIA = 86400000;
const fechaDe = (dia) => {
  const [a, m, d] = String(dia).split('-').map(Number);
  return new Date(a, m - 1, d);
};
const masDias = (fecha, dias) => new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() + dias);
const diasDe = (desde, hasta) => Math.round((fechaDe(hasta) - fechaDe(desde)) / MILIS_DIA) + 1;
const conMayuscula = (texto) => texto.charAt(0).toUpperCase() + texto.slice(1);
const formato = (opciones) => new Intl.DateTimeFormat(locale(), opciones);
/** «nov» / «Nov»: el mes corto sin el punto que le ponen algunos navegadores. */
const mesCorto = (fecha) => formato({ month: 'short' }).format(fecha).replace(/\.$/, '');
const mesLargo = (fecha) => formato({ month: 'long' }).format(fecha);

/** «Del 1 al 7 de noviembre de 2026» / «November 1 to 7, 2026»; un solo día, con su día de la semana. */
export function textoPeriodo(desde, hasta) {
  const [a, b] = [fechaDe(desde), fechaDe(hasta)];
  if (desde === hasta) return conMayuscula(formato({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(a));
  const v = { d1: a.getDate(), d2: b.getDate(), mes1: mesLargo(a), mes2: mesLargo(b), anio1: a.getFullYear(), anio2: b.getFullYear() };
  if (v.anio1 !== v.anio2) return t('Del {d1} de {mes1} de {anio1} al {d2} de {mes2} de {anio2}', v);
  if (a.getMonth() !== b.getMonth()) return t('Del {d1} de {mes1} al {d2} de {mes2} de {anio2}', v);
  return t('Del {d1} al {d2} de {mes2} de {anio2}', v);
}

/** El título dice de qué largo es el periodo: un día, una semana, un mes entero o cualquier otro. */
export function tituloReporte(desde, hasta) {
  const dias = diasDe(desde, hasta);
  if (dias === 1) return t('Reporte de ventas del día');
  if (dias === 7) return t('Reporte semanal de ventas');
  const [a, b] = [fechaDe(desde), fechaDe(hasta)];
  const mesEntero = a.getDate() === 1 && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() && masDias(b, 1).getDate() === 1;
  return mesEntero ? t('Reporte mensual de ventas') : t('Reporte de ventas');
}

// ------------------------------------------------------------- partes y barras

/** «13 %» con espacio duro: el signo no se va solo al renglón siguiente. */
const sinCorte = (texto) => texto.replace(/ %/g, '\u00a0%');

/** Décimas de porciento → «83.4 %» / «83.4%». */
const textoDecimas = (decimas) => t('{n} %', { n: `${Math.floor(decimas / 10)}.${decimas % 10}` });

/**
 * La parte de cada monto en el total de los positivos, en décimas de porciento que
 * suman 100.0 exactas (mayor resto). Un monto que no es positivo no lleva parte; uno
 * positivo que no llega a una décima dice «<0.1 %».
 */
function partes(montos) {
  const positivos = montos.map((c) => Math.max(0, c));
  const decimas = repartirProporcional(1000, positivos);
  return positivos.map((c, i) => (c <= 0 ? '' : decimas[i] === 0 ? `<${textoDecimas(1)}` : textoDecimas(decimas[i])));
}

/** Largo de cada barra, en porciento del monto mayor (0 a 100, con un decimal). Solo para dibujar. */
function barras(montos) {
  const mayor = Math.max(0, ...montos);
  return montos.map((c) => (mayor > 0 && c > 0 ? Math.round((c / mayor) * 1000) / 10 : 0));
}

// ------------------------------------------------------------- el periodo en tramos

/**
 * Lo vendido por día; si el periodo es largo, por semana (de domingo a sábado) o por
 * mes, para que la primera hoja siga siendo una hoja. Entran todos los días del periodo
 * (también los que no vendieron) y cualquier día con turnos, así la tabla suma el total.
 */
export function tramosDelPeriodo(porDia, desde, hasta) {
  const dias = diasDe(desde, hasta);
  const modo = dias <= MAXIMO_DIAS ? 'dia' : dias <= MAXIMO_DIAS_POR_SEMANA ? 'semana' : 'mes';
  const grupos = new Map(porDia.map((g) => [g.clave, g]));
  const claves = new Set(grupos.keys());
  for (let i = 0, f = fechaDe(desde); i < dias && i < 400; i += 1, f = masDias(f, 1)) claves.add(claveDia(f));
  const inicioDe = (clave) => {
    if (modo === 'dia') return clave;
    if (modo === 'mes') return `${clave.slice(0, 7)}-01`;
    const f = fechaDe(clave);
    return claveDia(masDias(f, -f.getDay()));
  };
  const mapa = new Map();
  for (const clave of [...claves].sort()) {
    const inicio = inicioDe(clave);
    const tramo = mapa.get(inicio) ?? { primero: clave, ultimo: clave, tickets: 0, centavos: 0 };
    tramo.ultimo = clave;
    const g = grupos.get(clave);
    if (g) {
      tramo.tickets += g.resumen.ventas;
      tramo.centavos += g.resumen.totalCentavos;
    }
    mapa.set(inicio, tramo);
  }
  return { modo, tramos: [...mapa.values()].map((tramo) => ({ ...tramo, etiqueta: etiquetaTramo(modo, tramo) })) };
}

function etiquetaTramo(modo, { primero, ultimo }) {
  const [a, b] = [fechaDe(primero), fechaDe(ultimo)];
  if (modo === 'mes') return conMayuscula(formato({ month: 'long', year: 'numeric' }).format(a));
  if (modo === 'dia' || primero === ultimo) return conMayuscula(formato({ weekday: 'long', day: 'numeric', month: 'short' }).format(a));
  const v = { d1: a.getDate(), d2: b.getDate(), mes1: mesCorto(a), mes2: mesCorto(b) };
  return a.getMonth() === b.getMonth() ? t('{d1} al {d2} de {mes2}', v) : t('{d1} de {mes1} al {d2} de {mes2}', v);
}

/**
 * Un solo día se ve por hora, de la primera a la última con movimiento. Devuelve null
 * si las horas guardadas no dan el total (resúmenes de antes, sin horas): entonces
 * ese día se ve como un día.
 */
export function tramosPorHora(resumen) {
  const horas = Object.keys(resumen.porHora ?? {}).filter((hora) => /^([01]\d|2[0-3])$/.test(hora)).sort();
  if (horas.length === 0) return null;
  const celda = (hora) => resumen.porHora[hora] ?? { ventas: 0, totalCentavos: 0 };
  if (horas.reduce((acc, hora) => acc + celda(hora).totalCentavos, 0) !== resumen.totalCentavos) return null;
  if (horas.reduce((acc, hora) => acc + celda(hora).ventas, 0) !== resumen.ventas) return null;
  const tramos = [];
  for (let n = Number(horas[0]); n <= Number(horas[horas.length - 1]); n += 1) {
    const hora = String(n).padStart(2, '0');
    tramos.push({ primero: hora, ultimo: hora, tickets: celda(hora).ventas, centavos: celda(hora).totalCentavos, etiqueta: hora12(new Date(2000, 0, 1, n)) });
  }
  return tramos;
}

// ------------------------------------------------------------- la primera hoja

const FRASE_METODO = Object.freeze({
  efectivo: { parte: (parte) => t('un {parte} en efectivo', { parte }), todo: () => t('Los clientes pagaron todo en efectivo.') },
  debito: { parte: (parte) => t('un {parte} con débito', { parte }), todo: () => t('Los clientes pagaron todo con débito.') },
  credito: { parte: (parte) => t('un {parte} con crédito', { parte }), todo: () => t('Los clientes pagaron todo con crédito.') },
  otro: { parte: (parte) => t('un {parte} de otra forma', { parte }), todo: () => t('Los clientes pagaron todo de otra forma.') },
});

/** «Los clientes pagaron cerca de un 79 % en efectivo, un 18 % con débito y un 3 % con crédito.» (porcientos enteros). */
function frasePagos(porMetodo) {
  const usados = METODOS_PAGO.filter((m) => porMetodo[m] > 0);
  if (usados.length === 0) return '';
  if (usados.length === 1) return FRASE_METODO[usados[0]].todo();
  const enteros = repartirProporcional(100, METODOS_PAGO.map((m) => Math.max(0, porMetodo[m])));
  const lista = METODOS_PAGO.map((m, i) => ({ m, parte: enteros[i] })).filter((x) => x.parte >= 1).sort((a, b) => b.parte - a.parte)
    .map(({ m, parte }) => FRASE_METODO[m].parte(sinCorte(t('{n} %', { n: parte }))));
  return t('Los clientes pagaron cerca de {lista}.', { lista: new Intl.ListFormat(locale(), { style: 'long', type: 'conjunction' }).format(lista) });
}

/** El nombre que encabeza la hoja: la tienda del filtro, o las de los turnos del reporte. */
function marcaDe(calculo, tienda, tiendas) {
  if (tienda) return tienda;
  const nombres = [...new Set([...calculo.cerrados, ...calculo.abiertos].map((tu) => tu.tiendaNombre).filter(Boolean))];
  if (nombres.length >= 1 && nombres.length <= 3) return nombres.join(' · ');
  return nombres.length === 0 && tiendas.length === 1 ? tiendas[0] : 'Águila Marketplace';
}

/**
 * Lo que dice la primera hoja, ya en el idioma de la página.
 * @param {{ calculo: object, config: object, desde: string, hasta: string, tienda?: string, caja?: string, tiendas?: string[] }} datos
 *   `calculo` es el de js/bo-reportes.js (turnos cerrados y abiertos del filtro, su total y los
 *   grupos por día y por persona); `tienda` y `caja`, el nombre de lo elegido en los filtros.
 */
export function modeloPortada({ calculo, config, desde, hasta, tienda = '', caja = '', tiendas = [] }) {
  const r = calculo.total;
  const netas = ventasNetas(r);
  const impuesto = config.impuestoNombre;
  const tasa = sinCorte(formatearPorcentaje(config.tasaImpuestoBP));
  const variasTiendas = new Set(calculo.cerrados.map((tu) => tu.tienda)).size > 1;

  // Encabezado
  const marca = [marcaDe(calculo, tienda, tiendas), caja].filter(Boolean).join(' · ');
  const valoresFrase = { quien: caja || (variasTiendas ? t('El negocio') : t('La tienda')), total: dinero(r.totalCentavos), n: numero(r.ventas) };
  const frases = r.ventas === 0
    ? [t('No hay ventas de turnos cerrados en este periodo.')]
    : [r.ventas === 1 ? t('{quien} vendió {total} con impuesto, en una venta.', valoresFrase) : t('{quien} vendió {total} con impuesto, en {n} ventas.', valoresFrase), frasePagos(r.porMetodo)];
  const abiertos = calculo.abiertos.length;
  const avisos = [];
  if (abiertos === 1) avisos.push(t('Un turno del periodo sigue abierto y todavía no entra en el reporte: se suma cuando se cierre.'));
  else if (abiertos > 1) avisos.push(t('{n} turnos del periodo siguen abiertos y todavía no entran en el reporte: se suman cuando se cierren.', { n: numero(abiertos) }));

  // Recuadros
  const etiquetaTasa = t('{tasa} del total con impuesto', { tasa });
  const tasaDelTotal = dividirRedondeado(r.totalCentavos * config.tasaImpuestoBP, 10000);
  // Lo que deja en promedio cada venta, sin impuesto y sin que las devoluciones lo bajen.
  const promedio = r.ventas ? dividirRedondeado(netas + r.devolucionesSinImpuestoCentavos, r.ventas) : null;
  const fichas = [
    { clave: 'total', etiqueta: t('Total con impuesto'), centavos: r.totalCentavos, valor: dinero(r.totalCentavos), heroe: true },
    { clave: 'netas', etiqueta: t('Ventas netas, sin impuesto'), centavos: netas, valor: dinero(netas) },
    { clave: 'tasa', etiqueta: etiquetaTasa, centavos: tasaDelTotal, valor: dinero(tasaDelTotal) },
    { clave: 'promedio', etiqueta: t('Venta promedio, sin impuesto'), centavos: promedio, valor: promedio === null ? '—' : dinero(promedio) },
  ];

  // Cómo se llega al total: la primera fila sale de las demás, así la tabla siempre suma.
  const brutas = netas + r.descuentosCentavos + r.devolucionesSinImpuestoCentavos;
  const suma = [
    { clave: 'ventas', etiqueta: t('Ventas'), centavos: brutas },
    { clave: 'descuentos', etiqueta: t('Descuentos'), centavos: -r.descuentosCentavos },
    ...(r.devolucionesSinImpuestoCentavos !== 0 ? [{ clave: 'devoluciones', etiqueta: t('Devoluciones (sin impuesto)'), centavos: -r.devolucionesSinImpuestoCentavos }] : []),
    { clave: 'netas', etiqueta: t('Ventas netas'), centavos: netas },
    { clave: 'impuesto', etiqueta: t('{impuesto} cobrado', { impuesto }), centavos: r.impuestoCentavos },
    { clave: 'total', etiqueta: t('Total con impuesto'), centavos: r.totalCentavos, total: true },
  ].map((fila) => ({ ...fila, valor: dinero(fila.centavos) }));

  // Formas de pago: el efectivo siempre; las demás, si se usaron.
  const metodos = METODOS_PAGO.filter((m) => m === 'efectivo' || r.porMetodo[m] !== 0);
  const partesPago = partes(metodos.map((m) => r.porMetodo[m]));
  const cobradoCentavos = METODOS_PAGO.reduce((acc, m) => acc + r.porMetodo[m], 0);
  const pagos = {
    filas: metodos.map((m, i) => ({ clave: m, nombre: nombreMetodo(m), centavos: r.porMetodo[m], monto: dinero(r.porMetodo[m]), parte: partesPago[i] })),
    totalCentavos: cobradoCentavos,
    total: dinero(cobradoCentavos),
  };

  // Ventas por hora (un solo día), por día, por semana o por mes
  const porHora = desde === hasta ? tramosPorHora(r) : null;
  const { modo, tramos } = porHora ? { modo: 'hora', tramos: porHora } : tramosDelPeriodo(calculo.porDia, desde, hasta);
  const montosTramo = tramos.map((x) => x.centavos);
  const partesTramo = partes(montosTramo);
  const barrasTramo = barras(montosTramo);
  const periodo = {
    modo,
    titulo: { hora: t('Ventas por hora'), dia: t('Ventas por día'), semana: t('Ventas por semana'), mes: t('Ventas por mes') }[modo],
    filas: tramos.map((x, i) => ({ etiqueta: x.etiqueta, primero: x.primero, ultimo: x.ultimo, tickets: x.tickets, centavos: x.centavos, monto: dinero(x.centavos), parte: partesTramo[i], barra: barrasTramo[i] })),
    tickets: tramos.reduce((acc, x) => acc + x.tickets, 0),
    totalCentavos: montosTramo.reduce((acc, c) => acc + c, 0),
  };

  // Ventas por persona (lo vendido, con impuesto)
  const personas = {
    filas: calculo.porPersona.map((g) => ({ nombre: g.nombre, codigo: g.clave, tickets: g.resumen.ventas, centavos: g.resumen.totalCentavos, monto: dinero(g.resumen.totalCentavos) })),
    tickets: calculo.porPersona.reduce((acc, g) => acc + g.resumen.ventas, 0),
    totalCentavos: calculo.porPersona.reduce((acc, g) => acc + g.resumen.totalCentavos, 0),
  };

  // Correcciones
  const correcciones = [
    { clave: 'anuladas', etiqueta: t('Líneas anuladas'), cantidad: r.lineasAnuladas, centavos: r.lineasAnuladasCentavos },
    { clave: 'canceladas', etiqueta: t('Tickets cancelados'), cantidad: r.cancelaciones, centavos: r.cancelacionesCentavos },
    { clave: 'devoluciones', etiqueta: t('Devoluciones (con impuesto)'), cantidad: r.devoluciones, centavos: r.devolucionesCentavos },
  ].map((fila) => ({ ...fila, monto: dinero(fila.centavos) }));

  // Notas: solo las que aplican a este periodo.
  const notas = [];
  if (r.ventas > 0 || r.devoluciones > 0) {
    // El impuesto se calcula ticket por ticket: contra la base gravada puede variar medio centavo por ticket.
    const esperado = dividirRedondeado(r.baseGravadaCentavos * config.tasaImpuestoBP, 10000);
    const valores = { monto: dinero(r.impuestoCentavos), impuesto, tasa, base: dinero(r.baseGravadaCentavos), recuadro: etiquetaTasa };
    notas.push(Math.abs(r.impuestoCentavos - esperado) <= r.ventas + r.devoluciones
      ? t('Se cobraron {monto} de {impuesto}: el {tasa} sobre {base} de artículos gravados solamente. El recuadro «{recuadro}» es un cálculo sobre el total completo, no el impuesto cobrado.', valores)
      : t('Se cobraron {monto} de {impuesto} sobre {base} de artículos gravados. El recuadro «{recuadro}» es un cálculo sobre el total completo, no el impuesto cobrado.', valores));
  }
  if (r.lineasAnuladas || r.cancelaciones || r.devoluciones) {
    notas.push(t('Las líneas anuladas y los tickets cancelados van como información: no se cobraron y no están en el total. Las devoluciones ya están restadas del total.'));
  }
  const diferenciaCobro = cobradoCentavos - r.totalCentavos;
  if (diferenciaCobro !== 0) {
    const valores = { cobrado: dinero(cobradoCentavos), total: dinero(r.totalCentavos), diferencia: dinero(Math.abs(diferenciaCobro)), redondeo: dinero(r.redondeoCentavos) };
    if (diferenciaCobro !== r.redondeoCentavos) notas.push(t('El total cobrado ({cobrado}) no coincide con el total con impuesto ({total}): hay {diferencia} de diferencia y el redondeo del efectivo suma {redondeo}.', valores));
    else if (diferenciaCobro > 0) notas.push(t('El total cobrado ({cobrado}) es {diferencia} más que el total con impuesto ({total}): el efectivo se redondea a 5 centavos.', valores));
    else notas.push(t('El total cobrado ({cobrado}) es {diferencia} menos que el total con impuesto ({total}): el efectivo se redondea a 5 centavos.', valores));
  }
  if (netas + r.impuestoCentavos !== r.totalCentavos) {
    notas.push(t('Las ventas netas más el impuesto no dan el total guardado: hay {diferencia} de diferencia. Conviene verificar los turnos del periodo en Turnos.', { diferencia: dinero(Math.abs(r.totalCentavos - netas - r.impuestoCentavos)) }));
  }

  const turnosCerrados = calculo.cerrados.length;
  const valoresFuente = { n: numero(turnosCerrados), desde, hasta };
  return {
    marca,
    titulo: tituloReporte(desde, hasta),
    periodoTexto: textoPeriodo(desde, hasta),
    frase: frases.filter(Boolean).join(' '),
    avisos,
    fichas,
    suma,
    pagos,
    periodo,
    personas,
    correcciones,
    notaMontos: t('Lo vendido incluye el impuesto.'),
    notas,
    fuente: turnosCerrados === 1
      ? t('Fuente: Águila POS, un turno cerrado del {desde} al {hasta}.', valoresFuente)
      : t('Fuente: Águila POS, {n} turnos cerrados del {desde} al {hasta}.', valoresFuente),
  };
}

// ------------------------------------------------------------- DOM: piezas

const CLASE = 'hoja-reporte';
const td = (texto, clase = '') => h('td', { class: clase || null, text: texto });

/**
 * Tabla de la hoja: el título de la sección es el encabezado de su primera columna
 * (va en el renglón de los rótulos de las demás, como en el diseño).
 * @param {{ titulo: string, nota?: string, columnas?: Array<{ texto: string, clase?: string }>, filas: Array<{ celdas: Node[], clase?: string }>, clase?: string, anchoTitulo?: number }} tabla
 */
function tabla({ titulo, nota = '', columnas = [], filas, clase = '', anchoTitulo = 1 }) {
  return h('table', { class: `${CLASE}__tabla${clase ? ` ${clase}` : ''}` },
    h('thead', null, h('tr', null,
      h('th', { class: `${CLASE}__seccion`, scope: 'col', colspan: anchoTitulo > 1 ? anchoTitulo : null }, titulo, nota ? h('span', { class: `${CLASE}__seccion-nota`, text: nota }) : null),
      columnas.map((c) => h('th', { class: c.clase || null, scope: 'col', text: c.texto })))),
    h('tbody', null, filas.map((f) => h('tr', { class: f.clase || null }, f.celdas))));
}

/** Celda con la barra de una fila (el largo es solo dibujo: el monto va escrito al lado). */
function celdaBarra(porciento) {
  const barra = h('span', { class: `${CLASE}__barra` });
  barra.style.width = `${porciento}%`;
  return h('td', { class: `${CLASE}__celda-barra` }, porciento > 0 ? barra : null);
}

// ------------------------------------------------------------- DOM: lo que se lee de la pantalla

/**
 * Texto de una celda de la pantalla y, aparte, su renglón secundario (el número de colaborador
 * junto al nombre). Una cuenta de cuatro cifras o más sale con sus millares, como en la primera hoja.
 */
function leerCelda(celda) {
  const secundario = celda.querySelector('.secundario');
  const num = celda.classList.contains('num');
  const leido = [...celda.childNodes].filter((n) => n !== secundario).map((n) => n.textContent).join('').trim();
  const texto = num && /^\d{4,}$/.test(leido) ? numero(Number(leido)) : leido;
  return { texto, secundario: secundario?.textContent.trim() ?? '', num, codigo: celda.classList.contains('monoespaciada'), ancho: celda.colSpan };
}

function leerTabla(elemento) {
  return {
    cabeceras: [...(elemento.tHead?.rows[0]?.cells ?? [])].map(leerCelda),
    filas: [...(elemento.tBodies[0]?.rows ?? [])].map((tr) => ({ total: tr.classList.contains('fila--total'), celdas: [...tr.cells].map(leerCelda) })),
  };
}

const celdaLeida = (c) => h('td', { class: [c.num ? 'num' : '', c.codigo ? `${CLASE}__codigo` : ''].filter(Boolean).join(' ') || null },
  c.texto, c.secundario ? h('span', { class: `${CLASE}__secundario`, text: c.secundario }) : null);

/**
 * Una tabla de la pantalla, en la hoja: mismas filas y columnas. El título ocupa el
 * lugar de los `anchoTitulo` primeros encabezados. Una tabla sin datos (una sola fila
 * que lo dice) queda como título y esa frase.
 */
function tablaDePantalla(elemento, { titulo, nota = '', anchoTitulo = 1, clase = '', barras: largos = null }) {
  const leida = leerTabla(elemento);
  const sinDatos = leida.filas.length === 1 && leida.filas[0].celdas.length === 1 && leida.filas[0].celdas[0].ancho > 1;
  if (leida.filas.length === 0 || sinDatos) {
    return h('div', { class: `${CLASE}__vacia` }, tabla({ titulo, nota, filas: [], clase }),
      h('p', { class: `${CLASE}__nota`, text: sinDatos ? leida.filas[0].celdas[0].texto : t('Sin datos en este periodo.') }));
  }
  return tabla({
    titulo,
    nota,
    anchoTitulo,
    clase: `${clase}${largos ? ` ${CLASE}__tabla--barras` : ''}`.trim(),
    columnas: [...leida.cabeceras.slice(anchoTitulo).map((c) => ({ texto: c.texto, clase: c.num ? 'num' : '' })), ...(largos ? [{ texto: '', clase: `${CLASE}__celda-barra` }] : [])],
    filas: leida.filas.map((f, i) => ({ clase: f.total ? `${CLASE}__total` : '', celdas: [...f.celdas.map(celdaLeida), ...(largos ? [celdaBarra(f.total ? 0 : largos[i] ?? 0)] : [])] })),
  });
}

/** La lista de impuestos (dl) como tabla de dos columnas; lo que la pantalla resalta, resaltado. */
function tablaDeLista(elemento, { titulo, nota = '', clase = '' }) {
  const filas = [];
  for (const dt of elemento.querySelectorAll('dt')) {
    const dd = dt.nextElementSibling;
    if (dd?.tagName !== 'DD') continue;
    filas.push({ clase: dd.querySelector('strong') ? `${CLASE}__fuerte` : '', celdas: [td(dt.textContent.trim()), td(dd.textContent.trim(), 'num')] });
  }
  return tabla({ titulo, nota, filas, clase, anchoTitulo: 2 });
}

/** Los datos de control (rótulo, valor y detalle), en recuadros. */
function recuadrosDeControl(elemento, { titulo, nota = '' }) {
  const datos = [...elemento.querySelectorAll('.dato-bo')].map((d) => h('div', { class: `${CLASE}__dato` },
    h('span', { class: `${CLASE}__dato-rotulo`, text: d.querySelector('span')?.textContent.trim() ?? '' }),
    h('strong', { text: d.querySelector('strong')?.textContent.trim() ?? '' }),
    d.querySelector('small') ? h('small', { text: d.querySelector('small').textContent.trim() }) : null));
  return h('section', { class: `${CLASE}__control` },
    h('h3', { class: `${CLASE}__seccion ${CLASE}__seccion--suelta` }, titulo, nota ? h('span', { class: `${CLASE}__seccion-nota`, text: nota }) : null),
    h('div', { class: `${CLASE}__datos` }, datos));
}

// ------------------------------------------------------------- DOM: la hoja

function portada(m, avisos, ahora) {
  const num = 'num';
  const total = `${CLASE}__total`;
  return h('div', { class: `${CLASE}__portada` },
    h('header', { class: `${CLASE}__cabecera` },
      h('p', { class: `${CLASE}__marca`, text: m.marca }),
      h('div', { class: `${CLASE}__titular` },
        h('h2', { class: `${CLASE}__titulo`, text: m.titulo }),
        h('p', { class: `${CLASE}__periodo`, text: m.periodoTexto })),
      h('p', { class: `${CLASE}__frase`, text: m.frase }),
      avisos.map((texto) => h('p', { class: `${CLASE}__aviso`, text: texto }))),
    h('div', { class: `${CLASE}__fichas` }, m.fichas.map((f) => h('div', { class: `${CLASE}__ficha${f.heroe ? ` ${CLASE}__ficha--heroe` : ''}`, dataset: { ficha: f.clave } },
      h('span', { text: f.etiqueta }), h('strong', { text: f.valor })))),
    h('div', { class: `${CLASE}__dos` },
      tabla({
        titulo: t('Cómo se llega al total'),
        anchoTitulo: 2,
        clase: `${CLASE}__tabla--suma`,
        filas: m.suma.map((f) => ({ clase: f.total ? total : '', celdas: [td(f.etiqueta), td(f.valor, num)] })),
      }),
      tabla({
        titulo: t('Formas de pago'),
        clase: `${CLASE}__tabla--pagos`,
        columnas: [{ texto: t('Monto'), clase: num }, { texto: t('Parte'), clase: num }],
        filas: [
          ...m.pagos.filas.map((f) => ({ celdas: [td(f.nombre), td(f.monto, num), td(f.parte, num)] })),
          { clase: total, celdas: [td(t('Total cobrado')), td(m.pagos.total, num), td('', num)] },
        ],
      })),
    h('div', { class: `${CLASE}__bloque` },
      tabla({
        titulo: m.periodo.titulo,
        clase: `${CLASE}__tabla--barras ${CLASE}__tabla--periodo`,
        columnas: [{ texto: t('Tickets/clientes'), clase: num }, { texto: t('Vendido'), clase: num }, { texto: '', clase: `${CLASE}__celda-barra` }, { texto: t('Parte'), clase: num }],
        filas: [
          ...m.periodo.filas.map((f) => ({ celdas: [td(f.etiqueta), td(numero(f.tickets), num), td(f.monto, num), celdaBarra(f.barra), td(f.parte, num)] })),
          { clase: total, celdas: [td(t('Total')), td(numero(m.periodo.tickets), num), td(dinero(m.periodo.totalCentavos), num), celdaBarra(0), td('', num)] },
        ],
      }),
      h('p', { class: `${CLASE}__nota`, text: m.notaMontos })),
    h('div', { class: `${CLASE}__dos` },
      tabla({
        titulo: t('Ventas por persona'),
        clase: `${CLASE}__tabla--personas`,
        columnas: [{ texto: t('Tickets/clientes'), clase: num }, { texto: t('Vendido'), clase: num }],
        filas: [
          ...m.personas.filas.map((f) => ({ celdas: [td(f.nombre), td(numero(f.tickets), num), td(f.monto, num)] })),
          { clase: total, celdas: [td(t('Total')), td(numero(m.personas.tickets), num), td(dinero(m.personas.totalCentavos), num)] },
        ],
      }),
      tabla({
        titulo: t('Correcciones'),
        clase: `${CLASE}__tabla--correcciones`,
        columnas: [{ texto: t('Cantidad'), clase: num }, { texto: t('Monto'), clase: num }],
        filas: m.correcciones.map((f) => ({ celdas: [td(f.etiqueta), td(numero(f.cantidad), num), td(f.monto, num)] })),
      })),
    m.notas.length ? h('aside', { class: `${CLASE}__notas` },
      h('strong', { text: t('Ten en cuenta') }),
      h('div', null, m.notas.map((texto) => h('p', { text: texto })))) : null,
    h('footer', { class: `${CLASE}__pie` },
      h('span', { text: m.fuente }), ' ',
      h('span', { class: `${CLASE}__impreso`, text: t('Impreso el {fecha} a las {hora}', { fecha: claveDia(ahora), hora: hora12(ahora) }) })));
}

function detalle({ secciones, netosDepartamento = [] }) {
  const s = secciones;
  return h('div', { class: `${CLASE}__detalle` },
    h('div', { class: `${CLASE}__dos` },
      tablaDeLista(s.impuestos, { titulo: t('Impuestos'), nota: t('Para la contabilidad'), clase: `${CLASE}__tabla--impuestos` }),
      tablaDePantalla(s.cajas, { titulo: t('Por caja'), clase: `${CLASE}__tabla--cajas` })),
    tablaDePantalla(s.productos, { titulo: t('Productos más vendidos'), nota: t('Por venta neta, sin impuesto'), anchoTitulo: 2, clase: `${CLASE}__tabla--productos` }),
    tablaDePantalla(s.departamentos, { titulo: t('Venta libre por departamento'), clase: `${CLASE}__tabla--deptos`, barras: barras(netosDepartamento) }),
    recuadrosDeControl(s.control, { titulo: t('Control'), nota: t('Lo que conviene revisar') }));
}

/**
 * Los avisos que la pantalla tiene a la vista arriba del reporte (error al cargar, zona
 * horaria de la computadora). El de turnos abiertos lo escribe modeloPortada().
 */
const avisosDePantalla = (raiz) => [...raiz.children]
  .filter((n) => n.classList.contains('mensaje') && n.id !== 'nota-abiertos' && !n.hidden && n.textContent.trim())
  .map((n) => n.textContent.trim());

// ------------------------------------------------------------- DOM: que la primera hoja quepa en una

/** Margen entre lo medido aquí y lo que da el papel (al imprimir, un renglón puede partirse distinto). */
const HOLGURA_PX = 28;

/**
 * Mide la primera hoja con el ancho del papel (sin mostrarla) y, si no cabe en una hoja,
 * le quita aire (--hr-aire, de 1 a 0) hasta que quepa. Si ni apretada cabe, se queda con su
 * espacio normal y sale en dos. Sin la hoja de estilos no hay qué medir y no hace nada.
 */
function ajustarAire(hoja) {
  const frente = hoja.querySelector(`.${CLASE}__portada`);
  hoja.classList.add(`${CLASE}--midiendo`);
  try {
    const limite = hoja.querySelector(`.${CLASE}__regla`).getBoundingClientRect().height - HOLGURA_PX;
    if (!(limite > 0)) return;
    const altoCon = (aire) => {
      frente.style.setProperty('--hr-aire', String(aire));
      return frente.getBoundingClientRect().height;
    };
    const suelto = altoCon(1);
    if (suelto <= limite) return;
    const apretado = altoCon(0);
    if (apretado > limite) {
      altoCon(1);
      return;
    }
    // Entre lo más apretado y lo normal el alto crece casi parejo: se toma el punto que llena la hoja y se baja si aún se pasa.
    let aire = Math.floor(((limite - apretado) / (suelto - apretado)) * 20) / 20;
    while (aire > 0 && altoCon(aire) > limite) aire = Math.round((aire - 0.05) * 100) / 100;
    if (aire <= 0) altoCon(0);
  } finally {
    hoja.classList.remove(`${CLASE}--midiendo`);
  }
}

/**
 * Arma (o rehace) la hoja dentro de `raiz` (el <main> del reporte) y la deja lista para
 * imprimirse en lugar de la pantalla. Si algo falla, quita la hoja: se imprime la pantalla.
 * @param {HTMLElement} raiz
 * @param {{ calculo: object, config: object, desde: string, hasta: string, tienda?: string, caja?: string, tiendas?: string[], netosDepartamento?: number[], secciones: object, ahora?: Date }} datos
 * @returns {boolean} si la hoja quedó puesta
 */
export function pintarReporteImpreso(raiz, datos) {
  const anterior = [...raiz.children].find((n) => n.classList.contains(CLASE));
  try {
    const modelo = modeloPortada(datos);
    const hoja = h('section', { class: CLASE, hidden: true },
      h('div', { class: `${CLASE}__regla` }),
      portada(modelo, [...modelo.avisos, ...avisosDePantalla(raiz)], datos.ahora ?? new Date()),
      detalle(datos));
    if (anterior) anterior.replaceWith(hoja);
    else raiz.append(hoja);
    raiz.classList.add('reporte--con-hoja');
    ajustarAire(hoja);
    return true;
  } catch (error) {
    for (const n of [...raiz.children]) if (n.classList.contains(CLASE)) n.remove();
    raiz.classList.remove('reporte--con-hoja');
    console.error('No se pudo armar la hoja impresa del reporte; se imprime como se ve en pantalla.', error);
    return false;
  }
}
