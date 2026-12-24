/**
 * App de teléfono (/telefono/) · arranque.
 *
 * El back office en una sola página con aspecto de app, pensada para el
 * teléfono del administrador: Hoy, Ventas, Turnos, Productos y Más. Usa la
 * misma sesión, los mismos datos y las mismas reglas que el back office de
 * computadora (que sigue igual); aquí solo cambia cómo se ve y se toca.
 * La entrada es propia (sin salir a login.html): correo y NIP o contraseña.
 */
import './tel-idioma.js'; // primero: el inglés de esta app, antes de que cualquier pantalla llame a t()
import { h } from './dom.js';
import { t } from './idioma.js';
import {
  usuarioActual, fichaEfectiva, iniciarSesion, cerrarSesionSilenciosa, enviarRestablecimiento, mensajeError,
} from './auth.js';
import { tipoDeIdentificador, normalizarIdentificador } from './identidad.js';
import { botonIdioma } from './boton-idioma.js';
import { avisar } from './avisos.js';
import { icono, montarNavegacion, irAPestana, registrarPantalla, campo, entrada, mensaje, boton } from './tel-ui.js';
import { datos, iniciarDatos, alCambiar } from './tel-datos.js';
import { vistaHoy } from './tel-hoy.js';
import { vistaVentas } from './tel-ventas.js';
import { vistaTurnos } from './tel-turnos.js';
import { vistaProductos } from './tel-productos.js';
import { vistaMas } from './tel-mas.js';
import './tel-movimientos.js';
import './tel-reportes.js';
import './tel-solicitudes.js';

const app = document.getElementById('app');
const CLAVE_MOTIVO = 'aguila.telefono.motivo';

// ------------------------------------------------------------- alto visible (teclado en pantalla)

/**
 * La app ocupa justo lo que se ve: cuando sube el teclado, las hojas y los
 * botones quedan encima de él (en iPhone el teclado no encoge la página sola).
 */
function ajustarAlto() {
  const vista = window.visualViewport;
  const raiz = document.documentElement;
  if (!vista || Math.abs(vista.scale - 1) > 0.01) {
    raiz.style.removeProperty('--tel-alto');
    raiz.style.removeProperty('--tel-desfase');
    return;
  }
  raiz.style.setProperty('--tel-alto', `${vista.height}px`);
  raiz.style.setProperty('--tel-desfase', `${vista.offsetTop}px`);
}
ajustarAlto();
window.visualViewport?.addEventListener('resize', ajustarAlto);
window.visualViewport?.addEventListener('scroll', ajustarAlto);

// ------------------------------------------------------------- entrar

const MOTIVOS = {
  'sesion-cerrada': ['ok', t('Sesión cerrada.')],
  desactivado: ['error', t('Tu acceso está desactivado. Habla con el gerente.')],
  'sin-registro': ['error', t('Esta cuenta no está registrada. Pide a un administrador que te dé de alta en el back office (Empleados).')],
  'cuenta-renovada': ['error', t('Tu NIP fue restablecido. Entra con el NIP nuevo.')],
  'sin-conexion': ['error', t('No se pudo comprobar tu acceso. Revisa la conexión e inténtalo de nuevo.')],
  'solo-admin': ['error', t('Esta app es solo para administradores. Para vender, usa la caja; para ver un precio, la consulta de precios; para el catálogo, la app Catálogo.')],
};

function motivoGuardado() {
  try {
    const clave = window.sessionStorage.getItem(CLAVE_MOTIVO);
    window.sessionStorage.removeItem(CLAVE_MOTIVO);
    return MOTIVOS[clave] ?? null;
  } catch {
    return null;
  }
}

function quitarArranque() {
  document.getElementById('arranque')?.remove();
}

function mostrarEntrada(motivo = null) {
  const correo = entrada({
    type: 'text', inputmode: 'email', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', maxlength: 120, required: true, name: 'correo',
  });
  const secreto = entrada({ type: 'password', autocomplete: 'current-password', maxlength: 72, required: true, name: 'secreto' });
  const rotuloSecreto = h('span', { class: 'campo__rotulo', text: t('NIP o contraseña') });
  const aviso = mensaje();
  const btnEntrar = boton(t('Entrar'), { tipo: 'submit', clase: 'btn--bloque' });
  const btnOlvide = h('button', { type: 'button', class: 'enlace', text: t('Olvidé mi contraseña'), hidden: true });

  const ocupado = (si) => {
    btnEntrar.disabled = si;
    btnOlvide.disabled = si;
    btnEntrar.querySelector('span').textContent = si ? t('Entrando…') : t('Entrar');
  };
  const ajustarModo = () => {
    const tipo = tipoDeIdentificador(correo.value);
    const esCodigo = tipo === 'codigo' || (tipo === null && /^[0-9]+$/.test(normalizarIdentificador(correo.value)));
    secreto.inputMode = esCodigo ? 'numeric' : 'text';
    rotuloSecreto.textContent = esCodigo ? t('NIP') : t('NIP o contraseña');
    btnOlvide.hidden = tipo !== 'correo';
  };
  correo.addEventListener('input', ajustarModo);

  const formulario = h('form', { class: 'entrar__forma', novalidate: true },
    aviso,
    campo(t('Correo'), correo),
    h('label', { class: 'campo' }, rotuloSecreto, secreto),
    btnEntrar,
    h('div', { class: 'entrar__pie' }, btnOlvide, botonIdioma({ clase: 'enlace enlace--idioma' })));

  formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (!formulario.reportValidity()) return;
    aviso.mostrar('', '');
    ocupado(true);
    try {
      const { personal } = await iniciarSesion(correo.value, secreto.value);
      if (personal.rol !== 'admin') {
        await cerrarSesionSilenciosa();
        aviso.mostrar(...MOTIVOS['solo-admin']);
        ocupado(false);
        secreto.value = '';
        return;
      }
      pantalla.remove();
      mostrarApp(personal);
    } catch (error) {
      const codigo = error?.code ?? '';
      const credencialesMal = ['auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/user-not-found', 'auth/wrong-password'].includes(codigo);
      aviso.mostrar('error', credencialesMal
        ? (tipoDeIdentificador(correo.value) === 'codigo' ? t('Código o NIP incorrectos.') : t('Correo, NIP o contraseña incorrectos.'))
        : mensajeError(error));
      ocupado(false);
      if (codigo === 'catalogo/identificador') correo.select();
      else secreto.select();
    }
  });

  btnOlvide.addEventListener('click', async () => {
    if (tipoDeIdentificador(correo.value) !== 'correo') {
      aviso.mostrar('error', t('Escribe tu correo y vuelve a pulsar «Olvidé mi contraseña». Si entras con NIP, un administrador lo cambia en Empleados.'));
      correo.focus();
      return;
    }
    ocupado(true);
    try {
      await enviarRestablecimiento(correo.value);
      aviso.mostrar('ok', t('Si {correo} entra con contraseña, recibirá un correo para crear una nueva. Si entras con NIP, un administrador lo cambia en Empleados.', { correo: normalizarIdentificador(correo.value) }));
    } catch (error) {
      aviso.mostrar('error', mensajeError(error));
    } finally {
      ocupado(false);
    }
  });

  const pantalla = h('main', { class: 'entrar', dataset: { pantalla: 'entrar' } },
    h('div', { class: 'entrar__marca' },
      h('span', { class: 'logo', 'aria-hidden': 'true' }),
      h('h1', { text: 'Águila POS', 'data-sin-traducir': true }),
      h('p', { text: t('La administración de la tienda, en tu teléfono') })),
    formulario);
  if (motivo) aviso.mostrar(...motivo);
  quitarArranque();
  app.append(pantalla);
}

// ------------------------------------------------------------- la app

const PESTANAS = [
  { id: 'hoy', nombre: t('Hoy'), icono: 'hoy', crear: vistaHoy },
  { id: 'ventas', nombre: t('Ventas'), icono: 'ventas', crear: vistaVentas },
  { id: 'turnos', nombre: t('Turnos'), icono: 'turnos', crear: vistaTurnos },
  { id: 'productos', nombre: t('Productos'), icono: 'productos', crear: vistaProductos },
  { id: 'mas', nombre: t('Más'), icono: 'mas', crear: vistaMas },
];

function mostrarApp(personal) {
  iniciarDatos(personal);

  const vistas = h('div', { class: 'vistas' });
  const globoMas = h('span', { class: 'pestana__globo', hidden: true });
  const botones = new Map(PESTANAS.map((p) => [p.id, h('button', { type: 'button', class: 'pestana', dataset: { pestana: p.id }, onclick: () => irAPestana(p.id) },
    h('span', { class: 'pestana__icono' }, icono(p.icono), p.id === 'mas' ? globoMas : null),
    h('span', { text: p.nombre }))]));
  const barraDePestanas = h('nav', { class: 'pestanas', 'aria-label': t('Secciones') }, [...botones.values()]);
  const cascara = h('div', { class: 'cascara' }, vistas, barraDePestanas);
  const creadas = new Map(); // id → vista

  function mostrar(id) {
    if (!creadas.has(id)) {
      const vista = PESTANAS.find((p) => p.id === id).crear();
      creadas.set(id, vista);
      vistas.append(vista.elemento);
    }
    for (const [otra, vista] of creadas) {
      const activa = otra === id;
      vista.elemento.setAttribute('aria-hidden', String(!activa));
      vista.elemento.inert = !activa;
    }
    for (const [otra, btn] of botones) {
      if (otra === id) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
    creadas.get(id).alMostrar?.();
  }

  quitarArranque();
  app.append(cascara);
  const inicial = montarNavegacion(app, cascara, {
    pestanas: PESTANAS.map((p) => p.id),
    alCambiarPestana: mostrar,
    alRepetirPestana: (id) => creadas.get(id)?.alRepetir?.(),
  });
  mostrar(inicial);

  // Solicitudes pendientes: globo en «Más».
  alCambiar('solicitudes', () => {
    const n = datos.pendientes.length;
    globoMas.hidden = n === 0;
    globoMas.textContent = n > 99 ? '99+' : String(n);
    botones.get('mas').setAttribute('aria-label', n > 0 ? t('Más ({n} solicitudes pendientes)', { n }) : t('Más'));
  });

  // Un fallo de lectura se dice con un aviso que se queda (lo que se ve puede haber dejado de
  // actualizarse) y se quita solo cuando todo vuelve a leerse. Sin sesión (se cerró en otra
  // pestaña), de vuelta a entrar.
  let avisoDeFallo = null;
  alCambiar('error', async () => {
    const fallos = Object.values(datos.errores).filter(Boolean);
    if (fallos.some((error) => error?.code === 'permission-denied') && !(await usuarioActual())) {
      window.location.reload();
      return;
    }
    if (fallos.length === 0) {
      avisoDeFallo?.remove();
      avisoDeFallo = null;
    } else if (!avisoDeFallo?.isConnected) {
      avisoDeFallo = avisar(t('Algunos datos dejaron de actualizarse: {detalle} Ve a «Hoy» y toca el aviso para reintentar.', { detalle: mensajeError(fallos[0]) }), 'error', 0);
    }
  });
}

/** Cierra la sesión y vuelve a la entrada (recargando: no queda nada de la sesión anterior en memoria). */
async function salir() {
  try {
    window.sessionStorage.setItem(CLAVE_MOTIVO, 'sesion-cerrada');
  } catch {
    // sin almacenamiento: entra sin el aviso
  }
  await cerrarSesionSilenciosa();
  window.location.reload();
}
registrarPantalla('salir', salir);

async function arrancar() {
  const usuario = await usuarioActual();
  if (!usuario) {
    mostrarEntrada(motivoGuardado());
    return;
  }
  let personal;
  try {
    // `pronto`: con mala señal vale la ficha guardada en el teléfono, sin esperar al servidor.
    personal = await fichaEfectiva(usuario, { pronto: true });
  } catch (error) {
    const codigo = String(error?.code ?? '');
    if (codigo.startsWith('catalogo/')) {
      await cerrarSesionSilenciosa();
      mostrarEntrada(MOTIVOS[codigo.slice('catalogo/'.length)] ?? ['error', mensajeError(error)]);
    } else {
      mostrarEntrada(MOTIVOS['sin-conexion']);
    }
    return;
  }
  if (personal.rol !== 'admin') {
    await cerrarSesionSilenciosa();
    mostrarEntrada(MOTIVOS['solo-admin']);
    return;
  }
  mostrarApp(personal);
}

arrancar().catch((error) => {
  console.error(error);
  mostrarEntrada(['error', mensajeError(error)]);
});
