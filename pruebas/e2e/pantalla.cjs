/**
 * Pantalla del cliente en la segunda pantalla de la caja (Windows con dos
 * pantallas, «Extender»): al abrirse la caja, la abre sola en la otra
 * pantalla; con la primera tecla de quien cobra se pone a pantalla completa
 * (la caja le presta ese gesto); lo que se escanee mientras ella tiene el
 * teclado llega a la caja; recargar la caja no abre otra; se puede apagar.
 * Con las ventanas emergentes bloqueadas o sin permiso para colocar ventanas,
 * la caja lo dice y deja el botón «Pantalla del cliente» en la barra.
 *
 * Chromium emula las dos pantallas con --screen-info: la de la caja (1280×800)
 * y, a su derecha, la del cliente (1024×600).
 *
 * Ojo: cada evaluate de Playwright (también waitForSelector, textContent…)
 * cuenta como un gesto en esa página durante 5 s (Runtime.callFunctionOn con
 * userGesture). Para probar lo que pasa SIN gesto (la pantalla completa
 * prestada, la ventana emergente bloqueada), antes se deja esa página
 * SIN_GESTO_MS sin tocar.
 */
const fs = require('node:fs');
const { chromium } = require('playwright');
const c = require('./comun.cjs');

const DOS_PANTALLAS = '--screen-info={0,0 1280x800}{1280,0 1024x600}';
const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const SIN_GESTO_MS = 6000;
const espera = (ms) => new Promise((r) => { setTimeout(r, ms); });

const abierto = (page) => page.locator('dialog[open]').last();
const pulsarEnDialogo = (page, texto) => abierto(page).locator('.dlg__pie button', { hasText: texto }).click();

/**
 * El permiso de colocar ventanas en otras pantallas (Playwright no lo conoce:
 * va por CDP), como si se hubiera tocado «Permitir» o «Bloquear». La sesión de
 * CDP se queda abierta: al cerrarla, Chromium olvida el permiso.
 */
async function permisoColocarVentanas(browser, ajuste) {
  browser.__cdp ??= await browser.newBrowserCDPSession();
  const { browserContextIds } = await browser.__cdp.send('Target.getBrowserContexts');
  for (const browserContextId of browserContextIds) {
    await browser.__cdp.send('Browser.setPermission', { permission: { name: 'window-management' }, setting: ajuste, origin: c.BASE, browserContextId });
  }
}

/** Una computadora de caja: contexto sin tamaño fijo (la ventana es de la pantalla), con errores capturados. */
async function computadora(browser, errores, nombre) {
  const ctx = await browser.newContext({ viewport: null });
  await ctx.addInitScript(() => { window.print = () => {}; });
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => errores.push(`[${nombre}] ${e.message}`));
    p.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|Could not reach Cloud Firestore backend/.test(m.text())) errores.push(`[${nombre}] ${m.text().slice(0, 200)}`);
    });
    p.on('dialog', (d) => d.accept());
  });
  return ctx;
}

/** El administrador entra en una computadora sin asignar y ve las cajas. */
async function entrarParaAsignar(page) {
  await page.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#pantalla-configurar:not([hidden])');
  await page.fill('#config-identificador', JEFA.correo);
  await page.fill('#config-secreto', JEFA.nip);
  await page.click('#config-entrar');
  await page.waitForSelector('#config-cajas:not([hidden]) button');
}

const dondeEsta = (p) => p.evaluate(() => ({ x: screenX, y: screenY, ancho: outerWidth, alto: outerHeight, completa: !!document.fullscreenElement }));
const aPantallaCompleta = (p, si = true) => p.waitForFunction((s) => !!document.fullscreenElement === s, si, { timeout: 10000 });
const avisos = (page) => page.locator('#avisos-pos').innerText();

/** Sale de pantalla completa y deja la pantalla del cliente sin gesto propio. */
async function salirDePantallaCompleta(cliente) {
  await cliente.evaluate(() => document.exitFullscreen());
  await aPantallaCompleta(cliente, false);
  await espera(SIN_GESTO_MS);
}

(async () => {
  const v = c.verificador('pantalla');
  const errores = [];
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.rest('PATCH', 'stores/talbot', c.campos({ nombre: 'El Águila Market', direccion: '42 Erie St S, Leamington ON N8H 3A9', activo: true }));
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo();
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarCatalogoDemo();
  await c.rest('PATCH', 'cajas/c1', c.campos({
    nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true, turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
    actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo,
  }));

  // ---- 1) Con los dos permisos del sitio: se abre sola en la otra pantalla
  // (Playwright lanza Chromium con --disable-popup-blocking: las ventanas emergentes están permitidas.)
  const browser = await c.abrirNavegador({ args: [DOS_PANTALLAS] });
  const ctx = await computadora(browser, errores, 'caja');
  await permisoColocarVentanas(browser, 'granted');
  const page = await ctx.newPage();
  await entrarParaAsignar(page);
  v.ok('la computadora tiene dos pantallas (extendida)', await page.evaluate(() => screen.isExtended === true));
  const [cliente] = await Promise.all([
    ctx.waitForEvent('page', { timeout: 20000 }),
    page.click('#config-cajas button:has-text("Caja 1")'),
  ]);
  await page.waitForSelector('#pantalla-acceso:not([hidden])');
  await cliente.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === 'Caja cerrada', null, { timeout: 15000 });
  const donde = await dondeEsta(cliente);
  v.ok('al abrirse la caja, la pantalla del cliente se abre sola, en la otra pantalla y de su tamaño',
    /\/caja\/cliente\.html$/.test(cliente.url()) && donde.x === 1280 && donde.y === 0 && donde.ancho === 1024 && donde.alto === 600 && !donde.completa, JSON.stringify(donde));
  v.ok('la caja se queda en su pantalla y no muestra el botón «Pantalla del cliente»',
    (await page.evaluate(() => screenX)) < 1280 && await page.isHidden('#btn-cliente') && ctx.pages().length === 2);

  // ---- 2) Sola no puede ponerse a pantalla completa; la primera tecla de quien cobra (su NIP) se la presta
  await espera(SIN_GESTO_MS);
  await page.click('#acceso-nip');
  await page.keyboard.type(c.EMPLEADA.nip, { delay: 30 });
  await aPantallaCompleta(cliente);
  const completa = await dondeEsta(cliente);
  v.ok('con la primera tecla en la caja, la pantalla del cliente se pone a pantalla completa en su pantalla (y la caja no)',
    completa.completa && completa.x === 1280 && completa.ancho === 1024 && completa.alto === 600 && !(await page.evaluate(() => !!document.fullscreenElement)), JSON.stringify(completa));
  await page.waitForSelector('dialog[open]');
  await abierto(page).locator('input').fill('150');
  await pulsarEnDialogo(page, 'Abrir turno');
  await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
  await cliente.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === '¡Bienvenido!', null, { timeout: 15000 });
  v.ok('el NIP abrió el turno y la pantalla del cliente da la bienvenida', (await cliente.textContent('#atiende')) === 'Le atiende María');
  await cliente.screenshot({ path: `${c.SALIDA}/pantalla-cliente-sola.png` });

  // ---- 3) Si la pantalla del cliente tiene el teclado, lo escaneado llega a la caja (y no abre otra ventana)
  await cliente.keyboard.type('633148100013', { delay: 5 });
  await cliente.keyboard.press('Enter');
  await page.waitForFunction(() => /CLASICO/.test(document.getElementById('ticket-lineas')?.textContent ?? ''), null, { timeout: 15000 });
  await cliente.waitForFunction(() => document.getElementById('t-articulos')?.textContent === '1', null, { timeout: 15000 });
  v.ok('un código escaneado con la pantalla del cliente activa se agrega en la caja',
    (await page.textContent('#tot-total')) === '$5.64' && (await cliente.textContent('#t-total')) === '$5.64', await page.textContent('#tot-total'));
  v.ok('le devuelve el teclado a la caja sin abrir otra ventana ni recargarla',
    ctx.pages().length === 2 && /\/caja\/$/.test(page.url()) && (await page.textContent('#entrada-texto')) === '');
  // El teclado numérico con Bloq Num apagado (Playwright lo manda así: Numpad2 es «ArrowDown» y el punto no trae
  // carácter) llega a la caja como números: antes el 2 movía la selección y el punto (Supr) anulaba la línea.
  for (const tecla of ['Numpad4', 'Numpad2', 'NumpadDecimal']) await cliente.keyboard.press(tecla);
  await page.waitForFunction(() => document.getElementById('entrada-texto')?.textContent === '42.', null, { timeout: 10000 }).catch(() => {});
  v.ok('el teclado numérico (Bloq Num apagado) tecleado con la pantalla del cliente activa llega a la caja como números',
    (await page.textContent('#entrada-texto')) === '42.' && (await page.locator('#ticket-lineas .linea').count()) === 1, await page.textContent('#entrada-texto'));
  await cliente.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('entrada-texto')?.textContent === '', null, { timeout: 10000 });
  // F12 en la pantalla del cliente: se cancela (el navegador no abre las herramientas de desarrollo) y no pasa a la caja.
  // Primero se deja puesto quien escucha (y se espera a que esté): si la tecla llegara antes, nadie la vería
  // y la prueba se quedaría esperando para siempre.
  await cliente.evaluate(() => {
    window.__f12 = new Promise((listo) => {
      window.addEventListener('keydown', (e) => setTimeout(() => listo(e.defaultPrevented), 0), { once: true, capture: true });
    });
  });
  await cliente.keyboard.press('F12');
  const f12 = await Promise.race([cliente.evaluate(() => window.__f12), espera(10000).then(() => 'la tecla no llegó a la página')]);
  v.ok('F12 en la pantalla del cliente no llega al navegador ni a la caja', f12 === true && (await page.locator('dialog[open]').count()) === 0 && (await page.textContent('#entrada-texto')) === '', String(f12));
  v.ok('y ahí tampoco se abre el menú del botón derecho',
    await cliente.evaluate(() => !document.body.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))));

  // ---- 4) Si sale de pantalla completa, la siguiente tecla de la caja la regresa
  await salirDePantallaCompleta(cliente);
  await page.keyboard.press('7');
  await page.keyboard.press('Backspace');
  await aPantallaCompleta(cliente);
  v.ok('si deja la pantalla completa, la siguiente tecla en la caja la regresa', (await dondeEsta(cliente)).completa);

  // ---- 5) Aviso cuando la caja no tiene el teclado
  await page.evaluate(() => {
    document.hasFocus = () => false;
    window.dispatchEvent(new Event('blur'));
  });
  await page.waitForSelector('#aviso-teclado:not([hidden])', { timeout: 5000 });
  v.ok('si otra ventana tiene el teclado, la caja lo avisa en grande',
    (await page.textContent('#aviso-teclado')) === 'La caja no tiene el teclado: toca la pantalla de la caja antes de escanear.');
  await page.screenshot({ path: `${c.SALIDA}/pantalla-sin-teclado.png` });
  // Si justo entonces sale un ticket, el aviso no se imprime encima.
  await page.emulateMedia({ media: 'print' });
  const avisoAlImprimir = await page.$eval('#aviso-teclado', (e) => getComputedStyle(e).display);
  await page.emulateMedia({ media: 'screen' });
  v.ok('el aviso no sale en el ticket impreso', avisoAlImprimir === 'none', avisoAlImprimir);
  await page.evaluate(() => {
    document.hasFocus = () => true;
    window.dispatchEvent(new Event('focus'));
  });
  await page.waitForSelector('#aviso-teclado', { state: 'hidden', timeout: 5000 });
  v.ok('y el aviso se va al recuperarlo', true);

  // ---- 6) Recargar la caja no abre otra pantalla del cliente, y sigue prestándole el gesto
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 20000 });
  await espera(3000);
  v.ok('al recargar la caja, ve que la pantalla del cliente ya está abierta y no abre otra', ctx.pages().length === 2 && await page.isHidden('#btn-cliente'));
  // El NIP para desbloquear, tecleado con la pantalla del cliente activa: llega al campo de la caja.
  await cliente.keyboard.type(c.EMPLEADA.nip, { delay: 5 });
  v.ok('lo tecleado en la pantalla del cliente llega al campo con el foco en la caja', (await page.inputValue('#bloqueo-nip')) === c.EMPLEADA.nip);
  await cliente.keyboard.press('Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  v.ok('y su Enter desbloquea la caja', ctx.pages().length === 2);
  await salirDePantallaCompleta(cliente);
  await page.keyboard.press('7');
  await page.keyboard.press('Backspace');
  await aPantallaCompleta(cliente);
  v.ok('después de recargar, la siguiente tecla de la caja también la pone a pantalla completa', true);

  // ---- 7) «Pantalla del cliente» (Más funciones): dice cómo está y se puede apagar en esta computadora
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Pantalla del cliente' }).click();
  await page.waitForFunction(() => /^Lista/.test(document.getElementById('estado-cliente-sola')?.textContent ?? ''), null, { timeout: 10000 });
  v.ok('el diálogo dice que se abre sola y que ya está abierta',
    await page.isChecked('#cliente-sola') && (await page.textContent('#estado-cliente-sola')) === 'Lista: la pantalla del cliente está abierta en esta computadora.');
  await page.screenshot({ path: `${c.SALIDA}/pantalla-dialogo.png` });
  await page.uncheck('#cliente-sola');
  await page.waitForFunction(() => /^Apagado/.test(document.getElementById('estado-cliente-sola')?.textContent ?? ''));
  v.ok('apagarla se guarda en esta computadora', (await page.evaluate(() => localStorage.getItem('aguila.caja.clienteSola'))) === 'no');
  await pulsarEnDialogo(page, 'Volver');
  await cliente.close({ runBeforeUnload: true });
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 20000 });
  await espera(3000);
  v.ok('apagada, la caja ya no la abre sola (ni muestra el botón)', ctx.pages().length === 1 && await page.isHidden('#btn-cliente'));
  await page.fill('#bloqueo-nip', c.EMPLEADA.nip);
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  // Abrirla con el botón del diálogo: se abre donde el navegador quiera y la caja la lleva a la otra pantalla.
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Pantalla del cliente' }).click();
  await page.waitForSelector('#cliente-sola');
  const [otra] = await Promise.all([ctx.waitForEvent('page'), pulsarEnDialogo(page, 'Abrir en esta computadora')]);
  await otra.waitForFunction(() => screenX === 1280 && outerWidth === 1024, null, { timeout: 10000 }).catch(() => {});
  const dondeOtra = await dondeEsta(otra);
  v.ok('«Abrir en esta computadora» la lleva a la otra pantalla', dondeOtra.x === 1280 && dondeOtra.ancho === 1024, JSON.stringify(dondeOtra));
  await ctx.close();
  await browser.close();

  // ---- 8) Un navegador que bloquea las ventanas emergentes, como Chrome o Edge recién instalados:
  // el mismo Chromium completo, sin el --disable-popup-blocking que le pone Playwright.
  const completo = process.env.CHROMIUM_E2E || (fs.existsSync(chromium.executablePath()) ? chromium.executablePath() : '/opt/pw-browsers/chromium');
  const estricto = await chromium.launch({ executablePath: completo, args: [DOS_PANTALLAS], ignoreDefaultArgs: ['--disable-popup-blocking'] });
  const ctx2 = await computadora(estricto, errores, 'caja estricta');
  await permisoColocarVentanas(estricto, 'denied'); // tocaron «Bloquear» cuando el navegador lo preguntó
  const caja2 = await ctx2.newPage();
  await entrarParaAsignar(caja2);
  await caja2.click('#config-cajas button:has-text("Caja 1")');
  await caja2.waitForSelector('#pantalla-acceso:not([hidden])');
  await caja2.waitForSelector('#btn-cliente:not([hidden])', { timeout: 20000 });
  v.ok('con la «Administración de ventanas» bloqueada, dice dónde permitirla y deja el botón «Pantalla del cliente» en la barra',
    ctx2.pages().length === 1 && /este sitio tiene bloqueada la «Administración de ventanas»/.test(await avisos(caja2)), await avisos(caja2));
  // Ya con ese permiso, la caja se abre sin que nadie la toque (como al encender la computadora).
  await permisoColocarVentanas(estricto, 'granted');
  await espera(SIN_GESTO_MS);
  await caja2.reload({ waitUntil: 'domcontentloaded' });
  await espera(9000); // sin tocarla: el navegador no la deja abrir ventanas
  v.ok('con las ventanas emergentes bloqueadas, la caja no la puede abrir sola', ctx2.pages().length === 1, `${ctx2.pages().length} ventanas`);
  v.ok('y dice cómo permitirlas y deja el botón',
    await caja2.isVisible('#btn-cliente') && /bloquea las ventanas emergentes de este sitio/.test(await avisos(caja2)), await avisos(caja2));
  await caja2.screenshot({ path: `${c.SALIDA}/pantalla-emergentes-bloqueadas.png` });
  const [cliente2] = await Promise.all([ctx2.waitForEvent('page', { timeout: 15000 }), caja2.click('#btn-cliente')]);
  await cliente2.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === 'Caja cerrada', null, { timeout: 15000 });
  const donde2 = await dondeEsta(cliente2);
  v.ok('el botón la abre (con el toque sí se puede) directo en la otra pantalla, y se oculta',
    donde2.x === 1280 && donde2.ancho === 1024 && await caja2.isHidden('#btn-cliente'), JSON.stringify(donde2));
  await espera(SIN_GESTO_MS);
  await caja2.click('#acceso-nip');
  await caja2.keyboard.press('1');
  await aPantallaCompleta(cliente2);
  v.ok('y con la siguiente tecla se pone a pantalla completa', (await dondeEsta(cliente2)).completa);
  await estricto.close();

  v.terminar(errores);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
