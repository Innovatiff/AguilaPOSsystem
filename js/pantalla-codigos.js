/**
 * Hoja de códigos para la caja (codigos.html; en la app Catálogo,
 * catalogo/codigos.html): se arma una lista de productos y se imprime en hoja
 * carta el código de barras de cada uno, el mismo que la caja busca (su PLU o
 * el UPC de su empaque). La cajera escanea el código de la hoja y el producto
 * aparece en la caja; si se vende por peso, la caja espera la báscula.
 * La lista se guarda en este equipo (localStorage): no escribe en Firestore.
 */
import { requerirPersonal, mensajeError } from './auth.js';
import { pintarNavegacion } from './nav.js';
import { avisar } from './avisos.js';
import { t } from './idioma.js';
import { observarCatalogo } from './productos.js';
import { coincideBusqueda, pareceUPC } from './esquema.js';
import { normalizarUPC, svgCodigoBarras } from './upca.js';
import { svgCode128 } from './code128.js';
import {
  codigoParaHoja, mismoCodigo, ordenarPorNombre, paginar, porPagina, normalizarGuardado,
  TAMANOS, CLAVE_GUARDADO, MAXIMO_PRODUCTOS,
} from './hoja-codigos.js';

const { personal } = await requerirPersonal();
pintarNavegacion({ personal, activa: 'codigos.html' });

const $ = (id) => document.getElementById(id);
const agregar = $('agregar');
const sugerencias = $('sugerencias');
const filas = $('filas');
const hojas = $('hojas');
const btnImprimir = $('btn-imprimir');

let catalogo = new Map();
let catalogoCargado = false;
let hoja = leerGuardado();
let temporizadorSugerencias = null;

const nombreCompleto = (p) => [p.marca, p.nombre].filter(Boolean).join(' ');
const textoCodigo = ({ tipo, codigo }) => (tipo === 'plu' ? `PLU ${codigo}` : codigo);

function crear(etiqueta, clase, texto) {
  const el = document.createElement(etiqueta);
  if (clase) el.className = clase;
  if (texto !== undefined) el.textContent = texto;
  return el;
}

// ------------------------------------------------------------- lista guardada en este equipo
function leerGuardado() {
  try {
    return normalizarGuardado(JSON.parse(localStorage.getItem(CLAVE_GUARDADO) ?? 'null'));
  } catch {
    return normalizarGuardado(null);
  }
}

function guardar() {
  try {
    localStorage.setItem(CLAVE_GUARDADO, JSON.stringify(hoja));
  } catch {
    // Sin almacenamiento (ventana privada, bloqueado): la hoja vale mientras la página siga abierta.
  }
}

// Otra pestaña cambió la lista: se toma la suya.
window.addEventListener('storage', (evento) => {
  if (evento.key !== CLAVE_GUARDADO) return;
  hoja = leerGuardado();
  pintar({ guardarCambios: false });
});

// ------------------------------------------------------------- datos
observarCatalogo(
  ({ catalogo: mapa, desdeCache, pendientes }) => {
    catalogo = mapa;
    catalogoCargado = true;
    const origen = desdeCache ? (pendientes ? t('datos locales, con cambios por enviar') : t('datos locales')) : t('sincronizado');
    const n = mapa.size;
    $('estado-catalogo').textContent = `${n === 1 ? t('{n} producto', { n }) : t('{n} productos', { n })} · ${origen}`;
    pintar({ guardarCambios: false });
  },
  (error) => avisar(t('No se pudo cargar el catálogo: {error}', { error: mensajeError(error) }), 'error', 0),
);

$('contenido').hidden = false;

/** Productos de la lista que salen en la hoja: activos y con código. */
function imprimibles() {
  return hoja.ids.map((id) => catalogo.get(id)).filter((p) => p && p.activo === true && codigoParaHoja(p));
}

/** Por qué un producto de la lista no sale en la hoja (o null si sale). */
function motivoFuera(id, producto) {
  if (!producto) return catalogoCargado ? t('Ya no está en el catálogo: no sale en la hoja.') : t('Cargando…');
  if (producto.activo !== true) return t('Está inactivo: no sale en la hoja.');
  if (!codigoParaHoja(producto)) return t('No tiene PLU ni código de barras: no sale en la hoja. Ponle un PLU en Productos.');
  return null;
}

// ------------------------------------------------------------- pintar
function pintar({ guardarCambios = true } = {}) {
  if (guardarCambios) guardar();
  $('tamano').value = hoja.tamano;
  if (document.activeElement !== $('titulo')) $('titulo').value = hoja.titulo;
  pintarLista();
  pintarHojas();
}

function pintarLista() {
  // Productos activos por código, para avisar en cada fila si otro tiene el mismo (sin recorrer todo el catálogo por fila).
  const porCodigo = new Map();
  for (const p of catalogo.values()) {
    if (p.activo !== true) continue;
    for (const clave of [p.plu, p.upc]) {
      if (typeof clave !== 'string' || clave === '') continue;
      if (!porCodigo.has(clave)) porCodigo.set(clave, []);
      porCodigo.get(clave).push(p);
    }
  }
  filas.replaceChildren(...hoja.ids.map((id, indice) => filaLista(id, indice, porCodigo)));
  $('bloque-lista').hidden = hoja.ids.length === 0;
  $('vacia').hidden = hoja.ids.length > 0;
}

function filaLista(id, indice, porCodigo) {
  const producto = catalogo.get(id);
  const tr = crear('tr');
  tr.dataset.id = id;
  const nombre = crear('td');
  if (producto) {
    nombre.append(crear('strong', '', producto.nombre));
    const secundario = [producto.marca, producto.presentacion].filter(Boolean).join(' · ');
    if (secundario) nombre.append(crear('span', 'secundario', secundario));
    if (producto.unidadVenta === 'peso') nombre.append(crear('span', 'secundario', t('Se pesa')));
  } else {
    nombre.append(crear('strong', '', '—'));
  }
  const fuera = motivoFuera(id, producto);
  const codigo = crear('td');
  if (fuera) {
    tr.classList.add('fuera');
    codigo.append(crear('span', 'aviso-fila', fuera));
  } else {
    const propio = codigoParaHoja(producto);
    codigo.append(crear('span', 'codigo-texto', textoCodigo(propio)));
    const otros = mismoCodigo(producto, porCodigo.get(propio.codigo) ?? []);
    if (otros.length > 0) {
      codigo.append(crear('span', 'aviso-fila', t('Otro producto activo tiene el mismo código: {nombres}. La caja podría tomar ese; deja el código en uno solo.', {
        nombres: otros.slice(0, 3).map((p) => `«${nombreCompleto(p)}»`).join(', '),
      })));
    }
  }
  const acciones = crear('td', 'acciones');
  const boton = (accion, texto, etiqueta, alPulsar, deshabilitado = false) => {
    const b = crear('button', 'boton boton--pequeno', texto);
    b.type = 'button';
    b.dataset.accion = accion;
    b.setAttribute('aria-label', etiqueta);
    b.title = etiqueta;
    b.disabled = deshabilitado;
    b.addEventListener('click', alPulsar);
    return b;
  };
  const nombreFila = producto ? nombreCompleto(producto) : id;
  acciones.append(
    boton('subir', '↑', t('Subir {nombre}', { nombre: nombreFila }), () => mover(indice, -1), indice === 0),
    boton('bajar', '↓', t('Bajar {nombre}', { nombre: nombreFila }), () => mover(indice, 1), indice === hoja.ids.length - 1),
    boton('quitar', t('Quitar'), t('Quitar {nombre} de la hoja', { nombre: nombreFila }), () => quitar(id)),
  );
  tr.append(crear('td', 'numero', String(indice + 1)), nombre, codigo, acciones);
  return tr;
}

function pintarHojas() {
  const tamano = hoja.tamano;
  const medidas = TAMANOS[tamano];
  const lista = imprimibles();
  const paginas = paginar(lista, tamano);
  hojas.className = `hoja-codigos hoja-codigos--${tamano}`;
  hojas.replaceChildren(...paginas.map((items, i) => pagina(items, i, paginas.length, medidas)));
  if (paginas.length === 0) hojas.append(crear('p', 'nota hoja-codigos__vacia', t('Aquí se verá la hoja cuando le añadas productos.')));
  const n = lista.length;
  const total = paginas.length;
  $('contador').textContent = n === 0
    ? t('Ningún código en la hoja')
    : `${n === 1 ? t('{n} código', { n }) : t('{n} códigos', { n })} · ${total === 1 ? t('{n} hoja', { n: total }) : t('{n} hojas', { n: total })}`;
  btnImprimir.disabled = n === 0;
  $('titulo-vista').textContent = n === 0 ? t('Vista previa') : t('Vista previa · {n} por hoja', { n: porPagina(tamano) });
}

const tituloHoja = () => hoja.titulo.trim() || t('Códigos para la caja');

function pagina(items, indice, total, medidas) {
  const div = crear('div', 'hoja-codigos__pagina');
  const cabeza = crear('div', 'hoja-codigos__cabeza');
  cabeza.append(
    crear('span', 'hoja-codigos__titulo', tituloHoja()),
    crear('span', 'hoja-codigos__numero', t('Hoja {n} de {total}', { n: indice + 1, total })),
  );
  const rejilla = crear('div', 'hoja-codigos__rejilla');
  rejilla.style.setProperty('--columnas', String(medidas.columnas));
  rejilla.style.setProperty('--filas', String(medidas.filas));
  items.forEach((producto, i) => {
    let nodo;
    try {
      nodo = celda(producto, medidas);
    } catch (error) {
      console.error('Código no generado', producto.id, error);
      nodo = crear('div', 'codigo-celda codigo-celda--error', t('No se pudo generar el código de «{nombre}».', { nombre: nombreCompleto(producto) }));
    }
    // Línea de corte arriba solo en la primera fila y a la izquierda solo en la primera columna:
    // en una hoja a medio llenar no quedan líneas sueltas en lo vacío.
    if (i < medidas.columnas) nodo.classList.add('codigo-celda--arriba');
    if (i % medidas.columnas === 0) nodo.classList.add('codigo-celda--izquierda');
    rejilla.append(nodo);
  });
  div.append(cabeza, rejilla);
  return div;
}

function celda(producto, medidas) {
  const codigo = codigoParaHoja(producto);
  const div = crear('div', 'codigo-celda');
  div.dataset.id = producto.id;
  div.dataset.codigo = codigo.codigo;
  div.dataset.tipo = codigo.tipo;
  div.append(crear('div', 'codigo-celda__nombre', producto.nombre));
  const secundario = [producto.marca, producto.presentacion].filter(Boolean).join(' · ');
  if (secundario) div.append(crear('div', 'codigo-celda__secundario', secundario));
  const barras = crear('div', 'codigo-celda__barras');
  barras.append(codigo.tipo === 'plu'
    ? svgCode128(codigo.codigo, { moduloMM: medidas.moduloPLU, altoMM: medidas.altoBarras, clase: 'codigo-celda__svg' })
    : svgCodigoBarras(codigo.codigo, {
      modulo: medidas.moduloUPC,
      quietZone: 10 * medidas.moduloUPC,
      altoBarras: medidas.altoBarras,
      tamanoDigitos: medidas.digitosUPC,
    }));
  div.append(barras);
  const pie = [];
  if (codigo.tipo === 'plu') pie.push(`PLU ${codigo.codigo}`);
  if (producto.unidadVenta === 'peso') pie.push(t('Se pesa'));
  if (pie.length > 0) div.append(crear('div', 'codigo-celda__pie', pie.join(' · ')));
  return div;
}

// ------------------------------------------------------------- cambiar la lista
function anadir(producto) {
  const nombre = nombreCompleto(producto);
  if (hoja.ids.includes(producto.id)) {
    avisar(t('«{nombre}» ya está en la hoja.', { nombre }), 'info', 3000);
    return false;
  }
  if (producto.activo !== true) {
    avisar(t('«{nombre}» está inactivo; reactívalo en Productos antes de ponerlo en la hoja.', { nombre }), 'error');
    return false;
  }
  const codigo = codigoParaHoja(producto);
  if (!codigo) {
    avisar(t('«{nombre}» no tiene PLU ni código de barras. Ponle un PLU en Productos y luego añádelo a la hoja.', { nombre }), 'error', 0);
    return false;
  }
  const repetido = imprimibles().find((p) => codigoParaHoja(p).codigo === codigo.codigo);
  if (repetido) {
    avisar(t('El código {codigo} ya está en la hoja, como «{nombre}».', { codigo: textoCodigo(codigo), nombre: nombreCompleto(repetido) }), 'error');
    return false;
  }
  if (hoja.ids.length >= MAXIMO_PRODUCTOS) {
    avisar(t('La hoja admite hasta {n} productos.', { n: MAXIMO_PRODUCTOS }), 'error');
    return false;
  }
  hoja.ids.push(producto.id);
  pintar();
  avisar(t('«{nombre}» añadido a la hoja ({codigo}).', { nombre, codigo: textoCodigo(codigo) }), 'ok', 2500);
  return true;
}

function quitar(id) {
  hoja.ids = hoja.ids.filter((otro) => otro !== id);
  pintar();
}

function mover(indice, paso) {
  const destino = indice + paso;
  if (destino < 0 || destino >= hoja.ids.length) return;
  const ids = [...hoja.ids];
  [ids[indice], ids[destino]] = [ids[destino], ids[indice]];
  hoja.ids = ids;
  pintar();
  // El foco sigue al producto movido: así se puede subir o bajar varias veces seguidas.
  const fila = filas.querySelector(`tr[data-id="${CSS.escape(ids[destino])}"]`);
  const mismo = fila?.querySelector(`button[data-accion="${paso < 0 ? 'subir' : 'bajar'}"]`);
  (mismo && !mismo.disabled ? mismo : fila?.querySelector('button:not(:disabled)'))?.focus();
}

$('btn-con-plu').addEventListener('click', () => {
  if (!catalogoCargado) {
    avisar(t('Espera a que cargue el catálogo.'), 'info', 3000);
    return;
  }
  const activos = [...catalogo.values()].filter((p) => p.activo === true);
  const enHoja = new Set(imprimibles().map((p) => codigoParaHoja(p).codigo));
  const nuevos = [];
  for (const p of activos.filter((p) => codigoParaHoja(p)?.tipo === 'plu').sort(ordenarPorNombre)) {
    if (hoja.ids.includes(p.id) || enHoja.has(p.plu)) continue;
    if (hoja.ids.length + nuevos.length >= MAXIMO_PRODUCTOS) break;
    enHoja.add(p.plu);
    nuevos.push(p.id);
  }
  hoja.ids = [...hoja.ids, ...nuevos];
  pintar();
  const sinCodigo = activos.filter((p) => p.unidadVenta === 'peso' && !codigoParaHoja(p)).sort(ordenarPorNombre);
  const n = nuevos.length;
  let mensaje = n === 0
    ? t('No falta ningún producto con PLU: ya están todos en la hoja.')
    : (n === 1 ? t('{n} producto añadido a la hoja.', { n }) : t('{n} productos añadidos a la hoja.', { n }));
  if (sinCodigo.length > 0) {
    const nombres = sinCodigo.slice(0, 5).map((p) => `«${nombreCompleto(p)}»`).join(', ');
    mensaje += ` ${sinCodigo.length > 5
      ? t('Se venden por peso y no tienen PLU: {nombres} y {n} más. Ponles un PLU en Productos para que salgan en la hoja.', { nombres, n: sinCodigo.length - 5 })
      : t('Se venden por peso y no tienen PLU: {nombres}. Ponles un PLU en Productos para que salgan en la hoja.', { nombres })}`;
  }
  avisar(mensaje, sinCodigo.length > 0 ? 'info' : 'ok', sinCodigo.length > 0 ? 0 : 4000);
});

$('btn-ordenar').addEventListener('click', () => {
  hoja.ids = [...hoja.ids].sort((a, b) => {
    const pa = catalogo.get(a);
    const pb = catalogo.get(b);
    if (!pa || !pb) return (pa ? 0 : 1) - (pb ? 0 : 1);
    return ordenarPorNombre(pa, pb);
  });
  pintar();
});

$('btn-vaciar').addEventListener('click', () => {
  const n = hoja.ids.length;
  if (n === 0) return;
  if (!window.confirm(n === 1 ? t('¿Quitar el producto de la hoja?') : t('¿Quitar los {n} productos de la hoja?', { n }))) return;
  hoja.ids = [];
  pintar();
  agregar.focus();
});

$('tamano').addEventListener('change', () => {
  hoja.tamano = $('tamano').value;
  hoja = normalizarGuardado(hoja);
  pintar();
});

$('titulo').addEventListener('input', () => {
  hoja.titulo = $('titulo').value;
  hoja = normalizarGuardado(hoja);
  guardar();
  // Solo cambia la cabecera de cada hoja: no hace falta volver a dibujar los códigos.
  for (const titulo of hojas.querySelectorAll('.hoja-codigos__titulo')) titulo.textContent = tituloHoja();
});

// ------------------------------------------------------------- buscar y añadir
function candidatos(texto) {
  return [...catalogo.values()]
    .filter((p) => p.activo === true && coincideBusqueda(p, texto))
    .sort(ordenarPorNombre)
    .slice(0, 8);
}

function pintarSugerencias() {
  const texto = agregar.value.trim();
  if (texto === '' || pareceUPC(texto)) {
    sugerencias.hidden = true;
    return;
  }
  const lista = candidatos(texto);
  sugerencias.replaceChildren(
    ...(lista.length === 0
      ? [crear('span', 'nota', t('Sin coincidencias.'))]
      : lista.map((p) => {
        const codigo = codigoParaHoja(p);
        const detalle = !codigo ? t('sin PLU ni código') : hoja.ids.includes(p.id) ? t('ya está en la hoja') : textoCodigo(codigo);
        const b = crear('button', 'boton boton--pequeno', `${nombreCompleto(p)} · ${detalle}`);
        b.type = 'button';
        b.addEventListener('click', () => {
          if (anadir(p)) limpiarBusqueda();
          agregar.focus();
        });
        return b;
      })),
  );
  sugerencias.hidden = false;
}

function limpiarBusqueda() {
  agregar.value = '';
  sugerencias.hidden = true;
}

agregar.addEventListener('input', () => {
  clearTimeout(temporizadorSugerencias);
  temporizadorSugerencias = setTimeout(pintarSugerencias, 120);
});

agregar.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape') {
    limpiarBusqueda();
    return;
  }
  if (evento.key !== 'Enter') return;
  evento.preventDefault();
  clearTimeout(temporizadorSugerencias);
  const texto = agregar.value.trim();
  if (texto === '') return;
  if (!catalogoCargado) {
    avisar(t('Espera a que cargue el catálogo.'), 'info', 3000);
    return;
  }
  const activosPrimero = (a, b) => (a.activo === true ? 0 : 1) - (b.activo === true ? 0 : 1) || ordenarPorNombre(a, b);
  let producto;
  if (/^[0-9]{4,5}$/.test(texto)) {
    // Un PLU, como lo busca la caja.
    producto = [...catalogo.values()].filter((p) => p.plu === texto).sort(activosPrimero)[0];
    if (!producto) {
      avisar(t('No hay ningún producto con el PLU {plu}.', { plu: texto }), 'error');
      agregar.select();
      return;
    }
  } else if (pareceUPC(texto)) {
    let codigo;
    try {
      codigo = normalizarUPC(texto);
    } catch (error) {
      avisar(error.message, 'error');
      agregar.select();
      return;
    }
    producto = [...catalogo.values()].filter((p) => p.upc === codigo).sort(activosPrimero)[0];
    if (!producto) {
      avisar(t('No hay ningún producto con el UPC {codigo}. Créalo en Productos.', { codigo }), 'error');
      agregar.select();
      return;
    }
  } else {
    producto = candidatos(texto)[0];
    if (!producto) {
      avisar(t('Sin coincidencias para «{texto}».', { texto }), 'error');
      return;
    }
  }
  if (anadir(producto)) limpiarBusqueda();
  else agregar.select();
});

// ------------------------------------------------------------- imprimir
function imprimir() {
  if (imprimibles().length === 0) return;
  window.print();
}

btnImprimir.addEventListener('click', imprimir);

document.addEventListener('keydown', (evento) => {
  if (evento.altKey && !evento.ctrlKey && evento.key.toLowerCase() === 'p') {
    evento.preventDefault();
    imprimir();
  }
});

pintar({ guardarCambios: false });
