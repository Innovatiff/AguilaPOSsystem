/**
 * El teclado de la caja y de la pantalla del cliente.
 *
 * 1. Teclas que el navegador se queda. En Chrome y Edge, F12 abre las herramientas
 *    de desarrollo en otra ventana; F1, la ayuda; F3, «Buscar»; F6 y F10 llevan el
 *    teclado a la barra de direcciones y al menú; F7 pregunta por la navegación con
 *    cursor. Con cualquiera de ellas la caja se queda sin teclado: lo que se escanea
 *    después cae en otra ventana (el aviso «La caja no tiene el teclado»), y F12
 *    está junto a F10, que es Cobrar. Si la página cancela la tecla, el navegador no
 *    hace nada con ella (comprobado con teclas de verdad en Chromium: sin esto, tras
 *    F12 lo tecleado ya no llega a la página). No se tocan F5 (recargar), F11
 *    (pantalla completa) ni nada que lleve Ctrl, Alt o la tecla de Windows:
 *    Ctrl+Mayús+I sigue abriendo las herramientas a quien las busca a propósito.
 *    El menú del botón derecho (en una pantalla táctil sale al dejar el dedo
 *    puesto, con «Inspeccionar», «Atrás», «Volver a cargar»…) tampoco se abre.
 *
 * 2. Teclado numérico con Bloq Num apagado. Sus teclas llegan como Fin, flechas,
 *    Re Pág, Supr…: los números no escribían, 2 y 8 movían la selección del ticket
 *    y el punto (Supr) anulaba una línea. `code` dice qué tecla física es aunque
 *    `key` diga otra cosa: aquí se traduce a su número.
 */

const NUMERICO = new Map([
  ['Numpad0', '0'], ['Numpad1', '1'], ['Numpad2', '2'], ['Numpad3', '3'], ['Numpad4', '4'],
  ['Numpad5', '5'], ['Numpad6', '6'], ['Numpad7', '7'], ['Numpad8', '8'], ['Numpad9', '9'],
  ['NumpadDecimal', '.'],
]);

/**
 * ¿Es una tecla de función que el navegador usaría para algo suyo? Todas menos F5 y
 * F11, sin Ctrl, Alt ni la tecla de Windows (con Mayús también: Mayús+F10 abre el menú).
 * @param {{ key?: string, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }} evento
 */
export function esTeclaDelNavegador(evento) {
  if (!evento || evento.ctrlKey || evento.altKey || evento.metaKey) return false;
  const m = /^F(\d{1,2})$/.exec(typeof evento.key === 'string' ? evento.key : '');
  if (!m) return false;
  const n = Number(m[1]);
  return n >= 1 && n !== 5 && n !== 11;
}

/**
 * El carácter de una tecla del teclado numérico que llegó sin él (Bloq Num apagado:
 * «End» en vez de «1», «Delete» en vez del punto). null si no es del teclado
 * numérico, si ya trae su carácter o si lleva Ctrl, Alt o la tecla de Windows.
 * @param {{ key?: string, code?: string, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }} evento
 * @returns {string|null}
 */
export function caracterDeNumerico(evento) {
  if (!evento || evento.ctrlKey || evento.altKey || evento.metaKey) return null;
  const caracter = typeof evento.code === 'string' ? NUMERICO.get(evento.code) : undefined;
  if (caracter === undefined) return null;
  if (evento.code === 'NumpadDecimal') return evento.key === '.' || evento.key === ',' ? null : '.';
  return evento.key === caracter ? null : caracter;
}

/**
 * Pone las protecciones en una ventana. `entregar({ key, shiftKey })` recibe la tecla
 * del teclado numérico ya traducida, para procesarla como si se hubiera tecleado así
 * (sin `entregar` esas teclas se dejan como llegan). `sinMenu` quita el menú del botón
 * derecho: siempre (true), nunca (false) o cuando la función que se pase diga que sí
 * (al configurar la computadora hace falta para pegar el código).
 * @param {Window} ventana
 * @param {{ entregar?: ((tecla: { key: string, shiftKey: boolean }) => void)|null, sinMenu?: boolean|(() => boolean) }} [opciones]
 */
export function protegerTeclado(ventana, { entregar = null, sinMenu = true } = {}) {
  ventana.addEventListener('keydown', (e) => {
    if (esTeclaDelNavegador(e)) {
      e.preventDefault(); // la página la sigue recibiendo: solo se le quita al navegador
      return;
    }
    if (!entregar) return;
    const caracter = caracterDeNumerico(e);
    if (caracter === null) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    entregar({ key: caracter, shiftKey: false });
  }, true);
  if (sinMenu) {
    ventana.addEventListener('contextmenu', (e) => {
      if (sinMenu === true || sinMenu()) e.preventDefault();
    });
  }
}
