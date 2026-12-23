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
import { observarVentasDelDia, observarCajas, observarConfigPos, observarTurnosAbiertos, leerTurnosEntre } from './pos-datos.js';
import { observarTiendas, observarCatalogo } from './productos.js';
import { observarSolicitudes } from './solicitudes.js';
import { cargarNombres } from './personal.js';
import { configConDefectos } from './config-pos.js';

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
 * 'tiendas', 'turnos', 'turnosDeHoy', 'solicitudes', 'catalogo', 'personal', 'dia', 'red', 'error'.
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

const dejar = []; // funciones para dejar de escuchar
let dejarVentas = null;
let dejarCatalogo = null;
let reloj = null;
let huellaTurnos = '';
let lecturaTurnos = 0;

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

function escucharVentas() {
  dejarVentas?.();
  datos.ventas = [];
  datos.ventasListas = false;
  datos.ventasDelServidor = false;
  dejarVentas = observarVentasDelDia(datos.dia, (lista, { desdeCache }) => {
    datos.ventas = lista;
    datos.ventasListas = true;
    datos.ventasDelServidor = !desdeCache;
    bien('ventas');
    emitir('ventas');
  }, fallo('ventas'));
}

/** Vuelve a leer los turnos que se abrieron hoy (los cerrados traen su cuadre). */
export async function leerTurnosDeHoy() {
  const lectura = ++lecturaTurnos;
  try {
    const lista = await leerTurnosEntre(inicioDia(datos.dia), inicioDia(sumarDias(datos.dia, 1)));
    if (lectura !== lecturaTurnos) return;
    datos.turnosDeHoy = lista;
    datos.turnosDeHoyListos = true;
    bien('turnosDeHoy');
    emitir('turnosDeHoy');
  } catch (error) {
    if (lectura === lecturaTurnos) fallo('turnosDeHoy')(error);
  }
}

function revisarDia() {
  const hoy = claveDia();
  if (hoy === datos.dia) return;
  datos.dia = hoy;
  datos.turnosDeHoy = [];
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

const alCambiarRed = () => emitir('red');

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
  dejarCatalogo?.();
  dejarCatalogo = null;
  clearInterval(reloj);
  reloj = null;
  huellaTurnos = '';
  lecturaTurnos += 1;
  document.removeEventListener('visibilitychange', alVolverALaApp);
  window.removeEventListener('online', alCambiarRed);
  window.removeEventListener('offline', alCambiarRed);
  Object.assign(datos, {
    personal: null, ventas: [], ventasListas: false, ventasDelServidor: false, cajas: [], cajasListas: false,
    tiendas: [], turnosAbiertos: [], turnosListos: false, turnosDeHoy: [], turnosDeHoyListos: false,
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

/**
 * Estado de la conexión para el indicador «en vivo»:
 * 'vivo' (lista del servidor) | 'conectando' | 'sin-red' (lo guardado en el teléfono).
 */
export function estadoDeRed() {
  if (datos.ventasListas && datos.ventasDelServidor) return 'vivo';
  return typeof navigator !== 'undefined' && navigator.onLine === false ? 'sin-red' : 'conectando';
}
