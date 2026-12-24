/**
 * Diccionario inglés de las apps del sitio (lo importa js/idioma.js). Cada área tiene su
 * archivo; una misma clave en dos archivos debe traducirse igual (lo comprueba
 * pruebas/unitarias/idioma.test.mjs).
 *
 * El de la app de teléfono (en-telefono.js) NO va aquí: lo suma la propia app al abrir
 * (js/tel-idioma.js). Así la caja y las demás apps no dependen de un archivo que no necesitan
 * (llegó después, y una copia para trabajar sin internet a medio actualizar puede no tenerlo),
 * y este módulo no espera nada al cargarse (ver js/idioma.js: en Safari eso rompe la página).
 */
import { COMUN } from './en-comun.js';
import { CAJA } from './en-caja.js';
import { BACKOFFICE } from './en-backoffice.js';
import { CATALOGO } from './en-catalogo.js';
import { ADMIN } from './en-admin.js';

export const AREAS = Object.freeze({ COMUN, CAJA, BACKOFFICE, CATALOGO, ADMIN });
export const EN = Object.freeze({ ...COMUN, ...CAJA, ...BACKOFFICE, ...CATALOGO, ...ADMIN });
