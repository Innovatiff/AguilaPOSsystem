/**
 * Zona horaria de la tienda y de esta computadora. La caja y el back office
 * usan el reloj y la zona horaria de la computadora para la fecha de los
 * tickets, los recibos, los cortes y el día de los reportes: si la
 * computadora tiene otra zona (Windows suele traer la del Pacífico de
 * fábrica), todo sale con otra hora. Aquí solo se detecta, para avisar.
 * También el aviso de un reloj mal puesto (la diferencia con el servidor la
 * mide js/pos-datos.js). Módulo puro.
 */
import { t } from './idioma.js';

/** La tienda está en Ontario (hora del Este, con horario de verano). */
export const ZONA_TIENDA = 'America/Toronto';

const formatos = new Map();
function formato(zona) {
  if (!formatos.has(zona)) {
    formatos.set(zona, new Intl.DateTimeFormat('en-CA', {
      timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatos.get(zona);
}

/** Minutos que una zona va respecto a UTC en ese momento: Toronto en invierno, −300; en verano, −240. */
export function desfaseZona(zona, fecha = new Date()) {
  const p = Object.fromEntries(formato(zona).formatToParts(fecha).map((x) => [x.type, x.value]));
  const comoUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return Math.round((comoUtc - Math.floor(fecha.getTime() / 1000) * 1000) / 60000);
}

/** Lo mismo para esta computadora. */
export const desfaseEquipo = (fecha = new Date()) => -fecha.getTimezoneOffset();

/** Nombre de la zona de esta computadora ("America/Los_Angeles"), o null si el navegador no lo dice. */
export function zonaEquipo() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

const SEIS_MESES_MS = 182 * 24 * 60 * 60 * 1000;

/**
 * ¿Esta computadora tiene otra zona horaria que la tienda? Compara ahora y
 * dentro de seis meses, para notar también una zona sin el horario de verano
 * de Ontario. null si coinciden.
 * @returns {{ zona: string|null, horas: number }|null} `horas`: cuánto va hoy la
 *   computadora respecto a la tienda (−3 = tres horas atrás; 0 = hoy igual, pero
 *   no cambia con el horario de verano).
 */
export function zonaDistinta({ fecha = new Date(), zonaTienda = ZONA_TIENDA, desfaseLocal = desfaseEquipo, zona = zonaEquipo() } = {}) {
  const despues = new Date(fecha.getTime() + SEIS_MESES_MS);
  const hoy = desfaseLocal(fecha) - desfaseZona(zonaTienda, fecha);
  const luego = desfaseLocal(despues) - desfaseZona(zonaTienda, despues);
  if (hoy === 0 && luego === 0) return null;
  return { zona, horas: hoy / 60 };
}

/**
 * Aviso para la persona que usa la computadora, en el idioma elegido; null si
 * la zona es la de la tienda. Se muestra en la caja (bajo el reloj del acceso)
 * y en el back office.
 */
export function avisoZona(distinta = zonaDistinta()) {
  if (!distinta) return null;
  const zona = distinta.zona ?? t('desconocida');
  const horas = String(Math.round(Math.abs(distinta.horas) * 10) / 10);
  const cual = distinta.horas < 0
    ? t('La hora de esta computadora no es la de Ontario ({zona}): va {horas} h atrás.', { zona, horas })
    : distinta.horas > 0
      ? t('La hora de esta computadora no es la de Ontario ({zona}): va {horas} h adelante.', { zona, horas })
      : t('La zona horaria de esta computadora ({zona}) no sigue el horario de verano de Ontario.', { zona });
  return `${cual} ${t('Los recibos, los cortes y los reportes salen con esa hora. Cambia solo la zona horaria de la computadora a la hora del Este (Toronto), sin mover la hora a mano, y vuelve a abrir Chrome.')}`;
}

/**
 * Reloj de la computadora contra el del servidor. Las reglas rechazan ventas,
 * movimientos y cierres con la hora más de 5 min adelantada (y ventas de antes
 * de abrir el turno), así que con el reloj mal la caja no cobra: se pierde la
 * venta. Pasa si alguien «arregla» la hora a mano en vez de la zona horaria.
 * Con esta diferencia o más se avisa y se detiene el cobro.
 */
export const TOLERANCIA_RELOJ_MS = 3 * 60 * 1000;

/** `desfaseMs`: computadora − servidor (positivo = adelantado); null o NaN = no se sabe. */
export const relojMal = (desfaseMs) => Number.isFinite(desfaseMs) && Math.abs(desfaseMs) >= TOLERANCIA_RELOJ_MS;

const formatoHora = new Map();
function horaEnZona(ms, zona) {
  if (!formatoHora.has(zona)) formatoHora.set(zona, new Intl.DateTimeFormat('en-CA', { timeZone: zona, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return formatoHora.get(zona).format(ms);
}

/**
 * Aviso cuando la hora (no la zona) de la computadora está mal; null si está
 * bien o no se sabe. `ahora`: la hora de la computadora.
 */
export function avisoReloj(desfaseMs, { ahora = Date.now(), zonaTienda = ZONA_TIENDA } = {}) {
  if (!relojMal(desfaseMs)) return null;
  const minutos = Math.round(Math.abs(desfaseMs) / 60000);
  const cuanto = minutos >= 90 ? t('{n} h', { n: Math.round(minutos / 6) / 10 }) : t('{n} min', { n: minutos });
  const valores = { cuanto, hora: horaEnZona(ahora - desfaseMs, zonaTienda) };
  const cual = desfaseMs > 0
    ? t('El reloj de esta computadora va {cuanto} adelantado: en Ontario son las {hora}.', valores)
    : t('El reloj de esta computadora va {cuanto} atrasado: en Ontario son las {hora}.', valores);
  return `${cual} ${t('Con el reloj así el servidor rechaza las ventas, por eso la caja no cobra. En Windows: Configuración → Hora e idioma → Fecha y hora → activa «Establecer la hora automáticamente» y elige la zona (UTC-05:00) Hora del Este. Luego vuelve a abrir Chrome.')}`;
}
