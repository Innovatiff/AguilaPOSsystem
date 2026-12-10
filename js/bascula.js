/**
 * Báscula de la caja por cable serial (RS-232 de 9 pines, o un adaptador
 * USB-serial), con Web Serial de Chrome/Edge: sin controladores ni programas
 * aparte. La primera vez alguien elige el puerto (Chrome lo pide con un clic)
 * y desde entonces la caja se conecta sola al abrir.
 *
 * Probada con el protocolo de la Kilotech KRS-SWP (manual «SW ECR protocol»),
 * que la báscula elige con «TypE» (en la KRS-SWP, igual que kg/lb, solo en su
 * modo de calibración; de fábrica viene en kg y TypE 0, que aquí no se lee):
 *  - NCI (TYPE 5 «NCI General», recomendado; también TYPE 4): 9600 baudios,
 *    7 bits, paridad par, 1 de parada. La caja manda «W» CR y la báscula
 *    contesta LF «1.234 LB» CR LF [S] b1 b2 CR ETX. b1: bit 0 en movimiento,
 *    bit 1 en cero; b2: bit 0 bajo cero, bit 1 sobrecarga. Si está en
 *    movimiento puede mandar solo el estado.
 *  - CAS (TYPE 6): 9600, 8 bits, sin paridad. ENQ → ACK; DC1 → SOH STX STA
 *    SIGN W5…W0 UN1 UN0 BCC ETX EOT (STA «S» estable, «U» no; SIGN « », «-»
 *    o «F» sobrecarga).
 *
 * Solo libras: el cobro va por libra, así que una báscula en kilos u onzas
 * no da peso (se avisa para cambiarla). El peso se toma con dos lecturas
 * seguidas estables e iguales de 0.010 lb o más, y para tomar otro la báscula
 * tiene que volver a cero (retirar el producto): así un mismo producto no se
 * cobra dos veces.
 */
import { t } from './idioma.js';

export const PROTOCOLOS = Object.freeze({
  nci: Object.freeze({ nombre: 'NCI (ECR TYPE 5)', serial: Object.freeze({ baudRate: 9600, dataBits: 7, parity: 'even', stopBits: 1 }) }),
  cas: Object.freeze({ nombre: 'CAS (ECR TYPE 6)', serial: Object.freeze({ baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1 }) }),
});
/** En este orden se prueba al conectar. */
const ORDEN_DETECCION = ['nci', 'cas'];

const SOH = 0x01;
const STX = 0x02;
const ETX = 0x03;
const EOT = 0x04;
const ENQ = 0x05;
const ACK = 0x06;
const DC1 = 0x11;
const CR = 0x0d;
const W = 0x57;

/** Cada cuánto se pregunta el peso (la báscula contesta en 100 ms, 300 como mucho). */
export const INTERVALO_MS = 250;
const ESPERA_RESPUESTA_MS = 700;
/** Sin respuesta en este número de preguntas seguidas: «la báscula no responde». */
const FALLOS_SIN_RESPUESTA = 3;
const LECTURAS_IGUALES = 2;
/**
 * Menos de esto (0.010 lb) cuenta como báscula vacía: una hoja o una gota en
 * el plato, o el cero que se corre, no se cobran solos.
 */
export const PESO_MINIMO = 10;
const CLAVE_CONFIG = 'aguila.caja.bascula';

// ------------------------------------------------------------- lo que contesta la báscula (puro)

/**
 * Número de la báscula → milésimas: "1.234" → 1234, " 01.25" → 1250, "6" → 6000.
 * Más de tres decimales se redondean. null si no es un número.
 */
export function milesimasDesdeNumero(texto) {
  const coincidencia = /^\s*(\d*)(?:\.(\d*))?\s*$/.exec(String(texto ?? ''));
  if (!coincidencia) return null;
  const enteros = coincidencia[1];
  const decimales = coincidencia[2] ?? '';
  if (enteros === '' && decimales === '') return null;
  let milesimas = (enteros === '' ? 0 : Number.parseInt(enteros, 10)) * 1000 + Number.parseInt(decimales.slice(0, 3).padEnd(3, '0'), 10);
  if (decimales.length > 3 && decimales[3] >= '5') milesimas += 1;
  return Number.isSafeInteger(milesimas) ? milesimas : null;
}

/**
 * @typedef {object} Lectura
 * @property {number|null} milesimas peso en milésimas de `unidad`, con signo (null: no mandó peso)
 * @property {'lb'|'kg'|'oz'|string|null} unidad
 * @property {boolean} estable
 * @property {boolean} cero la báscula dice que está en cero
 * @property {boolean} bajoCero
 * @property {boolean} sobrecarga
 */

/**
 * Respuesta NCI a «W» CR, sin el ETX final: "\n 1.234 LB\r\n00\r",
 * "\n1.234 LB\r\nS 00\r" o solo el estado ("\n10\r"). null si no se entiende.
 * @returns {Lectura|null}
 */
export function interpretarNCI(texto) {
  const partes = String(texto ?? '').split(/[\r\n]+/).map((p) => p.trim()).filter(Boolean);
  if (partes.length === 0) return null;
  // Dos caracteres de estado entre «0» y «?» (bits 4 y 5 siempre en 1), con «S » delante o sin ella.
  const estado = /^(?:S\s*)?([0-?])([0-?])$/.exec(partes.at(-1));
  if (!estado) return null;
  const b1 = estado[1].charCodeAt(0);
  const b2 = estado[2].charCodeAt(0);
  const lectura = {
    milesimas: null,
    unidad: null,
    estable: (b1 & 1) === 0,
    cero: (b1 & 2) !== 0,
    bajoCero: (b2 & 1) !== 0,
    sobrecarga: (b2 & 2) !== 0,
  };
  if (partes.length >= 2) {
    const linea = partes.at(-2);
    const peso = /^(-)?\s*([\d.\s]*\d[\d.\s]*?)\s*([A-Za-z]{1,2})?$/.exec(linea);
    const milesimas = peso ? milesimasDesdeNumero(peso[2].replace(/\s+/g, '')) : null;
    if (milesimas !== null) {
      lectura.milesimas = peso[1] ? -milesimas : milesimas;
      lectura.unidad = peso[3] ? peso[3].toLowerCase() : null;
    } else {
      // Otro formato (por ejemplo «1 LB 2.5 OZ»): sin peso, pero se sabe la unidad para avisar.
      const unidad = /([A-Za-z]{1,2})\s*$/.exec(linea);
      lectura.unidad = unidad ? unidad[1].toLowerCase() : null;
    }
  }
  return lectura;
}

/** Posición de SOH STX (inicio de la trama CAS), o −1. */
function inicioTramaCAS(bytes) {
  for (let i = 0; i + 1 < bytes.length; i += 1) if (bytes[i] === SOH && bytes[i + 1] === STX) return i;
  return -1;
}
const LARGO_TRAMA_CAS = 15; // SOH STX STA SIGN W5…W0 UN1 UN0 BCC ETX EOT

/**
 * Trama CAS (TYPE 6): SOH STX STA SIGN W5…W0 UN1 UN0 BCC ETX EOT. El peso
 * (W5…W0) trae su punto decimal; sin él no se sabe cuánto es y no se acepta.
 * @param {ArrayLike<number>} bytes
 * @returns {Lectura|null}
 */
export function interpretarCAS(bytes) {
  const lista = Array.from(bytes ?? []);
  const i = inicioTramaCAS(lista);
  if (i < 0 || lista.length < i + LARGO_TRAMA_CAS) return null;
  if (lista[i + 13] !== ETX || lista[i + 14] !== EOT) return null;
  const cuerpo = String.fromCharCode(...lista.slice(i + 2, i + 12).map((b) => b & 0x7f));
  const sta = cuerpo[0];
  const signo = cuerpo[1];
  const peso = cuerpo.slice(2, 8);
  const unidad = cuerpo.slice(8, 10).trim().toLowerCase() || null;
  if (sta !== 'S' && sta !== 'U') return null;
  const sobrecarga = signo === 'F' || /^\s*F+\s*$/i.test(peso);
  let milesimas = null;
  if (!sobrecarga) {
    if (!peso.includes('.')) return null;
    const valor = milesimasDesdeNumero(peso);
    if (valor === null) return null;
    milesimas = signo === '-' ? -valor : valor;
  }
  return { milesimas, unidad, estable: sta === 'S', cero: milesimas === 0, bajoCero: signo === '-', sobrecarga };
}

/**
 * Qué dice una lectura, para la caja:
 * 'peso' (estable, en libras, PESO_MINIMO o más), 'cero' (vacía), 'movimiento',
 * 'unidad' (no está en libras), 'sobrecarga', 'bajo-cero' o 'error'.
 * @param {Lectura|null} l
 */
export function estadoLectura(l) {
  if (!l) return 'error';
  if (l.sobrecarga) return 'sobrecarga';
  if (l.bajoCero || (l.milesimas ?? 0) < 0) return 'bajo-cero';
  if ((l.milesimas !== null || l.unidad) && l.unidad !== 'lb') return 'unidad';
  if (!l.estable) return 'movimiento';
  if (l.cero || (l.milesimas !== null && l.milesimas < PESO_MINIMO)) return 'cero';
  if (l.milesimas === null) return 'error';
  return 'peso';
}

/** ¿La báscula está vacía (en cero, casi o por debajo)? Aunque se mueva: el producto ya salió. */
const enCero = (l) => Boolean(l) && !l.sobrecarga && (l.cero || l.bajoCero || (l.milesimas !== null && l.milesimas < PESO_MINIMO));

/**
 * Decide cuándo tomar el peso: LECTURAS_IGUALES lecturas seguidas estables,
 * en libras, iguales y de más de cero; y, después de tomar uno, solo cuando
 * la báscula volvió a cero (se retiró el producto).
 */
export function crearDetector({ iguales = LECTURAS_IGUALES } = {}) {
  let anterior = null;
  let seguidas = 0;
  let vioCero = true;
  let candidato = null;
  return {
    /** Una lectura nueva. Devuelve las milésimas de libra listas para tomar, o null. */
    empujar(lectura) {
      if (enCero(lectura)) vioCero = true;
      if (estadoLectura(lectura) === 'peso') {
        seguidas = lectura.milesimas === anterior ? seguidas + 1 : 1;
        anterior = lectura.milesimas;
      } else {
        seguidas = 0;
        anterior = null;
      }
      candidato = seguidas >= iguales ? anterior : null;
      return vioCero ? candidato : null;
    },
    /** Peso estable listo, aunque la báscula no haya vuelto a cero (para volver a pesar la misma línea). */
    get estable() { return candidato; },
    /** Ya se tomó un peso: el siguiente, cuando la báscula vuelva a cero. */
    tomado() {
      vioCero = false;
    },
    /** ¿Falta que la báscula vuelva a cero para tomar otro peso? */
    get esperaCero() { return !vioCero; },
    /** Sin lecturas (al desconectar). */
    reiniciar() {
      anterior = null;
      seguidas = 0;
      candidato = null;
    },
  };
}

/**
 * Texto para la cajera según cómo está la báscula y lo que marca.
 * @param {string} estado ver crearBascula().estado
 * @param {Lectura|null} lectura
 * @param {{ esperaCero?: boolean }} [opciones]
 * @returns {{ texto: string, tipo: 'info'|'aviso'|'error'|'ok' }}
 */
export function describirBascula(estado, lectura, { esperaCero = false } = {}) {
  switch (estado) {
    case 'sin-soporte': return { texto: t('Este navegador no puede usar la báscula: usa Google Chrome o Microsoft Edge.'), tipo: 'error' };
    case 'apagada': return { texto: t('No hay báscula conectada en esta computadora.'), tipo: 'info' };
    case 'conectando': return { texto: t('Conectando con la báscula…'), tipo: 'info' };
    case 'sin-respuesta': return { texto: t('La báscula no responde: revisa que esté encendida, el cable y que esté en ECR TYPE 5.'), tipo: 'error' };
    case 'desconectada': return { texto: t('Se desconectó la báscula (cable o adaptador USB).'), tipo: 'error' };
    case 'ocupada': return { texto: t('No se pudo abrir el puerto de la báscula: ciérralo en otros programas o pestañas.'), tipo: 'error' };
    default: break;
  }
  switch (estadoLectura(lectura)) {
    case 'sobrecarga': return { texto: t('Demasiado peso para la báscula.'), tipo: 'error' };
    case 'bajo-cero': return { texto: t('La báscula marca menos de cero: retira todo y pon la báscula en cero (ZERO).'), tipo: 'aviso' };
    case 'unidad': return { texto: t('La báscula está en {unidad}: cámbiala a libras (lb).', { unidad: lectura.unidad ?? '?' }), tipo: 'error' };
    case 'movimiento': return { texto: t('Esperando que el peso se estabilice…'), tipo: 'info' };
    case 'cero': return { texto: t('Esperando peso: pon el producto en la báscula.'), tipo: 'info' };
    case 'peso':
      return esperaCero
        ? { texto: t('Retira el producto anterior de la báscula.'), tipo: 'aviso' }
        : { texto: t('Leyendo el peso…'), tipo: 'ok' };
    default: return { texto: t('La báscula contestó algo que no se entiende.'), tipo: 'error' };
  }
}

// ------------------------------------------------------------- conexión (Web Serial)

const dormir = (ms) => new Promise((resolver) => { setTimeout(resolver, ms); });

function leerConfig(almacen) {
  try {
    const config = JSON.parse(almacen?.getItem(CLAVE_CONFIG) ?? 'null');
    return config && PROTOCOLOS[config.protocolo] ? config : null;
  } catch {
    return null;
  }
}

function guardarConfig(almacen, config) {
  try {
    if (config) almacen?.setItem(CLAVE_CONFIG, JSON.stringify(config));
    else almacen?.removeItem(CLAVE_CONFIG);
  } catch {
    // sin almacenamiento: la báscula se vuelve a elegir al abrir
  }
}

const infoDe = (puerto) => {
  try {
    return puerto.getInfo?.() ?? {};
  } catch {
    return {};
  }
};
const mismoPuerto = (puerto, config) => {
  const info = infoDe(puerto);
  return (info.usbVendorId ?? null) === (config.usbVendorId ?? null) && (info.usbProductId ?? null) === (config.usbProductId ?? null);
};

/**
 * La báscula de esta computadora. Estados:
 * 'sin-soporte' (el navegador no tiene Web Serial), 'apagada' (no se ha
 * elegido báscula en esta computadora), 'conectando', 'lista' (contesta),
 * 'sin-respuesta' (el puerto abrió pero la báscula no contesta),
 * 'desconectada' (se quitó el cable o el adaptador) y 'ocupada' (el puerto
 * lo tiene otro programa o pestaña).
 * @param {{ serial?: object, almacen?: Storage, intervaloMs?: number, esperaMs?: number }} [opciones]
 *   serial y almacen se cambian en las pruebas; los tiempos, para que corran rápido.
 */
export function crearBascula({
  serial = globalThis.navigator?.serial ?? null,
  almacen = globalThis.localStorage ?? null,
  intervaloMs = INTERVALO_MS,
  esperaMs = ESPERA_RESPUESTA_MS,
} = {}) {
  const detector = crearDetector();
  const oyentes = new Set();
  let sesion = null; // { puerto, protocolo, viva, buffer, alRecibir, lector, lecturaTerminada, escribiendo }
  let iniciada = false;
  let eligiendo = false;
  let conectando = null; // promesa mientras se conecta con la báscula guardada

  const bascula = {
    estado: serial ? (leerConfig(almacen) ? 'conectando' : 'apagada') : 'sin-soporte',
    lectura: null,
    get protocolo() { return sesion?.protocolo ?? leerConfig(almacen)?.protocolo ?? null; },
    get configurada() { return Boolean(serial) && leerConfig(almacen) !== null; },
    get esperaCero() { return detector.esperaCero; },
    /** Milésimas de libra listas para tomar (estables, y la báscula volvió a cero desde el último), o null. */
    candidato: null,
    get estable() { return bascula.estado === 'lista' ? detector.estable : null; },
    /** Avisa a `fn` en cada lectura o cambio de estado. Devuelve cómo dejar de avisar. */
    suscribir(fn) {
      oyentes.add(fn);
      return () => oyentes.delete(fn);
    },
    /** Se tomó el peso: el siguiente, después de retirar el producto. */
    tomado() {
      detector.tomado();
      bascula.candidato = null;
      avisar();
    },
    iniciar,
    elegir,
    olvidar,
    /** Vuelve a intentar con la báscula guardada (tras «sin respuesta», «ocupada» o «desconectada»). */
    reintentar: async () => {
      if (sesion) await cerrarSesion('conectando');
      return conectarGuardada();
    },
    cerrar: () => cerrarSesion('apagada'),
  };

  function avisar() {
    for (const fn of oyentes) {
      try {
        fn(bascula);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function ponerEstado(estado) {
    if (estado !== 'lista') {
      bascula.lectura = null;
      bascula.candidato = null;
      detector.reiniciar();
    }
    if (bascula.estado === estado && estado !== 'lista') return;
    bascula.estado = estado;
    avisar();
  }

  // --- bytes que llegan y preguntas a la báscula

  function recibir(s, bytes) {
    for (const b of bytes) s.buffer.push(b);
    if (s.buffer.length > 2048) s.buffer.splice(0, s.buffer.length - 2048);
    s.alRecibir?.();
  }

  /** Espera hasta que `cumple(buffer)` devuelva algo distinto de undefined, o null al pasar `ms`. */
  function esperarDatos(s, cumple, ms) {
    return new Promise((resolver) => {
      let temporizador = null;
      const terminar = (valor) => {
        clearTimeout(temporizador);
        if (s.alRecibir === revisar) s.alRecibir = null;
        resolver(valor);
      };
      const revisar = () => {
        const valor = cumple(s.buffer);
        if (valor !== undefined) terminar(valor);
      };
      temporizador = setTimeout(() => terminar(null), ms);
      s.alRecibir = revisar;
      revisar();
    });
  }

  async function escribir(s, bytes) {
    if (!s.viva) throw new Error('puerto cerrado');
    const escritor = s.puerto.writable.getWriter();
    s.escribiendo = escritor.write(new Uint8Array(bytes)).finally(() => escritor.releaseLock());
    await s.escribiendo;
  }

  async function consultar(s) {
    if (s.protocolo === 'nci') {
      s.buffer = [];
      await escribir(s, [W, CR]);
      const texto = await esperarDatos(s, (b) => {
        const fin = b.indexOf(ETX);
        return fin < 0 ? undefined : String.fromCharCode(...b.slice(0, fin).map((x) => x & 0x7f));
      }, esperaMs);
      return texto === null ? null : interpretarNCI(texto);
    }
    s.buffer = [];
    await escribir(s, [ENQ]);
    const ack = await esperarDatos(s, (b) => (b.includes(ACK) ? true : undefined), esperaMs);
    if (!ack) return null;
    s.buffer = [];
    await escribir(s, [DC1]);
    const trama = await esperarDatos(s, (b) => {
      const i = inicioTramaCAS(b);
      return i >= 0 && b.length >= i + LARGO_TRAMA_CAS ? b.slice(i, i + LARGO_TRAMA_CAS) : undefined;
    }, esperaMs);
    return trama === null ? null : interpretarCAS(trama);
  }

  // --- abrir y cerrar el puerto

  async function leerSiempre(s) {
    while (s.viva && s.puerto.readable) {
      const lector = s.puerto.readable.getReader();
      s.lector = lector;
      try {
        for (;;) {
          const { value, done } = await lector.read();
          if (done) break;
          if (value) recibir(s, value);
        }
      } catch {
        // error de trama o de paridad: el puerto sigue (readable se renueva); si se perdió, readable queda en null
      } finally {
        try {
          lector.releaseLock();
        } catch {
          // ya liberado
        }
      }
    }
  }

  async function abrir(puerto, protocolo) {
    await puerto.open({ ...PROTOCOLOS[protocolo].serial });
    const s = { puerto, protocolo, viva: true, buffer: [], alRecibir: null, lector: null, lecturaTerminada: null, escribiendo: null };
    s.lecturaTerminada = leerSiempre(s);
    return s;
  }

  async function cerrarPuerto(s) {
    if (!s) return;
    s.viva = false;
    try {
      await s.lector?.cancel();
    } catch {
      // ya cerrado
    }
    await s.lecturaTerminada?.catch(() => {});
    await s.escribiendo?.catch(() => {});
    try {
      await s.puerto.close();
    } catch {
      // ya cerrado o perdido
    }
  }

  async function cerrarSesion(estado) {
    const s = sesion;
    sesion = null;
    await cerrarPuerto(s);
    ponerEstado(estado);
  }

  /** Abre `puerto` con el protocolo que conteste (o `protocolo`, si se sabe). Devuelve la sesión o null. */
  async function probar(puerto, protocolos) {
    for (const protocolo of protocolos) {
      let s;
      try {
        s = await abrir(puerto, protocolo);
      } catch (error) {
        const e = new Error(t('No se pudo abrir el puerto de la báscula: ciérralo en otros programas o pestañas.'));
        e.code = 'bascula/ocupada';
        e.cause = error;
        throw e;
      }
      for (let intento = 0; intento < 2; intento += 1) {
        const lectura = await consultar(s).catch(() => null);
        if (lectura) return { s, lectura };
      }
      await cerrarPuerto(s);
    }
    return null;
  }

  function empezar(s, lectura) {
    sesion = s;
    ponerLectura(lectura);
    sondear(s);
  }

  function ponerLectura(lectura) {
    bascula.lectura = lectura;
    bascula.candidato = detector.empujar(lectura);
    bascula.estado = 'lista';
    avisar();
  }

  async function sondear(s) {
    let fallos = 0;
    while (s.viva && sesion === s) {
      const inicio = Date.now();
      let lectura = null;
      try {
        lectura = await consultar(s);
      } catch {
        lectura = null;
      }
      if (!s.viva || sesion !== s) return;
      if (!s.puerto.readable || !s.puerto.writable) {
        await cerrarSesion('desconectada');
        return;
      }
      if (lectura) {
        fallos = 0;
        ponerLectura(lectura);
      } else {
        fallos += 1;
        if (fallos >= FALLOS_SIN_RESPUESTA) ponerEstado('sin-respuesta');
      }
      await dormir(Math.max(Math.min(40, intervaloMs), intervaloMs - (Date.now() - inicio)));
    }
  }

  /** Conecta con la báscula guardada en esta computadora, sin preguntar (al abrir la caja). */
  async function iniciar() {
    if (!serial) return bascula;
    if (!iniciada) {
      iniciada = true;
      serial.addEventListener?.('connect', () => {
        if (!sesion && !eligiendo && leerConfig(almacen)) conectarGuardada();
      });
      serial.addEventListener?.('disconnect', (e) => {
        const puerto = e?.port ?? e?.target;
        if (sesion && (!puerto || puerto === sesion.puerto)) cerrarSesion('desconectada');
      });
    }
    if (!sesion && leerConfig(almacen)) await conectarGuardada();
    return bascula;
  }

  function conectarGuardada() {
    if (conectando) return conectando;
    conectando = (async () => {
      const config = leerConfig(almacen);
      if (!config) {
        ponerEstado('apagada');
        return;
      }
      let puertos = [];
      try {
        puertos = await serial.getPorts();
      } catch {
        puertos = [];
      }
      const puerto = puertos.find((p) => mismoPuerto(p, config)) ?? (puertos.length === 1 ? puertos[0] : null);
      if (!puerto) {
        ponerEstado('desconectada');
        return;
      }
      ponerEstado('conectando');
      try {
        const encontrado = await probar(puerto, [config.protocolo, ...ORDEN_DETECCION.filter((p) => p !== config.protocolo)]);
        if (!encontrado) {
          // Abierto pero sin respuesta: se queda preguntando con el protocolo guardado (quizá está apagada).
          const s = await abrir(puerto, config.protocolo);
          sesion = s;
          ponerEstado('sin-respuesta');
          sondear(s);
          return;
        }
        if (encontrado.s.protocolo !== config.protocolo) guardarConfig(almacen, { ...config, protocolo: encontrado.s.protocolo });
        empezar(encontrado.s, encontrado.lectura);
      } catch (error) {
        ponerEstado(error?.code === 'bascula/ocupada' ? 'ocupada' : 'desconectada');
      }
    })().finally(() => {
      conectando = null;
    });
    return conectando;
  }

  /**
   * Elegir la báscula (con un clic de la cajera: Chrome muestra la lista de
   * puertos). Prueba NCI y luego CAS; si contesta, queda guardada.
   * @returns {Promise<'lista'|'cancelado'|'sin-respuesta'>}
   */
  async function elegir() {
    if (!serial) throw Object.assign(new Error(t('Este navegador no puede usar la báscula: usa Google Chrome o Microsoft Edge.')), { code: 'bascula/sin-soporte' });
    let puerto;
    try {
      puerto = await serial.requestPort();
    } catch {
      return 'cancelado';
    }
    eligiendo = true;
    let encontrado;
    try {
      await conectando; // si estaba conectando con la guardada, que termine antes de cerrar
      await cerrarSesion('conectando');
      encontrado = await probar(puerto, ORDEN_DETECCION);
    } catch (error) {
      ponerEstado(error?.code === 'bascula/ocupada' ? 'ocupada' : 'desconectada');
      throw error;
    } finally {
      eligiendo = false;
    }
    if (!encontrado) {
      // Ese puerto no contestó: si había una báscula guardada, se vuelve a ella.
      if (leerConfig(almacen)) conectarGuardada();
      else ponerEstado('apagada');
      return 'sin-respuesta';
    }
    const info = infoDe(puerto);
    guardarConfig(almacen, { protocolo: encontrado.s.protocolo, usbVendorId: info.usbVendorId ?? null, usbProductId: info.usbProductId ?? null });
    empezar(encontrado.s, encontrado.lectura);
    return 'lista';
  }

  /** Esta computadora ya no usa báscula. */
  async function olvidar() {
    const puerto = sesion?.puerto ?? null;
    guardarConfig(almacen, null);
    await cerrarSesion('apagada');
    try {
      await puerto?.forget?.();
    } catch {
      // el navegador no lo permite: queda el permiso, sin uso
    }
  }

  return bascula;
}
