/**
 * App de teléfono (/telefono/) · piezas de interfaz.
 *
 * - Iconos de trazo (SVG en línea, sin librerías).
 * - Navegación con aspecto de app: pestañas, pantallas que entran desde la
 *   derecha y hojas que suben desde abajo. Cada pantalla u hoja abierta es una
 *   entrada del historial: el gesto o el botón «atrás» del teléfono la cierra,
 *   y desde otra pestaña vuelve a «Hoy» antes de salir de la app.
 * - Componentes: filas, tarjetas, indicadores, formularios y la gráfica táctil.
 * Los datos nunca pasan por innerHTML (js/dom.js).
 */
import { h, s } from './dom.js';
import { t, hora12 } from './idioma.js';
import { dinero } from './bo.js';
import { milisDe } from './turnos.js';
import { escalaBonita, dolaresEje } from './grafica.js';

// ------------------------------------------------------------- iconos

const ICONOS = Object.freeze({
  hoy: ['M3 10.5 12 3l9 7.5', 'M5 9.5V20a1 1 0 0 0 1 1h3.5v-6h5v6H18a1 1 0 0 0 1-1V9.5'],
  ventas: ['M6 2.5h12v19l-3-2-3 2-3-2-3 2z', 'M9 8h6', 'M9 12h6'],
  turnos: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  productos: ['M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z', 'M7.5 7.5h.01'],
  mas: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  atras: ['M15 5l-7 7 7 7'],
  flecha: ['M9 5l7 7-7 7'],
  buscar: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-3.5-3.5'],
  filtro: ['M4 7h10', 'M18 7h2', 'M4 17h2', 'M10 17h10', 'M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  cerrar: ['M6 6l12 12', 'M18 6 6 18'],
  escanear: ['M4 8V5a1 1 0 0 1 1-1h3', 'M16 4h3a1 1 0 0 1 1 1v3', 'M20 16v3a1 1 0 0 1-1 1h-3', 'M8 20H5a1 1 0 0 1-1-1v-3', 'M8 8v8', 'M11 8v8', 'M14 8v8', 'M16.5 8v8'],
  imprimir: ['M7 8V3h10v5', 'M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M7 14h10v7H7z'],
  ok: ['M5 12.5l4.5 4.5L19 7.5'],
  alerta: ['M12 4 2.8 20h18.4z', 'M12 10v4', 'M12 17h.01'],
  efectivo: ['M3 6h18v12H3z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6.5 9.5h.01', 'M17.5 14.5h.01'],
  caja: ['M4 9l1.5-5h13L20 9', 'M4 9v11h16V9', 'M4 9h16', 'M9.5 20v-6h5v6'],
  persona: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0'],
  equipo: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M2.5 20a6.5 6.5 0 0 1 13 0', 'M16 4.2a3.5 3.5 0 0 1 0 6.6', 'M18 14.2a6.5 6.5 0 0 1 3.5 5.8'],
  idioma: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3.6 9h16.8', 'M3.6 15h16.8', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18'],
  salir: ['M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4', 'M16 16l4-4-4-4', 'M20 12H9'],
  instalar: ['M12 4v11', 'M7.5 11 12 15.5 16.5 11', 'M5 20h14'],
  calendario: ['M4 6h16v15H4z', 'M4 10h16', 'M8 3v4', 'M16 3v4'],
  vivo: ['M3 12h4l2.5-7 4 14 2.5-7h5'],
  reporte: ['M5 20V10', 'M12 20V4', 'M19 20v-7'],
  solicitud: ['M4 13l2.5-8h11L20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z', 'M4 13h4.5l1 2.5h5l1-2.5H20'],
  externo: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  linterna: ['M13 2 5 13.5h6L10 22l8-11.5h-6z'],
  editar: ['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4'],
  inventario: ['M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z', 'M3.5 7.5 12 12l8.5-4.5', 'M12 12v9'],
  codigos: ['M4 6v12', 'M7 6v12', 'M10.5 6v12', 'M13 6v12', 'M16.5 6v12', 'M20 6v12'],
  datos: ['M7 4v16', 'M7 4 3.5 7.5', 'M7 4l3.5 3.5', 'M17 20V4', 'M17 20l-3.5-3.5', 'M17 20l3.5-3.5'],
  config: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3.9a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.5 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-.9-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-.9a7.6 7.6 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3.9 2-3.4z'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h.01'],
  devolver: ['M9 14 4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'],
  anular: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M5.7 5.7l12.6 12.6'],
  refrescar: ['M20 5v5h-5', 'M19.4 10A8 8 0 1 0 20 13.5'],
  nuevo: ['M12 5v14', 'M5 12h14'],
});

/** Icono de trazo de 24 px (decorativo: el texto de al lado o el aria-label dicen qué es). */
export function icono(nombre, clase = '') {
  const trazos = ICONOS[nombre] ?? ICONOS.info;
  return s('svg', { viewBox: '0 0 24 24', class: `ico${clase ? ` ${clase}` : ''}`, 'aria-hidden': 'true', focusable: 'false' }, trazos.map((d) => s('path', { d })));
}

// ------------------------------------------------------------- navegación

const nav = {
  cascara: null,
  pila: null,
  pestana: 'hoy',
  inicio: 'hoy',
  alCambiarPestana: () => {},
  alRepetirPestana: () => {},
};
/** Pantallas y hojas abiertas, de abajo arriba: { tipo, elemento, quitar() }. */
const capas = [];
/** Retroceso del historial en curso (history.go es asíncrono): nada se abre hasta que termina. */
let retroceso = null;
/** Al salir de «Hoy» hacia otra pestaña se añadió una entrada al historial (y sigue justo debajo). */
let pestanaEmpujada = false;

const sinMovimiento = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

function actualizarInertes() {
  if (nav.cascara) nav.cascara.inert = capas.length > 0;
  capas.forEach((capa, i) => { capa.elemento.inert = i < capas.length - 1; });
}

function quitarHasta(objetivo) {
  while (capas.length > objetivo) capas.pop().quitar();
  actualizarInertes();
}

function terminarRetroceso() {
  if (!retroceso) return;
  const { resolver, reloj } = retroceso;
  clearTimeout(reloj);
  retroceso = null;
  resolver();
}

/** Vuelve `n` entradas del historial y resuelve cuando el navegador ya lo hizo. */
function retroceder(n = 1) {
  if (retroceso) return retroceso.promesa;
  const objetivo = Math.max(0, capas.length - n);
  let resolver;
  const promesa = new Promise((listo) => { resolver = listo; });
  // Si el navegador no avisa (historial más corto de lo esperado), se cierra igual.
  const reloj = setTimeout(() => {
    quitarHasta(objetivo);
    terminarRetroceso();
  }, 900);
  retroceso = { promesa, resolver, reloj };
  window.history.go(-n);
  return promesa;
}

const cuandoLibre = (fn) => (retroceso ? retroceso.promesa.then(fn) : fn());

function aplicarPestana(nombre) {
  if (nombre === nav.pestana) return;
  nav.pestana = nombre;
  nav.alCambiarPestana(nombre);
}

function alVolver(evento) {
  const objetivo = Math.max(0, Number(evento.state?.capa) || 0);
  if (objetivo > capas.length) {
    // «Adelante» hacia una pantalla que ya no existe: de vuelta a donde sí hay algo.
    window.history.go(capas.length - objetivo);
    return;
  }
  quitarHasta(objetivo);
  if (objetivo === 0) {
    const pestana = evento.state?.pestana ?? nav.inicio;
    pestanaEmpujada = pestana !== nav.inicio;
    aplicarPestana(pestana);
  }
  terminarRetroceso();
}

/**
 * Prepara la navegación dentro de `app`. `cascara` es lo que queda debajo
 * (pestañas y vistas). Devuelve la pestaña con la que se empieza (la del
 * historial si la página se recargó en otra).
 */
export function montarNavegacion(app, cascara, { pestanas, alCambiarPestana, alRepetirPestana }) {
  nav.cascara = cascara;
  nav.pila = h('div', { class: 'pila' });
  app.append(nav.pila);
  nav.alCambiarPestana = alCambiarPestana;
  nav.alRepetirPestana = alRepetirPestana;
  const guardada = window.history.state?.pestana;
  nav.pestana = pestanas.includes(guardada) ? guardada : nav.inicio;
  pestanaEmpujada = false;
  window.history.replaceState({ capa: 0, pestana: nav.pestana }, '');
  window.addEventListener('popstate', alVolver);
  return nav.pestana;
}

/** Deja la navegación como al principio (al cerrar la sesión): sin pantallas ni hojas abiertas. */
export function desmontarNavegacion() {
  window.removeEventListener('popstate', alVolver);
  terminarRetroceso();
  quitarHasta(0);
  nav.pila?.remove();
  nav.pila = null;
  nav.cascara = null;
  nav.pestana = nav.inicio;
  pestanaEmpujada = false;
  window.history.replaceState({ capa: 0, pestana: nav.inicio }, '');
}

export const pestanaActual = () => nav.pestana;

/** Cambia de pestaña (cierra antes lo que haya abierto encima). Tocar la activa la sube al principio. */
export function irAPestana(nombre) {
  return cuandoLibre(async () => {
    if (capas.length) await retroceder(capas.length);
    if (nombre === nav.pestana) {
      nav.alRepetirPestana(nombre);
      return;
    }
    if (nombre === nav.inicio) {
      // Solo se retrocede sobre una entrada puesta en esta misma carga de la página.
      if (pestanaEmpujada) {
        pestanaEmpujada = false;
        await retroceder(1);
      }
      if (window.history.state?.pestana !== nombre) window.history.replaceState({ capa: 0, pestana: nombre }, '');
      aplicarPestana(nombre);
      return;
    }
    if (nav.pestana === nav.inicio && !pestanaEmpujada) {
      window.history.pushState({ capa: 0, pestana: nombre }, '');
      pestanaEmpujada = true;
    } else {
      window.history.replaceState({ capa: 0, pestana: nombre }, '');
    }
    aplicarPestana(nombre);
  });
}

function empujar(capa) {
  capas.push(capa);
  window.history.pushState({ capa: capas.length, pestana: nav.pestana }, '');
  actualizarInertes();
}

/** Cierra la capa (y lo que tenga encima). Resuelve cuando ya no está. */
function cerrarCapa(capa) {
  return cuandoLibre(() => {
    const indice = capas.indexOf(capa);
    return indice < 0 ? undefined : retroceder(capas.length - indice);
  });
}

/** Cierra la pantalla u hoja de arriba (lo mismo que el botón «atrás» del teléfono). */
export function atras() {
  return cuandoLibre(() => (capas.length ? retroceder(1) : undefined));
}

/** Cuántas pantallas y hojas hay abiertas (pruebas y decisiones de foco). */
export const capasAbiertas = () => capas.length;

function quitarAnimado(elemento, alQuitarClase) {
  alQuitarClase();
  if (sinMovimiento()) elemento.remove();
  else setTimeout(() => elemento.remove(), 300);
}

function llamarTodas(funciones) {
  for (const fn of funciones.splice(0)) {
    try {
      fn();
    } catch (error) {
      console.error(error);
    }
  }
}

const enDosCuadros = (fn) => (sinMovimiento() ? fn() : requestAnimationFrame(() => requestAnimationFrame(fn)));

/**
 * Lo recién abierto no atiende toques durante medio segundo. Un doble toque (o un segundo toque de
 * impaciencia) sobre el botón que abre una hoja caería en lo que queda justo debajo del dedo, que
 * suele ser el botón de confirmar: «Cerrar este turno» y, encima, «Cerrar el turno». Es lo mismo
 * que hacen los navegadores con sus ventanas de permisos.
 */
export const GUARDA_TOQUES_MS = 500;

function guardarToques(elemento, clase) {
  let recien = true;
  elemento.classList.add(clase);
  // La hoja de estilos ya los deja pasar de largo; aquí se descartan por si no hubiera llegado.
  elemento.addEventListener('click', (evento) => {
    if (!recien) return;
    evento.preventDefault();
    evento.stopPropagation();
  }, true);
  setTimeout(() => {
    recien = false;
    elemento.classList.remove(clase);
  }, GUARDA_TOQUES_MS);
}

/**
 * Abre una pantalla completa que entra desde la derecha.
 * `construir(pantalla)` llena `pantalla.cuerpo` (o devuelve los nodos del cuerpo).
 * pantalla: { elemento, cuerpo, herramientas, fijarTitulo(titulo, sub), fijarAcciones(…nodos),
 *   fijarPie(…nodos), cerrar(), alCerrar(fn), abierta }
 */
export function abrirPantalla({ titulo, subtitulo = '', construir, nombre = '' }) {
  return cuandoLibre(() => {
    const h2 = h('h2', { class: 'barra__titulo', text: titulo });
    const sub = h('p', { class: 'barra__sub', text: subtitulo, hidden: !subtitulo });
    const acciones = h('div', { class: 'barra__acciones' });
    const botonAtras = h('button', { type: 'button', class: 'barra__boton', 'aria-label': t('Atrás') }, icono('atras'));
    const herramientas = h('div', { class: 'herramientas', hidden: true });
    const cuerpo = h('div', { class: 'pantalla__cuerpo' });
    const pie = h('footer', { class: 'pantalla__pie', hidden: true });
    const elemento = h('section', { class: 'pantalla', role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo, dataset: { pantalla: nombre } },
      h('header', { class: 'barra barra--atras' }, botonAtras, h('div', { class: 'barra__titulos' }, h2, sub), acciones),
      herramientas, cuerpo, pie);
    const alCerrar = [];
    const antes = document.activeElement;
    const pantalla = {
      elemento,
      cuerpo,
      herramientas,
      abierta: true,
      fijarTitulo(nuevo, nuevoSub = '') {
        h2.textContent = nuevo;
        elemento.setAttribute('aria-label', nuevo);
        sub.textContent = nuevoSub;
        sub.hidden = !nuevoSub;
      },
      fijarAcciones(...nodos) {
        acciones.replaceChildren(...nodos.flat().filter(Boolean));
      },
      fijarPie(...nodos) {
        const lista = nodos.flat().filter(Boolean);
        pie.replaceChildren(...lista);
        pie.hidden = lista.length === 0;
      },
      alCerrar(fn) {
        alCerrar.push(fn);
      },
      cerrar: () => cerrarCapa(capa),
    };
    const capa = {
      tipo: 'pantalla',
      elemento,
      quitar() {
        pantalla.abierta = false;
        llamarTodas(alCerrar);
        quitarAnimado(elemento, () => elemento.classList.remove('pantalla--abierta'));
        if (antes?.isConnected) antes.focus?.({ preventScroll: true });
      },
    };
    botonAtras.addEventListener('click', () => pantalla.cerrar());
    guardarToques(pie, 'pantalla__pie--recien');
    nav.pila.append(elemento);
    empujar(capa);
    const contenido = construir(pantalla);
    if (contenido) cuerpo.append(...[].concat(contenido).flat().filter(Boolean));
    // Dos cuadros después: así la entrada se anima desde fuera de la pantalla.
    enDosCuadros(() => elemento.classList.add('pantalla--abierta'));
    botonAtras.focus({ preventScroll: true });
    return pantalla;
  });
}

/**
 * Abre una hoja desde abajo. `construir(hoja)` devuelve el contenido.
 * hoja: { elemento, cuerpo, abierta, fijarPie(…nodos), cerrar(valor), alCerrar(fn) }.
 * Resuelve con el valor de cerrar(valor) (undefined si se descartó).
 * Una hoja se puede descartar en cualquier momento (también con «atrás» mientras se guarda algo):
 * quien guarda dice el resultado con un aviso si `hoja.abierta` ya es false.
 */
export function abrirHoja({ titulo, construir, nombre = '' }) {
  return new Promise((resolver) => {
    cuandoLibre(() => {
      let valor;
      const fondo = h('div', { class: 'hoja__fondo' });
      const cuerpo = h('div', { class: 'hoja__cuerpo' });
      const pie = h('footer', { class: 'hoja__pie', hidden: true });
      const cerrar = h('button', { type: 'button', class: 'hoja__cerrar', 'aria-label': t('Cerrar') }, icono('cerrar', 'ico--chico'));
      const elemento = h('section', { class: 'hoja hoja--sin-pie', role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo, dataset: { hoja: nombre } },
        h('div', { class: 'hoja__asa', 'aria-hidden': 'true' }),
        h('header', { class: 'hoja__cabecera' }, h('h2', { class: 'hoja__titulo', text: titulo }), cerrar),
        cuerpo, pie);
      const envoltura = h('div', { class: 'hoja__capa' }, fondo, elemento);
      const alCerrar = [];
      const antes = document.activeElement;
      const hoja = {
        elemento,
        cuerpo,
        /** false en cuanto se cierra (con su botón, con el fondo o con «atrás»). */
        abierta: true,
        fijarPie(...nodos) {
          const lista = nodos.flat().filter(Boolean);
          pie.replaceChildren(...lista);
          pie.hidden = lista.length === 0;
          elemento.classList.toggle('hoja--sin-pie', lista.length === 0);
        },
        alCerrar(fn) {
          alCerrar.push(fn);
        },
        cerrar(resultado) {
          valor = resultado;
          return cerrarCapa(capa);
        },
      };
      const capa = {
        tipo: 'hoja',
        elemento: envoltura,
        quitar() {
          hoja.abierta = false;
          llamarTodas(alCerrar);
          quitarAnimado(envoltura, () => {
            fondo.classList.remove('hoja__fondo--abierto');
            elemento.classList.remove('hoja--abierta');
          });
          if (antes?.isConnected) antes.focus?.({ preventScroll: true });
          resolver(valor);
        },
      };
      fondo.addEventListener('click', () => hoja.cerrar());
      cerrar.addEventListener('click', () => hoja.cerrar());
      guardarToques(envoltura, 'hoja__capa--recien');
      nav.pila.append(envoltura);
      empujar(capa);
      const contenido = construir(hoja);
      if (contenido) cuerpo.append(...[].concat(contenido).flat().filter(Boolean));
      enDosCuadros(() => {
        fondo.classList.add('hoja__fondo--abierto');
        elemento.classList.add('hoja--abierta');
      });
      // El foco va al campo marcado si lo hay (sube el teclado); si no, al botón de cerrar.
      const primero = cuerpo.querySelector('[data-foco]');
      if (primero) setTimeout(() => primero.focus({ preventScroll: true }), sinMovimiento() ? 0 : 320);
      else cerrar.focus({ preventScroll: true });
    });
  });
}

/**
 * Capa a pantalla completa con contenido propio (la cámara del escáner).
 * `construir(capa)` devuelve el elemento; capa: { cerrar(valor), alCerrar(fn) }.
 * Resuelve con el valor de cerrar(valor).
 */
export function abrirCapa({ construir }) {
  return new Promise((resolver) => {
    cuandoLibre(() => {
      let valor;
      const alCerrar = [];
      const control = {
        cerrar(resultado) {
          valor = resultado;
          return cerrarCapa(capa);
        },
        alCerrar(fn) {
          alCerrar.push(fn);
        },
      };
      const elemento = construir(control);
      const capa = {
        tipo: 'capa',
        elemento,
        quitar() {
          llamarTodas(alCerrar);
          elemento.remove();
          resolver(valor);
        },
      };
      nav.pila.append(elemento);
      empujar(capa);
    });
  });
}

/** Pregunta de sí o no en una hoja. Resuelve true solo si se confirma. */
export function confirmar({ titulo, texto, aceptar, cancelar = t('Cancelar'), peligro = false }) {
  return abrirHoja({
    titulo,
    nombre: 'confirmar',
    construir(hoja) {
      hoja.fijarPie(
        boton(cancelar, { clase: 'btn--claro', alTocar: () => hoja.cerrar(false) }),
        boton(aceptar, { clase: peligro ? 'btn--peligro' : '', alTocar: () => hoja.cerrar(true) }),
      );
      return h('p', { class: 'hoja__texto', text: texto });
    },
  }).then((valor) => valor === true);
}

// Las pantallas se abren por nombre: así un módulo abre la de otro sin importarlo (sin ciclos).
const pantallas = new Map();

export function registrarPantalla(nombre, abrir) {
  pantallas.set(nombre, abrir);
}

/** Abre una pantalla registrada: abrir('ticket', { venta }). */
export function abrir(nombre, parametros = {}) {
  const fn = pantallas.get(nombre);
  if (!fn) throw new Error(`Pantalla desconocida: ${nombre}`);
  return fn(parametros);
}

// ------------------------------------------------------------- utilidades de pintado

/** Devuelve una función que ejecuta `fn` una sola vez en el siguiente cuadro, por muchas veces que se llame. */
export function unaVezPorCuadro(fn) {
  let pedido = false;
  return () => {
    if (pedido) return;
    pedido = true;
    requestAnimationFrame(() => {
      pedido = false;
      fn();
    });
  };
}

/**
 * Pinta una lista larga por tandas: `pintarTramo(desde, hasta)` devuelve los
 * nodos de los elementos [desde, hasta) y se llama otra vez cuando el final se
 * acerca a la pantalla. `inicial`: tamaño de la primera tanda (para repintar
 * una lista sin perder lo ya recorrido). Devuelve el contenedor.
 */
export function porTandas(total, pintarTramo, { tanda = 40, inicial = tanda } = {}) {
  // El centinela mide 700 px hacia arriba desde el final: «se ve» antes de llegar al fondo.
  const centinela = h('div', { class: 'tandas__fin', 'aria-hidden': 'true' });
  const contenedor = h('div', { class: 'tandas' }, centinela);
  let pintados = 0;
  let observador = null;
  const mas = () => {
    const hasta = Math.min(total, pintados + (pintados === 0 ? inicial : tanda));
    const nodos = [].concat(pintarTramo(pintados, hasta, contenedor) ?? []).flat().filter(Boolean);
    pintados = hasta;
    centinela.before(...nodos);
    if (pintados >= total) {
      observador?.disconnect();
      centinela.remove();
    } else if (observador) {
      // Volver a observar da un aviso nuevo aunque el centinela siga a la vista.
      observador.unobserve(centinela);
      observador.observe(centinela);
    }
  };
  mas();
  if (pintados < total) {
    if (typeof IntersectionObserver === 'undefined') {
      while (pintados < total) mas();
    } else {
      observador = new IntersectionObserver((entradas) => {
        if (entradas.some((e) => e.isIntersecting)) mas();
      });
      observador.observe(centinela);
    }
  }
  return contenedor;
}

// ------------------------------------------------------------- vistas de pestaña

/**
 * Vista de una pestaña: barra de arriba (título, subtítulo y acciones), barra
 * de herramientas opcional y cuerpo con desplazamiento propio.
 * Devuelve { elemento, cuerpo, herramientas, fijarTitulo(titulo, sub), fijarAcciones(…nodos), arriba() }.
 */
export function crearVista({ nombre, titulo, subtitulo = '', conLogo = false }) {
  const h1 = h('h1', { class: 'barra__titulo', text: titulo });
  const sub = h('p', { class: 'barra__sub', text: subtitulo, hidden: !subtitulo });
  const acciones = h('div', { class: 'barra__acciones' });
  const herramientas = h('div', { class: 'herramientas', hidden: true });
  const cuerpo = h('div', { class: 'vista__cuerpo' });
  const elemento = h('section', { class: 'vista', dataset: { vista: nombre }, 'aria-hidden': 'true', 'aria-label': titulo },
    h('header', { class: 'barra' }, conLogo ? h('span', { class: 'logo logo--chico', 'aria-hidden': 'true' }) : null,
      h('div', { class: 'barra__titulos' }, h1, sub), acciones),
    herramientas, cuerpo);
  return {
    elemento,
    cuerpo,
    herramientas,
    fijarTitulo(nuevo, nuevoSub = '') {
      h1.textContent = nuevo;
      sub.textContent = nuevoSub;
      sub.hidden = !nuevoSub;
    },
    fijarAcciones(...nodos) {
      acciones.replaceChildren(...nodos.flat().filter(Boolean));
    },
    arriba() {
      cuerpo.scrollTo({ top: 0, behavior: sinMovimiento() ? 'auto' : 'smooth' });
    },
  };
}

/** "1:19 p.m." (hora local de 12 horas, sin cero a la izquierda) de un Date, Timestamp o milisegundos; «—» si no hay. */
export function horaDe(valor) {
  const ms = milisDe(valor);
  return ms === null ? '—' : hora12(new Date(ms)).replace(/^0/, '');
}

// ------------------------------------------------------------- componentes

export function boton(texto, { clase = '', alTocar = null, icono: ic = null, tipo = 'button', ...resto } = {}) {
  return h('button', { type: tipo, class: `btn${clase ? ` ${clase}` : ''}`, onclick: alTocar, ...resto }, ic ? icono(ic, 'ico--chico') : null, h('span', { text: texto }));
}

/** Botón redondo de la barra de arriba: icono con nombre accesible. */
export function botonBarra(ic, etiqueta, alTocar, globo = 0) {
  return h('button', { type: 'button', class: 'barra__boton', 'aria-label': etiqueta, title: etiqueta, onclick: alTocar },
    icono(ic), globo > 0 ? h('span', { class: 'barra__globo', text: String(globo) }) : null);
}

/** Chip de estado (punto y texto). tipo: abierto | neutro | alerta | aviso | info. */
export function chip(texto, tipo = 'neutro') {
  return h('span', { class: `chip chip--${tipo}`, text: texto });
}

/**
 * Fila de lista. Con `alTocar` es un botón; con `href`, un enlace; si no, texto.
 * @param {{ icono?: string, tono?: string, titulo: string|Node, sub?: string|Node|null, chips?: Node[], valor?: string|null,
 *   valorClase?: string, nota?: string|null, alTocar?: Function|null, href?: string|null, libre?: boolean, datos?: object }} o
 */
export function fila({ icono: ic = null, tono = '', titulo, sub = null, chips = [], valor = null, valorClase = '', nota = null, alTocar = null, href = null, libre = false, datos = null, externo = false, flecha = true }) {
  const hijos = [
    ic ? h('span', { class: `fila__ico${tono ? ` fila__ico--${tono}` : ''}` }, icono(ic)) : null,
    h('span', { class: 'fila__centro' },
      h('span', { class: `fila__titulo${libre ? ' fila__titulo--libre' : ''}` }, titulo),
      sub ? h('span', { class: `fila__sub${libre ? ' fila__sub--libre' : ''}` }, sub) : null,
      chips.length ? h('span', { class: 'fila__chips' }, chips) : null),
    valor !== null || nota
      ? h('span', { class: 'fila__fin' },
        valor !== null ? h('span', { class: `fila__valor${valorClase ? ` fila__valor--${valorClase}` : ''}`, text: valor }) : null,
        nota ? h('span', { class: 'fila__nota', text: nota }) : null)
      : null,
    (alTocar || href) && flecha ? h('span', { class: 'fila__flecha' }, icono(externo ? 'externo' : 'flecha', 'ico--chico')) : null,
  ];
  if (href) return h('a', { class: 'fila', href, dataset: datos }, hijos);
  if (alTocar) return h('button', { type: 'button', class: 'fila', onclick: alTocar, dataset: datos }, hijos);
  return h('div', { class: 'fila', dataset: datos }, hijos);
}

/** Tarjeta con una lista de filas (cada una en su <li>). */
export function listaDeFilas(filas, { clase = '' } = {}) {
  return h('ul', { class: `tj tj--lista lista${clase ? ` ${clase}` : ''}` }, filas.filter(Boolean).map((f) => h('li', null, f)));
}

/** Sección con título, nota o acción a la derecha, y su contenido. */
export function seccion(titulo, { nota = '', accion = '', alAccion = null, nombre = '' } = {}, ...hijos) {
  return h('section', { class: 'sec', dataset: nombre ? { seccion: nombre } : null },
    h('div', { class: 'sec__cab' },
      h('h3', { class: 'sec__titulo', text: titulo }),
      accion ? h('button', { type: 'button', class: 'sec__accion', text: accion, onclick: alAccion }) : (nota ? h('span', { class: 'sec__nota', text: nota }) : null)),
    hijos);
}

/** Lista de datos en pares: [término, valor, { total }]. Los pares null se omiten. */
export function datos(pares, { nombre = '' } = {}) {
  return h('dl', { class: 'datos', dataset: nombre ? { datos: nombre } : null }, pares.filter(Boolean).map(([termino, valor, extra]) => h('div', { class: `datos__fila${extra?.total ? ' datos__fila--total' : ''}` },
    h('dt', { text: termino }), h('dd', null, valor))));
}

/** Indicador: rótulo, cifra y detalle. tono: '' | 'alerta' | 'aviso'. */
export function kpi(rotulo, valor, detalle = '', { tono = '', ancho = false, nombre = '' } = {}) {
  return h('div', { class: `kpi${tono ? ` kpi--${tono}` : ''}${ancho ? ' kpi--ancho' : ''}`, dataset: nombre ? { kpi: nombre } : null },
    h('span', { class: 'kpi__rotulo', text: rotulo }),
    h('span', { class: 'kpi__valor', text: valor }),
    detalle ? h('span', { class: 'kpi__detalle', text: detalle }) : null);
}

/** Aviso tocable de una línea (con detalle opcional). tono: info | alerta | aviso | ok. */
export function alerta({ tono = 'info', icono: ic = 'info', texto, detalle = '', alTocar = null, nombre = '' }) {
  const hijos = [icono(ic), h('span', { class: 'alerta__texto' }, texto, detalle ? h('small', { text: detalle }) : null), alTocar ? icono('flecha', 'ico--chico') : null];
  return alTocar
    ? h('button', { type: 'button', class: `alerta alerta--${tono}`, onclick: alTocar, dataset: nombre ? { alerta: nombre } : null }, hijos)
    : h('div', { class: `alerta alerta--${tono}`, dataset: nombre ? { alerta: nombre } : null }, hijos);
}

/**
 * Control segmentado: una opción elegida entre pocas. opciones: [[valor, texto], …].
 * Devuelve el elemento con `fijar(valor)` (null = ninguna elegida).
 */
export function segmentado(opciones, valor, alCambiar, { etiqueta = '' } = {}) {
  const botones = opciones.map(([v, texto]) => h('button', {
    type: 'button', class: 'seg__op', 'aria-pressed': String(v === valor), dataset: { valor: v }, text: texto,
    onclick: () => {
      elemento.fijar(v);
      alCambiar(v);
    },
  }));
  const elemento = h('div', { class: 'seg', role: 'group', 'aria-label': etiqueta || null }, botones);
  elemento.fijar = (nuevo) => {
    for (const b of botones) b.setAttribute('aria-pressed', String(b.dataset.valor === nuevo));
  };
  return elemento;
}

/** Píldora de filtro (pulsada o no), con contador opcional. */
export function pildora(texto, { pulsada = false, alTocar = null, n = 0, datos: ds = null } = {}) {
  return h('button', { type: 'button', class: 'pildora', 'aria-pressed': String(pulsada), onclick: alTocar, dataset: ds },
    h('span', { text: texto }), n > 0 ? h('span', { class: 'pildora__n', text: String(n) }) : null);
}

/**
 * Campo de búsqueda con lupa y botón de limpiar.
 * Devuelve { elemento, campo }: `campo` es el <input>.
 */
export function buscador({ etiqueta, alEscribir, alEnter = null, modo = 'search' }) {
  const campo = h('input', {
    type: 'search', class: 'buscador__campo', placeholder: etiqueta, 'aria-label': etiqueta, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    inputmode: modo, enterkeyhint: 'search',
  });
  const limpiar = h('button', { type: 'button', class: 'buscador__limpiar', 'aria-label': t('Borrar la búsqueda'), hidden: true }, icono('cerrar', 'ico--chico'));
  const alCambiar = () => {
    limpiar.hidden = campo.value === '';
    alEscribir(campo.value);
  };
  campo.addEventListener('input', alCambiar);
  campo.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    alEnter?.(campo.value);
    campo.blur();
  });
  limpiar.addEventListener('click', () => {
    campo.value = '';
    alCambiar();
    campo.focus();
  });
  return { elemento: h('div', { class: 'buscador' }, h('span', { class: 'buscador__ico' }, icono('buscar', 'ico--chico')), campo, limpiar), campo };
}

/** Campo de formulario: rótulo arriba, control y ayuda opcional. */
export function campo(rotulo, control, ayuda = '') {
  return h('label', { class: 'campo' }, h('span', { class: 'campo__rotulo', text: rotulo }), control, ayuda ? h('span', { class: 'campo__ayuda', text: ayuda }) : null);
}

export const entrada = (props = {}) => h('input', { class: `entrada${props.precio ? ' entrada--precio' : ''}`, autocomplete: 'off', ...props, precio: null });

/** <select> con opciones [[valor, texto], …]. */
export function selector(opciones, valor = '', props = {}) {
  const control = h('select', { class: 'entrada', ...props }, opciones.map(([v, texto]) => h('option', { value: v, text: texto })));
  control.value = valor;
  return control;
}

/** Opciones excluyentes como filas grandes: opciones [[valor, texto], …]. Devuelve el <fieldset> con `valor()`. */
export function opciones(leyenda, nombre, lista, valor = null) {
  const elemento = h('fieldset', { class: 'opciones' }, h('legend', { text: leyenda }),
    lista.map(([v, texto]) => h('label', { class: 'opcion' }, h('input', { type: 'radio', name: nombre, value: v, checked: v === valor }), h('span', { text: texto }))));
  elemento.valor = () => elemento.querySelector('input:checked')?.value ?? null;
  return elemento;
}

/** Mensaje dentro de una hoja o pantalla. mostrar('error' | 'ok' | 'aviso' | 'info', texto); sin texto se oculta. */
export function mensaje() {
  const elemento = h('p', { class: 'mensaje', role: 'status', hidden: true });
  elemento.mostrar = (tipo, texto) => {
    elemento.textContent = texto ?? '';
    elemento.className = `mensaje mensaje--${tipo || 'info'}`;
    elemento.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    elemento.hidden = !texto;
  };
  return elemento;
}

export function vacio(ic, texto) {
  return h('div', { class: 'vacio' }, icono(ic, 'ico--grande'), h('p', { text: texto, style: 'margin:0' }));
}

export function esqueleto(n = 3) {
  return h('div', { class: 'esqueleto', 'aria-label': t('Cargando…'), role: 'status' }, Array.from({ length: n }, () => h('div', { class: 'esqueleto__linea' })));
}

// ------------------------------------------------------------- gráficas

function trayectoColumna(x, y, ancho, alto, radio = 4) {
  const r = Math.min(radio, alto, ancho / 2);
  return `M${x},${y + alto}V${y + r}Q${x},${y} ${x + r},${y}H${x + ancho - r}Q${x + ancho},${y} ${x + ancho},${y + r}V${y + alto}Z`;
}

/**
 * Columnas de una sola serie para pantalla táctil. Mismas marcas que la gráfica
 * de computadora (js/grafica.js): columnas de 24 px como máximo, punta redonda
 * y base recta, cuadrícula fina, textos en color de texto y un solo valor
 * rotulado (el máximo). En lugar de tooltip, tocar una columna la elige y su
 * detalle se lee debajo; al empezar se muestra el de la más alta.
 * datos: [{ clave, etiqueta, titulo, valor (centavos ≥ 0), detalle }].
 */
export function graficaTactil({ descripcion, formatoValor = dinero, alto = 176 }) {
  const lienzo = h('div', { class: 'grafica__lienzo' });
  const pie = h('p', { class: 'grafica__detalle', role: 'status' });
  const elemento = h('div', { class: 'grafica' }, lienzo, pie);
  let lista = [];
  let elegida = null;
  let ancho = 0;

  const actual = () => {
    const porClave = lista.find((d) => d.clave === elegida);
    if (porClave) return porClave;
    const maximo = Math.max(0, ...lista.map((d) => d.valor));
    return maximo > 0 ? lista.find((d) => d.valor === maximo) : null;
  };

  function pintarDetalle() {
    const d = actual();
    if (!d) {
      pie.replaceChildren(h('span', { text: t('Sin ventas en este periodo.') }));
      return;
    }
    pie.replaceChildren(h('span', { text: d.detalle ? `${d.titulo} · ${d.detalle}` : d.titulo }), h('strong', { text: formatoValor(d.valor) }));
  }

  function dibujar() {
    ancho = Math.floor(elemento.clientWidth);
    if (ancho <= 0) return;
    const maximo = Math.max(0, ...lista.map((d) => d.valor));
    const { tope, paso } = escalaBonita(maximo / 100, 3);
    const marcas = [];
    for (let v = 0; v <= tope + 1e-9; v += paso) marcas.push(v);
    const etiquetasEje = marcas.map(dolaresEje);
    const izquierda = Math.max(...etiquetasEje.map((e) => e.length)) * 6.4 + 10;
    const arriba = 18;
    const abajo = 22;
    const derecha = 4;
    const anchoPlano = Math.max(10, ancho - izquierda - derecha);
    const altoPlano = alto - arriba - abajo;
    const yDe = (dolares) => arriba + altoPlano - (dolares / tope) * altoPlano;
    const franja = lista.length ? anchoPlano / lista.length : anchoPlano;
    const anchoColumna = Math.max(4, Math.min(24, franja * 0.62));
    const cadaCuanto = Math.max(1, Math.ceil(30 / franja));
    const marcada = actual();

    const svg = s('svg', { width: ancho, height: alto, viewBox: `0 0 ${ancho} ${alto}`, role: 'group', 'aria-label': descripcion });
    marcas.forEach((v, i) => {
      const y = Math.round(yDe(v)) + 0.5;
      svg.append(
        s('line', { x1: izquierda, x2: ancho - derecha, y1: y, y2: y, class: i === 0 ? 'grafica__base' : 'grafica__linea' }),
        s('text', { x: izquierda - 6, y: y + 4, 'text-anchor': 'end', class: 'grafica__eje' }, etiquetasEje[i]),
      );
    });
    const indiceMaximo = maximo > 0 ? lista.findIndex((d) => d.valor === maximo) : -1;
    lista.forEach((dato, i) => {
      const centro = izquierda + franja * (i + 0.5);
      const grupo = s('g', {
        class: 'grafica__columna', tabindex: 0, role: 'button', 'aria-pressed': String(dato === marcada), 'data-clave': dato.clave,
        'aria-label': `${dato.titulo}: ${formatoValor(dato.valor)}${dato.detalle ? `, ${dato.detalle}` : ''}`,
      });
      grupo.append(s('rect', { x: izquierda + franja * i, y: arriba - 8, width: franja, height: altoPlano + 8, rx: 4, class: 'grafica__zona' }));
      if (dato.valor > 0) {
        const y = yDe(dato.valor / 100);
        grupo.append(s('path', { d: trayectoColumna(centro - anchoColumna / 2, y, anchoColumna, Math.max(1, arriba + altoPlano - y)), class: 'grafica__barra' }));
        if (i === indiceMaximo) {
          // El rótulo del máximo no se sale por los lados.
          const mitad = formatoValor(dato.valor).length * 3.6;
          const x = Math.min(Math.max(centro, izquierda + mitad), ancho - derecha - mitad);
          grupo.append(s('text', { x, y: y - 6, 'text-anchor': 'middle', class: 'grafica__valor' }, formatoValor(dato.valor)));
        }
      }
      if (i % cadaCuanto === 0) grupo.append(s('text', { x: centro, y: alto - 5, 'text-anchor': 'middle', class: 'grafica__eje' }, dato.etiqueta));
      const elegir = () => {
        elegida = dato.clave;
        for (const g of svg.querySelectorAll('.grafica__columna')) g.setAttribute('aria-pressed', String(g === grupo));
        pintarDetalle();
      };
      grupo.addEventListener('click', elegir);
      grupo.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          elegir();
        }
      });
      svg.append(grupo);
    });
    lienzo.replaceChildren(svg);
    pintarDetalle();
  }

  if (typeof ResizeObserver !== 'undefined') {
    let anterior = 0;
    new ResizeObserver(() => {
      const nuevo = Math.floor(elemento.clientWidth);
      if (nuevo !== anterior) {
        anterior = nuevo;
        dibujar();
      }
    }).observe(elemento);
  }

  return {
    elemento,
    actualizar(nuevos) {
      lista = nuevos;
      if (elegida !== null && !lista.some((d) => d.clave === elegida)) elegida = null;
      dibujar();
    },
  };
}

/**
 * Partes de un total: barra fina de 8 px (sin texto) y, debajo, la lista con
 * el color, el nombre, el porcentaje y el importe de cada parte.
 * partes: [{ nombre, valor (≥ 0, para la barra), color, texto (importe), porcentaje (texto) }].
 */
export function partesConLeyenda(partes, descripcion) {
  const total = partes.reduce((acc, p) => acc + Math.max(0, p.valor), 0);
  const barra = h('div', { class: `segmentos${total > 0 ? '' : ' segmentos--vacia'}`, role: 'img' });
  const resumen = partes.filter((p) => p.valor > 0).map((p) => `${p.nombre} ${p.texto}${p.porcentaje ? ` (${p.porcentaje})` : ''}`).join(', ');
  barra.setAttribute('aria-label', total > 0 ? `${descripcion}: ${resumen}` : t('{descripcion}: sin datos', { descripcion }));
  for (const p of partes) {
    if (p.valor <= 0) continue;
    const parte = h('span', { class: 'segmentos__parte' });
    parte.style.flexGrow = String(p.valor);
    parte.style.background = p.color;
    barra.append(parte);
  }
  const leyenda = h('ul', { class: 'leyenda' }, partes.map((p) => {
    const muestra = h('span', { class: 'leyenda__color' });
    muestra.style.background = p.color;
    return h('li', { dataset: { parte: p.clave ?? '' } }, muestra,
      h('span', { class: 'leyenda__nombre', text: p.nombre }),
      h('span', { class: 'leyenda__parte', text: p.porcentaje ?? '' }),
      h('span', { class: 'leyenda__cifra', text: p.texto }));
  }));
  return [barra, leyenda];
}
