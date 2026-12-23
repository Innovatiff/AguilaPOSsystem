/**
 * App de teléfono · pestaña «Hoy»: el día de la tienda de un vistazo.
 * Lo vendido, las cajas que están vendiendo, los turnos que ya cerraron (con
 * su cuadre), las ventas por hora, las formas de pago y los últimos tickets.
 * Son los números del tablero de computadora (js/inicio.js), al momento.
 */
import { h } from './dom.js';
import { t } from './idioma.js';
import { dinero, fechaLarga, fechaCorta, saludo } from './bo.js';
import { nombreMetodo } from './ticket.js';
import { milisDe } from './turnos.js';
import { mensajeError } from './auth.js';
import {
  resumirDia, promedioDelDia, horasDelDia, partesDePago, ultimasVentas, transacciones, ordenarTurnos, abiertoOtroDia, abrioOtroDia,
} from './tel-calculos.js';
import {
  crearVista, seccion, listaDeFilas, fila, chip, alerta, vacio, esqueleto, graficaTactil, partesConLeyenda, irAPestana, abrir, unaVezPorCuadro, horaDe,
} from './tel-ui.js';
import { datos, alCambiar, hoyDeCache, reintentarDatos, nombreDeCaja } from './tel-datos.js';
import { COLOR_METODO, filaDeTransaccion, filaDeTurno, ticketsS, devolucionesS, avisosDeContexto, pintarIndicadorVivo } from './tel-piezas.js';

const hora24 = (hh) => `${String(hh).padStart(2, '0')}:00`;

export function vistaHoy() {
  const vista = crearVista({ nombre: 'hoy', titulo: t('Hoy'), subtitulo: fechaLarga(datos.dia), conLogo: true });
  const vivo = h('span', { class: 'vivo', role: 'status' });
  vista.fijarAcciones(vivo);

  const heroe = h('section', { class: 'heroe', 'aria-label': t('Ventas de hoy') });
  const avisos = h('div', { dataset: { zona: 'avisos' } });
  const cajas = h('div');
  const cerrados = h('div');
  const grafica = graficaTactil({ descripcion: t('Ventas por hora de hoy') });
  const cuerpoTabla = h('tbody');
  const tablaHoras = h('details', { class: 'desplegable' },
    h('summary', { text: t('Ver como tabla') }),
    h('table', { class: 'tabla-datos' },
      h('thead', null, h('tr', null, h('th', { text: t('Hora') }), h('th', { class: 'num', text: t('Tickets') }), h('th', { class: 'num', text: t('Ventas') }))),
      cuerpoTabla));
  const pagos = h('div', { class: 'tj', dataset: { zona: 'pagos' } });
  const ultimos = h('div');

  vista.cuerpo.append(
    heroe,
    avisos,
    seccion(t('Cajas'), { nombre: 'cajas' }, cajas),
    cerrados,
    seccion(t('Ventas por hora'), { nombre: 'horas', nota: t('Toca una hora') }, h('div', { class: 'tj' }, grafica.elemento, tablaHoras)),
    seccion(t('Formas de pago'), { nombre: 'pagos' }, pagos),
    seccion(t('Últimos tickets'), { nombre: 'ultimos', accion: t('Ver todos'), alAccion: () => irAPestana('ventas') }, ultimos),
  );

  const pintarVivo = () => pintarIndicadorVivo(vivo);

  function pintarHeroe(r) {
    const promedio = promedioDelDia(r);
    const dato = (rotulo, valor, detalle, nombre) => h('div', { class: 'heroe__dato', dataset: { dato: nombre } },
      h('span', { class: 'heroe__dato-rotulo', text: rotulo }),
      h('span', { class: 'heroe__dato-valor', text: valor }),
      h('span', { class: 'heroe__dato-detalle', text: detalle }));
    // Antes de que llegue la primera lista no hay cifra que enseñar: una raya, no «$0.00».
    const listo = datos.ventasListas;
    heroe.replaceChildren(
      h('p', { class: 'heroe__rotulo', text: saludo(datos.personal?.nombre) }),
      h('p', { class: 'heroe__valor', text: listo ? dinero(r.total) : '—', dataset: { cifra: 'total' } }),
      h('p', { class: 'heroe__detalle', text: r.devuelto
        ? t('Todas las cajas, con impuesto · {devuelto} devuelto', { devuelto: dinero(r.devuelto) })
        : t('Todas las cajas, con impuesto') }),
      h('div', { class: 'heroe__fila' },
        dato(t('Tickets'), listo ? r.tickets.toLocaleString('en-CA') : '—', listo ? devolucionesS(r.devoluciones) : '', 'tickets'),
        dato(t('Promedio'), promedio === null ? '—' : dinero(promedio), t('por ticket'), 'promedio'),
        dato(t('{impuesto} cobrado', { impuesto: datos.config.impuestoNombre }), listo ? dinero(r.impuesto) : '—',
          listo ? t('Netas {monto}', { monto: dinero(r.netas) }) : '', 'impuesto')),
    );
  }

  function pintarAvisos() {
    // Primero, lo que hay que saber antes de fiarse de los números: sin conexión, otra zona horaria o un fallo de lectura.
    const lista = [...avisosDeContexto({ deCache: hoyDeCache() || (datos.turnosDeHoyListos && datos.turnosDeHoyDeCache) })];
    // Una lista en vivo que el servidor corta no vuelve sola: se dice, y se ofrece empezar de nuevo.
    const fallos = Object.values(datos.errores).filter(Boolean);
    if (fallos.length > 0) {
      lista.push(alerta({
        tono: 'alerta', icono: 'alerta', nombre: 'sin-actualizar',
        texto: t('Algunos datos dejaron de actualizarse'),
        detalle: t('{error} Lo que ves puede estar atrasado: toca aquí para reintentar.', { error: mensajeError(fallos[0]) }),
        alTocar: () => reintentarDatos(),
      }));
    }
    const pendientes = datos.pendientes.length;
    if (pendientes > 0) {
      lista.push(alerta({
        tono: 'info', icono: 'solicitud', nombre: 'solicitudes',
        texto: pendientes === 1 ? t('1 solicitud pendiente') : t('{n} solicitudes pendientes', { n: pendientes }),
        detalle: t('El personal espera tu respuesta'),
        alTocar: () => abrir('solicitudes'),
      }));
    }
    const conFaltante = datos.turnosCerradosHoy.filter((tu) => tu.diferenciaCentavos < 0);
    if (conFaltante.length > 0) {
      const importe = dinero(-conFaltante.reduce((acc, tu) => acc + tu.diferenciaCentavos, 0));
      lista.push(alerta({
        tono: 'alerta', icono: 'alerta', nombre: 'faltantes',
        texto: conFaltante.length === 1 ? t('Faltante de {importe} en un turno de hoy', { importe }) : t('Faltantes por {importe} en {n} turnos de hoy', { importe, n: conFaltante.length }),
        detalle: conFaltante.map((tu) => `${tu.cajeroNombre} · ${tu.cajaNombre}`).join(', '),
        alTocar: () => (conFaltante.length === 1 ? abrir('turno', { id: conFaltante[0].id }) : irAPestana('turnos')),
      }));
    }
    avisos.replaceChildren(...lista);
  }

  function pintarCajas(r) {
    if (!datos.cajasListas) {
      cajas.replaceChildren(esqueleto(2));
      return;
    }
    if (datos.cajas.length === 0) {
      cajas.replaceChildren(h('div', { class: 'tj' }, vacio('caja', t('Todavía no hay cajas dadas de alta.'))));
      return;
    }
    const abiertoEn = new Map(datos.turnosAbiertos.map((tu) => [tu.caja, tu]));
    cajas.replaceChildren(listaDeFilas(datos.cajas.map((caja) => {
      const turno = abiertoEn.get(caja.id) ?? null;
      if (!caja.activo && !turno) {
        return fila({ icono: 'caja', titulo: caja.nombre, sub: t('Desactivada'), chips: [], datos: { caja: caja.id, estado: 'desactivada' } });
      }
      if (turno) {
        return fila({
          icono: 'caja', tono: 'ok', titulo: caja.nombre,
          sub: turno.cajeroNombre,
          // Un turno que viene de otro día (nadie lo cerró) lo dice: «desde el lun, 21 dic».
          chips: [abiertoOtroDia(turno, datos.dia)
            ? chip(t('Abierta desde el {dia}', { dia: fechaCorta(turno.abiertoEn) }), 'aviso')
            : chip(t('Abierta desde las {hora}', { hora: horaDe(turno.abiertoEn) }), 'abierto')],
          valor: dinero(r.porTurno.get(turno.id) ?? 0), nota: t('hoy'), flecha: false,
          alTocar: () => abrir('turno', { id: turno.id }),
          datos: { caja: caja.id, estado: 'abierta' },
        });
      }
      return fila({ icono: 'caja', titulo: caja.nombre, sub: t('Sin turno abierto'), chips: [chip(t('Libre'), 'neutro')], datos: { caja: caja.id, estado: 'libre' } });
    })));
  }

  function pintarCerrados() {
    const lista = ordenarTurnos(datos.turnosCerradosHoy);
    if (lista.length === 0) {
      cerrados.replaceChildren();
      return;
    }
    cerrados.replaceChildren(seccion(t('Turnos cerrados hoy'), { nombre: 'cerrados', accion: t('Ver turnos'), alAccion: () => irAPestana('turnos') },
      // El que venía de otro día (se quedó abierto y se cerró hoy) lleva su día por delante.
      listaDeFilas(lista.map((tu) => filaDeTurno(tu, { conDia: abrioOtroDia(tu, datos.dia) })))));
  }

  function pintarHoras(r) {
    const horas = horasDelDia(r.porHora);
    grafica.actualizar(horas.map((hh) => ({
      clave: String(hh.hora),
      etiqueta: String(hh.hora),
      titulo: `${hora24(hh.hora)}–${String(hh.hora).padStart(2, '0')}:59`,
      valor: Math.max(0, hh.total),
      detalle: ticketsS(hh.tickets),
    })));
    const conDatos = horas.filter((hh) => hh.conDatos);
    tablaHoras.hidden = conDatos.length === 0;
    cuerpoTabla.replaceChildren(...conDatos.map((hh) => h('tr', null,
      h('td', { text: `${hora24(hh.hora)}–${String(hh.hora).padStart(2, '0')}:59` }),
      h('td', { class: 'num', text: String(hh.tickets) }),
      h('td', { class: 'num', text: dinero(hh.total) }))));
  }

  function pintarPagos(r) {
    pagos.replaceChildren(...partesConLeyenda(partesDePago(r.porMetodo).map((p) => ({
      clave: p.metodo,
      nombre: nombreMetodo(p.metodo),
      valor: p.valor,
      color: COLOR_METODO[p.metodo],
      texto: dinero(p.importe),
      porcentaje: p.porcentaje === null ? '' : t('{n} %', { n: p.porcentaje }),
    })), t('Formas de pago de hoy')));
  }

  function pintarUltimos() {
    if (!datos.ventasListas) {
      ultimos.replaceChildren(esqueleto(3));
      return;
    }
    const recientes = new Set(ultimasVentas(datos.ventas, 6).map((v) => v.id));
    if (recientes.size === 0) {
      ultimos.replaceChildren(h('div', { class: 'tj' }, vacio('ventas', t('Aún no hay ventas hoy.'))));
      return;
    }
    // Con todas las ventas del día delante se sabe cuáles ya se devolvieron.
    const filas = transacciones(datos.ventas, [], nombreDeCaja).filter((tx) => recientes.has(tx.id))
      .sort((a, b) => (milisDe(b.fecha) ?? 0) - (milisDe(a.fecha) ?? 0));
    ultimos.replaceChildren(listaDeFilas(filas.map(filaDeTransaccion)));
  }

  const pintar = unaVezPorCuadro(() => {
    const r = resumirDia(datos.ventas);
    vista.fijarTitulo(t('Hoy'), fechaLarga(datos.dia));
    pintarVivo();
    pintarHeroe(r);
    pintarAvisos();
    pintarCajas(r);
    pintarCerrados();
    pintarHoras(r);
    pintarPagos(r);
    pintarUltimos();
  });

  alCambiar(['ventas', 'cajas', 'config', 'turnos', 'turnosDeHoy', 'solicitudes', 'dia', 'red', 'error'], pintar);
  pintar();

  return { elemento: vista.elemento, alRepetir: vista.arriba };
}
