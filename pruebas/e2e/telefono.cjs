/**
 * App de teléfono del administrador (/telefono/), en un teléfono emulado y
 * sobre un día de tienda sembrado (semilla-dia.cjs):
 * - su propia entrada: solo administradores;
 * - Hoy: lo vendido, los avisos (solicitudes, faltantes) y las cajas;
 * - Ventas: la lista del día, búsqueda, filtros, ticket, recibo, devolución
 *   con su original y ticket cancelado;
 * - Turnos: el corte de un turno cerrado y el cierre, desde el teléfono, de
 *   uno que quedó abierto;
 * - Productos: búsqueda, cambio de precio (con su historial), desactivar y
 *   reactivar, y la cámara: un código del catálogo y uno nuevo que se da de alta;
 * - Más: aprobar y rechazar solicitudes, movimientos en vivo, reportes,
 *   idioma y cerrar sesión;
 * - lo que no debe pasar con el dedo: dos toques seguidos no cierran un turno, y
 *   cerrarlo sin contar el efectivo se pregunta aparte;
 * - lo que la app tiene que decir en vez de callar: otra estación cambió el
 *   precio, el teléfono está en otra zona horaria, una lectura falló (y se
 *   reintenta), un guardado quedó en cola o el servidor lo rechazó después;
 * - y sin internet (red cortada de verdad): abre con lo guardado en el teléfono,
 *   lo avisa, no verifica ni cierra turnos con datos viejos, y lo hecho sin
 *   señal se envía solo al volver.
 * Nada de esto toca las páginas de computadora ni la caja.
 */
const path = require('node:path');
const c = require('./comun.cjs');
const { sembrarDia, sembrarTurno, en } = require('./semilla-dia.cjs');
const { generarVideoUPC, argumentosCamaraFalsa } = require('./camara-falsa.cjs');
const { crearRed } = require('./red-cortable.cjs');

const URL_APP = `${c.BASE}/telefono/`;
/** Código válido que no está en el catálogo sembrado: un EAN-8 (8 dígitos). */
const UPC_NUEVO = '96385074';
const TELEFONO = { movil: true, permissions: ['camera'] };
/** Una zona que nunca coincide con la de las pruebas (va media hora corrida): un teléfono de viaje. */
const ZONA_LEJANA = 'Asia/Kolkata';
const FICHA_ADMIN = `staff/${encodeURIComponent(c.ADMIN.correo)}`;
/** Los avisos que la app pone cuando sus números no son de fiar: sin conexión, otra zona horaria, datos atrasados. */
const AVISOS_DE_CONTEXTO = '[data-zona="sin-conexion"], [data-zona="zona-horaria"], [data-alerta="sin-actualizar"]';
/** Un aviso normal se quita solo a los 4 s: lo que siga ahí después de esto es de los que no se quitan. */
const MAS_QUE_UN_AVISO_NORMAL_MS = 4500;

/** Abre la app y, si pide entrar, entra como administrador. */
async function entrar(page, url = URL_APP) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-pantalla="entrar"], .cascara', { timeout: 30000 });
  if (await page.locator('[data-pantalla="entrar"]').count()) {
    await page.fill('input[name="correo"]', c.ADMIN.correo);
    await page.fill('input[name="secreto"]', c.ADMIN.contrasena);
    await page.click('.entrar__forma button[type="submit"]');
  }
  await page.waitForSelector('.cascara', { timeout: 30000 });
}

/** Va a una pestaña (si ya está en ella no la toca: tocar la activa la sube al principio). */
async function pestana(page, id) {
  if ((await page.getAttribute(`[data-pestana="${id}"]`, 'aria-current')) !== 'page') await page.click(`[data-pestana="${id}"]`);
  await page.waitForSelector(`[data-vista="${id}"][aria-hidden="false"]`, { timeout: 15000 });
}

/** El «atrás» del teléfono: cierra la hoja o la pantalla de encima (`selector`) y espera a que se vaya. */
async function atras(page, selector) {
  await page.goBack();
  await page.waitForSelector(selector, { state: 'detached', timeout: 15000 });
}

const sinDesborde = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const textoDe = async (page, selector) => c.texto(await page.textContent(selector));
const textosDe = (page, selector) => page.$$eval(selector, (nodos) => nodos.map((n) => n.textContent.replace(/\s+/g, ' ').trim()));
const cuantos = (page, selector) => page.locator(selector).count();
const avisos = (page) => textosDe(page, '.aviso');
/** Los rótulos de las pestañas, en orden (sin el globo de pendientes). */
const pestanas = async (page) => (await textosDe(page, '.pestana > span:last-child')).join('|');
/** En vez de abrir el diálogo de impresión, guarda el texto de lo que iba a salir en el papel. */
function capturarImpresion(ctx) {
  return ctx.addInitScript(() => {
    window.__impresiones = [];
    window.print = () => {
      const zona = document.getElementById('zona-impresion');
      window.__impresiones.push([...(zona?.children ?? [])].map((n) => n.innerText).join('\n---\n'));
    };
  });
}
const ultimaImpresion = (page) => page.evaluate(() => window.__impresiones.at(-1) ?? '');
/** Cómo queda la página en el papel: qué más se ve además de la zona de impresión, y si el recibo cabe. */
async function enPapel(page) {
  // imprimir() quita «imprimiendo» con un setTimeout(0) al volver de window.print().
  await page.waitForFunction(() => !document.body.classList.contains('imprimiendo'), null, { timeout: 5000 });
  await page.emulateMedia({ media: 'print' });
  const papel = await page.evaluate(() => {
    const zona = document.getElementById('zona-impresion');
    const recibo = zona?.querySelector('.recibo');
    return {
      zona: zona ? getComputedStyle(zona).display : 'falta',
      recibos: zona?.querySelectorAll('.recibo').length ?? 0,
      desborde: recibo ? recibo.scrollWidth - recibo.clientWidth : -1,
      otros: [...document.body.children].filter((n) => n.id !== 'zona-impresion' && getComputedStyle(n).display !== 'none')
        .map((n) => `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}${n.classList.length ? `.${[...n.classList].join('.')}` : ''}`),
    };
  });
  await page.emulateMedia({ media: 'screen' });
  return papel;
}
/** Espera el aviso (el de abajo de la pantalla) que contiene ese texto; devuelve si salió. */
function esperarAviso(page, fragmento, timeout = 20000) {
  return page.waitForFunction((f) => [...document.querySelectorAll('.aviso')].some((a) => a.textContent.includes(f)), fragmento, { timeout })
    .then(() => true, () => false);
}
/** Espera a que haya exactamente `n` elementos con ese selector; devuelve si llegó. */
function esperarCuantos(page, selector, n, timeout = 15000) {
  return page.waitForFunction(([s, total]) => document.querySelectorAll(s).length === total, [selector, n], { timeout })
    .then(() => true, () => false);
}

/** Espera a que `selector` tenga exactamente ese texto; devuelve si llegó. */
function esperarTexto(page, selector, esperado, timeout = 20000) {
  return page.waitForFunction(([s, e]) => document.querySelector(s)?.textContent.replace(/\s+/g, ' ').trim() === e, [selector, esperado], { timeout })
    .then(() => true, () => false);
}
/**
 * Marca lo que hay pintado en `selector`. Sirve para esperar a que una pantalla se pinte DE NUEVO
 * cuando lo nuevo puede decir lo mismo que lo viejo: se espera a `selector:not([data-viejo])`.
 */
const marcarViejo = (page, selector) => page.$$eval(selector, (nodos) => nodos.forEach((n) => { n.dataset.viejo = '1'; }));
/** Espera a que aparezca `selector`; devuelve si llegó. */
const esperarQueSalga = (page, selector, timeout = 20000) => page.waitForSelector(selector, { timeout }).then(() => true, () => false);
/** Espera a que `selector` ya no esté; devuelve si se fue. */
const esperarQueSeVaya = (page, selector, timeout = 20000) => page.waitForSelector(selector, { state: 'detached', timeout }).then(() => true, () => false);

/**
 * La caja de `selector` cuando ya no se mueve (la pantalla terminó de entrar) y lo recién abierto
 * ya atiende toques (medio segundo después de abrirse): el sitio donde pondría el dedo una persona.
 */
async function cajaQuieta(page, selector) {
  await page.waitForFunction(() => !document.querySelector('.pantalla__pie--recien, .hoja__capa--recien'), null, { timeout: 10000 });
  let antes = null;
  for (let i = 0; i < 50; i += 1) {
    const caja = await page.locator(selector).boundingBox();
    if (antes && caja && ['x', 'y', 'width', 'height'].every((lado) => caja[lado] === antes[lado])) return caja;
    antes = caja;
    await page.waitForTimeout(100);
  }
  return antes;
}

/** Cambia un solo campo de un documento saltándose la app (como lo haría otra estación o la consola). */
const parche = (ruta, campo, valor) => c.rest('PATCH', `${ruta}?updateMask.fieldPaths=${campo}`, c.campos({ [campo]: valor }));
/** Lee un documento cada medio segundo hasta que cumple `listo` (o se acaba el plazo); devuelve lo último leído. */
async function esperarDoc(ruta, listo, plazoMs = 60000) {
  const hasta = Date.now() + plazoMs;
  let doc = await c.leerDoc(ruta);
  while (!listo(doc) && Date.now() < hasta) {
    await new Promise((resolver) => { setTimeout(resolver, 500); });
    doc = await c.leerDoc(ruta);
  }
  return doc;
}

/**
 * Red a medias: el servidor sigue contestando las lecturas, pero los guardados
 * no salen (se retienen las peticiones de escritura de Firestore). `soltar()`
 * las deja fallar y quita el freno: el SDK las reintenta solo, como al volver la señal.
 */
const ESCRITURAS = /google\.firestore\.v1\.Firestore\/Write\//;
async function retenerEscrituras(page) {
  const retenidas = [];
  const manejador = (ruta) => { retenidas.push(ruta); };
  await page.route(ESCRITURAS, manejador);
  return {
    async soltar() {
      await page.unroute(ESCRITURAS, manejador);
      for (const ruta of retenidas) await ruta.abort('failed').catch(() => {});
    },
  };
}

(async () => {
  const v = c.verificador('telefono');
  const errores = [];
  let browser = null;
  let sesion = null;
  let red = null;
  try {
  const d = await sembrarDia();
  const { dinero } = d;
  const luis = d.turnos.luis.turno;
  const ayer = d.turnos.ayer.turno;
  const ventasMaria = d.turnos.maria.ventas;

  // Videos para la cámara falsa: un código del catálogo y uno que no está.
  const generador = await c.abrirNavegador();
  const videoTajin = await generarVideoUPC(generador, d.PRODUCTOS.tajin.upc, path.join(c.SALIDA, 'telefono-camara-tajin.y4m'));
  const videoNuevo = await generarVideoUPC(generador, UPC_NUEVO, path.join(c.SALIDA, 'telefono-camara-nuevo.y4m'));
  await generador.close();

  // =================================================================== 1) la cámara apunta a TAJIN
  browser = await c.abrirNavegador({ args: argumentosCamaraFalsa(videoTajin) });
  sesion = await c.nuevaPagina(browser, TELEFONO);
  let { page } = sesion;
  await capturarImpresion(sesion.ctx);

  // ----- entrada
  await page.goto(URL_APP, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-pantalla="entrar"]', { timeout: 30000 });
  v.ok('sin sesión, la app muestra su propia entrada (no manda a la de computadora)', /\/telefono\/$/.test(page.url()) && await page.isVisible('.entrar__forma'), page.url());
  v.ok('la entrada cabe en el teléfono, sin desplazamiento a lo ancho', await sinDesborde(page));
  await page.screenshot({ path: `${c.SALIDA}/telefono-entrar.png` });
  await page.fill('input[name="correo"]', c.ADMIN.correo);
  await page.fill('input[name="secreto"]', 'NoEsLaClave1');
  await page.click('.entrar__forma button[type="submit"]');
  await page.waitForSelector('.entrar__forma .mensaje--error:not([hidden])', { timeout: 20000 });
  v.ok('una contraseña equivocada no entra, y lo dice', (await textoDe(page, '.entrar__forma .mensaje')) === 'Correo, NIP o contraseña incorrectos.' && await cuantos(page, '.cascara') === 0, await textoDe(page, '.entrar__forma .mensaje'));
  await page.fill('input[name="correo"]', c.EMPLEADA.codigo);
  await page.fill('input[name="secreto"]', c.EMPLEADA.nip);
  await page.click('.entrar__forma button[type="submit"]');
  const soloAdmin = await page.waitForFunction(() => /solo para administradores/.test(document.querySelector('.entrar__forma .mensaje')?.textContent ?? ''), null, { timeout: 20000 }).then(() => true, () => false);
  v.ok('una cajera (no administradora) no entra: la app es solo para administradores', soloAdmin && await cuantos(page, '.cascara') === 0, await textoDe(page, '.entrar__forma .mensaje'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-pantalla="entrar"], .cascara', { timeout: 30000 });
  v.ok('y su sesión no queda abierta en el teléfono', await cuantos(page, '[data-pantalla="entrar"]') === 1 && await cuantos(page, '.cascara') === 0);
  await entrar(page);
  v.ok('el administrador entra y ve las cinco pestañas, con Hoy abierta', (await pestanas(page)) === 'Hoy|Ventas|Turnos|Productos|Más'
    && (await page.getAttribute('[data-pestana="hoy"]', 'aria-current')) === 'page', await pestanas(page));

  // ----- Hoy
  const totalHoy = await esperarTexto(page, '[data-vista="hoy"] [data-cifra="total"]', dinero(d.hoy.total));
  v.ok('Hoy: lo vendido en todas las cajas, con impuesto y restando la devolución', totalHoy, `${await textoDe(page, '[data-vista="hoy"] [data-cifra="total"]')} (esperado ${dinero(d.hoy.total)})`);
  v.ok('Hoy: tickets, devoluciones e impuesto cobrado', (await textoDe(page, '[data-vista="hoy"] [data-dato="tickets"] .heroe__dato-valor')) === String(d.hoy.tickets)
    && /^1 devoluci/.test(await textoDe(page, '[data-vista="hoy"] [data-dato="tickets"] .heroe__dato-detalle'))
    && (await textoDe(page, '[data-vista="hoy"] [data-dato="impuesto"] .heroe__dato-valor')) === dinero(d.hoy.impuesto),
  await textoDe(page, '[data-vista="hoy"] .heroe__fila'));
  await page.waitForSelector('[data-vista="hoy"] [data-alerta="solicitudes"]', { timeout: 15000 });
  await page.waitForSelector('[data-vista="hoy"] [data-alerta="faltantes"]', { timeout: 15000 });
  v.ok('Hoy avisa de las 3 solicitudes pendientes, también en el globo de «Más»', /^3 solicitudes pendientes/.test(await textoDe(page, '[data-alerta="solicitudes"]'))
    && (await textoDe(page, '[data-pestana="mas"] .pestana__globo')) === '3', await textoDe(page, '[data-alerta="solicitudes"]'));
  v.ok('Hoy avisa del faltante de $5.00 y de quién fue', /Faltante de \$5\.00 en un turno de hoy.*Luis Ortega · Caja 2/.test(await textoDe(page, '[data-alerta="faltantes"]')), await textoDe(page, '[data-alerta="faltantes"]'));
  await page.waitForSelector('[data-vista="hoy"] [data-caja="talbot-1"][data-estado="abierta"]', { timeout: 15000 });
  v.ok('Hoy: la Caja 1 abierta con María y lo que lleva; la Caja 2 libre', /María López/.test(await textoDe(page, '[data-caja="talbot-1"]'))
    && (await textoDe(page, '[data-caja="talbot-1"] .fila__valor')) === dinero(ventasMaria.reduce((suma, x) => suma + x.totalCentavos, 0))
    && await cuantos(page, '[data-vista="hoy"] [data-caja="talbot-2"][data-estado="libre"]') === 1, await textoDe(page, '[data-caja="talbot-1"]'));
  const leyenda = Object.fromEntries(await page.$$eval('[data-vista="hoy"] [data-zona="pagos"] .leyenda li', (lis) => lis.map((li) => [li.dataset.parte, li.querySelector('.leyenda__cifra').textContent.trim()])));
  v.ok('Hoy: las formas de pago con lo que entró por cada una', ['efectivo', 'debito', 'credito'].every((m) => leyenda[m] === dinero(d.hoy.porMetodo[m])), JSON.stringify(leyenda));
  v.ok('Hoy: la gráfica por hora tiene su tabla para lectores de pantalla y cabe en el teléfono', await cuantos(page, '[data-vista="hoy"] [data-seccion="horas"] svg') === 1 && await sinDesborde(page));
  const enVivo = await esperarTexto(page, '[data-vista="hoy"] .vivo', 'En vivo');
  v.ok('con conexión y en la zona de la tienda, Hoy dice «En vivo» y no pone avisos de sin conexión, de zona horaria ni de datos atrasados', enVivo && await cuantos(page, AVISOS_DE_CONTEXTO) === 0,
    `${await textoDe(page, '[data-vista="hoy"] .vivo')} · ${(await textosDe(page, AVISOS_DE_CONTEXTO)).join(' | ') || 'sin avisos'}`);
  await page.screenshot({ path: `${c.SALIDA}/telefono-hoy.png` });
  await page.click('[data-vista="hoy"] [data-alerta="faltantes"]');
  await page.waitForSelector('[data-pantalla="turno"] [data-seccion="efectivo"]', { timeout: 20000 });
  v.ok('tocar el aviso del faltante abre ese turno', (await textoDe(page, '[data-pantalla="turno"] .barra__titulo')) === 'Luis Ortega' && await cuantos(page, '[data-pantalla="turno"] [data-resultado="faltante"]') === 1);
  await atras(page, '[data-pantalla="turno"]');
  v.ok('el «atrás» del teléfono cierra la pantalla y vuelve a Hoy (no sale de la app)', /\/telefono\//.test(page.url()) && await page.isVisible('[data-vista="hoy"] [data-cifra="total"]'), page.url());

  // ----- Ventas
  await pestana(page, 'ventas');
  await page.waitForSelector('[data-vista="ventas"] [data-tx]', { timeout: 20000 });
  // El ticket cancelado sale de los movimientos del turno, que llegan un momento después que las ventas.
  await esperarCuantos(page, '[data-vista="ventas"] [data-tx]', d.hoy.ventas.length + 1);
  const cobradasHoy = d.hoy.ventas.filter((x) => x.tipo !== 'devolucion');
  const vendidoHoy = cobradasHoy.reduce((suma, x) => suma + x.totalCentavos, 0);
  const devueltoHoy = -d.hoy.ventas.filter((x) => x.tipo === 'devolucion').reduce((suma, x) => suma + x.totalCentavos, 0);
  let resumen = await textoDe(page, '[data-vista="ventas"] .resumen-lista');
  v.ok('Ventas: todas las transacciones del día, con lo vendido, lo devuelto y el ticket anulado', await cuantos(page, '[data-vista="ventas"] [data-tx]') === d.hoy.ventas.length + 1
    && resumen.includes(`${d.hoy.ventas.length + 1} transacciones`) && resumen.includes(`vendido ${dinero(vendidoHoy)}`) && resumen.includes(`devuelto ${dinero(devueltoHoy)}`) && resumen.includes('1 anulada'), resumen);
  v.ok('Ventas: la más reciente va arriba', (await page.getAttribute('[data-vista="ventas"] [data-tx] >> nth=0', 'data-tx')) === 'turno-hoy-maria-v7');
  await page.fill('[data-vista="ventas"] .buscador__campo', 'maseca');
  const conMaseca = d.hoy.ventas.filter((x) => x.lineas.some((l) => /maseca/i.test(l.nombre))).length;
  await page.waitForFunction((n) => document.querySelectorAll('[data-vista="ventas"] [data-tx]').length === n, conMaseca, { timeout: 10000 }).catch(() => {});
  v.ok('Ventas: buscar por un artículo deja solo los tickets que lo llevan', conMaseca > 0 && await cuantos(page, '[data-vista="ventas"] [data-tx]') === conMaseca, `${await cuantos(page, '[data-vista="ventas"] [data-tx]')} de ${conMaseca}`);
  await page.fill('[data-vista="ventas"] .buscador__campo', '');
  await page.click('[data-vista="ventas"] .btn-cuadro[aria-label="Filtros"]');
  await page.waitForSelector('[data-hoja="filtros"]');
  await page.selectOption('[data-hoja="filtros"] [data-filtro="estado"]', 'devolucion');
  await page.click('[data-hoja="filtros"] .hoja__pie .btn:not(.btn--claro)');
  await page.waitForSelector('[data-hoja="filtros"]', { state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('[data-vista="ventas"] [data-tx]').length === 1, null, { timeout: 10000 }).catch(() => {});
  v.ok('Ventas: el filtro por estado deja la devolución y marca el botón de filtros', (await page.getAttribute('[data-vista="ventas"] [data-tx] >> nth=0', 'data-estado')) === 'devolucion'
    && await cuantos(page, '[data-vista="ventas"] [data-tx]') === 1 && (await textoDe(page, '[data-vista="ventas"] .btn-cuadro__n')) === '1');
  await page.click('[data-vista="ventas"] [data-tx="turno-hoy-maria-v6"]');
  await page.waitForSelector('[data-pantalla="ticket"] [data-seccion="detalles"]');
  const devolucion = ventasMaria[5];
  v.ok('la devolución muestra el total devuelto, quién la autorizó y el ticket original', (await textoDe(page, '[data-pantalla="ticket"] [data-cifra="total"]')) === dinero(devolucion.totalCentavos)
    && new RegExp(`Autorizó\\s*${c.ADMIN.nombre.replace(/[()]/g, '\\$&')}`).test(await textoDe(page, '[data-pantalla="ticket"] [data-seccion="detalles"]'))
    && (await textoDe(page, '[data-pantalla="ticket"] .enlace--dato')) === ventasMaria[0].folio, await textoDe(page, '[data-pantalla="ticket"] [data-seccion="detalles"]'));
  await page.click('[data-pantalla="ticket"] .enlace--dato');
  await page.waitForFunction(() => document.querySelectorAll('[data-pantalla="ticket"]').length === 2, null, { timeout: 15000 });
  v.ok('tocar el ticket original lo abre encima', (await textoDe(page, '[data-pantalla="ticket"] >> nth=1 >> .barra__titulo')) === `Ticket ${ventasMaria[0].folio}`);
  await page.goBack();
  await page.waitForFunction(() => document.querySelectorAll('[data-pantalla="ticket"]').length === 1, null, { timeout: 15000 });
  await atras(page, '[data-pantalla="ticket"]');
  await page.click('[data-vista="ventas"] .btn-cuadro[aria-label="Filtros"]');
  await page.waitForSelector('[data-hoja="filtros"]');
  await page.click('[data-hoja="filtros"] .hoja__pie .btn--claro');
  await page.waitForSelector('[data-hoja="filtros"]', { state: 'detached' });
  await page.waitForFunction((n) => document.querySelectorAll('[data-vista="ventas"] [data-tx]').length === n, d.hoy.ventas.length + 1, { timeout: 10000 }).catch(() => {});
  v.ok('«Quitar filtros» devuelve la lista completa', await cuantos(page, '[data-vista="ventas"] [data-tx]') === d.hoy.ventas.length + 1 && await page.isHidden('[data-vista="ventas"] .btn-cuadro__n'));

  const conDescuento = ventasMaria[3];
  await page.click('[data-vista="ventas"] [data-tx="turno-hoy-maria-v4"]');
  await page.waitForSelector('[data-pantalla="ticket"] [data-seccion="pago"]');
  const pago = await textoDe(page, '[data-pantalla="ticket"] [data-seccion="pago"]');
  v.ok('un ticket muestra su total, sus artículos, el descuento y sus marcas', (await textoDe(page, '[data-pantalla="ticket"] .barra__titulo')) === `Ticket ${conDescuento.folio}`
    && (await textoDe(page, '[data-pantalla="ticket"] [data-cifra="total"]')) === dinero(conDescuento.totalCentavos)
    && await cuantos(page, '[data-pantalla="ticket"] [data-seccion="articulos"] .linea') === conDescuento.lineas.length
    && pago.includes(`Descuentos${dinero(-conDescuento.descuentoTicketCentavos)}`) && pago.includes(`Total${dinero(conDescuento.totalCentavos)}`)
    && /Descuento/.test(await textoDe(page, '[data-pantalla="ticket"] .cabeza .chips')) && /Autorizada/.test(await textoDe(page, '[data-pantalla="ticket"] .cabeza .chips')),
  `${pago} · ${await textoDe(page, '[data-pantalla="ticket"] .cabeza .chips')}`);
  await page.screenshot({ path: `${c.SALIDA}/telefono-ticket.png` });
  await page.click('[data-pantalla="ticket"] .pantalla__pie .btn >> nth=0');
  await page.waitForSelector('[data-hoja="recibo"] .recibo');
  const recibo = await textoDe(page, '[data-hoja="recibo"] .recibo');
  v.ok('«Ver el recibo» lo muestra como sale impreso: tienda, recibo y total', /EL ÁGUILA MARKET/i.test(recibo) && recibo.includes(conDescuento.folio) && recibo.includes(dinero(conDescuento.totalCentavos)), recibo.slice(0, 200));
  v.ok('el recibo cabe en la pantalla del teléfono', await page.$eval('[data-hoja="recibo"] .recibo', (r) => r.getBoundingClientRect().right <= window.innerWidth + 1 && r.getBoundingClientRect().left >= -1));
  await page.click('[data-hoja="recibo"] .hoja__pie .btn');
  const copia = await ultimaImpresion(page);
  v.ok('«Reimprimir recibo» manda a imprimir el recibo, marcado como copia', /COPIA/.test(copia) && copia.includes(conDescuento.folio) && copia.includes(dinero(conDescuento.totalCentavos)), copia.slice(0, 200));
  let papel = await enPapel(page);
  v.ok('en el papel sale solo el recibo, entero: nada de la app', papel.zona === 'block' && papel.recibos === 1 && papel.desborde === 0 && papel.otros.length === 0, JSON.stringify(papel));
  await atras(page, '[data-hoja="recibo"]');
  v.ok('«atrás» cierra solo la hoja del recibo: el ticket sigue abierto', await cuantos(page, '[data-pantalla="ticket"]') === 1);
  await atras(page, '[data-pantalla="ticket"]');
  await page.click('[data-vista="ventas"] [data-tx][data-estado="anulada"]');
  await page.waitForSelector('[data-pantalla="cancelacion"]');
  v.ok('el ticket cancelado muestra el importe que no se cobró', (await textoDe(page, '[data-pantalla="cancelacion"] .cabeza__valor')) === '$11.28' && /no se cobró/.test(await textoDe(page, '[data-pantalla="cancelacion"] .nota')));
  await atras(page, '[data-pantalla="cancelacion"]');
  await page.click('[data-vista="ventas"] .seg__op[data-valor="ayer"]');
  await page.waitForFunction((n) => document.querySelectorAll('[data-vista="ventas"] [data-tx]').length === n, d.turnos.ayer.ventas.length, { timeout: 15000 }).catch(() => {});
  resumen = await textoDe(page, '[data-vista="ventas"] .resumen-lista');
  v.ok('Ventas de ayer: sus tickets y su total', await cuantos(page, '[data-vista="ventas"] [data-tx]') === d.turnos.ayer.ventas.length && resumen.includes(`vendido ${dinero(ayer.resumen.totalCentavos)}`), resumen);
  v.ok('Ventas cabe en el teléfono', await sinDesborde(page));
  await page.click('[data-vista="ventas"] .seg__op[data-valor="hoy"]');

  // ----- Turnos
  await pestana(page, 'turnos');
  await page.waitForSelector('[data-vista="turnos"] [data-seccion="periodo"] [data-turno]', { timeout: 20000 });
  v.ok('Turnos: el de María sale en «Abiertos ahora» y el de Luis, cerrado con faltante', await cuantos(page, '[data-vista="turnos"] [data-seccion="abiertos"] [data-turno="turno-hoy-maria"]') === 1
    && await cuantos(page, '[data-vista="turnos"] [data-seccion="periodo"] [data-turno="turno-hoy-luis"][data-cuadre="faltante"]') === 1);
  v.ok('Turnos de hoy: lo vendido por los turnos cerrados y el faltante', (await textoDe(page, '[data-vista="turnos"] [data-kpi="vendido"] .kpi__valor')) === dinero(luis.resumen.totalCentavos)
    && (await textoDe(page, '[data-vista="turnos"] [data-kpi="faltantes"] .kpi__valor')) === '$5.00', await textoDe(page, '[data-vista="turnos"] [data-zona="kpis"]'));
  await page.click('[data-vista="turnos"] .seg__op[data-valor="semana"]');
  await page.waitForSelector('[data-vista="turnos"] [data-turno="turno-ayer-maria"]', { timeout: 15000 });
  v.ok('Turnos de 7 días: aparece el de ayer, que cuadró', (await page.getAttribute('[data-vista="turnos"] [data-turno="turno-ayer-maria"]', 'data-cuadre')) === 'cuadra'
    && (await textoDe(page, '[data-vista="turnos"] [data-kpi="vendido"] .kpi__valor')) === dinero(luis.resumen.totalCentavos + ayer.resumen.totalCentavos), await textoDe(page, '[data-vista="turnos"] [data-zona="kpis"]'));
  await page.click('[data-vista="turnos"] .seg__op[data-valor="hoy"]');
  await page.waitForSelector('[data-vista="turnos"] [data-turno="turno-ayer-maria"]', { state: 'detached', timeout: 15000 });
  await page.click('[data-vista="turnos"] [data-seccion="periodo"] [data-turno="turno-hoy-luis"]');
  await page.waitForSelector('[data-pantalla="turno"] [data-seccion="efectivo"]', { timeout: 20000 });
  const efectivoLuis = await textoDe(page, '[data-pantalla="turno"] [data-seccion="efectivo"]');
  v.ok('el turno de Luis explica el efectivo: fondo, ventas, el retiro, lo esperado, lo contado y el faltante',
    (await textoDe(page, '[data-pantalla="turno"] [data-paso="esperado"] dd')) === dinero(luis.resumen.efectivo.esperadoCentavos)
    && (await textoDe(page, '[data-pantalla="turno"] [data-paso="contado"] dd')) === dinero(luis.efectivoContadoCentavos)
    && /\$20\.00/.test(await textoDe(page, '[data-pantalla="turno"] [data-paso="retiros"]'))
    && /\$5\.00/.test(await textoDe(page, '[data-pantalla="turno"] [data-resultado="faltante"]')), efectivoLuis);
  v.ok('y lo vendido en el turno', (await textoDe(page, '[data-pantalla="turno"] [data-cifra="vendido"]')) === dinero(luis.resumen.totalCentavos));
  await page.screenshot({ path: `${c.SALIDA}/telefono-turno.png` });
  await page.click('[data-pantalla="turno"] .pantalla__pie .btn >> nth=0');
  await page.waitForSelector('[data-hoja="corte"] .recibo');
  const corte = await textoDe(page, '[data-hoja="corte"] .recibo');
  v.ok('«Ver el corte Z» muestra el corte como sale impreso', /CIERRE DE TURNO \(Z\)/.test(corte) && /Luis Ortega/.test(corte) && corte.includes(dinero(luis.resumen.totalCentavos)), corte.slice(0, 160));
  await page.click('[data-hoja="corte"] .hoja__pie .btn');
  const corteImpreso = await ultimaImpresion(page);
  papel = await enPapel(page);
  v.ok('«Imprimir corte Z» manda a imprimir ese corte, y en el papel sale solo', /CIERRE DE TURNO \(Z\)/.test(corteImpreso) && /Luis Ortega/.test(corteImpreso) && corteImpreso.includes(dinero(luis.resumen.totalCentavos))
    && papel.zona === 'block' && papel.recibos === 1 && papel.desborde === 0 && papel.otros.length === 0, `${corteImpreso.slice(0, 120)} · ${JSON.stringify(papel)}`);
  await atras(page, '[data-hoja="corte"]');
  await page.click('[data-pantalla="turno"] .pantalla__pie .btn >> nth=1');
  await page.waitForSelector('[data-hoja="verificar"] .mensaje');
  v.ok('«Verificar» compara el corte guardado con las ventas: cuadra', (await page.getAttribute('[data-hoja="verificar"] .mensaje', 'data-resultado')) === 'ok'
    && /^Cuadra: el corte guardado coincide con los 5 tickets y 1 movimientos/.test(await textoDe(page, '[data-hoja="verificar"] .mensaje')), await textoDe(page, '[data-hoja="verificar"] .mensaje'));
  await atras(page, '[data-hoja="verificar"]');
  await atras(page, '[data-pantalla="turno"]');

  // El turno de María quedó abierto: el administrador lo cierra desde el teléfono.
  const esperadoMaria = d.m.turnos.resumirTurno({ turno: d.turnos.maria.turno, ventas: ventasMaria, movimientos: d.turnos.maria.movimientos, hasta: Date.now() }).efectivo.esperadoCentavos;
  await page.click('[data-vista="turnos"] [data-seccion="abiertos"] [data-turno="turno-hoy-maria"]');
  await page.waitForSelector('[data-pantalla="turno"] [data-seccion="efectivo"]', { timeout: 20000 });
  v.ok('el turno abierto dice lo que debería haber en el cajón en este momento', (await textoDe(page, '[data-pantalla="turno"] [data-paso="esperado"] dd')) === dinero(esperadoMaria)
    && await cuantos(page, '[data-pantalla="turno"] [data-resultado]') === 0, `${await textoDe(page, '[data-pantalla="turno"] [data-paso="esperado"] dd')} (esperado ${dinero(esperadoMaria)})`);
  v.ok('sus tickets se cuentan sin el cancelado, que va aparte en el título', (await textoDe(page, '[data-pantalla="turno"] [data-seccion="tickets"] .sec__titulo')) === `Tickets (${ventasMaria.length})`
    && (await textoDe(page, '[data-pantalla="turno"] [data-seccion="tickets"] .sec__nota')) === 'y 1 cancelado'
    && await cuantos(page, '[data-pantalla="turno"] [data-seccion="tickets"] [data-tx]') === ventasMaria.length + 1,
  `${await textoDe(page, '[data-pantalla="turno"] [data-seccion="tickets"] .sec__cab')} · ${await cuantos(page, '[data-pantalla="turno"] [data-seccion="tickets"] [data-tx]')} filas`);
  // Dos toques seguidos en «Cerrar este turno»: el segundo cae justo donde la hoja pone su propio botón de cerrar.
  const botonCerrar = await cajaQuieta(page, '[data-pantalla="turno"] .pantalla__pie .btn--peligro');
  const dedo = { x: botonCerrar.x + botonCerrar.width / 2, y: botonCerrar.y + botonCerrar.height / 2 };
  const primerToque = Date.now();
  await page.touchscreen.tap(dedo.x, dedo.y);
  await page.waitForTimeout(250);
  const abiertaConElPrimero = await cuantos(page, '[data-hoja="cerrar-turno"]') === 1;
  await page.touchscreen.tap(dedo.x, dedo.y);
  const entreToques = Date.now() - primerToque;
  await page.waitForSelector('[data-hoja="cerrar-turno"]');
  await page.waitForTimeout(1500);
  v.ok('dos toques seguidos en «Cerrar este turno»: el primero abre la hoja y el turno sigue abierto', abiertaConElPrimero && (await c.leerDoc('turnos/turno-hoy-maria')).estado === 'abierto'
    && await cuantos(page, '[data-hoja="cerrar-turno"]') === 1, `${entreToques} ms entre los dos toques`);
  // (Si la máquina va tan lenta que pasó más de medio segundo entre los dos, el segundo ya cuenta y la hoja pregunta: tampoco cierra.)
  v.ok('el segundo toque no cuenta: una hoja recién abierta no reacciona durante medio segundo', entreToques >= 450 || await cuantos(page, '[data-hoja="cerrar-turno"] [data-accion="sin-contar"]') === 0,
    `${entreToques} ms · ${(await textosDe(page, '[data-hoja="cerrar-turno"] .hoja__pie .btn')).join('|')}`);
  // Sin escribir el efectivo contado, cerrar se pregunta aparte.
  if (await cuantos(page, '[data-hoja="cerrar-turno"] [data-accion="sin-contar"]') === 0) await page.click('[data-hoja="cerrar-turno"] .hoja__pie .btn--peligro');
  await page.waitForSelector('[data-hoja="cerrar-turno"] [data-accion="sin-contar"]');
  v.ok('sin el efectivo contado no cierra: avisa de que quedaría «sin conteo» y pregunta', (await textosDe(page, '[data-hoja="cerrar-turno"] .hoja__pie .btn')).join('|') === 'Cerrar sin contar|Contar primero'
    && /^No escribiste el efectivo contado/.test(await textoDe(page, '[data-hoja="cerrar-turno"] .mensaje')) && (await c.leerDoc('turnos/turno-hoy-maria')).estado === 'abierto',
  `${(await textosDe(page, '[data-hoja="cerrar-turno"] .hoja__pie .btn')).join('|')} · ${await textoDe(page, '[data-hoja="cerrar-turno"] .mensaje')}`);
  await page.screenshot({ path: `${c.SALIDA}/telefono-cerrar-sin-contar.png` });
  // El dedo sigue en el mismo sitio: ahí queda «Contar primero», no «Cerrar sin contar».
  await page.touchscreen.tap(dedo.x, dedo.y);
  await esperarQueSeVaya(page, '[data-hoja="cerrar-turno"] [data-accion="sin-contar"]', 5000);
  v.ok('un toque más en el mismo sitio cae en «Contar primero»: vuelve al conteo y el turno sigue abierto', (await textosDe(page, '[data-hoja="cerrar-turno"] .hoja__pie .btn')).join('|') === 'Cancelar|Cerrar el turno'
    && await page.$eval('[data-hoja="cerrar-turno"] [data-campo="contado"]', (campo) => document.activeElement === campo) && (await c.leerDoc('turnos/turno-hoy-maria')).estado === 'abierto',
  (await textosDe(page, '[data-hoja="cerrar-turno"] .hoja__pie .btn')).join('|'));
  await page.fill('[data-hoja="cerrar-turno"] [data-campo="contado"]', 'abc');
  await page.click('[data-hoja="cerrar-turno"] .hoja__pie .btn--peligro');
  await page.waitForSelector('[data-hoja="cerrar-turno"] .mensaje--error:not([hidden])');
  v.ok('un importe mal escrito no cierra el turno', (await c.leerDoc('turnos/turno-hoy-maria')).estado === 'abierto', await textoDe(page, '[data-hoja="cerrar-turno"] .mensaje'));
  const contadoMaria = esperadoMaria - 200;
  await page.fill('[data-hoja="cerrar-turno"] [data-campo="contado"]', (contadoMaria / 100).toFixed(2));
  await page.screenshot({ path: `${c.SALIDA}/telefono-cerrar-turno.png` });
  await page.click('[data-hoja="cerrar-turno"] .hoja__pie .btn--peligro');
  await page.waitForSelector('[data-hoja="cerrar-turno"]', { state: 'detached', timeout: 30000 });
  await page.waitForSelector('[data-pantalla="turno"] [data-resultado="faltante"]', { timeout: 20000 });
  const cerrado = await c.leerDoc('turnos/turno-hoy-maria');
  const totalMaria = ventasMaria.reduce((suma, x) => suma + x.totalCentavos, 0);
  v.ok('cerrar el turno desde el teléfono lo guarda cerrado a nombre del administrador, con su corte',
    cerrado.estado === 'cerrado' && cerrado.cierreForzado === true && cerrado.cerradoPor === c.ADMIN.correo && cerrado.notaCierre === 'Cerrado desde el teléfono'
    && cerrado.efectivoContadoCentavos === contadoMaria && cerrado.diferenciaCentavos === -200
    && cerrado.resumen.efectivo.esperadoCentavos === esperadoMaria && cerrado.resumen.totalCentavos === totalMaria && cerrado.resumen.ventas === 6 && cerrado.resumen.devoluciones === 1,
    JSON.stringify({ estado: cerrado.estado, forzado: cerrado.cierreForzado, por: cerrado.cerradoPor, contado: cerrado.efectivoContadoCentavos, dif: cerrado.diferenciaCentavos, total: cerrado.resumen?.totalCentavos }));
  v.ok('todos los importes del cierre son centavos enteros', [cerrado.efectivoContadoCentavos, cerrado.diferenciaCentavos, cerrado.resumen.totalCentavos, cerrado.resumen.efectivo.esperadoCentavos].every(Number.isInteger));
  v.ok('y la caja queda libre', (await c.leerDoc('cajas/talbot-1')).turnoActual === null);
  v.ok('la pantalla dice «Turno cerrado» y enseña el faltante de $2.00', (await avisos(page)).some((a) => a.includes('Turno cerrado')) && /\$2\.00/.test(await textoDe(page, '[data-pantalla="turno"] [data-resultado="faltante"]')), (await avisos(page)).join(' | '));
  await atras(page, '[data-pantalla="turno"]');
  await page.waitForSelector('[data-vista="turnos"] [data-seccion="abiertos"] [data-turno]', { state: 'detached', timeout: 15000 }).catch(() => {});
  v.ok('ya no hay turnos abiertos en la lista', await cuantos(page, '[data-vista="turnos"] [data-seccion="abiertos"] [data-turno]') === 0
    && await cuantos(page, '[data-vista="turnos"] [data-seccion="periodo"] [data-turno="turno-hoy-maria"][data-cuadre="faltante"]') === 1);
  v.ok('Turnos cabe en el teléfono', await sinDesborde(page));
  await pestana(page, 'hoy');
  await page.waitForSelector('[data-vista="hoy"] [data-caja="talbot-1"][data-estado="libre"]', { timeout: 15000 }).catch(() => {});
  v.ok('Hoy se pone al día: la Caja 1 libre y el aviso suma los dos faltantes', await cuantos(page, '[data-vista="hoy"] [data-caja="talbot-1"][data-estado="libre"]') === 1
    && /Faltantes por \$7\.00 en 2 turnos de hoy/.test(await textoDe(page, '[data-alerta="faltantes"]')), await textoDe(page, '[data-alerta="faltantes"]'));

  // ----- Productos
  await pestana(page, 'productos');
  await page.waitForSelector('[data-vista="productos"] [data-producto]', { timeout: 20000 });
  await esperarCuantos(page, '[data-vista="productos"] [data-producto]', 8);
  const pildoras = Object.fromEntries(await page.$$eval('[data-vista="productos"] [data-filtro]', (ps) => ps.map((p) => [p.dataset.filtro, p.querySelector('.pildora__n')?.textContent ?? '0'])));
  v.ok('Productos: los 8 activos, con las cuentas de etiquetas pendientes e inactivos', await cuantos(page, '[data-vista="productos"] [data-producto]') === 8
    && pildoras.activos === '8' && pildoras.pendientes === '8' && pildoras.inactivos === '1', JSON.stringify(pildoras));
  v.ok('el botón de la cámara aparece porque el teléfono tiene cámara', await page.isVisible('[data-vista="productos"] .btn-cuadro'));
  await page.fill('[data-vista="productos"] .buscador__campo', 'taj');
  await page.waitForFunction(() => document.querySelectorAll('[data-vista="productos"] [data-producto]').length === 1, null, { timeout: 10000 }).catch(() => {});
  v.ok('buscar «taj» deja solo TAJIN CLASICO, con su precio', (await page.getAttribute('[data-vista="productos"] [data-producto] >> nth=0', 'data-producto')) === 'p-tajin'
    && /CLASICO.*TAJIN.*\$4\.99/.test(await textoDe(page, '[data-vista="productos"] [data-producto="p-tajin"]')), await textoDe(page, '[data-vista="productos"] [data-producto="p-tajin"]'));
  await page.click('[data-vista="productos"] [data-producto="p-tajin"]');
  await page.waitForSelector('[data-pantalla="producto"] [data-seccion="datos"]');
  v.ok('el producto muestra precio, código y tiendas', /\$4\.99/.test(await textoDe(page, '[data-pantalla="producto"] [data-cifra="precio"]'))
    && /633148100013 · UPC-A/.test(await textoDe(page, '[data-pantalla="producto"] [data-seccion="datos"]')) && /El Águila Market/.test(await textoDe(page, '[data-pantalla="producto"] [data-seccion="datos"]')),
  await textoDe(page, '[data-pantalla="producto"] [data-seccion="datos"]'));
  await page.click('[data-pantalla="producto"] [data-accion="precio"]');
  await page.waitForSelector('[data-hoja="precio"] [data-campo="precio"]');
  v.ok('la hoja de precio trae el precio actual', (await page.inputValue('[data-hoja="precio"] [data-campo="precio"]')) === '4.99');
  await page.fill('[data-hoja="precio"] [data-campo="precio"]', '0');
  await page.click('[data-hoja="precio"] .hoja__pie .btn[type="submit"]');
  await page.waitForSelector('[data-hoja="precio"] .mensaje--error:not([hidden])');
  v.ok('un precio de cero no se guarda', (await textoDe(page, '[data-hoja="precio"] .mensaje')) === 'El precio debe ser mayor que cero.' && (await c.leerDoc('products/p-tajin')).precioCentavos === 499);
  await page.fill('[data-hoja="precio"] [data-campo="precio"]', '5.49');
  await page.screenshot({ path: `${c.SALIDA}/telefono-precio.png` });
  await page.press('[data-hoja="precio"] [data-campo="precio"]', 'Enter');
  await page.waitForSelector('[data-hoja="precio"]', { state: 'detached', timeout: 20000 });
  await page.waitForSelector('[data-pantalla="producto"] [data-cambio="549"]', { timeout: 20000 });
  const tajin = await c.leerDoc('products/p-tajin');
  const historial = [...(await c.leerColeccion('priceHistory')).values()].filter((e) => e.productId === 'p-tajin');
  v.ok('el precio nuevo se guarda en centavos enteros, a nombre del administrador, y deja la etiqueta pendiente', tajin.precioCentavos === 549 && tajin.actualizadoPor === c.ADMIN.correo
    && tajin.ultimoPrecioImpresoCentavos !== 549 && tajin.nombre === 'CLASICO' && tajin.upc === '633148100013', JSON.stringify({ precio: tajin.precioCentavos, por: tajin.actualizadoPor, impreso: tajin.ultimoPrecioImpresoCentavos }));
  v.ok('y queda en el historial de precios', historial.length === 1 && historial[0].precioAnteriorCentavos === 499 && historial[0].precioNuevoCentavos === 549 && historial[0].usuario === c.ADMIN.correo, JSON.stringify(historial));
  v.ok('la pantalla enseña el precio nuevo y el cambio', /\$5\.49/.test(await textoDe(page, '[data-pantalla="producto"] [data-cifra="precio"]')) && (await avisos(page)).some((a) => a.includes('«TAJIN CLASICO» guardado.')), (await avisos(page)).join(' | '));
  await page.click('[data-pantalla="producto"] [data-accion="activo"]');
  await page.waitForSelector('[data-hoja="confirmar"]');
  v.ok('desactivar pide confirmación antes de hacer nada', /¿Desactivar «TAJIN CLASICO»\?/.test(await textoDe(page, '[data-hoja="confirmar"]')) && (await c.leerDoc('products/p-tajin')).activo === true, await textoDe(page, '[data-hoja="confirmar"]'));
  await page.click('[data-hoja="confirmar"] .hoja__pie .btn >> nth=1');
  // El aviso sale cuando el servidor ya confirmó el cambio (la pantalla se adelanta con lo escrito en el teléfono).
  const desactivado = await esperarAviso(page, 'desactivado.');
  await page.waitForFunction(() => /Inactivo/.test(document.querySelector('[data-pantalla="producto"] .cabeza')?.textContent ?? ''), null, { timeout: 20000 }).catch(() => {});
  v.ok('al confirmar, el producto queda inactivo y la pantalla lo marca', desactivado && (await c.leerDoc('products/p-tajin')).activo === false
    && /Inactivo/.test(await textoDe(page, '[data-pantalla="producto"] .cabeza')) && (await textoDe(page, '[data-pantalla="producto"] [data-accion="activo"]')) === 'Reactivar', (await avisos(page)).join(' | '));
  await page.click('[data-pantalla="producto"] [data-accion="activo"]');
  const reactivado = await esperarAviso(page, 'reactivado.');
  await page.waitForFunction(() => !/Inactivo/.test(document.querySelector('[data-pantalla="producto"] .cabeza')?.textContent ?? 'Inactivo'), null, { timeout: 20000 }).catch(() => {});
  v.ok('y reactivarlo lo devuelve al catálogo, con el mismo precio', reactivado && (await c.leerDoc('products/p-tajin')).activo === true && (await c.leerDoc('products/p-tajin')).precioCentavos === 549
    && !/Inactivo/.test(await textoDe(page, '[data-pantalla="producto"] .cabeza')), (await avisos(page)).join(' | '));
  await atras(page, '[data-pantalla="producto"]');

  // Otra estación cambia el precio mientras la hoja está abierta en el teléfono: no se pisa.
  await page.fill('[data-vista="productos"] .buscador__campo', 'coca');
  await page.waitForSelector('[data-vista="productos"] [data-producto="p-coca"]');
  await page.click('[data-vista="productos"] [data-producto="p-coca"]');
  await page.waitForSelector('[data-pantalla="producto"] [data-accion="precio"]');
  await page.click('[data-pantalla="producto"] [data-accion="precio"]');
  await page.waitForSelector('[data-hoja="precio"] [data-campo="precio"]');
  await parche('products/p-coca', 'precioCentavos', 219);
  await page.waitForFunction(() => /\$2\.19/.test(document.querySelector('[data-pantalla="producto"] [data-cifra="precio"]')?.textContent ?? ''), null, { timeout: 20000 }).catch(() => {});
  await page.fill('[data-hoja="precio"] [data-campo="precio"]', '2.49');
  await page.click('[data-hoja="precio"] .hoja__pie .btn[type="submit"]');
  await esperarQueSalga(page, '[data-hoja="precio"] .mensaje--error:not([hidden])', 10000);
  v.ok('si otra estación cambió el precio con la hoja abierta, no lo pisa: lo dice y queda el precio de la otra estación',
    /^Otra estación acaba de cambiar el precio de este producto \(ahora: \$2\.19/.test(await textoDe(page, '[data-hoja="precio"] .mensaje')) && (await c.leerDoc('products/p-coca')).precioCentavos === 219
    && ![...(await c.leerColeccion('priceHistory')).values()].some((e) => e.productId === 'p-coca'), await textoDe(page, '[data-hoja="precio"] .mensaje'));
  await atras(page, '[data-hoja="precio"]');
  await page.click('[data-pantalla="producto"] [data-accion="precio"]');
  await page.waitForSelector('[data-hoja="precio"] [data-campo="precio"]');
  v.ok('al abrir la hoja otra vez trae el precio que puso la otra estación', (await page.inputValue('[data-hoja="precio"] [data-campo="precio"]')) === '2.19', await page.inputValue('[data-hoja="precio"] [data-campo="precio"]'));
  await atras(page, '[data-hoja="precio"]');
  await atras(page, '[data-pantalla="producto"]');

  await page.fill('[data-vista="productos"] .buscador__campo', 'aguacate');
  await page.waitForSelector('[data-vista="productos"] [data-producto="p-aguacate"]');
  v.ok('un producto por peso muestra su precio por libra en la lista', /\$5\.49\/lb/.test(await textoDe(page, '[data-vista="productos"] [data-producto="p-aguacate"]')), await textoDe(page, '[data-vista="productos"] [data-producto="p-aguacate"]'));
  await page.click('[data-vista="productos"] [data-producto="p-aguacate"]');
  await page.waitForSelector('[data-pantalla="producto"] [data-seccion="datos"]');
  await page.click('[data-pantalla="producto"] [data-accion="precio"]');
  await page.waitForSelector('[data-hoja="precio"] [data-campo="libra"]');
  v.ok('su hoja de precio pide el precio por libra (lo que cobra la caja al pesar)', (await page.inputValue('[data-hoja="precio"] [data-campo="libra"]')) === '5.49');
  await page.fill('[data-hoja="precio"] [data-campo="libra"]', '5.99');
  await page.click('[data-hoja="precio"] .hoja__pie .btn[type="submit"]');
  await page.waitForSelector('[data-hoja="precio"]', { state: 'detached', timeout: 20000 });
  const aguacate = await page.waitForFunction(() => /\$5\.99/.test(document.querySelector('[data-pantalla="producto"] [data-cifra="precio"]')?.textContent ?? ''), null, { timeout: 20000 }).then(() => c.leerDoc('products/p-aguacate'), () => c.leerDoc('products/p-aguacate'));
  v.ok('el precio por libra se guarda sin tocar el de la etiqueta', aguacate.precioPorLbCentavos === 599 && aguacate.precioCentavos === 100 && aguacate.precioPorKgCentavos === null, JSON.stringify({ lb: aguacate.precioPorLbCentavos, etiqueta: aguacate.precioCentavos }));
  await atras(page, '[data-pantalla="producto"]');
  await page.fill('[data-vista="productos"] .buscador__campo', '');
  await page.click('[data-vista="productos"] [data-filtro="inactivos"]');
  await page.waitForSelector('[data-vista="productos"] [data-producto="p-viejo"]');
  v.ok('el filtro «Inactivos» enseña el producto dado de baja', await cuantos(page, '[data-vista="productos"] [data-producto]') === 1 && /FRIJOL NEGRO/.test(await textoDe(page, '[data-vista="productos"] [data-producto="p-viejo"]')));
  await page.click('[data-vista="productos"] [data-filtro="activos"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-vista="productos"] [data-producto]').length === 8, null, { timeout: 10000 }).catch(() => {});

  // La cámara lee un código del catálogo.
  await page.click('[data-vista="productos"] .btn-cuadro');
  await page.waitForSelector('[data-capa="escaner"] video');
  await page.screenshot({ path: `${c.SALIDA}/telefono-escaner.png` });
  await page.waitForSelector('[data-pantalla="producto"] [data-seccion="datos"]', { timeout: 40000 });
  v.ok('la cámara lee el código de barras y abre su producto', /CLASICO/.test(await textoDe(page, '[data-pantalla="producto"] .barra__titulo')) && /\$5\.49/.test(await textoDe(page, '[data-pantalla="producto"] [data-cifra="precio"]')), await textoDe(page, '[data-pantalla="producto"] .barra__titulo'));
  await page.waitForSelector('[data-capa="escaner"]', { state: 'detached', timeout: 10000 }).catch(() => {});
  v.ok('y el escáner se cierra y apaga la cámara', await cuantos(page, '[data-capa="escaner"]') === 0 && await cuantos(page, 'video') === 0);
  v.ok('Productos cabe en el teléfono', await sinDesborde(page));
  await atras(page, '[data-pantalla="producto"]');

  // ----- Más: solicitudes
  await pestana(page, 'mas');
  await page.waitForSelector('[data-vista="mas"] [data-ir="solicitudes"]');
  v.ok('Más: el perfil del administrador y las solicitudes pendientes', /Alan/.test(await textoDe(page, '[data-vista="mas"] [data-zona="perfil"]')) && (await textoDe(page, '[data-vista="mas"] [data-ir="solicitudes"] .fila__valor')) === '3', await textoDe(page, '[data-vista="mas"] [data-ir="solicitudes"]'));
  const enlaces = await page.$$eval('[data-vista="mas"] [data-enlace]', (as) => as.map((a) => a.href));
  const respuestas = [];
  for (const enlace of enlaces) respuestas.push((await sesion.ctx.request.get(enlace)).status());
  v.ok('Más: los enlaces a la versión de computadora llevan a páginas que existen', enlaces.length === 10 && respuestas.every((estado) => estado === 200)
    && ['inventario.html', 'imprimir.html', 'codigos.html', 'empacados.html', 'gestion/empleados.html', 'gestion/cajas.html', 'gestion/tiendas.html', 'gestion/configuracion.html', 'gestion/datos.html', 'cuenta.html']
      .every((ruta) => enlaces.some((e) => e.endsWith(`/${ruta}`))), `${enlaces.length} enlaces · ${respuestas.join(',')}`);
  await page.screenshot({ path: `${c.SALIDA}/telefono-mas.png` });
  await page.click('[data-vista="mas"] [data-ir="solicitudes"]');
  await page.waitForSelector('[data-pantalla="solicitudes"] [data-solicitud]');
  // Las pendientes ya estaban en el teléfono; las resueltas llegan con la lista completa.
  await page.waitForSelector('[data-pantalla="solicitudes"] [data-resuelta]', { timeout: 15000 }).catch(() => {});
  v.ok('Solicitudes: las tres pendientes, con las dos altas del mismo código juntas, y la resuelta de antes',
    (await page.$$eval('[data-pantalla="solicitudes"] [data-solicitud]', (ts) => ts.map((x) => x.dataset.solicitud))).join() === 'sol-alta,sol-alta-caja,sol-baja'
    && await cuantos(page, '[data-pantalla="solicitudes"] [data-resuelta]') === 1 && /Vendido en caja a \$2\.49/.test(await textoDe(page, '[data-solicitud="sol-alta-caja"]')),
    (await page.$$eval('[data-pantalla="solicitudes"] [data-solicitud]', (ts) => ts.map((x) => x.dataset.solicitud))).join());
  await page.click('[data-pantalla="solicitudes"] [data-solicitud="sol-alta"]');
  await page.waitForSelector('[data-pantalla="solicitud"] [data-accion="aprobar"]');
  await page.click('[data-pantalla="solicitud"] [data-accion="aprobar"]');
  await page.waitForSelector('[data-pantalla="solicitud"] .mensaje--error:not([hidden])');
  v.ok('un alta no se aprueba sin precio', /Precio/.test(await textoDe(page, '[data-pantalla="solicitud"] .mensaje--error:not([hidden])')) && (await c.leerDoc('solicitudes/sol-alta')).estado === 'pendiente', await textoDe(page, '[data-pantalla="solicitud"] .mensaje--error:not([hidden])'));
  await page.fill('[data-pantalla="solicitud"] [data-campo="precio"]', '3.49');
  await page.click('[data-pantalla="solicitud"] [data-accion="aprobar"]');
  const pideFiscal = await page.waitForFunction(() => [...document.querySelectorAll('[data-pantalla="solicitud"] .mensaje--error:not([hidden])')].some((m) => /clase fiscal/.test(m.textContent)), null, { timeout: 10000 }).then(() => true, () => false);
  v.ok('ni sin elegir la clase fiscal', pideFiscal && (await c.leerDoc('solicitudes/sol-alta')).estado === 'pendiente');
  await page.click('[data-pantalla="solicitud"] .opcion:has(input[value="tasaCero"])');
  await page.screenshot({ path: `${c.SALIDA}/telefono-solicitud.png` });
  await page.click('[data-pantalla="solicitud"] [data-accion="aprobar"]');
  await page.waitForSelector('[data-pantalla="solicitud"]', { state: 'detached', timeout: 30000 });
  let solicitudes = await c.leerColeccion('solicitudes');
  const delAlta = [...(await c.leerColeccion('products')).values()].filter((p) => p.upc === '012000001291');
  v.ok('aprobar el alta crea el producto con el precio y la clase fiscal que puso el administrador', delAlta.length === 1 && delAlta[0].nombre === 'AGUA MINERAL' && delAlta[0].marca === 'TOPO CHICO'
    && delAlta[0].precioCentavos === 349 && delAlta[0].claseFiscal === 'tasaCero' && delAlta[0].activo === true, JSON.stringify(delAlta.map((p) => ({ nombre: p.nombre, precio: p.precioCentavos, fiscal: p.claseFiscal }))));
  v.ok('y resuelve de una vez las dos solicitudes del mismo código', ['sol-alta', 'sol-alta-caja'].every((id) => solicitudes.get(id).estado === 'aprobada' && solicitudes.get(id).resueltaPor === c.ADMIN.correo && !!solicitudes.get(id).productoId),
    JSON.stringify(['sol-alta', 'sol-alta-caja'].map((id) => solicitudes.get(id).estado)));
  v.ok('el aviso lo dice', (await avisos(page)).some((a) => /agregado al catálogo a \$3\.49/.test(a) && /También se resolvió la otra solicitud/.test(a)), (await avisos(page)).join(' | '));
  await page.waitForFunction(() => document.querySelectorAll('[data-pantalla="solicitudes"] [data-solicitud]').length === 1, null, { timeout: 15000 }).catch(() => {});
  await page.click('[data-pantalla="solicitudes"] [data-solicitud="sol-baja"]');
  await page.waitForSelector('[data-pantalla="solicitud"] [data-accion="rechazar"]');
  await page.click('[data-pantalla="solicitud"] [data-accion="rechazar"]');
  await page.waitForSelector('[data-hoja="rechazar"] [data-campo="nota"]');
  await page.fill('[data-hoja="rechazar"] [data-campo="nota"]', 'Todavía se vende');
  await page.click('[data-hoja="rechazar"] [data-accion="rechazar"]');
  await page.waitForSelector('[data-pantalla="solicitud"]', { state: 'detached', timeout: 30000 });
  solicitudes = await c.leerColeccion('solicitudes');
  v.ok('rechazar la baja la deja rechazada con la nota, y el producto sigue activo', solicitudes.get('sol-baja').estado === 'rechazada' && solicitudes.get('sol-baja').nota === 'Todavía se vende'
    && solicitudes.get('sol-baja').resueltaPor === c.ADMIN.correo && (await c.leerDoc('products/p-jarritos')).activo === true, JSON.stringify({ estado: solicitudes.get('sol-baja').estado, nota: solicitudes.get('sol-baja').nota }));
  const trasRechazar = await avisos(page);
  v.ok('un solo aviso: «Solicitud rechazada.» (sin el de «ya se resolvió»)', trasRechazar.some((a) => a.includes('Solicitud rechazada.')) && !trasRechazar.some((a) => a.includes('ya se resolvió')), trasRechazar.join(' | '));
  await page.waitForFunction(() => document.querySelectorAll('[data-pantalla="solicitudes"] [data-solicitud]').length === 0, null, { timeout: 15000 }).catch(() => {});
  v.ok('ya no quedan pendientes y el globo de «Más» desaparece', await cuantos(page, '[data-pantalla="solicitudes"] [data-solicitud]') === 0 && await cuantos(page, '[data-pantalla="solicitudes"] [data-resuelta]') === 4
    && await page.isHidden('[data-pestana="mas"] .pestana__globo'));
  await atras(page, '[data-pantalla="solicitudes"]');

  // ----- Más: movimientos en vivo
  await page.click('[data-vista="mas"] [data-ir="movimientos"]');
  await page.waitForSelector('[data-pantalla="movimientos"] .mov', { timeout: 20000 });
  // Lo primero que pinta puede ser lo que el teléfono ya tenía guardado; enseguida llega el día completo.
  await page.waitForFunction((n) => document.querySelectorAll('[data-pantalla="movimientos"] .mov').length >= n, d.eventos.length, { timeout: 20000 }).catch(() => {});
  const nMovimientos = await cuantos(page, '[data-pantalla="movimientos"] .mov');
  v.ok('Movimientos: los del día, el más reciente arriba, y la cuenta al pie', nMovimientos >= d.eventos.length
    && (await textoDe(page, '[data-pantalla="movimientos"] .movs__pie .nota')) === `${nMovimientos} movimientos del día`, `${nMovimientos} · ${await textoDe(page, '[data-pantalla="movimientos"] .movs__pie .nota')}`);
  // Llega un movimiento nuevo de una caja mientras la pantalla está abierta.
  await c.rest('PATCH', 'eventos/ev-en-vivo', c.campos({
    turno: 'turno-hoy-luis', caja: 'talbot-2', cajaNombre: 'Caja 2', numeroCaja: 2, tienda: 'talbot', cajero: d.LUIS.codigo, cajeroNombre: d.LUIS.nombre, ticket: null, folio: null,
    tipo: 'efectivo', texto: 'Entrada de efectivo: $50.00 — Cambio', importeCentavos: 5000, fecha: new Date(), registradoEn: new Date(),
  }));
  const llego = await page.waitForFunction((n) => document.querySelectorAll('[data-pantalla="movimientos"] .mov').length === n + 1, nMovimientos, { timeout: 20000 }).then(() => true, () => false);
  v.ok('un movimiento nuevo de una caja aparece solo, arriba, sin recargar', llego && /Entrada de efectivo: \$50\.00 — Cambio.*Luis Ortega · Caja 2/.test(await textoDe(page, '[data-pantalla="movimientos"] .mov >> nth=0')), await textoDe(page, '[data-pantalla="movimientos"] .mov >> nth=0'));
  await page.click('[data-pantalla="movimientos"] [data-grupo="pagos"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-pantalla="movimientos"] .mov').length === 1, null, { timeout: 10000 }).catch(() => {});
  v.ok('el filtro «Pagos» deja solo los pagos', await cuantos(page, '[data-pantalla="movimientos"] .mov') === 1 && /Efectivo \$20\.00/.test(await textoDe(page, '[data-pantalla="movimientos"] .mov')), await textoDe(page, '[data-pantalla="movimientos"] .movs__pie .nota'));
  await page.click('[data-pantalla="movimientos"] button.mov');
  await page.waitForSelector('[data-pantalla="ticket"]', { timeout: 20000 });
  v.ok('tocar un movimiento con recibo abre su ticket', (await textoDe(page, '[data-pantalla="ticket"] .barra__titulo')) === `Ticket ${ventasMaria[0].folio}`);
  await atras(page, '[data-pantalla="ticket"]');
  v.ok('Movimientos cabe en el teléfono', await sinDesborde(page));
  await page.screenshot({ path: `${c.SALIDA}/telefono-movimientos.png` });
  await atras(page, '[data-pantalla="movimientos"]');

  // ----- Más: reportes
  await page.click('[data-vista="mas"] [data-ir="reportes"]');
  await page.waitForSelector('[data-pantalla="reportes"] [data-zona="kpis"] [data-kpi="total"]', { timeout: 30000 });
  // El mes (lo primero que abre) y los 7 días suelen sumar lo mismo: se espera a lo pintado después de tocar, no a la cifra.
  await marcarViejo(page, '[data-pantalla="reportes"] [data-zona="kpis"]');
  await page.click('[data-pantalla="reportes"] .seg__op[data-valor="semana"]');
  const totalSemana = ayer.resumen.totalCentavos + luis.resumen.totalCentavos + totalMaria;
  const semana = await esperarTexto(page, '[data-pantalla="reportes"] [data-zona="kpis"]:not([data-viejo]) [data-kpi="total"] .kpi__valor', dinero(totalSemana));
  v.ok('Reportes de 7 días: el total de los tres turnos cerrados (el de María ya entra)', semana && /^3 turnos cerrados/.test(await textoDe(page, '[data-pantalla="reportes"] [data-kpi="total"] .kpi__detalle'))
    && await cuantos(page, '[data-pantalla="reportes"] [data-zona="abiertos"]') === 0,
  `${await textoDe(page, '[data-pantalla="reportes"] [data-kpi="total"]')} (esperado ${dinero(totalSemana)})`);
  const secciones = await page.$$eval('[data-pantalla="reportes"] [data-seccion]', (ss) => ss.map((x) => x.dataset.seccion));
  v.ok('Reportes: ventas por día, formas de pago, personas, cajas, productos, departamentos, impuestos y control', ['dias', 'pagos', 'personas', 'cajas', 'productos', 'impuestos', 'control'].every((s) => secciones.includes(s)), secciones.join());
  // Cada ticket de venta es un cliente atendido: así va rotulado el conteo del periodo (la tabla va plegada, pero está).
  const encabezadoDias = (await textosDe(page, '[data-pantalla="reportes"] [data-seccion="dias"] table thead th')).join('|');
  v.ok('Reportes: los tickets del periodo van rotulados «Tickets/clientes», en el recuadro y en la tabla por día',
    (await textoDe(page, '[data-pantalla="reportes"] [data-kpi="tickets"] .kpi__rotulo')) === 'Tickets/clientes' && encabezadoDias === 'Día|Tickets/clientes|Total',
    `${await textoDe(page, '[data-pantalla="reportes"] [data-kpi="tickets"]')} · ${encabezadoDias}`);
  v.ok('Reportes: cada persona con lo que vendió y su faltante', /Luis Ortega.*Faltante \$5\.00/.test(await textoDe(page, '[data-pantalla="reportes"] [data-seccion="personas"]')) && /María López.*Faltante \$2\.00/.test(await textoDe(page, '[data-pantalla="reportes"] [data-seccion="personas"]')),
    await textoDe(page, '[data-pantalla="reportes"] [data-seccion="personas"]'));
  await page.click('[data-pantalla="reportes"] .seg__op[data-valor="hoy"]');
  const hoyReporte = await esperarTexto(page, '[data-pantalla="reportes"] [data-kpi="total"] .kpi__valor', dinero(luis.resumen.totalCentavos + totalMaria));
  v.ok('Reportes de hoy: coincide con lo vendido en el día', hoyReporte && luis.resumen.totalCentavos + totalMaria === d.hoy.total && await cuantos(page, '[data-pantalla="reportes"] [data-seccion="dias"]') === 0,
    `${await textoDe(page, '[data-pantalla="reportes"] [data-kpi="total"] .kpi__valor')} (esperado ${dinero(d.hoy.total)})`);
  v.ok('Reportes cabe en el teléfono', await sinDesborde(page));
  await page.screenshot({ path: `${c.SALIDA}/telefono-reportes.png` });
  await atras(page, '[data-pantalla="reportes"]');

  // ----- Más: idioma y salir
  await page.click('[data-vista="mas"] [data-ir="idioma"]');
  await page.waitForSelector('[data-hoja="idioma"] [data-idioma="en"]');
  await Promise.all([page.waitForEvent('load'), page.click('[data-hoja="idioma"] [data-idioma="en"]')]);
  await page.waitForSelector('.cascara', { timeout: 30000 });
  v.ok('cambiar a inglés traduce la app', (await pestanas(page)) === 'Today|Sales|Shifts|Products|More' && (await page.getAttribute('html', 'lang')) === 'en', await pestanas(page));
  v.ok('tras la recarga sigue en la pestaña donde estaba (Más)', (await page.getAttribute('[data-pestana="mas"]', 'aria-current')) === 'page' && await page.isVisible('[data-vista="mas"] [data-ir="idioma"]'));
  await pestana(page, 'hoy');
  await esperarTexto(page, '[data-vista="hoy"] [data-cifra="total"]', dinero(d.hoy.total));
  await page.waitForSelector('[data-vista="hoy"] [data-alerta="faltantes"]', { timeout: 15000 }).catch(() => {});
  v.ok('en inglés los avisos también salen traducidos', /\$7\.00 short across 2 of today’s shifts/.test(await textoDe(page, '[data-alerta="faltantes"]')), await textoDe(page, '[data-alerta="faltantes"]'));
  await page.screenshot({ path: `${c.SALIDA}/telefono-hoy-ingles.png` });
  await pestana(page, 'mas');
  // En inglés el rótulo es más largo («Tickets/customers»): tiene que caber entero también en un teléfono de 320 px.
  await page.click('[data-vista="mas"] [data-ir="reportes"]');
  await page.waitForSelector('[data-pantalla="reportes"] [data-zona="kpis"] [data-kpi="tickets"]', { timeout: 30000 });
  const tamanoTelefono = page.viewportSize();
  await page.setViewportSize({ width: 320, height: tamanoTelefono.height });
  const rotuloAngosto = await page.evaluate(() => {
    const rotulo = document.querySelector('[data-pantalla="reportes"] [data-kpi="tickets"] .kpi__rotulo');
    const rango = document.createRange();
    rango.selectNodeContents(rotulo);
    return { texto: rotulo.textContent, ancho: Math.ceil(rango.getBoundingClientRect().width), cabe: rotulo.clientWidth };
  });
  await page.setViewportSize(tamanoTelefono);
  v.ok('en inglés Reportes rotula los tickets «Tickets/customers», y el rótulo cabe entero en un teléfono de 320 px',
    rotuloAngosto.texto === 'Tickets/customers' && rotuloAngosto.ancho > 0 && rotuloAngosto.ancho <= rotuloAngosto.cabe, JSON.stringify(rotuloAngosto));
  await atras(page, '[data-pantalla="reportes"]');
  await page.click('[data-vista="mas"] [data-ir="idioma"]');
  await page.waitForSelector('[data-hoja="idioma"] [data-idioma="es"]');
  await Promise.all([page.waitForEvent('load'), page.click('[data-hoja="idioma"] [data-idioma="es"]')]);
  await page.waitForSelector('.cascara', { timeout: 30000 });
  v.ok('y vuelve a español', (await pestanas(page)) === 'Hoy|Ventas|Turnos|Productos|Más', await pestanas(page));
  await pestana(page, 'mas');
  await page.click('[data-vista="mas"] [data-ir="salir"]');
  await page.waitForSelector('[data-hoja="confirmar"]');
  await page.click('[data-hoja="confirmar"] .hoja__pie .btn >> nth=1');
  await page.waitForSelector('[data-pantalla="entrar"]', { timeout: 30000 });
  v.ok('cerrar sesión vuelve a la entrada y lo confirma', (await textoDe(page, '.entrar__forma .mensaje')) === 'Sesión cerrada.' && await cuantos(page, '.cascara') === 0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-pantalla="entrar"], .cascara', { timeout: 30000 });
  v.ok('y al recargar sigue fuera', await cuantos(page, '[data-pantalla="entrar"]') === 1);
  errores.push(...sesion.errores);
  sesion = null;
  await browser.close();

  // =================================================================== 2) la cámara apunta a un código que no está
  browser = await c.abrirNavegador({ args: argumentosCamaraFalsa(videoNuevo) });
  sesion = await c.nuevaPagina(browser, TELEFONO);
  ({ page } = sesion);
  await entrar(page);
  await pestana(page, 'productos');
  await page.waitForSelector('[data-vista="productos"] [data-producto]', { timeout: 20000 });
  await esperarCuantos(page, '[data-vista="productos"] [data-producto]', 9);
  v.ok('el producto aprobado desde Solicitudes ya está en la lista', await cuantos(page, '[data-vista="productos"] [data-producto]') === 9);
  await page.click('[data-vista="productos"] .btn-cuadro');
  await page.waitForSelector('[data-capa="escaner"] .escaner__oferta:not([hidden])', { timeout: 40000 });
  v.ok('un código que no está en el catálogo se ofrece para darlo de alta', (await textoDe(page, '[data-capa="escaner"] .escaner__oferta-texto')).includes(UPC_NUEVO), await textoDe(page, '[data-capa="escaner"] .escaner__oferta-texto'));
  await page.screenshot({ path: `${c.SALIDA}/telefono-escaner-nuevo.png` });
  await page.click('[data-capa="escaner"] .escaner__oferta .btn >> nth=1');
  await page.waitForSelector('[data-pantalla="producto-nuevo"] [data-campo="upc"]');
  v.ok('el alta abre con el código leído y la cámara apagada', (await page.inputValue('[data-pantalla="producto-nuevo"] [data-campo="upc"]')) === UPC_NUEVO && await cuantos(page, 'video') === 0);
  await page.click('[data-pantalla="producto-nuevo"] .pantalla__pie .btn');
  await page.waitForSelector('[data-pantalla="producto-nuevo"] .mensaje--error:not([hidden])');
  v.ok('sin nombre no se guarda', /El nombre es obligatorio/.test(await textoDe(page, '[data-pantalla="producto-nuevo"] .mensaje--error:not([hidden])')) && ![...(await c.leerColeccion('products')).values()].some((p) => p.upc === UPC_NUEVO));
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="nombre"]', 'GALLETAS MARIA ');
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="marca"]', ' GAMESA');
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="presentacion"]', '170g');
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="precio"]', '2.49');
  await page.screenshot({ path: `${c.SALIDA}/telefono-producto-nuevo.png` });
  await page.click('[data-pantalla="producto-nuevo"] .pantalla__pie .btn');
  await page.waitForSelector('[data-pantalla="producto"] [data-seccion="datos"]', { timeout: 30000 });
  await page.waitForSelector('[data-pantalla="producto-nuevo"]', { state: 'detached', timeout: 15000 }).catch(() => {});
  const creados = [...(await c.leerColeccion('products')).values()].filter((p) => p.upc === UPC_NUEVO);
  v.ok('el producto nuevo se guarda completo: sin espacios de sobra, con precio en centavos, gravado, en las tiendas activas y con su etiqueta pendiente',
    creados.length === 1 && creados[0].nombre === 'GALLETAS MARIA' && creados[0].marca === 'GAMESA' && creados[0].presentacion === '170g' && creados[0].precioCentavos === 249
    && creados[0].unidadVenta === 'pieza' && creados[0].claseFiscal === 'gravado' && creados[0].activo === true && creados[0].tiendas.includes('talbot')
    && creados[0].precioPorLbCentavos === null && creados[0].ultimoPrecioImpresoCentavos === null && creados[0].actualizadoPor === c.ADMIN.correo && creados[0].tokensBusqueda.length > 0,
    JSON.stringify(creados.map((p) => ({ nombre: p.nombre, marca: p.marca, precio: p.precioCentavos, fiscal: p.claseFiscal, tiendas: p.tiendas }))));
  v.ok('y se abre su pantalla, sin dejar el formulario debajo', /GALLETAS MARIA/.test(await textoDe(page, '[data-pantalla="producto"] .barra__titulo')) && await cuantos(page, '[data-pantalla="producto-nuevo"]') === 0);
  v.ok('el código de 8 dígitos se guarda tal cual y la pantalla dice que es un EAN-8', creados[0]?.upc === UPC_NUEVO && (await textoDe(page, '[data-pantalla="producto"] [data-seccion="datos"]')).includes(`${UPC_NUEVO} · EAN-8`),
    await textoDe(page, '[data-pantalla="producto"] [data-seccion="datos"]'));
  await atras(page, '[data-pantalla="producto"]');
  // El mismo código otra vez: ya existe, así que no se puede dar de alta dos veces.
  await page.click('[data-vista="productos"] .barra__acciones .barra__boton');
  await page.waitForSelector('[data-pantalla="producto-nuevo"] [data-campo="upc"]');
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="upc"]', UPC_NUEVO);
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="nombre"]', 'OTRO');
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="presentacion"]', '1pz');
  await page.fill('[data-pantalla="producto-nuevo"] [data-campo="precio"]', '1.00');
  await page.click('[data-pantalla="producto-nuevo"] .pantalla__pie .btn');
  await page.waitForSelector('[data-pantalla="producto-nuevo"] .mensaje--error:not([hidden])', { timeout: 20000 });
  v.ok('un código que ya existe no se da de alta otra vez', /ya pertenece a/.test(await textoDe(page, '[data-pantalla="producto-nuevo"] .mensaje--error:not([hidden])'))
    && [...(await c.leerColeccion('products')).values()].filter((p) => p.upc === UPC_NUEVO).length === 1, await textoDe(page, '[data-pantalla="producto-nuevo"] .mensaje--error:not([hidden])'));
  await atras(page, '[data-pantalla="producto-nuevo"]');
  errores.push(...sesion.errores);
  sesion = null;
  await browser.close();

  // =================================================================== 3) otra zona horaria, lecturas que fallan y guardados rechazados
  browser = await c.abrirNavegador();
  // Un teléfono de viaje: su «hoy» no es el de la tienda. La app lo dice en vez de enseñar otros totales sin más.
  sesion = await c.nuevaPagina(browser, { movil: true, timezoneId: ZONA_LEJANA });
  ({ page } = sesion);
  await entrar(page);
  const avisoZona = await esperarQueSalga(page, '[data-vista="hoy"] [data-zona="zona-horaria"]');
  v.ok('en otra zona horaria, Hoy avisa de que los días y las horas son los del teléfono, no los de la tienda',
    avisoZona && /^Este teléfono está en otra zona horaria \(Asia\/(Calcutta|Kolkata)\)\..*no la de la tienda \(Ontario\)/.test(await textoDe(page, '[data-vista="hoy"] [data-zona="zona-horaria"]')),
    avisoZona ? await textoDe(page, '[data-vista="hoy"] [data-zona="zona-horaria"]') : 'sin aviso');
  await page.screenshot({ path: `${c.SALIDA}/telefono-otra-zona.png` });
  await pestana(page, 'ventas');
  const zonaEnVentas = await esperarQueSalga(page, '[data-vista="ventas"] [data-zona="zona-horaria"]');
  await pestana(page, 'turnos');
  const zonaEnTurnos = await esperarQueSalga(page, '[data-vista="turnos"] [data-zona="zona-horaria"]');
  v.ok('y lo repite en Ventas y en Turnos, sin desbordar la pantalla', zonaEnVentas && zonaEnTurnos && await sinDesborde(page));
  errores.push(...sesion.errores);
  await sesion.ctx.close();

  // Una lectura falla: aquí, la ficha del administrador queda inactiva y el servidor le niega el catálogo.
  sesion = await c.nuevaPagina(browser, { movil: true });
  ({ page } = sesion);
  await entrar(page);
  await esperarTexto(page, '[data-vista="hoy"] [data-cifra="total"]', dinero(d.hoy.total));
  try {
    await parche(FICHA_ADMIN, 'activo', false);
    await pestana(page, 'productos');
    const avisoFallo = await esperarAviso(page, 'Algunos datos dejaron de actualizarse');
    const sinLista = await esperarQueSalga(page, '[data-vista="productos"] .vacio');
    v.ok('si el servidor niega una lectura, Productos dice que no se pudo cargar (no enseña una lista vacía sin más)', sinLista && /^No se pudieron cargar los productos/.test(await textoDe(page, '[data-vista="productos"] .vacio'))
      && await cuantos(page, '[data-vista="productos"] [data-producto]') === 0, sinLista ? await textoDe(page, '[data-vista="productos"] .vacio') : 'sin mensaje');
    await pestana(page, 'hoy');
    const alertaFallo = await esperarQueSalga(page, '[data-vista="hoy"] [data-alerta="sin-actualizar"]');
    await page.waitForTimeout(MAS_QUE_UN_AVISO_NORMAL_MS);
    v.ok('y sale un aviso que no se quita solo', avisoFallo && (await avisos(page)).some((a) => a.includes('Algunos datos dejaron de actualizarse')), (await avisos(page)).join(' | '));
    v.ok('Hoy lo dice arriba y deja a la vista lo último que sí llegó', alertaFallo && /^Algunos datos dejaron de actualizarse.*toca aquí para reintentar/.test(await textoDe(page, '[data-vista="hoy"] [data-alerta="sin-actualizar"]'))
      && (await textoDe(page, '[data-vista="hoy"] [data-cifra="total"]')) === dinero(d.hoy.total), alertaFallo ? await textoDe(page, '[data-vista="hoy"] [data-alerta="sin-actualizar"]') : 'sin alerta');
    v.ok('y el indicador ya no dice «En vivo»: dice «Sin actualizar»', (await textoDe(page, '[data-vista="hoy"] .vivo')) === 'Sin actualizar' && (await page.getAttribute('[data-vista="hoy"] .vivo', 'data-estado')) === 'error',
      await textoDe(page, '[data-vista="hoy"] .vivo'));
    await page.screenshot({ path: `${c.SALIDA}/telefono-sin-actualizar.png` });
    await parche(FICHA_ADMIN, 'activo', true);
    await page.click('[data-vista="hoy"] [data-alerta="sin-actualizar"]');
    const seQuitan = await page.waitForFunction(() => !document.querySelector('[data-alerta="sin-actualizar"]')
      && ![...document.querySelectorAll('.aviso')].some((a) => a.textContent.includes('dejaron de actualizarse')), null, { timeout: 30000 }).then(() => true, () => false);
    const otraVezEnVivo = await esperarTexto(page, '[data-vista="hoy"] .vivo', 'En vivo', 30000);
    await pestana(page, 'productos');
    const vuelveLaLista = await esperarCuantos(page, '[data-vista="productos"] [data-producto]', 10, 20000);
    v.ok('tocar el aviso reintenta: los datos vuelven, los dos avisos se quitan solos y el indicador vuelve a «En vivo»',
      seQuitan && otraVezEnVivo && vuelveLaLista && (await textoDe(page, '[data-vista="hoy"] [data-cifra="total"]')) === dinero(d.hoy.total),
      `${await cuantos(page, '[data-vista="productos"] [data-producto]')} productos · ${await textoDe(page, '[data-vista="hoy"] .vivo')} · ${(await avisos(page)).join(' | ') || 'sin avisos'}`);

    // Un guardado que no sale (red a medias) queda en cola; si al final el servidor lo rechaza, se dice igual.
    await page.fill('[data-vista="productos"] .buscador__campo', 'coca');
    await page.click('[data-vista="productos"] [data-producto="p-coca"]');
    await page.waitForSelector('[data-pantalla="producto"] [data-accion="precio"]');
    await page.click('[data-pantalla="producto"] [data-accion="precio"]');
    await page.waitForSelector('[data-hoja="precio"] [data-campo="precio"]');
    const frenoPrecio = await retenerEscrituras(page);
    await page.fill('[data-hoja="precio"] [data-campo="precio"]', '2.09');
    await page.click('[data-hoja="precio"] .hoja__pie .btn[type="submit"]');
    await esperarQueSeVaya(page, '[data-hoja="precio"]');
    const precioEnCola = await esperarAviso(page, 'guardado en este equipo; se enviará al recuperar la señal.');
    await parche(FICHA_ADMIN, 'activo', false);
    await frenoPrecio.soltar();
    const precioRechazado = await esperarAviso(page, 'No se guardó «COCA-COLA COCA COLA»', 60000);
    await page.waitForTimeout(MAS_QUE_UN_AVISO_NORMAL_MS);
    v.ok('un guardado que quedó en cola y que el servidor acaba rechazando se dice con un aviso que no se quita solo, y el precio no cambia',
      precioEnCola && precioRechazado && (await avisos(page)).some((a) => a.includes('No se guardó «COCA-COLA COCA COLA»')) && (await c.leerDoc('products/p-coca')).precioCentavos === 219,
      `${(await avisos(page)).join(' | ')} · en el servidor ${(await c.leerDoc('products/p-coca')).precioCentavos}`);
  } finally {
    await parche(FICHA_ADMIN, 'activo', true);
  }
  // En esta sesión el servidor negó lecturas a propósito: esos errores de consola son lo esperado; cualquier otro, no.
  const negados = sesion.errores.filter((e) => /^\[console\] \[\w+\] FirebaseError/.test(e));
  v.ok('esos fallos quedan anotados en la consola con el dato que falló (y no hay ningún otro error)', negados.length > 0 && negados.length === sesion.errores.length, sesion.errores.join(' | ').slice(0, 300));
  errores.push(...sesion.errores.filter((e) => !negados.includes(e)));
  sesion = null;
  await browser.close();

  // =================================================================== 4) sin internet, con la red cortada de verdad
  // Luis volvió a abrir la Caja 2 por la tarde y todavía no vende nada: un turno abierto para probar el cierre.
  await sembrarTurno(d.m, { id: 'turno-tarde-luis', persona: d.LUIS, cajaId: 'talbot-2', numeroCaja: 2, cajaNombre: 'Caja 2', abre: en(0, 16, 0), ventas: [] });
  await c.rest('PATCH', `cajas/talbot-2?${['turnoActual', 'turnoCajero', 'turnoCajeroNombre', 'turnoDesde'].map((campo) => `updateMask.fieldPaths=${campo}`).join('&')}`,
    c.campos({ turnoActual: 'turno-tarde-luis', turnoCajero: d.LUIS.codigo, turnoCajeroNombre: d.LUIS.nombre, turnoDesde: en(0, 16, 0) }));
  red = await crearRed();
  browser = await c.abrirNavegador();
  sesion = await c.nuevaPagina(browser, { movil: true });
  ({ page } = sesion);
  {
    await entrar(page, `${red.origen}/telefono/`);
    await esperarTexto(page, '[data-vista="hoy"] [data-cifra="total"]', dinero(d.hoy.total));
    await pestana(page, 'productos');
    await page.waitForSelector('[data-vista="productos"] [data-producto]', { timeout: 20000 });
    await pestana(page, 'hoy');
    const sw = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const guardados = [];
      for (const clave of await caches.keys()) {
        for (const peticion of await (await caches.open(clave)).keys()) guardados.push(new URL(peticion.url).pathname);
      }
      return { guardados, modulos: [...document.querySelectorAll('script[type="module"]')].length };
    });
    const hacenFalta = ['/telefono/index.html', '/telefono/manifest.webmanifest', '/css/telefono.css', '/js/tel-app.js', '/js/tel-ui.js', '/js/tel-datos.js', '/js/tel-calculos.js', '/js/tel-reportes.js', '/js/i18n/en-telefono.js', '/js/config.js'];
    v.ok('el service worker guarda la app de teléfono entera', hacenFalta.every((ruta) => sw.guardados.includes(ruta)), hacenFalta.filter((ruta) => !sw.guardados.includes(ruta)).join() || 'todo guardado');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});

    await red.poner('rechazar');
    await sesion.ctx.setOffline(true);
    const t0 = Date.now();
    await page.reload({ waitUntil: 'commit', timeout: 30000 }).catch(() => {});
    const abre = await page.waitForSelector('.cascara', { timeout: 30000 }).then(() => true, () => false);
    const seg = (Date.now() - t0) / 1000;
    v.ok('sin internet, la app abre con la sesión guardada (no manda a entrar)', abre && await cuantos(page, '[data-pantalla="entrar"]') === 0 && seg < 15, `${seg.toFixed(1)} s`);
    const totalSinRed = await esperarTexto(page, '[data-vista="hoy"] [data-cifra="total"]', dinero(d.hoy.total), 20000);
    v.ok('y enseña lo último que el teléfono recibió', totalSinRed, await textoDe(page, '[data-vista="hoy"] [data-cifra="total"]').catch(() => ''));
    const sinConexion = await page.waitForFunction(() => document.querySelector('[data-vista="hoy"] .vivo')?.classList.contains('vivo--sin-red')
      && document.querySelector('[data-vista="hoy"] .vivo').textContent === 'Sin conexión', null, { timeout: 30000 }).then(() => true, () => false);
    v.ok('diciendo que está sin conexión (no «En vivo»)', sinConexion, await textoDe(page, '[data-vista="hoy"] .vivo').catch(() => ''));
    await pestana(page, 'productos');
    const catalogoSinRed = await esperarCuantos(page, '[data-vista="productos"] [data-producto]', 10, 20000);
    v.ok('el catálogo también se puede consultar sin internet', catalogoSinRed, `${await cuantos(page, '[data-vista="productos"] [data-producto]')} productos`);
    await pestana(page, 'hoy');
    const avisoSinRed = await esperarQueSalga(page, '[data-vista="hoy"] [data-zona="sin-conexion"]');
    v.ok('y avisa de que esos números son los guardados en el teléfono y puede faltar lo más reciente', avisoSinRed && /^Sin conexión: se muestra lo guardado en este teléfono/.test(await textoDe(page, '[data-vista="hoy"] [data-zona="sin-conexion"]')),
      avisoSinRed ? await textoDe(page, '[data-vista="hoy"] [data-zona="sin-conexion"]') : 'sin aviso');
    await page.screenshot({ path: `${c.SALIDA}/telefono-sin-internet.png` });

    // Con datos guardados no se verifica un corte (diría «no cuadra» sin ser verdad) ni se cierra un turno.
    await pestana(page, 'turnos');
    await page.waitForSelector('[data-vista="turnos"] [data-seccion="periodo"] [data-turno="turno-hoy-luis"]', { timeout: 30000 });
    const sinRedEnTurnos = await esperarQueSalga(page, '[data-vista="turnos"] [data-zona="sin-conexion"]');
    await page.click('[data-vista="turnos"] [data-seccion="periodo"] [data-turno="turno-hoy-luis"]');
    await page.waitForSelector('[data-pantalla="turno"] [data-seccion="efectivo"]', { timeout: 30000 });
    v.ok('Turnos y la pantalla de un turno avisan igual', sinRedEnTurnos && await cuantos(page, '[data-pantalla="turno"] [data-zona="sin-conexion"]') === 1);
    await page.click('[data-pantalla="turno"] .pantalla__pie .btn >> nth=1');
    await page.waitForSelector('[data-hoja="verificar"] .mensaje');
    v.ok('sin conexión, «Verificar» no compara: pide esperar a que vuelva el internet', (await page.getAttribute('[data-hoja="verificar"] .mensaje', 'data-resultado')) === 'aviso'
      && /^Sin conexión: para verificar hacen falta las ventas que tiene el servidor/.test(await textoDe(page, '[data-hoja="verificar"] .mensaje')), await textoDe(page, '[data-hoja="verificar"] .mensaje'));
    await atras(page, '[data-hoja="verificar"]');
    await atras(page, '[data-pantalla="turno"]');
    await page.click('[data-vista="turnos"] [data-seccion="abiertos"] [data-turno="turno-tarde-luis"]');
    await page.waitForSelector('[data-pantalla="turno"] .pantalla__pie .btn--peligro', { timeout: 30000 });
    await page.click('[data-pantalla="turno"] .pantalla__pie .btn--peligro');
    await page.waitForSelector('[data-hoja="cerrar-turno"] [data-campo="contado"]');
    await page.fill('[data-hoja="cerrar-turno"] [data-campo="contado"]', '150.00');
    await page.click('[data-hoja="cerrar-turno"] .hoja__pie .btn--peligro');
    const noCierra = await esperarQueSalga(page, '[data-hoja="cerrar-turno"] .mensaje--error:not([hidden])', 45000);
    v.ok('sin internet no se cierra un turno: hacen falta sus últimas ventas, y lo dice', noCierra && /^No se pudo cerrar: Sin conexión con el servidor/.test(await textoDe(page, '[data-hoja="cerrar-turno"] .mensaje'))
      && (await c.leerDoc('turnos/turno-tarde-luis')).estado === 'abierto', noCierra ? await textoDe(page, '[data-hoja="cerrar-turno"] .mensaje') : 'sin mensaje');
    await atras(page, '[data-hoja="cerrar-turno"]');
    await atras(page, '[data-pantalla="turno"]');

    // Un cambio hecho sin señal queda en cola en el teléfono; cerrar la sesión con cambios sin enviar se avisa.
    await pestana(page, 'productos');
    await page.fill('[data-vista="productos"] .buscador__campo', 'jarritos');
    await page.click('[data-vista="productos"] [data-producto="p-jarritos"]');
    await page.waitForSelector('[data-pantalla="producto"] [data-accion="precio"]');
    await page.click('[data-pantalla="producto"] [data-accion="precio"]');
    await page.waitForSelector('[data-hoja="precio"] [data-campo="precio"]');
    await page.fill('[data-hoja="precio"] [data-campo="precio"]', '2.39');
    await page.click('[data-hoja="precio"] .hoja__pie .btn[type="submit"]');
    await esperarQueSeVaya(page, '[data-hoja="precio"]');
    const cambioEnCola = await esperarAviso(page, 'guardado en este equipo; se enviará al recuperar la señal.');
    v.ok('un cambio de precio sin señal queda guardado en el teléfono, y lo dice', cambioEnCola && /\$2\.39/.test(await textoDe(page, '[data-pantalla="producto"] [data-cifra="precio"]'))
      && (await c.leerDoc('products/p-jarritos')).precioCentavos === 229, (await avisos(page)).join(' | '));
    await atras(page, '[data-pantalla="producto"]');
    await page.fill('[data-vista="productos"] .buscador__campo', '');
    await pestana(page, 'mas');
    await page.click('[data-vista="mas"] [data-ir="salir"]');
    await page.waitForSelector('[data-hoja="confirmar"]');
    v.ok('cerrar la sesión con cambios sin enviar avisa de que no se enviarán hasta volver a entrar', /^Hay cambios guardados sin señal que todavía no se han enviado/.test(await textoDe(page, '[data-hoja="confirmar"] .hoja__texto'))
      && (await textosDe(page, '[data-hoja="confirmar"] .hoja__pie .btn')).join('|') === 'Cancelar|Cerrar de todos modos', await textoDe(page, '[data-hoja="confirmar"]'));
    await page.screenshot({ path: `${c.SALIDA}/telefono-salir-sin-enviar.png` });
    await atras(page, '[data-hoja="confirmar"]');
    await pestana(page, 'hoy');

    await red.poner('bien');
    await sesion.ctx.setOffline(false);
    const vuelve = await page.waitForFunction(() => document.querySelector('[data-vista="hoy"] .vivo')?.textContent === 'En vivo', null, { timeout: 60000 }).then(() => true, () => false);
    v.ok('al volver el internet, vuelve a «En vivo» sola', vuelve, await textoDe(page, '[data-vista="hoy"] .vivo').catch(() => ''));
    v.ok('y el aviso de «sin conexión» se quita', await esperarQueSeVaya(page, '[data-vista="hoy"] [data-zona="sin-conexion"]', 30000));
    const jarritos = await esperarDoc('products/p-jarritos', (p) => p.precioCentavos === 239);
    const historialJarritos = [...(await c.leerColeccion('priceHistory')).values()].filter((e) => e.productId === 'p-jarritos');
    v.ok('el cambio de precio hecho sin señal llega solo al servidor, con su historial', jarritos.precioCentavos === 239 && jarritos.actualizadoPor === c.ADMIN.correo
      && historialJarritos.length === 1 && historialJarritos[0].precioAnteriorCentavos === 229 && historialJarritos[0].precioNuevoCentavos === 239,
    JSON.stringify({ precio: jarritos.precioCentavos, historial: historialJarritos.map((e) => [e.precioAnteriorCentavos, e.precioNuevoCentavos]) }));

    // Red a medias: el servidor contesta, pero el guardado del cierre no sale. Queda en cola y se dice, para no cerrarlo dos veces.
    await pestana(page, 'turnos');
    await page.click('[data-vista="turnos"] [data-seccion="abiertos"] [data-turno="turno-tarde-luis"]');
    await page.waitForSelector('[data-pantalla="turno"] .pantalla__pie .btn--peligro', { timeout: 30000 });
    const frenoCierre = await retenerEscrituras(page);
    await page.click('[data-pantalla="turno"] .pantalla__pie .btn--peligro');
    await page.waitForSelector('[data-hoja="cerrar-turno"] [data-campo="contado"]');
    await page.fill('[data-hoja="cerrar-turno"] [data-campo="contado"]', '150.00');
    await page.click('[data-hoja="cerrar-turno"] .hoja__pie .btn--peligro');
    await esperarQueSeVaya(page, '[data-hoja="cerrar-turno"]', 45000);
    const cierreEnCola = await esperarAviso(page, 'El cierre quedó en cola');
    await page.waitForTimeout(MAS_QUE_UN_AVISO_NORMAL_MS);
    v.ok('si el guardado del cierre no sale, queda en cola y lo dice un aviso que no se quita solo', cierreEnCola && (await avisos(page)).some((a) => a.includes('El cierre quedó en cola') && a.includes('No lo cierres otra vez'))
      && (await c.leerDoc('turnos/turno-tarde-luis')).estado === 'abierto', (await avisos(page)).join(' | '));
    await page.screenshot({ path: `${c.SALIDA}/telefono-cierre-en-cola.png` });
    await frenoCierre.soltar();
    const tarde = await esperarDoc('turnos/turno-tarde-luis', (tu) => tu.estado === 'cerrado');
    const dichoCerrado = await esperarAviso(page, 'Turno cerrado', 30000);
    v.ok('en cuanto sale, el turno queda cerrado con su conteo, la caja libre y el aviso cambia a «Turno cerrado»', tarde.estado === 'cerrado' && tarde.efectivoContadoCentavos === 15000 && tarde.diferenciaCentavos === 0
      && tarde.cerradoPor === c.ADMIN.correo && tarde.cierreForzado === true && (await c.leerDoc('cajas/talbot-2')).turnoActual === null
      && dichoCerrado && !(await avisos(page)).some((a) => a.includes('quedó en cola')),
    `${JSON.stringify({ estado: tarde.estado, contado: tarde.efectivoContadoCentavos, dif: tarde.diferenciaCentavos })} · ${(await avisos(page)).join(' | ')}`);
    await atras(page, '[data-pantalla="turno"]');
    await pestana(page, 'mas');
    await page.click('[data-vista="mas"] [data-ir="salir"]');
    await page.waitForSelector('[data-hoja="confirmar"]');
    v.ok('con todo enviado, cerrar la sesión ya no avisa de cambios sin enviar', (await textoDe(page, '[data-hoja="confirmar"] .hoja__texto')) === '¿Cerrar la sesión en este teléfono?'
      && (await textosDe(page, '[data-hoja="confirmar"] .hoja__pie .btn')).join('|') === 'Cancelar|Cerrar sesión', await textoDe(page, '[data-hoja="confirmar"]'));
    await atras(page, '[data-hoja="confirmar"]');
    await pestana(page, 'hoy');

    // Wifi con señal pero sin internet: el teléfono cree que tiene red (no hay aviso del sistema) y el servidor no contesta.
    await red.poner('colgar');
    const t1 = Date.now();
    await page.reload({ waitUntil: 'commit', timeout: 60000 }).catch(() => {});
    const abreColgada = await page.waitForSelector('.cascara', { timeout: 60000 }).then(() => true, () => false);
    const segColgada = (Date.now() - t1) / 1000;
    const totalColgada = await esperarTexto(page, '[data-vista="hoy"] [data-cifra="total"]', dinero(d.hoy.total), 30000);
    v.ok('con wifi pero sin internet (nadie contesta), la app abre igual, con lo último que recibió', abreColgada && totalColgada && await cuantos(page, '[data-pantalla="entrar"]') === 0 && segColgada < 30,
      `${segColgada.toFixed(1)} s · ${await textoDe(page, '[data-vista="hoy"] [data-cifra="total"]').catch(() => '')}`);
    const diceSinConexion = await esperarTexto(page, '[data-vista="hoy"] .vivo', 'Sin conexión', 30000);
    const avisoColgada = await esperarQueSalga(page, '[data-vista="hoy"] [data-zona="sin-conexion"]');
    v.ok('y a los pocos segundos dice «Sin conexión» y pone el aviso, aunque el teléfono crea que tiene red', diceSinConexion && avisoColgada && await page.evaluate(() => navigator.onLine) === true,
      `${await textoDe(page, '[data-vista="hoy"] .vivo').catch(() => '')} · el teléfono dice que ${await page.evaluate(() => navigator.onLine) ? 'tiene' : 'no tiene'} red`);
    await red.poner('bien');
    const vuelveColgada = await esperarTexto(page, '[data-vista="hoy"] .vivo', 'En vivo', 90000);
    const seQuitaColgada = await esperarQueSeVaya(page, '[data-vista="hoy"] [data-zona="sin-conexion"]', 30000);
    v.ok('cuando el internet vuelve, se pone «En vivo» y quita el aviso sola, sin tocar nada', vuelveColgada && seQuitaColgada && (await textoDe(page, '[data-vista="hoy"] [data-cifra="total"]')) === dinero(d.hoy.total),
      `${await textoDe(page, '[data-vista="hoy"] .vivo').catch(() => '')} · ${await cuantos(page, '[data-vista="hoy"] [data-zona="sin-conexion"]')} aviso(s)`);
  }
  errores.push(...sesion.errores);
  sesion = null;
  } catch (error) {
    // Lo comprobado hasta aquí se imprime igual: dice en qué paso se quedó.
    console.error('EXCEPCIÓN', error);
    v.ok('el escenario llegó hasta el final', false, String(error?.message ?? error).split('\n')[0]);
    if (sesion) errores.push(...sesion.errores);
  } finally {
    await browser?.close().catch(() => {});
    await red?.cerrar().catch(() => {});
  }
  v.terminar(errores);
})().catch((e) => { console.error('EXCEPCIÓN', e); process.exit(1); });
