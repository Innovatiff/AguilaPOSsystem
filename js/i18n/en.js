/**
 * Diccionario inglés completo (js/idioma.js lo carga solo cuando el idioma
 * es inglés). Cada área tiene su archivo; una misma clave en dos archivos
 * debe traducirse igual (lo comprueba pruebas/unitarias/idioma.test.mjs).
 */
import { COMUN } from './en-comun.js';
import { CAJA } from './en-caja.js';
import { BACKOFFICE } from './en-backoffice.js';
import { CATALOGO } from './en-catalogo.js';
import { ADMIN } from './en-admin.js';

/*
 * El diccionario de la app de teléfono llegó después que los demás, y la copia para trabajar sin
 * internet se pone al día archivo por archivo: una caja en inglés puede quedarse con este archivo
 * nuevo y sin en-telefono.js. Por eso no se importa como los otros: si falta, las demás apps
 * abren igual, con todo lo suyo (y el teléfono, mientras tanto, sale en español).
 */
const { TELEFONO } = await import('./en-telefono.js').catch(() => ({ TELEFONO: Object.freeze({}) }));

export const AREAS = Object.freeze({ COMUN, CAJA, BACKOFFICE, CATALOGO, ADMIN, TELEFONO });
export const EN = Object.freeze({ ...COMUN, ...CAJA, ...BACKOFFICE, ...CATALOGO, ...ADMIN, ...TELEFONO });
