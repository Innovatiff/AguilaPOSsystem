/**
 * Pantalla del cliente: la segunda pantalla de la caja, de cara al cliente.
 *
 * La caja (js/caja.js) le manda lo que tiene que mostrar por un
 * BroadcastChannel: misma computadora, mismo navegador, sin red ni Firestore
 * (es instantáneo, funciona sin conexión y nadie de fuera le puede escribir).
 * La pantalla (caja/cliente.html, js/cliente.js) no inicia sesión ni guarda
 * nada del ticket: solo pinta el último estado que recibió.
 *
 * Este módulo es puro (sin DOM ni Firebase): arma ese estado, ya con los
 * textos y montos formateados, a partir del ticket de la caja. Lo prueban las
 * pruebas unitarias. Los textos van en el idioma de la caja y el estado dice
 * cuál es (`idioma`): la pantalla se pone en ese idioma.
 *
 * Mensajes del canal:
 *   caja → pantalla: { tipo: 'estado', estado }   cada vez que algo cambia
 *                    { tipo: 'latido' }           cada LATIDO_MS: la caja sigue abierta
 *                    { tipo: 'adios' }            la caja se cerró o recargó
 *                    { tipo: 'quien' }            la caja recién abierta pregunta si ya hay pantalla
 *   pantalla → caja: { tipo: 'hola' }             recién abierta: pide el estado actual
 *                    { tipo: 'aqui' }             respuesta a «quien»: ya hay una (no se abre otra)
 *                    { tipo: 'tecla', key, shiftKey }  una tecla que llegó a la pantalla:
 *                                                 la caja la procesa como suya (teclaParaCaja)
 *                    { tipo: 'pantalla-cerrada' } la ventana de la pantalla se cerró o recarga
 *
 * Entre las dos ventanas (la caja abre la pantalla: es su window.opener):
 *   pantalla → caja: { tipo: 'pantalla-cliente', completa }  si está a pantalla completa
 *   caja → pantalla: { tipo: 'pantalla-completa' }  con postMessage(…, { delegate: 'fullscreen' })
 *                    en la siguiente tecla o toque de quien cobra: le presta ese gesto para
 *                    ponerse a pantalla completa sola (el navegador no deja hacerlo sin gesto).
 */
import { formatearMonto, formatearPorcentaje, redondearEfectivo, nombreMetodo, textoPesoDeLinea, porUnidadDePeso, pesoDeLinea } from './ticket.js';
import { t, idioma, traducirTexto } from './idioma.js';
import { nombreDeLinea } from './config-pos.js';
import { caracterDeNumerico } from './teclado-caja.js';

export const CANAL_CLIENTE = 'aguila-pantalla-cliente';
export const LATIDO_MS = 4000;
/** Sin noticias de la caja en este tiempo, la pantalla deja el ticket y da la bienvenida. */
export const SILENCIO_MS = 15000;
/** Tras cobrar, el «gracias» y el cambio se quedan este tiempo y vuelve la bienvenida. */
export const GRACIAS_MS = 25000;
/** Cuántas líneas se mandan (las últimas): en la pantalla no caben más. */
export const MAXIMO_LINEAS = 60;

// Tableta (por internet, js/pantalla-remota.js)
/** La caja agrupa los cambios: como mucho una escritura en Firestore cada tanto. */
export const RETRASO_TABLETA_MS = 350;
/** Mientras no tiene tableta, cada cuánto la caja mira si le emparejaron una (una lectura). */
export const REVISAR_TABLETA_MS = 60 * 1000;
/** En la tableta, un ticket sin cambios en tanto tiempo es de una caja que se quedó así: bienvenida. */
export const ANTIGUEDAD_MAXIMA_MS = 20 * 60 * 1000;

export const FASES = Object.freeze(['cerrada', 'libre', 'venta', 'cobro', 'cobrado']);

// Segunda pantalla de la caja: abrirla sola al abrir la caja
/** Nombre de la ventana de la caja: la pantalla del cliente lo usa para devolverle el teclado. */
export const VENTANA_CAJA = 'aguila-caja';
/** Nombre de la ventana de la pantalla del cliente (la abre la caja). */
export const VENTANA_CLIENTE = 'aguila-pantalla-cliente';
/** Ajuste de este equipo: 'no' si la caja no debe abrir sola la pantalla del cliente. */
export const CLAVE_ABRIR_SOLA = 'aguila.caja.clienteSola';
/** Cuánto espera la caja, al abrirse, a que conteste una pantalla del cliente ya abierta. */
export const ESPERA_PRESENCIA_MS = 1500;
/** Intentos de ponerla a pantalla completa con el gesto de la caja que no salieron (luego, no más). */
export const INTENTOS_COMPLETA = 3;
/** Mientras no está a pantalla completa, cada cuánto la pantalla le recuerda a la caja que existe. */
export const RECORDAR_CAJA_MS = 5000;

/** Por omisión la caja la abre sola (si hay dos pantallas); solo un 'no' guardado lo apaga. */
export const abrirSolaActivada = (guardado) => guardado !== 'no';

/**
 * La pantalla del cliente entre las de la computadora (window.getScreenDetails()):
 * cualquiera que no sea la de la caja; si hay varias, la que no es la
 * principal y, entre esas, la más chica (la del cliente suele ser de 7"–15").
 */
export function elegirPantallaCliente(pantallas, actual) {
  const misma = (a, b) => a === b
    || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);
  const otras = [...(pantallas ?? [])].filter((p) => p && !misma(p, actual));
  if (otras.length === 0) return null;
  const area = (p) => (Number(p.width) || 0) * (Number(p.height) || 0);
  return otras.sort((a, b) => Number(!!a.isPrimary) - Number(!!b.isPrimary) || area(a) - area(b))[0];
}

/** Rasgos de window.open: la ventana cubre el área útil de esa pantalla (sin pantalla: una ventana normal). */
export function rasgosVentanaCliente(pantalla) {
  if (!pantalla) return 'popup=yes,width=1024,height=640';
  const n = (x) => Math.round(Number(x) || 0);
  const ancho = Math.max(320, n(pantalla.availWidth ?? pantalla.width));
  const alto = Math.max(240, n(pantalla.availHeight ?? pantalla.height));
  return `popup=yes,left=${n(pantalla.availLeft ?? pantalla.left)},top=${n(pantalla.availTop ?? pantalla.top)},width=${ancho},height=${alto}`;
}

/**
 * ¿El centro de la ventana ({ screenX, screenY, outerWidth, outerHeight })
 * queda fuera de esa pantalla ({ availLeft, availTop, availWidth, availHeight },
 * como window.screen)? La pantalla del cliente solo se pone a pantalla completa
 * si está en otra pantalla que la caja: en la misma, la taparía.
 */
export function centroFueraDe(ventana, pantalla) {
  const n = (x) => Number(x) || 0;
  const x = n(ventana?.screenX) + n(ventana?.outerWidth) / 2;
  const y = n(ventana?.screenY) + n(ventana?.outerHeight) / 2;
  const izquierda = n(pantalla?.availLeft);
  const arriba = n(pantalla?.availTop);
  return x < izquierda || x >= izquierda + n(pantalla?.availWidth) || y < arriba || y >= arriba + n(pantalla?.availHeight);
}

const TECLAS_DE_CAJA = new Set(['Enter', 'Backspace', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10']);

/**
 * Una tecla que llegó a la pantalla del cliente cuando tenía el teclado (el
 * escáner escribe en la ventana activa): las que usa la caja se le pasan para
 * que nada se pierda. Los atajos con Ctrl, Alt o Windows son del sistema y del
 * navegador: no se pasan. Devuelve { key, shiftKey } o null.
 */
export function teclaParaCaja(evento) {
  if (!evento || evento.isComposing || evento.ctrlKey || evento.altKey || evento.metaKey) return null;
  const numerico = caracterDeNumerico(evento); // teclado numérico con Bloq Num apagado: su número
  if (numerico !== null) return { key: numerico, shiftKey: false };
  const tecla = evento.key;
  if (typeof tecla !== 'string' || tecla === '') return null;
  if ([...tecla].length === 1 || TECLAS_DE_CAJA.has(tecla)) return { key: tecla, shiftKey: !!evento.shiftKey };
  return null;
}

const dinero = formatearMonto;

/** "María José López" → "María": el cliente ve solo el primer nombre. */
export function primerNombre(nombre) {
  const primero = String(nombre ?? '').trim().split(/\s+/)[0] ?? '';
  return primero.includes('@') ? '' : primero.slice(0, 30);
}

function describirDescuento(d) {
  if (!d) return null;
  return d.tipo === 'porcentaje' ? formatearPorcentaje(d.puntosBase) : dinero(d.centavos);
}

/** Una línea del ticket (ya calculada por calcularTicket) como la ve el cliente (venta libre: su departamento en el idioma de la caja). */
export function lineaCliente(l, departamentos = []) {
  const peso = l.unidad === 'peso';
  return {
    id: l.id,
    nombre: [nombreDeLinea(l, departamentos), l.presentacion].filter((x) => typeof x === 'string' && x.trim() !== '').join(' '),
    detalle: peso
      ? `${textoPesoDeLinea(l)} × ${dinero(l.precioUnitarioCentavos)}${porUnidadDePeso(l)}`
      : `${l.cantidad} × ${dinero(l.precioUnitarioCentavos)}`,
    importe: dinero(l.importeCentavos),
    antes: l.descuentoCentavos > 0 ? dinero(l.importeBrutoCentavos) : null,
    descuento: l.descuentoCentavos > 0 ? t('Descuento {descuento}', { descuento: describirDescuento(l.descuento) ?? '' }).trim() : null,
    negativa: (l.cantidad ?? 0) < 0 || (peso && (pesoDeLinea(l) ?? 0) < 0),
  };
}

/** Totales del ticket para el cliente (y el total en efectivo si el redondeo a 5 ¢ lo cambia). */
function totales(calculo, config, ticket) {
  const efectivo = redondearEfectivo(calculo.totalCentavos);
  return {
    articulos: Math.abs(calculo.articulos),
    subtotal: dinero(calculo.subtotalCentavos),
    descuento: calculo.descuentoTicketCentavos > 0
      ? `${dinero(-calculo.descuentoTicketCentavos)}${ticket?.descuentoTicket?.tipo === 'porcentaje' ? ` (${formatearPorcentaje(ticket.descuentoTicket.puntosBase)})` : ''}`
      : null,
    ahorro: calculo.descuentoLineasCentavos + calculo.descuentoTicketCentavos > 0
      ? dinero(calculo.descuentoLineasCentavos + calculo.descuentoTicketCentavos)
      : null,
    impuestoNombre: `${config.impuestoNombre} ${formatearPorcentaje(config.tasaImpuestoBP)}`,
    impuesto: dinero(calculo.impuestoCentavos),
    total: dinero(calculo.totalCentavos),
    totalEfectivo: efectivo !== calculo.totalCentavos ? dinero(efectivo) : null,
  };
}

/**
 * Estado que se manda a la pantalla del cliente.
 * @param {object} datos
 * @param {'cerrada'|'libre'|'venta'|'cobro'|'cobrado'} datos.fase
 *   cerrada: la caja no está vendiendo (sin turno abierto) · libre: lista, sin
 *   ticket · venta: ticket en curso · cobro: el diálogo de cobro está abierto ·
 *   cobrado: venta (o devolución) recién registrada.
 * @param {string} [datos.tienda] nombre de la tienda · [datos.caja] nombre de la caja
 * @param {string} [datos.atiende] nombre de quien atiende (se manda solo el primero)
 * @param {object} datos.config configuración del POS (impuesto y mensaje del recibo)
 * @param {object} [datos.ticket] ticket de la caja · [datos.calculo] calcularTicket(ticket)
 * @param {string} [datos.ultima] id de la última línea agregada o cambiada
 * @param {object} [datos.cobro] { totalCentavos, pagos, metodo, pendienteCentavos, pendienteEfectivoCentavos }
 * @param {object} [datos.venta] la venta registrada (fase cobrado)
 */
export function estadoCliente({ fase, tienda = '', caja = '', atiende = null, config, ticket = null, calculo = null, ultima = null, cobro = null, venta = null }) {
  if (!FASES.includes(fase)) throw new Error(`Fase desconocida: ${fase}`);
  const base = {
    v: 1,
    fase,
    idioma: idioma(),
    tienda: String(tienda ?? '').slice(0, 80),
    caja: String(caja ?? '').slice(0, 40),
    atiende: fase === 'cerrada' ? '' : primerNombre(atiende),
    // El mensaje del recibo va como lo escribió la tienda; el de fábrica, traducido.
    mensaje: traducirTexto(String(config?.reciboPie ?? '').split('\n')[0].trim().slice(0, 120)) || t('¡Gracias por su compra!'),
  };
  if (fase === 'cerrada' || fase === 'libre') return base;

  if (fase === 'cobrado') {
    if (!venta) throw new Error('Falta la venta registrada');
    const devolucion = venta.tipo === 'devolucion';
    return {
      ...base,
      devolucion,
      folio: venta.folio,
      articulos: Math.abs(venta.articulos),
      total: dinero(Math.abs(venta.totalCentavos + (venta.redondeoCentavos ?? 0))),
      pagos: (venta.pagos ?? []).map((p) => ({
        metodo: nombreMetodo(p.metodo),
        importe: dinero(Math.abs(p.recibidoCentavos ?? p.importeCentavos)),
      })),
      cambio: venta.cambioCentavos > 0 ? dinero(venta.cambioCentavos) : null,
      ahorro: (venta.descuentoLineasCentavos ?? 0) + (venta.descuentoTicketCentavos ?? 0) > 0
        ? dinero(venta.descuentoLineasCentavos + venta.descuentoTicketCentavos)
        : null,
    };
  }

  if (!ticket || !calculo) throw new Error('Falta el ticket');
  const devolucion = ticket.modo === 'devolucion';
  const lineas = calculo.lineas.slice(-MAXIMO_LINEAS).map((l) => lineaCliente(l, config?.departamentos));
  const destacada = calculo.lineas.find((l) => l.id === ultima) ?? calculo.lineas.at(-1) ?? null;
  const estado = {
    ...base,
    devolucion,
    lineas,
    ocultas: Math.max(0, calculo.lineas.length - MAXIMO_LINEAS),
    ultima: destacada ? lineaCliente(destacada, config?.departamentos) : null,
    ...totales(calculo, config, ticket),
  };
  if (fase === 'cobro' && cobro) {
    const efectivo = cobro.metodo === 'efectivo';
    const pagado = (cobro.pagos ?? []).reduce((suma, p) => suma + Math.abs(p.importeCentavos), 0);
    estado.cobro = {
      metodo: cobro.metodo ? nombreMetodo(cobro.metodo) : null, // null: la cajera aún no elige la forma de pago
      tarjeta: cobro.metodo === 'debito' || cobro.metodo === 'credito',
      pagado: dinero(pagado),
      falta: dinero(Math.abs(efectivo ? cobro.pendienteEfectivoCentavos : cobro.pendienteCentavos)),
      pagos: (cobro.pagos ?? []).map((p) => ({
        metodo: nombreMetodo(p.metodo),
        importe: dinero(Math.abs(p.recibidoCentavos ?? p.importeCentavos)),
      })),
    };
  } else if (fase === 'cobro') {
    estado.fase = 'venta';
  }
  return estado;
}

/** ¿El mensaje que llega por el canal tiene forma de estado? (la pantalla descarta lo demás) */
export function esEstadoValido(estado) {
  return !!estado && typeof estado === 'object' && estado.v === 1 && FASES.includes(estado.fase)
    && (estado.fase === 'cerrada' || estado.fase === 'libre' || estado.fase === 'cobrado' || Array.isArray(estado.lineas));
}
