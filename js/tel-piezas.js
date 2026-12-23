/**
 * App de teléfono (/telefono/) · piezas de la tienda que usan varias pantallas:
 * la fila de un ticket, la fila de un turno, sus chips y los colores de las
 * formas de pago. Los textos son los mismos del back office de computadora.
 */
import { h } from './dom.js';
import { t, tc } from './idioma.js';
import { dinero, formatearDuracion, fechaCorta } from './bo.js';
import { nombreMetodo } from './ticket.js';
import { minutosDeTurno, cuadreDeTurno } from './tel-calculos.js';
import { chip, fila, abrir, horaDe } from './tel-ui.js';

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
 * Fila de un turno. `vendido`: lo vendido hasta ahora (turnos abiertos, que
 * todavía no tienen resumen). `conDia`: antepone el día a las horas.
 */
export function filaDeTurno(tu, { vendido = null, conDia = false } = {}) {
  const abierto = tu.estado === 'abierto';
  const cuadre = cuadreDeTurno(tu);
  const total = abierto ? vendido : (tu.resumen?.totalCentavos ?? null);
  const horas = abierto
    ? t('Desde las {hora}', { hora: horaDe(tu.abiertoEn) })
    : `${horaDe(tu.abiertoEn)} – ${horaDe(tu.cerradoEn)}`;
  return fila({
    icono: cuadre === 'faltante' ? 'alerta' : cuadre === 'cuadra' ? 'ok' : 'turnos',
    tono: TONO_CUADRE[cuadre],
    titulo: `${tu.cajeroNombre} · ${tu.cajaNombre}`,
    sub: `${conDia ? `${fechaCorta(tu.abiertoEn)} · ` : ''}${horas} · ${formatearDuracion(minutosDeTurno(tu))}`,
    libre: true,
    flecha: false,
    chips: chipsDeTurno(tu),
    valor: total === null ? null : dinero(total),
    nota: total === null ? null : (abierto ? tc('turno', 'hasta ahora') : (tu.resumen ? ticketsS(tu.resumen.ventas + tu.resumen.devoluciones) : null)),
    alTocar: () => abrir('turno', { id: tu.id }),
    datos: { turno: tu.id, cuadre },
  });
}
