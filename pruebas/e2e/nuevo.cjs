/**
 * Código que no está en el catálogo, en la caja («Producto nuevo»):
 *  - al escanearlo se pregunta qué es (nombre, marca, cantidad), a cuánto se
 *    vende hoy y el departamento (decide el impuesto); Enter nunca agrega;
 *  - se vende por su departamento y va a Solicitudes SIN precio, con lo cobrado
 *    hoy (vendidoHoy) solo como referencia, aunque quien cobra no tenga permiso
 *    de catálogo;
 *  - al volver a escanearlo, la caja ya lo trae escrito y no lo manda otra vez;
 *  - cancelar no agrega nada; la ventana cabe a 1024 × 768;
 *  - el gerente ve «Vendido en caja a …» y pone el precio real; las altas del
 *    mismo código (de otras cajas) van juntas y se resuelven juntas;
 *  - si el código entró al catálogo después de pintar la tarjeta, no se agrega dos veces;
 *  - ya aprobado, la caja lo vende con su precio;
 *  - los códigos de 8 dígitos (EAN-8): el del catálogo se vende, el que no está
 *    abre la misma ventana y uno mal leído se rechaza.
 */
const c = require('./comun.cjs');

const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const CLAVE_ALTAS = 'aguila.caja.altasPedidas';
const SALSA = '075012345609'; // UPC-A, no está en el catálogo
const GALLETAS = '7501055300129'; // EAN-13
const JARRITOS = '062839001153'; // lo pidieron 9 veces
const CHICLE = '75012342'; // EAN-8 (8 dígitos), en el catálogo
const EAN8_NUEVO = '96385074'; // EAN-8 que no está en el catálogo

const abierto = (page) => page.locator('dialog[open]').last();
async function pulsarEnDialogo(page, texto) {
  await abierto(page).locator('.dlg__pie button', { hasText: texto }).click();
}
async function escribirEnCaja(page, texto, enter = true) {
  await page.keyboard.type(texto, { delay: 5 });
  if (enter) await page.keyboard.press('Enter');
}
async function esperarSinDialogo(page) {
  await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
}
const NUEVO = 'dialog[open].dlg--nuevo';
const enfocado = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return a?.id || (a?.name ? `${a.name}=${a.value}` : a?.tagName ?? '');
});
const valores = (page) => page.evaluate(() => ({
  nombre: document.getElementById('nuevo-nombre').value,
  marca: document.getElementById('nuevo-marca').value,
  cantidad: document.getElementById('nuevo-cantidad').value,
  precio: document.getElementById('nuevo-precio').value,
  depto: document.querySelector('input[name="nuevo-depto"]:checked')?.value ?? null,
}));
const errorDialogo = (page) => page.evaluate(() => {
  const m = document.querySelector('dialog[open] .mensaje-pos[role="alert"]');
  return m && !m.hidden ? m.textContent : '';
});
async function esperarError(page, patron) {
  await page.waitForFunction((p) => new RegExp(p).test(document.querySelector('dialog[open] .mensaje-pos[role="alert"]:not([hidden])')?.textContent ?? ''), patron.source, { timeout: 10000 });
}
const depto = (page, nombre) => abierto(page).locator('label.nuevo-depto').filter({ has: page.locator('span', { hasText: new RegExp(`^${nombre.replace(/[+]/g, '\\+')}$`) }) });
const lineas = (page) => page.$$eval('#ticket-lineas .linea', (lis) => lis.map((li) => li.innerText.replace(/\s+/g, ' ').trim()));
async function esperarLineas(page, n) {
  await page.waitForFunction((k) => document.querySelectorAll('#ticket-lineas .linea').length === k, n, { timeout: 15000 });
}
/** JSON con las claves ordenadas: compara mapas de Firestore sin importar el orden. */
const ordenado = (x) => JSON.stringify(x, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
const igual = (a, b) => ordenado(a) === ordenado(b);
const memoria = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}'), CLAVE_ALTAS);
const hoy = () => {
  const f = new Date();
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
};
async function solicitudesDe(upc, cuantas, { condicion = () => true, intentos = 40 } = {}) {
  let lista = [];
  for (let i = 0; i < intentos; i += 1) {
    lista = [...(await c.leerColeccion('solicitudes')).entries()].map(([id, s]) => ({ id, ...s })).filter((s) => s.producto?.upc === upc);
    if (lista.length === cuantas && lista.every(condicion)) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return lista;
}
const productosDe = async (upc) => [...(await c.leerColeccion('products')).entries()].map(([id, p]) => ({ id, ...p })).filter((p) => p.upc === upc);

/** Alta pendiente como la deja otra caja (o el Catálogo), sembrada directo en Firestore. */
function altaSembrada({ upc, nombre, marca = null, presentacion = '', quien, nombreQuien, hace, vendidoHoy = null }) {
  return c.campos({
    tipo: 'alta', estado: 'pendiente',
    producto: { upc, plu: null, nombre, marca, descriptor: null, presentacion, unidadVenta: 'pieza', tiendas: ['talbot'], proveedor: null },
    productoId: null, productoNombre: [marca, nombre, presentacion].filter(Boolean).join(' '), motivo: '',
    creadaPor: quien, creadaPorNombre: nombreQuien, creadaEn: new Date(Date.now() - hace * 60000),
    resueltaPor: null, resueltaEn: null, nota: null, ...(vendidoHoy ? { vendidoHoy } : {}),
  });
}

(async () => {
  const v = c.verificador('nuevo');
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo(); // María: sin permiso de catálogo
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarCatalogoDemo();
  await c.rest('PATCH', 'cajas/c1', c.campos({
    nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true, turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
    actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo,
  }));

  const browser = await c.abrirNavegador();
  const { ctx, page, errores } = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.__impresiones = [];
    window.print = () => {
      const zona = document.getElementById('zona-impresion');
      window.__impresiones.push([...(zona?.children ?? [])].map((n) => n.innerText).join('\n---\n'));
    };
  });

  // ---- abrir turno (computadora asignada a Caja 1, NIP y fondo)
  await page.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#pantalla-configurar:not([hidden])');
  await page.fill('#config-identificador', JEFA.correo);
  await page.fill('#config-secreto', JEFA.nip);
  await page.click('#config-entrar');
  await page.waitForSelector('#config-cajas:not([hidden]) button');
  await page.click('#config-cajas button:has-text("Caja 1")');
  await page.waitForSelector('#pantalla-acceso:not([hidden])');
  await page.fill('#acceso-nip', c.EMPLEADA.nip);
  await page.waitForSelector('dialog[open]');
  await abierto(page).locator('input').fill('150.00');
  await pulsarEnDialogo(page, 'Abrir turno');
  await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
  await esperarSinDialogo(page);
  await page.waitForTimeout(800);

  // ---- 1) se escanea un código que no está en el catálogo
  await escribirEnCaja(page, SALSA);
  await page.waitForSelector(NUEVO);
  const texto1 = await abierto(page).locator('.dlg__cuerpo').textContent();
  v.ok('«Producto nuevo»: dice el código y que va a Solicitudes para que el gerente le ponga su precio',
    (await abierto(page).locator('h2').textContent()) === 'Producto nuevo' && texto1.includes(`El código ${SALSA} no está en el catálogo.`) && /el gerente le ponga su precio/.test(texto1), texto1.slice(0, 200));
  const etiquetas = await abierto(page).locator('.campo-nuevo label').evaluateAll((ls) => ls.map((l) => l.textContent));
  const radios = await abierto(page).locator('input[name="nuevo-depto"]').evaluateAll((rs) => rs.map((r) => `${r.value}${r.checked ? '*' : ''}`));
  v.ok('pide nombre, marca, cantidad y precio vendido hoy, y el departamento (ninguno elegido de antemano)',
    JSON.stringify(etiquetas) === JSON.stringify(['Nombre del producto *', 'Marca', 'Cantidad', 'Precio vendido hoy *'])
    && radios.length === 9 && radios.every((r) => !r.endsWith('*')) && await page.isVisible('#nuevo-cantidad[placeholder="ej. 454g"]'),
    `${etiquetas.join(' | ')} · ${radios.join(' ')}`);
  v.ok('cada departamento dice si lleva impuesto', /Abarrotes\s*Sin impuesto/.test(await depto(page, 'Abarrotes').innerText()) && /Abarrotes \+Tx\s*\+HST/.test(await depto(page, 'Abarrotes +Tx').innerText()));
  v.ok('el cursor empieza en el nombre', (await enfocado(page)) === 'nuevo-nombre');
  await page.screenshot({ path: `${c.SALIDA}/nuevo-ventana.png` });

  // ---- 2) el escáner con la ventana abierta: el código cae en el campo y Enter solo avanza
  await escribirEnCaja(page, GALLETAS);
  await page.waitForTimeout(400);
  v.ok('escanear con la ventana abierta no agrega ni abre nada: Enter pasa al campo siguiente',
    (await page.inputValue('#nuevo-nombre')) === GALLETAS && (await enfocado(page)) === 'nuevo-marca'
    && (await page.locator('dialog[open]').count()) === 1 && (await lineas(page)).length === 0, await enfocado(page));
  await page.fill('#nuevo-nombre', '');

  // ---- 3) lo obligatorio
  await pulsarEnDialogo(page, 'Agregar producto');
  await esperarError(page, /Escribe el nombre del producto/);
  v.ok('sin nombre no se agrega (y el cursor vuelve al nombre)', (await enfocado(page)) === 'nuevo-nombre');
  await page.keyboard.type('Salsa picante');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Valentina');
  await page.keyboard.press('Enter');
  await page.keyboard.type('370mL');
  await page.keyboard.press('Enter');
  v.ok('Enter recorre nombre → marca → cantidad → precio', (await enfocado(page)) === 'nuevo-precio');
  await page.keyboard.type('abc');
  v.ok('un precio con letras se marca como no válido', (await page.textContent('#nuevo-precio-vista')) === 'Precio no válido');
  await pulsarEnDialogo(page, 'Agregar producto');
  await esperarError(page, /Escribe el precio con números/);
  v.ok('sin precio válido no se agrega (y el cursor va al precio)', (await enfocado(page)) === 'nuevo-precio');
  await page.fill('#nuevo-precio', '349');
  v.ok('349 se lee como $3.49', (await page.textContent('#nuevo-precio-vista')) === '$3.49');
  await page.press('#nuevo-precio', 'Enter');
  v.ok('Enter en el precio lleva a los departamentos', (await enfocado(page)) === 'nuevo-depto=abarrotes');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  v.ok('Enter en un departamento tampoco agrega', (await page.locator(NUEVO).count()) === 1 && (await lineas(page)).length === 0);
  await pulsarEnDialogo(page, 'Agregar producto');
  await esperarError(page, /Elige el departamento/);
  v.ok('sin departamento no se agrega: decide el impuesto', /decide el impuesto/.test(await errorDialogo(page)));

  // ---- 4) agregar: se vende por su departamento y va a Solicitudes sin precio
  await depto(page, 'Abarrotes').click();
  await pulsarEnDialogo(page, 'Agregar producto');
  await esperarSinDialogo(page);
  await esperarLineas(page, 1);
  v.ok('se vende ya, por su departamento, al precio escrito', /Abarrotes/.test((await lineas(page))[0]) && /1 × \$3\.49/.test((await lineas(page))[0]), (await lineas(page))[0]);
  await page.waitForFunction(() => /se mandó a Solicitudes/.test(document.getElementById('avisos-pos')?.textContent ?? ''), null, { timeout: 10000 });
  v.ok('avisa que se mandó a Solicitudes para que el gerente le ponga su precio',
    /«Salsa picante» se mandó a Solicitudes: el gerente le pondrá su precio\./.test(await page.textContent('#avisos-pos')), await page.textContent('#avisos-pos'));
  const [alta] = await solicitudesDe(SALSA, 1);
  v.ok('la solicitud llega a Firestore (las reglas la aceptan aunque María no tenga permiso de catálogo)',
    alta?.tipo === 'alta' && alta.estado === 'pendiente' && alta.creadaPor === c.EMPLEADA.codigo && alta.creadaPorNombre === c.EMPLEADA.nombre && alta.motivo === '',
    JSON.stringify(alta ?? null).slice(0, 300));
  v.ok('el producto va sin precio ni impuesto: nombre, marca, cantidad, por pieza, en la tienda de la caja',
    igual(alta?.producto, {
      upc: SALSA, plu: null, nombre: 'Salsa picante', marca: 'Valentina', descriptor: null, presentacion: '370mL', unidadVenta: 'pieza', tiendas: ['talbot'], proveedor: null,
    }) && alta.productoNombre === 'Valentina Salsa picante 370mL' && alta.productoId === null,
    JSON.stringify(alta?.producto ?? null));
  v.ok('lo vendido hoy va aparte, solo como referencia: precio, departamento, impuesto y caja',
    igual(alta?.vendidoHoy, { precioCentavos: 349, departamento: 'Abarrotes', claseFiscal: 'tasaCero', caja: 'Caja 1' }), JSON.stringify(alta?.vendidoHoy ?? null));
  const recuerdo = (await memoria(page))[SALSA];
  v.ok('la caja recuerda que ya lo mandó', recuerdo?.dia === hoy() && recuerdo.precioCentavos === 349 && recuerdo.departamento === 'abarrotes', JSON.stringify(recuerdo ?? null));

  // ---- 5) otra vez el mismo código: ya escrito, no se manda otra vez
  await escribirEnCaja(page, SALSA);
  await page.waitForSelector(NUEVO);
  const previo = await valores(page);
  v.ok('al volver a escanearlo trae todo escrito y avisa que ya se mandó',
    JSON.stringify(previo) === JSON.stringify({ nombre: 'Salsa picante', marca: 'Valentina', cantidad: '370mL', precio: '3.49', depto: 'abarrotes' })
    && /Ya se mandó a Solicitudes desde esta caja/.test(await abierto(page).locator('.dlg__cuerpo').textContent()), JSON.stringify(previo));
  v.ok('el cursor queda en el precio, seleccionado, para corregirlo', (await enfocado(page)) === 'nuevo-precio'
    && (await page.evaluate(() => { const i = document.getElementById('nuevo-precio'); return i.selectionStart === 0 && i.selectionEnd === i.value.length; })));
  await page.keyboard.type('3.29');
  await pulsarEnDialogo(page, 'Agregar producto');
  await esperarSinDialogo(page);
  await esperarLineas(page, 2);
  v.ok('se vende al precio corregido', /1 × \$3\.29/.test((await lineas(page))[1]), (await lineas(page))[1]);
  await page.waitForTimeout(1500);
  v.ok('y no se manda a Solicitudes otra vez', (await solicitudesDe(SALSA, 1, { intentos: 1 })).length === 1);
  const recuerdo2 = (await memoria(page))[SALSA];
  v.ok('la caja guarda lo último escrito (sin cambiar el día en que se mandó)', recuerdo2?.precioCentavos === 329 && recuerdo2.dia === hoy(), JSON.stringify(recuerdo2 ?? null));

  // ---- 6) con multiplicador
  await escribirEnCaja(page, '2*', false);
  await escribirEnCaja(page, SALSA);
  await page.waitForSelector(NUEVO);
  await pulsarEnDialogo(page, 'Agregar producto');
  await esperarSinDialogo(page);
  await esperarLineas(page, 3);
  v.ok('2* y el código: la línea lleva 2 piezas', /2 × \$3\.29/.test((await lineas(page))[2]), (await lineas(page))[2]);

  // ---- 7) cancelar no agrega nada (y suelta el multiplicador)
  await escribirEnCaja(page, '3*', false);
  await escribirEnCaja(page, GALLETAS);
  await page.waitForSelector(NUEVO);
  v.ok('otro código: la ventana sale vacía (de ese no se mandó nada)', JSON.stringify(await valores(page)) === JSON.stringify({ nombre: '', marca: '', cantidad: '', precio: '', depto: null }));
  await page.keyboard.press('Escape');
  await esperarSinDialogo(page);
  await page.waitForTimeout(500);
  v.ok('cancelar no agrega nada, no manda nada y quita el multiplicador',
    (await lineas(page)).length === 3 && (await solicitudesDe(GALLETAS, 0, { intentos: 1 })).length === 0 && await page.isHidden('#entrada-multiplicador'));

  // ---- 8) cabe en la pantalla más chica de la caja (1024 × 768)
  await escribirEnCaja(page, GALLETAS);
  await page.waitForSelector(NUEVO);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(200);
  const cabe = await page.evaluate(() => {
    const d = document.querySelector('dialog[open].dlg--nuevo').getBoundingClientRect();
    const botones = [...document.querySelectorAll('dialog[open] .dlg__pie button')].map((b) => b.getBoundingClientRect());
    return d.top >= 0 && d.left >= 0 && d.right <= innerWidth && d.bottom <= innerHeight
      && botones.every((b) => b.width > 0 && b.bottom <= innerHeight && b.right <= innerWidth)
      && document.querySelector('dialog[open] .dlg__cuerpo').scrollWidth <= document.querySelector('dialog[open] .dlg__cuerpo').clientWidth;
  });
  await page.screenshot({ path: `${c.SALIDA}/nuevo-1024.png` });
  v.ok('a 1024 × 768 la ventana cabe completa, con sus botones', cabe);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.fill('#nuevo-nombre', 'Galletas Marias');
  await page.fill('#nuevo-marca', 'Gamesa');
  await page.fill('#nuevo-precio', '2.5');
  await depto(page, 'Abarrotes +Tx').click();
  await pulsarEnDialogo(page, 'Agregar producto');
  await esperarSinDialogo(page);
  await esperarLineas(page, 4);
  v.ok('un departamento con impuesto: la línea lleva HST', /Abarrotes \+Tx/.test((await lineas(page))[3]) && /\$2\.50/.test((await lineas(page))[3]), (await lineas(page))[3]);
  const [altaGalletas] = await solicitudesDe(GALLETAS, 1);
  v.ok('el EAN-13 también se pide; sin cantidad, la presentación va vacía; y con impuesto',
    altaGalletas?.producto?.upc === GALLETAS && altaGalletas.producto.presentacion === '' && altaGalletas.productoNombre === 'Gamesa Galletas Marias'
    && igual(altaGalletas.vendidoHoy, { precioCentavos: 250, departamento: 'Abarrotes +Tx', claseFiscal: 'gravado', caja: 'Caja 1' }),
    JSON.stringify(altaGalletas ?? null).slice(0, 300));

  // ---- 9) cobrar: la venta guarda cada línea con su código y su departamento
  // 3.49 + 3.29 + 6.58 + 2.50 = 15.86; HST de 2.50 = 0.33 → 16.19
  v.ok('el total cobra HST solo en lo gravado', (await page.textContent('#tot-total')) === '$16.19', await page.textContent('#tot-total'));
  await page.keyboard.press('F10');
  await page.waitForSelector('dialog[open] .pago');
  await page.keyboard.press('d');
  await page.keyboard.press('Enter');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])');
  let venta = null;
  for (let i = 0; i < 30 && !venta; i += 1) {
    venta = [...(await c.leerColeccion('ventas')).values()][0] ?? null;
    if (!venta) await page.waitForTimeout(300);
  }
  const resumen = venta?.lineas?.map((l) => `${l.upc}:${l.departamento}:${l.productoId}:${l.cantidad}×${l.precioUnitarioCentavos}`);
  v.ok('la venta guarda cada línea con su código y su departamento (las reglas la aceptan)',
    JSON.stringify(resumen) === JSON.stringify([`${SALSA}:abarrotes:null:1×349`, `${SALSA}:abarrotes:null:1×329`, `${SALSA}:abarrotes:null:2×329`, `${GALLETAS}:abarrotes-tx:null:1×250`])
    && venta.totalCentavos === 1619, JSON.stringify({ resumen, total: venta?.totalCentavos }));

  // ---- 10) lo mismo desde otras cajas: el mismo código pedido varias veces
  await c.rest('PATCH', 'solicitudes/salsa-caja2', altaSembrada({
    upc: SALSA, nombre: 'Salsa', marca: 'Valentina', presentacion: '370mL', quien: JEFA.codigo, nombreQuien: JEFA.nombre, hace: 30,
    vendidoHoy: { precioCentavos: 359, departamento: 'Abarrotes', claseFiscal: 'tasaCero', caja: 'Caja 2' },
  }));
  for (let i = 0; i < 9; i += 1) {
    await c.rest('PATCH', `solicitudes/jarritos-${i}`, altaSembrada({
      upc: JARRITOS, nombre: 'Tamarindo', marca: 'Jarritos', presentacion: '370mL', quien: c.EMPLEADA.codigo, nombreQuien: c.EMPLEADA.nombre, hace: 20 - i,
      vendidoHoy: { precioCentavos: 199 + i, departamento: 'Bebidas +Tx', claseFiscal: 'gravado', caja: `Caja ${i + 1}` },
    }));
  }

  // ---- 11) el gerente, en el back office
  const admin = await c.nuevaPagina(browser, { viewport: { width: 1440, height: 900 } });
  await c.entrar(admin.page, c.ADMIN.correo, c.ADMIN.contrasena);
  await admin.page.goto(`${c.BASE}/solicitudes.html`);
  await admin.page.waitForFunction(() => document.querySelectorAll('#lista-pendientes .solicitud').length === 12, null, { timeout: 20000 });
  const orden = await admin.page.$$eval('#lista-pendientes .solicitud', (ts) => ts.map((t) => t.querySelector('.solicitud__datos dd').textContent));
  v.ok('las altas del mismo código van juntas (aunque se pidieran en distintos momentos)',
    JSON.stringify(orden) === JSON.stringify([SALSA, SALSA, ...Array(9).fill(JARRITOS), GALLETAS]), orden.join(' '));
  const tarjeta = (id) => admin.page.locator(`.solicitud[data-id="${id}"]`);
  const deCaja = tarjeta(alta.id);
  const datosCaja = await deCaja.locator('.solicitud__datos').innerText();
  v.ok('la tarjeta dice a cuánto se vendió en la caja, en qué departamento y en qué caja',
    /Vendido en caja a\s*\$3\.49 · Abarrotes \(sin impuesto\) · Caja 1/.test(datosCaja) && /María López/.test(await deCaja.locator('.solicitud__quien').textContent()), datosCaja.replace(/\s+/g, ' '));
  v.ok('el precio y el impuesto los decide el gerente: nada viene puesto',
    (await deCaja.locator('input[inputmode="decimal"]').first().inputValue()) === '' && (await deCaja.locator('input[type="radio"]:checked').count()) === 0);
  v.ok('cada alta repetida avisa que se resuelven juntas',
    /Hay otra solicitud de este mismo código: al agregarlo, se resuelven las dos\./.test(await deCaja.locator('.solicitud__mismas').textContent())
    && /Hay 8 solicitudes más de este mismo código: al agregarlo, se resuelven todas\./.test(await tarjeta('jarritos-0').locator('.solicitud__mismas').textContent())
    && await admin.page.locator(`.solicitud[data-id="${altaGalletas.id}"] .solicitud__mismas`).isHidden());
  await admin.page.screenshot({ path: `${c.SALIDA}/nuevo-solicitudes.png`, fullPage: true });

  // ---- 12) agrega la salsa con su precio real: las dos solicitudes se resuelven juntas
  await deCaja.locator('input[inputmode="decimal"]').first().fill('3.99');
  await deCaja.locator('input[value="tasaCero"]').check();
  await deCaja.locator('button', { hasText: 'Agregar al catálogo' }).click();
  await admin.page.waitForFunction(() => document.querySelectorAll('#lista-pendientes .solicitud').length === 10, null, { timeout: 15000 });
  // el aviso sale cuando el servidor confirma el lote
  await admin.page.waitForFunction(() => /agregado al catálogo/.test(document.querySelector('.avisos')?.textContent ?? ''), null, { timeout: 15000 });
  v.ok('avisa que también resolvió la otra del mismo código', /También se resolvió la otra solicitud del mismo código\./.test(await admin.page.textContent('.avisos')), await admin.page.textContent('.avisos'));
  const salsas = await solicitudesDe(SALSA, 2, { condicion: (s) => s.estado === 'aprobada' });
  let productosSalsa = await productosDe(SALSA);
  v.ok('entra una sola vez, con el precio del gerente; las dos quedan aprobadas y enlazadas con él',
    productosSalsa.length === 1 && productosSalsa[0].precioCentavos === 399 && productosSalsa[0].claseFiscal === 'tasaCero' && productosSalsa[0].nombre === 'Salsa picante'
    && productosSalsa[0].marca === 'Valentina' && productosSalsa[0].presentacion === '370mL' && productosSalsa[0].activo === true
    && salsas.length === 2 && salsas.every((s) => s.estado === 'aprobada' && s.productoId === productosSalsa[0].id && s.resueltaPor === c.ADMIN.correo),
    JSON.stringify({ productos: productosSalsa.map((p) => [p.id, p.precioCentavos, p.claseFiscal]), salsas: salsas.map((s) => [s.id, s.estado, s.productoId]) }));
  v.ok('lo cobrado en la caja no se toca', igual(salsas.find((s) => s.id === alta.id)?.vendidoHoy, alta.vendidoHoy));

  // ---- 13) si el código entró al catálogo después de pintar la tarjeta, no se agrega dos veces
  await c.sembrarProducto('p-marias', { upc: GALLETAS, nombre: 'MARIAS', marca: 'GAMESA', presentacion: '170g', precioCentavos: 279, tiendas: ['talbot'], tokensBusqueda: c.tokens('MARIAS', 'GAMESA') });
  const deGalletas = tarjeta(altaGalletas.id);
  await deGalletas.locator('input[inputmode="decimal"]').first().fill('2.99');
  await deGalletas.locator('input[value="gravado"]').check();
  await deGalletas.locator('button', { hasText: 'Agregar al catálogo' }).click();
  await admin.page.waitForFunction((id) => /Ya existe «GAMESA MARIAS 170g»/.test(document.querySelector(`.solicitud[data-id="${id}"] .solicitud__aviso:not([hidden])`)?.textContent ?? ''), altaGalletas.id, { timeout: 10000 });
  await admin.page.waitForTimeout(800);
  v.ok('al agregar revisa otra vez: ya existe, no se crea otro', (await productosDe(GALLETAS)).length === 1
    && (await solicitudesDe(GALLETAS, 1, { intentos: 1 }))[0]?.estado === 'pendiente');
  admin.page.respuestaPrompt = 'Ya lo tenemos';
  await deGalletas.locator('button', { hasText: 'Rechazar' }).click();
  await admin.page.waitForFunction(() => document.querySelectorAll('#lista-pendientes .solicitud').length === 9, null, { timeout: 15000 });
  const rechazada = await solicitudesDe(GALLETAS, 1, { condicion: (s) => s.estado === 'rechazada' });
  v.ok('y se rechaza con su nota', rechazada[0]?.estado === 'rechazada' && rechazada[0].nota === 'Ya lo tenemos', JSON.stringify(rechazada[0] ?? null).slice(0, 200));

  // ---- 14) nueve del mismo código: el lote lleva 7 más y las otras van justo después
  const deJarritos = tarjeta('jarritos-4');
  await deJarritos.locator('input[inputmode="decimal"]').first().fill('2.29');
  await deJarritos.locator('input[value="gravado"]').check();
  await deJarritos.locator('button', { hasText: 'Agregar al catálogo' }).click();
  await admin.page.waitForSelector('#sin-pendientes:not([hidden])', { timeout: 15000 });
  await admin.page.waitForFunction(() => /Jarritos Tamarindo 370mL» agregado al catálogo/.test(document.querySelector('.avisos')?.textContent ?? ''), null, { timeout: 15000 });
  v.ok('avisa que resolvió las otras 8', /También se resolvieron las otras 8 solicitudes del mismo código\./.test(await admin.page.textContent('.avisos')), await admin.page.textContent('.avisos'));
  const jarritos = await solicitudesDe(JARRITOS, 9, { condicion: (s) => s.estado === 'aprobada' });
  const productosJarritos = await productosDe(JARRITOS);
  v.ok('las nueve quedan aprobadas, enlazadas con un solo producto',
    productosJarritos.length === 1 && productosJarritos[0].precioCentavos === 229 && jarritos.length === 9
    && jarritos.every((s) => s.estado === 'aprobada' && s.productoId === productosJarritos[0].id),
    JSON.stringify({ productos: productosJarritos.length, estados: jarritos.map((s) => s.estado) }));
  await admin.page.waitForFunction(() => document.querySelectorAll('#tabla-resueltas tbody tr').length === 12, null, { timeout: 15000 });
  v.ok('todas quedan en el historial', true);
  errores.push(...admin.errores);
  await admin.ctx.close();

  // ---- 15) en la caja ya se vende con su precio, sin preguntar
  await escribirEnCaja(page, 'salsa', false);
  await page.waitForFunction(() => /Salsa picante/.test(document.querySelector('#sugerencias:not([hidden])')?.textContent ?? ''), null, { timeout: 20000 });
  await page.keyboard.press('Escape');
  await escribirEnCaja(page, SALSA);
  await esperarLineas(page, 1);
  await page.waitForTimeout(300);
  v.ok('ya aprobado, el código se vende como producto, a $3.99, sin la ventana',
    /Salsa picante/.test((await lineas(page))[0]) && /\$3\.99/.test((await lineas(page))[0]) && (await page.locator('dialog[open]').count()) === 0, (await lineas(page))[0]);

  // ---- 16) códigos de 8 dígitos (EAN-8)
  await c.sembrarProducto('p-chicle', { upc: CHICLE, nombre: 'CHICLE MENTA', marca: 'CANELS', presentacion: '4pz', precioCentavos: 75, tiendas: ['talbot'], tokensBusqueda: c.tokens('CHICLE MENTA', 'CANELS') });
  await escribirEnCaja(page, 'chicle', false);
  await page.waitForFunction(() => /CHICLE MENTA/.test(document.querySelector('#sugerencias:not([hidden])')?.textContent ?? ''), null, { timeout: 20000 });
  await page.keyboard.press('Escape');
  await escribirEnCaja(page, CHICLE);
  await esperarLineas(page, 2);
  await page.waitForTimeout(300);
  v.ok('un EAN-8 del catálogo se vende al escanearlo, a su precio, sin la ventana',
    /CHICLE MENTA/.test((await lineas(page))[1]) && /\$0\.75/.test((await lineas(page))[1]) && (await page.locator('dialog[open]').count()) === 0, (await lineas(page))[1]);
  await escribirEnCaja(page, EAN8_NUEVO);
  await page.waitForSelector(NUEVO);
  v.ok('un EAN-8 que no está en el catálogo abre «Producto nuevo» con ese código', (await abierto(page).innerText()).includes(`El código ${EAN8_NUEVO} no está en el catálogo.`), (await abierto(page).innerText()).slice(0, 120));
  await page.keyboard.press('Escape');
  await esperarSinDialogo(page);
  await escribirEnCaja(page, '96385075'); // el mismo con el último dígito mal
  await page.waitForFunction(() => /Código no válido \(96385075\)/.test(document.getElementById('avisos-pos')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  v.ok('un EAN-8 mal leído (verificador incorrecto) se rechaza y no agrega nada',
    /Código no válido \(96385075\)\. Vuelve a escanearlo\./.test(await page.textContent('#avisos-pos')) && (await lineas(page)).length === 2 && (await page.locator('dialog[open]').count()) === 0, await page.textContent('#avisos-pos'));

  v.terminar(errores);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
