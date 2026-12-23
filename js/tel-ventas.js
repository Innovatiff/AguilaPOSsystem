/**
 * App de teléfono · pestaña «Ventas»: tickets, devoluciones y tickets
 * cancelados de un periodo, con búsqueda y filtros; y la pantalla de un ticket
 * (artículos, pago, historial de auditoría y recibo). Lo mismo que
 * Transacciones en computadora (js/bo-transacciones.js y js/bo.js).
 */
import { h } from './dom.js';
import { t, tc } from './idioma.js';
import { dinero, fechaCorta, cuando, inicioDia, sumarDias, textoPagos, textoMotivo } from './bo.js';
import { METODOS_PAGO, nombreMetodo, folioDesdeTexto, textoPesoDeLinea, porUnidadDePeso } from './ticket.js';
import { nombreDeLinea } from './config-pos.js';
import {
  observarVentasEntre, observarCancelacionesEntre, buscarVentasPorFolio, historialDeVenta, historialDeCancelacion,
} from './pos-datos.js';
import { reciboVenta, imprimir } from './recibo.js';
import { infoEvento, horaConSegundos, textoEvento } from './eventos.js';
import { mensajeError } from './auth.js';
import { avisar } from './avisos.js';
import {
  MAXIMO_DIAS_VENTAS, transacciones, textoDeBusqueda, cumpleTransaccion, resumenTransacciones, agruparPorDia, periodoDe, ajustarRango, marcasDeVenta,
} from './tel-calculos.js';
import {
  crearVista, abrirPantalla, abrirHoja, registrarPantalla, abrir, seccion, datos as listaDatos, chip, boton, icono, segmentado, buscador, campo,
  entrada, selector, vacio, esqueleto, porTandas, unaVezPorCuadro,
} from './tel-ui.js';
import { datos, alCambiar, nombreDeCaja, tiendaDe, hoyDeCache, vigilarOrigen } from './tel-datos.js';
import { ESTADO_TX, filaDeTransaccion, chipsDeTransaccion, textoDeMarca, avisosDeContexto, textoDeRango, diaDeRango } from './tel-piezas.js';

const PERIODOS = ['hoy', 'ayer', 'semana'];
const FILTROS_VACIOS = Object.freeze({ cajero: '', caja: '', estado: '', marca: '', pago: '' });

/** «8 transacciones» o «2 de 8 transacciones». */
function cuantasTransacciones(n, total) {
  if (n !== total) return t('{n} de {total} transacciones', { n, total });
  return n === 1 ? t('1 transacción') : t('{n} transacciones', { n });
}

/** Nombre del día para la cabecera de un grupo: «Hoy», «Ayer» o «Mié., 23 dic.». */
function nombreDeDia(dia) {
  if (dia === datos.dia) return t('Hoy');
  if (dia === sumarDias(datos.dia, -1)) return t('Ayer');
  return dia ? fechaCorta(dia) : '—';
}

// ------------------------------------------------------------- historial de auditoría

/** Los movimientos en vivo de un ticket, en orden (`promesa` resuelve a la lista). */
function seccionHistorial(promesa) {
  const lista = h('ol', { class: 'historia tj tj--lista' }, h('li', null, h('p', { class: 'nota nota--dentro', text: t('Cargando el historial…') })));
  Promise.resolve(promesa).then((eventos) => {
    if (!eventos?.length) {
      lista.replaceChildren(h('li', null, h('p', { class: 'nota nota--dentro', text: t('Sin movimientos registrados para este ticket (los tickets anteriores a «Movimientos en vivo» no tienen historial).') })));
      return;
    }
    lista.replaceChildren(...eventos.map((e) => {
      const info = infoEvento(e.tipo);
      const { hora, meridiano } = horaConSegundos(e.fecha);
      return h('li', null, h('div', { class: `historia__item${info.tono ? ` historia__item--${info.tono}` : ''}` },
        h('div', { class: 'historia__cab' },
          h('span', { class: 'historia__hora', text: `${hora} ${meridiano}` }),
          chip(info.etiqueta, info.chip),
          h('span', { class: 'historia__quien', text: e.cajeroNombre || e.cajero })),
        h('p', { class: 'historia__texto', text: textoEvento(e) })));
    }));
  }).catch(() => {
    lista.replaceChildren(h('li', null, h('p', { class: 'nota nota--dentro', text: t('No se pudo cargar el historial de auditoría.') })));
  });
  return seccion(t('Historial de auditoría'), { nombre: 'historial' }, lista);
}

// ------------------------------------------------------------- pantalla de un ticket

function hojaRecibo(venta) {
  const opciones = { tienda: tiendaDe(venta.tienda), config: datos.config };
  return abrirHoja({
    titulo: t('Recibo'),
    nombre: 'recibo',
    construir(hoja) {
      const recibo = reciboVenta(venta, opciones);
      recibo.classList.add('recibo--vista');
      hoja.fijarPie(boton(t('Reimprimir recibo'), { icono: 'imprimir', alTocar: () => imprimir(reciboVenta(venta, { ...opciones, copia: true })) }));
      return [
        h('div', { class: 'vista-recibo' }, recibo),
        h('p', { class: 'nota', text: t('La copia sale marcada como COPIA.') }),
      ];
    },
  });
}

function lineaDeTicket(l) {
  const descuento = l.descuentoCentavos + l.descuentoTicketCentavos;
  const cantidad = l.unidad === 'peso'
    ? `${textoPesoDeLinea(l)}${l.pesoManual === true ? ` (${t('manual')})` : ''}`
    : String(l.cantidad);
  return h('li', { class: 'linea' },
    h('div', { class: 'linea__centro' },
      h('span', { class: 'linea__nombre', text: [nombreDeLinea(l, datos.config.departamentos), l.presentacion].filter(Boolean).join(' · ') }),
      h('span', { class: 'linea__detalle', text: `${cantidad} × ${dinero(l.precioUnitarioCentavos)}${l.unidad === 'peso' ? porUnidadDePeso(l) : ''}` }),
      l.precioOriginalCentavos !== null && l.precioOriginalCentavos !== undefined
        ? h('span', { class: 'linea__nota', text: t('Precio cambiado (era {precio})', { precio: dinero(l.precioOriginalCentavos) }) }) : null,
      l.departamento ? h('span', { class: 'linea__detalle', text: tc('linea', 'Venta libre por departamento') }) : null,
      descuento ? h('span', { class: 'linea__nota', text: `${t('Descuento')} ${dinero(-descuento)}` }) : null),
    h('span', { class: 'linea__importe' }, `${dinero(l.netoCentavos)}${l.claseFiscal === 'gravado' ? ' T' : ''}`));
}

/** Abre un ticket original por su recibo (desde una devolución). */
async function abrirPorFolio(folio) {
  try {
    const venta = (await buscarVentasPorFolio(folio))[0];
    if (venta) abrir('ticket', { venta });
    else avisar(t('No existe el recibo {folio}.', { folio }), 'error');
  } catch (error) {
    avisar(t('No se pudo buscar el recibo: {error}', { error: mensajeError(error) }), 'error');
  }
}

function pantallaTicket({ venta, estado = null }) {
  const devolucion = venta.tipo === 'devolucion';
  const chips = [];
  if (devolucion) chips.push(chip(...ESTADO_TX.devolucion));
  else if (estado === 'devuelta') chips.push(chip(...ESTADO_TX.devuelta));
  for (const marca of marcasDeVenta(venta)) chips.push(chip(textoDeMarca(marca), marca.clave === 'autorizada' ? 'info' : 'neutro'));
  if (venta.pendiente) chips.push(chip(t('Por enviar'), 'aviso'));
  const descuentos = venta.descuentoLineasCentavos + venta.descuentoTicketCentavos;

  return abrirPantalla({
    titulo: `Ticket ${venta.folio}`,
    subtitulo: devolucion ? t('Devolución') : t('Venta'),
    nombre: 'ticket',
    construir(pantalla) {
      pantalla.fijarPie(
        boton(t('Ver el recibo'), { clase: 'btn--claro', icono: 'ventas', alTocar: () => hojaRecibo(venta) }),
        boton(t('Ver el turno'), { clase: 'btn--claro', icono: 'turnos', alTocar: () => abrir('turno', { id: venta.turno }) }),
      );
      return [
        h('div', { class: 'cabeza' },
          h('p', { class: 'cabeza__rotulo', text: devolucion ? t('Total devuelto') : t('Total') }),
          h('p', { class: `cabeza__valor${venta.totalCentavos < 0 ? ' cabeza__valor--menos' : ''}`, text: dinero(venta.totalCentavos), dataset: { cifra: 'total' } }),
          h('p', { class: 'cabeza__detalle', text: `${cuando(venta.fecha)} · ${venta.cajaNombre}` }),
          chips.length ? h('div', { class: 'chips' }, chips) : null),
        seccion(t('Artículos'), { nombre: 'articulos', nota: String(Math.abs(venta.articulos)) },
          h('ul', { class: 'tj tj--lista lista' }, venta.lineas.map(lineaDeTicket))),
        seccion(devolucion ? t('Reembolso') : t('Pago'), { nombre: 'pago' }, h('div', { class: 'tj' }, listaDatos([
          descuentos ? [t('Descuentos'), dinero(-descuentos)] : null,
          [t('Ventas netas'), dinero(venta.baseGravadaCentavos + venta.baseTasaCeroCentavos)],
          [datos.config.impuestoNombre, dinero(venta.impuestoCentavos)],
          [t('Total'), dinero(venta.totalCentavos), { total: true }],
          [devolucion ? t('Reembolso') : t('Pago'), textoPagos(venta)],
          venta.cambioCentavos > 0 ? [t('Cambio'), dinero(venta.cambioCentavos)] : null,
          venta.redondeoCentavos ? [t('Redondeo'), dinero(venta.redondeoCentavos)] : null,
        ]))),
        seccion(t('Detalles'), { nombre: 'detalles' }, h('div', { class: 'tj' }, listaDatos([
          [t('Fecha'), cuando(venta.fecha)],
          [t('Caja'), `${venta.cajaNombre} · ${venta.tiendaNombre}`],
          [t('Atendió'), `${venta.cajeroNombre} (${venta.cajero})`],
          venta.autorizadoPor ? [t('Autorizó'), venta.autorizadoPor] : null,
          venta.ventaOriginal ? [t('Ticket original'), h('button', { type: 'button', class: 'enlace enlace--dato mono', text: venta.ventaOriginal, onclick: () => abrirPorFolio(venta.ventaOriginal) })] : null,
          venta.lineasAnuladas ? [t('Líneas anuladas'), `${venta.lineasAnuladas} (${dinero(venta.lineasAnuladasCentavos)})`] : null,
        ]))),
        seccionHistorial(historialDeVenta(venta.folio)),
      ];
    },
  });
}

function pantallaCancelacion({ movimiento, cajaNombre = '' }) {
  return abrirPantalla({
    titulo: t('Ticket cancelado'),
    nombre: 'cancelacion',
    construir() {
      return [
        h('div', { class: 'cabeza' },
          h('p', { class: 'cabeza__rotulo', text: t('Importe cancelado') }),
          h('p', { class: 'cabeza__valor cabeza__valor--tachado', text: dinero(movimiento.importeCentavos) }),
          h('p', { class: 'cabeza__detalle', text: cuando(movimiento.fecha) }),
          h('div', { class: 'chips' }, chip(...ESTADO_TX.anulada))),
        h('div', { class: 'tj' }, listaDatos([
          [t('Caja'), cajaNombre || nombreDeCaja(movimiento.caja)],
          [t('Atendió'), `${movimiento.cajeroNombre} (${movimiento.cajero})`],
          movimiento.motivo ? [t('Detalle'), textoMotivo(movimiento)] : null,
        ])),
        h('p', { class: 'nota', text: t('Un ticket cancelado no se cobró ni generó recibo; queda en el corte del turno como cancelación.') }),
        h('div', { class: 'separa' }),
        seccionHistorial(historialDeCancelacion({ turno: movimiento.turno, importeCentavos: movimiento.importeCentavos, fecha: movimiento.fecha })),
      ];
    },
  });
}

registrarPantalla('ticket', pantallaTicket);
registrarPantalla('cancelacion', pantallaCancelacion);

// ------------------------------------------------------------- la lista

export function vistaVentas() {
  const vista = crearVista({ nombre: 'ventas', titulo: t('Ventas') });
  const estado = {
    periodo: 'hoy',
    desde: datos.dia,
    hasta: datos.dia,
    filtros: { ...FILTROS_VACIOS },
    buscar: '',
    ventas: [],
    cancelaciones: [],
    listas: false,
    error: null,
  };
  const dejar = [];

  // ----- herramientas: búsqueda, periodo y filtros
  const busca = buscador({
    etiqueta: t('Recibo o artículo'),
    alEscribir: (texto) => {
      estado.buscar = texto;
      pintar();
    },
    alEnter: abrirReciboEscrito,
  });
  const periodos = segmentado([['hoy', t('Hoy')], ['ayer', t('Ayer')], ['semana', t('7 días')], ['fechas', t('Fechas')]], estado.periodo, (valor) => {
    if (valor === 'fechas') {
      elegirFechas();
      return;
    }
    estado.periodo = valor;
    [estado.desde, estado.hasta] = periodoDe(valor, datos.dia);
    escuchar();
  }, { etiqueta: t('Periodo') });
  const contadorFiltros = h('span', { class: 'btn-cuadro__n', hidden: true });
  const btnFiltros = h('button', { type: 'button', class: 'btn-cuadro', 'aria-label': t('Filtros'), onclick: elegirFiltros }, icono('filtro'), contadorFiltros);
  vista.herramientas.hidden = false;
  vista.herramientas.append(
    h('div', { class: 'herramientas__fila' }, busca.elemento, btnFiltros),
    h('div', { class: 'herramientas__fila' }, periodos),
  );

  const avisos = h('div', { dataset: { zona: 'avisos' } });
  const resumen = h('p', { class: 'resumen-lista', role: 'status' });
  const lista = h('div', { dataset: { zona: 'lista' } });
  vista.cuerpo.append(avisos, resumen, lista);

  // ----- datos
  // De dónde sale la lista de un periodo que no es hoy: del servidor o de lo guardado en el teléfono.
  const origen = vigilarOrigen(() => pintar());
  const esSoloHoy = () => estado.desde === datos.dia && estado.hasta === datos.dia;

  function escuchar() {
    for (const fn of dejar.splice(0)) fn();
    origen.soltar();
    estado.ventas = [];
    estado.cancelaciones = [];
    estado.listas = false;
    estado.error = null;
    periodos.fijar(estado.periodo);
    const soloHoy = esSoloHoy();
    if (soloHoy) {
      // Las ventas de hoy ya se escuchan para toda la app: no se piden dos veces.
      const tomar = () => {
        estado.ventas = datos.ventas;
        estado.listas = datos.ventasListas;
        pintar();
      };
      dejar.push(alCambiar('ventas', tomar));
      tomar();
    } else {
      dejar.push(observarVentasEntre(estado.desde, estado.hasta, (ventas, { desdeCache }) => {
        origen.anotar(desdeCache);
        estado.ventas = ventas;
        estado.listas = true;
        pintar();
      }, (error) => {
        estado.error = error;
        pintar();
      }));
    }
    dejar.push(observarCancelacionesEntre(inicioDia(estado.desde), inicioDia(sumarDias(estado.hasta, 1)), (cancelaciones) => {
      estado.cancelaciones = cancelaciones;
      pintar();
    }, () => {}));
    pintar();
  }

  // ----- pintar
  const filtrosActivos = () => Object.values(estado.filtros).filter(Boolean).length;

  const pintar = unaVezPorCuadro(() => {
    const n = filtrosActivos();
    contadorFiltros.hidden = n === 0;
    contadorFiltros.textContent = String(n);
    btnFiltros.classList.toggle('btn-cuadro--marca', n > 0);
    vista.fijarTitulo(t('Ventas'), estado.desde === estado.hasta ? nombreDeDia(estado.desde) : textoDeRango(estado.desde, estado.hasta, datos.dia));
    // Lo que hay que saber antes de fiarse de la lista: sin conexión (lo guardado en el teléfono) u otra zona horaria.
    avisos.replaceChildren(...avisosDeContexto({ deCache: estado.listas && (esSoloHoy() ? hoyDeCache() : origen.firme) }));

    if (estado.error) {
      resumen.textContent = '';
      lista.replaceChildren(h('div', { class: 'tj' }, vacio('alerta', t('No se pudieron cargar {que}: {error}', { que: t('las ventas'), error: mensajeError(estado.error) }))));
      return;
    }
    if (!estado.listas) {
      resumen.textContent = '';
      lista.replaceChildren(esqueleto(5));
      return;
    }
    const todas = transacciones(estado.ventas, estado.cancelaciones, nombreDeCaja);
    const filtros = { ...estado.filtros, buscar: textoDeBusqueda(estado.buscar) };
    const visibles = todas.filter((tx) => cumpleTransaccion(tx, filtros));
    const r = resumenTransacciones(visibles);
    const partes = [cuantasTransacciones(visibles.length, todas.length), t('vendido {monto}', { monto: dinero(r.vendido) })];
    if (r.devuelto) partes.push(t('devuelto {monto}', { monto: dinero(r.devuelto) }));
    if (r.anuladas) partes.push(r.anuladas === 1 ? t('{n} anulada', { n: r.anuladas }) : t('{n} anuladas', { n: r.anuladas }));
    resumen.textContent = partes.join(' · ');

    if (visibles.length === 0) {
      const hayFiltro = n > 0 || estado.buscar.trim() !== '';
      lista.replaceChildren(h('div', { class: 'tj' }, vacio('ventas', todas.length === 0
        ? t('No hay ventas en este periodo.')
        : (hayFiltro ? t('Ninguna venta coincide con la búsqueda o los filtros.') : t('No hay ventas en este periodo.')))));
      return;
    }

    // Días y filas en una sola secuencia, pintada por tandas: cada día es una tarjeta.
    const entradas = [];
    for (const grupo of agruparPorDia(visibles)) {
      const delDia = resumenTransacciones(grupo.filas);
      entradas.push({ cabecera: h('div', { class: 'dia-cab' }, h('span', { text: nombreDeDia(grupo.dia) }), h('span', { text: dinero(delDia.vendido - delDia.devuelto) })) });
      for (const tx of grupo.filas) entradas.push({ tx });
    }
    let tarjeta = null;
    lista.replaceChildren(porTandas(entradas.length, (desde, hasta) => {
      const nuevos = [];
      for (const entrada of entradas.slice(desde, hasta)) {
        if (entrada.cabecera) {
          tarjeta = h('ul', { class: 'tj tj--lista lista' });
          nuevos.push(entrada.cabecera, tarjeta);
        } else {
          tarjeta.append(h('li', null, filaDeTransaccion(entrada.tx)));
        }
      }
      return nuevos;
    }, { tanda: 60 }));
  });

  // ----- acciones
  async function abrirReciboEscrito(texto) {
    const folio = folioDesdeTexto(texto);
    if (!folio) return;
    const cargada = estado.ventas.find((v) => v.folio === folio);
    try {
      const venta = cargada ?? (await buscarVentasPorFolio(folio))[0];
      if (!venta) {
        avisar(t('No existe el recibo {folio}.', { folio }), 'error');
        return;
      }
      abrir('ticket', { venta });
    } catch (error) {
      avisar(t('No se pudo buscar el recibo: {error}', { error: mensajeError(error) }), 'error');
    }
  }

  function elegirFechas() {
    abrirHoja({
      titulo: t('Elegir fechas'),
      nombre: 'fechas',
      construir(hoja) {
        const desde = entrada({ type: 'date', value: estado.desde, max: datos.dia, 'data-campo': 'desde' });
        const hasta = entrada({ type: 'date', value: estado.hasta, max: datos.dia, 'data-campo': 'hasta' });
        hoja.fijarPie(
          boton(t('Cancelar'), { clase: 'btn--claro', alTocar: () => hoja.cerrar() }),
          boton(t('Ver'), { alTocar: () => {
            if (!desde.value || !hasta.value) return;
            const rango = ajustarRango(desde.value, hasta.value);
            hoja.cerrar(rango);
          } }),
        );
        return [
          h('div', { class: 'campos-2' }, campo(t('Desde'), desde), campo(t('Hasta'), hasta)),
          h('p', { class: 'nota', text: t('Como máximo {n} días a la vez.', { n: MAXIMO_DIAS_VENTAS }) }),
        ];
      },
    }).then((rango) => {
      if (!rango) {
        periodos.fijar(estado.periodo);
        return;
      }
      estado.desde = rango.desde;
      estado.hasta = rango.hasta;
      estado.periodo = PERIODOS.find((clave) => periodoDe(clave, datos.dia).join() === [rango.desde, rango.hasta].join()) ?? 'fechas';
      if (rango.recortado) avisar(t('Se muestran como máximo {n} días: desde el {desde}.', { n: MAXIMO_DIAS_VENTAS, desde: diaDeRango(rango.desde, rango.desde, rango.hasta, datos.dia) }), 'info');
      escuchar();
    });
  }

  function elegirFiltros() {
    const todas = transacciones(estado.ventas, estado.cancelaciones, nombreDeCaja);
    const personas = [...new Map(todas.map((tx) => [tx.cajero, tx.cajeroNombre || tx.cajero]))].sort((a, b) => a[1].localeCompare(b[1], 'es'));
    const cajas = [...new Map(todas.map((tx) => [tx.caja, tx.cajaNombre || tx.caja]))].sort((a, b) => a[1].localeCompare(b[1], 'es', { numeric: true }));
    abrirHoja({
      titulo: t('Filtros'),
      nombre: 'filtros',
      construir(hoja) {
        const f = estado.filtros;
        const controles = {
          estado: selector([['', t('Todos')], ['completada', t('Completada')], ['devuelta', t('Devuelta')], ['devolucion', t('Devolución')], ['anulada', t('Anulada')]], f.estado, { 'data-filtro': 'estado' }),
          marca: selector([['', t('Cualquiera')], ['descuento', t('Con descuento')], ['precio', t('Con cambio de precio')], ['anuladas', t('Con artículos anulados')],
            ['autorizada', t('Autorizada por un admin')], ['libre', t('Con venta libre (sin código)')], ['sin-recibo', t('Devolución sin recibo')], ['ninguna', t('Sin marcas')]], f.marca, { 'data-filtro': 'marca' }),
          pago: selector([['', t('Cualquiera')], ...METODOS_PAGO.map((m) => [m, nombreMetodo(m)])], f.pago, { 'data-filtro': 'pago' }),
          caja: selector([['', t('Todas')], ...cajas], cajas.some(([id]) => id === f.caja) ? f.caja : '', { 'data-filtro': 'caja' }),
          cajero: selector([['', t('Todos')], ...personas], personas.some(([id]) => id === f.cajero) ? f.cajero : '', { 'data-filtro': 'cajero' }),
        };
        hoja.fijarPie(
          boton(t('Quitar filtros'), { clase: 'btn--claro', alTocar: () => hoja.cerrar({ ...FILTROS_VACIOS }) }),
          boton(t('Aplicar'), { alTocar: () => hoja.cerrar(Object.fromEntries(Object.entries(controles).map(([clave, control]) => [clave, control.value]))) }),
        );
        return [
          campo(t('Estado'), controles.estado),
          campo(tc('auditoria', 'Marca'), controles.marca),
          campo(t('Forma de pago'), controles.pago),
          h('div', { class: 'campos-2' }, campo(t('Caja'), controles.caja), campo(t('Asociado'), controles.cajero)),
        ];
      },
    }).then((filtros) => {
      if (!filtros) return;
      estado.filtros = filtros;
      pintar();
    });
  }

  // Al cambiar el día, los periodos con nombre se mueven con él.
  alCambiar('dia', () => {
    if (estado.periodo === 'fechas') return;
    [estado.desde, estado.hasta] = periodoDe(estado.periodo, datos.dia);
    escuchar();
  });
  alCambiar(['cajas', 'config', 'red'], pintar);
  escuchar();

  return { elemento: vista.elemento, alRepetir: vista.arriba };
}
