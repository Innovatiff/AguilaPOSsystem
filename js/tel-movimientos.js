/**
 * App de teléfono · Movimientos en vivo: cada acción de las cajas conforme
 * ocurre (venta iniciada, artículo, pago, cancelaciones, efectivo, turnos…),
 * lo más reciente primero. Lo mismo que Movimientos en vivo en computadora
 * (js/bo-movimientos.js): los últimos del día, o el día completo si se pide.
 * Un movimiento con recibo abre su ticket.
 */
import { h } from './dom.js';
import { t } from './idioma.js';
import { inicioDia, sumarDias } from './bo.js';
import { observarEventos, buscarVentasPorFolio } from './pos-datos.js';
import { infoEvento, horaConSegundos, cumpleFiltros, textoEvento, GRUPOS_EVENTO } from './eventos.js';
import { mensajeError } from './auth.js';
import { avisar } from './avisos.js';
import { abrirPantalla, registrarPantalla, abrir, chip, boton, segmentado, pildora, vacio, esqueleto, porTandas, unaVezPorCuadro } from './tel-ui.js';
import { datos, alCambiar, estadoDeRed } from './tel-datos.js';

const ULTIMOS = 60;
const movimientosDelDia = (n) => (n === 1 ? t('1 movimiento del día') : t('{n} movimientos del día', { n }));

async function abrirRecibo(folio) {
  try {
    const venta = datos.ventas.find((v) => v.folio === folio) ?? (await buscarVentasPorFolio(folio))[0];
    if (venta) abrir('ticket', { venta });
    else avisar(t('No existe el recibo {folio}.', { folio }), 'error');
  } catch (error) {
    avisar(t('No se pudo buscar el recibo: {error}', { error: mensajeError(error) }), 'error');
  }
}

function pantallaMovimientos() {
  return abrirPantalla({
    titulo: t('Movimientos en vivo'),
    nombre: 'movimientos',
    construir(pantalla) {
      const estado = { dia: datos.dia, grupo: '', todos: false };
      let eventos = [];
      let listos = false;
      let error = null;
      let vistos = new Set(); // para resaltar los que llegan en vivo
      let primeraCarga = true; // lo que viene de lo guardado en el teléfono no es «nuevo»
      let firma = '';
      let dejar = null;

      const esHoy = () => estado.dia === datos.dia;
      const vivo = h('span', { class: 'vivo', role: 'status' });
      pantalla.fijarAcciones(vivo);
      const dias = segmentado([['hoy', t('Hoy')], ['ayer', t('Ayer')]], 'hoy', (valor) => {
        estado.dia = valor === 'hoy' ? datos.dia : sumarDias(datos.dia, -1);
        escuchar();
      }, { etiqueta: t('Día') });
      const grupos = h('div', { class: 'deslizable', role: 'group', 'aria-label': t('Tipo') });
      pantalla.herramientas.hidden = false;
      pantalla.herramientas.append(h('div', { class: 'herramientas__fila' }, dias), grupos);
      const lista = h('div', { dataset: { zona: 'movimientos' } });
      pantalla.cuerpo.append(lista);

      function filaDe(e) {
        const info = infoEvento(e.tipo);
        const { hora, meridiano } = horaConSegundos(e.fecha);
        const nuevo = !primeraCarga && !vistos.has(e.id);
        const contenido = [
          h('span', { class: 'mov__hora' }, h('span', { text: hora.replace(/^0/, '') }), h('small', { text: meridiano })),
          h('span', { class: 'mov__cuerpo' },
            h('span', { class: 'mov__cab' }, chip(info.etiqueta, info.chip)),
            h('span', { class: 'mov__texto', text: textoEvento(e) }),
            h('span', { class: 'mov__quien', text: [e.cajeroNombre || e.cajero, e.cajaNombre || e.caja].filter(Boolean).join(' · ') })),
        ];
        const clase = `mov${nuevo ? ' mov--nuevo' : ''}`;
        return h('li', { dataset: { tipo: e.tipo } }, e.folio
          ? h('button', { type: 'button', class: clase, title: t('Abrir el recibo {folio}', { folio: e.folio }), onclick: () => abrirRecibo(e.folio) }, contenido)
          : h('div', { class: clase }, contenido));
      }

      /** Cuántos se ven: los últimos del día, el día completo, o los que dejan los filtros. */
      function textoDelPie(filtrados) {
        if (!estado.todos && eventos.length >= ULTIMOS) return t('Los últimos {n} movimientos del día.', { n: ULTIMOS });
        if (filtrados !== eventos.length) return t('{n} de {total} movimientos del día', { n: filtrados, total: eventos.length });
        return movimientosDelDia(eventos.length);
      }

      const pintar = unaVezPorCuadro(() => {
        if (!pantalla.abierta) return;
        const red = estadoDeRed();
        vivo.hidden = !esHoy();
        vivo.className = `vivo${red === 'vivo' ? '' : ' vivo--sin-red'}`;
        vivo.textContent = red === 'vivo' ? t('En vivo') : red === 'sin-red' ? t('Sin conexión') : t('Conectando…');
        grupos.replaceChildren(
          pildora(t('Todos'), { pulsada: estado.grupo === '', datos: { grupo: '' }, alTocar: () => elegirGrupo('') }),
          ...GRUPOS_EVENTO.map(([valor, texto]) => pildora(texto, { pulsada: estado.grupo === valor, datos: { grupo: valor }, alTocar: () => elegirGrupo(valor) })));
        if (error && eventos.length === 0) {
          lista.replaceChildren(h('div', { class: 'tj' }, vacio('alerta', t('No se pudieron cargar los movimientos: {error}', { error: mensajeError(error) }))));
          return;
        }
        if (!listos) {
          lista.replaceChildren(esqueleto(6));
          return;
        }
        const filtrados = eventos.filter((e) => cumpleFiltros(e, { grupo: estado.grupo }));
        if (filtrados.length === 0) {
          let texto = t('Ningún movimiento con esos filtros.');
          if (eventos.length === 0) texto = esHoy() ? t('Todavía no hay movimientos hoy. Aparecen aquí en cuanto una caja vende.') : t('No hubo movimientos ese día.');
          lista.replaceChildren(h('div', { class: 'tj' }, vacio('vivo', texto)));
        } else {
          const tarjeta = h('ul', { class: 'tj tj--lista lista' });
          const pie = h('div', { class: 'movs__pie' },
            h('p', { class: 'nota', text: textoDelPie(filtrados.length) }),
            estado.todos || eventos.length >= ULTIMOS
              ? boton(estado.todos ? t('Ver solo los últimos') : t('Ver todos los movimientos'), { clase: 'btn--claro', 'data-accion': 'todos', alTocar: () => {
                estado.todos = !estado.todos;
                escuchar();
              } })
              : null);
          lista.replaceChildren(porTandas(filtrados.length, (desde, hasta) => {
            for (const e of filtrados.slice(desde, hasta)) tarjeta.append(filaDe(e));
            return desde === 0 ? tarjeta : null;
          }, { tanda: 80 }), pie);
        }
        vistos = new Set(eventos.map((e) => e.id));
      });

      function elegirGrupo(valor) {
        estado.grupo = valor;
        pantalla.cuerpo.scrollTo(0, 0);
        pintar();
      }

      function escuchar() {
        dejar?.();
        eventos = [];
        listos = false;
        error = null;
        primeraCarga = true;
        firma = '';
        vistos = new Set();
        dias.fijar(esHoy() ? 'hoy' : 'ayer');
        dejar = observarEventos({ desde: inicioDia(estado.dia), hasta: inicioDia(sumarDias(estado.dia, 1)), limite: estado.todos ? null : ULTIMOS }, (nuevos, { desdeCache }) => {
          const nueva = nuevos.map((e) => e.id).join();
          const cambio = nueva !== firma || !listos;
          listos = true;
          error = null;
          if (cambio) { // los movimientos no cambian: si son los mismos, no se vuelve a pintar
            firma = nueva;
            eventos = nuevos;
            pintar();
          }
          if (!desdeCache) primeraCarga = false; // de aquí en adelante, lo que llegue se resalta
        }, (fallo) => {
          error = fallo;
          listos = true;
          pintar();
        });
        pintar();
      }

      const dejarDeOir = alCambiar(['red', 'dia'], (tema) => {
        // A medianoche, «hoy» cambia de día.
        if (tema === 'dia') {
          estado.dia = datos.dia;
          escuchar();
        } else pintar();
      });
      pantalla.alCerrar(() => {
        dejar?.();
        dejarDeOir();
      });
      escuchar();
    },
  });
}

registrarPantalla('movimientos', pantallaMovimientos);
