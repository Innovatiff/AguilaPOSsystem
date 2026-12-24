/**
 * Verificación cruzada en la caja (/caja/): un descuento o una devolución los
 * autoriza otra persona del personal o un administrador, con su NIP; nunca
 * quien atiende esa caja (nadie autoriza lo suyo). Un cambio de precio y una
 * venta libre por encima del límite siguen siendo de un administrador.
 *
 * Dos computadoras, como en la tienda: María en la Caja 1 y Laura en la Caja 2,
 * cada una con su turno abierto.
 *  1. Descuento de María: su NIP no vale, el de una persona dada de baja
 *     tampoco; el de Laura sí. Vale para el descuento que Laura vio: otro
 *     descuento en el mismo ticket se pide otra vez. La venta se guarda con
 *     quién autorizó (las reglas la aceptan).
 *  2. El ticket con la autorización de Laura se pone en espera, se recupera y
 *     sobrevive a una recarga. Anular todas sus líneas la termina. Y si un
 *     ticket guardado no cuadra con su autorización, se pide antes de cobrar.
 *  3. Con el descuento ya autorizado por Laura, un cambio de precio pide a un
 *     administrador (el NIP de Laura ahí no vale), y su autorización vale para
 *     todo ese ticket. Una venta libre por encima del límite, también.
 *  4. Devolución de María: la autoriza Laura. Dentro de ella, un cambio de
 *     precio o un importe tecleado por encima del límite piden a un administrador.
 *  5. Al revés, en la Caja 2: María autoriza el descuento de Laura. Las dos
 *     siguen con su turno y su sesión en su caja después de autorizar en la otra.
 *  6. El back office marca esas ventas como autorizadas y dice quién autorizó.
 *  7. En inglés, el diálogo sale en inglés.
 */
const c = require('./comun.cjs');

const MARIA = c.EMPLEADA;
const LAURA = { codigo: '100124', nip: '915372', nombre: 'Laura Pérez' };
const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const DE_BAJA = { codigo: '100125', nip: '268403', nombre: 'Pedro Ruiz' };
const TAJIN = '633148100013';
const NO_ADMIN = 'Esa persona no es administradora: no puede autorizar.';
const PROPIA = 'Ese NIP es de quien atiende esta caja. Tiene que autorizar otro colaborador o un administrador.';
const NOTA_CRUZADA = 'Otro colaborador o un administrador escribe aquí su NIP. No puede ser quien atiende esta caja. El turno sigue abierto.';
const NOTA_ADMIN = 'Un administrador escribe aquí su NIP. El turno de la cajera sigue abierto.';

const caja = (extra = {}) => ({
  nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true,
  turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
  actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo, ...extra,
});

const abierto = (page) => page.locator('dialog[open]').last();
const pulsarEnDialogo = (page, texto) => abierto(page).locator('.dlg__pie button', { hasText: texto }).click();
const esperarSinDialogo = (page) => page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
const totalTicket = (page) => page.textContent('#tot-total');
const autorizo = (page) => page.textContent('#ticket-autorizado');
const lineas = (page) => page.textContent('#ticket-lineas');
const cuantasLineas = (page) => page.locator('#ticket-lineas .linea').count();
const esperarLineas = (page, n) => page.waitForFunction((cuantas) => document.querySelectorAll('#ticket-lineas .linea').length === cuantas, n, { timeout: 10000 });
const espera = (ms) => new Promise((listo) => setTimeout(listo, ms));

/** Una computadora de caja: se asigna a su caja (el admin, una vez) y la persona abre su turno con el NIP. */
async function abrirCaja(browser, nombreCaja, persona) {
  const { ctx, page, errores } = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.__impresiones = [];
    window.print = () => {
      const zona = document.getElementById('zona-impresion');
      window.__impresiones.push([...(zona?.children ?? [])].map((n) => n.innerText).join('\n---\n'));
    };
  });
  await page.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#pantalla-configurar:not([hidden])');
  await page.fill('#config-identificador', JEFA.correo);
  await page.fill('#config-secreto', JEFA.nip);
  await page.click('#config-entrar');
  await page.waitForSelector('#config-cajas:not([hidden]) button');
  await page.click(`#config-cajas button:has-text("${nombreCaja}")`);
  await page.waitForSelector('#pantalla-acceso:not([hidden])');
  await page.fill('#acceso-nip', persona.nip);
  await page.waitForSelector('dialog[open]', { timeout: 20000 });
  await abierto(page).locator('input').fill('150');
  await pulsarEnDialogo(page, 'Abrir turno');
  await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
  await esperarSinDialogo(page);
  return { ctx, page, errores };
}

/** Recarga la caja con el turno abierto: vuelve bloqueada y quien atiende la desbloquea con su NIP. */
async function recargar(page, persona) {
  await page.reload();
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 20000 });
  await page.fill('#bloqueo-nip', persona.nip);
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  await esperarSinDialogo(page);
}

/** Escanea un artículo en un ticket vacío (o recién cobrado): queda una línea. */
async function escanear(page, codigo = TAJIN) {
  await page.keyboard.type(codigo, { delay: 5 });
  await page.keyboard.press('Enter');
  await page.waitForSelector('#ticket-lineas .linea', { timeout: 10000 });
  await page.waitForSelector('#ticket-cobrado', { state: 'hidden' });
}

/** Deja a la vista las acciones de la primera línea del ticket. */
async function elegirLinea(page) {
  if (await page.isHidden('#acciones-linea')) await page.locator('#ticket-lineas .linea').first().click();
  await page.waitForSelector('#acciones-linea:not([hidden])');
}

/** Pide el 10 % de descuento para la línea. Si hace falta autorización, queda abierto su diálogo. */
async function pedirDescuento(page) {
  await elegirLinea(page);
  await page.click('#acciones-linea [data-accion="descuento-linea"]');
  await page.waitForSelector('dialog[open] .opciones');
  await abierto(page).locator('.rapidos button').nth(1).click(); // 10 %
}

/** Pide el 5 % de descuento para todo el ticket (F7). Si hace falta autorización, queda abierto su diálogo. */
async function pedirDescuentoTicket(page) {
  await page.keyboard.press('F7');
  await page.waitForSelector('dialog[open] .opciones');
  await abierto(page).locator('.rapidos button').first().click(); // 5 %
}

/** Pide cambiar el precio de la línea. Si hace falta autorización, queda abierto su diálogo. */
async function pedirPrecio(page, precio) {
  await elegirLinea(page);
  await page.click('#acciones-linea [data-accion="precio"]');
  await page.waitForSelector('dialog[open] .campo-monto input');
  await abierto(page).locator('.campo-monto input').fill(precio);
  await pulsarEnDialogo(page, 'Aceptar');
}

/** Venta libre: el importe tecleado (en centavos) y la tecla del departamento. */
async function ventaLibre(page, centavos, departamento = 'Carnicería') {
  await page.keyboard.type(String(centavos), { delay: 5 });
  await page.click(`#deptos button:has-text("${departamento}")`);
}

const esperarAutorizacion = (page) => page.waitForSelector('dialog[open] #aut-nip', { timeout: 10000 });

/** Lo que dice el diálogo de autorización: título, nota, etiqueta del NIP y cuántos campos tiene. */
async function dialogoAutorizacion(page) {
  await esperarAutorizacion(page);
  const d = abierto(page);
  return {
    titulo: (await d.locator('h2').textContent()).trim(),
    detalle: (await d.locator('.dlg__texto').textContent()).trim(),
    nota: (await d.locator('.dlg__nota').first().textContent()).trim(),
    etiqueta: (await d.locator('label[for="aut-nip"]').textContent()).trim(),
    campos: await d.locator('input').count(),
  };
}

/** Escribe un NIP en el diálogo de autorización y devuelve el aviso con que lo rechaza (o '' si lo acepta y se cierra). */
async function probarNip(page, nip) {
  await page.fill('#aut-nip', nip);
  await abierto(page).locator('.dlg__pie .btn--primario').click(); // «Autorizar» («Approve» en inglés)
  const resultado = await page.waitForFunction(() => {
    const dialogo = document.querySelector('dialog[open] #aut-nip')?.closest('dialog');
    if (!dialogo) return 'cerrado';
    const aviso = dialogo.querySelector('.mensaje-pos');
    return aviso && !aviso.hidden && aviso.dataset.tipo !== 'info' && aviso.textContent ? aviso.textContent : false;
  }, null, { timeout: 20000 });
  const texto = await resultado.jsonValue();
  return texto === 'cerrado' ? '' : texto;
}

/** Con el diálogo de autorización abierto (o por abrirse), autoriza esa persona con su NIP. Devuelve '' si la caja lo acepta. */
async function autorizarCon(page, persona) {
  await esperarAutorizacion(page);
  return probarNip(page, persona.nip);
}

/** El folio del ticket recién cobrado («Ticket 261224-01-0001» en pantalla). */
const folioCobrado = async (page) => (await page.textContent('#cobrado-folio')).match(/\d{6}-\d{2}-\d{4}/)?.[0] ?? '';

/** Con el cobro ya abierto (o por abrirse): efectivo exacto, y el folio del ticket cobrado. */
async function pagarEnEfectivo(page) {
  await page.waitForSelector('dialog[open] .pago', { timeout: 10000 });
  await page.keyboard.press('e');
  await page.keyboard.press('Enter');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 10000 });
  return folioCobrado(page);
}

async function cobrarEnEfectivo(page) {
  await page.keyboard.press('F10');
  return pagarEnEfectivo(page);
}

async function reembolsarEnEfectivo(page) {
  await page.click('#btn-cobrar');
  await page.waitForSelector('dialog[open] .pago', { timeout: 10000 });
  await page.keyboard.press('e');
  await pulsarEnDialogo(page, 'Registrar reembolso');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])', { timeout: 10000 });
  return folioCobrado(page);
}

/** Empieza una devolución sin recibo: queda abierto el diálogo de autorización. */
async function pedirDevolucion(page) {
  await page.keyboard.press('F8');
  await page.waitForSelector('dialog[open] #folio-original');
  const nota = (await abierto(page).locator('.dlg__nota').textContent()).trim();
  await pulsarEnDialogo(page, 'Sin recibo');
  return nota;
}

/** La venta con ese folio, ya en el servidor (las reglas la aceptaron), o null si no llega. */
async function ventaEnServidor(folio) {
  for (let intento = 0; intento < 40; intento += 1) {
    const venta = [...(await c.leerColeccion('ventas')).values()].find((v) => v.folio === folio);
    if (venta) return venta;
    await espera(250);
  }
  return null;
}
const autorizaciones = async () => [...(await c.leerColeccion('autorizaciones')).entries()].map(([id, a]) => ({ id, ...a }));
const ultimaImpresion = (page) => page.evaluate(() => window.__impresiones.at(-1) ?? '');
const resumen = (venta) => JSON.stringify(venta ? {
  tipo: venta.tipo, total: venta.totalCentavos, autorizo: venta.autorizadoPor, cambiosPrecio: venta.cambiosPrecio,
  descLineas: venta.descuentoLineasCentavos, descTicket: venta.descuentoTicketCentavos, anuladas: venta.lineasAnuladas,
} : null);

(async () => {
  const v = c.verificador('cruzada');
  const errores = [];
  try {
    await recorrer(v, errores);
  } catch (error) {
    // Un paso que no se pudo dar: se anota y se enseña lo comprobado hasta ahí.
    v.ok('el recorrido llega hasta el final', false, String(error?.message ?? error).split('\n').slice(0, 4).join(' ⏎ '));
  }
  v.terminar(errores);
  process.exit(process.exitCode ?? 0);
})();

async function recorrer(v, errores) {
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.rest('PATCH', 'stores/talbot', c.campos({ nombre: 'El Águila Market', direccion: '42 Erie St S, Leamington ON N8H 3A9', activo: true }));
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo();
  await c.sembrarEmpleadaCodigo({ ...LAURA });
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarEmpleadaCodigo({ ...DE_BAJA, activo: false });
  await c.sembrarCatalogoDemo();
  await c.rest('PATCH', 'cajas/c1', c.campos(caja()));
  await c.rest('PATCH', 'cajas/c2', c.campos(caja({ nombre: 'Caja 2', numero: 2 })));

  // Lo que tiene que acabar en el servidor: cada autorización («tipo:quién→cajera») y cada ticket.
  const esperadas = [];
  const anotar = (tipo, quien, cajera = MARIA) => esperadas.push(`${tipo}:${quien.codigo}→${cajera.codigo}`);
  let tickets = 0;
  let autorizados = 0;

  const browser = await c.abrirNavegador();
  const uno = await abrirCaja(browser, 'Caja 1', MARIA);
  const dos = await abrirCaja(browser, 'Caja 2', LAURA);
  const p1 = uno.page;
  const p2 = dos.page;
  const turno1 = (await c.leerDoc('cajas/c1')).turnoActual;
  const turno2 = (await c.leerDoc('cajas/c2')).turnoActual;
  v.ok('María tiene su turno en la Caja 1 y Laura el suyo en la Caja 2',
    (await c.leerDoc(`turnos/${turno1}`))?.cajero === MARIA.codigo && (await c.leerDoc(`turnos/${turno2}`))?.cajero === LAURA.codigo
    && /María/.test(await p1.textContent('#barra-cajera')) && /Laura/.test(await p2.textContent('#barra-cajera')));

  // ---- 1) descuento de María en la Caja 1: lo autoriza Laura
  await p1.bringToFront();
  await escanear(p1);
  await pedirDescuento(p1);
  let dialogo = await dialogoAutorizacion(p1);
  v.ok('el descuento pide «Autorizar descuento»: otro colaborador o un administrador, solo con su NIP',
    dialogo.titulo === 'Autorizar descuento' && /^Descuento de 10 % a /.test(dialogo.detalle) && dialogo.campos === 1 && dialogo.etiqueta === 'NIP de quien autoriza'
    && dialogo.nota === NOTA_CRUZADA, JSON.stringify(dialogo));
  await p1.screenshot({ path: `${c.SALIDA}/cruzada-descuento.png` });
  let aviso = await probarNip(p1, MARIA.nip);
  v.ok('nadie autoriza lo suyo: el NIP de quien atiende esa caja no vale, y lo dice', aviso === PROPIA && (await p1.inputValue('#aut-nip')) === '', aviso);
  await p1.screenshot({ path: `${c.SALIDA}/cruzada-nip-propio.png` });
  aviso = await probarNip(p1, '503182');
  v.ok('un NIP que no es de nadie: «NIP incorrecto.»', aviso === 'NIP incorrecto.', aviso);
  aviso = await probarNip(p1, DE_BAJA.nip);
  v.ok('una persona dada de baja no autoriza', aviso === 'Esa persona no está activa: no puede autorizar.', aviso);
  v.ok('hasta aquí no hay descuento ni autorización guardada', !/Desc\./.test(await lineas(p1)) && (await autorizaciones()).length === 0 && await p1.isHidden('#ticket-autorizado'));
  aviso = await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  await esperarSinDialogo(p1);
  v.ok('Laura, que atiende la otra caja, lo autoriza con su NIP: la línea lleva el descuento y el ticket dice quién autorizó',
    aviso === '' && /Desc\. 10 %/.test(await lineas(p1)) && (await autorizo(p1)) === 'Autorizó Laura Pérez' && (await totalTicket(p1)) === '$5.07', `${aviso} · ${await autorizo(p1)} · ${await totalTicket(p1)}`);
  let guardadas = await autorizaciones();
  const deLaura = guardadas[0];
  v.ok('la autorización queda en el servidor a nombre de Laura, para el turno de María, como verificación cruzada de un descuento',
    guardadas.length === 1 && deLaura.tipo === 'descuento-cruzado' && deLaura.admin === LAURA.codigo && deLaura.cajero === MARIA.codigo && deLaura.turno === turno1 && deLaura.caja === 'c1'
    && /^Descuento de 10 % a /.test(deLaura.detalle), JSON.stringify(guardadas));
  // Otro descuento en el mismo ticket: Laura autorizó el que vio; este se pide otra vez.
  await pedirDescuentoTicket(p1);
  dialogo = await dialogoAutorizacion(p1);
  v.ok('la autorización de Laura vale para el descuento que vio: otro descuento en el mismo ticket se pide otra vez',
    dialogo.titulo === 'Autorizar descuento' && dialogo.detalle === 'Descuento de 5 % a todo el ticket' && dialogo.nota === NOTA_CRUZADA, JSON.stringify(dialogo));
  aviso = await probarNip(p1, MARIA.nip);
  await pulsarEnDialogo(p1, 'Cancelar');
  await esperarSinDialogo(p1);
  v.ok('sin otra persona, el segundo descuento no entra; el primero sigue',
    aviso === PROPIA && (await totalTicket(p1)) === '$5.07' && (await autorizaciones()).length === 1 && (await autorizo(p1)) === 'Autorizó Laura Pérez', `${aviso} · ${await totalTicket(p1)}`);
  await pedirDescuentoTicket(p1);
  aviso = await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  await esperarSinDialogo(p1);
  guardadas = await autorizaciones();
  const segundaDeLaura = guardadas.find((a) => a.detalle === 'Descuento de 5 % a todo el ticket');
  v.ok('con el NIP de Laura otra vez, entra el segundo descuento', aviso === '' && (await totalTicket(p1)) === '$4.83' && guardadas.length === 2 && segundaDeLaura?.admin === LAURA.codigo, `${aviso} · ${await totalTicket(p1)}`);
  const folioDescuento = await cobrarEnEfectivo(p1);
  const ventaDescuento = await ventaEnServidor(folioDescuento);
  tickets += 1; autorizados += 1;
  v.ok('la venta con los dos descuentos se guarda con la autorización de Laura (las reglas la aceptan)',
    ventaDescuento?.autorizadoPor === LAURA.codigo && ventaDescuento.autorizacion === segundaDeLaura?.id && ventaDescuento.descuentoLineasCentavos === 50 && ventaDescuento.descuentoTicketCentavos === 22
    && ventaDescuento.cambiosPrecio === 0 && ventaDescuento.cajero === MARIA.codigo && ventaDescuento.totalCentavos === 483, resumen(ventaDescuento));
  v.ok('el recibo dice quién autorizó', new RegExp(`Autorizó\\s*${LAURA.codigo}`).test(await ultimaImpresion(p1)), (await ultimaImpresion(p1)).slice(-300));
  const eventos = [...(await c.leerColeccion('eventos')).values()].filter((e) => e.tipo === 'autorizacion').map((e) => e.texto);
  v.ok('y cada autorización queda en los movimientos en vivo, con el nombre de quien autorizó y lo que autorizó',
    eventos.length === 2 && eventos.some((t) => /^Laura Pérez autorizó: Descuento de 10 % a /.test(t)) && eventos.includes('Laura Pérez autorizó: Descuento de 5 % a todo el ticket'), JSON.stringify(eventos));

  // ---- 2) en espera, recarga, anular, y la comprobación antes de cobrar
  await escanear(p1);
  await pedirDescuento(p1);
  dialogo = await dialogoAutorizacion(p1);
  v.ok('la autorización era de aquel ticket: el del siguiente cliente pide la suya', dialogo.titulo === 'Autorizar descuento' && await p1.isHidden('#ticket-autorizado'));
  await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  await esperarSinDialogo(p1);
  await p1.keyboard.press('F6');
  await esperarLineas(p1, 0);
  const sinTicket = await p1.isHidden('#ticket-autorizado');
  await p1.keyboard.press('F6');
  await p1.waitForSelector('dialog[open] .opcion');
  await abierto(p1).locator('.opcion').first().click();
  await esperarLineas(p1, 1);
  await esperarSinDialogo(p1);
  const recuperado = (await autorizo(p1)) === 'Autorizó Laura Pérez' && /Desc\. 10 %/.test(await lineas(p1));
  await recargar(p1, MARIA);
  v.ok('el ticket con la autorización de Laura se pone en espera, se recupera y sobrevive a una recarga de la caja',
    sinTicket && recuperado && (await autorizo(p1)) === 'Autorizó Laura Pérez' && /Desc\. 10 %/.test(await lineas(p1)) && (await totalTicket(p1)) === '$5.07', `${sinTicket} ${recuperado} ${await autorizo(p1)} ${await totalTicket(p1)}`);
  const ventaRecuperada = await ventaEnServidor(await cobrarEnEfectivo(p1));
  tickets += 1; autorizados += 1;
  v.ok('y se cobra y se guarda con ella', ventaRecuperada?.autorizadoPor === LAURA.codigo && ventaRecuperada.descuentoLineasCentavos === 50 && ventaRecuperada.totalCentavos === 507, resumen(ventaRecuperada));

  await escanear(p1);
  await pedirDescuento(p1);
  await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  await esperarSinDialogo(p1);
  await elegirLinea(p1);
  await p1.click('#acciones-linea [data-accion="anular-linea"]');
  await esperarLineas(p1, 0);
  v.ok('anular todas las líneas termina la autorización de ese ticket', await p1.isHidden('#ticket-autorizado'));
  await escanear(p1);
  const ventaTrasAnular = await ventaEnServidor(await cobrarEnEfectivo(p1));
  tickets += 1;
  v.ok('y lo siguiente se cobra sin ella', ventaTrasAnular?.autorizadoPor === null && ventaTrasAnular.autorizacion === null && ventaTrasAnular.totalCentavos === 564 && ventaTrasAnular.lineasAnuladas === 1, resumen(ventaTrasAnular));

  // Un ticket guardado que no cuadra con su autorización (aquí se le quita a mano): se pide antes de cobrar.
  await escanear(p1);
  await pedirDescuento(p1);
  await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  await esperarSinDialogo(p1);
  await p1.evaluate(() => {
    const clave = 'aguila.pos.ticket.c1';
    const ticket = JSON.parse(localStorage.getItem(clave));
    if (!ticket?.autorizacion || !ticket.lineas?.[0]?.descuento) throw new Error('el ticket guardado no es el esperado');
    localStorage.setItem(clave, JSON.stringify({ ...ticket, autorizacion: null }));
  });
  await recargar(p1, MARIA);
  const sinAutorizacion = /Desc\. 10 %/.test(await lineas(p1)) && await p1.isHidden('#ticket-autorizado');
  await p1.keyboard.press('F10');
  dialogo = await dialogoAutorizacion(p1);
  v.ok('un ticket con descuento y sin autorización no se cobra: antes de abrir el cobro pide la autorización',
    sinAutorizacion && dialogo.titulo === 'Autorizar descuento' && dialogo.detalle === 'Descuento de $0.50 a todo el ticket' && (await p1.locator('dialog[open] .pago').count()) === 0, `${sinAutorizacion} · ${JSON.stringify(dialogo)}`);
  await pulsarEnDialogo(p1, 'Cancelar');
  await esperarSinDialogo(p1);
  await espera(300);
  v.ok('sin autorización no hay cobro: el ticket sigue en pantalla', (await p1.locator('dialog[open]').count()) === 0 && (await cuantasLineas(p1)) === 1 && await p1.isHidden('#ticket-cobrado'));
  await p1.keyboard.press('F10');
  aviso = await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  const ventaComprobada = await ventaEnServidor(await pagarEnEfectivo(p1));
  tickets += 1; autorizados += 1;
  v.ok('con la autorización de Laura el cobro sigue y la venta se guarda', aviso === '' && ventaComprobada?.autorizadoPor === LAURA.codigo && ventaComprobada.totalCentavos === 507, `${aviso} · ${resumen(ventaComprobada)}`);

  // ---- 3) un cambio de precio sigue siendo de un administrador
  await escanear(p1);
  await pedirDescuento(p1);
  aviso = await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  await esperarSinDialogo(p1);
  await pedirPrecio(p1, '3.99');
  dialogo = await dialogoAutorizacion(p1);
  v.ok('con el descuento ya autorizado por Laura, cambiar un precio pide a un administrador',
    aviso === '' && dialogo.titulo === 'Autorización de administrador' && /^Cambio de precio: /.test(dialogo.detalle) && dialogo.etiqueta === 'NIP del administrador' && dialogo.nota === NOTA_ADMIN, JSON.stringify(dialogo));
  await p1.screenshot({ path: `${c.SALIDA}/cruzada-precio.png` });
  aviso = await probarNip(p1, LAURA.nip);
  v.ok('ahí el NIP de Laura no vale: no es administradora', aviso === NO_ADMIN, aviso);
  aviso = await probarNip(p1, MARIA.nip);
  v.ok('ni el de María', aviso === NO_ADMIN, aviso);
  await pulsarEnDialogo(p1, 'Cancelar');
  await esperarSinDialogo(p1);
  v.ok('sin administrador el precio no cambia, y el descuento de Laura sigue',
    !/Precio cambiado/.test(await lineas(p1)) && /Desc\. 10 %/.test(await lineas(p1)) && (await autorizo(p1)) === 'Autorizó Laura Pérez' && (await totalTicket(p1)) === '$5.07', await totalTicket(p1));
  await pedirPrecio(p1, '3.99');
  aviso = await autorizarCon(p1, JEFA);
  anotar('modificacion', JEFA);
  await esperarSinDialogo(p1);
  guardadas = await autorizaciones();
  const deRosa = guardadas.find((a) => a.admin === JEFA.codigo);
  v.ok('con el NIP de la administradora el precio cambia, y el ticket queda autorizado por ella',
    aviso === '' && /Precio cambiado/.test(await lineas(p1)) && (await autorizo(p1)) === 'Autorizó Rosa Méndez' && deRosa?.tipo === 'modificacion', `${aviso} · ${await autorizo(p1)}`);
  // La autorización de un administrador vale para todo ese ticket, como siempre: otro descuento no vuelve a pedir NIP.
  const antesDelSegundo = await totalTicket(p1);
  await pedirDescuentoTicket(p1);
  await esperarSinDialogo(p1);
  v.ok('la autorización de la administradora vale para todo ese ticket: otro descuento no vuelve a pedir el NIP',
    (await totalTicket(p1)) !== antesDelSegundo && (await autorizaciones()).length === guardadas.length && (await autorizo(p1)) === 'Autorizó Rosa Méndez', `${antesDelSegundo} → ${await totalTicket(p1)}`);
  const ventaPrecio = await ventaEnServidor(await cobrarEnEfectivo(p1));
  tickets += 1; autorizados += 1;
  v.ok('la venta con cambio de precio y descuentos se guarda con la autorización de la administradora (las reglas la aceptan)',
    ventaPrecio?.autorizadoPor === JEFA.codigo && ventaPrecio.autorizacion === deRosa?.id && ventaPrecio.cambiosPrecio === 1 && ventaPrecio.descuentoLineasCentavos > 0 && ventaPrecio.descuentoTicketCentavos > 0, resumen(ventaPrecio));

  // Venta libre por encima del límite ($200): también de un administrador.
  await ventaLibre(p1, 25000);
  dialogo = await dialogoAutorizacion(p1);
  aviso = await probarNip(p1, LAURA.nip);
  v.ok('una venta libre por encima del límite pide a un administrador; el NIP de otra cajera no vale',
    dialogo.titulo === 'Autorización de administrador' && /^Venta libre de \$250\.00 en /.test(dialogo.detalle) && aviso === NO_ADMIN, `${JSON.stringify(dialogo)} · ${aviso}`);
  await pulsarEnDialogo(p1, 'Cancelar');
  await esperarSinDialogo(p1);
  v.ok('sin autorizar no entra al ticket', (await cuantasLineas(p1)) === 0);
  // Con un descuento que autorizó Laura en el ticket, la venta libre grande sigue pidiendo a un administrador.
  await escanear(p1);
  await pedirDescuento(p1);
  await autorizarCon(p1, LAURA);
  anotar('descuento-cruzado', LAURA);
  await esperarSinDialogo(p1);
  await ventaLibre(p1, 25000);
  dialogo = await dialogoAutorizacion(p1);
  aviso = await autorizarCon(p1, JEFA);
  anotar('modificacion', JEFA);
  await esperarSinDialogo(p1);
  await esperarLineas(p1, 2);
  v.ok('en un ticket con el descuento que autorizó Laura, la venta libre grande pide a un administrador y el ticket queda autorizado por ella',
    dialogo.titulo === 'Autorización de administrador' && aviso === '' && (await autorizo(p1)) === 'Autorizó Rosa Méndez' && (await totalTicket(p1)) === '$255.07', `${JSON.stringify(dialogo)} · ${await totalTicket(p1)}`);
  const ventaLibreGrande = await ventaEnServidor(await cobrarEnEfectivo(p1));
  tickets += 1; autorizados += 1;
  v.ok('y se guarda con la autorización de la administradora', ventaLibreGrande?.autorizadoPor === JEFA.codigo && ventaLibreGrande.totalCentavos === 25507 && ventaLibreGrande.cambiosPrecio === 0 && ventaLibreGrande.descuentoLineasCentavos === 50, resumen(ventaLibreGrande));

  // ---- 4) devolución de María: la autoriza Laura
  const notaDevolucion = await pedirDevolucion(p1);
  dialogo = await dialogoAutorizacion(p1);
  v.ok('la devolución pide «Autorizar devolución»: otro colaborador o un administrador',
    dialogo.titulo === 'Autorizar devolución' && dialogo.detalle === 'Devolución sin recibo' && dialogo.etiqueta === 'NIP de quien autoriza' && dialogo.nota === NOTA_CRUZADA
    && /La devolución la autoriza otro colaborador o un administrador\.$/.test(notaDevolucion), `${JSON.stringify(dialogo)} · ${notaDevolucion}`);
  await p1.screenshot({ path: `${c.SALIDA}/cruzada-devolucion.png` });
  aviso = await probarNip(p1, MARIA.nip);
  v.ok('María no puede autorizar su propia devolución', aviso === PROPIA && await p1.isHidden('#ticket-modo'), aviso);
  aviso = await autorizarCon(p1, LAURA);
  anotar('devolucion-cruzada', LAURA);
  await esperarSinDialogo(p1);
  guardadas = await autorizaciones();
  const devolucionDeLaura = guardadas.find((a) => a.tipo === 'devolucion-cruzada');
  v.ok('Laura la autoriza: la caja entra en modo devolución',
    aviso === '' && /DEVOLUCIÓN/.test(await p1.textContent('#ticket-modo')) && (await autorizo(p1)) === 'Autorizó Laura Pérez'
    && devolucionDeLaura?.admin === LAURA.codigo && devolucionDeLaura.cajero === MARIA.codigo && devolucionDeLaura.turno === turno1, `${aviso} · ${guardadas.map((a) => a.tipo).join()}`);
  await escanear(p1);
  v.ok('el artículo devuelto va en negativo', (await totalTicket(p1)) === '-$5.64' && /Reembolsar/.test(await p1.textContent('#btn-cobrar')), await totalTicket(p1));
  // Cambiar el precio dentro de la devolución: de un administrador.
  await pedirPrecio(p1, '3.99');
  dialogo = await dialogoAutorizacion(p1);
  aviso = await probarNip(p1, LAURA.nip);
  v.ok('dentro de la devolución autorizada por Laura, cambiar un precio pide a un administrador',
    dialogo.titulo === 'Autorización de administrador' && /^Cambio de precio: /.test(dialogo.detalle) && aviso === NO_ADMIN, `${JSON.stringify(dialogo)} · ${aviso}`);
  await pulsarEnDialogo(p1, 'Cancelar');
  await esperarSinDialogo(p1);
  // Y un importe tecleado (venta libre) por encima del límite, también: Laura autorizó la devolución, no cualquier importe.
  await ventaLibre(p1, 25000);
  dialogo = await dialogoAutorizacion(p1);
  aviso = await probarNip(p1, LAURA.nip);
  v.ok('y devolver un importe tecleado por encima del límite, también',
    dialogo.titulo === 'Autorización de administrador' && dialogo.detalle === 'Venta libre de $250.00 en Carnicería (más de $200.00)' && aviso === NO_ADMIN, `${JSON.stringify(dialogo)} · ${aviso}`);
  await pulsarEnDialogo(p1, 'Cancelar');
  await esperarSinDialogo(p1);
  v.ok('sin administrador la devolución sigue con el precio del catálogo, sin el importe grande y con la autorización de Laura',
    (await totalTicket(p1)) === '-$5.64' && (await cuantasLineas(p1)) === 1 && !/Precio cambiado/.test(await lineas(p1)) && (await autorizo(p1)) === 'Autorizó Laura Pérez', await totalTicket(p1));
  await ventaLibre(p1, 1500);
  await esperarLineas(p1, 2);
  v.ok('un importe tecleado por debajo del límite entra sin más', (await p1.locator('dialog[open]').count()) === 0 && (await totalTicket(p1)) === '-$20.64', await totalTicket(p1));
  const ventaDevolucion = await ventaEnServidor(await reembolsarEnEfectivo(p1));
  tickets += 1; autorizados += 1;
  v.ok('la devolución se guarda con la autorización de Laura (las reglas la aceptan)',
    ventaDevolucion?.tipo === 'devolucion' && ventaDevolucion.autorizadoPor === LAURA.codigo && ventaDevolucion.autorizacion === devolucionDeLaura?.id && ventaDevolucion.cambiosPrecio === 0 && ventaDevolucion.totalCentavos === -2064,
    resumen(ventaDevolucion));
  v.ok('el recibo de la devolución dice quién autorizó', new RegExp(`DEVOLUCIÓN[\\s\\S]*Autorizó\\s*${LAURA.codigo}`).test(await ultimaImpresion(p1)), (await ultimaImpresion(p1)).slice(-300));

  // Otra devolución, ahora con el precio cambiado: Laura autoriza la devolución y la administradora el precio.
  await pedirDevolucion(p1);
  await autorizarCon(p1, LAURA);
  anotar('devolucion-cruzada', LAURA);
  await esperarSinDialogo(p1);
  await escanear(p1);
  await pedirPrecio(p1, '3.99');
  aviso = await autorizarCon(p1, JEFA);
  anotar('devolucion', JEFA);
  await esperarSinDialogo(p1);
  v.ok('con el NIP de la administradora el precio de la devolución cambia y queda autorizada por ella',
    aviso === '' && /Precio cambiado/.test(await lineas(p1)) && (await autorizo(p1)) === 'Autorizó Rosa Méndez' && (await totalTicket(p1)) === '-$4.51', `${aviso} · ${await autorizo(p1)} · ${await totalTicket(p1)}`);
  const ventaDevolucionPrecio = await ventaEnServidor(await reembolsarEnEfectivo(p1));
  tickets += 1; autorizados += 1;
  v.ok('la devolución con cambio de precio se guarda con la autorización de la administradora (las reglas la aceptan)',
    ventaDevolucionPrecio?.tipo === 'devolucion' && ventaDevolucionPrecio.autorizadoPor === JEFA.codigo && ventaDevolucionPrecio.cambiosPrecio === 1 && ventaDevolucionPrecio.totalCentavos === -451, resumen(ventaDevolucionPrecio));

  // La devolución que autoriza la administradora desde el principio vale para todo, como siempre.
  await pedirDevolucion(p1);
  dialogo = await dialogoAutorizacion(p1);
  aviso = await autorizarCon(p1, JEFA);
  anotar('devolucion', JEFA);
  await esperarSinDialogo(p1);
  await ventaLibre(p1, 25000);
  await esperarLineas(p1, 1);
  v.ok('la devolución que autoriza la administradora vale para todo, como siempre: el importe grande entra sin otro NIP',
    dialogo.titulo === 'Autorizar devolución' && aviso === '' && (await p1.locator('dialog[open]').count()) === 0 && (await autorizo(p1)) === 'Autorizó Rosa Méndez' && (await totalTicket(p1)) === '-$250.00', `${aviso} · ${await totalTicket(p1)}`);
  const ventaDevolucionAdmin = await ventaEnServidor(await reembolsarEnEfectivo(p1));
  tickets += 1; autorizados += 1;
  v.ok('y se guarda con su autorización', ventaDevolucionAdmin?.tipo === 'devolucion' && ventaDevolucionAdmin.autorizadoPor === JEFA.codigo && ventaDevolucionAdmin.totalCentavos === -25000, resumen(ventaDevolucionAdmin));

  // ---- 5) al revés: María autoriza el descuento de Laura en la Caja 2
  await p2.bringToFront();
  v.ok('Laura sigue en su caja, con su turno, después de autorizar en la otra', await p2.isVisible('#pantalla-venta') && /Laura/.test(await p2.textContent('#barra-cajera')) && (await c.leerDoc('cajas/c2')).turnoActual === turno2);
  await escanear(p2);
  await pedirDescuento(p2);
  await esperarAutorizacion(p2);
  aviso = await probarNip(p2, LAURA.nip);
  v.ok('en su caja, Laura tampoco autoriza lo suyo', aviso === PROPIA, aviso);
  aviso = await autorizarCon(p2, MARIA);
  anotar('descuento-cruzado', MARIA, LAURA);
  await esperarSinDialogo(p2);
  v.ok('María autoriza el descuento de Laura', aviso === '' && /Desc\. 10 %/.test(await lineas(p2)) && (await autorizo(p2)) === 'Autorizó María López', `${aviso} · ${await autorizo(p2)}`);
  const ventaLaura = await ventaEnServidor(await cobrarEnEfectivo(p2));
  tickets += 1; autorizados += 1;
  v.ok('la venta de Laura llega al servidor con su sesión de siempre y la autorización de María',
    ventaLaura?.cajero === LAURA.codigo && ventaLaura.turno === turno2 && ventaLaura.autorizadoPor === MARIA.codigo && ventaLaura.descuentoLineasCentavos === 50, resumen(ventaLaura));
  await p1.bringToFront();
  await escanear(p1);
  const ventaNormal = await ventaEnServidor(await cobrarEnEfectivo(p1));
  tickets += 1;
  v.ok('y María sigue vendiendo en la suya: una venta sin descuento no lleva autorización',
    ventaNormal?.cajero === MARIA.codigo && ventaNormal.autorizadoPor === null && ventaNormal.autorizacion === null && ventaNormal.totalCentavos === 564, resumen(ventaNormal));
  guardadas = await autorizaciones();
  const enServidor = guardadas.map((a) => `${a.tipo}:${a.admin}→${a.cajero}`).sort();
  v.ok('en el servidor está cada autorización que se dio y ninguna más, a nombre de quien escribió su NIP y nunca de la cajera de ese turno',
    JSON.stringify(enServidor) === JSON.stringify([...esperadas].sort()) && guardadas.every((a) => a.admin !== a.cajero), `${enServidor.join(' ')} — esperadas: ${[...esperadas].sort().join(' ')}`);

  // ---- 6) el back office las marca y dice quién autorizó
  const admin = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  await c.entrar(admin.page, c.ADMIN.correo, c.ADMIN.contrasena);
  await admin.page.goto(`${c.BASE}/transacciones.html`);
  await admin.page.waitForSelector('#contenido:not([hidden])');
  await admin.page.waitForFunction((n) => document.querySelectorAll('#tabla-transacciones tbody tr').length === n, tickets, { timeout: 20000 }).catch(() => {});
  const filasTodas = await admin.page.locator('#tabla-transacciones tbody tr').count();
  const opcion = (await admin.page.textContent('#f-marca option[value="autorizada"]')).trim();
  await admin.page.selectOption('#f-marca', 'autorizada');
  const filasAutorizadas = await admin.page.$$eval('#tabla-transacciones tbody tr', (filas) => filas.map((tr) => tr.textContent));
  v.ok('en Transacciones, la marca «Con autorización» deja las ventas autorizadas (por otra cajera o por la administradora)',
    opcion === 'Con autorización' && filasTodas === tickets && filasAutorizadas.length === autorizados && filasAutorizadas.every((f) => /Autorizada/.test(f)), `${opcion} · ${filasAutorizadas.length} de ${filasTodas} (esperadas ${autorizados} de ${tickets})`);
  await admin.page.fill('#f-buscar', folioDescuento);
  await admin.page.locator('#tabla-transacciones tbody tr', { hasText: folioDescuento }).first().click();
  await admin.page.waitForSelector('dialog[open]');
  await admin.page.waitForFunction(() => /autorizó/.test(document.querySelector('dialog[open]')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
  const ficha = await admin.page.textContent('dialog[open]');
  v.ok('la ficha de la venta dice quién autorizó, y su historial lo nombra con lo que autorizó',
    new RegExp(`Autorizó\\s*${LAURA.codigo}`).test(ficha) && /Laura Pérez autorizó: Descuento de 10 % a TAJIN/.test(ficha) && /Laura Pérez autorizó: Descuento de 5 % a todo el ticket/.test(ficha), ficha.slice(0, 700));
  await admin.page.screenshot({ path: `${c.SALIDA}/cruzada-transaccion.png` });
  await admin.ctx.close();

  // ---- 7) en inglés
  await p2.bringToFront();
  await p2.evaluate(() => localStorage.setItem('aguila.idioma', 'en'));
  await recargar(p2, LAURA);
  await escanear(p2);
  await pedirDescuento(p2);
  dialogo = await dialogoAutorizacion(p2);
  aviso = await probarNip(p2, LAURA.nip);
  v.ok('en inglés, el diálogo y sus avisos salen en inglés',
    dialogo.titulo === 'Approve Discount' && dialogo.etiqueta === 'Approver’s PIN'
    && dialogo.nota === 'Another team member or an administrator enters their PIN here. It cannot be the cashier on this register. The shift stays open.'
    && aviso === 'That PIN belongs to the cashier on this register. Another team member or an administrator has to approve.', `${JSON.stringify(dialogo)} · ${aviso}`);
  await p2.screenshot({ path: `${c.SALIDA}/cruzada-ingles.png` });
  await abierto(p2).locator('.dlg__pie button').first().click();
  await esperarSinDialogo(p2);

  errores.push(...uno.errores, ...dos.errores, ...admin.errores);
  await browser.close();
}
