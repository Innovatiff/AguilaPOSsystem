import assert from 'node:assert/strict';
import {
  PROTOCOLOS,
  PESO_MINIMO,
  milesimasDesdeNumero,
  interpretarNCI,
  interpretarCAS,
  estadoLectura,
  crearDetector,
  describirBascula,
  crearBascula,
} from '../../js/bascula.js';

const CLAVE = 'aguila.caja.bascula';

/** Respuesta NCI (ECR TYPE 5) como la manda la báscula, sin el ETX. */
const nci = (peso, estado = '00', unidad = 'LB') => (peso === null ? `\n${estado}\r` : `\n${peso} ${unidad}\r\n${estado}\r`);

/** Trama CAS (ECR TYPE 6) completa. */
function cas({ sta = 'S', signo = ' ', peso = ' 1.234', unidad = 'lb' } = {}) {
  const cuerpo = `${sta}${signo}${peso}${unidad}`;
  const bytes = [...cuerpo].map((c) => c.charCodeAt(0));
  const bcc = bytes.reduce((a, b) => a ^ b, 0);
  return [0x01, 0x02, ...bytes, bcc, 0x03, 0x04];
}

const lectura = (milesimas, extra = {}) => ({ milesimas, unidad: 'lb', estable: true, cero: milesimas === 0, bajoCero: false, sobrecarga: false, ...extra });

describe('báscula (js/bascula.js)', () => {
  describe('lo que contesta la báscula', () => {
    it('número → milésimas, redondeando el cuarto decimal', () => {
      assert.equal(milesimasDesdeNumero('1.234'), 1234);
      assert.equal(milesimasDesdeNumero(' 01.25'), 1250);
      assert.equal(milesimasDesdeNumero('6'), 6000);
      assert.equal(milesimasDesdeNumero('.5'), 500);
      assert.equal(milesimasDesdeNumero('1.2345'), 1235);
      assert.equal(milesimasDesdeNumero('1.2344'), 1234);
      assert.equal(milesimasDesdeNumero(''), null);
      assert.equal(milesimasDesdeNumero('abc'), null);
      assert.equal(milesimasDesdeNumero('1.2.3'), null);
    });

    it('NCI (TYPE 5 y TYPE 4): peso, unidad y los dos caracteres de estado', () => {
      assert.deepEqual(interpretarNCI(nci(' 1.234')), lectura(1234, { cero: false }));
      assert.deepEqual(interpretarNCI('\n01.25 LB\r\nS 00\r'), lectura(1250, { cero: false }), 'TYPE 4 manda «S» antes del estado');
      assert.deepEqual(interpretarNCI(nci('0.000', '20')), lectura(0, { cero: true }));
      assert.equal(interpretarNCI(nci('12.005', '10')).estable, false, 'b1 bit 0: en movimiento');
      assert.deepEqual(interpretarNCI(nci(null, '10')), { milesimas: null, unidad: null, estable: false, cero: false, bajoCero: false, sobrecarga: false }, 'en movimiento puede mandar solo el estado');
      assert.equal(interpretarNCI(nci('0.010', '01')).bajoCero, true, 'b2 bit 0: bajo cero');
      assert.equal(interpretarNCI(nci('^^^^^^', '02')).sobrecarga, true, 'b2 bit 1: sobrecarga');
      assert.equal(interpretarNCI(nci('2.50', '00', 'KG')).unidad, 'kg');
      assert.equal(interpretarNCI('\n1 LB 2.5 OZ\r\n00\r').unidad, 'oz', 'otro formato: sin peso, pero con unidad');
      assert.equal(interpretarNCI('\n-0.010 LB\r\n01\r').milesimas, -10);
      assert.equal(interpretarNCI('hola'), null);
      assert.equal(interpretarNCI(''), null);
      assert.equal(interpretarNCI('\n1.234 LB\r\nZZ\r'), null, 'el estado va de «0» a «?»');
    });

    it('CAS (TYPE 6): estable o no, signo, sobrecarga y unidad', () => {
      assert.deepEqual(interpretarCAS(cas()), lectura(1234, { cero: false }));
      assert.equal(interpretarCAS(cas({ sta: 'U' })).estable, false);
      const negativa = interpretarCAS(cas({ signo: '-', peso: ' 0.010' }));
      assert.equal(negativa.milesimas, -10);
      assert.equal(negativa.bajoCero, true);
      assert.equal(interpretarCAS(cas({ signo: 'F', peso: 'FFFFFF' })).sobrecarga, true);
      assert.equal(interpretarCAS(cas({ peso: ' 0.000', unidad: 'kg' })).unidad, 'kg');
      assert.equal(interpretarCAS([0xff, 0x00, ...cas()]).milesimas, 1234, 'basura antes de la trama');
      assert.equal(interpretarCAS(cas({ peso: '001234' })), null, 'sin punto decimal no se sabe cuánto es');
      assert.equal(interpretarCAS(cas({ sta: 'X' })), null);
      assert.equal(interpretarCAS(cas().slice(0, 10)), null, 'trama incompleta');
    });

    it('estado de una lectura: solo «peso» si es estable, en libras y de 0.010 lb o más', () => {
      assert.equal(PESO_MINIMO, 10);
      assert.equal(estadoLectura(lectura(1234)), 'peso');
      assert.equal(estadoLectura(lectura(PESO_MINIMO)), 'peso');
      assert.equal(estadoLectura(lectura(PESO_MINIMO - 1)), 'cero', 'una hoja en el plato no es una venta');
      assert.equal(estadoLectura(lectura(0)), 'cero');
      assert.equal(estadoLectura(lectura(1234, { estable: false })), 'movimiento');
      assert.equal(estadoLectura(lectura(1234, { unidad: 'kg' })), 'unidad');
      assert.equal(estadoLectura(lectura(0, { unidad: 'kg' })), 'unidad', 'en cero también avisa que no está en libras');
      assert.equal(estadoLectura(lectura(null, { unidad: 'oz' })), 'unidad');
      assert.equal(estadoLectura(lectura(-10, { bajoCero: true })), 'bajo-cero');
      assert.equal(estadoLectura(lectura(null, { sobrecarga: true })), 'sobrecarga');
      assert.equal(estadoLectura(lectura(null, { unidad: null })), 'error');
      assert.equal(estadoLectura(null), 'error');
    });
  });

  describe('cuándo se toma el peso', () => {
    it('con dos lecturas seguidas estables e iguales', () => {
      const d = crearDetector();
      assert.equal(d.empujar(lectura(1200, { estable: false })), null);
      assert.equal(d.empujar(lectura(1234)), null, 'la primera estable todavía no');
      assert.equal(d.empujar(lectura(1236)), null, 'cambió: vuelve a contar');
      assert.equal(d.empujar(lectura(1236)), 1236);
      assert.equal(d.empujar(lectura(1236)), 1236, 'sigue lista mientras no se tome');
      assert.equal(d.empujar(lectura(1236, { estable: false })), null);
    });

    it('después de tomar un peso, el siguiente solo cuando la báscula vuelve a cero', () => {
      const d = crearDetector();
      d.empujar(lectura(1500));
      assert.equal(d.empujar(lectura(1500)), 1500);
      d.tomado();
      assert.equal(d.esperaCero, true);
      assert.equal(d.empujar(lectura(1500)), null, 'el mismo producto no se cobra dos veces');
      assert.equal(d.estable, 1500, 'pero sigue estable, para volver a pesar la misma línea');
      assert.equal(d.empujar(lectura(2100)), null, 'tampoco si le agregan más sin retirarlo');
      assert.equal(d.empujar(lectura(2100)), null);
      d.empujar(lectura(0));
      assert.equal(d.esperaCero, false);
      d.empujar(lectura(800));
      assert.equal(d.empujar(lectura(800)), 800);
    });

    it('quitar el producto cuenta aunque la báscula todavía se mueva o quede casi en cero', () => {
      const d = crearDetector();
      d.empujar(lectura(900));
      d.empujar(lectura(900));
      d.tomado();
      d.empujar(lectura(4, { estable: false, cero: false }));
      assert.equal(d.esperaCero, false);
    });

    it('una báscula en kilos no da peso', () => {
      const d = crearDetector();
      d.empujar(lectura(500, { unidad: 'kg' }));
      assert.equal(d.empujar(lectura(500, { unidad: 'kg' })), null);
    });
  });

  describe('qué ve la cajera', () => {
    it('estado de la conexión', () => {
      assert.equal(describirBascula('sin-soporte', null).tipo, 'error');
      assert.match(describirBascula('sin-soporte', null).texto, /Chrome/);
      assert.match(describirBascula('apagada', null).texto, /No hay báscula/);
      assert.match(describirBascula('sin-respuesta', null).texto, /ECR TYPE 5/);
      assert.match(describirBascula('desconectada', null).texto, /desconectó/);
      assert.match(describirBascula('ocupada', null).texto, /otros programas/);
    });

    it('lo que marca la báscula', () => {
      assert.deepEqual(describirBascula('lista', lectura(0)), { texto: 'Esperando peso: pon el producto en la báscula.', tipo: 'info' });
      assert.match(describirBascula('lista', lectura(1234, { estable: false })).texto, /estabilice/);
      assert.equal(describirBascula('lista', lectura(1234)).tipo, 'ok');
      assert.deepEqual(describirBascula('lista', lectura(1234), { esperaCero: true }), { texto: 'Retira el producto anterior de la báscula.', tipo: 'aviso' });
      assert.match(describirBascula('lista', lectura(500, { unidad: 'kg' })).texto, /está en kg: cámbiala a libras/);
      assert.match(describirBascula('lista', lectura(-10, { bajoCero: true })).texto, /ZERO/);
      assert.match(describirBascula('lista', lectura(null, { sobrecarga: true })).texto, /Demasiado peso/);
    });
  });

  describe('conexión por Web Serial (puerto simulado)', () => {
    /** Báscula simulada detrás de un puerto serial: contesta como la Kilotech en NCI o CAS. */
    function crearPuerto({ protocolo = 'nci', info = { usbVendorId: 0x067b, usbProductId: 0x2303 } } = {}) {
      const p = {
        protocolo,
        peso: '0.000',
        estado: '20',
        unidad: 'LB',
        responde: true,
        ocupado: false,
        abierto: false,
        opciones: null,
        olvidado: false,
        readable: null,
        writable: null,
        recibido: [],
        getInfo: () => info,
        async open(opciones) {
          if (p.abierto) throw new DOMException('El puerto ya está abierto.', 'InvalidStateError');
          if (p.ocupado) throw new DOMException('Failed to open serial port.', 'NetworkError');
          p.abierto = true;
          p.opciones = opciones;
          let controlador;
          p.readable = new ReadableStream({ start(c) { controlador = c; } });
          p.enviar = (bytes) => {
            try {
              controlador.enqueue(new Uint8Array(bytes));
            } catch {
              // cerrado
            }
          };
          p.perder = () => controlador.error(new DOMException('The device has been lost.', 'NetworkError'));
          p.writable = new WritableStream({ write(trozo) { p.recibir(Array.from(trozo)); } });
        },
        async close() {
          if (p.readable?.locked || p.writable?.locked) throw new TypeError('Los flujos están bloqueados.');
          p.abierto = false;
          p.readable = null;
          p.writable = null;
        },
        async forget() {
          p.olvidado = true;
        },
        recibir(bytes) {
          p.recibido.push(...bytes);
          if (!p.responde) return;
          const o = p.opciones;
          const enNCI = o.dataBits === 7 && o.parity === 'even';
          const enCAS = o.dataBits === 8 && o.parity === 'none';
          const contestar = (respuesta) => setTimeout(() => p.abierto && p.enviar(respuesta), 2);
          if (p.protocolo === 'nci' && enNCI && bytes.includes(0x0d)) {
            const texto = `${nci(p.peso, p.estado, p.unidad)}\x03`;
            contestar([...texto].map((c) => c.charCodeAt(0)));
          }
          if (p.protocolo === 'cas' && enCAS && bytes.includes(0x05)) contestar([0x06]);
          if (p.protocolo === 'cas' && enCAS && bytes.includes(0x11)) {
            const enMovimiento = p.estado[0] === '1';
            contestar(cas({ sta: enMovimiento ? 'U' : 'S', peso: p.peso.padStart(6, ' '), unidad: p.unidad.toLowerCase() }));
          }
        },
        /** Se quita el cable: el flujo falla y readable queda en null, como en Chrome. */
        desconectar(serial) {
          p.perder();
          p.readable = null;
          p.writable = null;
          p.abierto = false;
          serial.emitir('disconnect', p);
        },
      };
      return p;
    }

    function crearSerial(puertos = []) {
      const oyentes = { connect: new Set(), disconnect: new Set() };
      return {
        puertos,
        elegido: null,
        async requestPort() {
          if (!this.elegido) throw new DOMException('No port selected by the user.', 'NotFoundError');
          if (!this.puertos.includes(this.elegido)) this.puertos.push(this.elegido);
          return this.elegido;
        },
        async getPorts() {
          return [...this.puertos];
        },
        addEventListener(tipo, fn) {
          oyentes[tipo].add(fn);
        },
        emitir(tipo, puerto) {
          for (const fn of oyentes[tipo]) fn({ target: puerto });
        },
      };
    }

    function crearAlmacen(inicial = {}) {
      const datos = new Map(Object.entries(inicial));
      return {
        getItem: (k) => (datos.has(k) ? datos.get(k) : null),
        setItem: (k, v) => datos.set(k, String(v)),
        removeItem: (k) => datos.delete(k),
      };
    }

    async function esperarQue(condicion, mensaje, ms = 3000) {
      const limite = Date.now() + ms;
      while (!condicion()) {
        if (Date.now() > limite) throw new Error(`Tiempo agotado: ${mensaje}`);
        await new Promise((r) => { setTimeout(r, 5); });
      }
    }

    const rapida = (extra) => crearBascula({ intervaloMs: 10, esperaMs: 60, ...extra });
    const abiertas = [];
    function nueva(extra) {
      const b = rapida(extra);
      abiertas.push(b);
      return b;
    }
    afterEach(async () => {
      for (const b of abiertas.splice(0)) await b.cerrar();
    });

    it('sin Web Serial (Safari, Firefox): «sin soporte», y elegir lo explica', async () => {
      const b = nueva({ serial: null, almacen: crearAlmacen() });
      assert.equal(b.estado, 'sin-soporte');
      assert.equal(b.configurada, false);
      await assert.rejects(b.elegir(), (e) => e.code === 'bascula/sin-soporte');
    });

    it('sin báscula elegida: «apagada»; si la cajera cierra la lista de puertos, «cancelado»', async () => {
      const serial = crearSerial();
      const b = nueva({ serial, almacen: crearAlmacen() });
      await b.iniciar();
      assert.equal(b.estado, 'apagada');
      assert.equal(await b.elegir(), 'cancelado');
      assert.equal(b.estado, 'apagada');
    });

    it('elegir el puerto: detecta NCI a 9600 7E1, guarda la báscula y toma el peso', async () => {
      const almacen = crearAlmacen();
      const puerto = crearPuerto();
      const serial = crearSerial();
      serial.elegido = puerto;
      const b = nueva({ serial, almacen });
      const avisos = [];
      b.suscribir((x) => avisos.push(x.estado));
      assert.equal(await b.elegir(), 'lista');
      assert.deepEqual(puerto.opciones, { ...PROTOCOLOS.nci.serial });
      assert.deepEqual(JSON.parse(almacen.getItem(CLAVE)), { protocolo: 'nci', usbVendorId: 0x067b, usbProductId: 0x2303 });
      assert.equal(b.configurada, true);
      assert.equal(b.protocolo, 'nci');
      assert.equal(b.estado, 'lista');
      assert.ok(avisos.includes('lista'));
      assert.equal(String.fromCharCode(...puerto.recibido.slice(0, 2)), 'W\r', 'pregunta con «W» CR');
      assert.equal(estadoLectura(b.lectura), 'cero');

      puerto.peso = '1.234';
      puerto.estado = '10'; // en movimiento
      await esperarQue(() => estadoLectura(b.lectura) === 'movimiento', 'lectura en movimiento');
      assert.equal(b.candidato, null);
      puerto.estado = '00';
      await esperarQue(() => b.candidato === 1234, 'peso estable');
      b.tomado();
      assert.equal(b.candidato, null);
      assert.equal(b.esperaCero, true);
      assert.equal(b.estable, 1234);
      puerto.peso = '0.000';
      puerto.estado = '20';
      await esperarQue(() => !b.esperaCero, 'vuelve a cero');
      puerto.peso = '2.500';
      puerto.estado = '00';
      await esperarQue(() => b.candidato === 2500, 'segundo producto');
    });

    it('una báscula en CAS (TYPE 6) se detecta a 9600 8N1', async () => {
      const almacen = crearAlmacen();
      const puerto = crearPuerto({ protocolo: 'cas' });
      const serial = crearSerial();
      serial.elegido = puerto;
      const b = nueva({ serial, almacen });
      assert.equal(await b.elegir(), 'lista');
      assert.equal(b.protocolo, 'cas');
      assert.deepEqual(puerto.opciones, { ...PROTOCOLOS.cas.serial });
      puerto.peso = '0.750';
      puerto.estado = '00';
      await esperarQue(() => b.candidato === 750, 'peso CAS');
    });

    it('si el puerto elegido no contesta, no se guarda', async () => {
      const almacen = crearAlmacen();
      const puerto = crearPuerto();
      puerto.responde = false;
      const serial = crearSerial();
      serial.elegido = puerto;
      const b = nueva({ serial, almacen });
      assert.equal(await b.elegir(), 'sin-respuesta');
      assert.equal(almacen.getItem(CLAVE), null);
      assert.equal(b.estado, 'apagada');
      assert.equal(puerto.abierto, false, 'deja el puerto cerrado');
    });

    it('puerto ocupado por otro programa: «ocupada»', async () => {
      const puerto = crearPuerto();
      puerto.ocupado = true;
      const serial = crearSerial();
      serial.elegido = puerto;
      const b = nueva({ serial, almacen: crearAlmacen() });
      await assert.rejects(b.elegir(), (e) => e.code === 'bascula/ocupada');
      assert.equal(b.estado, 'ocupada');
    });

    it('al abrir la caja se conecta sola con la báscula guardada', async () => {
      const puerto = crearPuerto();
      const serial = crearSerial([crearPuerto({ info: { usbVendorId: 1, usbProductId: 2 } }), puerto]);
      const almacen = crearAlmacen({ [CLAVE]: JSON.stringify({ protocolo: 'nci', usbVendorId: 0x067b, usbProductId: 0x2303 }) });
      const b = nueva({ serial, almacen });
      assert.equal(b.estado, 'conectando');
      await b.iniciar();
      assert.equal(b.estado, 'lista');
      assert.equal(puerto.abierto, true, 'abrió el puerto de la báscula, no el otro');
    });

    it('si se quita el cable: «desconectada»; al volver a conectarlo, sigue sola', async () => {
      const puerto = crearPuerto();
      const serial = crearSerial([puerto]);
      const almacen = crearAlmacen({ [CLAVE]: JSON.stringify({ protocolo: 'nci', usbVendorId: 0x067b, usbProductId: 0x2303 }) });
      const b = nueva({ serial, almacen });
      await b.iniciar();
      assert.equal(b.estado, 'lista');
      puerto.desconectar(serial);
      await esperarQue(() => b.estado === 'desconectada', 'desconectada');
      assert.equal(b.lectura, null);
      serial.emitir('connect', puerto);
      await esperarQue(() => b.estado === 'lista', 'reconectada');
    });

    it('si la báscula deja de contestar: «sin respuesta»; cuando vuelve, «lista»', async () => {
      const puerto = crearPuerto();
      const serial = crearSerial([puerto]);
      const almacen = crearAlmacen({ [CLAVE]: JSON.stringify({ protocolo: 'nci', usbVendorId: 0x067b, usbProductId: 0x2303 }) });
      const b = nueva({ serial, almacen });
      await b.iniciar();
      puerto.responde = false;
      await esperarQue(() => b.estado === 'sin-respuesta', 'sin respuesta');
      assert.equal(b.candidato, null);
      puerto.responde = true;
      await esperarQue(() => b.estado === 'lista', 'contesta otra vez');
    });

    it('báscula apagada al abrir la caja: espera con el puerto abierto y sigue cuando la encienden', async () => {
      const puerto = crearPuerto();
      puerto.responde = false;
      const serial = crearSerial([puerto]);
      const almacen = crearAlmacen({ [CLAVE]: JSON.stringify({ protocolo: 'nci', usbVendorId: 0x067b, usbProductId: 0x2303 }) });
      const b = nueva({ serial, almacen });
      await b.iniciar();
      assert.equal(b.estado, 'sin-respuesta');
      puerto.responde = true;
      await esperarQue(() => b.estado === 'lista', 'la encendieron');
    });

    it('olvidar: cierra el puerto, borra la báscula de esta computadora y suelta el permiso', async () => {
      const puerto = crearPuerto();
      const serial = crearSerial([puerto]);
      const almacen = crearAlmacen({ [CLAVE]: JSON.stringify({ protocolo: 'nci', usbVendorId: 0x067b, usbProductId: 0x2303 }) });
      const b = nueva({ serial, almacen });
      await b.iniciar();
      await b.olvidar();
      assert.equal(b.estado, 'apagada');
      assert.equal(b.configurada, false);
      assert.equal(almacen.getItem(CLAVE), null);
      assert.equal(puerto.abierto, false);
      assert.equal(puerto.olvidado, true);
    });
  });
});
