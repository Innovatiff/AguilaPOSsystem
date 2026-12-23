import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import vm from 'node:vm';

const ORIGEN = 'https://tienda.test';
const CACHE = 'catalogo-aguila-__VERSION__';
const respiro = () => new Promise((listo) => { setImmediate(listo); });
const respuesta = (cuerpo, status = 200) => ({ cuerpo, status, ok: status >= 200 && status < 300, clone() { return { ...this, copia: true }; } });

/**
 * sw.js corriendo en un entorno de mentira: su caché, su red (`red.responder` decide
 * qué contesta cada petición) y su reloj (`avanzar` mueve el tiempo y dispara las esperas).
 */
function entorno({ enLinea = true } = {}) {
  const oyentes = {};
  const depositos = new Map();
  const reloj = { ahora: 5_000_000, citas: new Map(), n: 0 };
  const red = { llamadas: [], responder: () => Promise.reject(new TypeError('Failed to fetch')) };
  const estado = { saltos: 0 };
  const absoluta = (pedido, sinBusqueda = false) => {
    const url = new URL(typeof pedido === 'string' ? pedido : pedido.url, `${ORIGEN}/`);
    if (sinBusqueda) url.search = '';
    return url.href;
  };
  const pedirALaRed = (pedido) => {
    red.llamadas.push(absoluta(pedido));
    return red.responder(absoluta(pedido));
  };
  const abrir = (nombre) => {
    if (!depositos.has(nombre)) depositos.set(nombre, new Map());
    const guardado = depositos.get(nombre);
    return {
      async match(pedido, { ignoreSearch = false } = {}) {
        const url = absoluta(pedido, ignoreSearch);
        for (const [clave, valor] of guardado) if ((ignoreSearch ? absoluta(clave, true) : clave) === url) return valor;
        return undefined;
      },
      async put(pedido, valor) { guardado.set(absoluta(pedido), valor); },
      async add(ruta) {
        const r = await pedirALaRed(ruta);
        if (!r.ok) throw new TypeError('respuesta no válida');
        guardado.set(absoluta(ruta), r);
      },
      async addAll(rutas) { for (const ruta of rutas) guardado.set(absoluta(ruta), respuesta(`cáscara:${ruta}`)); },
    };
  };
  const contexto = vm.createContext({
    self: {
      addEventListener: (tipo, oyente) => { oyentes[tipo] = oyente; },
      location: { origin: ORIGEN },
      navigator: { onLine: enLinea },
      skipWaiting: async () => { estado.saltos += 1; },
      clients: { claim: async () => {} },
    },
    caches: { open: async (nombre) => abrir(nombre), keys: async () => [...depositos.keys()], delete: async (nombre) => depositos.delete(nombre) },
    fetch: pedirALaRed,
    URL,
    Date: { now: () => reloj.ahora },
    setTimeout: (tarea, ms) => { reloj.n += 1; reloj.citas.set(reloj.n, { tarea, en: reloj.ahora + ms }); return reloj.n; },
    clearTimeout: (id) => { reloj.citas.delete(id); },
  });
  vm.runInContext(readFileSync('sw.js', 'utf8'), contexto);
  return {
    red,
    estado,
    cache: abrir(CACHE),
    depositos,
    oyentes,
    /** Una petición de la página: lo que el service worker contesta (null: la deja pasar) y su trabajo por detrás. */
    pedir(ruta, { mode = 'no-cors', method = 'GET' } = {}) {
      const r = { contestado: null, trabajo: Promise.resolve() };
      oyentes.fetch({
        request: { url: /^https?:/.test(ruta) ? ruta : absoluta(ruta), method, mode },
        respondWith: (promesa) => { r.contestado = Promise.resolve(promesa); },
        waitUntil: (promesa) => { r.trabajo = Promise.resolve(promesa); },
      });
      return r;
    },
    async avanzar(ms) {
      await respiro();
      reloj.ahora += ms;
      for (const [id, cita] of [...reloj.citas]) {
        if (cita.en <= reloj.ahora) {
          reloj.citas.delete(id);
          cita.tarea();
        }
      }
      await respiro();
    },
  };
}

/** 'esperando' si la promesa sigue sin cumplirse después de dejar correr lo pendiente. */
const yaContesto = async (promesa) => {
  await respiro();
  return Promise.race([promesa.then(() => 'listo', () => 'falló'), respiro().then(() => 'esperando')]);
};

describe('service worker', () => {
  const codigo = readFileSync('sw.js', 'utf8');
  const lista = /const CASCARA = \[([\s\S]*?)\];/.exec(codigo)[1];
  const archivos = [...lista.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((r) => r !== './');

  it('todos los archivos de la cáscara existen', () => {
    const faltan = archivos.filter((ruta) => !existsSync(ruta));
    assert.deepEqual(faltan, []);
  });
  it('js/config.js y sw.js no van en la cáscara (config.js no está en el repositorio: se guarda aparte)', () => {
    assert.ok(!archivos.includes('js/config.js'));
    assert.ok(!archivos.includes('sw.js'));
    assert.match(codigo, /const CONFIG = 'js\/config\.js';/);
  });
  it('incluye todos los módulos de js/ salvo config, y todas las páginas', () => {
    const modulos = readdirSync('js').filter((n) => n.endsWith('.js') && !['config.js', 'config.example.js'].includes(n));
    for (const m of modulos) assert.ok(archivos.includes(`js/${m}`), `falta js/${m}`);
    const paginas = [
      ...readdirSync('.').filter((n) => n.endsWith('.html')),
      ...['gestion', 'caja', 'catalogo', 'telefono'].flatMap((carpeta) => readdirSync(carpeta).filter((n) => n.endsWith('.html')).map((n) => `${carpeta}/${n}`)),
    ];
    for (const p of paginas) assert.ok(archivos.includes(p), `falta ${p}`);
  });
  describe('instalación', () => {
    it('guarda la cáscara y también js/config.js: sin él la caja no arranca sin internet', async () => {
      const sw = entorno();
      sw.red.responder = async (url) => respuesta(`red:${url}`);
      let trabajo;
      sw.oyentes.install({ waitUntil: (promesa) => { trabajo = promesa; } });
      await trabajo;
      assert.equal((await sw.cache.match('js/config.js'))?.cuerpo, `red:${ORIGEN}/js/config.js`);
      assert.ok(await sw.cache.match('caja/index.html'));
      assert.equal(sw.estado.saltos, 1);
    });
    it('si js/config.js no existe (desarrollo sin configurar) se instala igual', async () => {
      const sw = entorno();
      sw.red.responder = async () => respuesta('no está', 404);
      let trabajo;
      sw.oyentes.install({ waitUntil: (promesa) => { trabajo = promesa; } });
      await trabajo;
      assert.equal(await sw.cache.match('js/config.js'), undefined);
      assert.ok(await sw.cache.match('index.html'));
      assert.equal(sw.estado.saltos, 1);
    });
    it('al activarse borra las cachés de versiones anteriores y nada más', async () => {
      const sw = entorno();
      sw.depositos.set('catalogo-aguila-vieja', new Map());
      sw.depositos.set('otra-cosa', new Map());
      await sw.cache.put('index.html', respuesta('copia'));
      let trabajo;
      sw.oyentes.activate({ waitUntil: (promesa) => { trabajo = promesa; } });
      await trabajo;
      assert.deepEqual([...sw.depositos.keys()].sort(), [CACHE, 'otra-cosa'].sort());
    });
  });

  describe('qué contesta a cada petición', () => {
    it('no toca lo que no es GET ni lo de otro origen (Firestore, Auth)', () => {
      const sw = entorno();
      assert.equal(sw.pedir('js/caja.js', { method: 'POST' }).contestado, null);
      assert.equal(sw.pedir('https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel').contestado, null);
      assert.equal(sw.red.llamadas.length, 0);
    });
    it('con red: contesta la red y deja la copia al día (un despliegue se ve en la siguiente carga)', async () => {
      const sw = entorno();
      await sw.cache.put('js/caja.js', respuesta('copia'));
      sw.red.responder = async () => respuesta('nueva');
      const r = sw.pedir('js/caja.js');
      assert.equal((await r.contestado).cuerpo, 'nueva');
      await r.trabajo;
      assert.equal((await sw.cache.match('js/caja.js')).cuerpo, 'nueva');
    });
    it('sin wifi (el navegador lo sabe): la copia, al momento y sin pedirle nada a la red', async () => {
      const sw = entorno({ enLinea: false });
      await sw.cache.put('caja/index.html', respuesta('copia'));
      const r = sw.pedir('caja/index.html', { mode: 'navigate' });
      assert.equal((await r.contestado).cuerpo, 'copia');
      await r.trabajo;
      assert.equal(sw.red.llamadas.length, 0);
    });
    it('la red falla: la copia; y durante medio minuto todo lo demás sale de la copia sin probar la red', async () => {
      const sw = entorno();
      await sw.cache.put('caja/index.html', respuesta('copia de la página'));
      await sw.cache.put('js/caja.js', respuesta('copia del código'));
      await sw.cache.put('js/config.js', respuesta('copia de la configuración'));
      const pagina = sw.pedir('caja/index.html', { mode: 'navigate' });
      assert.equal((await pagina.contestado).cuerpo, 'copia de la página');
      assert.equal(sw.red.llamadas.length, 1);
      assert.equal((await sw.pedir('js/caja.js').contestado).cuerpo, 'copia del código');
      assert.equal((await sw.pedir('js/config.js').contestado).cuerpo, 'copia de la configuración');
      assert.equal(sw.red.llamadas.length, 1, 'no se volvió a pedir nada a la red');
      await sw.avanzar(29_000);
      await sw.pedir('js/caja.js').contestado;
      assert.equal(sw.red.llamadas.length, 1);
      // pasado el medio minuto se vuelve a probar: si la red ya está, contesta ella
      await sw.avanzar(1_500);
      sw.red.responder = async () => respuesta('nueva');
      assert.equal((await sw.pedir('js/caja.js').contestado).cuerpo, 'nueva');
      assert.equal(sw.red.llamadas.length, 2);
    });
    it('hay wifi pero no internet (la red no contesta): a los 3 s sale la copia, no antes', async () => {
      const sw = entorno();
      await sw.cache.put('caja/index.html', respuesta('copia'));
      let llegar;
      sw.red.responder = () => new Promise((listo) => { llegar = listo; });
      const r = sw.pedir('caja/index.html', { mode: 'navigate' });
      await sw.avanzar(2_900);
      assert.equal(await yaContesto(r.contestado), 'esperando');
      await sw.avanzar(200);
      assert.equal((await r.contestado).cuerpo, 'copia');
      assert.equal(await yaContesto(r.trabajo), 'esperando', 'lo que se pidió sigue su curso por detrás');
      // …y si la red acaba contestando, deja la copia al día para la próxima vez
      llegar(respuesta('nueva'));
      await r.trabajo;
      assert.equal((await sw.cache.match('caja/index.html')).cuerpo, 'nueva');
    });
    it('el alojamiento contesta con un error del servidor (5xx): la copia; un 404 se entrega tal cual', async () => {
      const sw = entorno();
      await sw.cache.put('js/caja.js', respuesta('copia'));
      sw.red.responder = async () => respuesta('error', 503);
      assert.equal((await sw.pedir('js/caja.js').contestado).cuerpo, 'copia');
      const otro = entorno();
      await otro.cache.put('js/caja.js', respuesta('copia'));
      otro.red.responder = async () => respuesta('no existe', 404);
      assert.equal((await otro.pedir('js/caja.js').contestado).status, 404);
      assert.equal((await otro.cache.match('js/caja.js')).cuerpo, 'copia', 'una respuesta que no es buena no pisa la copia');
    });
    it('la copia vale aunque la dirección traiga parámetros (?…)', async () => {
      const sw = entorno({ enLinea: false });
      await sw.cache.put('caja/cliente.html', respuesta('copia'));
      assert.equal((await sw.pedir('caja/cliente.html?pantalla=2', { mode: 'navigate' }).contestado).cuerpo, 'copia');
    });
    it('sin copia y sin red: una página de la caja abre la caja, las demás el inicio; un archivo suelto falla', async () => {
      const sw = entorno();
      await sw.cache.put('caja/index.html', respuesta('la caja'));
      await sw.cache.put('index.html', respuesta('el inicio'));
      assert.equal((await sw.pedir('caja/otra.html', { mode: 'navigate' }).contestado).cuerpo, 'la caja');
      assert.equal((await sw.pedir('reportes-nuevos.html', { mode: 'navigate' }).contestado).cuerpo, 'el inicio');
      await assert.rejects(sw.pedir('js/nuevo.js').contestado, /Failed to fetch/);
    });
    it('vendor/ y fonts/ (no cambian): la copia primero, sin red', async () => {
      const sw = entorno();
      await sw.cache.put('vendor/firebase/12.19.0/firebase-app.js', respuesta('copia'));
      sw.red.responder = async () => respuesta('de la red');
      assert.equal((await sw.pedir('vendor/firebase/12.19.0/firebase-app.js').contestado).cuerpo, 'copia');
      assert.equal(sw.red.llamadas.length, 0);
      assert.equal((await sw.pedir('fonts/nueva.woff2').contestado).cuerpo, 'de la red');
    });
  });

  it('lleva la marca de versión que sella el despliegue', () => {
    assert.match(codigo, /const VERSION = '__VERSION__'/);
  });
  it('al desplegar se sella la constante de la versión (no el comentario que también la nombra)', () => {
    const carpeta = mkdtempSync(join(tmpdir(), 'sellar-sw-'));
    try {
      copyFileSync('sw.js', join(carpeta, 'sw.js'));
      const correr = () => execFileSync(process.execPath, [resolve('herramientas/sellar-sw.mjs')], {
        cwd: carpeta, env: { ...process.env, COMMIT_REF: '841b6bcf018c4b2a9d7e' }, encoding: 'utf8',
      });
      correr();
      const sellado = readFileSync(join(carpeta, 'sw.js'), 'utf8');
      assert.match(sellado, /^const VERSION = '841b6bcf018c';$/m);
      assert.doesNotMatch(sellado, /^const VERSION = '__VERSION__';$/m);
      // otra vez sobre el mismo archivo: no lo toca
      assert.match(correr(), /ya estaba sellado/);
      assert.equal(readFileSync(join(carpeta, 'sw.js'), 'utf8'), sellado);
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
  });
});
