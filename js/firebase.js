/**
 * Único punto de contacto con el SDK de Firebase.
 * - El SDK está vendido localmente en vendor/firebase/<versión>/ (sin CDN).
 * - Firestore con caché persistente multi-pestaña: el personal trabaja en
 *   pasillos sin señal; las escrituras se encolan y se envían al reconectar.
 * - La configuración vive solo en js/config.js (no versionado).
 * - La caja registradora (/caja/) y la consulta de precios usan sus propias
 *   instancias de Firebase: su sesión y su caché local son independientes de
 *   las del back office, así que en una misma computadora una cajera puede
 *   tener su turno abierto mientras un administrador usa el back office.
 */
import { firebaseConfig, emuladores } from './config.js';
import { initializeApp, getApps, deleteApp } from '../vendor/firebase/12.19.0/firebase-app.js';
import {
  getAuth,
  initializeAuth,
  inMemoryPersistence,
  connectAuthEmulator,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
} from '../vendor/firebase/12.19.0/firebase-auth.js';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  connectFirestoreEmulator,
  serverTimestamp,
  waitForPendingWrites,
  disableNetwork,
  enableNetwork,
  getDocFromServer,
  getDocsFromServer,
  getDocFromCache,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  runTransaction,
  Timestamp,
  increment,
} from '../vendor/firebase/12.19.0/firebase-firestore.js';

export const VERSION_SDK = '12.19.0';

/**
 * Nombre de la instancia (cada una con su propia sesión y su caché local):
 * "caja" en la caja registradora (/caja/), "consulta" en la consulta de
 * precios (/caja/consulta.html), "cliente" en la pantalla del cliente
 * (/caja/cliente.html: nunca comparte la sesión de la cajera), "catalogo" en
 * la app Catálogo del personal (/catalogo/) y la predeterminada en el back office.
 */
function nombreDeApp(ruta) {
  if (/\/caja\/(index\.html)?$/.test(ruta)) return 'caja';
  if (/\/caja\/consulta\.html$/.test(ruta)) return 'consulta';
  if (/\/caja\/cliente\.html$/.test(ruta)) return 'cliente';
  if (/\/catalogo\//.test(ruta)) return 'catalogo';
  return '[DEFAULT]';
}
export const NOMBRE_APP = typeof location !== 'undefined' ? nombreDeApp(location.pathname) : '[DEFAULT]';
export const app = getApps().find((a) => a.name === NOMBRE_APP)
  ?? (NOMBRE_APP === '[DEFAULT]' ? initializeApp(firebaseConfig) : initializeApp(firebaseConfig, NOMBRE_APP));

/**
 * Hasta cuándo se da el servidor por mudo (hay wifi pero no contesta nadie). Lo marca
 * la primera espera que se agota; mientras dure, leerPronto() va directo a la copia
 * guardada en el equipo en vez de esperar otra vez, lectura por lectura.
 */
let servidorMudoHasta = 0;
const SERVIDOR_MUDO_MS = 15000;
const servidorMudo = () => { servidorMudoHasta = Date.now() + SERVIDOR_MUDO_MS; };

/**
 * Al abrir, Auth recupera la sesión guardada preguntándole otra vez a Firebase, y
 * espera hasta 30 s a que conteste. Con el wifi conectado pero sin internet (falla el
 * proveedor) las peticiones no fallan: se quedan colgadas, y la caja pasaba ese medio
 * minuto en «Recuperando la sesión…». Mientras Auth arranca, sus peticiones se cortan
 * a los ESPERA_SESION_MS: Auth lo toma como un fallo de red y sigue con la sesión que
 * hay guardada en el equipo, que es lo mismo que hace sin wifi. Solo durante el
 * arranque: entrar con el NIP y todo lo demás usan el fetch del navegador tal cual.
 */
const ESPERA_SESION_MS = 3000;
const SERVICIOS_AUTH = /\/(identitytoolkit|securetoken)\.googleapis\.com\//;

/** @returns {() => void} quita el corte (se llama cuando Auth ya recuperó la sesión) */
function cortarEsperaDeSesion() {
  const delNavegador = globalThis.fetch;
  if (typeof delNavegador !== 'function' || typeof globalThis.AbortSignal?.timeout !== 'function') return () => {};
  const conCorte = (recurso, opciones) => {
    const url = typeof recurso === 'string' ? recurso : String(recurso?.url ?? recurso ?? '');
    if (!SERVICIOS_AUTH.test(url) || opciones?.signal) return delNavegador.call(globalThis, recurso, opciones);
    return delNavegador.call(globalThis, recurso, { ...opciones, signal: AbortSignal.timeout(ESPERA_SESION_MS) }).catch((error) => {
      if (error?.name === 'TimeoutError') servidorMudo();
      throw error;
    });
  };
  globalThis.fetch = conCorte;
  return () => {
    if (globalThis.fetch === conCorte) globalThis.fetch = delNavegador;
  };
}

const quitarCorteDeSesion = cortarEsperaDeSesion();
// La pantalla del cliente nunca guarda una sesión en el aparato: la del
// administrador que empareja una tableta vive solo en memoria y se cierra al terminar.
export const auth = NOMBRE_APP === 'cliente' ? initializeAuth(app, { persistence: inMemoryPersistence }) : getAuth(app);
auth.authStateReady().then(quitarCorteDeSesion, quitarCorteDeSesion);
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

const hostEmuladores = emuladores?.host ?? null;
if (hostEmuladores) {
  connectAuthEmulator(auth, `http://${hostEmuladores}:${emuladores.auth ?? 9099}`, { disableWarnings: true });
  connectFirestoreEmulator(db, hostEmuladores, emuladores.firestore ?? 8080);
}

/** Lo que se espera al servidor antes de leer la copia guardada en el equipo (leerPronto). */
export const ESPERA_SERVIDOR_MS = 2500;

/**
 * Lee un documento sin quedarse esperando a una red que no contesta. getDoc() espera
 * al servidor hasta que el SDK da la conexión por perdida (10 s con wifi pero sin
 * internet); aquí, si el servidor no contesta en `ms`, se usa la copia guardada en el
 * equipo (y las lecturas siguientes ya no esperan: van directo a su copia). Sin
 * copia no hay atajo: se espera a lo que diga el servidor.
 */
export async function leerPronto(ref, ms = ESPERA_SERVIDOR_MS) {
  if (Date.now() < servidorMudoHasta) {
    try {
      return await getDocFromCache(ref);
    } catch {
      // sin copia: lo que diga el servidor
    }
  }
  const normal = getDoc(ref);
  normal.catch(() => {}); // si se usa la copia, el fallo de esta lectura ya no le importa a nadie
  let reloj;
  const tarde = new Promise((listo) => { reloj = setTimeout(() => listo(null), ms); });
  const aTiempo = await Promise.race([normal.then((d) => ({ d }), (error) => ({ error })), tarde]);
  clearTimeout(reloj);
  if (aTiempo?.error) throw aTiempo.error; // el servidor contestó que no (sin permiso…): eso manda
  if (aTiempo) return aTiempo.d;
  try {
    const guardado = await getDocFromCache(ref);
    servidorMudo();
    return guardado;
  } catch {
    return normal;
  }
}

/**
 * Instancia secundaria de Auth, en memoria, para crear cuentas desde Gestión
 * sin tumbar la sesión del gerente (el SDK web "entra" con la cuenta que crea),
 * o para que un administrador autorice algo en la caja con su propio código y
 * NIP sin cerrar el turno de la cajera (`conFirestore`: escribe con la sesión
 * del administrador, sin caché). Se descarta con liberar() al terminar.
 */
export function autenticacionSecundaria({ conFirestore = false } = {}) {
  const nombre = `secundaria-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const appSecundaria = initializeApp(firebaseConfig, nombre);
  const authSecundaria = initializeAuth(appSecundaria, { persistence: inMemoryPersistence });
  if (hostEmuladores) {
    connectAuthEmulator(authSecundaria, `http://${hostEmuladores}:${emuladores.auth ?? 9099}`, { disableWarnings: true });
  }
  let dbSecundaria = null;
  if (conFirestore) {
    dbSecundaria = initializeFirestore(appSecundaria, { localCache: memoryLocalCache() });
    if (hostEmuladores) connectFirestoreEmulator(dbSecundaria, hostEmuladores, emuladores.firestore ?? 8080);
  }
  return { auth: authSecundaria, db: dbSecundaria, liberar: () => deleteApp(appSecundaria) };
}

export {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  runTransaction,
  Timestamp,
  serverTimestamp,
  increment,
  waitForPendingWrites,
  disableNetwork,
  enableNetwork,
  getDocFromServer,
  getDocsFromServer,
  getDocFromCache,
};
