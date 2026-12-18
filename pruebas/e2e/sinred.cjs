/**
 * La caja sin internet, con la red cortada de verdad (pruebas/e2e/red-cortable.cjs):
 *
 *  - con wifi pero sin internet (las peticiones se quedan esperando) y sin wifi
 *    (fallan al momento): se sigue vendiendo, imprimiendo y desbloqueando al instante;
 *  - la barra dice «Sin conexión» y cuántas ventas faltan por enviar, también con wifi;
 *  - recargar la caja o apagar y prender la computadora sin internet: abre bloqueada,
 *    con su turno, en segundos, y los folios siguen su consecutivo;
 *  - al volver el internet todo se envía solo, una sola vez: ventas, retiros y lo
 *    que cada venta saca de las existencias (aunque la caja se haya apagado en medio);
 *  - apagar la computadora MIENTRAS imprime el recibo o el comprobante de un retiro
 *    (el diálogo de impresión detiene la página): la venta y el retiro ya estaban en
 *    el disco y no se pierden; y si el navegador no alcanzó a guardar que el ticket
 *    se cobró, el ticket no vuelve a la pantalla ni se cobra dos veces, ni se repite
 *    un folio;
 *  - cerrar el turno sin internet: se imprime el corte, la caja espera en «Enviando…»,
 *    se apaga, y al prenderla con internet termina de enviar y queda lista (y si no
 *    se apaga, termina sola cuando vuelve el internet);
 *  - el back office ya abierto también abre sin internet con lo guardado;
 *  - la pantalla del cliente de la segunda pantalla abre y sigue a la caja sin internet;
 *  - lo que necesita a un administrador (un descuento) y entrar con el NIP no se pueden
 *    sin internet, pero la caja lo dice pronto en vez de quedarse esperando.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const c = require('./comun.cjs');
const { crearRed } = require('./red-cortable.cjs');

const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const TAJIN = '633148100013';
const COCA = '049000006346';
const espera = (ms) => new Promise((listo) => { setTimeout(listo, ms); });

/** Topes generosos: lo que se mide suele ser diez veces menos; lo que se vigila es que nada espere a la red. */
const TOPE_VENTA_MS = 3000;
const TOPE_DESBLOQUEO_MS = 2000;
const TOPE_ABRIR_SIN_WIFI_S = 6;
const TOPE_ABRIR_SIN_INTERNET_S = 12;
const TOPE_BARRA_S = 25;
/** Autorizar sin internet: la caja contesta a los 12 s (ESPERA_AUTORIZACION_MS en js/caja.js) si aún no sabe que no hay conexión; si ya lo sabe, al momento. */
const TOPE_AUTORIZAR_S = 15;
const TOPE_AUTORIZAR_SABIENDO_S = 3;
/** Entrar sin internet: la caja contesta a los 9 s (ESPERA_ENTRAR_MS + ESPERA_ENTRAR_SEGUNDA_MS en js/caja.js). */
const TOPE_ENTRAR_S = 13;
/** Lo pendiente sale a más tardar medio minuto después de que vuelve el internet (REINTENTO_ENVIO_MS en js/caja.js), más el envío. */
const TOPE_ENVIO_S = 60;

const caja = (extra = {}) => ({
  nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true,
  turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
  actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo, ...extra,
});

const abierto = (page) => page.locator('dialog[open]').last();
const pulsarEnDialogo = (page, texto) => abierto(page).locator('.dlg__pie button', { hasText: texto }).click();
const esperarSinDialogo = (page) => page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
async function escribirEnCaja(page, texto) {
  await page.keyboard.type(texto, { delay: 5 });
  await page.keyboard.press('Enter');
}
const barra = (page) => page.evaluate(() => `${document.getElementById('barra-estado').dataset.estado} · ${document.getElementById('barra-estado-texto').textContent}`);
const impresiones = (page) => page.evaluate(() => window.__impresiones ?? []);
const enLinea = (page) => page.evaluate(() => navigator.onLine);
const folioCobrado = (page) => page.textContent('#cobrado-folio');

/** Los fallos de red son justo lo que se provoca aquí: no cuentan como errores de la página. */
const RUIDO_DE_RED = /Failed to load resource|Could not reach Cloud Firestore backend|net::ERR_|WebChannelConnection|@firebase\/firestore|auth\/network-request-failed|No se pudo registrar el service worker/;

/** Un navegador con su perfil en disco: cerrarlo y volver a abrirlo es apagar y prender la computadora. */
async function abrirPerfil(dir, errores) {
  const ejecutable = c.ejecutableChromium();
  const ctx = await chromium.launchPersistentContext(dir, { ...(ejecutable ? { executablePath: ejecutable } : {}), viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.__impresiones = [];
    window.print = () => {
      const zona = document.getElementById('zona-impresion');
      window.__impresiones.push([...(zona?.children ?? [])].map((n) => n.innerText).join('\n---\n'));
      // Con __imprimirTarda la página se detiene como con el diálogo de impresión de verdad abierto.
      const ms = Number(window.__imprimirTarda ?? 0);
      if (ms > 0) {
        console.log('IMPRIMIENDO');
        const hasta = Date.now() + ms;
        while (Date.now() < hasta) { /* nada avanza mientras se imprime */ }
      }
    };
  });
  const vigilar = (pagina) => {
    pagina.on('pageerror', (e) => errores.push(`[pageerror] ${e.message}`));
    pagina.on('console', (m) => {
      if (m.type() === 'error' && !RUIDO_DE_RED.test(m.text())) errores.push(`[console] ${m.text().slice(0, 200)}`);
    });
    pagina.on('dialog', (d) => d.accept());
  };
  const page = ctx.pages()[0] ?? await ctx.newPage();
  vigilar(page);
  ctx.on('page', vigilar);
  return { ctx, page };
}

async function escanear(page, codigo) {
  await escribirEnCaja(page, codigo);
  await page.waitForSelector('#ticket-lineas .linea', { timeout: 10000 });
}

/** Deja el cobro en efectivo exacto del ticket en pantalla a una tecla (Enter) de registrarse. */
async function abrirCobro(page) {
  await page.keyboard.press('F10');
  await page.waitForSelector('dialog[open] .pago', { timeout: 10000 });
  await page.keyboard.press('e');
}

/** Escanea y deja el cobro en efectivo exacto a una tecla (Enter) de registrarse. */
async function prepararCobro(page, codigo) {
  await escanear(page, codigo);
  await abrirCobro(page);
}

/**
 * Pide un descuento del 10 % para la línea del ticket: lo tiene que autorizar un administrador, y eso
 * pasa por el servidor. Sin internet la caja debe decirlo, y pronto. Deja el ticket como estaba.
 * @returns {Promise<{ aviso: boolean, segundos: number, sinDescuento: boolean }>}
 */
async function descuentoSinInternet(page) {
  await page.click('#ticket-lineas .linea');
  await page.click('#acciones-linea [data-accion="descuento-linea"]');
  await page.waitForSelector('dialog[open] .opciones');
  await abierto(page).locator('.rapidos button', { hasText: '10 %' }).click();
  await page.waitForSelector('dialog[open] #aut-nip');
  await page.fill('#aut-nip', JEFA.nip);
  const t = Date.now();
  await pulsarEnDialogo(page, 'Autorizar');
  const aviso = await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] .mensaje-pos')].some((n) => /para autorizar se necesita internet/.test(n.textContent)), null, { timeout: 45000 }).then(() => true, () => false);
  const segundos = (Date.now() - t) / 1000;
  await pulsarEnDialogo(page, 'Cancelar');
  await esperarSinDialogo(page);
  return { aviso, segundos, sinDescuento: !/Desc\./.test(await page.textContent('#ticket-lineas')) };
}

/** Escanea, cobra en efectivo exacto y espera el recibo. @returns {Promise<number>} milisegundos */
async function vender(page, codigo) {
  const t = Date.now();
  await prepararCobro(page, codigo);
  await page.keyboard.press('Enter');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 10000 });
  return Date.now() - t;
}

/**
 * Apaga la computadora mientras imprime: `ultimoPaso` es lo que registra e imprime (la
 * tecla que cobra, el botón del retiro); la impresión detiene la página y el navegador se
 * cierra con ella a medias, sin que la página vuelva a moverse.
 */
async function apagarImprimiendo(ctx, page, ultimoPaso) {
  await page.evaluate(() => {
    window.__imprimirTarda = 5000;
  });
  const imprimiendo = page.waitForEvent('console', { predicate: (m) => m.text() === 'IMPRIMIENDO', timeout: 10000 });
  ultimoPaso().catch(() => {});
  await imprimiendo;
  await espera(100);
  await ctx.close();
}

const lineasEnPantalla = (page) => page.locator('#ticket-lineas .linea').count();
const avisos = (page) => page.evaluate(() => document.getElementById('avisos-pos')?.textContent ?? '');
/** Lo que la caja guarda en el equipo (localStorage) con ese prefijo: { clave: texto }. */
const delEquipo = (page, prefijo) => page.evaluate((pre) => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(pre)).map((k) => [k, localStorage.getItem(k)])), prefijo);

/** Espera a que la caja muestre el turno bloqueado. @returns {Promise<boolean>} */
function hastaBloqueada(page, topeS) {
  return page.waitForSelector('#dlg-bloqueo[open]', { timeout: topeS * 1000 }).then(() => true, () => false);
}

/** Escribe el NIP en la pantalla de bloqueo. @returns {Promise<number>} milisegundos (Infinity si no desbloqueó) */
async function desbloquear(page) {
  const t = Date.now();
  await page.fill('#bloqueo-nip', c.EMPLEADA.nip);
  await page.press('#bloqueo-nip', 'Enter');
  try {
    await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 20000 });
    return Date.now() - t;
  } catch {
    return Infinity;
  }
}

async function esperarHasta(condicion, { topeS = 30, cadaMs = 250 } = {}) {
  const t = Date.now();
  for (;;) {
    const valor = await condicion();
    if (valor) return { valor, segundos: (Date.now() - t) / 1000 };
    if (Date.now() - t > topeS * 1000) return { valor: null, segundos: (Date.now() - t) / 1000 };
    await espera(cadaMs);
  }
}

const ventasEnServidor = async () => [...(await c.leerColeccion('ventas')).values()];
const vendidoTajin = async () => (await c.leerDoc('existencias/talbot__p-tajin'))?.vendidoTienda ?? 0;

(async () => {
  const v = c.verificador('sinred');
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo();
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarCatalogoDemo();
  // El Tajín tiene existencias contadas ayer en la tienda: cada venta saca una pieza. La Coca-Cola no tiene.
  const ayer = new Date(Date.now() - 86_400_000);
  await c.rest('PATCH', 'existencias/talbot__p-tajin', c.campos({
    tienda: 'talbot', producto: 'p-tajin', nombre: 'TAJIN CLASICO 142g', upc: null, plu: null, porPeso: false,
    enTienda: { cajas: null, porCaja: null, sueltas: 40, total: 40, contadoEn: ayer, contadoPor: c.EMPLEADA.codigo, contadoPorNombre: c.EMPLEADA.nombre },
    actualizadoEn: ayer, actualizadoPor: c.EMPLEADA.codigo, actualizadoPorNombre: c.EMPLEADA.nombre,
  }));
  await c.rest('PATCH', 'cajas/c1', c.campos(caja()));

  const red = await crearRed();
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'aguila-sinred-'));
  const errores = [];
  let { ctx, page } = await abrirPerfil(perfil, errores);
  const URL_CAJA = `${red.origen}/caja/`;
  try {
    // ================================================================ con internet
    await page.goto(URL_CAJA, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#pantalla-configurar:not([hidden])');
    await page.fill('#config-identificador', JEFA.correo);
    await page.fill('#config-secreto', JEFA.nip);
    await page.click('#config-entrar');
    await page.waitForSelector('#config-cajas:not([hidden]) button');
    await page.click('#config-cajas button:has-text("Caja 1")');
    await page.waitForSelector('#pantalla-acceso:not([hidden])');
    await page.fill('#acceso-nip', c.EMPLEADA.nip);
    await page.waitForSelector('dialog[open]');
    await abierto(page).locator('input').fill('150');
    await pulsarEnDialogo(page, 'Abrir turno');
    await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
    await espera(800);
    await vender(page, TAJIN);
    const primera = await esperarHasta(async () => (await ventasEnServidor()).length === 1 && (await vendidoTajin()) === 1, { topeS: 15 });
    v.ok('con internet: la venta llega al servidor y saca su pieza de las existencias', !!primera.valor && /^en-linea/.test(await barra(page)), await barra(page));
    const turnoId = (await c.leerDoc('cajas/c1')).turnoActual;

    const sw = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const guardados = [];
      for (const clave of await caches.keys()) {
        for (const peticion of await (await caches.open(clave)).keys()) guardados.push(new URL(peticion.url).pathname);
      }
      return { controla: !!navigator.serviceWorker.controller, config: guardados.includes('/js/config.js'), caja: guardados.includes('/caja/index.html') || guardados.includes('/caja/') };
    });
    v.ok('el service worker guarda la caja y también js/config.js (sin él no arranca sin red)', sw.controla && sw.config && sw.caja, JSON.stringify(sw));

    // El back office, abierto en otra pestaña de la misma computadora (su sesión es aparte de la de la caja).
    const oficina = await ctx.newPage();
    await oficina.goto(`${red.origen}/login.html`, { waitUntil: 'domcontentloaded' });
    await oficina.fill('#identificador', c.ADMIN.correo);
    await oficina.fill('#secreto', c.ADMIN.contrasena);
    await oficina.press('#secreto', 'Enter');
    await oficina.waitForSelector('#contenido:not([hidden])', { timeout: 20000 });
    await oficina.waitForFunction(() => document.getElementById('kpi-tickets')?.textContent?.trim() === '1', null, { timeout: 15000 });
    await oficina.close();
    await page.bringToFront();

    // ================================================================ hay wifi, pero no internet
    await red.poner('colgar');
    const ms2 = await vender(page, TAJIN);
    v.ok('con wifi y sin internet se sigue vendiendo al momento, con su recibo', ms2 < TOPE_VENTA_MS && (await impresiones(page)).length >= 3 && /-0002$/.test(await folioCobrado(page)), `${ms2} ms · ${await folioCobrado(page)}`);
    const sinServidor = await esperarHasta(async () => /^sin-conexion · Sin conexión · 1 por enviar$/.test(await barra(page)), { topeS: TOPE_BARRA_S });
    v.ok('la barra dice «Sin conexión · 1 por enviar» aunque la computadora siga viendo el wifi', !!sinServidor.valor && await enLinea(page), `${sinServidor.segundos.toFixed(1)} s · ${await barra(page)} · navigator.onLine=${await enLinea(page)}`);
    // Lo que esa venta saca de las existencias espera anotado en el equipo (sirve de molde más abajo).
    const plantillaSalida = JSON.parse((await delEquipo(page, 'aguila.pos.salidas.'))['aguila.pos.salidas.c1'] ?? '[]')[0];
    v.ok('lo que la venta saca de las existencias queda anotado en el equipo mientras no hay internet', plantillaSalida?.movimientos?.length === 1 && plantillaSalida.movimientos[0].producto === 'p-tajin', JSON.stringify(plantillaSalida ?? null));
    await page.click('#btn-bloquear');
    await page.waitForSelector('#dlg-bloqueo[open]');
    const msDesbloqueo = await desbloquear(page);
    v.ok('desbloquear no espera a la red: el NIP se comprueba en la computadora', msDesbloqueo < TOPE_DESBLOQUEO_MS, `${msDesbloqueo} ms`);

    // ---- vuelve el internet solo, con la caja abierta, y nadie le avisa al navegador: las conexiones
    // que tenía siguen mudas. La caja abre otras nuevas y lo pendiente se envía sin recargar nada.
    await red.poner('bien', { cerrarMudas: false });
    const vuelta = await esperarHasta(async () => (await ventasEnServidor()).length === 2 && (await vendidoTajin()) === 2 && /^en-linea · En línea$/.test(await barra(page)), { topeS: TOPE_ENVIO_S });
    v.ok(`al volver el internet la venta se envía sola en menos de ${TOPE_ENVIO_S} s, sale de las existencias una sola vez y la barra vuelve a «En línea»`, !!vuelta.valor,
      `${vuelta.segundos.toFixed(1)} s · ventas=${(await ventasEnServidor()).length} · tajín=${await vendidoTajin()} · ${await barra(page)}`);

    // ---- se va otra vez; ahora se recarga la caja y luego se apaga la computadora
    await red.poner('colgar');
    // La venta 3. Antes de cobrarla piden un descuento: lo autoriza un administrador y eso pasa por el
    // servidor, así que sin internet no se puede. El internet se acaba de ir y la caja todavía no lo
    // sabe (dice «En línea»): pregunta, y en vez de quedarse 30 s en «Comprobando…» lo dice pronto.
    await escanear(page, COCA);
    const barraAlPedir = await barra(page);
    const pedido3 = await descuentoSinInternet(page);
    v.ok(`pedir un descuento con el internet recién caído: la caja dice que para autorizar se necesita internet en menos de ${TOPE_AUTORIZAR_S} s, y el ticket sigue sin descuento`,
      pedido3.aviso && pedido3.segundos < TOPE_AUTORIZAR_S && pedido3.sinDescuento, `${pedido3.segundos.toFixed(1)} s · la barra decía «${barraAlPedir}»`);
    await abrirCobro(page);
    await page.keyboard.press('Enter');
    await esperarSinDialogo(page);
    await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 10000 });
    let t0 = Date.now();
    await page.reload({ waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    let abrio = await hastaBloqueada(page, 40);
    let seg = (Date.now() - t0) / 1000;
    v.ok(`recargar la caja con wifi y sin internet: abre bloqueada con su turno en menos de ${TOPE_ABRIR_SIN_INTERNET_S} s`, abrio && seg < TOPE_ABRIR_SIN_INTERNET_S, `${seg.toFixed(1)} s`);
    v.ok('y se desbloquea al momento', (await desbloquear(page)) < TOPE_DESBLOQUEO_MS);
    // La venta 4 (su folio se comprueba al final, en el servidor): la computadora se apaga con el
    // recibo imprimiéndose. La venta ya estaba en el disco: al prender sigue ahí, por enviar, y
    // también lo que saca de las existencias (es Tajín: al final tienen que haber salido 4).
    await escanear(page, TAJIN);
    // Otro descuento, ahora con la barra ya en «Sin conexión»: la caja ni pregunta, lo dice al momento.
    const sabiendo = await esperarHasta(async () => /^sin-conexion/.test(await barra(page)), { topeS: TOPE_BARRA_S });
    const pedido4 = await descuentoSinInternet(page);
    v.ok(`y con la barra ya en «Sin conexión», lo dice al momento (menos de ${TOPE_AUTORIZAR_SABIENDO_S} s)`,
      !!sabiendo.valor && pedido4.aviso && pedido4.segundos < TOPE_AUTORIZAR_SABIENDO_S && pedido4.sinDescuento, `${pedido4.segundos.toFixed(1)} s · ${await barra(page)}`);
    await abrirCobro(page);
    await apagarImprimiendo(ctx, page, () => page.keyboard.press('Enter'));
    ({ ctx, page } = await abrirPerfil(perfil, errores));
    t0 = Date.now();
    await page.goto(URL_CAJA, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    abrio = await hastaBloqueada(page, 40);
    seg = (Date.now() - t0) / 1000;
    v.ok(`apagar y prender la computadora sin internet: la caja abre bloqueada en menos de ${TOPE_ABRIR_SIN_INTERNET_S} s`, abrio && seg < TOPE_ABRIR_SIN_INTERNET_S, `${seg.toFixed(1)} s`);
    v.ok('y se desbloquea al momento (sin internet)', (await desbloquear(page)) < TOPE_DESBLOQUEO_MS);
    const pendientes = await esperarHasta(async () => /^sin-conexion · Sin conexión · 2 por enviar$/.test(await barra(page)), { topeS: TOPE_BARRA_S });
    v.ok('la venta que se estaba imprimiendo al apagarse no se perdió: la barra recuerda las 2 que siguen sin enviar, y su ticket no vuelve a la pantalla',
      !!pendientes.valor && (await lineasEnPantalla(page)) === 0, `${await barra(page)} · líneas en pantalla: ${await lineasEnPantalla(page)}`);
    await page.screenshot({ path: `${c.SALIDA}/sinred-sin-internet.png` });

    // La pantalla del cliente de la segunda pantalla es otra ventana de esta misma computadora: no pasa
    // por el servidor. La computadora se prendió sin internet y aun así abre (de la copia guardada) y
    // sigue a la caja.
    t0 = Date.now();
    const cliente = await ctx.newPage();
    await cliente.goto(`${red.origen}/caja/cliente.html`, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    const saludo = await cliente.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === '¡Bienvenido!', null, { timeout: 30000 }).then(() => true, () => false);
    seg = (Date.now() - t0) / 1000;
    v.ok(`la pantalla del cliente (segunda pantalla) abre sin internet en menos de ${TOPE_ABRIR_SIN_INTERNET_S} s, con la caja y quién atiende`,
      saludo && seg < TOPE_ABRIR_SIN_INTERNET_S && (await cliente.textContent('#caja')) === 'Caja 1' && (await cliente.textContent('#atiende')) === 'Le atiende María',
      `${seg.toFixed(1)} s · ${await cliente.textContent('#caja').catch(() => '')} · ${await cliente.textContent('#atiende').catch(() => '')}`);
    await page.bringToFront();

    // ================================================================ sin wifi
    await red.poner('rechazar');
    await ctx.setOffline(true);
    // La venta 5. Antes de cobrarla se copia lo que el equipo tenía guardado (el ticket con su
    // línea y el consecutivo): en un apagón el navegador puede no alcanzar a guardar lo último,
    // y al prender el equipo tendría esto, de antes del cobro.
    const t5 = Date.now();
    await prepararCobro(page, TAJIN);
    const antesDeCobrar = { ...(await delEquipo(page, 'aguila.pos.ticket.')), ...(await delEquipo(page, 'aguila.pos.folio.')) };
    await page.keyboard.press('Enter');
    await esperarSinDialogo(page);
    await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 10000 });
    const ms5 = Date.now() - t5;
    v.ok('sin wifi se sigue vendiendo al momento', ms5 < TOPE_VENTA_MS && /-0005$/.test(await folioCobrado(page)), `${ms5} ms · ${await folioCobrado(page)}`);
    const gracias = await cliente.waitForSelector('#vista-gracias:not([hidden])', { timeout: 10000 }).then(() => true, () => false);
    v.ok('y el cliente ve en su pantalla lo que pagó, sin internet', gracias && (await cliente.textContent('#g-total')) === '$5.65' && (await cliente.textContent('#g-pagos')) === 'Efectivo $5.65',
      `${await cliente.textContent('#g-total').catch(() => '')} · ${await cliente.textContent('#g-pagos').catch(() => '')}`);
    await cliente.close();
    await page.bringToFront();
    const ticket5 = JSON.parse(Object.values(await delEquipo(page, 'aguila.pos.ticket.'))[0] ?? 'null');
    v.ok('(preparación) el equipo tenía guardado el ticket con su línea y el consecutivo en 4', Object.keys(antesDeCobrar).length === 2
      && Object.entries(antesDeCobrar).every(([k, texto]) => (k.includes('.folio.') ? texto === '4' : JSON.parse(texto).lineas.length === 1)) && ticket5?.lineas.length === 0, JSON.stringify(Object.keys(antesDeCobrar)));
    await page.evaluate((guardado) => {
      for (const [clave, texto] of Object.entries(guardado)) localStorage.setItem(clave, texto);
    }, antesDeCobrar);
    t0 = Date.now();
    await page.reload({ waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    abrio = await hastaBloqueada(page, 30);
    seg = (Date.now() - t0) / 1000;
    v.ok(`recargar la caja sin wifi: abre bloqueada en menos de ${TOPE_ABRIR_SIN_WIFI_S} s`, abrio && seg < TOPE_ABRIR_SIN_WIFI_S, `${seg.toFixed(1)} s`);
    v.ok('y se desbloquea al momento (sin wifi)', (await desbloquear(page)) < TOPE_DESBLOQUEO_MS);
    const yaCobrado = await esperarHasta(async () => /ya se había cobrado/.test(await avisos(page)), { topeS: 5 });
    v.ok('si el equipo se quedó con el ticket de antes de cobrar, la caja ve que ya está cobrado: lo quita, lo avisa y deja la venta a la vista para reimprimir',
      !!yaCobrado.valor && (await lineasEnPantalla(page)) === 0 && /-0005$/.test(await folioCobrado(page)) && await page.isVisible('#ticket-cobrado'),
      `líneas: ${await lineasEnPantalla(page)} · ${await folioCobrado(page)} · ${(await avisos(page)).slice(0, 90)}`);

    // Lo mismo con un ticket en espera que ya se había cobrado: se recupera, pero no se cobra otra vez.
    const turnoDelTicket = JSON.parse(Object.values(antesDeCobrar).find((texto) => texto.startsWith('{'))).turno;
    await page.evaluate(({ ticket, turno }) => {
      localStorage.setItem('aguila.pos.espera.c1', JSON.stringify([{ id: 'eprueba', turno, guardadoEn: Date.now(), ticket: JSON.parse(ticket) }]));
    }, { ticket: Object.values(antesDeCobrar).find((texto) => texto.startsWith('{')), turno: turnoDelTicket });
    await page.click('#btn-nuevo-ticket');
    await page.keyboard.press('F6');
    await page.waitForSelector('dialog[open]');
    await abierto(page).locator('button', { hasText: 'Ticket de las' }).click();
    await esperarSinDialogo(page);
    const recuperado = await lineasEnPantalla(page);
    await page.keyboard.press('F10');
    const otraVez = await esperarHasta(async () => (await lineasEnPantalla(page)) === 0 && /-0005$/.test(await folioCobrado(page)), { topeS: 5 });
    v.ok('un ticket en espera que ya estaba cobrado se recupera, pero al cobrarlo la caja no lo cobra otra vez', recuperado === 1 && !!otraVez.valor && !(await page.isVisible('dialog[open] .pago')),
      `recuperado con ${recuperado} línea(s) · después: ${await lineasEnPantalla(page)} · ${await folioCobrado(page)}`);

    // El retiro: la computadora se apaga con el comprobante imprimiéndose, y se prende sin wifi.
    await page.keyboard.press('F9');
    await page.waitForSelector('dialog[open] .menu-funciones');
    await abierto(page).locator('.menu-funciones button', { hasText: 'Retiro de efectivo' }).click();
    await page.waitForSelector('dialog[open] #movimiento-monto');
    await page.fill('#movimiento-monto', '20');
    await apagarImprimiendo(ctx, page, () => pulsarEnDialogo(page, 'Registrar e imprimir'));
    ({ ctx, page } = await abrirPerfil(perfil, errores));
    await ctx.setOffline(true);
    t0 = Date.now();
    await page.goto(URL_CAJA, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    abrio = await hastaBloqueada(page, 30);
    seg = (Date.now() - t0) / 1000;
    v.ok(`apagar y prender la computadora sin wifi: abre bloqueada en menos de ${TOPE_ABRIR_SIN_WIFI_S} s`, abrio && seg < TOPE_ABRIR_SIN_WIFI_S, `${seg.toFixed(1)} s`);
    v.ok('y se desbloquea al momento (sin wifi, recién prendida)', (await desbloquear(page)) < TOPE_DESBLOQUEO_MS);
    // (Que el retiro no se perdió se ve en el corte Z, más abajo: sin él saldría un faltante de $20.)

    // El back office que tenía sesión: sin wifi abre con lo guardado, sin mandar a la página de entrada.
    const oficina2 = await ctx.newPage();
    await oficina2.goto(`${red.origen}/index.html`, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    const oficinaAbre = await oficina2.waitForSelector('#contenido:not([hidden])', { timeout: 15000 }).then(() => true, () => false);
    v.ok('el back office (ya con sesión) abre sin wifi con lo guardado en la computadora', oficinaAbre && /\/index\.html$/.test(oficina2.url()), oficina2.url());
    await oficina2.close();
    await page.bringToFront();

    // El cable o el wifi vuelven, pero el módem rechaza todo: la computadora cree que hay red.
    await ctx.setOffline(false);
    t0 = Date.now();
    await page.reload({ waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    abrio = await hastaBloqueada(page, 30);
    seg = (Date.now() - t0) / 1000;
    v.ok('recargar con la red conectada pero rechazando todo: también abre bloqueada en segundos', abrio && seg < TOPE_ABRIR_SIN_INTERNET_S, `${seg.toFixed(1)} s`);
    v.ok('y se desbloquea al momento (red que rechaza)', (await desbloquear(page)) < TOPE_DESBLOQUEO_MS);
    const ms6 = await vender(page, COCA);
    v.ok('la sexta venta del día, todavía sin internet: el consecutivo no se repite aunque el equipo se quedó con el de antes', ms6 < TOPE_VENTA_MS && /-0006$/.test(await folioCobrado(page)), `${ms6} ms · ${await folioCobrado(page)}`);
    v.ok('al servidor no ha llegado nada más: siguen las 2 primeras', (await ventasEnServidor()).length === 2, String((await ventasEnServidor()).length));

    // ================================================================ cerrar el turno sin internet y apagar
    await page.keyboard.press('F9');
    await page.waitForSelector('dialog[open] .menu-funciones');
    await abierto(page).locator('.menu-funciones button', { hasText: 'Cerrar turno' }).click();
    await page.waitForSelector('dialog[open]');
    await pulsarEnDialogo(page, 'Contar el efectivo');
    await page.waitForSelector('dialog[open] .conteo');
    // esperado: 150.00 + 4 × 5.65 (Tajín) + 2 × 2.25 (Coca-Cola) − 20.00 (retiro) = 157.10
    for (const [denominacion, cuantos] of [['10000', '1'], ['5000', '1'], ['500', '1'], ['200', '1'], ['10', '1']]) {
      await abierto(page).locator(`input[data-denominacion="${denominacion}"]`).fill(cuantos);
    }
    await pulsarEnDialogo(page, 'Continuar');
    await page.waitForSelector('dialog[open] #confirmar-nip');
    await page.fill('#confirmar-nip', c.EMPLEADA.nip);
    await pulsarEnDialogo(page, 'Cerrar turno');
    await page.waitForSelector('dialog[open] .resumen-turno', { timeout: 30000 });
    const z = (await impresiones(page)).at(-1) ?? '';
    v.ok('el corte Z se imprime sin internet, con las 6 ventas y el retiro que se imprimía al apagarse, y sin diferencia',
      /CIERRE DE TURNO \(Z\)/.test(z) && /Ventas \(tickets\)\s*6/.test(z) && /- Retiros\s*\$?20\.00/.test(z) && /157\.10/.test(z) && !/faltante|sobrante/i.test(z), z.replace(/\s+/g, ' ').slice(0, 200));
    await pulsarEnDialogo(page, 'Terminar');
    await page.waitForSelector('#pantalla-acceso:not([hidden])', { timeout: 20000 });
    const esperando = await esperarHasta(async () => (await page.isDisabled('#acceso-nip')) && /Quedan ventas o movimientos por enviar/.test(await page.textContent('#acceso-estado')), { topeS: 15 });
    v.ok('la caja se queda en «Enviando…» y avisa que no la apaguen: no se abre otro turno encima de lo que falta por enviar', !!esperando.valor, await page.textContent('#acceso-estado'));
    await page.screenshot({ path: `${c.SALIDA}/sinred-enviando.png` });
    v.ok('en el servidor el turno sigue abierto: todavía no sabe nada del cierre', (await c.leerDoc(`turnos/${turnoId}`))?.estado === 'abierto');

    // La apagan de todos modos. Al día siguiente hay internet y la prenden.
    await ctx.close();
    await red.poner('bien');
    ({ ctx, page } = await abrirPerfil(perfil, errores));
    await page.goto(URL_CAJA, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const lista = await esperarHasta(async () => (await page.isVisible('#pantalla-acceso')) && !(await page.isDisabled('#acceso-nip')), { topeS: 45 });
    v.ok('al prenderla con internet termina de enviar sola y queda lista para entrar', !!lista.valor, `${lista.segundos.toFixed(1)} s`);

    const todo = await esperarHasta(async () => (await ventasEnServidor()).length === 6 && (await vendidoTajin()) === 4 && (await c.leerDoc(`turnos/${turnoId}`))?.estado === 'cerrado', { topeS: 30 });
    const ventas = await ventasEnServidor();
    const folios = ventas.map((x) => x.folio).sort();
    v.ok('las 6 ventas están en el servidor, cada una una sola vez y con su folio consecutivo',
      ventas.length === 6 && new Set(folios).size === 6 && folios.every((f, i) => f.endsWith(`-000${i + 1}`)) && ventas.every((x) => x.turno === turnoId), folios.join(' '));
    const cerrado = await c.leerDoc(`turnos/${turnoId}`);
    const cajaLibre = await c.leerDoc('cajas/c1');
    v.ok('el turno quedó cerrado con las 6 ventas, sin diferencia, y la caja libre',
      cerrado?.estado === 'cerrado' && cerrado.resumen?.ventas === 6 && cerrado.efectivoContadoCentavos === 15710 && cerrado.diferenciaCentavos === 0 && cajaLibre.turnoActual === null,
      JSON.stringify({ estado: cerrado?.estado, ventas: cerrado?.resumen?.ventas, contado: cerrado?.efectivoContadoCentavos, diferencia: cerrado?.diferenciaCentavos, caja: cajaLibre.turnoActual }));
    const retiros = [...(await c.leerColeccion('movimientosCaja')).values()].filter((m) => m.tipo === 'retiro');
    v.ok('el retiro hecho sin wifi (y con la computadora apagándose al imprimirlo) también llegó, una sola vez', retiros.length === 1 && retiros[0].importeCentavos === 2000 && retiros[0].turno === turnoId, JSON.stringify(retiros.map((m) => m.importeCentavos)));
    v.ok('las 4 piezas de Tajín salieron de las existencias una sola vez cada una, también la de la venta que se imprimía al apagarse la computadora', !!todo.valor && (await vendidoTajin()) === 4, String(await vendidoTajin()));
    await espera(1500);
    v.ok('y no se repiten después', (await vendidoTajin()) === 4 && (await ventasEnServidor()).length === 6, `${await vendidoTajin()} · ${(await ventasEnServidor()).length}`);
    const enElEquipo = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aguila.pos.salidas.') || k.startsWith('aguila.pos.ticket.') || k.startsWith('aguila.pos.verificador.')));
    v.ok('en la computadora no queda nada pendiente de ese turno', (await enElEquipo()).length === 0, (await enElEquipo()).join(' '));

    // ================================================================ otro turno: el internet vuelve solo con la caja en «Enviando…»
    await page.fill('#acceso-nip', c.EMPLEADA.nip);
    await page.waitForSelector('dialog[open]');
    await abierto(page).locator('input').fill('100');
    await pulsarEnDialogo(page, 'Abrir turno');
    await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
    await espera(800);
    const turno2 = (await c.leerDoc('cajas/c1')).turnoActual;
    v.ok('con internet se abre el turno siguiente', !!turno2 && turno2 !== turnoId);
    await red.poner('colgar');
    // La venta 7. Antes, como si un primer cobro de este mismo ticket se hubiera quedado a medias (la
    // computadora se apagó entre pulsar Cobrar y guardar la venta): en el equipo quedó anotada su salida
    // de existencias, sin venta. Al cobrarlo de verdad la salida es una sola, y sale una sola vez.
    const t7 = Date.now();
    await prepararCobro(page, TAJIN);
    await page.evaluate((plantilla) => {
      const ticket = JSON.parse(localStorage.getItem('aguila.pos.ticket.c1'));
      localStorage.setItem('aguila.pos.salidas.c1', JSON.stringify([{ ...plantilla, venta: ticket.id, cuando: Date.now() - 60000 }]));
    }, plantillaSalida);
    await page.keyboard.press('Enter');
    await esperarSinDialogo(page);
    await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 10000 });
    const ms7 = Date.now() - t7;
    v.ok('la venta 7, otra vez sin internet', ms7 < TOPE_VENTA_MS && /-0007$/.test(await folioCobrado(page)), `${ms7} ms · ${await folioCobrado(page)}`);
    const salidas7 = await esperarHasta(async () => {
      const lista = JSON.parse((await delEquipo(page, 'aguila.pos.salidas.'))['aguila.pos.salidas.c1'] ?? '[]');
      return lista.length === 1 && lista[0].cuando > t7 ? lista : null;
    }, { topeS: 5 });
    v.ok('si un cobro anterior del mismo ticket se quedó a medias, su salida de existencias no se duplica: queda la del cobro bueno', !!salidas7.valor,
      (await delEquipo(page, 'aguila.pos.salidas.'))['aguila.pos.salidas.c1'] ?? 'nada');
    await page.keyboard.press('F9');
    await page.waitForSelector('dialog[open] .menu-funciones');
    await abierto(page).locator('.menu-funciones button', { hasText: 'Cerrar turno' }).click();
    await page.waitForSelector('dialog[open]');
    await pulsarEnDialogo(page, 'Contar el efectivo');
    await page.waitForSelector('dialog[open] .conteo');
    // esperado: 100.00 + 5.65 = 105.65
    for (const [denominacion, cuantos] of [['10000', '1'], ['500', '1'], ['25', '2'], ['10', '1'], ['5', '1']]) {
      await abierto(page).locator(`input[data-denominacion="${denominacion}"]`).fill(cuantos);
    }
    await pulsarEnDialogo(page, 'Continuar');
    await page.waitForSelector('dialog[open] #confirmar-nip');
    await page.fill('#confirmar-nip', c.EMPLEADA.nip);
    await pulsarEnDialogo(page, 'Cerrar turno');
    await page.waitForSelector('dialog[open] .resumen-turno', { timeout: 30000 });
    await pulsarEnDialogo(page, 'Terminar');
    await esperarHasta(async () => (await page.isVisible('#pantalla-acceso')) && (await page.isDisabled('#acceso-nip')) && /Quedan ventas o movimientos por enviar/.test(await page.textContent('#acceso-estado')), { topeS: 20 });
    await red.poner('bien', { cerrarMudas: false });
    const sola = await esperarHasta(async () => (await page.isVisible('#pantalla-acceso')) && !(await page.isDisabled('#acceso-nip')), { topeS: TOPE_ENVIO_S + 15 });
    const cerrado2 = await esperarHasta(async () => (await c.leerDoc(`turnos/${turno2}`))?.estado === 'cerrado' && (await ventasEnServidor()).length === 7 && (await vendidoTajin()) === 5, { topeS: 15 });
    v.ok('en «Enviando…», cuando el internet vuelve solo la caja termina de enviar sin que nadie la recargue y queda lista', !!sola.valor && !!cerrado2.valor,
      `${sola.segundos.toFixed(1)} s · ventas=${(await ventasEnServidor()).length} · tajín=${await vendidoTajin()} · turno=${(await c.leerDoc(`turnos/${turno2}`))?.estado}`);
    v.ok('y la caja queda libre, sin nada pendiente en la computadora', (await c.leerDoc('cajas/c1')).turnoActual === null && (await enElEquipo()).length === 0, (await enElEquipo()).join(' '));

    // ================================================================ entrar sin internet
    // Entrar (y abrir un turno) sí necesita internet. Con wifi pero sin internet la caja no se queda
    // 40 s en «Entrando…»: pregunta si el servidor contesta y lo dice pronto. Al volver, se entra normal.
    await red.poner('colgar');
    t0 = Date.now();
    await page.fill('#acceso-nip', c.EMPLEADA.nip);
    const sinEntrar = await page.waitForFunction(() => /para entrar se necesita internet/.test(document.getElementById('acceso-mensaje')?.textContent ?? ''), null, { timeout: 60000 }).then(() => true, () => false);
    seg = (Date.now() - t0) / 1000;
    const libre = await page.waitForFunction(() => !document.getElementById('acceso-nip').disabled, null, { timeout: 3000 }).then(() => true, () => false);
    v.ok(`entrar con wifi y sin internet: la caja dice que para entrar se necesita internet en menos de ${TOPE_ENTRAR_S} s, y vuelve a aceptar el NIP`,
      sinEntrar && seg < TOPE_ENTRAR_S && libre, `${seg.toFixed(1)} s · ${await page.textContent('#acceso-mensaje')} · acepta el NIP: ${libre}`);
    // Vuelve el internet y se intenta enseguida: Firestore todavía está esperando para reconectar, y
    // aun así se entra al primer intento (la caja abre conexiones nuevas antes de darse por vencida).
    await red.poner('bien');
    t0 = Date.now();
    await page.fill('#acceso-nip', c.EMPLEADA.nip);
    const entra = await Promise.race([
      page.waitForSelector('dialog[open] input', { timeout: 30000 }).then(() => 'fondo', () => 'nada'),
      page.waitForSelector('#acceso-mensaje:not([hidden])', { timeout: 30000 }).then(() => 'mensaje', () => 'nada'),
    ]);
    seg = (Date.now() - t0) / 1000;
    v.ok(`y recién vuelto el internet se entra al primer intento, en menos de ${TOPE_ENTRAR_S} s (pide el fondo para abrir el turno)`, entra === 'fondo' && seg < TOPE_ENTRAR_S,
      `${seg.toFixed(1)} s · ${entra}${entra === 'mensaje' ? ` · ${await page.textContent('#acceso-mensaje')}` : ''}`);
    await page.keyboard.press('Escape');
    await esperarSinDialogo(page);
  } finally {
    await ctx.close().catch(() => {});
    await red.cerrar().catch(() => {});
    fs.rmSync(perfil, { recursive: true, force: true });
  }
  v.terminar(errores);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
