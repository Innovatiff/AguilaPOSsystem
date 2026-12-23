/**
 * App de teléfono · pestaña «Turnos»: quién abrió cada caja, cuánto vendió y
 * cómo cuadró el efectivo; y la pantalla de un turno, con el efectivo paso a
 * paso, sus tickets, el corte X/Z y el cierre desde administración.
 * Lo mismo que Turnos en computadora (js/bo-turnos.js).
 */
import { h } from './dom.js';
import { t } from './idioma.js';
import { dinero, cuando, fechaCorta, formatearDuracion, inicioDia, sumarDias, textoMotivo } from './bo.js';
import { resumirTurno, ventasNetas, minutosTurno, diferenciasResumen, milisDe, nombreMovimiento, filasConteo } from './turnos.js';
import { METODOS_PAGO, nombreMetodo, nombreDenominacion } from './ticket.js';
import { centavosDesdeTexto } from './precios.js';
import { leerTurnosConOrigen, leerTurnoCompleto, cerrarTurno } from './pos-datos.js';
import { esperarConfirmacion } from './productos.js';
import { reciboTurno, imprimir } from './recibo.js';
import { mensajeError } from './auth.js';
import { avisar } from './avisos.js';
import {
  periodoDe, ajustarRango, cumpleTurno, ordenarTurnos, resumenDeTurnos, vendidoPorTurno, pasosDeEfectivo, agruparPorDia, transacciones,
} from './tel-calculos.js';
import {
  crearVista, abrirPantalla, abrirHoja, registrarPantalla, seccion, datos as listaDatos, boton, botonBarra, icono, segmentado, campo, entrada, selector,
  vacio, esqueleto, porTandas, unaVezPorCuadro, kpi, fila, listaDeFilas, mensaje, horaDe,
} from './tel-ui.js';
import { datos, alCambiar, nombreDeCaja, tiendaDe, leerTurnosDeHoy, hoyDeCache } from './tel-datos.js';
import { filaDeTurno, chipsDeTurno, filaDeTransaccion, ticketsS, turnosS, avisosDeContexto, textoDeRango, diaDeRango, vigilarEnvio } from './tel-piezas.js';

const PERIODOS = ['hoy', 'ayer', 'semana', 'mes'];
const FILTROS_VACIOS = Object.freeze({ caja: '', persona: '', estado: '' });
/** Un rango a mano puede abarcar hasta un año (un documento por turno: es poco). */
const MAXIMO_DIAS_TURNOS = 366;

const cajasVendiendo = (n) => (n === 1 ? t('1 caja vendiendo') : t('{n} cajas vendiendo', { n }));
const personasS = (n) => (n === 1 ? t('1 persona') : t('{n} personas', { n }));
const cerradosS = (n) => (n === 1 ? t('1 cerrado') : t('{n} cerrados', { n }));
const abiertosS = (n) => (n === 1 ? t('1 abierto') : t('{n} abiertos', { n }));
const cuantosTurnos = (n, total) => (n !== total ? t('{n} de {total} turnos', { n, total }) : turnosS(n));

function nombreDeDia(dia) {
  if (dia === datos.dia) return t('Hoy');
  if (dia === sumarDias(datos.dia, -1)) return t('Ayer');
  return dia ? fechaCorta(dia) : '—';
}

// ------------------------------------------------------------- pantalla de un turno

function nombreDePaso(clave) {
  switch (clave) {
    case 'fondo': return t('Fondo inicial');
    case 'ventas': return t('Ventas en efectivo');
    case 'devoluciones': return t('Devoluciones en efectivo');
    case 'retiros': return t('Retiros');
    case 'entradas': return t('Entradas');
    default: return t('Pagos desde caja');
  }
}

/** El efectivo del turno, paso a paso, hasta lo esperado; y cómo quedó contra lo contado. */
function tarjetaEfectivo(turno, resumen) {
  const abierto = turno.estado === 'abierto';
  const e = resumen.efectivo;
  const contado = turno.efectivoContadoCentavos ?? null;
  const diferencia = turno.diferenciaCentavos ?? null;
  const filas = pasosDeEfectivo(e).map((p) => h('div', { class: 'efectivo__fila', dataset: { paso: p.clave } },
    h('dt', { text: nombreDePaso(p.clave) }),
    h('dd', { text: `${p.clave === 'fondo' ? '' : (p.signo > 0 ? '+ ' : '− ')}${dinero(p.centavos)}` })));
  filas.push(h('div', { class: 'efectivo__fila efectivo__fila--total', dataset: { paso: 'esperado' } },
    h('dt', { text: abierto ? t('Debe haber en el cajón') : t('Efectivo esperado') }),
    h('dd', { text: dinero(e.esperadoCentavos) })));
  if (contado !== null) {
    filas.push(h('div', { class: 'efectivo__fila', dataset: { paso: 'contado' } }, h('dt', { text: t('Contado') }), h('dd', { text: dinero(contado) })));
  }

  let resultado = null;
  if (!abierto) {
    const tipo = diferencia === null ? 'sin-conteo' : diferencia === 0 ? 'cuadra' : diferencia < 0 ? 'faltante' : 'sobrante';
    const texto = { 'sin-conteo': t('Sin conteo'), cuadra: t('Cuadra'), faltante: t('Faltante'), sobrante: t('Sobrante') }[tipo];
    resultado = h('div', { class: `efectivo__resultado efectivo__resultado--${tipo}`, dataset: { resultado: tipo } },
      h('span', { text: texto }),
      diferencia === null ? null : h('strong', { text: dinero(Math.abs(diferencia)) }));
  }

  const conteo = filasConteo(turno.conteo);
  const contadas = conteo ? conteo.filas.filter((f) => f.cantidad > 0) : [];
  const desglose = contadas.length
    ? h('details', { class: 'desplegable', dataset: { zona: 'conteo' } },
      h('summary', { text: t('Billetes y monedas contados') }),
      h('table', { class: 'tabla-datos' },
        h('thead', null, h('tr', null, h('th', { scope: 'col', text: t('Billete o moneda') }), h('th', { scope: 'col', class: 'num', text: t('Cant.') }), h('th', { scope: 'col', class: 'num', text: t('Importe') }))),
        h('tbody', null, contadas.map((f) => h('tr', null,
          h('td', { text: nombreDenominacion(f.denominacion) }), h('td', { class: 'num', text: String(f.cantidad) }), h('td', { class: 'num', text: dinero(f.importeCentavos) }))))))
    : null;

  let nota = null;
  if (abierto) nota = t('El turno sigue abierto: es lo que debería haber en el cajón en este momento.');
  else if (diferencia === null) nota = t('Al cerrar no se contó el efectivo, así que no se sabe si cuadró.');
  else if (contado !== null && turno.conteo === null) nota = t('Se escribió solo el total, sin contar billetes y monedas.');

  return h('div', { class: 'tj' },
    h('dl', { class: 'efectivo' }, filas),
    resultado,
    desglose,
    nota ? h('p', { class: 'nota nota--tarjeta', text: nota }) : null);
}

function hojaCorte(turno, resumen, tipo) {
  const opciones = { tienda: tiendaDe(turno.tienda), config: datos.config, tipo };
  return abrirHoja({
    titulo: tipo === 'X' ? t('Corte X') : t('Corte Z'),
    nombre: 'corte',
    construir(hoja) {
      const recibo = reciboTurno(turno, resumen, opciones);
      recibo.classList.add('recibo--vista');
      hoja.fijarPie(boton(tipo === 'X' ? t('Imprimir corte X') : t('Imprimir corte Z'), { icono: 'imprimir', alTocar: () => imprimir(reciboTurno(turno, resumen, opciones)) }));
      return h('div', { class: 'vista-recibo' }, recibo);
    },
  });
}

/**
 * Compara el corte guardado al cerrar con uno recalculado desde las ventas, y lo dice en una hoja.
 * `deCache`: las ventas salieron de lo guardado en el teléfono (sin conexión); pueden faltar, así
 * que no se compara: diría «no cuadra» sin ser verdad.
 */
function hojaVerificar(turno, recalculado, ventas, movimientos, deCache = false) {
  let tipo = 'ok';
  let texto;
  if (deCache) {
    tipo = 'aviso';
    texto = t('Sin conexión: para verificar hacen falta las ventas que tiene el servidor. Inténtalo cuando vuelva el internet.');
  } else if (!turno.resumen) {
    tipo = 'error';
    texto = t('Este turno no tiene resumen guardado.');
  } else {
    const diferencias = diferenciasResumen(turno.resumen, recalculado);
    if (diferencias.length === 0) {
      texto = t('Cuadra: el corte guardado coincide con los {tickets} tickets y {movimientos} movimientos registrados.', { tickets: ventas.length, movimientos: movimientos.length });
    } else {
      tipo = 'error';
      // {campo} es el nombre del campo del resumen (ventas, totalCentavos…): se muestra tal cual.
      const esCuenta = (c) => c.startsWith('ventas') || c === 'devoluciones';
      const lista = diferencias.map((d) => t('{campo}: guardado {guardado}, ahora {ahora}', {
        campo: d.campo,
        guardado: esCuenta(d.campo) ? d.guardado : dinero(d.guardado),
        ahora: esCuenta(d.campo) ? d.recalculado : dinero(d.recalculado),
      })).join(' · ');
      texto = t('No cuadra ({diferencias}). Suele pasar si una caja sin conexión envió tickets después del cierre.', { diferencias: lista });
    }
  }
  return abrirHoja({
    titulo: t('Verificar contra las ventas'),
    nombre: 'verificar',
    construir(hoja) {
      const aviso = mensaje();
      aviso.mostrar(tipo, texto);
      aviso.dataset.resultado = tipo;
      hoja.fijarPie(boton(t('Cerrar'), { clase: 'btn--claro', alTocar: () => hoja.cerrar() }));
      return aviso;
    },
  });
}

/**
 * Cierra desde el teléfono un turno que quedó abierto (la cajera se fue sin cerrar).
 * Igual que en computadora: el corte se calcula con lo que el servidor tiene al
 * confirmar, no con lo que se leyó al abrir la pantalla; sin conexión no se cierra.
 *
 * Cerrar sin escribir el efectivo contado se pregunta aparte, y entonces lo que
 * queda bajo el dedo es «Contar primero»: tocar dos o tres veces en el mismo
 * sitio (el botón «Cerrar este turno» cae justo debajo) nunca cierra un turno.
 *
 * `alCerrarse(resultado, promesa)` se llama cuando el cierre ya salió ('confirmado'
 * o 'pendiente'), aunque la hoja se haya descartado mientras tanto con «atrás».
 */
function hojaCerrarTurno(turno, alCerrarse) {
  return abrirHoja({
    titulo: t('Cerrar el turno de {cajera}', { cajera: turno.cajeroNombre }),
    nombre: 'cerrar-turno',
    construir(hoja) {
      const contado = entrada({ inputmode: 'decimal', placeholder: t('ej. 154.50'), precio: true, 'data-campo': 'contado' });
      // Nota propuesta, editable: se guarda tal como queda (en el idioma de quien cierra).
      const nota = entrada({ maxlength: 200, value: t('Cerrado desde el teléfono'), 'data-campo': 'nota' });
      const aviso = mensaje();
      const confirmar = boton(t('Cerrar el turno'), { clase: 'btn--peligro', tipo: 'submit' });
      confirmar.setAttribute('form', 'forma-cerrar-turno');
      const cancelar = boton(t('Cancelar'), { clase: 'btn--claro', alTocar: () => hoja.cerrar() });
      const sinContar = boton(t('Cerrar sin contar'), { clase: 'btn--peligro', 'data-accion': 'sin-contar', alTocar: () => cerrar({ aceptaSinContar: true }) });
      const escribir = boton(t('Contar primero'), { 'data-accion': 'contar-primero', alTocar: () => {
        pieNormal();
        contado.focus({ preventScroll: true });
      } });
      let ocupada = false;
      const ocupar = (si) => {
        ocupada = si;
        for (const b of [confirmar, cancelar, sinContar, escribir]) b.disabled = si;
      };
      const pieNormal = () => {
        aviso.mostrar('', '');
        hoja.fijarPie(cancelar, confirmar);
      };
      const forma = h('form', { novalidate: true, id: 'forma-cerrar-turno' },
        h('p', { class: 'hoja__texto', text: t('{caja} · abierto desde {desde}. La caja queda libre y el turno se cierra a tu nombre. Si la caja sigue encendida, la cajera verá que su turno se cerró.', { caja: turno.cajaNombre, desde: cuando(turno.abiertoEn) }) }),
        campo(t('Efectivo contado en el cajón ($)'), contado),
        campo(t('Nota'), nota),
        aviso);
      contado.addEventListener('input', () => {
        if (!ocupada) pieNormal();
      });

      async function cerrar({ aceptaSinContar = false } = {}) {
        if (ocupada) return;
        let contadoCentavos = null;
        try {
          if (contado.value.trim() !== '') contadoCentavos = centavosDesdeTexto(contado.value);
        } catch (error) {
          pieNormal();
          aviso.mostrar('error', error.message);
          return;
        }
        if (contadoCentavos === null && !aceptaSinContar) {
          aviso.mostrar('aviso', t('No escribiste el efectivo contado. Sin él, el turno queda «sin conteo» y no se sabrá si la caja cuadró.'));
          hoja.fijarPie(sinContar, escribir);
          return;
        }
        ocupar(true);
        try {
          let actual;
          try {
            actual = await leerTurnoCompleto(turno.id, { servidor: true });
          } catch {
            throw new Error(t('Sin conexión con el servidor: para cerrar el turno hacen falta sus últimas ventas y movimientos. Intenta de nuevo cuando haya internet.'));
          }
          if (actual.turno?.estado !== 'abierto') throw new Error(t('Este turno ya se cerró.'));
          const resumen = resumirTurno({ turno: actual.turno, ventas: actual.ventas, movimientos: actual.movimientos, departamentos: datos.config.departamentos, hasta: Date.now() });
          const diferencia = contadoCentavos === null ? null : contadoCentavos - resumen.efectivo.esperadoCentavos;
          const promesa = cerrarTurno({
            turno: actual.turno, resumen, contadoCentavos, conteo: null, diferenciaCentavos: diferencia, nota: nota.value.trim() || null, quien: datos.personal.usuario,
          });
          promesa.catch(() => {});
          // 'pendiente': ya está en cola (red lenta). No es un error: otro toque mandaría un segundo cierre.
          const resultado = await esperarConfirmacion(promesa, 10000);
          alCerrarse(resultado, promesa);
          hoja.cerrar(resultado);
        } catch (error) {
          const texto = t('No se pudo cerrar: {error}', { error: error?.code ? mensajeError(error) : error.message });
          if (hoja.abierta) {
            ocupar(false);
            pieNormal();
            aviso.mostrar('error', texto);
          } else {
            // La hoja ya no está (se descartó mientras se cerraba): el fallo se dice igual.
            avisar(texto, 'error', 0);
          }
        }
      }

      forma.addEventListener('submit', (ev) => {
        ev.preventDefault();
        cerrar();
      });
      pieNormal();
      return forma;
    },
  });
}

function filaDeMovimiento(m) {
  const motivo = textoMotivo(m);
  return fila({
    icono: m.tipo === 'apertura' ? 'caja' : 'efectivo',
    tono: m.tipo === 'entrada' ? 'ok' : m.tipo === 'apertura' ? '' : 'aviso',
    titulo: nombreMovimiento(m.tipo),
    sub: [horaDe(m.fecha), motivo].filter(Boolean).join(' · '),
    libre: true,
    valor: m.tipo === 'apertura' ? null : `${m.tipo === 'entrada' ? '+ ' : '− '}${dinero(m.importeCentavos)}`,
    datos: { movimiento: m.tipo },
  });
}

function pintarTurno(pantalla, { turno, ventas, movimientos, desdeCache = false }, recargar) {
  const abierto = turno.estado === 'abierto';
  const config = datos.config;
  const recalculado = resumirTurno({ turno, ventas, movimientos, departamentos: config.departamentos, hasta: abierto ? Date.now() : (milisDe(turno.cerradoEn) ?? Date.now()) });
  const resumen = abierto ? recalculado : (turno.resumen ?? recalculado);
  const tipo = abierto ? 'X' : 'Z';
  const cancelaciones = movimientos.filter((m) => m.tipo === 'cancelacion');
  const deEfectivo = movimientos.filter((m) => m.tipo !== 'cancelacion').sort((a, b) => (milisDe(a.fecha) ?? 0) - (milisDe(b.fecha) ?? 0));
  const filas = transacciones(ventas, cancelaciones, nombreDeCaja);

  // Lo que conviene mirar de un turno; lo que no hubo no se lista.
  const porRevisar = [
    resumen.descuentosCentavos ? [t('Descuentos'), dinero(resumen.descuentosCentavos)] : null,
    resumen.devoluciones ? [t('Devoluciones'), `${resumen.devoluciones} · ${dinero(resumen.devolucionesCentavos)}`] : null,
    resumen.lineasAnuladas ? [t('Líneas anuladas'), `${resumen.lineasAnuladas} · ${dinero(resumen.lineasAnuladasCentavos)}`] : null,
    resumen.cancelaciones ? [t('Tickets cancelados'), `${resumen.cancelaciones} · ${dinero(resumen.cancelacionesCentavos)}`] : null,
    resumen.aperturasCajon ? [t('Aperturas de cajón'), String(resumen.aperturasCajon)] : null,
    resumen.autorizadas ? [t('Con autorización'), String(resumen.autorizadas)] : null,
  ].filter(Boolean);

  pantalla.fijarTitulo(turno.cajeroNombre, `${turno.cajaNombre} · ${fechaCorta(turno.abiertoEn)}`);
  pantalla.fijarAcciones(botonBarra('refrescar', t('Actualizar'), () => recargar()));
  pantalla.fijarPie(
    boton(abierto ? t('Ver el corte X') : t('Ver el corte Z'), { clase: 'btn--claro', icono: 'ventas', alTocar: () => hojaCorte(turno, resumen, tipo) }),
    abierto
      ? boton(t('Cerrar este turno'), { clase: 'btn--peligro', alTocar: () => hojaCerrarTurno(turno, (resultado, promesa) => {
        const refrescar = () => {
          leerTurnosDeHoy();
          if (pantalla.abierta) recargar();
        };
        if (resultado === 'pendiente') {
          // Sigue en cola: el aviso se queda hasta que el servidor conteste, y entonces se dice cómo acabó.
          const enCola = avisar(t('El cierre quedó en cola y se envía solo en cuanto vuelva la conexión. No lo cierres otra vez; deja la app abierta hasta que se envíe.'), 'aviso', 0);
          vigilarEnvio(promesa,
            (error) => t('El cierre del turno de {cajera} no se guardó: {error}', { cajera: turno.cajeroNombre, error: mensajeError(error) }),
            (error) => {
              enCola.remove();
              if (!error) avisar(t('Turno cerrado'), 'ok');
              refrescar();
            });
        } else {
          avisar(t('Turno cerrado'), 'ok');
        }
        refrescar();
      }) })
      : boton(t('Verificar'), { clase: 'btn--claro', icono: 'ok', alTocar: () => hojaVerificar(turno, recalculado, ventas, movimientos, desdeCache) }),
  );

  // Los tickets de la lista: ventas y devoluciones; los cancelados van aparte en el título.
  const nCancelados = filas.filter((tx) => tx.estado === 'anulada').length;
  const nTickets = filas.length - nCancelados;
  const notaCancelados = nCancelados === 0 ? '' : (nCancelados === 1 ? t('y 1 cancelado') : t('y {n} cancelados', { n: nCancelados }));

  pantalla.cuerpo.replaceChildren(
    ...avisosDeContexto({ deCache: desdeCache }),
    h('div', { class: 'cabeza' },
      h('p', { class: 'cabeza__rotulo', text: abierto ? t('Vendido hasta ahora') : t('Vendido') }),
      h('p', { class: 'cabeza__valor', text: dinero(resumen.totalCentavos), dataset: { cifra: 'vendido' } }),
      h('p', { class: 'cabeza__detalle', text: `${ticketsS(resumen.ventas + resumen.devoluciones)} · ${formatearDuracion(abierto ? minutosTurno(turno) : resumen.minutos)}` }),
      h('div', { class: 'chips' }, chipsDeTurno(turno, { conImporte: false }))),
    seccion(t('Efectivo'), { nombre: 'efectivo' }, tarjetaEfectivo(turno, resumen)),
    seccion(t('Ventas'), { nombre: 'ventas' }, h('div', { class: 'tj' }, listaDatos([
      [t('Tickets'), String(resumen.ventas + resumen.devoluciones)],
      [t('Ventas netas'), dinero(ventasNetas(resumen))],
      [config.impuestoNombre, dinero(resumen.impuestoCentavos)],
      [t('Total'), dinero(resumen.totalCentavos), { total: true }],
      ...METODOS_PAGO.filter((m) => m !== 'otro' || (resumen.porMetodo[m] ?? 0) !== 0).map((m) => [nombreMetodo(m), dinero(resumen.porMetodo[m] ?? 0)]),
    ]))),
    seccion(t('Para revisar'), { nombre: 'revisar' }, porRevisar.length
      ? h('div', { class: 'tj' }, listaDatos(porRevisar))
      : h('p', { class: 'nota', text: t('Nada fuera de lo normal: sin descuentos, devoluciones, anulaciones ni aperturas de cajón.') })),
    seccion(t('Detalles'), { nombre: 'detalles' }, h('div', { class: 'tj' }, listaDatos([
      [t('Persona'), `${turno.cajeroNombre} (${turno.cajero})`],
      [t('Caja'), `${turno.cajaNombre} · ${turno.tiendaNombre}`],
      [t('Apertura'), cuando(turno.abiertoEn)],
      [t('Cierre'), abierto ? t('Sigue abierto') : cuando(turno.cerradoEn)],
      [t('Horas en caja'), formatearDuracion(abierto ? minutosTurno(turno) : resumen.minutos)],
      turno.cierreForzado ? [t('Cerró'), t('{quien} (administrador)', { quien: turno.cerradoPor })] : null,
      turno.notaCierre ? [t('Nota'), turno.notaCierre] : null,
    ]))),
    seccion(t('Movimientos de efectivo ({n})', { n: deEfectivo.length }), { nombre: 'movimientos' },
      deEfectivo.length
        ? listaDeFilas(deEfectivo.map(filaDeMovimiento))
        : h('p', { class: 'nota', text: t('Sin retiros, entradas ni aperturas de cajón.') })),
    seccion(t('Tickets ({n})', { n: nTickets }), { nombre: 'tickets', nota: notaCancelados },
      filas.length
        ? porTandas(filas.length, (desde, hasta, contenedor) => {
          // Una sola tarjeta que crece con cada tanda.
          let lista = contenedor.querySelector('ul');
          const nuevos = [];
          if (!lista) {
            lista = h('ul', { class: 'tj tj--lista lista' });
            nuevos.push(lista);
          }
          for (const tx of filas.slice(desde, hasta)) lista.append(h('li', null, filaDeTransaccion(tx)));
          return nuevos;
        }, { tanda: 50 })
        : h('p', { class: 'nota', text: t('Sin tickets.') })),
  );
}

function pantallaTurno({ id }) {
  return abrirPantalla({
    titulo: t('Turno'),
    nombre: 'turno',
    construir(pantalla) {
      let carga = 0;
      let deCache = false;
      const cargar = async () => {
        const esta = ++carga;
        const error = (texto) => pantalla.cuerpo.replaceChildren(h('div', { class: 'tj' }, vacio('alerta', texto)));
        let leido;
        try {
          leido = await leerTurnoCompleto(id);
        } catch (fallo) {
          if (pantalla.abierta && esta === carga) error(t('No se pudo leer el turno: {error}', { error: mensajeError(fallo) }));
          return;
        }
        if (!pantalla.abierta || esta !== carga) return;
        if (!leido.turno) {
          error(t('Ese turno no existe.'));
          return;
        }
        deCache = leido.desdeCache === true;
        pintarTurno(pantalla, leido, cargar);
      };
      // Lo que se leyó sin conexión se vuelve a pedir en cuanto el servidor contesta.
      pantalla.alCerrar(alCambiar('conexion', () => {
        if (deCache) cargar();
      }));
      cargar();
      return esqueleto(6);
    },
  });
}

registrarPantalla('turno', pantallaTurno);

// ------------------------------------------------------------- la lista

export function vistaTurnos() {
  const vista = crearVista({ nombre: 'turnos', titulo: t('Turnos') });
  const estado = {
    periodo: 'hoy',
    desde: datos.dia,
    hasta: datos.dia,
    filtros: { ...FILTROS_VACIOS },
    turnos: [],
    listos: false,
    error: null,
    /** La lista salió de lo guardado en el teléfono (sin conexión): puede no estar completa. */
    deCache: false,
  };
  let carga = 0;

  const soloHoy = () => estado.desde === datos.dia && estado.hasta === datos.dia;
  const incluyeHoy = () => estado.desde <= datos.dia && estado.hasta >= datos.dia;

  // ----- herramientas: periodo, fechas y filtros
  const periodos = segmentado([['hoy', t('Hoy')], ['ayer', t('Ayer')], ['semana', t('7 días')], ['mes', t('Mes')]], estado.periodo, (valor) => {
    estado.periodo = valor;
    [estado.desde, estado.hasta] = periodoDe(valor, datos.dia);
    cargar();
  }, { etiqueta: t('Periodo') });
  const btnFechas = h('button', { type: 'button', class: 'btn-cuadro', 'aria-label': t('Elegir fechas'), onclick: elegirFechas }, icono('calendario'));
  const contadorFiltros = h('span', { class: 'btn-cuadro__n', hidden: true });
  const btnFiltros = h('button', { type: 'button', class: 'btn-cuadro', 'aria-label': t('Filtros'), onclick: elegirFiltros }, icono('filtro'), contadorFiltros);
  vista.herramientas.hidden = false;
  vista.herramientas.append(h('div', { class: 'herramientas__fila' }, periodos, btnFechas, btnFiltros));

  // ----- datos
  /** Lee los turnos del periodo. `callado`: sin mostrar «cargando» (para refrescar lo que ya se ve). */
  async function cargar({ callado = false } = {}) {
    const esta = ++carga;
    periodos.fijar(estado.periodo === 'fechas' ? null : estado.periodo);
    if (soloHoy()) {
      // Los turnos de hoy ya se leen para toda la app (y se vuelven a leer cuando uno abre o cierra).
      estado.turnos = datos.turnosDeHoy;
      estado.listos = datos.turnosDeHoyListos;
      estado.error = datos.errores.turnosDeHoy ?? null;
      estado.deCache = datos.turnosDeHoyDeCache;
      pintar();
      return;
    }
    if (!callado) {
      estado.listos = false;
      estado.error = null;
      pintar();
    }
    try {
      const leidos = await leerTurnosConOrigen(inicioDia(estado.desde), inicioDia(sumarDias(estado.hasta, 1)));
      if (esta !== carga) return; // ya se pidió otro periodo
      estado.turnos = leidos.turnos;
      estado.deCache = leidos.desdeCache;
      estado.error = null;
    } catch (error) {
      if (esta !== carga) return;
      if (!callado) estado.turnos = [];
      estado.error = error;
    }
    estado.listos = true;
    pintar();
  }

  // ----- pintar
  const pintar = unaVezPorCuadro(() => {
    const nFiltros = Object.values(estado.filtros).filter(Boolean).length;
    contadorFiltros.hidden = nFiltros === 0;
    contadorFiltros.textContent = String(nFiltros);
    btnFiltros.classList.toggle('btn-cuadro--marca', nFiltros > 0);
    btnFechas.classList.toggle('btn-cuadro--marca', estado.periodo === 'fechas');
    vista.fijarTitulo(t('Turnos'), estado.desde === estado.hasta ? nombreDeDia(estado.desde) : textoDeRango(estado.desde, estado.hasta, datos.dia));

    // Abiertos ahora: siempre a la vista, sea cual sea el periodo.
    const vendido = vendidoPorTurno(datos.ventas);
    const abiertos = [...datos.turnosAbiertos].sort((a, b) => (milisDe(a.abiertoEn) ?? 0) - (milisDe(b.abiertoEn) ?? 0));
    const secAbiertos = seccion(t('Abiertos ahora'), { nombre: 'abiertos', nota: abiertos.length ? cajasVendiendo(abiertos.length) : '' },
      !datos.turnosListos
        ? esqueleto(1)
        : abiertos.length
          ? listaDeFilas(abiertos.map((tu) => filaDeTurno(tu, { vendido: vendido.get(tu.id) ?? 0 })))
          : h('p', { class: 'nota', text: t('No hay turnos abiertos.') }));

    if (estado.error && estado.turnos.length === 0) {
      vista.cuerpo.replaceChildren(secAbiertos, h('div', { class: 'tj' }, vacio('alerta', t('No se pudieron cargar los turnos: {error}', { error: mensajeError(estado.error) }))));
      return;
    }
    if (!estado.listos) {
      vista.cuerpo.replaceChildren(secAbiertos, esqueleto(4));
      return;
    }
    const lista = ordenarTurnos(estado.turnos.filter((tu) => cumpleTurno(tu, estado.filtros)));
    const r = resumenDeTurnos(lista);
    const variosDias = estado.desde !== estado.hasta;

    const kpis = h('div', { class: 'kpis', dataset: { zona: 'kpis' } },
      kpi(t('Vendido'), dinero(r.vendido), t('Turnos cerrados, con impuesto'), { ancho: true, nombre: 'vendido' }),
      kpi(t('Turnos'), String(r.turnos), `${cerradosS(r.cerrados)} · ${abiertosS(r.abiertos)}`, { nombre: 'turnos' }),
      kpi(t('Horas en caja'), formatearDuracion(r.minutos), personasS(r.personas), { nombre: 'horas' }),
      kpi(t('Faltantes'), dinero(r.faltantes), turnosS(r.nFaltantes), { tono: r.faltantes ? 'alerta' : '', nombre: 'faltantes' }),
      kpi(t('Sobrantes'), dinero(r.sobrantes), turnosS(r.nSobrantes), { tono: r.sobrantes ? 'aviso' : '', nombre: 'sobrantes' }));

    let cuerpoLista;
    if (lista.length === 0) {
      cuerpoLista = h('p', { class: 'nota', text: estado.turnos.length === 0 ? t('No hay turnos en ese periodo.') : t('Ningún turno coincide con los filtros.') });
    } else if (!variosDias) {
      cuerpoLista = listaDeFilas(lista.map((tu) => filaDeTurno(tu, { vendido: vendido.get(tu.id) ?? 0 })));
    } else {
      // Varios días: cada día con su cabecera y lo que vendieron sus turnos cerrados.
      const entradas = [];
      for (const grupo of agruparPorDia(lista, (tu) => tu.abiertoEn)) {
        entradas.push({ cabecera: h('div', { class: 'dia-cab' }, h('span', { text: nombreDeDia(grupo.dia) }), h('span', { text: dinero(resumenDeTurnos(grupo.filas).vendido) })) });
        for (const tu of grupo.filas) entradas.push({ tu });
      }
      let tarjeta = null;
      cuerpoLista = porTandas(entradas.length, (desde, hasta) => {
        const nuevos = [];
        for (const item of entradas.slice(desde, hasta)) {
          if (item.cabecera) {
            tarjeta = h('ul', { class: 'tj tj--lista lista' });
            nuevos.push(item.cabecera, tarjeta);
          } else {
            tarjeta.append(h('li', null, filaDeTurno(item.tu, { vendido: vendido.get(item.tu.id) ?? 0 })));
          }
        }
        return nuevos;
      }, { tanda: 60 });
    }

    vista.cuerpo.replaceChildren(
      // «Abiertos ahora» y lo que lleva cada caja son datos en vivo: sin conexión también son lo guardado.
      ...avisosDeContexto({ deCache: estado.deCache || hoyDeCache() }),
      secAbiertos,
      kpis,
      seccion(t('Turnos del periodo'), { nombre: 'periodo', nota: cuantosTurnos(lista.length, estado.turnos.length) }, cuerpoLista),
    );
  });

  // ----- acciones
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
            if (desde.value && hasta.value) hoja.cerrar(ajustarRango(desde.value, hasta.value, MAXIMO_DIAS_TURNOS));
          } }),
        );
        return [
          h('div', { class: 'campos-2' }, campo(t('Desde'), desde), campo(t('Hasta'), hasta)),
          h('p', { class: 'nota', text: t('Como máximo {n} días a la vez.', { n: MAXIMO_DIAS_TURNOS }) }),
        ];
      },
    }).then((rango) => {
      if (!rango) return;
      estado.desde = rango.desde;
      estado.hasta = rango.hasta;
      estado.periodo = PERIODOS.find((clave) => periodoDe(clave, datos.dia).join() === [rango.desde, rango.hasta].join()) ?? 'fechas';
      if (rango.recortado) avisar(t('Se muestran como máximo {n} días: desde el {desde}.', { n: MAXIMO_DIAS_TURNOS, desde: diaDeRango(rango.desde, rango.desde, rango.hasta, datos.dia) }), 'info');
      cargar();
    });
  }

  function elegirFiltros() {
    const cajas = [...new Map(estado.turnos.map((tu) => [tu.caja, tu.cajaNombre]))].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'es', { numeric: true }));
    const personas = [...new Map(estado.turnos.map((tu) => [tu.cajero, tu.cajeroNombre]))].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'es'));
    abrirHoja({
      titulo: t('Filtros'),
      nombre: 'filtros',
      construir(hoja) {
        const f = estado.filtros;
        const controles = {
          estado: selector([['', t('Todos')], ['cerrado', t('Cerrados')], ['abierto', t('Abiertos')], ['diferencia', t('Con diferencia de efectivo')], ['forzado', t('Cerrados por un administrador')]], f.estado, { 'data-filtro': 'estado' }),
          caja: selector([['', t('Todas')], ...cajas], cajas.some(([id]) => id === f.caja) ? f.caja : '', { 'data-filtro': 'caja' }),
          persona: selector([['', t('Todas')], ...personas], personas.some(([id]) => id === f.persona) ? f.persona : '', { 'data-filtro': 'persona' }),
        };
        hoja.fijarPie(
          boton(t('Quitar filtros'), { clase: 'btn--claro', alTocar: () => hoja.cerrar({ ...FILTROS_VACIOS }) }),
          boton(t('Aplicar'), { alTocar: () => hoja.cerrar(Object.fromEntries(Object.entries(controles).map(([clave, control]) => [clave, control.value]))) }),
        );
        return [
          campo(t('Estado'), controles.estado),
          h('div', { class: 'campos-2' }, campo(t('Caja'), controles.caja), campo(t('Persona'), controles.persona)),
        ];
      },
    }).then((filtros) => {
      if (!filtros) return;
      estado.filtros = filtros;
      pintar();
    });
  }

  // Hoy llega solo (datos compartidos); los demás periodos que incluyen hoy se refrescan al abrir o cerrar un turno.
  alCambiar('turnosDeHoy', () => {
    if (soloHoy()) cargar();
  });
  alCambiar('turnos', () => {
    if (!soloHoy() && incluyeHoy() && estado.listos) cargar({ callado: true });
    else pintar();
  });
  alCambiar(['ventas', 'error', 'red'], pintar);
  // Lo leído sin conexión se vuelve a pedir en cuanto el servidor contesta (hoy llega solo).
  alCambiar('conexion', () => {
    if (!soloHoy() && estado.deCache) cargar({ callado: true });
  });
  alCambiar('dia', () => {
    if (estado.periodo === 'fechas') return;
    [estado.desde, estado.hasta] = periodoDe(estado.periodo, datos.dia);
    cargar();
  });
  cargar();

  return {
    elemento: vista.elemento,
    /** Al volver a la pestaña, un periodo que no es «hoy» se vuelve a leer (hoy llega solo). */
    alMostrar() {
      if (estado.listos && !soloHoy()) cargar({ callado: true });
    },
    alRepetir() {
      vista.arriba();
      if (soloHoy()) leerTurnosDeHoy();
      else cargar({ callado: true });
    },
  };
}
