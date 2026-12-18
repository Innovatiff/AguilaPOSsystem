import assert from 'node:assert/strict';
import { lineaDeProducto, lineaDeDepartamento, calcularTicket, registrarPago, armarVenta, estadoCobro } from '../../js/ticket.js';
import { configConDefectos } from '../../js/config-pos.js';
import {
  estadoCliente, lineaCliente, primerNombre, esEstadoValido, MAXIMO_LINEAS,
  abrirSolaActivada, elegirPantallaCliente, rasgosVentanaCliente, teclaParaCaja, centroFueraDe,
} from '../../js/pantalla-cliente.js';
import { cargarIngles, fijarIdioma } from '../../js/idioma.js';

const TAJIN = { id: 'p-tajin', upc: '633148100013', nombre: 'CLASICO', marca: 'TAJIN', presentacion: '142g', precioCentavos: 499, unidadVenta: 'pieza', claseFiscal: 'gravado' };
const COCA = { id: 'p-coca', upc: '049000006346', nombre: 'COCA COLA', marca: 'COCA-COLA', presentacion: '355mL', precioCentavos: 199, unidadVenta: 'pieza', claseFiscal: 'gravado' };
const AGUACATE = { id: 'p-aguacate', plu: '4225', nombre: 'AGUACATE HASS', presentacion: '', precioCentavos: 100, unidadVenta: 'peso', precioPorLbCentavos: 549, precioPorKgCentavos: null, claseFiscal: 'tasaCero' };
const config = configConDefectos({ reciboPie: '¡Gracias por su compra!\nVuelva pronto' });
const base = { tienda: 'El Águila Market', caja: 'Caja 1', atiende: 'María José López', config };

function ticket(lineas, extra = {}) {
  const t = { lineas, descuentoTicket: null, modo: 'venta', ...extra };
  return { ticket: t, calculo: calcularTicket(t.lineas, { descuentoTicket: t.descuentoTicket }) };
}

describe('pantalla del cliente (js/pantalla-cliente.js)', () => {
  it('el cliente ve solo el primer nombre de quien atiende, nunca un correo', () => {
    assert.equal(primerNombre('María José López'), 'María');
    assert.equal(primerNombre('admin@aguila.test'), '');
    assert.equal(primerNombre(null), '');
  });

  it('caja cerrada y lista: tienda, caja y mensaje, sin ticket', () => {
    const cerrada = estadoCliente({ ...base, fase: 'cerrada' });
    assert.deepEqual(cerrada, { v: 1, fase: 'cerrada', idioma: 'es', tienda: 'El Águila Market', caja: 'Caja 1', atiende: '', mensaje: '¡Gracias por su compra!' });
    const libre = estadoCliente({ ...base, fase: 'libre' });
    assert.equal(libre.atiende, 'María');
    assert.ok(esEstadoValido(cerrada) && esEstadoValido(libre));
  });

  it('ticket en curso: cada línea con cantidad × precio e importe, la última en grande y los totales', () => {
    const tajin = lineaDeProducto(TAJIN, { cantidad: 2 });
    const coca = lineaDeProducto(COCA, { cantidad: 3 });
    const aguacate = lineaDeProducto(AGUACATE, { pesoMilesimasLb: 1250 });
    const { ticket: t, calculo } = ticket([tajin, coca, aguacate]);
    const e = estadoCliente({ ...base, fase: 'venta', ticket: t, calculo, ultima: coca.id });
    assert.equal(e.fase, 'venta');
    assert.deepEqual(e.lineas.map((l) => [l.nombre, l.detalle, l.importe]), [
      ['TAJIN CLASICO 142g', '2 × $4.99', '$9.98'],
      ['COCA-COLA COCA COLA 355mL', '3 × $1.99', '$5.97'],
      ['AGUACATE HASS', '1.250 lb × $5.49/lb', '$6.86'],
    ]);
    assert.equal(e.ultima.nombre, 'COCA-COLA COCA COLA 355mL');
    assert.equal(e.articulos, 6);
    assert.equal(e.subtotal, '$22.81');
    assert.equal(e.impuestoNombre, 'HST 13 %');
    assert.equal(e.impuesto, '$2.07');
    assert.equal(e.total, '$24.88');
    assert.equal(e.totalEfectivo, '$24.90');
    assert.equal(e.descuento, null);
    assert.ok(esEstadoValido(e));
  });

  it('sin «última» conocida, se muestra en grande la última línea', () => {
    const { ticket: t, calculo } = ticket([lineaDeProducto(TAJIN), lineaDeProducto(COCA)]);
    assert.equal(estadoCliente({ ...base, fase: 'venta', ticket: t, calculo, ultima: 'ya-no-existe' }).ultima.nombre, 'COCA-COLA COCA COLA 355mL');
  });

  it('descuentos: importe tachado, el descuento a la vista y lo que ahorra', () => {
    const tajin = { ...lineaDeProducto(TAJIN), descuento: { tipo: 'porcentaje', puntosBase: 1000 } };
    const { ticket: t, calculo } = ticket([tajin], { descuentoTicket: { tipo: 'monto', centavos: 100 } });
    const e = estadoCliente({ ...base, fase: 'venta', ticket: t, calculo });
    assert.deepEqual(lineaCliente(calculo.lineas[0]), {
      id: tajin.id, nombre: 'TAJIN CLASICO 142g', detalle: '1 × $4.99', importe: '$4.49', antes: '$4.99', descuento: 'Descuento 10 %', negativa: false,
    });
    assert.equal(e.descuento, '-$1.00');
    assert.equal(e.ahorro, '$1.50');
  });

  it('devolución: importes negativos y la marca de devolución', () => {
    const { ticket: t, calculo } = ticket([lineaDeProducto(TAJIN, { cantidad: -1 })], { modo: 'devolucion' });
    const e = estadoCliente({ ...base, fase: 'venta', ticket: t, calculo });
    assert.equal(e.devolucion, true);
    assert.equal(e.lineas[0].negativa, true);
    assert.equal(e.total, '-$5.64');
  });

  it('cobro: lo pagado y lo que falta (en efectivo, redondeado a 5 ¢)', () => {
    const { ticket: t, calculo } = ticket([lineaDeProducto(TAJIN, { cantidad: 2 })]);
    const total = calculo.totalCentavos; // 11.28
    const { pago } = registrarPago(total, [], { metodo: 'debito', montoCentavos: 500 });
    const cobro = { totalCentavos: total, pagos: [pago], metodo: 'efectivo', ...estadoCobro(total, [pago]) };
    const e = estadoCliente({ ...base, fase: 'cobro', ticket: t, calculo, cobro });
    assert.equal(e.fase, 'cobro');
    assert.deepEqual(e.cobro, { metodo: 'Efectivo', tarjeta: false, pagado: '$5.00', falta: '$6.30', pagos: [{ metodo: 'Débito', importe: '$5.00' }] });
    const conTarjeta = estadoCliente({ ...base, fase: 'cobro', ticket: t, calculo, cobro: { ...cobro, metodo: 'credito' } });
    assert.equal(conTarjeta.cobro.falta, '$6.28');
    assert.equal(conTarjeta.cobro.tarjeta, true);
    // Sin forma de pago elegida todavía: ni «null» ni efectivo; lo que falta, exacto.
    const sinElegir = estadoCliente({ ...base, fase: 'cobro', ticket: t, calculo, cobro: { ...cobro, metodo: null } });
    assert.equal(sinElegir.cobro.metodo, null);
    assert.equal(sinElegir.cobro.tarjeta, false);
    assert.equal(sinElegir.cobro.falta, '$6.28');
    assert.equal(estadoCliente({ ...base, fase: 'cobro', ticket: t, calculo }).fase, 'venta');
  });

  it('cobrado: gracias, lo que pagó y su cambio', () => {
    const calculo = calcularTicket([lineaDeProducto(TAJIN, { cantidad: 2 }), lineaDeProducto(COCA)]);
    const { pago } = registrarPago(calculo.totalCentavos, [], { metodo: 'efectivo', montoCentavos: 2000 });
    const venta = armarVenta(calculo, [pago], {
      folio: '261104-01-0007', numero: 7, dia: '2026-11-04', tipo: 'venta', turno: 't1', caja: 'c1', cajaNombre: 'Caja 1', numeroCaja: 1,
      tienda: 'talbot', tiendaNombre: 'El Águila Market', cajero: '100123', cajeroNombre: 'María', fecha: new Date(),
    });
    const e = estadoCliente({ ...base, fase: 'cobrado', venta });
    assert.equal(e.folio, '261104-01-0007');
    assert.equal(e.total, '$13.55');
    assert.deepEqual(e.pagos, [{ metodo: 'Efectivo', importe: '$20.00' }]);
    assert.equal(e.cambio, '$6.45');
    assert.equal(e.mensaje, '¡Gracias por su compra!');
    assert.ok(esEstadoValido(e));
  });

  it('en inglés: la pantalla recibe los textos en el idioma de la caja, y el estado dice cuál es', async () => {
    await cargarIngles();
    fijarIdioma('en');
    try {
      const tajin = { ...lineaDeProducto(TAJIN), descuento: { tipo: 'porcentaje', puntosBase: 1000 } };
      const carne = config.departamentos.find((d) => d.id === 'carniceria');
      const { ticket: t, calculo } = ticket([tajin, lineaDeProducto(COCA), lineaDeDepartamento(carne, 350)]);
      const total = calculo.totalCentavos;
      const { pago } = registrarPago(total, [], { metodo: 'debito', montoCentavos: 500 });
      const cobro = { totalCentavos: total, pagos: [pago], metodo: 'efectivo', ...estadoCobro(total, [pago]) };
      const e = estadoCliente({ ...base, fase: 'cobro', ticket: t, calculo, cobro });
      assert.equal(e.idioma, 'en');
      assert.equal(e.lineas[0].descuento, 'Discount 10%');
      assert.equal(e.lineas[2].nombre, 'Meat', 'venta libre: el departamento con su nombre en inglés');
      assert.equal(estadoCliente({ ...base, fase: 'venta', ticket: t, calculo }).ultima.nombre, 'Meat');
      assert.equal(e.cobro.metodo, 'Cash');
      assert.deepEqual(e.cobro.pagos, [{ metodo: 'Debit', importe: '$5.00' }]);
      assert.equal(e.impuestoNombre, 'HST 13%');
      // El mensaje de fábrica se traduce; el que escribió la tienda va tal cual.
      assert.equal(e.mensaje, 'Thank you for your purchase!');
      const propio = configConDefectos({ reciboPie: 'Gracias, vecino\nVuelva pronto' });
      assert.equal(estadoCliente({ ...base, config: propio, fase: 'libre' }).mensaje, 'Gracias, vecino');
    } finally {
      fijarIdioma(null);
    }
    assert.equal(estadoCliente({ ...base, fase: 'libre' }).idioma, 'es');
  });

  it('un ticket muy largo manda solo las últimas líneas y cuántas quedan arriba', () => {
    const lineas = Array.from({ length: MAXIMO_LINEAS + 5 }, (_, i) => lineaDeProducto({ ...COCA, id: `p${i}` }));
    const { ticket: t, calculo } = ticket(lineas);
    const e = estadoCliente({ ...base, fase: 'venta', ticket: t, calculo });
    assert.equal(e.lineas.length, MAXIMO_LINEAS);
    assert.equal(e.ocultas, 5);
  });

  it('rechaza fases desconocidas y estados mal formados', () => {
    assert.throws(() => estadoCliente({ ...base, fase: 'otra' }), /Fase desconocida/);
    assert.throws(() => estadoCliente({ ...base, fase: 'venta' }), /Falta el ticket/);
    assert.ok(!esEstadoValido({ v: 1, fase: 'venta' }));
    assert.ok(!esEstadoValido({ v: 2, fase: 'libre' }));
    assert.ok(!esEstadoValido(null));
  });

  describe('abrirla sola en la segunda pantalla', () => {
    // Como las da window.getScreenDetails(): la de la caja (principal) y la del cliente.
    const CAJA = { left: 0, top: 0, width: 1920, height: 1080, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1040, isPrimary: true };
    const CLIENTE = { left: 1920, top: 0, width: 1024, height: 600, availLeft: 1920, availTop: 0, availWidth: 1024, availHeight: 600, isPrimary: false };

    it('se abre sola salvo que en esta computadora se haya apagado', () => {
      assert.equal(abrirSolaActivada(null), true);
      assert.equal(abrirSolaActivada('si'), true);
      assert.equal(abrirSolaActivada('no'), false);
    });

    it('elige la otra pantalla: no la de la caja; entre varias, la que no es principal y la más chica', () => {
      assert.equal(elegirPantallaCliente([CAJA, CLIENTE], CAJA), CLIENTE);
      assert.equal(elegirPantallaCliente([CLIENTE, CAJA], CAJA), CLIENTE);
      // La caja está en la pantalla chica: la otra es la del cliente aunque sea la principal.
      assert.equal(elegirPantallaCliente([CAJA, CLIENTE], CLIENTE), CAJA);
      const GRANDE = { ...CLIENTE, left: 2944, width: 2560, height: 1440, availLeft: 2944, availWidth: 2560, availHeight: 1400 };
      assert.equal(elegirPantallaCliente([CAJA, GRANDE, CLIENTE], CAJA), CLIENTE);
      assert.equal(elegirPantallaCliente([CAJA], CAJA), null);
      assert.equal(elegirPantallaCliente([CAJA, CLIENTE], { ...CAJA }), CLIENTE, 'la actual puede venir como otro objeto igual');
      assert.equal(elegirPantallaCliente([], CAJA), null);
      assert.equal(elegirPantallaCliente(undefined, CAJA), null);
    });

    it('la ventana cubre el área útil de esa pantalla (sin pantalla conocida: una ventana normal)', () => {
      assert.equal(rasgosVentanaCliente(CLIENTE), 'popup=yes,left=1920,top=0,width=1024,height=600');
      assert.equal(rasgosVentanaCliente({ ...CLIENTE, availTop: 40, availHeight: 560 }), 'popup=yes,left=1920,top=40,width=1024,height=560');
      // A la izquierda de la principal (coordenadas negativas) y con escala fraccionaria.
      assert.equal(rasgosVentanaCliente({ left: -1280, top: 0, width: 1280, height: 800.4 }), 'popup=yes,left=-1280,top=0,width=1280,height=800');
      assert.equal(rasgosVentanaCliente({ left: 0, top: 0, width: 100, height: 50 }), 'popup=yes,left=0,top=0,width=320,height=240');
      assert.equal(rasgosVentanaCliente(null), 'popup=yes,width=1024,height=640');
    });

    it('solo a pantalla completa si está en otra pantalla que la caja: en la misma, la taparía', () => {
      const pantallaCaja = { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1040 };
      const pantallaCliente = { availLeft: 1920, availTop: 0, availWidth: 1024, availHeight: 600 };
      const ventanaCliente = { screenX: 1920, screenY: 0, outerWidth: 1024, outerHeight: 600 };
      const ventanaCaja = { screenX: 0, screenY: 0, outerWidth: 1920, outerHeight: 1040 };
      assert.equal(centroFueraDe(ventanaCliente, pantallaCaja), true);
      assert.equal(centroFueraDe(ventanaCaja, pantallaCliente), true);
      // Abierta en la pantalla de la caja (sin permiso para llevarla a la otra), aunque asome un poco.
      assert.equal(centroFueraDe({ screenX: 1200, screenY: 200, outerWidth: 1024, outerHeight: 640 }, pantallaCaja), false);
      assert.equal(centroFueraDe(ventanaCaja, pantallaCaja), false);
      // La otra pantalla a la izquierda o arriba de la principal.
      assert.equal(centroFueraDe({ screenX: -1024, screenY: 0, outerWidth: 1024, outerHeight: 600 }, pantallaCaja), true);
      assert.equal(centroFueraDe({ screenX: 0, screenY: -600, outerWidth: 1024, outerHeight: 600 }, pantallaCaja), true);
      // Sin datos: ni ventana ni pantalla conocidas.
      assert.equal(centroFueraDe({}, pantallaCaja), false);
    });

    it('pasa a la caja lo que escanea o teclea quien cobra, no los atajos del sistema', () => {
      const tecla = (key, extra = {}) => teclaParaCaja({ key, ...extra });
      assert.deepEqual(tecla('7'), { key: '7', shiftKey: false });
      assert.deepEqual(tecla('A', { shiftKey: true }), { key: 'A', shiftKey: true });
      assert.deepEqual(tecla('ñ'), { key: 'ñ', shiftKey: false });
      for (const key of ['Enter', 'Backspace', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'F1', 'F9', 'F10', ' ']) {
        assert.deepEqual(tecla(key), { key, shiftKey: false }, key);
      }
      for (const key of ['F11', 'F12', 'Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'ArrowLeft', 'Home', 'Unidentified', '', 'Dead']) {
        assert.equal(tecla(key), null, key);
      }
      assert.equal(tecla('c', { ctrlKey: true }), null);
      assert.equal(tecla('4', { altKey: true }), null);
      assert.equal(tecla('d', { metaKey: true }), null);
      assert.equal(tecla('a', { isComposing: true }), null);
      assert.equal(teclaParaCaja(null), null);
      assert.equal(teclaParaCaja({ key: 7 }), null);
    });

    it('el teclado numérico con Bloq Num apagado pasa a la caja como números, no como flechas ni Supr', () => {
      assert.deepEqual(teclaParaCaja({ key: 'End', code: 'Numpad1' }), { key: '1', shiftKey: false });
      assert.deepEqual(teclaParaCaja({ key: 'ArrowDown', code: 'Numpad2' }), { key: '2', shiftKey: false });
      assert.deepEqual(teclaParaCaja({ key: 'Clear', code: 'Numpad5' }), { key: '5', shiftKey: false });
      assert.deepEqual(teclaParaCaja({ key: 'Insert', code: 'Numpad0', shiftKey: true }), { key: '0', shiftKey: false });
      assert.deepEqual(teclaParaCaja({ key: 'Delete', code: 'NumpadDecimal' }), { key: '.', shiftKey: false });
      // Con Bloq Num encendido, igual que siempre.
      assert.deepEqual(teclaParaCaja({ key: '7', code: 'Numpad7' }), { key: '7', shiftKey: false });
      assert.deepEqual(teclaParaCaja({ key: 'Enter', code: 'NumpadEnter' }), { key: 'Enter', shiftKey: false });
      // Supr y las flechas de verdad siguen siendo Supr y flechas.
      assert.deepEqual(teclaParaCaja({ key: 'Delete', code: 'Delete' }), { key: 'Delete', shiftKey: false });
      assert.deepEqual(teclaParaCaja({ key: 'ArrowDown', code: 'ArrowDown' }), { key: 'ArrowDown', shiftKey: false });
      assert.equal(teclaParaCaja({ key: 'End', code: 'End' }), null);
      assert.equal(teclaParaCaja({ key: 'End', code: 'Numpad1', altKey: true }), null);
      // Lo que la caja recibe ya traducido (sin `code`) pasa tal cual.
      assert.deepEqual(teclaParaCaja({ tipo: 'tecla', key: '1', shiftKey: false }), { key: '1', shiftKey: false });
    });
  });
});
