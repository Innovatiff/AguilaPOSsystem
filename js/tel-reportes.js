/**
 * App de teléfono · Reportes de un periodo, a partir del resumen que cada
 * turno guarda al cerrarse: totales, ventas por día, formas de pago,
 * impuestos, personas, cajas, productos más vendidos y controles.
 * Los mismos números que Reportes en computadora (js/bo-reportes.js); la
 * exportación a CSV y la impresión siguen allá.
 */
import { h } from './dom.js';
import { t } from './idioma.js';
import { dinero, fechaCorta, fechaLarga, formatearDuracion, inicioDia, sumarDias, diasEntre } from './bo.js';
import { leerTurnosConOrigen } from './pos-datos.js';
import { ventasNetas } from './turnos.js';
import { METODOS_PAGO, nombreMetodo, formatearPeso, formatearLibras } from './ticket.js';
import { nombreDepartamentoPorId } from './config-pos.js';
import { mensajeError } from './auth.js';
import { avisar } from './avisos.js';
import { periodoDe, ajustarRango, calcularReporte, productosMasVendidos, departamentosDe, promedioDe } from './tel-calculos.js';
import {
  abrirPantalla, abrirHoja, registrarPantalla, seccion, datos as listaDatos, boton, botonBarra, segmentado, campo, entrada, selector, vacio, esqueleto,
  unaVezPorCuadro, kpi, fila, listaDeFilas, graficaTactil, partesConLeyenda,
} from './tel-ui.js';
import { datos, alCambiar } from './tel-datos.js';
import { COLOR_METODO, ticketsS, turnosS, articulosS, avisosDeContexto, textoDeRango, diaDeRango } from './tel-piezas.js';

const PERIODOS = ['hoy', 'semana', 'mes', 'pasado'];
const MAXIMO_DIAS = 366;
const PRODUCTOS_A_LA_VISTA = 10;
const PRODUCTOS_EN_TOTAL = 25;

/** Lo vendido de un producto: libras, kilos (ventas de antes) y piezas, lo que haya. */
function cantidadVendida(p) {
  const pesos = [p.pesoMilesimasLb ? formatearLibras(p.pesoMilesimasLb) : null, p.pesoGramos ? formatearPeso(p.pesoGramos) : null].filter(Boolean);
  if (pesos.length === 0) return articulosS(p.cantidad);
  return pesos.join(' + ') + (p.cantidad ? ` + ${p.cantidad}` : '');
}

function pantallaReportes() {
  return abrirPantalla({
    titulo: t('Reportes'),
    nombre: 'reportes',
    construir(pantalla) {
      const [desdeInicial, hastaInicial] = periodoDe('mes', datos.dia);
      const estado = {
        periodo: 'mes', desde: desdeInicial, hasta: hastaInicial, tienda: '', caja: '', turnos: [], listos: false, error: null, todosLosProductos: false,
        /** Los turnos salieron de lo guardado en el teléfono (sin conexión): el reporte puede no estar completo. */
        deCache: false,
      };
      let carga = 0;

      const periodos = segmentado([['hoy', t('Hoy')], ['semana', t('7 días')], ['mes', t('Este mes')], ['pasado', t('Mes pasado')]], estado.periodo, (valor) => {
        estado.periodo = valor;
        [estado.desde, estado.hasta] = periodoDe(valor, datos.dia);
        cargar();
      }, { etiqueta: t('Periodo') });
      periodos.classList.add('seg--libre');
      // Los cuatro periodos ocupan todo el ancho; las fechas a mano y los filtros van en la barra de arriba.
      pantalla.herramientas.hidden = false;
      pantalla.herramientas.append(h('div', { class: 'herramientas__fila' }, periodos));
      let filtrosPintados = -1;

      const grafica = graficaTactil({ descripcion: t('Ventas por día del periodo') });

      /** Lee los turnos del periodo. `callado`: sin volver a «cargando» (para poner al día lo que ya se ve). */
      async function cargar({ callado = false } = {}) {
        const esta = ++carga;
        periodos.fijar(estado.periodo === 'fechas' ? null : estado.periodo);
        if (!callado) {
          estado.listos = false;
          estado.error = null;
          estado.todosLosProductos = false;
          pintar();
        }
        try {
          const leidos = await leerTurnosConOrigen(inicioDia(estado.desde), inicioDia(sumarDias(estado.hasta, 1)));
          if (esta !== carga) return; // ya se pidió otro periodo: estos números no son los de la pantalla
          estado.turnos = leidos.turnos;
          estado.deCache = leidos.desdeCache;
          estado.error = null;
        } catch (error) {
          if (esta !== carga) return;
          if (callado) return; // se queda lo que había, con su aviso
          estado.turnos = [];
          estado.error = error;
        }
        estado.listos = true;
        pintar();
      }

      const pintar = unaVezPorCuadro(() => {
        if (!pantalla.abierta) return;
        const nFiltros = [estado.tienda, estado.caja].filter(Boolean).length;
        if (nFiltros !== filtrosPintados) {
          filtrosPintados = nFiltros;
          pantalla.fijarAcciones(botonBarra('calendario', t('Elegir fechas'), elegirFechas), botonBarra('filtro', t('Filtros'), elegirFiltros, nFiltros));
        }
        pantalla.fijarTitulo(t('Reportes'), estado.desde === estado.hasta ? fechaLarga(estado.desde) : textoDeRango(estado.desde, estado.hasta, datos.dia));
        if (estado.error) {
          pantalla.cuerpo.replaceChildren(h('div', { class: 'tj' }, vacio('alerta', t('No se pudieron cargar los turnos: {error}', { error: mensajeError(estado.error) }))));
          return;
        }
        if (!estado.listos) {
          pantalla.cuerpo.replaceChildren(esqueleto(6));
          return;
        }
        const { config } = datos;
        const c = calcularReporte(estado.turnos, { tienda: estado.tienda, caja: estado.caja });
        const r = c.total;
        const notaAbiertos = c.abiertos.length === 0 ? null : h('p', { class: 'nota nota--aviso', dataset: { zona: 'abiertos' }, text: c.abiertos.length === 1
          ? t('1 turno del periodo sigue abierto y todavía no entra en el reporte: se suma cuando se cierra.')
          : t('{n} turnos del periodo siguen abiertos y todavía no entran en el reporte: se suman cuando se cierran.', { n: c.abiertos.length }) });
        // Sin conexión (lo guardado en el teléfono) u otra zona horaria: se dice antes que los números.
        const contexto = avisosDeContexto({ deCache: estado.deCache });
        if (c.cerrados.length === 0) {
          pantalla.cuerpo.replaceChildren(...[...contexto, notaAbiertos, h('div', { class: 'tj' }, vacio('reporte', t('No hay turnos cerrados en este periodo.')))].filter(Boolean));
          return;
        }

        const kpis = h('div', { class: 'kpis', dataset: { zona: 'kpis' } },
          kpi(t('Total vendido'), dinero(r.totalCentavos), t('{turnos} · con {impuesto}', { turnos: c.cerrados.length === 1 ? t('1 turno cerrado') : t('{n} turnos cerrados', { n: c.cerrados.length }), impuesto: config.impuestoNombre }), { ancho: true, nombre: 'total' }),
          kpi(t('Ventas netas'), dinero(ventasNetas(r)), t('Sin impuesto'), { nombre: 'netas' }),
          kpi(t('Tickets/clientes'), r.ventas.toLocaleString('en-CA'), articulosS(r.articulos), { nombre: 'tickets' }),
          kpi(t('Promedio'), r.ventas ? dinero(promedioDe(r)) : '—', t('por ticket'), { nombre: 'promedio' }),
          kpi(t('Descuentos'), dinero(r.descuentosCentavos), '', { nombre: 'descuentos' }));

        // Ventas por día (todos los días del periodo, también los que no vendieron)
        const dias = diasEntre(estado.desde, estado.hasta);
        const porDia = new Map(c.porDia.map((g) => [g.clave, g]));
        let secDias = null;
        if (dias.length > 1) {
          grafica.actualizar(dias.map((d) => {
            const g = porDia.get(d);
            return {
              clave: d,
              etiqueta: dias.length > 10 ? String(Number(d.slice(8))) : fechaCorta(d).replace(/\.$/, '').split(',')[0],
              titulo: fechaCorta(d),
              valor: Math.max(0, g?.resumen.totalCentavos ?? 0),
              detalle: ticketsS(g ? g.resumen.ventas : 0),
            };
          }));
          secDias = seccion(t('Ventas por día'), { nombre: 'dias' }, h('div', { class: 'tj' }, grafica.elemento,
            h('details', { class: 'desplegable' }, h('summary', { text: t('Ver como tabla') }),
              h('table', { class: 'tabla-datos' },
                h('thead', null, h('tr', null, h('th', { text: t('Día') }), h('th', { class: 'num', text: t('Tickets/clientes') }), h('th', { class: 'num', text: t('Total') }))),
                h('tbody', null, dias.filter((d) => porDia.has(d)).map((d) => h('tr', null,
                  h('td', { text: fechaCorta(d) }),
                  h('td', { class: 'num', text: String(porDia.get(d).resumen.ventas) }),
                  h('td', { class: 'num', text: dinero(porDia.get(d).resumen.totalCentavos) }))))))));
        }

        // Formas de pago
        const cobrado = METODOS_PAGO.reduce((acc, m) => acc + Math.max(0, r.porMetodo[m]), 0);
        const secPagos = seccion(t('Formas de pago'), { nombre: 'pagos' }, h('div', { class: 'tj' }, partesConLeyenda(METODOS_PAGO.map((m) => ({
          clave: m,
          nombre: nombreMetodo(m),
          valor: Math.max(0, r.porMetodo[m]),
          color: COLOR_METODO[m],
          texto: dinero(r.porMetodo[m]),
          porcentaje: cobrado > 0 ? t('{n} %', { n: Math.round((Math.max(0, r.porMetodo[m]) / cobrado) * 100) }) : '',
        })), t('Formas de pago del periodo'))));

        // Personas y cajas
        const secPersonas = seccion(t('Por persona'), { nombre: 'personas' }, listaDeFilas(c.porPersona.map((g) => fila({
          icono: 'persona',
          titulo: g.nombre,
          sub: `${turnosS(g.turnos.length)} · ${formatearDuracion(g.resumen.minutos)} · ${ticketsS(g.resumen.ventas)}`,
          libre: true,
          chips: g.diferencia === 0 ? [] : [h('span', { class: `chip chip--${g.diferencia < 0 ? 'alerta' : 'aviso'}`, text: g.diferencia < 0 ? t('Faltante {monto}', { monto: dinero(-g.diferencia) }) : t('Sobrante {monto}', { monto: dinero(g.diferencia) }) })],
          valor: dinero(g.resumen.totalCentavos),
          datos: { persona: g.clave },
        }))));
        const secCajas = c.porCaja.length > 1 ? seccion(t('Por caja'), { nombre: 'cajas' }, listaDeFilas(c.porCaja.map((g) => fila({
          icono: 'caja',
          titulo: g.nombre,
          sub: `${turnosS(g.turnos.length)} · ${ticketsS(g.resumen.ventas)}`,
          valor: dinero(g.resumen.totalCentavos),
          datos: { caja: g.clave },
        })))) : null;

        // Productos más vendidos y venta libre por departamento
        const productos = productosMasVendidos(r, PRODUCTOS_EN_TOTAL);
        const aLaVista = estado.todosLosProductos ? productos : productos.slice(0, PRODUCTOS_A_LA_VISTA);
        const nombreDeProducto = (p) => {
          // «Otros artículos» lo escribe el resumen del turno (js/turnos.js) cuando hay demasiados productos.
          if (p.clave === 'otros') return t('Otros artículos');
          return p.clave.startsWith('d_') ? nombreDepartamentoPorId(config.departamentos, p.clave.slice(2), p.nombre) : p.nombre;
        };
        const secProductos = productos.length === 0 ? null : seccion(t('Productos más vendidos'), { nombre: 'productos' },
          listaDeFilas(aLaVista.map((p, i) => fila({
            titulo: `${i + 1}. ${nombreDeProducto(p)}`,
            sub: cantidadVendida(p),
            libre: true,
            valor: dinero(p.netoCentavos),
            datos: { producto: p.clave },
          }))),
          productos.length > aLaVista.length ? h('div', { class: 'botonera botonera--centro' }, boton(t('Ver los {n}', { n: productos.length }), { clase: 'btn--claro', 'data-accion': 'mas-productos', alTocar: () => {
            estado.todosLosProductos = true;
            pintar();
          } })) : null);
        const deptos = departamentosDe(r);
        const secDeptos = deptos.length === 0 ? null : seccion(t('Venta libre por departamento'), { nombre: 'departamentos' }, listaDeFilas(deptos.map((d) => fila({
          titulo: nombreDepartamentoPorId(config.departamentos, d.id, d.nombre),
          sub: articulosS(d.articulos),
          valor: dinero(d.netoCentavos),
        }))));

        // Impuestos y control
        const secImpuestos = seccion(t('Impuestos'), { nombre: 'impuestos' }, h('div', { class: 'tj' }, listaDatos([
          [t('Ventas con {impuesto}', { impuesto: config.impuestoNombre }), dinero(r.baseGravadaCentavos)],
          [t('Ventas tasa cero'), dinero(r.baseTasaCeroCentavos)],
          [t('Ventas netas'), dinero(ventasNetas(r))],
          [t('{impuesto} cobrado', { impuesto: config.impuestoNombre }), dinero(r.impuestoCentavos)],
          [t('Redondeo del efectivo'), dinero(r.redondeoCentavos)],
          [t('Total'), dinero(r.totalCentavos), { total: true }],
          [t('Devoluciones (sin impuesto)'), dinero(r.devolucionesSinImpuestoCentavos)],
        ])));
        const secControl = seccion(t('Control'), { nombre: 'control' }, h('div', { class: 'tj' }, listaDatos([
          [t('Faltantes de efectivo'), `${dinero(c.faltanteCentavos)} · ${turnosS(c.faltantes.length)}`],
          [t('Sobrantes de efectivo'), `${dinero(c.sobranteCentavos)} · ${turnosS(c.sobrantes.length)}`],
          [t('Devoluciones'), `${dinero(r.devolucionesCentavos)} · ${ticketsS(r.devoluciones)}`],
          [t('Líneas anuladas'), `${r.lineasAnuladas} · ${dinero(r.lineasAnuladasCentavos)}`],
          [t('Tickets cancelados'), `${r.cancelaciones} · ${dinero(r.cancelacionesCentavos)}`],
          [t('Cambios de precio'), String(r.cambiosPrecio)],
          [t('Ventas con autorización'), String(r.autorizadas)],
          [t('Aperturas de cajón'), String(r.aperturasCajon)],
          [t('Retiros a caja fuerte'), dinero(r.efectivo.retirosCentavos)],
          [t('Pagos desde caja'), dinero(r.efectivo.pagosCentavos)],
          [t('Turnos cerrados por un admin'), String(c.forzados)],
        ])));

        pantalla.cuerpo.replaceChildren(...[
          ...contexto, notaAbiertos, kpis, secDias, secPagos, secPersonas, secCajas, secProductos, secDeptos, secImpuestos, secControl,
          h('p', { class: 'nota nota--centro' }, `${t('Para descargar el reporte (CSV) o imprimirlo:')} `,
            h('a', { class: 'enlace enlace--dato', href: `../reportes.html?desde=${estado.desde}&hasta=${estado.hasta}`, text: t('Reportes en la computadora') })),
        ].filter(Boolean));
      });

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
                if (desde.value && hasta.value) hoja.cerrar(ajustarRango(desde.value, hasta.value, MAXIMO_DIAS));
              } }),
            );
            return [
              h('div', { class: 'campos-2' }, campo(t('Desde'), desde), campo(t('Hasta'), hasta)),
              h('p', { class: 'nota', text: t('Como máximo {n} días a la vez.', { n: MAXIMO_DIAS }) }),
            ];
          },
        }).then((rango) => {
          if (!rango) return;
          estado.desde = rango.desde;
          estado.hasta = rango.hasta;
          estado.periodo = PERIODOS.find((clave) => periodoDe(clave, datos.dia).join() === [rango.desde, rango.hasta].join()) ?? 'fechas';
          if (rango.recortado) avisar(t('Se muestran como máximo {n} días: desde el {desde}.', { n: MAXIMO_DIAS, desde: diaDeRango(rango.desde, rango.desde, rango.hasta, datos.dia) }), 'info');
          cargar();
        });
      }

      function elegirFiltros() {
        const cajas = [...new Map(estado.turnos.map((tu) => [tu.caja, tu.cajaNombre]))].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'es', { numeric: true }));
        const tiendas = datos.tiendas.map((tienda) => [tienda.id, tienda.nombre]);
        abrirHoja({
          titulo: t('Filtros'),
          nombre: 'filtros',
          construir(hoja) {
            const tienda = selector([['', t('Todas')], ...tiendas], tiendas.some(([id]) => id === estado.tienda) ? estado.tienda : '', { 'data-filtro': 'tienda' });
            const caja = selector([['', t('Todas')], ...cajas], cajas.some(([id]) => id === estado.caja) ? estado.caja : '', { 'data-filtro': 'caja' });
            hoja.fijarPie(
              boton(t('Quitar filtros'), { clase: 'btn--claro', alTocar: () => hoja.cerrar({ tienda: '', caja: '' }) }),
              boton(t('Aplicar'), { alTocar: () => hoja.cerrar({ tienda: tienda.value, caja: caja.value }) }),
            );
            return h('div', { class: 'campos-2' }, campo(t('Tienda'), tienda), campo(t('Caja'), caja));
          },
        }).then((filtros) => {
          if (!filtros) return;
          estado.tienda = filtros.tienda;
          estado.caja = filtros.caja;
          estado.todosLosProductos = false;
          pintar();
        });
      }

      pantalla.alCerrar(alCambiar(['config', 'tiendas'], pintar));
      // Lo leído sin conexión se vuelve a pedir en cuanto el servidor contesta.
      pantalla.alCerrar(alCambiar('conexion', () => {
        if (estado.deCache || estado.error) cargar({ callado: !estado.error });
      }));
      cargar();
    },
  });
}

registrarPantalla('reportes', pantallaReportes);
