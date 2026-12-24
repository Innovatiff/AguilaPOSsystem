/**
 * Reglas del POS: cajas, turnos, ventas, movimientos de efectivo,
 * autorizaciones y configuración. Se ejecutan con npm test (emulador).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, query, where, writeBatch, Timestamp, serverTimestamp, setLogLevel,
} from 'firebase/firestore';
import { armarFichaPersonal, correoDeAcceso, usuarioDe } from '../../js/identidad.js';
import { lineaDeProducto, calcularTicket, registrarPago, armarVenta } from '../../js/ticket.js';

const ADMIN = 'admin@aguila.test';
const MARIA = correoDeAcceso('100123');
const LUIS = correoDeAcceso('100124');
const JEFA = correoDeAcceso('100150'); // admin por código
const AHORA = Timestamp.fromMillis(1_700_000_000_000);

let entorno;
setLogLevel('silent');
const contexto = (email) => entorno.authenticatedContext(email.replace(/[^a-z0-9]/g, '-'), { email, email_verified: true }).firestore();
const ficha = (usuario, nombre, rol) => ({ ...armarFichaPersonal({ usuario, nombre, rol, tienda: 'talbot' }, ADMIN), creadoEn: AHORA, actualizadoEn: AHORA });
const caja = (extra = {}) => ({
  nombre: 'Caja 1', numero: 1, tienda: 'talbot', activo: true,
  turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null,
  actualizadoEn: AHORA, actualizadoPor: ADMIN, ...extra,
});
const configPos = (por = ADMIN, extra = {}) => ({
  impuestoNombre: 'HST', tasaImpuestoBP: 1300, fondoSugeridoCentavos: 15000, limiteVentaLibreCentavos: 20000,
  conteoCiego: true, papelRecibo: 80, reciboPie: '¡Gracias por su compra!',
  departamentos: [{ id: 'abarrotes', nombre: 'Abarrotes', claseFiscal: 'tasaCero', color: '#2e7d32' }],
  actualizadoEn: Timestamp.now(), actualizadoPor: usuarioDe(por), ...extra,
});

async function sembrar(datos) {
  await entorno.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [ruta, valor] of Object.entries(datos)) await setDoc(doc(db, ruta), valor);
  });
}
async function leerSinReglas(ruta) {
  let datos;
  await entorno.withSecurityRulesDisabled(async (ctx) => { datos = (await getDoc(doc(ctx.firestore(), ruta))).data(); });
  return datos;
}

/** Lote de apertura: turno nuevo + caja ocupada. */
function loteAbrir(email, { turnoId = 't1', cajaId = 'c1', numeroCaja = 1, tienda = 'talbot', fondo = 15000, extraTurno = {}, conCaja = true } = {}) {
  const db = contexto(email);
  const usuario = usuarioDe(email);
  const lote = writeBatch(db);
  lote.set(doc(db, 'turnos', turnoId), {
    caja: cajaId, cajaNombre: 'Caja 1', numeroCaja, tienda, tiendaNombre: 'Águila Talbot', cajero: usuario, cajeroNombre: usuario,
    estado: 'abierto', abiertoEn: serverTimestamp(), fondoInicialCentavos: fondo,
    cerradoEn: null, cerradoPor: null, cierreRegistradoEn: null, cierreForzado: false,
    efectivoContadoCentavos: null, conteo: null, diferenciaCentavos: null, resumen: null, notaCierre: null,
    ...extraTurno,
  });
  if (conCaja) lote.update(doc(db, 'cajas', cajaId), { turnoActual: turnoId, turnoCajero: usuario, turnoCajeroNombre: usuario, turnoDesde: serverTimestamp() });
  return lote;
}

/** Lote de cierre: turno cerrado + caja libre. */
function loteCerrar(email, { turnoId = 't1', cajaId = 'c1', cajero = usuarioDe(email), extra = {}, liberar = true } = {}) {
  const db = contexto(email);
  const usuario = usuarioDe(email);
  const lote = writeBatch(db);
  lote.update(doc(db, 'turnos', turnoId), {
    estado: 'cerrado', cerradoEn: Timestamp.now(), cerradoPor: usuario, cierreRegistradoEn: serverTimestamp(),
    cierreForzado: usuario !== cajero, efectivoContadoCentavos: 15000, conteo: { 10000: 1, 5000: 1 }, diferenciaCentavos: 0,
    resumen: { ventas: 0, totalCentavos: 0 }, notaCierre: null, ...extra,
  });
  if (liberar) lote.update(doc(db, 'cajas', cajaId), { turnoActual: null, turnoCajero: null, turnoCajeroNombre: null, turnoDesde: null });
  return lote;
}

const TAJIN = { id: 'p1', upc: '633148100013', nombre: 'Clasico', marca: 'Tajin', presentacion: '142g', precioCentavos: 499, unidadVenta: 'pieza', claseFiscal: 'gravado' };

/** Venta cobrada en efectivo, lista para guardar. */
function venta(email, { turno = 't1', cantidad = 2, descuentoTicket = null, tipo, extra = {} } = {}) {
  const calculo = calcularTicket([lineaDeProducto(TAJIN, { cantidad })], { descuentoTicket });
  const { pago } = registrarPago(calculo.totalCentavos, [], { metodo: 'efectivo', montoCentavos: cantidad > 0 ? 2000 : 0 });
  const usuario = usuarioDe(email);
  return {
    ...armarVenta(calculo, [pago], {
      folio: '261102-01-0001', numero: 1, dia: '2026-11-02', tipo, turno, caja: 'c1', cajaNombre: 'Caja 1', numeroCaja: 1,
      tienda: 'talbot', tiendaNombre: 'Águila Talbot', cajero: usuario, cajeroNombre: usuario, fecha: Timestamp.now(),
    }),
    registradoEn: serverTimestamp(),
    ...extra,
  };
}

function movimiento(email, extra = {}) {
  const usuario = usuarioDe(email);
  return {
    turno: 't1', caja: 'c1', tienda: 'talbot', cajero: usuario, cajeroNombre: usuario, tipo: 'retiro', importeCentavos: 10000,
    motivo: 'A la caja fuerte', fecha: Timestamp.now(), registradoEn: serverTimestamp(), ...extra,
  };
}

function autorizacion(emailAdmin, extra = {}) {
  return { tipo: 'modificacion', turno: 't1', caja: 'c1', cajero: '100123', admin: usuarioDe(emailAdmin), fecha: serverTimestamp(), detalle: 'Descuento 10 %', ...extra };
}
/** Verificación cruzada: la que da otra persona del personal (no un admin) para el turno de María. */
function cruzada(email, extra = {}) {
  return autorizacion(email, { tipo: 'descuento-cruzado', ...extra });
}

describe('reglas del POS', () => {
  before(async () => {
    entorno = await initializeTestEnvironment({ projectId: 'demo-aguilapos', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
  });
  after(async () => entorno.cleanup());
  beforeEach(async () => {
    await entorno.clearFirestore();
    await sembrar({
      [`staff/${ADMIN}`]: ficha(ADMIN, 'Admin', 'admin'),
      'staff/100123': ficha('100123', 'María', 'empleado'),
      'staff/100124': ficha('100124', 'Luis', 'empleado'),
      'staff/100150': ficha('100150', 'Jefa', 'admin'),
      'stores/talbot': { nombre: 'Águila Talbot', direccion: '24 Talbot St W', activo: true },
      'cajas/c1': caja(),
      'cajas/c2': caja({ nombre: 'Caja 2', numero: 2, activo: false }),
    });
  });

  describe('configuración y tiendas', () => {
    it('el personal lee la configuración; solo un admin la escribe, válida', async () => {
      await sembrar({ 'config/pos': configPos() });
      await assertSucceeds(getDoc(doc(contexto(MARIA), 'config/pos')));
      await assertFails(setDoc(doc(contexto(MARIA), 'config/pos'), configPos(MARIA)));
      await assertSucceeds(setDoc(doc(contexto(ADMIN), 'config/pos'), configPos()));
      await assertFails(setDoc(doc(contexto(ADMIN), 'config/pos'), configPos(ADMIN, { tasaImpuestoBP: 5000 })));
      await assertFails(setDoc(doc(contexto(ADMIN), 'config/pos'), configPos(ADMIN, { papelRecibo: 100 })));
      await assertFails(setDoc(doc(contexto(ADMIN), 'config/otra'), configPos()));
      await assertFails(deleteDoc(doc(contexto(ADMIN), 'config/pos')));
    });
    it('las tiendas aceptan los datos del recibo, opcionales y con límite', async () => {
      const db = contexto(ADMIN);
      await assertSucceeds(setDoc(doc(db, 'stores/erie'), { nombre: 'Águila Erie', direccion: '42 Erie St S', activo: true, telefono: '519-555-0100', correo: 'erie@aguila.test', numeroImpuesto: '123456789RT0001' }));
      await assertSucceeds(setDoc(doc(db, 'stores/sur'), { nombre: 'Águila Sur', direccion: '', activo: true }));
      await assertFails(setDoc(doc(db, 'stores/erie'), { nombre: 'Águila Erie', direccion: '', activo: true, telefono: 'x'.repeat(31) }));
      await assertFails(setDoc(doc(db, 'stores/erie'), { nombre: 'Águila Erie', direccion: '', activo: true, fax: '1' }));
    });
  });

  describe('cajas', () => {
    it('solo el admin da de alta y edita cajas; nunca con un turno ya puesto', async () => {
      await assertFails(setDoc(doc(contexto(MARIA), 'cajas/c3'), caja({ actualizadoPor: '100123' })));
      await assertSucceeds(setDoc(doc(contexto(ADMIN), 'cajas/c3'), caja({ numero: 3 })));
      await assertFails(setDoc(doc(contexto(ADMIN), 'cajas/c4'), caja({ numero: 4, turnoActual: 't9', turnoCajero: '100123', turnoCajeroNombre: 'María', turnoDesde: AHORA })));
      await assertFails(setDoc(doc(contexto(ADMIN), 'cajas/c5'), caja({ numero: 100 })));
      await assertSucceeds(updateDoc(doc(contexto(ADMIN), 'cajas/c1'), { nombre: 'Caja rápida', actualizadoEn: Timestamp.now(), actualizadoPor: ADMIN }));
      await assertFails(updateDoc(doc(contexto(MARIA), 'cajas/c1'), { nombre: 'Mía', actualizadoEn: Timestamp.now(), actualizadoPor: '100123' }));
      await assertFails(updateDoc(doc(contexto(ADMIN), 'cajas/c1'), { turnoActual: 't9', turnoCajero: ADMIN, turnoCajeroNombre: 'A', turnoDesde: Timestamp.now() }));
      await assertSucceeds(getDoc(doc(contexto(MARIA), 'cajas/c1')));
      await assertFails(deleteDoc(doc(contexto(ADMIN), 'cajas/c2')));
    });
  });

  describe('abrir turno', () => {
    it('una cajera abre su turno y ocupa la caja en el mismo lote, con la hora del servidor', async () => {
      await assertSucceeds(loteAbrir(MARIA).commit());
      const turno = await leerSinReglas('turnos/t1');
      const c1 = await leerSinReglas('cajas/c1');
      assert.equal(c1.turnoActual, 't1');
      assert.equal(c1.turnoCajero, '100123');
      assert.equal(turno.abiertoEn.toMillis(), c1.turnoDesde.toMillis());
    });
    it('sin ocupar la caja, en caja inactiva, a nombre de otra o con datos de otra caja, no', async () => {
      await assertFails(loteAbrir(MARIA, { conCaja: false }).commit());
      await assertFails(loteAbrir(MARIA, { cajaId: 'c2', numeroCaja: 2 }).commit());
      await assertFails(loteAbrir(MARIA, { extraTurno: { cajero: '100124' } }).commit());
      await assertFails(loteAbrir(MARIA, { numeroCaja: 7 }).commit());
      await assertFails(loteAbrir(MARIA, { tienda: 'erie' }).commit());
      await assertFails(loteAbrir(MARIA, { extraTurno: { resumen: { totalCentavos: 0 } } }).commit());
      await assertFails(loteAbrir(MARIA, { extraTurno: { abiertoEn: AHORA } }).commit());
    });
    it('una caja ocupada no admite otro turno', async () => {
      await assertSucceeds(loteAbrir(MARIA).commit());
      await assertFails(loteAbrir(LUIS, { turnoId: 't2' }).commit());
    });
    it('cada quien lee sus turnos; el admin, todos', async () => {
      await assertSucceeds(loteAbrir(MARIA).commit());
      await assertSucceeds(getDoc(doc(contexto(MARIA), 'turnos/t1')));
      await assertFails(getDoc(doc(contexto(LUIS), 'turnos/t1')));
      await assertSucceeds(getDoc(doc(contexto(ADMIN), 'turnos/t1')));
      await assertSucceeds(getDocs(query(collection(contexto(MARIA), 'turnos'), where('cajero', '==', '100123'), where('estado', '==', 'abierto'))));
      await assertFails(getDocs(query(collection(contexto(MARIA), 'turnos'), where('estado', '==', 'abierto'))));
    });
  });

  describe('ventas', () => {
    beforeEach(async () => {
      await assertSucceeds(loteAbrir(MARIA).commit());
    });

    it('la cajera registra una venta de su turno con la hora del servidor; nadie la cambia ni la borra', async () => {
      const db = contexto(MARIA);
      await assertSucceeds(setDoc(doc(db, 'ventas/v1'), venta(MARIA)));
      await assertSucceeds(getDoc(doc(db, 'ventas/v1')));
      await assertFails(getDoc(doc(contexto(LUIS), 'ventas/v1')));
      await assertSucceeds(getDoc(doc(contexto(ADMIN), 'ventas/v1')));
      await assertSucceeds(getDocs(query(collection(db, 'ventas'), where('cajero', '==', '100123'), where('turno', '==', 't1'))));
      await assertFails(updateDoc(doc(db, 'ventas/v1'), { totalCentavos: 0 }));
      await assertFails(updateDoc(doc(contexto(ADMIN), 'ventas/v1'), { totalCentavos: 0 }));
      await assertFails(deleteDoc(doc(contexto(ADMIN), 'ventas/v1')));
    });
    it('no se registra en el turno de otra persona ni a su nombre', async () => {
      await assertFails(setDoc(doc(contexto(LUIS), 'ventas/v1'), venta(LUIS)));
      await assertFails(setDoc(doc(contexto(LUIS), 'ventas/v1'), venta(MARIA)));
      await assertFails(setDoc(doc(contexto(MARIA), 'ventas/v1'), venta(MARIA, { extra: { caja: 'c2' } })));
    });
    it('los totales deben cuadrar entre sí y con los pagos', async () => {
      const db = contexto(MARIA);
      const v = venta(MARIA);
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, totalCentavos: v.totalCentavos - 100 }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, porMetodo: { ...v.porMetodo, efectivo: 0 } }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, redondeoCentavos: 5, porMetodo: { ...v.porMetodo, efectivo: v.porMetodo.efectivo + 4 } }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, baseGravadaCentavos: 0 }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, registradoEn: Timestamp.now() }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, fecha: Timestamp.fromMillis(Date.now() + 3600_000) }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, lineas: [] }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...v, propina: 100 }));
    });
    it('un descuento o una devolución necesitan una autorización para ese turno: aquí, la de un admin', async () => {
      const db = contexto(MARIA);
      const conDescuento = venta(MARIA, { descuentoTicket: { tipo: 'porcentaje', puntosBase: 1000 } });
      await assertFails(setDoc(doc(db, 'ventas/v1'), conDescuento));
      // la cajera no puede autorizarse a sí misma
      await assertFails(setDoc(doc(db, 'autorizaciones/a0'), autorizacion(MARIA)));
      await assertSucceeds(setDoc(doc(contexto(JEFA), 'autorizaciones/a1'), autorizacion(JEFA)));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...conDescuento, autorizacion: 'a1', autorizadoPor: ADMIN }));
      await assertSucceeds(setDoc(doc(db, 'ventas/v1'), { ...conDescuento, autorizacion: 'a1', autorizadoPor: '100150' }));

      const devolucion = venta(MARIA, { cantidad: -1, tipo: 'devolucion' });
      await assertFails(setDoc(doc(db, 'ventas/v2'), { ...devolucion, autorizacion: 'a1', autorizadoPor: '100150' }));
      await assertSucceeds(setDoc(doc(contexto(ADMIN), 'autorizaciones/a2'), autorizacion(ADMIN, { tipo: 'devolucion', detalle: 'Producto dañado' })));
      await assertSucceeds(setDoc(doc(db, 'ventas/v2'), { ...devolucion, autorizacion: 'a2', autorizadoPor: ADMIN }));
      // una autorización es para la cajera y el turno indicados
      await assertSucceeds(setDoc(doc(contexto(ADMIN), 'autorizaciones/a3'), autorizacion(ADMIN, { tipo: 'devolucion' })));
      const luis = venta(LUIS, { cantidad: -1, tipo: 'devolucion' });
      await assertFails(setDoc(doc(contexto(LUIS), 'ventas/v3'), { ...luis, autorizacion: 'a3', autorizadoPor: ADMIN }));
    });
    it('una devolución lleva total negativo y sin descuentos', async () => {
      await assertSucceeds(setDoc(doc(contexto(ADMIN), 'autorizaciones/a1'), autorizacion(ADMIN, { tipo: 'devolucion' })));
      const v = venta(MARIA, { cantidad: 2, tipo: 'devolucion', extra: { autorizacion: 'a1', autorizadoPor: ADMIN } });
      await assertFails(setDoc(doc(contexto(MARIA), 'ventas/v1'), v));
    });
    it('la autorización de un admin: a su nombre, para un turno abierto de esa cajera', async () => {
      await assertFails(setDoc(doc(contexto(ADMIN), 'autorizaciones/a1'), autorizacion(ADMIN, { admin: '100150' })));
      await assertFails(setDoc(doc(contexto(ADMIN), 'autorizaciones/a1'), autorizacion(ADMIN, { cajero: '100124' })));
      await assertFails(setDoc(doc(contexto(ADMIN), 'autorizaciones/a1'), autorizacion(ADMIN, { fecha: Timestamp.now() })));
      await assertFails(setDoc(doc(contexto(ADMIN), 'autorizaciones/a1'), autorizacion(ADMIN, { tipo: 'regalo' })));
      await assertSucceeds(setDoc(doc(contexto(ADMIN), 'autorizaciones/a1'), autorizacion(ADMIN)));
      await assertSucceeds(getDoc(doc(contexto(MARIA), 'autorizaciones/a1')));
      await assertFails(getDoc(doc(contexto(LUIS), 'autorizaciones/a1')));
      await assertFails(updateDoc(doc(contexto(ADMIN), 'autorizaciones/a1'), { detalle: 'otro' }));
    });
  });

  describe('verificación cruzada: otra cajera autoriza un descuento o una devolución', () => {
    const conDescuento = () => venta(MARIA, { descuentoTicket: { tipo: 'porcentaje', puntosBase: 1000 } });
    const devolucion = () => venta(MARIA, { cantidad: -1, tipo: 'devolucion' });

    beforeEach(async () => {
      await assertSucceeds(loteAbrir(MARIA).commit());
    });

    it('nadie autoriza lo suyo; otra persona del personal sí, y la venta la acepta', async () => {
      const db = contexto(MARIA);
      // la cajera del turno, con su propia sesión: ni descuento ni devolución
      await assertFails(setDoc(doc(db, 'autorizaciones/x0'), cruzada(MARIA)));
      await assertFails(setDoc(doc(db, 'autorizaciones/x0'), cruzada(MARIA, { tipo: 'devolucion-cruzada' })));
      // ni a nombre de otra persona
      await assertFails(setDoc(doc(db, 'autorizaciones/x0'), cruzada(LUIS)));
      // Luis autoriza el descuento de María
      await assertSucceeds(setDoc(doc(contexto(LUIS), 'autorizaciones/x1'), cruzada(LUIS)));
      await assertFails(setDoc(doc(db, 'ventas/v1'), conDescuento()));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...conDescuento(), autorizacion: 'x1', autorizadoPor: '100150' }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...conDescuento(), autorizacion: 'x1', autorizadoPor: '100123' }));
      await assertSucceeds(setDoc(doc(db, 'ventas/v1'), { ...conDescuento(), autorizacion: 'x1', autorizadoPor: '100124' }));
      // la de un descuento no vale para una devolución…
      await assertFails(setDoc(doc(db, 'ventas/v2'), { ...devolucion(), autorizacion: 'x1', autorizadoPor: '100124' }));
      // …la de una devolución sí, y no vale para un descuento
      await assertSucceeds(setDoc(doc(contexto(LUIS), 'autorizaciones/x2'), cruzada(LUIS, { tipo: 'devolucion-cruzada', detalle: 'Devolución sin recibo' })));
      await assertSucceeds(setDoc(doc(db, 'ventas/v2'), { ...devolucion(), autorizacion: 'x2', autorizadoPor: '100124' }));
      await assertFails(setDoc(doc(db, 'ventas/v3'), { ...conDescuento(), autorizacion: 'x2', autorizadoPor: '100124' }));
    });

    it('un cambio de precio sigue pidiendo a un administrador, en una venta y en una devolución', async () => {
      const db = contexto(MARIA);
      await assertSucceeds(setDoc(doc(contexto(LUIS), 'autorizaciones/x1'), cruzada(LUIS)));
      await assertSucceeds(setDoc(doc(contexto(LUIS), 'autorizaciones/x2'), cruzada(LUIS, { tipo: 'devolucion-cruzada' })));
      const conPrecio = venta(MARIA, { extra: { cambiosPrecio: 1 } });
      const conDescuentoYPrecio = { ...conDescuento(), cambiosPrecio: 1 };
      const devolucionConPrecio = { ...devolucion(), cambiosPrecio: 1 };
      await assertFails(setDoc(doc(db, 'ventas/v1'), conPrecio));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...conPrecio, autorizacion: 'x1', autorizadoPor: '100124' }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...conDescuentoYPrecio, autorizacion: 'x1', autorizadoPor: '100124' }));
      await assertFails(setDoc(doc(db, 'ventas/v1'), { ...devolucionConPrecio, autorizacion: 'x2', autorizadoPor: '100124' }));
      // con la de un administrador, sí
      await assertSucceeds(setDoc(doc(contexto(JEFA), 'autorizaciones/a1'), autorizacion(JEFA)));
      await assertSucceeds(setDoc(doc(contexto(JEFA), 'autorizaciones/a2'), autorizacion(JEFA, { tipo: 'devolucion' })));
      await assertSucceeds(setDoc(doc(db, 'ventas/v1'), { ...conPrecio, autorizacion: 'a1', autorizadoPor: '100150' }));
      await assertSucceeds(setDoc(doc(db, 'ventas/v2'), { ...conDescuentoYPrecio, autorizacion: 'a1', autorizadoPor: '100150' }));
      await assertSucceeds(setDoc(doc(db, 'ventas/v3'), { ...devolucionConPrecio, autorizacion: 'a2', autorizadoPor: '100150' }));
    });

    it('lo de un administrador no lo escribe otra cajera, ni un administrador escribe la cruzada', async () => {
      await assertFails(setDoc(doc(contexto(LUIS), 'autorizaciones/x1'), autorizacion(LUIS)));
      await assertFails(setDoc(doc(contexto(LUIS), 'autorizaciones/x1'), autorizacion(LUIS, { tipo: 'devolucion' })));
      await assertFails(setDoc(doc(contexto(LUIS), 'autorizaciones/x1'), cruzada(LUIS, { tipo: 'regalo' })));
      await assertFails(setDoc(doc(contexto(JEFA), 'autorizaciones/x1'), cruzada(JEFA)));
      await assertFails(setDoc(doc(contexto(ADMIN), 'autorizaciones/x1'), cruzada(ADMIN, { tipo: 'devolucion-cruzada' })));
    });

    it('solo personal activo, a su nombre, con la hora del servidor, para un turno abierto de esa cajera', async () => {
      const luis = contexto(LUIS);
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS, { admin: '100150' })));
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS, { cajero: '100150' })));
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS, { caja: 'c2' })));
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS, { turno: 't9' })));
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS, { fecha: Timestamp.now() })));
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS, { detalle: 'x'.repeat(201) })));
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), { ...cruzada(LUIS), nota: 'de más' }));
      await assertFails(setDoc(doc(entorno.unauthenticatedContext().firestore(), 'autorizaciones/x1'), cruzada(LUIS)));
      // dado de baja: no autoriza
      await sembrar({ 'staff/100124': { ...ficha('100124', 'Luis', 'empleado'), activo: false } });
      await assertFails(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS)));
      await sembrar({ 'staff/100124': ficha('100124', 'Luis', 'empleado') });
      await assertSucceeds(setDoc(doc(luis, 'autorizaciones/x1'), cruzada(LUIS)));
      // la leen la cajera del turno y un admin; no se cambia ni se borra
      await assertSucceeds(getDoc(doc(contexto(MARIA), 'autorizaciones/x1')));
      await assertSucceeds(getDoc(doc(contexto(ADMIN), 'autorizaciones/x1')));
      await assertFails(getDoc(doc(luis, 'autorizaciones/x1')));
      await assertFails(updateDoc(doc(luis, 'autorizaciones/x1'), { detalle: 'otro' }));
      await assertFails(deleteDoc(doc(luis, 'autorizaciones/x1')));
      // con el turno cerrado ya no se autoriza
      await assertSucceeds(loteCerrar(MARIA).commit());
      await assertFails(setDoc(doc(luis, 'autorizaciones/x2'), cruzada(LUIS)));
    });

    it('la cuenta de antes de restablecer el NIP ya no autoriza; la nueva sí', async () => {
      // A Luis le restablecen el NIP: su ficha pasa a la cuenta 2. Quien conserve una sesión de la cuenta vieja no autoriza.
      await sembrar({ 'staff/100124': { ...ficha('100124', 'Luis', 'empleado'), correoAuth: correoDeAcceso('100124', 2), cuentaVersion: 2 } });
      await assertFails(setDoc(doc(contexto(LUIS), 'autorizaciones/x1'), cruzada(LUIS)));
      await assertFails(setDoc(doc(contexto(LUIS), 'autorizaciones/x1'), cruzada(LUIS, { tipo: 'devolucion-cruzada' })));
      const luisNuevo = correoDeAcceso('100124', 2);
      await assertSucceeds(setDoc(doc(contexto(luisNuevo), 'autorizaciones/x1'), cruzada(luisNuevo)));
      await assertSucceeds(setDoc(doc(contexto(MARIA), 'ventas/v1'), { ...conDescuento(), autorizacion: 'x1', autorizadoPor: '100124' }));
      // y lo mismo con una administradora: su cuenta vieja tampoco
      await sembrar({ 'staff/100150': { ...ficha('100150', 'Jefa', 'admin'), correoAuth: correoDeAcceso('100150', 2), cuentaVersion: 2 } });
      await assertFails(setDoc(doc(contexto(JEFA), 'autorizaciones/a1'), autorizacion(JEFA)));
      await assertSucceeds(setDoc(doc(contexto(correoDeAcceso('100150', 2)), 'autorizaciones/a1'), autorizacion(JEFA)));
    });

    it('una cuenta sin ficha de personal no autoriza nada', async () => {
      // un código que nadie tiene dado de alta, y un correo cualquiera con sesión
      const sinFicha = correoDeAcceso('100199');
      await assertFails(setDoc(doc(contexto(sinFicha), 'autorizaciones/x1'), cruzada(sinFicha)));
      await assertFails(setDoc(doc(contexto(sinFicha), 'autorizaciones/x1'), cruzada(sinFicha, { tipo: 'devolucion-cruzada' })));
      await assertFails(setDoc(doc(contexto(sinFicha), 'autorizaciones/x1'), autorizacion(sinFicha)));
      const extrano = 'nadie@ejemplo.test';
      await assertFails(setDoc(doc(contexto(extrano), 'autorizaciones/x1'), cruzada(extrano)));
      await assertFails(setDoc(doc(contexto(extrano), 'autorizaciones/x1'), autorizacion(extrano, { tipo: 'devolucion' })));
      // ni a nombre de alguien que sí tiene ficha
      await assertFails(setDoc(doc(contexto(sinFicha), 'autorizaciones/x1'), cruzada(LUIS)));
    });

    it('entre dos cajas: cada una autoriza a la otra y ninguna a sí misma', async () => {
      await sembrar({ 'cajas/c2': caja({ nombre: 'Caja 2', numero: 2 }) });
      await assertSucceeds(loteAbrir(LUIS, { turnoId: 't2', cajaId: 'c2', numeroCaja: 2 }).commit());
      const deLuis = { turno: 't2', caja: 'c2', cajero: '100124' };
      // María (caja 1) autoriza la devolución de Luis (caja 2); Luis no puede autorizársela
      await assertFails(setDoc(doc(contexto(LUIS), 'autorizaciones/x0'), cruzada(LUIS, { tipo: 'devolucion-cruzada', ...deLuis })));
      await assertSucceeds(setDoc(doc(contexto(MARIA), 'autorizaciones/x1'), cruzada(MARIA, { tipo: 'devolucion-cruzada', ...deLuis })));
      // y Luis autoriza el descuento de María
      await assertSucceeds(setDoc(doc(contexto(LUIS), 'autorizaciones/x2'), cruzada(LUIS)));
      await assertSucceeds(setDoc(doc(contexto(MARIA), 'ventas/v1'), { ...conDescuento(), autorizacion: 'x2', autorizadoPor: '100124' }));
      // lo que María autorizó para Luis no le sirve a ella en su turno
      await assertFails(setDoc(doc(contexto(MARIA), 'ventas/v2'), { ...devolucion(), autorizacion: 'x1', autorizadoPor: '100123' }));
      // ni mezclando el turno de la autorización con el de la venta
      await assertSucceeds(setDoc(doc(contexto(MARIA), 'autorizaciones/x3'), cruzada(MARIA, deLuis)));
      await assertFails(setDoc(doc(contexto(MARIA), 'ventas/v2'), { ...conDescuento(), autorizacion: 'x3', autorizadoPor: '100123' }));
    });

    it('quien vende siendo administrador sigue sin necesitar autorización', async () => {
      await assertSucceeds(loteCerrar(MARIA).commit());
      await assertSucceeds(loteAbrir(JEFA, { turnoId: 't2' }).commit());
      await assertSucceeds(setDoc(doc(contexto(JEFA), 'ventas/v1'), venta(JEFA, { turno: 't2', descuentoTicket: { tipo: 'porcentaje', puntosBase: 1000 } })));
      await assertSucceeds(setDoc(doc(contexto(JEFA), 'ventas/v2'), venta(JEFA, { turno: 't2', cantidad: -1, tipo: 'devolucion' })));
      await assertSucceeds(setDoc(doc(contexto(JEFA), 'ventas/v3'), venta(JEFA, { turno: 't2', extra: { cambiosPrecio: 1 } })));
    });
  });

  describe('movimientos de efectivo', () => {
    beforeEach(async () => {
      await assertSucceeds(loteAbrir(MARIA).commit());
    });
    it('retiros, entradas y aperturas de cajón de su propio turno, inmutables', async () => {
      const db = contexto(MARIA);
      await assertSucceeds(setDoc(doc(db, 'movimientosCaja/m1'), movimiento(MARIA)));
      await assertSucceeds(setDoc(doc(db, 'movimientosCaja/m2'), movimiento(MARIA, { tipo: 'apertura', importeCentavos: 0, motivo: null })));
      await assertSucceeds(setDoc(doc(db, 'movimientosCaja/m3'), movimiento(MARIA, { tipo: 'cancelacion', importeCentavos: 731, motivo: 'Cliente se arrepintió' })));
      await assertFails(setDoc(doc(db, 'movimientosCaja/m4'), movimiento(MARIA, { tipo: 'apertura', importeCentavos: 500 })));
      await assertFails(setDoc(doc(db, 'movimientosCaja/m5'), movimiento(MARIA, { importeCentavos: 0 })));
      await assertFails(setDoc(doc(db, 'movimientosCaja/m6'), movimiento(MARIA, { tipo: 'propina' })));
      await assertFails(setDoc(doc(contexto(LUIS), 'movimientosCaja/m7'), movimiento(LUIS)));
      await assertFails(updateDoc(doc(db, 'movimientosCaja/m1'), { importeCentavos: 1 }));
      await assertFails(getDoc(doc(contexto(LUIS), 'movimientosCaja/m1')));
      await assertSucceeds(getDoc(doc(contexto(ADMIN), 'movimientosCaja/m1')));
    });
  });

  describe('cerrar turno', () => {
    beforeEach(async () => {
      await assertSucceeds(loteAbrir(MARIA).commit());
    });
    it('la cajera cierra su turno y libera la caja en el mismo lote', async () => {
      await assertSucceeds(loteCerrar(MARIA).commit());
      const turno = await leerSinReglas('turnos/t1');
      assert.equal(turno.estado, 'cerrado');
      assert.equal(turno.cierreForzado, false);
      assert.equal((await leerSinReglas('cajas/c1')).turnoActual, null);
      // y la caja ya admite otro turno
      await assertSucceeds(loteAbrir(LUIS, { turnoId: 't2' }).commit());
    });
    it('sin liberar la caja, a nombre de otro o tocando la apertura, no', async () => {
      await assertFails(loteCerrar(MARIA, { liberar: false }).commit());
      await assertFails(loteCerrar(MARIA, { extra: { cerradoPor: '100124' } }).commit());
      await assertFails(loteCerrar(MARIA, { extra: { cierreForzado: true } }).commit());
      await assertFails(loteCerrar(MARIA, { extra: { fondoInicialCentavos: 0 } }).commit());
      await assertFails(loteCerrar(MARIA, { extra: { cerradoEn: Timestamp.fromMillis(Date.now() + 3600_000) } }).commit());
      await assertFails(loteCerrar(MARIA, { extra: { resumen: null } }).commit());
    });
    it('otra cajera no cierra un turno ajeno; un admin sí, marcado como forzado', async () => {
      await assertFails(loteCerrar(LUIS, { cajero: '100123' }).commit());
      await assertFails(loteCerrar(ADMIN, { cajero: '100123', extra: { cierreForzado: false } }).commit());
      await assertSucceeds(loteCerrar(ADMIN, { cajero: '100123' }).commit());
      assert.equal((await leerSinReglas('turnos/t1')).cierreForzado, true);
    });
    it('un turno cerrado no se vuelve a cerrar, pero sus ventas pendientes de sincronizar sí entran', async () => {
      await assertSucceeds(loteCerrar(MARIA).commit());
      await assertFails(loteCerrar(MARIA, { liberar: false }).commit());
      await assertSucceeds(setDoc(doc(contexto(MARIA), 'ventas/tarde'), venta(MARIA)));
    });
  });
});
