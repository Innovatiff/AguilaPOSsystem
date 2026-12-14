/**
 * Cobro del ticket en la caja: efectivo (con los billetes rápidos y el cambio),
 * débito, crédito u otro, y pagos combinados. En una devolución es el
 * reembolso. Las tarjetas se cobran en la terminal del banco: aquí solo se
 * registra el pago ya aprobado. El cálculo vive en js/ticket.js.
 *
 * La forma de pago no viene elegida: la cajera la elige en cada pago (E, D, C
 * u O). Antes venía «Efectivo» de entrada y un Enter (o «Registrar pago») con
 * el campo vacío registraba como efectivo exacto un cobro hecho con tarjeta: el
 * corte decía que faltaba efectivo y que no hubo ventas con tarjeta.
 */
import { METODOS_PAGO, nombreMetodo, estadoCobro, registrarPago, cobrado } from './ticket.js';
import { t } from './idioma.js';
import { centavosDesdeTexto } from './precios.js';
import { h, icono, dinero, abrirDialogo, tecladoNumerico, confirmar } from './caja-ui.js';

const ICONO_METODO = Object.freeze({ efectivo: 'cobrar', debito: 'tarjeta', credito: 'tarjeta', otro: 'mas' });
const TECLA_METODO = Object.freeze({ efectivo: 'E', debito: 'D', credito: 'C', otro: 'O' });
const BILLETES = Object.freeze([500, 1000, 2000, 5000, 10000]);
/** Un monto recibido que supera lo que falta por más de esto es casi seguro un error (o un código escaneado). */
const EXCESO_MAXIMO_CENTAVOS = 100000;

/** Montos rápidos en efectivo para lo que falta: el exacto y los billetes que lo cubren. */
export function montosRapidos(pendienteEfectivo) {
  if (!Number.isSafeInteger(pendienteEfectivo) || pendienteEfectivo <= 0) return [];
  const montos = new Set([pendienteEfectivo]);
  for (const billete of BILLETES) montos.add(Math.ceil(pendienteEfectivo / billete) * billete);
  return [...montos].sort((a, b) => a - b).slice(0, 5);
}

/**
 * Diálogo de cobro.
 * @param {{ totalCentavos: number, devolucion?: boolean, alCambiar?: Function }} datos
 *   `alCambiar` recibe, cada vez que cambia, lo que se está cobrando (para la
 *   pantalla del cliente): { totalCentavos, pagos, metodo, pendienteCentavos, pendienteEfectivoCentavos }.
 * @returns {Promise<Array|null>} pagos (completos) o null si se cancela
 */
export function cobrar({ totalCentavos, devolucion = false, alCambiar = null }) {
  const pagos = [];
  /** null hasta que la cajera elige; vuelve a null después de cada pago parcial. */
  let metodo = null;

  const cifraTotal = h('strong', { text: dinero(Math.abs(totalCentavos)) });
  const cifraEfectivo = h('strong');
  const filaEfectivo = h('div', { class: 'pago__cifra' }, h('span', { text: devolucion ? t('En efectivo (redondeado)') : t('Total en efectivo (redondeado)') }), cifraEfectivo);
  const cifraPagado = h('strong', { text: dinero(0) });
  const cifraFalta = h('strong');
  const etiquetaFalta = h('span', { text: devolucion ? t('A devolver') : t('Falta') });
  const filaFalta = h('div', { class: 'pago__cifra pago__cifra--falta' }, etiquetaFalta, cifraFalta);
  const lista = h('ul', { class: 'pago__lista', 'aria-label': t('Pagos registrados') });

  const botonesMetodo = METODOS_PAGO.map((m) => h('button', {
    type: 'button',
    class: 'opcion',
    'aria-pressed': 'false',
    dataset: { metodo: m },
  }, icono(ICONO_METODO[m]), h('span', { text: nombreMetodo(m) }), h('kbd', { text: TECLA_METODO[m] })));
  const metodos = h('div', { class: 'metodos', role: 'group', 'aria-label': t('Forma de pago') }, botonesMetodo);

  const idCampo = 'pago-monto';
  const etiquetaMonto = h('label', { for: idCampo });
  const campo = h('input', { id: idCampo, inputmode: 'none', autocomplete: 'off', maxlength: 9, placeholder: '' });
  const rapidos = h('div', { class: 'rapidos' });
  const nota = h('p', { class: 'dlg__nota' });

  const resumen = h('div', { class: 'pago__resumen' },
    h('div', { class: 'pago__cifra' }, h('span', { text: devolucion ? t('Total a devolver') : t('Total') }), cifraTotal),
    filaEfectivo,
    h('div', { class: 'pago__cifra' }, h('span', { text: devolucion ? t('Devuelto') : t('Pagado') }), cifraPagado),
    filaFalta,
    lista);
  const captura = h('div', { class: 'pago__captura', style: 'display:grid; gap:10px; align-content:start' },
    metodos,
    h('div', { class: 'campo-monto' }, etiquetaMonto, campo),
    rapidos,
    tecladoNumerico({ destino: campo, decimal: true }),
    nota);

  let ctxDialogo = null;

  function pintar() {
    const estado = estadoCobro(totalCentavos, pagos);
    const pendiente = Math.abs(estado.pendienteCentavos);
    const pendienteEfectivo = Math.abs(estado.pendienteEfectivoCentavos);
    alCambiar?.({ totalCentavos, pagos: [...pagos], metodo, pendienteCentavos: estado.pendienteCentavos, pendienteEfectivoCentavos: estado.pendienteEfectivoCentavos });
    cifraFalta.textContent = dinero(metodo === 'efectivo' ? pendienteEfectivo : pendiente);
    filaFalta.dataset.completo = String(estado.completo);
    cifraEfectivo.textContent = dinero(pendienteEfectivo);
    filaEfectivo.hidden = pendienteEfectivo === pendiente;
    cifraPagado.textContent = dinero(Math.abs(cobrado(pagos)));

    lista.replaceChildren(...pagos.map((p, i) => h('li', null,
      h('span', { text: p.recibidoCentavos ? t('{metodo} (recibido {monto})', { metodo: nombreMetodo(p.metodo), monto: dinero(p.recibidoCentavos) }) : nombreMetodo(p.metodo) }),
      h('span', null, dinero(Math.abs(p.importeCentavos)), ' ', h('button', {
        type: 'button',
        text: t('Quitar'),
        'aria-label': t('Quitar el pago {n}', { n: i + 1 }),
        onclick: () => {
          pagos.splice(i, 1);
          pintar();
          campo.focus();
        },
      })))));

    for (const boton of botonesMetodo) boton.setAttribute('aria-pressed', String(boton.dataset.metodo === metodo));
    metodos.dataset.elegir = String(metodo === null);
    if (metodo === null) {
      etiquetaMonto.textContent = devolucion ? t('Monto a devolver') : t('Monto');
      campo.placeholder = dinero(pendiente);
      campo.disabled = false;
      rapidos.hidden = true;
      rapidos.replaceChildren();
      nota.textContent = devolucion
        ? t('Elige cómo se devuelve: Efectivo (E), Débito (D), Crédito (C) u Otro (O).')
        : t('Elige cómo paga el cliente: Efectivo (E), Débito (D), Crédito (C) u Otro (O).');
    } else if (metodo === 'efectivo') {
      etiquetaMonto.textContent = devolucion ? t('Efectivo a devolver') : t('Efectivo recibido');
      campo.placeholder = dinero(pendienteEfectivo);
      campo.disabled = devolucion; // la devolución en efectivo es siempre por lo pendiente
      if (devolucion) campo.value = '';
      nota.textContent = devolucion
        ? t('Entrega {monto} al cliente (redondeado a 5 ¢).', { monto: dinero(pendienteEfectivo) })
        : t('Vacío = pago exacto. En efectivo el total se redondea a 5 ¢.');
      rapidos.hidden = devolucion;
      rapidos.replaceChildren(...montosRapidos(pendienteEfectivo).map((monto, i) => h('button', {
        type: 'button',
        class: 'btn',
        text: i === 0 ? t('Exacto {monto}', { monto: dinero(monto) }) : dinero(monto),
        onclick: () => ctxDialogo?.pulsar({ rapido: monto }),
      })));
    } else {
      etiquetaMonto.textContent = devolucion
        ? t('Monto a devolver con {metodo}', { metodo: nombreMetodo(metodo).toLowerCase() })
        : t('Monto con {metodo}', { metodo: nombreMetodo(metodo).toLowerCase() });
      campo.placeholder = dinero(pendiente);
      campo.disabled = false;
      rapidos.hidden = true;
      rapidos.replaceChildren();
      nota.textContent = metodo === 'otro'
        ? t('Vale, cheque u otra forma de pago. Vacío = todo lo que falta.')
        : devolucion
          ? t('Haz el reembolso en la terminal y registra aquí el monto aprobado.')
          : t('Cobra en la terminal y registra el pago cuando salga APROBADO. Vacío = todo lo que falta.');
    }
  }

  function elegirMetodo(nuevo) {
    // Lo tecleado antes de elegir se queda (la cajera escribió el monto y luego la forma de pago);
    // al cambiar de una forma a otra se borra: lo recibido en efectivo no es lo cobrado con tarjeta.
    if (metodo !== null) campo.value = '';
    metodo = nuevo;
    delete metodos.dataset.falta;
    ctxDialogo?.error(null);
    pintar();
    if (!campo.disabled) campo.focus();
  }

  function aplicar(montoCentavos) {
    if (metodo === null) {
      metodos.dataset.falta = 'true';
      campo.focus();
      throw new Error(devolucion
        ? t('Elige primero cómo se devuelve: Efectivo (E), Débito (D), Crédito (C) u Otro (O).')
        : t('Elige primero la forma de pago: Efectivo (E), Débito (D), Crédito (C) u Otro (O).'));
    }
    const estado = estadoCobro(totalCentavos, pagos);
    if (metodo === 'efectivo' && !devolucion && montoCentavos > Math.abs(estado.pendienteEfectivoCentavos) + EXCESO_MAXIMO_CENTAVOS) {
      throw new Error(t('El monto recibido ({monto}) es demasiado alto. Revisa lo que escribiste.', { monto: dinero(montoCentavos) }));
    }
    // Con tarjeta u otro no hay cambio: más de lo que falta es un error de dedo (o efectivo extra que
    // no quedaría registrado). Antes se recortaba sin avisar.
    if (metodo !== 'efectivo' && montoCentavos > Math.abs(estado.pendienteCentavos)) {
      const valores = { metodo: nombreMetodo(metodo).toLowerCase(), monto: dinero(montoCentavos), falta: dinero(Math.abs(estado.pendienteCentavos)) };
      throw new Error(devolucion
        ? t('Con {metodo} no se puede devolver {monto}: solo faltan {falta}. Revisa el monto.', valores)
        : t('Con {metodo} no se puede cobrar {monto}: solo faltan {falta}. Revisa el monto.', valores));
    }
    const resultado = registrarPago(totalCentavos, pagos, { metodo, montoCentavos });
    pagos.push(resultado.pago);
    campo.value = '';
    if (resultado.completo) {
      ctxDialogo.cerrar({ pagos: [...pagos] });
      return;
    }
    metodo = null; // lo que falta puede ser con otra forma de pago: se vuelve a elegir
    pintar();
    campo.focus();
  }

  function montoTecleado() {
    const texto = campo.value.trim();
    if (texto === '') return 0;
    const centavos = centavosDesdeTexto(texto);
    if (centavos <= 0) throw new Error(t('El monto debe ser mayor que cero.'));
    return centavos;
  }

  metodos.addEventListener('click', (e) => {
    const boton = e.target.closest('[data-metodo]');
    if (boton) elegirMetodo(boton.dataset.metodo);
  });

  return abrirDialogo({
    titulo: devolucion ? t('Reembolso · {monto}', { monto: dinero(Math.abs(totalCentavos)) }) : t('Cobrar · {monto}', { monto: dinero(totalCentavos) }),
    clase: 'dlg--ancho',
    cuerpo: [h('div', { class: 'pago' }, resumen, captura)],
    esc: 'cancelar',
    botones: [
      { texto: t('Volver al ticket'), valor: 'cancelar' },
      { texto: devolucion ? t('Registrar reembolso') : t('Registrar pago'), valor: 'aplicar', principal: true, clase: 'btn--exito' },
    ],
    alAbrir: (ctx) => {
      ctxDialogo = ctx;
      ctx.dialogo.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault();
          ctx.pulsar('aplicar');
          return;
        }
        const elegido = METODOS_PAGO.find((m) => TECLA_METODO[m].toLowerCase() === e.key.toLowerCase());
        if (elegido) {
          e.preventDefault();
          elegirMetodo(elegido);
        }
      });
      pintar();
      if (!campo.disabled) campo.focus();
    },
    alPulsar: async (valor, ctx) => {
      if (valor && typeof valor === 'object') {
        aplicar(valor.rapido);
        return;
      }
      if (valor === 'cancelar') {
        if (pagos.length > 0) {
          const tarjetas = pagos.some((p) => p.metodo !== 'efectivo');
          const seguro = await confirmar({
            titulo: t('Descartar los pagos'),
            texto: t('Hay {n} pago(s) registrado(s) en este cobro. Si vuelves al ticket se descartan.', { n: pagos.length }),
            nota: tarjetas ? t('Si un pago con tarjeta ya se aprobó en la terminal, anúlalo también en la terminal.') : null,
            aceptar: t('Descartar y volver'),
            peligro: true,
          });
          if (!seguro) return;
        }
        ctx.cerrar(null);
        return;
      }
      aplicar(montoTecleado());
    },
  }).then((r) => r?.pagos ?? null);
}
