import assert from 'node:assert/strict';
import { esTeclaDelNavegador, caracterDeNumerico, protegerTeclado } from '../../js/teclado-caja.js';

/** Una ventana de mentira: guarda los listeners y deja lanzarles eventos. */
function ventanaFalsa() {
  const oyentes = [];
  return {
    addEventListener: (tipo, fn, captura = false) => oyentes.push({ tipo, fn, captura }),
    oyentes,
    lanzar(tipo, datos = {}) {
      const evento = {
        ...datos,
        defaultPrevented: false,
        detenido: false,
        preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() { this.detenido = true; },
      };
      for (const o of oyentes) if (o.tipo === tipo && !evento.detenido) o.fn(evento);
      return evento;
    },
  };
}

describe('teclado de la caja (js/teclado-caja.js)', () => {
  it('las teclas de función que el navegador se queda: todas menos F5 y F11, y solo sin Ctrl, Alt o Windows', () => {
    for (const key of ['F1', 'F2', 'F3', 'F4', 'F6', 'F7', 'F8', 'F9', 'F10', 'F12', 'F13', 'F24']) {
      assert.equal(esTeclaDelNavegador({ key }), true, key);
      assert.equal(esTeclaDelNavegador({ key, shiftKey: true }), true, `Mayús+${key}`);
    }
    for (const key of ['F5', 'F11', 'F', 'F0', 'F123', 'f12', 'Enter', 'Escape', '1', 'a', 'Tab', 'Alt', '']) {
      assert.equal(esTeclaDelNavegador({ key }), false, key);
    }
    assert.equal(esTeclaDelNavegador({ key: 'F12', ctrlKey: true }), false);
    assert.equal(esTeclaDelNavegador({ key: 'F4', altKey: true }), false, 'Alt+F4 cierra la ventana: es del sistema');
    assert.equal(esTeclaDelNavegador({ key: 'F1', metaKey: true }), false);
    assert.equal(esTeclaDelNavegador(null), false);
    assert.equal(esTeclaDelNavegador({}), false);
    assert.equal(esTeclaDelNavegador({ key: 12 }), false);
  });

  it('con Bloq Num apagado, cada tecla del teclado numérico vale su número', () => {
    const apagado = [
      ['Numpad0', 'Insert', '0'], ['Numpad1', 'End', '1'], ['Numpad2', 'ArrowDown', '2'], ['Numpad3', 'PageDown', '3'],
      ['Numpad4', 'ArrowLeft', '4'], ['Numpad5', 'Clear', '5'], ['Numpad6', 'ArrowRight', '6'], ['Numpad7', 'Home', '7'],
      ['Numpad8', 'ArrowUp', '8'], ['Numpad9', 'PageUp', '9'], ['NumpadDecimal', 'Delete', '.'],
    ];
    for (const [code, key, esperado] of apagado) {
      assert.equal(caracterDeNumerico({ code, key }), esperado, `${code} (${key})`);
    }
    // Algunos teclados y navegadores no dicen qué tecla es.
    assert.equal(caracterDeNumerico({ code: 'Numpad5', key: 'Unidentified' }), '5');
    assert.equal(caracterDeNumerico({ code: 'NumpadDecimal', key: '\u0000' }), '.');
    assert.equal(caracterDeNumerico({ code: 'Numpad7', key: '' }), '7');
  });

  it('con Bloq Num encendido no toca nada: la tecla ya trae su número', () => {
    for (let n = 0; n <= 9; n += 1) assert.equal(caracterDeNumerico({ code: `Numpad${n}`, key: String(n) }), null, String(n));
    assert.equal(caracterDeNumerico({ code: 'NumpadDecimal', key: '.' }), null);
    assert.equal(caracterDeNumerico({ code: 'NumpadDecimal', key: ',' }), null, 'teclados con coma decimal');
  });

  it('las demás teclas se dejan como llegan', () => {
    // Las flechas, Supr e Inicio de verdad (no las del teclado numérico) siguen haciendo lo suyo.
    for (const [code, key] of [['Delete', 'Delete'], ['ArrowDown', 'ArrowDown'], ['ArrowUp', 'ArrowUp'], ['Home', 'Home'], ['End', 'End'], ['Insert', 'Insert']]) {
      assert.equal(caracterDeNumerico({ code, key }), null, code);
    }
    // La fila de números, y las teclas del teclado numérico que no cambian con Bloq Num.
    assert.equal(caracterDeNumerico({ code: 'Digit1', key: '1' }), null);
    for (const [code, key] of [['NumpadEnter', 'Enter'], ['NumpadAdd', '+'], ['NumpadSubtract', '-'], ['NumpadMultiply', '*'], ['NumpadDivide', '/'], ['NumLock', 'NumLock']]) {
      assert.equal(caracterDeNumerico({ code, key }), null, code);
    }
    // Lo que manda la pantalla del cliente o un escáner sin `code`.
    assert.equal(caracterDeNumerico({ key: '5' }), null);
    assert.equal(caracterDeNumerico({ key: 'End' }), null);
    assert.equal(caracterDeNumerico({ code: 7, key: 'End' }), null);
    assert.equal(caracterDeNumerico(null), null);
    // Con Alt (los códigos Alt+164 de la ñ), Ctrl o la tecla de Windows no se traduce.
    assert.equal(caracterDeNumerico({ code: 'Numpad1', key: 'End', altKey: true }), null);
    assert.equal(caracterDeNumerico({ code: 'Numpad1', key: 'End', ctrlKey: true }), null);
    assert.equal(caracterDeNumerico({ code: 'Numpad1', key: 'End', metaKey: true }), null);
  });

  it('protegerTeclado: cancela las teclas del navegador sin quitárselas a la página', () => {
    const ventana = ventanaFalsa();
    const entregadas = [];
    protegerTeclado(ventana, { entregar: (t) => entregadas.push(t) });
    const teclas = ventana.oyentes.filter((o) => o.tipo === 'keydown');
    assert.equal(teclas.length, 1);
    assert.equal(teclas[0].captura, true, 'antes que cualquier otro listener de la página');

    for (const key of ['F12', 'F1', 'F10', 'F3', 'F6', 'F7']) {
      const e = ventana.lanzar('keydown', { key, code: key });
      assert.equal(e.defaultPrevented, true, key);
      assert.equal(e.detenido, false, `${key} sigue hasta la venta (F10 cobra)`);
    }
    for (const key of ['F5', 'F11', 'Enter', '7', 'a', 'Escape', 'Delete', 'ArrowDown']) {
      const e = ventana.lanzar('keydown', { key, code: key === '7' ? 'Digit7' : key });
      assert.equal(e.defaultPrevented, false, key);
      assert.equal(e.detenido, false, key);
    }
    assert.equal(ventana.lanzar('keydown', { key: 'I', code: 'KeyI', ctrlKey: true, shiftKey: true }).defaultPrevented, false, 'Ctrl+Mayús+I sigue abriendo las herramientas');
    assert.equal(ventana.lanzar('keydown', { key: 'F12', code: 'F12', ctrlKey: true }).defaultPrevented, false);
    assert.deepEqual(entregadas, []);
  });

  it('protegerTeclado: el teclado numérico con Bloq Num apagado se entrega como números', () => {
    const ventana = ventanaFalsa();
    const entregadas = [];
    protegerTeclado(ventana, { entregar: (t) => entregadas.push(t) });

    let e = ventana.lanzar('keydown', { key: 'End', code: 'Numpad1' });
    assert.equal(e.defaultPrevented, true, 'el cursor no se mueve');
    assert.equal(e.detenido, true, 'la venta no la ve como «Fin»');
    e = ventana.lanzar('keydown', { key: 'ArrowDown', code: 'Numpad2' });
    assert.equal(e.detenido, true, 'no mueve la selección del ticket');
    e = ventana.lanzar('keydown', { key: 'Delete', code: 'NumpadDecimal', shiftKey: true });
    assert.equal(e.detenido, true, 'no anula una línea');
    assert.deepEqual(entregadas, [{ key: '1', shiftKey: false }, { key: '2', shiftKey: false }, { key: '.', shiftKey: false }]);

    // Con Bloq Num encendido, y las flechas y Supr de verdad, pasan sin tocar.
    for (const datos of [{ key: '1', code: 'Numpad1' }, { key: 'ArrowDown', code: 'ArrowDown' }, { key: 'Delete', code: 'Delete' }, { key: 'Enter', code: 'NumpadEnter' }]) {
      e = ventana.lanzar('keydown', datos);
      assert.equal(e.defaultPrevented, false, datos.code);
      assert.equal(e.detenido, false, datos.code);
    }
    assert.equal(entregadas.length, 3);

    // Sin `entregar` (la pantalla del cliente) no se traduce aquí: lo hace teclaParaCaja al pasarla.
    const otra = ventanaFalsa();
    protegerTeclado(otra);
    e = otra.lanzar('keydown', { key: 'End', code: 'Numpad1' });
    assert.equal(e.defaultPrevented, false);
    assert.equal(e.detenido, false);
  });

  it('protegerTeclado: el menú del botón derecho no se abre, salvo donde se pide dejarlo', () => {
    const siempre = ventanaFalsa();
    protegerTeclado(siempre);
    assert.equal(siempre.lanzar('contextmenu').defaultPrevented, true);

    const nunca = ventanaFalsa();
    protegerTeclado(nunca, { sinMenu: false });
    assert.equal(nunca.oyentes.some((o) => o.tipo === 'contextmenu'), false);

    let configurando = true;
    const aVeces = ventanaFalsa();
    protegerTeclado(aVeces, { sinMenu: () => !configurando });
    assert.equal(aVeces.lanzar('contextmenu').defaultPrevented, false, 'al configurar se puede pegar');
    configurando = false;
    assert.equal(aVeces.lanzar('contextmenu').defaultPrevented, true);
  });
});
