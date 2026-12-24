/**
 * App de teléfono · su inglés. Suma al diccionario del sitio (js/idioma.js) las traducciones
 * propias de esta app (js/i18n/en-telefono.js).
 *
 * Tiene que evaluarse antes que cualquier pantalla de la app y antes de que
 * js/traducir-pagina.js traduzca lo escrito en telefono/index.html: por eso es el primer
 * módulo de esa página y lo primero que importa js/tel-app.js. No espera nada (sin `await`):
 * cuando el siguiente módulo corre, las traducciones ya están.
 *
 * Se importa el módulo entero y no `{ agregarDiccionario }`: recién publicado, un teléfono puede
 * recibir este archivo nuevo junto con un js/idioma.js de su copia anterior (que no tiene esa
 * función; ver «Offline and the service worker» en README.md). Pedirla por su nombre sería un
 * error de carga y la app no abriría; así abre, y lo propio de la app sale traducido a la
 * siguiente apertura.
 */
import * as idioma from './idioma.js';
import { TELEFONO } from './i18n/en-telefono.js';

idioma.agregarDiccionario?.(TELEFONO);
