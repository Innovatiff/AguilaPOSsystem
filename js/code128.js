/**
 * Code 128 para códigos de solo dígitos: el del recibo (subconjunto C, pares
 * de dígitos) y los de la hoja de códigos de la caja (PLU de 4 o 5 dígitos).
 * Con 12 dígitos son 6 símbolos: 101 módulos, ~38 mm a 0.375 mm por módulo,
 * cómodo en un rollo de 80 mm y legible por cualquier escáner de caja.
 * Módulo puro: produce la secuencia de módulos y un SVG.
 */
import { t } from './idioma.js';

/** Anchos (barra, espacio, barra, espacio, barra, espacio) de los valores 0–106. */
const PATRONES = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const INICIO_B = 104;
const INICIO_C = 105;
const CAMBIO_A_B = 100; // «Code B» dentro del subconjunto C
const PARADA = 106;
export const ZONA_SILENCIO_MODULOS = 10;

/** Valor de un carácter en el subconjunto B (ASCII − 32: «0» = 16 … «9» = 25). */
const valorB = (caracter) => caracter.charCodeAt(0) - 32;

/**
 * Valores de símbolo (inicio, datos, verificador, parada) para cualquier cadena
 * de dígitos, con la regla de la norma para el código más corto (ISO/IEC 15417,
 * anexo E): con 2 dígitos, o 4 o más, se empieza en C, de dos en dos, y si
 * sobra uno va al final en B, tras «Code B»; con 1 o 3 dígitos, todo en B.
 * Un PLU de 5 dígitos (94011) queda: inicio C, 94, 01, Code B, «1».
 * Con un número par de dígitos da lo mismo que simbolosCode128C.
 */
export function simbolosCode128(digitos) {
  const texto = String(digitos ?? '');
  if (!/^[0-9]+$/.test(texto)) throw new Error('Code 128 necesita al menos un dígito y solo dígitos.');
  const datos = [];
  let inicio;
  if (texto.length === 2 || texto.length >= 4) {
    inicio = INICIO_C;
    const pares = texto.length - (texto.length % 2);
    for (let i = 0; i < pares; i += 2) datos.push(Number.parseInt(texto.slice(i, i + 2), 10));
    if (pares < texto.length) datos.push(CAMBIO_A_B, valorB(texto[pares]));
  } else {
    inicio = INICIO_B;
    for (const caracter of texto) datos.push(valorB(caracter));
  }
  const suma = datos.reduce((acc, valor, i) => acc + valor * (i + 1), inicio);
  return [inicio, ...datos, suma % 103, PARADA];
}

/** Valores de símbolo para una cadena de dígitos de longitud par (todo en el subconjunto C). */
export function simbolosCode128C(digitos) {
  const texto = String(digitos ?? '');
  if (!/^(?:[0-9]{2})+$/.test(texto)) throw new Error('Code 128 C necesita un número par de dígitos.');
  return simbolosCode128(texto);
}

function modulosDeSimbolos(simbolos) {
  let salida = '';
  for (const valor of simbolos) {
    const anchos = PATRONES[valor];
    for (let i = 0; i < anchos.length; i += 1) salida += (i % 2 === 0 ? '1' : '0').repeat(Number(anchos[i]));
  }
  return salida;
}

/** Secuencia de módulos ("1" barra, "0" espacio), sin zonas de silencio. Longitud par de dígitos. */
export function modulosCode128C(digitos) {
  return modulosDeSimbolos(simbolosCode128C(digitos));
}

/** Secuencia de módulos para cualquier cadena de dígitos (ver simbolosCode128), sin zonas de silencio. */
export function modulosCode128(digitos) {
  return modulosDeSimbolos(simbolosCode128(digitos));
}

/**
 * SVG del código del recibo (sin texto; el recibo pone el folio debajo).
 * @param {string} digitos  longitud par
 * @param {{ moduloMM?: number, altoMM?: number }} [medidas]
 */
export function svgCode128C(digitos, { moduloMM = 0.375, altoMM = 10 } = {}) {
  return svgDeModulos(modulosCode128C(digitos), digitos, { moduloMM, altoMM, clase: 'codigo-recibo' });
}

/**
 * SVG de cualquier cadena de dígitos (sin texto), con su zona de silencio de
 * 10 módulos a cada lado y fondo blanco.
 * @param {string} digitos
 * @param {{ moduloMM?: number, altoMM?: number, clase?: string }} [medidas]
 */
export function svgCode128(digitos, { moduloMM = 0.375, altoMM = 10, clase = 'codigo-128' } = {}) {
  return svgDeModulos(modulosCode128(digitos), digitos, { moduloMM, altoMM, clase, fondo: true });
}

function svgDeModulos(modulos, digitos, { moduloMM, altoMM, clase, fondo = false }) {
  const total = modulos.length + 2 * ZONA_SILENCIO_MODULOS;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('xmlns', ns);
  svg.setAttribute('viewBox', `0 0 ${total} 10`);
  svg.setAttribute('width', `${(total * moduloMM).toFixed(3)}mm`);
  svg.setAttribute('height', `${altoMM}mm`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('class', clase);
  svg.setAttribute('data-digitos', String(digitos));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('Código {digitos}', { digitos }));
  if (fondo) {
    // Blanco real detrás de las barras y en las zonas de silencio.
    const blanco = document.createElementNS(ns, 'rect');
    for (const [clave, valor] of Object.entries({ x: 0, y: 0, width: total, height: 10, fill: '#fff' })) blanco.setAttribute(clave, String(valor));
    svg.append(blanco);
  }
  let x = ZONA_SILENCIO_MODULOS;
  let d = '';
  for (let i = 0; i < modulos.length; ) {
    if (modulos[i] === '1') {
      let ancho = 0;
      while (modulos[i + ancho] === '1') ancho += 1;
      d += `M${x + i} 0h${ancho}v10h-${ancho}z`;
      i += ancho;
    } else {
      i += 1;
    }
  }
  const camino = document.createElementNS(ns, 'path');
  camino.setAttribute('d', d);
  camino.setAttribute('fill', '#000');
  svg.append(camino);
  return svg;
}
