/**
 * Báscula falsa: un puerto serial que, abierto a 9600 7E1 (NCI), contesta a «W» CR
 * con lo que marque window.__bascula ({ peso, unidad, estado: b1 b2 }), como la
 * Kilotech en ECR TYPE 5. A 8N1 (CAS) no contesta. Corre en la página (addInitScript).
 */
function basculaFalsa() {
  const b = { peso: '0.000', unidad: 'LB', estado: '20', responde: true, cancelar: false, desconectada: false, olvidada: false, aperturas: [], preguntas: 0 };
  window.__bascula = b;
  const PERMISO = '__bascula_permitido';
  const permitido = () => {
    try {
      return localStorage.getItem(PERMISO) === '1';
    } catch {
      return false;
    }
  };
  const serial = new EventTarget();
  const nuevoPuerto = () => {
    let controlador = null;
    let opciones = null;
    const puerto = {
      readable: null,
      writable: null,
      getInfo: () => ({ usbVendorId: 0x067b, usbProductId: 0x2303 }), // adaptador USB-serial
      async open(o) {
        if (puerto.readable) throw new DOMException('The port is already open.', 'InvalidStateError');
        if (b.desconectada) throw new DOMException('Failed to open serial port.', 'NetworkError');
        opciones = { ...o };
        b.aperturas.push(`${o.baudRate} ${o.dataBits}${o.parity[0].toUpperCase()}${o.stopBits}`);
        puerto.readable = new ReadableStream({ start(c) { controlador = c; } });
        puerto.writable = new WritableStream({
          write(trozo) {
            if (!String.fromCharCode(...trozo).includes('W\r')) return; // CAS (ENQ, DC1): esta báscula no lo habla
            b.preguntas += 1;
            if (!b.responde || opciones.dataBits !== 7 || opciones.parity !== 'even') return;
            const respuesta = new TextEncoder().encode(`\n${b.peso.padStart(7)} ${b.unidad}\r\n${b.estado}\r\x03`);
            setTimeout(() => {
              try {
                controlador?.enqueue(respuesta);
              } catch {
                // ya cerrado
              }
            }, 15);
          },
        });
      },
      async close() {
        puerto.readable = null;
        puerto.writable = null;
        controlador = null;
      },
      async forget() {
        b.olvidada = true;
        try {
          localStorage.removeItem(PERMISO);
        } catch {
          // sin almacenamiento
        }
      },
      perder() {
        try {
          controlador?.error(new DOMException('The device has been lost.', 'NetworkError'));
        } catch {
          // ya cerrado
        }
        puerto.readable = null;
        puerto.writable = null;
        controlador = null;
      },
    };
    return puerto;
  };
  let puerto = nuevoPuerto();
  serial.requestPort = async () => {
    if (b.cancelar) throw new DOMException('No port selected by the user.', 'NotFoundError');
    try {
      localStorage.setItem(PERMISO, '1');
    } catch {
      // sin almacenamiento
    }
    return puerto;
  };
  serial.getPorts = async () => (permitido() && !b.desconectada ? [puerto] : []);
  const avisar = (tipo, p) => {
    const evento = new Event(tipo);
    Object.defineProperty(evento, 'port', { value: p });
    serial.dispatchEvent(evento);
  };
  window.__desconectarBascula = () => {
    b.desconectada = true;
    puerto.perder();
    avisar('disconnect', puerto);
  };
  // Al volver a conectar el adaptador, Chrome da otro objeto de puerto (mismo USB).
  window.__conectarBascula = () => {
    b.desconectada = false;
    puerto = nuevoPuerto();
    avisar('connect', puerto);
  };
  Object.defineProperty(navigator, 'serial', { configurable: true, value: serial });
}

module.exports = { basculaFalsa };
