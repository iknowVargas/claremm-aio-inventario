import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_LETTER_EQUIVALENCES,
  DEFAULT_LINEA_RULES,
} from '../../data/aioCatalog';
import {
  exportInventoryToXlsxBuffer,
  importExcelToPieces,
} from '../../services/excelExporter';
import { EXCEL_HEADERS, SIZE_COLUMNS, type CapturedPiece } from '../../types/inventory';
import { consolidatePieces } from '../consolidator';
import { matchLineaAndCorrida } from '../lineaMatcher';
import { buildPhotoFilename, mergeParsedTagResults, parseTagText, parseTopTagLine } from '../tagParser';

describe('Tag Parser & Filename Builder', () => {
  it('separates combined top lines <ESTILO> <COLOR> <ACABADO><MARCA>', () => {
    const a = parseTopTagLine('LIBETY GRIS TEXTILOCMI', DEFAULT_APP_SETTINGS);
    expect(a).toEqual({
      estilo: 'LIBETY',
      color: 'GRIS',
      materialAcabado: 'TEXTIL',
      marca: 'OCMI',
    });

    const b = parseTopTagLine('221750 BLANCO TEXTILCHATRE', DEFAULT_APP_SETTINGS);
    expect(b).toEqual({
      estilo: '221750',
      color: 'BLANCO',
      materialAcabado: 'TEXTIL',
      marca: 'CHATRE',
    });
  });

  it('extracts full tag fields including price, size, and handwritten notes', () => {
    const parsed = parseTagText(
      'LIBETY GRIS TEXTILOCMI\nTALLA: 40.0\n$1999.0\nC2',
      DEFAULT_APP_SETTINGS,
    );
    expect(parsed.estilo).toBe('LIBETY');
    expect(parsed.color).toBe('GRIS');
    expect(parsed.materialAcabado).toBe('TEXTIL');
    expect(parsed.marca).toBe('OCMI');
    expect(parsed.rawSize).toBe('40.0');
    expect(parsed.precioVenta).toBe(1999);
    expect(parsed.observaciones).toBe('C2');
  });

  it('builds strict <ESTILO>-<COLOR>.jpg filenames without invalid characters', () => {
    expect(buildPhotoFilename('221750/A', 'NEGRO CAFE')).toBe('221750A-NEGRO_CAFE.jpg');
    expect(buildPhotoFilename('LIBETY', 'GRIS')).toBe('LIBETY-GRIS.jpg');
  });

  it('recovers noisy OCR substitutions in color, material, price, and size', () => {
    const noisy = parseTagText(
      'LIBETY GR1S TEXT1LOCMI\nTALLA: 40.O\nS1,999.0\nBLUSA DAMA\nC2',
      DEFAULT_APP_SETTINGS,
    );
    expect(noisy.estilo).toBe('LIBETY');
    expect(noisy.color).toBe('GRIS');
    expect(noisy.materialAcabado).toBe('TEXTIL');
    expect(noisy.marca).toBe('OCMI');
    expect(noisy.rawSize).toBe('40.0');
    expect(noisy.precioVenta).toBe(1999);
    expect(noisy.sublineaHint).toBe('BLUSA');
    expect(noisy.clasificacionHint).toBe('DAMA');
    expect(noisy.observaciones).toBe('C2');

    const glued = parseTopTagLine('221750 BLANCOTEXTILCHATRE', DEFAULT_APP_SETTINGS);
    expect(glued).toEqual({
      estilo: '221750',
      color: 'BLANCO',
      materialAcabado: 'TEXTIL',
      marca: 'CHATRE',
    });
  });

  it('merges dual-pass OCR outputs keeping highest confidence fields', () => {
    const pass1 = parseTagText('LIBETY GRIS TEXTILOCMI', DEFAULT_APP_SETTINGS);
    const pass2 = parseTagText('TALLA: 48\n$1999.0\nC2', DEFAULT_APP_SETTINGS);
    const merged = mergeParsedTagResults(pass1, pass2);
    expect(merged.estilo).toBe('LIBETY');
    expect(merged.color).toBe('GRIS');
    expect(merged.materialAcabado).toBe('TEXTIL');
    expect(merged.marca).toBe('OCMI');
    expect(merged.rawSize).toBe('48');
    expect(merged.precioVenta).toBe(1999);
    expect(merged.observaciones).toBe('C2');
  });
});

describe('Strict AIO Linea & Corrida Matching Engine', () => {
  it('filters numeric size 48 to 44-60 or 24-48 and never 0-13', () => {
    const res = matchLineaAndCorrida(
      { rawSize: '48', clasificacion: 'CABALLERO', sublinea: 'SACO' },
      DEFAULT_LINEA_RULES,
      DEFAULT_LETTER_EQUIVALENCES,
    );
    const matchedLineas = res.candidates.map((c) => c.rule.linea);
    expect(matchedLineas).toContain('ROPA CABALLERO DE LA 44 A LA 60');
    expect(matchedLineas).not.toContain('PANTALON DAMA 0 AL 13');
    expect(res.best?.rule.linea).toBe('ROPA CABALLERO DE LA 44 A LA 60');
  });

  it('excludes DE 2 EN 2 even-step corridas when odd size 15 is scanned', () => {
    const res = matchLineaAndCorrida(
      { rawSize: '15', clasificacion: 'DAMA', sublinea: 'BLUSA' },
      DEFAULT_LINEA_RULES,
      DEFAULT_LETTER_EQUIVALENCES,
    );
    const matchedLineas = res.candidates.map((c) => c.rule.linea);
    expect(matchedLineas).not.toContain('ROPA DAMA 4 AL 24 DE 2 EN 2');
    expect(matchedLineas).not.toContain('ROPA DAMA 26 AL 46');
    expect(matchedLineas).toContain('ROPA DAMA 3 AL 19');
    expect(matchedLineas).toContain('ROPA DAMA 15 AL 30');
  });

  it('matches FOLEY´S brand with exact acute accent spelling and 2 AL 14 corrida', () => {
    const res = matchLineaAndCorrida(
      { rawSize: '8', clasificacion: 'DAMA', marca: "FOLEY'S", sublinea: 'BLUSA' },
      DEFAULT_LINEA_RULES,
      DEFAULT_LETTER_EQUIVALENCES,
    );
    expect(res.best?.rule.linea).toBe('ROPA DAMA FOLEY´S 2 AL 14');
    expect(res.best?.rule.corridaText).toBe('2.0 al 14.0 inc 2.0');
  });

  it('preserves exact AIO spelling ROPA CABALLLERO 28 AL 42', () => {
    const res = matchLineaAndCorrida(
      { rawSize: '34', clasificacion: 'CABALLERO', sublinea: 'PANTALON' },
      DEFAULT_LINEA_RULES,
      DEFAULT_LETTER_EQUIVALENCES,
    );
    expect(res.best?.rule.linea).toBe('ROPA CABALLLERO 28 AL 42');
    expect(res.best?.mappedSizeColumn).toBe('34.0');
  });

  it('maps letter sizes like M and EG to general lines and column 1.0', () => {
    const resDama = matchLineaAndCorrida(
      { rawSize: 'M', clasificacion: 'DAMA', sublinea: 'BLUSA' },
      DEFAULT_LINEA_RULES,
      DEFAULT_LETTER_EQUIVALENCES,
    );
    expect(resDama.best?.rule.linea).toBe('ROPA DAMA');
    expect(resDama.best?.mappedSizeColumn).toBe('1.0');

    const resExtra = matchLineaAndCorrida(
      { rawSize: 'EG', clasificacion: 'CABALLERO', sublinea: 'CAMISA' },
      DEFAULT_LINEA_RULES,
      DEFAULT_LETTER_EQUIVALENCES,
    );
    expect(resExtra.best?.mappedSizeColumn).toBe('1.0');
    expect(resExtra.candidates.some((c) => c.rule.linea === 'ROPA CABALLERO EXTRA')).toBe(true);
  });

  it('flags ambiguity when multiple corridas match closely (e.g. talla 10 Dama)', () => {
    const res = matchLineaAndCorrida(
      { rawSize: '10', clasificacion: 'DAMA', sublinea: 'PANTALON' },
      DEFAULT_LINEA_RULES,
      DEFAULT_LETTER_EQUIVALENCES,
    );
    expect(res.candidates.length).toBeGreaterThan(1);
    expect(res.isAmbiguous).toBe(true);
    expect(res.needsReview).toBe(true);
  });
});

describe('Consolidation & Exact Excel Export (.xlsx)', () => {
  const samplePieces: CapturedPiece[] = [
    {
      id: 'p1',
      createdAt: 1000,
      updatedAt: 1000,
      estilo: '143459',
      color: 'COÑAC',
      precioVenta: 599,
      marca: 'FLEXI',
      proveedor: 'FLEXI',
      temporada: 'CLAREMM 26',
      sublinea: 'CINTURON',
      departamento: 'CALZADO',
      clasificacion: 'ACCESORIOS',
      linea: 'CINTURONES',
      corridaTallas: '28.0 al 48.0 inc 2.0',
      materialAcabado: 'PIEL',
      suela: 'SUELAS',
      plantillas: 'PLANTILLAS',
      tacon: 'PISO',
      forro: 'FORRO',
      catalogo: 'DEPARTAMENTO',
      status: 'ACTIVO',
      observaciones: '01/12/26',
      costo: 0,
      rawSize: '34',
      mappedSizeColumn: '34.0',
      quantity: 2,
      needsReview: false,
      photoKey: '143459-COÑAC.jpg',
    },
    {
      id: 'p2',
      createdAt: 1001,
      updatedAt: 1001,
      estilo: '143459',
      color: 'COÑAC',
      precioVenta: 599,
      marca: 'FLEXI',
      proveedor: 'FLEXI',
      temporada: 'CLAREMM 26',
      sublinea: 'CINTURON',
      departamento: 'CALZADO',
      clasificacion: 'ACCESORIOS',
      linea: 'CINTURONES',
      corridaTallas: '28.0 al 48.0 inc 2.0',
      materialAcabado: 'PIEL',
      suela: 'SUELAS',
      plantillas: 'PLANTILLAS',
      tacon: 'PISO',
      forro: 'FORRO',
      catalogo: 'DEPARTAMENTO',
      status: 'ACTIVO',
      observaciones: '01/12/26',
      costo: 0,
      rawSize: '36',
      mappedSizeColumn: '36.0',
      quantity: 3,
      needsReview: false,
      photoKey: '143459-COÑAC.jpg',
    },
    {
      id: 'p3',
      createdAt: 1002,
      updatedAt: 1002,
      estilo: 'LIBETY',
      color: 'GRIS',
      precioVenta: 1999,
      marca: 'OCMI',
      proveedor: 'OCMI',
      temporada: 'CLAREMM 26',
      sublinea: 'BLUSA',
      departamento: 'CALZADO',
      clasificacion: 'DAMA',
      linea: 'ROPA DAMA',
      corridaTallas: '1.0 al 1.0 inc 1.0',
      materialAcabado: 'TEXTIL',
      suela: '',
      plantillas: '',
      tacon: '',
      forro: '',
      catalogo: 'DEPARTAMENTO',
      status: 'ACTIVO',
      observaciones: '01/12/26 | C2',
      costo: 0,
      rawSize: 'M',
      mappedSizeColumn: '1.0',
      quantity: 4,
      needsReview: false,
      photoKey: 'LIBETY-GRIS.jpg',
    },
  ];

  it('consolidates rows and exports exact Sheet 1 & Sheet 2 headers and formulas', async () => {
    const consolidated = consolidatePieces(samplePieces);
    expect(consolidated).toHaveLength(2);
    expect(consolidated[0].totalExistencia).toBe(5);
    expect(consolidated[0].sizes['34.0']).toBe(2);
    expect(consolidated[0].sizes['36.0']).toBe(3);
    expect(consolidated[0].observaciones).toContain('Consolidado 2 renglones');

    const buffer = await exportInventoryToXlsxBuffer(consolidated);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const s1 = wb.getWorksheet('Inventario Calzado');
    const s2 = wb.getWorksheet('Resumen Inventario');
    expect(s1).toBeDefined();
    expect(s2).toBeDefined();

    // Verify exact 73 headers A..BU
    expect(EXCEL_HEADERS).toHaveLength(73);
    expect(SIZE_COLUMNS).toHaveLength(52);
    EXCEL_HEADERS.forEach((expectedHeader, idx) => {
      expect(s1!.getRow(1).getCell(idx + 1).value).toBe(expectedHeader);
    });

    // Verify row 2 BU formula =SUM(U2:BT2)
    const bu2 = s1!.getRow(2).getCell(73).value as ExcelJS.CellFormulaValue;
    expect(bu2.formula).toBe('SUM(U2:BT2)');
    expect(bu2.result).toBe(5);

    // Verify row 4 TOTAL GENERAL formulas
    const totalRow = s1!.getRow(4);
    expect(totalRow.getCell(1).value).toBe('TOTAL GENERAL');
    expect((totalRow.getCell(2).value as ExcelJS.CellFormulaValue).formula).toBe('COUNTA(A2:A3)');
    expect((totalRow.getCell(73).value as ExcelJS.CellFormulaValue).formula).toBe('SUM(BU2:BU3)');

    // Verify Sheet 2 dynamic formulas pointing to real range A2:G3
    const subRow4 = s2!.getRow(4);
    expect((subRow4.getCell(2).value as ExcelJS.CellFormulaValue).formula).toContain(
      "COUNTIF('Inventario Calzado'!$G$2:$G$3",
    );
    expect((subRow4.getCell(3).value as ExcelJS.CellFormulaValue).formula).toContain(
      "SUMIF('Inventario Calzado'!$G$2:$G$3",
    );
    expect((subRow4.getCell(4).value as ExcelJS.CellFormulaValue).formula).toContain(
      "SUMPRODUCT(('Inventario Calzado'!$G$2:$G$3",
    );

    // Verify roundtrip import preserves all 3 size records (total 9 pieces)
    const reimported = await importExcelToPieces(buffer, DEFAULT_APP_SETTINGS);
    const totalReimportedPieces = reimported.reduce((sum, p) => sum + p.quantity, 0);
    expect(totalReimportedPieces).toBe(9);
  });
});
