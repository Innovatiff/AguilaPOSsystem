/**
 * Caja registradora (/caja/): la pantalla de venta de Águila POS.
 *
 * Flujo: un administrador asigna la computadora a una caja (una sola vez) →
 * la cajera entra con su código y NIP y abre su turno con el fondo de cambio →
 * escanea y cobra → al terminar cuenta el efectivo, confirma con su NIP y se
 * imprime su corte Z con lo vendido y sus horas en la caja.
 *
 * El escáner USB escribe como un teclado: en la pantalla de venta no hay campo
 * de texto, todo lo que se teclea (o escanea) va a la línea de entrada y se
 * procesa con Enter. Los recibos salen por el diálogo de impresión del
 * navegador (o directo con Chrome en --kiosk-printing).
 */
import { auth, onAuthStateChanged, Timestamp } from './firebase.js';
import { iniciarSesion, iniciarSesionConNip, fichaEfectiva, usuarioActual, mensajeError, cerrarSesionSilenciosa } from './auth.js';
import { obtenerClaveCaja } from './clave-caja.js';
import { claveCajaValida, huellaPantalla } from './nip.js';
import { observarCatalogo, buscarPorUPC, esperarConfirmacion } from './productos.js';
import {
  leerConfigPos, leerCaja, listarCajas, leerTienda, leerTurno,
  observarConfigPos, observarCaja, observarTienda, observarTurno,
  turnosAbiertosDe, abrirTurno, cerrarTurno, leerTurnoCompleto,
  observarVentasDeTurno, observarMovimientosDeTurno, guardarVenta, registrarMovimiento, registrarEvento,
  comprobarSecretoEnServidor, autorizarComoAdmin, esperarEnvios, desfaseReloj, estadoDeVenta, reconectarServidor, leerDeEquipo, servidorContesta, servidorVivo,
} from './pos-datos.js';
import { configConDefectos, nombreDepartamento, nombreDeLinea } from './config-pos.js';
import { movimientosDeVenta, cuentaDesdeConteo } from './inventario.js';
import { registrarSalidaDeVenta, observarExistencias } from './existencias.js';
import {
  LIMITES_TICKET, NOMBRE_METODO, calcularTicket, lineaDeProducto, lineaDeDepartamento, lineaAcumulable,
  importeBruto, dividirRedondeado, redondearEfectivo, gramosDesdeTexto, formatearPeso, cantidadDesdeTexto,
  puntosBaseDesdeTexto, formatearPorcentaje, nombreDeProducto, claveDia, folioVenta, folioDesdeTexto,
  armarVenta, validarVenta, interpretarCodigoBalanza, nombreMetodo,
  milesimasLbDesdeTexto, formatearLibras, precioPorLibra, lineaEnLibras, pesoDeLinea, textoPesoDeLinea, porUnidadDePeso,
} from './ticket.js';
// Quién autoriza qué (verificación cruzada) también está en ticket.js, pero se toma del módulo
// entero y no por nombre: justo después de un despliegue este archivo puede cargarse con el
// ticket.js de la versión anterior, y un nombre que falta dejaría la caja sin abrir.
import * as moduloTicket from './ticket.js';
import { crearBascula, describirBascula, estadoLectura, PROTOCOLOS } from './bascula.js';
import { resumirTurno, milisDe, NOMBRE_MOVIMIENTO, nombreMovimiento } from './turnos.js';
import { reciboVenta, reciboTurno, comprobanteMovimiento, comprobanteApertura, imprimir } from './recibo.js';
import { crearVerificador, comprobarVerificador } from './verificador.js';
import * as local from './caja-local.js';
import {
  h, icono, dinero, avisar, sonar, abrirDialogo, confirmar, informar, pedirValor, pedirTexto, elegir,
  tecladoNumerico, hayDialogoAbierto,
} from './caja-ui.js';
import { cobrar } from './caja-pago.js';
import { pedirFondo, contarEfectivo, pedirMovimiento, mostrarCorte } from './caja-turno.js';
import { normalizarUPC } from './upca.js';
import { pedirAlta } from './solicitudes.js';
import { palabras } from './esquema.js';
import { centavosDesdeTexto } from './precios.js';
import { esNIP, usuarioDe } from './identidad.js';
import {
  CANAL_CLIENTE, LATIDO_MS, RETRASO_TABLETA_MS, REVISAR_TABLETA_MS, estadoCliente,
  VENTANA_CAJA, VENTANA_CLIENTE, CLAVE_ABRIR_SOLA, ESPERA_PRESENCIA_MS, INTENTOS_COMPLETA, centroFueraDe,
  abrirSolaActivada, elegirPantallaCliente, rasgosVentanaCliente, teclaParaCaja,
} from './pantalla-cliente.js';
import { protegerTeclado } from './teclado-caja.js';
import { hayTableta, actualizarPantalla } from './pantalla-remota.js';
// En este archivo «t» es el ticket en muchas funciones: la traducción se llama tx().
// Lo que se guarda (movimientos en vivo) va siempre en español, con tEs() y las
// plantillas de js/eventos.js; en pantalla se traduce con traducirTextoEvento().
import { t as tx, tc, tEs, locale } from './idioma.js';
import { botonIdioma } from './boton-idioma.js';
import { traducirTextoEvento } from './eventos.js';
import { avisoZona, avisoReloj, relojMal } from './zona-horaria.js';

const $ = (id) => document.getElementById(id);
const PANTALLAS = ['cargando', 'configurar', 'acceso', 'venta'];

// El cronómetro (js/cronometro.js) se carga aparte y sin esperarlo: si su archivo no llega (una
// actualización a medias, un arranque sin red), la caja abre y vende igual, sin cronómetro.
let cronometro = null;
import('./cronometro.js').then((modulo) => { cronometro = modulo; }).catch(() => {});
/** Avisa al cronómetro. Solo mide: pase lo que pase ahí dentro, la caja sigue. */
function cronometrar(aviso, ...datos) {
  try {
    return cronometro?.[aviso]?.(...datos);
  } catch {
    return undefined;
  }
}
/** Si el servidor no confirma en este tiempo, la escritura sigue en cola (sin conexión). */
const ESPERA_CONFIRMACION_MS = 8000;

const estado = {
  pantalla: 'cargando',
  asignacion: null, // { id, nombre, numero, tienda, tiendaNombre } guardado en el equipo
  personal: null, // ficha efectiva de quien tiene la sesión
  existencias: null, // Map producto → existencias de la tienda (null: no se pudieron leer; no se descuenta)
  turno: null,
  caja: null,
  tienda: null,
  config: configConDefectos(null),
  catalogo: new Map(),
  catalogoListo: false,
  porUPC: new Map(),
  porPLU: new Map(),
  ventas: [],
  movimientos: [],
  pendientes: 0,
  sinServidorDesde: null, // desde cuándo las ventas del turno salen de la copia local (null: el servidor contesta)
  sinAvanceDesde: null, // desde cuándo hay ventas por enviar sin que se envíe ninguna (null: nada por enviar)
  ticket: null,
  seleccion: null,
  resaltar: null,
  entrada: '',
  multiplicador: null,
  sugerencias: [],
  sugerenciaActiva: 0,
  ultimaVenta: null,
  cobrado: null,
  bloqueada: false,
  cerrando: false,
  cerradoFuera: false,
  saliendo: false,
  suscripciones: [],
  relojDesfase: null, // reloj de la computadora − servidor (ms), medido al entrar; null = no se sabe
};

/**
 * La báscula de esta computadora (cable serial, Web Serial): se elige una vez
 * en Más → Báscula y desde entonces se conecta sola al abrir la caja.
 */
const bascula = crearBascula();

// ===================================================================== utilidades

const fallo = (texto) => Object.assign(new Error(texto), { code: 'caja/aviso' });

function mensajeDe(error) {
  const codigo = String(error?.code ?? '');
  if (codigo.startsWith('caja/')) return error.message;
  if (codigo.startsWith('auth/') || codigo.startsWith('catalogo/') || ['permission-denied', 'unavailable'].includes(codigo)) return mensajeError(error);
  return error?.message || mensajeError(error);
}

/** Errores que se explican a la cajera (NIP equivocado, sin conexión…): no ensucian la consola. */
function registrarError(error) {
  const codigo = String(error?.code ?? '');
  if (!/^(caja|auth|catalogo)\//.test(codigo)) console.error(error);
}

function errorCaja(texto) {
  sonar('error');
  avisar(texto, 'error');
}

/** "08:02" en hora local. */
function hora(valor) {
  const ms = milisDe(valor);
  if (ms === null) return '—';
  const fecha = new Date(ms);
  return `${String(fecha.getHours()).padStart(2, '0')}:${String(fecha.getMinutes()).padStart(2, '0')}`;
}

function imprimirSeguro(nodos) {
  try {
    imprimir(nodos);
  } catch (error) {
    console.error(error);
    avisar(tx('No se pudo imprimir. Revisa la impresora.'), 'error');
  }
}

/** Tope de espera a que lo recién registrado quede en el disco del equipo (suele tardar centésimas de segundo). */
const ESPERA_DISCO_MS = 2000;

/** Espera a `promesa` como mucho `ms`; si no llega a tiempo, `tarde`. */
function conTope(promesa, ms, tarde = null) {
  return Promise.race([promesa, new Promise((listo) => {
    setTimeout(() => listo(tarde), ms);
  })]);
}

/**
 * Una venta o un retiro recién registrados tienen que estar en el disco de la
 * computadora ANTES de imprimir: mientras el diálogo de impresión está abierto la
 * página no avanza, y si en ese rato se cierra el navegador o se apaga el equipo,
 * lo que solo estaba en la memoria se pierde (aunque el cliente ya haya pagado).
 * Con el registro en el disco, se envía al servidor cuando la caja vuelva a abrir.
 * @returns {Promise<boolean|null>} true: guardado · false: el equipo no pudo guardarlo ·
 *   null: no contestó a tiempo (se sigue igual: esperar más detendría la fila)
 */
function enDisco(coleccion, id) {
  return conTope(leerDeEquipo(coleccion, id).then((guardado) => guardado !== null), ESPERA_DISCO_MS);
}

let cola = Promise.resolve();
/** Las acciones de la caja se ejecutan en orden (un escaneo no se adelanta a otro). */
function encolar(tarea) {
  cola = cola.then(tarea).catch((error) => {
    registrarError(error);
    errorCaja(mensajeDe(error));
  });
  return cola;
}

const describirDescuento = (d) => (d.tipo === 'porcentaje' ? formatearPorcentaje(d.puntosBase) : dinero(d.centavos));
/** El descuento como se guarda en los movimientos en vivo: siempre como en español («10 %»). */
const descuentoGuardado = (d) => describirDescuento(d).replace(/(\d)%$/, '$1 %');
const deLaTienda = (p, tienda) => !Array.isArray(p.tiendas) || p.tiendas.length === 0 || p.tiendas.includes(tienda);
const nombreConPresentacion = (p) => [nombreDeProducto(p), p.presentacion].filter(Boolean).join(' · ');
/** Nombre de una línea del ticket para mostrar (venta libre: su departamento en el idioma de la caja). Lo que se guarda lleva l.nombre. */
const nombreLinea = (l) => nombreDeLinea(l, estado.config.departamentos);
const precioProducto = (p) => (p.unidadVenta === 'peso' ? `${dinero(precioPorLibra(p) ?? 0)}/lb` : dinero(p.precioCentavos ?? 0));
const detalleProducto = (p) => [p.upc, p.plu ? `PLU ${p.plu}` : null, p.claseFiscal === 'gravado' ? '+Tx' : null, p.activo === false ? tx('INACTIVO') : null]
  .filter(Boolean).join(' · ');

// ===================================================================== pantallas, barra y reloj

function mostrar(pantalla) {
  estado.pantalla = pantalla;
  for (const nombre of PANTALLAS) $(`pantalla-${nombre}`).hidden = nombre !== pantalla;
  pintarBarra();
  avisarCliente();
  vigilarTeclado();
  pintarBotonCliente();
  // La computadora ya es una caja: su pantalla del cliente se abre sola (una vez por carga).
  if (pantalla === 'acceso' || pantalla === 'venta') abrirClienteSola();
}

function pintarBarra() {
  const a = estado.asignacion;
  const barraCaja = $('barra-caja');
  barraCaja.replaceChildren();
  if (a) barraCaja.append(h('strong', { text: a.nombre }), ` · ${a.tiendaNombre ?? a.tienda}`);
  const enVenta = estado.pantalla === 'venta' && !!estado.personal;
  $('barra-cajera').hidden = !enVenta;
  if (enVenta) $('barra-cajera').replaceChildren(`${tx('Atiende:')} `, h('strong', { text: estado.personal.nombre }));
  $('btn-bloquear').hidden = !enVenta;
  document.title = a ? `${a.nombre} · Águila POS` : `${tx('Caja')} · Águila POS`;
  pintarRed();
  pintarBascula();
}

/** Lo que tarda la barra en decir «Sin conexión» cuando hay wifi pero el servidor no contesta. */
const GRACIA_SIN_SERVIDOR_MS = 3000;
/** Una venta se confirma en menos de un segundo: si en este tiempo no se envía ninguna ni el servidor contesta, no hay conexión. */
const ESPERA_ENVIO_MS = 8000;
/** La última vez que el servidor contestó cuando se le preguntó si seguía ahí (vigilarEnvios). */
let ultimoLatido = 0;

/**
 * ¿Hay conexión de verdad? navigator.onLine solo dice si hay wifi o cable: con el
 * módem prendido y el internet caído sigue en true, y la barra decía «Enviando 3…»
 * durante horas. Dos señales de que el servidor no contesta:
 *  - las ventas del turno (se leen en vivo) llevan un rato saliendo de la copia local
 *    (`sinServidorDesde`); la espera evita el parpadeo al abrir, que siempre empieza
 *    por la copia local;
 *  - hay ventas por enviar, en ESPERA_ENVIO_MS no se ha enviado ninguna
 *    (`sinAvanceDesde`) y el servidor tampoco contestó cuando se le preguntó
 *    (`ultimoLatido`, ver vigilarEnvios): con la caja ya abierta, Firestore puede
 *    tardar más de un minuto en darse cuenta de que la conexión que tenía se quedó muda.
 */
function hayConexion() {
  if (!navigator.onLine) return false;
  if (estado.pantalla !== 'venta') return true;
  const ahora = Date.now();
  if (estado.sinServidorDesde !== null && ahora - estado.sinServidorDesde >= GRACIA_SIN_SERVIDOR_MS) return false;
  return !(estado.pendientes > 0 && estado.sinAvanceDesde !== null && ahora - Math.max(estado.sinAvanceDesde, ultimoLatido) >= ESPERA_ENVIO_MS);
}

/** Con algo por enviar y sin que el servidor conteste, cada este tiempo se abren conexiones nuevas con él (y se repite). */
const REINTENTO_ENVIO_MS = 30000;
/** Sin que salga ninguna venta en este tiempo se le pregunta al servidor si sigue ahí (antes de que la barra diga «Sin conexión»). */
const PREGUNTAR_SERVIDOR_MS = 5000;
/** Lo que se espera su respuesta. */
const ESPERA_LATIDO_MS = 5000;
/** El servidor contesta, pero en todo este tiempo no salió nada: algo se atascó, y se abren conexiones nuevas de todos modos. */
const ATASCO_MS = 5 * 60000;
let ultimoReintento = 0;
let ultimaPregunta = 0;
let preguntando = false;

/**
 * Hay ventas por enviar y lleva un rato sin salir ninguna. Puede ser que el servidor no
 * conteste (hay wifi pero no internet, o el internet volvió y las conexiones abiertas se
 * quedaron mudas), o que conteste y la venta espere su turno detrás de mucha cola: al
 * volver el internet tras horas, cada venta confirmada manda además sus existencias,
 * renglón por renglón. Se le pregunta al servidor (servidorVivo):
 *  - no contesta: cada REINTENTO_ENVIO_MS se le pide a Firestore que abra conexiones
 *    nuevas (reconectarServidor); así, cuando el internet vuelve, lo pendiente sale en
 *    medio minuto aunque nadie recargue la caja. Sin wifi no hace falta: el navegador
 *    avisa cuando vuelve y Firestore reconecta solo;
 *  - contesta: la cola va saliendo. La barra dice «Enviando…», se puede pedir una
 *    autorización y la conexión NO se toca: cortarla con escrituras en camino hace que
 *    se manden otra vez, y las de existencias (increment) se aplicarían dos veces.
 */
function vigilarEnvios() {
  if (preguntando || estado.pantalla !== 'venta' || !navigator.onLine || estado.pendientes === 0 || estado.sinAvanceDesde === null) return;
  const ahora = Date.now();
  if (ahora - Math.max(estado.sinAvanceDesde, ultimaPregunta) < PREGUNTAR_SERVIDOR_MS) return;
  preguntando = true;
  ultimaPregunta = ahora;
  servidorVivo(ESPERA_LATIDO_MS).then((vivo) => {
    const sinAvance = estado.sinAvanceDesde;
    if (sinAvance === null || estado.pendientes === 0 || estado.pantalla !== 'venta') return null; // salió todo mientras se preguntaba
    const parado = Date.now() - Math.max(sinAvance, ultimoReintento);
    if (vivo) {
      ultimoLatido = Date.now();
      pintarRed();
      if (parado < ATASCO_MS) return null;
    } else if (!navigator.onLine || parado < REINTENTO_ENVIO_MS) {
      return null;
    }
    ultimoReintento = Date.now();
    return reconectarServidor();
  }).catch((error) => console.warn('No se pudo reabrir la conexión con el servidor', error?.code ?? error))
    .finally(() => { preguntando = false; });
}

/**
 * Espera a que la cola de la sesión quede vacía, lo que tarde. Cada REINTENTO_ENVIO_MS mira
 * si el servidor contesta: si no, abre conexiones nuevas (el internet pudo volver con las
 * viejas mudas); si contesta, la cola va saliendo y la conexión no se toca (ver
 * vigilarEnvios), salvo que lleve ATASCO_MS contestando sin terminar.
 */
async function esperarColaVacia() {
  let contestando = 0; // vueltas seguidas con el servidor contestando y la cola sin vaciarse
  while (!await esperarEnvios(REINTENTO_ENVIO_MS)) {
    if (!navigator.onLine) {
      contestando = 0;
      continue;
    }
    const vivo = await servidorVivo(ESPERA_LATIDO_MS);
    contestando = vivo ? contestando + 1 : 0;
    if (vivo && contestando * REINTENTO_ENVIO_MS < ATASCO_MS) continue;
    contestando = 0;
    await reconectarServidor().catch(() => {});
  }
}

function pintarRed() {
  const enLinea = hayConexion();
  const pendientes = estado.pantalla === 'venta' ? estado.pendientes : 0;
  let clave = 'en-linea';
  let texto = tx('En línea');
  if (!enLinea) {
    clave = 'sin-conexion';
    texto = pendientes ? tx('Sin conexión · {n} por enviar', { n: pendientes }) : tx('Sin conexión');
  } else if (pendientes) {
    clave = 'enviando';
    texto = tx('Enviando {n}…', { n: pendientes });
  }
  // Se llama cada segundo (tic): solo se toca la pantalla si cambió algo.
  if ($('barra-estado').dataset.estado !== clave) $('barra-estado').dataset.estado = clave;
  if ($('barra-estado-texto').textContent !== texto) $('barra-estado-texto').textContent = texto;
}

const formatoFechaLarga = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

let minutoZona = -1;

function tic() {
  const ahora = new Date();
  const hhmm = hora(ahora.getTime());
  $('barra-reloj').textContent = hhmm;
  $('acceso-reloj').textContent = hhmm;
  const fecha = formatoFechaLarga.format(ahora);
  $('acceso-fecha').textContent = fecha.charAt(0).toUpperCase() + fecha.slice(1);
  // Una vez por minuto: Windows puede cambiar la zona a media jornada.
  const minuto = Math.floor(ahora.getTime() / 60000);
  if (minuto !== minutoZona) {
    minutoZona = minuto;
    pintarZona();
  }
  vigilarReloj();
  vigilarTeclado();
  pintarBotonCliente(); // por si cerraron la ventana de la pantalla del cliente
  pintarRed(); // «Sin conexión» aparece al cumplirse la espera, sin que llegue otro aviso
  vigilarEnvios();
}

/** Date.now() − performance.now(): no cambia mientras nadie mueva el reloj de la computadora. */
let marcaReloj = null;

/** Si alguien cambia la hora de la computadora con la caja abierta, se vuelve a medir contra el servidor. */
function vigilarReloj() {
  const marca = Date.now() - performance.now();
  const salto = marcaReloj !== null && Math.abs(marca - marcaReloj) > 60_000;
  marcaReloj = marca;
  if (!salto) return;
  if (auth.currentUser) {
    revisarReloj().then((aviso) => {
      if (aviso && estado.pantalla === 'venta') avisar(aviso, 'error', 0);
    });
  } else {
    // Sin sesión no se puede medir: se borra lo medido (al entrar se mide otra vez).
    estado.relojDesfase = null;
    pintarZona();
  }
}

let midiendoReloj = null;

/**
 * Mide el reloj de la computadora contra el del servidor (necesita sesión y
 * conexión; si no se puede, queda «no se sabe» y no se detiene nada).
 * @returns {Promise<string|null>} el aviso si el reloj está mal, o null
 */
function revisarReloj() {
  midiendoReloj ??= desfaseReloj()
    .then((desfase) => {
      estado.relojDesfase = desfase;
      pintarZona();
      return avisoReloj(desfase);
    })
    .finally(() => { midiendoReloj = null; });
  return midiendoReloj;
}

/**
 * Con el reloj mal el servidor rechaza ventas, movimientos y cierres (y se
 * perderían): no se cobra ni se registra nada hasta que se corrija. Antes de
 * negarse se mide otra vez, por si ya lo corrigieron.
 */
async function exigirRelojBien() {
  if (!relojMal(estado.relojDesfase)) return;
  const aviso = await revisarReloj();
  if (aviso) throw fallo(aviso);
}

/**
 * Si la computadora no tiene la hora de Ontario, los recibos, el corte y los reportes salen con
 * otra hora (pasó: una apertura a las 15:18 se imprimió a las 12:18). Se avisa en el acceso y el
 * reloj de la barra se pinta de amarillo.
 */
function pintarZona() {
  const zona = avisoZona();
  const horaMal = avisoReloj(estado.relojDesfase);
  const aviso = horaMal ?? zona;
  const p = $('acceso-zona');
  p.hidden = !aviso;
  p.textContent = aviso ?? '';
  if (horaMal) p.dataset.tipo = 'reloj';
  else delete p.dataset.tipo;
  const reloj = $('barra-reloj');
  if (zona) reloj.dataset.zona = 'distinta';
  else delete reloj.dataset.zona;
  if (horaMal) reloj.dataset.reloj = 'mal';
  else delete reloj.dataset.reloj;
  if (aviso) reloj.title = aviso;
  else reloj.removeAttribute('title');
}

// ===================================================================== asignar la computadora a una caja

/** `renovar`: la caja ya estaba asignada pero le falta la clave para entrar solo con el NIP. */
function mostrarConfigurar({ renovar = false } = {}) {
  detenerVenta();
  mostrar('configurar');
  $('form-configurar').hidden = false;
  $('config-cajas').hidden = true;
  $('config-mensaje').hidden = true;
  $('config-secreto').value = '';
  $('config-titulo').textContent = renovar ? tx('Un administrador debe configurar esta caja otra vez') : tx('Esta computadora todavía no es una caja');
  $('config-nota').textContent = renovar
    ? tx('Ahora cada colaborador entra solo con su NIP. Para eso, un administrador entra aquí una vez y elige la caja (puede ser la misma).')
    : tx('Un administrador la asigna a una de las cajas dadas de alta en el back office (Cajas). Solo se hace una vez por computadora; después cada colaborador entra solo con su NIP.');
  $('config-identificador').focus();
}

function mensajeConfigurar(texto, tipo = 'error') {
  const m = $('config-mensaje');
  m.hidden = !texto;
  m.textContent = texto ?? '';
  if (tipo === 'error') delete m.dataset.tipo;
  else m.dataset.tipo = tipo;
}

async function configurar(evento) {
  evento.preventDefault();
  const boton = $('config-entrar');
  mensajeConfigurar(null);
  boton.disabled = true;
  boton.textContent = tx('Comprobando…');
  try {
    const { personal } = await iniciarSesion($('config-identificador').value, $('config-secreto').value);
    if (personal.rol !== 'admin') {
      await cerrarSesionSilenciosa();
      throw fallo(tx('Solo un administrador puede asignar esta computadora a una caja.'));
    }
    // La clave de caja queda en el equipo: con ella, cada quien entra solo con su NIP.
    local.guardarClaveCaja(await obtenerClaveCaja(personal.usuario));
    const cajas = (await listarCajas()).filter((c) => c.activo);
    if (cajas.length === 0) {
      await cerrarSesionSilenciosa();
      mensajeConfigurar(tx('No hay cajas activas. Da de alta las cajas en el back office (Cajas) y vuelve aquí.'), 'aviso');
      return;
    }
    const nombres = new Map();
    for (const id of new Set(cajas.map((c) => c.tienda))) nombres.set(id, (await leerTienda(id).catch(() => null))?.nombre ?? id);
    const contenedor = $('config-cajas');
    contenedor.replaceChildren(
      h('p', { class: 'tarjeta-pos__nota', style: 'grid-column: 1 / -1; margin: 0', text: tx('¿Qué caja es esta computadora?') }),
      ...cajas.map((caja) => h('button', {
        type: 'button',
        onclick: () => asignar(caja, nombres.get(caja.tienda)),
      }, h('strong', { text: caja.nombre }), h('span', { text: nombres.get(caja.tienda) }),
      h('small', { text: caja.turnoActual ? tx('Turno abierto: {nombre}', { nombre: caja.turnoCajeroNombre }) : tx('Libre') }))),
    );
    $('form-configurar').hidden = true;
    contenedor.hidden = false;
    contenedor.querySelector('button')?.focus();
  } catch (error) {
    mensajeConfigurar(mensajeDe(error));
  } finally {
    boton.disabled = false;
    boton.textContent = tx('Continuar');
    $('config-secreto').value = '';
  }
}

async function asignar(caja, tiendaNombre) {
  estado.asignacion = { id: caja.id, nombre: caja.nombre, numero: caja.numero, tienda: caja.tienda, tiendaNombre: tiendaNombre ?? caja.tienda };
  Object.assign(tableta, { id: null, activa: false, enviado: '' }); // otra caja, otra pantalla del cliente
  local.guardarAsignacion(estado.asignacion);
  await cerrarSesionSilenciosa().catch(() => {});
  mostrarAcceso();
  avisar(tx('Esta computadora quedó asignada a {caja}.', { caja: caja.nombre }), 'ok');
}

/** Si el administrador renombró la caja o la cambió de número, se actualiza lo guardado en el equipo. */
function actualizarAsignacion(caja, tiendaNombre = null) {
  const a = estado.asignacion;
  const nueva = { ...a, nombre: caja.nombre, numero: caja.numero, tienda: caja.tienda, tiendaNombre: tiendaNombre ?? a.tiendaNombre };
  if (JSON.stringify(nueva) !== JSON.stringify(a)) {
    estado.asignacion = nueva;
    local.guardarAsignacion(nueva);
    pintarBarra();
  }
}

// ===================================================================== acceso: abrir o retomar turno

let campoAccesoActivo = null;
let entrando = false;

function mostrarAcceso({ mensaje = null, tipo = 'error' } = {}) {
  detenerVenta();
  estado.personal = null;
  estado.turno = null;
  mostrar('acceso');
  const a = estado.asignacion;
  $('acceso-caja').textContent = a.nombre;
  $('acceso-tienda').textContent = a.tiendaNombre ?? a.tienda;
  estadoAcceso(null);
  pintarZona();
  $('acceso-nip').value = '';
  ocupadoAcceso(false);
  mensajeAcceso(mensaje, tipo);
  $('acceso-nip').focus();
}

function mensajeAcceso(texto, tipo = 'error') {
  const m = $('acceso-mensaje');
  m.hidden = !texto;
  m.textContent = texto ?? '';
  if (tipo === 'error') delete m.dataset.tipo;
  else m.dataset.tipo = tipo;
}

function estadoAcceso(texto, tipo = '') {
  const p = $('acceso-estado');
  p.hidden = !texto;
  p.textContent = texto ?? '';
  p.dataset.tipo = tipo;
}

function ocupadoAcceso(ocupado, texto = tx('Entrar')) {
  const boton = $('acceso-entrar');
  boton.disabled = ocupado;
  boton.textContent = ocupado ? texto : tx('Entrar');
  $('acceso-nip').disabled = ocupado;
}

const CREDENCIAL_INCORRECTA = new Set(['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-login-credentials', 'caja/nip-incorrecto']);

/** Lo que se espera a que el servidor conteste antes de intentar entrar (con internet contesta en décimas de segundo). */
const ESPERA_ENTRAR_MS = 5000;
/** Y la segunda pregunta, ya con conexiones nuevas. */
const ESPERA_ENTRAR_SEGUNDA_MS = 4000;

/**
 * Entrar pasa por el servidor: la cuenta, la caja y el turno. Con wifi pero sin internet las
 * peticiones no fallan, se quedan esperando, y cada intento dejaba la caja 40 s en «Entrando…».
 * Antes de intentarlo se pregunta si el servidor contesta. Si no contesta a la primera puede que
 * el internet acabe de volver y Firestore siga esperando su turno para reconectar: se abren
 * conexiones nuevas y se pregunta otra vez.
 */
async function servidorListoParaEntrar() {
  const cajaId = estado.asignacion?.id;
  if (!cajaId) return true; // sin caja asignada no hay a quién preguntar: que lo diga el intento de entrar
  if (await servidorContesta(cajaId, ESPERA_ENTRAR_MS)) return true;
  if (!navigator.onLine) return false;
  await reconectarServidor().catch(() => {});
  return servidorContesta(cajaId, ESPERA_ENTRAR_SEGUNDA_MS);
}

/** Entrar solo con el NIP: la clave de la caja dice de quién es (js/nip.js). */
async function entrar() {
  if (entrando) return;
  const nip = $('acceso-nip').value.trim();
  if (!esNIP(nip)) {
    mensajeAcceso(tx('Escribe tu NIP de 6 dígitos.'));
    $('acceso-nip').focus();
    return;
  }
  const clave = local.leerClaveCaja();
  if (!claveCajaValida(clave)) {
    mostrarConfigurar({ renovar: true });
    return;
  }
  entrando = true;
  mensajeAcceso(null);
  ocupadoAcceso(true, tx('Entrando…'));
  let enVenta = false;
  try {
    if (!await servidorListoParaEntrar()) throw fallo(tx('Sin conexión: para entrar se necesita internet.'));
    const { personal } = await iniciarSesionConNip(nip, clave);
    estado.personal = personal;
    enVenta = await prepararTurno(personal, nip);
  } catch (error) {
    registrarError(error);
    mensajeAcceso(CREDENCIAL_INCORRECTA.has(String(error?.code ?? '')) ? tx('NIP incorrecto.') : mensajeDe(error));
  } finally {
    entrando = false;
    if (!enVenta) {
      await esperarEnviosAntesDeSalir();
      await cerrarSesionSilenciosa().catch(() => {});
      estado.personal = null;
      ocupadoAcceso(false);
      $('acceso-nip').value = '';
      $('acceso-nip').focus();
    }
  }
}

/** Después de entrar: retoma el turno propio, abre uno nuevo o, si es admin, cierra el de otra persona. */
async function prepararTurno(personal, nip) {
  ocupadoAcceso(true, tx('Revisando la caja…'));
  let caja;
  try {
    caja = await leerCaja(estado.asignacion.id, { servidor: true });
  } catch {
    throw fallo(tx('Sin conexión con el servidor: para abrir o retomar un turno se necesita internet.'));
  }
  if (!caja) throw fallo(tx('Esta caja ya no existe en el back office. Un administrador debe asignar la computadora a otra caja.'));
  if (!caja.activo) throw fallo(tx('{caja} está desactivada en el back office.', { caja: caja.nombre }));
  actualizarAsignacion(caja);
  // Con el reloj mal el servidor rechazaría las ventas: no se abre ni se retoma el turno (el aviso queda bajo el reloj).
  if (await revisarReloj()) throw fallo(tx('El reloj de esta computadora está mal puesto (lee el aviso bajo la hora). Corrígelo y vuelve a entrar.'));

  if (caja.turnoActual) {
    if (caja.turnoCajero === personal.usuario) {
      const turno = await leerTurno(caja.turnoActual);
      if (!turno || turno.estado !== 'abierto') throw fallo(tx('No se pudo recuperar tu turno. Inténtalo de nuevo.'));
      await guardarVerificadorNip(personal, turno, nip);
      await iniciarVenta(turno);
      avisar(tx('Hola de nuevo, {nombre}. Tu turno sigue abierto desde las {hora}.', { nombre: personal.nombre, hora: hora(turno.abiertoEn) }), 'ok');
      return true;
    }
    if (personal.rol === 'admin') {
      await cerrarTurnoAjeno(caja, personal);
      return false;
    }
    estadoAcceso(tx('Turno abierto de {nombre} desde las {hora}.', { nombre: caja.turnoCajeroNombre, hora: hora(caja.turnoDesde) }), 'ocupada');
    throw fallo(tx('La caja está ocupada por {nombre}. Debe cerrar su turno esa persona o un administrador.', { nombre: caja.turnoCajeroNombre }));
  }

  const abiertos = await turnosAbiertosDe(personal.usuario);
  const otro = abiertos.find((t) => t.caja !== caja.id);
  if (otro) throw fallo(tx('Tienes un turno abierto en {caja} desde las {hora}. Ciérralo en esa caja antes de abrir otro.', { caja: otro.cajaNombre, hora: hora(otro.abiertoEn) }));

  const [config, tienda] = await Promise.all([leerConfigPos().catch(() => estado.config), leerTienda(caja.tienda).catch(() => null)]);
  estado.config = config;
  if (tienda) actualizarAsignacion(caja, tienda.nombre);
  const fondo = await pedirFondo({ sugeridoCentavos: config.fondoSugeridoCentavos });
  if (fondo === null) {
    mensajeAcceso(tx('No se abrió el turno.'), 'info');
    return false;
  }
  ocupadoAcceso(true, tx('Abriendo turno…'));
  const turnoId = await abrirTurno({ caja, tienda, personal, fondoCentavos: fondo });
  const turno = await leerTurno(turnoId);
  registrarEvento({ turno, personal, tipo: 'turno_abierto', texto: tEs('Turno abierto con {fondo} de fondo', { fondo: dinero(fondo) }), importeCentavos: fondo });
  await guardarVerificadorNip(personal, turno, nip);
  imprimirSeguro(comprobanteApertura(turno, { tienda, config }));
  await iniciarVenta(turno);
  avisar(tx('Turno abierto con {fondo} de fondo. ¡Buen turno, {nombre}!', { fondo: dinero(fondo), nombre: personal.nombre }), 'ok');
  return true;
}

/** Hash del NIP para poder desbloquear la caja sin conexión (nunca se guarda el NIP). */
async function guardarVerificadorNip(personal, turno, nip) {
  try {
    const verificador = await crearVerificador(nip);
    local.guardarVerificador(turno.caja, { usuario: personal.usuario, turno: turno.id, ...verificador });
  } catch (error) {
    console.warn('No se pudo guardar el verificador del NIP', error);
  }
}

// ===================================================================== venta: arranque y salida

/** Identificador local del ticket: une sus movimientos en vivo (eventos/) en el historial de auditoría. */
const idTicket = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function nuevoTicket() {
  return {
    id: idTicket(),
    turno: estado.turno?.id ?? null,
    lineas: [],
    descuentoTicket: null,
    modo: 'venta',
    ventaOriginal: null,
    autorizacion: null,
    lineasAnuladas: 0,
    lineasAnuladasCentavos: 0,
  };
}

function fallaListener(nombre) {
  return (error) => {
    console.error(`Falló la lectura de ${nombre}`, error);
    if (estado.pantalla === 'venta' && !estado.saliendo) avisar(tx('No se pudo leer {nombre}: {error}', { nombre, error: mensajeDe(error) }), 'error');
  };
}

async function iniciarVenta(turno, { bloqueada = false } = {}) {
  detenerVenta();
  cola = Promise.resolve();
  estado.turno = turno;
  estado.cerrando = false;
  estado.cerradoFuera = false;
  estado.saliendo = false;
  const guardado = local.leerTicket(turno.caja);
  estado.ticket = guardado?.turno === turno.id && Array.isArray(guardado.lineas) ? { ...nuevoTicket(), ...guardado } : nuevoTicket();
  // Un ticket guardado sin líneas es un ticket nuevo: lleva otro id. La venta lleva el id de su ticket, y la
  // copia guardada puede ser vieja (un apagón antes de que el navegador guardara lo último, u otra ventana de
  // la caja): con el id de antes, al cobrar al siguiente cliente la caja creería que ese ticket ya está cobrado.
  if (!estado.ticket.lineas.length) estado.ticket.id = idTicket();
  estado.seleccion = null;
  estado.entrada = '';
  estado.multiplicador = null;
  estado.cobrado = null;
  estado.ultimaVenta = null;
  $('ticket-cobrado').hidden = true;

  const yo = estado.personal.usuario;
  const s = estado.suscripciones;
  s.push(observarConfigPos((config) => {
    estado.config = config;
    pintarDepartamentos();
    pintarTicket();
  }, fallaListener(tx('la configuración'))));
  s.push(observarTienda(turno.tienda, (tienda) => {
    estado.tienda = tienda;
  }, fallaListener(tx('la tienda'))));
  s.push(observarCaja(turno.caja, (caja, meta) => {
    estado.caja = caja;
    if (caja && !meta.pendiente && !meta.desdeCache && caja.turnoActual !== turno.id) turnoCerradoFuera();
  }, fallaListener(tx('la caja'))));
  s.push(observarTurno(turno.id, (t, meta) => {
    if (!t) return;
    estado.turno = t;
    if (t.estado === 'cerrado' && !meta.pendiente) turnoCerradoFuera();
  }, fallaListener(tx('el turno'))));
  s.push(observarVentasDeTurno(turno.id, yo, (ventas, { pendientes, desdeCache }) => {
    const antes = estado.pendientes;
    const seEnviaron = antes > 0 && pendientes === 0;
    estado.ventas = ventas;
    estado.pendientes = pendientes;
    asegurarFolio(ventas);
    if (!desdeCache) estado.sinServidorDesde = null;
    else estado.sinServidorDesde ??= Date.now();
    if (pendientes === 0) estado.sinAvanceDesde = null;
    else if (pendientes < antes || estado.sinAvanceDesde === null) estado.sinAvanceDesde = Date.now();
    pintarRed();
    if (seEnviaron) revisarSalidas(); // volvió la conexión: salen las existencias de lo vendido antes de recargar
  }, fallaListener(tx('las ventas del turno'))));
  s.push(observarMovimientosDeTurno(turno.id, yo, (movimientos) => {
    estado.movimientos = movimientos;
  }, fallaListener(tx('los movimientos de efectivo'))));
  s.push(observarCatalogo(({ catalogo, desdeCache }) => {
    estado.catalogo = catalogo;
    if (!desdeCache || catalogo.size > 0) estado.catalogoListo = true;
    reindexar();
  }, fallaListener(tx('el catálogo'))));
  // Existencias de la tienda: para saber a qué productos les toca descontar lo vendido. Si no se pueden leer, no se descuenta (sin avisar: la venta no depende de esto).
  estado.existencias = null;
  s.push(observarExistencias(turno.tienda, (lista) => {
    estado.existencias = new Map(lista.map((e) => [e.producto, e]));
  }, () => {
    estado.existencias = null;
  }));

  mostrar('venta');
  pintarDepartamentos();
  pintarTicket();
  pintarEntrada();
  revisarTableta();
  revisarSalidas();
  revisarTicketGuardado();
  if (bloqueada) bloquear();
}

/** El consecutivo del día no se queda por detrás de lo ya vendido en este turno (ver local.asegurarNumero). */
function asegurarFolio(ventas) {
  const turno = estado.turno;
  if (!turno) return;
  const hoy = claveDia();
  let mayor = 0;
  for (const v of ventas) {
    if (v.dia === hoy && v.caja === turno.caja && v.numero > mayor) mayor = v.numero;
  }
  if (mayor) local.asegurarNumero(turno.caja, hoy, mayor);
}

/**
 * Al abrir la caja: ¿el ticket que quedó guardado en el equipo ya estaba cobrado? Pasa
 * si la computadora se apagó justo al cobrar (la venta ya estaba en el disco y el
 * ticket aún no se había quitado) o si se apagó de golpe y el navegador no alcanzó a
 * guardar que el ticket se cerró. La venta lleva el id de su ticket: basta buscarla.
 */
async function revisarTicketGuardado() {
  const t = estado.ticket;
  if (!t?.lineas.length) return;
  const venta = await leerDeEquipo('ventas', t.id);
  if (venta && estado.ticket === t) soltarTicketCobrado(venta);
}

/** El ticket en pantalla ya está cobrado: se quita (no se cobra dos veces) y queda a la vista su venta, para reimprimir el recibo. */
function soltarTicketCobrado(venta) {
  estado.ticket = nuevoTicket();
  estado.seleccion = null;
  estado.ultimaVenta = venta;
  cambio();
  mostrarCobrado(venta);
  pintarEntrada();
  avisar(tx('El ticket que estaba en pantalla ya se había cobrado ({folio}): no se cobra otra vez. Si falta el recibo, reimprímelo.', { folio: venta.folio }), 'info', 0);
}

function detenerVenta() {
  for (const dejar of estado.suscripciones.splice(0)) {
    try {
      dejar();
    } catch {
      // ya detenido
    }
  }
  estado.catalogo = new Map();
  estado.catalogoListo = false;
  estado.existencias = null;
  estado.porUPC = new Map();
  estado.porPLU = new Map();
  estado.ventas = [];
  estado.movimientos = [];
  estado.pendientes = 0;
  estado.sinServidorDesde = null;
  estado.sinAvanceDesde = null;
  estado.sugerencias = [];
  document.getElementById('dlg-bloqueo')?.remove();
  estado.bloqueada = false;
}

/** Cierra la sesión y vuelve a la pantalla de acceso. Con `turnoCerrado` borra lo local del turno. */
async function salir({ turnoCerrado = false, mensaje = null, tipo = 'info' } = {}) {
  if (estado.saliendo) return;
  estado.saliendo = true;
  const cajaId = estado.asignacion?.id;
  // La tableta del cliente queda en «Caja cerrada» ahora, que aún hay sesión para escribirle.
  await Promise.race([publicarTableta({ inmediato: true, cerrada: true }), new Promise((listo) => { setTimeout(listo, 2500); })]);
  detenerVenta();
  if (turnoCerrado && cajaId) {
    local.borrarTicket(cajaId);
    local.borrarEspera(cajaId);
    local.borrarVerificador(cajaId);
  }
  await esperarEnviosAntesDeSalir();
  try {
    await cerrarSesionSilenciosa();
  } catch {
    // sin sesión
  }
  estado.personal = null;
  estado.turno = null;
  estado.ticket = null;
  estado.cerrando = false;
  mostrarAcceso({ mensaje, tipo });
  estado.saliendo = false;
}

/**
 * Antes de cerrar la sesión: si quedan ventas, movimientos o el cierre sin
 * llegar al servidor (sin internet), la caja espera aquí a que se envíen, con la
 * pantalla de entrada bloqueada. Firestore guarda la cola de cada persona aparte:
 * con la sesión cerrada se quedarían en esta computadora hasta que esa misma
 * persona volviera a entrar aquí, y el turno seguiría abierto en el servidor.
 * Nadie pierde nada esperando: sin conexión tampoco se puede abrir un turno.
 */
async function esperarEnviosAntesDeSalir() {
  if (!auth.currentUser) return;
  await vaciarColaAntesDeSalir(1500, tx('Quedan ventas o movimientos por enviar al servidor (no hay internet). No apagues ni cierres esta computadora y revisa la conexión: en cuanto se envíen, la caja queda lista para entrar.'));
  // El servidor ya tiene las ventas: lo que sacaron de las existencias se manda ahora, con esta misma
  // sesión. Tras horas sin internet son muchos renglones: también se espera a que salgan (con la sesión
  // cerrada se quedarían en esta computadora hasta que esa persona volviera a entrar aquí).
  await revisarSalidas();
  await vaciarColaAntesDeSalir(4000, tx('Enviando al servidor lo que quedó pendiente. No apagues ni cierres esta computadora: en cuanto termine, la caja queda lista para entrar.'));
}

/** Si en `graciaMs` la cola no quedó vacía, la pantalla de entrada espera bloqueada, con ese aviso, a que se envíe todo. */
async function vaciarColaAntesDeSalir(graciaMs, aviso) {
  if (await esperarEnvios(graciaMs)) return;
  mostrar('acceso');
  const a = estado.asignacion;
  if (a) {
    $('acceso-caja').textContent = a.nombre;
    $('acceso-tienda').textContent = a.tiendaNombre ?? a.tienda;
  }
  ocupadoAcceso(true, tx('Enviando…'));
  estadoAcceso(aviso, 'enviando');
  // Mientras no termine de enviarse: si el servidor no contesta, cada rato se abren conexiones nuevas.
  await esperarColaVacia();
  estadoAcceso(null);
}

/** El turno se cerró desde otro lugar (un administrador, desde el back office o desde otra caja). */
async function turnoCerradoFuera() {
  if (estado.cerrando || estado.cerradoFuera || estado.saliendo || estado.pantalla !== 'venta') return;
  estado.cerradoFuera = true;
  for (const dialogo of document.querySelectorAll('dialog[open]')) {
    dialogo.close();
    dialogo.remove();
  }
  estado.bloqueada = false;
  // Lo que aún no llegaba al servidor al cerrarse el turno no entra en su corte: que el admin lo revise.
  const sinEnviar = estado.pendientes;
  await informar({
    titulo: tx('Tu turno fue cerrado'),
    texto: sinEnviar > 0
      ? tx('Un administrador cerró tu turno en esta caja. Quedaban {n} venta(s) por enviar al servidor: avisa al administrador para que revise el corte con «Verificar contra las ventas» (Turnos).', { n: sinEnviar })
      : tx('Un administrador cerró tu turno en esta caja. Las ventas que hiciste quedaron registradas en su corte.'),
    nota: tx('Para seguir vendiendo, entra de nuevo y abre un turno nuevo.'),
  });
  await salir({ turnoCerrado: true });
}

// ===================================================================== catálogo

const indicesBusqueda = new WeakMap();

function indiceDe(producto) {
  let indice = indicesBusqueda.get(producto);
  if (!indice) {
    indice = {
      palabras: [...palabras(producto.nombre), ...palabras(producto.marca)],
      codigos: [producto.upc, producto.plu].filter((c) => typeof c === 'string' && c !== ''),
    };
    indicesBusqueda.set(producto, indice);
  }
  return indice;
}

let indicePendiente = false;

function reindexar() {
  indicePendiente = true;
  setTimeout(asegurarIndices, 30);
}

function asegurarIndices() {
  if (!indicePendiente) return;
  indicePendiente = false;
  const porUPC = new Map();
  const porPLU = new Map();
  for (const p of estado.catalogo.values()) {
    if (p.upc) {
      if (!porUPC.has(p.upc)) porUPC.set(p.upc, []);
      porUPC.get(p.upc).push(p);
    }
    if (p.plu) {
      if (!porPLU.has(p.plu)) porPLU.set(p.plu, []);
      porPLU.get(p.plu).push(p);
    }
  }
  estado.porUPC = porUPC;
  estado.porPLU = porPLU;
  if (estado.entrada) pintarEntrada();
}

/** Entre varios productos con el mismo código: el activo y de esta tienda. */
function elegirDeTienda(lista) {
  if (!lista?.length) return null;
  const tienda = estado.turno?.tienda;
  const orden = [...lista].sort((a, b) => (a.activo === false) - (b.activo === false) || deLaTienda(b, tienda) - deLaTienda(a, tienda));
  return orden[0];
}

function buscarEnCatalogo(consulta, maximo = 8) {
  const terminos = palabras(consulta);
  if (terminos.length === 0) return [];
  const tienda = estado.turno?.tienda;
  const encontrados = [];
  for (const p of estado.catalogo.values()) {
    const { palabras: w, codigos } = indiceDe(p);
    if (terminos.every((t) => w.some((x) => x.startsWith(t)) || codigos.some((c) => c.startsWith(t)))) encontrados.push(p);
  }
  const puntaje = (p) => (p.activo === false ? 4 : 0) + (deLaTienda(p, tienda) ? 0 : 2) + (indiceDe(p).palabras[0]?.startsWith(terminos[0]) ? 0 : 1);
  return encontrados
    .sort((a, b) => puntaje(a) - puntaje(b) || String(a.nombre).localeCompare(String(b.nombre), 'es'))
    .slice(0, maximo);
}

/** Producto por PLU, código de barras (también etiqueta de balanza) o nombre. */
async function encontrarProducto(texto) {
  asegurarIndices();
  const limpio = String(texto ?? '').trim();
  if (/^\d{4,5}$/.test(limpio)) return elegirDeTienda(estado.porPLU.get(limpio));
  if (/^\d+$/.test(limpio)) {
    let upc;
    try {
      upc = normalizarUPC(limpio);
    } catch {
      return null;
    }
    let producto = elegirDeTienda(estado.porUPC.get(upc));
    if (!producto && !estado.catalogoListo) producto = elegirDeTienda(await buscarPorUPC(upc).catch(() => []));
    if (producto) return producto;
    const balanza = interpretarCodigoBalanza(upc);
    for (const plu of balanza?.plus ?? []) {
      const deBalanza = elegirDeTienda(estado.porPLU.get(plu));
      if (deBalanza) return deBalanza;
    }
    return null;
  }
  return buscarEnCatalogo(limpio, 1)[0] ?? null;
}

// ===================================================================== línea de entrada (teclado y escáner)

/** "499" → 499 ¢ (centavos implícitos, como en una registradora); "4.99" → 499. */
function precioDeTexto(texto) {
  const limpio = String(texto ?? '').trim();
  if (/^\d{1,7}$/.test(limpio)) return Number.parseInt(limpio, 10);
  if (/^\d{0,5}\.\d{0,2}$/.test(limpio) && limpio !== '.') {
    try {
      return centavosDesdeTexto(limpio.startsWith('.') ? `0${limpio}` : limpio);
    } catch {
      return null;
    }
  }
  return null;
}

function escribir(caracter) {
  if (estado.cobrado) ocultarCobrado();
  if (caracter === '*' || caracter === '×' || ((caracter === 'x' || caracter === 'X') && /^\d{1,3}$/.test(estado.entrada))) {
    fijarMultiplicador();
    return;
  }
  if (estado.entrada.length >= 40) return;
  if (caracter === ' ' && estado.entrada === '') return;
  estado.entrada += caracter;
  estado.sugerenciaActiva = 0;
  pintarEntrada();
}

function fijarMultiplicador() {
  const texto = estado.entrada.trim();
  if (!/^\d{1,3}$/.test(texto) || Number(texto) < 1) {
    errorCaja(tx('Para multiplicar, escribe la cantidad (1 a 999) y luego toca ×.'));
    return;
  }
  estado.multiplicador = Number(texto);
  estado.entrada = '';
  pintarEntrada();
}

function borrarCaracter() {
  if (estado.entrada) estado.entrada = estado.entrada.slice(0, -1);
  else estado.multiplicador = null;
  pintarEntrada();
}

function limpiarEntrada({ multiplicador = true } = {}) {
  estado.entrada = '';
  if (multiplicador) estado.multiplicador = null;
  estado.sugerencias = [];
  estado.sugerenciaActiva = 0;
  pintarEntrada();
}

function tomarMultiplicador() {
  const m = estado.multiplicador;
  estado.multiplicador = null;
  pintarEntrada();
  return m;
}

function pintarEntrada() {
  const texto = estado.entrada;
  $('entrada-texto').textContent = texto;
  const pista = $('entrada-pista');
  pista.hidden = texto !== '';
  const devolucion = estado.ticket?.modo === 'devolucion';
  pista.textContent = estado.multiplicador
    ? tx('Escanea el producto: se agregará {n} veces', { n: estado.multiplicador })
    : devolucion ? tx('Escanea el artículo que regresa el cliente') : tx('Escanea, o escribe código, PLU o nombre');
  $('entrada').classList.toggle('entrada--activa', texto !== '' || estado.multiplicador !== null);
  const mult = $('entrada-multiplicador');
  mult.hidden = estado.multiplicador === null;
  mult.textContent = estado.multiplicador ? `${estado.multiplicador} ×` : '';
  const monto = $('entrada-monto');
  const precio = texto.length <= 7 ? precioDeTexto(texto) : null;
  monto.hidden = precio === null || precio === 0;
  if (!monto.hidden) monto.textContent = tx('Depto. {precio}', { precio: dinero(precio) });
  const conLetras = /[a-zñáéíóúü]/i.test(texto);
  estado.sugerencias = conLetras && texto.trim().length >= 2 ? buscarEnCatalogo(texto, 8) : [];
  if (estado.sugerenciaActiva >= estado.sugerencias.length) estado.sugerenciaActiva = 0;
  pintarSugerencias();
}

function pintarSugerencias() {
  const caja = $('sugerencias');
  if (estado.sugerencias.length === 0) {
    caja.hidden = true;
    caja.replaceChildren();
    return;
  }
  caja.hidden = false;
  caja.replaceChildren(...estado.sugerencias.map((p, i) => h('button', {
    type: 'button',
    class: 'sugerencia',
    role: 'option',
    'aria-selected': String(i === estado.sugerenciaActiva),
    dataset: { indice: String(i) },
  }, nombreConPresentacion(p), h('small', { text: detalleProducto(p) || ' ' }), h('strong', { text: precioProducto(p) }))));
}

function procesarEntrada() {
  const texto = estado.entrada.trim();
  if (texto === '') {
    if (estado.cobrado) ocultarCobrado();
    else if (estado.multiplicador) errorCaja(tx('Escanea o escribe el producto que quieres multiplicar.'));
    return;
  }
  if (/[a-zñáéíóúü]/i.test(texto)) {
    const elegido = estado.sugerencias[estado.sugerenciaActiva];
    if (!elegido) {
      errorCaja(tx('No hay productos que coincidan con «{texto}».', { texto }));
      return;
    }
    limpiarEntrada({ multiplicador: false });
    encolar(() => agregarProducto(elegido));
    return;
  }
  limpiarEntrada({ multiplicador: false });
  if (!/^\d+$/.test(texto)) {
    errorCaja(precioDeTexto(texto) !== null
      ? tx('Para vender por departamento, escribe el precio y toca el departamento.')
      : tx('«{texto}» no es un código válido.', { texto }));
    return;
  }
  encolar(() => procesarCodigo(texto));
}

async function procesarCodigo(texto) {
  asegurarIndices();
  if (texto.length <= 5) {
    const producto = elegirDeTienda(estado.porPLU.get(texto));
    if (producto) return agregarProducto(producto);
    if (texto.length >= 4) throw fallo(tx('No hay ningún producto con el PLU {plu}.', { plu: texto }));
    throw fallo(tx('Para vender por departamento, escribe el precio y toca el departamento.'));
  }
  const folio = folioDesdeTexto(texto);
  const ventaFolio = folio ? estado.ventas.find((v) => v.folio === folio) : null;
  let upc;
  try {
    upc = normalizarUPC(texto);
  } catch {
    if (ventaFolio) return verTicket(ventaFolio);
    if (folio) throw fallo(tx('El ticket {folio} no es de este turno. Para una devolución usa Devolución (F8).', { folio }));
    throw fallo(tx('Código no válido ({codigo}). Vuelve a escanearlo.', { codigo: texto }));
  }
  let producto = elegirDeTienda(estado.porUPC.get(upc));
  if (!producto && !estado.catalogoListo) producto = elegirDeTienda(await buscarPorUPC(upc).catch(() => []));
  if (producto) return agregarProducto(producto);
  if (ventaFolio) return verTicket(ventaFolio);
  const balanza = interpretarCodigoBalanza(upc);
  if (balanza) {
    for (const plu of balanza.plus) {
      const deBalanza = elegirDeTienda(estado.porPLU.get(plu));
      if (deBalanza) return agregarProducto(deBalanza, { precioEtiqueta: balanza.precioCentavos, upc });
    }
    return venderSinCatalogo(upc, balanza.precioCentavos);
  }
  return venderSinCatalogo(upc);
}

// ===================================================================== ticket: agregar y modificar líneas

function calcular(ticket = estado.ticket) {
  return calcularTicket(ticket.lineas, { descuentoTicket: ticket.descuentoTicket, tasaImpuestoBP: estado.config.tasaImpuestoBP });
}

/** Guarda el ticket en el equipo y vuelve a pintar. */
function cambio() {
  if (estado.turno && estado.ticket) local.guardarTicket(estado.turno.caja, { ...estado.ticket, turno: estado.turno.id });
  pintarTicket();
  cronometrar('ticketPintado');
}

// ---------------------------------------------------------------- pantalla del cliente

/**
 * Canal con la pantalla del cliente (caja/cliente.html, js/cliente.js) abierta
 * en esta misma computadora: en cada cambio del ticket, del cobro o de la
 * pantalla de la caja se le manda lo que debe ver el cliente, y cada
 * LATIDO_MS otra vez (así sabe que la caja sigue abierta). Si no hay pantalla
 * del cliente abierta, nadie escucha y no pasa nada.
 */
const canalCliente = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CANAL_CLIENTE) : null;
let cobroCliente = null; // lo que muestra el diálogo de cobro mientras está abierto
let ultimaCliente = null; // id de la última línea agregada o cambiada: la pantalla la muestra en grande

function estadoParaCliente({ cerrada = false } = {}) {
  const base = {
    tienda: estado.tienda?.nombre ?? estado.turno?.tiendaNombre ?? estado.asignacion?.tiendaNombre ?? '',
    caja: estado.asignacion?.nombre ?? '',
    atiende: estado.personal?.nombre ?? null,
    config: estado.config,
  };
  if (cerrada || estado.pantalla !== 'venta' || !estado.turno || !estado.ticket) return estadoCliente({ ...base, fase: 'cerrada' });
  const t = estado.ticket;
  if (t.lineas.length === 0) {
    return estado.cobrado ? estadoCliente({ ...base, fase: 'cobrado', venta: estado.cobrado }) : estadoCliente({ ...base, fase: 'libre' });
  }
  return estadoCliente({ ...base, fase: cobroCliente ? 'cobro' : 'venta', ticket: t, calculo: calcular(), ultima: ultimaCliente, cobro: cobroCliente });
}

function avisarCliente() {
  if (canalCliente) {
    try {
      canalCliente.postMessage({ tipo: 'estado', estado: estadoParaCliente() });
    } catch (error) {
      console.warn('No se pudo avisar a la pantalla del cliente', error);
    }
  }
  publicarTableta();
}

/**
 * Tableta del cliente (pantallas/{huella} en Firestore, js/pantalla-remota.js):
 * si un administrador emparejó una tableta con esta caja, lo mismo se le manda
 * por internet. Agrupado (como mucho una escritura cada RETRASO_TABLETA_MS) y
 * solo si cambió: el latido no escribe nada. Sin conexión no se encola nada
 * (lo de hace un rato no le sirve al cliente); al volver la señal se manda lo
 * de ese momento.
 */
const tableta = { id: null, activa: false, enviado: '', temporizador: null, revisando: null };

async function idTableta() {
  if (tableta.id) return tableta.id;
  const clave = local.leerClaveCaja();
  if (!estado.asignacion?.id || !claveCajaValida(clave)) return null;
  tableta.id = await huellaPantalla(clave, estado.asignacion.id);
  return tableta.id;
}

/**
 * ¿Hay una tableta emparejada con esta caja? Al entrar a vender, al abrir
 * «Pantalla del cliente» y, mientras no tiene, cada REVISAR_TABLETA_MS. Con
 * tableta no hace falta mirar: si la desconectan, la siguiente escritura falla.
 */
function revisarTableta() {
  if (tableta.revisando) return tableta.revisando;
  tableta.revisando = (async () => {
    try {
      const id = await idTableta();
      if (!id || !navigator.onLine) return tableta.activa;
      const antes = tableta.activa;
      tableta.activa = await hayTableta(id);
      if (tableta.activa && !antes) {
        tableta.enviado = '';
        publicarTableta();
      }
    } catch (error) {
      console.warn('Pantalla del cliente (tableta)', error?.code ?? error);
    } finally {
      tableta.revisando = null;
    }
    return tableta.activa;
  })();
  return tableta.revisando;
}

function publicarTableta({ inmediato = false, cerrada = false } = {}) {
  if (!tableta.activa || !tableta.id || !estado.personal || !estado.asignacion || !navigator.onLine) return Promise.resolve();
  clearTimeout(tableta.temporizador);
  const enviar = () => {
    if (!tableta.activa || !estado.personal) return Promise.resolve();
    const contenido = estadoParaCliente({ cerrada });
    const firma = JSON.stringify(contenido);
    if (firma === tableta.enviado) return Promise.resolve();
    tableta.enviado = firma;
    return actualizarPantalla(tableta.id, { caja: estado.asignacion.id, cajero: estado.personal.usuario, estado: contenido }).catch((error) => {
      tableta.enviado = '';
      if (error?.code === 'not-found') tableta.activa = false; // un administrador desconectó la tableta
      else console.warn('Pantalla del cliente (tableta)', error?.code ?? error);
    });
  };
  if (inmediato) return enviar();
  tableta.temporizador = setTimeout(enviar, RETRASO_TABLETA_MS);
  return Promise.resolve();
}

window.addEventListener('online', () => {
  tableta.enviado = '';
  publicarTableta();
});
setInterval(() => {
  if (estado.pantalla === 'venta' && !tableta.activa) revisarTableta();
}, REVISAR_TABLETA_MS);

/**
 * La pantalla del cliente en esta computadora (segunda pantalla). La caja la
 * abre sola al abrirse (abrirClienteSola), le presta un gesto para ponerse a
 * pantalla completa (prestarPantallaCompleta) y procesa las teclas que le
 * llegan a ella (teclaDeLaPantalla).
 */
const cliente = {
  ventana: null, // su ventana: la que abrió esta caja o la que avisó por postMessage
  completa: null, // lo último que dijo: true/false; null mientras no se sabe
  intentos: 0, // gestos prestados sin respuesta de pantalla completa (como mucho INTENTOS_COMPLETA)
  presente: false, // contestó por el canal: hay una abierta en esta computadora
  revisada: false, // ya se intentó abrirla sola: el botón de la barra puede mostrarse
  motivo: null, // por qué no se abrió sola: 'permiso' | 'emergentes' | null
  sola: false, // se abrió sola en esta carga: el sitio puede abrir ventanas emergentes
  pantalla: null, // la pantalla del cliente (window.getScreenDetails), si se conoce
  alContestar: null, // mientras la caja espera la respuesta a «quien»
};

if (canalCliente) {
  canalCliente.addEventListener('message', ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.tipo === 'hola' || data.tipo === 'aqui') {
      // Una pantalla recién abierta pide lo de ahora (hola), o contesta que ya está abierta (aqui).
      cliente.presente = true;
      cliente.motivo = null;
      cliente.alContestar?.();
      if (data.tipo === 'hola') avisarCliente();
      pintarBotonCliente();
    } else if (data.tipo === 'pantalla-cerrada') {
      cliente.presente = false;
      cliente.completa = null;
      pintarBotonCliente();
    } else if (data.tipo === 'tecla' && !document.hidden) {
      // De una pantalla que no abrió esta caja (la que la abrió se la pasa directo).
      teclaDeLaPantalla(data);
    }
  });
  setInterval(avisarCliente, LATIDO_MS);
  window.addEventListener('pagehide', () => canalCliente.postMessage({ tipo: 'adios' }));
}

// La pantalla que abrió esta caja dice si está a pantalla completa (y así la caja tiene su ventana),
// o le pasa una tecla que le llegó a ella.
window.addEventListener('message', (e) => {
  if (e.origin !== window.location.origin || !e.source || e.source === window) return;
  const d = e.data;
  if (!d || typeof d !== 'object') return;
  if (d.tipo === 'tecla') {
    teclaDeLaPantalla(d);
    return;
  }
  if (d.tipo !== 'pantalla-cliente') return;
  if (cliente.ventana !== e.source) cliente.intentos = 0;
  cliente.ventana = e.source;
  cliente.presente = true;
  cliente.motivo = null;
  cliente.completa = d.completa === true;
  if (cliente.completa) cliente.intentos = 0;
  pintarBotonCliente();
});

const leerAbrirSola = () => {
  try {
    return localStorage.getItem(CLAVE_ABRIR_SOLA);
  } catch {
    return null;
  }
};
function guardarAbrirSola(si) {
  try {
    localStorage.setItem(CLAVE_ABRIR_SOLA, si ? 'si' : 'no');
  } catch {
    // sin almacenamiento: se queda como estaba
  }
}
const hayDosPantallas = () => window.screen?.isExtended === true;
const abrirSolaAqui = () => abrirSolaActivada(leerAbrirSola()) && hayDosPantallas();
const ventanaClienteAbierta = () => !!cliente.ventana && !cliente.ventana.closed;

/** ¿Su ventana está en otra pantalla que la caja? A pantalla completa en la misma, taparía la caja. */
function clienteEnOtraPantalla(ventana = cliente.ventana) {
  try {
    return !!ventana && !ventana.closed && centroFueraDe(ventana, window.screen);
  } catch {
    return false;
  }
}

/** ¿Ya hay una pantalla del cliente abierta en esta computadora? Se pregunta por el canal y se espera un momento. */
function hayPantallaCliente() {
  if (!canalCliente) return Promise.resolve(false);
  if (cliente.presente) return Promise.resolve(true);
  return new Promise((resolver) => {
    const fin = setTimeout(() => {
      cliente.alContestar = null;
      resolver(cliente.presente);
    }, ESPERA_PRESENCIA_MS);
    cliente.alContestar = () => {
      clearTimeout(fin);
      cliente.alContestar = null;
      resolver(true);
    };
    canalCliente.postMessage({ tipo: 'quien' });
  });
}

/** Permiso para colocar ventanas en otras pantallas: 'granted' | 'prompt' | 'denied', o null si no se sabe. */
async function permisoVentanas() {
  for (const name of ['window-management', 'window-placement']) {
    try {
      return (await navigator.permissions.query({ name })).state;
    } catch {
      // un nombre que este navegador no conoce
    }
  }
  return null;
}

/** La pantalla del cliente. Con `preguntar`, el navegador puede pedir el permiso de colocar ventanas. */
async function pantallaParaCliente({ preguntar = false } = {}) {
  if (!('getScreenDetails' in window)) return null;
  const permiso = await permisoVentanas();
  if (permiso === 'denied' || (permiso !== 'granted' && !preguntar)) return null;
  try {
    const detalles = await Promise.race([
      window.getScreenDetails(),
      new Promise((_, rechazar) => { setTimeout(() => rechazar(new Error('sin respuesta')), 30000); }),
    ]);
    cliente.pantalla = elegirPantallaCliente(detalles.screens, detalles.currentScreen);
  } catch {
    cliente.pantalla = null; // sin permiso: la ventana no se puede llevar a otra pantalla
  }
  return cliente.pantalla;
}

/** Una ventana recién abierta (window.open devuelve la misma si ya estaba abierta con ese nombre). */
function tomarVentanaCliente(ventana) {
  cliente.ventana = ventana;
  cliente.completa = false;
  cliente.intentos = 0;
  cliente.presente = true;
  cliente.motivo = null;
}

/** La lleva al área útil de su pantalla, por si el navegador no respetó dónde se pidió. */
function colocarVentanaCliente(ventana, pantalla) {
  if (!pantalla || !ventana || ventana.closed) return;
  try {
    ventana.moveTo(pantalla.availLeft, pantalla.availTop);
    ventana.resizeTo(pantalla.availWidth, pantalla.availHeight);
  } catch {
    // el navegador no deja moverla: queda donde la abrió
  }
}

let abrirSolaIntentada = false;

/**
 * Al abrir la caja (acceso o venta, una vez por carga): si esta computadora
 * tiene dos pantallas y no se apagó en «Pantalla del cliente», la abre sola en
 * la otra pantalla; con la primera tecla se pone a pantalla completa. El
 * navegador solo lo deja si este sitio puede abrir ventanas emergentes y
 * colocar ventanas (dos permisos que se dan una vez); si falta uno, lo dice y
 * queda el botón «Pantalla del cliente» en la barra.
 */
async function abrirClienteSola() {
  if (abrirSolaIntentada) return;
  abrirSolaIntentada = true;
  try {
    if (!abrirSolaAqui() || !canalCliente) return;
    if (await hayPantallaCliente()) return; // ya estaba abierta (se recargó la caja)
    const pantalla = await pantallaParaCliente({ preguntar: true });
    if (cliente.presente) return; // contestó mientras el navegador preguntaba
    if (!pantalla) {
      cliente.motivo = 'permiso';
      avisar((await permisoVentanas()) === 'denied'
        ? tx('La pantalla del cliente no se abrió sola: este sitio tiene bloqueada la «Administración de ventanas». Ponla en «Permitir» en la configuración del sitio (el icono a la izquierda de la dirección).')
        : tx('La pantalla del cliente no se abrió sola: el navegador no deja a la caja colocar ventanas en la otra pantalla. Toca «Pantalla del cliente» arriba y, cuando lo pregunte, «Permitir».'), 'aviso', 15000);
      return;
    }
    const ventana = window.open(new URL('cliente.html', window.location.href).href, VENTANA_CLIENTE, rasgosVentanaCliente(pantalla));
    if (!ventana) {
      cliente.motivo = 'emergentes';
      avisar(tx('La pantalla del cliente no se abrió sola: el navegador bloquea las ventanas emergentes de este sitio. Permítelas una vez (Más funciones → Pantalla del cliente dice cómo) o toca «Pantalla del cliente» arriba.'), 'aviso', 15000);
      return;
    }
    tomarVentanaCliente(ventana);
    cliente.sola = true;
    colocarVentanaCliente(ventana, pantalla);
    avisarCliente();
  } catch (error) {
    console.warn('No se pudo abrir sola la pantalla del cliente', error);
  } finally {
    cliente.revisada = true;
    pintarBotonCliente();
  }
}

/** «Pantalla del cliente» en la barra: solo si debía abrirse sola y no está abierta. */
function pintarBotonCliente() {
  const boton = $('btn-cliente');
  if (!boton) return;
  const enCaja = estado.pantalla === 'acceso' || estado.pantalla === 'venta';
  boton.hidden = !(enCaja && cliente.revisada && abrirSolaAqui() && !cliente.presente && !ventanaClienteAbierta());
}

/**
 * Pantalla completa sin tocar la pantalla del cliente: el navegador solo la
 * deja con un gesto, así que la caja le presta el de quien cobra (su
 * siguiente tecla, o un toque en un teclado de la pantalla). Solo esos: un
 * botón puede necesitar su propio gesto un momento después (conectar la
 * báscula). Si este navegador no sabe prestarlo, se toca «Pantalla completa»
 * en ella.
 */
function prestarPantallaCompleta(e) {
  if (!e.isTrusted || cliente.completa !== false || cliente.intentos >= INTENTOS_COMPLETA) return;
  if (e.type === 'click' && !e.target?.closest?.('.teclado, #teclado-venta')) return;
  const ventana = cliente.ventana;
  if (!clienteEnOtraPantalla(ventana)) return; // sigue en la pantalla de la caja: la taparía
  if (navigator.userActivation && !navigator.userActivation.isActive) return;
  try {
    ventana.postMessage({ tipo: 'pantalla-completa' }, { targetOrigin: window.location.origin, delegate: 'fullscreen' });
    cliente.completa = null; // hasta que diga cómo quedó
    cliente.intentos += 1;
  } catch {
    cliente.intentos += 1; // no se pudo prestar esta vez
  }
}
window.addEventListener('keyup', prestarPantallaCompleta);
window.addEventListener('click', prestarPantallaCompleta);

const esCampoDeTexto = (n) => n instanceof HTMLTextAreaElement
  || (n instanceof HTMLInputElement && ['text', 'search', 'tel', 'password', 'number', 'email', 'url'].includes(n.type));

function seleccionDe(campo) {
  try {
    return campo.selectionStart === null ? null : [campo.selectionStart, campo.selectionEnd ?? campo.selectionStart];
  } catch {
    return null; // tipos sin selección (number, email)
  }
}

function escribirEnCampo(campo, texto) {
  if (campo.disabled || campo.readOnly) return;
  const largo = campo.maxLength > 0 ? campo.maxLength : Infinity;
  const seleccion = seleccionDe(campo);
  if (seleccion) {
    if (campo.value.length - (seleccion[1] - seleccion[0]) >= largo) return;
    campo.setRangeText(texto, seleccion[0], seleccion[1], 'end');
  } else {
    if (campo.value.length >= largo) return;
    campo.value += texto;
  }
  campo.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: texto }));
}

function borrarEnCampo(campo) {
  if (campo.disabled || campo.readOnly || campo.value === '') return;
  const seleccion = seleccionDe(campo);
  if (!seleccion) campo.value = campo.value.slice(0, -1);
  else if (seleccion[0] !== seleccion[1]) campo.setRangeText('', seleccion[0], seleccion[1], 'end');
  else if (seleccion[0] > 0) campo.setRangeText('', seleccion[0] - 1, seleccion[0], 'end');
  else return;
  campo.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
}

/**
 * Entrega una tecla ({ key, shiftKey }) como si se hubiera tecleado en la caja: el
 * keydown va al campo con el foco (la venta escucha en la página) y, si nadie lo
 * atendió, se hace lo que haría el navegador (escribir en el campo, Enter, Esc).
 */
function entregarTecla(tecla) {
  const destino = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  const evento = new KeyboardEvent('keydown', { key: tecla.key, shiftKey: tecla.shiftKey, bubbles: true, cancelable: true });
  destino.dispatchEvent(evento);
  if (evento.defaultPrevented) return;
  if (esCampoDeTexto(destino)) {
    if (tecla.key === 'Enter') destino.form?.requestSubmit();
    else if (tecla.key === 'Backspace') borrarEnCampo(destino);
    else if ([...tecla.key].length === 1) escribirEnCampo(destino, tecla.key);
  } else if (tecla.key === 'Enter' && destino instanceof HTMLButtonElement) {
    destino.click();
  } else if (tecla.key === 'Escape') {
    [...document.querySelectorAll('dialog[open]')].at(-1)?.dispatchEvent(new Event('cancel', { cancelable: true }));
  }
}

/**
 * Una tecla que le llegó a la pantalla del cliente (tenía el teclado): se
 * procesa aquí como si se hubiera tecleado en la caja, para que no se pierda
 * nada de lo escaneado.
 */
function teclaDeLaPantalla(datos) {
  const tecla = teclaParaCaja(datos);
  if (tecla) entregarTecla(tecla);
}

// Las teclas de función que el navegador se queda (F12 abre las herramientas de desarrollo, F1 la
// ayuda, F10 el menú…) no le quitan el teclado a la caja, y el teclado numérico vale también con
// Bloq Num apagado: ver js/teclado-caja.js. Desde que carga la página, en todas sus pantallas. El
// menú del botón derecho solo queda al configurar la computadora (para pegar el código de la caja).
protegerTeclado(window, { entregar: entregarTecla, sinMenu: () => estado.pantalla !== 'configurar' });

/**
 * El escáner escribe en la ventana que tiene el teclado. Si la caja lo pierde
 * (alguien tocó la pantalla del cliente, otra ventana se puso encima), lo que
 * se escanee no llega: un aviso lo dice hasta que se toca la caja.
 */
function vigilarTeclado() {
  const aviso = $('aviso-teclado');
  if (!aviso) return;
  aviso.hidden = !((estado.pantalla === 'venta' || estado.pantalla === 'acceso') && !document.hasFocus());
}
window.addEventListener('blur', () => setTimeout(vigilarTeclado, 300));
window.addEventListener('focus', vigilarTeclado);

/**
 * «Pantalla del cliente»: abrirla en esta computadora (segunda pantalla), si
 * se abre sola al abrir la caja (y qué le falta) y, para una tableta, si ya
 * hay una emparejada y cómo emparejarla.
 */
function pantallaDelCliente() {
  const direccion = new URL('cliente.html', window.location.href).href;
  const estadoTableta = h('p', { class: 'dlg__texto', id: 'estado-tableta', text: tx('Tableta: comprobando…') });
  revisarTableta().then((activa) => {
    estadoTableta.textContent = activa
      ? tx('Tableta: emparejada con {caja}. Lo que se escanea se ve también en la tableta.', { caja: estado.asignacion?.nombre ?? tx('esta caja') })
      : tx('Tableta: ninguna emparejada con esta caja.');
    estadoTableta.dataset.activa = String(activa);
  });
  const casilla = h('input', { type: 'checkbox', id: 'cliente-sola' });
  casilla.checked = abrirSolaActivada(leerAbrirSola());
  const estadoSola = h('p', { class: 'dlg__nota', id: 'estado-cliente-sola' });
  const pintarEstadoSola = () => textoAbrirSola(casilla.checked).then((texto) => { estadoSola.textContent = texto; });
  casilla.addEventListener('change', () => {
    guardarAbrirSola(casilla.checked);
    pintarBotonCliente();
    pintarEstadoSola();
  });
  pintarEstadoSola();
  return abrirDialogo({
    titulo: tx('Pantalla del cliente'),
    clase: 'dlg--ancho',
    cuerpo: [
      h('p', { class: 'dlg__texto', text: tx('En esta computadora: una segunda pantalla conectada a la caja como pantalla extendida. Se abre en otra ventana, en esa pantalla.') }),
      h('label', { class: 'dlg__casilla' }, casilla,
        h('span', { text: tx('Abrirla sola cada vez que se abre la caja: en la otra pantalla y, con la primera tecla, a pantalla completa') })),
      estadoSola,
      estadoTableta,
      h('p', { class: 'dlg__nota' }, `${tx('Para usar una tableta: en la tableta abre')} `, h('strong', { text: direccion }),
        tx(', toca «Usar en una tableta» y un administrador elige esta caja. Solo se hace una vez.')),
    ],
    botones: [
      { texto: tx('Volver'), valor: null, cerrar: true },
      { texto: tx('Abrir en esta computadora'), valor: 'ventana', principal: true },
    ],
    alPulsar: (valor, ctx) => {
      if (valor !== 'ventana') return;
      // Dentro del toque: el navegador deja abrir la ventana aunque bloquee las emergentes.
      if (!abrirVentanaCliente()) throw fallo(tx('El navegador bloqueó la ventana: permite las ventanas emergentes para la caja, o abre caja/cliente.html en la pantalla del cliente.'));
      ctx.cerrar(valor);
    },
  });
}

/** Cómo está «abrirla sola» en esta computadora y qué le falta. */
async function textoAbrirSola(activada) {
  if (!activada) return tx('Apagado: en esta computadora se abre desde aquí.');
  if (!hayDosPantallas()) return tx('Ahora hay una sola pantalla: conecta la del cliente como pantalla extendida (en Windows, Win+P → Extender).');
  if (!('getScreenDetails' in window)) return tx('Este navegador no puede llevar ventanas a otra pantalla: usa Chrome o Edge al día.');
  const permiso = await permisoVentanas();
  if (permiso === 'denied') return tx('Falta un permiso: en la configuración de este sitio (el icono a la izquierda de la dirección), «Administración de ventanas» → Permitir.');
  if (cliente.motivo === 'emergentes') return tx('Falta un permiso: en la configuración de este sitio (el icono a la izquierda de la dirección), «Ventanas emergentes y redirecciones» → Permitir.');
  if (permiso === 'granted' && cliente.sola) return tx('Lista: se abrió sola al abrir la caja.');
  if (permiso === 'granted' && (cliente.presente || ventanaClienteAbierta())) return tx('Lista: la pantalla del cliente está abierta en esta computadora.');
  return tx('Necesita dos permisos de este sitio, una sola vez: «Ventanas emergentes y redirecciones» y «Administración de ventanas» (el navegador pregunta este al abrir la caja: toca «Permitir»).');
}

/**
 * Abre la pantalla del cliente con el toque de quien cobra (así el navegador
 * la deja abrir aunque bloquee las ventanas emergentes) y la lleva a la otra
 * pantalla si puede. Devuelve la ventana, o null si el navegador la bloqueó.
 */
function abrirVentanaCliente() {
  const dos = hayDosPantallas();
  const pantalla = dos ? cliente.pantalla : null;
  const ventana = window.open(new URL('cliente.html', window.location.href).href, VENTANA_CLIENTE, rasgosVentanaCliente(pantalla));
  if (!ventana) return null;
  tomarVentanaCliente(ventana);
  pintarBotonCliente();
  if (pantalla) colocarVentanaCliente(ventana, pantalla);
  else if (dos) pantallaParaCliente({ preguntar: true }).then((p) => colocarVentanaCliente(ventana, p));
  avisarCliente();
  let aviso = tx('Pantalla del cliente abierta. Llévala a la pantalla que ve el cliente y toca «Pantalla completa».');
  if (pantalla) aviso = tx('Pantalla del cliente abierta en la otra pantalla: con la siguiente tecla se pone a pantalla completa.');
  else if (dos) aviso = tx('Pantalla del cliente abierta. Si el navegador pregunta, toca «Permitir» y se va sola a la otra pantalla (o llévala ahí); con la siguiente tecla se pone a pantalla completa.');
  avisar(aviso, 'info', 8000);
  return ventana;
}

// ---------------------------------------------------------------- movimientos en vivo

/** Un movimiento de la caja (ver registrarEvento). Por defecto, del ticket en curso. */
function evento(tipo, texto, { importeCentavos = null, folio = null, ticket = estado.ticket } = {}) {
  registrarEvento({ turno: estado.turno, personal: estado.personal, tipo, texto, importeCentavos, folio, ticket: ticket?.id ?? null });
}

/** "2× TAJIN CLASICO", "1.530 lb CHILES POBLANOS" (`piezas`: las que se agregaron, si no es toda la línea). */
function cantidadYNombre(linea, piezas = linea.cantidad) {
  if (linea.unidad !== 'peso') return `${Math.abs(piezas)}× ${linea.nombre}`;
  const peso = Math.abs(pesoDeLinea(linea));
  return `${lineaEnLibras(linea) ? formatearLibras(peso) : formatearPeso(peso)} ${linea.nombre}`;
}

/** Importe de la línea (o de `piezas` de ella) antes de descuentos, en positivo. */
function importeDe(linea, piezas = null) {
  if (piezas !== null && linea.unidad !== 'peso') return Math.abs(piezas) * linea.precioUnitarioCentavos;
  return Math.abs(importeBruto(linea));
}

function eventoArticulo(linea, piezas = linea.cantidad) {
  const importe = importeDe(linea, piezas);
  evento('articulo', `${cantidadYNombre(linea, piezas)} — ${dinero(importe)}`, { importeCentavos: importe });
}

function eventoCantidad(linea) {
  const importe = importeDe(linea);
  evento('cantidad', tEs('Ahora {articulo} — {importe}', { articulo: cantidadYNombre(linea), importe: dinero(importe) }), { importeCentavos: importe });
}

function agregarLinea(linea) {
  if (estado.ticket.lineas.length >= LIMITES_TICKET.lineas) throw fallo(tx('El ticket llegó al máximo de 300 líneas: cóbralo y abre otro.'));
  if (estado.cobrado) ocultarCobrado();
  const primera = estado.ticket.lineas.length === 0 && estado.ticket.modo !== 'devolucion';
  estado.ticket.lineas.push(linea);
  estado.seleccion = linea.id;
  estado.resaltar = linea.id;
  cambio();
  sonar('ok');
  if (primera) evento('venta_iniciada', tEs('Venta iniciada en {caja}', { caja: estado.turno.cajaNombre }));
  eventoArticulo(linea);
}

/** Peso de una línea de antes, en kilos (un ticket guardado antes del cobro por libra). */
function pedirKilos(linea) {
  const precioKg = linea.precioUnitarioCentavos;
  return pedirValor({
    titulo: nombreLinea(linea),
    etiqueta: tx('Peso en kilos'),
    nota: `${tx('{precio} por kg', { precio: dinero(precioKg) })}${linea.claseFiscal === 'gravado' ? ` + ${estado.config.impuestoNombre}` : ''}. ${tx('Pesa el producto y escribe los kilos (ej. 1.250).')}`,
    interpretar: gramosDesdeTexto,
    vista: (g) => `${formatearPeso(g)} × ${dinero(precioKg)}/kg = ${dinero(dividirRedondeado(g * precioKg, 1000))}`,
    decimal: true,
    maximo: 7,
  });
}

function pedirPrecio({ titulo, etiqueta = tx('Precio'), nota = null, inicial = '', aceptar = tx('Aceptar'), vista = (c) => dinero(c) }) {
  return pedirValor({
    titulo,
    etiqueta,
    nota,
    inicial,
    interpretar: (texto) => {
      const centavos = centavosDesdeTexto(texto);
      if (centavos <= 0) throw new Error(tx('El precio debe ser mayor que cero.'));
      if (centavos > LIMITES_TICKET.precioCentavos) throw new Error(tx('El precio es demasiado alto.'));
      return centavos;
    },
    vista,
    decimal: true,
    aceptar,
    maximo: 9,
  });
}

// ===================================================================== báscula: pesar en libras

/** "$2.49 por lb + HST." */
const notaPrecioLb = (precioLb, claseFiscal) => `${tx('{precio} por lb', { precio: dinero(precioLb) })}${claseFiscal === 'gravado' ? ` + ${estado.config.impuestoNombre}` : ''}.`;
/** Importe de `milesimas` de libra a `precioLb`, al centavo. */
const importeLb = (milesimas, precioLb) => dividirRedondeado(milesimas * precioLb, 1000);
/** "1.234 kg" con la unidad que marque la báscula (para avisar que no está en libras). */
const pesoConUnidad = (l) => formatearLibras(l.milesimas).replace(/ lb$/, ` ${l.unidad ?? ''}`).trim();

/** Peso tecleado (sin báscula, o si la cajera lo prefiere): sale «PESO MANUAL» en el ticket. */
async function pedirLibras({ titulo, precioLb = null, claseFiscal = null, aceptar = tx('Agregar') }) {
  const milesimas = await pedirValor({
    titulo,
    etiqueta: tx('Peso en libras'),
    nota: [precioLb !== null ? notaPrecioLb(precioLb, claseFiscal) : null, tx('Escribe las libras que marca la báscula (ej. 1.250).')].filter(Boolean).join(' '),
    interpretar: milesimasLbDesdeTexto,
    vista: (m) => (precioLb === null ? formatearLibras(m) : `${formatearLibras(m)} × ${dinero(precioLb)}/lb = ${dinero(importeLb(m, precioLb))}`),
    decimal: true,
    aceptar,
    maximo: 7,
  });
  return milesimas === null ? null : { milesimas, manual: true };
}

/**
 * El peso en libras de lo que se vende. Con báscula: «Esperando peso…» con
 * el peso en vivo, y en cuanto se estabiliza lo toma solo y cierra. Sin
 * báscula en esta computadora, se teclea. `repesar` (volver a pesar una
 * línea): no lo toma solo, porque el producto puede seguir en la báscula
 * mientras se ajusta; la cajera toca «Usar este peso».
 * @returns {Promise<{ milesimas: number, manual: boolean } | null>}
 */
async function pedirPesoLb({ titulo, precioLb = null, claseFiscal = null, repesar = false, aceptar = tx('Agregar') }) {
  if (!bascula.configurada) return pedirLibras({ titulo, precioLb, claseFiscal, aceptar });
  const peso = h('output', { class: 'pesaje__peso', id: 'pesaje-peso' });
  const importe = h('div', { class: 'pesaje__importe', id: 'pesaje-importe' });
  const aviso = h('p', { class: 'mensaje-pos pesaje__aviso', id: 'pesaje-aviso', role: 'status' });
  const reintentar = h('button', { type: 'button', class: 'enlace-pos', text: tx('Volver a conectar'), hidden: true });
  reintentar.addEventListener('click', () => { bascula.reintentar(); });
  const cuerpo = [];
  if (precioLb !== null) cuerpo.push(h('p', { class: 'dlg__texto', text: notaPrecioLb(precioLb, claseFiscal) }));
  cuerpo.push(h('div', { class: 'pesaje' }, peso, importe), h('div', { class: 'pesaje__estado' }, aviso, reintentar));
  let dejar = null;
  const r = await abrirDialogo({
    titulo,
    clase: 'dlg--pesaje',
    cuerpo,
    // Sin botón principal: el Enter del escáner no toma un peso por error.
    botones: [
      { texto: tx('Cancelar'), valor: null, cerrar: true },
      { texto: tx('Escribir peso'), valor: 'manual', cerrar: true },
      { texto: tx('Usar este peso'), valor: 'usar', clase: 'btn--primario' },
    ],
    alAbrir: (ctx) => {
      let tomado = false;
      const pintar = () => {
        if (tomado) return;
        const lista = bascula.estado === 'lista';
        const l = lista ? bascula.lectura : null;
        const queMarca = estadoLectura(l);
        const conPeso = Boolean(l) && l.milesimas !== null;
        peso.textContent = conPeso ? (l.unidad === 'lb' ? formatearLibras(l.milesimas) : pesoConUnidad(l)) : '—';
        peso.dataset.estable = String(queMarca === 'peso');
        importe.textContent = queMarca === 'peso' && precioLb !== null ? `= ${dinero(importeLb(l.milesimas, precioLb))}` : '';
        const { texto, tipo } = repesar && queMarca === 'peso'
          ? { texto: tx('Cuando el peso sea el correcto, toca «Usar este peso».'), tipo: 'ok' }
          : describirBascula(bascula.estado, bascula.lectura, { esperaCero: bascula.esperaCero });
        aviso.textContent = texto;
        if (tipo === 'error') delete aviso.dataset.tipo;
        else aviso.dataset.tipo = tipo;
        reintentar.hidden = !['sin-respuesta', 'desconectada', 'ocupada'].includes(bascula.estado);
        const usar = ctx.boton('usar');
        // Producto nuevo: el botón solo hace falta si el anterior sigue en la báscula (no volvió a cero).
        usar.hidden = !repesar && !(bascula.esperaCero && bascula.estable !== null);
        usar.disabled = bascula.estable === null;
        if (!repesar && bascula.candidato !== null) {
          tomado = true;
          ctx.cerrar({ milesimas: bascula.candidato });
        }
      };
      // El foco en el peso (no en la ✕): un Enter del escáner aquí no cierra ni toma nada.
      peso.tabIndex = -1;
      peso.focus({ preventScroll: true });
      dejar = bascula.suscribir(pintar);
      pintar();
    },
    alPulsar: (valor, ctx) => {
      if (valor !== 'usar') return;
      const milesimas = bascula.estable;
      if (milesimas === null) throw new Error(tx('Espera a que el peso se estabilice.'));
      ctx.cerrar({ milesimas });
    },
  });
  dejar?.();
  if (r === 'manual') return pedirLibras({ titulo, precioLb, claseFiscal, aceptar });
  if (!r || typeof r !== 'object') return null;
  bascula.tomado();
  return { milesimas: r.milesimas, manual: false };
}

/**
 * «Pesar»: algo por peso que no está en el catálogo. La báscula da el peso,
 * la cajera elige el departamento (decide el impuesto) y escribe el precio
 * por libra; la caja multiplica. Si antes escribió un precio en la línea de
 * entrada (199 = $1.99), ese es el precio por libra.
 */
async function pesarSinProducto() {
  if (estado.cobrado) ocultarCobrado();
  let precioLb = null;
  if (estado.entrada.trim() !== '') {
    precioLb = precioDeTexto(estado.entrada);
    if (precioLb === null || precioLb <= 0) throw fallo(tx('Escribe el precio por libra con números (199 = $1.99) y toca Pesar.'));
    if (precioLb > LIMITES_TICKET.precioCentavos) throw fallo(tx('El precio es demasiado alto.'));
    limpiarEntrada({ multiplicador: false });
  }
  if (tomarMultiplicador()) avisar(tx('Producto por peso: el multiplicador no aplica.'), 'aviso');
  const departamentos = estado.config.departamentos;
  if (departamentos.length === 0) throw fallo(tx('No hay departamentos: un administrador los da de alta en Configuración.'));
  const peso = await pedirPesoLb({ titulo: tx('Pesar sin producto'), precioLb, aceptar: tx('Siguiente') });
  if (!peso) return;
  let depto = departamentos[0];
  if (departamentos.length > 1) {
    const elegido = await elegir({
      titulo: tx('¿De qué departamento es?'),
      texto: tx('{peso} en la báscula. El departamento decide si lleva impuesto.', { peso: formatearLibras(peso.milesimas) }),
      opciones: departamentos.map((d) => ({
        texto: nombreDepartamento(d),
        valor: d.id,
        detalle: d.claseFiscal === 'gravado' ? `+${estado.config.impuestoNombre}` : tx('Sin impuesto'),
      })),
    });
    if (!elegido) return;
    depto = departamentos.find((d) => d.id === elegido);
  }
  if (precioLb === null) {
    precioLb = await pedirPrecio({
      titulo: nombreDepartamento(depto),
      etiqueta: tx('Precio por libra'),
      nota: `${formatearLibras(peso.milesimas)} · ${depto.claseFiscal === 'gravado' ? tx('Lleva {impuesto}.', { impuesto: estado.config.impuestoNombre }) : tx('Sin impuesto (tasa cero).')}`,
      vista: (c) => `${formatearLibras(peso.milesimas)} × ${dinero(c)}/lb = ${dinero(importeLb(peso.milesimas, c))}`,
      aceptar: tx('Agregar'),
    });
    if (precioLb === null) return;
  }
  const devolucion = estado.ticket.modo === 'devolucion';
  const importe = importeLb(peso.milesimas, precioLb);
  const limite = estado.config.limiteVentaLibreCentavos;
  // También en una devolución: la que autorizó un administrador ya lo cubre; la que autorizó otra cajera, no.
  if (limite > 0 && importe > limite) {
    const autorizado = await asegurarAutorizacion('venta-libre', tEs('Venta libre de {importe} en {nombre} (más de {limite})', { importe: dinero(importe), nombre: depto.nombre, limite: dinero(limite) }));
    if (!autorizado) return;
  }
  agregarLinea(lineaDeDepartamento(depto, precioLb, { pesoMilesimasLb: (devolucion ? -1 : 1) * peso.milesimas, pesoManual: peso.manual }));
}

/** La báscula en la barra de arriba: el peso en vivo, o qué le pasa. Solo si esta computadora tiene báscula. */
let basculaEnTeclas = null;
function pintarBascula() {
  const chip = $('barra-bascula');
  if (!chip) return;
  if (basculaEnTeclas !== bascula.configurada) {
    basculaEnTeclas = bascula.configurada;
    if (estado.pantalla === 'venta') pintarDepartamentos();
  }
  const visible = estado.pantalla === 'venta' && bascula.configurada;
  chip.hidden = !visible;
  if (!visible) return;
  const l = bascula.estado === 'lista' ? bascula.lectura : null;
  const queMarca = estadoLectura(l);
  let texto;
  let tono = 'error';
  if (bascula.estado === 'conectando') {
    texto = tx('Báscula…');
    tono = 'aviso';
  } else if (!l) {
    texto = { 'sin-respuesta': tx('Báscula sin respuesta'), ocupada: tx('Báscula ocupada') }[bascula.estado] ?? tx('Báscula desconectada');
  } else if (queMarca === 'sobrecarga') {
    texto = tx('Sobrecarga');
  } else if (queMarca === 'unidad') {
    texto = l.milesimas === null ? tx('Báscula en {unidad}', { unidad: l.unidad ?? '?' }) : pesoConUnidad(l);
  } else {
    texto = l.milesimas === null ? '…' : formatearLibras(l.milesimas);
    tono = queMarca === 'bajo-cero' ? 'aviso' : 'ok';
  }
  chip.dataset.estado = tono;
  chip.dataset.estable = String(queMarca === 'peso' || queMarca === 'cero');
  $('barra-bascula-texto').textContent = texto;
  chip.title = describirBascula(bascula.estado, bascula.lectura, { esperaCero: bascula.esperaCero }).texto;
}

/** Más → Báscula: conectar la de esta computadora, ver qué marca, volver a intentar u olvidarla. */
async function dialogoBascula() {
  const situacion = h('p', { class: 'mensaje-pos', role: 'status', id: 'bascula-situacion' });
  const peso = h('output', { class: 'pesaje__peso pesaje__peso--chico', id: 'bascula-peso' });
  const conexion = h('p', { class: 'dlg__nota', id: 'bascula-conexion' });
  const instrucciones = h('ol', { class: 'dlg__nota instrucciones-bascula' },
    h('li', { text: tx('La báscula tiene que estar en libras (lb) y en el protocolo TYPE 5 (NCI General). En la Kilotech KRS-SWP eso solo se cambia en su modo de calibración (botón debajo de la báscula y pesas de prueba): pídeselo al técnico que la inspecciona y la sella.') }),
    h('li', { text: tx('Conecta el cable serial de 9 pines (o el adaptador USB-serial) y toca «Conectar báscula». Elige el puerto de la báscula de la lista.') }),
    h('li', { text: tx('Si la lista sale vacía, esta computadora no ve el cable: revisa el adaptador USB-serial y su controlador.') }),
    h('li', { text: tx('Si no contesta, revisa el cable: algunas básculas necesitan un cable cruzado (null-modem).') }));
  let dejar = null;
  const r = await abrirDialogo({
    titulo: tx('Báscula'),
    clase: 'dlg--ancho',
    cuerpo: [situacion, peso, conexion, instrucciones],
    botones: [
      { texto: tx('Cerrar'), valor: null, cerrar: true },
      { texto: tx('Olvidar báscula'), valor: 'olvidar', clase: 'btn--peligro-suave' },
      { texto: tx('Volver a conectar'), valor: 'reintentar' },
      { texto: tx('Conectar báscula'), valor: 'conectar', principal: true },
    ],
    alAbrir: (ctx) => {
      const pintar = () => {
        const { texto, tipo } = describirBascula(bascula.estado, bascula.lectura);
        situacion.textContent = texto;
        if (tipo === 'error') delete situacion.dataset.tipo;
        else situacion.dataset.tipo = tipo;
        const l = bascula.estado === 'lista' ? bascula.lectura : null;
        peso.hidden = !l || l.milesimas === null;
        peso.textContent = l && l.milesimas !== null ? (l.unidad === 'lb' ? formatearLibras(l.milesimas) : pesoConUnidad(l)) : '';
        const protocolo = PROTOCOLOS[bascula.protocolo]?.nombre ?? null;
        conexion.textContent = bascula.estado === 'lista' && protocolo
          ? tx('Conectada: {protocolo}, 9600 baudios.', { protocolo })
          : (bascula.configurada ? '' : tx('Esta computadora todavía no tiene báscula.'));
        conexion.hidden = conexion.textContent === '';
        ctx.boton('conectar').hidden = bascula.estado === 'sin-soporte';
        ctx.boton('conectar').textContent = bascula.configurada ? tx('Cambiar de puerto') : tx('Conectar báscula');
        ctx.boton('olvidar').hidden = !bascula.configurada;
        ctx.boton('reintentar').hidden = !bascula.configurada || ['lista', 'conectando'].includes(bascula.estado);
      };
      dejar = bascula.suscribir(pintar);
      pintar();
    },
    alPulsar: async (valor, ctx) => {
      if (valor === 'conectar') {
        // Primero que nada: Chrome solo muestra los puertos durante el clic.
        const resultado = await bascula.elegir();
        if (resultado === 'lista') {
          sonar('ok');
          ctx.error(tx('Báscula conectada. Pon algo encima para probarla.'), 'info');
        } else if (resultado === 'sin-respuesta') {
          throw new Error(tx('Ese puerto no contestó como báscula: revisa que esté encendida y en ECR TYPE 5, y el cable.'));
        } else if (resultado === 'cancelado') {
          // Se cerró la lista sin elegir, salió vacía o Chrome no la mostró: que no parezca que el botón no hace nada.
          ctx.error(tx('No se eligió ningún puerto. Si la lista salió vacía, esta computadora no ve el cable de la báscula. Si no salió ninguna lista, revisa en la configuración de Chrome que esta página pueda usar puertos serie.'), 'aviso');
        }
        return;
      }
      if (valor === 'reintentar') {
        await bascula.reintentar();
        return;
      }
      if (valor === 'olvidar') {
        await bascula.olvidar();
        ctx.cerrar('olvidada');
      }
    },
  });
  dejar?.();
  if (r === 'olvidada') avisar(tx('Esta computadora ya no usa báscula.'), 'info');
}

async function agregarProducto(producto, { precioEtiqueta = null, upc = null } = {}) {
  if (estado.cobrado) ocultarCobrado();
  const devolucion = estado.ticket.modo === 'devolucion';
  const signo = devolucion ? -1 : 1;
  const multiplicador = tomarMultiplicador();
  if (producto.activo === false) avisar(tx('«{nombre}» está marcado como inactivo en el catálogo.', { nombre: nombreDeProducto(producto) }), 'aviso');

  if (precioEtiqueta !== null) {
    // Etiqueta de balanza: el importe viene impreso en el código.
    agregarLinea(lineaDeProducto({ ...producto, unidadVenta: 'pieza', upc: upc ?? producto.upc }, { cantidad: signo * (multiplicador ?? 1), precioCentavos: precioEtiqueta }));
    return;
  }
  if (producto.unidadVenta === 'peso') {
    if (multiplicador) avisar(tx('Producto por peso: el multiplicador no aplica.'), 'aviso');
    const precioLb = precioPorLibra(producto);
    if (precioLb === null) {
      throw fallo(tx('«{nombre}» no tiene precio por libra en el catálogo. Véndelo con Pesar o por departamento.', { nombre: nombreDeProducto(producto) }));
    }
    const peso = await pedirPesoLb({ titulo: nombreDeProducto(producto) || producto.nombre, precioLb, claseFiscal: producto.claseFiscal });
    if (!peso) return;
    agregarLinea(lineaDeProducto(producto, { pesoMilesimasLb: signo * peso.milesimas, pesoManual: peso.manual }));
    return;
  }
  const cantidad = multiplicador ?? 1;
  let precio = null;
  if (!Number.isSafeInteger(producto.precioCentavos) || producto.precioCentavos <= 0) {
    precio = await pedirPrecio({
      titulo: nombreDeProducto(producto),
      nota: tx('Este producto no tiene precio en el catálogo: escribe el de la etiqueta. Avisa al administrador para corregirlo.'),
      aceptar: tx('Agregar'),
    });
    if (precio === null) return;
  } else if (!devolucion) {
    const existente = estado.ticket.lineas.find((l) => lineaAcumulable(l, producto) && l.cantidad + cantidad <= LIMITES_TICKET.cantidad);
    if (existente) {
      existente.cantidad += cantidad;
      estado.seleccion = existente.id;
      estado.resaltar = existente.id;
      cambio();
      sonar('ok');
      eventoArticulo(existente, cantidad);
      return;
    }
  }
  agregarLinea(lineaDeProducto(producto, { cantidad: signo * cantidad, precioCentavos: precio }));
}

async function venderDepartamento(depto, { precioCentavos = null, upc = null } = {}) {
  if (estado.cobrado) ocultarCobrado();
  let precio = precioCentavos;
  if (precio === null && estado.entrada.trim() !== '') {
    precio = precioDeTexto(estado.entrada);
    if (precio === null || precio <= 0) throw fallo(tx('Escribe el precio con números (499 = $4.99) y toca el departamento.'));
    limpiarEntrada({ multiplicador: false });
  }
  if (precio === null) {
    precio = await pedirPrecio({
      titulo: nombreDepartamento(depto),
      nota: depto.claseFiscal === 'gravado' ? tx('Lleva {impuesto}.', { impuesto: estado.config.impuestoNombre }) : tx('Sin impuesto (tasa cero).'),
      aceptar: tx('Agregar'),
    });
    if (precio === null) return false;
  }
  if (precio > LIMITES_TICKET.precioCentavos) throw fallo(tx('El precio es demasiado alto.'));
  const devolucion = estado.ticket.modo === 'devolucion';
  const limite = estado.config.limiteVentaLibreCentavos;
  // El límite es por línea: «3 ×» de $150 son $450. También en una devolución: la que autorizó un
  // administrador ya lo cubre; la que autorizó otra cajera, no (pide a un administrador).
  const importe = precio * (estado.multiplicador ?? 1);
  if (limite > 0 && importe > limite) {
    const autorizado = await asegurarAutorizacion('venta-libre', tEs('Venta libre de {importe} en {nombre} (más de {limite})', { importe: dinero(importe), nombre: depto.nombre, limite: dinero(limite) }));
    if (!autorizado) return false;
  }
  const cantidad = tomarMultiplicador() ?? 1;
  agregarLinea(lineaDeDepartamento(depto, precio, { cantidad: (devolucion ? -1 : 1) * cantidad, upc }));
  return true;
}

// ===================================================================== código que no está en el catálogo

const CLAVE_ALTAS_PEDIDAS = 'aguila.caja.altasPedidas';
/** Lo que esta caja mandó a Solicitudes se recuerda estos días: no se manda otra vez y se ofrece ya escrito. */
const DIAS_ALTA_PEDIDA = 30;

/** Altas que esta caja mandó a Solicitudes: { [código]: { dia, nombre, marca, presentacion, departamento, precioCentavos } }. */
function leerAltasPedidas() {
  try {
    const guardadas = JSON.parse(localStorage.getItem(CLAVE_ALTAS_PEDIDAS) ?? '{}');
    return guardadas && typeof guardadas === 'object' ? guardadas : {};
  } catch {
    return {};
  }
}

/** Primer día (AAAA-MM-DD) que todavía cuenta: en ese formato las fechas se comparan como texto. */
function desdeAltasPedidas() {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() - (DIAS_ALTA_PEDIDA - 1));
  return claveDia(fecha);
}

/** Del período y bien formada (lo guardado en el navegador se revisa antes de ofrecerlo). */
const vigenteAltaPedida = (a, desde) => typeof a?.dia === 'string' && a.dia >= desde
  && typeof a.nombre === 'string' && Number.isSafeInteger(a.precioCentavos) && a.precioCentavos > 0;

/** Lo que esta caja ya mandó de ese código en los últimos 30 días (para no mandarlo otra vez), o null. */
function altaPedida(upc) {
  const pedida = leerAltasPedidas()[upc];
  return vigenteAltaPedida(pedida, desdeAltasPedidas()) ? pedida : null;
}

/** @param {string} dia el día en que se mandó (al corregir lo escrito, se conserva) */
function recordarAltaPedida(upc, datos, dia = claveDia()) {
  const desde = desdeAltasPedidas();
  // Pasados 30 días, si sigue sin alta (o se rechazó), se vuelve a mandar con lo cobrado ese día.
  const altas = Object.fromEntries(Object.entries(leerAltasPedidas()).filter(([, a]) => vigenteAltaPedida(a, desde)));
  altas[upc] = {
    dia, nombre: datos.nombre, marca: datos.marca, presentacion: datos.presentacion,
    departamento: datos.depto.id, precioCentavos: datos.precioCentavos,
  };
  try {
    localStorage.setItem(CLAVE_ALTAS_PEDIDAS, JSON.stringify(altas));
  } catch {
    // sin almacenamiento: a lo sumo se manda otra vez
  }
}

function olvidarAltaPedida(upc) {
  const altas = leerAltasPedidas();
  delete altas[upc];
  try {
    localStorage.setItem(CLAVE_ALTAS_PEDIDAS, JSON.stringify(altas));
  } catch {
    // sin almacenamiento
  }
}

/** 349 → "3.49" (para volver a mostrar un precio en el campo). */
const textoPrecio = (centavos) => `${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;

/**
 * Un código que no está en el catálogo: qué es (nombre, marca, cantidad), a
 * cuánto se vende hoy y su departamento (decide el impuesto). Devuelve
 * { nombre, marca, presentacion, precioCentavos, depto } o null si se cancela.
 * Enter pasa al campo siguiente y nunca agrega: si alguien escanea con la
 * ventana abierta, el código queda a la vista en un campo y no se manda nada.
 * @param {string} upc
 * @param {object|null} previo lo que esta caja ya mandó de ese código (en los últimos 30 días)
 */
function pedirProductoNuevo(upc, previo = null) {
  const campo = (id, etiqueta, { maximo, ejemplo = null, valor = '', clase = '', decimal = false }) => {
    const input = h('input', { id, autocomplete: 'off', spellcheck: 'false', maxlength: maximo, placeholder: ejemplo, value: valor, inputmode: decimal ? 'decimal' : null });
    return { input, nodo: h('div', { class: `campo-nuevo ${clase}`.trim() }, h('label', { for: id, text: etiqueta }), input) };
  };
  const comoTexto = (x) => (typeof x === 'string' ? x : '');
  const nombre = campo('nuevo-nombre', tx('Nombre del producto *'), { maximo: 80, ejemplo: tx('ej. Harina de maíz'), valor: comoTexto(previo?.nombre), clase: 'campo-nuevo--ancho' });
  const marca = campo('nuevo-marca', tx('Marca'), { maximo: 60, ejemplo: tx('ej. Maseca'), valor: comoTexto(previo?.marca) });
  const cantidad = campo('nuevo-cantidad', tx('Cantidad'), { maximo: 30, ejemplo: tx('ej. 454g'), valor: comoTexto(previo?.presentacion) });
  const precio = campo('nuevo-precio', tx('Precio vendido hoy *'), { maximo: 9, ejemplo: '3.49', valor: previo ? textoPrecio(previo.precioCentavos) : '', decimal: true });
  const vistaPrecio = h('small', { class: 'campo-nuevo__vista', id: 'nuevo-precio-vista', 'aria-live': 'polite' });
  precio.nodo.append(vistaPrecio);
  const departamentos = estado.config.departamentos;
  const grupo = h('fieldset', { class: 'nuevo-deptos' },
    h('legend', { text: tx('Departamento * (decide el impuesto)') }),
    departamentos.map((d) => h('label', { class: 'nuevo-depto' },
      h('input', { type: 'radio', name: 'nuevo-depto', value: d.id, checked: previo?.departamento === d.id }),
      h('span', { text: nombreDepartamento(d) }),
      h('small', { text: d.claseFiscal === 'gravado' ? `+${estado.config.impuestoNombre}` : tx('Sin impuesto') }))));
  const aviso = previo
    ? tx('Ya se mandó a Solicitudes desde esta caja. Revisa el precio y agrégalo.')
    : tx('Escribe qué es: se vende ahora y va a Solicitudes para que el gerente le ponga su precio.');
  const actualizarVista = () => {
    const centavos = precioDeTexto(precio.input.value);
    vistaPrecio.textContent = precio.input.value.trim() === '' ? '' : (centavos !== null && centavos > 0 ? dinero(centavos) : tx('Precio no válido'));
  };
  precio.input.addEventListener('input', actualizarVista);
  actualizarVista();
  const orden = [nombre.input, marca.input, cantidad.input, precio.input];
  const fallar = (texto, nodo) => {
    nodo?.focus();
    throw new Error(texto);
  };
  return abrirDialogo({
    titulo: tx('Producto nuevo'),
    clase: 'dlg--ancho dlg--nuevo',
    cuerpo: [
      h('p', { class: 'dlg__texto' }, tx('El código {codigo} no está en el catálogo.', { codigo: upc }), ' ', aviso),
      h('div', { class: 'nuevo-producto' }, nombre.nodo, marca.nodo, cantidad.nodo, precio.nodo, grupo),
    ],
    botones: [
      { texto: tx('Cancelar'), valor: null, cerrar: true },
      { texto: tx('Agregar producto'), valor: 'agregar', principal: true },
    ],
    alAbrir: (ctx) => {
      ctx.dialogo.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault();
        const i = orden.indexOf(e.target);
        if (i >= 0 && i < orden.length - 1) orden[i + 1].focus();
        else if (i === orden.length - 1) (grupo.querySelector('input:checked') ?? grupo.querySelector('input'))?.focus();
      });
      const primero = previo ? precio.input : nombre.input;
      primero.focus();
      primero.select();
    },
    alPulsar: (_valor, ctx) => {
      const texto = nombre.input.value.trim();
      if (texto === '') fallar(tx('Escribe el nombre del producto.'), nombre.input);
      const centavos = precioDeTexto(precio.input.value);
      if (centavos === null || centavos <= 0) fallar(tx('Escribe el precio con números (349 = $3.49).'), precio.input);
      if (centavos > LIMITES_TICKET.precioCentavos) fallar(tx('El precio es demasiado alto.'), precio.input);
      const depto = departamentos.find((d) => d.id === grupo.querySelector('input:checked')?.value);
      if (!depto) fallar(tx('Elige el departamento: decide el impuesto.'), grupo.querySelector('input'));
      ctx.cerrar({
        nombre: texto,
        marca: marca.input.value.trim(),
        presentacion: cantidad.input.value.trim(),
        precioCentavos: centavos,
        depto,
      });
    },
  }).then((r) => (r && typeof r === 'object' ? r : null));
}

/** Manda el alta a Solicitudes, sin precio; lo cobrado hoy solo informa al gerente. */
function enviarAlta(upc, datos) {
  let envio;
  try {
    envio = pedirAlta({
      upc,
      nombre: datos.nombre,
      marca: datos.marca,
      presentacion: datos.presentacion,
      unidadVenta: 'pieza',
      tiendas: estado.turno?.tienda ? [estado.turno.tienda] : [],
    }, estado.personal, '', {
      precioCentavos: datos.precioCentavos,
      departamento: datos.depto.nombre,
      claseFiscal: datos.depto.claseFiscal,
      caja: estado.turno?.cajaNombre ?? estado.asignacion?.nombre ?? '',
    });
  } catch (error) {
    console.error('No se pudo armar la solicitud de alta', error);
    avisar(tx('No se pudo mandar «{nombre}» a Solicitudes: {error}', { nombre: datos.nombre, error: mensajeError(error) }), 'error');
    return;
  }
  recordarAltaPedida(upc, datos);
  avisar(tx('«{nombre}» se mandó a Solicitudes: el gerente le pondrá su precio.', { nombre: datos.nombre }), 'ok');
  // Sin señal queda en cola y sale sola; si el servidor la rechaza, se avisa y se puede volver a mandar.
  envio.promesa.catch((error) => {
    console.warn('No se pudo mandar la solicitud de alta', error);
    olvidarAltaPedida(upc);
    avisar(tx('No se pudo mandar «{nombre}» a Solicitudes: {error}', { nombre: datos.nombre, error: mensajeError(error) }), 'error');
  });
}

/**
 * Código que no está en el catálogo. En una venta: «Producto nuevo» (qué es y
 * a cuánto se vende hoy); se vende por su departamento y va a Solicitudes.
 * Las etiquetas de báscula (con el precio dentro) y las devoluciones siguen
 * como antes: solo el departamento.
 */
async function venderSinCatalogo(upc, precioCentavos = null) {
  if (precioCentavos !== null || estado.ticket.modo === 'devolucion') return venderPorDepartamentoSinCatalogo(upc, precioCentavos);
  sonar('error');
  const previo = altaPedida(upc);
  const datos = await pedirProductoNuevo(upc, previo);
  if (!datos) {
    tomarMultiplicador();
    return;
  }
  const vendido = await venderDepartamento(datos.depto, { precioCentavos: datos.precioCentavos, upc });
  if (!vendido) return;
  // Ya mandada: no se manda otra vez; se guarda lo último escrito para la próxima.
  if (previo) recordarAltaPedida(upc, datos, previo.dia);
  else enviarAlta(upc, datos);
}

async function venderPorDepartamentoSinCatalogo(upc, precioCentavos = null) {
  sonar('error');
  const opciones = estado.config.departamentos.map((d) => ({
    texto: nombreDepartamento(d),
    valor: d.id,
    detalle: d.claseFiscal === 'gravado' ? `+${estado.config.impuestoNombre}` : tx('Sin impuesto'),
  }));
  const elegido = await elegir({
    titulo: tx('Producto no encontrado'),
    texto: `${tx('El código {codigo} no está en el catálogo', { codigo: upc })}${precioCentavos ? ` ${tx('(etiqueta de {precio})', { precio: dinero(precioCentavos) })}` : ''}. ${tx('Puedes venderlo por departamento; avisa al administrador para darlo de alta.')}`,
    opciones,
  });
  if (!elegido) {
    tomarMultiplicador();
    return;
  }
  const depto = estado.config.departamentos.find((d) => d.id === elegido);
  await venderDepartamento(depto, { precioCentavos, upc });
}

function lineaSeleccionada() {
  return estado.ticket.lineas.find((l) => l.id === estado.seleccion) ?? null;
}

async function accionLinea(accion) {
  const linea = lineaSeleccionada() ?? (accion === 'anular-linea' || accion === 'cantidad' ? estado.ticket.lineas.at(-1) : null);
  if (!linea) {
    if (estado.ticket.lineas.length === 0) return;
    throw fallo(tx('Toca primero una línea del ticket.'));
  }
  estado.seleccion = linea.id;
  const devolucion = estado.ticket.modo === 'devolucion';
  const signo = devolucion ? -1 : 1;
  switch (accion) {
    case 'menos':
      if (linea.unidad === 'peso') return cambiarPeso(linea);
      if (Math.abs(linea.cantidad) <= 1) return anularLinea(linea);
      linea.cantidad -= signo;
      break;
    case 'mas-uno':
      if (linea.unidad === 'peso') return cambiarPeso(linea);
      if (Math.abs(linea.cantidad) >= LIMITES_TICKET.cantidad) throw fallo(tx('Máximo 999 piezas por línea.'));
      linea.cantidad += signo;
      break;
    case 'cantidad':
      return linea.unidad === 'peso' ? cambiarPeso(linea) : cambiarCantidad(linea);
    case 'precio':
      return cambiarPrecio(linea);
    case 'descuento-linea':
      return descuentoLinea(linea);
    case 'anular-linea':
      return anularLinea(linea);
    default:
      return undefined;
  }
  estado.resaltar = linea.id;
  cambio();
  eventoCantidad(linea);
  return undefined;
}

async function cambiarCantidad(linea) {
  const signo = estado.ticket.modo === 'devolucion' ? -1 : 1;
  const cantidad = await pedirValor({
    titulo: nombreLinea(linea),
    etiqueta: tx('Cantidad de piezas'),
    inicial: String(Math.abs(linea.cantidad)),
    interpretar: cantidadDesdeTexto,
    vista: (n) => `${n} × ${dinero(linea.precioUnitarioCentavos)} = ${dinero(n * linea.precioUnitarioCentavos)}`,
    decimal: false,
    maximo: 3,
  });
  if (cantidad === null) return;
  linea.cantidad = signo * cantidad;
  estado.resaltar = linea.id;
  cambio();
  eventoCantidad(linea);
}

async function cambiarPeso(linea) {
  const signo = estado.ticket.modo === 'devolucion' ? -1 : 1;
  if (lineaEnLibras(linea)) {
    const peso = await pedirPesoLb({
      titulo: tx('Volver a pesar · {nombre}', { nombre: nombreLinea(linea) }),
      precioLb: linea.precioUnitarioCentavos,
      claseFiscal: linea.claseFiscal,
      repesar: true,
      aceptar: tx('Aceptar'),
    });
    if (!peso) return;
    linea.pesoMilesimasLb = signo * peso.milesimas;
    linea.pesoManual = peso.manual;
  } else {
    const gramos = await pedirKilos(linea);
    if (gramos === null) return;
    linea.pesoGramos = signo * gramos;
  }
  estado.resaltar = linea.id;
  cambio();
  eventoCantidad(linea);
}

async function cambiarPrecio(linea) {
  const devolucion = estado.ticket.modo === 'devolucion';
  const porUnidad = linea.unidad === 'peso' ? porUnidadDePeso(linea) : '';
  if (linea.departamento && !linea.productoId) {
    // Venta libre: el precio lo tecleó la cajera; corregirlo no es un cambio de precio del catálogo.
    const nuevo = await pedirPrecio({
      titulo: `${tx('Corregir precio')} · ${nombreLinea(linea)}`,
      etiqueta: lineaEnLibras(linea) ? tx('Precio por libra') : tx('Precio'),
      inicial: (linea.precioUnitarioCentavos / 100).toFixed(2),
    });
    if (nuevo === null) return;
    const limite = estado.config.limiteVentaLibreCentavos;
    const importeNuevo = linea.unidad === 'peso' ? dividirRedondeado(Math.abs(pesoDeLinea(linea)) * nuevo, 1000) : nuevo;
    if (limite > 0 && importeNuevo > limite) {
      const autorizado = await asegurarAutorizacion('venta-libre', tEs('Venta libre de {importe} en {nombre} (más de {limite})', { importe: dinero(importeNuevo), nombre: linea.nombre, limite: dinero(limite) }));
      if (!autorizado) return;
    }
    const antes = linea.precioUnitarioCentavos;
    linea.precioUnitarioCentavos = nuevo;
    estado.resaltar = linea.id;
    cambio();
    evento('precio', tEs('{nombre}: precio tecleado corregido de {antes} a {nuevo}', { nombre: linea.nombre, antes: `${dinero(antes)}${porUnidad}`, nuevo: `${dinero(nuevo)}${porUnidad}` }), { importeCentavos: nuevo });
    return;
  }
  const original = linea.precioOriginalCentavos ?? linea.precioUnitarioCentavos;
  const nuevo = await pedirPrecio({
    titulo: `${tx('Cambiar precio')} · ${nombreLinea(linea)}`,
    etiqueta: linea.unidad !== 'peso' ? tx('Precio nuevo') : (lineaEnLibras(linea) ? tx('Precio nuevo por lb') : tx('Precio nuevo por kg')),
    nota: `${tx('Precio del catálogo: {precio}.', { precio: `${dinero(original)}${porUnidad}` })} ${estado.personal.rol === 'admin' ? '' : tx('Necesita la autorización de un administrador.')}`,
  });
  if (nuevo === null || nuevo === linea.precioUnitarioCentavos) return;
  const autorizado = await asegurarAutorizacion('precio', tEs('Cambio de precio: {nombre} {antes} → {nuevo}', { nombre: linea.nombre, antes: `${dinero(original)}${porUnidad}`, nuevo: `${dinero(nuevo)}${porUnidad}` }));
  if (!autorizado) return;
  const anterior = linea.precioUnitarioCentavos;
  linea.precioUnitarioCentavos = nuevo;
  linea.precioOriginalCentavos = nuevo === original ? null : original;
  estado.resaltar = linea.id;
  cambio();
  evento('precio', tEs('{nombre}: {antes} → {nuevo} (catálogo {original})', {
    nombre: linea.nombre, antes: `${dinero(anterior)}${porUnidad}`, nuevo: `${dinero(nuevo)}${porUnidad}`, original: `${dinero(original)}${porUnidad}`,
  }), { importeCentavos: nuevo });
}

function pedirDescuento({ titulo, baseCentavos }) {
  let tipo = 'porcentaje';
  let ctxDialogo = null;
  const campo = h('input', { id: 'descuento-valor', inputmode: 'none', autocomplete: 'off', maxlength: 8 });
  const etiqueta = h('label', { for: 'descuento-valor' });
  const previa = h('p', { class: 'dlg__nota', 'aria-live': 'polite' });
  const botonesTipo = [['porcentaje', tx('Porcentaje (%)')], ['monto', tx('Monto ($)')]].map(([valor, texto]) => h('button', {
    type: 'button', class: 'opcion', dataset: { tipo: valor }, text: texto,
  }));
  const rapidos = h('div', { class: 'rapidos' }, [5, 10, 15, 20, 25, 50].map((p) => h('button', {
    type: 'button',
    class: 'btn',
    text: formatearPorcentaje(p * 100),
    onclick: () => {
      tipo = 'porcentaje';
      campo.value = String(p);
      pintar();
      ctxDialogo?.pulsar('aceptar');
    },
  })));

  function interpretar() {
    if (tipo === 'porcentaje') return { tipo, puntosBase: puntosBaseDesdeTexto(campo.value) };
    const centavos = centavosDesdeTexto(campo.value);
    if (centavos <= 0) throw new Error(tx('El descuento debe ser mayor que cero.'));
    if (centavos > baseCentavos) throw new Error(tx('El descuento no puede pasar de {monto}.', { monto: dinero(baseCentavos) }));
    return { tipo, centavos };
  }

  function pintar() {
    for (const b of botonesTipo) b.setAttribute('aria-pressed', String(b.dataset.tipo === tipo));
    etiqueta.textContent = tipo === 'porcentaje' ? tx('Porcentaje de descuento') : tx('Monto del descuento');
    rapidos.hidden = tipo !== 'porcentaje';
    try {
      const d = interpretar();
      const monto = d.tipo === 'porcentaje' ? Math.min(baseCentavos, dividirRedondeado(baseCentavos * d.puntosBase, 10000)) : d.centavos;
      previa.textContent = tx('Descuento de {monto} sobre {base}.', { monto: dinero(monto), base: dinero(baseCentavos) });
    } catch {
      previa.textContent = tx('Sobre {base}.', { base: dinero(baseCentavos) });
    }
  }

  for (const b of botonesTipo) {
    b.addEventListener('click', () => {
      tipo = b.dataset.tipo;
      campo.value = '';
      pintar();
      campo.focus();
    });
  }
  campo.addEventListener('input', pintar);
  pintar();
  return abrirDialogo({
    titulo,
    cuerpo: [h('div', { class: 'opciones' }, botonesTipo), h('div', { class: 'campo-monto' }, etiqueta, campo), previa, rapidos, tecladoNumerico({ destino: campo, decimal: true })],
    botones: [
      { texto: tx('Cancelar'), valor: null, cerrar: true },
      { texto: tx('Aplicar descuento'), valor: 'aceptar', principal: true },
    ],
    alAbrir: (ctx) => {
      ctxDialogo = ctx;
      campo.focus();
    },
    alPulsar: (_valor, ctx) => ctx.cerrar({ descuento: interpretar() }),
  }).then((r) => r?.descuento ?? null);
}

async function descuentoLinea(linea) {
  if (estado.ticket.modo === 'devolucion') throw fallo(tx('Una devolución no lleva descuentos.'));
  if (linea.descuento) {
    const opcion = await elegir({
      titulo: tx('Descuento de la línea'),
      texto: tx('{nombre} tiene {descuento} de descuento.', { nombre: nombreLinea(linea), descuento: describirDescuento(linea.descuento) }),
      opciones: [{ texto: tx('Cambiar el descuento'), valor: 'cambiar' }, { texto: tx('Quitar el descuento'), valor: 'quitar' }],
    });
    if (!opcion) return;
    if (opcion === 'quitar') {
      linea.descuento = null;
      estado.resaltar = linea.id;
      cambio();
      evento('descuento', tEs('Se quitó el descuento de {nombre}', { nombre: linea.nombre }));
      return;
    }
  }
  const descuento = await pedirDescuento({ titulo: `${tx('Descuento')} · ${nombreLinea(linea)}`, baseCentavos: importeBruto(linea) });
  if (!descuento) return;
  const autorizado = await asegurarAutorizacion('descuento', tEs('Descuento de {descuento} a {nombre}', { descuento: descuentoGuardado(descuento), nombre: linea.nombre }));
  if (!autorizado) return;
  linea.descuento = descuento;
  estado.resaltar = linea.id;
  cambio();
  evento('descuento', tEs('Descuento de {descuento} a {nombre}', { descuento: descuentoGuardado(descuento), nombre: linea.nombre }));
}

async function descuentoTicket() {
  const t = estado.ticket;
  if (t.modo === 'devolucion') throw fallo(tx('Una devolución no lleva descuentos.'));
  if (t.lineas.length === 0) throw fallo(tx('Agrega productos antes de hacer un descuento.'));
  if (t.descuentoTicket) {
    const opcion = await elegir({
      titulo: tx('Descuento al ticket'),
      texto: tx('El ticket tiene {descuento} de descuento.', { descuento: describirDescuento(t.descuentoTicket) }),
      opciones: [{ texto: tx('Cambiar el descuento'), valor: 'cambiar' }, { texto: tx('Quitar el descuento'), valor: 'quitar' }],
    });
    if (!opcion) return;
    if (opcion === 'quitar') {
      t.descuentoTicket = null;
      cambio();
      evento('descuento', tEs('Se quitó el descuento a todo el ticket'));
      return;
    }
  }
  const calculo = calcular();
  const descuento = await pedirDescuento({ titulo: tx('Descuento a todo el ticket'), baseCentavos: calculo.subtotalCentavos });
  if (!descuento) return;
  const autorizado = await asegurarAutorizacion('descuento', tEs('Descuento de {descuento} a todo el ticket', { descuento: descuentoGuardado(descuento) }));
  if (!autorizado) return;
  t.descuentoTicket = descuento;
  cambio();
  evento('descuento', tEs('Descuento de {descuento} a todo el ticket', { descuento: descuentoGuardado(descuento) }));
}

function anularLinea(linea) {
  const t = estado.ticket;
  const detalle = calcular().lineas.find((l) => l.id === linea.id);
  t.lineas = t.lineas.filter((l) => l.id !== linea.id);
  t.lineasAnuladas += 1;
  t.lineasAnuladasCentavos += Math.abs(detalle?.importeCentavos ?? 0);
  if (t.lineas.length === 0) {
    t.descuentoTicket = null;
    // La autorización era para lo que llevaba este ticket: el siguiente cliente necesita la suya.
    // (La de una devolución sigue: es para esa devolución, que continúa.)
    if (t.modo !== 'devolucion') t.autorizacion = null;
  }
  estado.seleccion = null;
  cambio();
  avisar(tx('Línea anulada: {nombre}', { nombre: nombreLinea(linea) }), 'info', 2200);
  const importe = Math.abs(detalle?.importeCentavos ?? importeDe(linea));
  evento('articulo_anulado', `${cantidadYNombre(linea)} — ${dinero(importe)}`, { importeCentavos: importe });
}

function moverSeleccion(delta) {
  const lineas = estado.ticket.lineas;
  if (lineas.length === 0) return;
  const indice = lineas.findIndex((l) => l.id === estado.seleccion);
  const siguiente = indice === -1 ? lineas.length - 1 : Math.min(lineas.length - 1, Math.max(0, indice + delta));
  estado.seleccion = lineas[siguiente].id;
  pintarTicket();
}

// ===================================================================== autorizaciones

// Con el ticket.js de la versión anterior (una carga mezclada): como antes, solo un administrador.
const tipoAutorizacionAdmin = (devolucion) => (devolucion ? 'devolucion' : 'modificacion');
const tipoAutorizacionCruzada = moduloTicket.tipoAutorizacionCruzada ?? (() => null);
const autorizacionValePara = moduloTicket.autorizacionValePara ?? ((venta, tipo) => tipo === tipoAutorizacionAdmin(venta.tipo === 'devolucion'));

/**
 * Pide una autorización para lo que se va a hacer (`peticion`: 'descuento',
 * 'devolucion', 'precio' o 'venta-libre'). El admin que vende no la necesita.
 * Un descuento o una devolución los autoriza otro colaborador o un
 * administrador (nunca quien atiende esta caja); lo demás, un administrador.
 * La de un administrador vale para todo lo que lleve ese ticket: no se vuelve
 * a pedir. La de otro colaborador vale para lo que vio y autorizó: lo
 * siguiente que necesite autorización en ese ticket se pide otra vez (js/ticket.js).
 */
async function asegurarAutorizacion(peticion, detalle) {
  if (estado.personal.rol === 'admin') return true;
  const devolucion = estado.ticket.modo === 'devolucion';
  const tipo = tipoAutorizacionAdmin(devolucion);
  if (estado.ticket.autorizacion?.tipo === tipo) return true;
  const resultado = await pedirAutorizacion({ peticion, tipo, tipoCruzado: tipoAutorizacionCruzada(peticion), detalle });
  if (!resultado) return false;
  // `tipo` es el que quedó guardado: el del administrador o el de la verificación cruzada.
  estado.ticket.autorizacion = { id: resultado.id, admin: resultado.admin, nombre: resultado.nombreAdmin, tipo: resultado.tipo ?? tipo };
  cambio();
  avisar(tx('Autorizado por {nombre}.', { nombre: resultado.nombreAdmin }), 'ok');
  evento('autorizacion', tEs('{admin} autorizó: {detalle}', { admin: resultado.nombreAdmin, detalle }));
  return true;
}

/**
 * Antes de cobrar: lo que lleva el ticket tiene que estar autorizado por quien
 * puede autorizarlo. Cada cosa se pide al hacerla, así que aquí no debería
 * faltar nada; si falta (un ticket guardado que ya no cuadra con su
 * autorización), se pide ahora, antes de que el cliente pague: el servidor
 * rechazaría la venta ya cobrada.
 */
async function asegurarTicketAutorizado(calculo) {
  if (estado.personal.rol === 'admin') return true;
  const t = estado.ticket;
  const devolucion = t.modo === 'devolucion';
  const cambiada = t.lineas.find((l) => l.precioOriginalCentavos !== null && l.precioOriginalCentavos !== undefined);
  const resumen = {
    tipo: devolucion ? 'devolucion' : 'venta',
    descuentoLineasCentavos: calculo.descuentoLineasCentavos,
    descuentoTicketCentavos: calculo.descuentoTicketCentavos,
    cambiosPrecio: cambiada ? 1 : 0,
  };
  if (!moduloTicket.requiereAutorizacion(resumen)) return true;
  if (t.autorizacion && autorizacionValePara(resumen, t.autorizacion.tipo)) return true;
  if (cambiada) {
    const porUnidad = cambiada.unidad === 'peso' ? porUnidadDePeso(cambiada) : '';
    return asegurarAutorizacion('precio', tEs('Cambio de precio: {nombre} {antes} → {nuevo}', {
      nombre: cambiada.nombre, antes: `${dinero(cambiada.precioOriginalCentavos)}${porUnidad}`, nuevo: `${dinero(cambiada.precioUnitarioCentavos)}${porUnidad}`,
    }));
  }
  if (devolucion) return asegurarAutorizacion('devolucion', t.ventaOriginal ? tEs('Devolución del ticket {folio}', { folio: t.ventaOriginal }) : tEs('Devolución sin recibo'));
  return asegurarAutorizacion('descuento', tEs('Descuento de {descuento} a todo el ticket', { descuento: dinero(calculo.descuentoLineasCentavos + calculo.descuentoTicketCentavos) }));
}

/** Lo que se espera al servidor al autorizar (con internet tarda uno o dos segundos). */
const ESPERA_AUTORIZACION_MS = 12000;

/**
 * El diálogo del NIP de quien autoriza. Con `tipoCruzado` (descuento o
 * devolución) vale el de otro colaborador o el de un administrador; sin él,
 * solo el de un administrador.
 */
function pedirAutorizacion({ peticion, tipo, tipoCruzado, detalle }) {
  const cruzada = !!tipoCruzado;
  const nip = h('input', { id: 'aut-nip', type: 'password', inputmode: 'none', autocomplete: 'off', maxlength: 6 });
  const titulo = !cruzada ? tx('Autorización de administrador') : (peticion === 'devolucion' ? tx('Autorizar devolución') : tx('Autorizar descuento'));
  return abrirDialogo({
    titulo,
    cuerpo: [
      h('p', { class: 'dlg__texto' }, h('strong', { text: traducirTextoEvento(detalle) })),
      h('p', {
        class: 'dlg__nota',
        text: cruzada
          ? tx('Otro colaborador o un administrador escribe aquí su NIP. No puede ser quien atiende esta caja. El turno sigue abierto.')
          : tx('Un administrador escribe aquí su NIP. El turno de la cajera sigue abierto.'),
      }),
      h('div', { class: 'campo-pos' }, h('label', { for: 'aut-nip', text: cruzada ? tx('NIP de quien autoriza') : tx('NIP del administrador') }), nip),
      tecladoNumerico({ destino: nip }),
    ],
    botones: [
      { texto: tx('Cancelar'), valor: null, cerrar: true },
      { texto: tx('Autorizar'), valor: 'autorizar', principal: true },
    ],
    alAbrir: () => nip.focus(),
    alPulsar: async (_valor, ctx) => {
      if (!esNIP(nip.value)) throw new Error(cruzada ? tx('Escribe el NIP de 6 dígitos de quien autoriza.') : tx('Escribe el NIP de 6 dígitos del administrador.'));
      if (!claveCajaValida(local.leerClaveCaja())) throw new Error(tx('Esta caja todavía no tiene su clave: al cerrar el turno, un administrador debe configurarla otra vez («Asignar esta computadora a otra caja»).'));
      // Autorizar pasa por el servidor. Si la caja ya sabe que no hay conexión (aunque haya wifi), lo dice
      // al momento; y si el servidor no contesta, a los ESPERA_AUTORIZACION_MS (Firebase esperaría 30 s
      // con el diálogo en «Comprobando…»).
      if (!hayConexion()) throw new Error(tx('Sin conexión: para autorizar se necesita internet.'));
      ctx.error(tx('Comprobando…'), 'info');
      let resultado;
      try {
        resultado = await conTope(autorizarComoAdmin({ nip: nip.value, claveCaja: local.leerClaveCaja(), tipo, tipoCruzado, turno: estado.turno, detalle }), ESPERA_AUTORIZACION_MS);
      } catch (error) {
        nip.value = '';
        throw new Error(CREDENCIAL_INCORRECTA.has(String(error?.code ?? '')) ? tx('NIP incorrecto.') : mensajeDe(error));
      }
      if (!resultado) {
        nip.value = '';
        throw new Error(tx('Sin conexión: para autorizar se necesita internet.'));
      }
      ctx.cerrar(resultado);
    },
  });
}

// ===================================================================== devolución, espera y cancelación

function pedirFolioOriginal() {
  const campo = h('input', { id: 'folio-original', autocomplete: 'off', maxlength: 20, placeholder: tx('AAMMDD-CC-NNNN') });
  return abrirDialogo({
    titulo: tx('Devolución'),
    cuerpo: [
      h('p', { class: 'dlg__texto', text: tx('Escanea el código de barras del recibo original o escribe su folio.') }),
      h('label', { for: 'folio-original', text: tx('Folio del ticket original') }),
      campo,
      h('p', { class: 'dlg__nota', text: tx('Si el cliente no trae recibo, toca «Sin recibo». La devolución la autoriza otro colaborador o un administrador.') }),
    ],
    botones: [
      { texto: tx('Cancelar'), valor: null, cerrar: true },
      { texto: tx('Sin recibo'), valor: 'sin' },
      { texto: tx('Continuar'), valor: 'continuar', principal: true },
    ],
    alPulsar: (valor, ctx) => {
      if (valor === 'sin') {
        ctx.cerrar({ folio: '' });
        return;
      }
      const folio = folioDesdeTexto(campo.value);
      if (!folio) throw new Error(tx('Folio no válido: escanea el código del recibo o escribe AAMMDD-CC-NNNN.'));
      ctx.cerrar({ folio });
    },
  }).then((r) => (r ? r.folio : null));
}

async function alternarDevolucion() {
  const t = estado.ticket;
  if (t.modo === 'devolucion') {
    if (t.lineas.length) throw fallo(tx('Cobra o cancela la devolución antes de volver a la venta.'));
    estado.ticket = nuevoTicket();
    cambio();
    pintarEntrada();
    avisar(tx('De vuelta a la venta normal.'), 'info');
    return;
  }
  if (t.lineas.length) throw fallo(tx('La devolución va en un ticket aparte: cobra o pon en espera este ticket primero.'));
  const folio = await pedirFolioOriginal();
  if (folio === null) return;
  estado.ticket = { ...nuevoTicket(), modo: 'devolucion', ventaOriginal: folio || null };
  const autorizado = await asegurarAutorizacion('devolucion', folio ? tEs('Devolución del ticket {folio}', { folio }) : tEs('Devolución sin recibo'));
  if (!autorizado) {
    estado.ticket = nuevoTicket();
    cambio();
    return;
  }
  cambio();
  pintarEntrada();
  avisar(tx('Modo devolución: escanea los artículos que regresa el cliente.'), 'aviso');
  evento('devolucion_iniciada', folio ? tEs('Devolución del ticket {folio}', { folio }) : tEs('Devolución sin recibo'));
}

function ticketsEnEspera() {
  return local.leerEspera(estado.turno.caja).filter((t) => t.turno === estado.turno.id);
}

/** «3 artículo(s) · $12.50» como se guarda en los movimientos en vivo (para mostrarlo: traducirTextoEvento). */
function resumenTicket(ticket) {
  const c = calcular(ticket);
  const valores = { articulos: Math.abs(c.articulos), total: dinero(c.totalCentavos) };
  return ticket.modo === 'devolucion' ? tEs('{articulos} artículo(s) · {total} · devolución', valores) : tEs('{articulos} artículo(s) · {total}', valores);
}

function guardarEnEspera() {
  const lista = ticketsEnEspera();
  if (lista.length >= local.MAXIMO_EN_ESPERA) throw fallo(tx('Ya hay {n} tickets en espera: recupera o cobra alguno.', { n: local.MAXIMO_EN_ESPERA }));
  lista.push({ id: `e${Date.now().toString(36)}`, turno: estado.turno.id, guardadoEn: Date.now(), ticket: estado.ticket });
  local.guardarEspera(estado.turno.caja, lista);
  evento('espera', tEs('Ticket en espera — {resumen}', { resumen: resumenTicket(estado.ticket) }));
  estado.ticket = nuevoTicket();
  estado.seleccion = null;
  cambio();
  pintarEntrada();
  avisar(tx('Ticket en espera. Recupéralo con «En espera» (F6).'), 'ok');
}

function recuperarDeEspera(id) {
  let lista = ticketsEnEspera();
  const elegido = lista.find((t) => t.id === id);
  if (!elegido) return;
  lista = lista.filter((t) => t.id !== id);
  if (estado.ticket.lineas.length) lista.push({ id: `e${Date.now().toString(36)}`, turno: estado.turno.id, guardadoEn: Date.now(), ticket: estado.ticket });
  local.guardarEspera(estado.turno.caja, lista);
  estado.ticket = { ...nuevoTicket(), ...elegido.ticket };
  estado.seleccion = null;
  cambio();
  pintarEntrada();
  avisar(tx('Ticket recuperado.'), 'ok');
  evento('recuperada', tEs('Ticket recuperado — {resumen}', { resumen: resumenTicket(estado.ticket) }));
}

async function enEspera() {
  const lista = ticketsEnEspera();
  const conLineas = estado.ticket.lineas.length > 0;
  if (lista.length === 0) {
    if (conLineas) guardarEnEspera();
    else avisar(tx('No hay tickets en espera.'), 'info');
    return;
  }
  const opciones = [];
  if (conLineas) opciones.push({ texto: tx('Poner este ticket en espera'), valor: 'guardar', detalle: traducirTextoEvento(resumenTicket(estado.ticket)) });
  for (const t of lista) opciones.push({ texto: tx('Ticket de las {hora}', { hora: hora(t.guardadoEn) }), valor: t.id, detalle: traducirTextoEvento(resumenTicket(t.ticket)) });
  const elegido = await elegir({
    titulo: tx('Tickets en espera'),
    texto: conLineas ? tx('Si recuperas otro, el ticket actual queda en espera.') : tx('Elige el ticket que quieres recuperar.'),
    opciones,
  });
  if (!elegido) return;
  if (elegido === 'guardar') guardarEnEspera();
  else recuperarDeEspera(elegido);
}

function registrarCancelacion(ticket, motivo) {
  const total = Math.abs(calcular(ticket).totalCentavos);
  const movimiento = registrarMovimiento({ turno: estado.turno, personal: estado.personal, tipo: 'cancelacion', importeCentavos: total, motivo });
  movimiento.promesa.catch((error) => avisar(tx('No se pudo registrar la cancelación: {error}', { error: mensajeDe(error) }), 'error', 0));
  return movimiento;
}

async function cancelarTicket() {
  const t = estado.ticket;
  if (t.lineas.length === 0) {
    if (t.modo === 'devolucion' || t.descuentoTicket || t.autorizacion) {
      estado.ticket = nuevoTicket();
      cambio();
      pintarEntrada();
    }
    return;
  }
  const calculo = calcular();
  const seguro = await confirmar({
    titulo: tc('titulo', 'Cancelar ticket'),
    texto: Math.abs(calculo.articulos) === 1
      ? tc('1', 'Se cancela el ticket de {articulos} artículo(s) por {total}.', { articulos: 1, total: dinero(calculo.totalCentavos) })
      : tx('Se cancela el ticket de {articulos} artículo(s) por {total}.', { articulos: Math.abs(calculo.articulos), total: dinero(calculo.totalCentavos) }),
    nota: tx('La cancelación queda registrada en el corte del turno.'),
    aceptar: tx('Cancelar ticket'),
    cancelar: tx('Volver'),
    peligro: true,
  });
  if (!seguro) return;
  registrarCancelacion(t, tEs('{articulos} artículo(s)', { articulos: Math.abs(calculo.articulos) }));
  evento('venta_cancelada', tEs('Venta cancelada — {total} ({articulos} artículos)', { total: dinero(Math.abs(calculo.totalCentavos)), articulos: Math.abs(calculo.articulos) }),
    { importeCentavos: Math.abs(calculo.totalCentavos), ticket: t });
  estado.ticket = nuevoTicket();
  estado.seleccion = null;
  cambio();
  pintarEntrada();
  avisar(tx('Ticket cancelado.'), 'info');
}

// ===================================================================== cobro

async function cobrarTicket() {
  const t = estado.ticket;
  if (t.lineas.length === 0) return;
  const cobrada = estado.ventas.find((v) => v.id === t.id);
  if (cobrada) {
    soltarTicketCobrado(cobrada);
    return;
  }
  await exigirRelojBien();
  const calculo = calcular();
  const devolucion = t.modo === 'devolucion';
  if (devolucion && calculo.totalCentavos >= 0) throw fallo(tx('La devolución no tiene importe.'));
  if (!devolucion && calculo.totalCentavos < 0) throw fallo(tx('El total no puede ser negativo.'));
  if (!(await asegurarTicketAutorizado(calculo))) return;
  let pagos = [];
  if (calculo.totalCentavos !== 0) {
    try {
      pagos = await cobrar({
        totalCentavos: calculo.totalCentavos,
        devolucion,
        alCambiar: (cobro) => {
          cobroCliente = cobro;
          avisarCliente();
        },
      });
    } finally {
      cobroCliente = null;
    }
    if (pagos === null) {
      avisarCliente();
      return;
    }
  } else {
    const seguro = await confirmar({ titulo: tx('Ticket sin importe'), texto: tx('El total es $0.00. ¿Registrar el ticket así?'), aceptar: tx('Registrar') });
    if (!seguro) return;
  }
  cronometrar('cobroConfirmado');
  await finalizarVenta(calculo, pagos);
}

async function finalizarVenta(calculo, pagos) {
  const t = estado.ticket;
  const turno = estado.turno;
  const tipo = t.modo === 'devolucion' ? 'devolucion' : 'venta';
  const ahora = new Date();
  const dia = claveDia(ahora);
  const numero = local.tomarNumero(turno.caja, dia);
  // La autorización del ticket, si es de su clase: de una venta o de una devolución (de un administrador o cruzada).
  const clasesAutorizacion = tipo === 'devolucion' ? ['devolucion', 'devolucion-cruzada'] : ['modificacion', 'descuento-cruzado'];
  const autorizacion = clasesAutorizacion.includes(t.autorizacion?.tipo) ? t.autorizacion : null;
  const venta = armarVenta(calculo, pagos, {
    folio: folioVenta(ahora, turno.numeroCaja, numero),
    numero,
    dia,
    tipo,
    turno: turno.id,
    caja: turno.caja,
    cajaNombre: turno.cajaNombre,
    numeroCaja: turno.numeroCaja,
    tienda: turno.tienda,
    tiendaNombre: turno.tiendaNombre,
    cajero: estado.personal.usuario,
    cajeroNombre: estado.personal.nombre,
    fecha: Timestamp.fromDate(ahora),
    lineasAnuladas: t.lineasAnuladas,
    lineasAnuladasCentavos: t.lineasAnuladasCentavos,
    autorizacion: autorizacion?.id ?? null,
    autorizadoPor: autorizacion?.admin ?? null,
    ventaOriginal: tipo === 'devolucion' ? t.ventaOriginal : null,
  });
  const errores = validarVenta(venta);
  if (errores.length) {
    console.error('Venta no válida', errores, venta);
    throw fallo(tx('No se pudo registrar el ticket ({error}). Avisa a un administrador.', { error: errores[0] }));
  }
  const { id, promesa } = guardarVenta(venta, t.id);
  promesa.catch(() => {}); // el aviso de un rechazo se pone abajo, ya sabiendo si el equipo guardó la venta
  const salidaAnotada = moverExistencias(id, venta, promesa);
  eventosDeCobro(venta, t);
  // El recibo sale cuando la venta (y lo que saca de las existencias) ya está en el disco de la
  // computadora: ver enDisco. Hasta entonces el ticket sigue en pantalla: si el equipo no pudo
  // guardarla no hay recibo ni se pierde el ticket, se cobra otra vez (la venta lleva el id del
  // ticket: no se duplica).
  const [guardada] = await Promise.all([enDisco('ventas', id), conTope(salidaAnotada, ESPERA_DISCO_MS)]);
  if (guardada === false) {
    throw fallo(tx('No se pudo guardar el ticket en esta computadora. Cóbralo otra vez; si se repite, avisa a un administrador.'));
  }
  cronometrar('cobroMarca', 'disco');
  promesa.catch((error) => {
    console.error(error);
    avisar(tx('El servidor rechazó el ticket {folio}: {error}. Avisa a un administrador.', { folio: venta.folio, error: mensajeDe(error) }), 'error', 0);
  });
  estado.ultimaVenta = { id, ...venta };
  if (estado.ticket === t) {
    estado.ticket = nuevoTicket();
    estado.seleccion = null;
    local.guardarTicket(turno.caja, estado.ticket);
  }
  imprimirVenta(venta);
  cronometrar('cobroTermina', venta.lineas.length);
  mostrarCobrado(venta);
  pintarTicket();
  pintarEntrada();
  sonar('venta');
}

/**
 * Lo vendido sale de las existencias de la tienda (la devolución lo regresa):
 * se decide ahora (productos con existencias en la tienda, contados antes de
 * la venta) y se manda cuando el servidor confirma la venta, que las reglas
 * cotejan. Mientras tanto queda anotado en el equipo: sin internet la
 * confirmación puede tardar horas, y si en ese rato la caja se recarga o se
 * apaga, la salida sigue ahí y se manda después (revisarSalidas). Nada de esto
 * detiene la venta.
 * @returns {Promise<void>} se cumple cuando la salida ya quedó anotada en el equipo (o no hay nada que anotar)
 */
function moverExistencias(ventaId, venta, guardada) {
  if (!estado.existencias) return Promise.resolve();
  try {
    const cuando = venta.fecha.toMillis();
    const movimientos = movimientosDeVenta(venta, (productoId) => estado.catalogo.get(productoId) ?? null)
      .filter((m) => cuentaDesdeConteo(estado.existencias.get(m.producto), 'enTienda', cuando));
    if (!movimientos.length) return Promise.resolve();
    const usuario = estado.personal.usuario;
    const cajaId = estado.turno.caja;
    const salida = { venta: ventaId, usuario, tienda: venta.tienda, tipo: venta.tipo, cuando, movimientos };
    // Una salida por venta: si un cobro anterior de este mismo ticket se quedó a medias (la caja se
    // apagó antes de guardar la venta), la salida que dejó anotada se sustituye por la de este cobro.
    const anotada = enExclusiva(() => local.guardarSalidas(cajaId, [...local.leerSalidas(cajaId).filter((s) => s.venta !== ventaId), salida]));
    anotada
      .then((ok) => (ok
        ? guardada.then(() => despacharSalida(ventaId), () => tomarSalida(ventaId, cuando))
        // El equipo no dejó anotarla: como antes, sale cuando el servidor confirme (si la caja sigue abierta).
        : guardada.then(() => registrarSalidaDeVenta({ ventaId, venta, movimientos, usuario }))))
      .catch(() => {});
    return anotada.then(() => {}, () => {});
  } catch (error) {
    console.warn('No se movieron las existencias de la venta', error);
    return Promise.resolve();
  }
}

/** Una a la vez, también entre dos ventanas de la caja abiertas en la misma computadora. */
function enExclusiva(tarea) {
  return navigator.locks?.request ? navigator.locks.request('aguila.pos.salidas', tarea) : Promise.resolve().then(tarea);
}

/**
 * Saca de la lista del equipo la salida de esa venta; null si ya no estaba (ya se mandó, o la
 * tomó otra ventana). Con `cuando` solo la saca si es la de ese cobro: para descartar la de un
 * cobro que no llegó a guardarse sin llevarse la del cobro bueno que vino después.
 */
function tomarSalida(ventaId, cuando = null) {
  return enExclusiva(() => {
    const cajaId = estado.asignacion?.id;
    if (!cajaId) return null;
    const lista = local.leerSalidas(cajaId);
    const salida = lista.find((s) => s.venta === ventaId && (cuando === null || s.cuando === cuando)) ?? null;
    if (salida) local.guardarSalidas(cajaId, lista.filter((s) => s !== salida));
    return salida;
  });
}

/**
 * El servidor ya tiene la venta: lo que sacó va a las existencias, una sola vez.
 * Si mientras esperaba (sin internet pueden ser horas) alguien contó ese producto
 * en la tienda, el conteo ya incluye la venta y ese renglón no se manda.
 */
async function despacharSalida(ventaId) {
  const salida = await tomarSalida(ventaId);
  if (!salida) return false;
  const movimientos = estado.existencias && Number.isFinite(salida.cuando)
    ? salida.movimientos.filter((m) => cuentaDesdeConteo(estado.existencias.get(m.producto), 'enTienda', salida.cuando))
    : salida.movimientos;
  if (movimientos.length) registrarSalidaDeVenta({ ventaId, venta: { tienda: salida.tienda, tipo: salida.tipo }, movimientos, usuario: salida.usuario });
  return true;
}

let revisandoSalidas = null;

/**
 * Las salidas que se quedaron esperando en el equipo (la caja se recargó o se
 * apagó sin internet antes de que el servidor confirmara sus ventas): se mandan
 * las de las ventas que el servidor ya tiene y se olvidan las de las que rechazó.
 * Las de otra persona esperan a que vuelva a entrar en esta computadora.
 * @returns {Promise<number>} cuántas se mandaron
 */
function revisarSalidas() {
  revisandoSalidas ??= (async () => {
    const cajaId = estado.asignacion?.id;
    const correo = auth.currentUser?.email;
    if (!cajaId || !correo) return 0;
    const yo = usuarioDe(String(correo).toLowerCase());
    let enviadas = 0;
    for (const salida of local.leerSalidas(cajaId).filter((s) => s.usuario === yo)) {
      const como = await estadoDeVenta(salida.venta);
      if (como === 'confirmada') enviadas += (await despacharSalida(salida.venta)) ? 1 : 0;
      else if (como === 'rechazada') await tomarSalida(salida.venta, salida.cuando);
    }
    return enviadas;
  })().catch((error) => {
    console.warn('No se revisaron las salidas de existencias', error);
    return 0;
  }).finally(() => { revisandoSalidas = null; });
  return revisandoSalidas;
}

/** Movimientos en vivo del cobro: cada pago con lo que queda por cobrar, y la venta (o devolución) completada. */
function eventosDeCobro(venta, ticket) {
  const devolucion = venta.tipo === 'devolucion';
  let saldo = Math.abs(venta.totalCentavos + venta.redondeoCentavos);
  for (const p of venta.pagos) {
    saldo = Math.max(0, saldo - Math.abs(p.importeCentavos));
    const metodo = NOMBRE_METODO[p.metodo] ?? p.metodo;
    const monto = Math.abs(p.metodo === 'efectivo' && p.recibidoCentavos ? p.recibidoCentavos : p.importeCentavos);
    evento('pago', devolucion
      ? tEs('Reembolso en {metodo} {importe} de {folio}', { metodo: metodo.toLowerCase(), importe: dinero(Math.abs(p.importeCentavos)), folio: venta.folio })
      : tEs('{metodo} {monto} en {folio} (saldo {saldo})', { metodo, monto: dinero(monto), folio: venta.folio, saldo: dinero(saldo) }),
    { importeCentavos: p.importeCentavos, folio: venta.folio, ticket });
  }
  const metodos = [...new Set(venta.pagos.map((p) => (NOMBRE_METODO[p.metodo] ?? p.metodo).toLowerCase()))].join(' + ') || tEs('sin pago');
  const valores = { folio: venta.folio, total: dinero(venta.totalCentavos), articulos: Math.abs(venta.articulos), metodos };
  if (devolucion) {
    evento('devolucion_completada', venta.ventaOriginal
      ? tEs('Devolución {folio} — {total} ({articulos} artículos, reembolso {metodos}), del ticket {original}', { ...valores, original: venta.ventaOriginal })
      : tEs('Devolución {folio} — {total} ({articulos} artículos, reembolso {metodos})', valores),
    { importeCentavos: venta.totalCentavos, folio: venta.folio, ticket });
  } else {
    evento('venta_completada', venta.cambioCentavos > 0
      ? tEs('Venta {folio} completada — {total} ({articulos} artículos, {metodos}), cambio {cambio}', { ...valores, cambio: dinero(venta.cambioCentavos) })
      : tEs('Venta {folio} completada — {total} ({articulos} artículos, {metodos})', valores),
    { importeCentavos: venta.totalCentavos, folio: venta.folio, ticket });
  }
}

function imprimirVenta(venta, { copia = false } = {}) {
  const recibo = reciboVenta(venta, { tienda: estado.tienda, config: estado.config, copia });
  cronometrar('cobroMarca', 'recibo');
  imprimirSeguro(recibo);
  cronometrar('cobroMarca', 'impreso');
}

/**
 * La impresora abre el cajón con todo lo que imprime: una copia de un ticket o
 * un corte X lo abren sin venta. Queda registrado como apertura de cajón, con
 * el motivo, igual que «Abrir cajón».
 */
function registrarAperturaPorImpresion(motivo) {
  if (!estado.turno || !estado.personal) return;
  const movimiento = registrarMovimiento({ turno: estado.turno, personal: estado.personal, tipo: 'apertura', importeCentavos: 0, motivo });
  movimiento.promesa.catch((error) => avisar(tx('No se pudo registrar la apertura: {error}', { error: mensajeDe(error) }), 'error', 0));
  evento('efectivo', tEs('Apertura de cajón sin venta — {motivo}', { motivo }), { importeCentavos: 0, ticket: null });
}

/** Copia de un ticket ya cobrado (abre el cajón: queda registrado). */
function imprimirCopia(venta) {
  imprimirVenta(venta, { copia: true });
  registrarAperturaPorImpresion(tEs('Copia del ticket {folio}', { folio: venta.folio }));
}

function mostrarCobrado(venta) {
  estado.cobrado = venta;
  const devolucion = venta.tipo === 'devolucion';
  const panel = $('ticket-cobrado');
  panel.dataset.tipo = venta.tipo;
  $('cobrado-titulo').textContent = devolucion ? tx('Devolución registrada') : tx('Venta registrada');
  $('cobrado-folio').textContent = tx('Ticket {numero}', { numero: venta.folio });
  $('cobrado-total').textContent = dinero(Math.abs(venta.totalCentavos + venta.redondeoCentavos));
  $('cobrado-pago-titulo').textContent = devolucion ? tx('Se devolvió') : tx('Pagó');
  $('cobrado-pago').textContent = venta.pagos.length
    ? venta.pagos.map((p) => `${nombreMetodo(p.metodo)} ${dinero(Math.abs(p.recibidoCentavos ?? p.importeCentavos))}`).join(' + ')
    : '—';
  $('cobrado-cambio-bloque').hidden = venta.cambioCentavos <= 0;
  $('cobrado-cambio').textContent = dinero(venta.cambioCentavos);
  panel.hidden = false;
}

function ocultarCobrado() {
  if (!estado.cobrado) return;
  estado.cobrado = null;
  $('ticket-cobrado').hidden = true;
  pintarTicket();
}

// ===================================================================== tickets del turno

function vistaRecibo(venta) {
  const recibo = reciboVenta(venta, { tienda: estado.tienda, config: estado.config });
  recibo.classList.add('recibo--vista');
  return recibo;
}

async function verTicket(venta) {
  await abrirDialogo({
    titulo: tx('Ticket {numero}', { numero: venta.folio }),
    cuerpo: [h('div', { class: 'vista-recibo' }, vistaRecibo(venta))],
    botones: [
      { texto: tx('Cerrar'), valor: null, cerrar: true },
      { texto: tx('Reimprimir'), valor: 'reimprimir', principal: true },
    ],
    alPulsar: (_valor, ctx) => {
      imprimirCopia(venta);
      ctx.cerrar(true);
    },
  });
}

async function ticketsDelTurno() {
  const ventas = [...estado.ventas].sort((a, b) => (milisDe(b.fecha) ?? 0) - (milisDe(a.fecha) ?? 0));
  if (ventas.length === 0) {
    avisar(tx('Todavía no hay tickets en este turno.'), 'info');
    return;
  }
  let elegida = null;
  const vista = h('div', { class: 'vista-recibo', hidden: true });
  const lista = h('ul', { class: 'lista-pos' }, ventas.map((v) => h('li', null, h('button', { type: 'button', dataset: { id: v.id } },
    h('span', { text: `${v.folio}${v.tipo === 'devolucion' ? ` · ${tx('devolución')}` : ''}` }),
    h('small', {
      text: `${hora(v.fecha)} · ${Math.abs(v.articulos) === 1 ? tc('1', '{n} art.', { n: 1 }) : tx('{n} art.', { n: Math.abs(v.articulos) })} · ${v.pagos.map((p) => nombreMetodo(p.metodo)).join(' + ') || '—'}${v.pendiente ? ` · ${tx('por enviar')}` : ''}`,
    }),
    h('strong', { text: dinero(v.totalCentavos) })))));
  await abrirDialogo({
    titulo: tx('Tickets del turno ({n})', { n: ventas.length }),
    clase: 'dlg--ancho',
    cuerpo: [h('div', { style: 'display:grid; grid-template-columns:minmax(0,1fr) auto; gap:16px; align-items:start' },
      h('div', { style: 'max-height:62vh; overflow:auto' }, lista), vista)],
    botones: [
      { texto: tx('Cerrar'), valor: null, cerrar: true },
      { texto: tx('Reimprimir'), valor: 'reimprimir', principal: true },
    ],
    alAbrir: (ctx) => {
      ctx.boton('reimprimir').disabled = true;
      lista.addEventListener('click', (e) => {
        const boton = e.target.closest('button[data-id]');
        if (!boton) return;
        elegida = ventas.find((v) => v.id === boton.dataset.id);
        for (const b of lista.querySelectorAll('button')) b.setAttribute('aria-current', String(b === boton));
        vista.hidden = false;
        vista.replaceChildren(vistaRecibo(elegida));
        ctx.boton('reimprimir').disabled = false;
      });
    },
    alPulsar: () => {
      if (!elegida) throw new Error(tx('Elige un ticket de la lista.'));
      imprimirCopia(elegida);
      avisar(tx('Copia del ticket {folio} enviada a la impresora.', { folio: elegida.folio }), 'ok');
    },
  });
}

// ===================================================================== efectivo: movimientos, cajón, cortes

function resumenActual() {
  return resumirTurno({ turno: estado.turno, ventas: estado.ventas, movimientos: estado.movimientos, departamentos: estado.config.departamentos });
}

async function movimientoEfectivo(tipo) {
  await exigirRelojBien();
  const datos = await pedirMovimiento(tipo);
  if (!datos) return;
  if (tipo !== 'entrada' && datos.importeCentavos > resumenActual().efectivo.esperadoCentavos) {
    throw fallo(tx('El monto es mayor que el efectivo que debería haber en el cajón. Revisa el monto.'));
  }
  const movimiento = registrarMovimiento({ turno: estado.turno, personal: estado.personal, tipo, importeCentavos: datos.importeCentavos, motivo: datos.motivo });
  movimiento.promesa.catch((error) => avisar(tx('No se pudo guardar el movimiento: {error}', { error: mensajeDe(error) }), 'error', 0));
  // El comprobante (y con él el cajón) sale cuando el movimiento ya está en el disco del equipo: ver enDisco.
  if (await enDisco('movimientosCaja', movimiento.id) === false) return;
  imprimirSeguro(comprobanteMovimiento(movimiento.datos, { tienda: estado.tienda, config: estado.config, turno: estado.turno }));
  avisar(tx('{movimiento} de {importe} registrado.', { movimiento: nombreMovimiento(tipo), importe: dinero(datos.importeCentavos) }), 'ok');
  const valores = { movimiento: NOMBRE_MOVIMIENTO[tipo], importe: dinero(datos.importeCentavos), motivo: datos.motivo };
  evento('efectivo', datos.motivo ? tEs('{movimiento} de {importe} — {motivo}', valores) : tEs('{movimiento} de {importe}', valores), { importeCentavos: datos.importeCentavos, ticket: null });
}

/**
 * Abrir el cajón sin venta. Primero se pregunta si sale o entra dinero: así se
 * registra como Pago desde caja, Retiro o Entrada, con su monto, y el corte lo
 * descuenta o lo suma (una apertura a secas no cambia el efectivo esperado: lo
 * que se sacara así saldría como faltante). Si no sale ni entra dinero, el
 * motivo es obligatorio.
 */
async function abrirCajon() {
  const elegido = await elegir({
    titulo: tc('titulo', 'Abrir cajón'),
    texto: tx('¿Sale o entra dinero del cajón? El corte solo descuenta o suma lo que se registra aquí.'),
    opciones: [
      { valor: 'pago', texto: tx('Sale dinero para pagar algo'), detalle: tx('Pago desde caja · un proveedor, una compra o un gasto') },
      { valor: 'retiro', texto: tx('Sale dinero a la caja fuerte o al dueño'), detalle: tx('Retiro de efectivo') },
      { valor: 'entrada', texto: tx('Entra dinero al cajón'), detalle: tx('Entrada de efectivo · más cambio o más fondo') },
      { valor: 'nada', texto: tx('No sale ni entra dinero'), detalle: tx('Cambiar un billete, revisar algo') },
    ],
  });
  if (elegido === null) return undefined;
  if (elegido !== 'nada') return movimientoEfectivo(elegido);
  const motivo = await pedirTexto({
    titulo: tc('titulo', 'Abrir cajón'),
    etiqueta: tx('Para qué lo abres'),
    placeholder: tx('Ej. cambiar un billete de $50'),
    nota: tx('Se imprime un comprobante (la impresora abre el cajón) y queda registrado en el corte, con este motivo.'),
    obligatorio: true,
    faltante: tx('Escribe para qué abres el cajón.'),
    aceptar: tx('Abrir cajón'),
  });
  if (motivo === null) return undefined;
  const movimiento = registrarMovimiento({ turno: estado.turno, personal: estado.personal, tipo: 'apertura', importeCentavos: 0, motivo });
  movimiento.promesa.catch((error) => avisar(tx('No se pudo registrar la apertura: {error}', { error: mensajeDe(error) }), 'error', 0));
  if (await enDisco('movimientosCaja', movimiento.id) === false) return undefined;
  imprimirSeguro(comprobanteMovimiento(movimiento.datos, { tienda: estado.tienda, config: estado.config, turno: estado.turno }));
  evento('efectivo', tEs('Apertura de cajón sin venta — {motivo}', { motivo }), { importeCentavos: 0, ticket: null });
  return undefined;
}

async function corteX() {
  const resumen = resumenActual();
  const ocultar = estado.config.conteoCiego && estado.personal.rol !== 'admin';
  const imprimirX = () => {
    imprimirSeguro(reciboTurno(estado.turno, resumen, { tienda: estado.tienda, config: estado.config, tipo: 'X', ocultarEfectivo: ocultar }));
    registrarAperturaPorImpresion(tEs('Corte X'));
  };
  imprimirX();
  await mostrarCorte({ turno: estado.turno, resumen, tipo: 'X', pendientes: estado.pendientes, alReimprimir: imprimirX, terminar: tx('Volver a vender'), ocultarEsperado: ocultar });
}

/** Lo que se espera a Firebase al comprobar un NIP: sin verificador en el equipo, y cuando el verificador dice que no. */
const ESPERA_NIP_MS = 7000;
const ESPERA_NIP_SEGUNDA_MS = 3000;

/**
 * Comprueba el NIP de quien tiene el turno. Primero contra el verificador guardado en
 * este equipo al abrir el turno (js/verificador.js): es el mismo NIP, se comprueba al
 * momento y no depende de la red (con wifi pero sin internet, preguntar antes a
 * Firebase dejaba la caja 7 s en «Comprobando…» en cada desbloqueo). Si no coincide,
 * o no hay verificador, decide Firebase mientras conteste.
 */
async function verificarNip(nip) {
  if (!nip) throw new Error(tx('Escribe tu NIP.'));
  const guardado = local.leerVerificador(estado.turno.caja);
  const mio = guardado?.usuario === estado.personal.usuario ? guardado : null;
  if (mio && await comprobarVerificador(nip, mio)) return undefined;
  const sinServidor = () => new Error(mio ? tx('NIP incorrecto.') : tx('Sin conexión y sin verificación guardada en este equipo: conecta la caja a internet.'));
  if (!navigator.onLine) throw sinServidor();
  try {
    await Promise.race([
      comprobarSecretoEnServidor(nip),
      new Promise((_, rechazar) => setTimeout(() => rechazar(Object.assign(new Error('tiempo'), { code: 'auth/network-request-failed' })), mio ? ESPERA_NIP_SEGUNDA_MS : ESPERA_NIP_MS)),
    ]);
    return undefined;
  } catch (error) {
    const codigo = String(error?.code ?? '');
    if (codigo === 'auth/network-request-failed') throw sinServidor();
    if (['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials'].includes(codigo)) throw new Error(tx('NIP incorrecto.'));
    throw new Error(mensajeDe(error));
  }
}

function confirmarConNip({ titulo, texto, aceptar = tx('Confirmar') }) {
  const campo = h('input', { id: 'confirmar-nip', type: 'password', inputmode: 'none', autocomplete: 'off', maxlength: 72 });
  return abrirDialogo({
    titulo,
    cuerpo: [h('p', { class: 'dlg__texto', text: texto }), h('div', { class: 'campo-pos' }, h('label', { for: 'confirmar-nip', text: tx('Tu NIP') }), campo), tecladoNumerico({ destino: campo })],
    botones: [
      { texto: tx('Cancelar'), valor: null, cerrar: true },
      { texto: aceptar, valor: 'aceptar', principal: true },
    ],
    alPulsar: async (_valor, ctx) => {
      ctx.error(tx('Comprobando…'), 'info');
      try {
        await verificarNip(campo.value);
      } catch (error) {
        campo.value = '';
        campo.focus();
        throw error;
      }
      ctx.cerrar(true);
    },
  }).then((r) => r === true);
}

/**
 * Cierra un turno: resumen, lote turno + caja, corte Z impreso y en pantalla.
 * Sin conexión el cierre queda en cola y se envía al volver la red.
 */
async function completarCierre({ turno, ventas, movimientos, config, tienda, conteo, quien, nota = null, pendientesPrevios = 0 }) {
  const ahora = Date.now();
  const resumen = resumirTurno({ turno, ventas, movimientos, departamentos: config.departamentos, hasta: ahora });
  const diferencia = conteo.totalCentavos - resumen.efectivo.esperadoCentavos;
  const promesa = cerrarTurno({ turno, resumen, contadoCentavos: conteo.totalCentavos, conteo: conteo.conteo, diferenciaCentavos: diferencia, nota, quien });
  let resultado;
  try {
    resultado = await esperarConfirmacion(promesa, ESPERA_CONFIRMACION_MS);
  } catch (error) {
    throw fallo(tx('El servidor no aceptó el cierre del turno: {error}', { error: mensajeDe(error) }));
  }
  promesa.catch((error) => avisar(tx('El cierre del turno no se pudo guardar: {error}. Avisa a un administrador.', { error: mensajeDe(error) }), 'error', 0));
  const cifras = { vendido: dinero(resumen.totalCentavos), contado: dinero(conteo.totalCentavos), diferencia: dinero(diferencia) };
  registrarEvento({
    turno,
    personal: estado.personal,
    tipo: 'turno_cerrado',
    texto: quien !== turno.cajero
      ? tEs('Turno de {cajera} cerrado por {quien} — vendido {vendido}, contado {contado}, diferencia {diferencia}', { cajera: turno.cajeroNombre, quien: estado.personal?.nombre ?? quien, ...cifras })
      : tEs('Turno cerrado — vendido {vendido}, contado {contado}, diferencia {diferencia}', cifras),
    importeCentavos: conteo.totalCentavos,
  });
  const cerrado = { ...turno, estado: 'cerrado', cerradoEn: ahora, cerradoPor: quien, cierreForzado: quien !== turno.cajero, efectivoContadoCentavos: conteo.totalCentavos, conteo: conteo.conteo };
  const imprimirZ = () => imprimirSeguro(reciboTurno(cerrado, resumen, { tienda, config, tipo: 'Z', contadoCentavos: conteo.totalCentavos, ahora }));
  await enDisco('turnos', turno.id); // lo anotado arriba, en el disco antes de abrir la impresión
  imprimirZ();
  await mostrarCorte({
    turno: cerrado,
    resumen,
    tipo: 'Z',
    contadoCentavos: conteo.totalCentavos,
    pendientes: pendientesPrevios + (resultado === 'pendiente' ? 1 : 0),
    alReimprimir: imprimirZ,
  });
}

async function cerrarMiTurno() {
  if (estado.ticket.lineas.length) throw fallo(tx('Cobra o cancela el ticket en curso antes de cerrar el turno.'));
  await exigirRelojBien();
  const espera = ticketsEnEspera();
  const seguir = await confirmar({
    titulo: tc('titulo', 'Cerrar turno'),
    texto: tx('Vas a cerrar tu turno en {caja}. Primero cuenta todo el efectivo del cajón.', { caja: estado.turno.cajaNombre }),
    nota: espera.length === 0 ? null
      : espera.length === 1 ? tc('1', 'Hay {n} ticket(s) en espera: se cancelarán y quedarán registrados en el corte.', { n: 1 })
        : tx('Hay {n} ticket(s) en espera: se cancelarán y quedarán registrados en el corte.', { n: espera.length }),
    aceptar: tx('Contar el efectivo'),
  });
  if (!seguir) return;
  const previo = resumenActual();
  const conteo = await contarEfectivo({
    titulo: tx('Cierre de turno · conteo del efectivo'),
    nota: tx('Cuenta TODO el efectivo del cajón, incluido el fondo inicial.'),
    esperadoCentavos: estado.config.conteoCiego ? null : previo.efectivo.esperadoCentavos,
  });
  if (!conteo) return;
  const confirmado = await confirmarConNip({
    titulo: tx('Confirma el cierre'),
    texto: tx('Efectivo contado: {monto}. Escribe tu NIP para cerrar el turno e imprimir tu corte.', { monto: dinero(conteo.totalCentavos) }),
    aceptar: tx('Cerrar turno'),
  });
  if (!confirmado) return;

  estado.cerrando = true;
  try {
    const movimientos = [...estado.movimientos];
    for (const t of espera) {
      const m = registrarCancelacion(t.ticket, tEs('Ticket en espera cancelado al cerrar el turno'));
      evento('venta_cancelada', tEs('Ticket en espera cancelado al cerrar el turno — {importe}', { importe: dinero(m.datos.importeCentavos) }),
        { importeCentavos: m.datos.importeCentavos, ticket: t.ticket });
      if (!movimientos.some((x) => x.id === m.id)) movimientos.push({ id: m.id, ...m.datos });
    }
    local.borrarEspera(estado.turno.caja);
    await completarCierre({
      turno: estado.turno,
      ventas: estado.ventas,
      movimientos,
      config: estado.config,
      tienda: estado.tienda,
      conteo,
      quien: estado.personal.usuario,
      pendientesPrevios: estado.pendientes,
    });
  } catch (error) {
    estado.cerrando = false;
    throw error;
  }
  await salir({ turnoCerrado: true, mensaje: tx('Turno cerrado. ¡Gracias!'), tipo: 'info' });
}

/** Un administrador cierra desde esta caja el turno que otra persona dejó abierto. */
async function cerrarTurnoAjeno(caja, admin) {
  const seguir = await confirmar({
    titulo: tx('Caja ocupada'),
    texto: tx('{caja} tiene abierto el turno de {nombre} desde las {hora}.', { caja: caja.nombre, nombre: caja.turnoCajeroNombre, hora: hora(caja.turnoDesde) }),
    nota: tx('Como administrador puedes cerrarlo aquí: cuentas el efectivo del cajón y se imprime su corte Z. Queda registrado como cierre hecho por ti.'),
    aceptar: tx('Cerrar ese turno'),
    peligro: true,
  });
  if (!seguir) {
    mensajeAcceso(tx('La caja sigue ocupada.'), 'info');
    return;
  }
  ocupadoAcceso(true, tx('Leyendo el turno…'));
  const delServidor = async () => {
    try {
      return await leerTurnoCompleto(caja.turnoActual, { servidor: true });
    } catch {
      throw fallo(tx('Sin conexión con el servidor: para cerrar el turno hacen falta sus últimas ventas y movimientos. Intenta de nuevo cuando haya internet.'));
    }
  };
  const { turno, ventas, movimientos } = await delServidor();
  if (!turno || turno.estado !== 'abierto') throw fallo(tx('Ese turno ya no está abierto.'));
  const [config, tienda] = await Promise.all([leerConfigPos().catch(() => estado.config), leerTienda(turno.tienda).catch(() => null)]);
  const previo = resumirTurno({ turno, ventas, movimientos, departamentos: config.departamentos });
  const conteo = await contarEfectivo({
    titulo: tx('Conteo · turno de {nombre}', { nombre: turno.cajeroNombre }),
    nota: tx('Cuenta todo el efectivo del cajón, incluido el fondo inicial.'),
    esperadoCentavos: previo.efectivo.esperadoCentavos,
    aceptar: tx('Cerrar el turno'),
  });
  if (!conteo) {
    mensajeAcceso(tx('El turno sigue abierto.'), 'info');
    return;
  }
  ocupadoAcceso(true, tx('Cerrando el turno…'));
  // Lo que llegó al servidor mientras se contaba (otra caja que recuperó la conexión) también entra en el corte.
  const final = await delServidor();
  if (!final.turno || final.turno.estado !== 'abierto') throw fallo(tx('Ese turno ya no está abierto.'));
  await completarCierre({ turno: final.turno, ventas: final.ventas, movimientos: final.movimientos, config, tienda, conteo, quien: admin.usuario, nota: tx('Cerrado en la caja por {nombre}', { nombre: admin.nombre }) });
  mensajeAcceso(tx('Turno de {nombre} cerrado. La caja está libre.', { nombre: turno.cajeroNombre }), 'info');
}

// ===================================================================== bloqueo

function bloquear() {
  if (estado.pantalla !== 'venta' || document.getElementById('dlg-bloqueo')) return;
  estado.bloqueada = true;
  const campo = h('input', { id: 'bloqueo-nip', type: 'password', inputmode: 'none', autocomplete: 'off', maxlength: 72 });
  const mensaje = h('p', { class: 'mensaje-pos', role: 'alert', hidden: true });
  const boton = h('button', { type: 'submit', class: 'btn btn--primario btn--grande', text: tx('Desbloquear') });
  const forma = h('form', { class: 'bloqueo__caja', novalidate: true },
    h('h2', null, icono('candado'), tx('Caja bloqueada')),
    h('p', { class: 'dlg__texto', text: tx('Turno de {nombre} ({usuario}) en {caja}.', { nombre: estado.personal.nombre, usuario: estado.personal.usuario, caja: estado.turno.cajaNombre }) }),
    h('label', { for: 'bloqueo-nip', text: tx('NIP') }),
    campo,
    tecladoNumerico({ destino: campo }),
    mensaje,
    boton,
    h('p', { class: 'dlg__nota', text: tx('Para que otra persona use esta caja, primero se cierra este turno.') }));
  const dialogo = h('dialog', { class: 'dlg dlg--pantalla', id: 'dlg-bloqueo', 'aria-label': tx('Caja bloqueada') }, h('div', { class: 'bloqueo' }, forma));
  dialogo.addEventListener('cancel', (e) => e.preventDefault());
  forma.addEventListener('submit', async (e) => {
    e.preventDefault();
    boton.disabled = true;
    mensaje.hidden = false;
    mensaje.dataset.tipo = 'info';
    mensaje.textContent = tx('Comprobando…');
    try {
      await verificarNip(campo.value);
      dialogo.close();
      dialogo.remove();
      estado.bloqueada = false;
      avisar(tx('Caja desbloqueada.'), 'ok', 1800);
    } catch (error) {
      delete mensaje.dataset.tipo;
      mensaje.textContent = error.message;
      campo.value = '';
      campo.focus();
      sonar('error');
    } finally {
      boton.disabled = false;
    }
  });
  document.body.append(dialogo);
  dialogo.showModal();
  campo.focus();
}

// ===================================================================== consultas, búsqueda, menú y ayuda

function fichaProducto(p) {
  const porPeso = p.unidadVenta === 'peso';
  return h('div', { class: 'ficha-producto' },
    h('div', { class: 'ficha-producto__nombre', text: nombreDeProducto(p) }),
    h('div', { class: 'ficha-producto__precio' }, porPeso ? dinero(precioPorLibra(p) ?? 0) : dinero(p.precioCentavos ?? 0),
      h('small', { text: `${porPeso ? tx('por lb') : tx('cada uno')}${p.claseFiscal === 'gravado' ? ` + ${estado.config.impuestoNombre}` : ` · ${tx('sin impuesto')}`}` })),
    h('div', { class: 'ficha-producto__detalle', text: [p.presentacion, p.descriptor].filter(Boolean).join(' · ') || ' ' }),
    h('div', { class: 'ficha-producto__detalle', text: detalleProducto(p) || ' ' }));
}

async function consultarPrecio() {
  const campo = h('input', { id: 'consulta-codigo', autocomplete: 'off', maxlength: 40, placeholder: tx('Código, PLU o nombre') });
  const resultado = h('div', { 'aria-live': 'polite' });
  let encontrado = null;
  const r = await abrirDialogo({
    titulo: tx('Consultar precio'),
    clase: 'dlg--ancho',
    cuerpo: [h('label', { for: 'consulta-codigo', text: tx('Escanea el producto o escribe su código, PLU o nombre') }), campo, resultado],
    botones: [
      { texto: tx('Cerrar'), valor: null, cerrar: true },
      { texto: tx('Agregar al ticket'), valor: 'agregar' },
      { texto: tc('dialogo', 'Consultar'), valor: 'consultar', principal: true },
    ],
    alAbrir: (ctx) => {
      ctx.boton('agregar').disabled = true;
    },
    alPulsar: async (valor, ctx) => {
      if (valor === 'agregar') {
        if (!encontrado) throw new Error(tx('Primero consulta un producto.'));
        ctx.cerrar({ producto: encontrado });
        return;
      }
      const texto = campo.value.trim();
      if (!texto) throw new Error(tx('Escanea o escribe un código.'));
      encontrado = await encontrarProducto(texto);
      campo.select();
      if (!encontrado) {
        resultado.replaceChildren();
        sonar('error');
        throw new Error(tx('No se encontró ningún producto con «{texto}».', { texto }));
      }
      sonar('ok');
      resultado.replaceChildren(fichaProducto(encontrado));
      queueMicrotask(() => { ctx.boton('agregar').disabled = false; });
    },
  });
  if (r?.producto) await agregarProducto(r.producto);
}

async function buscarProducto() {
  const campo = h('input', { id: 'buscar-texto', autocomplete: 'off', maxlength: 60, placeholder: tx('Nombre, marca, código o PLU') });
  const lista = h('ul', { class: 'lista-pos', style: 'max-height:56vh; overflow:auto' });
  let resultados = [];
  const pintar = () => {
    const texto = campo.value.trim();
    resultados = texto.length >= 2 ? buscarEnCatalogo(texto, 40) : [];
    lista.replaceChildren(...(resultados.length
      ? resultados.map((p, i) => h('li', null, h('button', { type: 'button', dataset: { indice: String(i) } },
        h('span', { text: nombreConPresentacion(p) }), h('small', { text: detalleProducto(p) || ' ' }), h('strong', { text: precioProducto(p) }))))
      : [h('li', { class: 'lista-pos__vacia', text: texto.length >= 2 ? tx('Sin resultados') : tx('Escribe al menos 2 letras') })]));
  };
  campo.addEventListener('input', pintar);
  const r = await abrirDialogo({
    titulo: tx('Buscar producto'),
    clase: 'dlg--ancho',
    cuerpo: [campo, lista],
    botones: [
      { texto: tx('Cerrar'), valor: null, cerrar: true },
      { texto: tx('Agregar el primero'), valor: 'primero', principal: true },
    ],
    alAbrir: (ctx) => {
      pintar();
      lista.addEventListener('click', (e) => {
        const boton = e.target.closest('button[data-indice]');
        if (boton) ctx.cerrar({ producto: resultados[Number(boton.dataset.indice)] });
      });
      campo.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          lista.querySelector('button')?.focus();
        }
      });
    },
    alPulsar: (_valor, ctx) => {
      if (!resultados.length) throw new Error(tx('No hay resultados.'));
      ctx.cerrar({ producto: resultados[0] });
    },
  });
  if (r?.producto) await agregarProducto(r.producto);
}

const ATAJOS = [
  ['F1', tx('Esta ayuda')], ['F2', tx('Consultar precio')], ['F3', tx('Buscar producto')], [tx('F4 o Supr'), tx('Anular línea')],
  ['F5', tx('Cantidad de la línea')], ['F6', tx('Tickets en espera')], ['F7', tx('Descuento al ticket')], ['F8', tx('Devolución')],
  ['F9', tx('Más funciones')], ['F10', tx('Cobrar')], ['Ctrl + B', tx('Bloquear la caja')], ['↑ ↓', tx('Elegir línea')],
  ['+ / −', tx('Una pieza más / menos')], [tx('3 × (o 3*)'), tx('Multiplicar el siguiente producto')],
  [tx('499 + depto.'), tx('Venta libre de $4.99')], ['Esc', tx('Borrar lo escrito')],
  ['E · D · C · O', tx('Al cobrar: efectivo, débito, crédito u otro')],
];

function ayuda() {
  return abrirDialogo({
    titulo: tx('Atajos de teclado'),
    clase: 'dlg--ancho',
    cuerpo: [h('dl', { class: 'atajos' }, ATAJOS.map(([tecla, texto]) => h('div', null, h('dt', { text: texto }), h('dd', null, h('kbd', { text: tecla })))))],
    botones: [{ texto: tx('Entendido'), valor: true, principal: true }],
  });
}

function pantallaCompleta() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => avisar(tx('El navegador no permitió la pantalla completa.'), 'aviso'));
}

// ---------------------------------------------------------------- cronómetro (js/cronometro.js)

const formatoFechaCrono = new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Una fila de la tabla: el tramo y sus tres tiempos (normal, lento, la peor). */
function filaCrono(texto, serie, { clase = '' } = {}) {
  const tiempo = cronometro.textoTiempo;
  return h('tr', { class: clase || null },
    h('th', { scope: 'row', text: texto }),
    h('td', { text: serie ? tiempo(serie.normal) : '—' }),
    h('td', { text: serie ? tiempo(serie.lento) : '—' }),
    h('td', { text: serie ? tiempo(serie.peor) : '—' }));
}

/** Título de un grupo de filas, con cuántas medidas y de cuándo a cuándo. */
function grupoCrono(titulo, grupo, cuantas) {
  let detalle = tx('Todavía sin medidas');
  if (grupo.veces) {
    try {
      detalle = tx('{cuantas} · del {desde} al {hasta}', { cuantas, desde: formatoFechaCrono.format(new Date(grupo.desde)), hasta: formatoFechaCrono.format(new Date(grupo.hasta)) });
    } catch {
      detalle = cuantas; // una fecha guardada que no se puede escribir: la tabla (y «Borrar medidas») se abren igual
    }
  }
  return h('tr', { class: 'crono__grupo' }, h('th', { colspan: 4, scope: 'colgroup' }, h('strong', { text: titulo }), h('span', { text: detalle })));
}

function tablaCrono(r) {
  const filas = [
    grupoCrono(tx('Cobro: del pago registrado al recibo mandado a imprimir'), r.cobros, tx('Cobros medidos: {n}', { n: r.cobros.veces })),
    filaCrono(tx('Guardar la venta en esta computadora'), r.cobros.guardar),
    filaCrono(tx('Armar el recibo'), r.cobros.recibo),
    filaCrono(tx('Mandar el recibo a imprimir'), r.cobros.imprimir),
    filaCrono(tx('Total del cobro'), r.cobros.total, { clase: 'crono__total' }),
    grupoCrono(tx('Códigos que entran directo: del Enter a verse en pantalla'), r.codigos, tx('Códigos medidos: {n}', { n: r.codigos.veces })),
    filaCrono(tx('La caja: del Enter a la pantalla'), r.codigos.pantalla),
    filaCrono(tx('El escáner: lo que tarda en escribir el código'), r.codigos.escaner),
    grupoCrono(tx('Prueba del cajón (a mano)'), r.cajon, tx('Pruebas hechas: {n}', { n: r.cajon.veces })),
    filaCrono(tx('De mandar a imprimir a que se abrió el cajón'), r.cajon.total, { clase: 'crono__total' }),
    filaCrono(tx('De eso, lo que tardó en mandarse el recibo'), r.cajon.imprimir),
  ];
  return h('table', { class: 'crono' },
    h('thead', null, h('tr', null,
      h('th', { scope: 'col', text: `${estado.turno?.cajaNombre ?? ''}` }),
      h('th', { scope: 'col', text: tx('Normal') }),
      h('th', { scope: 'col', text: tx('Lento') }),
      h('th', { scope: 'col', text: tx('La peor') }))),
    h('tbody', null, filas));
}

/**
 * Más → Cronómetro: lo que tarda esta computadora en cada cobro y cada código (lo mide
 * js/cronometro.js, sin tocar la venta). Para verlo y mandarle una foto a quien da soporte.
 */
async function cronometroCaja() {
  if (!cronometro) throw fallo(tx('El cronómetro no se cargó en esta caja. Con internet, cierra la ventana de la caja y vuelve a abrirla.'));
  for (;;) {
    const r = cronometro.resumenActual();
    if (!r) throw fallo(tx('El cronómetro no se cargó en esta caja. Con internet, cierra la ventana de la caja y vuelve a abrirla.'));
    const elegido = await abrirDialogo({
      titulo: tx('Cronómetro'),
      clase: 'dlg--ancho',
      cuerpo: [
        h('p', { class: 'dlg__nota', text: tx('Lo que tarda esta computadora, en segundos. Normal: la mitad de las veces tarda eso o menos. Lento: una de cada diez tarda más. Se mide solo; no cambia nada de la venta.') }),
        tablaCrono(r),
        h('p', { class: 'dlg__nota', text: tx('Después de mandar el recibo siguen Windows, la impresora y el cajón: eso la caja no lo ve. Para medirlo, usa «Probar el cajón».') }),
      ],
      botones: [
        { texto: tx('Borrar medidas'), valor: 'borrar' },
        { texto: tx('Probar el cajón'), valor: 'cajon' },
        { texto: tx('Volver'), valor: null, principal: true },
      ],
    });
    if (elegido === 'cajon') await probarCajon();
    else if (elegido === 'borrar') {
      const seguro = await confirmar({
        titulo: tx('Borrar medidas'),
        texto: tx('Se borran los tiempos guardados en esta computadora y se empieza a medir de nuevo. No se borra ninguna venta.'),
        aceptar: tx('Borrar medidas'),
      });
      if (seguro) cronometro.borrar();
    } else return undefined;
  }
}

/**
 * Lo que la caja no puede medir sola: cuánto pasa desde que manda a imprimir hasta que el
 * cajón se abre. Imprime una copia del último ticket (la impresora abre el cajón; queda
 * registrado como apertura de cajón, con su motivo) y la persona avisa cuando se abre.
 */
async function probarCajon() {
  // El ticket recién cobrado o, con la caja recién recargada, el más reciente de los del turno.
  const venta = estado.ultimaVenta
    ?? estado.ventas.reduce((ultima, v) => (ultima === null || (milisDe(v.fecha) ?? 0) > (milisDe(ultima.fecha) ?? 0) ? v : ultima), null);
  if (!venta) {
    await informar({ titulo: tx('Probar el cajón'), texto: tx('La prueba imprime una copia del último ticket de este turno, y todavía no hay ninguno: cobra una venta y vuelve a probar.') });
    return;
  }
  const seguro = await confirmar({
    titulo: tx('Probar el cajón'),
    texto: tx('Cierra el cajón. Se va a imprimir una copia del ticket {folio} y la impresora lo abrirá: queda registrado como apertura de cajón. En cuanto veas que el cajón se abre, pulsa la barra espaciadora.', { folio: venta.folio }),
    aceptar: tx('Empezar'),
  });
  if (!seguro) return;
  let mandado = false;
  let cerrado = false;
  let avisado = false;
  let medida = null;
  const yaSeAbrio = h('button', { type: 'button', class: 'btn btn--grande btn--exito crono__abrio', text: tx('Ya se abrió (barra espaciadora)') });
  await abrirDialogo({
    titulo: tx('Probar el cajón'),
    cuerpo: [h('p', { class: 'dlg__texto', text: tx('Pulsa la barra espaciadora en cuanto se abra el cajón.') }), yaSeAbrio],
    botones: [{ texto: tx('Cancelar la prueba'), valor: null, cerrar: true }],
    alAbrir: (ctx) => {
      const seAbrio = (e) => {
        if (!mandado || cerrado) return;
        cerrado = true;
        avisado = true;
        medida = cronometrar('pruebaTermina', e) ?? null;
        ctx.cerrar('abierto');
      };
      // En captura: la barra y el Enter son el aviso, no un clic en el botón que tenga el foco.
      ctx.dialogo.addEventListener('keydown', (e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return; // una tecla que se quedó apretada (el Enter de «Empezar») no es el aviso
        seAbrio(e);
      }, true);
      yaSeAbrio.addEventListener('click', seAbrio);
      yaSeAbrio.focus();
      // Primero se pinta esta ventana; luego se manda a imprimir (el navegador se queda en espera mientras tanto).
      setTimeout(() => {
        if (cerrado) return;
        try {
          cronometrar('pruebaEmpieza');
          imprimirVenta(venta, { copia: true });
          cronometrar('pruebaImpresa');
          registrarAperturaPorImpresion(tEs('Prueba del cajón (copia del ticket {folio})', { folio: venta.folio }));
          mandado = true;
        } catch (error) {
          console.error(error);
          ctx.cerrar(null);
          avisar(tx('No se pudo imprimir. Revisa la impresora.'), 'error');
        }
      }, 300);
    },
  });
  cerrado = true;
  if (!medida) {
    cronometrar('pruebaCancelada');
    if (avisado) await informar({ titulo: tx('Probar el cajón'), texto: tx('No se pudo tomar la medida (pasó más de un minuto). Repite la prueba.') });
    return;
  }
  const tiempo = cronometro.textoTiempo;
  await informar({
    titulo: tx('Probar el cajón'),
    texto: tx('De mandar a imprimir a que avisaste que se abrió el cajón: {total}.', { total: tiempo(medida.total) }),
    nota: tx('De ese tiempo, {imprimir} fue mandar el recibo desde la caja. El resto ({resto}) es de Windows, la impresora y el cajón, más lo que tardaste en pulsar (unas dos décimas de segundo).', {
      imprimir: tiempo(medida.imprimir), resto: tiempo(Math.max(0, medida.total - medida.imprimir)),
    }),
  });
}

const MENU_MAS = [
  { valor: 'reimprimir', texto: tx('Reimprimir último ticket'), icono: 'imprimir' },
  { valor: 'tickets', texto: tx('Tickets del turno'), icono: 'buscar' },
  { valor: 'cajon', texto: tx('Abrir cajón'), icono: 'cajon' },
  { valor: 'bascula', texto: tx('Báscula'), icono: 'bascula' },
  { valor: 'retiro', texto: tx('Retiro de efectivo'), icono: 'cobrar' },
  { valor: 'entrada', texto: tx('Entrada de efectivo'), icono: 'cobrar' },
  { valor: 'pago', texto: tx('Pago desde caja'), icono: 'tarjeta' },
  { valor: 'x', texto: tx('Corte parcial (X)'), icono: 'reloj' },
  { valor: 'bloquear', texto: tx('Bloquear caja'), icono: 'candado' },
  { valor: 'cerrar', texto: tx('Cerrar turno'), icono: 'cerrar', peligro: true },
  { valor: 'cliente', texto: tc('menu', 'Pantalla del cliente'), icono: 'pantalla' },
  { valor: 'pantalla', texto: tx('Pantalla completa'), icono: 'flecha' },
  { valor: 'ayuda', texto: tx('Atajos de teclado'), icono: 'etiqueta' },
  { valor: 'cronometro', texto: tx('Cronómetro'), icono: 'reloj' },
];

async function menuMas() {
  const rejilla = h('div', { class: 'menu-funciones' }, MENU_MAS.map((op) => h('button', {
    type: 'button',
    class: `btn${op.peligro ? ' btn--peligro-suave' : ''}`,
    dataset: { valor: op.valor },
  }, icono(op.icono), h('span', { text: op.texto }))));
  const elegido = await abrirDialogo({
    titulo: tx('Más funciones'),
    clase: 'dlg--ancho',
    cuerpo: [rejilla],
    botones: [{ texto: tx('Volver'), valor: null, cerrar: true }],
    alAbrir: (ctx) => {
      rejilla.addEventListener('click', (e) => {
        const boton = e.target.closest('[data-valor]');
        if (boton) ctx.cerrar(boton.dataset.valor);
      });
      rejilla.querySelector('button')?.focus();
    },
  });
  switch (elegido) {
    case 'reimprimir':
      if (!estado.ultimaVenta) throw fallo(tx('Todavía no hay tickets en este turno.'));
      imprimirCopia(estado.ultimaVenta);
      return undefined;
    case 'tickets': return ticketsDelTurno();
    case 'cajon': return abrirCajon();
    case 'bascula': return dialogoBascula();
    case 'retiro':
    case 'entrada':
    case 'pago':
      return movimientoEfectivo(elegido);
    case 'x': return corteX();
    case 'bloquear': return bloquear();
    case 'cerrar': return cerrarMiTurno();
    case 'cliente': return pantallaDelCliente();
    case 'pantalla': return pantallaCompleta();
    case 'ayuda': return ayuda();
    case 'cronometro': return cronometroCaja();
    default: return undefined;
  }
}

// ===================================================================== pintar el ticket

function nodoLinea(l) {
  const clases = ['linea'];
  if (l.id === estado.seleccion) clases.push('linea--seleccionada');
  if (l.id === estado.resaltar) clases.push('linea--nueva');
  if ((l.unidad === 'peso' ? pesoDeLinea(l) ?? 0 : l.cantidad ?? 0) < 0) clases.push('linea--negativa');
  const detalle = l.unidad === 'peso'
    ? `${textoPesoDeLinea(l)} × ${dinero(l.precioUnitarioCentavos)}${porUnidadDePeso(l)}`
    : `${l.cantidad} × ${dinero(l.precioUnitarioCentavos)}`;
  const marcas = [];
  if (l.claseFiscal === 'gravado') marcas.push(h('span', { class: 'marca-tx', text: '+Tx' }));
  if (l.pesoManual === true) marcas.push(h('span', { class: 'marca-precio', text: tx('Peso tecleado') }));
  if (l.departamento) marcas.push(h('span', { class: 'marca-precio', text: tc('linea', 'Venta libre') }));
  if (l.precioOriginalCentavos !== null && l.precioOriginalCentavos !== undefined) marcas.push(h('span', { class: 'marca-precio', text: tx('Precio cambiado · era {precio}', { precio: dinero(l.precioOriginalCentavos) }) }));
  if (l.descuento) marcas.push(h('span', { class: 'marca-desc', text: tx('Desc. {descuento}', { descuento: describirDescuento(l.descuento) }) }));
  const importe = h('span', { class: 'linea__importe' });
  if (l.descuentoCentavos > 0) importe.append(h('s', { text: dinero(l.importeBrutoCentavos) }));
  importe.append(dinero(l.importeCentavos));
  return h('li', { class: clases.join(' '), dataset: { id: l.id } },
    h('div', { class: 'linea__nombre' }, nombreLinea(l), l.presentacion ? h('span', { class: 'linea__pres', text: l.presentacion }) : null),
    importe,
    h('div', { class: 'linea__detalle' }, h('span', { text: detalle }), marcas));
}

function pintarTicket() {
  const t = estado.ticket;
  if (!t || !estado.turno) return;
  const calculo = calcular();
  const devolucion = t.modo === 'devolucion';
  document.querySelector('.ticket').classList.toggle('ticket--devolucion', devolucion);
  const numero = local.proximoNumero(estado.turno.caja, claveDia());
  $('ticket-numero').textContent = tx('Ticket {numero}', { numero: String(numero).padStart(4, '0') });
  $('ticket-modo').hidden = !devolucion;
  $('ticket-modo').textContent = t.ventaOriginal ? `${tx('DEVOLUCIÓN')} · ${t.ventaOriginal}` : tx('DEVOLUCIÓN');
  $('ticket-autorizado').hidden = !t.autorizacion;
  $('ticket-autorizado').textContent = t.autorizacion ? tx('Autorizó {nombre}', { nombre: t.autorizacion.nombre }) : '';
  const articulos = Math.abs(calculo.articulos);
  $('ticket-articulos').textContent = articulos === 1 ? tx('{n} artículo', { n: articulos }) : tx('{n} artículos', { n: articulos });

  const lista = $('ticket-lineas');
  lista.replaceChildren(...calculo.lineas.map(nodoLinea));
  $('ticket-vacio').hidden = t.lineas.length > 0;
  $('ticket-vacio-texto').textContent = devolucion ? tx('Escanea los artículos que regresa el cliente') : tx('Escanea un producto o escribe su código');

  if (!t.lineas.some((l) => l.id === estado.seleccion)) estado.seleccion = null;
  const seleccionada = lineaSeleccionada();
  $('acciones-linea').hidden = !seleccionada || !!estado.cobrado;
  if (seleccionada) {
    const botonDescuento = $('acciones-linea').querySelector('[data-accion="descuento-linea"]');
    botonDescuento.disabled = devolucion;
  }

  $('tot-subtotal').textContent = dinero(calculo.subtotalCentavos);
  $('fila-descuento').hidden = calculo.descuentoTicketCentavos === 0;
  $('tot-descuento').textContent = `${dinero(-calculo.descuentoTicketCentavos)}${t.descuentoTicket?.tipo === 'porcentaje' ? ` (${formatearPorcentaje(t.descuentoTicket.puntosBase)})` : ''}`;
  $('tot-impuesto-nombre').textContent = `${estado.config.impuestoNombre} ${formatearPorcentaje(estado.config.tasaImpuestoBP)}`;
  $('tot-impuesto').textContent = dinero(calculo.impuestoCentavos);
  $('tot-total-nombre').textContent = devolucion ? tx('Total a devolver') : tx('Total');
  $('tot-total').textContent = dinero(calculo.totalCentavos);
  $('tot-efectivo').textContent = dinero(redondearEfectivo(calculo.totalCentavos));

  const botonCobrar = $('btn-cobrar');
  botonCobrar.disabled = t.lineas.length === 0;
  botonCobrar.classList.toggle('btn--reembolsar', devolucion);
  $('btn-cobrar-texto').textContent = devolucion ? tx('Reembolsar') : tx('Cobrar');
  $('btn-cobrar-total').textContent = dinero(Math.abs(calculo.totalCentavos));

  const funciones = $('funciones');
  funciones.querySelector('[data-accion="devolucion"]').setAttribute('aria-pressed', String(devolucion));
  funciones.querySelector('[data-accion="descuento"]').disabled = devolucion;
  const espera = ticketsEnEspera().length;
  funciones.querySelector('[data-accion="espera"] span').textContent = espera ? tx('En espera ({n})', { n: espera }) : tx('En espera');

  if (estado.resaltar || estado.seleccion) lista.querySelector('.linea--seleccionada, .linea--nueva')?.scrollIntoView({ block: 'nearest' });
  if (estado.resaltar) ultimaCliente = estado.resaltar;
  estado.resaltar = null;
  avisarCliente();
}

function pintarDepartamentos() {
  const config = estado.config;
  const teclas = config.departamentos.map((d) => h('button', {
    type: 'button',
    class: `depto depto--${d.color}`,
    dataset: { depto: d.id },
  }, h('span', { text: nombreDepartamento(d) }), h('small', { text: d.claseFiscal === 'gravado' ? `+${config.impuestoNombre}` : tx('Sin impuesto') })));
  // Con báscula: «Pesar» algo que no está en el catálogo (peso × precio por libra).
  if (bascula.configurada) {
    teclas.unshift(h('button', { type: 'button', class: 'depto depto--pesar', id: 'btn-pesar', dataset: { pesar: '1' } },
      h('span', null, icono('bascula'), tx('Pesar')), h('small', { text: tx('Sin producto: peso × precio por lb') })));
  }
  $('deptos').replaceChildren(...teclas);
}

function construirTecladoVenta() {
  const teclas = ['7', '8', '9', '⌫', '4', '5', '6', 'C', '1', '2', '3', 'Enter', '0', '00', '×'];
  const nombres = { '⌫': tx('Borrar'), C: tx('Limpiar'), '×': tx('Multiplicar') };
  $('teclado-venta').replaceChildren(...teclas.map((t) => h('button', {
    type: 'button',
    class: `tecla${t === 'Enter' ? ' tecla--enter' : ['⌫', 'C', '×'].includes(t) ? ' tecla--accion' : ''}`,
    dataset: { tecla: t },
    'aria-label': nombres[t] ?? t,
    text: t,
  })));
}

// ===================================================================== eventos

const FUNCIONES = {
  buscar: buscarProducto,
  consultar: consultarPrecio,
  espera: enEspera,
  descuento: descuentoTicket,
  devolucion: alternarDevolucion,
  mas: menuMas,
};

const TECLAS_FUNCION = {
  F1: ayuda,
  F2: consultarPrecio,
  F3: buscarProducto,
  F4: () => accionLinea('anular-linea'),
  F5: () => accionLinea('cantidad'),
  F6: enEspera,
  F7: descuentoTicket,
  F8: alternarDevolucion,
  F9: menuMas,
  F10: cobrarTicket,
};

function alTeclear(e) {
  if (estado.pantalla !== 'venta') return;
  if (hayDialogoAbierto()) {
    if (/^F\d{1,2}$/.test(e.key) && e.key !== 'F11' && e.key !== 'F12') e.preventDefault();
    return;
  }
  cronometrar('tecla', e);
  const tecla = e.key;
  if (TECLAS_FUNCION[tecla]) {
    e.preventDefault();
    encolar(TECLAS_FUNCION[tecla]);
    return;
  }
  if (e.ctrlKey && tecla.toLowerCase() === 'b') {
    e.preventDefault();
    bloquear();
    return;
  }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  switch (tecla) {
    case 'Enter':
      e.preventDefault();
      procesarEntrada();
      return;
    case 'Escape':
      e.preventDefault();
      if (estado.entrada || estado.multiplicador) limpiarEntrada();
      else if (estado.cobrado) ocultarCobrado();
      else if (estado.seleccion) {
        estado.seleccion = null;
        pintarTicket();
      }
      return;
    case 'Backspace':
      e.preventDefault();
      borrarCaracter();
      return;
    case 'Delete':
      e.preventDefault();
      encolar(() => accionLinea('anular-linea'));
      return;
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      const delta = tecla === 'ArrowUp' ? -1 : 1;
      if (estado.sugerencias.length) {
        estado.sugerenciaActiva = (estado.sugerenciaActiva + delta + estado.sugerencias.length) % estado.sugerencias.length;
        pintarSugerencias();
      } else {
        moverSeleccion(delta);
      }
      return;
    }
    case '+':
    case '-':
      if (estado.entrada === '') {
        e.preventDefault();
        encolar(() => accionLinea(tecla === '+' ? 'mas-uno' : 'menos'));
        return;
      }
      break;
    default:
      break;
  }
  if (tecla.length === 1) {
    e.preventDefault();
    escribir(tecla);
  }
}

function conectarEventos() {
  document.addEventListener('keydown', alTeclear);
  window.addEventListener('online', pintarRed);
  window.addEventListener('offline', pintarRed);
  setInterval(tic, 1000);

  $('form-configurar').addEventListener('submit', configurar);
  $('btn-reconfigurar').addEventListener('click', mostrarConfigurar);

  // Acceso: solo el NIP, con teclado en pantalla; al sexto dígito entra solo
  const teclado = tecladoNumerico({ destino: () => campoAccesoActivo ?? $('acceso-nip'), clase: 'teclado--acceso' });
  teclado.id = 'teclado-acceso';
  $('teclado-acceso').replaceWith(teclado);
  $('acceso-nip').setAttribute('inputmode', 'none');
  $('acceso-nip').addEventListener('focus', () => { campoAccesoActivo = $('acceso-nip'); });
  $('acceso-nip').addEventListener('input', () => {
    if (esNIP($('acceso-nip').value)) entrar();
  });
  $('form-acceso').addEventListener('submit', (e) => {
    e.preventDefault();
    entrar();
  });

  // Pantalla de venta: los botones no se quedan con el foco (Enter es del escáner)
  $('pantalla-venta').addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) e.preventDefault();
  });
  $('teclado-venta').addEventListener('click', (e) => {
    const boton = e.target.closest('[data-tecla]');
    if (!boton) return;
    const t = boton.dataset.tecla;
    if (t === 'Enter') procesarEntrada();
    else if (t === '⌫') borrarCaracter();
    else if (t === 'C') limpiarEntrada();
    else if (t === '×') fijarMultiplicador();
    else for (const c of t) escribir(c);
  });
  $('deptos').addEventListener('click', (e) => {
    if (e.target.closest('[data-pesar]')) {
      encolar(pesarSinProducto);
      return;
    }
    const boton = e.target.closest('[data-depto]');
    if (!boton) return;
    const depto = estado.config.departamentos.find((d) => d.id === boton.dataset.depto);
    if (depto) encolar(() => venderDepartamento(depto));
  });
  $('sugerencias').addEventListener('click', (e) => {
    const boton = e.target.closest('[data-indice]');
    if (!boton) return;
    const producto = estado.sugerencias[Number(boton.dataset.indice)];
    limpiarEntrada({ multiplicador: false });
    if (producto) encolar(() => agregarProducto(producto));
  });
  $('ticket-lineas').addEventListener('click', (e) => {
    const linea = e.target.closest('.linea');
    if (!linea) return;
    estado.seleccion = linea.dataset.id;
    pintarTicket();
  });
  $('acciones-linea').addEventListener('click', (e) => {
    const boton = e.target.closest('[data-accion]');
    if (boton) encolar(() => accionLinea(boton.dataset.accion));
  });
  $('funciones').addEventListener('click', (e) => {
    const boton = e.target.closest('[data-accion]');
    if (boton && FUNCIONES[boton.dataset.accion]) encolar(FUNCIONES[boton.dataset.accion]);
  });
  $('btn-cobrar').addEventListener('click', () => encolar(cobrarTicket));
  $('btn-cancelar-ticket').addEventListener('click', () => encolar(cancelarTicket));
  $('btn-bloquear').addEventListener('click', bloquear);
  $('btn-cliente').addEventListener('click', () => {
    if (!abrirVentanaCliente()) avisar(tx('El navegador bloqueó la ventana: permite las ventanas emergentes para la caja, o abre caja/cliente.html en la pantalla del cliente.'), 'error');
  });
  $('barra-bascula').addEventListener('click', () => {
    if (estado.pantalla === 'venta' && !estado.bloqueada) encolar(dialogoBascula);
  });
  $('btn-reimprimir').addEventListener('click', () => {
    if (estado.cobrado) imprimirCopia(estado.cobrado);
  });
  $('btn-nuevo-ticket').addEventListener('click', ocultarCobrado);

  onAuthStateChanged(auth, (usuario) => {
    if (!usuario && estado.pantalla === 'venta' && !estado.saliendo && !estado.cerrando) {
      salir({ mensaje: tx('La sesión se cerró. Entra de nuevo para seguir con tu turno.'), tipo: 'aviso' });
    }
  });
}

// ===================================================================== idioma

/**
 * Botón de idioma en la barra. Cambiar de idioma recarga la página: el ticket
 * en curso y los de espera están guardados en el equipo y, si la caja estaba
 * vendiendo (sin bloquear), vuelve sin pedir el NIP. Desde ahí todo sale en el
 * idioma nuevo, también lo que se imprime; lo que se guarda (movimientos en
 * vivo) sigue en español.
 */
const CLAVE_SIN_BLOQUEO = 'aguila.caja.idiomaSinBloqueo';
const VIGENCIA_SIN_BLOQUEO_MS = 30 * 1000;

function botonIdiomaCaja() {
  return botonIdioma({
    clase: 'barra__boton barra__idioma',
    antesDeRecargar: () => {
      if (estado.pantalla !== 'venta' || estado.bloqueada || !estado.turno || hayDialogoAbierto()) return;
      try {
        sessionStorage.setItem(CLAVE_SIN_BLOQUEO, JSON.stringify({ turno: estado.turno.id, hasta: Date.now() + VIGENCIA_SIN_BLOQUEO_MS }));
      } catch {
        // sin almacenamiento: al volver pide el NIP, como en cualquier recarga
      }
    },
  });
}

/** El turno que se retoma sin bloquear (una sola vez, recién cambiado el idioma), o null. */
function tomarSinBloqueo() {
  try {
    const guardado = JSON.parse(sessionStorage.getItem(CLAVE_SIN_BLOQUEO) ?? 'null');
    sessionStorage.removeItem(CLAVE_SIN_BLOQUEO);
    return guardado && typeof guardado.turno === 'string' && Date.now() <= guardado.hasta ? guardado.turno : null;
  } catch {
    return null;
  }
}

// ===================================================================== arranque

async function arrancar() {
  // Con este nombre, la pantalla del cliente le devuelve el teclado a esta ventana.
  window.name = VENTANA_CAJA;
  const sinBloqueo = tomarSinBloqueo();
  $('barra-reloj').after(botonIdiomaCaja());
  conectarEventos();
  construirTecladoVenta();
  tic();
  bascula.suscribir(pintarBascula);
  bascula.iniciar().catch((error) => console.warn('No se pudo conectar la báscula', error));
  // Las ventas sin enviar viven en el almacenamiento del navegador: se le pide que no lo
  // borre por su cuenta si falta espacio en el disco (en una app instalada lo concede sin preguntar).
  navigator.storage?.persist?.().catch(() => {});
  estado.asignacion = local.leerAsignacion();
  if (!estado.asignacion) {
    mostrarConfigurar();
    return;
  }
  const sinClave = !claveCajaValida(local.leerClaveCaja());
  $('cargando-texto').textContent = tx('Recuperando la sesión…');
  const usuario = await usuarioActual();
  if (usuario) {
    try {
      // Con wifi pero sin internet el servidor no contesta: a los pocos segundos vale lo
      // guardado en el equipo, y la caja abre bloqueada con su turno (`pronto`).
      const personal = await fichaEfectiva(usuario, { pronto: true });
      const caja = await leerCaja(estado.asignacion.id, { pronto: true });
      if (caja?.turnoActual && caja.turnoCajero === personal.usuario) {
        const turno = await leerTurno(caja.turnoActual, { pronto: true });
        if (turno?.estado === 'abierto') {
          estado.personal = personal;
          await iniciarVenta(turno, { bloqueada: sinBloqueo !== turno.id });
          revisarReloj().then((aviso) => {
            if (aviso) avisar(aviso, 'error', 0);
          });
          return;
        }
      }
    } catch (error) {
      console.warn('No se pudo retomar la sesión', error);
    }
    await esperarEnviosAntesDeSalir();
    await cerrarSesionSilenciosa().catch(() => {});
  }
  if (sinClave) {
    mostrarConfigurar({ renovar: true });
    return;
  }
  mostrarAcceso();
}

arrancar().catch((error) => {
  console.error(error);
  $('cargando-texto').textContent = tx('No se pudo iniciar la caja: {error}', { error: mensajeDe(error) });
});
