/**
 * App de teléfono (/telefono/) · datos en vivo compartidos por las pantallas.
 *
 * Cada colección se escucha UNA vez (ventas de hoy, cajas, configuración,
 * tiendas, turnos abiertos y solicitudes pendientes) y las pantallas se
 * suscriben por tema con alCambiar(). El catálogo de productos, que es lo más
 * grande, solo se empieza a escuchar cuando se abre Productos.
 * Solo lee: lo que se escribe va por los mismos módulos que en computadora.
 */
import { claveDia } from './ticket.js';
import { inicioDia, sumarDias } from './bo.js';
import { observarVentasDelDia, observarCajas, observarConfigPos, observarTurnosAbiertos, leerTurnosConOrigen } from './pos-datos.js';
import { observarTiendas, observarCatalogo } from './productos.js';
import { observarSolicitudes } from './solicitudes.js';
import { cargarNombres } from './personal.js';
import { configConDefectos } from './config-pos.js';
import { turnosDelDia } from './tel-calculos.js';

/**
 * Días hacia atrás que se leen para saber qué turnos se cerraron hoy: el que
 * alguien dejó abierto ayer (o el fin de semana) y se cierra hoy es noticia de hoy.
 */
const DIAS_DE_TURNOS_ATRAS = 7;

export const datos = {
  /** Quien entró: { usuario, email, nombre, rol, … } (js/auth.js). */
  personal: null,
  /** El día de hoy ("AAAA-MM-DD", hora de este teléfono). */
  dia: claveDia(),
  /** Ventas y devoluciones de hoy, de todas las cajas. */
  ventas: [],
  ventasListas: false,
  /** La lista de ventas es la del servidor (false: la guardada en el teléfono). */
  ventasDelServidor: false,
  cajas: [],
  cajasListas: false,
  config: configConDefectos(null),
  tiendas: [],
  /** Turnos abiertos en este momento. */
  turnosAbiertos: [],
  turnosListos: false,
  /** Turnos que se abrieron hoy (abiertos y cerrados); se vuelven a leer cuando alguno abre o cierra. */
  turnosDeHoy: [],
  turnosDeHoyListos: false,
  /** Esa lectura salió de lo guardado en el teléfono (sin conexión): puede no estar completa. */
  turnosDeHoyDeCache: false,
  /** Turnos que se cerraron hoy, aunque se abrieran días antes (su cuadre es noticia de hoy). */
  turnosCerradosHoy: [],
  /** Solicitudes de alta y de baja pendientes. */
  pendientes: [],
  pendientesListas: false,
  /** Map id → producto; null hasta que se abre Productos. */
  catalogo: null,
  catalogoDelServidor: false,
  /** Cambia con cada lista nueva del catálogo (para no reordenar sin necesidad). */
  catalogoVersion: 0,
  /** Último error de cada tema (null si va bien). */
  errores: {},
};

const oyentes = new Map(); // tema → Set<fn>
let nombres = new Map(); // usuario → nombre (directorio del personal)

/**
 * Suscribe `fn(tema)` a uno o varios temas: 'ventas', 'cajas', 'config',
 * 'tiendas', 'turnos', 'turnosDeHoy', 'solicitudes', 'catalogo', 'personal', 'dia', 'red', 'error'
 * y 'conexion' (el servidor volvió a contestar: lo leído sin conexión se puede volver a pedir).
 * @returns {() => void} para dejar de escuchar
 */
export function alCambiar(temas, fn) {
  const lista = [].concat(temas);
  for (const tema of lista) {
    if (!oyentes.has(tema)) oyentes.set(tema, new Set());
    oyentes.get(tema).add(fn);
  }
  return () => {
    for (const tema of lista) oyentes.get(tema)?.delete(fn);
  };
}

function emitir(tema) {
  for (const fn of [...(oyentes.get(tema) ?? [])]) {
    try {
      fn(tema);
    } catch (error) {
      console.error(error);
    }
  }
}

/**
 * Un oyente en vivo entrega primero lo guardado en el teléfono y, enseguida, lo
 * del servidor: ese instante no es «estar sin conexión». Esto lleva la cuenta de
 * cuándo lo guardado se ha quedado de verdad como lo único que hay: al momento
 * si el teléfono dice que no tiene red, o pasados unos segundos sin que llegue
 * nada del servidor. `alCambiar()` avisa cuando pasa a ser firme.
 * @returns {{ anotar(desdeCache: boolean): void, firme: boolean, soltar(): void }}
 */
export const GRACIA_SIN_SERVIDOR_MS = 4000;

export function vigilarOrigen(alCambiar) {
  let reloj = null;
  const estado = {
    firme: false,
    anotar(desdeCache) {
      if (!desdeCache) {
        estado.soltar();
        return;
      }
      if (estado.firme) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        clearTimeout(reloj);
        reloj = null;
        estado.firme = true;
        return;
      }
      reloj ??= setTimeout(() => {
        reloj = null;
        estado.firme = true;
        alCambiar();
      }, GRACIA_SIN_SERVIDOR_MS);
    },
    soltar() {
      clearTimeout(reloj);
      reloj = null;
      estado.firme = false;
    },
  };
  return estado;
}

const dejar = []; // funciones para dejar de escuchar
let dejarVentas = null;
let dejarCatalogo = null;
let reloj = null;
let huellaTurnos = '';
let lecturaTurnos = 0;
let relojTurnos = null;
/** Cuánto se espera para volver a pedir los turnos de hoy si salieron de lo guardado con el servidor ya contestando. */
const REPETIR_TURNOS_MS = 3000;

function fallo(tema) {
  return (error) => {
    console.error(`[${tema}]`, error);
    datos.errores[tema] = error;
    emitir('error');
  };
}

function bien(tema) {
  if (datos.errores[tema]) {
    datos.errores[tema] = null;
    emitir('error');
  }
}

const origenVentas = vigilarOrigen(() => emitir('red'));

function escucharVentas() {
  dejarVentas?.();
  datos.ventas = [];
  datos.ventasListas = false;
  datos.ventasDelServidor = false;
  origenVentas.soltar();
  dejarVentas = observarVentasDelDia(datos.dia, (lista, { desdeCache }) => {
    origenVentas.anotar(desdeCache);
    // De lo guardado en el teléfono (o de nada) a lo que manda el servidor: hay conexión.
    const volvio = !desdeCache && !datos.ventasDelServidor;
    datos.ventas = lista;
    datos.ventasListas = true;
    datos.ventasDelServidor = !desdeCache;
    bien('ventas');
    emitir('ventas');
    if (volvio) {
      // Lo que se leyó sin conexión (una sola vez, no en vivo) se pide otra vez; cada pantalla hace lo propio.
      if (datos.turnosDeHoyDeCache || datos.errores.turnosDeHoy) leerTurnosDeHoy();
      emitir('conexion');
    }
  }, fallo('ventas'));
}

/**
 * Tras un fallo de lectura («Reintentar»): cuando el servidor corta una lista en
 * vivo, esa lista ya no vuelve sola. Se deja de escuchar todo y se empieza de
 * nuevo, también el catálogo si ya se había pedido.
 */
export function reintentarDatos() {
  const { personal } = datos;
  if (!personal) return;
  const conCatalogo = dejarCatalogo !== null;
  iniciarDatos(personal);
  if (conCatalogo) pedirCatalogo();
  for (const tema of ['error', 'ventas', 'cajas', 'tiendas', 'turnos', 'turnosDeHoy', 'solicitudes', 'catalogo']) emitir(tema);
}

/**
 * Vuelve a leer los turnos de hoy: los que se abrieron hoy y los que se cerraron
 * hoy aunque vinieran de días antes (los cerrados traen su cuadre).
 */
export async function leerTurnosDeHoy() {
  const lectura = ++lecturaTurnos;
  try {
    const leidos = await leerTurnosConOrigen(inicioDia(sumarDias(datos.dia, -DIAS_DE_TURNOS_ATRAS)), inicioDia(sumarDias(datos.dia, 1)));
    if (lectura !== lecturaTurnos) return;
    const { abiertosHoy, cerradosHoy } = turnosDelDia(leidos.turnos, datos.dia);
    datos.turnosDeHoy = abiertosHoy;
    datos.turnosCerradosHoy = cerradosHoy;
    datos.turnosDeHoyDeCache = leidos.desdeCache;
    datos.turnosDeHoyListos = true;
    bien('turnosDeHoy');
    emitir('turnosDeHoy');
    // La conexión pudo volver justo mientras se leía: si esto salió de lo guardado pero las ventas
    // ya llegan del servidor, se pide otra vez en un momento para no quedarse con lo guardado.
    clearTimeout(relojTurnos);
    relojTurnos = leidos.desdeCache && datos.ventasDelServidor
      ? setTimeout(() => {
        relojTurnos = null;
        if (datos.personal && datos.turnosDeHoyDeCache && datos.ventasDelServidor) leerTurnosDeHoy();
      }, REPETIR_TURNOS_MS)
      : null;
  } catch (error) {
    if (lectura === lecturaTurnos) fallo('turnosDeHoy')(error);
  }
}

function revisarDia() {
  const hoy = claveDia();
  if (hoy === datos.dia) return;
  datos.dia = hoy;
  datos.turnosDeHoy = [];
  datos.turnosCerradosHoy = [];
  datos.turnosDeHoyListos = false;
  escucharVentas();
  leerTurnosDeHoy();
  emitir('dia');
  emitir('ventas');
  emitir('turnosDeHoy');
}

function alVolverALaApp() {
  if (document.visibilityState !== 'visible') return;
  revisarDia();
  leerTurnosDeHoy();
}

function alCambiarRed() {
  // Sin red, lo que se ve es lo guardado desde ya (sin esperar los segundos de gracia).
  if (datos.ventasListas) origenVentas.anotar(!datos.ventasDelServidor);
  emitir('red');
}

/** Empieza a escuchar todo lo compartido. Se llama una vez, ya con la sesión de un administrador. */
export function iniciarDatos(personal) {
  detenerDatos();
  datos.personal = personal;
  datos.dia = claveDia();
  cargarNombres().then((mapa) => {
    nombres = mapa;
    emitir('personal');
  });
  dejar.push(
    observarCajas((lista) => {
      datos.cajas = lista;
      datos.cajasListas = true;
      bien('cajas');
      emitir('cajas');
    }, fallo('cajas')),
    observarConfigPos((config) => {
      datos.config = config;
      emitir('config');
    }, fallo('config')),
    observarTiendas((lista) => {
      datos.tiendas = lista;
      emitir('tiendas');
    }, fallo('tiendas')),
    observarTurnosAbiertos((lista) => {
      datos.turnosAbiertos = lista;
      datos.turnosListos = true;
      bien('turnos');
      emitir('turnos');
      // Un turno que abre o cierra cambia la lista de hoy: se vuelve a leer.
      const huella = lista.map((tu) => tu.id).sort().join();
      if (huella !== huellaTurnos || !datos.turnosDeHoyListos) {
        huellaTurnos = huella;
        leerTurnosDeHoy();
      }
    }, fallo('turnos')),
    observarSolicitudes('pendiente', (lista) => {
      datos.pendientes = lista;
      datos.pendientesListas = true;
      bien('solicitudes');
      emitir('solicitudes');
    }, fallo('solicitudes')),
  );
  escucharVentas();
  reloj = setInterval(revisarDia, 60000);
  document.addEventListener('visibilitychange', alVolverALaApp);
  window.addEventListener('online', alCambiarRed);
  window.addEventListener('offline', alCambiarRed);
}

/** Deja de escuchar todo (al cerrar la sesión). */
export function detenerDatos() {
  for (const fn of dejar.splice(0)) fn();
  dejarVentas?.();
  dejarVentas = null;
  origenVentas.soltar();
  dejarCatalogo?.();
  dejarCatalogo = null;
  clearInterval(reloj);
  reloj = null;
  huellaTurnos = '';
  lecturaTurnos += 1;
  clearTimeout(relojTurnos);
  relojTurnos = null;
  document.removeEventListener('visibilitychange', alVolverALaApp);
  window.removeEventListener('online', alCambiarRed);
  window.removeEventListener('offline', alCambiarRed);
  Object.assign(datos, {
    personal: null, ventas: [], ventasListas: false, ventasDelServidor: false, cajas: [], cajasListas: false,
    tiendas: [], turnosAbiertos: [], turnosListos: false, turnosDeHoy: [], turnosDeHoyListos: false, turnosDeHoyDeCache: false, turnosCerradosHoy: [],
    pendientes: [], pendientesListas: false, catalogo: null, catalogoDelServidor: false, errores: {},
  });
}

/** Empieza a escuchar el catálogo (la primera vez que se abre Productos). */
export function pedirCatalogo() {
  if (dejarCatalogo) return;
  dejarCatalogo = observarCatalogo(({ catalogo, desdeCache }) => {
    datos.catalogo = catalogo;
    datos.catalogoDelServidor = !desdeCache;
    datos.catalogoVersion += 1;
    bien('catalogo');
    emitir('catalogo');
  }, fallo('catalogo'));
}

// ------------------------------------------------------------- consultas cortas

export const cajaDe = (id) => datos.cajas.find((c) => c.id === id) ?? null;
export const nombreDeCaja = (id) => cajaDe(id)?.nombre ?? id ?? '';
export const tiendaDe = (id) => datos.tiendas.find((tienda) => tienda.id === id) ?? null;
/** Nombre de quien hizo algo; en el teléfono va sin su código ni su correo (no caben). */
export const quien = (usuario) => nombres.get(String(usuario ?? '')) || String(usuario ?? '');

/** ¿Lo de hoy que se ve es lo guardado en el teléfono (sin conexión) y no lo del servidor? */
export const hoyDeCache = () => datos.ventasListas && !datos.ventasDelServidor && origenVentas.firme;

/**
 * Estado de la conexión para el indicador «en vivo»:
 * 'vivo' (lista del servidor) | 'conectando' | 'sin-red' (lo guardado en el teléfono) |
 * 'error' (el servidor dejó de mandar algo de lo que se escucha: ya no se pone todo al día).
 * 'error' con cualquier lectura caída, no solo la de las ventas: es cuando Hoy pone su aviso de
 * «Algunos datos dejaron de actualizarse», y un «En vivo» al lado lo desmentiría.
 * 'sin-red' también con wifi pero sin internet: el teléfono cree que tiene red, pero pasados
 * unos segundos sin nada del servidor lo que se ve es lo guardado, y el indicador lo dice
 * igual que el aviso de la pantalla.
 */
export function estadoDeRed() {
  if (Object.values(datos.errores).some(Boolean)) return 'error';
  if (datos.ventasListas && datos.ventasDelServidor) return 'vivo';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'sin-red';
  return hoyDeCache() ? 'sin-red' : 'conectando';
}
