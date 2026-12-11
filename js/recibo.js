/**
 * Recibos y comprobantes de la caja para la impresora térmica (rollo de 80 mm
 * o 58 mm), impresos SOLO con el diálogo de impresión del navegador y
 * @media print (ver css/recibo.css). Con Chrome en --kiosk-printing salen sin
 * diálogo, y el controlador de la impresora abre el cajón al imprimir.
 *
 * Construye el DOM de: recibo de venta o devolución, corte de turno (X / Z),
 * comprobante de movimiento de efectivo y apertura de turno. Se imprimen en
 * el idioma elegido en esta computadora (js/idioma.js); los datos (tienda,
 * productos, personas, departamentos) van como se escribieron.
 */
import { formatearMonto, formatearPorcentaje, nombreMetodo, METODOS_PAGO, digitosFolio, textoPesoDeLinea, porUnidadDePeso, nombreDenominacion } from './ticket.js';
import { svgCode128C } from './code128.js';
import { formatearDuracion, milisDe, nombreMovimiento, ventasNetas, filasConteo } from './turnos.js';
import { t, tc, traducirTexto } from './idioma.js';
import { nombreDeLinea, nombreDepartamentoPorId } from './config-pos.js';

const formatoFecha = new Intl.DateTimeFormat('es-CA', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/** "2026-11-02 14:32" en hora local. */
export function fechaHora(valor) {
  const ms = milisDe(valor);
  if (ms === null) return '—';
  const partes = Object.fromEntries(formatoFecha.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${partes.year}-${partes.month}-${partes.day} ${partes.hour === '24' ? '00' : partes.hour}:${partes.minute}`;
}

/** Monto sin el signo de pesos, para las columnas del recibo: 998 → "9.98", −100 → "-1.00". */
const importe = (centavos) => formatearMonto(centavos).replace('$', '');

function el(etiqueta, clase, texto) {
  const nodo = document.createElement(etiqueta);
  if (clase) nodo.className = clase;
  if (texto !== undefined && texto !== null) nodo.textContent = texto;
  return nodo;
}

function fila(izquierda, derecha, clase = '') {
  const f = el('div', `recibo__fila${clase ? ` ${clase}` : ''}`);
  f.append(el('span', 'recibo__izq', izquierda), el('span', 'recibo__der', derecha));
  return f;
}

const separador = (doble = false) => el('div', doble ? 'recibo__sep recibo__sep--doble' : 'recibo__sep');

/** Nombre, dirección, teléfono, correo y número de impuesto de la tienda. */
export function encabezadoTienda(tienda, impuestoNombre = 'HST') {
  const bloque = el('header', 'recibo__encabezado');
  bloque.append(el('div', 'recibo__tienda', tienda?.nombre || 'Águila Marketplace'));
  if (tienda?.direccion) bloque.append(el('div', '', tienda.direccion));
  const contacto = [tienda?.telefono ? t('Tel. {telefono}', { telefono: tienda.telefono }) : '', tienda?.correo ?? ''].filter(Boolean);
  for (const linea of contacto) bloque.append(el('div', '', linea));
  if (tienda?.numeroImpuesto) bloque.append(el('div', '', `${impuestoNombre} # ${tienda.numeroImpuesto}`));
  return bloque;
}

function contenedor(papel, clase) {
  const nodo = el('article', `recibo ${clase}`);
  nodo.dataset.papel = String(papel ?? 80);
  return nodo;
}

/**
 * Recibo de una venta o devolución (documento ventas/{id}).
 * @param {object} venta
 * @param {{ tienda?: object, config?: object, copia?: boolean }} [opciones]
 */
export function reciboVenta(venta, { tienda = null, config = {}, copia = false } = {}) {
  const impuestoNombre = config.impuestoNombre ?? 'HST';
  const devolucion = venta.tipo === 'devolucion';
  const r = contenedor(config.papelRecibo, 'recibo--venta');
  r.dataset.folio = venta.folio;
  r.append(encabezadoTienda(tienda ?? { nombre: venta.tiendaNombre }, impuestoNombre));
  if (copia) r.append(el('div', 'recibo__marca', t('*** COPIA ***')));
  if (devolucion) r.append(el('div', 'recibo__marca recibo__marca--fuerte', t('DEVOLUCIÓN')));
  r.append(separador());
  r.append(fila(t('Ticket {numero}', { numero: String(venta.numero).padStart(4, '0') }), fechaHora(venta.fecha)));
  r.append(fila(`${venta.cajaNombre}`, t('Atendió: {nombre}', { nombre: venta.cajeroNombre }), 'recibo__fila--suave'));
  if (devolucion && venta.ventaOriginal) r.append(fila(t('Ticket original'), venta.ventaOriginal, 'recibo__fila--suave'));
  r.append(separador());

  const lineas = el('div', 'recibo__lineas');
  for (const l of venta.lineas) {
    const bloque = el('div', 'recibo__linea');
    const nombre = [nombreDeLinea(l, config.departamentos), l.presentacion].filter(Boolean).join(' ');
    bloque.append(el('div', 'recibo__desc', nombre));
    const detalle = l.unidad === 'peso'
      ? `${textoPesoDeLinea(l)} × ${importe(l.precioUnitarioCentavos)}${porUnidadDePeso(l)}`
      : `${l.cantidad} × ${importe(l.precioUnitarioCentavos)}`;
    const montoLinea = l.importeCentavos + l.descuentoCentavos;
    bloque.append(fila(detalle, `${importe(montoLinea)} ${l.claseFiscal === 'gravado' ? 'T' : ' '}`, 'recibo__fila--linea'));
    // Peso tecleado (no leído de la báscula): el recibo lo dice.
    if (l.pesoManual === true) bloque.append(fila(`  ${t('PESO MANUAL')}`, '', 'recibo__fila--nota'));
    if (l.precioOriginalCentavos !== null && l.precioOriginalCentavos !== undefined) {
      bloque.append(fila(`  ${t('Precio cambiado (era {precio})', { precio: importe(l.precioOriginalCentavos) })}`, '', 'recibo__fila--nota'));
    }
    if (l.descuentoCentavos > 0) bloque.append(fila(`  ${t('Descuento')}`, `-${importe(l.descuentoCentavos)}  `, 'recibo__fila--nota'));
    lineas.append(bloque);
  }
  r.append(lineas);
  r.append(separador());

  const articulos = Math.abs(venta.articulos);
  r.append(fila(t('Artículos: {n}', { n: articulos }), ''));
  r.append(fila(t('Subtotal'), importe(venta.subtotalCentavos)));
  if (venta.descuentoTicketCentavos > 0) r.append(fila(t('Descuento al ticket'), `-${importe(venta.descuentoTicketCentavos)}`));
  const tasa = formatearPorcentaje(venta.tasaImpuestoBP).replace(' ', '');
  r.append(fila(t('{impuesto} {tasa} sobre {base}', { impuesto: impuestoNombre, tasa, base: importe(venta.baseGravadaCentavos) }), importe(venta.impuestoCentavos)));
  r.append(fila(devolucion ? t('TOTAL DEVUELTO') : t('TOTAL'), formatearMonto(devolucion ? -venta.totalCentavos : venta.totalCentavos), 'recibo__fila--total'));
  r.append(separador());

  for (const p of venta.pagos) {
    const nombre = nombreMetodo(p.metodo);
    if (p.metodo === 'efectivo' && p.recibidoCentavos !== null && p.recibidoCentavos !== undefined) {
      r.append(fila(t('{metodo} recibido', { metodo: nombre }), importe(p.recibidoCentavos)));
    } else {
      r.append(fila(devolucion ? t('Reembolso · {metodo}', { metodo: nombre }) : nombre, importe(Math.abs(p.importeCentavos))));
    }
  }
  if (venta.redondeoCentavos !== 0) r.append(fila(t('Redondeo del efectivo'), importe(venta.redondeoCentavos)));
  if (venta.cambioCentavos > 0) r.append(fila(t('CAMBIO'), formatearMonto(venta.cambioCentavos), 'recibo__fila--cambio'));
  if (venta.autorizadoPor) r.append(fila(t('Autorizó'), venta.autorizadoPor, 'recibo__fila--suave'));
  r.append(separador());
  r.append(el('div', 'recibo__leyenda', t('T = con {impuesto}', { impuesto: impuestoNombre })));
  // El mensaje del recibo es de la tienda; el de fábrica sí se traduce.
  if (config.reciboPie) r.append(el('div', 'recibo__pie', traducirTexto(config.reciboPie)));
  const codigo = el('div', 'recibo__codigo');
  codigo.append(svgCode128C(digitosFolio(venta.folio)), el('div', 'recibo__folio', venta.folio));
  r.append(codigo);
  return r;
}

/**
 * Corte Z: cuántos billetes y monedas de cada uno se contaron al cerrar, con
 * su importe y el total (todas las denominaciones, también las que no había).
 * Si en el cierre se escribió solo el total, una nota lo dice.
 * @param {object|null|undefined} conteo turnos/{id}.conteo: {"10000": 1, "2000": 2, …}
 * @param {number|null} contado efectivo contado, en centavos
 * @returns {HTMLElement[]}
 */
function conteoPorDenominacion(conteo, contado) {
  const datos = filasConteo(conteo);
  if (!datos) {
    const soloTotal = conteo === null && contado !== null && contado !== undefined;
    return soloTotal ? [el('div', 'recibo__nota', t('Se escribió solo el total, sin contar billetes y monedas.'))] : [];
  }
  const encabezado = el('tr');
  for (const texto of [t('Billete o moneda'), t('Cant.'), t('Importe')]) {
    const celda = el('th', '', texto);
    celda.scope = 'col';
    encabezado.append(celda);
  }
  const cabeza = el('thead');
  cabeza.append(encabezado);
  const cuerpo = el('tbody');
  for (const f of datos.filas) {
    const renglon = el('tr', f.cantidad > 0 ? 'recibo__conteo-contada' : '');
    renglon.append(el('td', '', nombreDenominacion(f.denominacion)), el('td', '', String(f.cantidad)), el('td', '', importe(f.importeCentavos)));
    cuerpo.append(renglon);
  }
  const tabla = el('table', 'recibo__conteo');
  tabla.append(cabeza, cuerpo);
  return [
    separador(),
    el('div', 'recibo__subtitulo', t('CONTEO POR BILLETES Y MONEDAS')),
    tabla,
    fila(t('Total contado'), importe(datos.totalCentavos), 'recibo__fila--fuerte'),
  ];
}

/**
 * Corte de turno: X (parcial, el turno sigue abierto) o Z (cierre).
 * @param {object} turno documento del turno
 * @param {object} resumen resultado de resumirTurno
 * @param {{ tienda?: object, config?: object, tipo?: 'X'|'Z', contadoCentavos?: number|null }} [opciones]
 */
export function reciboTurno(turno, resumen, { tienda = null, config = {}, tipo = 'Z', contadoCentavos = null, ahora = Date.now(), ocultarEfectivo = false } = {}) {
  const r = contenedor(config.papelRecibo, 'recibo--turno');
  r.append(encabezadoTienda(tienda ?? { nombre: turno.tiendaNombre }, config.impuestoNombre ?? 'HST'));
  r.append(el('div', 'recibo__titulo', tipo === 'Z' ? t('CIERRE DE TURNO (Z)') : t('CORTE PARCIAL (X)')));
  if (turno.cierreForzado) r.append(el('div', 'recibo__marca', t('Cerrado por {quien}', { quien: turno.cerradoPor })));
  r.append(fila(turno.cajaNombre, `${turno.cajeroNombre}`));
  r.append(fila(tc('recibo', 'Código'), String(turno.cajero), 'recibo__fila--suave'));
  r.append(fila(t('Apertura'), fechaHora(turno.abiertoEn)));
  r.append(fila(tipo === 'Z' ? t('Cierre') : t('Corte'), fechaHora(turno.cerradoEn ?? ahora)));
  r.append(fila(t('Horas en caja'), formatearDuracion(resumen.minutos), 'recibo__fila--fuerte'));
  r.append(separador());

  r.append(fila(t('Ventas (tickets)'), String(resumen.ventas)));
  r.append(fila(t('Devoluciones'), String(resumen.devoluciones)));
  r.append(fila(t('Artículos'), String(resumen.articulos)));
  r.append(fila(t('Ventas brutas'), importe(resumen.brutoVentasCentavos)));
  r.append(fila(t('Descuentos'), resumen.descuentosCentavos ? `-${importe(resumen.descuentosCentavos)}` : importe(0)));
  if (resumen.devoluciones) r.append(fila(t('Devoluciones'), `-${importe(resumen.devolucionesSinImpuestoCentavos)}`));
  r.append(fila(t('Ventas netas (sin imp.)'), importe(ventasNetas(resumen))));
  r.append(fila(`  ${t('Con {impuesto}', { impuesto: config.impuestoNombre ?? 'HST' })}`, importe(resumen.baseGravadaCentavos), 'recibo__fila--suave'));
  r.append(fila(`  ${t('Tasa cero')}`, importe(resumen.baseTasaCeroCentavos), 'recibo__fila--suave'));
  r.append(fila(config.impuestoNombre ?? 'HST', importe(resumen.impuestoCentavos)));
  r.append(fila(t('TOTAL'), formatearMonto(resumen.totalCentavos), 'recibo__fila--total'));
  r.append(separador());

  r.append(el('div', 'recibo__subtitulo', t('FORMAS DE PAGO')));
  for (const m of METODOS_PAGO) r.append(fila(nombreMetodo(m), importe(resumen.porMetodo[m] ?? 0)));
  if (resumen.redondeoCentavos !== 0) r.append(fila(`  ${t('Redondeo del efectivo')}`, importe(resumen.redondeoCentavos), 'recibo__fila--suave'));
  r.append(separador());

  if (!ocultarEfectivo) {
    const e = resumen.efectivo;
    r.append(el('div', 'recibo__subtitulo', t('EFECTIVO EN CAJA')));
    r.append(fila(t('Fondo inicial'), importe(e.fondoCentavos)));
    r.append(fila(t('+ Ventas en efectivo'), importe(e.ventasCentavos)));
    if (e.devolucionesCentavos) r.append(fila(t('- Devoluciones en efectivo'), importe(e.devolucionesCentavos)));
    if (e.retirosCentavos) r.append(fila(t('- Retiros'), importe(e.retirosCentavos)));
    if (e.entradasCentavos) r.append(fila(t('+ Entradas'), importe(e.entradasCentavos)));
    if (e.pagosCentavos) r.append(fila(t('- Pagos desde caja'), importe(e.pagosCentavos)));
    r.append(fila(t('= Esperado'), importe(e.esperadoCentavos), 'recibo__fila--fuerte'));
    const contado = contadoCentavos ?? turno.efectivoContadoCentavos ?? null;
    if (contado !== null && contado !== undefined) {
      const diferencia = contado - e.esperadoCentavos;
      r.append(fila(t('Contado'), importe(contado), 'recibo__fila--fuerte'));
      const nombre = diferencia === 0 ? t('Diferencia (cuadra)') : diferencia > 0 ? t('Diferencia (sobrante)') : t('Diferencia (faltante)');
      r.append(fila(nombre, importe(diferencia), `recibo__fila--fuerte${diferencia !== 0 ? ' recibo__fila--alerta' : ''}`));
    }
    if (tipo === 'Z') r.append(...conteoPorDenominacion(turno.conteo, contado));
    r.append(separador());
  }

  r.append(fila(t('Líneas anuladas'), `${resumen.lineasAnuladas} (${importe(resumen.lineasAnuladasCentavos)})`));
  r.append(fila(t('Tickets cancelados'), `${resumen.cancelaciones} (${importe(resumen.cancelacionesCentavos)})`));
  r.append(fila(t('Aperturas de cajón'), String(resumen.aperturasCajon)));
  r.append(fila(t('Ventas con autorización'), String(resumen.autorizadas)));
  if (resumen.primerFolio) {
    r.append(fila(t('Primer ticket'), resumen.primerFolio, 'recibo__fila--suave'));
    r.append(fila(t('Último ticket'), resumen.ultimoFolio, 'recibo__fila--suave'));
  }
  const deptos = Object.entries(resumen.porDepartamento ?? {});
  if (deptos.length) {
    r.append(separador());
    r.append(el('div', 'recibo__subtitulo', t('VENTA LIBRE POR DEPARTAMENTO')));
    for (const [id, d] of deptos.sort(([, a], [, b]) => b.netoCentavos - a.netoCentavos)) {
      r.append(fila(nombreDepartamentoPorId(config.departamentos, id, d.nombre), importe(d.netoCentavos)));
    }
  }
  r.append(separador(true));
  r.append(el('div', 'recibo__firma', t('Firma de quien entrega')));
  r.append(el('div', 'recibo__firma', t('Firma de quien recibe')));
  r.append(el('div', 'recibo__pie recibo__pie--chico', t('Impreso {fecha}', { fecha: fechaHora(ahora) })));
  return r;
}

/** Comprobante de retiro, entrada, pago desde caja o apertura de cajón. */
export function comprobanteMovimiento(movimiento, { tienda = null, config = {}, turno = null } = {}) {
  const r = contenedor(config.papelRecibo, 'recibo--movimiento');
  r.append(encabezadoTienda(tienda, config.impuestoNombre ?? 'HST'));
  r.append(el('div', 'recibo__titulo', nombreMovimiento(movimiento.tipo).toUpperCase()));
  r.append(fila(turno?.cajaNombre ?? '', fechaHora(movimiento.fecha)));
  r.append(fila(t('Cajera'), movimiento.cajeroNombre));
  if (movimiento.tipo !== 'apertura') r.append(fila(t('IMPORTE'), formatearMonto(movimiento.importeCentavos), 'recibo__fila--total'));
  if (movimiento.motivo) r.append(el('div', 'recibo__nota', t('Motivo: {motivo}', { motivo: movimiento.motivo })));
  if (movimiento.tipo !== 'apertura') {
    r.append(separador(true));
    r.append(el('div', 'recibo__firma', t('Firma')));
  }
  return r;
}

/** Comprobante de apertura de turno, con el fondo que entra al cajón. */
export function comprobanteApertura(turno, { tienda = null, config = {} } = {}) {
  const r = contenedor(config.papelRecibo, 'recibo--movimiento');
  r.append(encabezadoTienda(tienda ?? { nombre: turno.tiendaNombre }, config.impuestoNombre ?? 'HST'));
  r.append(el('div', 'recibo__titulo', t('APERTURA DE TURNO')));
  r.append(fila(turno.cajaNombre, fechaHora(turno.abiertoEn ?? Date.now())));
  r.append(fila(t('Cajera'), `${turno.cajeroNombre} (${turno.cajero})`));
  r.append(fila(t('FONDO INICIAL'), formatearMonto(turno.fondoInicialCentavos), 'recibo__fila--total'));
  return r;
}

/** Ancho imprimible de cada rollo, en mm: el mismo que --recibo-ancho-util en css/recibo.css. */
export const ANCHO_IMPRIMIBLE_MM = Object.freeze({ 80: 72, 58: 48 });

/**
 * Regla del ancho imprimible para el recibo de prueba: una raya por
 * milímetro, más larga cada 5 y con número cada 10, y un tope en cada orilla.
 * En papel debe medir exactamente `anchoMm`. Si sale más corta, el
 * controlador está achicando la impresión. Si le falta una orilla, el papel
 * elegido no es el del rollo.
 */
function reglaMilimetros(anchoMm) {
  const ns = 'http://www.w3.org/2000/svg';
  const nodo = (etiqueta, atributos) => {
    const n = document.createElementNS(ns, etiqueta);
    for (const [clave, valor] of Object.entries(atributos)) n.setAttribute(clave, String(valor));
    return n;
  };
  const alto = 7;
  let rayas = `M0 0.125H${anchoMm}`;
  for (let mm = 1; mm < anchoMm; mm += 1) rayas += `M${mm} 0V${mm % 10 === 0 ? 3.6 : mm % 5 === 0 ? 2.6 : 1.5}`;
  const svg = nodo('svg', {
    xmlns: ns, viewBox: `0 0 ${anchoMm} ${alto}`, width: `${anchoMm}mm`, height: `${alto}mm`,
    class: 'recibo__regla', 'data-mm': anchoMm, role: 'img', 'aria-label': t('Regla de {mm} mm', { mm: anchoMm }),
  });
  svg.append(
    nodo('path', { d: rayas, fill: 'none', stroke: '#000', 'stroke-width': 0.25, 'shape-rendering': 'crispEdges' }),
    nodo('path', { d: `M0.4 0V${alto}M${anchoMm - 0.4} 0V${alto}`, fill: 'none', stroke: '#000', 'stroke-width': 0.8, 'shape-rendering': 'crispEdges' }),
  );
  for (let mm = 10; mm < anchoMm; mm += 10) {
    const numero = nodo('text', { x: mm, y: 6.4, 'font-size': 2.4, 'font-family': 'Arial, sans-serif', 'text-anchor': 'middle', fill: '#000' });
    numero.textContent = String(mm);
    svg.append(numero);
  }
  return svg;
}

/**
 * Recibo de prueba de la impresora (Configuración → Recibo): la venta de
 * muestra de la vista previa, marcada como prueba, con la regla del ancho
 * imprimible bajo el encabezado. No es una venta: no se guarda nada.
 */
export function reciboPrueba(venta, { tienda = null, config = {} } = {}) {
  const r = reciboVenta(venta, { tienda, config });
  r.classList.add('recibo--prueba');
  const papel = r.dataset.papel === '58' ? 58 : 80;
  const anchoMm = ANCHO_IMPRIMIBLE_MM[papel];
  const prueba = el('section', 'recibo__prueba');
  prueba.append(
    el('div', 'recibo__titulo', t('RECIBO DE PRUEBA')),
    el('div', 'recibo__marca', t('*** NO ES UNA VENTA ***')),
    reglaMilimetros(anchoMm),
    el('div', 'recibo__nota', t('Rollo de {papel} mm: la regla debe medir {mm} mm y salir completa, con sus dos orillas.', { papel, mm: anchoMm })),
  );
  r.querySelector('.recibo__encabezado').after(prueba);
  return r;
}

/**
 * Imprime un comprobante con el diálogo del navegador (o directo con
 * --kiosk-printing). Solo se imprime #zona-impresion (ver css/recibo.css).
 * @param {HTMLElement|HTMLElement[]} nodos uno o varios comprobantes (cada uno en su hoja)
 */
export function imprimir(nodos) {
  let zona = document.getElementById('zona-impresion');
  if (!zona) {
    zona = el('div');
    zona.id = 'zona-impresion';
    document.body.append(zona);
  }
  zona.replaceChildren(...[].concat(nodos));
  document.body.classList.add('imprimiendo');
  try {
    window.print();
  } finally {
    // Chrome bloquea el hilo mientras imprime: al volver ya se puede limpiar.
    setTimeout(() => {
      document.body.classList.remove('imprimiendo');
    }, 0);
  }
}
