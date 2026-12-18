/**
 * Una red que se puede cortar de verdad, para las pruebas sin internet.
 *
 * Sirve la copia del sitio (SITIO_E2E) en su propio puerto, con las mismas
 * cabeceras de caché que netlify.toml, y pone un túnel delante del sitio y de
 * los emuladores de Firestore y Auth. El js/config.js que sirve apunta a los
 * túneles, así que TODO lo que pide el navegador pasa por aquí y se puede:
 *
 *   - 'bien'      dejar pasar;
 *   - 'rechazar'  cerrar los puertos (como sin wifi: la conexión falla al momento);
 *   - 'colgar'    aceptar la conexión y no contestar nunca (como con wifi pero
 *                 sin internet: el módem sigue ahí y las peticiones se quedan esperando).
 *
 * `ctx.route()` de Playwright no sirve para esto: no ve lo que pide el service worker.
 */
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

/** Cache-Control de cada ruta, igual que netlify.toml. */
function cacheDe(ruta) {
  if (/^\/(fonts|vendor)\//.test(ruta)) return 'public, max-age=31536000, immutable';
  if (ruta.endsWith('/') || ruta.endsWith('.html') || ruta.endsWith('.webmanifest') || ruta === '/sw.js' || ruta === '/js/config.js') return 'no-cache';
  return 'public, max-age=0, must-revalidate';
}

/** Servidor estático de la copia del sitio; `config` sustituye a js/config.js. */
function servidorSitio(raiz, config) {
  return http.createServer((peticion, respuesta) => {
    let ruta;
    try {
      ruta = decodeURIComponent(new URL(peticion.url, 'http://x').pathname);
    } catch {
      respuesta.writeHead(400).end();
      return;
    }
    const cabeceras = { 'Cache-Control': cacheDe(ruta) };
    let cuerpo;
    if (ruta === '/js/config.js') {
      cuerpo = Buffer.from(config);
    } else {
      const archivo = path.join(raiz, path.normalize(ruta.endsWith('/') ? `${ruta}index.html` : ruta));
      if (!archivo.startsWith(raiz) || !fs.existsSync(archivo) || !fs.statSync(archivo).isFile()) {
        respuesta.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No existe');
        return;
      }
      cuerpo = fs.readFileSync(archivo);
    }
    const tipo = TIPOS[path.extname(ruta.endsWith('/') ? 'index.html' : ruta)] ?? 'application/octet-stream';
    const etag = `"${createHash('sha1').update(cuerpo).digest('hex')}"`;
    if (peticion.headers['if-none-match'] === etag) {
      respuesta.writeHead(304, { ...cabeceras, ETag: etag }).end();
      return;
    }
    respuesta.writeHead(200, { ...cabeceras, ETag: etag, 'Content-Type': tipo, 'Content-Length': cuerpo.length });
    respuesta.end(peticion.method === 'HEAD' ? undefined : cuerpo);
  });
}

/** Túnel TCP puerto → destino que se puede cortar. */
function tunel(puerto, destino) {
  const pares = new Set();
  let modo = 'bien';
  let servidor = null;

  const soltar = (par) => {
    pares.delete(par);
    par.cliente.destroy();
    par.arriba?.destroy();
  };
  const alConectar = (cliente) => {
    const par = { cliente, arriba: null };
    pares.add(par);
    cliente.on('error', () => soltar(par));
    cliente.on('close', () => soltar(par));
    if (modo === 'colgar') {
      cliente.resume(); // acepta y calla
      return;
    }
    const arriba = net.connect(destino, '127.0.0.1');
    par.arriba = arriba;
    arriba.on('error', () => { if (par.arriba === arriba) soltar(par); });
    arriba.on('close', () => { if (par.arriba === arriba) soltar(par); });
    cliente.pipe(arriba);
    arriba.pipe(cliente);
  };
  const escuchar = () => new Promise((listo, fallar) => {
    servidor = net.createServer(alConectar);
    servidor.once('error', fallar);
    servidor.listen(puerto, '127.0.0.1', listo);
  });
  const dejarDeEscuchar = () => new Promise((listo) => {
    if (!servidor) {
      listo();
      return;
    }
    const s = servidor;
    servidor = null;
    s.close(() => listo());
  });

  return {
    abrir: escuchar,
    async poner(nuevo, { cerrarMudas = true } = {}) {
      modo = nuevo;
      if (nuevo === 'rechazar') {
        const cerrado = dejarDeEscuchar();
        for (const par of [...pares]) soltar(par);
        await cerrado;
        return;
      }
      if (nuevo === 'colgar') {
        // Lo que ya estaba conectado se queda mudo: ni llega ni sale nada más.
        for (const par of pares) {
          if (!par.arriba) continue;
          const arriba = par.arriba;
          par.arriba = null;
          par.cliente.unpipe(arriba);
          arriba.unpipe(par.cliente);
          arriba.destroy();
          par.cliente.resume();
        }
      } else if (cerrarMudas) {
        // Vuelve la red: las conexiones mudas se cierran para que el navegador reintente ya.
        for (const par of [...pares]) if (!par.arriba) soltar(par);
      }
      if (!servidor) await escuchar();
    },
    async cerrar() {
      const cerrado = dejarDeEscuchar();
      for (const par of [...pares]) soltar(par);
      await cerrado;
    },
  };
}

/**
 * @param {{ sitio: number, firestore: number, auth: number, interno: number }} puertos
 * @returns {Promise<{ origen: string, modo: () => string, poner: (modo: 'bien'|'rechazar'|'colgar') => Promise<void>, cerrar: () => Promise<void> }>}
 */
async function crearRed({ sitio = 5510, firestore = 18080, auth = 19099, interno = 5519 } = {}) {
  const raiz = process.env.SITIO_E2E;
  if (!raiz || !fs.existsSync(path.join(raiz, 'caja', 'index.html'))) throw new Error('Falta SITIO_E2E (la copia del sitio que arma ejecutar.sh).');
  const config = fs.readFileSync(path.join(raiz, 'js', 'config.js'), 'utf8')
    .replace(/export const emuladores = [^;]*;/, `export const emuladores = { host: '127.0.0.1', auth: ${auth}, firestore: ${firestore} };`);
  if (!config.includes(`firestore: ${firestore}`)) throw new Error('No se pudo apuntar js/config.js a los túneles.');
  const estatico = servidorSitio(fs.realpathSync(raiz), config);
  await new Promise((listo, fallar) => {
    estatico.once('error', fallar);
    estatico.listen(interno, '127.0.0.1', listo);
  });
  const tuneles = [tunel(sitio, interno), tunel(firestore, 8080), tunel(auth, 9099)];
  await Promise.all(tuneles.map((t) => t.abrir()));
  let modo = 'bien';
  return {
    origen: `http://127.0.0.1:${sitio}`,
    modo: () => modo,
    /**
     * `cerrarMudas: false` (solo con 'bien'): las conexiones que se quedaron mudas siguen
     * mudas, como cuando el internet vuelve solo y nadie le avisa al navegador: lo que
     * estaba esperando sigue esperando hasta que el propio navegador se cansa.
     */
    async poner(nuevo, opciones = {}) {
      if (!['bien', 'rechazar', 'colgar'].includes(nuevo)) throw new Error(`modo de red desconocido: ${nuevo}`);
      modo = nuevo;
      await Promise.all(tuneles.map((t) => t.poner(nuevo, opciones)));
    },
    async cerrar() {
      await Promise.all(tuneles.map((t) => t.cerrar()));
      await new Promise((listo) => { estatico.close(() => listo()); estatico.closeAllConnections?.(); });
    },
  };
}

module.exports = { crearRed, cacheDe };
