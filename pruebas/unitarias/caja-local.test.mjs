import assert from 'node:assert/strict';

/** Un localStorage de mentira (el módulo solo usa getItem, setItem, removeItem, key y length). */
function almacenFalso({ lleno = false } = {}) {
  const datos = new Map();
  return {
    datos,
    getItem: (clave) => (datos.has(clave) ? datos.get(clave) : null),
    setItem: (clave, valor) => {
      if (lleno) throw new Error('QuotaExceededError');
      datos.set(clave, String(valor));
    },
    removeItem: (clave) => { datos.delete(clave); },
    key: (i) => [...datos.keys()][i] ?? null,
    get length() { return datos.size; },
  };
}

describe('lo que la caja guarda en el equipo', () => {
  let local;
  before(async () => {
    globalThis.localStorage = almacenFalso();
    local = await import('../../js/caja-local.js');
  });
  beforeEach(() => {
    globalThis.localStorage = almacenFalso();
  });
  after(() => {
    delete globalThis.localStorage;
  });

  describe('consecutivo de tickets del día', () => {
    it('empieza en 1, sube de uno en uno y no se consume al consultarlo', () => {
      assert.equal(local.proximoNumero('c1', '2026-12-18'), 1);
      assert.equal(local.proximoNumero('c1', '2026-12-18'), 1);
      assert.equal(local.tomarNumero('c1', '2026-12-18'), 1);
      assert.equal(local.tomarNumero('c1', '2026-12-18'), 2);
      assert.equal(local.proximoNumero('c1', '2026-12-18'), 3);
    });
    it('cada caja y cada día llevan el suyo; al cambiar de día se borra el contador viejo de esa caja', () => {
      local.tomarNumero('c1', '2026-12-17');
      local.tomarNumero('c1', '2026-12-17');
      local.tomarNumero('c2', '2026-12-17');
      assert.equal(local.tomarNumero('c1', '2026-12-18'), 1);
      assert.equal(globalThis.localStorage.getItem('aguila.pos.folio.c1.2026-12-17'), null);
      assert.equal(globalThis.localStorage.getItem('aguila.pos.folio.c2.2026-12-17'), '1');
    });
    it('asegurarNumero: tras un apagón el contador no se queda por detrás de lo ya vendido', () => {
      local.tomarNumero('c1', '2026-12-18'); // el equipo solo alcanzó a guardar el 1…
      local.asegurarNumero('c1', '2026-12-18', 5); // …pero el turno ya tiene el ticket 5
      assert.equal(local.tomarNumero('c1', '2026-12-18'), 6);
    });
    it('asegurarNumero nunca baja el contador, ni acepta algo que no sea un entero', () => {
      for (let i = 0; i < 7; i += 1) local.tomarNumero('c1', '2026-12-18');
      local.asegurarNumero('c1', '2026-12-18', 3);
      local.asegurarNumero('c1', '2026-12-18', 7);
      local.asegurarNumero('c1', '2026-12-18', undefined);
      local.asegurarNumero('c1', '2026-12-18', 9.5);
      local.asegurarNumero('c1', '2026-12-18', '12');
      assert.equal(local.proximoNumero('c1', '2026-12-18'), 8);
    });
    it('asegurarNumero no toca los contadores de otros días ni de otras cajas', () => {
      local.tomarNumero('c2', '2026-12-18');
      local.asegurarNumero('c1', '2026-12-18', 4);
      assert.equal(local.proximoNumero('c2', '2026-12-18'), 2);
      assert.equal(local.proximoNumero('c1', '2026-12-19'), 1);
      assert.equal(local.proximoNumero('c1', '2026-12-18'), 5);
    });
  });

  describe('salidas de existencias por enviar', () => {
    const salida = (venta) => ({ venta, usuario: 'c100123', tienda: 'talbot', tipo: 'venta', cuando: 1, movimientos: [{ producto: 'p-tajin', linea: 0, cantidad: 1 }] });
    it('vacía si no hay nada o si lo guardado no es una lista', () => {
      assert.deepEqual(local.leerSalidas('c1'), []);
      globalThis.localStorage.setItem('aguila.pos.salidas.c1', '{"roto":true}');
      assert.deepEqual(local.leerSalidas('c1'), []);
      globalThis.localStorage.setItem('aguila.pos.salidas.c1', 'esto no es JSON');
      assert.deepEqual(local.leerSalidas('c1'), []);
    });
    it('se guardan y se leen por caja; la lista vacía borra la clave', () => {
      assert.equal(local.guardarSalidas('c1', [salida('v1'), salida('v2')]), true);
      assert.deepEqual(local.leerSalidas('c1').map((s) => s.venta), ['v1', 'v2']);
      assert.deepEqual(local.leerSalidas('c2'), []);
      assert.equal(local.guardarSalidas('c1', []), true);
      assert.equal(globalThis.localStorage.getItem('aguila.pos.salidas.c1'), null);
    });
    it('con la lista llena se quedan las más recientes', () => {
      const muchas = Array.from({ length: local.MAXIMO_SALIDAS + 3 }, (_, i) => salida(`v${i}`));
      local.guardarSalidas('c1', muchas);
      const guardadas = local.leerSalidas('c1');
      assert.equal(guardadas.length, local.MAXIMO_SALIDAS);
      assert.equal(guardadas[0].venta, 'v3');
      assert.equal(guardadas.at(-1).venta, `v${local.MAXIMO_SALIDAS + 2}`);
    });
    it('si el equipo no deja guardar lo dice (la caja sigue vendiendo: lo manda desde la memoria)', () => {
      globalThis.localStorage = almacenFalso({ lleno: true });
      assert.equal(local.guardarSalidas('c1', [salida('v1')]), false);
      assert.deepEqual(local.leerSalidas('c1'), []);
    });
  });

  describe('sin almacenamiento', () => {
    it('nada truena: leer da el valor por defecto y guardar dice que no pudo', () => {
      delete globalThis.localStorage;
      assert.equal(local.leer('caja', 'nada'), 'nada');
      assert.equal(local.guardar('caja', { id: 'c1' }), false);
      assert.equal(local.tomarNumero('c1', '2026-12-18'), 1);
      local.asegurarNumero('c1', '2026-12-18', 4);
      local.borrar('caja');
    });
  });
});
