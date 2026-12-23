/**
 * App de teléfono · pestaña «Productos»: buscar por nombre, marca o código,
 * escanear con la cámara, ver un producto, cambiarle el precio, desactivarlo
 * y dar de alta uno nuevo.
 * Escribe con las mismas funciones que Productos en computadora
 * (js/productos.js): mismas reglas y mismo historial de precios.
 */
import { h } from './dom.js';
import { t } from './idioma.js';
import { observarProducto, observarHistorial, actualizarProducto, crearProducto, esperarConfirmacion, buscarPorUPC } from './productos.js';
import { armarProducto, validarProducto, pareceUPC, pendienteImpresion, LIMITES } from './esquema.js';
import { normalizarUPC, tipoDeCodigo } from './upca.js';
import { formatearPrecio, indicadorFiscal, centavosDesdeTexto, textoDesdeCentavos } from './precios.js';
import { precioPorLibra } from './ticket.js';
import { camaraDisponible, abrirEscaner, mensajeCamara, confirmarLectura } from './escaner.js';
import { mensajeError } from './auth.js';
import { avisar } from './avisos.js';
import { cuando, fechaCorta } from './bo.js';
import { ordenarCatalogo, buscarEnCatalogo, cuentasDelCatalogo, cambiosDePrecio, mismoPrecio } from './tel-calculos.js';
import {
  crearVista, abrirPantalla, abrirHoja, abrirCapa, confirmar, registrarPantalla, abrir, seccion, datos as listaDatos, chip, boton, botonBarra, icono,
  pildora, buscador, campo, entrada, opciones, mensaje, vacio, esqueleto, porTandas, unaVezPorCuadro, fila, listaDeFilas,
} from './tel-ui.js';
import { datos, alCambiar, pedirCatalogo, quien } from './tel-datos.js';
import { vigilarEnvio } from './tel-piezas.js';

const nombreCompleto = (p) => [p.marca, p.nombre].filter(Boolean).join(' ');
const precioSeguro = (centavos) => (Number.isInteger(centavos) && centavos >= 0 ? formatearPrecio(centavos) : '—');
const productosS = (n) => (n === 1 ? t('1 producto') : t('{n} productos', { n }));

/** El precio como se cobra en caja: «$5.49/lb» por peso, «$4.99» por pieza. */
function precioDeCaja(p) {
  const porLibra = p.unidadVenta === 'peso' ? precioPorLibra(p) : null;
  return porLibra !== null ? `${formatearPrecio(porLibra)}/lb` : precioSeguro(p.precioCentavos);
}

/** Un guardado que quedó en cola puede ser rechazado después por el servidor: se avisa (y cuenta como «sin enviar» hasta entonces). */
function vigilarRechazo(promesa, nombre, cambioPrecio = false) {
  vigilarEnvio(promesa, (error) => {
    const detalle = error?.code === 'permission-denied' && cambioPrecio
      ? t('el precio cambió en otra estación; ábrelo de nuevo y revisa')
      : mensajeError(error);
    return t('No se guardó «{nombre}»: {detalle}', { nombre, detalle });
  });
}

function avisarGuardado(nombre, resultado, textoListo) {
  avisar(
    resultado === 'confirmado' ? textoListo : t('«{nombre}» guardado en este equipo; se enviará al recuperar la señal.', { nombre }),
    resultado === 'confirmado' ? 'ok' : 'info',
  );
}

/** Busca en el catálogo cargado (activos e inactivos) y, si aún no es el del servidor, también allí. */
async function productoConCodigo(codigo) {
  const enMemoria = [...(datos.catalogo?.values() ?? [])].find((p) => p.upc === codigo) ?? null;
  if (enMemoria || datos.catalogoDelServidor) return enMemoria;
  try {
    return (await buscarPorUPC(codigo))[0] ?? null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- escáner con la cámara

/**
 * Abre la cámara a pantalla completa. Resuelve { producto: id } si el código
 * leído es de un producto, { nuevo: codigo } si se pide darlo de alta, o
 * undefined si se cerró.
 */
function escanear() {
  return abrirCapa({
    construir(capa) {
      const video = h('video', { class: 'escaner__video', playsinline: true });
      const estado = h('p', { class: 'escaner__estado', role: 'status', text: t('Iniciando cámara…') });
      const linterna = h('button', { type: 'button', class: 'barra__boton', 'aria-label': t('Linterna'), 'aria-pressed': 'false', hidden: true }, icono('linterna'));
      const cerrar = h('button', { type: 'button', class: 'barra__boton', 'aria-label': t('Cerrar') }, icono('cerrar'));
      const oferta = h('div', { class: 'escaner__oferta', hidden: true });
      const elemento = h('section', { class: 'escaner', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Escanear código de barras'), dataset: { capa: 'escaner' } },
        video, h('div', { class: 'escaner__mira', 'aria-hidden': 'true' }), h('div', { class: 'escaner__barra' }, cerrar, linterna), estado, oferta);
      let controles = null;
      let cerrada = false;
      let encendida = false;
      const decir = (texto, tipo = '') => {
        estado.textContent = texto;
        estado.className = `escaner__estado${tipo ? ` escaner__estado--${tipo}` : ''}`;
        estado.hidden = texto === '';
      };
      const seguir = () => {
        oferta.hidden = true;
        decir(t('Apunta al código de barras'));
        controles?.reanudar();
      };
      capa.alCerrar(() => {
        cerrada = true;
        controles?.detener();
      });
      cerrar.addEventListener('click', () => capa.cerrar());
      linterna.addEventListener('click', async () => {
        if (!controles) return;
        const encender = !encendida;
        if (await controles.linterna(encender)) {
          encendida = encender;
          linterna.setAttribute('aria-pressed', String(encender));
        }
      });
      const alLeer = async ({ texto }) => {
        controles?.pausar();
        confirmarLectura();
        let codigo;
        try {
          codigo = normalizarUPC(texto);
        } catch (error) {
          decir(`${texto}: ${error.message}`, 'error');
          setTimeout(() => {
            if (!cerrada && oferta.hidden) seguir();
          }, 2200);
          return;
        }
        const encontrado = await productoConCodigo(codigo);
        if (cerrada) return;
        if (encontrado) {
          capa.cerrar({ producto: encontrado.id });
          return;
        }
        decir('');
        oferta.replaceChildren(
          h('p', { class: 'escaner__oferta-texto', text: t('No hay ningún producto con el UPC {codigo}.', { codigo }) }),
          h('div', { class: 'botonera' },
            boton(t('Escanear otro'), { clase: 'btn--claro', alTocar: seguir }),
            boton(t('Dar de alta'), { alTocar: () => capa.cerrar({ nuevo: codigo }) })));
        oferta.hidden = false;
      };
      abrirEscaner(video, { alDetectar: alLeer, alError: (error) => decir(mensajeCamara(error), 'error') }).then((listo) => {
        if (cerrada) {
          listo.detener();
          return;
        }
        controles = listo;
        decir(t('Apunta al código de barras'));
        linterna.hidden = !listo.tieneLinterna;
      }).catch((error) => {
        if (!cerrada) decir(mensajeCamara(error), 'error');
      });
      return elemento;
    },
  });
}

async function escanearYAbrir() {
  const lectura = await escanear();
  if (lectura?.producto) abrir('producto', { id: lectura.producto });
  else if (lectura?.nuevo) abrir('producto-nuevo', { upc: lectura.nuevo });
}

// ------------------------------------------------------------- cambiar el precio

/**
 * Hoja para cambiar el precio. `obtener()` da el producto tal como está ahora (la pantalla lo mantiene al día).
 * La hoja enseña el precio que había al abrirla: si entretanto otra estación lo cambió, no se guarda
 * (lo que se ve ya es viejo y guardarlo desharía ese cambio sin que nadie lo note).
 */
function hojaPrecio(obtener) {
  const inicial = obtener();
  const porPeso = inicial.unidadVenta === 'peso';
  return abrirHoja({
    titulo: t('Cambiar precio'),
    nombre: 'precio',
    construir(hoja) {
      const seleccionar = (control) => control.addEventListener('focus', () => control.select());
      const libra = porPeso
        ? entrada({ inputmode: 'decimal', precio: true, value: textoDesdeCentavos(precioPorLibra(inicial) ?? -1), 'data-campo': 'libra', 'data-foco': true, enterkeyhint: 'done' })
        : null;
      const precio = entrada({ inputmode: 'decimal', precio: true, value: textoDesdeCentavos(inicial.precioCentavos), 'data-campo': 'precio', 'data-foco': porPeso ? null : true, enterkeyhint: 'done' });
      seleccionar(precio);
      if (libra) seleccionar(libra);
      const aviso = mensaje();
      const guardar = boton(t('Guardar'), { tipo: 'submit', form: 'forma-precio' });
      const cancelar = boton(t('Cancelar'), { clase: 'btn--claro', alTocar: () => hoja.cerrar() });
      hoja.fijarPie(cancelar, guardar);
      const forma = h('form', { novalidate: true, id: 'forma-precio' },
        h('p', { class: 'hoja__texto', text: nombreCompleto(inicial) }),
        porPeso ? campo(t('Precio por libra ($/lb)'), libra, t('Es lo que cobra la caja al pesar.')) : null,
        campo(porPeso ? t('Precio de referencia en etiqueta ($)') : t('Precio ($)'), precio,
          porPeso ? '' : t('Antes: {precio}', { precio: `${precioSeguro(inicial.precioCentavos)}${indicadorFiscal(inicial.claseFiscal)}` })),
        aviso,
        h('p', { class: 'nota', text: t('Las cajas cobran el precio nuevo en cuanto se guarda. Si cambia el precio de la etiqueta, queda pendiente de imprimir.') }));
      forma.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const actual = obtener();
        if (!actual || guardar.disabled) return;
        let valores;
        try {
          valores = porPeso
            ? { porLibraCentavos: centavosDesdeTexto(libra.value), precioCentavos: precio.value.trim() === '' ? null : centavosDesdeTexto(precio.value) }
            : { precioCentavos: centavosDesdeTexto(precio.value) };
        } catch (error) {
          aviso.mostrar('error', error.message);
          return;
        }
        if (!mismoPrecio(inicial, actual)) {
          aviso.mostrar('error', t('Otra estación acaba de cambiar el precio de este producto (ahora: {precio}). Cierra esta hoja y vuelve a abrirla para verlo antes de cambiarlo.', { precio: precioDeCaja(actual) }));
          return;
        }
        const { cambios, error } = cambiosDePrecio(actual, valores);
        if (error) {
          aviso.mostrar('error', {
            libra: t('El precio por libra debe ser mayor que cero.'),
            precio: t('El precio debe ser mayor que cero.'),
            maximo: t('El precio no puede pasar de {maximo}.', { maximo: formatearPrecio(LIMITES.precioCentavosMaximo) }),
          }[error]);
          return;
        }
        if (Object.keys(cambios).length === 0) {
          avisar(t('Sin cambios.'), 'info', 2500);
          hoja.cerrar();
          return;
        }
        guardar.disabled = true;
        cancelar.disabled = true;
        try {
          const { promesa, cambioPrecio } = actualizarProducto(actual, cambios, datos.personal.usuario);
          promesa.catch(() => {});
          const resultado = await esperarConfirmacion(promesa);
          if (resultado === 'pendiente') vigilarRechazo(promesa, nombreCompleto(actual), cambioPrecio);
          const nombre = nombreCompleto(actual);
          avisarGuardado(nombre, resultado, t('«{nombre}» guardado.', { nombre }));
          hoja.cerrar(true);
        } catch (fallo) {
          const texto = fallo?.code === 'permission-denied'
            ? t('El servidor rechazó el cambio. Si cambiaste el precio, puede que otra estación lo haya cambiado antes: cierra y vuelve a abrir el producto.')
            : mensajeError(fallo);
          if (hoja.abierta) {
            aviso.mostrar('error', texto);
            guardar.disabled = false;
            cancelar.disabled = false;
          } else {
            // La hoja se descartó mientras se guardaba: el fallo se dice igual, y no se quita solo.
            avisar(t('No se guardó «{nombre}»: {detalle}', { nombre: nombreCompleto(actual), detalle: texto }), 'error', 0);
          }
        }
      });
      return forma;
    },
  });
}

// ------------------------------------------------------------- pantalla de un producto

function pantallaProducto({ id }) {
  return abrirPantalla({
    titulo: t('Producto'),
    nombre: 'producto',
    construir(pantalla) {
      let producto = datos.catalogo?.get(id) ?? null;
      let existe = true;
      let historial = null; // null: cargando
      let errorHistorial = null;
      let ocupado = false;

      async function alternarActivo() {
        const actual = producto;
        if (!actual || ocupado) return;
        const activar = !actual.activo;
        const nombre = nombreCompleto(actual);
        if (!activar && !(await confirmar({
          titulo: t('Desactivar producto'),
          texto: t('¿Desactivar «{nombre}»? Dejará de salir en búsquedas e impresiones; se puede reactivar.', { nombre }),
          aceptar: t('Desactivar'),
          peligro: true,
        }))) return;
        ocupado = true;
        try {
          const { promesa } = actualizarProducto(actual, { activo: activar }, datos.personal.usuario);
          promesa.catch(() => {});
          const resultado = await esperarConfirmacion(promesa);
          if (resultado === 'pendiente') vigilarRechazo(promesa, nombreCompleto(actual));
          const valores = { nombre, pendiente: resultado === 'pendiente' ? ` ${t('(se enviará al recuperar la señal)')}` : '' };
          avisar(activar ? t('«{nombre}» reactivado{pendiente}.', valores) : t('«{nombre}» desactivado{pendiente}.', valores), activar ? 'ok' : 'info');
        } catch (error) {
          avisar(mensajeError(error), 'error');
        } finally {
          ocupado = false;
        }
      }

      function seccionCambios() {
        let contenido;
        if (errorHistorial) contenido = h('p', { class: 'nota', text: t('No se pudo cargar el historial: {error}', { error: mensajeError(errorHistorial) }) });
        else if (historial === null) contenido = h('p', { class: 'nota', text: t('Cargando…') });
        else if (historial.length === 0) contenido = h('p', { class: 'nota', text: t('Sin cambios de precio.') });
        else {
          contenido = listaDeFilas(historial.slice(0, 10).map((e) => fila({
            titulo: `${precioSeguro(e.precioAnteriorCentavos)} → ${precioSeguro(e.precioNuevoCentavos)}`,
            sub: `${cuando(e.fecha)} · ${quien(e.usuario)}`,
            libre: true,
            datos: { cambio: String(e.precioNuevoCentavos) },
          })));
        }
        return seccion(t('Cambios de precio'), { nombre: 'historial' }, contenido);
      }

      const pintar = unaVezPorCuadro(() => {
        if (!pantalla.abierta) return;
        if (!existe) {
          pantalla.fijarPie();
          pantalla.cuerpo.replaceChildren(h('div', { class: 'tj' }, vacio('alerta', t('Este producto ya no existe.'))));
          return;
        }
        const p = producto;
        if (!p) {
          pantalla.cuerpo.replaceChildren(esqueleto(5));
          return;
        }
        const porLibra = p.unidadVenta === 'peso' ? precioPorLibra(p) : null;
        const porPeso = porLibra !== null;
        const pendiente = pendienteImpresion(p);
        pantalla.fijarTitulo(p.nombre, [p.marca, p.presentacion].filter(Boolean).join(' · '));
        pantalla.fijarPie(
          boton(p.activo ? t('Desactivar') : t('Reactivar'), { clase: 'btn--claro', alTocar: alternarActivo, 'data-accion': 'activo' }),
          boton(t('Cambiar precio'), { alTocar: () => hojaPrecio(() => producto), 'data-accion': 'precio' }),
        );
        const chips = [
          p.activo ? null : chip(t('Inactivo'), 'neutro'),
          pendiente ? chip(t('Etiqueta pendiente'), 'aviso') : null,
        ].filter(Boolean);
        pantalla.cuerpo.replaceChildren(
          h('div', { class: 'cabeza' },
            h('p', { class: 'cabeza__rotulo', text: porPeso ? t('Precio por libra') : t('Precio') }),
            h('p', { class: 'cabeza__valor', dataset: { cifra: 'precio' } },
              porPeso ? `${formatearPrecio(porLibra)}/lb` : precioSeguro(p.precioCentavos),
              h('small', { text: ` ${indicadorFiscal(p.claseFiscal)}` })),
            porPeso ? h('p', { class: 'cabeza__detalle', text: t('Precio de referencia en etiqueta: {precio}', { precio: precioSeguro(p.precioCentavos) }) }) : null,
            p.descriptor ? h('p', { class: 'cabeza__detalle', text: p.descriptor }) : null,
            chips.length ? h('div', { class: 'chips' }, chips) : null),
          seccion(t('Datos'), { nombre: 'datos' }, h('div', { class: 'tj' }, listaDatos([
            [t('Código'), p.upc ? h('span', { class: 'mono', text: `${p.upc} · ${tipoDeCodigo(p.upc)}` }) : t('Sin código de barras')],
            p.plu ? ['PLU', p.plu] : null,
            [t('Clase fiscal'), p.claseFiscal === 'gravado' ? t('Gravado (+Tx)') : t('Tasa cero')],
            [t('Unidad'), p.unidadVenta === 'peso' ? t('Por peso') : t('Por pieza')],
            [t('Tiendas'), (p.tiendas ?? []).map((tienda) => datos.tiendas.find((x) => x.id === tienda)?.nombre ?? tienda).join(', ') || t('Ninguna')],
            p.proveedor ? [t('Proveedor'), p.proveedor] : null,
            [t('Última etiqueta'), p.ultimoPrecioImpresoCentavos == null ? t('Nunca impresa') : `${precioSeguro(p.ultimoPrecioImpresoCentavos)} · ${fechaCorta(p.fechaUltimaImpresion)}`],
            [t('Actualizado'), cuando(p.actualizadoEn)],
            [t('Por'), quien(p.actualizadoPor)],
          ]))),
          seccionCambios(),
          h('p', { class: 'nota' }, t('Para cambiar el nombre, el código o imprimir la etiqueta, usa Productos en la computadora.')),
        );
      });

      const dejar = [
        observarProducto(id, (remoto) => {
          existe = remoto !== null;
          if (remoto) producto = remoto;
          pintar();
        }, () => {}),
        observarHistorial(id, (entradas) => {
          historial = entradas;
          errorHistorial = null;
          pintar();
        }, (error) => {
          errorHistorial = error;
          pintar();
        }),
        alCambiar('tiendas', pintar),
      ];
      pantalla.alCerrar(() => {
        for (const fn of dejar) fn();
      });
      pintar();
    },
  });
}

// ------------------------------------------------------------- producto nuevo

function pantallaNuevo({ upc = '' } = {}) {
  return abrirPantalla({
    titulo: t('Producto nuevo'),
    nombre: 'producto-nuevo',
    construir(pantalla) {
      const cUpc = entrada({ inputmode: 'numeric', maxlength: 13, value: upc, placeholder: t('escanea o teclea'), 'data-campo': 'upc' });
      const cNombre = entrada({ maxlength: LIMITES.nombre, 'data-campo': 'nombre' });
      const cMarca = entrada({ maxlength: LIMITES.marca, 'data-campo': 'marca' });
      const cPresentacion = entrada({ maxlength: LIMITES.presentacion, placeholder: '142g, 240mL', 'data-campo': 'presentacion' });
      const cDescriptor = entrada({ maxlength: LIMITES.descriptor, 'data-campo': 'descriptor' });
      const unidad = opciones(t('Unidad de venta'), 'unidad', [['pieza', t('Pieza')], ['peso', t('Peso')]], 'pieza');
      unidad.classList.add('opciones--dos');
      const cPrecio = entrada({ inputmode: 'decimal', precio: true, placeholder: '4.99', 'data-campo': 'precio' });
      const cLibra = entrada({ inputmode: 'decimal', precio: true, placeholder: '2.99', 'data-campo': 'libra' });
      const fiscal = opciones(t('Clase fiscal'), 'fiscal', [['gravado', t('Gravado (+Tx)')], ['tasaCero', t('Tasa cero')]], 'gravado');
      fiscal.classList.add('opciones--dos');
      const cPlu = entrada({ inputmode: 'numeric', maxlength: 5, 'data-campo': 'plu' });
      const cProveedor = entrada({ maxlength: LIMITES.proveedor, 'data-campo': 'proveedor' });
      const tiendas = h('fieldset', { class: 'opciones', dataset: { campo: 'tiendas' } });
      // Las tiendas pueden llegar después de abrir la pantalla (mala señal): se pintan al llegar.
      // Una vez puestas ya no se repintan, para no pisar las casillas que se hayan tocado.
      let tiendasPuestas = false;
      const pintarTiendas = () => {
        if (tiendasPuestas) return;
        tiendasPuestas = datos.tiendas.length > 0;
        tiendas.replaceChildren(h('legend', { text: t('Tiendas') }),
          ...(tiendasPuestas
            ? datos.tiendas.map((tienda) => h('label', { class: 'opcion' },
              h('input', { type: 'checkbox', value: tienda.id, checked: tienda.activo !== false }), h('span', { text: tienda.nombre })))
            : [h('p', { class: 'nota', text: t('Sin tiendas registradas.') })]));
      };
      pintarTiendas();
      pantalla.alCerrar(alCambiar('tiendas', pintarTiendas));
      const rotuloPrecio = h('span', { class: 'campo__rotulo', text: t('Precio ($) *') });
      const campoPrecio = h('label', { class: 'campo' }, rotuloPrecio, cPrecio);
      const campoLibra = campo(t('Precio por libra ($/lb) *'), cLibra, t('Es lo que cobra la caja al pesar.'));
      campoLibra.hidden = true;
      unidad.addEventListener('change', () => {
        const porPeso = unidad.valor() === 'peso';
        campoLibra.hidden = !porPeso;
        rotuloPrecio.textContent = porPeso ? t('Precio de referencia en etiqueta ($) *') : t('Precio ($) *');
      });
      const aviso = mensaje();
      const guardar = boton(t('Guardar producto'), { tipo: 'submit', form: 'forma-producto-nuevo' });
      pantalla.fijarPie(guardar);
      let guardando = false;

      // El error se pone junto al campo que falla: al final del formulario no se vería.
      const fallo = (texto, control = null) => {
        aviso.mostrar('error', texto);
        const sitio = control?.closest('.campo') ?? null;
        if (sitio) sitio.after(aviso);
        else forma.append(aviso);
        control?.focus({ preventScroll: true });
        (sitio ?? aviso).scrollIntoView({ block: 'center' });
      };

      const forma = h('form', { novalidate: true, id: 'forma-producto-nuevo', class: 'forma' },
        campo(t('Código de barras (UPC o EAN)'), cUpc, t('Déjalo vacío si el producto no tiene código.')),
        campo(t('Nombre *'), cNombre, t('Es la barra negra de la etiqueta.')),
        h('div', { class: 'campos-2' }, campo(t('Marca'), cMarca), campo(t('Presentación'), cPresentacion)),
        unidad,
        campoLibra,
        campoPrecio,
        fiscal,
        tiendas,
        campo(t('Descriptor (opcional)'), cDescriptor, t('La línea pequeña de la etiqueta.')),
        h('div', { class: 'campos-2' }, campo('PLU', cPlu), campo(t('Proveedor'), cProveedor)),
        h('p', { class: 'nota', text: t('La etiqueta queda pendiente: se imprime desde la computadora.') }),
        aviso);
      forma.addEventListener('input', () => aviso.mostrar('', ''));

      forma.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (guardando) return;
        aviso.mostrar('', '');
        let codigo = null;
        if (cUpc.value.trim() !== '') {
          try {
            codigo = normalizarUPC(cUpc.value.trim());
          } catch (error) {
            fallo(error.message, cUpc);
            return;
          }
        }
        const plu = cPlu.value.trim();
        if (plu !== '' && !/^\d{4,5}$/.test(plu)) {
          fallo(t('El PLU debe tener 4 o 5 dígitos.'), cPlu);
          return;
        }
        const nombre = cNombre.value.trim();
        if (nombre === '') {
          fallo(t('El nombre es obligatorio: es la barra negra de la etiqueta.'), cNombre);
          return;
        }
        const unidadVenta = unidad.valor();
        let precioCentavos;
        try {
          precioCentavos = centavosDesdeTexto(cPrecio.value);
        } catch (error) {
          fallo(error.message, cPrecio);
          return;
        }
        let precioPorLbCentavos = null;
        if (unidadVenta === 'peso') {
          try {
            precioPorLbCentavos = centavosDesdeTexto(cLibra.value);
          } catch (error) {
            fallo(t('Precio por libra: {error}', { error: error.message }), cLibra);
            return;
          }
          if (precioPorLbCentavos <= 0) {
            fallo(t('El precio por libra debe ser mayor que cero.'), cLibra);
            return;
          }
        }
        const preparado = armarProducto({
          upc: codigo,
          plu: plu || null,
          nombre,
          marca: cMarca.value,
          descriptor: cDescriptor.value,
          presentacion: cPresentacion.value,
          precioCentavos,
          unidadVenta,
          precioPorLbCentavos,
          precioPorKgCentavos: null,
          claseFiscal: fiscal.valor(),
          tiendas: [...tiendas.querySelectorAll('input:checked')].map((casilla) => casilla.value),
          proveedor: cProveedor.value,
          activo: true,
        }, datos.personal.usuario);
        const errores = validarProducto({ ...preparado, creadoEn: {}, actualizadoEn: {} });
        if (errores.length > 0) {
          fallo(errores.join(' '));
          return;
        }
        guardando = true;
        guardar.disabled = true;
        try {
          const duplicado = preparado.upc ? await productoConCodigo(preparado.upc) : null;
          if (duplicado) {
            const valores = { upc: preparado.upc, nombre: nombreCompleto(duplicado) };
            fallo(duplicado.activo
              ? t('El UPC {upc} ya pertenece a «{nombre}».', valores)
              : t('El UPC {upc} ya pertenece a «{nombre}» (inactivo: reactívalo en lugar de crear otro).', valores), cUpc);
            return;
          }
          const pluRepetido = preparado.plu ? [...(datos.catalogo?.values() ?? [])].find((p) => p.plu === preparado.plu) ?? null : null;
          if (pluRepetido) {
            const valores = { plu: preparado.plu, nombre: nombreCompleto(pluRepetido) };
            fallo(pluRepetido.activo
              ? t('El PLU {plu} ya pertenece a «{nombre}».', valores)
              : t('El PLU {plu} ya pertenece a «{nombre}» (inactivo: reactívalo en lugar de crear otro).', valores), cPlu);
            return;
          }
          const { id, producto, promesa } = crearProducto(preparado, datos.personal.usuario);
          promesa.catch(() => {});
          const resultado = await esperarConfirmacion(promesa);
          if (resultado === 'pendiente') vigilarRechazo(promesa, nombreCompleto(producto));
          const completo = nombreCompleto(producto);
          avisarGuardado(completo, resultado, t('«{nombre}» creado.', { nombre: completo }));
          await pantalla.cerrar();
          abrir('producto', { id });
        } catch (error) {
          // Si la pantalla se cerró mientras se guardaba, el fallo se dice con un aviso que no se quita solo.
          if (pantalla.abierta) fallo(mensajeError(error));
          else avisar(t('No se guardó «{nombre}»: {detalle}', { nombre: preparado.nombre, detalle: mensajeError(error) }), 'error', 0);
        } finally {
          guardando = false;
          guardar.disabled = false;
        }
      });
      // Con el código ya puesto (viene del escáner), se empieza por el nombre.
      setTimeout(() => (upc ? cNombre : cUpc).focus({ preventScroll: true }), 350);
      return forma;
    },
  });
}

registrarPantalla('producto', pantallaProducto);
registrarPantalla('producto-nuevo', pantallaNuevo);

// ------------------------------------------------------------- la lista

function filaDeProducto(p) {
  return fila({
    titulo: p.nombre,
    sub: [p.marca, p.presentacion].filter(Boolean).join(' · ') || null,
    libre: true,
    flecha: false,
    chips: p.activo ? [] : [chip(t('Inactivo'), 'neutro')],
    valor: precioDeCaja(p),
    nota: p.upc ?? (p.plu ? `PLU ${p.plu}` : null),
    alTocar: () => abrir('producto', { id: p.id }),
    datos: { producto: p.id },
  });
}

export function vistaProductos() {
  pedirCatalogo();
  const vista = crearVista({ nombre: 'productos', titulo: t('Productos') });
  const estado = { buscar: '', filtro: 'activos' };
  let ordenados = [];
  let cuentas = { activos: 0, pendientes: 0, inactivos: 0 };
  let version = -1;
  let pintados = 0;

  vista.fijarAcciones(botonBarra('nuevo', t('Producto nuevo'), () => abrir('producto-nuevo')));

  const busca = buscador({
    etiqueta: t('Nombre, marca o código'),
    alEscribir: (texto) => {
      estado.buscar = texto;
      pintados = 0;
      vista.cuerpo.scrollTo(0, 0);
      pintar();
    },
    alEnter: async (texto) => {
      // Un código completo abre su producto (o el alta, si no existe).
      if (!pareceUPC(texto)) return;
      let codigo;
      try {
        codigo = normalizarUPC(texto.trim());
      } catch {
        return;
      }
      const producto = await productoConCodigo(codigo);
      if (producto) abrir('producto', { id: producto.id });
    },
  });
  const btnEscanear = h('button', { type: 'button', class: 'btn-cuadro btn-cuadro--marca', 'aria-label': t('Escanear código de barras'), hidden: !camaraDisponible(), onclick: escanearYAbrir }, icono('escanear'));
  const FILTROS = [['activos', () => t('Activos')], ['pendientes', () => t('Etiqueta pendiente')], ['inactivos', () => t('Inactivos')]];
  const pildoras = h('div', { class: 'deslizable', role: 'group', 'aria-label': t('Filtros') });
  vista.herramientas.hidden = false;
  vista.herramientas.append(h('div', { class: 'herramientas__fila' }, busca.elemento, btnEscanear), pildoras);

  const resumen = h('p', { class: 'resumen-lista', role: 'status' });
  const lista = h('div', { dataset: { zona: 'lista' } });
  vista.cuerpo.append(resumen, lista);

  const pintar = unaVezPorCuadro(() => {
    if (datos.catalogo && version !== datos.catalogoVersion) {
      ordenados = ordenarCatalogo([...datos.catalogo.values()]);
      cuentas = cuentasDelCatalogo(ordenados);
      version = datos.catalogoVersion;
    }
    pildoras.replaceChildren(...FILTROS.map(([clave, nombre]) => pildora(nombre(), {
      pulsada: estado.filtro === clave,
      n: datos.catalogo ? cuentas[clave] : 0,
      datos: { filtro: clave },
      alTocar: () => {
        estado.filtro = clave;
        pintados = 0;
        vista.cuerpo.scrollTo(0, 0);
        pintar();
      },
    })));
    if (!datos.catalogo) {
      resumen.textContent = '';
      lista.replaceChildren(datos.errores.catalogo
        ? h('div', { class: 'tj' }, vacio('alerta', t('No se pudieron cargar {que}: {error}', { que: t('los productos'), error: mensajeError(datos.errores.catalogo) })))
        : esqueleto(6));
      return;
    }
    const { total, lista: encontrados } = buscarEnCatalogo(ordenados, estado.buscar, { filtro: estado.filtro, limite: Infinity });
    resumen.textContent = `${productosS(total)}${datos.catalogoDelServidor ? '' : ` · ${t('lo guardado en este teléfono')}`}`;
    if (total === 0) {
      const texto = estado.buscar.trim();
      const esCodigo = pareceUPC(texto);
      lista.replaceChildren(h('div', { class: 'tj' },
        vacio('productos', texto === '' ? t('No hay productos en esta lista.') : t('Ningún producto coincide con «{texto}».', { texto })),
        texto !== '' && estado.filtro === 'activos'
          ? h('div', { class: 'botonera botonera--centro' }, boton(esCodigo ? t('Dar de alta este código') : t('Producto nuevo'), {
            clase: 'btn--claro', alTocar: () => abrir('producto-nuevo', esCodigo ? { upc: texto } : {}),
          }))
          : null));
      return;
    }
    // Una sola tarjeta que crece por tandas; al repintar se conserva lo ya recorrido.
    const tarjeta = h('ul', { class: 'tj tj--lista lista' });
    const ya = pintados;
    pintados = 0;
    lista.replaceChildren(porTandas(encontrados.length, (desde, hasta) => {
      for (const p of encontrados.slice(desde, hasta)) tarjeta.append(h('li', null, filaDeProducto(p)));
      pintados = hasta;
      return desde === 0 ? tarjeta : null;
    }, { tanda: 40, inicial: Math.max(40, ya) }));
  });

  alCambiar(['catalogo', 'error'], pintar);
  pintar();

  return {
    elemento: vista.elemento,
    alRepetir() {
      vista.arriba();
      busca.campo.focus({ preventScroll: true });
    },
  };
}
