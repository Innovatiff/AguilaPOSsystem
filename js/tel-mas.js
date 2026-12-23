/**
 * App de teléfono · pestaña «Más»: solicitudes del personal, movimientos en
 * vivo, reportes, lo que sigue en su versión de computadora, el idioma, cómo
 * instalar la app en el teléfono y cerrar sesión.
 */
import { h } from './dom.js';
import { t, idioma, guardarIdioma } from './idioma.js';
import { crearVista, abrirHoja, confirmar, abrir, seccion, fila, listaDeFilas, chip, boton, unaVezPorCuadro } from './tel-ui.js';
import { datos, alCambiar } from './tel-datos.js';
import { haySinEnviar } from './tel-piezas.js';

/** Páginas que siguen en su versión de computadora (mismos nombres que su menú): [icono, nombre, dirección]. */
const enComputadora = () => [
  ['inventario', t('Inventario'), '../inventario.html'],
  ['imprimir', t('Etiquetas'), '../imprimir.html'],
  ['codigos', t('Hoja de códigos'), '../codigos.html'],
  ['productos', t('Empacados en tienda'), '../empacados.html'],
  ['equipo', t('Empleados'), '../gestion/empleados.html'],
  ['caja', t('Cajas'), '../gestion/cajas.html'],
  ['hoy', t('Tiendas'), '../gestion/tiendas.html'],
  ['config', t('Configuración'), '../gestion/configuracion.html'],
  ['datos', t('Importar / exportar'), '../gestion/datos.html'],
  ['persona', t('Mi cuenta'), '../cuenta.html'],
];

// Chrome en Android avisa cuando la app se puede instalar con un toque: se guarda el aviso.
let avisoDeInstalacion = null;
window.addEventListener('beforeinstallprompt', (evento) => {
  evento.preventDefault();
  avisoDeInstalacion = evento;
});
window.addEventListener('appinstalled', () => {
  avisoDeInstalacion = null;
});

const yaInstalada = () => window.matchMedia?.('(display-mode: standalone)').matches === true || window.navigator.standalone === true;
const esIphone = () => /iPhone|iPad|iPod/.test(window.navigator.userAgent);

function hojaInstalar() {
  return abrirHoja({
    titulo: t('Instalar en el teléfono'),
    nombre: 'instalar',
    construir(hoja) {
      const pasos = esIphone()
        ? [t('Abre esta página en Safari.'), t('Toca el botón Compartir (el cuadro con la flecha hacia arriba).'), t('Elige «Agregar a inicio» y confirma.')]
        : [t('Abre esta página en Chrome.'), t('Toca el menú de los tres puntos, arriba a la derecha.'), t('Elige «Instalar app» o «Agregar a la pantalla principal».')];
      if (avisoDeInstalacion) {
        hoja.fijarPie(boton(t('Instalar ahora'), { 'data-accion': 'instalar', alTocar: async () => {
          const aviso = avisoDeInstalacion;
          avisoDeInstalacion = null;
          hoja.cerrar();
          try {
            await aviso.prompt();
          } catch {
            // el navegador ya no ofrece la instalación: quedan los pasos a mano
          }
        } }));
      }
      return [
        h('p', { class: 'hoja__texto', text: t('Queda con su icono en la pantalla de inicio y se abre a pantalla completa, como cualquier otra app.') }),
        h('ol', { class: 'pasos' }, pasos.map((paso) => h('li', { text: paso }))),
      ];
    },
  });
}

function hojaIdioma() {
  return abrirHoja({
    titulo: t('Idioma'),
    nombre: 'idioma',
    construir(hoja) {
      const actual = idioma();
      const opcion = (valor, nombre) => fila({
        titulo: nombre,
        chips: valor === actual ? [chip(t('En uso'), 'abierto')] : [],
        flecha: false,
        datos: { idioma: valor },
        alTocar: async () => {
          // Primero se cierra la hoja: así la recarga no deja en el historial una entrada de más.
          await hoja.cerrar();
          if (valor === actual) return;
          guardarIdioma(valor);
          window.location.reload();
        },
      });
      return listaDeFilas([opcion('es', 'Español'), opcion('en', 'English')], { clase: 'tj--plana' });
    },
  });
}

export function vistaMas() {
  const vista = crearVista({ nombre: 'mas', titulo: t('Más') });
  const tienda = h('div');
  const app = h('div');

  const persona = datos.personal ?? {};
  const nombre = String(persona.nombre || persona.usuario || '');
  const perfil = h('div', { class: 'tj perfil', dataset: { zona: 'perfil' } },
    h('span', { class: 'perfil__inicial', 'aria-hidden': 'true', text: (nombre.trim().charAt(0) || 'A').toUpperCase() }),
    h('div', null,
      h('p', { class: 'perfil__nombre', text: nombre }),
      h('p', { class: 'perfil__correo', text: [t('Administrador'), persona.email || persona.usuario].filter(Boolean).join(' · ') })));

  const pintar = unaVezPorCuadro(() => {
    const n = datos.pendientes.length;
    let subSolicitudes = t('Productos nuevos y bajas que pide el personal');
    if (n === 1) subSolicitudes = t('1 pendiente de revisar');
    else if (n > 1) subSolicitudes = t('{n} pendientes de revisar', { n });
    tienda.replaceChildren(listaDeFilas([
      fila({ icono: 'solicitud', tono: n ? 'aviso' : '', titulo: t('Solicitudes'), sub: subSolicitudes, libre: true, valor: n ? String(n) : null, valorClase: n ? 'globo' : '', alTocar: () => abrir('solicitudes'), datos: { ir: 'solicitudes' } }),
      fila({ icono: 'vivo', titulo: t('Movimientos en vivo'), sub: t('Cada acción de las cajas, al momento'), libre: true, alTocar: () => abrir('movimientos'), datos: { ir: 'movimientos' } }),
      fila({ icono: 'reporte', titulo: t('Reportes'), sub: t('Totales, personas y productos'), libre: true, alTocar: () => abrir('reportes'), datos: { ir: 'reportes' } }),
    ]));
    app.replaceChildren(listaDeFilas([
      fila({ icono: 'idioma', titulo: t('Idioma'), nota: idioma() === 'en' ? 'English' : 'Español', alTocar: hojaIdioma, datos: { ir: 'idioma' } }),
      yaInstalada() ? null : fila({ icono: 'instalar', titulo: t('Instalar en el teléfono'), sub: t('Con su icono, a pantalla completa'), libre: true, alTocar: hojaInstalar, datos: { ir: 'instalar' } }),
      fila({
        icono: 'salir', tono: 'alerta', titulo: t('Cerrar sesión'), flecha: false, datos: { ir: 'salir' },
        alTocar: async () => {
          // Lo guardado sin señal sale con la sesión abierta: al cerrarla se queda esperando en el teléfono.
          const sinEnviar = haySinEnviar();
          if (await confirmar({
            titulo: t('Cerrar sesión'),
            texto: sinEnviar
              ? t('Hay cambios guardados sin señal que todavía no se han enviado. Si cierras la sesión ahora, no se enviarán hasta que vuelvas a entrar en este teléfono. Es mejor esperar a tener conexión.')
              : t('¿Cerrar la sesión en este teléfono?'),
            aceptar: sinEnviar ? t('Cerrar de todos modos') : t('Cerrar sesión'),
            peligro: sinEnviar,
          })) abrir('salir');
        },
      }),
    ]));
  });

  vista.cuerpo.append(
    perfil,
    h('div', { class: 'separa' }),
    tienda,
    h('div', { class: 'separa' }),
    seccion(t('En la computadora'), { nombre: 'computadora', nota: t('Se abren en su versión completa') },
      listaDeFilas(enComputadora().map(([icono, titulo, href]) => fila({ icono, titulo, href, externo: true, datos: { enlace: href } })))),
    seccion(t('Esta app'), { nombre: 'app' }, app),
    h('p', { class: 'version', text: 'Águila POS' }),
  );
  alCambiar(['solicitudes'], pintar);
  pintar();
  return { elemento: vista.elemento, alRepetir: vista.arriba };
}
