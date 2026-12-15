import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { simbolosCode128, simbolosCode128C, modulosCode128, modulosCode128C, ZONA_SILENCIO_MODULOS } from '../../js/code128.js';

const require = createRequire(import.meta.url);
const { Code128Reader, BinaryBitmap, HybridBinarizer, RGBLuminanceSource } = require('@zxing/library');

/** Decodifica la secuencia de módulos como lo haría un escáner (ZXing). */
function decodificar(modulos, pixelesPorModulo = 3) {
  const lineaCompleta = '0'.repeat(ZONA_SILENCIO_MODULOS) + modulos + '0'.repeat(ZONA_SILENCIO_MODULOS);
  const ancho = lineaCompleta.length * pixelesPorModulo;
  const alto = 24;
  const luminancias = new Uint8ClampedArray(ancho * alto);
  for (let y = 0; y < alto; y += 1) {
    for (let x = 0; x < ancho; x += 1) luminancias[y * ancho + x] = lineaCompleta[Math.floor(x / pixelesPorModulo)] === '1' ? 0 : 255;
  }
  const imagen = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminancias, ancho, alto)));
  return new Code128Reader().decode(imagen).getText();
}

describe('Code 128 C (código del recibo)', () => {
  it('calcula el verificador módulo 103 (ejemplo de la norma)', () => {
    // 1234 → inicio C (105) + 12 + 34 → (105 + 12·1 + 34·2) % 103 = 82
    assert.deepEqual(simbolosCode128C('1234'), [105, 12, 34, 82, 106]);
  });

  it('cada símbolo mide 11 módulos y la parada 13', () => {
    const modulos = modulosCode128C('261102010042');
    assert.equal(modulos.length, 11 * 8 + 13);
    assert.ok(modulos.startsWith('11010011100')); // inicio C: 211232
    assert.ok(modulos.endsWith('1100011101011')); // parada: 2331112
  });

  it('rechaza longitudes impares o caracteres que no son dígitos', () => {
    assert.throws(() => modulosCode128C('123'));
    assert.throws(() => modulosCode128C('12a4'));
    assert.throws(() => modulosCode128C(''));
  });

  it('un escáner lee el folio del recibo', () => {
    assert.equal(decodificar(modulosCode128C('261102010042')), '261102010042');
  });

  it('todos los valores 00–99 se leen bien (tabla de patrones completa)', () => {
    for (let i = 0; i < 100; i += 4) {
      const digitos = [i, i + 1, i + 2, i + 3].map((n) => String(n % 100).padStart(2, '0')).join('');
      assert.equal(decodificar(modulosCode128C(digitos)), digitos, digitos);
    }
  });
});

describe('Code 128 de cualquier cadena de dígitos (PLU de la hoja de códigos)', () => {
  it('PLU de 4 dígitos: todo en C (inicio C, 40, 11, verificador, parada)', () => {
    // (105 + 40·1 + 11·2) % 103 = 64
    assert.deepEqual(simbolosCode128('4011'), [105, 40, 11, 64, 106]);
  });

  it('PLU de 5 dígitos: en C de dos en dos y el último en B, tras «Code B» (ISO/IEC 15417, anexo E)', () => {
    // inicio C, 94, 01, Code B (100), «1» en B (49 − 32 = 17): (105 + 94 + 1·2 + 100·3 + 17·4) % 103 = 54
    assert.deepEqual(simbolosCode128('94011'), [105, 94, 1, 100, 17, 54, 106]);
    assert.equal(modulosCode128('94011').length, 11 * 6 + 13);
  });

  it('con 1 o 3 dígitos, todo en B', () => {
    // (104 + 17 + 18·2 + 19·3) % 103 = 8
    assert.deepEqual(simbolosCode128('123'), [104, 17, 18, 19, 8, 106]);
    assert.deepEqual(simbolosCode128('7'), [104, 23, 24, 106]);
  });

  it('con un número par de dígitos es el mismo código que el del recibo', () => {
    for (const digitos of ['12', '4011', '261102010042', '0000']) {
      assert.deepEqual(simbolosCode128(digitos), simbolosCode128C(digitos), digitos);
      assert.equal(modulosCode128(digitos), modulosCode128C(digitos), digitos);
    }
  });

  it('rechaza lo vacío y lo que no son dígitos', () => {
    for (const malo of ['', 'abc', '40 11', '4011\n', null, undefined]) assert.throws(() => simbolosCode128(malo), String(malo));
  });

  it('un escáner lee lo mismo que se codificó: PLU de 4 y 5 dígitos, con ceros a la izquierda', () => {
    const muestras = ['4011', '94011', '4225', '94225', '0001', '00001', '3082', '99999', '10000', '9999'];
    for (let n = 0; n < 10000; n += 397) muestras.push(String(n).padStart(4, '0'));
    for (let n = 0; n < 100000; n += 3989) muestras.push(String(n).padStart(5, '0'));
    for (const plu of muestras) assert.equal(decodificar(modulosCode128(plu)), plu, plu);
  });

  it('un escáner lee también 1, 2, 3, 13 y 14 dígitos', () => {
    for (const digitos of ['5', '42', '123', '0074734040014', '12345678901234']) assert.equal(decodificar(modulosCode128(digitos)), digitos, digitos);
  });
});
