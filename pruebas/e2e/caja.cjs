/**
 * Caja registradora (/caja/): asignar la computadora a una caja (el admin, con
 * su correo; la caja guarda la clave para entrar solo con el NIP), abrir turno
 * SOLO con el NIP y fondo, vender (escáner, PLU por peso, multiplicador, búsqueda por
 * nombre, venta libre por departamento), cobrar con cambio, descuento con
 * autorización (aquí, de un administrador), devolución, ticket en espera, retiro de
 * efectivo, bloqueo y cierre de turno con conteo y corte Z.
 */
const c = require('./comun.cjs');

const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };

const caja = (extra = {}) => ({
  nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true,
  turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
  actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo, ...extra,
});

const abierto = (page) => page.locator('dialog[open]').last();
async function pulsarEnDialogo(page, texto) {
  await abierto(page).locator('.dlg__pie button', { hasText: texto }).click();
}
async function escribirEnCaja(page, texto, enter = true) {
  await page.keyboard.type(texto, { delay: 5 });
  if (enter) await page.keyboard.press('Enter');
}
async function teclearNip(page, campo, nip) {
  await page.fill(campo, nip);
}
async function esperarSinDialogo(page) {
  await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
}
const totalTicket = (page) => page.textContent('#tot-total');

(async () => {
  const v = c.verificador('caja');
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.rest('PATCH', 'stores/talbot', c.campos({
    nombre: 'El Águila Market', direccion: '42 Erie St S, Leamington ON N8H 3A9', activo: true,
    telefono: '519-322-4222', correo: 'pleaguila@gmail.com', numeroImpuesto: '81234 5678 RT0001',
  }));
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo();
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarCatalogoDemo();
  await c.sembrarProducto('p-aguacate', { plu: '4225', nombre: 'AGUACATE HASS', unidadVenta: 'peso', precioCentavos: 100, precioPorLbCentavos: 549, claseFiscal: 'tasaCero', tiendas: ['talbot'], tokensBusqueda: c.tokens('AGUACATE HASS') });
  // Existencias contadas: lo que se venda sale de la tienda. La maseca se contó «después» de las ventas
  // (ya las incluye) y la Coca-Cola no tiene existencias en esta tienda.
  const ayer = new Date(Date.now() - 86_400_000);
  const contada = (producto, nombre, { porPeso = false, total, contadoEn = ayer }) => c.rest('PATCH', `existencias/talbot__${producto}`, c.campos({
    tienda: 'talbot', producto, nombre, upc: null, plu: null, porPeso,
    enTienda: { cajas: null, porCaja: null, sueltas: total, total, contadoEn, contadoPor: c.EMPLEADA.codigo, contadoPorNombre: c.EMPLEADA.nombre },
    actualizadoEn: contadoEn, actualizadoPor: c.EMPLEADA.codigo, actualizadoPorNombre: c.EMPLEADA.nombre,
  }));
  await contada('p-tajin', 'TAJIN CLASICO 142g', { total: 40 });
  await contada('p-aguacate', 'AGUACATE HASS', { porPeso: true, total: 5000 });
  await contada('p-maseca', 'MASECA HARINA DE MAIZ 1.8kg', { total: 30, contadoEn: new Date(Date.now() + 3_600_000) });
  await c.rest('PATCH', 'cajas/c1', c.campos(caja()));
  await c.rest('PATCH', 'cajas/c2', c.campos(caja({ nombre: 'Caja 2', numero: 2 })));

  const browser = await c.abrirNavegador();
  const { ctx, page, errores } = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.__impresiones = [];
    window.print = () => {
      const zona = document.getElementById('zona-impresion');
      window.__impresiones.push([...(zona?.children ?? [])].map((n) => n.innerText).join('\n---\n'));
    };
  });
  const impresiones = () => page.evaluate(() => window.__impresiones);
  const ultimaImpresion = async () => (await impresiones()).at(-1) ?? '';
  /**
   * Espera a que lo último impreso sea lo que se busca y lo devuelve. La caja deja el cobro o el movimiento
   * en el disco antes de abrir la impresión, así que el papel sale un instante después de cerrarse el diálogo.
   */
  const esperarImpresion = async (patron) => {
    await page.waitForFunction(([fuente, banderas]) => new RegExp(fuente, banderas).test(window.__impresiones.at(-1) ?? ''), [patron.source, patron.flags], { timeout: 5000 }).catch(() => {});
    return ultimaImpresion();
  };

  // ---- 1) asignar la computadora a una caja
  await page.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#pantalla-configurar:not([hidden])');
  v.ok('sin asignar, la caja pide a un administrador', await page.isVisible('#form-configurar'));
  await page.fill('#config-identificador', c.EMPLEADA.correo);
  await page.fill('#config-secreto', c.EMPLEADA.nip);
  await page.click('#config-entrar');
  await page.waitForSelector('#config-mensaje:not([hidden])');
  v.ok('una empleada no puede asignar la computadora', /Solo un administrador/.test(await page.textContent('#config-mensaje')));
  await page.fill('#config-identificador', JEFA.correo);
  await page.fill('#config-secreto', JEFA.nip);
  await page.click('#config-entrar');
  await page.waitForSelector('#config-cajas:not([hidden]) button');
  v.ok('el admin entra con su correo y su NIP y ve las cajas activas', (await page.$$('#config-cajas button')).length === 2);
  v.ok('la caja guarda la clave de caja para entrar solo con el NIP', (await page.evaluate(() => JSON.parse(localStorage.getItem('aguila.pos.claveCaja')))) === c.CLAVE_CAJA);
  await page.screenshot({ path: `${c.SALIDA}/caja-asignar.png` });
  await page.click('#config-cajas button:has-text("Caja 1")');
  await page.waitForSelector('#pantalla-acceso:not([hidden])');
  v.ok('queda asignada a Caja 1 y muestra la pantalla de acceso', (await page.textContent('#acceso-caja')) === 'Caja 1' && /El Águila Market/.test(await page.textContent('#acceso-tienda')));
  await page.screenshot({ path: `${c.SALIDA}/caja-acceso.png` });
  await page.waitForTimeout(2500);
  v.ok('con una sola pantalla, la caja no abre sola la pantalla del cliente (ni muestra su botón)', ctx.pages().length === 1 && await page.isHidden('#btn-cliente'));

  // Zona horaria: con la de la tienda no hay aviso; con la del Pacífico, el acceso lo dice y el reloj se marca.
  v.ok('con la hora de la tienda no hay aviso de zona horaria', await page.isHidden('#acceso-zona') && (await page.getAttribute('#barra-reloj', 'data-zona')) === null);
  const avisoPacifico = await c.avisoZonaEsperado('America/Los_Angeles');
  const cdpZona = await page.context().newCDPSession(page);
  await cdpZona.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  await page.reload();
  await page.waitForSelector('#acceso-zona:not([hidden])');
  v.ok('con la hora del Pacífico, el acceso dice cuánto va la computadora y cómo corregirlo',
    (await page.textContent('#acceso-zona')) === avisoPacifico && c.avisoPacificoBienFormado(avisoPacifico),
    `${await page.textContent('#acceso-zona')} (zona de las pruebas: ${c.ZONA_TIENDA_E2E})`);
  v.ok('y el reloj de la barra queda marcado con el aviso', (await page.getAttribute('#barra-reloj', 'data-zona')) === 'distinta' && (await page.getAttribute('#barra-reloj', 'title')) === avisoPacifico);
  await page.screenshot({ path: `${c.SALIDA}/caja-acceso-zona.png` });
  await cdpZona.send('Emulation.setTimezoneOverride', { timezoneId: '' }); // vuelve a la del equipo (TZ de dentro.sh)
  await page.reload();
  await page.waitForSelector('#pantalla-acceso:not([hidden])');
  v.ok('con la hora corregida el aviso se va', await page.isHidden('#acceso-zona') && (await page.getAttribute('#barra-reloj', 'data-zona')) === null);
  await cdpZona.detach();

  // ---- 2) abrir turno: solo el NIP
  v.ok('la pantalla de acceso pide solo el NIP', (await page.$$('#form-acceso input')).length === 1);
  await page.click('#teclado-acceso .tecla:has-text("1")');
  v.ok('el teclado en pantalla escribe en el NIP', (await page.inputValue('#acceso-nip')) === '1');
  await page.fill('#acceso-nip', '');
  for (const digito of '503182') await page.click(`#teclado-acceso .tecla:has-text("${digito}")`);
  await page.waitForSelector('#acceso-mensaje:not([hidden])');
  v.ok('un NIP que no es de nadie no entra (con 6 dígitos lo intenta solo)', /NIP incorrecto/.test(await page.textContent('#acceso-mensaje')));
  await page.fill('#acceso-nip', c.EMPLEADA.nip);
  await page.waitForSelector('dialog[open]');
  const campoFondo = abierto(page).locator('input');
  v.ok('pide el fondo inicial con el campo vacío: se escribe lo que se contó (el de costumbre solo de muestra)',
    /Fondo inicial/.test(await abierto(page).locator('h2').textContent()) && (await campoFondo.inputValue()) === '' && (await campoFondo.getAttribute('placeholder')) === '150.00'
      && /normalmente \$150\.00/.test(await abierto(page).locator('.dlg__nota').last().textContent()));
  await page.screenshot({ path: `${c.SALIDA}/caja-fondo.png` });
  await pulsarEnDialogo(page, 'Abrir turno');
  await abierto(page).locator('.mensaje-pos[role="alert"]:not([hidden])').waitFor();
  v.ok('sin escribir el fondo no abre el turno', (await abierto(page).locator('.mensaje-pos[role="alert"]').textContent()) === 'Escribe el monto.' && (await c.leerDoc('cajas/c1')).turnoActual === null);
  await abierto(page).locator('.rapidos button', { hasText: '$150.00' }).click();
  v.ok('el botón rápido solo escribe el monto (el turno se abre con «Abrir turno»)', (await campoFondo.inputValue()) === '150.00' && (await page.locator('dialog[open]').count()) === 1);
  await campoFondo.evaluate((campo) => campo.select());
  await abierto(page).locator('.teclado .tecla[data-tecla="2"]').click();
  v.ok('el teclado en pantalla reemplaza lo seleccionado, como el teclado físico (antes quedaba 150.002)', (await campoFondo.inputValue()) === '2', await campoFondo.inputValue());
  await campoFondo.fill('15000');
  await pulsarEnDialogo(page, 'Abrir turno');
  await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 2);
  v.ok('«15000» sin punto pide confirmar: aquí son dólares ($15,000.00), no centavos como en la línea de venta',
    /El fondo inicial sería de \$15,000\.00\./.test(await abierto(page).textContent()) && /Si querías \$150\.00, corrige el monto\./.test(await abierto(page).textContent()));
  await pulsarEnDialogo(page, 'Corregir');
  await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 1);
  v.ok('al corregir vuelve al fondo, sin abrir el turno', (await c.leerDoc('cajas/c1')).turnoActual === null);
  await campoFondo.fill('150');
  await pulsarEnDialogo(page, 'Abrir turno');
  await page.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
  const cajaAbierta = await c.leerDoc('cajas/c1');
  const turnoId = cajaAbierta.turnoActual;
  const turno = turnoId ? await c.leerDoc(`turnos/${turnoId}`) : null;
  v.ok('el turno queda abierto en la caja con su cajera y fondo', turno?.estado === 'abierto' && turno.cajero === c.EMPLEADA.codigo && turno.fondoInicialCentavos === 15000 && cajaAbierta.turnoCajero === c.EMPLEADA.codigo);
  v.ok('se imprimió el comprobante de apertura', /APERTURA DE TURNO[\s\S]*FONDO INICIAL[\s\S]*\$150\.00/.test(await ultimaImpresion()));
  v.ok('la barra muestra la caja y quién atiende', /Caja 1/.test(await page.textContent('#barra-caja')) && /María/.test(await page.textContent('#barra-cajera')));

  // ---- 2b) pantalla del cliente: la caja la abre en otra ventana (Más funciones)
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Pantalla del cliente' }).click();
  await page.waitForFunction(() => document.getElementById('estado-tableta')?.dataset.activa === 'false', null, { timeout: 10000 });
  v.ok('«Pantalla del cliente» ofrece abrirla en esta computadora y dice que no hay tableta emparejada',
    /ninguna/.test(await page.textContent('#estado-tableta')) && /cliente\.html/.test(await abierto(page).textContent('.dlg__nota')));
  const [cliente] = await Promise.all([
    ctx.waitForEvent('page'),
    pulsarEnDialogo(page, 'Abrir en esta computadora'),
  ]);
  cliente.on('console', (m) => { if (m.type() === 'error') errores.push(`[cliente] ${m.text()}`); });
  cliente.on('pageerror', (e) => errores.push(`[cliente] ${e.message}`));
  await cliente.waitForLoadState('domcontentloaded');
  await cliente.setViewportSize({ width: 1024, height: 600 });
  await page.bringToFront();
  await cliente.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === '¡Bienvenido!', null, { timeout: 15000 });
  v.ok('«Pantalla del cliente» abre la ventana del cliente: bienvenida con la tienda, la caja y quién atiende',
    /\/caja\/cliente\.html$/.test(cliente.url()) && /El Águila Market/.test(await cliente.textContent('#aviso-texto')) && (await cliente.textContent('#caja')) === 'Caja 1'
    && (await cliente.textContent('#atiende')) === 'Le atiende María', `${cliente.url()} · ${await cliente.textContent('#atiende')}`);
  await cliente.screenshot({ path: `${c.SALIDA}/cliente-bienvenida.png` });

  // ---- 2c) pantalla del cliente en una tableta: otro aparato (otro contexto del navegador), la empareja un administrador
  const ctxTableta = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true });
  const tableta = await ctxTableta.newPage();
  tableta.on('console', (m) => { if (m.type() === 'error') errores.push(`[tableta] ${m.text().slice(0, 200)}`); });
  tableta.on('pageerror', (e) => errores.push(`[tableta] ${e.message}`));
  tableta.on('dialog', (d) => d.accept());
  await tableta.goto(`${c.BASE}/caja/cliente.html`);
  await tableta.waitForSelector('#btn-tableta:not([hidden])');
  v.ok('una tableta sin emparejar ofrece «Usar en una tableta»', /tableta/.test(await tableta.textContent('#aviso-texto')));
  await tableta.click('#btn-tableta');
  v.ok('al emparejar la tableta se deja el menú de mantener pulsado (para pegar el código)',
    await tableta.evaluate(() => document.getElementById('t-secreto').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))));
  await tableta.fill('#t-identificador', c.EMPLEADA.correo);
  await tableta.fill('#t-secreto', c.EMPLEADA.nip);
  await tableta.click('#t-entrar');
  await tableta.waitForFunction(() => /Solo un administrador/.test(document.getElementById('t-mensaje').textContent), null, { timeout: 15000 });
  v.ok('una empleada no puede emparejar la tableta', await tableta.isVisible('#form-tableta'));
  await tableta.fill('#t-identificador', JEFA.correo);
  await tableta.fill('#t-secreto', JEFA.nip);
  await tableta.click('#t-entrar');
  await tableta.waitForSelector('#t-cajas:not([hidden]) li', { timeout: 15000 });
  v.ok('el administrador entra con su correo y NIP y elige entre las cajas activas', (await tableta.$$('#t-lista li')).length === 2 && /Sin tableta/.test(await tableta.textContent('#t-lista')));
  await tableta.screenshot({ path: `${c.SALIDA}/tableta-emparejar.png` });
  await tableta.click('#t-lista li:has-text("Caja 1") button:has-text("Mostrar esta caja")');
  await tableta.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === '¡Bienvenido!' && !document.getElementById('vista-aviso').hidden, null, { timeout: 15000 });
  const emparejada = await tableta.evaluate(() => JSON.parse(localStorage.getItem('aguila.cliente.tableta')));
  const pantallas = [...(await c.leerColeccion('pantallas')).keys()];
  const almacenTableta = await tableta.evaluate(() => JSON.stringify({ ...localStorage }));
  v.ok('emparejada con Caja 1: guarda solo el id de su pantalla (nunca la clave de caja) y existe pantallas/{id}',
    emparejada?.caja === 'c1' && emparejada.cajaNombre === 'Caja 1' && /^[0-9a-f]{64}$/.test(emparejada.pantalla) && pantallas.length === 1 && pantallas[0] === emparejada.pantalla
    && !almacenTableta.includes(c.CLAVE_CAJA), JSON.stringify({ emparejada, pantallas }));
  v.ok('y no deja ninguna sesión abierta en la tableta (lee sin sesión)', await tableta.evaluate(async () => (await import('/js/firebase.js')).auth.currentUser === null));
  await page.bringToFront();
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Pantalla del cliente' }).click();
  await page.waitForFunction(() => document.getElementById('estado-tableta')?.dataset.activa === 'true', null, { timeout: 10000 });
  v.ok('en la caja, «Pantalla del cliente» ya dice que tiene tableta', /emparejada con Caja 1/.test(await page.textContent('#estado-tableta')));
  await pulsarEnDialogo(page, 'Volver');
  await esperarSinDialogo(page);

  // ---- 3) vender
  await page.waitForTimeout(400);
  await escribirEnCaja(page, '633148100013');
  await page.waitForSelector('#ticket-lineas .linea');
  await escribirEnCaja(page, '633148100013');
  await page.waitForFunction(() => /2 ×/.test(document.querySelector('#ticket-lineas .linea')?.textContent ?? ''));
  v.ok('escanear dos veces el mismo producto suma la cantidad en una línea', (await page.$$('#ticket-lineas .linea')).length === 1);
  await escribirEnCaja(page, '3*', false);
  v.ok('3* activa el multiplicador', (await page.textContent('#entrada-multiplicador')).includes('3'));
  await escribirEnCaja(page, '049000006346');
  await page.waitForFunction(() => document.querySelectorAll('#ticket-lineas .linea').length === 2);
  v.ok('el multiplicador agrega 3 piezas', /3 × \$1\.99/.test(await page.textContent('#ticket-lineas')));
  await escribirEnCaja(page, 'masec', false);
  await page.waitForSelector('#sugerencias:not([hidden]) .sugerencia');
  v.ok('escribir un nombre muestra sugerencias', /HARINA DE MAIZ/.test(await page.textContent('#sugerencias')));
  await page.screenshot({ path: `${c.SALIDA}/caja-sugerencias.png` });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#ticket-lineas .linea').length === 3);
  await escribirEnCaja(page, '4225');
  await page.waitForSelector('dialog[open]');
  v.ok('un PLU por peso, sin báscula en esta computadora, pide las libras', /AGUACATE/.test(await abierto(page).textContent('h2')) && /Peso en libras/.test(await abierto(page).textContent('label')));
  await abierto(page).locator('input').fill('1.250');
  v.ok('la vista previa calcula el importe del peso', /1\.250 lb × \$5\.49\/lb = \$6\.86/.test(await abierto(page).textContent('.dlg__cuerpo')));
  await pulsarEnDialogo(page, 'Agregar');
  await esperarSinDialogo(page);
  await escribirEnCaja(page, '1250', false);
  v.ok('un monto escrito muestra el precio de venta libre', /\$12\.50/.test(await page.textContent('#entrada-monto')));
  await page.click('#deptos button:has-text("Carnicería")');
  await page.waitForFunction(() => document.querySelectorAll('#ticket-lineas .linea').length === 5);
  // 2×4.99 + 3×1.99 (gravados) = 15.95 → HST 2.07; 5.49 + 6.86 + 12.50 tasa cero = 24.85 → total 42.87
  v.ok('totales con HST solo sobre lo gravado', (await page.textContent('#tot-subtotal')) === '$40.80' && (await page.textContent('#tot-impuesto')) === '$2.07' && (await totalTicket(page)) === '$42.87');
  v.ok('el total en efectivo se redondea a 5 ¢', (await page.textContent('#tot-efectivo')) === '$42.85');
  await page.screenshot({ path: `${c.SALIDA}/caja-venta.png` });
  await cliente.waitForFunction(() => document.querySelectorAll('#lineas .linea-cliente').length === 5, null, { timeout: 10000 });
  const lineasCliente = await cliente.$$eval('#lineas .linea-cliente', (lis) => lis.map((li) => `${li.querySelector('.linea-cliente__nombre').textContent}|${li.querySelector('.linea-cliente__detalle').textContent}|${li.querySelector('.linea-cliente__importe').textContent}`));
  v.ok('el cliente ve cada artículo conforme se escanea: nombre, cantidad × precio e importe',
    lineasCliente[0] === 'TAJIN CLASICO 142g|2 × $4.99|$9.98' && lineasCliente[1] === 'COCA-COLA COCA COLA 355mL|3 × $1.99|$5.97' && lineasCliente[3] === 'AGUACATE HASS|1.250 lb × $5.49/lb|$6.86', lineasCliente.join(' · '));
  v.ok('el último artículo sale en grande, y el total (con su total en efectivo) es el de la caja',
    /Carnicería/.test(await cliente.textContent('#destacado-nombre')) && (await cliente.textContent('#destacado-importe')) === '$12.50'
    && (await cliente.textContent('#t-total')) === '$42.87' && (await cliente.textContent('#t-impuesto')) === '$2.07' && (await cliente.textContent('#t-efectivo')) === 'En efectivo: $42.85'
    && (await cliente.textContent('#t-articulos')) === '8');
  await cliente.screenshot({ path: `${c.SALIDA}/cliente-venta.png` });
  await tableta.waitForFunction(() => document.querySelectorAll('#lineas .linea-cliente').length === 5 && document.getElementById('t-total').textContent === '$42.87', null, { timeout: 15000 });
  v.ok('la tableta muestra lo mismo por internet: el último artículo, cada precio y el total',
    /Carnicería/.test(await tableta.textContent('#destacado-nombre')) && (await tableta.textContent('#t-efectivo')) === 'En efectivo: $42.85' && (await tableta.textContent('#atiende')) === 'Le atiende María');
  await tableta.screenshot({ path: `${c.SALIDA}/tableta-venta.png` });
  await cliente.setViewportSize({ width: 600, height: 1024 });
  await cliente.waitForTimeout(150);
  v.ok('en una pantalla vertical cabe todo sin desplazar la página', await cliente.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth));
  await cliente.screenshot({ path: `${c.SALIDA}/cliente-venta-vertical.png` });
  await cliente.setViewportSize({ width: 800, height: 480 });
  await cliente.waitForTimeout(150);
  v.ok('en una pantalla chica de 7" (800 × 480) también', await cliente.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth && document.getElementById('t-total').getBoundingClientRect().bottom <= innerHeight));
  await cliente.screenshot({ path: `${c.SALIDA}/cliente-venta-7.png` });
  await cliente.setViewportSize({ width: 1024, height: 600 });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(200);
  v.ok('en la pantalla de 1024 × 768 todo cabe sin desplazar la página', await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: `${c.SALIDA}/caja-venta-1024.png` });
  await page.setViewportSize({ width: 1280, height: 800 });

  // anular una línea
  await page.click('#ticket-lineas .linea:has-text("Carnicería")');
  v.ok('tocar una línea muestra sus acciones', await page.isVisible('#acciones-linea'));
  await page.click('#acciones-linea [data-accion="anular-linea"]');
  await page.waitForFunction(() => document.querySelectorAll('#ticket-lineas .linea').length === 4);
  v.ok('anular la línea la quita del total', (await totalTicket(page)) === '$30.37');
  await cliente.waitForFunction(() => document.getElementById('t-total').textContent === '$30.37', null, { timeout: 10000 });
  v.ok('y en la pantalla del cliente desaparece al momento', (await cliente.$$('#lineas .linea-cliente')).length === 4 && !/Carnicería/.test(await cliente.textContent('#lineas')));

  // cobrar en efectivo con $50. La forma de pago no viene elegida: antes venía «Efectivo» y un
  // Enter registraba como efectivo los cobros hechos con tarjeta (el corte salía con faltante).
  await page.keyboard.press('F10');
  await page.waitForSelector('dialog[open] .pago');
  v.ok('el cobro abre sin forma de pago elegida, la pide y no ofrece billetes',
    (await abierto(page).locator('.metodos [aria-pressed="true"]').count()) === 0 && (await abierto(page).locator('.metodos').getAttribute('data-elegir')) === 'true'
      && await abierto(page).locator('.rapidos').isHidden()
      && (await abierto(page).locator('.dlg__nota').textContent()) === 'Elige cómo paga el cliente: Efectivo (E), Débito (D), Crédito (C) u Otro (O).',
    await abierto(page).locator('.dlg__nota').textContent());
  await cliente.waitForSelector('#cobro:not([hidden])', { timeout: 10000 });
  v.ok('mientras no se elige, el cliente ve lo que falta y ninguna forma de pago', (await cliente.textContent('#c-falta')) === '$30.37' && (await cliente.textContent('#c-indicacion')) === '',
    `${await cliente.textContent('#c-falta')} · «${await cliente.textContent('#c-indicacion')}»`);
  await page.keyboard.press('Enter');
  await abierto(page).locator('.mensaje-pos[role="alert"]:not([hidden])').waitFor();
  v.ok('Enter sin forma de pago no registra nada: la pide y marca los botones',
    (await abierto(page).locator('.mensaje-pos[role="alert"]').textContent()) === 'Elige primero la forma de pago: Efectivo (E), Débito (D), Crédito (C) u Otro (O).'
      && (await abierto(page).locator('.metodos').getAttribute('data-falta')) === 'true' && (await abierto(page).locator('.pago__lista li').count()) === 0);
  await abierto(page).locator('.metodos [data-metodo="debito"]').click();
  await page.keyboard.type('99');
  await page.keyboard.press('Enter');
  await abierto(page).locator('.mensaje-pos[role="alert"]:not([hidden])').waitFor();
  v.ok('con tarjeta no se registra más de lo que falta (antes se recortaba sin avisar)',
    (await abierto(page).locator('.mensaje-pos[role="alert"]').textContent()) === 'Con débito no se puede cobrar $99.00: solo faltan $30.37. Revisa el monto.'
      && (await abierto(page).locator('.pago__lista li').count()) === 0, await abierto(page).locator('.mensaje-pos[role="alert"]').textContent());
  await page.keyboard.press('e');
  v.ok('cambiar de forma de pago borra el monto escrito para la otra', (await abierto(page).locator('#pago-monto').inputValue()) === '');
  v.ok('con «E» (efectivo) se quita la marca y el cobro muestra lo que falta redondeado',
    (await abierto(page).locator('.pago__cifra--falta strong').textContent()) === '$30.35' && (await abierto(page).locator('.metodos').getAttribute('data-falta')) === null
      && (await abierto(page).locator('.metodos [data-metodo="efectivo"]').getAttribute('aria-pressed')) === 'true' && await abierto(page).locator('.mensaje-pos[role="alert"]').isHidden());
  await cliente.waitForFunction(() => document.getElementById('c-falta').textContent === '$30.35', null, { timeout: 10000 });
  v.ok('durante el cobro, el cliente ve lo pagado, lo que falta y la forma de pago', (await cliente.textContent('#c-falta')) === '$30.35' && (await cliente.textContent('#c-pagado')) === '$0.00'
    && (await cliente.textContent('#c-indicacion')) === 'Forma de pago: Efectivo');
  await cliente.screenshot({ path: `${c.SALIDA}/cliente-cobro.png` });
  await page.screenshot({ path: `${c.SALIDA}/caja-cobro.png` });
  await abierto(page).locator('.rapidos button', { hasText: '$50.00' }).click();
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])');
  v.ok('muestra el cambio en grande', (await page.textContent('#cobrado-cambio')) === '$19.65');
  await cliente.waitForSelector('#vista-gracias:not([hidden])', { timeout: 10000 });
  v.ok('al cobrar, el cliente ve el gracias, lo que pagó y su cambio',
    (await cliente.textContent('#g-cambio')) === '$19.65' && (await cliente.textContent('#g-total')) === '$30.35' && (await cliente.textContent('#g-pagos')) === 'Efectivo $50.00'
    && /Gracias por su compra/.test(await cliente.textContent('#g-mensaje')));
  await cliente.screenshot({ path: `${c.SALIDA}/cliente-gracias.png` });
  await tableta.waitForSelector('#vista-gracias:not([hidden])', { timeout: 15000 });
  v.ok('y en la tableta, el gracias y su cambio', (await tableta.textContent('#g-cambio')) === '$19.65' && (await tableta.textContent('#g-total')) === '$30.35');
  v.ok('se imprimió el recibo con encabezado de la tienda, HST y código de barras', await (async () => {
    const r = await esperarImpresion(/TOTAL[\s\S]*\$30\.37/);
    return /EL ÁGUILA MARKET[\s\S]*42 Erie St S[\s\S]*519-322-4222[\s\S]*HST # 81234 5678 RT0001[\s\S]*TOTAL[\s\S]*\$30\.37[\s\S]*CAMBIO[\s\S]*\$19\.65/i.test(r);
  })(), (await ultimaImpresion()).slice(0, 160));
  await page.screenshot({ path: `${c.SALIDA}/caja-cambio.png` });
  await page.waitForTimeout(1500);
  const ventas1 = [...(await c.leerColeccion('ventas')).values()];
  const venta1 = ventas1[0];
  v.ok('la venta queda en Firestore con folio, totales y pago', ventas1.length === 1 && /^\d{6}-01-0001$/.test(venta1.folio) && venta1.totalCentavos === 3037 && venta1.porMetodo.efectivo === 3035 && venta1.redondeoCentavos === -2 && venta1.cambioCentavos === 1965 && venta1.lineasAnuladas === 1, JSON.stringify(venta1 ?? {}).slice(0, 200));
  const lineaAguacate = venta1?.lineas?.find((l) => l.productoId === 'p-aguacate');
  const reciboVenta1 = await ultimaImpresion();
  v.ok('el peso tecleado se guarda en libras y marcado como manual; el recibo dice «PESO MANUAL»',
    lineaAguacate?.pesoMilesimasLb === 1250 && lineaAguacate.pesoManual === true && lineaAguacate.pesoGramos === null && lineaAguacate.importeCentavos === 686
    && /1\.250 lb × 5\.49\/lb[\s\S]*PESO MANUAL/.test(reciboVenta1), JSON.stringify(lineaAguacate ?? null));

  // ---- 4) descuento con autorización: aquí la da una administradora (la de otra cajera, en cruzada.cjs)
  await escribirEnCaja(page, '633148100013');
  await page.waitForSelector('#ticket-cobrado', { state: 'hidden' });
  await page.click('#ticket-lineas .linea');
  await page.click('#acciones-linea [data-accion="descuento-linea"]');
  await page.waitForSelector('dialog[open] .opciones');
  await abierto(page).locator('.rapidos button', { hasText: '10 %' }).click();
  await page.waitForSelector('dialog[open] #aut-nip');
  v.ok('el descuento pide la autorización de otro colaborador o de un administrador, solo con su NIP',
    /Autorizar descuento/.test(await abierto(page).textContent('h2')) && (await abierto(page).locator('input').count()) === 1 && /Otro colaborador o un administrador/.test(await abierto(page).textContent('.dlg__nota')));
  await page.screenshot({ path: `${c.SALIDA}/caja-autorizacion.png` });
  await page.fill('#aut-nip', c.EMPLEADA.nip);
  await pulsarEnDialogo(page, 'Autorizar');
  await page.waitForFunction(() => /Ese NIP es de quien atiende esta caja/.test(document.querySelector('dialog[open] .mensaje-pos')?.textContent ?? ''), null, { timeout: 15000 });
  v.ok('la cajera no puede autorizar su propio descuento', true);
  await page.fill('#aut-nip', JEFA.nip);
  await pulsarEnDialogo(page, 'Autorizar');
  await esperarSinDialogo(page);
  v.ok('autorizado: la línea lleva el descuento y el ticket quién autorizó', /Desc\. 10 %/.test(await page.textContent('#ticket-lineas')) && /Rosa/.test(await page.textContent('#ticket-autorizado')));
  // 4.99 − 0.50 = 4.49 → HST 0.58 → 5.07
  v.ok('el total refleja el descuento', (await totalTicket(page)) === '$5.07');
  // Pago combinado: $2.00 con débito y el resto con crédito. Después de un pago parcial la
  // forma de pago se vuelve a elegir: Enter no manda lo que falta a la anterior.
  await page.keyboard.press('F10');
  await page.waitForSelector('dialog[open] .pago');
  await page.keyboard.press('d');
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  await abierto(page).locator('.pago__lista li').first().waitFor();
  v.ok('después de un pago parcial, la forma de pago se vuelve a elegir',
    (await abierto(page).locator('.metodos [aria-pressed="true"]').count()) === 0 && /^Débito/.test(await abierto(page).locator('.pago__lista li').first().textContent())
      && (await abierto(page).locator('.pago__cifra--falta strong').textContent()) === '$3.07' && /^Elige cómo paga el cliente/.test(await abierto(page).locator('.dlg__nota').textContent()));
  await page.keyboard.press('Enter');
  await abierto(page).locator('.mensaje-pos[role="alert"]:not([hidden])').waitFor();
  v.ok('y Enter sin elegirla no registra lo que falta', (await abierto(page).locator('.pago__lista li').count()) === 1);
  await page.keyboard.press('c');
  await page.keyboard.press('Enter');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])');
  await page.waitForTimeout(1500);
  const ventas2 = [...(await c.leerColeccion('ventas')).values()].filter((x) => x.numero === 2);
  v.ok('la venta con descuento se guarda con su autorización y el pago combinado (las reglas la aceptan)',
    ventas2.length === 1 && ventas2[0].autorizadoPor === JEFA.codigo && ventas2[0].porMetodo.debito === 200 && ventas2[0].porMetodo.credito === 307 && ventas2[0].descuentoLineasCentavos === 50,
    JSON.stringify(ventas2[0]?.porMetodo ?? {}));

  // ---- 5) ticket en espera
  await escribirEnCaja(page, '049000006346');
  await page.waitForSelector('#ticket-lineas .linea');
  await page.keyboard.press('F6');
  await page.waitForFunction(() => document.querySelectorAll('#ticket-lineas .linea').length === 0);
  v.ok('F6 pone el ticket en espera', /En espera \(1\)/.test(await page.textContent('#funciones')));
  await page.keyboard.press('F6');
  await page.waitForSelector('dialog[open] .opcion');
  await abierto(page).locator('.opcion').first().click();
  await page.waitForSelector('#ticket-lineas .linea');
  v.ok('y lo recupera', /COCA/.test(await page.textContent('#ticket-lineas')));
  await page.click('#btn-cancelar-ticket');
  await page.waitForSelector('dialog[open]');
  await pulsarEnDialogo(page, 'Cancelar ticket');
  await esperarSinDialogo(page);

  // ---- 6) devolución
  await page.keyboard.press('F8');
  await page.waitForSelector('dialog[open] #folio-original');
  await page.fill('#folio-original', venta1.folio.replace(/-/g, ''));
  await pulsarEnDialogo(page, 'Continuar');
  await page.waitForSelector('dialog[open] #aut-nip');
  await page.fill('#aut-nip', JEFA.nip);
  await pulsarEnDialogo(page, 'Autorizar');
  await esperarSinDialogo(page);
  v.ok('modo devolución visible', await page.isVisible('#ticket-modo') && /DEVOLUCIÓN/.test(await page.textContent('#ticket-modo')));
  await escribirEnCaja(page, '633148100013');
  await page.waitForSelector('#ticket-lineas .linea');
  v.ok('el artículo devuelto va en negativo', (await totalTicket(page)) === '-$5.64' && /Reembolsar/.test(await page.textContent('#btn-cobrar')));
  await page.screenshot({ path: `${c.SALIDA}/caja-devolucion.png` });
  await page.click('#btn-cobrar');
  await page.waitForSelector('dialog[open] .pago');
  v.ok('el reembolso también pide elegir cómo se devuelve', (await abierto(page).locator('.dlg__nota').textContent()) === 'Elige cómo se devuelve: Efectivo (E), Débito (D), Crédito (C) u Otro (O).');
  await page.keyboard.press('e');
  await pulsarEnDialogo(page, 'Registrar reembolso');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])');
  v.ok('el recibo de devolución lo dice', /DEVOLUCIÓN[\s\S]*TOTAL DEVUELTO/.test(await ultimaImpresion()));
  await page.waitForTimeout(1500);
  const devolucion = [...(await c.leerColeccion('ventas')).values()].find((x) => x.tipo === 'devolucion');
  v.ok('la devolución queda guardada con el ticket original y el reembolso en efectivo', devolucion?.totalCentavos === -564 && devolucion.porMetodo.efectivo === -565 && devolucion.ventaOriginal === venta1.folio);

  // ---- existencias: lo vendido sale de la tienda y la devolución lo regresa
  let tajin = null;
  for (let i = 0; i < 30 && !(tajin?.vendidoTienda === 2 && tajin.ultimoMovimiento?.tipo === 'devolucion'); i += 1) {
    tajin = await c.leerDoc('existencias/talbot__p-tajin');
    if (!(tajin?.vendidoTienda === 2 && tajin.ultimoMovimiento?.tipo === 'devolucion')) await page.waitForTimeout(300);
  }
  const aguacate = await c.leerDoc('existencias/talbot__p-aguacate');
  v.ok('cada venta saca de la tienda lo vendido y la devolución lo regresa (las reglas lo aceptan, a nombre de quien cobra)',
    tajin?.vendidoTienda === 2 && tajin.enTienda.total === 40 && tajin.ultimoMovimiento.por === c.EMPLEADA.codigo && aguacate?.vendidoTienda === 567,
    JSON.stringify({ tajin: tajin?.vendidoTienda, aguacate: aguacate?.vendidoTienda, ultimo: tajin?.ultimoMovimiento }));
  const maseca = await c.leerDoc('existencias/talbot__p-maseca');
  const coca = await c.leerDoc('existencias/talbot__p-coca');
  v.ok('lo vendido antes del último conteo no se descuenta dos veces, y lo que no tiene existencias no las crea (sin errores en la caja)',
    maseca !== null && !('vendidoTienda' in maseca) && coca === null, JSON.stringify({ maseca: maseca?.vendidoTienda, coca }));

  // ---- 7) retiro de efectivo y corte X
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await page.screenshot({ path: `${c.SALIDA}/caja-menu.png` });
  await abierto(page).locator('.menu-funciones button', { hasText: 'Retiro de efectivo' }).click();
  await page.waitForSelector('dialog[open] #movimiento-monto');
  await page.fill('#movimiento-monto', '2000');
  v.ok('el retiro muestra en grande lo que se va a registrar', (await page.textContent('#movimiento-previa')) === 'Se registra: $2,000.00', await page.textContent('#movimiento-previa'));
  await pulsarEnDialogo(page, 'Registrar e imprimir');
  await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 2);
  v.ok('«2000» sin punto pide confirmar: quizá eran $20.00',
    /Retiro de efectivo de \$2,000\.00\./.test(await abierto(page).textContent()) && /Si querías \$20\.00, corrige el monto\./.test(await abierto(page).textContent()));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 1);
  v.ok('un Enter de más no lo registra: Enter es «Corregir»', (await page.inputValue('#movimiento-monto')) === '2000'
    && ![...(await c.leerColeccion('movimientosCaja')).values()].some((m) => m.tipo === 'retiro'));
  await page.fill('#movimiento-monto', '20');
  await pulsarEnDialogo(page, 'Registrar e imprimir');
  await esperarSinDialogo(page);
  v.ok('el retiro imprime su comprobante', /RETIRO DE EFECTIVO[\s\S]*\$20\.00/.test(await esperarImpresion(/RETIRO DE EFECTIVO[\s\S]*\$20\.00/)));
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Corte parcial' }).click();
  await page.waitForSelector('dialog[open] .resumen-turno');
  const corteX = await ultimaImpresion();
  v.ok('el corte X sale sin el efectivo esperado (conteo a ciegas)', /CORTE PARCIAL \(X\)/.test(corteX) && !/EFECTIVO EN CAJA/.test(corteX));
  await pulsarEnDialogo(page, 'Volver a vender');
  await esperarSinDialogo(page);
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Reimprimir último ticket' }).click();
  await esperarSinDialogo(page);
  v.ok('la copia del ticket se imprime', /\*\*\* COPIA \*\*\*/.test(await ultimaImpresion()));
  let aperturas = [];
  for (let i = 0; i < 30 && aperturas.length < 2; i += 1) {
    aperturas = [...(await c.leerColeccion('movimientosCaja')).values()].filter((m) => m.tipo === 'apertura' && m.turno === turnoId);
    if (aperturas.length < 2) await page.waitForTimeout(300);
  }
  v.ok('la impresora abre el cajón con el corte X y con la copia: quedan registrados como aperturas, con el motivo',
    aperturas.length === 2 && aperturas.some((m) => m.motivo === 'Corte X') && aperturas.some((m) => /^Copia del ticket \d{6}-01-\d{4}$/.test(m.motivo ?? '')) && aperturas.every((m) => m.importeCentavos === 0),
    JSON.stringify(aperturas.map((m) => m.motivo)));

  // ---- 7b) abrir el cajón sin venta: primero, ¿sale o entra dinero?
  const abrirCajonDelMenu = async () => {
    await page.keyboard.press('F9');
    await page.waitForSelector('dialog[open] .menu-funciones');
    await abierto(page).locator('.menu-funciones button', { hasText: 'Abrir cajón' }).click();
    await page.waitForSelector('dialog[open] .opciones');
  };
  await abrirCajonDelMenu();
  const opcionesCajon = await abierto(page).locator('.opcion').evaluateAll((botones) => botones.map((b) => b.childNodes[0].textContent));
  v.ok('«Abrir cajón» pregunta primero si sale o entra dinero', /¿Sale o entra dinero del cajón\?/.test(await abierto(page).textContent())
    && JSON.stringify(opcionesCajon) === JSON.stringify(['Sale dinero para pagar algo', 'Sale dinero a la caja fuerte o al dueño', 'Entra dinero al cajón', 'No sale ni entra dinero']), JSON.stringify(opcionesCajon));
  await page.screenshot({ path: `${c.SALIDA}/caja-abrir-cajon.png` });
  await abierto(page).locator('.opcion', { hasText: 'Sale dinero para pagar algo' }).click();
  await page.waitForSelector('dialog[open] #movimiento-monto');
  v.ok('si sale dinero para pagar algo, se registra como pago desde caja, con su monto y su motivo (el corte lo descuenta)',
    (await abierto(page).locator('h2').textContent()) === 'Pago desde caja' && /Motivo \(obligatorio\)/.test(await abierto(page).textContent()));
  await page.keyboard.press('Escape');
  await esperarSinDialogo(page);
  await abrirCajonDelMenu();
  await abierto(page).locator('.opcion', { hasText: 'Sale dinero a la caja fuerte' }).click();
  await page.waitForSelector('dialog[open] #movimiento-monto');
  v.ok('a la caja fuerte o al dueño, como retiro', (await abierto(page).locator('h2').textContent()) === 'Retiro de efectivo');
  await page.keyboard.press('Escape');
  await esperarSinDialogo(page);
  await abrirCajonDelMenu();
  await abierto(page).locator('.opcion', { hasText: 'No sale ni entra dinero' }).click();
  await page.waitForSelector('dialog[open] input[placeholder="Ej. cambiar un billete de $50"]');
  const impresasAntes = (await impresiones()).length;
  await pulsarEnDialogo(page, 'Abrir cajón');
  await abierto(page).locator('.mensaje-pos[role="alert"]:not([hidden])').waitFor();
  v.ok('sin dinero de por medio, el motivo es obligatorio', (await abierto(page).locator('.mensaje-pos[role="alert"]').textContent()) === 'Escribe para qué abres el cajón.'
    && (await impresiones()).length === impresasAntes);
  await abierto(page).locator('input').fill('Cambiar un billete de $50');
  await pulsarEnDialogo(page, 'Abrir cajón');
  await esperarSinDialogo(page);
  const comprobanteCajon = await esperarImpresion(/APERTURA DE CAJÓN[\s\S]*Motivo: Cambiar un billete de \$50/);
  v.ok('con el motivo, imprime el comprobante (la impresora abre el cajón)', /APERTURA DE CAJÓN[\s\S]*Motivo: Cambiar un billete de \$50/.test(comprobanteCajon), comprobanteCajon.slice(0, 160));
  let conMotivo = null;
  for (let i = 0; i < 30 && !conMotivo; i += 1) {
    conMotivo = [...(await c.leerColeccion('movimientosCaja')).values()].find((m) => m.tipo === 'apertura' && m.motivo === 'Cambiar un billete de $50') ?? null;
    if (!conMotivo) await page.waitForTimeout(300);
  }
  const movimientosTurno = [...(await c.leerColeccion('movimientosCaja')).values()].filter((m) => m.turno === turnoId);
  v.ok('queda registrada la apertura con su motivo, sin monto; lo que se canceló no registró nada',
    conMotivo?.importeCentavos === 0 && conMotivo.turno === turnoId && movimientosTurno.filter((m) => m.tipo === 'pago').length === 0 && movimientosTurno.filter((m) => m.tipo === 'retiro').length === 1,
    JSON.stringify(movimientosTurno.map((m) => [m.tipo, m.importeCentavos, m.motivo])));

  // ---- 8) bloquear y desbloquear
  await page.click('#btn-bloquear');
  await page.waitForSelector('#dlg-bloqueo[open]');
  await page.screenshot({ path: `${c.SALIDA}/caja-bloqueo.png` });
  await page.fill('#bloqueo-nip', '111111');
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForFunction(() => /incorrecto/.test(document.querySelector('#dlg-bloqueo .mensaje-pos')?.textContent ?? ''), null, { timeout: 15000 });
  v.ok('un NIP equivocado no desbloquea', await page.isVisible('#dlg-bloqueo'));
  await page.fill('#bloqueo-nip', c.EMPLEADA.nip);
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  v.ok('el NIP correcto desbloquea', true);

  // ---- 9) recargar: el turno sigue, bloqueado
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 20000 });
  v.ok('al recargar, el turno sigue abierto y la caja bloqueada', await page.isVisible('#pantalla-venta'));
  await page.fill('#bloqueo-nip', c.EMPLEADA.nip);
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });

  // ---- 10) cerrar turno
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Cerrar turno' }).click();
  await page.waitForSelector('dialog[open]');
  await pulsarEnDialogo(page, 'Contar el efectivo');
  await page.waitForSelector('dialog[open] .conteo');
  v.ok('el conteo es a ciegas (no muestra lo esperado)', !/esperado/i.test(await abierto(page).textContent('.dlg__cuerpo')));
  // esperado: 150.00 + 30.35 − 5.65 − 20.00 = 154.70 → se cuenta 154.50 (faltan 0.20)
  await abierto(page).locator('input[data-denominacion="10000"]').fill('1');
  await abierto(page).locator('input[data-denominacion="2000"]').fill('2');
  await abierto(page).locator('input[data-denominacion="500"]').fill('2');
  await abierto(page).locator('input[data-denominacion="200"]').fill('2');
  await abierto(page).locator('input[data-denominacion="25"]').fill('2');
  v.ok('el conteo suma las denominaciones', /\$154\.50/.test(await abierto(page).textContent('.conteo__total')));
  await page.screenshot({ path: `${c.SALIDA}/caja-conteo.png` });
  await pulsarEnDialogo(page, 'Continuar');
  await page.waitForSelector('dialog[open] #confirmar-nip');
  await page.fill('#confirmar-nip', c.EMPLEADA.nip);
  await pulsarEnDialogo(page, 'Cerrar turno');
  await page.waitForSelector('dialog[open] .resumen-turno', { timeout: 20000 });
  const z = await ultimaImpresion();
  v.ok('el corte Z trae ventas, horas, formas de pago y la diferencia', /CIERRE DE TURNO \(Z\)[\s\S]*Horas en caja[\s\S]*Efectivo[\s\S]*= Esperado[\s\S]*154\.70[\s\S]*Contado[\s\S]*154\.50[\s\S]*faltante[\s\S]*-0\.20/.test(z), z.slice(0, 120));
  // Todas las denominaciones, de la mayor a la menor, también las que no había (en cero).
  // La zona de impresión no se ve en pantalla: su texto sale sin espacios, así que se leen las celdas.
  const tablaZ = await page.$$eval('#zona-impresion .recibo__conteo tr', (filas) => filas.map((tr) => [...tr.cells].map((celda) => celda.textContent).join('|')));
  v.ok('el corte Z dice cuántos billetes y monedas de cada uno se contaron, con su importe', JSON.stringify(tablaZ) === JSON.stringify([
    'Billete o moneda|Cant.|Importe', '$100|1|100.00', '$50|0|0.00', '$20|2|40.00', '$10|0|0.00', '$5|2|10.00', '$2|2|4.00', '$1|0|0.00', '25 ¢|2|0.50', '10 ¢|0|0.00', '5 ¢|0|0.00',
  ]), JSON.stringify(tablaZ));
  v.ok('y el total contado, después de la diferencia', /faltante[\s\S]*-0\.20[\s\S]*CONTEO POR BILLETES Y MONEDAS[\s\S]*Total contado\s*154\.50/.test(z), z.slice(z.indexOf('CONTEO POR'), z.indexOf('CONTEO POR') + 300));
  const contadas = await page.$$eval('#zona-impresion .recibo__conteo-contada td:first-child', (celdas) => celdas.map((td) => td.textContent));
  v.ok('en negrita, solo los billetes y monedas que sí se contaron', JSON.stringify(contadas) === JSON.stringify(['$100', '$20', '$5', '$2', '25 ¢']), JSON.stringify(contadas));
  await page.screenshot({ path: `${c.SALIDA}/caja-cierre.png` });
  await pulsarEnDialogo(page, 'Terminar');
  await page.waitForSelector('#pantalla-acceso:not([hidden])');
  await page.waitForTimeout(1200);
  const cerrado = await c.leerDoc(`turnos/${turnoId}`);
  const cajaLibre = await c.leerDoc('cajas/c1');
  v.ok('el turno queda cerrado con su resumen y la caja libre', cerrado?.estado === 'cerrado' && cerrado.efectivoContadoCentavos === 15450 && cerrado.diferenciaCentavos === -20
    && cerrado.resumen?.ventas === 2 && cerrado.resumen?.devoluciones === 1 && cerrado.resumen?.cancelaciones === 1 && cajaLibre.turnoActual === null, JSON.stringify({ e: cerrado?.estado, d: cerrado?.diferenciaCentavos, r: cerrado?.resumen?.ventas }));
  const conteoGuardado = Object.entries(cerrado?.conteo ?? {}).sort(([a], [b]) => Number(b) - Number(a));
  v.ok('el conteo por billetes y monedas queda guardado en el turno', JSON.stringify(conteoGuardado) === JSON.stringify([['10000', 1], ['2000', 2], ['500', 2], ['200', 2], ['25', 2]]), JSON.stringify(cerrado?.conteo));
  v.ok('vuelve a la pantalla de acceso, sin sesión', /Turno cerrado/.test(await page.textContent('#acceso-mensaje')));
  await tableta.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === 'Caja cerrada' && !document.getElementById('vista-aviso').hidden, null, { timeout: 15000 });
  v.ok('al cerrar el turno, la tableta dice «Caja cerrada»', true);
  const escriturasTableta = (await c.leerDoc(`pantallas/${emparejada.pantalla}`));
  v.ok('la última escritura de la tableta es de la cajera (las reglas la aceptan)', escriturasTableta?.cajero === c.EMPLEADA.codigo && escriturasTableta.estado?.fase === 'cerrada');
  await tableta.click('#btn-configurar');
  await tableta.fill('#t-identificador', JEFA.correo);
  await tableta.fill('#t-secreto', JEFA.nip);
  await tableta.click('#t-entrar');
  await tableta.waitForSelector('#t-cajas:not([hidden]) li', { timeout: 15000 });
  v.ok('para cambiarla, el administrador ve qué caja ya tiene tableta', /Ya tiene una tableta/.test(await tableta.textContent('#t-lista li:has-text("Caja 1")')));
  await tableta.click('#t-lista li:has-text("Caja 1") button:has-text("Desconectar tableta")');
  await tableta.waitForFunction(() => /ya no tiene tableta/.test(document.getElementById('t-mensaje').textContent), null, { timeout: 15000 });
  await tableta.click('#t-volver');
  await tableta.waitForFunction(() => document.getElementById('aviso-titulo')?.textContent === 'Tableta sin caja', null, { timeout: 15000 });
  v.ok('desconectada por el administrador: se borra su pantalla y la tableta lo dice', (await c.leerColeccion('pantallas')).size === 0
    && await tableta.evaluate(async () => (await import('/js/firebase.js')).auth.currentUser === null));
  await tableta.screenshot({ path: `${c.SALIDA}/tableta-desconectada.png` });

  // ---- 9) movimientos en vivo: cada paso de la caja queda registrado para el back office
  const eventos = [...(await c.leerColeccion('eventos')).values()].sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
  const tipos = new Set(eventos.map((e) => e.tipo));
  const esperados = ['turno_abierto', 'venta_iniciada', 'articulo', 'articulo_anulado', 'descuento', 'autorizacion', 'pago', 'venta_completada',
    'espera', 'recuperada', 'venta_cancelada', 'devolucion_iniciada', 'devolucion_completada', 'efectivo', 'turno_cerrado'];
  v.ok('la caja registra sus movimientos en vivo (las reglas los aceptan): turno, artículos, anulación, descuento, autorización, pagos, espera, cancelación, devolución, efectivo y cierre',
    esperados.every((tipo) => tipos.has(tipo)), `faltan: ${esperados.filter((tipo) => !tipos.has(tipo)).join()} · hay: ${[...tipos].join()}`);
  const ticket1 = eventos.find((e) => e.folio === venta1.folio)?.ticket;
  const delTicket1 = eventos.filter((e) => ticket1 && e.ticket === ticket1).map((e) => e.tipo);
  v.ok('los movimientos de una venta comparten su ticket: de «Venta iniciada» a «Venta completada»',
    delTicket1[0] === 'venta_iniciada' && delTicket1.at(-1) === 'venta_completada' && delTicket1.includes('articulo_anulado') && delTicket1.includes('pago'), delTicket1.join());
  const completada1 = eventos.find((e) => e.tipo === 'venta_completada' && e.folio === venta1.folio);
  v.ok('la venta completada dice folio, total, artículos, forma de pago y cambio',
    new RegExp(`^Venta ${venta1.folio} completada — \\$30\\.37 \\(\\d+ artículos, efectivo\\), cambio \\$19\\.65$`).test(completada1?.texto ?? '') && completada1.importeCentavos === 3037, completada1?.texto);
  const pago1 = eventos.find((e) => e.tipo === 'pago' && e.folio === venta1.folio);
  v.ok('el pago dice cuánto entregó y el saldo', /^Efectivo \$50\.00 en \d{6}-01-0001 \(saldo \$0\.00\)$/.test(pago1?.texto ?? ''), pago1?.texto);
  v.ok('cada movimiento lleva quién, en qué caja y en qué turno', eventos.every((e) => e.cajero === c.EMPLEADA.codigo && e.caja === 'c1' && e.cajaNombre === 'Caja 1' && e.turno === turnoId), JSON.stringify(eventos.find((e) => e.cajero !== c.EMPLEADA.codigo || e.caja !== 'c1') ?? {}));
  v.ok('el cierre queda como «Turno cerrado» con lo contado', /contado \$154\.50/.test(eventos.find((e) => e.tipo === 'turno_cerrado')?.texto ?? ''), eventos.find((e) => e.tipo === 'turno_cerrado')?.texto);

  // ---- 11) otra computadora con el reloj 10 minutos adelantado: el servidor rechazaría sus ventas, así que no abre turno
  const reloj = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await reloj.page.clock.install({ time: Date.now() + 10 * 60 * 1000 });
  await reloj.page.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await reloj.page.waitForSelector('#pantalla-configurar:not([hidden])');
  await reloj.page.fill('#config-identificador', JEFA.correo);
  await reloj.page.fill('#config-secreto', JEFA.nip);
  await reloj.page.click('#config-entrar');
  await reloj.page.waitForSelector('#config-cajas:not([hidden]) button');
  await reloj.page.click('#config-cajas button:has-text("Caja 1")');
  await reloj.page.waitForSelector('#pantalla-acceso:not([hidden])');
  await reloj.page.fill('#acceso-nip', c.EMPLEADA.nip);
  await reloj.page.waitForFunction(() => /reloj/.test(document.getElementById('acceso-mensaje')?.textContent ?? ''), null, { timeout: 20000 });
  const avisoReloj = await reloj.page.textContent('#acceso-zona');
  v.ok('con el reloj 10 min adelantado no abre turno y dice cómo corregirlo',
    (await reloj.page.textContent('#acceso-mensaje')) === 'El reloj de esta computadora está mal puesto (lee el aviso bajo la hora). Corrígelo y vuelve a entrar.'
      && /^El reloj de esta computadora va 10 min adelantado: en Ontario son las \d\d:\d\d\. Con el reloj así el servidor rechaza las ventas/.test(avisoReloj)
      && (await reloj.page.getAttribute('#acceso-zona', 'data-tipo')) === 'reloj' && (await reloj.page.getAttribute('#barra-reloj', 'data-reloj')) === 'mal'
      && (await c.leerDoc('cajas/c1')).turnoActual === null && !(await reloj.page.isVisible('dialog[open]')), avisoReloj);
  await reloj.page.screenshot({ path: `${c.SALIDA}/caja-reloj-mal.png` });
  await reloj.ctx.close();

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.screenshot({ path: `${c.SALIDA}/caja-acceso-1024.png` });
  v.terminar([...errores, ...reloj.errores]);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
