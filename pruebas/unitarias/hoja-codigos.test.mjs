import assert from 'node:assert/strict';
import {
  codigoParaHoja, TAMANOS, TAMANO_PREDETERMINADO, porPagina, paginar, ordenarPorNombre, mismoCodigo,
  normalizarGuardado, MAXIMO_PRODUCTOS, LARGO_TITULO,
} from '../../js/hoja-codigos.js';
import { modulosCode128, ZONA_SILENCIO_MODULOS } from '../../js/code128.js';
import { MODULOS_CODIGO } from '../../js/upca.js';

describe('Hoja de códigos de la caja', () => {
  describe('codigoParaHoja: el código que la caja busca', () => {
    it('el PLU si tiene (4 o 5 dígitos), aunque también tenga UPC', () => {
      assert.deepEqual(codigoParaHoja({ plu: '4011', upc: null }), { tipo: 'plu', codigo: '4011' });
      assert.deepEqual(codigoParaHoja({ plu: '94011', upc: '049000006346' }), { tipo: 'plu', codigo: '94011' });
      assert.deepEqual(codigoParaHoja({ plu: '0123' }), { tipo: 'plu', codigo: '0123' });
    });

    it('si no tiene PLU, el UPC-A o el EAN-13 de su empaque', () => {
      assert.deepEqual(codigoParaHoja({ plu: null, upc: '049000006346' }), { tipo: 'upc', codigo: '049000006346' });
      assert.deepEqual(codigoParaHoja({ plu: null, upc: '7501055300075' }), { tipo: 'upc', codigo: '7501055300075' });
    });

    it('un PLU con otra forma no cuenta (la caja no lo buscaría por PLU)', () => {
      assert.deepEqual(codigoParaHoja({ plu: '123', upc: '049000006346' }), { tipo: 'upc', codigo: '049000006346' });
      assert.equal(codigoParaHoja({ plu: '123456', upc: null }), null);
      assert.equal(codigoParaHoja({ plu: ' 4011', upc: null }), null);
      assert.equal(codigoParaHoja({ plu: 4011, upc: null }), null);
    });

    it('sin PLU ni código válido: null (no puede salir en la hoja)', () => {
      assert.equal(codigoParaHoja({ plu: null, upc: null }), null);
      assert.equal(codigoParaHoja({ plu: '', upc: '' }), null);
      assert.equal(codigoParaHoja({ upc: '049000006347' }), null); // verificador incorrecto
      assert.equal(codigoParaHoja(null), null);
    });
  });

  describe('tamaños y páginas', () => {
    it('grande 12, normal 24 y chica 40 por hoja; uno que no existe cuenta como normal', () => {
      assert.equal(porPagina('grande'), 12);
      assert.equal(porPagina('normal'), 24);
      assert.equal(porPagina('chica'), 40);
      assert.equal(porPagina('enorme'), porPagina(TAMANO_PREDETERMINADO));
      assert.equal(TAMANO_PREDETERMINADO, 'normal');
    });

    it('reparte en hojas, en orden', () => {
      const lista = Array.from({ length: 49 }, (_, i) => i);
      assert.deepEqual(paginar([], 'normal'), []);
      assert.deepEqual(paginar(lista.slice(0, 24), 'normal').map((p) => p.length), [24]);
      assert.deepEqual(paginar(lista.slice(0, 25), 'normal').map((p) => p.length), [24, 1]);
      assert.deepEqual(paginar(lista, 'grande').map((p) => p.length), [12, 12, 12, 12, 1]);
      assert.deepEqual(paginar(lista, 'chica').map((p) => p.length), [40, 9]);
      assert.deepEqual(paginar(lista, 'normal').flat(), lista);
    });

    it('el código más ancho (PLU de 5 dígitos, o UPC/EAN) cabe en su recuadro con margen', () => {
      // Hoja de 195 mm de ancho; 3 mm de margen por lado dentro de cada recuadro.
      const modulosPLU = modulosCode128('99999').length + 2 * ZONA_SILENCIO_MODULOS;
      const modulosUPC = MODULOS_CODIGO + 2 * 10;
      for (const [nombre, t] of Object.entries(TAMANOS)) {
        const util = 195 / t.columnas - 6;
        assert.ok(modulosPLU * t.moduloPLU <= util, `${nombre}: PLU ${modulosPLU * t.moduloPLU} mm > ${util} mm`);
        assert.ok(modulosUPC * t.moduloUPC <= util, `${nombre}: UPC ${modulosUPC * t.moduloUPC} mm > ${util} mm`);
        // Módulos legibles: al menos los 0.33 mm del UPC al 100 %.
        assert.ok(t.moduloPLU >= 0.33 && t.moduloUPC >= 0.33, nombre);
      }
    });
  });

  it('ordena por nombre como se lee (sin distinguir acentos ni mayúsculas), luego por marca', () => {
    const lista = [{ nombre: 'Plátano' }, { nombre: 'aguacate' }, { nombre: 'PLATANO', marca: 'B' }, { nombre: 'Elote' }, { nombre: 'platano', marca: 'A' }];
    assert.deepEqual(lista.sort(ordenarPorNombre).map((p) => `${p.nombre}${p.marca ?? ''}`), ['aguacate', 'Elote', 'Plátano', 'platanoA', 'PLATANOB']);
  });

  describe('mismoCodigo: otro producto que la caja podría tomar', () => {
    const base = { id: 'a', activo: true, plu: '4011', upc: null, tiendas: ['talbot'] };
    it('otro activo con el mismo PLU en la misma tienda', () => {
      const otros = [{ id: 'b', activo: true, plu: '4011', tiendas: ['talbot', 'erie'] }];
      assert.deepEqual(mismoCodigo(base, [base, ...otros]).map((p) => p.id), ['b']);
    });
    it('en otra tienda, inactivo o con otro código no cuenta', () => {
      const otros = [
        { id: 'b', activo: true, plu: '4011', tiendas: ['erie'] },
        { id: 'c', activo: false, plu: '4011', tiendas: ['talbot'] },
        { id: 'd', activo: true, plu: '4012', tiendas: ['talbot'] },
      ];
      assert.deepEqual(mismoCodigo(base, otros), []);
    });
    it('sin tienda (en una o en la otra) sí cuenta', () => {
      assert.deepEqual(mismoCodigo(base, [{ id: 'b', activo: true, plu: '4011', tiendas: [] }]).map((p) => p.id), ['b']);
      assert.deepEqual(mismoCodigo({ ...base, tiendas: [] }, [{ id: 'b', activo: true, plu: '4011', tiendas: ['erie'] }]).map((p) => p.id), ['b']);
    });
    it('con UPC compara el UPC; sin código, nada', () => {
      const conUPC = { id: 'a', activo: true, plu: null, upc: '049000006346', tiendas: ['talbot'] };
      assert.deepEqual(mismoCodigo(conUPC, [{ id: 'b', activo: true, upc: '049000006346', tiendas: ['talbot'] }]).map((p) => p.id), ['b']);
      assert.deepEqual(mismoCodigo({ id: 'x', activo: true, plu: null, upc: null }, [{ id: 'b', activo: true, plu: null, upc: null }]), []);
    });
  });

  describe('lista guardada en el equipo', () => {
    it('sin nada guardado (o algo que no sirve): hoja vacía, tamaño normal, sin título', () => {
      for (const malo of [null, undefined, 'texto', 42, [], { ids: 'x', tamano: 'enorme', titulo: 7 }]) {
        assert.deepEqual(normalizarGuardado(malo), { ids: [], tamano: 'normal', titulo: '' }, JSON.stringify(malo));
      }
    });
    it('ids sin repetir y solo textos; el tamaño y el título se conservan', () => {
      assert.deepEqual(normalizarGuardado({ ids: ['a', 'b', 'a', '', 3, null, 'c'], tamano: 'chica', titulo: 'Frutas y verduras' }),
        { ids: ['a', 'b', 'c'], tamano: 'chica', titulo: 'Frutas y verduras' });
    });
    it('hasta el máximo de productos y un título corto', () => {
      const ids = Array.from({ length: MAXIMO_PRODUCTOS + 5 }, (_, i) => `p${i}`);
      const hoja = normalizarGuardado({ ids, titulo: 'x'.repeat(LARGO_TITULO + 10) });
      assert.equal(hoja.ids.length, MAXIMO_PRODUCTOS);
      assert.equal(hoja.titulo.length, LARGO_TITULO);
    });
  });
});
