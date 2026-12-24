/**
 * Datos del POS en Firestore: cajas, turnos, ventas, movimientos de efectivo y
 * autorizaciones. Lo usan la caja (/caja/) y el back office. Las reglas
 * (firestore.rules) exigen que abrir y cerrar turno vayan en un lote junto con
 * la caja, y que cada venta lleve la hora del servidor (registradoEn).
 */
import {
  auth,
  db,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  getDocsFromServer,
  getDocFromCache,
  leerPronto,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  Timestamp,
  waitForPendingWrites,
  disableNetwork,
  enableNetwork,
  autenticacionSecundaria,
  signInWithEmailAndPassword,
  signOut,
  reauthenticateWithCredential,
  EmailAuthProvider,
} from './firebase.js';
import { correoDeNip } from './auth.js';
import { configConDefectos, armarConfigPos } from './config-pos.js';
import { usuarioDe } from './identidad.js';
import { t } from './idioma.js';

const conId = (instantanea) => ({ id: instantanea.id, ...instantanea.data() });

// ------------------------------------------------------------- cola de escrituras y reloj

/**
 * Espera a que el servidor confirme todo lo que la sesión tiene en cola. Firestore
 * guarda la cola de cada usuario aparte: lo que no se envió antes de cerrar la
 * sesión se queda en esta computadora hasta que esa misma persona vuelve a entrar
 * aquí. Por eso la caja no cierra la sesión con algo en cola.
 * @param {number} [ms] tiempo máximo; sin él espera lo que haga falta (sin conexión, hasta que vuelva)
 * @returns {Promise<boolean>} true si ya no queda nada en cola; false si se acabó el tiempo
 */
export function esperarEnvios(ms = null) {
  const listo = waitForPendingWrites(db).then(() => true, () => true); // rechaza solo si cambia el usuario: ya no es su cola
  if (ms === null) return listo;
  return Promise.race([listo, new Promise((resolver) => { setTimeout(() => resolver(false), ms); })]);
}

/**
 * ¿Contesta el servidor? Le pide un documento (el de la caja) con tope de tiempo. Cualquier
 * respuesta suya vale, también «sin permiso»: lo que se pregunta es si hay con quién hablar.
 * false si no hay conexión o si en `ms` no contestó (hay wifi pero no internet: las
 * peticiones no fallan, se quedan esperando).
 * @returns {Promise<boolean>}
 */
export function servidorContesta(cajaId, ms) {
  const lectura = getDocFromServer(doc(db, 'cajas', String(cajaId))).then(() => true, (error) => error?.code !== 'unavailable');
  return Promise.race([lectura, new Promise((listo) => { setTimeout(() => listo(false), ms); })]);
}

/** Un documento de `cajas` que no existe y que nadie escucha: preguntar por él obliga a ir al servidor. */
const LATIDO = '_latido_';

/**
 * ¿El servidor contesta AHORA por las conexiones que Firestore tiene abiertas? Con la caja abierta
 * servidorContesta no sirve para esto: la caja ya escucha su documento, y Firestore contesta con lo
 * que tiene sin preguntarle a nadie (una conexión que se quedó muda sigue pareciendo viva varios
 * minutos). Aquí se escucha un momento un documento que nadie más escucha: solo vale la respuesta
 * que viene del servidor (también «sin permiso»). false si en `ms` no llegó.
 * @returns {Promise<boolean>}
 */
export function servidorVivo(ms) {
  return new Promise((resolver) => {
    let dejar = null;
    let resuelto = false;
    const terminar = (vivo) => {
      if (resuelto) return;
      resuelto = true;
      clearTimeout(reloj);
      try {
        dejar?.();
      } catch {
        // ya no escuchaba
      }
      resolver(vivo);
    };
    const reloj = setTimeout(() => terminar(false), ms);
    try {
      dejar = onSnapshot(doc(db, 'cajas', LATIDO), { includeMetadataChanges: true },
        (d) => { if (!d.metadata.fromCache) terminar(true); },
        (error) => terminar(error?.code !== 'unavailable'));
      if (resuelto) dejar();
    } catch {
      terminar(false);
    }
  });
}

/**
 * Corta las conexiones de Firestore con el servidor y abre otras nuevas. Cuando el
 * internet vuelve solo después de un rato caído (hay wifi, nadie avisa), las
 * conexiones que estaban abiertas pueden quedarse mudas varios minutos antes de que
 * el navegador las dé por muertas, y la cola no se envía mientras tanto (medido: más
 * de 4 minutos). Lo que está en cola no se toca: sigue guardado en el equipo y sale
 * por la conexión nueva.
 */
export async function reconectarServidor() {
  try {
    await disableNetwork(db);
  } finally {
    await enableNetwork(db);
  }
}

/**
 * Diferencia entre el reloj de esta computadora y el del servidor, en ms
 * (positivo: la computadora va adelantada). Se mide con la hora a la que
 * Firebase emite un token nuevo de la sesión, que pone el servidor (al segundo).
 * null sin sesión, sin conexión o si tarda más de `esperaMs`.
 */
export async function desfaseReloj({ esperaMs = 6000 } = {}) {
  const usuario = auth.currentUser;
  if (!usuario) return null;
  try {
    const antes = Date.now();
    const resultado = await Promise.race([
      usuario.getIdTokenResult(true),
      new Promise((_, rechazar) => { setTimeout(() => rechazar(new Error('tiempo')), esperaMs); }),
    ]);
    const despues = Date.now();
    const emitido = Date.parse(resultado.issuedAtTime);
    return Number.isFinite(emitido) ? Math.round((antes + despues) / 2 - emitido) : null;
  } catch {
    return null;
  }
}

/**
 * Si el servidor guardó una escritura pero la confirmación se perdió (se cayó la
 * red justo después), el SDK la vuelve a mandar al reconectar y las reglas la
 * rechazan, porque ventas y movimientos no se modifican y un turno cerrado no se
 * vuelve a cerrar. Antes de dar un rechazo por bueno se pregunta al servidor si
 * ya está guardada (`yaEsta`); si lo está, no hubo error.
 */
function confirmarEscritura(promesa, yaEsta) {
  return promesa.catch(async (error) => {
    if (error?.code !== 'permission-denied') throw error;
    let guardada = false;
    try {
      guardada = await yaEsta();
    } catch {
      // sin conexión o sin permiso para leerla: el rechazo queda
    }
    if (!guardada) throw error;
  });
}

// ------------------------------------------------------------- configuración, cajas y tiendas

/** config/pos con valores por defecto si aún no existe. */
export async function leerConfigPos() {
  const d = await getDoc(doc(db, 'config', 'pos'));
  return configConDefectos(d.exists() ? d.data() : null);
}

export function observarConfigPos(alCambiar, alFallar) {
  return onSnapshot(doc(db, 'config', 'pos'), (d) => alCambiar(configConDefectos(d.exists() ? d.data() : null), d.exists()), alFallar);
}

/** Guarda config/pos completo (solo administradores; las reglas exigen los campos exactos). */
export function guardarConfigPos(datos, usuario) {
  return setDoc(doc(db, 'config', 'pos'), armarConfigPos(datos, usuario, Timestamp.fromMillis(Date.now())));
}

/** Da de alta una caja libre (solo administradores). */
export function crearCaja(id, { nombre, numero, tienda, activo = true }, usuario) {
  return setDoc(doc(db, 'cajas', id), {
    nombre: String(nombre).trim(),
    numero,
    tienda,
    activo,
    turnoActual: null,
    turnoCajero: null,
    turnoCajeroNombre: null,
    turnoDesde: null,
    actualizadoEn: Timestamp.fromMillis(Date.now()),
    actualizadoPor: usuario,
  });
}

/** Cambia nombre, número, tienda o estado de una caja; los campos del turno no se tocan. */
export function editarCaja(id, { nombre, numero, tienda, activo }, usuario) {
  return updateDoc(doc(db, 'cajas', id), {
    nombre: String(nombre).trim(),
    numero,
    tienda,
    activo,
    actualizadoEn: Timestamp.fromMillis(Date.now()),
    actualizadoPor: usuario,
  });
}

/**
 * Una caja; con `servidor` exige leerla del servidor (falla sin conexión); con `pronto`,
 * si el servidor tarda en contestar vale la copia guardada en el equipo (leerPronto).
 */
export async function leerCaja(id, { servidor = false, pronto = false } = {}) {
  const ref = doc(db, 'cajas', id);
  const d = servidor ? await getDocFromServer(ref) : pronto ? await leerPronto(ref) : await getDoc(ref);
  return d.exists() ? conId(d) : null;
}

/** Todas las cajas, ordenadas por tienda y número. */
export async function listarCajas() {
  const r = await getDocs(collection(db, 'cajas'));
  return r.docs.map(conId).sort((a, b) => a.tienda.localeCompare(b.tienda) || a.numero - b.numero);
}

export async function leerTienda(id) {
  const d = await getDoc(doc(db, 'stores', id));
  return d.exists() ? conId(d) : null;
}

/** Un turno; con `pronto`, si el servidor tarda en contestar vale la copia guardada en el equipo. */
export async function leerTurno(id, { pronto = false } = {}) {
  const ref = doc(db, 'turnos', id);
  const d = pronto ? await leerPronto(ref) : await getDoc(ref);
  return d.exists() ? conId(d) : null;
}

export function observarCaja(id, alCambiar, alFallar) {
  return onSnapshot(doc(db, 'cajas', id), { includeMetadataChanges: true }, (d) => {
    alCambiar(d.exists() ? conId(d) : null, { desdeCache: d.metadata.fromCache, pendiente: d.metadata.hasPendingWrites });
  }, alFallar);
}

/** Todas las cajas, ordenadas por tienda y número. */
export function observarCajas(alCambiar, alFallar) {
  return onSnapshot(collection(db, 'cajas'), (r) => {
    alCambiar(r.docs.map(conId).sort((a, b) => a.tienda.localeCompare(b.tienda) || a.numero - b.numero));
  }, alFallar);
}

export function observarTienda(id, alCambiar, alFallar) {
  return onSnapshot(doc(db, 'stores', id), (d) => alCambiar(d.exists() ? conId(d) : null), alFallar);
}

/** ¿Hay conexión con el servidor de verdad (no solo red local)? Lee la caja sin caché. */
export async function hayServidor(cajaId) {
  try {
    await getDocFromServer(doc(db, 'cajas', cajaId));
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------- turnos

/** Turnos abiertos de una persona (en cualquier caja). */
export async function turnosAbiertosDe(usuario) {
  const r = await getDocs(query(collection(db, 'turnos'), where('cajero', '==', usuario), where('estado', '==', 'abierto')));
  return r.docs.map(conId);
}

/** Turnos abiertos en este momento (en todas las cajas). */
export function observarTurnosAbiertos(alCambiar, alFallar) {
  return onSnapshot(query(collection(db, 'turnos'), where('estado', '==', 'abierto')), (r) => {
    alCambiar(r.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })));
  }, alFallar);
}

/** Turnos que se abrieron entre dos fechas (Date; `hasta` excluida), del más antiguo al más reciente. */
export async function leerTurnosEntre(desde, hasta) {
  return (await leerTurnosConOrigen(desde, hasta)).turnos;
}

/**
 * Lo mismo, diciendo además de dónde salió la lista: `desdeCache` es true si la
 * contestó lo guardado en el equipo (sin conexión) y, por tanto, puede no estar
 * completa. Lo usa la app de teléfono, que se abre sin internet, para avisarlo.
 * @returns {Promise<{ turnos: object[], desdeCache: boolean }>}
 */
export async function leerTurnosConOrigen(desde, hasta) {
  const r = await getDocs(query(collection(db, 'turnos'),
    where('abiertoEn', '>=', Timestamp.fromDate(desde)), where('abiertoEn', '<', Timestamp.fromDate(hasta)), orderBy('abiertoEn')));
  return { turnos: r.docs.map(conId), desdeCache: r.metadata.fromCache };
}

export function observarTurno(id, alCambiar, alFallar) {
  return onSnapshot(doc(db, 'turnos', id), { includeMetadataChanges: true }, (d) => {
    alCambiar(d.exists() ? conId(d) : null, { desdeCache: d.metadata.fromCache, pendiente: d.metadata.hasPendingWrites });
  }, alFallar);
}

/**
 * Abre un turno en la caja, en un lote con la caja (las reglas lo exigen).
 * Necesita conexión: la hora de apertura la pone el servidor.
 * @returns {Promise<string>} id del turno
 */
export async function abrirTurno({ caja, tienda, personal, fondoCentavos }) {
  const ref = doc(collection(db, 'turnos'));
  const lote = writeBatch(db);
  lote.set(ref, {
    caja: caja.id,
    cajaNombre: caja.nombre,
    numeroCaja: caja.numero,
    tienda: caja.tienda,
    tiendaNombre: tienda?.nombre ?? caja.tienda,
    cajero: personal.usuario,
    cajeroNombre: personal.nombre,
    estado: 'abierto',
    abiertoEn: serverTimestamp(),
    fondoInicialCentavos: fondoCentavos,
    cerradoEn: null,
    cerradoPor: null,
    cierreRegistradoEn: null,
    cierreForzado: false,
    efectivoContadoCentavos: null,
    conteo: null,
    diferenciaCentavos: null,
    resumen: null,
    notaCierre: null,
  });
  lote.update(doc(db, 'cajas', caja.id), {
    turnoActual: ref.id,
    turnoCajero: personal.usuario,
    turnoCajeroNombre: personal.nombre,
    turnoDesde: serverTimestamp(),
  });
  await lote.commit();
  return ref.id;
}

/**
 * Cierra el turno y libera la caja en un solo lote. Funciona sin conexión
 * (queda en cola). `quien` es el usuario que cierra (la cajera o un admin).
 * @returns {Promise<void>} se resuelve cuando el servidor confirma
 */
export function cerrarTurno({ turno, resumen, contadoCentavos = null, conteo = null, diferenciaCentavos = null, nota = null, quien }) {
  const lote = writeBatch(db);
  lote.update(doc(db, 'turnos', turno.id), {
    estado: 'cerrado',
    cerradoEn: Timestamp.fromMillis(Date.now()),
    cerradoPor: quien,
    cierreRegistradoEn: serverTimestamp(),
    cierreForzado: quien !== turno.cajero,
    efectivoContadoCentavos: contadoCentavos,
    conteo,
    diferenciaCentavos,
    resumen,
    notaCierre: nota,
  });
  lote.update(doc(db, 'cajas', turno.caja), { turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null });
  return confirmarEscritura(lote.commit(), async () => {
    const d = await getDocFromServer(doc(db, 'turnos', turno.id));
    const datos = d.exists() ? d.data() : null;
    return datos?.estado === 'cerrado' && datos.cerradoPor === quien && datos.efectivoContadoCentavos === contadoCentavos;
  });
}

// ------------------------------------------------------------- ventas y movimientos

/** Ventas de un turno. Quien no es admin solo puede pedir las suyas (las reglas lo exigen). */
export function observarVentasDeTurno(turnoId, cajero, alCambiar, alFallar) {
  const filtros = [where('turno', '==', turnoId)];
  if (cajero) filtros.push(where('cajero', '==', cajero));
  return onSnapshot(query(collection(db, 'ventas'), ...filtros), { includeMetadataChanges: true }, (r) => {
    const ventas = r.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }), pendiente: d.metadata.hasPendingWrites }));
    alCambiar(ventas, { pendientes: ventas.filter((v) => v.pendiente).length, desdeCache: r.metadata.fromCache });
  }, alFallar);
}

export function observarMovimientosDeTurno(turnoId, cajero, alCambiar, alFallar) {
  const filtros = [where('turno', '==', turnoId)];
  if (cajero) filtros.push(where('cajero', '==', cajero));
  return onSnapshot(query(collection(db, 'movimientosCaja'), ...filtros), (r) => {
    alCambiar(r.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })));
  }, alFallar);
}

/** Todas las ventas de un día ("AAAA-MM-DD"), de todas las cajas (solo administradores). */
export function observarVentasDelDia(dia, alCambiar, alFallar) {
  return onSnapshot(query(collection(db, 'ventas'), where('dia', '==', dia)), { includeMetadataChanges: true }, (r) => {
    alCambiar(r.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })), { desdeCache: r.metadata.fromCache });
  }, alFallar);
}

/** Ventas con ese folio (normalmente una; dos si dos cajas repitieran consecutivo). */
export async function buscarVentasPorFolio(folio) {
  const r = await getDocs(query(collection(db, 'ventas'), where('folio', '==', folio)));
  return r.docs.map(conId);
}

/** Ventas y movimientos de un turno leídos del servidor (back office, cierres forzados). */
export async function leerTurnoCompleto(turnoId, { servidor = false } = {}) {
  // `servidor`: lo último del servidor, nunca la caché (falla sin conexión). Para cerrar un turno ajeno.
  const leerDoc = servidor ? getDocFromServer : getDoc;
  const leerDocs = servidor ? getDocsFromServer : getDocs;
  const [turno, ventas, movimientos] = await Promise.all([
    leerDoc(doc(db, 'turnos', turnoId)),
    leerDocs(query(collection(db, 'ventas'), where('turno', '==', turnoId))),
    leerDocs(query(collection(db, 'movimientosCaja'), where('turno', '==', turnoId))),
  ]);
  return {
    turno: turno.exists() ? conId(turno) : null,
    ventas: ventas.docs.map(conId),
    movimientos: movimientos.docs.map(conId),
    // true si algo de lo leído salió de lo guardado en el equipo (sin conexión): puede faltar lo último.
    desdeCache: turno.metadata.fromCache || ventas.metadata.fromCache || movimientos.metadata.fromCache,
  };
}

/**
 * Guarda una venta. No espera al servidor: la escritura entra en la cola local
 * al instante (funciona sin conexión) y `promesa` avisa si el servidor la rechaza.
 * `id` es el del ticket que se cobra: un ticket solo puede dar una venta (si la
 * caja se apaga al cobrar y el ticket reaparece, se sabe que ya está cobrado, y
 * cobrarlo dos veces no crea dos ventas: las reglas no dejan modificar una venta).
 */
export function guardarVenta(venta, id = null) {
  const ref = id ? doc(db, 'ventas', id) : doc(collection(db, 'ventas'));
  const promesa = confirmarEscritura(setDoc(ref, { ...venta, registradoEn: serverTimestamp() }), async () => {
    const d = await getDocFromServer(ref);
    return d.exists() && d.data().folio === venta.folio;
  });
  return { id: ref.id, promesa };
}

/**
 * Lee un documento de la copia de este equipo, sin tocar la red (null si no está).
 * Sirve también de barrera: el SDK atiende escrituras y lecturas en orden, así que
 * cuando esta lectura contesta, todo lo que se mandó escribir antes ya está en la
 * base local del navegador (en el disco del equipo), o no se pudo guardar. Hasta
 * entonces una venta recién cobrada solo existe en la memoria de la página.
 */
export async function leerDeEquipo(coleccion, id) {
  try {
    const d = await getDocFromCache(doc(db, coleccion, id));
    return d.exists() ? conId(d) : null;
  } catch {
    return null;
  }
}

/**
 * ¿Qué fue de una venta que guardó esta caja? 'pendiente': sigue en cola, sin
 * enviar; 'confirmada': el servidor la tiene; 'rechazada': ni está en cola ni la
 * tiene el servidor; 'no-se-sabe': no está en la copia local y no hay conexión
 * para preguntar. Primero mira la copia local (no necesita red).
 * @returns {Promise<'pendiente'|'confirmada'|'rechazada'|'no-se-sabe'>}
 */
export async function estadoDeVenta(id) {
  const ref = doc(db, 'ventas', id);
  const enLaCopia = async () => {
    try {
      const guardada = await getDocFromCache(ref);
      if (guardada.exists()) return guardada.metadata.hasPendingWrites ? 'pendiente' : 'confirmada';
    } catch {
      // no está en la copia local
    }
    return null;
  };
  const local = await enLaCopia();
  if (local) return local;
  let delServidor;
  try {
    delServidor = (await getDocFromServer(ref)).exists() ? 'confirmada' : 'rechazada';
  } catch (error) {
    // Las reglas no dejan leer una venta que no existe: «sin permiso» quiere decir que no está.
    delServidor = error?.code === 'permission-denied' ? 'rechazada' : 'no-se-sabe';
  }
  if (delServidor === 'confirmada') return delServidor;
  // Mientras se le preguntaba al servidor (sin internet puede tardar mucho) el ticket pudo
  // cobrarse: entonces la venta está en la copia local, por enviar, y eso es lo que vale.
  return (await enLaCopia()) ?? delServidor;
}

/**
 * Movimientos en vivo (eventos/): cada acción de la caja conforme ocurre, a
 * nombre de quien la hace. Alimentan la página «Movimientos en vivo» y el
 * historial de auditoría de cada ticket. No se espera al servidor (sin
 * conexión quedan en cola) y un fallo no detiene la venta: son informativos;
 * lo que cuenta para el dinero son ventas, turnos y movimientos de caja.
 */
let ultimoEvento = 0; // la hora de cada movimiento crece siempre: el pago va antes que «venta completada» aunque caigan en el mismo milisegundo

export function registrarEvento({ turno, personal, tipo, texto, importeCentavos = null, ticket = null, folio = null }) {
  if (!turno?.id || !personal?.usuario) return;
  ultimoEvento = Math.max(Date.now(), ultimoEvento + 1);
  const datos = {
    tipo,
    turno: turno.id,
    caja: turno.caja,
    cajaNombre: String(turno.cajaNombre ?? '').slice(0, 40),
    numeroCaja: Number.isInteger(turno.numeroCaja) ? turno.numeroCaja : 0,
    tienda: String(turno.tienda ?? '').slice(0, 40),
    cajero: personal.usuario,
    cajeroNombre: String(personal.nombre ?? '').slice(0, 80),
    ticket: ticket ? String(ticket).slice(0, 40) : null,
    folio: folio ?? null,
    texto: String(texto ?? '').slice(0, 200),
    importeCentavos: Number.isSafeInteger(importeCentavos) ? importeCentavos : null,
    fecha: Timestamp.fromMillis(ultimoEvento),
    registradoEn: serverTimestamp(),
  };
  setDoc(doc(collection(db, 'eventos')), datos).catch((error) => console.warn('No se registró el movimiento en vivo', error?.code ?? error));
}

// ------------------------------------------------------------- back office: movimientos, transacciones

const conDatos = (d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) });
const milisDeFecha = (v) => (typeof v?.toMillis === 'function' ? v.toMillis() : 0);

/**
 * Movimientos en vivo entre dos instantes (Date; `hasta` excluido), los más
 * recientes primero. `limite`: los últimos N (null = todos los del rango).
 * Una sola condición de rango sobre registradoEn: no necesita índice compuesto.
 * `alCambiar(lista, { desdeCache })`: la primera lista puede venir de la caché
 * local; `desdeCache` false dice que ya es la del servidor.
 */
export function observarEventos({ desde, hasta, limite = null }, alCambiar, alFallar) {
  const condiciones = [
    where('registradoEn', '>=', Timestamp.fromDate(desde)),
    where('registradoEn', '<', Timestamp.fromDate(hasta)),
    orderBy('registradoEn', 'desc'),
  ];
  if (limite) condiciones.push(limit(limite));
  return onSnapshot(query(collection(db, 'eventos'), ...condiciones), { includeMetadataChanges: true },
    (r) => alCambiar(r.docs.map(conDatos), { desdeCache: r.metadata.fromCache }), alFallar);
}

/** Los movimientos de un ticket (por su identificador local), en el orden en que ocurrieron. */
export async function eventosDeTicket(ticket) {
  if (!ticket) return [];
  const r = await getDocs(query(collection(db, 'eventos'), where('ticket', '==', ticket)));
  return r.docs.map(conDatos).sort((a, b) => milisDeFecha(a.fecha) - milisDeFecha(b.fecha) || milisDeFecha(a.registradoEn) - milisDeFecha(b.registradoEn));
}

/** Historial de auditoría de una venta o devolución: sus movimientos, localizados por el folio. */
export async function historialDeVenta(folio) {
  const r = await getDocs(query(collection(db, 'eventos'), where('folio', '==', folio)));
  const ticket = r.docs.map((d) => d.data().ticket).find(Boolean);
  return ticket ? eventosDeTicket(ticket) : r.docs.map(conDatos);
}

/**
 * Historial de un ticket cancelado (movimientosCaja tipo cancelacion): el
 * movimiento en vivo «venta cancelada» del mismo turno con el mismo importe y
 * la hora más cercana, y con él todos los del ticket. Dos igualdades: Firestore
 * las resuelve uniendo índices simples.
 */
export async function historialDeCancelacion({ turno, importeCentavos, fecha }) {
  const r = await getDocs(query(collection(db, 'eventos'), where('turno', '==', turno), where('tipo', '==', 'venta_cancelada')));
  const objetivo = milisDeFecha(fecha);
  const candidatos = r.docs.map(conDatos).filter((e) => e.importeCentavos === importeCentavos)
    .sort((a, b) => Math.abs(milisDeFecha(a.fecha) - objetivo) - Math.abs(milisDeFecha(b.fecha) - objetivo));
  return candidatos[0]?.ticket ? eventosDeTicket(candidatos[0].ticket) : [];
}

/**
 * Ventas y devoluciones de un rango de días ("AAAA-MM-DD", ambos incluidos), en vivo.
 * `alCambiar(lista, { desdeCache })`: `desdeCache` es true mientras la lista sea la guardada en el equipo.
 */
export function observarVentasEntre(desde, hasta, alCambiar, alFallar) {
  return onSnapshot(query(collection(db, 'ventas'), where('dia', '>=', desde), where('dia', '<=', hasta)), { includeMetadataChanges: true }, (r) => {
    alCambiar(r.docs.map((d) => ({ ...conDatos(d), pendiente: d.metadata.hasPendingWrites })), { desdeCache: r.metadata.fromCache });
  }, alFallar);
}

/** Tickets cancelados (movimientosCaja tipo cancelacion) registrados entre dos instantes (Date). */
export function observarCancelacionesEntre(desde, hasta, alCambiar, alFallar) {
  return onSnapshot(query(collection(db, 'movimientosCaja'),
    where('registradoEn', '>=', Timestamp.fromDate(desde)), where('registradoEn', '<', Timestamp.fromDate(hasta))), (r) => {
    alCambiar(r.docs.map(conDatos).filter((m) => m.tipo === 'cancelacion'));
  }, alFallar);
}

/** Retiro, entrada, pago desde caja, apertura de cajón o ticket cancelado. */
export function registrarMovimiento({ turno, personal, tipo, importeCentavos = 0, motivo = null }) {
  const ref = doc(collection(db, 'movimientosCaja'));
  const datos = {
    turno: turno.id,
    caja: turno.caja,
    tienda: turno.tienda,
    cajero: personal.usuario,
    cajeroNombre: personal.nombre,
    tipo,
    importeCentavos,
    motivo: motivo ? String(motivo).trim().slice(0, 120) || null : null,
    fecha: Timestamp.fromMillis(Date.now()),
    registradoEn: serverTimestamp(),
  };
  const promesa = confirmarEscritura(setDoc(ref, datos), async () => (await getDocFromServer(ref)).exists());
  return { id: ref.id, datos, promesa };
}

// ------------------------------------------------------------- NIP y autorizaciones

/** Comprueba el NIP (o contraseña) de quien tiene la sesión, contra Firebase. Necesita conexión. */
export async function comprobarSecretoEnServidor(secreto) {
  const usuario = auth.currentUser;
  if (!usuario?.email) throw Object.assign(new Error(t('Sin sesión')), { code: 'caja/sin-sesion' });
  await reauthenticateWithCredential(usuario, EmailAuthProvider.credential(usuario.email, String(secreto)));
}

/**
 * Alguien autoriza algo en la caja con su NIP (la clave de la caja dice de
 * quién es; js/nip.js), en una sesión aparte que se descarta al terminar: el
 * turno de la cajera sigue abierto. Escribe autorizaciones/{id} con la sesión
 * de quien autoriza. Necesita conexión.
 *
 * Autoriza un administrador, con `tipo`. Si se da `tipoCruzado` (un descuento
 * o una devolución: js/ticket.js, tipoAutorizacionCruzada), también puede
 * autorizar otra persona del personal activo, y queda con ese tipo; nunca
 * quien tiene el turno: nadie autoriza lo suyo. Las reglas comprueban lo mismo.
 *
 * (Conserva el nombre de cuando solo autorizaba un administrador: la caja lo
 * importa por ese nombre, y un archivo de una versión puede cargarse con el
 * otro de la anterior justo después de un despliegue.)
 * @param {{ nip: string, claveCaja: string, tipo: 'modificacion'|'devolucion', tipoCruzado?: 'descuento-cruzado'|'devolucion-cruzada'|null, turno: object, detalle: string }} datos
 * @returns {Promise<{ id: string, admin: string, nombreAdmin: string, tipo: string }>} `admin` es quien autorizó (su código), sea o no administrador; `tipo`, el que quedó guardado
 */
export async function autorizarComoAdmin({ nip, claveCaja, tipo, tipoCruzado = null, turno, detalle }) {
  const correo = await correoDeNip(nip, claveCaja);
  const sesion = autenticacionSecundaria({ conFirestore: true });
  try {
    const credencial = await signInWithEmailAndPassword(sesion.auth, correo, String(nip).trim());
    const admin = usuarioDe(credencial.user.email);
    const ficha = await getDoc(doc(sesion.db, 'staff', admin));
    const datos = ficha.exists() ? ficha.data() : null;
    const activo = datos?.activo === true;
    const esAdmin = activo && datos.rol === 'admin';
    if (!esAdmin) {
      if (!tipoCruzado) throw Object.assign(new Error(t('Esa persona no es administradora: no puede autorizar.')), { code: 'caja/no-admin' });
      if (!activo) throw Object.assign(new Error(t('Esa persona no está activa: no puede autorizar.')), { code: 'caja/no-activo' });
      if (admin === turno.cajero) {
        throw Object.assign(new Error(t('Ese NIP es de quien atiende esta caja. Tiene que autorizar otro colaborador o un administrador.')), { code: 'caja/autorizacion-propia' });
      }
    }
    const nombreAdmin = datos.nombre || admin;
    const tipoGuardado = esAdmin ? tipo : tipoCruzado;
    const ref = doc(collection(sesion.db, 'autorizaciones'));
    try {
      await setDoc(ref, {
        tipo: tipoGuardado,
        turno: turno.id,
        caja: turno.caja,
        cajero: turno.cajero,
        admin,
        fecha: serverTimestamp(),
        detalle: String(detalle ?? '').slice(0, 200),
      });
    } catch (error) {
      // El servidor no deja autorizar a quien no es administrador: las reglas publicadas son las de antes
      // de la verificación cruzada, o el turno ya no está abierto. Se dice qué hacer, no «sin permiso».
      if (!esAdmin && error?.code === 'permission-denied') {
        throw Object.assign(new Error(t('El servidor no aceptó la autorización de {nombre}. Que autorice un administrador.', { nombre: nombreAdmin })), { code: 'caja/cruzada-rechazada' });
      }
      throw error;
    }
    return { id: ref.id, admin, nombreAdmin, tipo: tipoGuardado };
  } finally {
    await signOut(sesion.auth).catch(() => {});
    await sesion.liberar().catch(() => {});
  }
}
