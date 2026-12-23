/**
 * App de teléfono (/telefono/) · cálculos sin DOM.
 *
 * Son los mismos números del back office de computadora (js/inicio.js,
 * js/bo-transacciones.js, js/bo-turnos.js, js/bo-reportes.js y
 * js/gestion-solicitudes.js), puestos aquí como funciones puras para pintarlos
 * en pantallas de teléfono y poder probarlos (pruebas/unitarias/telefono.test.mjs).
 * Todo en CENTAVOS enteros; los textos los pone quien pinta.
 */
import { METODOS_PAGO, claveDia } from './ticket.js';
import { milisDe, minutosTurno, sumarResumenes } from './turnos.js';
import { coincideBusqueda, LIMITES, normalizarTexto, pendienteImpresion } from './esquema.js';
import { sumarDias, diasEntre } from './bo.js';

/** Horas que la gráfica del día muestra siempre, aunque no haya ventas (como el tablero de computadora). */
export const HORA_APERTURA = 7;
export const HORA_CIERRE = 21;
/** Días que la lista de ventas carga como máximo (igual que Transacciones). */
export const MAXIMO_DIAS_VENTAS = 31;

// ------------------------------------------------------------- hoy

/** Resumen de las ventas de un día (todas las cajas): igual que el tablero de inicio. */
export function resumirDia(ventas) {
  const r = { total: 0, tickets: 0, devoluciones: 0, devuelto: 0, vendido: 0, articulos: 0, impuesto: 0, netas: 0, porMetodo: {}, porHora: new Map(), porTurno: new Map() };
  for (const m of METODOS_PAGO) r.porMetodo[m] = 0;
  for (const v of ventas) {
    r.total += v.totalCentavos;
    r.impuesto += v.impuestoCentavos;
    r.netas += v.baseGravadaCentavos + v.baseTasaCeroCentavos;
    if (v.tipo === 'devolucion') {
      r.devoluciones += 1;
      r.devuelto += -v.totalCentavos;
    } else {
      r.tickets += 1;
      r.vendido += v.totalCentavos;
      r.articulos += v.articulos;
    }
    for (const m of METODOS_PAGO) r.porMetodo[m] += v.porMetodo?.[m] ?? 0;
    const ms = milisDe(v.fecha);
    if (ms !== null) {
      const clave = new Date(ms).getHours();
      const celda = r.porHora.get(clave) ?? { total: 0, tickets: 0 };
      celda.total += v.totalCentavos;
      if (v.tipo !== 'devolucion') celda.tickets += 1;
      r.porHora.set(clave, celda);
    }
    r.porTurno.set(v.turno, (r.porTurno.get(v.turno) ?? 0) + v.totalCentavos);
  }
  return r;
}

/** Ticket promedio del día en centavos (null sin tickets). */
export const promedioDelDia = (r) => (r.tickets ? Math.round(r.vendido / r.tickets) : null);

/** Las horas de la gráfica: de la apertura al cierre, ensanchadas si hubo ventas fuera de ese horario. */
export function horasDelDia(porHora, apertura = HORA_APERTURA, cierre = HORA_CIERRE) {
  const horas = [...porHora.keys()];
  const desde = Math.min(apertura, ...horas);
  const hasta = Math.max(cierre, ...horas);
  const lista = [];
  for (let hh = desde; hh <= hasta; hh += 1) {
    const celda = porHora.get(hh) ?? { total: 0, tickets: 0 };
    lista.push({ hora: hh, total: celda.total, tickets: celda.tickets, conDatos: porHora.has(hh) });
  }
  return lista;
}

/** Formas de pago como partes de lo cobrado: importe real, valor para la barra (≥ 0) y porcentaje entero. */
export function partesDePago(porMetodo) {
  const cobrado = METODOS_PAGO.reduce((acc, m) => acc + Math.max(0, porMetodo?.[m] ?? 0), 0);
  return METODOS_PAGO.map((m) => {
    const importe = porMetodo?.[m] ?? 0;
    const valor = Math.max(0, importe);
    return { metodo: m, importe, valor, porcentaje: cobrado > 0 ? Math.round((valor / cobrado) * 100) : null };
  });
}

/** Los últimos tickets del día, del más reciente al más antiguo. */
export function ultimasVentas(ventas, cuantas = 6) {
  return [...ventas].sort((a, b) => (milisDe(b.fecha) ?? 0) - (milisDe(a.fecha) ?? 0)).slice(0, cuantas);
}

// ------------------------------------------------------------- ventas (transacciones)

/** Marcas de auditoría de una venta: [{ clave, n? }] (las mismas claves del filtro «Marca» de Transacciones). */
export function marcasDeVenta(v) {
  const marcas = [];
  if (v.descuentoLineasCentavos + v.descuentoTicketCentavos > 0) marcas.push({ clave: 'descuento' });
  if (v.cambiosPrecio > 0) marcas.push({ clave: 'precio' });
  if (v.lineasAnuladas > 0) marcas.push({ clave: 'anuladas', n: v.lineasAnuladas });
  if (v.autorizacion) marcas.push({ clave: 'autorizada' });
  if ((v.lineas ?? []).some((l) => l.departamento && !l.productoId)) marcas.push({ clave: 'libre' });
  if (v.tipo === 'devolucion' && !v.ventaOriginal) marcas.push({ clave: 'sin-recibo' });
  return marcas;
}

/**
 * Ventas, devoluciones y tickets cancelados como filas uniformes, de la más
 * reciente a la más antigua. `nombreDeCaja(id)` pone el nombre a las cancelaciones.
 * estado: 'completada' | 'devuelta' | 'devolucion' | 'anulada'.
 */
export function transacciones(ventas, cancelaciones = [], nombreDeCaja = (id) => id) {
  const devueltas = new Set(ventas.filter((v) => v.tipo === 'devolucion' && v.ventaOriginal).map((v) => v.ventaOriginal));
  const deVentas = ventas.map((v) => ({
    id: v.id,
    clase: 'venta',
    folio: v.folio,
    fecha: v.fecha,
    cajero: v.cajero,
    cajeroNombre: v.cajeroNombre,
    caja: v.caja,
    cajaNombre: v.cajaNombre,
    articulos: Math.abs(v.articulos),
    pagos: [...new Set((v.pagos ?? []).map((p) => p.metodo))],
    marcas: marcasDeVenta(v),
    estado: v.tipo === 'devolucion' ? 'devolucion' : devueltas.has(v.folio) ? 'devuelta' : 'completada',
    total: v.totalCentavos,
    buscable: normalizarTexto(`${String(v.folio).replace(/-/g, '')} ${(v.lineas ?? []).map((l) => `${l.nombre} ${l.upc ?? ''} ${l.plu ?? ''}`).join(' ')}`),
    venta: v,
  }));
  const deCancelaciones = cancelaciones.map((m) => ({
    id: m.id,
    clase: 'cancelacion',
    folio: null,
    fecha: m.fecha,
    cajero: m.cajero,
    cajeroNombre: m.cajeroNombre,
    caja: m.caja,
    cajaNombre: nombreDeCaja(m.caja) ?? m.caja,
    articulos: Number(/^(\d+)/.exec(m.motivo ?? '')?.[1] ?? 0),
    pagos: [],
    marcas: [],
    estado: 'anulada',
    total: m.importeCentavos,
    buscable: normalizarTexto(m.motivo ?? ''),
    movimiento: m,
  }));
  return [...deVentas, ...deCancelaciones].sort((a, b) => (milisDe(b.fecha) ?? 0) - (milisDe(a.fecha) ?? 0));
}

/** Texto de búsqueda como lo compara la lista: sin acentos, sin guiones. */
export const textoDeBusqueda = (texto) => normalizarTexto(texto).replace(/-/g, '');

/** ¿La fila cumple los filtros? ('' = todos; marca 'ninguna' = sin marcas). `buscar` ya normalizado. */
export function cumpleTransaccion(tx, f = {}) {
  if (f.cajero && tx.cajero !== f.cajero) return false;
  if (f.caja && tx.caja !== f.caja) return false;
  if (f.estado && tx.estado !== f.estado) return false;
  if (f.marca === 'ninguna' && tx.marcas.length > 0) return false;
  if (f.marca && f.marca !== 'ninguna' && !tx.marcas.some((m) => m.clave === f.marca)) return false;
  if (f.pago && !tx.pagos.includes(f.pago)) return false;
  if (f.buscar && !f.buscar.split(' ').every((palabra) => tx.buscable.includes(palabra))) return false;
  return true;
}

/** Totales de las filas visibles. Un ticket anulado no se cobró: no suma a lo vendido. */
export function resumenTransacciones(filas) {
  let vendido = 0;
  let devuelto = 0;
  let anuladas = 0;
  for (const tx of filas) {
    if (tx.estado === 'anulada') anuladas += 1;
    else if (tx.total < 0) devuelto += -tx.total;
    else vendido += tx.total;
  }
  return { n: filas.length, vendido, devuelto, anuladas };
}

/** Filas agrupadas por día local ("AAAA-MM-DD"), conservando el orden en que vienen. */
export function agruparPorDia(filas, fechaDe = (fila) => fila.fecha) {
  const grupos = [];
  let actual = null;
  for (const fila of filas) {
    const ms = milisDe(fechaDe(fila));
    const dia = ms === null ? '' : claveDia(new Date(ms));
    if (!actual || actual.dia !== dia) {
      actual = { dia, filas: [] };
      grupos.push(actual);
    }
    actual.filas.push(fila);
  }
  return grupos;
}

// ------------------------------------------------------------- periodos

/** [desde, hasta] de un periodo con nombre ('hoy' | 'ayer' | 'semana' | 'mes' | 'mes-pasado'). */
export function periodoDe(clave, hoy = claveDia()) {
  if (clave === 'hoy') return [hoy, hoy];
  if (clave === 'ayer') return [sumarDias(hoy, -1), sumarDias(hoy, -1)];
  if (clave === 'semana') return [sumarDias(hoy, -6), hoy];
  const primeroEste = `${hoy.slice(0, 8)}01`;
  if (clave === 'mes') return [primeroEste, hoy];
  const ultimoPasado = sumarDias(primeroEste, -1);
  return [`${ultimoPasado.slice(0, 8)}01`, ultimoPasado];
}

/** El periodo con nombre que coincide con [desde, hasta], o null si es un rango a mano. */
export function nombreDePeriodo(desde, hasta, claves, hoy = claveDia()) {
  return claves.find((clave) => periodoDe(clave, hoy).join() === [desde, hasta].join()) ?? null;
}

/** Ordena el rango y lo recorta a `maximo` días (contando desde `hasta` hacia atrás). */
export function ajustarRango(desde, hasta, maximo = MAXIMO_DIAS_VENTAS) {
  let [a, b] = hasta < desde ? [hasta, desde] : [desde, hasta];
  let recortado = false;
  if (diasEntre(a, b).length > maximo) {
    a = sumarDias(b, -(maximo - 1));
    recortado = true;
  }
  return { desde: a, hasta: b, recortado };
}

/** ¿Hay que escribir el año al nombrar el rango? Sí, si alguno de sus dos días no es del año en curso. */
export const rangoConAnio = (desde, hasta, hoy = claveDia()) => desde.slice(0, 4) !== hoy.slice(0, 4) || hasta.slice(0, 4) !== hoy.slice(0, 4);

// ------------------------------------------------------------- turnos

/** Día local ("AAAA-MM-DD") de una marca de tiempo; '' si no la hay. */
function diaDe(marca) {
  const ms = milisDe(marca);
  return ms === null ? '' : claveDia(new Date(ms));
}

/** ¿El turno se abrió un día anterior a `hoy`? */
export function abrioOtroDia(tu, hoy = claveDia()) {
  const dia = diaDe(tu.abiertoEn);
  return dia !== '' && dia < hoy;
}

/** ¿El turno sigue abierto y se abrió un día anterior a `hoy`? (alguien se fue sin cerrarlo) */
export const abiertoOtroDia = (tu, hoy = claveDia()) => tu.estado === 'abierto' && abrioOtroDia(tu, hoy);

/**
 * De los turnos leídos (varios días hacia atrás), los que cuentan para «hoy»:
 * - `abiertosHoy`: los que se abrieron hoy, sigan abiertos o no (lo mismo que lista Turnos en computadora).
 * - `cerradosHoy`: los que se cerraron hoy, aunque se abrieran antes (el de ayer que nadie cerró y se
 *   cierra por la mañana): su faltante es noticia de hoy.
 */
export function turnosDelDia(lista, hoy = claveDia()) {
  return {
    abiertosHoy: lista.filter((tu) => diaDe(tu.abiertoEn) === hoy),
    cerradosHoy: lista.filter((tu) => tu.estado === 'cerrado' && diaDe(tu.cerradoEn) === hoy),
  };
}

/** Minutos en caja: los guardados al cerrar; en un turno abierto, hasta ahora. */
export const minutosDeTurno = (tu, ahora = Date.now()) => (tu.estado === 'cerrado' && tu.resumen ? tu.resumen.minutos : minutosTurno(tu, ahora));

const sinValor = (v) => v === null || v === undefined;

/** Cuadre de un turno: 'abierto' | 'sin-conteo' | 'cuadra' | 'faltante' | 'sobrante'. */
export function cuadreDeTurno(tu) {
  if (tu.estado === 'abierto') return 'abierto';
  if (sinValor(tu.diferenciaCentavos)) return 'sin-conteo';
  if (tu.diferenciaCentavos === 0) return 'cuadra';
  return tu.diferenciaCentavos < 0 ? 'faltante' : 'sobrante';
}

/** ¿El turno cumple los filtros? estado: '' | 'cerrado' | 'abierto' | 'diferencia' | 'forzado'. */
export function cumpleTurno(tu, f = {}) {
  if (f.caja && tu.caja !== f.caja) return false;
  if (f.persona && tu.cajero !== f.persona) return false;
  if (f.estado === 'cerrado' && tu.estado !== 'cerrado') return false;
  if (f.estado === 'abierto' && tu.estado !== 'abierto') return false;
  if (f.estado === 'diferencia' && !(tu.diferenciaCentavos)) return false;
  if (f.estado === 'forzado' && !tu.cierreForzado) return false;
  return true;
}

/** Turnos del más reciente al más antiguo. */
export const ordenarTurnos = (turnos) => [...turnos].sort((a, b) => (milisDe(b.abiertoEn) ?? 0) - (milisDe(a.abiertoEn) ?? 0));

/** Totales de una lista de turnos: lo vendido y las diferencias cuentan solo en los cerrados (como en Turnos). */
export function resumenDeTurnos(lista, ahora = Date.now()) {
  const r = { turnos: lista.length, cerrados: 0, abiertos: 0, minutos: 0, personas: 0, vendido: 0, faltantes: 0, nFaltantes: 0, sobrantes: 0, nSobrantes: 0 };
  for (const tu of lista) {
    r.minutos += minutosDeTurno(tu, ahora);
    if (tu.estado !== 'cerrado') continue;
    r.cerrados += 1;
    r.vendido += tu.resumen?.totalCentavos ?? 0;
    if (tu.diferenciaCentavos < 0) {
      r.faltantes += -tu.diferenciaCentavos;
      r.nFaltantes += 1;
    } else if (tu.diferenciaCentavos > 0) {
      r.sobrantes += tu.diferenciaCentavos;
      r.nSobrantes += 1;
    }
  }
  r.abiertos = r.turnos - r.cerrados;
  r.personas = new Set(lista.map((tu) => tu.cajero)).size;
  return r;
}

/** Lo vendido hoy por cada turno abierto: Map turno → centavos. */
export function vendidoPorTurno(ventas) {
  const mapa = new Map();
  for (const v of ventas) mapa.set(v.turno, (mapa.get(v.turno) ?? 0) + v.totalCentavos);
  return mapa;
}

/**
 * El efectivo esperado, paso a paso (para explicar un faltante o un sobrante):
 * fondo + ventas en efectivo − devoluciones − retiros + entradas − pagos.
 * Cada paso lleva su signo; los que valen cero se omiten, salvo el fondo.
 */
export function pasosDeEfectivo(efectivo) {
  const e = efectivo ?? {};
  const pasos = [
    { clave: 'fondo', signo: 1, centavos: e.fondoCentavos ?? 0 },
    { clave: 'ventas', signo: 1, centavos: e.ventasCentavos ?? 0 },
    { clave: 'devoluciones', signo: -1, centavos: e.devolucionesCentavos ?? 0 },
    { clave: 'retiros', signo: -1, centavos: e.retirosCentavos ?? 0 },
    { clave: 'entradas', signo: 1, centavos: e.entradasCentavos ?? 0 },
    { clave: 'pagos', signo: -1, centavos: e.pagosCentavos ?? 0 },
  ];
  return pasos.filter((p) => p.clave === 'fondo' || p.centavos !== 0);
}

// ------------------------------------------------------------- reportes

/** Ticket promedio de un resumen: lo vendido (sin restar devoluciones) entre los tickets. */
export const promedioDe = (r) => (r.ventas ? Math.round((r.totalCentavos + r.devolucionesCentavos) / r.ventas) : 0);

function agrupar(lista, claveDe, nombreDe) {
  const grupos = new Map();
  for (const tu of lista) {
    const clave = claveDe(tu);
    const g = grupos.get(clave) ?? { clave, nombre: nombreDe(tu), turnos: [] };
    g.turnos.push(tu);
    grupos.set(clave, g);
  }
  return [...grupos.values()].map((g) => ({
    ...g,
    resumen: sumarResumenes(g.turnos.map((tu) => tu.resumen)),
    diferencia: g.turnos.reduce((acc, tu) => acc + (tu.diferenciaCentavos ?? 0), 0),
  }));
}

/**
 * Reporte de un periodo a partir de los turnos leídos: suma los resúmenes
 * guardados de los turnos CERRADOS (los abiertos entran cuando se cierran),
 * y los agrupa por día, persona y caja. Igual que Reportes.
 */
export function calcularReporte(turnos, { tienda = '', caja = '' } = {}) {
  const delFiltro = turnos.filter((tu) => (!tienda || tu.tienda === tienda) && (!caja || tu.caja === caja));
  const cerrados = delFiltro.filter((tu) => tu.estado === 'cerrado' && tu.resumen);
  const abiertos = delFiltro.filter((tu) => tu.estado === 'abierto');
  const diaDe = (tu) => claveDia(new Date(milisDe(tu.abiertoEn)));
  const total = sumarResumenes(cerrados.map((tu) => tu.resumen));
  const porDia = agrupar(cerrados, diaDe, diaDe).sort((a, b) => a.clave.localeCompare(b.clave));
  const porPersona = agrupar(cerrados, (tu) => tu.cajero, (tu) => tu.cajeroNombre).sort((a, b) => b.resumen.totalCentavos - a.resumen.totalCentavos);
  const porCaja = agrupar(cerrados, (tu) => tu.caja, (tu) => tu.cajaNombre).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { numeric: true }));
  const faltantes = cerrados.filter((tu) => tu.diferenciaCentavos < 0);
  const sobrantes = cerrados.filter((tu) => tu.diferenciaCentavos > 0);
  return {
    cerrados,
    abiertos,
    total,
    porDia,
    porPersona,
    porCaja,
    faltantes,
    sobrantes,
    faltanteCentavos: faltantes.reduce((acc, tu) => acc - tu.diferenciaCentavos, 0),
    sobranteCentavos: sobrantes.reduce((acc, tu) => acc + tu.diferenciaCentavos, 0),
    forzados: cerrados.filter((tu) => tu.cierreForzado).length,
  };
}

/** Los productos más vendidos de un resumen, por importe neto. */
export function productosMasVendidos(resumen, cuantos = 25) {
  return Object.entries(resumen.productos ?? {}).map(([clave, p]) => ({ clave, ...p })).sort((a, b) => b.netoCentavos - a.netoCentavos).slice(0, cuantos);
}

/** Departamentos de un resumen, del que más vendió al que menos: [{ id, nombre, articulos, netoCentavos }]. */
export function departamentosDe(resumen) {
  return Object.entries(resumen.porDepartamento ?? {}).map(([id, d]) => ({ id, ...d })).sort((a, b) => b.netoCentavos - a.netoCentavos);
}

// ------------------------------------------------------------- solicitudes

/**
 * Pendientes de la más antigua a la más nueva; las altas del mismo código van
 * juntas, donde la primera de ellas (varias cajas pueden pedir el mismo producto).
 */
export function ordenarPendientes(pendientes, ahora = Date.now()) {
  const momento = new Map(pendientes.map((s) => [s.id, s.creadaEn?.toMillis?.() ?? ahora]));
  const grupo = (s) => (s.tipo === 'alta' && s.producto?.upc ? `upc:${s.producto.upc}` : `id:${s.id}`);
  const primera = new Map();
  for (const s of pendientes) primera.set(grupo(s), Math.min(primera.get(grupo(s)) ?? Infinity, momento.get(s.id)));
  return [...pendientes].sort((a, b) => (primera.get(grupo(a)) - primera.get(grupo(b)))
    || grupo(a).localeCompare(grupo(b)) || (momento.get(a.id) - momento.get(b.id)));
}

// ------------------------------------------------------------- productos

/** Catálogo ordenado por nombre y marca (como la lista de Productos). */
export function ordenarCatalogo(productos) {
  return [...productos].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { numeric: true })
    || String(a.marca ?? '').localeCompare(String(b.marca ?? ''), 'es', { numeric: true }));
}

/**
 * Busca en el catálogo ya ordenado: por nombre, marca, UPC o PLU (cada palabra
 * debe empezar alguna del producto). Devuelve cuántos hay y los primeros `limite`.
 * filtro: 'activos' (los que se venden) | 'pendientes' (etiqueta por imprimir) | 'inactivos'.
 */
export function buscarEnCatalogo(ordenados, consulta, { filtro = 'activos', limite = 60 } = {}) {
  const lista = [];
  let total = 0;
  for (const p of ordenados) {
    if (filtro === 'inactivos' ? p.activo : !p.activo) continue;
    if (filtro === 'pendientes' && !pendienteImpresion(p)) continue;
    if (!coincideBusqueda(p, consulta)) continue;
    total += 1;
    if (lista.length < limite) lista.push(p);
  }
  return { total, lista };
}

/** Cuántos productos activos hay y cuántos tienen la etiqueta pendiente. */
export function cuentasDelCatalogo(productos) {
  let activos = 0;
  let pendientes = 0;
  let inactivos = 0;
  for (const p of productos) {
    if (!p.activo) {
      inactivos += 1;
      continue;
    }
    activos += 1;
    if (pendienteImpresion(p)) pendientes += 1;
  }
  return { activos, pendientes, inactivos };
}

// ------------------------------------------------------------- cambio rápido de precio

const CAMPOS_DE_PRECIO = Object.freeze(['unidadVenta', 'precioCentavos', 'precioPorLbCentavos', 'precioPorKgCentavos']);

/**
 * ¿Tienen los dos el mismo precio (y la misma forma de venderse)? La hoja de
 * precio lo pregunta al guardar: si otra estación cambió el producto mientras
 * estaba abierta, lo que la hoja muestra ya es viejo y guardarlo lo devolvería.
 */
export function mismoPrecio(a, b) {
  return CAMPOS_DE_PRECIO.every((campo) => (a?.[campo] ?? null) === (b?.[campo] ?? null));
}

/**
 * Los campos que guarda el cambio rápido de precio (los mismos que escribe el
 * editor de computadora), con importes enteros en centavos:
 * - por pieza: `precioCentavos`, mayor que cero.
 * - por peso: `precioPorLbCentavos` (lo que cobra la caja por libra), mayor que
 *   cero, y, si se da, `precioCentavos` (el precio de referencia de la etiqueta).
 *   Un producto de los de antes, con precio por kilo, pasa a libras: se guarda
 *   su precio por libra y el de kilo queda en null.
 * Devuelve { cambios } (objeto vacío si nada cambia) o { error }:
 * 'precio' | 'libra' (no es un importe válido) | 'maximo' (pasa del máximo).
 */
export function cambiosDePrecio(producto, { precioCentavos = null, porLibraCentavos = null } = {}) {
  const entero = (c) => Number.isSafeInteger(c) && c >= 0;
  const cambios = {};
  if (producto.unidadVenta === 'peso') {
    if (!entero(porLibraCentavos) || porLibraCentavos === 0) return { error: 'libra' };
    if (porLibraCentavos > LIMITES.precioCentavosMaximo) return { error: 'maximo' };
    const deKilo = (producto.precioPorKgCentavos ?? null) !== null;
    if (deKilo || porLibraCentavos !== (producto.precioPorLbCentavos ?? null)) cambios.precioPorLbCentavos = porLibraCentavos;
    if (deKilo) cambios.precioPorKgCentavos = null;
    if (precioCentavos !== null) {
      if (!entero(precioCentavos)) return { error: 'precio' };
      if (precioCentavos > LIMITES.precioCentavosMaximo) return { error: 'maximo' };
      if (precioCentavos !== producto.precioCentavos) cambios.precioCentavos = precioCentavos;
    }
    return { cambios };
  }
  if (!entero(precioCentavos) || precioCentavos === 0) return { error: 'precio' };
  if (precioCentavos > LIMITES.precioCentavosMaximo) return { error: 'maximo' };
  if (precioCentavos !== producto.precioCentavos) cambios.precioCentavos = precioCentavos;
  return { cambios };
}
