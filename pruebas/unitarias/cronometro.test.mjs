import assert from 'node:assert/strict';
import {
  CLAVE, MAX_COBROS, MAX_CODIGOS, MAX_CAJON, registroVacio, leerRegistro, agregar, tramosDeCobro, percentil, resumir,
  resumen, textoTiempo, crearCronometro,
} from '../../js/cronometro.js';

/** Un navegador de mentira: reloj que avanza a mano, temporizadores, cuadros y un almacén. */
function entorno({ almacen } = {}) {
  let ahora = 1000;
  const inicioFecha = Date.UTC(2026, 11, 24, 15, 0, 0);
  const temporizadores = [];
  const cuadros = [];
  const guardado = new Map();
  const e = {
    visible: true,
    guardado,
    avanzar(ms) {
      ahora += ms;
    },
    /** Termina la vuelta: corre los temporizadores que ya vencieron. */
    vuelta() {
      const listos = temporizadores.filter((t) => t.cuando <= ahora);
      for (const t of listos) temporizadores.splice(temporizadores.indexOf(t), 1);
      for (const t of listos) t.fn();
    },
    /** Pinta el cuadro: corre lo que esperaba a que se pintara. */
    pintar() {
      for (const fn of cuadros.splice(0)) fn();
    },
    tecla(key, timeStamp = ahora) {
      return { key, timeStamp };
    },
    piezas: {
      reloj: () => ahora,
      fecha: () => inicioFecha + (ahora - 1000),
      almacen: almacen === undefined ? {
        getItem: (k) => (guardado.has(k) ? guardado.get(k) : null),
        setItem: (k, v) => guardado.set(k, String(v)),
        removeItem: (k) => guardado.delete(k),
      } : almacen,
      alPintar: (fn) => cuadros.push(fn),
      despues: (fn, ms) => temporizadores.push({ fn, cuando: ahora + ms }),
      visible: () => e.visible,
    },
  };
  return e;
}

/** Teclea `texto` con `pausa` ms entre teclas y luego Enter. */
function teclear(e, crono, texto, pausa) {
  for (const caracter of texto) {
    crono.tecla(e.tecla(caracter));
    e.vuelta();
    e.avanzar(pausa);
  }
  crono.tecla(e.tecla('Enter'));
}

describe('cronómetro: las cuentas', () => {
  it('percentil y resumen de una serie', () => {
    assert.equal(percentil([], 0.5), null);
    assert.equal(percentil([7], 0.5), 7);
    assert.equal(percentil([1, 2, 3, 4], 0.5), 2);
    assert.equal(percentil([1, 2, 3, 4, 5], 0.5), 3);
    const diez = [10, 20, 30, 40, 50, 60, 70, 80, 90, 1000];
    assert.deepEqual(resumir(diez), { veces: 10, normal: 50, lento: 90, peor: 1000 });
    assert.deepEqual(resumir([300, 100, 200]), { veces: 3, normal: 200, lento: 300, peor: 300 });
    assert.equal(resumir([]), null);
  });

  it('lo que no es una medida no entra al resumen', () => {
    assert.deepEqual(resumir([50, NaN, -3, Infinity, 70000, 30]), { veces: 2, normal: 30, lento: 50, peor: 50 });
  });

  it('tramos de un cobro: guardar, armar el recibo, imprimir y el total', () => {
    assert.deepEqual(tramosDeCobro({ inicio: 100, disco: 180.4, recibo: 195, impreso: 1400 }), { guardar: 80, recibo: 15, imprimir: 1205, total: 1300 });
    assert.equal(tramosDeCobro(null), null);
    assert.equal(tramosDeCobro({ inicio: 100, disco: 180, recibo: 195 }), null, 'falta una marca');
    assert.equal(tramosDeCobro({ inicio: 100, disco: 90, recibo: 195, impreso: 300 }), null, 'marcas en desorden');
    assert.equal(tramosDeCobro({ inicio: 0, disco: 10, recibo: 20, impreso: 90000 }), null, 'más de un minuto no es una medida');
  });

  it('los tiempos se escriben en segundos', () => {
    assert.equal(textoTiempo(34), '0.03 s');
    assert.equal(textoTiempo(1840), '1.84 s');
    assert.equal(textoTiempo(12449), '12.4 s');
    assert.equal(textoTiempo(0), '0.00 s');
    assert.equal(textoTiempo(null), '—');
    assert.equal(textoTiempo(NaN), '—');
  });

  it('lo guardado que no se entiende se descarta sin fallar', () => {
    assert.deepEqual(leerRegistro(null), registroVacio());
    assert.deepEqual(leerRegistro(''), registroVacio());
    assert.deepEqual(leerRegistro('{no es json'), registroVacio());
    assert.deepEqual(leerRegistro('[1,2,3]'), registroVacio());
    assert.deepEqual(leerRegistro(JSON.stringify({ v: 2, cobros: [[1, 2, 3, 4, 5]] })), registroVacio(), 'otra versión');
    const leido = leerRegistro(JSON.stringify({
      v: 1,
      cobros: [[1766588400, 3, 80, 15, 1205], [1, 2, 3], 'x', [1, 2, 3, 4, -5], [1766588460, 1, 40, 9, 300]],
      codigos: [[1766588400, 31, 64], [1766588401, 28, -1], [1766588402, -1, 5], null],
      cajon: 'nada',
    }));
    assert.deepEqual(leido.cobros, [[1766588400, 3, 80, 15, 1205], [1766588460, 1, 40, 9, 300]]);
    assert.deepEqual(leido.codigos, [[1766588400, 31, 64], [1766588401, 28, -1]]);
    assert.deepEqual(leido.cajon, []);
  });

  it('una fila guardada con cifras absurdas (una fecha imposible, un tiempo de horas) se descarta', () => {
    const leido = leerRegistro(JSON.stringify({
      v: 1,
      cobros: [[9e99, 1, 1, 1, 1], [1766588400, 3, 80, 15, 1205], [1766588400, 3, 80, 15, 7200000]],
      codigos: [[1e15, 30, -1], [1766588400, 31, 64], [1766588400, 31, 90000]],
      cajon: [[1766588400, 2300, 400], [8.64e15, 2300, 400]],
    }));
    assert.deepEqual(leido.cobros, [[1766588400, 3, 80, 15, 1205]]);
    assert.deepEqual(leido.codigos, [[1766588400, 31, 64]]);
    assert.deepEqual(leido.cajon, [[1766588400, 2300, 400]]);
    // Con lo que queda siempre se puede escribir una fecha (la pantalla del cronómetro las escribe).
    const r = resumen(leido);
    for (const grupo of [r.cobros, r.codigos, r.cajon]) {
      assert.ok(Number.isFinite(new Date(grupo.desde).getTime()) && Number.isFinite(new Date(grupo.hasta).getTime()));
    }
  });

  it('solo se quedan las últimas medidas', () => {
    const lista = [];
    for (let i = 0; i < 12; i += 1) agregar(lista, [i], 5);
    assert.deepEqual(lista, [[7], [8], [9], [10], [11]]);
    const muchas = { v: 1, cobros: Array.from({ length: MAX_COBROS + 40 }, (_, i) => [i, 1, 1, 1, 1]), codigos: [], cajon: [] };
    const leido = leerRegistro(JSON.stringify(muchas));
    assert.equal(leido.cobros.length, MAX_COBROS);
    assert.equal(leido.cobros[0][0], 40);
  });

  it('el resumen de todo: cobros, códigos y cajón, con sus fechas', () => {
    const r = resumen({
      v: 1,
      cobros: [[100, 4, 80, 20, 1000], [160, 2, 60, 10, 900], [220, 6, 100, 30, 1400]],
      codigos: [[90, 30, 60], [95, 40, -1], [99, 50, 300]],
      cajon: [[300, 2300, 400]],
    });
    assert.equal(r.cobros.veces, 3);
    assert.equal(r.cobros.desde, 100000);
    assert.equal(r.cobros.hasta, 220000);
    assert.equal(r.cobros.lineas, 4);
    assert.deepEqual(r.cobros.guardar, { veces: 3, normal: 80, lento: 100, peor: 100 });
    assert.deepEqual(r.cobros.total, { veces: 3, normal: 1100, lento: 1530, peor: 1530 });
    assert.deepEqual(r.codigos.pantalla, { veces: 3, normal: 40, lento: 50, peor: 50 });
    assert.deepEqual(r.codigos.escaner, { veces: 2, normal: 60, lento: 300, peor: 300 }, 'solo los que escribió el escáner');
    assert.deepEqual(r.cajon.total, { veces: 1, normal: 2300, lento: 2300, peor: 2300 });
    const vacio = resumen(registroVacio());
    assert.equal(vacio.cobros.veces, 0);
    assert.equal(vacio.cobros.total, null);
    assert.equal(vacio.cobros.desde, null);
    assert.equal(vacio.codigos.escaner, null);
  });
});

describe('cronómetro: lo que mide en la caja', () => {
  it('un código del escáner: del Enter a la pantalla, y lo que tardó el escáner en escribirlo', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    teclear(e, crono, '750123456789', 5); // 12 dígitos, 5 ms entre uno y otro
    e.avanzar(8); // la caja busca el producto y pinta el ticket…
    crono.ticketPintado(); // …en la misma vuelta
    e.avanzar(16);
    e.pintar();
    const { codigos } = crono.resumen();
    assert.equal(codigos.veces, 1);
    assert.deepEqual(codigos.pantalla, { veces: 1, normal: 24, lento: 24, peor: 24 });
    assert.deepEqual(codigos.escaner, { veces: 1, normal: 60, lento: 60, peor: 60 });
  });

  it('un código tecleado a mano se mide, pero no cuenta como escáner', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    teclear(e, crono, '750123456789', 220);
    crono.ticketPintado();
    e.avanzar(10);
    e.pintar();
    const { codigos } = crono.resumen();
    assert.equal(codigos.pantalla.veces, 1);
    assert.equal(codigos.escaner, null);
  });

  it('un PLU corto no cuenta como escáner aunque llegue rápido', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    teclear(e, crono, '4011', 5);
    crono.ticketPintado();
    e.pintar();
    assert.equal(crono.resumen().codigos.escaner, null);
    assert.equal(crono.resumen().codigos.veces, 1);
  });

  it('si la caja tuvo que esperar a alguien (peso, precio, una ventana), no se mide', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    teclear(e, crono, '750123456789', 5);
    e.vuelta(); // terminó la vuelta del Enter sin que el ticket cambiara
    e.avanzar(1500); // la báscula, la cajera…
    crono.ticketPintado();
    e.pintar();
    assert.equal(crono.resumen().codigos.veces, 0);
  });

  it('un ticket que se pinta sin Enter (un descuento, anular una línea) no se mide', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.ticketPintado();
    e.pintar();
    assert.equal(crono.resumen().codigos.veces, 0);
  });

  it('con la ventana escondida no se mide (no hay cuadro que pintar)', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    e.visible = false;
    teclear(e, crono, '750123456789', 5);
    crono.ticketPintado();
    e.pintar();
    assert.equal(crono.resumen().codigos.veces, 0);
  });

  it('una pausa o una tecla que no escribe parten la ráfaga del escáner', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    for (const c of '7501') crono.tecla(e.tecla(c));
    e.avanzar(400); // la cajera se detuvo
    teclear(e, crono, '23456789', 5);
    crono.ticketPintado();
    e.pintar();
    assert.deepEqual(crono.resumen().codigos.escaner, { veces: 1, normal: 40, lento: 40, peor: 40 }, 'cuenta desde la ráfaga que terminó en Enter');

    for (const c of '750123456') crono.tecla(e.tecla(c));
    crono.tecla(e.tecla('Backspace'));
    for (const c of '789') crono.tecla(e.tecla(c));
    crono.tecla(e.tecla('Enter'));
    crono.ticketPintado();
    e.pintar();
    assert.equal(crono.resumen().codigos.veces, 2);
    assert.equal(crono.resumen().codigos.escaner.veces, 1, 'tres teclas después de borrar no son un escáner');
  });

  it('la hora de la tecla es la del sistema: cuenta lo que esperó en la cola', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    const pulsada = e.piezas.reloj();
    e.avanzar(120); // la caja estaba ocupada pintando
    crono.tecla(e.tecla('Enter', pulsada));
    crono.ticketPintado();
    e.avanzar(10);
    e.pintar();
    assert.equal(crono.resumen().codigos.pantalla.normal, 130);
  });

  it('una hora de tecla imposible (del futuro, de hace más de un minuto, sin número) se cambia por la de ahora', () => {
    for (const mala of [999999, -5, 0, NaN, undefined, 'x']) {
      const e = entorno();
      const crono = crearCronometro(e.piezas);
      e.avanzar(70000);
      crono.tecla(e.tecla('Enter', mala === 0 ? 1 : mala)); // 1 ms: de hace más de un minuto
      crono.ticketPintado();
      e.avanzar(12);
      e.pintar();
      assert.equal(crono.resumen().codigos.pantalla.normal, 12, String(mala));
    }
  });

  it('una tecla que esperó varios segundos con la caja trabada se mide entera (no sale como si hubiera sido al instante)', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    const pulsada = e.piezas.reloj();
    e.avanzar(9000); // la caja no atendía
    crono.tecla(e.tecla('Enter', pulsada));
    crono.ticketPintado();
    e.avanzar(12);
    e.pintar();
    assert.deepEqual(crono.resumen().codigos.pantalla, { veces: 1, normal: 9012, lento: 9012, peor: 9012 });
  });

  it('un tiempo de escáner imposible (las teclas del código con la hora revuelta) no se anota como escáner', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    e.avanzar(70000);
    // Las teclas del código traen una hora que ya no es creíble (de hace más de un minuto): valen «ahora»…
    for (const caracter of '750123456789') crono.tecla(e.tecla(caracter, 5));
    // …y el Enter, una hora creíble pero anterior a ese «ahora»: el tecleo saldría negativo.
    crono.tecla(e.tecla('Enter', e.piezas.reloj() - 800));
    crono.ticketPintado();
    e.avanzar(10);
    e.pintar();
    const { codigos } = crono.resumen();
    assert.deepEqual(codigos.pantalla, { veces: 1, normal: 810, lento: 810, peor: 810 });
    assert.equal(codigos.escaner, null);
    e.avanzar(3000);
    e.vuelta();
    const guardado = JSON.parse(e.guardado.get(CLAVE));
    assert.deepEqual(guardado.codigos.map((fila) => fila.slice(1)), [[810, -1]]);
    assert.deepEqual(leerRegistro(e.guardado.get(CLAVE)).codigos.length, 1, 'y la fila se vuelve a leer');
  });

  it('un cobro: del pago completo al recibo mandado a imprimir, en tres tramos', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.cobroConfirmado();
    e.avanzar(70);
    crono.cobroMarca('disco');
    e.avanzar(12);
    crono.cobroMarca('recibo');
    e.avanzar(900);
    crono.cobroMarca('impreso');
    crono.cobroTermina(7);
    const { cobros } = crono.resumen();
    assert.equal(cobros.veces, 1);
    assert.equal(cobros.lineas, 7);
    assert.equal(cobros.guardar.normal, 70);
    assert.equal(cobros.recibo.normal, 12);
    assert.equal(cobros.imprimir.normal, 900);
    assert.equal(cobros.total.normal, 982);
  });

  it('un cobro que no llegó a imprimirse no se anota, y el siguiente empieza limpio', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.cobroConfirmado();
    e.avanzar(70);
    crono.cobroMarca('disco');
    crono.cobroTermina(2); // sin recibo ni impresión
    assert.equal(crono.resumen().cobros.veces, 0);

    crono.cobroConfirmado();
    e.avanzar(2500); // el equipo no pudo guardar: la venta falló y la caja no avisa al cronómetro
    crono.cobroConfirmado(); // se cobra otra vez
    e.avanzar(40);
    crono.cobroMarca('disco');
    e.avanzar(5);
    crono.cobroMarca('recibo');
    e.avanzar(300);
    crono.cobroMarca('impreso');
    crono.cobroTermina(2);
    assert.equal(crono.resumen().cobros.total.normal, 345);
  });

  it('una copia o un corte que se imprimen fuera de un cobro no cuentan, ni una marca repetida', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.cobroMarca('recibo'); // reimprimir el último ticket: no hay cobro en curso
    crono.cobroMarca('impreso');
    crono.cobroTermina(3);
    assert.equal(crono.resumen().cobros.veces, 0);

    crono.cobroConfirmado();
    e.avanzar(50);
    crono.cobroMarca('disco');
    e.avanzar(500);
    crono.cobroMarca('disco'); // repetida: vale la primera
    crono.cobroMarca('otra');
    crono.cobroMarca('recibo');
    crono.cobroMarca('impreso');
    crono.cobroTermina(1);
    assert.equal(crono.resumen().cobros.guardar.normal, 50);
  });

  it('la prueba del cajón: de mandar a imprimir a que la persona avisa que se abrió', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.pruebaEmpieza();
    e.avanzar(400);
    crono.pruebaImpresa();
    e.avanzar(1900);
    assert.deepEqual(crono.pruebaTermina(e.tecla(' ')), { total: 2300, imprimir: 400 });
    assert.deepEqual(crono.resumen().cajon.total, { veces: 1, normal: 2300, lento: 2300, peor: 2300 });
    assert.equal(crono.pruebaTermina(e.tecla(' ')), null, 'sin prueba en curso');
  });

  it('prueba del cajón: si avisó mientras el navegador todavía imprimía, vale la hora de su tecla', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.pruebaEmpieza();
    e.avanzar(300);
    const pulsada = e.piezas.reloj(); // el cajón se abrió y pulsó aquí
    e.avanzar(900); // el navegador seguía ocupado
    crono.pruebaImpresa();
    // «Mandar el recibo» no puede salir más largo que el total: el cajón se abrió antes de que la llamada volviera.
    assert.deepEqual(crono.pruebaTermina(e.tecla(' ', pulsada)), { total: 300, imprimir: 300 });
    assert.deepEqual(crono.resumen().cajon.imprimir, { veces: 1, normal: 300, lento: 300, peor: 300 });
  });

  it('prueba del cajón cancelada o sin imprimir: no se anota', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.pruebaEmpieza();
    assert.equal(crono.pruebaTermina(e.tecla(' ')), null, 'todavía no se mandó a imprimir');
    crono.pruebaEmpieza();
    crono.pruebaImpresa();
    crono.pruebaCancelada();
    assert.equal(crono.pruebaTermina(e.tecla(' ')), null);
    assert.equal(crono.resumen().cajon.veces, 0);
  });

  it('las medidas se guardan en el equipo un rato después, no en caliente, y otra carga las lee', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.cobroConfirmado();
    crono.cobroMarca('disco');
    crono.cobroMarca('recibo');
    e.avanzar(250);
    crono.cobroMarca('impreso');
    crono.cobroTermina(3);
    assert.equal(e.guardado.has(CLAVE), false, 'al terminar el cobro todavía no se escribe');
    e.avanzar(3000);
    e.vuelta();
    assert.equal(e.guardado.has(CLAVE), true);
    const otra = crearCronometro(e.piezas);
    assert.equal(otra.resumen().cobros.veces, 1);
    assert.equal(otra.resumen().cobros.imprimir.normal, 250);
  });

  it('al cerrar la ventana se guarda lo que faltaba', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    crono.guardarYa();
    assert.equal(e.guardado.has(CLAVE), false, 'sin medidas nuevas no escribe nada');
    teclear(e, crono, '750123456789', 5);
    crono.ticketPintado();
    e.pintar();
    crono.guardarYa();
    assert.equal(JSON.parse(e.guardado.get(CLAVE)).codigos.length, 1);
  });

  it('borrar empieza de nuevo, en memoria y en el equipo', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    teclear(e, crono, '750123456789', 5);
    crono.ticketPintado();
    e.pintar();
    crono.guardarYa();
    crono.borrar();
    assert.equal(e.guardado.has(CLAVE), false);
    assert.equal(crono.resumen().codigos.veces, 0);
    assert.equal(crearCronometro(e.piezas).resumen().codigos.veces, 0);
  });

  it('solo se guardan las últimas medidas de cada clase', () => {
    const e = entorno();
    const crono = crearCronometro(e.piezas);
    for (let i = 0; i < MAX_CODIGOS + 25; i += 1) {
      crono.tecla(e.tecla('Enter'));
      crono.ticketPintado();
      e.avanzar(10);
      e.pintar();
      e.vuelta();
    }
    for (let i = 0; i < MAX_CAJON + 3; i += 1) {
      crono.pruebaEmpieza();
      crono.pruebaImpresa();
      e.avanzar(100);
      crono.pruebaTermina(e.tecla(' '));
    }
    assert.equal(crono.resumen().codigos.veces, MAX_CODIGOS);
    assert.equal(crono.resumen().cajon.veces, MAX_CAJON);
  });

  it('sin almacén, o con uno que falla, la caja no se entera: mide en memoria y nada lanza', () => {
    const roto = {
      getItem() { throw new Error('sin permiso'); },
      setItem() { throw new Error('lleno'); },
      removeItem() { throw new Error('sin permiso'); },
    };
    for (const almacen of [null, roto]) {
      const e = entorno({ almacen });
      const crono = crearCronometro(e.piezas);
      teclear(e, crono, '750123456789', 5);
      crono.ticketPintado();
      e.pintar();
      e.avanzar(3000);
      e.vuelta();
      crono.guardarYa();
      assert.equal(crono.resumen().codigos.veces, 1);
      crono.borrar();
      assert.equal(crono.resumen().codigos.veces, 0);
    }
  });

  it('lo guardado estropeado no rompe nada: se empieza de cero', () => {
    const e = entorno();
    e.guardado.set(CLAVE, '{"v":1,"cobros":"x","codigos":[[1,2]],');
    const crono = crearCronometro(e.piezas);
    assert.equal(crono.resumen().cobros.veces, 0);
    crono.cobroConfirmado();
    crono.cobroMarca('disco');
    crono.cobroMarca('recibo');
    crono.cobroMarca('impreso');
    crono.cobroTermina(1);
    assert.equal(crono.resumen().cobros.veces, 1);
  });

  it('ninguna llamada lanza, se le pase lo que se le pase', () => {
    const e = entorno();
    const crono = crearCronometro({ ...e.piezas, alPintar: () => { throw new Error('sin cuadros'); }, despues: () => { throw new Error('sin temporizadores'); } });
    assert.doesNotThrow(() => {
      crono.tecla(null);
      crono.tecla(undefined);
      crono.tecla({});
      crono.tecla({ key: 5 });
      crono.tecla({ key: 'Enter' });
      crono.ticketPintado();
      crono.cobroMarca();
      crono.cobroTermina('x');
      crono.cobroConfirmado();
      crono.cobroMarca('disco');
      crono.cobroMarca('recibo');
      crono.cobroMarca('impreso');
      crono.cobroTermina(NaN);
      crono.pruebaImpresa();
      crono.pruebaTermina(null);
      crono.pruebaCancelada();
      crono.guardarYa();
      crono.borrar();
    });
  });
});
