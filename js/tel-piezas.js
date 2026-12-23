/**
 * App de teléfono (/telefono/) · piezas de la tienda que usan varias pantallas:
 * la fila de un ticket, la fila de un turno, sus chips y los colores de las
 * formas de pago. Los textos son los mismos del back office de computadora.
 */
import { h } from './dom.js';
import { t, tc } from './idioma.js';
import { dinero, formatearDuracion, fechaCorta } from './bo.js';
import { nombreMetodo } from './ticket.js';
import { zonaDistinta } from './zona-horaria.js';
import { avisar } from './avisos.js';
import { minutosDeTurno, cuadreDeTurno, abiertoOtroDia, rangoConAnio } from './tel-calculos.js';
import { chip, fila, abrir, horaDe } from './tel-ui.js';
import { estadoDeRed } from './tel-datos.js';

/** Colores de las formas de pago (los del tablero de computadora, validados para daltonismo). */
export const COLOR_METODO = Object.freeze({ efectivo: '#2a78d6', debito: '#eb6834', credito: '#1baf7a', otro: '#eda100' });

// ------------------------------------------------------------- plurales

export const ticketsS = (n) => (n === 1 ? t('1 ticket') : t('{n} tickets', { n }));
export const turnosS = (n) => (n === 1 ? t('1 turno') : t('{n} turnos', { n }));
export const articulosS = (n) => (n === 1 ? t('1 artículo') : t('{n} artículos', { n }));
export const devolucionesS = (n) => (n === 1 ? t('1 devolución') : t('{n} devoluciones', { n }));

// ------------------------------------------------------------- tickets

/** estado de una transacción → [texto, chip]. */
export const ESTADO_TX = Object.freeze({
  completada: [t('Completada'), 'abierto'],
  devuelta: [t('Devuelta'), 'neutro'],
  devolucion: [t('Devolución'), 'aviso'],
  anulada: [t('Anulada'), 'alerta'],
});

/** Texto de una marca de auditoría (js/tel-calculos.js, marcasDeVenta). */
export function textoDeMarca(marca) {
  switch (marca.clave) {
    case 'descuento': return t('Descuento');
    case 'precio': return t('Cambio de precio');
    case 'anuladas': return marca.n === 1 ? t('{n} anulado', { n: marca.n }) : t('{n} anulados', { n: marca.n });
    case 'autorizada': return t('Autorizada');
    case 'libre': return t('Venta libre');
    default: return t('Sin recibo');
  }
}

/** Chips de una transacción: su estado (salvo «completada», que es lo normal) y sus marcas. */
export function chipsDeTransaccion(tx, { conCompletada = false } = {}) {
  const chips = [];
  if (tx.estado !== 'completada' || conCompletada) chips.push(chip(...ESTADO_TX[tx.estado]));
  for (const marca of tx.marcas) chips.push(chip(textoDeMarca(marca), marca.clave === 'autorizada' ? 'info' : 'neutro'));
  return chips;
}

/**
 * Fila de un ticket, una devolución o un ticket cancelado (fila de
 * js/tel-calculos.js, transacciones()). Al tocarla abre su pantalla.
 */
export function filaDeTransaccion(tx) {
  const anulada = tx.estado === 'anulada';
  const devolucion = tx.estado === 'devolucion';
  return fila({
    icono: anulada ? 'anular' : devolucion ? 'devolver' : 'ventas',
    tono: anulada ? 'alerta' : devolucion ? 'aviso' : '',
    titulo: anulada ? t('Ticket cancelado') : h('span', { class: 'mono', text: tx.folio }),
    // La caja ya va en el recibo (AAMMDD-caja-número): aquí, la hora y quién atendió.
    sub: [horaDe(tx.fecha), tx.cajeroNombre, anulada ? tx.cajaNombre : null].filter(Boolean).join(' · '),
    libre: true,
    flecha: false,
    chips: chipsDeTransaccion(tx),
    valor: dinero(tx.total),
    valorClase: anulada ? 'tachado' : tx.total < 0 ? 'menos' : '',
    nota: anulada ? articulosS(tx.articulos) : (tx.pagos.map(nombreMetodo).join(' + ') || null),
    alTocar: () => (anulada
      ? abrir('cancelacion', { movimiento: tx.movimiento, cajaNombre: tx.cajaNombre })
      : abrir('ticket', { venta: tx.venta })),
    datos: { tx: tx.id, estado: tx.estado },
  });
}

// ------------------------------------------------------------- turnos

const TONO_CUADRE = Object.freeze({ abierto: 'ok', 'sin-conteo': '', cuadra: 'ok', faltante: 'alerta', sobrante: 'aviso' });

/** Chips del estado de un turno; el faltante y el sobrante llevan su importe. */
export function chipsDeTurno(tu, { conImporte = true } = {}) {
  const chips = [];
  const cuadre = cuadreDeTurno(tu);
  const importe = conImporte && tu.diferenciaCentavos ? ` ${dinero(Math.abs(tu.diferenciaCentavos))}` : '';
  if (cuadre === 'abierto') chips.push(chip(t('Abierto'), 'abierto'));
  else if (cuadre === 'sin-conteo') chips.push(chip(t('Sin conteo'), 'neutro'));
  else if (cuadre === 'cuadra') chips.push(chip(t('Cuadra'), 'abierto'));
  else if (cuadre === 'faltante') chips.push(chip(`${t('Faltante')}${importe}`, 'alerta'));
  else chips.push(chip(`${t('Sobrante')}${importe}`, 'aviso'));
  if (tu.cierreForzado) chips.push(chip(t('Cerrado por admin'), 'neutro'));
  return chips;
}

/**
 * Fila de un turno. `vendido`: lo vendido hoy por un turno abierto (que todavía
 * no tiene resumen); sale de las ventas de hoy, así que en un turno que se abrió
 * otro día y sigue abierto es solo lo de hoy, y así se rotula.
 * `conDia`: antepone el día a las horas (siempre va si el turno no se abrió hoy).
 */
export function filaDeTurno(tu, { vendido = null, conDia = false } = {}) {
  const abierto = tu.estado === 'abierto';
  const cuadre = cuadreDeTurno(tu);
  const deOtroDia = abiertoOtroDia(tu);
  const total = abierto ? vendido : (tu.resumen?.totalCentavos ?? null);
  const horas = abierto
    ? t('Desde las {hora}', { hora: horaDe(tu.abiertoEn) })
    : `${horaDe(tu.abiertoEn)} – ${horaDe(tu.cerradoEn)}`;
  return fila({
    icono: cuadre === 'faltante' ? 'alerta' : cuadre === 'cuadra' ? 'ok' : 'turnos',
    tono: TONO_CUADRE[cuadre],
    titulo: `${tu.cajeroNombre} · ${tu.cajaNombre}`,
    sub: `${conDia || deOtroDia ? `${fechaCorta(tu.abiertoEn)} · ` : ''}${horas} · ${formatearDuracion(minutosDeTurno(tu))}`,
    libre: true,
    flecha: false,
    chips: chipsDeTurno(tu),
    valor: total === null ? null : dinero(total),
    nota: total === null ? null : (abierto ? (deOtroDia ? t('hoy') : tc('turno', 'hasta ahora')) : (tu.resumen ? ticketsS(tu.resumen.ventas + tu.resumen.devoluciones) : null)),
    alTocar: () => abrir('turno', { id: tu.id }),
    datos: { turno: tu.id, cuadre },
  });
}

// ------------------------------------------------------------- avisos de contexto

/** Pinta el indicador de la cabecera («En vivo», «Sin conexión»…) según cómo va la conexión con el servidor. */
export function pintarIndicadorVivo(vivo) {
  const estado = estadoDeRed();
  vivo.className = `vivo${estado === 'vivo' ? '' : ' vivo--sin-red'}`;
  vivo.dataset.estado = estado;
  vivo.textContent = { vivo: t('En vivo'), 'sin-red': t('Sin conexión'), error: t('Sin actualizar') }[estado] ?? t('Conectando…');
}

/**
 * Lo que hay que saber antes de fiarse de los números de una pantalla:
 * - `deCache`: lo que se ve salió de lo guardado en el teléfono (sin conexión) y puede no estar completo.
 * - el teléfono está en otra zona horaria que la tienda: «hoy» y las horas son las del teléfono.
 * Devuelve los párrafos que tocan (ninguno si todo está en orden).
 */
export function avisosDeContexto({ deCache = false } = {}) {
  const notas = [];
  if (deCache) {
    notas.push(h('p', { class: 'nota nota--aviso', role: 'status', dataset: { zona: 'sin-conexion' },
      text: t('Sin conexión: se muestra lo guardado en este teléfono. Puede faltar lo más reciente; se pone al día solo cuando vuelva el internet.') }));
  }
  const zona = zonaDistinta();
  if (zona) {
    notas.push(h('p', { class: 'nota nota--aviso', role: 'status', dataset: { zona: 'zona-horaria' },
      text: t('Este teléfono está en otra zona horaria ({zona}). «Hoy», los días y las horas que ves siguen la hora del teléfono, no la de la tienda (Ontario): los totales por día pueden no coincidir con los de la computadora de la tienda.', { zona: zona.zona ?? t('desconocida') }) }));
  }
  return notas;
}

/** El día de un rango, con su año si el rango no cae entero en el año en curso. */
export const diaDeRango = (dia, desde, hasta, hoy) => `${fechaCorta(dia)}${rangoConAnio(desde, hasta, hoy) ? ` ${dia.slice(0, 4)}` : ''}`;

/** «1 dic – 23 dic» (con los años si hace falta: ver diaDeRango). */
export const textoDeRango = (desde, hasta, hoy) => `${diaDeRango(desde, desde, hasta, hoy)} – ${diaDeRango(hasta, desde, hasta, hoy)}`;

// ------------------------------------------------------------- guardados que quedaron en cola

let sinEnviar = 0;

/** ¿Hay guardados hechos sin señal que el servidor todavía no ha confirmado? (se avisa al cerrar la sesión) */
export const haySinEnviar = () => sinEnviar > 0;

/**
 * Un guardado que quedó en cola (sin señal) sigue su camino solo. Aquí se lleva
 * la cuenta de los que faltan y, si el servidor acaba rechazando alguno, se dice
 * con un aviso que no se quita solo: nadie estará mirando esa pantalla ya.
 * `textoRechazo(error)` da el texto de ese aviso; `alResolver(error|null)` es opcional.
 */
export function vigilarEnvio(promesa, textoRechazo, alResolver = null) {
  sinEnviar += 1;
  promesa.then(() => {
    sinEnviar -= 1;
    alResolver?.(null);
  }, (error) => {
    sinEnviar -= 1;
    avisar(textoRechazo(error), 'error', 0);
    alResolver?.(error);
  });
}
