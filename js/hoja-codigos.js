/**
 * Hoja de códigos de la caja: una hoja carta con el código de barras de los
 * productos que no traen el suyo (frutas, verduras, pan), para escanearlo en
 * la caja. Aquí: qué código lleva cada producto, los tamaños de la hoja, el
 * reparto en páginas y la lista guardada. Módulo puro: sin DOM ni Firestore.
 */
import { normalizarUPC } from './upca.js';

/** El mismo formato de PLU que acepta el esquema y que la caja busca por PLU. */
const REGEX_PLU = /^[0-9]{4,5}$/;

/**
 * Código que lleva un producto en la hoja: exactamente lo que la caja busca al
 * escanearlo. El PLU si tiene (la caja busca por PLU lo de 4 o 5 dígitos; es
 * corto, así que sus barras salen anchas y se leen a la primera); si no, el UPC
 * o EAN del empaque (la caja lo busca por código). null si no tiene ninguno.
 * @returns {{ tipo: 'plu' | 'upc', codigo: string } | null}
 */
export function codigoParaHoja(producto) {
  const plu = producto?.plu;
  if (typeof plu === 'string' && REGEX_PLU.test(plu)) return { tipo: 'plu', codigo: plu };
  const upc = producto?.upc;
  if (typeof upc === 'string' && upc !== '') {
    try {
      return { tipo: 'upc', codigo: normalizarUPC(upc) };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Tamaños de la hoja carta (márgenes de 10 mm: quedan 195 × 258 mm, con una
 * línea de título arriba). Medidas del código en milímetros: módulo (ancho de
 * la barra más delgada) del Code 128 de los PLU y del UPC/EAN, alto de las
 * barras y tamaño de los dígitos del UPC. Más anchas que en las etiquetas de
 * anaquel: en la hoja sobra lugar y así se leen a la primera.
 */
export const TAMANOS = Object.freeze({
  grande: Object.freeze({ columnas: 2, filas: 6, moduloPLU: 0.6, moduloUPC: 0.5, altoBarras: 14, digitosUPC: 3.6 }),
  normal: Object.freeze({ columnas: 3, filas: 8, moduloPLU: 0.5, moduloUPC: 0.4, altoBarras: 10, digitosUPC: 3 }),
  chica: Object.freeze({ columnas: 4, filas: 10, moduloPLU: 0.4, moduloUPC: 0.33, altoBarras: 7.5, digitosUPC: 2.6 }),
});

export const TAMANO_PREDETERMINADO = 'normal';

const tamanoValido = (tamano) => (Object.hasOwn(TAMANOS, tamano) ? tamano : TAMANO_PREDETERMINADO);

/** Códigos por hoja con ese tamaño. */
export function porPagina(tamano) {
  const { columnas, filas } = TAMANOS[tamanoValido(tamano)];
  return columnas * filas;
}

/** Reparte la lista en hojas del tamaño dado, en orden. */
export function paginar(lista, tamano) {
  const n = porPagina(tamano);
  const paginas = [];
  for (let i = 0; i < lista.length; i += n) paginas.push(lista.slice(i, i + n));
  return paginas;
}

/** Orden alfabético por nombre (y marca), como lo lee la cajera. */
export function ordenarPorNombre(a, b) {
  return String(a?.nombre ?? '').localeCompare(String(b?.nombre ?? ''), 'es', { sensitivity: 'base' })
    || String(a?.marca ?? '').localeCompare(String(b?.marca ?? ''), 'es', { sensitivity: 'base' });
}

/**
 * Otros productos activos con el mismo código que `producto` lleva en la hoja y
 * alguna tienda en común (o sin tienda): al escanearlo, la caja podría tomar
 * uno de esos en vez de este.
 */
export function mismoCodigo(producto, productos) {
  const propio = codigoParaHoja(producto);
  if (!propio) return [];
  const tiendas = Array.isArray(producto.tiendas) ? producto.tiendas : [];
  return [...productos].filter((otro) => {
    if (!otro || otro.id === producto.id || otro.activo !== true) return false;
    const igual = propio.tipo === 'plu' ? otro.plu === propio.codigo : otro.upc === propio.codigo;
    if (!igual) return false;
    const otras = Array.isArray(otro.tiendas) ? otro.tiendas : [];
    return tiendas.length === 0 || otras.length === 0 || otras.some((id) => tiendas.includes(id));
  });
}

/** Clave de localStorage: la hoja se guarda en cada equipo, no en Firestore. */
export const CLAVE_GUARDADO = 'aguila.hojaCodigos';
export const MAXIMO_PRODUCTOS = 400;
export const LARGO_TITULO = 60;

/** Lista guardada, limpia: ids sin repetir, un tamaño que exista y un título corto. */
export function normalizarGuardado(guardado) {
  const datos = guardado && typeof guardado === 'object' ? guardado : {};
  const ids = [];
  for (const id of Array.isArray(datos.ids) ? datos.ids : []) {
    if (typeof id === 'string' && id !== '' && !ids.includes(id)) ids.push(id);
    if (ids.length >= MAXIMO_PRODUCTOS) break;
  }
  const titulo = typeof datos.titulo === 'string' ? datos.titulo.slice(0, LARGO_TITULO) : '';
  return { ids, tamano: tamanoValido(datos.tamano), titulo };
}
