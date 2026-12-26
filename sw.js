/**
 * Service worker de Catálogo Águila.
 *
 * - Guarda la cáscara de las apps, el back office, la caja registradora
 *   (/caja/), el Catálogo del personal (/catalogo/) y la app de teléfono de
 *   la administración (/telefono/): páginas, CSS, JS, SDK y decodificador
 *   vendidos, fuente, iconos.
 *   Sin red, la caja sigue abriendo y vendiendo desde la caché: también al
 *   recargarla o al prender la computadora sin internet.
 * - js/config.js (se genera al desplegar; no está en el repositorio) se guarda
 *   aparte de la cáscara: sin él la app no arranca. Nada que no sea de este
 *   mismo origen se guarda: las llamadas a Firestore y Auth (googleapis.com)
 *   pasan de largo, sin caché.
 * - La caché lleva versión: en cada despliegue Netlify sustituye __VERSION__
 *   por el commit (herramientas/sellar-sw.mjs); al activarse la versión nueva
 *   se borran las anteriores.
 * - Estrategia: red primero para páginas, CSS y JS (los despliegues se ven en
 *   la siguiente carga); caché primero para vendor/ y fonts/ (inmutables).
 *   Sin red, todo se sirve de la caché. Y si la red no contesta (hay wifi pero
 *   no internet: las peticiones se quedan esperando), a los ESPERA_RED_MS se
 *   sirve la copia guardada y, durante SIN_RED_MS, todo lo demás sale de la
 *   caché al momento, sin pedirle nada a la red: la página abre entera con la
 *   misma versión. Pasado ese rato se vuelve a probar la red.
 *
 * Al añadir archivos a la app, añadirlos también a CASCARA.
 */
const VERSION = '__VERSION__';
const CACHE = `catalogo-aguila-${VERSION}`;
const PREFIJO = 'catalogo-aguila-';
/** Se genera al desplegar (no está en el repositorio): se guarda aparte de la cáscara. */
const CONFIG = 'js/config.js';
const INMUTABLES = /\/(vendor|fonts)\//;
/** Lo que se espera a la red antes de servir la copia guardada. */
const ESPERA_RED_MS = 3000;
/** Tras una espera agotada, la copia guardada se sirve al momento durante este tiempo. */
const SIN_RED_MS = 30000;
/** Hasta cuándo se da la red por caída (en memoria: si el navegador reinicia el service worker, vuelve a probarla). */
let sinRedHasta = 0;

const CASCARA = [
  './',
  'index.html',
  'login.html',
  'ventas.html',
  'movimientos.html',
  'transacciones.html',
  'inventario.html',
  'turnos.html',
  'reportes.html',
  'productos.html',
  'captura.html',
  'imprimir.html',
  'codigos.html',
  'empacados.html',
  'cuenta.html',
  'prueba-etiquetas.html',
  'solicitudes.html',
  'gestion/index.html',
  'gestion/empleados.html',
  'gestion/cajas.html',
  'gestion/tiendas.html',
  'gestion/configuracion.html',
  'gestion/datos.html',
  'caja/',
  'caja/index.html',
  'caja/consulta.html',
  'caja/cliente.html',
  'catalogo/',
  'catalogo/index.html',
  'catalogo/entrar.html',
  'catalogo/captura.html',
  'catalogo/inventario.html',
  'catalogo/etiquetas.html',
  'catalogo/codigos.html',
  'catalogo/empacados.html',
  'catalogo/solicitudes.html',
  'telefono/',
  'telefono/index.html',
  'manifest.webmanifest',
  'caja/manifest.webmanifest',
  'caja/consulta.webmanifest',
  'caja/cliente.webmanifest',
  'catalogo/manifest.webmanifest',
  'telefono/manifest.webmanifest',
  'css/base.css',
  'css/caja.css',
  'css/codigos.css',
  'css/cliente.css',
  'css/etiquetas.css',
  'css/recibo.css',
  'css/reporte-impreso.css',
  'css/telefono.css',
  'fonts/Oswald-Variable.woff2',
  'icons/aguila.svg',
  'icons/icono-180.png',
  'icons/icono-192.png',
  'icons/icono-512.png',
  'icons/icono-maskable-512.png',
  'js/auth.js',
  'js/avisos.js',
  'js/bascula.js',
  'js/bo.js',
  'js/boton-idioma.js',
  'js/bo-reportes.js',
  'js/bo-movimientos.js',
  'js/bo-transacciones.js',
  'js/bo-turnos.js',
  'js/caja.js',
  'js/catalogo-solicitudes.js',
  'js/caja-local.js',
  'js/caja-pago.js',
  'js/caja-turno.js',
  'js/caja-ui.js',
  'js/clave-caja.js',
  'js/cliente.js',
  'js/cliente-tableta.js',
  'js/code128.js',
  'js/config-pos.js',
  'js/consulta.js',
  'js/cronometro.js',
  'js/csv.js',
  'js/cuenta.js',
  'js/cuentas.js',
  'js/dom.js',
  'js/escaner.js',
  'js/esquema.js',
  'js/etiquetas.js',
  'js/eventos.js',
  'js/empacados.js',
  'js/empaque.js',
  'js/existencias.js',
  'js/firebase.js',
  'js/gestion-cajas.js',
  'js/gestion-configuracion.js',
  'js/gestion-datos.js',
  'js/gestion-empleados.js',
  'js/gestion-solicitudes.js',
  'js/gestion-tiendas.js',
  'js/grafica.js',
  'js/hoja-codigos.js',
  'js/identidad.js',
  'js/idioma.js',
  'js/idioma-temprano.js',
  'js/i18n/en.js',
  'js/i18n/en-comun.js',
  'js/i18n/en-caja.js',
  'js/i18n/en-backoffice.js',
  'js/i18n/en-catalogo.js',
  'js/i18n/en-admin.js',
  'js/i18n/en-telefono.js',
  'js/inicio.js',
  'js/inventario.js',
  'js/login.js',
  'js/nav.js',
  'js/nip.js',
  'js/paginacion.js',
  'js/pantalla-captura.js',
  'js/pantalla-cliente.js',
  'js/pantalla-codigos.js',
  'js/pantalla-remota.js',
  'js/pantalla-empacados.js',
  'js/pantalla-imprimir.js',
  'js/pantalla-inventario.js',
  'js/pantalla-productos.js',
  'js/personal.js',
  'js/pos-datos.js',
  'js/precios.js',
  'js/productos.js',
  'js/recepciones.js',
  'js/recibo.js',
  'js/reporte-impreso.js',
  'js/solicitudes.js',
  'js/teclado-caja.js',
  'js/tel-app.js',
  'js/tel-calculos.js',
  'js/tel-datos.js',
  'js/tel-hoy.js',
  'js/tel-idioma.js',
  'js/tel-mas.js',
  'js/tel-movimientos.js',
  'js/tel-piezas.js',
  'js/tel-productos.js',
  'js/tel-reportes.js',
  'js/tel-solicitudes.js',
  'js/tel-turnos.js',
  'js/tel-ui.js',
  'js/tel-ventas.js',
  'js/ticket.js',
  'js/traducir-pagina.js',
  'js/turnos.js',
  'js/prueba-etiquetas.js',
  'js/pwa.js',
  'js/upca.js',
  'js/verificador.js',
  'js/zona-horaria.js',
  'vendor/firebase/12.19.0/firebase-app.js',
  'vendor/firebase/12.19.0/firebase-auth.js',
  'vendor/firebase/12.19.0/firebase-firestore.js',
  'vendor/firebase/12.19.0/compartido-7XAY5J2H.js',
  'vendor/zxing/0.2.1/zxing-browser.js',
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches
      .open(CACHE)
      // Sin js/config.js la caja no arranca: se guarda también, pero si falta
      // (desarrollo sin configurar) el service worker se instala igual.
      .then((cache) => cache.addAll(CASCARA).then(() => cache.add(CONFIG).catch(() => {})))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((claves) =>
        Promise.all(claves.filter((clave) => clave.startsWith(PREFIJO) && clave !== CACHE).map((clave) => caches.delete(clave))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (evento) => {
  const { request } = evento;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Firestore, Auth, etc.: directo a la red
  if (INMUTABLES.test(url.pathname)) {
    evento.respondWith(cachePrimero(request));
    return;
  }
  const { respuesta, refresco } = redPrimero(request);
  evento.respondWith(respuesta);
  evento.waitUntil(refresco); // la red sigue por detrás aunque ya se haya servido la copia guardada
});

async function cachePrimero(request) {
  const cache = await caches.open(CACHE);
  const guardada = await cache.match(request);
  if (guardada) return guardada;
  const respuesta = await fetch(request);
  if (respuesta.ok) cache.put(request, respuesta.clone());
  return respuesta;
}

/**
 * Red primero, sin quedarse esperando a una red que no contesta.
 * @returns {{ respuesta: Promise<Response>, refresco: Promise<void> }} lo que
 *   se le contesta a la página, y el trabajo que deja al día la copia guardada
 *   (termina cuando la red contesta o falla; si no se pidió nada, al momento).
 */
function redPrimero(request) {
  let terminar;
  let pedido = false;
  const refresco = new Promise((listo) => { terminar = listo; });
  const respuesta = (async () => {
    const cache = await caches.open(CACHE);
    const guardada = await cache.match(request, { ignoreSearch: true });
    // Sin red (o dada por caída hace un momento): la copia, ya, sin pedir nada.
    if (guardada && (!self.navigator.onLine || Date.now() < sinRedHasta)) return guardada;

    // La copia se saca en cuanto llega la respuesta, antes de que la página empiece a leerla.
    pedido = true;
    const deLaRed = fetch(request).then((r) => ({ r, copia: r.ok ? r.clone() : null }));
    deLaRed
      .then(({ copia }) => (copia ? cache.put(request, copia) : undefined))
      .catch(() => {})
      .then(terminar);
    if (!guardada) {
      // Sin copia solo puede contestar la red; si falla, una página abre la pantalla de su app.
      try {
        return (await deLaRed).r;
      } catch (error) {
        if (request.mode === 'navigate') {
          // Sin red: la caja abre su propia pantalla; el resto, el inicio.
          const enCaja = new URL(request.url).pathname.includes('/caja/');
          const inicio = await cache.match(enCaja ? 'caja/index.html' : 'index.html');
          if (inicio) return inicio;
        }
        throw error;
      }
    }
    let reloj;
    const tarde = new Promise((listo) => { reloj = setTimeout(() => listo(null), ESPERA_RED_MS); });
    // Un error del servidor (5xx: el alojamiento con problemas) vale como red caída: hay copia buena.
    const primera = await Promise.race([deLaRed.then(({ r }) => (r.status >= 500 ? null : r), () => null), tarde]);
    clearTimeout(reloj);
    if (primera) return primera;
    // Falló o no contestó a tiempo: la red se da por caída un rato, para que el
    // resto de la página no espere lo mismo archivo por archivo (y para que no
    // salga mitad de la red y mitad de la copia). Lo que se pidió sigue su
    // curso por detrás: si llega, deja la copia al día para la próxima vez.
    sinRedHasta = Date.now() + SIN_RED_MS;
    return guardada;
  })();
  respuesta.catch(() => {}).then(() => { if (!pedido) terminar(); }); // no se pidió nada: no hay refresco que esperar
  return { respuesta, refresco };
}
