/**
 * Hoja impresa del reporte (reportes.html, js/reporte-impreso.js, css/reporte-impreso.css).
 *
 * Con una semana de tienda sembrada (semilla-semana.cjs) se imprime el reporte de verdad, a PDF
 * y sin «Gráficos de fondo», y se comprueba que:
 *  - en pantalla la página queda igual: la hoja existe pero no se ve ni ocupa lugar;
 *  - al imprimir sale solo la hoja; la primera cabe en una hoja de papel carta y lo demás empieza
 *    en la siguiente; el naranja de la marca sale en el papel;
 *  - cada cifra de la primera hoja es la que da sumar los tickets uno por uno, y cada tabla suma su total;
 *  - las tablas de las hojas siguientes dicen lo mismo que las de la pantalla;
 *  - un día sale por hora; un mes, por semana; un periodo largo, por mes; con una caja elegida, la de esa caja;
 *  - en inglés sale en inglés; los avisos de la pantalla (turno abierto, zona horaria) van en la hoja;
 *  - si la hoja de estilos o el módulo de la hoja no llegan, la página abre igual y se imprime como se ve.
 */
const fs = require('node:fs');
const zlib = require('node:zlib');
const c = require('./comun.cjs');
const { TIENDA, SEMANA, MES, sembrarSemana } = require('./semilla-semana.cjs');

const OUT = c.SALIDA;
/** Lo que queda de una hoja carta con los márgenes de css/reporte-impreso.css (12, 15 y 11 mm), en px de CSS. */
const PAPEL = { ancho: 703, alto: 969 };
const NBSP = '\u00a0';

/** Páginas de un PDF (cuenta los objetos /Type /Page) y si son tamaño carta. */
function paginasPDF(pdf) {
  const texto = pdf.toString('latin1');
  return { paginas: (texto.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length, carta: /\/MediaBox\s*\[\s*0\s+0\s+612(\.0+)?\s+792(\.0+)?\s*\]/.test(texto) };
}

/** ¿El PDF rellena algo con este color? Se buscan sus componentes (0 a 1) seguidos de «rg» en lo que dibuja cada página. */
function pintaColor(pdf, [r, g, b]) {
  const cerca = (texto, valor) => Math.abs(Number(texto) - valor / 255) < 0.004;
  let desde = 0;
  for (;;) {
    const inicio = pdf.indexOf('stream', desde);
    if (inicio < 0) return false;
    const cuerpo = inicio + (pdf[inicio + 6] === 0x0d ? 8 : 7);
    const fin = pdf.indexOf('endstream', cuerpo);
    if (fin < 0) return false;
    desde = fin + 9;
    let dibujo;
    try {
      dibujo = zlib.inflateSync(pdf.subarray(cuerpo, fin)).toString('latin1');
    } catch {
      continue; // un flujo que no es de dibujo (una fuente, una imagen)
    }
    for (const m of dibujo.matchAll(/(\d*\.?\d+) (\d*\.?\d+) (\d*\.?\d+) rg/g)) {
      if (cerca(m[1], r) && cerca(m[2], g) && cerca(m[3], b)) return true;
    }
  }
}

/** «$1,234.56» o «-$4.99» → centavos enteros. */
function centavos(texto) {
  const m = /^(-?)\$([\d,]+)\.(\d\d)$/.exec(c.texto(texto));
  return m ? (m[1] ? -1 : 1) * (Number(m[2].replace(/,/g, '')) * 100 + Number(m[3])) : NaN;
}
/** «1,023» → 1023. */
const entero = (texto) => (/^[\d,]+$/.test(c.texto(texto)) ? Number(c.texto(texto).replace(/,/g, '')) : NaN);
/** «18.5 %» / «18.5%» → 185 décimas; vacío → 0. */
const decimas = (texto) => (c.texto(texto) ? Math.round(Number.parseFloat(texto) * 10) : 0);
const sumar = (lista, de) => lista.reduce((acc, x) => acc + de(x), 0);

/** Abre el reporte de un periodo y espera a que estén los datos y la hoja. */
async function abrirReporte(page, desde, hasta, { conHoja = true } = {}) {
  await page.goto(`${c.BASE}/reportes.html?desde=${desde}&hasta=${hasta}`);
  await page.waitForSelector('#contenido:not([hidden])');
  await page.waitForFunction((hoja) => !document.querySelector('.paneles').classList.contains('cargando-datos')
    && document.getElementById('k-total-detalle').textContent.trim() !== ''
    && (!hoja || document.querySelector('#contenido > .hoja-reporte')), conHoja, { timeout: 20000 });
}

/** Lo que dice la hoja (aunque no se vea): la primera hoja y las tablas de las siguientes. */
function leerHoja(page) {
  return page.evaluate(() => {
    const hoja = document.querySelector('#contenido > .hoja-reporte');
    if (!hoja) return null;
    const limpio = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
    const texto = (n) => (n ? limpio(n.textContent) : null);
    const celda = (td) => limpio([...td.childNodes].map((n) => n.textContent).join(' '));
    const titulo = (n) => {
      const nota = n.querySelector('.hoja-reporte__seccion-nota');
      return { titulo: limpio([...n.childNodes].filter((x) => x !== nota).map((x) => x.textContent).join(' ')), nota: texto(nota) };
    };
    const tabla = (sufijo, raiz) => {
      const t = raiz.querySelector(`.hoja-reporte__tabla--${sufijo}`);
      if (!t) return null;
      const cabeza = [...t.tHead.rows[0].cells];
      return {
        ...titulo(cabeza[0]),
        columnas: cabeza.slice(1).filter((th) => !th.classList.contains('hoja-reporte__celda-barra')).map((th) => limpio(th.textContent)),
        vacia: t.parentElement.classList.contains('hoja-reporte__vacia') ? texto(t.parentElement.querySelector('.hoja-reporte__nota')) : null,
        filas: [...t.tBodies[0].rows].map((tr) => ({
          total: tr.classList.contains('hoja-reporte__total'),
          fuerte: tr.classList.contains('hoja-reporte__fuerte'),
          celdas: [...tr.cells].filter((td) => !td.classList.contains('hoja-reporte__celda-barra')).map(celda),
          barra: tr.querySelector('.hoja-reporte__barra') ? Number.parseFloat(tr.querySelector('.hoja-reporte__barra').style.width) : 0,
        })),
      };
    };
    const frente = hoja.querySelector('.hoja-reporte__portada');
    const detalle = hoja.querySelector('.hoja-reporte__detalle');
    const control = detalle.querySelector('.hoja-reporte__control');
    return {
      cuantas: document.querySelectorAll('.hoja-reporte').length,
      conMarca: document.getElementById('contenido').classList.contains('reporte--con-hoja'),
      aire: Number(frente.style.getPropertyValue('--hr-aire') || '1'),
      marca: texto(frente.querySelector('.hoja-reporte__marca')),
      titulo: texto(frente.querySelector('.hoja-reporte__titulo')),
      periodo: texto(frente.querySelector('.hoja-reporte__periodo')),
      frase: texto(frente.querySelector('.hoja-reporte__frase')),
      avisos: [...frente.querySelectorAll('.hoja-reporte__aviso')].map(texto),
      fichas: [...frente.querySelectorAll('.hoja-reporte__ficha')].map((f) => ({
        clave: f.dataset.ficha, etiqueta: texto(f.querySelector('span')), valor: texto(f.querySelector('strong')), heroe: f.classList.contains('hoja-reporte__ficha--heroe'),
      })),
      suma: tabla('suma', frente),
      pagos: tabla('pagos', frente),
      tramos: tabla('periodo', frente),
      personas: tabla('personas', frente),
      correcciones: tabla('correcciones', frente),
      notaMontos: texto(frente.querySelector('.hoja-reporte__bloque .hoja-reporte__nota')),
      notasTitulo: texto(frente.querySelector('.hoja-reporte__notas strong')),
      notas: [...frente.querySelectorAll('.hoja-reporte__notas p')].map(texto),
      fuente: texto(frente.querySelector('.hoja-reporte__pie span')),
      impreso: texto(frente.querySelector('.hoja-reporte__impreso')),
      impuestos: tabla('impuestos', detalle),
      cajas: tabla('cajas', detalle),
      productos: tabla('productos', detalle),
      deptos: tabla('deptos', detalle),
      control: { ...titulo(control.querySelector('.hoja-reporte__seccion')), datos: [...control.querySelectorAll('.hoja-reporte__dato')].map((d) => [...d.children].map(texto)) },
      // Las secciones de las hojas siguientes, en el orden en que salen (el título sin su nota).
      secciones: [...detalle.querySelectorAll('.hoja-reporte__seccion')].map((n) => titulo(n).titulo),
    };
  });
}

/** Lo que dice la pantalla en las tablas que la hoja repite. */
function leerPantalla(page) {
  return page.evaluate(() => {
    const limpio = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
    const celda = (td) => limpio([...td.childNodes].map((n) => n.textContent).join(' '));
    const tabla = (id) => {
      const t = document.getElementById(id);
      return {
        columnas: [...t.tHead.rows[0].cells].map((th) => limpio(th.textContent)),
        filas: [...t.tBodies[0].rows].map((tr) => ({ total: tr.classList.contains('fila--total'), celdas: [...tr.cells].map(celda), numero: [...tr.cells].map((td) => td.classList.contains('num')) })),
      };
    };
    return {
      total: limpio(document.getElementById('k-total').textContent),
      impuestos: [...document.querySelectorAll('#lista-impuestos dt')].map((dt) => ({ celdas: [limpio(dt.textContent), limpio(dt.nextElementSibling.textContent)], fuerte: Boolean(dt.nextElementSibling.querySelector('strong')) })),
      cajas: tabla('tabla-cajas'),
      productos: tabla('tabla-productos'),
      personas: tabla('tabla-personas'),
      deptos: tabla('tabla-deptos'),
      control: [...document.querySelectorAll('#datos-control .dato-bo')].map((d) => [...d.children].map((n) => limpio(n.textContent))),
    };
  });
}

/** Una cuenta de cuatro cifras o más lleva sus millares en la hoja («1454» en pantalla, «1,454» en papel); un código de barras, no. */
const comoEnPapel = (fila) => fila.celdas.map((x, i) => (fila.numero[i] && /^\d{4,}$/.test(x) ? Number(x).toLocaleString('en-CA') : x));
const mismasFilas = (deHoja, dePantalla) => JSON.stringify(deHoja.filas.map((f) => [f.total, f.celdas])) === JSON.stringify(dePantalla.filas.map((f) => [f.total, comoEnPapel(f)]));

/**
 * Lo que debe decir el reporte, sumando los tickets sembrados uno por uno (sin pasar por el
 * resumen de cada turno, que es de donde lo saca la página).
 */
function sumarTickets(sembrados, m, { desde, hasta, caja = null }) {
  const diaDe = (turno) => m.ticket.claveDia(new Date(turno.abiertoEn));
  const delPeriodo = sembrados.filter(({ turno }) => diaDe(turno) >= desde && diaDe(turno) <= hasta && (!caja || turno.cajaNombre === caja));
  const cerrados = delPeriodo.filter(({ turno }) => turno.estado === 'cerrado');
  const tickets = cerrados.flatMap((x) => x.ventas.map((v) => ({ ...v, diaTurno: diaDe(x.turno) })));
  const ventas = tickets.filter((v) => v.tipo === 'venta');
  const devueltos = tickets.filter((v) => v.tipo === 'devolucion');
  const grupos = (claveDe) => {
    const mapa = new Map();
    for (const v of tickets) {
      const g = mapa.get(claveDe(v)) ?? { clave: claveDe(v), tickets: 0, centavos: 0 };
      g.tickets += v.tipo === 'venta' ? 1 : 0;
      g.centavos += v.totalCentavos;
      mapa.set(claveDe(v), g);
    }
    return [...mapa.values()];
  };
  return {
    turnosCerrados: cerrados.length,
    turnosAbiertos: delPeriodo.length - cerrados.length,
    tickets: ventas.length,
    total: sumar(tickets, (v) => v.totalCentavos),
    netas: sumar(tickets, (v) => v.baseGravadaCentavos + v.baseTasaCeroCentavos),
    gravado: sumar(tickets, (v) => v.baseGravadaCentavos),
    impuesto: sumar(tickets, (v) => v.impuestoCentavos),
    brutas: sumar(ventas, (v) => v.brutoCentavos),
    descuentos: sumar(ventas, (v) => v.descuentoLineasCentavos + v.descuentoTicketCentavos),
    devueltoSinImpuesto: -sumar(devueltos, (v) => v.subtotalCentavos),
    devueltoConImpuesto: -sumar(devueltos, (v) => v.totalCentavos),
    devoluciones: devueltos.length,
    porMetodo: Object.fromEntries(m.ticket.METODOS_PAGO.map((metodo) => [metodo, sumar(tickets, (v) => v.porMetodo[metodo])])),
    anuladas: sumar(tickets, (v) => v.lineasAnuladas),
    anuladasCentavos: sumar(tickets, (v) => v.lineasAnuladasCentavos),
    canceladas: sumar(cerrados, (x) => x.turno.resumen.cancelaciones),
    canceladasCentavos: sumar(cerrados, (x) => x.turno.resumen.cancelacionesCentavos),
    porDia: new Map(grupos((v) => v.diaTurno).map((g) => [g.clave, g])),
    porHora: new Map(grupos((v) => new Date(v.fecha).getHours()).map((g) => [g.clave, g])),
    porPersona: grupos((v) => v.cajeroNombre).sort((a, b) => b.centavos - a.centavos),
  };
}

/** ¿Los tramos de la hoja (día, hora, semana o mes) suman el total y llevan bien sus partes y barras? */
function tramosBien(tramos, total, tickets) {
  const filas = tramos.filas.filter((f) => !f.total);
  const montos = filas.map((f) => centavos(f.celdas[2]));
  const mayor = Math.max(0, ...montos);
  const renglonTotal = tramos.filas.at(-1);
  return {
    suman: sumar(montos, (x) => x) === total && sumar(filas, (f) => entero(f.celdas[1])) === tickets,
    total: renglonTotal.total && centavos(renglonTotal.celdas[2]) === total && entero(renglonTotal.celdas[1]) === tickets,
    partes: total > 0 ? sumar(filas, (f) => decimas(f.celdas[3])) === 1000 && filas.every((f, i) => Math.abs(decimas(f.celdas[3]) - (Math.max(0, montos[i]) / total) * 1000) < 1.01) : filas.every((f) => f.celdas[3] === ''),
    barras: filas.every((f, i) => (montos[i] > 0 ? Math.abs(f.barra - (montos[i] / mayor) * 100) <= 0.06 : f.barra === 0)),
  };
}

/** El PDF que saldría de la impresora (sin fondos, como viene Chrome), con la hoja recién rehecha como al imprimir. */
async function imprimir(page, { sin = '' } = {}) {
  const estilo = sin ? await page.addStyleTag({ content: `@media print { ${sin} { display: none !important; } }` }) : null;
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const pdf = await page.pdf({ preferCSSPageSize: true });
  if (estilo) await estilo.evaluate((n) => n.remove());
  return pdf;
}

/** Imprime el reporte entero, solo su primera hoja y solo las siguientes: así se sabe en cuántas hojas sale cada parte. */
async function hojasDe(page, nombre) {
  const entero = await imprimir(page);
  fs.writeFileSync(`${OUT}/${nombre}.pdf`, entero);
  const frente = paginasPDF(await imprimir(page, { sin: '.hoja-reporte__detalle' })).paginas;
  const detalle = paginasPDF(await imprimir(page, { sin: '.hoja-reporte__portada' })).paginas;
  // El naranja de la marca (#e8791d) y el fondo suave de los recuadros (#fbf1e6), que solo se usa de fondo.
  return { ...paginasPDF(entero), frente, detalle, naranja: pintaColor(entero, [0xe8, 0x79, 0x1d]), fondos: pintaColor(entero, [0xfb, 0xf1, 0xe6]) };
}
const unaHojaAlFrente = (h) => h.carta && h.frente === 1 && h.detalle >= 1 && h.paginas === 1 + h.detalle;

/** Cómo queda la hoja con el ancho y el alto del papel: qué se ve, cuánto mide y si algo se sale. */
async function medirEnPapel(page) {
  await page.setViewportSize({ width: PAPEL.ancho, height: PAPEL.alto });
  await page.emulateMedia({ media: 'print' });
  const medidas = await page.evaluate(() => {
    const contenido = document.getElementById('contenido');
    const hoja = contenido.querySelector(':scope > .hoja-reporte');
    const seVe = (n) => getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().height > 0;
    const nombre = (n) => `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}${n.classList.length ? `.${[...n.classList].join('.')}` : ''}`;
    const frente = hoja?.querySelector('.hoja-reporte__portada');
    const caja = hoja?.getBoundingClientRect();
    return {
      deMain: [...contenido.children].filter(seVe).map(nombre),
      deBody: [...document.body.children].filter((n) => n !== contenido && !['SCRIPT', 'STYLE', 'LINK'].includes(n.tagName) && seVe(n)).map(nombre),
      frente: frente ? Math.round(frente.getBoundingClientRect().height) : null,
      // Lo que mide el contenido de la primera hoja sin estirarla hasta el pie.
      contenidoFrente: frente ? Math.round([...frente.children].filter((n) => !n.classList.contains('hoja-reporte__pie')).reduce((acc, n) => Math.max(acc, n.getBoundingClientRect().bottom), 0) - frente.getBoundingClientRect().top) : null,
      desborde: hoja ? hoja.scrollWidth - hoja.clientWidth : null,
      fuera: hoja ? [...hoja.querySelectorAll('td, th, .hoja-reporte__ficha, .hoja-reporte__dato, .hoja-reporte__notas, p, h2')]
        .filter((n) => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > caja.right + 0.5 || n.getBoundingClientRect().left < caja.left - 0.5)
        .map((n) => `${nombre(n)}: ${n.textContent.trim().slice(0, 30)}`) : [],
      naranja: hoja ? getComputedStyle(hoja.querySelector('.hoja-reporte__ficha--heroe')).backgroundColor : null,
      barra: hoja?.querySelector('.hoja-reporte__barra') ? getComputedStyle(hoja.querySelector('.hoja-reporte__barra')).backgroundColor : null,
      seccion: hoja ? getComputedStyle(hoja.querySelector('.hoja-reporte__seccion')).color : null,
    };
  });
  return medidas;
}
/** Quita la emulación (con media: 'screen' también el PDF saldría como la pantalla). */
async function volverAPantalla(page) {
  await page.emulateMedia({ media: null });
  await page.setViewportSize({ width: 1280, height: 820 });
}

(async () => {
  const v = c.verificador('reporte');
  const { m, semana, mes } = await sembrarSemana();
  const sembrados = [...semana, ...mes];
  const dinero = m.ticket.formatearMonto;
  const browser = await c.abrirNavegador();
  const { page, errores } = await c.nuevaPagina(browser);
  await c.entrar(page, c.ADMIN.correo, c.ADMIN.contrasena);

  // ---- 1) la semana, en pantalla: todo igual, la hoja está pero no se ve
  await abrirReporte(page, SEMANA.desde, SEMANA.hasta);
  const e = sumarTickets(sembrados, m, SEMANA);
  const pantalla = await leerPantalla(page);
  v.ok('la semana sembrada: 24 turnos cerrados y uno abierto, miles de tickets', e.turnosCerrados === 24 && e.turnosAbiertos === 1 && e.tickets > 2500 && e.devoluciones > 5, JSON.stringify({ turnos: e.turnosCerrados, tickets: e.tickets, total: e.total }));
  v.ok('la pantalla suma lo mismo que los tickets uno por uno', pantalla.total === dinero(e.total), `${pantalla.total} vs ${dinero(e.total)}`);
  const enPantalla = await page.evaluate(() => {
    const contenido = document.getElementById('contenido');
    const hoja = contenido.querySelector(':scope > .hoja-reporte');
    const medir = () => ({ alto: document.documentElement.scrollHeight, ancho: document.documentElement.scrollWidth, paneles: Math.round(document.querySelector('.paneles').getBoundingClientRect().bottom + window.scrollY) });
    const con = medir();
    const hueco = document.createComment('hoja');
    hoja.replaceWith(hueco);
    contenido.classList.remove('reporte--con-hoja');
    const sin = medir();
    hueco.replaceWith(hoja);
    contenido.classList.add('reporte--con-hoja');
    return {
      display: getComputedStyle(hoja).display, oculta: hoja.hidden, ultima: contenido.lastElementChild === hoja, igual: JSON.stringify(con) === JSON.stringify(sin), con, sin,
      midiendo: hoja.classList.contains('hoja-reporte--midiendo'),
      visibles: [...contenido.children].filter((n) => n !== hoja && getComputedStyle(n).display !== 'none').length,
    };
  });
  v.ok('en pantalla la hoja no se ve ni ocupa lugar: la página mide lo mismo con ella que sin ella',
    enPantalla.display === 'none' && enPantalla.oculta && enPantalla.ultima && enPantalla.igual && !enPantalla.midiendo && enPantalla.visibles >= 3, JSON.stringify(enPantalla));
  await page.screenshot({ path: `${OUT}/reporte-pantalla.png`, fullPage: true });

  // ---- 2) la primera hoja: cada cifra, contra los tickets
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const h = await leerHoja(page);
  const tasaDelTotal = Math.round((e.total * 1300) / 10000);
  v.ok('encabezado: la tienda, «Reporte semanal de ventas» y las fechas de la semana',
    h.cuantas === 1 && h.conMarca && h.marca === TIENDA.nombre && h.titulo === 'Reporte semanal de ventas' && h.periodo === 'Del 1 al 7 de noviembre de 2026', JSON.stringify([h.marca, h.titulo, h.periodo]));
  const enteros = m.ticket.repartirProporcional(100, m.ticket.METODOS_PAGO.map((metodo) => Math.max(0, e.porMetodo[metodo])));
  const fraseEsperada = `La tienda vendió ${dinero(e.total)} con impuesto, en ${e.tickets.toLocaleString('en-CA')} ventas. Los clientes pagaron cerca de un ${enteros[0]}${NBSP}% en efectivo, un ${enteros[1]}${NBSP}% con débito y un ${enteros[2]}${NBSP}% con crédito.`;
  v.ok('la frase dice lo vendido, en cuántas ventas y cómo se pagó', h.frase === c.texto(fraseEsperada), `${h.frase} vs ${c.texto(fraseEsperada)}`);
  v.ok('avisa del turno que sigue abierto', h.avisos.length === 1 && h.avisos[0] === 'Un turno del periodo sigue abierto y todavía no entra en el reporte: se suma cuando se cierre.', JSON.stringify(h.avisos));
  v.ok('los cuatro recuadros: total (el principal), ventas netas, 13 % del total y venta promedio sin impuesto',
    JSON.stringify(h.fichas.map((f) => [f.clave, f.etiqueta, f.valor, f.heroe])) === JSON.stringify([
      ['total', 'Total con impuesto', dinero(e.total), true],
      ['netas', 'Ventas netas, sin impuesto', dinero(e.netas), false],
      ['tasa', '13 % del total con impuesto', dinero(tasaDelTotal), false],
      ['promedio', 'Venta promedio, sin impuesto', dinero(Math.round((e.netas + e.devueltoSinImpuesto) / e.tickets)), false],
    ]), JSON.stringify(h.fichas));
  v.ok('«Cómo se llega al total»: ventas − descuentos − devoluciones = ventas netas; + HST = total',
    h.suma.titulo === 'Cómo se llega al total' && JSON.stringify(h.suma.filas.map((f) => f.celdas)) === JSON.stringify([
      ['Ventas', dinero(e.brutas)], ['Descuentos', dinero(-e.descuentos)], ['Devoluciones (sin impuesto)', dinero(-e.devueltoSinImpuesto)],
      ['Ventas netas', dinero(e.netas)], ['HST cobrado', dinero(e.impuesto)], ['Total con impuesto', dinero(e.total)],
    ]) && h.suma.filas.at(-1).total && e.brutas - e.descuentos - e.devueltoSinImpuesto === e.netas && e.netas + e.impuesto === e.total, JSON.stringify(h.suma.filas.map((f) => f.celdas)));
  const cobrado = sumar(Object.values(e.porMetodo), (x) => x);
  v.ok('formas de pago: efectivo, débito y crédito con su monto; las partes suman 100.0 % y el total es lo cobrado',
    h.pagos.titulo === 'Formas de pago' && JSON.stringify(h.pagos.columnas) === JSON.stringify(['Monto', 'Parte'])
    && JSON.stringify(h.pagos.filas.map((f) => f.celdas.slice(0, 2))) === JSON.stringify([
      ['Efectivo', dinero(e.porMetodo.efectivo)], ['Débito', dinero(e.porMetodo.debito)], ['Crédito', dinero(e.porMetodo.credito)], ['Total cobrado', dinero(cobrado)],
    ]) && sumar(h.pagos.filas, (f) => decimas(f.celdas[2])) === 1000 && h.pagos.filas.at(-1).total, JSON.stringify(h.pagos.filas.map((f) => f.celdas)));
  const dias = h.tramos.filas.filter((f) => !f.total);
  const diasEsperados = [...e.porDia.values()].sort((a, b) => a.clave.localeCompare(b.clave));
  const tramosSemana = tramosBien(h.tramos, e.total, e.tickets);
  v.ok('«Ventas por día»: los siete días con sus tickets y lo vendido, como los tickets',
    h.tramos.titulo === 'Ventas por día' && JSON.stringify(h.tramos.columnas) === JSON.stringify(['Tickets/clientes', 'Vendido', 'Parte']) && dias.length === 7
    && /^Domingo, 1 nov\.?$/.test(dias[0].celdas[0]) && /^Sábado, 7 nov\.?$/.test(dias[6].celdas[0])
    && dias.every((f, i) => entero(f.celdas[1]) === diasEsperados[i].tickets && centavos(f.celdas[2]) === diasEsperados[i].centavos), JSON.stringify(dias.map((f) => f.celdas)));
  v.ok('los días suman el total, las partes dan 100.0 % y cada barra mide lo que su día frente al mejor día',
    tramosSemana.suman && tramosSemana.total && tramosSemana.partes && tramosSemana.barras && dias.filter((f) => f.barra === 100).length === 1 && h.notaMontos === 'Lo vendido incluye el impuesto.', JSON.stringify({ tramosSemana, barras: dias.map((f) => f.barra) }));
  v.ok('«Ventas por persona»: de quien más vendió a quien menos, y el total del reporte',
    h.personas.titulo === 'Ventas por persona' && JSON.stringify(h.personas.filas.map((f) => f.celdas)) === JSON.stringify([
      ...e.porPersona.map((g) => [g.clave, g.tickets.toLocaleString('en-CA'), dinero(g.centavos)]), ['Total', e.tickets.toLocaleString('en-CA'), dinero(e.total)],
    ]) && e.porPersona.length === 6, JSON.stringify(h.personas.filas.map((f) => f.celdas)));
  // Cada ticket de venta es un cliente atendido: el conteo va rotulado así donde el reporte lo enseña, en la pantalla y en el papel.
  const rotulos = await page.evaluate(() => ({
    recuadro: document.getElementById('k-tickets').closest('.kpi').querySelector('.kpi__etiqueta').textContent.trim(),
    valor: document.getElementById('k-tickets').textContent.trim(),
    dias: document.getElementById('tabla-dias').tHead.rows[0].cells[2].textContent.trim(),
  }));
  v.ok('los tickets de venta del periodo van rotulados «Tickets/clientes»: en la pantalla (recuadro y tablas) y en el papel (por día, por persona y por caja)',
    rotulos.recuadro === 'Tickets/clientes' && entero(rotulos.valor) === e.tickets && rotulos.dias === 'Tickets/clientes'
    && pantalla.personas.columnas[3] === 'Tickets/clientes' && pantalla.cajas.columnas[2] === 'Tickets/clientes'
    && h.personas.columnas[0] === 'Tickets/clientes' && h.cajas.columnas[1] === 'Tickets/clientes' && entero(h.tramos.filas.at(-1).celdas[1]) === e.tickets,
    JSON.stringify({ rotulos, pantalla: [pantalla.personas.columnas, pantalla.cajas.columnas], hoja: [h.tramos.columnas, h.personas.columnas, h.cajas.columnas], total: h.tramos.filas.at(-1).celdas }));
  v.ok('«Correcciones»: líneas anuladas, tickets cancelados y devoluciones',
    h.correcciones.titulo === 'Correcciones' && JSON.stringify(h.correcciones.filas.map((f) => f.celdas)) === JSON.stringify([
      ['Líneas anuladas', String(e.anuladas), dinero(e.anuladasCentavos)], ['Tickets cancelados', String(e.canceladas), dinero(e.canceladasCentavos)], ['Devoluciones (con impuesto)', String(e.devoluciones), dinero(e.devueltoConImpuesto)],
    ]) && e.anuladas > 0 && e.canceladas > 0, JSON.stringify(h.correcciones.filas.map((f) => f.celdas)));
  v.ok('«Ten en cuenta»: de dónde sale el HST, qué son las correcciones y el redondeo del efectivo',
    h.notasTitulo === 'Ten en cuenta' && h.notas.length === 3
    && h.notas[0] === `Se cobraron ${dinero(e.impuesto)} de HST: el 13 % sobre ${dinero(e.gravado)} de artículos gravados solamente. El recuadro «13 % del total con impuesto» es un cálculo sobre el total completo, no el impuesto cobrado.`
    && /^Las líneas anuladas y los tickets cancelados van como información/.test(h.notas[1])
    && h.notas[2] === `El total cobrado (${dinero(cobrado)}) es ${dinero(Math.abs(cobrado - e.total))} ${cobrado > e.total ? 'más' : 'menos'} que el total con impuesto (${dinero(e.total)}): el efectivo se redondea a 5 centavos.`, JSON.stringify(h.notas));
  v.ok('al pie: de dónde salen los datos y cuándo se imprimió',
    h.fuente === 'Fuente: Águila POS, 24 turnos cerrados del 2026-11-01 al 2026-11-07.' && /^Impreso el \d{4}-\d\d-\d\d a las \d\d:\d\d [ap]\.m\.$/.test(h.impreso), `${h.fuente} · ${h.impreso}`);

  // ---- 3) las hojas siguientes: lo mismo que la pantalla
  v.ok('«Impuestos»: los mismos renglones que la pantalla, con el HST cobrado resaltado',
    h.impuestos.titulo === 'Impuestos' && h.impuestos.nota === 'Para la contabilidad' && pantalla.impuestos.length === 7
    && JSON.stringify(h.impuestos.filas.map((f) => [f.celdas, f.fuerte])) === JSON.stringify(pantalla.impuestos.map((f) => [f.celdas, f.fuerte]))
    && h.impuestos.filas.filter((f) => f.fuerte).length === 1 && h.impuestos.filas.find((f) => f.fuerte).celdas[0] === 'HST cobrado', JSON.stringify(h.impuestos.filas.map((f) => f.celdas)));
  v.ok('«Por caja»: las tres cajas como en la pantalla', h.cajas.titulo === 'Por caja' && JSON.stringify(h.cajas.columnas) === JSON.stringify(pantalla.cajas.columnas.slice(1)) && h.cajas.filas.length === 3 && mismasFilas(h.cajas, pantalla.cajas), JSON.stringify(h.cajas.filas.map((f) => f.celdas)));
  v.ok('«Productos más vendidos»: los 25 de la pantalla, con su código, cantidad y venta neta',
    h.productos.titulo === 'Productos más vendidos' && h.productos.nota === 'Por venta neta, sin impuesto' && JSON.stringify(h.productos.columnas) === JSON.stringify(pantalla.productos.columnas.slice(2))
    && h.productos.filas.length === 25 && mismasFilas(h.productos, pantalla.productos), JSON.stringify(h.productos.filas.slice(0, 2).map((f) => f.celdas)));
  // Lo que se pidió conservar, y nada más: la tabla por persona con horas y diferencias de efectivo sigue en la pantalla, no en el papel.
  const textoDetalle = await page.evaluate(() => document.querySelector('#contenido > .hoja-reporte .hoja-reporte__detalle').textContent);
  v.ok('las hojas siguientes llevan las cinco secciones que se conservan, y no la tabla de horas por persona',
    JSON.stringify(h.secciones) === JSON.stringify(['Impuestos', 'Por caja', 'Productos más vendidos', 'Venta libre por departamento', 'Control'])
    && pantalla.personas.filas.length === 7 && /\d+ h \d\d min/.test(pantalla.personas.filas[0].celdas[2]) && !/\d+ h \d\d min/.test(textoDetalle) && !textoDetalle.includes('100123'),
    JSON.stringify(h.secciones));
  const netosDepto = h.deptos.filas.map((f) => centavos(f.celdas[2]));
  v.ok('«Venta libre por departamento»: como en la pantalla, con una barra por departamento',
    h.deptos.titulo === 'Venta libre por departamento' && h.deptos.filas.length === 6 && mismasFilas(h.deptos, pantalla.deptos)
    && h.deptos.filas.every((f, i) => Math.abs(f.barra - (netosDepto[i] / Math.max(...netosDepto)) * 100) <= 0.06), JSON.stringify(h.deptos.filas.map((f) => [f.celdas, f.barra])));
  v.ok('«Control»: los doce datos de la pantalla', h.control.titulo === 'Control' && h.control.nota === 'Lo que conviene revisar' && h.control.datos.length === 12 && JSON.stringify(h.control.datos) === JSON.stringify(pantalla.control), JSON.stringify(h.control.datos));

  // ---- 4) impresa de verdad: solo la hoja, la primera en una hoja carta, con el naranja de la marca
  const contador = await page.evaluate(() => {
    window.__antes = 0;
    window.addEventListener('beforeprint', () => { window.__antes += 1; });
    return document.querySelector('#contenido > .hoja-reporte').dataset.vista = 'anterior';
  });
  const pdfSemana = await hojasDe(page, 'reporte-semana');
  const trasImprimir = await page.evaluate(() => ({ antes: window.__antes, rehecha: document.querySelector('#contenido > .hoja-reporte').dataset.vista !== 'anterior', cuantas: document.querySelectorAll('.hoja-reporte').length }));
  v.ok('al imprimir la hoja se rehace (hora y avisos al día) y sigue habiendo una sola', contador === 'anterior' && trasImprimir.antes >= 3 && trasImprimir.rehecha && trasImprimir.cuantas === 1, JSON.stringify(trasImprimir));
  v.ok('el PDF es tamaño carta: la primera hoja ocupa una hoja de papel y las tablas empiezan en la siguiente', unaHojaAlFrente(pdfSemana) && pdfSemana.paginas === 3, JSON.stringify(pdfSemana));
  v.ok('el naranja de la marca y los fondos de los recuadros salen en el papel aunque no se marque «Gráficos de fondo»', pdfSemana.naranja && pdfSemana.fondos, JSON.stringify(pdfSemana));
  // Si la última impresión de esa computadora fue en horizontal, la hoja no sale acostada: manda la orientación de la página.
  const acostado = paginasPDF(await page.pdf({ preferCSSPageSize: true, landscape: true }));
  v.ok('aunque la impresora venga en horizontal, el reporte sale en vertical y en las mismas hojas', acostado.carta && acostado.paginas === pdfSemana.paginas, JSON.stringify(acostado));
  const papel = await medirEnPapel(page);
  v.ok('al imprimir sale solo la hoja: ni el menú, ni los filtros, ni las tablas de la pantalla',
    JSON.stringify(papel.deMain) === JSON.stringify(['section.hoja-reporte']) && papel.deBody.length === 0, JSON.stringify({ deMain: papel.deMain, deBody: papel.deBody }));
  v.ok('la primera hoja llena la hoja de papel (la fuente queda al pie) y su contenido cabe con margen', papel.frente === PAPEL.alto && papel.contenidoFrente <= PAPEL.alto - 20 && h.aire > 0 && h.aire <= 1, JSON.stringify({ frente: papel.frente, contenido: papel.contenidoFrente, aire: h.aire }));
  v.ok('nada se sale del ancho del papel ni queda recortado', papel.desborde <= 0 && papel.fuera.length === 0, JSON.stringify({ desborde: papel.desborde, fuera: papel.fuera }));
  v.ok('el naranja es el de la marca: recuadro principal y barras #e8791d, títulos #c4620f',
    papel.naranja === 'rgb(232, 121, 29)' && papel.barra === 'rgb(232, 121, 29)' && papel.seccion === 'rgb(196, 98, 15)', JSON.stringify([papel.naranja, papel.barra, papel.seccion]));
  await page.screenshot({ path: `${OUT}/reporte-hoja.png`, fullPage: true });
  await volverAPantalla(page);

  // ---- 5) con una caja elegida: el reporte de esa caja
  await page.selectOption('#f-caja', { label: 'Caja 2' });
  await page.waitForFunction(() => /Caja 2/.test(document.querySelector('#contenido > .hoja-reporte .hoja-reporte__marca')?.textContent ?? ''), null, { timeout: 10000 });
  const e2 = sumarTickets(sembrados, m, { ...SEMANA, caja: 'Caja 2' });
  const h2 = await leerHoja(page);
  v.ok('con «Caja 2» elegida, la hoja es la de esa caja: encabezado, frase, total y sus personas',
    h2.cuantas === 1 && h2.marca === `${TIENDA.nombre} · Caja 2` && h2.frase.startsWith(`Caja 2 vendió ${dinero(e2.total)} con impuesto, en ${e2.tickets.toLocaleString('en-CA')} ventas.`)
    && h2.fichas[0].valor === dinero(e2.total) && e2.total > 0 && e2.total < e.total && centavos(h2.personas.filas.at(-1).celdas[2]) === e2.total && h2.personas.filas.length === e2.porPersona.length + 1
    && h2.avisos.length === 0 && h2.fuente === 'Fuente: Águila POS, 7 turnos cerrados del 2026-11-01 al 2026-11-07.' && h2.cajas.filas.length === 1, JSON.stringify([h2.marca, h2.frase, h2.fuente]));
  const tramosCaja = tramosBien(h2.tramos, e2.total, e2.tickets);
  v.ok('y sus días suman su total', tramosCaja.suman && tramosCaja.total && tramosCaja.partes && tramosCaja.barras, JSON.stringify(tramosCaja));
  await page.selectOption('#f-caja', '');

  // ---- 6) un solo día: por hora
  const VIERNES = '2026-11-06';
  await abrirReporte(page, VIERNES, VIERNES);
  const eDia = sumarTickets(sembrados, m, { desde: VIERNES, hasta: VIERNES });
  const hDia = await leerHoja(page);
  const horas = hDia.tramos.filas.filter((f) => !f.total);
  const [primera, ultima] = [Math.min(...eDia.porHora.keys()), Math.max(...eDia.porHora.keys())];
  const tramosDia = tramosBien(hDia.tramos, eDia.total, eDia.tickets);
  v.ok('un día: «Reporte de ventas del día», con su fecha, y las ventas por hora de la primera a la última con movimiento',
    hDia.titulo === 'Reporte de ventas del día' && hDia.periodo === 'Viernes, 6 de noviembre de 2026' && hDia.tramos.titulo === 'Ventas por hora'
    && horas.length === ultima - primera + 1 && horas[0].celdas[0] === '08:00 a.m.' && /^\d\d:00 p\.m\.$/.test(horas.at(-1).celdas[0])
    && horas.every((f, i) => entero(f.celdas[1]) === (eDia.porHora.get(primera + i)?.tickets ?? 0) && centavos(f.celdas[2]) === (eDia.porHora.get(primera + i)?.centavos ?? 0)), JSON.stringify(horas.map((f) => f.celdas)));
  v.ok('las horas suman el total del día', tramosDia.suman && tramosDia.total && tramosDia.partes && tramosDia.barras && hDia.fichas[0].valor === dinero(eDia.total) && eDia.total > 0, JSON.stringify(tramosDia));
  const pdfDia = await hojasDe(page, 'reporte-dia');
  v.ok('el día también sale con la primera hoja en una hoja de papel', unaHojaAlFrente(pdfDia), JSON.stringify(pdfDia));

  // ---- 7) dos semanas: catorce renglones y sigue cabiendo
  await abrirReporte(page, '2026-10-25', SEMANA.hasta);
  const e14 = sumarTickets(sembrados, m, { desde: '2026-10-25', hasta: SEMANA.hasta });
  const h14 = await leerHoja(page);
  const tramos14 = tramosBien(h14.tramos, e14.total, e14.tickets);
  const pdf14 = await hojasDe(page, 'reporte-14-dias');
  v.ok('catorce días van día por día, suman el total y la primera hoja se aprieta lo justo para caber en una',
    h14.titulo === 'Reporte de ventas' && h14.periodo === 'Del 25 de octubre al 7 de noviembre de 2026' && h14.tramos.titulo === 'Ventas por día' && h14.tramos.filas.length === 15
    && tramos14.suman && tramos14.total && tramos14.partes && tramos14.barras && unaHojaAlFrente(pdf14) && h14.aire >= 0 && h14.aire < 1, JSON.stringify({ tramos14, pdf14, aire: h14.aire }));

  // ---- 8) un mes entero: por semana
  await abrirReporte(page, MES.desde, MES.hasta);
  const eMes = sumarTickets(sembrados, m, MES);
  const hMes = await leerHoja(page);
  const semanas = hMes.tramos.filas.filter((f) => !f.total);
  const tramosMes = tramosBien(hMes.tramos, eMes.total, eMes.tickets);
  v.ok('un mes entero: «Reporte mensual de ventas» con las ventas por semana (de domingo a sábado)',
    hMes.titulo === 'Reporte mensual de ventas' && hMes.periodo === 'Del 1 al 31 de octubre de 2026' && hMes.tramos.titulo === 'Ventas por semana'
    && JSON.stringify(semanas.map((f) => f.celdas[0].replace(/\./g, ''))) === JSON.stringify(['1 al 3 de oct', '4 al 10 de oct', '11 al 17 de oct', '18 al 24 de oct', '25 al 31 de oct'])
    && tramosMes.suman && tramosMes.total && tramosMes.partes && tramosMes.barras && hMes.fichas[0].valor === dinero(eMes.total) && eMes.turnosCerrados === 31 && hMes.avisos.length === 0, JSON.stringify(semanas.map((f) => f.celdas)));
  const pdfMes = await hojasDe(page, 'reporte-mes');
  v.ok('el mes sale con la primera hoja en una hoja de papel', unaHojaAlFrente(pdfMes), JSON.stringify(pdfMes));

  // ---- 9) un periodo largo: por mes
  await abrirReporte(page, '2026-08-01', SEMANA.hasta);
  const eLargo = sumarTickets(sembrados, m, { desde: '2026-08-01', hasta: SEMANA.hasta });
  const hLargo = await leerHoja(page);
  const meses = hLargo.tramos.filas.filter((f) => !f.total);
  const tramosLargo = tramosBien(hLargo.tramos, eLargo.total, eLargo.tickets);
  v.ok('más de 98 días: las ventas por mes, también los meses sin ventas, y suman el total',
    hLargo.titulo === 'Reporte de ventas' && hLargo.periodo === 'Del 1 de agosto al 7 de noviembre de 2026' && hLargo.tramos.titulo === 'Ventas por mes'
    && JSON.stringify(meses.map((f) => f.celdas[0])) === JSON.stringify(['Agosto de 2026', 'Septiembre de 2026', 'Octubre de 2026', 'Noviembre de 2026'])
    && centavos(meses[0].celdas[2]) === 0 && centavos(meses[2].celdas[2]) === eMes.total && centavos(meses[3].celdas[2]) === e.total
    && tramosLargo.suman && tramosLargo.total && tramosLargo.partes && tramosLargo.barras && eLargo.total === e.total + eMes.total, JSON.stringify(meses.map((f) => f.celdas)));

  // ---- 10) un periodo sin ventas
  await abrirReporte(page, '2026-09-01', '2026-09-07');
  const hVacio = await leerHoja(page);
  const pdfVacio = await hojasDe(page, 'reporte-sin-ventas');
  v.ok('sin ventas: la hoja lo dice, sale en ceros, sin promedio ni notas, y cada tabla vacía dice que no hay datos',
    hVacio.frase === 'No hay ventas de turnos cerrados en este periodo.' && JSON.stringify(hVacio.fichas.map((f) => f.valor)) === JSON.stringify(['$0.00', '$0.00', '$0.00', '—'])
    && hVacio.notas.length === 0 && hVacio.notasTitulo === null && hVacio.personas.filas.length === 1 && hVacio.tramos.filas.length === 8
    && hVacio.fuente === 'Fuente: Águila POS, 0 turnos cerrados del 2026-09-01 al 2026-09-07.'
    && [hVacio.cajas, hVacio.productos, hVacio.deptos].every((t) => t.filas.length === 0 && Boolean(t.vacia)) && hVacio.deptos.vacia === 'Sin ventas por departamento.'
    && hVacio.control.datos.length === 12 && unaHojaAlFrente(pdfVacio), JSON.stringify({ frase: hVacio.frase, vacias: [hVacio.cajas, hVacio.productos, hVacio.deptos].map((t) => t.vacia), pdfVacio }));
  // Aquí no hay barras ni avisos: lo único naranja es el fondo del recuadro principal.
  v.ok('el recuadro principal sale con su fondo naranja en el papel', pdfVacio.naranja && pdfVacio.fondos && hVacio.avisos.length === 0, JSON.stringify(pdfVacio));

  // ---- 11) en inglés
  await page.evaluate(() => localStorage.setItem('aguila.idioma', 'en'));
  await abrirReporte(page, SEMANA.desde, SEMANA.hasta);
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const en = await leerHoja(page);
  const enPantallaIngles = await leerPantalla(page);
  v.ok('en inglés: título, fechas, frase y aviso',
    en.titulo === 'Weekly Sales Report' && en.periodo === 'November 1 to 7, 2026' && en.marca === TIENDA.nombre
    && en.frase === `The store sold ${dinero(e.total)} including tax, across ${e.tickets.toLocaleString('en-CA')} sales. Customers paid about ${enteros[0]}% in cash, ${enteros[1]}% by debit and ${enteros[2]}% by credit.`
    && en.avisos[0] === 'One shift in this period is still open and is not in the report yet: it is added once it is closed.', JSON.stringify([en.titulo, en.periodo, en.frase, en.avisos]));
  v.ok('en inglés: recuadros y secciones de la primera hoja, con las mismas cifras',
    JSON.stringify(en.fichas.map((f) => f.etiqueta)) === JSON.stringify(['Total including tax', 'Net sales, before tax', '13% of total including tax', 'Average sale, before tax'])
    && JSON.stringify(en.fichas.map((f) => f.valor)) === JSON.stringify(h.fichas.map((f) => f.valor))
    && JSON.stringify([en.suma.titulo, en.pagos.titulo, en.tramos.titulo, en.personas.titulo, en.correcciones.titulo, en.notasTitulo]) === JSON.stringify(['How the Total Adds Up', 'Payment Methods', 'Sales by Day', 'Sales by Cashier', 'Corrections', 'Please note'])
    && JSON.stringify(en.suma.filas.map((f) => f.celdas[0])) === JSON.stringify(['Sales', 'Discounts', 'Returns (before tax)', 'Net sales', 'HST collected', 'Total including tax'])
    && JSON.stringify(en.pagos.filas.map((f) => f.celdas[0])) === JSON.stringify(['Cash', 'Debit', 'Credit', 'Total paid']) && JSON.stringify(en.pagos.columnas) === JSON.stringify(['Amount', 'Share'])
    && /^Sunday, Nov\.? 1$/.test(en.tramos.filas[0].celdas[0]) && en.tramos.filas[0].celdas[3] === h.tramos.filas[0].celdas[3].replace(' %', '%')
    && en.notas.length === 3 && en.notas[0].startsWith(`The registers collected ${dinero(e.impuesto)} of HST: 13% on ${dinero(e.gravado)} of taxable items only.`)
    && en.fuente === 'Source: Águila POS, 24 closed shifts from 2026-11-01 to 2026-11-07.' && /^Printed on \d{4}-\d\d-\d\d at \d\d:\d\d [AP]M$/.test(en.impreso) && en.notaMontos === 'Sold amounts include tax.',
    JSON.stringify([en.fichas.map((f) => f.etiqueta), en.suma.titulo, en.pagos.titulo, en.tramos.titulo, en.personas.titulo, en.fuente, en.impreso]));
  v.ok('en inglés: las hojas siguientes, como la pantalla en inglés',
    JSON.stringify([en.impuestos.nota, en.productos.nota, en.control.nota, ...en.secciones])
    === JSON.stringify(['For accounting', 'By net sales, before tax', 'Worth reviewing', 'Taxes', 'By Register', 'Best-Selling Products', 'Open-Price Sales by Department', 'Controls'])
    && mismasFilas(en.cajas, enPantallaIngles.cajas) && mismasFilas(en.productos, enPantallaIngles.productos) && mismasFilas(en.deptos, enPantallaIngles.deptos)
    && JSON.stringify(en.control.datos) === JSON.stringify(enPantallaIngles.control) && en.deptos.filas[0].celdas[0] === 'Meat',
    JSON.stringify([en.secciones, en.deptos.filas[0].celdas]));
  const rotuloIngles = await page.evaluate(() => document.getElementById('k-tickets').closest('.kpi').querySelector('.kpi__etiqueta').textContent.trim());
  v.ok('en inglés el conteo va rotulado «Tickets/customers», en la pantalla y en el papel',
    rotuloIngles === 'Tickets/customers' && JSON.stringify(en.tramos.columnas) === JSON.stringify(['Tickets/customers', 'Sold', 'Share'])
    && en.personas.columnas[0] === 'Tickets/customers' && en.cajas.columnas[1] === 'Tickets/customers'
    && enPantallaIngles.personas.columnas[3] === 'Tickets/customers' && enPantallaIngles.cajas.columnas[2] === 'Tickets/customers',
    JSON.stringify([rotuloIngles, en.tramos.columnas, en.personas.columnas, en.cajas.columnas, enPantallaIngles.personas.columnas, enPantallaIngles.cajas.columnas]));
  const enEspanol = (await page.evaluate(() => document.querySelector('#contenido > .hoja-reporte .hoja-reporte__portada').textContent)).match(/Ventas|Formas de pago|Fuente|Impreso|Ten en cuenta|impuesto|Vendido|Parte|turno|clientes/g) ?? [];
  v.ok('en inglés no queda nada en español en la primera hoja', enEspanol.length === 0, enEspanol.join(','));
  const pdfIngles = await hojasDe(page, 'reporte-semana-en');
  const papelIngles = await medirEnPapel(page);
  v.ok('en inglés también: la primera hoja en una hoja de papel, sin nada fuera del ancho', unaHojaAlFrente(pdfIngles) && pdfIngles.paginas === 3 && papelIngles.fuera.length === 0 && papelIngles.desborde <= 0 && papelIngles.frente === PAPEL.alto, JSON.stringify({ pdfIngles, fuera: papelIngles.fuera }));
  await page.screenshot({ path: `${OUT}/reporte-hoja-en.png`, fullPage: true });
  await volverAPantalla(page);
  await page.evaluate(() => localStorage.setItem('aguila.idioma', 'es'));

  // ---- 12) el aviso de zona horaria de la pantalla va en la hoja, y sigue cabiendo
  const avisoPacifico = await c.avisoZonaEsperado('America/Los_Angeles');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  await abrirReporte(page, SEMANA.desde, SEMANA.hasta);
  await page.waitForSelector('#aviso-zona');
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const hZona = await leerHoja(page);
  const pdfZona = await hojasDe(page, 'reporte-aviso-zona');
  v.ok('con la computadora en otra zona horaria, el aviso de la pantalla sale también en la hoja, que sigue en una hoja de papel',
    c.avisoPacificoBienFormado(avisoPacifico) && hZona.avisos.length === 2 && hZona.avisos.includes(avisoPacifico) && unaHojaAlFrente(pdfZona), JSON.stringify({ avisos: hZona.avisos, pdfZona }));
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: '' });
  await cdp.detach();

  // ---- 13) si la hoja de estilos no llega (o la página es la de antes): se imprime como se ve
  const sinEstilos = await c.nuevaPagina(browser, { serviceWorkers: 'block' });
  await sinEstilos.page.route('**/css/reporte-impreso.css', (ruta) => ruta.abort());
  await c.entrar(sinEstilos.page, c.ADMIN.correo, c.ADMIN.contrasena);
  await abrirReporte(sinEstilos.page, SEMANA.desde, SEMANA.hasta);
  const sinCss = await sinEstilos.page.evaluate(() => ({
    total: document.getElementById('k-total').textContent.trim(),
    hoja: getComputedStyle(document.querySelector('#contenido > .hoja-reporte')).display,
    alto: document.documentElement.scrollHeight,
  }));
  const papelSinCss = await medirEnPapel(sinEstilos.page);
  const pdfSinCss = paginasPDF(await imprimir(sinEstilos.page));
  v.ok('sin la hoja de estilos de la hoja, la página abre igual y se imprime como se ve en pantalla',
    sinCss.total === dinero(e.total) && sinCss.hoja === 'none' && !papelSinCss.deMain.includes('section.hoja-reporte') && papelSinCss.deMain.some((n) => n.startsWith('section.kpis') || n.includes('.kpis'))
    && papelSinCss.deMain.some((n) => n.includes('.paneles')) && pdfSinCss.paginas >= 1, JSON.stringify({ sinCss, deMain: papelSinCss.deMain, pdfSinCss }));
  errores.push(...sinEstilos.errores);
  await sinEstilos.ctx.close();

  // ---- 14) si el módulo de la hoja no llega (o el programa es el de antes): igual
  const sinModulo = await c.nuevaPagina(browser, { serviceWorkers: 'block' });
  await sinModulo.page.route('**/js/reporte-impreso.js', (ruta) => ruta.abort());
  await c.entrar(sinModulo.page, c.ADMIN.correo, c.ADMIN.contrasena);
  await abrirReporte(sinModulo.page, SEMANA.desde, SEMANA.hasta, { conHoja: false });
  await sinModulo.page.waitForTimeout(500);
  const sinJs = await sinModulo.page.evaluate(() => ({
    total: document.getElementById('k-total').textContent.trim(),
    hojas: document.querySelectorAll('.hoja-reporte').length,
    marca: document.getElementById('contenido').classList.contains('reporte--con-hoja'),
    productos: document.querySelectorAll('#tabla-productos tbody tr').length,
  }));
  await sinModulo.page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const papelSinJs = await medirEnPapel(sinModulo.page);
  const pdfSinJs = paginasPDF(await imprimir(sinModulo.page));
  v.ok('sin el módulo de la hoja, el reporte abre completo y se imprime como se ve en pantalla',
    sinJs.total === dinero(e.total) && sinJs.hojas === 0 && !sinJs.marca && sinJs.productos === 25 && papelSinJs.deMain.some((n) => n.includes('.kpis')) && papelSinJs.deMain.some((n) => n.includes('.paneles')) && pdfSinJs.paginas >= 1,
    JSON.stringify({ sinJs, deMain: papelSinJs.deMain, pdfSinJs }));
  errores.push(...sinModulo.errores);
  await sinModulo.ctx.close();

  v.terminar(errores);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
