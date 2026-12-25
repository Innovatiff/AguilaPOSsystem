/**
 * Cronómetro de la caja: mide, en esta computadora, lo que tarda cada cobro en
 * llegar a la impresora y cada código en verse en pantalla. Se ve en
 * Más (F9) → Cronómetro.
 *
 * Solo mide. No cambia nada de la venta, no escribe en el servidor y lo que
 * guarda (tiempos, nunca productos, importes ni personas) se queda en este
 * equipo, en localStorage.
 *
 * La caja lo carga aparte (import() en js/caja.js): si este archivo no llega
 * —una actualización a medias, un arranque sin red— la caja abre y vende
 * igual, sin cronómetro. Por lo mismo, nada de lo que la caja llama aquí lanza
 * errores, y lo que mide en caliente (cada tecla, cada cobro) son unas restas:
 * guardar en el equipo se deja para después.
 *
 * Qué mide:
 * - Cobro: desde que el pago queda completo hasta que el recibo se mandó a
 *   imprimir, en tres tramos: guardar la venta en este equipo, armar el recibo
 *   y la llamada de impresión (la caja queda en espera mientras el navegador
 *   lo entrega). Lo que sigue (Windows, la impresora, el cajón) no se ve desde
 *   la caja: para eso está la prueba del cajón, que la cronometra una persona.
 * - Código: del Enter (del escáner o del teclado) a que el artículo está
 *   pintado en pantalla, solo cuando entra sin esperar a nadie (ni peso, ni
 *   precio, ni ventana); y, si lo escribió el escáner, lo que tardó en
 *   escribirlo.
 */

export const CLAVE = 'aguila.pos.cronometro';
export const MAX_COBROS = 300;
export const MAX_CODIGOS = 800;
export const MAX_CAJON = 30;
/** Entre tecla y tecla del escáner pasa menos que esto; una persona tarda más. */
export const PAUSA_RAFAGA_MS = 100;
/** Caracteres seguidos, antes del Enter, para contar que lo escribió el escáner (un EAN-8 tiene 8). */
export const MINIMO_ESCANER = 8;
/** Una medida más larga que esto no es una medida: alguien se fue, la ventana estaba escondida. */
export const TOPE_MS = 60000;
const ESPERA_GUARDAR_MS = 3000;
const MARCAS_COBRO = ['disco', 'recibo', 'impreso'];

// ===================================================================== cuentas (sin navegador: se prueban solas)

export function registroVacio() {
  return { v: 1, cobros: [], codigos: [], cajon: [] };
}

const esMedida = (n) => Number.isFinite(n) && n >= 0 && n <= TOPE_MS;
/** Segundos de calendario creíbles (hasta el año 2100): con otra cosa no se puede escribir una fecha. */
const MAX_SEGUNDO = 4102444800;
/** Una fila guardada: primero el momento (segundos de calendario), luego tiempos o cuentas; `opcional` puede valer -1 («no hay»). */
const filaValida = (fila, largo, opcional = -1) => Array.isArray(fila) && fila.length === largo
  && fila.every((n, i) => (i === opcional && n === -1) || (Number.isFinite(n) && n >= 0 && n <= (i === 0 ? MAX_SEGUNDO : TOPE_MS)));

/** Lo guardado en el equipo, o un registro vacío si no hay nada o no se entiende. */
export function leerRegistro(texto) {
  const vacio = registroVacio();
  if (typeof texto !== 'string' || texto === '') return vacio;
  let dato;
  try {
    dato = JSON.parse(texto);
  } catch {
    return vacio;
  }
  if (!dato || typeof dato !== 'object' || dato.v !== 1) return vacio;
  const lista = (valor, largo, maximo, opcional) => (Array.isArray(valor) ? valor.filter((f) => filaValida(f, largo, opcional)).slice(-maximo) : []);
  return {
    v: 1,
    cobros: lista(dato.cobros, 5, MAX_COBROS),
    codigos: lista(dato.codigos, 3, MAX_CODIGOS, 2),
    cajon: lista(dato.cajon, 3, MAX_CAJON),
  };
}

/** Agrega una fila y deja solo las últimas `maximo`. */
export function agregar(lista, fila, maximo) {
  lista.push(fila);
  if (lista.length > maximo) lista.splice(0, lista.length - maximo);
  return lista;
}

/**
 * Tramos de un cobro a partir de sus marcas (milisegundos del reloj de la página).
 * @returns {{ guardar: number, recibo: number, imprimir: number, total: number } | null}
 */
export function tramosDeCobro(marcas) {
  if (!marcas) return null;
  const { inicio, disco, recibo, impreso } = marcas;
  if (![inicio, disco, recibo, impreso].every(Number.isFinite)) return null;
  if (!(inicio <= disco && disco <= recibo && recibo <= impreso)) return null;
  const tramos = {
    guardar: Math.round(disco - inicio),
    recibo: Math.round(recibo - disco),
    imprimir: Math.round(impreso - recibo),
  };
  tramos.total = tramos.guardar + tramos.recibo + tramos.imprimir;
  return esMedida(tramos.total) ? tramos : null;
}

/** El valor que deja por debajo a `p` (0–1) de la lista ya ordenada. */
export function percentil(ordenados, p) {
  if (ordenados.length === 0) return null;
  const indice = Math.min(ordenados.length - 1, Math.max(0, Math.ceil(p * ordenados.length) - 1));
  return ordenados[indice];
}

/**
 * Resumen de una serie de tiempos: cuántas veces, lo normal (la mitad tarda
 * eso o menos), lo lento (una de cada diez tarda más) y la peor.
 */
export function resumir(valores) {
  const ordenados = valores.filter(esMedida).sort((a, b) => a - b);
  if (ordenados.length === 0) return null;
  return {
    veces: ordenados.length,
    normal: percentil(ordenados, 0.5),
    lento: percentil(ordenados, 0.9),
    peor: ordenados[ordenados.length - 1],
  };
}

const extremos = (filas) => (filas.length ? { desde: filas[0][0] * 1000, hasta: filas[filas.length - 1][0] * 1000 } : { desde: null, hasta: null });

/** Todo lo que muestra la pantalla del cronómetro, a partir de lo guardado. */
export function resumen(registro) {
  const { cobros, codigos, cajon } = registro;
  const escritos = codigos.filter((f) => f[2] !== -1);
  return {
    cobros: {
      veces: cobros.length,
      ...extremos(cobros),
      guardar: resumir(cobros.map((f) => f[2])),
      recibo: resumir(cobros.map((f) => f[3])),
      imprimir: resumir(cobros.map((f) => f[4])),
      total: resumir(cobros.map((f) => f[2] + f[3] + f[4])),
      lineas: cobros.length ? Math.round(cobros.reduce((suma, f) => suma + f[1], 0) / cobros.length) : null,
    },
    codigos: {
      veces: codigos.length,
      ...extremos(codigos),
      pantalla: resumir(codigos.map((f) => f[1])),
      escaner: resumir(escritos.map((f) => f[2])),
    },
    cajon: {
      veces: cajon.length,
      ...extremos(cajon),
      total: resumir(cajon.map((f) => f[1])),
      imprimir: resumir(cajon.map((f) => f[2])),
    },
  };
}

/** «0.03 s», «1.84 s», «12.4 s»: siempre en segundos, que es como se cuenta la espera. */
export function textoTiempo(ms) {
  if (!Number.isFinite(ms)) return '—';
  const segundos = Math.max(0, ms) / 1000;
  return `${segundos >= 10 ? segundos.toFixed(1) : segundos.toFixed(2)} s`;
}

// ===================================================================== el cronómetro

/**
 * @param {object} entorno lo que en la caja da el navegador (en las pruebas, uno de mentira)
 * @param {() => number} entorno.reloj milisegundos, como performance.now()
 * @param {() => number} entorno.fecha milisegundos de calendario, como Date.now()
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} entorno.almacen
 * @param {(fn: Function) => void} entorno.alPintar llama a fn cuando el siguiente cuadro ya se pintó
 * @param {(fn: Function, ms: number) => any} entorno.despues como setTimeout
 * @param {() => boolean} entorno.visible ¿la ventana se está pintando?
 */
export function crearCronometro({ reloj, fecha, almacen, alPintar, despues, visible = () => true }) {
  let registro = null;
  let guardadoPendiente = false;
  let rafaga = { inicio: 0, ultima: -Infinity, teclas: 0 };
  let pendiente = null; // el Enter que se acaba de teclear, hasta que termine esa vuelta
  let cobro = null; // el cobro que se está midiendo
  let prueba = null; // la prueba del cajón en curso

  function datos() {
    if (registro === null) {
      let texto = null;
      try {
        texto = almacen?.getItem(CLAVE) ?? null;
      } catch {
        texto = null;
      }
      registro = leerRegistro(texto);
    }
    return registro;
  }

  function guardar() {
    guardadoPendiente = false;
    if (registro === null) return;
    try {
      almacen?.setItem(CLAVE, JSON.stringify(registro));
    } catch {
      // Sin sitio o sin permiso: las medidas siguen en memoria hasta que la caja se recargue.
    }
  }

  function guardarLuego() {
    if (guardadoPendiente) return;
    guardadoPendiente = true;
    despues(guardar, ESPERA_GUARDAR_MS);
  }

  const segundo = () => Math.floor(fecha() / 1000);

  /**
   * El momento de un evento del teclado: el del sistema si es creíble (así cuenta lo que la tecla
   * esperó en la cola con la caja ocupada, aunque fueran muchos segundos); si no, el de ahora.
   */
  function momento(evento) {
    const ahora = reloj();
    const suyo = evento?.timeStamp;
    return Number.isFinite(suyo) && suyo > 0 && suyo <= ahora + 1 && ahora - suyo <= TOPE_MS ? suyo : ahora;
  }

  const seguro = (fn) => (...datosDeLlamada) => {
    try {
      return fn(...datosDeLlamada);
    } catch {
      return undefined; // el cronómetro nunca detiene la caja
    }
  };

  return {
    /** Cada tecla que llega a la entrada de la caja (la pantalla de venta, sin ventanas abiertas). */
    tecla: seguro((evento) => {
      const t = momento(evento);
      const tecla = evento?.key;
      if (tecla === 'Enter') {
        const tecleo = Math.round(t - rafaga.inicio);
        const deEscaner = rafaga.teclas >= MINIMO_ESCANER && t - rafaga.ultima <= PAUSA_RAFAGA_MS && tecleo >= 0;
        const mio = { enter: t, escaner: deEscaner ? tecleo : -1 };
        pendiente = mio;
        rafaga = { inicio: 0, ultima: -Infinity, teclas: 0 };
        // Solo cuenta lo que entra en esta misma vuelta: si la caja tiene que esperar a alguien
        // (un peso, un precio, una ventana), ya no es el tiempo de la caja.
        despues(() => {
          if (pendiente === mio) pendiente = null;
        }, 0);
        return;
      }
      if (typeof tecla !== 'string' || tecla.length !== 1) {
        rafaga = { inicio: 0, ultima: -Infinity, teclas: 0 };
        return;
      }
      if (t - rafaga.ultima > PAUSA_RAFAGA_MS) rafaga = { inicio: t, ultima: t, teclas: 1 };
      else {
        rafaga.ultima = t;
        rafaga.teclas += 1;
      }
    }),

    /** El ticket cambió y ya se pintó: si viene del Enter de esta vuelta, se mide hasta el cuadro siguiente. */
    ticketPintado: seguro(() => {
      const mio = pendiente;
      pendiente = null;
      if (!mio || !visible()) return;
      alPintar(seguro(() => {
        const pantalla = Math.round(reloj() - mio.enter);
        if (!esMedida(pantalla)) return;
        agregar(datos().codigos, [segundo(), pantalla, mio.escaner], MAX_CODIGOS);
        guardarLuego();
      }));
    }),

    /** El pago quedó completo: aquí empieza el cobro. */
    cobroConfirmado: seguro(() => {
      cobro = { inicio: reloj() };
    }),

    /** 'disco' (la venta ya está guardada en el equipo), 'recibo' (armado) o 'impreso' (la llamada de impresión volvió). */
    cobroMarca: seguro((nombre) => {
      if (!cobro || !MARCAS_COBRO.includes(nombre) || cobro[nombre] !== undefined) return;
      cobro[nombre] = reloj();
    }),

    /** El cobro terminó: se anota si tiene todas sus marcas. */
    cobroTermina: seguro((lineas) => {
      const mio = cobro;
      cobro = null;
      const tramos = tramosDeCobro(mio);
      if (!tramos) return;
      const cuantas = Number.isFinite(lineas) && lineas >= 0 ? Math.round(lineas) : 0;
      agregar(datos().cobros, [segundo(), cuantas, tramos.guardar, tramos.recibo, tramos.imprimir], MAX_COBROS);
      guardarLuego();
    }),

    /** Prueba del cajón: justo antes de mandar a imprimir. */
    pruebaEmpieza: seguro(() => {
      prueba = { inicio: reloj(), impreso: null };
    }),

    /** Prueba del cajón: la llamada de impresión volvió. */
    pruebaImpresa: seguro(() => {
      if (prueba && prueba.impreso === null) prueba.impreso = reloj();
    }),

    /**
     * Prueba del cajón: la persona avisó que el cajón se abrió (con el evento de su tecla o su toque).
     * @returns {{ total: number, imprimir: number } | null}
     */
    pruebaTermina: seguro((evento) => {
      const mia = prueba;
      prueba = null;
      if (!mia || mia.impreso === null) return null;
      // Si avisó mientras el navegador todavía imprimía, su tecla trae la hora de antes: vale esa.
      const aviso = momento(evento);
      const total = Math.round((aviso >= mia.inicio ? aviso : reloj()) - mia.inicio);
      // …y entonces «mandar el recibo» no puede contar más que el total: el cajón se abrió antes de que volviera la llamada.
      const imprimir = Math.min(total, Math.round(mia.impreso - mia.inicio));
      if (!esMedida(total) || !esMedida(imprimir)) return null;
      agregar(datos().cajon, [segundo(), total, imprimir], MAX_CAJON);
      guardarLuego();
      return { total, imprimir };
    }),

    pruebaCancelada: seguro(() => {
      prueba = null;
    }),

    /** Lo medido hasta ahora, resumido para la pantalla. */
    resumen: seguro(() => resumen(datos())),

    /** Borra las medidas de este equipo y empieza de nuevo. */
    borrar: seguro(() => {
      registro = registroVacio();
      cobro = null;
      pendiente = null;
      prueba = null;
      try {
        almacen?.removeItem(CLAVE);
      } catch {
        // nada: ya están borradas en memoria
      }
    }),

    /** Deja en el equipo lo que falte por guardar (al cerrar o esconder la ventana). */
    guardarYa: seguro(() => {
      if (guardadoPendiente) guardar();
    }),
  };
}

// ===================================================================== el de esta caja

let propio = null;

function elPropio() {
  if (propio) return propio;
  let almacen = null;
  try {
    almacen = globalThis.localStorage ?? null;
  } catch {
    almacen = null;
  }
  propio = crearCronometro({
    reloj: () => performance.now(),
    fecha: () => Date.now(),
    almacen,
    // Después del cuadro: el aviso de pintar llega antes de pintarlo; lo que se encola ahí, ya pintado.
    alPintar: (fn) => requestAnimationFrame(() => setTimeout(fn, 0)),
    despues: (fn, ms) => setTimeout(fn, ms),
    visible: () => document.visibilityState === 'visible',
  });
  try {
    globalThis.addEventListener?.('pagehide', () => propio.guardarYa());
    globalThis.document?.addEventListener?.('visibilitychange', () => {
      if (document.visibilityState === 'hidden') propio.guardarYa();
    });
  } catch {
    // sin esos avisos, se guarda con el retraso de siempre
  }
  return propio;
}

const delegar = (nombre) => (...datosDeLlamada) => {
  try {
    return elPropio()[nombre](...datosDeLlamada);
  } catch {
    return undefined;
  }
};

export const tecla = delegar('tecla');
export const ticketPintado = delegar('ticketPintado');
export const cobroConfirmado = delegar('cobroConfirmado');
export const cobroMarca = delegar('cobroMarca');
export const cobroTermina = delegar('cobroTermina');
export const pruebaEmpieza = delegar('pruebaEmpieza');
export const pruebaImpresa = delegar('pruebaImpresa');
export const pruebaTermina = delegar('pruebaTermina');
export const pruebaCancelada = delegar('pruebaCancelada');
export const resumenActual = delegar('resumen');
export const borrar = delegar('borrar');
export const guardarYa = delegar('guardarYa');
