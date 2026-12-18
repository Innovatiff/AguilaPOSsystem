/**
 * El teclado de la caja (js/teclado-caja.js).
 *
 * 1. Las teclas de función que el navegador se queda (F12 abre las herramientas de
 *    desarrollo en otra ventana, F1 la ayuda, F10 el menú…) se cancelan en todas las
 *    pantallas de la caja: ya no le quitan el teclado. F5 y F11 se dejan.
 * 2. El teclado numérico vale con Bloq Num apagado: entrar con el NIP, el fondo, un
 *    código, la cantidad, el monto del cobro y desbloquear, todo desde el teclado
 *    numérico. Playwright manda NumpadN como llega con Bloq Num apagado (Numpad1 es
 *    «End», Numpad2 «ArrowDown», NumpadDecimal no trae carácter).
 * 3. El menú del botón derecho (en una pantalla táctil sale al dejar el dedo) no se
 *    abre, salvo al configurar la computadora.
 *
 * Que el navegador de verdad no hace nada con una tecla cancelada (y que sin
 * cancelarla F12 se lleva el teclado) se comprobó aparte con teclas reales del
 * sistema: las que manda Playwright nunca llegan a los atajos del navegador.
 */
const c = require('./comun.cjs');

const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const TAJIN = '633148100013';

const abierto = (page) => page.locator('dialog[open]').last();
const sinDialogo = (page) => page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
const lineas = (page) => page.locator('#ticket-lineas .linea').count();
const entrada = (page) => page.textContent('#entrada-texto');

/** Pulsa una tecla y dice si la página la canceló (lo que ve el navegador al terminar de repartirla). */
async function pulsar(page, tecla) {
  await page.evaluate(() => { window.__teclas.length = 0; });
  await page.keyboard.press(tecla);
  await page.waitForFunction(() => window.__teclas.length > 0 && window.__teclas.every((t) => t.cancelada !== null), null, { timeout: 5000 });
  return page.evaluate(() => window.__teclas[0]);
}
const cancelada = async (page, tecla) => (await pulsar(page, tecla)).cancelada === true;
async function todasCanceladas(page, teclas) {
  const fallan = [];
  for (const tecla of teclas) if (!(await cancelada(page, tecla))) fallan.push(tecla);
  return fallan;
}
async function ningunaCancelada(page, teclas) {
  const fallan = [];
  for (const tecla of teclas) if (await cancelada(page, tecla)) fallan.push(tecla);
  return fallan;
}
/** Teclea dígitos (y el punto) en el teclado numérico, como llegan con Bloq Num apagado. */
async function numerico(page, texto) {
  for (const caracter of texto) await page.keyboard.press(caracter === '.' ? 'NumpadDecimal' : `Numpad${caracter}`, { delay: 5 });
}
/** ¿La página cancela el menú del botón derecho sobre ese elemento? */
const menuCancelado = (page, selector) => page.evaluate((s) => {
  const nodo = (s && document.querySelector(s)) || document.body;
  return !nodo.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
}, selector);

const DEL_NAVEGADOR = ['F12', 'F1', 'F3', 'F6', 'F7', 'F10'];

(async () => {
  const v = c.verificador('teclado');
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

  const browser = await c.abrirNavegador();
  const { ctx, page, errores } = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.print = () => {};
    // Antes que cualquier listener de la página (captura en window, puesto primero): ve todas las teclas,
    // también las que la página detiene, y anota cómo quedaron cuando terminó de repartirse cada una.
    window.__teclas = [];
    window.addEventListener('keydown', (e) => {
      const dato = { key: e.key, code: e.code, cancelada: null };
      window.__teclas.push(dato);
      setTimeout(() => { dato.cancelada = e.defaultPrevented; }, 0);
    }, true);
  });

  // ---- 1) Sin asignar (configurar la computadora)
  await page.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#pantalla-configurar:not([hidden])');
  await page.click('#config-identificador');
  let fallan = await todasCanceladas(page, DEL_NAVEGADOR);
  v.ok('al configurar la computadora, F12, F1, F3, F6, F7 y F10 no llegan al navegador', fallan.length === 0, fallan.join(' '));
  fallan = await ningunaCancelada(page, ['F5', 'F11', 'Control+Shift+I', 'Control+F12', 'Alt+F4', 'a', 'Enter']);
  v.ok('F5 (recargar), F11 (pantalla completa), Ctrl+Mayús+I y lo que lleva Ctrl o Alt se dejan', fallan.length === 0, fallan.join(' '));
  await page.fill('#config-identificador', '');
  await numerico(page, '2026');
  v.ok('el teclado numérico con Bloq Num apagado escribe números también aquí', (await page.inputValue('#config-identificador')) === '2026', await page.inputValue('#config-identificador'));
  v.ok('al configurar se deja el menú del botón derecho (para pegar el código)', !(await menuCancelado(page, '#config-identificador')));
  await page.fill('#config-identificador', JEFA.correo);
  await page.fill('#config-secreto', JEFA.nip);
  await page.click('#config-entrar');
  await page.waitForSelector('#config-cajas:not([hidden]) button');
  await page.click('#config-cajas button:has-text("Caja 1")');
  await page.waitForSelector('#pantalla-acceso:not([hidden])');

  // ---- 2) Acceso: el NIP desde el teclado numérico
  await page.click('#acceso-nip');
  fallan = await todasCanceladas(page, DEL_NAVEGADOR);
  v.ok('en la pantalla de acceso tampoco llegan al navegador', fallan.length === 0, fallan.join(' '));
  v.ok('F12 no deja nada escrito ni cambia de pantalla', (await page.inputValue('#acceso-nip')) === '' && await page.isVisible('#pantalla-acceso'));
  v.ok('en la caja no se abre el menú del botón derecho', await menuCancelado(page, '#acceso-nip') && await menuCancelado(page, null));
  const primera = await pulsar(page, `Numpad${c.EMPLEADA.nip[0]}`);
  v.ok('Playwright manda el teclado numérico como con Bloq Num apagado (sin número), y la caja lo cancela para que no mueva el cursor',
    primera.code === `Numpad${c.EMPLEADA.nip[0]}` && primera.key !== c.EMPLEADA.nip[0] && primera.cancelada === true, JSON.stringify(primera));
  await numerico(page, c.EMPLEADA.nip.slice(1, 5));
  v.ok('el NIP se escribe con el teclado numérico aunque Bloq Num esté apagado', (await page.inputValue('#acceso-nip')) === c.EMPLEADA.nip.slice(0, 5), await page.inputValue('#acceso-nip'));
  await numerico(page, c.EMPLEADA.nip[5]);
  await page.waitForSelector('dialog[open]', { timeout: 20000 });
  v.ok('con el sexto dígito entra y pide el fondo', /Fondo inicial/.test(await abierto(page).locator('h2').textContent()));

  // ---- 3) El fondo, con punto decimal y Enter del teclado numérico
  const campoFondo = abierto(page).locator('input');
  await numerico(page, '150.5');
  v.ok('el fondo se escribe con el teclado numérico, punto incluido', (await campoFondo.inputValue()) === '150.5', await campoFondo.inputValue());
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  fallan = await todasCanceladas(page, ['F12', 'F1', 'F10']);
  v.ok('con un diálogo abierto, F12 tampoco llega al navegador (antes se dejaba pasar)', fallan.length === 0 && (await campoFondo.inputValue()) === '150', `${fallan.join(' ')} · ${await campoFondo.inputValue()}`);
  await page.keyboard.press('NumpadEnter');
  await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
  const turnoId = (await c.leerDoc('cajas/c1')).turnoActual;
  v.ok('el Enter del teclado numérico abre el turno con $150.00', (await c.leerDoc(`turnos/${turnoId}`))?.fondoInicialCentavos === 15000);

  // ---- 4) Venta: código, cantidad y punto desde el teclado numérico
  await sinDialogo(page);
  fallan = await todasCanceladas(page, ['F12']);
  v.ok('en la venta, F12 se cancela y no abre nada', fallan.length === 0 && (await page.locator('dialog[open]').count()) === 0 && (await entrada(page)) === '');
  v.ok('F11 se deja', !(await cancelada(page, 'F11')));
  await numerico(page, TAJIN);
  v.ok('un código tecleado en el teclado numérico se ve en la entrada', (await entrada(page)) === TAJIN, await entrada(page));
  await page.keyboard.press('NumpadEnter');
  await page.waitForFunction(() => /CLASICO/.test(document.getElementById('ticket-lineas')?.textContent ?? ''), null, { timeout: 15000 });
  v.ok('y con su Enter se agrega el producto', (await page.textContent('#tot-total')) === '$5.64' && (await lineas(page)) === 1, await page.textContent('#tot-total'));

  // Con la línea elegida: antes el punto (Supr) la anulaba y 2 y 8 (flechas) movían la selección.
  await page.click('#ticket-lineas .linea');
  await numerico(page, '.');
  v.ok('el punto del teclado numérico ya no anula la línea: escribe un punto', (await lineas(page)) === 1 && (await entrada(page)) === '.', `${await lineas(page)} líneas · «${await entrada(page)}»`);
  await numerico(page, '28');
  v.ok('2 y 8 escriben 2 y 8 (antes movían la selección del ticket)', (await entrada(page)) === '.28', await entrada(page));
  await page.keyboard.press('Escape');
  v.ok('Esc limpia la entrada', (await entrada(page)) === '');

  // 3 × el mismo código, todo en el teclado numérico (× es su tecla de multiplicar).
  await numerico(page, '3');
  await page.keyboard.press('NumpadMultiply');
  await numerico(page, TAJIN);
  await page.keyboard.press('NumpadEnter');
  await page.waitForFunction(() => document.getElementById('tot-total')?.textContent === '$22.55', null, { timeout: 15000 }).catch(() => {});
  v.ok('cantidad × código desde el teclado numérico: 4 piezas', (await page.textContent('#tot-total')) === '$22.55', await page.textContent('#tot-total'));

  // Las teclas de verdad siguen haciendo lo suyo: flechas y Supr.
  const antes = await lineas(page);
  await page.click('#ticket-lineas .linea >> nth=0');
  await page.keyboard.press('Delete');
  await page.waitForFunction((n) => document.querySelectorAll('#ticket-lineas .linea').length === n - 1, antes, { timeout: 10000 }).catch(() => {});
  v.ok('la tecla Supr de verdad sigue anulando la línea elegida (las 4 piezas iban en una línea)', antes === 1 && (await lineas(page)) === 0, `${antes} → ${await lineas(page)}`);
  await numerico(page, '4');
  await page.keyboard.press('NumpadMultiply');
  await numerico(page, TAJIN);
  await page.keyboard.press('NumpadEnter');
  await page.waitForFunction(() => document.getElementById('tot-total')?.textContent === '$22.55', null, { timeout: 15000 }).catch(() => {});
  v.ok('y se vuelve a agregar con el teclado numérico', (await page.textContent('#tot-total')) === '$22.55', await page.textContent('#tot-total'));

  // ---- 5) Las teclas de función de la caja siguen funcionando (y canceladas): F1 ayuda, F10 cobrar
  v.ok('F1 se cancela (no abre la ayuda del navegador)', await cancelada(page, 'F1'));
  await page.waitForSelector('dialog[open]');
  v.ok('y abre la ayuda de la caja', /F10/.test(await abierto(page).textContent()));
  await page.keyboard.press('Escape');
  await sinDialogo(page);
  v.ok('F10 se cancela (no va al menú del navegador)', await cancelada(page, 'F10'));
  await page.waitForSelector('dialog[open] .pago');
  await page.keyboard.press('e');
  fallan = await todasCanceladas(page, ['F12', 'F1', 'F6']);
  v.ok('en el cobro, F12, F1 y F6 se cancelan y el cobro sigue abierto', fallan.length === 0 && await abierto(page).locator('.pago').isVisible(), fallan.join(' '));
  await numerico(page, '40');
  v.ok('el monto recibido se escribe con el teclado numérico', (await abierto(page).locator('#pago-monto').inputValue()) === '40', await abierto(page).locator('#pago-monto').inputValue());
  await page.keyboard.press('NumpadEnter');
  await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 15000 });
  v.ok('y su Enter registra el pago: cambio de $40.00', (await page.textContent('#cobrado-cambio')) === '$17.45', await page.textContent('#cobrado-cambio'));
  await page.waitForTimeout(1500);
  const ventas = [...(await c.leerColeccion('ventas')).values()];
  v.ok('la venta queda guardada una vez, con su total y su cambio',
    ventas.length === 1 && ventas[0].totalCentavos === 2255 && ventas[0].porMetodo.efectivo === 2255 && ventas[0].cambioCentavos === 1745, JSON.stringify(ventas.map((x) => [x.totalCentavos, x.porMetodo, x.cambioCentavos])));

  // ---- 6) Bloqueo: desbloquear con el NIP en el teclado numérico
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+b');
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 10000 });
  fallan = await todasCanceladas(page, ['F12', 'F10']);
  v.ok('con la caja bloqueada, F12 y F10 se cancelan', fallan.length === 0 && await page.isVisible('#dlg-bloqueo[open]'), fallan.join(' '));
  await page.click('#bloqueo-nip');
  await numerico(page, c.EMPLEADA.nip);
  v.ok('el NIP de desbloqueo se escribe con el teclado numérico', (await page.inputValue('#bloqueo-nip')) === c.EMPLEADA.nip);
  await page.keyboard.press('NumpadEnter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  v.ok('y su Enter desbloquea', await page.isVisible('#pantalla-venta'));

  // ---- 7) Con Bloq Num encendido la tecla ya trae su número: pasa sin tocar, una sola vez
  await page.evaluate(() => {
    for (const n of ['4', '2']) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: n, code: `Numpad${n}`, location: 3, bubbles: true, cancelable: true }));
    }
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '.', code: 'NumpadDecimal', location: 3, bubbles: true, cancelable: true }));
  });
  v.ok('con Bloq Num encendido cada tecla escribe una vez (no se duplica)', (await entrada(page)) === '42.', await entrada(page));
  await page.keyboard.press('Escape');
  // El escáner (teclas de la fila de números, muy seguidas) sigue igual.
  await page.keyboard.type(TAJIN, { delay: 2 });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /CLASICO/.test(document.getElementById('ticket-lineas')?.textContent ?? ''), null, { timeout: 15000 });
  v.ok('un código escaneado (fila de números) se agrega como siempre', (await page.textContent('#tot-total')) === '$5.64', await page.textContent('#tot-total'));
  await page.screenshot({ path: `${c.SALIDA}/teclado-venta.png` });

  // ---- 8) (No es del teclado: va aquí porque la caja ya está abierta y con una venta cobrada.)
  // Apagón justo después de cobrar: el navegador no alcanzó a guardar lo último y el equipo se quedó con el
  // ticket de ANTES de escanear, vacío y con el id que después llevó la venta. Al prender, ese ticket vacío
  // es uno nuevo (otro id): antes conservaba el id, y al cobrar al siguiente cliente la caja decía «ya se
  // había cobrado» y quitaba su ticket sin cobrarlo.
  const idVenta = [...(await c.leerColeccion('ventas')).keys()][0];
  await page.evaluate((id) => {
    const clave = 'aguila.pos.ticket.c1';
    localStorage.setItem(clave, JSON.stringify({ ...JSON.parse(localStorage.getItem(clave)), id, lineas: [] }));
  }, idVenta);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 20000 });
  await page.fill('#bloqueo-nip', c.EMPLEADA.nip);
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  v.ok('(preparación) la caja abre con el ticket vacío que quedó guardado', (await lineas(page)) === 0, `${await lineas(page)} líneas`);
  await page.keyboard.type(TAJIN, { delay: 2 });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#ticket-lineas .linea').length === 1, null, { timeout: 15000 });
  const guardado = await page.evaluate(() => JSON.parse(localStorage.getItem('aguila.pos.ticket.c1')));
  v.ok('un ticket vacío recuperado lleva un id nuevo, no el de una venta ya cobrada',
    typeof guardado?.id === 'string' && guardado.id.length > 0 && guardado.id !== idVenta && guardado.lineas.length === 1, `${guardado?.id} / ${idVenta}`);
  await page.keyboard.press('F10');
  const abrioCobro = await page.waitForSelector('dialog[open] .pago', { timeout: 8000 }).then(() => true, () => false);
  const avisosCaja = await page.locator('#avisos-pos').innerText();
  v.ok('y al cobrar al siguiente cliente se abre el cobro (antes: «ya se había cobrado», y su ticket se quitaba sin cobrar)',
    abrioCobro && (await lineas(page)) === 1 && !/ya se había cobrado/.test(avisosCaja), `${await lineas(page)} líneas · ${avisosCaja.slice(0, 100)}`);
  if (abrioCobro) {
    await page.keyboard.press('e');
    await page.keyboard.type('10');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 15000 }).catch(() => {});
  }
  await page.waitForTimeout(1500);
  const todas = await c.leerColeccion('ventas');
  const folios = [...todas.values()].map((x) => String(x.folio).slice(-4)).sort().join();
  v.ok('la venta del siguiente cliente queda guardada aparte, con el folio que sigue', todas.size === 2 && folios === '0001,0002', `${todas.size} ventas · ${folios}`);

  await browser.close();
  v.terminar(errores);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
