/**
 * Báscula de la caja (Kilotech KRS-SWP por cable serial, ECR TYPE 5 = NCI),
 * con una báscula falsa en el navegador (Web Serial simulado):
 *  - sin báscula en la computadora, el peso se teclea;
 *  - Más → Báscula → «Conectar báscula»: un puerto que no contesta no se guarda;
 *  - buscar un producto por peso → «Esperando peso» → ponerlo en la báscula →
 *    en cuanto se estabiliza se agrega solo, en libras;
 *  - el siguiente solo cuando se retira el anterior (o con «Usar este peso»);
 *  - en kilos no toma el peso (avisa) y deja escribirlo;
 *  - «Pesar» sin producto: peso → departamento → precio por libra;
 *  - volver a pesar una línea; un producto de antes (por kilo) se cobra por libra;
 *  - se desconecta el cable y vuelve sola; al recargar se conecta sola; «Olvidar báscula».
 */
const c = require('./comun.cjs');

const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const CLAVE_BASCULA = 'aguila.caja.bascula';

/**
 * Báscula falsa: un puerto serial que, abierto a 9600 7E1 (NCI), contesta a «W» CR
 * con lo que marque window.__bascula ({ peso, unidad, estado: b1 b2 }), como la
 * Kilotech en ECR TYPE 5. A 8N1 (CAS) no contesta. Corre en la página (addInitScript).
 */
function basculaFalsa() {
  const b = { peso: '0.000', unidad: 'LB', estado: '20', responde: true, cancelar: false, desconectada: false, olvidada: false, aperturas: [], preguntas: 0 };
  window.__bascula = b;
  const PERMISO = '__bascula_permitido';
  const permitido = () => {
    try {
      return localStorage.getItem(PERMISO) === '1';
    } catch {
      return false;
    }
  };
  const serial = new EventTarget();
  const nuevoPuerto = () => {
    let controlador = null;
    let opciones = null;
    const puerto = {
      readable: null,
      writable: null,
      getInfo: () => ({ usbVendorId: 0x067b, usbProductId: 0x2303 }), // adaptador USB-serial
      async open(o) {
        if (puerto.readable) throw new DOMException('The port is already open.', 'InvalidStateError');
        if (b.desconectada) throw new DOMException('Failed to open serial port.', 'NetworkError');
        opciones = { ...o };
        b.aperturas.push(`${o.baudRate} ${o.dataBits}${o.parity[0].toUpperCase()}${o.stopBits}`);
        puerto.readable = new ReadableStream({ start(c) { controlador = c; } });
        puerto.writable = new WritableStream({
          write(trozo) {
            if (!String.fromCharCode(...trozo).includes('W\r')) return; // CAS (ENQ, DC1): esta báscula no lo habla
            b.preguntas += 1;
            if (!b.responde || opciones.dataBits !== 7 || opciones.parity !== 'even') return;
            const respuesta = new TextEncoder().encode(`\n${b.peso.padStart(7)} ${b.unidad}\r\n${b.estado}\r\x03`);
            setTimeout(() => {
              try {
                controlador?.enqueue(respuesta);
              } catch {
                // ya cerrado
              }
            }, 15);
          },
        });
      },
      async close() {
        puerto.readable = null;
        puerto.writable = null;
        controlador = null;
      },
      async forget() {
        b.olvidada = true;
        try {
          localStorage.removeItem(PERMISO);
        } catch {
          // sin almacenamiento
        }
      },
      perder() {
        try {
          controlador?.error(new DOMException('The device has been lost.', 'NetworkError'));
        } catch {
          // ya cerrado
        }
        puerto.readable = null;
        puerto.writable = null;
        controlador = null;
      },
    };
    return puerto;
  };
  let puerto = nuevoPuerto();
  serial.requestPort = async () => {
    if (b.cancelar) throw new DOMException('No port selected by the user.', 'NotFoundError');
    try {
      localStorage.setItem(PERMISO, '1');
    } catch {
      // sin almacenamiento
    }
    return puerto;
  };
  serial.getPorts = async () => (permitido() && !b.desconectada ? [puerto] : []);
  const avisar = (tipo, p) => {
    const evento = new Event(tipo);
    Object.defineProperty(evento, 'port', { value: p });
    serial.dispatchEvent(evento);
  };
  window.__desconectarBascula = () => {
    b.desconectada = true;
    puerto.perder();
    avisar('disconnect', puerto);
  };
  // Al volver a conectar el adaptador, Chrome da otro objeto de puerto (mismo USB).
  window.__conectarBascula = () => {
    b.desconectada = false;
    puerto = nuevoPuerto();
    avisar('connect', puerto);
  };
  Object.defineProperty(navigator, 'serial', { configurable: true, value: serial });
}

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
/** Lo que marca la báscula falsa. */
const poner = (page, cambios) => page.evaluate((x) => { Object.assign(window.__bascula, x); }, cambios);
/** Espera a que la caja pregunte `n` veces más (las respuestas ya traen lo que marca ahora). */
async function esperarLecturas(page, n = 3) {
  const desde = await page.evaluate(() => window.__bascula.preguntas);
  await page.waitForFunction((m) => window.__bascula.preguntas >= m, desde + n, { timeout: 10000 });
}
async function esperarAviso(page, patron) {
  await page.waitForFunction((p) => new RegExp(p).test(document.getElementById('pesaje-aviso')?.textContent ?? ''), patron.source, { timeout: 10000 });
}
const lineas = (page) => page.$$eval('#ticket-lineas .linea', (lis) => lis.map((li) => li.innerText.replace(/\s+/g, ' ').trim()));
async function esperarLineas(page, n) {
  await page.waitForFunction((k) => document.querySelectorAll('#ticket-lineas .linea').length === k, n, { timeout: 15000 });
}
const chip = (page) => page.evaluate(() => {
  const b = document.getElementById('barra-bascula');
  return { visible: !b.hidden, texto: document.getElementById('barra-bascula-texto').textContent, estado: b.dataset.estado };
});
async function esperarChip(page, patron) {
  await page.waitForFunction((p) => {
    const b = document.getElementById('barra-bascula');
    return !b.hidden && new RegExp(p).test(document.getElementById('barra-bascula-texto').textContent);
  }, patron.source, { timeout: 10000 });
}
/** A 1024 × 768 (la pantalla más chica de la caja): la barra, las teclas y Cobrar caben sin cortarse. */
async function cabeEn1024(page, captura) {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(150);
  const cabe = await page.evaluate(() => ['btn-bloquear', 'barra-bascula', 'barra-reloj', 'deptos', 'btn-cobrar'].every((id) => {
    const r = document.getElementById(id).getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.right <= innerWidth;
  }) && document.documentElement.scrollWidth <= innerWidth);
  await page.screenshot({ path: `${c.SALIDA}/${captura}` });
  await page.setViewportSize({ width: 1280, height: 800 });
  return cabe;
}
const titulo = (page) => abierto(page).textContent('h2');
const cuerpo = (page) => abierto(page).textContent('.dlg__cuerpo');
const botonUsar = (page) => abierto(page).locator('.dlg__pie button', { hasText: 'Usar este peso' });
const ESPERANDO = 'dialog[open].dlg--pesaje';

(async () => {
  const v = c.verificador('bascula');
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo();
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarCatalogoDemo();
  const porPeso = (extra) => ({ unidadVenta: 'peso', precioCentavos: 100, claseFiscal: 'tasaCero', tiendas: ['talbot'], tokensBusqueda: c.tokens(extra.nombre), ...extra });
  await c.sembrarProducto('p-platano', porPeso({ plu: '4011', nombre: 'PLATANO', precioPorLbCentavos: 69 }));
  await c.sembrarProducto('p-manzana', porPeso({ plu: '4131', nombre: 'MANZANA GALA', precioPorLbCentavos: 129 }));
  // De antes: precio por kilo ($5.49/kg = $2.49/lb).
  await c.sembrarProducto('p-aguacate', porPeso({ plu: '4225', nombre: 'AGUACATE HASS', precioPorKgCentavos: 549 }));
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
  await ctx.addInitScript(basculaFalsa);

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

  // ---- 1) sin báscula en esta computadora: el peso se teclea
  v.ok('sin báscula elegida: nada en la barra y no hay tecla «Pesar»', !(await chip(page)).visible && (await page.$('#btn-pesar')) === null && await page.isVisible('#deptos .depto'));
  await page.waitForTimeout(800);
  await escribirEnCaja(page, '4011');
  await page.waitForSelector('dialog[open] input');
  v.ok('un producto por peso pide las libras a mano', /PLATANO/.test(await titulo(page)) && /Peso en libras/.test(await abierto(page).textContent('label')));
  await page.keyboard.press('Escape');
  await esperarSinDialogo(page);

  // ---- 2) Más → Báscula → Conectar báscula
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Báscula' }).click();
  await page.waitForSelector('dialog[open] #bascula-situacion');
  v.ok('«Báscula» dice que esta computadora no tiene y ofrece conectarla',
    /No hay báscula conectada/.test(await page.textContent('#bascula-situacion')) && /todavía no tiene báscula/.test(await page.textContent('#bascula-conexion'))
    && await abierto(page).locator('.dlg__pie button', { hasText: 'Conectar báscula' }).isVisible()
    && !(await abierto(page).locator('.dlg__pie button', { hasText: 'Olvidar báscula' }).isVisible()));
  const instrucciones = await abierto(page).locator('.instrucciones-bascula').textContent();
  v.ok('las instrucciones son las de la KRS-SWP (libras y TYPE 5 los pone el técnico en calibración; nada de ZERO/TARE)',
    /libras \(lb\) y en el protocolo TYPE 5/.test(instrucciones) && /modo de calibración/.test(instrucciones) && /lista sale vacía/.test(instrucciones) && !/TARE|U SEt/.test(instrucciones), instrucciones);
  // Cerrar la lista de puertos sin elegir (o lista vacía): lo dice, no se queda callado.
  await poner(page, { cancelar: true });
  await pulsarEnDialogo(page, 'Conectar báscula');
  await page.waitForFunction(() => /No se eligió ningún puerto/.test(document.querySelector('dialog[open] .mensaje-pos[role="alert"]')?.textContent ?? ''), null, { timeout: 15000 });
  v.ok('sin elegir puerto avisa qué revisar, sin abrir ni guardar nada',
    (await abierto(page).locator('.mensaje-pos[role="alert"]').getAttribute('data-tipo')) === 'aviso'
    && /lista salió vacía/.test(await abierto(page).locator('.mensaje-pos[role="alert"]').textContent())
    && (await page.evaluate(() => window.__bascula.aperturas.length)) === 0
    && (await page.evaluate((k) => localStorage.getItem(k), CLAVE_BASCULA)) === null
    && await abierto(page).locator('.dlg__pie button', { hasText: 'Conectar báscula' }).isEnabled());
  await poner(page, { cancelar: false, responde: false });
  await pulsarEnDialogo(page, 'Conectar báscula');
  await page.waitForFunction(() => /no contestó como báscula/.test(document.querySelector('dialog[open] .mensaje-pos[role="alert"]')?.textContent ?? ''), null, { timeout: 15000 });
  const aperturasMudas = await page.evaluate(() => window.__bascula.aperturas.join());
  v.ok('un puerto que no contesta (probó NCI a 7E1 y CAS a 8N1) no se guarda',
    aperturasMudas === '9600 7E1,9600 8N1' && (await page.evaluate((k) => localStorage.getItem(k), CLAVE_BASCULA)) === null, aperturasMudas);
  await poner(page, { responde: true });
  await pulsarEnDialogo(page, 'Conectar báscula');
  await page.waitForFunction(() => /Conectada: NCI \(ECR TYPE 5\), 9600 baudios/.test(document.getElementById('bascula-conexion')?.textContent ?? ''), null, { timeout: 15000 });
  const config = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), CLAVE_BASCULA);
  v.ok('encendida, se conecta por NCI a 9600 7E1 y queda guardada en esta computadora',
    config?.protocolo === 'nci' && config.usbVendorId === 0x067b && config.usbProductId === 0x2303
    && /Báscula conectada/.test(await abierto(page).textContent('.mensaje-pos[role="alert"]')) && /Esperando peso/.test(await page.textContent('#bascula-situacion'))
    && (await page.textContent('#bascula-peso')) === '0.000 lb', JSON.stringify(config));
  v.ok('ya conectada ofrece cambiar de puerto u olvidarla',
    await abierto(page).locator('.dlg__pie button', { hasText: 'Cambiar de puerto' }).isVisible() && await abierto(page).locator('.dlg__pie button', { hasText: 'Olvidar báscula' }).isVisible());
  await page.screenshot({ path: `${c.SALIDA}/bascula-conectar.png` });
  await pulsarEnDialogo(page, 'Cerrar');
  await esperarSinDialogo(page);
  await esperarChip(page, /^0\.000 lb$/);
  v.ok('la barra muestra el peso en vivo y aparece la tecla «Pesar»', (await chip(page)).estado === 'ok' && await page.isVisible('#btn-pesar'));
  v.ok('con la báscula en la barra, a 1024 × 768 todo cabe sin cortarse', await cabeEn1024(page, 'bascula-barra-1024.png'));

  // ---- 3) buscar el producto → «Esperando peso» → ponerlo en la báscula → se agrega solo
  await escribirEnCaja(page, '4011');
  await page.waitForSelector(ESPERANDO);
  await esperarAviso(page, /Esperando peso/);
  v.ok('un producto por peso dice «Esperando peso», con su precio por libra',
    /PLATANO/.test(await titulo(page)) && (await page.textContent('#pesaje-peso')) === '0.000 lb' && /\$0\.69 por lb/.test(await cuerpo(page)) && !(await botonUsar(page).isVisible()));
  await page.screenshot({ path: `${c.SALIDA}/bascula-esperando.png` });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(150);
  v.ok('en la pantalla de 1024 × 768 cabe completo', await page.evaluate(() => {
    const r = document.querySelector('dialog[open]').getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
  }));
  await page.screenshot({ path: `${c.SALIDA}/bascula-esperando-1024.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  v.ok('el Enter del escáner no cierra la ventana ni toma un peso', await page.isVisible(ESPERANDO) && (await lineas(page)).length === 0);
  await poner(page, { peso: '2.340', estado: '10' }); // en movimiento
  await esperarAviso(page, /estabilice/);
  v.ok('mientras se mueve, espera a que se estabilice', await page.isVisible(ESPERANDO) && (await page.textContent('#pesaje-peso')) === '2.340 lb');
  await poner(page, { peso: '2.346', estado: '00' });
  await esperarSinDialogo(page);
  await esperarLineas(page, 1);
  const [l1] = await lineas(page);
  v.ok('estable: agrega el producto solo, con su peso en libras y el importe', /PLATANO/.test(l1) && /2\.346 lb × \$0\.69\/lb/.test(l1) && /\$1\.62/.test(l1) && !/Peso tecleado/.test(l1), l1);

  // ---- 4) el siguiente, buscado por nombre: primero hay que retirar el anterior
  await escribirEnCaja(page, 'manz', false);
  await page.waitForSelector('#sugerencias:not([hidden]) .sugerencia');
  await page.keyboard.press('Enter');
  await page.waitForSelector(ESPERANDO);
  await esperarAviso(page, /Retira el producto anterior/);
  v.ok('con el plátano todavía en la báscula no cobra ese peso otra vez: pide retirarlo',
    /MANZANA GALA/.test(await titulo(page)) && await botonUsar(page).isVisible() && (await lineas(page)).length === 1);
  await page.screenshot({ path: `${c.SALIDA}/bascula-retirar.png` });
  await poner(page, { peso: '0.000', estado: '20' });
  await esperarAviso(page, /Esperando peso/);
  v.ok('al retirarlo, espera el nuevo', !(await botonUsar(page).isVisible()));
  await poner(page, { peso: '1.500', estado: '00' });
  await esperarSinDialogo(page);
  await esperarLineas(page, 2);
  const l2 = (await lineas(page))[1];
  v.ok('y lo agrega solo', /MANZANA GALA/.test(l2) && /1\.500 lb × \$1\.29\/lb/.test(l2) && /\$1\.94/.test(l2), l2);

  // ---- 5) el mismo peso otra vez sin retirarlo: «Usar este peso»
  await escribirEnCaja(page, '4131');
  await page.waitForSelector(ESPERANDO);
  await esperarAviso(page, /Retira el producto anterior/);
  await botonUsar(page).click();
  await esperarSinDialogo(page);
  await esperarLineas(page, 3);
  const l3 = (await lineas(page))[2];
  v.ok('«Usar este peso» lo toma aunque la báscula no haya vuelto a cero', /MANZANA GALA/.test(l3) && /1\.500 lb/.test(l3) && /\$1\.94/.test(l3), l3);

  // ---- 6) la báscula en kilos: no toma el peso, avisa y deja escribirlo
  await poner(page, { peso: '0.680', unidad: 'KG' });
  await esperarChip(page, /^0\.680 kg$/);
  v.ok('en la barra, la báscula en kilos sale en rojo', (await chip(page)).estado === 'error');
  await escribirEnCaja(page, '4011');
  await page.waitForSelector(ESPERANDO);
  await esperarAviso(page, /está en kg: cámbiala a libras/);
  v.ok('al pesar en kilos pide cambiarla a libras', (await page.textContent('#pesaje-peso')) === '0.680 kg' && !(await botonUsar(page).isVisible()) && (await lineas(page)).length === 3);
  await page.screenshot({ path: `${c.SALIDA}/bascula-kilos.png` });
  await pulsarEnDialogo(page, 'Escribir peso');
  await page.waitForSelector('dialog[open] input');
  await abierto(page).locator('input').fill('1.5');
  v.ok('«Escribir peso» pide las libras y muestra el importe', /1\.500 lb × \$0\.69\/lb = \$1\.04/.test(await cuerpo(page)));
  await pulsarEnDialogo(page, 'Agregar');
  await esperarSinDialogo(page);
  await esperarLineas(page, 4);
  const l4 = (await lineas(page))[3];
  v.ok('el peso escrito queda marcado «Peso tecleado»', /PLATANO/.test(l4) && /1\.500 lb × \$0\.69\/lb/.test(l4) && /Peso tecleado/.test(l4), l4);

  // ---- 7) «Pesar» sin producto: peso → departamento → precio por libra
  await poner(page, { peso: '0.000', unidad: 'LB', estado: '20' });
  await esperarChip(page, /^0\.000 lb$/);
  await page.click('#btn-pesar');
  await page.waitForSelector(ESPERANDO);
  await esperarAviso(page, /Esperando peso/);
  v.ok('«Pesar» espera el peso', /Pesar sin producto/.test(await titulo(page)));
  await poner(page, { peso: '3.250', estado: '00' });
  await page.waitForSelector('dialog[open] .opciones');
  v.ok('con el peso, pregunta el departamento (decide el impuesto)', /departamento/.test(await titulo(page)) && /3\.250 lb en la báscula/.test(await cuerpo(page)));
  await page.screenshot({ path: `${c.SALIDA}/bascula-departamento.png` });
  await abierto(page).locator('.opcion', { hasText: 'Frutas y verduras' }).click();
  await page.waitForSelector('dialog[open] input');
  v.ok('y el precio por libra', /Frutas y verduras/.test(await titulo(page)) && /Precio por libra/.test(await abierto(page).textContent('label')));
  await abierto(page).locator('input').fill('1.99');
  v.ok('la vista previa multiplica peso × precio por libra', /3\.250 lb × \$1\.99\/lb = \$6\.47/.test(await cuerpo(page)));
  await page.screenshot({ path: `${c.SALIDA}/bascula-precio-lb.png` });
  await pulsarEnDialogo(page, 'Agregar');
  await esperarSinDialogo(page);
  await esperarLineas(page, 5);
  const l5 = (await lineas(page))[4];
  v.ok('queda una línea del departamento, por peso', /Frutas y verduras/.test(l5) && /3\.250 lb × \$1\.99\/lb/.test(l5) && /\$6\.47/.test(l5), l5);

  // ---- 8) con el precio escrito antes de tocar «Pesar»: solo falta el departamento
  await poner(page, { peso: '0.000', estado: '20' });
  await esperarLecturas(page);
  await escribirEnCaja(page, '299', false);
  await page.click('#btn-pesar');
  await page.waitForSelector(ESPERANDO);
  v.ok('lo escrito es el precio por libra', /\$2\.99 por lb/.test(await cuerpo(page)));
  await poner(page, { peso: '0.500', estado: '00' });
  await page.waitForSelector('dialog[open] .opciones');
  await abierto(page).locator('.opcion', { hasText: 'Carnicería' }).click();
  await esperarSinDialogo(page);
  await esperarLineas(page, 6);
  const l6 = (await lineas(page))[5];
  v.ok('se agrega sin volver a pedir el precio', /Carnicería/.test(l6) && /0\.500 lb × \$2\.99\/lb/.test(l6) && /\$1\.50/.test(l6), l6);

  // ---- 9) volver a pesar una línea (F5): no la toma sola, espera «Usar este peso»
  await page.click('#ticket-lineas .linea >> nth=0');
  await page.keyboard.press('F5');
  await page.waitForSelector(ESPERANDO);
  v.ok('F5 en una línea por peso la vuelve a pesar', /Volver a pesar · PLATANO/.test(await titulo(page)));
  await poner(page, { peso: '2.500', estado: '00' });
  await page.waitForFunction(() => document.getElementById('pesaje-peso')?.textContent === '2.500 lb'
    && [...document.querySelectorAll('dialog[open] .dlg__pie button')].some((b) => /Usar este peso/.test(b.textContent) && !b.disabled && !b.hidden), null, { timeout: 10000 });
  await page.waitForTimeout(400);
  v.ok('con el peso estable, no cierra sola: espera «Usar este peso»', await page.isVisible(ESPERANDO)
    && /toca «Usar este peso»/.test(await page.textContent('#pesaje-aviso')) && (await page.textContent('#pesaje-importe')) === '= $1.73');
  await botonUsar(page).click();
  await esperarSinDialogo(page);
  await page.waitForFunction(() => /2\.500 lb/.test(document.querySelector('#ticket-lineas .linea')?.textContent ?? ''));
  const l1b = (await lineas(page))[0];
  v.ok('la línea queda con el peso nuevo', /2\.500 lb × \$0\.69\/lb/.test(l1b) && /\$1\.73/.test(l1b) && (await lineas(page)).length === 6, l1b);

  // ---- 10) con el producto ya en la báscula, al buscarlo se agrega al momento (uno de antes, por kilo, va por libra)
  await poner(page, { peso: '0.000', estado: '20' });
  await esperarLecturas(page);
  await poner(page, { peso: '1.000', estado: '00' });
  await esperarLecturas(page);
  await escribirEnCaja(page, '4225');
  await esperarLineas(page, 7);
  await esperarSinDialogo(page);
  const l7 = (await lineas(page))[6];
  v.ok('pesado antes de buscarlo: se agrega sin esperar; el precio por kilo de antes se cobra por libra ($5.49/kg = $2.49/lb)',
    /AGUACATE HASS/.test(l7) && /1\.000 lb × \$2\.49\/lb/.test(l7) && /\$2\.49/.test(l7), l7);

  // ---- 11) se desconecta el cable: la caja lo dice; al conectarlo otra vez sigue sola
  await poner(page, { peso: '0.000', estado: '20' });
  await esperarLecturas(page);
  await page.evaluate(() => window.__desconectarBascula());
  await esperarChip(page, /Báscula desconectada/);
  v.ok('desconectada: la barra lo marca en rojo', (await chip(page)).estado === 'error');
  v.ok('y con ese texto más largo también cabe a 1024 × 768', await cabeEn1024(page, 'bascula-desconectada-1024.png'));
  await escribirEnCaja(page, '4011');
  await page.waitForSelector(ESPERANDO);
  await esperarAviso(page, /Se desconectó la báscula/);
  v.ok('al pesar lo dice y ofrece volver a conectar', await abierto(page).locator('.enlace-pos', { hasText: 'Volver a conectar' }).isVisible());
  await page.screenshot({ path: `${c.SALIDA}/bascula-desconectada.png` });
  await page.evaluate(() => window.__conectarBascula());
  await esperarAviso(page, /Esperando peso/);
  v.ok('al conectar el cable vuelve sola, sin tocar nada', !(await abierto(page).locator('.enlace-pos', { hasText: 'Volver a conectar' }).isVisible()));
  await poner(page, { peso: '0.750', estado: '00' });
  await esperarSinDialogo(page);
  await esperarLineas(page, 8);
  const l8 = (await lineas(page))[7];
  v.ok('y pesa', /PLATANO/.test(l8) && /0\.750 lb/.test(l8) && /\$0\.52/.test(l8), l8);

  // ---- 12) cobrar: recibo y venta en libras
  await page.screenshot({ path: `${c.SALIDA}/bascula-venta.png` });
  // 1.73 + 1.94 + 1.94 + 1.04 + 6.47 + 1.50 + 2.49 + 0.52 = 17.63 (todo tasa cero)
  v.ok('el total suma cada peso × su precio por libra', (await page.textContent('#tot-total')) === '$17.63', await page.textContent('#tot-total'));
  await page.keyboard.press('F10');
  await page.waitForSelector('dialog[open] .pago');
  await page.keyboard.press('d');
  await page.keyboard.press('Enter');
  await esperarSinDialogo(page);
  await page.waitForSelector('#ticket-cobrado:not([hidden])');
  const recibo = await page.evaluate(() => window.__impresiones.at(-1) ?? '');
  v.ok('el recibo trae cada peso en libras y «PESO MANUAL» solo en el tecleado',
    /PLATANO[\s\S]*2\.500 lb × 0\.69\/lb[\s\S]*1\.73/.test(recibo) && /3\.250 lb × 1\.99\/lb[\s\S]*6\.47/.test(recibo) && /1\.000 lb × 2\.49\/lb/.test(recibo)
    && (recibo.match(/PESO MANUAL/g) ?? []).length === 1, recibo.slice(0, 400));
  let venta = null;
  for (let i = 0; i < 30 && !venta; i += 1) {
    venta = [...(await c.leerColeccion('ventas')).values()][0] ?? null;
    if (!venta) await page.waitForTimeout(300);
  }
  const pesos = venta?.lineas?.map((l) => l.pesoMilesimasLb);
  const manuales = venta?.lineas?.map((l) => l.pesoManual);
  v.ok('la venta guarda cada peso en milésimas de libra y cuál se tecleó (las reglas la aceptan)',
    JSON.stringify(pesos) === JSON.stringify([2500, 1500, 1500, 1500, 3250, 500, 1000, 750])
    && JSON.stringify(manuales) === JSON.stringify([false, false, false, true, false, false, false, false]) && venta.totalCentavos === 1763,
    JSON.stringify({ pesos, manuales, total: venta?.totalCentavos }));
  const pesada = venta?.lineas?.[4];
  v.ok('«Pesar» guarda el departamento y su precio por libra', pesada?.departamento === 'frutas-verduras' && pesada.productoId === null
    && pesada.precioUnitarioCentavos === 199 && pesada.importeCentavos === 647 && pesada.pesoGramos === null, JSON.stringify(pesada ?? null));

  // ---- 13) al abrir la caja otra vez, la báscula se conecta sola
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dlg-bloqueo[open]', { timeout: 20000 });
  await page.fill('#bloqueo-nip', c.EMPLEADA.nip);
  await page.press('#bloqueo-nip', 'Enter');
  await page.waitForSelector('#dlg-bloqueo', { state: 'detached', timeout: 15000 });
  await esperarChip(page, /^0\.000 lb$/);
  v.ok('al recargar se conecta sola, sin elegir el puerto otra vez', await page.isVisible('#btn-pesar')
    && (await page.evaluate(() => window.__bascula.aperturas.join())) === '9600 7E1');

  // ---- 14) Olvidar báscula
  await page.keyboard.press('F9');
  await page.waitForSelector('dialog[open] .menu-funciones');
  await abierto(page).locator('.menu-funciones button', { hasText: 'Báscula' }).click();
  await page.waitForSelector('dialog[open] #bascula-situacion');
  await pulsarEnDialogo(page, 'Olvidar báscula');
  await esperarSinDialogo(page);
  await page.waitForFunction(() => document.getElementById('barra-bascula').hidden && !document.getElementById('btn-pesar'), null, { timeout: 10000 });
  v.ok('«Olvidar báscula» la quita: sin barra, sin «Pesar» y devuelve el permiso del puerto',
    (await page.evaluate((k) => localStorage.getItem(k), CLAVE_BASCULA)) === null && await page.evaluate(() => window.__bascula.olvidada));
  await escribirEnCaja(page, '4011');
  await page.waitForSelector('dialog[open] input');
  v.ok('y el peso vuelve a teclearse', /Peso en libras/.test(await abierto(page).textContent('label')));
  await page.keyboard.press('Escape');
  await esperarSinDialogo(page);

  v.terminar(errores);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
