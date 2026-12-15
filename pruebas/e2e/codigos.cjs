/**
 * Hoja de códigos para la caja (back office y app Catálogo): se arma la lista
 * (escaneando un UPC, tecleando un PLU o un nombre, o «Añadir todos los
 * productos con PLU»), se ve la hoja carta, se imprime (una hoja de papel por
 * cada hoja) y la lista sigue ahí al volver. Cada código impreso se lee con un
 * lector de códigos de verdad (ZXing, sobre la imagen del código) y da el
 * PLU o el UPC de su producto. Y el caso de la tienda: en la caja se escanea el
 * código del plátano de la hoja, la caja espera el peso, la báscula lo manda y
 * se agrega la línea.
 */
const fs = require('node:fs');
const c = require('./comun.cjs');
const { basculaFalsa } = require('./bascula-falsa.cjs');
const {
  MultiFormatReader, BinaryBitmap, HybridBinarizer, RGBLuminanceSource, DecodeHintType, BarcodeFormat,
} = require('@zxing/library');

const OUT = c.SALIDA;
const JEFA = { codigo: '100150', nip: '735146', nombre: 'Rosa Méndez', correo: 'rosa@aguila.test' };
const CLAVE_HOJA = 'aguila.hojaCodigos';
const NOMBRE_LARGO = 'CHILE JALAPEÑO ROJO GRANDE DE TEMPORADA PARA ASAR Y RELLENAR';

/** Lee un código de barras de una imagen en escala de grises, como un escáner. */
function leerCodigo({ ancho, alto, gris }) {
  const lector = new MultiFormatReader();
  const pistas = new Map([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.UPC_A, BarcodeFormat.EAN_13]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  lector.setHints(pistas);
  const luminancias = Uint8ClampedArray.from(Buffer.from(gris, 'base64'));
  const resultado = lector.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminancias, ancho, alto))), pistas);
  return { texto: resultado.getText(), formato: BarcodeFormat[resultado.getBarcodeFormat()] };
}

/**
 * Cada código de la hoja como imagen: el SVG tal cual se imprime, pasado a pixeles
 * (8 px por mm, unos 200 ppp, como una impresora térmica o una láser en borrador).
 */
function imagenesDeCodigos(page) {
  return page.evaluate(async () => {
    const PX_POR_MM = 8;
    const salida = [];
    for (const celda of document.querySelectorAll('#hojas .codigo-celda')) {
      const svg = celda.querySelector('svg');
      const mm = (valor) => Number.parseFloat(valor);
      const ancho = Math.round(mm(svg.getAttribute('width')) * PX_POR_MM);
      const alto = Math.round(mm(svg.getAttribute('height')) * PX_POR_MM);
      const imagen = new Image();
      imagen.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
      await imagen.decode();
      // Con margen blanco alrededor, como el papel.
      const lienzo = Object.assign(document.createElement('canvas'), { width: ancho + 40, height: alto + 40 });
      const dibujo = lienzo.getContext('2d');
      dibujo.fillStyle = '#fff';
      dibujo.fillRect(0, 0, lienzo.width, lienzo.height);
      dibujo.drawImage(imagen, 20, 20, ancho, alto);
      const { data } = dibujo.getImageData(0, 0, lienzo.width, lienzo.height);
      const gris = new Uint8Array(lienzo.width * lienzo.height);
      for (let i = 0; i < gris.length; i += 1) gris[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
      let binario = '';
      for (let i = 0; i < gris.length; i += 8192) binario += String.fromCharCode(...gris.subarray(i, i + 8192));
      salida.push({
        id: celda.dataset.id, codigo: celda.dataset.codigo, tipo: celda.dataset.tipo,
        nombre: celda.querySelector('.codigo-celda__nombre').textContent,
        pie: celda.querySelector('.codigo-celda__pie')?.textContent ?? '',
        ancho: lienzo.width, alto: lienzo.height, gris: btoa(binario),
      });
    }
    return salida;
  });
}

/** ¿Todo cabe en su recuadro? (código con su zona blanca, nombre y pie: nada recortado) */
function todoCabe(page) {
  return page.evaluate(() => {
    const fuera = [];
    for (const celda of document.querySelectorAll('#hojas .codigo-celda')) {
      const r = celda.getBoundingClientRect();
      for (const parte of celda.querySelectorAll('svg, .codigo-celda__pie, .codigo-celda__nombre')) {
        const p = parte.getBoundingClientRect();
        if (p.left < r.left - 0.5 || p.right > r.right + 0.5 || p.top < r.top - 0.5 || p.bottom > r.bottom + 0.5) {
          fuera.push(`${celda.dataset.codigo} ${parte.tagName.toLowerCase()}.${parte.getAttribute('class')}`);
        }
      }
    }
    return fuera;
  });
}

const filasLista = (page) => page.$$eval('#filas tr', (trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()));
const nombresHoja = (page) => page.$$eval('#hojas .codigo-celda .codigo-celda__nombre', (l) => l.map((e) => e.textContent));
const ultimoAviso = (page) => page.evaluate(() => [...document.querySelectorAll('.aviso')].at(-1)?.textContent ?? '');
async function esperarAviso(page, patron) {
  await page.waitForFunction((p) => [...document.querySelectorAll('.aviso')].some((a) => new RegExp(p).test(a.textContent)), patron.source, { timeout: 10000 });
}
async function cerrarAvisos(page) {
  await page.evaluate(() => document.querySelectorAll('.aviso').forEach((a) => a.remove()));
}
async function anadirPorBuscador(page, texto) {
  await page.fill('#agregar', texto);
  await page.press('#agregar', 'Enter');
}
/** Páginas de un PDF (cuenta los objetos /Type /Page) y su tamaño. */
function paginasPDF(pdf) {
  const texto = pdf.toString('latin1');
  return { paginas: (texto.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length, carta: /\/MediaBox\s*\[\s*0\s+0\s+612(\.0+)?\s+792(\.0+)?\s*\]/.test(texto) };
}

(async () => {
  const v = c.verificador('codigos');
  await c.borrarTodo();
  await c.sembrarAdmin();
  await c.sembrarTiendas();
  await c.sembrarClaveCaja();
  await c.sembrarEmpleadaCodigo({ catalogo: true });
  await c.sembrarEmpleadaCodigo({ ...JEFA, rol: 'admin' });
  await c.sembrarCatalogoDemo(); // TAJIN y COCA con UPC, MASECA con UPC, CHILE GUAJILLO por peso sin código
  const porPeso = (extra) => ({ unidadVenta: 'peso', precioCentavos: 100, claseFiscal: 'tasaCero', tiendas: ['talbot'], tokensBusqueda: c.tokens(extra.nombre), ...extra });
  await c.sembrarProducto('p-platano', porPeso({ plu: '4011', nombre: 'PLATANO', precioPorLbCentavos: 69 }));
  await c.sembrarProducto('p-platano-org', porPeso({ plu: '94011', nombre: 'PLATANO ORGANICO', precioPorLbCentavos: 99 }));
  await c.sembrarProducto('p-manzana', porPeso({ plu: '4131', nombre: 'MANZANA GALA', precioPorLbCentavos: 129 }));
  await c.sembrarProducto('p-manzana-2', porPeso({ plu: '4131', nombre: 'MANZANA ROJA', precioPorLbCentavos: 139 })); // mismo PLU: aviso
  await c.sembrarProducto('p-jalapeno', porPeso({ plu: '94693', nombre: NOMBRE_LARGO, precioPorLbCentavos: 149 }));
  await c.sembrarProducto('p-tomate', porPeso({ plu: '4664', nombre: 'TOMATE BOLA', precioPorLbCentavos: 99, activo: false }));
  await c.sembrarProducto('p-concha', { plu: '3082', nombre: 'CONCHA', marca: 'PANADERIA', presentacion: 'pieza', precioCentavos: 125, claseFiscal: 'tasaCero', tiendas: ['talbot'], tokensBusqueda: c.tokens('CONCHA', 'PANADERIA') });
  await c.sembrarProducto('p-jarritos', { upc: '7501055300075', nombre: 'JARRITOS MANDARINA', presentacion: '370mL', precioCentavos: 199, tiendas: ['talbot'], tokensBusqueda: c.tokens('JARRITOS MANDARINA') });
  // Más productos con PLU para que la hoja ocupe más de una página.
  for (let i = 1; i <= 20; i += 1) {
    const n = String(i).padStart(2, '0');
    await c.sembrarProducto(`p-fruta-${n}`, porPeso({ plu: String(4700 + i), nombre: `FRUTA ${n}`, precioPorLbCentavos: 100 + i }));
  }
  await c.rest('PATCH', 'cajas/c1', c.campos({
    nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true, turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
    actualizadoEn: new Date(), actualizadoPor: c.ADMIN.correo,
  }));

  const browser = await c.abrirNavegador();
  const errores = [];
  const { ctx, page, errores: erroresAdmin } = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => {
    window.__impresiones = 0;
    window.print = () => { window.__impresiones += 1; };
  });

  // ---- 1) el administrador la abre desde la barra lateral, junto a «Etiquetas»
  await c.entrar(page, c.ADMIN.correo, c.ADMIN.contrasena);
  const enlacesCatalogo = await page.$$eval('#navegacion nav a', (l) => l.map((a) => a.getAttribute('href').replace(/^.*\//, '')));
  const iEtiquetas = enlacesCatalogo.indexOf('imprimir.html');
  v.ok('la barra lateral tiene «Hoja de códigos» justo después de «Etiquetas»',
    iEtiquetas >= 0 && enlacesCatalogo[iEtiquetas + 1] === 'codigos.html' && c.texto(await page.textContent('#navegacion nav a[href$="codigos.html"]')) === 'Hoja de códigos', enlacesCatalogo.join(' '));
  await page.click('#navegacion nav a[href$="codigos.html"]');
  await page.waitForURL(/codigos\.html/);
  await page.waitForSelector('#contenido:not([hidden])');
  await page.waitForFunction(() => /sincronizado/.test(document.getElementById('estado-catalogo').textContent), null, { timeout: 20000 });
  v.ok('la pestaña se llama «Hoja de códigos · Águila POS» y la sección queda marcada',
    (await page.title()) === 'Hoja de códigos · Águila POS' && (await page.getAttribute('#navegacion nav a[href$="codigos.html"]', 'aria-current')) === 'page', await page.title());
  v.ok('vacía: «Imprimir» deshabilitado, sin hojas y con la explicación',
    await page.isDisabled('#btn-imprimir') && (await page.textContent('#contador')) === 'Ningún código en la hoja'
    && (await page.$$('#hojas .hoja-codigos__pagina')).length === 0 && await page.isVisible('#vacia') && !(await page.isVisible('#lista')));

  // ---- 2) añadir: PLU tecleado, UPC escaneado, nombre; y lo que no se puede
  await anadirPorBuscador(page, '4011');
  await page.waitForFunction(() => document.querySelectorAll('#filas tr').length === 1);
  v.ok('el PLU 4011 tecleado (o escaneado) añade el plátano, con su código y «Se pesa»',
    /PLATANO/.test((await filasLista(page))[0]) && /PLU 4011/.test((await filasLista(page))[0]) && /Se pesa/.test((await filasLista(page))[0])
    && (await page.inputValue('#agregar')) === '', JSON.stringify(await filasLista(page)));
  await anadirPorBuscador(page, '633148100013'); // TAJIN, por su UPC
  await anadirPorBuscador(page, '94011'); // PLU de 5 dígitos
  await anadirPorBuscador(page, 'conch');
  await anadirPorBuscador(page, '7501055300075'); // EAN-13
  await page.waitForFunction(() => document.querySelectorAll('#filas tr').length === 5);
  v.ok('el UPC de un empaque, un PLU de 5 dígitos, un nombre y un EAN-13 también se añaden, en ese orden',
    JSON.stringify(await nombresHoja(page)) === JSON.stringify(['PLATANO', 'CLASICO', 'PLATANO ORGANICO', 'CONCHA', 'JARRITOS MANDARINA']), JSON.stringify(await nombresHoja(page)));
  await cerrarAvisos(page);
  await anadirPorBuscador(page, 'chile guaj');
  await esperarAviso(page, /no tiene PLU ni código de barras/);
  v.ok('un producto por peso sin PLU ni código no entra: se pide ponerle un PLU', (await page.$$('#filas tr')).length === 5 && /Ponle un PLU en Productos/.test(await ultimoAviso(page)));
  await cerrarAvisos(page);
  await anadirPorBuscador(page, '4664');
  await esperarAviso(page, /inactivo/);
  v.ok('un producto inactivo no entra', (await page.$$('#filas tr')).length === 5);
  await cerrarAvisos(page);
  await anadirPorBuscador(page, '4011');
  await esperarAviso(page, /ya está en la hoja/);
  v.ok('el mismo producto no entra dos veces', (await page.$$('#filas tr')).length === 5);
  await cerrarAvisos(page);
  await anadirPorBuscador(page, '4999');
  await esperarAviso(page, /No hay ningún producto con el PLU 4999/);
  v.ok('un PLU que no existe se avisa', (await page.$$('#filas tr')).length === 5);
  await page.fill('#agregar', 'platano');
  await page.waitForSelector('#sugerencias:not([hidden]) button');
  const sugerencias = await page.$$eval('#sugerencias button', (l) => l.map((b) => b.textContent));
  v.ok('las sugerencias dicen el código de cada uno y cuál ya está en la hoja',
    sugerencias.length === 2 && sugerencias.every((s) => /ya está en la hoja/.test(s)), JSON.stringify(sugerencias));
  await page.press('#agregar', 'Escape');
  await cerrarAvisos(page);

  // ---- 3) dos productos activos con el mismo PLU: aviso en la lista, y el segundo no entra
  await anadirPorBuscador(page, 'manzana gala');
  await page.waitForFunction(() => document.querySelectorAll('#filas tr').length === 6);
  const filaManzana = (await filasLista(page))[5];
  v.ok('si otro producto activo tiene el mismo PLU, la fila avisa cuál (la caja podría tomar ese)', /MANZANA ROJA/.test(filaManzana) && /mismo código/.test(filaManzana), filaManzana);
  await anadirPorBuscador(page, 'manzana roja');
  await esperarAviso(page, /ya está en la hoja, como «MANZANA GALA»/);
  v.ok('un segundo producto con el mismo código no entra (en la hoja serían dos códigos iguales)', (await page.$$('#filas tr')).length === 6);
  await cerrarAvisos(page);

  // ---- 4) «Añadir todos los productos con PLU»: los que faltan, sin repetir código; avisa los de peso sin PLU
  await page.click('#btn-con-plu');
  await esperarAviso(page, /productos añadidos a la hoja/);
  const avisoTodos = await ultimoAviso(page);
  const nombres = await nombresHoja(page);
  v.ok('añade los 21 que faltan con PLU (las 20 frutas y el chile largo), en orden alfabético, sin la otra manzana ni el inactivo',
    /21 productos añadidos a la hoja/.test(avisoTodos) && nombres.length === 27 && nombres[6] === NOMBRE_LARGO && nombres[7] === 'FRUTA 01' && nombres.at(-1) === 'FRUTA 20'
    && !nombres.includes('MANZANA ROJA') && !nombres.includes('TOMATE BOLA'), `${avisoTodos} · ${nombres.join(',')}`);
  v.ok('y avisa qué productos por peso no tienen PLU', /Se venden por peso y no tienen PLU: «CHILE GUAJILLO»/.test(avisoTodos), avisoTodos);
  await cerrarAvisos(page);
  v.ok('27 códigos en tamaño normal (24 por hoja): 2 hojas, «Hoja 1 de 2»',
    (await page.textContent('#contador')) === '27 códigos · 2 hojas' && (await page.$$('#hojas .hoja-codigos__pagina')).length === 2
    && /Hoja 1 de 2/.test(await page.textContent('#hojas .hoja-codigos__pagina .hoja-codigos__numero'))
    && (await page.$$eval('#hojas .hoja-codigos__pagina', (p) => p.map((x) => x.querySelectorAll('.codigo-celda').length))).join() === '24,3', await page.textContent('#contador'));
  v.ok('cada código lleva el PLU escrito debajo y «Se pesa» si se vende por peso; el pan, solo su PLU',
    await page.evaluate(() => {
      const pie = (id) => document.querySelector(`#hojas .codigo-celda[data-id="${id}"] .codigo-celda__pie`)?.textContent;
      return pie('p-platano') === 'PLU 4011 · Se pesa' && pie('p-platano-org') === 'PLU 94011 · Se pesa' && pie('p-concha') === 'PLU 3082'
        && pie('p-tajin') === undefined && document.querySelector('#hojas .codigo-celda[data-id="p-tajin"] svg.upca') !== null
        && document.querySelector('#hojas .codigo-celda[data-id="p-jarritos"] svg.ean13') !== null;
    }));
  await page.screenshot({ path: `${OUT}/codigos-lista.png`, fullPage: true });

  // ---- 5) cada código impreso se lee y da el código de su producto
  const imagenes = await imagenesDeCodigos(page);
  const lecturas = imagenes.map((img) => {
    try {
      return { ...img, leido: leerCodigo(img) };
    } catch (error) {
      return { ...img, leido: { texto: null, formato: String(error?.name ?? error) } };
    }
  });
  const malLeidos = lecturas.filter((l) => l.leido.texto !== l.codigo).map((l) => `${l.nombre}: ${l.codigo} → ${l.leido.texto} (${l.leido.formato})`);
  v.ok('un lector de códigos lee los 27 códigos de la hoja y cada uno da el PLU o el UPC de su producto', lecturas.length === 27 && malLeidos.length === 0, malLeidos.join(' · '));
  const formatos = Object.fromEntries(lecturas.map((l) => [l.id, l.leido.formato]));
  v.ok('los PLU van en Code 128; el UPC y el EAN, como en su empaque (UPC-A y EAN-13)',
    formatos['p-platano'] === 'CODE_128' && formatos['p-platano-org'] === 'CODE_128' && formatos['p-tajin'] === 'UPC_A' && formatos['p-jarritos'] === 'EAN_13', JSON.stringify(formatos));
  const codigoPlatano = lecturas.find((l) => l.id === 'p-platano')?.leido.texto;

  // ---- 6) los tres tamaños: todo cabe en su recuadro, y se reparte en hojas
  const fueraNormal = await todoCabe(page);
  v.ok('tamaño normal: el código (con su zona blanca), el nombre largo y el pie caben en cada recuadro', fueraNormal.length === 0, fueraNormal.join(' · '));
  await page.selectOption('#tamano', 'chica');
  await page.waitForFunction(() => document.querySelectorAll('#hojas .hoja-codigos__pagina').length === 1);
  const fueraChica = await todoCabe(page);
  const lecturasChica = (await imagenesDeCodigos(page)).filter((img) => { try { return leerCodigo(img).texto !== img.codigo; } catch { return true; } });
  v.ok('chica: 40 por hoja, 1 hoja; todo cabe y se lee', (await page.textContent('#contador')) === '27 códigos · 1 hoja' && fueraChica.length === 0 && lecturasChica.length === 0,
    `${fueraChica.join(' · ')} ${lecturasChica.map((l) => l.codigo).join(',')}`);
  await page.screenshot({ path: `${OUT}/codigos-chica.png`, fullPage: true });
  await page.selectOption('#tamano', 'grande');
  await page.waitForFunction(() => document.querySelectorAll('#hojas .hoja-codigos__pagina').length === 3);
  const fueraGrande = await todoCabe(page);
  v.ok('grande: 12 por hoja, 3 hojas; todo cabe', (await page.textContent('#contador')) === '27 códigos · 3 hojas' && fueraGrande.length === 0, fueraGrande.join(' · '));
  await page.selectOption('#tamano', 'normal');
  await page.waitForFunction(() => document.querySelectorAll('#hojas .hoja-codigos__pagina').length === 2);

  // ---- 7) título, orden, quitar
  await page.fill('#titulo', 'Frutas y verduras');
  await page.waitForFunction(() => [...document.querySelectorAll('#hojas .hoja-codigos__titulo')].every((e) => e.textContent === 'Frutas y verduras'));
  v.ok('el título sale arriba de cada hoja', true);
  await page.click('#filas tr:nth-child(1) button[data-accion="bajar"]');
  await page.waitForFunction(() => document.querySelector('#hojas .codigo-celda .codigo-celda__nombre').textContent === 'CLASICO');
  v.ok('↓ baja un producto (en la lista y en la hoja) y el foco lo sigue',
    (await nombresHoja(page)).slice(0, 2).join() === 'CLASICO,PLATANO'
    && await page.evaluate(() => document.activeElement?.dataset.accion === 'bajar' && document.activeElement.closest('tr').dataset.id === 'p-platano'));
  await page.click('#filas tr[data-id="p-jarritos"] button[data-accion="quitar"]');
  await page.waitForFunction(() => document.querySelectorAll('#filas tr').length === 26);
  v.ok('«Quitar» lo saca de la lista y de la hoja', !(await nombresHoja(page)).includes('JARRITOS MANDARINA'));
  await page.click('#btn-ordenar');
  await page.waitForFunction((primero) => document.querySelector('#hojas .codigo-celda .codigo-celda__nombre').textContent === primero, NOMBRE_LARGO);
  const ordenados = await nombresHoja(page);
  v.ok('«Ordenar A–Z» ordena por nombre', JSON.stringify(ordenados) === JSON.stringify([...ordenados].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))), ordenados.slice(0, 6).join(','));

  // ---- 8) imprimir: solo la hoja, una hoja de papel carta por cada hoja
  await page.click('#btn-imprimir');
  await page.keyboard.press('Alt+p');
  v.ok('«Imprimir» y Alt+P abren el diálogo de impresión', (await page.evaluate(() => window.__impresiones)) === 2);
  await page.emulateMedia({ media: 'print' });
  const impresa = await page.evaluate(() => ({
    editor: getComputedStyle(document.getElementById('editor')).display,
    nav: getComputedStyle(document.getElementById('navegacion')).display,
    titulo: getComputedStyle(document.getElementById('titulo-vista')).display,
    hojas: [...document.querySelectorAll('.hoja-codigos__pagina')].map((p) => Math.round(p.getBoundingClientRect().height)),
    sombra: getComputedStyle(document.querySelector('.hoja-codigos__pagina')).boxShadow,
  }));
  v.ok('al imprimir solo salen las hojas (sin menú, buscador ni lista)', impresa.editor === 'none' && impresa.nav === 'none' && impresa.titulo === 'none' && impresa.sombra === 'none', JSON.stringify(impresa));
  const pdf = await page.pdf({ preferCSSPageSize: true });
  fs.writeFileSync(`${OUT}/codigos-hoja.pdf`, pdf);
  const { paginas, carta } = paginasPDF(pdf);
  v.ok('el PDF tiene 2 páginas tamaño carta: cada hoja en su página, ninguna se parte', paginas === 2 && carta, JSON.stringify({ paginas, carta }));
  await page.emulateMedia({ media: 'screen' });
  await page.locator('#hojas .hoja-codigos__pagina').first().screenshot({ path: `${OUT}/codigos-hoja.png` });

  // ---- 9) la lista sigue ahí al volver (en esta computadora)
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#contenido:not([hidden])');
  await page.waitForFunction(() => document.querySelectorAll('#hojas .codigo-celda').length === 26, null, { timeout: 20000 });
  const guardada = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), CLAVE_HOJA);
  v.ok('al volver a la página siguen la lista, el orden, el tamaño y el título',
    JSON.stringify(await nombresHoja(page)) === JSON.stringify(ordenados) && (await page.inputValue('#titulo')) === 'Frutas y verduras' && (await page.inputValue('#tamano')) === 'normal'
    && guardada?.ids?.length === 26 && guardada.tamano === 'normal', JSON.stringify(guardada?.ids?.slice(0, 3)));
  // Si un producto de la lista se desactiva, deja de salir en la hoja y la fila dice por qué.
  await c.rest('PATCH', 'products/p-concha?updateMask.fieldPaths=activo', c.campos({ activo: false }));
  await page.waitForFunction(() => document.querySelectorAll('#hojas .codigo-celda').length === 25, null, { timeout: 15000 });
  v.ok('un producto que se desactiva deja de salir en la hoja y la fila lo explica',
    /Está inactivo: no sale en la hoja/.test(await page.textContent('#filas tr[data-id="p-concha"]')) && (await page.textContent('#contador')) === '25 códigos · 2 hojas');
  errores.push(...erroresAdmin);
  await ctx.close();

  // ---- 10) en la caja: se escanea el código del plátano de la hoja → espera el peso → la báscula lo manda
  const caja = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const cp = caja.page;
  await caja.ctx.addInitScript(basculaFalsa);
  await cp.goto(`${c.BASE}/caja/`, { waitUntil: 'domcontentloaded' });
  await cp.waitForSelector('#pantalla-configurar:not([hidden])');
  await cp.fill('#config-identificador', JEFA.correo);
  await cp.fill('#config-secreto', JEFA.nip);
  await cp.click('#config-entrar');
  await cp.waitForSelector('#config-cajas:not([hidden]) button');
  await cp.click('#config-cajas button:has-text("Caja 1")');
  await cp.waitForSelector('#pantalla-acceso:not([hidden])');
  await cp.fill('#acceso-nip', c.EMPLEADA.nip);
  await cp.waitForSelector('dialog[open]');
  await cp.locator('dialog[open]').last().locator('input').fill('150.00');
  await cp.locator('dialog[open]').last().locator('.dlg__pie button', { hasText: 'Abrir turno' }).click();
  await cp.waitForSelector('#pantalla-venta:not([hidden])', { timeout: 20000 });
  await cp.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
  // Conectar la báscula (Más → Báscula → Conectar báscula).
  await cp.keyboard.press('F9');
  await cp.waitForSelector('dialog[open] .menu-funciones');
  await cp.locator('dialog[open]').last().locator('.menu-funciones button', { hasText: 'Báscula' }).click();
  await cp.waitForSelector('dialog[open] #bascula-situacion');
  await cp.locator('dialog[open]').last().locator('.dlg__pie button', { hasText: 'Conectar báscula' }).click();
  await cp.waitForFunction(() => /Conectada/.test(document.getElementById('bascula-conexion')?.textContent ?? ''), null, { timeout: 15000 });
  await cp.locator('dialog[open]').last().locator('.dlg__pie button', { hasText: 'Cerrar' }).click();
  await cp.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
  await cp.waitForTimeout(800);
  // El escáner teclea lo que lee del código de la hoja y un Enter.
  await cp.keyboard.type(codigoPlatano ?? 'sin-lectura', { delay: 5 });
  await cp.keyboard.press('Enter');
  await cp.waitForSelector('dialog[open].dlg--pesaje', { timeout: 15000 });
  await cp.waitForFunction(() => /Esperando peso/.test(document.getElementById('pesaje-aviso')?.textContent ?? ''), null, { timeout: 10000 });
  v.ok('en la caja, el código del plátano escaneado de la hoja abre «Esperando peso» del PLATANO',
    codigoPlatano === '4011' && /PLATANO/.test(await cp.locator('dialog[open]').last().textContent('h2')) && /\$0\.69 por lb/.test(await cp.locator('dialog[open]').last().textContent('.dlg__cuerpo')),
    String(codigoPlatano));
  await cp.screenshot({ path: `${OUT}/codigos-caja-esperando.png` });
  await cp.evaluate(() => Object.assign(window.__bascula, { peso: '1.250', estado: '00' }));
  await cp.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 15000 });
  await cp.waitForFunction(() => document.querySelectorAll('#ticket-lineas .linea').length === 1, null, { timeout: 15000 });
  const linea = await cp.$eval('#ticket-lineas .linea', (li) => li.innerText.replace(/\s+/g, ' ').trim());
  v.ok('la báscula manda el peso y se agrega la línea: 1.250 lb × $0.69/lb = $0.86', /PLATANO/.test(linea) && /1\.250 lb × \$0\.69\/lb/.test(linea) && /\$0\.86/.test(linea), linea);
  errores.push(...caja.errores);
  await caja.ctx.close();

  // ---- 11) la app Catálogo del personal también la tiene
  const cat = await c.nuevaPagina(browser, { viewport: { width: 1280, height: 860 } });
  await cat.page.goto(`${c.BASE}/catalogo/codigos.html`);
  await cat.page.waitForURL(/entrar\.html/);
  await cat.page.fill('#identificador', c.EMPLEADA.correo);
  await cat.page.fill('#secreto', c.EMPLEADA.nip);
  await cat.page.press('#secreto', 'Enter');
  await cat.page.waitForURL(/\/catalogo\/codigos\.html$/, { timeout: 20000 });
  await cat.page.waitForSelector('#contenido:not([hidden])');
  await cat.page.waitForFunction(() => /sincronizado/.test(document.getElementById('estado-catalogo').textContent), null, { timeout: 20000 });
  v.ok('en el Catálogo se llama «Hoja de códigos · Águila Catálogo» y queda marcada en su menú',
    (await cat.page.title()) === 'Hoja de códigos · Águila Catálogo' && (await cat.page.getAttribute('#navegacion a[href$="catalogo/codigos.html"]', 'aria-current')) === 'page');
  await anadirPorBuscador(cat.page, '4011');
  await cat.page.waitForFunction(() => document.querySelectorAll('#hojas .codigo-celda').length === 1);
  v.ok('el personal del Catálogo arma su hoja igual (sin escribir nada en el catálogo)', (await cat.page.getAttribute('#hojas .codigo-celda', 'data-codigo')) === '4011');
  // En un teléfono: la página no se sale de lado (la hoja se desplaza dentro de su marco).
  await cat.page.setViewportSize({ width: 390, height: 800 });
  await cat.page.waitForTimeout(200);
  const anchoMovil = await cat.page.evaluate(() => ({ pagina: document.documentElement.scrollWidth, ventana: innerWidth }));
  v.ok('en un teléfono la página no se desborda de lado', anchoMovil.pagina <= anchoMovil.ventana, JSON.stringify(anchoMovil));
  await cat.page.screenshot({ path: `${OUT}/codigos-movil.png`, fullPage: true });
  await cat.page.setViewportSize({ width: 1280, height: 860 });
  // En inglés: la página y la hoja impresa.
  await cat.page.evaluate(() => localStorage.setItem('aguila.idioma', 'en'));
  await cat.page.reload({ waitUntil: 'domcontentloaded' });
  await cat.page.waitForFunction(() => document.querySelectorAll('#hojas .codigo-celda').length === 1, null, { timeout: 20000 });
  const ingles = await cat.page.evaluate(() => ({
    titulo: document.title,
    h1: document.getElementById('titulo-codigos').textContent,
    pie: document.querySelector('#hojas .codigo-celda__pie').textContent,
    cabeza: document.querySelector('#hojas .hoja-codigos__cabeza').innerText.replace(/\s+/g, ' ').trim(),
    contador: document.getElementById('contador').textContent,
  }));
  v.ok('en inglés: «Barcode Sheet», «PLU 4011 · By weight», «Register Barcodes · Sheet 1 of 1»',
    ingles.titulo === 'Barcode Sheet · Águila Catálogo' && ingles.h1 === 'Barcode Sheet for the Register' && ingles.pie === 'PLU 4011 · By weight'
    && ingles.cabeza === 'Register Barcodes Sheet 1 of 1' && ingles.contador === '1 barcode · 1 sheet', JSON.stringify(ingles));
  await cat.page.evaluate(() => localStorage.setItem('aguila.idioma', 'es'));
  await cat.page.reload({ waitUntil: 'domcontentloaded' });
  await cat.page.waitForFunction(() => document.querySelectorAll('#hojas .codigo-celda').length === 1, null, { timeout: 20000 });
  await cat.page.click('#btn-vaciar'); // el confirm se acepta (nuevaPagina)
  await cat.page.waitForFunction(() => document.querySelectorAll('#filas tr').length === 0);
  v.ok('«Vaciar la hoja» la deja vacía', await cat.page.isDisabled('#btn-imprimir') && await cat.page.isVisible('#vacia'));
  errores.push(...cat.errores);
  await cat.ctx.close();

  v.terminar(errores);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
