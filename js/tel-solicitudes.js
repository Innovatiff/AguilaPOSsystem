/**
 * App de teléfono · Solicitudes del personal: altas de productos nuevos (el
 * administrador les pone precio y clase fiscal) y bajas (quitar un producto).
 * Lo mismo que Solicitudes en computadora (js/gestion-solicitudes.js), con las
 * mismas funciones de js/solicitudes.js.
 */
import { h } from './dom.js';
import { t } from './idioma.js';
import { cuando } from './bo.js';
import { observarTodas, aprobarAlta, aprobarBaja, rechazar, altasMismoCodigo } from './solicitudes.js';
import { obtenerProducto, buscarPorUPC, buscarPorPLU, esperarConfirmacion } from './productos.js';
import { centavosDesdeTexto, formatearPrecio, indicadorFiscal } from './precios.js';
import { precioPorLibra } from './ticket.js';
import { mensajeError } from './auth.js';
import { avisar } from './avisos.js';
import { ordenarPendientes } from './tel-calculos.js';
import {
  abrirPantalla, abrirHoja, confirmar, registrarPantalla, seccion, datos as listaDatos, chip, boton, campo, entrada, opciones, mensaje, vacio, esqueleto,
  unaVezPorCuadro, fila, listaDeFilas,
} from './tel-ui.js';
import { datos, quien } from './tel-datos.js';
import { vigilarEnvio } from './tel-piezas.js';

const RESUELTAS_A_LA_VISTA = 30;
const momento = (marca) => (marca?.toMillis ? cuando(marca) : t('ahora'));
const tiendasDe = (ids) => (ids?.length ? ids.map((id) => datos.tiendas.find((x) => x.id === id)?.nombre ?? id).join(', ') : t('Sin tienda'));
const codigoDe = (p) => [p?.upc, p?.plu ? `PLU ${p.plu}` : null].filter(Boolean).join(' · ') || t('Sin código');
const chipDeTipo = (s) => (s.tipo === 'alta' ? chip(t('Alta'), 'info') : chip(t('Baja'), 'alerta'));
const pendientesS = (n) => (n === 1 ? t('1 pendiente') : t('{n} pendientes', { n }));
const enCola = (resultado) => (resultado === 'pendiente' ? ` ${t('(se enviará al recuperar la señal)')}` : '');

/**
 * Lo que quedó en cola (sin señal) puede ser rechazado después por el servidor,
 * cuando ya nadie mira esta pantalla: se dice con un aviso que no se quita solo.
 */
function vigilarSiEnCola(resultado, promesa, nombre) {
  if (resultado !== 'pendiente') return;
  vigilarEnvio(promesa, (error) => t('No se guardó «{nombre}»: {detalle}', { nombre, detalle: mensajeError(error) }));
}

/** Lo que se cobró en la caja por un código que no estaba en el catálogo (solo referencia). */
function textoVendido(vendido) {
  return t('{precio} · {departamento} ({impuesto}) · {caja}', {
    precio: formatearPrecio(vendido.precioCentavos),
    departamento: vendido.departamento,
    impuesto: vendido.claseFiscal === 'gravado' ? t('con impuesto') : t('sin impuesto'),
    caja: vendido.caja || '—',
  });
}

/** Hoja para rechazar, con una nota opcional para quien la pidió. Resuelve true si se rechazó. */
function hojaRechazo(solicitud) {
  return abrirHoja({
    titulo: t('Rechazar solicitud'),
    nombre: 'rechazar',
    construir(hoja) {
      const nota = h('textarea', { class: 'entrada entrada--texto', rows: 3, maxlength: 300, 'data-campo': 'nota', 'data-foco': true });
      const aviso = mensaje();
      const rechazarBtn = boton(t('Rechazar'), { clase: 'btn--peligro', 'data-accion': 'rechazar' });
      const cancelar = boton(t('Cancelar'), { clase: 'btn--claro', alTocar: () => hoja.cerrar() });
      rechazarBtn.addEventListener('click', async () => {
        rechazarBtn.disabled = true;
        cancelar.disabled = true;
        try {
          const promesa = rechazar(solicitud, nota.value, datos.personal);
          promesa.catch(() => {});
          const resultado = await esperarConfirmacion(promesa, 8000);
          vigilarSiEnCola(resultado, promesa, solicitud.productoNombre);
          avisar(t('Solicitud rechazada{pendiente}.', { pendiente: enCola(resultado) }), 'info');
          hoja.cerrar(true);
        } catch (error) {
          if (hoja.abierta) {
            aviso.mostrar('error', mensajeError(error));
            rechazarBtn.disabled = false;
            cancelar.disabled = false;
          } else {
            // La hoja se descartó mientras se enviaba: el fallo se dice igual.
            avisar(t('No se guardó «{nombre}»: {detalle}', { nombre: solicitud.productoNombre, detalle: mensajeError(error) }), 'error', 0);
          }
        }
      });
      hoja.fijarPie(cancelar, rechazarBtn);
      return [
        h('p', { class: 'hoja__texto', text: solicitud.productoNombre }),
        campo(t('Nota para {persona} (opcional)', { persona: solicitud.creadaPorNombre }), nota),
        aviso,
      ];
    },
  });
}

/**
 * Pantalla de una solicitud pendiente. `obtenerLista()` da todas las
 * solicitudes al momento (para resolver juntas las altas del mismo código).
 * Devuelve { alCambiar(lista) }: la lista le avisa cuando cambia.
 */
function pantallaSolicitud(solicitud, obtenerLista, alCerrar) {
  let alCambiarLista = () => {};
  abrirPantalla({
    titulo: solicitud.tipo === 'alta' ? t('Producto nuevo') : t('Quitar producto'),
    subtitulo: t('Pidió {nombre} · {cuando}', { nombre: solicitud.creadaPorNombre, cuando: momento(solicitud.creadaEn) }),
    nombre: 'solicitud',
    construir(pantalla) {
      pantalla.alCerrar(alCerrar);
      const aviso = mensaje();
      let ocupada = false;
      let propia = false; // la está resolviendo (o ya la resolvió) este teléfono
      const botones = [];
      const bloquear = (si) => {
        ocupada = si;
        for (const b of botones) b.disabled = si || b.dataset.bloqueado === '1';
      };
      async function conBloqueo(accion) {
        if (ocupada) return;
        bloquear(true);
        aviso.mostrar('', '');
        try {
          await accion();
        } catch (error) {
          if (pantalla.abierta) {
            aviso.mostrar('error', error?.campo ? error.message : mensajeError(error));
            error?.campo?.focus?.();
            aviso.scrollIntoView({ block: 'nearest' });
          } else if (error?.campo === undefined) {
            // La pantalla se cerró mientras se enviaba: el fallo se dice igual.
            avisar(t('No se guardó «{nombre}»: {detalle}', { nombre: solicitud.productoNombre, detalle: mensajeError(error) }), 'error', 0);
          }
        } finally {
          bloquear(false);
        }
      }
      const fallo = (texto, control) => Object.assign(new Error(texto), { campo: control });
      const rechazarBtn = boton(t('Rechazar'), {
        clase: 'btn--claro btn--angosto', 'data-accion': 'rechazar',
        alTocar: async () => {
          if (ocupada) return;
          propia = true;
          if (await hojaRechazo(solicitud)) pantalla.cerrar();
          else propia = false;
        },
      });
      botones.push(rechazarBtn);
      const cabeza = h('div', { class: 'cabeza' },
        h('div', { class: 'chips' }, chipDeTipo(solicitud)),
        h('p', { class: 'cabeza__nombre', text: solicitud.productoNombre }));

      // Si otra persona la resuelve mientras está abierta, se cierra sola.
      alCambiarLista = (lista) => {
        const actual = lista.find((s) => s.id === solicitud.id);
        if (ocupada || propia || !pantalla.abierta || actual?.estado === 'pendiente') return;
        avisar(t('Esa solicitud ya se resolvió.'), 'info');
        pantalla.cerrar();
      };

      if (solicitud.tipo === 'baja') {
        const lista = h('div', { class: 'tj' }, listaDatos([[t('Motivo'), solicitud.motivo || t('Sin motivo')]]));
        const quitar = boton(t('Quitar del catálogo'), { clase: 'btn--peligro', 'data-accion': 'aprobar' });
        botones.push(quitar);
        obtenerProducto(solicitud.productoId).then((producto) => {
          if (!producto || !pantalla.abierta) return;
          const porLibra = producto.unidadVenta === 'peso' ? precioPorLibra(producto) : null;
          lista.replaceChildren(listaDatos([
            [t('Precio'), `${porLibra ? `${formatearPrecio(porLibra)}/lb` : formatearPrecio(producto.precioCentavos)} ${indicadorFiscal(producto.claseFiscal)}`],
            [t('Código'), codigoDe(producto)],
            [t('Tiendas'), tiendasDe(producto.tiendas)],
            [t('Motivo'), solicitud.motivo || t('Sin motivo')],
          ]));
          if (!producto.activo) aviso.mostrar('aviso', t('Este producto ya está inactivo: al aprobar solo se cierra la solicitud.'));
        }).catch(() => {});
        quitar.addEventListener('click', () => conBloqueo(async () => {
          if (!(await confirmar({
            titulo: t('Quitar del catálogo'),
            texto: t('¿Quitar «{nombre}» del catálogo? Queda inactivo: deja de salir en la caja, la consulta, las búsquedas y las etiquetas. Se puede reactivar desde Productos.', { nombre: solicitud.productoNombre }),
            aceptar: t('Quitar'),
            peligro: true,
          }))) return;
          const envio = aprobarBaja(solicitud, datos.personal);
          envio.catch(() => {});
          const resultado = await esperarConfirmacion(envio, 8000);
          vigilarSiEnCola(resultado, envio, solicitud.productoNombre);
          avisar(t('«{nombre}» quitado del catálogo{pendiente}.', { nombre: solicitud.productoNombre, pendiente: enCola(resultado) }), 'info');
          propia = true;
          pantalla.cerrar();
        }));
        pantalla.fijarPie(rechazarBtn, quitar);
        return [cabeza, lista, aviso];
      }

      // ----- alta: lo propuesto, y el precio y la clase fiscal que pone el administrador
      const p = solicitud.producto ?? {};
      const porPeso = p.unidadVenta === 'peso';
      const vendido = solicitud.vendidoHoy ?? null;
      const precio = entrada({ inputmode: 'decimal', precio: true, placeholder: '4.99', 'data-campo': 'precio' });
      const libra = entrada({ inputmode: 'decimal', precio: true, placeholder: '2.99', 'data-campo': 'libra' });
      const fiscal = opciones(t('Clase fiscal *'), `fiscal-${solicitud.id}`, [['gravado', t('Gravado (+Tx)')], ['tasaCero', t('Tasa cero')]]);
      fiscal.classList.add('opciones--dos');
      const duplicado = mensaje();
      const mismas = mensaje();
      const agregar = boton(t('Agregar al catálogo'), { 'data-accion': 'aprobar' });
      botones.push(agregar);

      const marcarDuplicado = (otro, codigo = p.upc) => {
        const valores = { nombre: [otro.marca, otro.nombre, otro.presentacion].filter(Boolean).join(' '), codigo };
        duplicado.mostrar('aviso', otro.activo
          ? t('Ya existe «{nombre}» con el código {codigo}. Rechaza esta solicitud o cambia el código del producto existente.', valores)
          : t('Ya existe «{nombre}» con el código {codigo} (inactivo). Rechaza esta solicitud o cambia el código del producto existente.', valores));
        agregar.dataset.bloqueado = '1';
        agregar.disabled = true;
      };
      /** Revisa otra vez (el código pudo entrar al catálogo después de abrir la pantalla). */
      async function revisarDuplicados() {
        if (p.upc) {
          const encontrados = await buscarPorUPC(p.upc).catch(() => []);
          if (encontrados.length > 0) {
            marcarDuplicado(encontrados[0]);
            return true;
          }
        }
        // Un PLU de dos productos hace que la caja cobre uno de los dos al teclearlo.
        if (p.plu) {
          const encontrados = await buscarPorPLU(p.plu).catch(() => []);
          if (encontrados.length > 0) {
            marcarDuplicado(encontrados[0], `PLU ${p.plu}`);
            return true;
          }
        }
        return false;
      }
      revisarDuplicados();

      const pintarMismas = (lista) => {
        const n = altasMismoCodigo(solicitud, lista).length;
        mismas.mostrar('info', n === 0 ? ''
          : (n === 1 ? t('Hay otra solicitud de este mismo código: al agregarlo, se resuelven las dos.') : t('Hay {n} solicitudes más de este mismo código: al agregarlo, se resuelven todas.', { n })));
      };
      pintarMismas(obtenerLista());
      const cerrarSiResuelta = alCambiarLista;
      alCambiarLista = (lista) => {
        pintarMismas(lista);
        cerrarSiResuelta(lista);
      };

      agregar.addEventListener('click', () => conBloqueo(async () => {
        if (await revisarDuplicados()) throw fallo(duplicado.textContent, null);
        let precioCentavos;
        let precioPorLbCentavos = null;
        try {
          precioCentavos = centavosDesdeTexto(precio.value);
        } catch (error) {
          throw fallo(t('Precio: {error}', { error: error.message }), precio);
        }
        if (precioCentavos <= 0 && !porPeso) throw fallo(t('El precio debe ser mayor que cero.'), precio);
        if (porPeso) {
          try {
            precioPorLbCentavos = centavosDesdeTexto(libra.value);
          } catch (error) {
            throw fallo(t('Precio por libra: {error}', { error: error.message }), libra);
          }
          if (precioPorLbCentavos <= 0) throw fallo(t('El precio por libra debe ser mayor que cero.'), libra);
        }
        const claseFiscal = fiscal.valor();
        if (!claseFiscal) throw fallo(t('Elige la clase fiscal: gravado o tasa cero.'), fiscal.querySelector('input'));
        const otras = altasMismoCodigo(solicitud, obtenerLista());
        const { producto, promesa: envio } = aprobarAlta(solicitud, { precioCentavos, precioPorLbCentavos, claseFiscal }, datos.personal, otras);
        envio.catch(() => {});
        const resultado = await esperarConfirmacion(envio, 8000);
        vigilarSiEnCola(resultado, envio, solicitud.productoNombre);
        let juntas = '';
        if (otras.length === 1) juntas = ` ${t('También se resolvió la otra solicitud del mismo código.')}`;
        else if (otras.length > 1) juntas = ` ${t('También se resolvieron las otras {n} solicitudes del mismo código.', { n: otras.length })}`;
        avisar(t('«{nombre}» agregado al catálogo a {precio}{pendiente}.', {
          nombre: solicitud.productoNombre,
          precio: `${formatearPrecio(producto.precioCentavos)} ${indicadorFiscal(claseFiscal)}`,
          pendiente: enCola(resultado),
        }) + juntas, 'ok');
        propia = true;
        pantalla.cerrar();
      }));
      pantalla.fijarPie(rechazarBtn, agregar);
      return [
        cabeza,
        vendido ? h('div', { class: 'alerta alerta--info alerta--fija', dataset: { zona: 'vendido' } },
          h('span', { class: 'alerta__texto' }, t('Vendido en caja a'), h('small', { text: textoVendido(vendido) }))) : null,
        seccion(t('Lo que pidieron'), { nombre: 'propuesta' }, h('div', { class: 'tj' }, listaDatos([
          [t('Código'), codigoDe(p)],
          p.presentacion ? [t('Presentación'), p.presentacion] : null,
          [t('Se vende'), porPeso ? t('Por peso') : t('Por pieza')],
          [t('Tiendas'), tiendasDe(p.tiendas)],
          p.descriptor ? [t('Descriptor'), p.descriptor] : null,
          p.proveedor ? [t('Proveedor'), p.proveedor] : null,
          solicitud.motivo ? [t('Nota'), solicitud.motivo] : null,
        ]))),
        duplicado,
        mismas,
        seccion(t('Precio y clase fiscal'), { nombre: 'precio' },
          porPeso ? campo(t('Precio por libra ($/lb) *'), libra, t('Es lo que cobra la caja al pesar.')) : null,
          campo(porPeso ? t('Precio en la etiqueta ($) *') : t('Precio ($) *'), precio),
          fiscal),
        aviso,
      ];
    },
  });
  return { alCambiar: (lista) => alCambiarLista(lista) };
}

function textoDeResuelta(s) {
  let estado = t('Rechazada');
  if (s.estado === 'aprobada') estado = s.tipo === 'alta' ? t('Agregado') : t('Quitado');
  return `${estado} · ${t('por {nombre}', { nombre: quien(s.resueltaPor) })} · ${momento(s.resueltaEn)}`;
}

/** La lista: pendientes (de la más antigua a la más nueva) y las últimas resueltas. */
function pantallaSolicitudes() {
  return abrirPantalla({
    titulo: t('Solicitudes'),
    nombre: 'solicitudes',
    construir(pantalla) {
      let lista = null; // null: cargando
      let error = null;
      let detalle = null;

      function abrirDetalle(solicitud) {
        const este = pantallaSolicitud(solicitud, () => lista ?? [], () => {
          if (detalle === este) detalle = null;
        });
        detalle = este;
      }

      function tarjetaPendiente(s) {
        const p = s.producto ?? {};
        const lineas = [
          s.tipo === 'alta' ? codigoDe(p) : null,
          s.vendidoHoy ? `${t('Vendido en caja a')} ${formatearPrecio(s.vendidoHoy.precioCentavos)}` : null,
          s.motivo || null,
        ].filter(Boolean);
        return h('button', { type: 'button', class: 'tj solicitud', dataset: { solicitud: s.id, tipo: s.tipo }, onclick: () => abrirDetalle(s) },
          h('span', { class: 'solicitud__cab' }, chipDeTipo(s)),
          h('span', { class: 'solicitud__nombre', text: s.productoNombre }),
          h('span', { class: 'solicitud__quien', text: t('Pidió {nombre} · {cuando}', { nombre: s.creadaPorNombre, cuando: momento(s.creadaEn) }) }),
          lineas.length ? h('span', { class: 'solicitud__detalle', text: lineas.join(' · ') }) : null,
          h('span', { class: 'solicitud__accion', text: s.tipo === 'alta' ? t('Poner precio y agregar') : t('Revisar') }));
      }

      const pintar = unaVezPorCuadro(() => {
        if (!pantalla.abierta) return;
        if (error && lista === null) {
          pantalla.cuerpo.replaceChildren(h('div', { class: 'tj' }, vacio('alerta', t('No se pudieron cargar las solicitudes: {error}', { error: mensajeError(error) }))));
          return;
        }
        if (lista === null) {
          pantalla.cuerpo.replaceChildren(esqueleto(4));
          return;
        }
        const pendientes = ordenarPendientes(lista.filter((s) => s.estado === 'pendiente'));
        const resueltas = lista.filter((s) => s.estado !== 'pendiente')
          .sort((a, b) => (b.resueltaEn?.toMillis?.() ?? Date.now()) - (a.resueltaEn?.toMillis?.() ?? Date.now()))
          .slice(0, RESUELTAS_A_LA_VISTA);
        pantalla.cuerpo.replaceChildren(
          seccion(t('Pendientes'), { nombre: 'pendientes', nota: pendientes.length ? pendientesS(pendientes.length) : '' },
            pendientes.length
              ? h('div', { class: 'solicitudes' }, pendientes.map(tarjetaPendiente))
              : h('div', { class: 'tj' }, vacio('ok', t('No hay solicitudes pendientes.')))),
          resueltas.length
            ? seccion(t('Resueltas'), { nombre: 'resueltas' }, listaDeFilas(resueltas.map((s) => fila({
              titulo: s.productoNombre,
              sub: [textoDeResuelta(s), s.nota ? `«${s.nota}»` : null].filter(Boolean).join(' · '),
              libre: true,
              chips: [chipDeTipo(s)],
              datos: { resuelta: s.id, estado: s.estado },
            }))))
            : null,
        );
      });

      const dejar = observarTodas((todas) => {
        lista = todas;
        error = null;
        pintar();
        detalle?.alCambiar(todas);
      }, (fallo) => {
        error = fallo;
        pintar();
      });
      pantalla.alCerrar(dejar);
      pintar();
    },
  });
}

registrarPantalla('solicitudes', pantallaSolicitudes);
