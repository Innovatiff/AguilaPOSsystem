/**
 * Lo que la caja guarda en el propio equipo (localStorage), nunca en la nube:
 *  - a qué caja está asignada esta computadora;
 *  - el ticket en curso y los tickets en espera (sobreviven a un corte de luz
 *    o a recargar la página);
 *  - el consecutivo de tickets del día de esta caja (folio);
 *  - el verificador del NIP de la cajera para desbloquear sin conexión
 *    (hash PBKDF2, nunca el NIP; ver js/verificador.js);
 *  - la clave de caja (secretos/caja) que guarda el administrador al
 *    configurar el equipo: con ella basta el NIP para entrar (js/nip.js);
 *  - lo que cada venta saca de las existencias y todavía no se ha mandado
 *    (se manda cuando el servidor ya tiene la venta; sin internet, espera aquí).
 * Todo va envuelto en try/catch: sin almacenamiento la caja sigue vendiendo.
 */
const PREFIJO = 'aguila.pos.';

export function leer(clave, defecto = null) {
  try {
    const texto = localStorage.getItem(PREFIJO + clave);
    return texto === null ? defecto : JSON.parse(texto);
  } catch {
    return defecto;
  }
}

export function guardar(clave, valor) {
  try {
    localStorage.setItem(PREFIJO + clave, JSON.stringify(valor));
    return true;
  } catch {
    return false;
  }
}

export function borrar(clave) {
  try {
    localStorage.removeItem(PREFIJO + clave);
  } catch {
    // sin almacenamiento
  }
}

function clavesCon(prefijo) {
  const claves = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const clave = localStorage.key(i);
      if (clave?.startsWith(PREFIJO + prefijo)) claves.push(clave.slice(PREFIJO.length));
    }
  } catch {
    // sin almacenamiento
  }
  return claves;
}

// ------------------------------------------------------------- asignación del equipo

/** @returns {{id: string, nombre: string, numero: number, tienda: string, tiendaNombre: string}|null} */
export const leerAsignacion = () => leer('caja');
export const guardarAsignacion = (caja) => guardar('caja', caja);
export const borrarAsignacion = () => borrar('caja');
export const leerClaveCaja = () => leer('claveCaja');
export const guardarClaveCaja = (clave) => guardar('claveCaja', clave);

// ------------------------------------------------------------- folio del día

/** Consecutivo que tendrá el próximo ticket de esta caja hoy (sin consumirlo). */
export function proximoNumero(cajaId, dia) {
  return (Number(leer(`folio.${cajaId}.${dia}`, 0)) || 0) + 1;
}

/** Consume y devuelve el consecutivo del próximo ticket; borra los contadores de días anteriores. */
export function tomarNumero(cajaId, dia) {
  const numero = proximoNumero(cajaId, dia);
  guardar(`folio.${cajaId}.${dia}`, numero);
  for (const clave of clavesCon(`folio.${cajaId}.`)) {
    if (clave !== `folio.${cajaId}.${dia}`) borrar(clave);
  }
  return numero;
}

/**
 * El consecutivo nunca se queda por debajo de lo que ya se vendió hoy en esta caja.
 * Si la computadora se apaga de golpe (un apagón), el navegador puede no haber
 * guardado todavía el último consecutivo: sin esto, al prender se repetirían folios.
 */
export function asegurarNumero(cajaId, dia, minimo) {
  if (!Number.isInteger(minimo) || minimo <= (Number(leer(`folio.${cajaId}.${dia}`, 0)) || 0)) return;
  guardar(`folio.${cajaId}.${dia}`, minimo);
}

// ------------------------------------------------------------- ticket en curso y en espera

export const leerTicket = (cajaId) => leer(`ticket.${cajaId}`);
export const guardarTicket = (cajaId, ticket) => guardar(`ticket.${cajaId}`, ticket);
export const borrarTicket = (cajaId) => borrar(`ticket.${cajaId}`);

export const MAXIMO_EN_ESPERA = 6;
export const leerEspera = (cajaId) => leer(`espera.${cajaId}`, []) ?? [];
export const guardarEspera = (cajaId, lista) => guardar(`espera.${cajaId}`, lista);
export const borrarEspera = (cajaId) => borrar(`espera.${cajaId}`);

// ------------------------------------------------------------- verificador del NIP

export const leerVerificador = (cajaId) => leer(`verificador.${cajaId}`);
export const guardarVerificador = (cajaId, datos) => guardar(`verificador.${cajaId}`, datos);
export const borrarVerificador = (cajaId) => borrar(`verificador.${cajaId}`);

// ------------------------------------------------------------- salidas de existencias por enviar

/** Tope de la lista: si nadie las reclama (una cuenta que ya no entra en este equipo), las más viejas se descartan. */
export const MAXIMO_SALIDAS = 500;
/** @returns {Array<{venta: string, usuario: string, tienda: string, tipo: string, cuando: number, movimientos: Array<{producto: string, linea: number, cantidad: number}>}>} */
export function leerSalidas(cajaId) {
  const lista = leer(`salidas.${cajaId}`, []);
  return Array.isArray(lista) ? lista : [];
}
/** @returns {boolean} false si el equipo no dejó guardar */
export function guardarSalidas(cajaId, lista) {
  if (lista.length === 0) {
    borrar(`salidas.${cajaId}`);
    return true;
  }
  return guardar(`salidas.${cajaId}`, lista.slice(-MAXIMO_SALIDAS));
}
