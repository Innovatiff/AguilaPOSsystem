/**
 * El cronómetro de la caja (/caja/ → Más → Cronómetro, js/cronometro.js): mide
 * en la computadora lo que tarda cada cobro en mandarse a imprimir y cada
 * código en verse en pantalla, sin cambiar nada de la venta.
 *
 *  1. Sin medidas todavía: la pantalla lo dice, y la prueba del cajón pide
 *     primero una venta.
 *  2. Códigos: los que escribe el escáner (de corrido) y los tecleados a mano
 *     se miden; el escáner, además, lo que tarda en escribir. Un producto que
 *     espera el peso no se mide (ese tiempo no es de la caja).
 *  3. Cobros: con una impresión que tarda (aquí, de mentira), el tramo de
 *     imprimir lo refleja. Una copia reimpresa no cuenta como cobro. Las
 *     ventas llegan al servidor como siempre.
 *  4. Las medidas quedan en el equipo: siguen ahí después de recargar.
 *  5. Prueba del cajón: imprime una copia (queda registrada como apertura de
 *     cajón) y mide hasta que la persona pulsa la barra espaciadora.
 *  6. «Borrar medidas» empieza de nuevo.
 *  7. En inglés sale en inglés.
 *  8. Si el archivo del cronómetro no llega, la caja abre, vende y cobra
 *     igual; el cronómetro avisa que no se cargó.
 */
const fs = require('node:fs');
const path = require('node:path');
const c = require('./comun.cjs');

const MARIA = c.EMPLEADA;
const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const TAJIN = '633148100013';
const ESPERA_IMPRESION_MS = 150;
const TIEMPO = /^\d+\.\d\d s$/;

const caja = (extra = {}) => ({
  nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true,
  turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
  actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo, ...extra,
});

const abierto = (page) => page.locator('dialog[open]').last();
const pulsarEnDialogo = (page, texto) => abierto(page).locator('.dlg__pie button', { hasText: texto }).click();
const esperarSinDialogo = (page) => page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
const esperarLineas = (page, n) => page.waitForFunction((cuantas) => document.querySelectorAll('#ticket-lineas .linea').length === cuantas, n, { timeout: 10000 });
const espera = (ms) => new Promise((listo) => setTimeout(listo, ms));
const impresiones = (page) => page.evaluate(() => window.__impresiones.length);
const guardado = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('aguila.pos.cronometro') ?? 'null'));
/** Lo que lleva medido la caja (en memoria), tal como lo resume el módulo que ella cargó. */
const medido = (page) => page.evaluate(async () => (await import('/js/cronometro.js')).resumenActual());

async function abrirCaja(browser, persona) {
  const { ctx, page, errores } = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 800 } });
  // La impresora de mentira tarda lo que diga window.__esperaImpresion, con la página en espera como al imprimir de verdad.
  await ctx.addInitScript(() => {
    window.__impresiones = [];
    window.print = () => {
      const zona = document.getElementById('zona-impresion');
      window.__impresiones.push([...(zona?.children ?? [])].map((n) => n.innerText).join('\n---\n'));
      const hasta = performance.now() + (Number(sessionStorage.getItem('esperaImpresion')) || 0);
      while (performance.now() < hasta) { /* en espera */ }
    };
  });
  await page.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#pantalla-configurar:not([hidden])');
  await page.fill('#config-identificador', JEFA.correo);
  await page.fill('#config-secreto', JEFA.nip);
  await page.click('#config-entrar');
  await page.waitForSelector('#config-cajas:not([hidden]) button');
  await page.click('#config-cajas button:has-text("Caja 1")');
  await page.waitForSelector('#pantalla-acceso:not([hidden])');
  await page.fill('#acceso-nip', persona.nip);
  await page.waitForSelector('dialog[open]', { timeout: 20000 });
  await abierto(page).locator('input').fill('150');
  await pulsarEnDialogo(page, 'Abrir turno');
  await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
  await esperarSinDialogo(page);
  return { ctx, page, errores };
}

async function recargar(page, persona) {
  await page.reload();
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 20000 });
  await page.fill('#bloqueo-nip', persona.nip);
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  await esperarSinDialogo(page);
}

/** Abre Más (F9) y toca una función por su texto. */
async function mas(page, texto) {
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: texto }).click();
}

/** Abre el cronómetro y lee su tabla: los títulos de grupo y cada fila con sus tres tiempos. */
async function leerCronometro(page, boton = 'Cronómetro') {
  await mas(page, boton);
  await page.waitForSelector('dialog[open] table.crono');
  return abierto(page).evaluate((dialogo) => ({
    titulo: dialogo.querySelector('h2').textContent.trim(),
    cabecera: [...dialogo.querySelectorAll('.crono thead th')].map((th) => th.textContent.trim()),
    grupos: [...dialogo.querySelectorAll('.crono__grupo')].map((tr) => [tr.querySelector('strong').textContent.trim(), tr.querySelector('span').textContent.trim()]),
    filas: Object.fromEntries([...dialogo.querySelectorAll('.crono tbody tr:not(.crono__grupo)')].map((tr) => [
      tr.querySelector('th').textContent.trim(), [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()),
    ])),
    botones: [...dialogo.querySelectorAll('.dlg__pie button')].map((b) => b.textContent.trim()),
    notas: [...dialogo.querySelectorAll('.dlg__nota')].map((p) => p.textContent.trim()),
  }));
}

const cerrarCronometro = async (page, texto = 'Volver') => {
  await pulsarEnDialogo(page, texto);
  await esperarSinDialogo(page);
};

/** El escáner: escribe el código de corrido y da Enter. */
async function escanear(page, codigo, lineas) {
  await page.keyboard.type(codigo, { delay: 4 });
  await page.keyboard.press('Enter');
  await esperarLineas(page, lineas);
}

async function cobrarEnEfectivo(page) {
  await page.keyboard.press('F10');
  await page.waitForSelector('dialog[open] .pago', { timeout: 10000 });
  await page.keyboard.press('e');
  await page.keyboard.press('Enter');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 10000 });
  return (await page.textContent('#cobrado-folio')).match(/\d{6}-\d{2}-\d{4}/)?.[0] ?? '';
}

async function ventaEnServidor(folio) {
  for (let intento = 0; intento < 40; intento += 1) {
    const venta = [...(await c.leerColeccion('ventas')).values()].find((v) => v.folio === folio);
    if (venta) return venta;
    await espera(250);
  }
  return null;
}

(async () => {
  const v = c.verificador('cronometro');
  const errores = [];
  try {
    await recorrer(v, errores);
  } catch (error) {
    v.ok('el recorrido llega hasta el final', false, String(error?.message ?? error).split('\n').slice(0, 4).join(' ⏎ '));
  }
  v.terminar(errores);
  process.exit(process.exitCode ?? 0);
})();

async function recorrer(v, errores) {
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo();
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarCatalogoDemo();
  await c.rest('PATCH', 'cajas/c1', c.campos(caja()));

  const browser = await c.abrirNavegador();
  const uno = await abrirCaja(browser, MARIA);
  const { page } = uno;
  const turno = (await c.leerDoc('cajas/c1')).turnoActual;
  const alAbrir = await impresiones(page); // el comprobante de apertura del turno

  // ---- 1) sin medidas todavía
  let crono = await leerCronometro(page);
  v.ok('Más → Cronómetro abre la tabla de tiempos de esta caja, con sus tres columnas',
    crono.titulo === 'Cronómetro' && JSON.stringify(crono.cabecera) === JSON.stringify(['Caja 1', 'Normal', 'Lento', 'La peor'])
    && JSON.stringify(crono.botones) === JSON.stringify(['Borrar medidas', 'Probar el cajón', 'Volver']), JSON.stringify([crono.titulo, crono.cabecera, crono.botones]));
  v.ok('sin medidas lo dice en cada grupo, y las filas salen con raya',
    crono.grupos.length === 3 && crono.grupos.every((g) => g[1] === 'Todavía sin medidas')
    && Object.keys(crono.filas).length === 8 && Object.values(crono.filas).every((f) => f.join('') === '———'), JSON.stringify(crono.grupos));
  v.ok('explica qué es normal y qué es lento, y que no cambia la venta', /la mitad de las veces/.test(crono.notas[0]) && /una de cada diez/.test(crono.notas[0]) && /no cambia nada de la venta/.test(crono.notas[0]), crono.notas[0]);
  await pulsarEnDialogo(page, 'Probar el cajón');
  await page.waitForFunction(() => /todavía no hay ninguno: cobra una venta/.test(document.querySelector('dialog[open]')?.textContent ?? ''), null, { timeout: 8000 });
  v.ok('la prueba del cajón, sin tickets en el turno, pide cobrar una venta primero (y no imprime nada)', await impresiones(page) === alAbrir);
  await pulsarEnDialogo(page, 'Entendido');
  await page.waitForSelector('dialog[open] table.crono');
  await cerrarCronometro(page);

  // ---- 2) códigos
  await escanear(page, TAJIN, 1);
  await espera(120);
  let m = await medido(page);
  v.ok('un código escrito de corrido por el escáner se mide: del Enter a la pantalla, y lo que tardó el escáner',
    m.codigos.veces === 1 && m.codigos.pantalla.veces === 1 && m.codigos.pantalla.normal >= 0 && m.codigos.pantalla.normal < 2000
    && m.codigos.escaner?.veces === 1 && m.codigos.escaner.normal >= 30 && m.codigos.escaner.normal < 3000, JSON.stringify(m.codigos));
  await escanear(page, TAJIN, 1); // el mismo artículo: sube la cantidad de la línea
  await page.waitForFunction(() => /2 ×/.test(document.querySelector('#ticket-lineas .linea')?.textContent ?? ''), null, { timeout: 8000 });
  await espera(120);
  m = await medido(page);
  v.ok('también cuando el código solo sube la cantidad de una línea', m.codigos.veces === 2 && m.codigos.escaner.veces === 2, JSON.stringify(m.codigos));

  await page.keyboard.type(TAJIN, { delay: 160 }); // a mano
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /3 ×/.test(document.querySelector('#ticket-lineas .linea')?.textContent ?? ''), null, { timeout: 8000 });
  await espera(120);
  m = await medido(page);
  v.ok('un código tecleado a mano se mide, pero no cuenta como escáner', m.codigos.veces === 3 && m.codigos.escaner.veces === 2, JSON.stringify(m.codigos));

  await page.keyboard.type('chile', { delay: 30 });
  await page.waitForSelector('#sugerencias:not([hidden]) .sugerencia');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog[open] .campo-monto input, dialog[open] #pesaje-peso', { timeout: 8000 });
  await espera(400); // la cajera pesa
  await abierto(page).locator('.campo-monto input').fill('1.5');
  await abierto(page).locator('.dlg__pie .btn--primario').click();
  await esperarSinDialogo(page);
  await esperarLineas(page, 2);
  await espera(120);
  m = await medido(page);
  v.ok('un producto por peso entra al ticket, pero la espera del peso no se mide como tiempo de la caja', m.codigos.veces === 3, JSON.stringify(m.codigos));

  // ---- 3) cobros
  await page.evaluate((ms) => sessionStorage.setItem('esperaImpresion', String(ms)), ESPERA_IMPRESION_MS);
  const folio1 = await cobrarEnEfectivo(page);
  m = await medido(page);
  v.ok('un cobro se mide en tres tramos: guardar la venta, armar el recibo y mandarlo a imprimir',
    m.cobros.veces === 1 && m.cobros.lineas === 2 && m.cobros.guardar.normal >= 0 && m.cobros.recibo.normal >= 0
    && m.cobros.total.normal === m.cobros.guardar.normal + m.cobros.recibo.normal + m.cobros.imprimir.normal, JSON.stringify(m.cobros));
  v.ok(`el tramo de imprimir refleja lo que la impresión tuvo a la caja en espera (${ESPERA_IMPRESION_MS} ms aquí)`,
    m.cobros.imprimir.normal >= ESPERA_IMPRESION_MS && m.cobros.imprimir.normal < ESPERA_IMPRESION_MS + 1500, JSON.stringify(m.cobros.imprimir));
  v.ok('el recibo salió una vez, como siempre', await impresiones(page) === alAbrir + 1 && /TAJIN/.test(await page.evaluate(() => window.__impresiones.at(-1))));

  await page.keyboard.press('Enter'); // siguiente cliente
  await escanear(page, TAJIN, 1);
  const folio2 = await cobrarEnEfectivo(page);
  await mas(page, 'Reimprimir último ticket');
  await page.waitForFunction((n) => window.__impresiones.length === n + 3, alAbrir, { timeout: 8000 });
  m = await medido(page);
  v.ok('una copia reimpresa no cuenta como cobro', m.cobros.veces === 2 && /COPIA/.test(await page.evaluate(() => window.__impresiones.at(-1))), JSON.stringify(m.cobros.veces));
  const [venta1, venta2] = [await ventaEnServidor(folio1), await ventaEnServidor(folio2)];
  v.ok('las dos ventas llegan al servidor como siempre (el cronómetro no toca la venta)',
    venta1?.totalCentavos > 0 && venta2?.totalCentavos > 0 && venta1.lineas.length === 2 && venta2.lineas.length === 1, `${folio1} ${folio2}`);

  crono = await leerCronometro(page);
  const filasCobro = ['Guardar la venta en esta computadora', 'Armar el recibo', 'Mandar el recibo a imprimir', 'Total del cobro'];
  v.ok('la pantalla enseña los cobros medidos con sus tiempos en segundos',
    /^Cobros medidos: 2 · del .+ al .+$/.test(crono.grupos[0][1]) && filasCobro.every((f) => crono.filas[f]?.every((t) => TIEMPO.test(t)))
    && Number.parseFloat(crono.filas['Mandar el recibo a imprimir'][0]) >= ESPERA_IMPRESION_MS / 1000, JSON.stringify([crono.grupos[0], filasCobro.map((f) => crono.filas[f])]));
  v.ok('y los códigos: la caja y el escáner',
    /^Códigos medidos: 4 · del /.test(crono.grupos[1][1]) && crono.filas['La caja: del Enter a la pantalla'].every((t) => TIEMPO.test(t))
    && crono.filas['El escáner: lo que tarda en escribir el código'].every((t) => TIEMPO.test(t)), JSON.stringify(crono.grupos[1]));
  await abierto(page).screenshot({ path: `${c.SALIDA}/cronometro-pantalla.png` });
  // La tabla se hizo para una foto: en una pantalla baja (1366×768) tiene que verse entera, sin recorrer la ventana.
  await page.setViewportSize({ width: 1366, height: 768 });
  const cabe = await abierto(page).evaluate((d) => {
    const tabla = d.querySelector('table.crono').getBoundingClientRect();
    const cuerpo = d.querySelector('.dlg__cuerpo');
    const marco = cuerpo.getBoundingClientRect();
    return { tabla: [Math.round(tabla.top), Math.round(tabla.bottom)], cuerpo: [Math.round(marco.top), Math.round(marco.bottom)], alto: window.innerHeight, porRecorrer: cuerpo.scrollHeight - cuerpo.clientHeight };
  });
  v.ok('en una pantalla de 1366×768 la tabla entera queda a la vista (cabe en una foto)',
    cabe.tabla[0] >= cabe.cuerpo[0] && cabe.tabla[1] <= cabe.cuerpo[1] && cabe.tabla[1] <= cabe.alto, JSON.stringify(cabe));
  await abierto(page).screenshot({ path: `${c.SALIDA}/cronometro-pantalla-768.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await cerrarCronometro(page);

  // ---- 4) quedan en el equipo
  await espera(3400);
  let disco = await guardado(page);
  v.ok('las medidas se guardan en esta computadora (solo tiempos: ni productos, ni importes, ni personas)',
    disco?.v === 1 && disco.cobros.length === 2 && disco.codigos.length === 4 && disco.cobros.every((f) => f.length === 5 && f.every(Number.isFinite))
    && !/TAJIN|María|talbot|\$/.test(JSON.stringify(disco)), JSON.stringify(disco).slice(0, 200));
  await recargar(page, MARIA);
  crono = await leerCronometro(page);
  v.ok('después de recargar la caja siguen ahí', /^Cobros medidos: 2 · /.test(crono.grupos[0][1]) && /^Códigos medidos: 4 · /.test(crono.grupos[1][1]), JSON.stringify(crono.grupos));

  // ---- 5) prueba del cajón
  // Recién recargada, la caja ya no recuerda «el último ticket»: la prueba toma el más reciente del turno.
  const sinCopia = await impresiones(page);
  await pulsarEnDialogo(page, 'Probar el cajón');
  await page.waitForFunction(() => /Cierra el cajón/.test(document.querySelector('dialog[open]')?.textContent ?? ''), null, { timeout: 8000 });
  const ofrecida = await abierto(page).locator('.dlg__texto').textContent();
  v.ok('recién recargada la caja, la prueba del cajón ofrece la copia del último ticket del turno', ofrecida.includes(`copia del ticket ${folio2} `), ofrecida);
  await pulsarEnDialogo(page, 'Cancelar');
  await page.waitForSelector('dialog[open] table.crono');
  v.ok('y si se dice que no, no se imprime nada', await impresiones(page) === sinCopia, `${await impresiones(page)} / ${sinCopia}`);
  await cerrarCronometro(page);
  await escanear(page, TAJIN, 1);
  await page.evaluate((ms) => sessionStorage.setItem('esperaImpresion', String(ms)), ESPERA_IMPRESION_MS);
  const folio3 = await cobrarEnEfectivo(page);
  await page.keyboard.press('Enter');
  const antes = await impresiones(page);
  await leerCronometro(page);
  await pulsarEnDialogo(page, 'Probar el cajón');
  await page.waitForFunction(() => /Cierra el cajón/.test(document.querySelector('dialog[open]')?.textContent ?? ''), null, { timeout: 8000 });
  const explicacion = await abierto(page).locator('.dlg__texto').textContent();
  v.ok('la prueba del cajón avisa que imprime una copia, que abre el cajón y que queda registrado',
    explicacion.includes(folio3) && /queda registrado como apertura de cajón/.test(explicacion) && /barra espaciadora/.test(explicacion), explicacion);
  await pulsarEnDialogo(page, 'Empezar');
  await page.waitForSelector('dialog[open] .crono__abrio');
  await page.keyboard.press(' '); // antes de que se mande a imprimir: todavía no cuenta
  await page.waitForFunction((n) => window.__impresiones.length === n + 1, antes, { timeout: 8000 });
  v.ok('se imprime una copia del último ticket', /COPIA/.test(await page.evaluate(() => window.__impresiones.at(-1))) && (await page.evaluate(() => window.__impresiones.at(-1))).includes(folio3.slice(-4)));
  v.ok('la ventana sigue esperando el aviso (la barra de antes de imprimir no contó)', await page.locator('dialog[open] .crono__abrio').count() === 1);
  await espera(450); // lo que tarda el cajón
  await page.keyboard.press(' ');
  await page.waitForFunction(() => /avisaste que se abrió el cajón/.test(document.querySelector('dialog[open]')?.textContent ?? ''), null, { timeout: 8000 });
  const resultado = await abierto(page).locator('.dlg__texto').textContent();
  const detalle = await abierto(page).locator('.dlg__nota').textContent();
  const segundos = Number.parseFloat(resultado.match(/([\d.]+) s/)?.[1] ?? 'NaN');
  v.ok('al pulsar la barra espaciadora dice cuánto pasó desde que mandó a imprimir',
    segundos >= (ESPERA_IMPRESION_MS + 450) / 1000 - 0.05 && segundos < 4, resultado);
  v.ok('y cuánto de eso fue mandar el recibo y cuánto el resto (Windows, la impresora y el cajón)', /fue mandar el recibo desde la caja/.test(detalle) && /Windows, la impresora y el cajón/.test(detalle) && (detalle.match(/[\d.]+ s/g) ?? []).length === 2, detalle);
  await pulsarEnDialogo(page, 'Entendido');
  await page.waitForSelector('dialog[open] table.crono');
  m = await medido(page);
  v.ok('la prueba queda en la tabla, y no cuenta como cobro',
    m.cajon.veces === 1 && m.cajon.imprimir.normal >= ESPERA_IMPRESION_MS && m.cajon.total.normal >= m.cajon.imprimir.normal && m.cobros.veces === 3, JSON.stringify([m.cajon, m.cobros.veces]));
  const grupoCajon = await abierto(page).evaluate((d) => d.querySelectorAll('.crono__grupo')[2].querySelector('span').textContent);
  v.ok('la tabla la enseña', /^Pruebas hechas: 1 · del /.test(grupoCajon), grupoCajon);
  let aperturas = [];
  for (let intento = 0; intento < 30 && aperturas.length === 0; intento += 1) {
    aperturas = [...(await c.leerColeccion('movimientosCaja')).values()].filter((mov) => mov.tipo === 'apertura' && mov.turno === turno && /copia del ticket/i.test(mov.motivo ?? ''));
    if (!aperturas.some((a) => a.motivo === `Prueba del cajón (copia del ticket ${folio3})`)) {
      aperturas = [];
      await espera(250);
    }
  }
  v.ok('la copia que abrió el cajón queda registrada como apertura de cajón, con el motivo de la prueba (la reimpresión de antes, con el suyo)',
    aperturas.filter((a) => a.motivo === `Prueba del cajón (copia del ticket ${folio3})` && a.importeCentavos === 0).length === 1
    && aperturas.filter((a) => a.motivo === `Copia del ticket ${folio2}`).length === 1, JSON.stringify(aperturas.map((a) => a.motivo)));

  // «Empezar» con el Enter, que se queda apretado (el teclado lo repite); y luego cancelada después de imprimir.
  await pulsarEnDialogo(page, 'Probar el cajón');
  await page.waitForFunction(() => /Cierra el cajón/.test(document.querySelector('dialog[open]')?.textContent ?? ''), null, { timeout: 8000 });
  await abierto(page).locator('.dlg__pie button', { hasText: 'Empezar' }).focus();
  await page.keyboard.down('Enter');
  await page.waitForFunction((n) => window.__impresiones.length === n + 2, antes, { timeout: 8000 });
  await page.keyboard.down('Enter'); // sigue apretado: llegan repeticiones, ya con el recibo mandado
  await page.keyboard.down('Enter');
  await espera(200);
  v.ok('el Enter de «Empezar» que se quedó apretado no cuenta como aviso de que el cajón se abrió',
    await page.locator('dialog[open] .crono__abrio').count() === 1 && (await medido(page)).cajon.veces === 1, JSON.stringify((await medido(page)).cajon));
  await page.keyboard.up('Enter');
  await pulsarEnDialogo(page, 'Cancelar la prueba');
  await page.waitForSelector('dialog[open] table.crono');
  m = await medido(page);
  v.ok('una prueba cancelada no anota ninguna medida', m.cajon.veces === 1, JSON.stringify(m.cajon));

  // ---- 6) borrar
  await pulsarEnDialogo(page, 'Borrar medidas');
  await page.waitForFunction(() => /No se borra ninguna venta/.test(document.querySelector('dialog[open]')?.textContent ?? ''), null, { timeout: 8000 });
  await abierto(page).locator('.dlg__pie .btn--primario').click();
  await page.waitForSelector('dialog[open] table.crono');
  const gruposVacios = await abierto(page).evaluate((d) => [...d.querySelectorAll('.crono__grupo span')].map((s) => s.textContent));
  disco = await guardado(page);
  v.ok('«Borrar medidas» empieza de nuevo, en pantalla y en el equipo', gruposVacios.every((g) => g === 'Todavía sin medidas') && disco === null, JSON.stringify([gruposVacios, disco]));
  await cerrarCronometro(page);
  v.ok('las ventas siguen en el servidor después de borrar las medidas', (await c.leerColeccion('ventas')).size === 3);

  // ---- 7) en inglés
  await page.evaluate(() => localStorage.setItem('aguila.idioma', 'en'));
  await recargar(page, MARIA);
  crono = await leerCronometro(page, 'Stopwatch');
  v.ok('en inglés sale en inglés',
    crono.titulo === 'Stopwatch' && JSON.stringify(crono.cabecera.slice(1)) === JSON.stringify(['Typical', 'Slow', 'Worst'])
    && crono.grupos[0][0] === 'Payment: from the payment recorded to the receipt sent to print' && crono.grupos[1][0] === 'Codes that go straight in: from Enter to showing on screen'
    && crono.grupos.every((g) => g[1] === 'No measurements yet')
    && JSON.stringify(crono.botones) === JSON.stringify(['Clear measurements', 'Test the drawer', 'Back']), JSON.stringify([crono.titulo, crono.cabecera, crono.grupos, crono.botones]));
  await cerrarCronometro(page, 'Back');
  await page.evaluate(() => localStorage.setItem('aguila.idioma', 'es'));

  // ---- 8) sin el archivo del cronómetro, la caja abre, vende y cobra igual
  // Como en una actualización a medias: el archivo no está en el servidor (404), aunque la caja ya lo tuviera guardado.
  const archivo = path.join(process.env.SITIO_E2E ?? '', 'js', 'cronometro.js');
  const existe = !!process.env.SITIO_E2E && fs.existsSync(archivo);
  v.ok('la copia del sitio de estas pruebas tiene el archivo del cronómetro', existe, archivo);
  if (existe) {
    fs.renameSync(archivo, `${archivo}.fuera`);
    try {
      await recargar(page, MARIA);
      await escanear(page, TAJIN, 1);
      const folio4 = await cobrarEnEfectivo(page);
      const venta4 = await ventaEnServidor(folio4);
      v.ok('si el archivo del cronómetro no llega, la caja abre, escanea, cobra e imprime igual', venta4?.totalCentavos > 0 && /TAJIN/.test(await page.evaluate(() => window.__impresiones.at(-1) ?? '')), folio4);
      await page.keyboard.press('Enter');
      await mas(page, 'Cronómetro');
      const aviso = 'El cronómetro no se cargó en esta caja. Con internet, cierra la ventana de la caja y vuelve a abrirla.';
      const avisado = await page.waitForFunction((texto) => document.body.innerText.includes(texto), aviso, { timeout: 8000 }).then(() => true, () => false);
      v.ok('y al abrir el cronómetro dice que no se cargó, sin abrir nada roto', avisado && await page.locator('dialog[open]').count() === 0);
    } finally {
      fs.renameSync(`${archivo}.fuera`, archivo);
    }
    await recargar(page, MARIA);
    crono = await leerCronometro(page);
    v.ok('con el archivo de vuelta, el cronómetro vuelve con la siguiente carga', crono.titulo === 'Cronómetro');
    await cerrarCronometro(page);
  }

  errores.push(...uno.errores);
  await browser.close();
}
