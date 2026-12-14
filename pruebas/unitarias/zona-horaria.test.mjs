import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ZONA_TIENDA, desfaseZona, zonaDistinta, avisoZona } from '../../js/zona-horaria.js';
import { cargarIngles, fijarIdioma } from '../../js/idioma.js';

// 11 de diciembre de 2026, 15:18 en Ontario (la apertura del turno con el recibo de las 12:18).
const APERTURA = new Date(Date.UTC(2026, 11, 11, 20, 18));
const VERANO = new Date(Date.UTC(2026, 6, 15, 16, 0));
const como = (zona) => (fecha) => desfaseZona(zona, fecha);

describe('zona horaria de la computadora (js/zona-horaria.js)', () => {
  it('sabe cuánto va cada zona respecto a UTC, con horario de verano', () => {
    assert.equal(ZONA_TIENDA, 'America/Toronto');
    assert.equal(desfaseZona('America/Toronto', APERTURA), -300);
    assert.equal(desfaseZona('America/Toronto', VERANO), -240);
    assert.equal(desfaseZona('America/Los_Angeles', APERTURA), -480);
    assert.equal(desfaseZona('UTC', APERTURA), 0);
  });

  it('una computadora con la hora del Este no recibe aviso', () => {
    for (const zona of ['America/Toronto', 'America/New_York', 'America/Detroit']) {
      assert.equal(zonaDistinta({ fecha: APERTURA, desfaseLocal: como(zona), zona }), null, zona);
      assert.equal(zonaDistinta({ fecha: VERANO, desfaseLocal: como(zona), zona }), null, zona);
    }
  });

  it('con la del Pacífico avisa que va tres horas atrás', () => {
    assert.deepEqual(zonaDistinta({ fecha: APERTURA, desfaseLocal: como('America/Los_Angeles'), zona: 'America/Los_Angeles' }), { zona: 'America/Los_Angeles', horas: -3 });
    assert.deepEqual(zonaDistinta({ fecha: APERTURA, desfaseLocal: como('America/Halifax'), zona: 'America/Halifax' }), { zona: 'America/Halifax', horas: 1 });
  });

  it('una zona sin horario de verano también avisa, aunque hoy coincida la hora', () => {
    assert.deepEqual(zonaDistinta({ fecha: APERTURA, desfaseLocal: como('America/Bogota'), zona: 'America/Bogota' }), { zona: 'America/Bogota', horas: 0 });
  });

  it('el aviso dice cuánto va la computadora y cómo arreglarlo, en español y en inglés', async () => {
    assert.equal(avisoZona(null), null);
    const pacifico = avisoZona({ zona: 'America/Los_Angeles', horas: -3 });
    assert.match(pacifico, /^La hora de esta computadora no es la de Ontario \(America\/Los_Angeles\): va 3 h atrás\. .*hora del Este \(Toronto\)/);
    assert.match(avisoZona({ zona: 'America/Halifax', horas: 1 }), /va 1 h adelante/);
    assert.match(avisoZona({ zona: 'America/St_Johns', horas: 1.5 }), /va 1\.5 h adelante/);
    assert.match(avisoZona({ zona: 'America/Bogota', horas: 0 }), /no sigue el horario de verano de Ontario/);
    assert.match(avisoZona({ zona: null, horas: -3 }), /\(desconocida\)/);
    await cargarIngles();
    fijarIdioma('en');
    try {
      assert.match(avisoZona({ zona: 'America/Los_Angeles', horas: -3 }), /^This computer is not on Ontario time \(America\/Los_Angeles\): it is 3 h behind\. .*Eastern Time \(Toronto\)/);
    } finally {
      fijarIdioma(null);
    }
  });

  it('con la zona real de la computadora (TZ del sistema)', () => {
    const modulo = new URL('../../js/zona-horaria.js', import.meta.url).href;
    const correr = (tz) => {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e',
        `import { zonaDistinta } from '${modulo}'; console.log(JSON.stringify(zonaDistinta({ fecha: new Date(${APERTURA.getTime()}) })));`,
      ], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    assert.deepEqual(correr('America/Los_Angeles'), { zona: 'America/Los_Angeles', horas: -3 });
    assert.equal(correr('America/Toronto'), null);
  });
});
