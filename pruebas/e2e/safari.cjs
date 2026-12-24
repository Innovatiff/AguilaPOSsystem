/**
 * Las apps en el motor de Safari (WebKit), que es el de todos los iPhone.
 *
 * Chromium y WebKit no cargan los módulos igual, y los demás escenarios corren
 * en Chromium: lo que solo falla en un iPhone no lo ven. El 23 de diciembre de
 * 2026 la app de teléfono se quedó en «Cargando…» al pasar a inglés: el
 * diccionario se cargaba con un `await` al nivel de un módulo compartido y
 * WebKit corría las pantallas antes de que terminara (ver js/idioma.js).
 * Aquí, en WebKit de verdad:
 * - cada app abre en español y en inglés, sin errores de script;
 * - en la app de teléfono, por el camino del fallo: en la entrada se toca
 *   «English», se entra como administrador, se ven las cinco pestañas y se
 *   cambia de idioma desde «More» (a español y de vuelta): la app abre siempre.
 *
 * Necesita WebKitGTK con su WebDriver y una pantalla virtual, que no vienen
 * con `npm install`:
 *   apt-get install webkit2gtk-driver xvfb
 *   npm run test:e2e -- safari
 * (con SAFARI_SOLO=telefono corre solo el recorrido de la app de teléfono).
 * Sin eso, o si WebKit no arranca en esa máquina, el escenario dice «SE OMITE»
 * y termina sin fallar: quien publique un cambio en cómo cargan los módulos o
 * en la app de teléfono tiene que verlo correr de verdad. Es WebKit para
 * Linux, no Safari de iOS: comparte el motor (y este fallo), no todo lo demás.
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const c = require('./comun.cjs');

const PUERTO_DRIVER = 4455;
const PUERTO_SITIO = 5540;
const DRIVER = `http://127.0.0.1:${PUERTO_DRIVER}`;
const ORIGEN = `http://127.0.0.1:${PUERTO_SITIO}`;
const MINIBROWSER = ['/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', '/usr/lib/aarch64-linux-gnu/webkit2gtk-4.1/MiniBrowser', '/usr/libexec/webkit2gtk-4.1/MiniBrowser']
  .find((ruta) => fs.existsSync(ruta));
const hay = (programa) => spawnSync('which', [programa]).status === 0;
const espera = (ms) => new Promise((listo) => setTimeout(listo, ms));

/**
 * Registro de errores de script: va en la copia del sitio que sirve este escenario (no en el
 * sitio), como lo primero de cada página. Un módulo que falla al cargarse deja aquí su error.
 */
const GANCHO = '<script>window.__err=[];addEventListener("error",function(e){window.__err.push("error: "+(e.message||"")+" @"+String(e.filename||"").replace(location.origin,"")+":"+(e.lineno||""))},true);'
  + 'addEventListener("unhandledrejection",function(e){window.__err.push("rechazo: "+String(e.reason&&e.reason.message||e.reason))});</script>';

function copiarSitioConGancho() {
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'aguila-safari-'));
  fs.cpSync(process.env.SITIO_E2E, destino, { recursive: true });
  const visitar = (carpeta) => {
    for (const entrada of fs.readdirSync(carpeta, { withFileTypes: true })) {
      const ruta = path.join(carpeta, entrada.name);
      if (entrada.isDirectory()) {
        if (!['vendor', 'node_modules', 'fonts', 'icons'].includes(entrada.name)) visitar(ruta);
      } else if (entrada.name.endsWith('.html')) {
        fs.writeFileSync(ruta, fs.readFileSync(ruta, 'utf8').replace('<head>', `<head>\n${GANCHO}`));
      }
    }
  };
  visitar(destino);
  return destino;
}

async function wd(metodo, ruta, cuerpo) {
  const respuesta = await fetch(`${DRIVER}${ruta}`, { method: metodo, headers: { 'content-type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const json = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) throw new Error(`${metodo} ${ruta}: ${JSON.stringify(json).slice(0, 300)}`);
  return json.value;
}

/** ¿Se puede tocar ya? Dentro de la ventana, sin moverse desde la lectura anterior y sin nada encima en su centro. */
const TOCABLE = `
  var el = document.querySelector(arguments[0]);
  if (!el) return false;
  var r = el.getBoundingClientRect();
  var firma = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(',');
  var quieto = el.__firma === firma;
  el.__firma = firma;
  if (!quieto || r.width === 0 || r.height === 0) return false;
  var x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) {
    el.scrollIntoView({ block: 'center' }); // más abajo en la lista: se trae a la vista, como haría el dedo
    return false;
  }
  var encima = document.elementFromPoint(x, y);
  return !!encima && (encima === el || el.contains(encima));`;
/** Para el mensaje de error: dónde quedó el elemento que no se pudo tocar. */
const DONDE_ESTA = `
  var el = document.querySelector(arguments[0]);
  if (!el) return { existe: false };
  var r = el.getBoundingClientRect();
  var encima = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { caja: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], ventana: [window.innerWidth, window.innerHeight],
    encima: encima ? (encima.tagName + '.' + encima.className).slice(0, 80) : null };`;

/** Una ventana nueva de WebKit, sin nada guardado. */
async function abrirSesion() {
  const valor = await wd('POST', '/session', {
    capabilities: { alwaysMatch: { browserName: 'MiniBrowser', 'webkitgtk:browserOptions': { binary: MINIBROWSER, args: ['--automation'] } } },
  });
  const id = valor.sessionId;
  const evaluar = (script, args = []) => wd('POST', `/session/${id}/execute/sync`, { script, args });
  const hasta = async (script, args = [], ms = 20000) => {
    const limite = Date.now() + ms;
    for (;;) {
      const valorActual = await evaluar(script, args).catch(() => null);
      if (valorActual) return valorActual;
      if (Date.now() > limite) return null;
      await espera(200);
    }
  };
  const elemento = async (selector) => Object.values(await wd('POST', `/session/${id}/element`, { using: 'css selector', value: selector }))[0];
  return {
    ir: (url) => wd('POST', `/session/${id}/url`, { url }),
    evaluar,
    hasta,
    escribir: async (selector, texto) => wd('POST', `/session/${id}/element/${await elemento(selector)}/value`, { text: texto }),
    /** Toca como un dedo: espera a que el elemento esté quieto y a la vista (una hoja que sube tarda en llegar). */
    tocar: async (selector) => {
      const aLaVista = await hasta(TOCABLE, [selector], 10000);
      if (!aLaVista) throw new Error(`No se puede tocar ${selector}: ${JSON.stringify(await evaluar(DONDE_ESTA, [selector]).catch((e) => String(e)))}`);
      return wd('POST', `/session/${id}/element/${await elemento(selector)}/click`, {});
    },
    cerrar: () => wd('DELETE', `/session/${id}`).catch(() => {}),
  };
}

/** Lo que se ve y lo que falló en la página abierta. */
const ESTADO = `
  return {
    lang: document.documentElement.lang,
    cargando: !!document.getElementById('arranque'),
    oculta: document.documentElement.classList.contains('i18n-pendiente'),
    texto: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 300),
    errores: (window.__err || []).slice(0, 4),
  };`;

/** Abre una página en un idioma (guardado como lo guarda el botón de idioma) y espera a que se asiente. */
async function abrirEn(sesion, pagina, idioma) {
  await sesion.ir(`${ORIGEN}/icons/aguila.svg`);
  await sesion.hasta('return location.origin === arguments[0];', [ORIGEN]);
  await sesion.evaluar("localStorage.setItem('aguila.idioma', arguments[0]); return true;", [idioma]);
  await sesion.ir(`${ORIGEN}${pagina}`);
}

/** Cada app, con un texto que solo pone su código cuando arrancó (no viene escrito en la página). */
const APPS = [
  { nombre: 'la app de teléfono', pagina: '/telefono/', es: 'La administración de la tienda, en tu teléfono', en: 'Your store’s back office, on your phone' },
  { nombre: 'la caja', pagina: '/caja/', es: 'Esta computadora todavía no es una caja', en: 'This computer is not set up as a register yet' },
  { nombre: 'la pantalla del cliente', pagina: '/caja/cliente.html', es: 'Pantalla del cliente', en: 'Customer Display' },
  { nombre: 'la consulta de precios', pagina: '/caja/consulta.html', es: 'Consulta de precios', en: 'Price Check' },
  { nombre: 'el catálogo', pagina: '/catalogo/', es: 'Catálogo · para el personal con permiso', en: 'Catalog · for staff with permission' },
  { nombre: 'la entrada del back office', pagina: '/login.html', es: 'Back office · solo administradores', en: 'Back office · administrators only' },
];

(async () => {
  if (!hay('WebKitWebDriver') || !hay('xvfb-run') || !MINIBROWSER) {
    console.log('\n=== safari (motor de Safari) ===');
    console.log('SE OMITE: falta WebKitGTK con su WebDriver o la pantalla virtual. Para correrlo: apt-get install webkit2gtk-driver xvfb');
    return;
  }
  const v = c.verificador('safari (las apps en el motor de Safari, WebKit)');
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.sembrarCatalogoDemo();

  let omitido = '';
  const sitio = copiarSitioConGancho();
  const servidor = spawn(process.execPath, ['node_modules/http-server/bin/http-server', '-p', String(PUERTO_SITIO), '-s', '-c-1', sitio], { stdio: 'ignore' });
  // Como root (contenedores) WebKit no puede usar su aislamiento de procesos; solo se abren páginas de esta copia.
  const entorno = { ...process.env, WEBKIT_DISABLE_COMPOSITING_MODE: '1', LIBGL_ALWAYS_SOFTWARE: '1', GDK_BACKEND: 'x11', NO_AT_BRIDGE: '1' };
  if (process.getuid?.() === 0) entorno.WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS = '1';
  const driver = spawn('xvfb-run', ['-a', '-s', '-screen 0 1280x1024x24', 'WebKitWebDriver', `--port=${PUERTO_DRIVER}`, '--host=127.0.0.1'], { stdio: 'ignore', env: entorno, detached: true });
  const apagar = async () => {
    // Primero el WebDriver (el de este puerto, que es el de este escenario): así xvfb-run termina por su cuenta y
    // recoge su pantalla virtual. Después, lo que quede del grupo que se lanzó aquí.
    spawnSync('pkill', ['-TERM', '-f', `WebKitWebDriver --port=${PUERTO_DRIVER}`]);
    for (let i = 0; i < 20 && driver.exitCode === null; i += 1) await espera(150);
    try { process.kill(-driver.pid, 'SIGTERM'); } catch { /* ya no queda nada */ }
    servidor.kill();
    fs.rmSync(sitio, { recursive: true, force: true });
  };
  try {
    let listo = false;
    for (let i = 0; i < 60 && !listo; i += 1) {
      listo = await fetch(`${DRIVER}/status`).then((r) => r.ok, () => false) && await fetch(`${ORIGEN}/sw.js`).then((r) => r.ok, () => false);
      if (!listo) await espera(250);
    }
    if (listo) {
      // Una ventana de prueba con algo que no es de las apps: si ni eso abre, el fallo es de la máquina.
      const prueba = await abrirSesion().catch((error) => { omitido = `WebKit no abre una ventana aquí (${String(error.message).slice(0, 160)}).`; return null; });
      if (prueba) {
        await prueba.ir(`${ORIGEN}/icons/aguila.svg`).catch((error) => { omitido = `WebKit no carga una página aquí (${String(error.message).slice(0, 160)}).`; });
        await prueba.cerrar();
      }
    } else {
      omitido = 'no arrancó el WebDriver de WebKit o el servidor del sitio.';
    }
    if (omitido) return;

    // ---- 1) cada app abre en los dos idiomas
    let motor = '';
    for (const app of process.env.SAFARI_SOLO === 'telefono' ? [] : APPS) {
      for (const idioma of ['en', 'es']) {
        const sesion = await abrirSesion();
        try {
          await abrirEn(sesion, app.pagina, idioma);
          await sesion.hasta('return document.body && document.body.innerText.indexOf(arguments[0]) !== -1;', [app[idioma]], 15000);
          await espera(1500); // un módulo que falla tarde también cuenta
          const e = await sesion.evaluar(ESTADO);
          motor ||= await sesion.evaluar("return (/AppleWebKit\\/[\\d.]+/.exec(navigator.userAgent) || ['?'])[0];");
          v.ok(`${app.nombre} abre en ${idioma === 'en' ? 'inglés' : 'español'}, sin errores de script`,
            e.texto.includes(app[idioma]) && e.lang === idioma && !e.cargando && !e.oculta && e.errores.length === 0,
            `lang=${e.lang}${e.cargando ? ' · sigue en «Cargando…»' : ''} · ${e.errores.join(' | ') || 'sin errores'} · «${e.texto.slice(0, 80)}»`);
        } finally {
          await sesion.cerrar();
        }
      }
    }
    console.log(`  motor: ${motor}`);

    // ---- 2) la app de teléfono por dentro, por el mismo camino del fallo: en la entrada se toca «English»
    const sesion = await abrirSesion();
    try {
      const pestanas = "return Array.prototype.map.call(document.querySelectorAll('.pestana > span:last-child'), function (n) { return n.textContent.trim(); }).join('|');";
      const cambiarIdiomaEnMas = async (idioma) => {
        await sesion.tocar('[data-vista="mas"] [data-ir="idioma"]');
        await sesion.hasta('return !!document.querySelector(arguments[0]);', [`[data-hoja="idioma"] [data-idioma="${idioma}"]`], 15000);
        await sesion.tocar(`[data-hoja="idioma"] [data-idioma="${idioma}"]`);
        await sesion.hasta("return document.documentElement.lang === arguments[0] && !!document.querySelector('.cascara');", [idioma], 30000);
        await espera(2000);
      };
      await abrirEn(sesion, '/telefono/', 'es');
      await sesion.hasta("return !!document.querySelector('[data-pantalla=\"entrar\"] button[data-idioma=\"en\"]');");
      await sesion.tocar('[data-pantalla="entrar"] button[data-idioma="en"]');
      await sesion.hasta("return document.documentElement.lang === 'en' && !!document.querySelector('[data-pantalla=\"entrar\"]');", [], 20000);
      await espera(1500);
      let e = await sesion.evaluar(ESTADO);
      v.ok('en la entrada de la app de teléfono, tocar «English» recarga y la entrada vuelve a salir, en inglés (no se queda en «Loading…»)',
        e.texto.includes('Your store’s back office, on your phone') && e.lang === 'en' && !e.cargando && e.errores.length === 0,
        `lang=${e.lang}${e.cargando ? ' · sigue en «Loading…»' : ''} · ${e.errores.join(' | ') || 'sin errores'} · «${e.texto.slice(0, 80)}»`);
      await sesion.escribir('input[name="correo"]', c.ADMIN.correo);
      await sesion.escribir('input[name="secreto"]', c.ADMIN.contrasena);
      await sesion.tocar('.entrar__forma button[type="submit"]');
      await sesion.hasta("return !!document.querySelector('.cascara');", [], 30000);
      await espera(2500);
      e = await sesion.evaluar(ESTADO);
      v.ok('en inglés, el administrador entra y ve sus cinco pestañas', (await sesion.evaluar(pestanas)) === 'Today|Sales|Shifts|Products|More' && e.lang === 'en' && e.errores.length === 0,
        `${await sesion.evaluar(pestanas)} · ${e.errores.join(' | ') || 'sin errores'}`);
      for (const id of ['ventas', 'turnos', 'productos', 'mas']) {
        await sesion.tocar(`[data-pestana="${id}"]`);
        await sesion.hasta('return !!document.querySelector(arguments[0]);', [`[data-vista="${id}"][aria-hidden="false"]`], 15000);
      }
      await espera(1500);
      e = await sesion.evaluar(ESTADO);
      v.ok('las cinco pestañas abren, sin errores de script', (await sesion.evaluar("return !!document.querySelector('[data-vista=\"mas\"][aria-hidden=\"false\"]');")) && e.errores.length === 0, e.errores.join(' | ') || 'sin errores');
      await cambiarIdiomaEnMas('es');
      e = await sesion.evaluar(ESTADO);
      v.ok('cambiar a español desde «More» recarga la app y vuelve a abrir, ya en español', (await sesion.evaluar(pestanas)) === 'Hoy|Ventas|Turnos|Productos|Más' && !e.cargando && e.errores.length === 0,
        `${await sesion.evaluar(pestanas)} · ${e.errores.join(' | ') || 'sin errores'}`);
      await cambiarIdiomaEnMas('en');
      e = await sesion.evaluar(ESTADO);
      v.ok('y de vuelta a inglés, ya con la sesión abierta: la app abre', (await sesion.evaluar(pestanas)) === 'Today|Sales|Shifts|Products|More' && !e.cargando && e.errores.length === 0,
        `${await sesion.evaluar(pestanas)}${e.cargando ? ' · sigue en «Loading…»' : ''} · ${e.errores.join(' | ') || 'sin errores'}`);
    } catch (error) {
      const e = await sesion.evaluar(ESTADO).catch(() => null);
      v.ok('la app de teléfono se puede recorrer hasta el final', false,
        `${String(error.message).slice(0, 300)} · se veía: ${e ? `lang=${e.lang}${e.cargando ? ' · «Cargando…»' : ''} · ${e.errores.join(' | ') || 'sin errores'} · «${e.texto.slice(0, 160)}»` : 'nada (la ventana no contesta)'}`);
    } finally {
      await sesion.cerrar();
    }
  } finally {
    await apagar();
  }
  if (omitido) {
    console.log('\n=== safari (motor de Safari) ===');
    console.log(`SE OMITE: ${omitido}`);
    return;
  }
  v.terminar([]);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
