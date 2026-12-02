import ExcelJS from 'exceljs';
import {
  EXCEL_HEADERS,
  SIZE_COLUMNS,
  type AppSettings,
  type CapturedPiece,
  type ConsolidatedInventoryRow,
  type SizeColumn,
} from '../types/inventory';
import { buildPhotoFilename, normalizeUpper } from '../engine/tagParser';

export function colIndexToLetter(index1Based: number): string {
  let n = index1Based;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

export async function buildExcelWorkbook(
  rows: ConsolidatedInventoryRow[],
): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CLAREMM 26 Inventario PWA';
  workbook.created = new Date();
  workbook.calcProperties.fullCalcOnLoad = true;

  // =========================================================
  // HOJA 1: "Inventario Calzado"
  // =========================================================
  const sheet1 = workbook.addWorksheet('Inventario Calzado', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  // Row 1: Exact headers A..BU
  const headerRow = sheet1.addRow([...EXCEL_HEADERS]);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
  headerRow.height = 22;

  const firstDataRow = 2;
  const lastDataRow = Math.max(firstDataRow, firstDataRow + rows.length - 1);

  // Column indices (1-based):
  // A=1..T=20 metadata, U=21..BT=72 size columns (52), BU=73 Total Existencia
  const firstSizeCol = 21; // U
  const lastSizeCol = 72; // BT
  const totalExistenciaCol = 73; // BU

  const sizeTotals: Record<SizeColumn, number> = {} as Record<SizeColumn, number>;
  for (const sc of SIZE_COLUMNS) sizeTotals[sc] = 0;
  let grandTotalPieces = 0;

  rows.forEach((item, idx) => {
    const excelRowNum = firstDataRow + idx;
    const values: (string | number | ExcelJS.CellFormulaValue | null)[] = [
      item.estilo,
      item.color,
      item.precioVenta,
      item.marca,
      item.proveedor,
      item.temporada,
      item.sublinea,
      item.departamento,
      item.clasificacion,
      item.linea,
      item.corridaTallas,
      item.materialAcabado,
      item.suela,
      item.plantillas,
      item.tacon,
      item.forro,
      item.catalogo,
      item.status,
      item.observaciones,
      item.costo,
    ];

    for (const sc of SIZE_COLUMNS) {
      const qty = item.sizes[sc] ?? 0;
      if (qty > 0) {
        values.push(qty);
        sizeTotals[sc] += qty;
      } else {
        values.push(null);
      }
    }

    grandTotalPieces += item.totalExistencia;
    values.push({
      formula: `SUM(U${excelRowNum}:BT${excelRowNum})`,
      result: item.totalExistencia,
    });

    const row = sheet1.addRow(values);
    row.getCell(3).numFmt = '#,##0';
    row.getCell(20).numFmt = '#,##0';
    for (let c = firstSizeCol; c <= totalExistenciaCol; c++) {
      row.getCell(c).numFmt = '0';
      row.getCell(c).alignment = { horizontal: 'center' };
    }
    row.getCell(totalExistenciaCol).font = { bold: true };
  });

  // Row "TOTAL GENERAL" adjusted to real data range
  const totalGeneralRowNum = rows.length > 0 ? lastDataRow + 1 : 2;
  const totalRowValues: (string | number | ExcelJS.CellFormulaValue | null)[] = new Array(
    EXCEL_HEADERS.length,
  ).fill(null);

  totalRowValues[0] = 'TOTAL GENERAL';
  totalRowValues[1] =
    rows.length > 0
      ? { formula: `COUNTA(A2:A${lastDataRow})`, result: rows.length }
      : 0;

  if (rows.length > 0) {
    SIZE_COLUMNS.forEach((sc, idx) => {
      const colNum = firstSizeCol + idx;
      const colLetter = colIndexToLetter(colNum);
      totalRowValues[colNum - 1] = {
        formula: `SUM(${colLetter}2:${colLetter}${lastDataRow})`,
        result: sizeTotals[sc],
      };
    });
    totalRowValues[totalExistenciaCol - 1] = {
      formula: `SUM(BU2:BU${lastDataRow})`,
      result: grandTotalPieces,
    };
  } else {
    totalRowValues[totalExistenciaCol - 1] = 0;
  }

  const totalGeneralRow = sheet1.addRow(totalRowValues);
  totalGeneralRow.font = { bold: true, size: 10 };
  totalGeneralRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };
  for (let c = firstSizeCol; c <= totalExistenciaCol; c++) {
    totalGeneralRow.getCell(c).numFmt = '#,##0';
    totalGeneralRow.getCell(c).alignment = { horizontal: 'center' };
  }
  // Ensure strict numeric/empty cells in U:BT (no text)
  void totalGeneralRowNum;
  void lastSizeCol;

  // Set readable widths on Sheet 1
  const metaWidths = [16, 14, 14, 14, 14, 14, 15, 13, 14, 30, 22, 16, 10, 11, 10, 10, 15, 10, 28, 10];
  metaWidths.forEach((w, idx) => {
    sheet1.getColumn(idx + 1).width = w;
  });
  for (let c = firstSizeCol; c <= lastSizeCol; c++) {
    sheet1.getColumn(c).width = 6;
  }
  sheet1.getColumn(totalExistenciaCol).width = 16;

  // =========================================================
  // HOJA 2: "Resumen Inventario"
  // =========================================================
  const sheet2 = workbook.addWorksheet('Resumen Inventario');

  const titleRow = sheet2.addRow(['RESUMEN DE INVENTARIO CAPTURADO - CLAREMM 26']);
  titleRow.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
  sheet2.addRow([]); // blank row 2

  // Compute unique Sublineas and Marcas sorted by total pieces desc
  const sublineaTotals = new Map<string, { styles: number; pieces: number; value: number }>();
  const marcaTotals = new Map<string, { styles: number; pieces: number; value: number }>();

  for (const r of rows) {
    const subKey = r.sublinea || 'SIN SUBLINEA';
    const curSub = sublineaTotals.get(subKey) ?? { styles: 0, pieces: 0, value: 0 };
    curSub.styles += 1;
    curSub.pieces += r.totalExistencia;
    curSub.value += r.precioVenta * r.totalExistencia;
    sublineaTotals.set(subKey, curSub);

    const marcaKey = r.marca || 'SIN MARCA';
    const curMarca = marcaTotals.get(marcaKey) ?? { styles: 0, pieces: 0, value: 0 };
    curMarca.styles += 1;
    curMarca.pieces += r.totalExistencia;
    curMarca.value += r.precioVenta * r.totalExistencia;
    marcaTotals.set(marcaKey, curMarca);
  }

  const sublineas = [...sublineaTotals.entries()].sort((a, b) => b[1].pieces - a[1].pieces);
  const marcas = [...marcaTotals.entries()].sort((a, b) => b[1].pieces - a[1].pieces);

  const rangeG = `'Inventario Calzado'!$G$2:$G$${lastDataRow}`;
  const rangeD = `'Inventario Calzado'!$D$2:$D$${lastDataRow}`;
  const rangeC = `'Inventario Calzado'!$C$2:$C$${lastDataRow}`;
  const rangeBU = `'Inventario Calzado'!$BU$2:$BU$${lastDataRow}`;

  // Table 1: Sublínea
  const subHeader = sheet2.addRow([
    'Sublínea',
    'Estilos Registrados',
    'Total Piezas',
    'Valor Inventario (Precio Venta)',
    'Precio Promedio',
  ]);
  subHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  subHeader.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };

  const subStartRow = subHeader.number + 1;
  let subSumStyles = 0;
  let subSumPieces = 0;
  let subSumValue = 0;

  for (const [subName, agg] of sublineas) {
    subSumStyles += agg.styles;
    subSumPieces += agg.pieces;
    subSumValue += agg.value;
    const rNum = sheet2.rowCount + 1;
    const row = sheet2.addRow([
      subName,
      rows.length > 0
        ? { formula: `COUNTIF(${rangeG}, A${rNum})`, result: agg.styles }
        : 0,
      rows.length > 0
        ? { formula: `SUMIF(${rangeG}, A${rNum}, ${rangeBU})`, result: agg.pieces }
        : 0,
      rows.length > 0
        ? {
            formula: `SUMPRODUCT((${rangeG}=A${rNum})*(${rangeC})*(${rangeBU}))`,
            result: agg.value,
          }
        : 0,
      {
        formula: `IF(C${rNum}>0, D${rNum}/C${rNum}, 0)`,
        result: agg.pieces > 0 ? agg.value / agg.pieces : 0,
      },
    ]);
    row.getCell(2).numFmt = '#,##0';
    row.getCell(3).numFmt = '#,##0';
    row.getCell(4).numFmt = '$#,##0';
    row.getCell(5).numFmt = '$#,##0.00';
  }

  const subEndRow = Math.max(subStartRow, sheet2.rowCount);
  const subTotalRowNum = sheet2.rowCount + 1;
  const subTotalRow = sheet2.addRow([
    'TOTAL',
    sublineas.length > 0
      ? { formula: `SUM(B${subStartRow}:B${subEndRow})`, result: subSumStyles }
      : 0,
    sublineas.length > 0
      ? { formula: `SUM(C${subStartRow}:C${subEndRow})`, result: subSumPieces }
      : 0,
    sublineas.length > 0
      ? { formula: `SUM(D${subStartRow}:D${subEndRow})`, result: subSumValue }
      : 0,
    {
      formula: `IF(C${subTotalRowNum}>0, D${subTotalRowNum}/C${subTotalRowNum}, 0)`,
      result: subSumPieces > 0 ? subSumValue / subSumPieces : 0,
    },
  ]);
  subTotalRow.font = { bold: true };
  subTotalRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };
  subTotalRow.getCell(2).numFmt = '#,##0';
  subTotalRow.getCell(3).numFmt = '#,##0';
  subTotalRow.getCell(4).numFmt = '$#,##0';
  subTotalRow.getCell(5).numFmt = '$#,##0.00';

  sheet2.addRow([]);
  sheet2.addRow([]);

  // Table 2: Marca
  const marcaHeader = sheet2.addRow([
    'Marca',
    'Estilos Registrados',
    'Total Piezas',
    'Valor Inventario (Precio Venta)',
    'Precio Promedio',
  ]);
  marcaHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  marcaHeader.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };

  const marcaStartRow = marcaHeader.number + 1;
  let mSumStyles = 0;
  let mSumPieces = 0;
  let mSumValue = 0;

  for (const [marcaName, agg] of marcas) {
    mSumStyles += agg.styles;
    mSumPieces += agg.pieces;
    mSumValue += agg.value;
    const rNum = sheet2.rowCount + 1;
    const row = sheet2.addRow([
      marcaName,
      rows.length > 0
        ? { formula: `COUNTIF(${rangeD}, A${rNum})`, result: agg.styles }
        : 0,
      rows.length > 0
        ? { formula: `SUMIF(${rangeD}, A${rNum}, ${rangeBU})`, result: agg.pieces }
        : 0,
      rows.length > 0
        ? {
            formula: `SUMPRODUCT((${rangeD}=A${rNum})*(${rangeC})*(${rangeBU}))`,
            result: agg.value,
          }
        : 0,
      {
        formula: `IF(C${rNum}>0, D${rNum}/C${rNum}, 0)`,
        result: agg.pieces > 0 ? agg.value / agg.pieces : 0,
      },
    ]);
    row.getCell(2).numFmt = '#,##0';
    row.getCell(3).numFmt = '#,##0';
    row.getCell(4).numFmt = '$#,##0';
    row.getCell(5).numFmt = '$#,##0.00';
  }

  const marcaEndRow = Math.max(marcaStartRow, sheet2.rowCount);
  const marcaTotalRowNum = sheet2.rowCount + 1;
  const marcaTotalRow = sheet2.addRow([
    'TOTAL',
    marcas.length > 0
      ? { formula: `SUM(B${marcaStartRow}:B${marcaEndRow})`, result: mSumStyles }
      : 0,
    marcas.length > 0
      ? { formula: `SUM(C${marcaStartRow}:C${marcaEndRow})`, result: mSumPieces }
      : 0,
    marcas.length > 0
      ? { formula: `SUM(D${marcaStartRow}:D${marcaEndRow})`, result: mSumValue }
      : 0,
    {
      formula: `IF(C${marcaTotalRowNum}>0, D${marcaTotalRowNum}/C${marcaTotalRowNum}, 0)`,
      result: mSumPieces > 0 ? mSumValue / mSumPieces : 0,
    },
  ]);
  marcaTotalRow.font = { bold: true };
  marcaTotalRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };
  marcaTotalRow.getCell(2).numFmt = '#,##0';
  marcaTotalRow.getCell(3).numFmt = '#,##0';
  marcaTotalRow.getCell(4).numFmt = '$#,##0';
  marcaTotalRow.getCell(5).numFmt = '$#,##0.00';

  sheet2.getColumn(1).width = 24;
  sheet2.getColumn(2).width = 20;
  sheet2.getColumn(3).width = 16;
  sheet2.getColumn(4).width = 30;
  sheet2.getColumn(5).width = 18;

  return workbook;
}

export async function exportInventoryToXlsxBuffer(
  rows: ConsolidatedInventoryRow[],
): Promise<ArrayBuffer> {
  const workbook = await buildExcelWorkbook(rows);
  return workbook.xlsx.writeBuffer();
}

export async function downloadInventoryExcel(
  rows: ConsolidatedInventoryRow[],
  filename = 'Inventario_Estructurado_AIO_CLAREMM26.xlsx',
): Promise<void> {
  const buffer = await exportInventoryToXlsxBuffer(rows);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readCellText(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && 'result' in val) {
    return val.result !== undefined && val.result !== null ? String(val.result) : '';
  }
  if (typeof val === 'object' && 'richText' in val) {
    return val.richText.map((t) => t.text).join('');
  }
  return String(val).trim();
}

function readCellNumber(cell: ExcelJS.Cell): number {
  const val = cell.value;
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'object' && 'result' in val && typeof val.result === 'number') {
    return Number.isFinite(val.result) ? val.result : 0;
  }
  const n = Number(String(val).replace(/[$,]/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

/**
 * Imports rows from an existing AIO Excel ("Inventario Calzado") into CapturedPiece[]
 * so teams can resume or merge sessions without losing or overwriting records.
 */
export async function importExcelToPieces(
  buffer: ArrayBuffer,
  settings: AppSettings,
): Promise<CapturedPiece[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet('Inventario Calzado') ?? workbook.worksheets[0];
  if (!sheet) {
    throw new Error('No se encontró la hoja "Inventario Calzado" en el archivo.');
  }

  const imported: CapturedPiece[] = [];
  const now = Date.now();

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const estilo = normalizeUpper(readCellText(row.getCell(1)));
    if (!estilo || estilo === 'TOTAL GENERAL') return;

    const color = normalizeUpper(readCellText(row.getCell(2)));
    const precioVenta = Math.round(readCellNumber(row.getCell(3)));
    const marca = normalizeUpper(readCellText(row.getCell(4)));
    const proveedor = normalizeUpper(readCellText(row.getCell(5))) || marca;
    const temporada = normalizeUpper(readCellText(row.getCell(6))) || settings.temporadaDefault;
    const sublinea = normalizeUpper(readCellText(row.getCell(7)));
    const departamento = normalizeUpper(readCellText(row.getCell(8))) || settings.departamentoDefault;
    const clasificacion = normalizeUpper(readCellText(row.getCell(9)));
    const linea = readCellText(row.getCell(10));
    const corridaTallas = readCellText(row.getCell(11));
    const materialAcabado = normalizeUpper(readCellText(row.getCell(12)));
    const suela = normalizeUpper(readCellText(row.getCell(13)));
    const plantillas = normalizeUpper(readCellText(row.getCell(14)));
    const tacon = normalizeUpper(readCellText(row.getCell(15)));
    const forro = normalizeUpper(readCellText(row.getCell(16)));
    const catalogo = normalizeUpper(readCellText(row.getCell(17))) || settings.catalogoDefault;
    const status = normalizeUpper(readCellText(row.getCell(18))) || settings.statusDefault;
    const observaciones = readCellText(row.getCell(19));
    const costo = readCellNumber(row.getCell(20));

    let addedForRow = false;
    SIZE_COLUMNS.forEach((sizeCol, idx) => {
      const qty = Math.round(readCellNumber(row.getCell(21 + idx)));
      if (qty > 0) {
        addedForRow = true;
        imported.push({
          id: `${now}-${rowNumber}-${sizeCol}-${Math.random().toString(36).slice(2, 7)}`,
          createdAt: now + imported.length,
          updatedAt: now + imported.length,
          estilo,
          color,
          precioVenta,
          marca,
          proveedor,
          temporada,
          sublinea,
          departamento,
          clasificacion,
          linea,
          corridaTallas,
          materialAcabado,
          suela,
          plantillas,
          tacon,
          forro,
          catalogo,
          status,
          observaciones,
          costo,
          rawSize: sizeCol,
          mappedSizeColumn: sizeCol,
          quantity: qty,
          needsReview: observaciones.toUpperCase().includes('REVISAR'),
          photoKey: buildPhotoFilename(estilo, color),
        });
      }
    });

    if (!addedForRow) {
      imported.push({
        id: `${now}-${rowNumber}-default-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: now + imported.length,
        updatedAt: now + imported.length,
        estilo,
        color,
        precioVenta,
        marca,
        proveedor,
        temporada,
        sublinea,
        departamento,
        clasificacion,
        linea,
        corridaTallas,
        materialAcabado,
        suela,
        plantillas,
        tacon,
        forro,
        catalogo,
        status,
        observaciones,
        costo,
        rawSize: '1.0',
        mappedSizeColumn: '1.0',
        quantity: 1,
        needsReview: true,
        reviewReason: 'Fila importada sin cantidad en matriz de tallas',
        photoKey: buildPhotoFilename(estilo, color),
      });
    }
  });

  return imported;
}
