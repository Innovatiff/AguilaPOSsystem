import assert from 'node:assert/strict';
import {
  tokensBusqueda, normalizarTexto, prepararConsulta, validarProducto, armarProducto,
  fechaISOLocal, idHistorialPrecio, pareceUPC, CAMPOS_PRODUCTO,
} from '../../js/esquema.js';

const productoValido = () => ({
  ...armarProducto({ upc: '633148100013', nombre: 'CLASICO', marca: 'TAJIN', presentacion: '142g', precioCentavos: 499, unidadVenta: 'pieza', claseFiscal: 'gravado', tiendas: ['talbot'] }, 'ana@aguila.test'),
  creadoEn: { seconds: 1 }, actualizadoEn: { seconds: 1 },
});

describe('normalizarTexto', () => {
  it('quita acentos y la eñe, pasa a minúsculas y colapsa espacios', () => {
    assert.equal(normalizarTexto('  Piña   COLADA Ándale '), 'pina colada andale');
  });
});

describe('tokensBusqueda', () => {
  it('genera todos los prefijos de 3 o más letras de cada palabra de nombre y marca', () => {
    assert.deepEqual(tokensBusqueda('Salsa Verde', 'La Costeña'), [
      'cos', 'cost', 'coste', 'costen', 'costena',
      'sal', 'sals', 'salsa',
      'ver', 'verd', 'verde',
    ]);
  });
  it('ignora palabras de menos de 3 letras y no repite tokens', () => {
    assert.deepEqual(tokensBusqueda('de la', null), []);
    assert.deepEqual(tokensBusqueda('Tajin', 'TAJIN'), ['taj', 'taji', 'tajin']);
  });
});

describe('prepararConsulta', () => {
  it('usa el término más largo para array-contains y deja el resto para filtrar', () => {
    assert.deepEqual(prepararConsulta('sal verde'), { termino: 'verde', resto: ['sal'] });
    assert.deepEqual(prepararConsulta('de'), { termino: null, resto: [] });
  });
});

describe('pareceUPC', () => {
  it('reconoce lo que teclea el escáner', () => {
    assert.equal(pareceUPC('633148100013'), true);
    assert.equal(pareceUPC('0633148100013'), true);
    assert.equal(pareceUPC('tajin'), false);
    assert.equal(pareceUPC('04252614'), true); // UPC-E de los artículos chicos
    assert.equal(pareceUPC('75012342'), true); // EAN-8
    assert.equal(pareceUPC('1234567'), false);
    assert.equal(pareceUPC('123456789'), false);
    assert.equal(pareceUPC('4011'), false); // un PLU
    assert.equal(pareceUPC('94011'), false);
    assert.equal(pareceUPC('52614'), false);
  });
});

describe('validarProducto', () => {
  it('acepta un producto completo y correcto', () => {
    assert.deepEqual(validarProducto(productoValido()), []);
  });
  it('rechaza campos de más y campos que faltan', () => {
    const conExtra = { ...productoValido(), color: 'rojo' };
    assert.match(validarProducto(conExtra).join(' '), /Campo no permitido: color/);
    const sinNombre = productoValido();
    delete sinNombre.nombre;
    assert.match(validarProducto(sinNombre).join(' '), /Falta el campo nombre/);
  });
  it('rechaza precios que no sean enteros en centavos', () => {
    assert.match(validarProducto({ ...productoValido(), precioCentavos: 4.99 }).join(' '), /entero en centavos/);
  });
  it('exige precio por libra en productos por peso y lo prohíbe por pieza', () => {
    assert.match(validarProducto({ ...productoValido(), unidadVenta: 'peso' }).join(' '), /precio por libra/);
    assert.deepEqual(validarProducto({ ...productoValido(), upc: null, unidadVenta: 'peso', precioPorLbCentavos: 299, precioCentavos: 0 }), []);
    assert.match(validarProducto({ ...productoValido(), precioPorLbCentavos: 100 }).join(' '), /no lleva precio por libra/);
    assert.match(validarProducto({ ...productoValido(), precioPorKgCentavos: 100 }).join(' '), /no lleva precio por libra/);
    assert.match(validarProducto({ ...productoValido(), unidadVenta: 'peso', precioPorLbCentavos: 2.99 }).join(' '), /precio por libra/);
    assert.match(validarProducto({ ...productoValido(), unidadVenta: 'peso', precioPorLbCentavos: 0 }).join(' '), /precio por libra/);
  });
  it('acepta los de antes por kilo, pero nunca kilo y libra a la vez', () => {
    assert.deepEqual(validarProducto({ ...productoValido(), upc: null, unidadVenta: 'peso', precioPorKgCentavos: 1599, precioCentavos: 0 }), []);
    assert.match(validarProducto({ ...productoValido(), unidadVenta: 'peso', precioPorLbCentavos: 725, precioPorKgCentavos: 1599 }).join(' '), /precio por libra/);
  });
  it('armarProducto lleva precio por libra solo si es por peso', () => {
    const porPeso = armarProducto({ nombre: 'PLATANO', precioCentavos: 69, unidadVenta: 'peso', precioPorLbCentavos: 69, claseFiscal: 'tasaCero' }, 'a@b.c');
    assert.equal(porPeso.precioPorLbCentavos, 69);
    assert.equal(porPeso.precioPorKgCentavos, null);
    const porPieza = armarProducto({ nombre: 'PLATANO', precioCentavos: 69, unidadVenta: 'pieza', precioPorLbCentavos: 69, claseFiscal: 'tasaCero' }, 'a@b.c');
    assert.equal(porPieza.precioPorLbCentavos, null);
  });
  it('valida UPC, PLU, clase fiscal y fecha de impresión', () => {
    assert.match(validarProducto({ ...productoValido(), upc: '12345' }).join(' '), /UPC-A/);
    assert.deepEqual(validarProducto({ ...productoValido(), upc: '7501234567893' }), [], 'EAN-13 de 13 dígitos');
    assert.match(validarProducto({ ...productoValido(), upc: '0633148100013' }).join(' '), /UPC-A/, 'la forma canónica de un UPC-A son 12 dígitos');
    assert.deepEqual(validarProducto({ ...productoValido(), upc: '75012342' }), [], 'EAN-8 de 8 dígitos');
    assert.match(validarProducto({ ...productoValido(), upc: '06742708' }).join(' '), /EAN-8/, 'un UPC-E se guarda expandido a sus 12 dígitos, no con 8');
    assert.match(validarProducto({ ...productoValido(), upc: '7501234' }).join(' '), /EAN-8/);
    assert.match(validarProducto({ ...productoValido(), plu: '12' }).join(' '), /PLU/);
    assert.match(validarProducto({ ...productoValido(), claseFiscal: 'exento' }).join(' '), /clase fiscal/);
    assert.match(validarProducto({ ...productoValido(), fechaUltimaImpresion: '24/09/2026' }).join(' '), /YYYY-MM-DD/);
  });
});

describe('armarProducto', () => {
  it('produce exactamente los campos del esquema (menos las marcas de tiempo) con los del POS en null', () => {
    const p = armarProducto({ nombre: 'Chile Guajillo', presentacion: '', precioCentavos: 500, claseFiscal: 'tasaCero' }, 'ANA@Aguila.test');
    const esperados = CAMPOS_PRODUCTO.filter((c) => c !== 'creadoEn' && c !== 'actualizadoEn');
    assert.deepEqual(Object.keys(p).sort(), [...esperados].sort());
    assert.equal(p.upc, null);
    assert.equal(p.existencias, null);
    assert.equal(p.costoCentavos, null);
    assert.equal(p.actualizadoPor, 'ana@aguila.test');
    assert.deepEqual(p.tokensBusqueda, ['chi', 'chil', 'chile', 'gua', 'guaj', 'guaji', 'guajil', 'guajill', 'guajillo']);
  });
});

describe('fechas e ids', () => {
  it('fechaISOLocal usa el reloj local en formato YYYY-MM-DD', () => {
    assert.equal(fechaISOLocal(new Date(2026, 8, 24, 23, 30)), '2026-09-24');
  });
  it('idHistorialPrecio combina producto y milisegundos', () => {
    assert.equal(idHistorialPrecio('abc', 1700000000000), 'abc_1700000000000');
    assert.throws(() => idHistorialPrecio('abc', 1.5));
  });
});

import { coincideBusqueda, diferenciasProducto } from '../../js/esquema.js';

describe('coincideBusqueda (catálogo en memoria)', () => {
  const p = { nombre: 'Salsa Verde', marca: 'La Costeña', upc: '750100000000', plu: null };
  it('cada término es prefijo de alguna palabra, sin acentos, en cualquier orden', () => {
    assert.equal(coincideBusqueda(p, 'ver sal'), true);
    assert.equal(coincideBusqueda(p, 'costena'), true);
    assert.equal(coincideBusqueda(p, 'Costeña v'), true);
    assert.equal(coincideBusqueda(p, 'roja'), false);
    assert.equal(coincideBusqueda(p, 'alsa'), false);
  });
  it('también busca por prefijo de UPC', () => {
    assert.equal(coincideBusqueda(p, '7501'), true);
    assert.equal(coincideBusqueda(p, '633'), false);
  });
});

describe('diferenciasProducto', () => {
  const actual = productoValido();
  it('devuelve solo los campos editables que cambiaron', () => {
    assert.deepEqual(diferenciasProducto(actual, { ...actual }), {});
    assert.deepEqual(diferenciasProducto(actual, { ...actual, precioCentavos: 549, tiendas: ['talbot'] }), { precioCentavos: 549 });
    assert.deepEqual(diferenciasProducto(actual, { ...actual, tiendas: ['erie', 'talbot'] }), { tiendas: ['erie', 'talbot'] });
  });
  it('ignora el orden de las tiendas y no toca campos que no se editan', () => {
    assert.deepEqual(diferenciasProducto({ ...actual, tiendas: ['a', 'b'] }, { ...actual, tiendas: ['b', 'a'], tokensBusqueda: [] }), {});
  });
});

import { pendienteImpresion, agruparPorTienda, soloEnTienda, productosDeTienda } from '../../js/esquema.js';

describe('pendienteImpresion', () => {
  const base = { activo: true, precioCentavos: 549, ultimoPrecioImpresoCentavos: 549 };
  it('pendiente si nunca se imprimió o el precio cambió; nunca si está inactivo', () => {
    assert.equal(pendienteImpresion(base), false);
    assert.equal(pendienteImpresion({ ...base, ultimoPrecioImpresoCentavos: null }), true);
    assert.equal(pendienteImpresion({ ...base, ultimoPrecioImpresoCentavos: 499 }), true);
    assert.equal(pendienteImpresion({ ...base, ultimoPrecioImpresoCentavos: null, activo: false }), false);
  });
});

describe('agruparPorTienda', () => {
  const tiendas = [{ id: 'erie', nombre: 'Águila Erie' }, { id: 'talbot', nombre: 'Águila Talbot' }];
  const productos = [
    { id: 'b', nombre: 'JUMEX', tiendas: ['erie'] },
    { id: 'a', nombre: 'CLASICO', tiendas: ['talbot', 'erie'] },
    { id: 'c', nombre: 'SUELTO', tiendas: [] },
    { id: 'd', nombre: 'FANTASMA', tiendas: ['cerrada'] },
  ];
  it('un producto en dos tiendas sale en las dos, ordenado por nombre; sin tienda al final', () => {
    const grupos = agruparPorTienda(productos, tiendas);
    assert.deepEqual(grupos.map((g) => [g.tienda?.id ?? null, g.productos.map((p) => p.id)]), [
      ['erie', ['a', 'b']],
      ['talbot', ['a']],
      [null, ['d', 'c']],
    ]);
  });
  it('omite tiendas sin pendientes', () => {
    assert.deepEqual(agruparPorTienda([productos[0]], tiendas).map((g) => g.tienda.id), ['erie']);
  });
});

describe('todos los productos en una tienda', () => {
  const productos = [
    { id: 'a', nombre: 'A', tiendas: ['marketplace'] },
    { id: 'b', nombre: 'B', tiendas: [] },
    { id: 'c', nombre: 'C', tiendas: ['talbot'] },
    { id: 'd', nombre: 'D', tiendas: ['talbot', 'marketplace'] },
    { id: 'e', nombre: 'E', tiendas: ['marketplace'], activo: false },
    { id: 'f', nombre: 'F' },
  ];
  it('solo en esa tienda: exactamente [la tienda]', () => {
    assert.equal(soloEnTienda(productos[0], 'marketplace'), true);
    assert.equal(soloEnTienda(productos[3], 'marketplace'), false, 'en esa y en otra más');
    assert.equal(soloEnTienda(productos[1], 'marketplace'), false, 'sin tienda');
    assert.equal(soloEnTienda(productos[5], 'marketplace'), false, 'sin el campo');
  });
  it('cuenta los que están en la tienda y junta los que faltan (los inactivos también)', () => {
    const { total, enTienda, faltan } = productosDeTienda(productos, 'marketplace');
    assert.equal(total, 6);
    assert.equal(enTienda, 3);
    assert.deepEqual(faltan.map((p) => p.id), ['b', 'c', 'd', 'f']);
    assert.deepEqual(productosDeTienda([productos[0], productos[4]], 'marketplace').faltan, [], 'ya están todos: nada que cambiar');
    assert.deepEqual(productosDeTienda([], 'marketplace'), { total: 0, enTienda: 0, faltan: [] });
  });
});
