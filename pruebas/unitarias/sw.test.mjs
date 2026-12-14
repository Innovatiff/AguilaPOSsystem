import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

describe('service worker', () => {
  const codigo = readFileSync('sw.js', 'utf8');
  const lista = /const CASCARA = \[([\s\S]*?)\];/.exec(codigo)[1];
  const archivos = [...lista.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((r) => r !== './');

  it('todos los archivos de la cáscara existen', () => {
    const faltan = archivos.filter((ruta) => !existsSync(ruta));
    assert.deepEqual(faltan, []);
  });
  it('nunca precachea js/config.js ni sw.js', () => {
    assert.ok(!archivos.includes('js/config.js'));
    assert.ok(!archivos.includes('sw.js'));
    assert.match(codigo, /NUNCA_CACHEAR = \/\\\/js\\\/config\\\.js\$\//);
  });
  it('incluye todos los módulos de js/ salvo config, y todas las páginas', () => {
    const modulos = readdirSync('js').filter((n) => n.endsWith('.js') && !['config.js', 'config.example.js'].includes(n));
    for (const m of modulos) assert.ok(archivos.includes(`js/${m}`), `falta js/${m}`);
    const paginas = [
      ...readdirSync('.').filter((n) => n.endsWith('.html')),
      ...['gestion', 'caja', 'catalogo'].flatMap((carpeta) => readdirSync(carpeta).filter((n) => n.endsWith('.html')).map((n) => `${carpeta}/${n}`)),
    ];
    for (const p of paginas) assert.ok(archivos.includes(p), `falta ${p}`);
  });
  it('lleva la marca de versión que sella el despliegue', () => {
    assert.match(codigo, /const VERSION = '__VERSION__'/);
  });
  it('al desplegar se sella la constante de la versión (no el comentario que también la nombra)', () => {
    const carpeta = mkdtempSync(join(tmpdir(), 'sellar-sw-'));
    try {
      copyFileSync('sw.js', join(carpeta, 'sw.js'));
      const correr = () => execFileSync(process.execPath, [resolve('herramientas/sellar-sw.mjs')], {
        cwd: carpeta, env: { ...process.env, COMMIT_REF: '841b6bcf018c4b2a9d7e' }, encoding: 'utf8',
      });
      correr();
      const sellado = readFileSync(join(carpeta, 'sw.js'), 'utf8');
      assert.match(sellado, /^const VERSION = '841b6bcf018c';$/m);
      assert.doesNotMatch(sellado, /^const VERSION = '__VERSION__';$/m);
      // otra vez sobre el mismo archivo: no lo toca
      assert.match(correr(), /ya estaba sellado/);
      assert.equal(readFileSync(join(carpeta, 'sw.js'), 'utf8'), sellado);
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
  });
});
